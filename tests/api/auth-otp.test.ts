import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@/lib/supabase", async () => {
  const { supabaseMock } = await import("../helpers/supabase-mock")
  return { supabase: supabaseMock.client, createClient: () => supabaseMock.client }
})

import { supabaseMock } from "../helpers/supabase-mock"
import { POST as verifyOtpPOST } from "@/app/api/auth/verify-otp/route"
import { POST as resendOtpPOST } from "@/app/api/auth/resend-otp/route"

function jsonRequest(url: string, body: unknown, headers?: Record<string, string>) {
  return new NextRequest(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  })
}

describe("POST /api/auth/verify-otp", () => {
  beforeEach(() => supabaseMock.reset())

  it("returns 400 when email or token is missing", async () => {
    const res1 = await verifyOtpPOST(jsonRequest("http://localhost/api/auth/verify-otp", { email: "ada@example.com" }))
    expect(res1.status).toBe(400)
    expect(await res1.json()).toEqual({ error: "Email and verification code are required" })

    const res2 = await verifyOtpPOST(jsonRequest("http://localhost/api/auth/verify-otp", { token: "123456" }))
    expect(res2.status).toBe(400)
    expect(supabaseMock.auth.verifyOtp).not.toHaveBeenCalled()
  })

  it("returns 400 for an invalid email", async () => {
    const res = await verifyOtpPOST(
      jsonRequest("http://localhost/api/auth/verify-otp", { email: "bad-email", token: "123456" }),
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Invalid email format" })
  })

  it("returns 400 when the token is not 6 to 8 digits", async () => {
    const res = await verifyOtpPOST(
      jsonRequest("http://localhost/api/auth/verify-otp", { email: "ada@example.com", token: "123" }),
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Verification code must be 6 to 8 digits" })
    expect(supabaseMock.auth.verifyOtp).not.toHaveBeenCalled()
  })

  it("verifies an 8-digit signup OTP and returns user + session", async () => {
    const user = { id: "user-1", email: "ada@example.com", email_confirmed_at: "2026-12-11T00:00:00Z" }
    const session = { access_token: "acc-tok", refresh_token: "ref-tok" }
    supabaseMock.auth.verifyOtp.mockResolvedValue({ data: { user, session }, error: null })

    const res = await verifyOtpPOST(
      jsonRequest("http://localhost/api/auth/verify-otp", {
        email: " ada@example.com ",
        token: " 8945 7783 ",
      }),
    )

    expect(res.status).toBe(200)
    expect(supabaseMock.auth.verifyOtp).toHaveBeenCalledWith({
      email: "ada@example.com",
      token: "89457783",
      type: "signup",
    })
    expect(await res.json()).toEqual({
      message: "Email verified successfully!",
      user: { id: "user-1", email: "ada@example.com", emailConfirmed: true },
      session,
    })
  })

  it("forwards Supabase invalid/expired OTP error with 400", async () => {
    supabaseMock.auth.verifyOtp.mockResolvedValue({
      data: { user: null, session: null },
      error: { message: "Token has expired or is invalid" },
    })

    const res = await verifyOtpPOST(
      jsonRequest("http://localhost/api/auth/verify-otp", { email: "ada@example.com", token: "999999" }),
    )

    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Token has expired or is invalid" })
  })
})

describe("POST /api/auth/resend-otp", () => {
  beforeEach(() => supabaseMock.reset())

  it("returns 400 when email is missing or malformed", async () => {
    const missing = await resendOtpPOST(jsonRequest("http://localhost/api/auth/resend-otp", {}))
    expect(missing.status).toBe(400)
    expect(await missing.json()).toEqual({ error: "Email is required" })

    const invalid = await resendOtpPOST(jsonRequest("http://localhost/api/auth/resend-otp", { email: "nope" }))
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toEqual({ error: "Invalid email format" })
    expect(supabaseMock.auth.resend).not.toHaveBeenCalled()
  })

  it("resends signup confirmation email with dynamic origin emailRedirectTo", async () => {
    supabaseMock.auth.resend.mockResolvedValue({ data: {}, error: null })

    const res = await resendOtpPOST(
      jsonRequest(
        "https://thryve-datawave.vercel.app/api/auth/resend-otp",
        {
          email: " ada@example.com ",
          redirectTo: "https://thryve-datawave.vercel.app",
        },
        { origin: "https://thryve-datawave.vercel.app" },
      ),
    )

    expect(res.status).toBe(200)
    expect(supabaseMock.auth.resend).toHaveBeenCalledWith({
      type: "signup",
      email: "ada@example.com",
      options: { emailRedirectTo: "https://thryve-datawave.vercel.app/" },
    })
    expect(await res.json()).toEqual({
      message: "Verification code resent! Please check your email.",
    })
  })

  it("returns 429 when Supabase rate-limits resend requests", async () => {
    supabaseMock.auth.resend.mockResolvedValue({
      data: null,
      error: { message: "For security purposes, you can only request this after 60 seconds.", status: 429 },
    })

    const res = await resendOtpPOST(
      jsonRequest("http://localhost/api/auth/resend-otp", { email: "ada@example.com" }),
    )

    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({
      error: "For security purposes, you can only request this after 60 seconds.",
    })
  })
})
