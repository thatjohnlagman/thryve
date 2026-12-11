import { type NextRequest, NextResponse } from "next/server"
import { supabase } from "@/lib/supabase"
import { resolveAuthRedirectUrl } from "@/lib/auth-redirect"
import { isValidEmail } from "@/lib/validation"

/** Resends the signup confirmation email (including OTP token) for an unconfirmed account. */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const email = typeof body?.email === "string" ? body.email.trim() : ""
    const redirectTo = typeof body?.redirectTo === "string" ? body.redirectTo : undefined

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 })
    }

    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "Invalid email format" }, { status: 400 })
    }

    const emailRedirectTo = resolveAuthRedirectUrl(request, redirectTo)

    const { error } = await supabase.auth.resend({
      type: "signup",
      email,
      options: { emailRedirectTo },
    })

    if (error) {
      console.error("Supabase resend OTP error:", error)
      const status = (error as { status?: number }).status === 429 ? 429 : 400
      return NextResponse.json({ error: error.message }, { status })
    }

    return NextResponse.json({
      message: "Verification code resent! Please check your email.",
    })
  } catch (error) {
    console.error("Resend OTP endpoint error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
