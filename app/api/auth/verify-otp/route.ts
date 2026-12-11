import { type NextRequest, NextResponse } from "next/server"
import { supabase } from "@/lib/supabase"
import { isValidEmail, isValidOtpCode, normalizeOtpCode } from "@/lib/validation"

/** Verifies a 6-8 digit signup OTP code via Supabase Auth and returns the new session. */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const email = typeof body?.email === "string" ? body.email.trim() : ""
    const rawToken = typeof body?.token === "string" ? body.token : ""
    const token = normalizeOtpCode(rawToken)

    if (!email || !token) {
      return NextResponse.json({ error: "Email and verification code are required" }, { status: 400 })
    }

    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "Invalid email format" }, { status: 400 })
    }

    if (!isValidOtpCode(token)) {
      return NextResponse.json({ error: "Verification code must be 6 to 8 digits" }, { status: 400 })
    }

    const { data, error } = await supabase.auth.verifyOtp({
      email,
      token,
      type: "signup",
    })

    if (error) {
      console.error("Supabase OTP verification error:", error)
      return NextResponse.json({ error: error.message }, { status: 400 })
    }

    if (!data.user) {
      return NextResponse.json({ error: "Verification failed - invalid response" }, { status: 400 })
    }

    return NextResponse.json({
      message: "Email verified successfully!",
      user: {
        id: data.user.id,
        email: data.user.email,
        emailConfirmed: data.user.email_confirmed_at !== null,
      },
      session: data.session ?? null,
    })
  } catch (error) {
    console.error("Verify OTP endpoint error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
