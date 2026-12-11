import { type NextRequest, NextResponse } from "next/server"
import { runWithRequestCustomKeys } from "@/lib/server-key-context"
import { createClient } from "@supabase/supabase-js"
import { generateInteractiveDashboardUI } from "@/lib/gemini"
import { generateFallbackDashboardHtml } from "@/lib/dashboard-fallback"
import { createServerNotifications } from "@/lib/server-notifications"

export const maxDuration = 60

export async function POST(request: NextRequest) {
  return runWithRequestCustomKeys(request.headers, async () => {
  try {
    const body = await request.json()
    const { fileName, fileSize, csvData, fileType = "csv" } = body

    if (!fileName || !csvData) {
      return NextResponse.json(
        { error: "fileName and csvData are required" },
        { status: 400 }
      )
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey)

    // Check optional authenticated user from header
    let userId: string | null = null
    try {
      const authHeader = request.headers.get("authorization")
      if (authHeader) {
        const token = authHeader.replace("Bearer ", "")
        const { data: { user } } = await supabaseAdmin.auth.getUser(token)
        if (user) userId = user.id
      }
    } catch {
      // Continue with null userId for demo/guest
    }

    // 1. Upload CSV to Supabase Storage using service role
    const storagePath = `${userId || "guest"}/${Date.now()}-${fileName.replace(/[^a-zA-Z0-9._-]/g, "_")}`
    try {
      await supabaseAdmin.storage
        .from("utilities-files")
        .upload(storagePath, csvData, {
          contentType: "text/csv",
          upsert: true,
        })
    } catch (storageErr) {
      console.warn("[Utilities Upload] Storage upload non-critical error:", storageErr)
    }

    // 2. Create record in utilities table
    const numericSize = typeof fileSize === "number" ? Math.round(fileSize) : csvData.length
    const formattedDisplaySize = `${Math.max(1, Math.round(numericSize / 1024))} KB`
    const { data: utilityRecord, error: dbError } = await supabaseAdmin
      .from("utilities")
      .insert({
        user_id: userId,
        file_name: fileName,
        file_size: numericSize,
        file_link: storagePath,
        status: "generating-dashboard",
        charts_count: 4,
      })
      .select()
      .single()

    if (dbError || !utilityRecord) {
      console.error("[Utilities Upload] DB insert error:", dbError)
      return NextResponse.json({ error: dbError?.message || "Failed to create database record" }, { status: 500 })
    }

    const utilityId = utilityRecord.id
    const dashboardUrl = `/api/utilities/dashboard/${utilityId}`

    // 3. Apply PII redaction for safety
    let redactedCsv = csvData
    try {
      const { defaultPiiRedactor } = await import("@/lib/pii-redactor")
      const lines = csvData.split("\n").slice(0, 51)
      redactedCsv = defaultPiiRedactor.redactCsvData(lines.join("\n"), {
        preserveHeaders: true,
        maxRows: 50,
      })
    } catch {
      redactedCsv = csvData.split("\n").slice(0, 50).join("\n")
    }

    // 4. Synthesize interactive dashboard using Gemini
    let dashboardHtml = ""
    let chartsCount = 4

    try {
      console.log(`[Utilities Upload] Generating AI Dashboard for: ${fileName}`)
      const res = await generateInteractiveDashboardUI({
        csvSample: redactedCsv,
        fileName,
      })
      dashboardHtml = res.html
      chartsCount = res.chartsCount || 4
    } catch (aiErr) {
      console.warn("[Utilities Upload] Gemini AI generation error, generating structured fallback:", aiErr)
      dashboardHtml = generateFallbackDashboardHtml(fileName, csvData)
    }

    // Ensure valid and complete HTML with closing tags and chart execution
    const isHtmlComplete =
      Boolean(dashboardHtml) &&
      dashboardHtml.includes("<html") &&
      dashboardHtml.includes("</html>") &&
      dashboardHtml.includes("new Chart")

    if (!isHtmlComplete) {
      console.warn("[Utilities Upload] HTML incomplete or missing charts, using robust fallback")
      dashboardHtml = generateFallbackDashboardHtml(fileName, csvData)
    }

    // 5. Update record to ready
    await supabaseAdmin
      .from("utilities")
      .update({
        status: "ready",
        generated_code: dashboardHtml,
        dashboard_url: dashboardUrl,
        charts_count: chartsCount,
        error_message: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", utilityId)

    if (userId) {
      await createServerNotifications(supabaseAdmin, [
        {
          userId,
          eventKey: `dashboard-ready-${utilityId}`,
          type: "dashboard-ready",
          title: "Analytics Dashboard Ready",
          description: `"${fileName}" was analyzed with ${chartsCount} chart${chartsCount === 1 ? "" : "s"}.`,
          targetTab: "utilities",
          targetId: utilityId,
        },
      ])
    }

    return NextResponse.json({
      success: true,
      utility: {
        id: utilityId,
        name: fileName,
        size: formattedDisplaySize,
        uploadedAt: "Just now",
        charts: chartsCount,
        status: "ready",
        dashboardUrl,
        fileLink: storagePath,
        generatedCode: dashboardHtml,
      },
      dashboardUrl,
      generatedCode: dashboardHtml,
    })
  } catch (error: any) {
    console.error("[Utilities Upload] Unexpected error:", error)
    return NextResponse.json(
      { error: error?.message || "Failed to process upload" },
      { status: 500 }
    )
  }
  })
}
