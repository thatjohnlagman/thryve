import { GoogleGenerativeAI } from "@google/generative-ai"
import { type NextRequest, NextResponse } from "next/server"
import { maskApiKey } from "@/lib/custom-api-keys"
import { getGeminiPoolStatus, markKeyQuotaExceeded } from "@/lib/gemini"
import { runWithRequestCustomKeys } from "@/lib/server-key-context"
import { getTavilyPoolStatus, isTavilyQuotaOrAuthStatus, markTavilyKeyLimited } from "@/lib/tavily"

export const dynamic = "force-dynamic"

const PROBE_TIMEOUT_MS = 10_000

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Validation request timed out")), ms)
  })
  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function GET(request: NextRequest) {
  return runWithRequestCustomKeys(request.headers, async () => {
    return NextResponse.json({
      gemini: getGeminiPoolStatus(),
      tavily: getTavilyPoolStatus(),
      updatedAt: new Date().toISOString(),
    })
  })
}

export async function POST(request: NextRequest) {
  return runWithRequestCustomKeys(request.headers, async () => {
    try {
      const body = await request.json()
      const provider = body?.provider
      const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : ""

      if (provider !== "gemini" && provider !== "tavily") {
        return NextResponse.json({ error: "Invalid provider" }, { status: 400 })
      }
      if (!apiKey || apiKey.length < 8) {
        return NextResponse.json({ error: "Please enter a valid API key" }, { status: 400 })
      }

      const maskedKey = maskApiKey(apiKey)

      if (provider === "gemini") {
        const genAI = new GoogleGenerativeAI(apiKey)
        const probeModels = Array.from(
          new Set(
            [process.env.GEMINI_MODEL?.trim(), "gemini-3.5-flash-lite", "gemini-flash-lite-latest"].filter(
              (m): m is string => Boolean(m),
            ),
          ),
        )

        let lastErrorMessage = ""
        let sawBusy = false

        for (const modelName of probeModels) {
          try {
            const model = genAI.getGenerativeModel({ model: modelName })
            await withTimeout(
              model.generateContent({
                contents: [{ role: "user", parts: [{ text: "OK" }] }],
                generationConfig: { maxOutputTokens: 8 },
              }),
              PROBE_TIMEOUT_MS,
            )
            return NextResponse.json({
              valid: true,
              limitHit: false,
              maskedKey,
              status: "ready",
            })
          } catch (err: any) {
            const status = err?.status ?? err?.response?.status
            const msg = String(err?.message || err || "")
            lastErrorMessage = msg

            const isInvalid =
              status === 400 ||
              status === 401 ||
              status === 403 ||
              /api_key_invalid|api key not valid|invalid api key|permission denied/i.test(msg)
            if (isInvalid) {
              return NextResponse.json({
                valid: false,
                limitHit: false,
                maskedKey,
                status: "invalid",
                error: "Invalid or unauthorized Gemini API key.",
              })
            }

            const isQuota =
              status === 429 ||
              /quota|resource_exhausted|rate limit|too many requests|exceeded/i.test(msg)
            if (isQuota) {
              markKeyQuotaExceeded(apiKey)
              return NextResponse.json({
                valid: true,
                limitHit: true,
                maskedKey,
                status: "limit_hit",
                error: "Gemini API key hit its rate/quota limit (429). Added to rotation with cooldown.",
              })
            }

            if (status === 503 || /503|high demand|overloaded|timed out/i.test(msg)) {
              sawBusy = true
              continue
            }
          }
        }

        if (sawBusy) {
          return NextResponse.json({
            valid: true,
            limitHit: false,
            maskedKey,
            status: "ready",
            warning: "Gemini endpoint is temporarily busy (503). Key saved for rotation.",
          })
        }

        return NextResponse.json({
          valid: false,
          limitHit: false,
          maskedKey,
          status: "error",
          error: lastErrorMessage || "Could not validate Gemini API key.",
        })
      }

      // provider === "tavily"
      const response = await withTimeout(
        fetch("https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: apiKey,
            query: "technology",
            max_results: 1,
          }),
        }),
        PROBE_TIMEOUT_MS,
      )

      if (response.ok) {
        return NextResponse.json({
          valid: true,
          limitHit: false,
          maskedKey,
          status: "ready",
        })
      }

      const errorText = await response.text().catch(() => "")

      if (response.status === 401 || response.status === 403) {
        return NextResponse.json({
          valid: false,
          limitHit: false,
          maskedKey,
          status: "invalid",
          error: "Invalid or unauthorized Tavily API key.",
        })
      }

      if (isTavilyQuotaOrAuthStatus(response.status, errorText)) {
        markTavilyKeyLimited(apiKey)
        return NextResponse.json({
          valid: true,
          limitHit: true,
          maskedKey,
          status: "limit_hit",
          error: "Tavily API key reached its usage or rate limit. Added to rotation with cooldown.",
        })
      }

      return NextResponse.json({
        valid: false,
        limitHit: false,
        maskedKey,
        status: "error",
        error: `Tavily validation returned HTTP ${response.status}`,
      })
    } catch (error: any) {
      return NextResponse.json(
        {
          valid: false,
          limitHit: false,
          status: "error",
          error: error?.message || "Failed to validate API key",
        },
        { status: 500 },
      )
    }
  })
}
