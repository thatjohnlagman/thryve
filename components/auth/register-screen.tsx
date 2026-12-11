"use client"
import { useEffect, useMemo, useState } from "react"
import type React from "react"
import { supabase } from "@/lib/supabase"
import { REGEXP_ONLY_DIGITS } from "input-otp"

// Removed Link import as it's no longer needed for the "Sign In" button
import { ArrowLeft, Building2, Eye, EyeOff, Mail, RefreshCw } from "lucide-react"

import { Input } from "@/components/ui/input"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/components/ui/select"
import { isRegisterFormComplete, isValidEmail, isValidOtpCode } from "@/lib/validation"

async function establishSession(session: { access_token: string; refresh_token: string }) {
  const { error: sessionError } = await supabase.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  })

  if (sessionError) {
    console.error("Error setting session:", sessionError)
    throw new Error("Failed to establish session")
  }
}

interface RegisterScreenProps {
  onRegister: () => void
  onSwitchToLogin: () => void
}

export default function RegisterScreen({ onRegister, onSwitchToLogin }: RegisterScreenProps) {
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [email, setEmail] = useState("")
  const [department, setDepartment] = useState("product")
  const [password, setPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [agreed, setAgreed] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState("")
  const [success, setSuccess] = useState("")

  const [showPw, setShowPw] = useState(false)
  const [showPw2, setShowPw2] = useState(false)

  const [step, setStep] = useState<"form" | "verify-otp">("form")
  const [otpCode, setOtpCode] = useState("")
  const [pendingEmail, setPendingEmail] = useState("")
  const [resendCooldown, setResendCooldown] = useState(0)
  const [isResending, setIsResending] = useState(false)

  useEffect(() => {
    if (resendCooldown <= 0) return
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [resendCooldown])

  const isFormComplete = useMemo(
    () => isRegisterFormComplete({ firstName, lastName, email, department, password, confirm, agreed }),
    [firstName, lastName, email, department, password, confirm, agreed],
  )

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isFormComplete || isLoading) return

    setIsLoading(true)
    setError("")
    setSuccess("")

    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: email.trim(),
          password: password,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          department: department,
          redirectTo: typeof window !== "undefined" ? window.location.origin : undefined,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || "Registration failed")
      }

      console.log("Registration successful:", data)

      // If we have a session, set it in the Supabase client
      if (data.session) {
        await establishSession(data.session)
        console.log("Session established successfully")
      }

      // Check if email confirmation is required
      if (data.user && !data.user.emailConfirmed) {
        const targetEmail = data.user.email || email.trim()
        setPendingEmail(targetEmail)
        setOtpCode("")
        setResendCooldown(60)
        setStep("verify-otp")
        setSuccess(`We sent a 6-digit verification code to ${targetEmail}.`)
        // Don't call onRegister yet - wait for OTP verification
      } else {
        // User is automatically confirmed, proceed to authenticated state
        onRegister()
      }
    } catch (err) {
      console.error("Registration error:", err)
      setError(err instanceof Error ? err.message : "Registration failed. Please try again.")
    } finally {
      setIsLoading(false)
    }
  }

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!isValidOtpCode(otpCode) || isLoading) return

    const targetEmail = pendingEmail || email.trim()
    setIsLoading(true)
    setError("")
    setSuccess("")

    try {
      const response = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: targetEmail,
          token: otpCode,
        }),
      })

      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || "Invalid or expired verification code")
      }

      if (data.session) {
        await establishSession(data.session)
      } else if (password) {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: targetEmail,
          password,
        })
        if (signInError) {
          onSwitchToLogin()
          return
        }
      }

      onRegister()
    } catch (err) {
      console.error("OTP verification error:", err)
      setError(err instanceof Error ? err.message : "Verification failed. Please try again.")
    } finally {
      setIsLoading(false)
    }
  }

  const handleResendOtp = async () => {
    if (resendCooldown > 0 || isResending || isLoading) return

    const targetEmail = pendingEmail || email.trim()
    setIsResending(true)
    setError("")
    setSuccess("")

    try {
      const response = await fetch("/api/auth/resend-otp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: targetEmail,
          redirectTo: typeof window !== "undefined" ? window.location.origin : undefined,
        }),
      })

      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || "Failed to resend verification code")
      }

      setResendCooldown(60)
      setSuccess(`A new 6-digit verification code was sent to ${targetEmail}.`)
    } catch (err) {
      console.error("Resend OTP error:", err)
      setError(err instanceof Error ? err.message : "Could not resend code. Please try again.")
    } finally {
      setIsResending(false)
    }
  }

  return (
    <main className="relative min-h-dvh w-full overflow-hidden">
      {/* Background image (no stretch) */}
      <img
        src="/assets/Lucky.svg"
        alt="Background of people collaborating"
        className="pointer-events-none absolute inset-0 h-full w-full object-cover"
      />
      {/* Overlay goes fully white at the bottom; tuned for small screens */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_bottom,rgba(255,255,255,0.85)_0%,rgba(255,255,255,0.82)_55%,rgba(255,255,255,0.9)_70%,rgba(255,255,255,1)_85%)]"
      />

      {/* Content */}
      <div className="relative z-10 mx-auto flex min-h-dvh w-full max-w-[480px] flex-col px-4">
        {/* Header */}
        <header className="flex flex-col items-center justify-center pt-6 sm:pt-8">
          <img
            src="/assets/thryvewithus.svg"
            alt="thryve with Us"
            className="mx-auto h-auto w-[clamp(170px,50vw,240px)]"
          />
          <h1
            className="mt-4 bg-gradient-to-r from-red-600 via-orange-500 to-yellow-400 bg-clip-text text-[clamp(24px,7vw,36px)] font-extrabold tracking-tight text-transparent"
            aria-label={step === "verify-otp" ? "Verify Your Email" : "Get Started"}
          >
            {step === "verify-otp" ? "Verify Your Email" : "Get Started"}
          </h1>
        </header>

        {/* Error/Success Messages */}
        {error && (
          <div className="mt-4 p-3 bg-red-50 border border-red-200 rounded-lg">
            <p className="text-sm text-red-600">{error}</p>
          </div>
        )}
        {success && (
          <div className="mt-4 p-3 bg-green-50 border border-green-200 rounded-lg">
            <p className="text-sm text-green-600">{success}</p>
          </div>
        )}

        {step === "verify-otp" ? (
          <form
            onSubmit={handleVerifyOtp}
            className="relative z-20 mt-6 mb-4 grid gap-5 rounded-3xl border border-white/60 bg-white/85 p-5 shadow-lg backdrop-blur-sm sm:p-6"
          >
            <div className="text-center">
              <p className="text-sm text-zinc-700">
                {"Enter the 6-digit code sent to "}
                <span className="font-semibold text-zinc-900">{pendingEmail || email.trim()}</span>
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {"Check your inbox or spam folder. You can also use the confirmation link inside the email."}
              </p>
            </div>

            <div className="flex justify-center py-1">
              <InputOTP
                maxLength={6}
                pattern={REGEXP_ONLY_DIGITS}
                value={otpCode}
                onChange={setOtpCode}
                disabled={isLoading}
                autoFocus
                autoComplete="one-time-code"
                aria-label="6-digit verification code"
              >
                <InputOTPGroup className="gap-1.5 sm:gap-2">
                  {[0, 1, 2, 3, 4, 5].map((index) => (
                    <InputOTPSlot
                      key={index}
                      index={index}
                      className="h-12 w-10 rounded-xl border border-zinc-300 bg-white text-base font-semibold text-zinc-900 shadow-xs first:rounded-xl last:rounded-xl sm:h-13 sm:w-12 sm:text-lg"
                    />
                  ))}
                </InputOTPGroup>
              </InputOTP>
            </div>

            <button
              type="submit"
              disabled={!isValidOtpCode(otpCode) || isLoading}
              className={[
                "h-[clamp(42px,10.8vw,48px)] w-full rounded-full text-[clamp(14px,4vw,16px)] font-semibold text-white shadow-sm transition-all",
                isValidOtpCode(otpCode) && !isLoading
                  ? "bg-[#CF0306] hover:bg-[#B00205] hover:shadow-lg cursor-pointer"
                  : "bg-[#CF0306]/60 cursor-not-allowed",
              ].join(" ")}
            >
              {isLoading ? "Verifying..." : "Verify Email"}
            </button>

            <div className="flex items-center justify-between gap-2 text-xs sm:text-sm">
              <button
                type="button"
                onClick={() => {
                  setStep("form")
                  setOtpCode("")
                  setError("")
                  setSuccess("")
                }}
                disabled={isLoading || isResending}
                className="inline-flex items-center gap-1.5 font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer disabled:opacity-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                {"Back to sign up"}
              </button>

              <button
                type="button"
                onClick={handleResendOtp}
                disabled={resendCooldown > 0 || isResending || isLoading}
                className="inline-flex items-center gap-1.5 font-semibold text-[#CF0306] hover:underline cursor-pointer disabled:text-zinc-400 disabled:no-underline disabled:cursor-not-allowed"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isResending ? "animate-spin" : ""}`} />
                {isResending
                  ? "Sending..."
                  : resendCooldown > 0
                    ? `Resend in ${resendCooldown}s`
                    : "Resend code"}
              </button>
            </div>
          </form>
        ) : (
        /* Form */
        <form onSubmit={handleSubmit} className="mt-5 mb-3 grid gap-4 sm:mt-6 sm:gap-5">
          {/* First / Last Name side-by-side (stay on one row) */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="firstName" className="text-[clamp(12px,3.4vw,14px)] text-zinc-800">
                {"First Name"}
              </Label>
              <Input
                id="firstName"
                placeholder="First Name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                disabled={isLoading}
                className="h-[clamp(40px,10.5vw,48px)] rounded-full border-white/60 bg-white/80 text-[clamp(14px,3.8vw,16px)] placeholder:opacity-70 disabled:opacity-50"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lastName" className="text-[clamp(12px,3.4vw,14px)] text-zinc-800">
                {"Last Name"}
              </Label>
              <Input
                id="lastName"
                placeholder="Last Name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                disabled={isLoading}
                className="h-[clamp(40px,10.5vw,48px)] rounded-full border-white/60 bg-white/80 text-[clamp(14px,3.8vw,16px)] placeholder:opacity-70 disabled:opacity-50"
              />
            </div>
          </div>

          {/* Email */}
          <div className="grid gap-1.5">
            <Label htmlFor="email" className="text-[clamp(12px,3.4vw,14px)] text-zinc-800">
              {"Work Email Address"}
            </Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-[clamp(14px,3.8vw,16px)] w-[clamp(14px,3.8vw,16px)] -translate-y-1/2 text-zinc-500" />
              <Input
                id="email"
                type="email"
                placeholder="name@iskolarngbayan.pup.edu.ph"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={isLoading}
                aria-invalid={email.length > 0 ? !isValidEmail(email) : false}
                className="h-[clamp(40px,10.5vw,48px)] w-full rounded-full border-white/60 bg-white/80 pl-9 text-[clamp(14px,3.8vw,16px)] placeholder:opacity-70 disabled:opacity-50"
              />
            </div>
          </div>

          {/* Department (full width) */}
          <div className="grid gap-1.5">
            <Label htmlFor="department" className="text-[clamp(12px,3.4vw,14px)] text-zinc-800">
              {"Department"}
            </Label>
            <div className="relative">
              <Building2 className="pointer-events-none absolute left-3 top-1/2 h-[clamp(14px,3.8vw,16px)] w-[clamp(14px,3.8vw,16px)] -translate-y-1/2 text-zinc-500" />
              <Select value={department} onValueChange={(v) => setDepartment(v)} disabled={isLoading}>
                <SelectTrigger
                  id="department"
                  className="h-[clamp(44px,11.2vw,52px)] w-full rounded-full border-white/60 bg-white/80 pl-9 pr-8 text-left text-[clamp(14px,3.8vw,16px)] disabled:opacity-50"
                >
                  <SelectValue placeholder="Product Management" />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-56 z=100">
                  <SelectItem value="product">{"Product Management"}</SelectItem>
                  <SelectItem value="engineering">{"Engineering"}</SelectItem>
                  <SelectItem value="design">{"Design"}</SelectItem>
                  <SelectItem value="marketing">{"Marketing"}</SelectItem>
                  <SelectItem value="sales">{"Sales"}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Password */}
          <div className="grid gap-1.5">
            <Label htmlFor="password" className="text-[clamp(12px,3.4vw,14px)] text-zinc-800">
              {"Password"}
            </Label>
            <div className="relative">
              <Input
                id="password"
                type={showPw ? "text" : "password"}
                placeholder="Enter Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={isLoading}
                className="h-[clamp(40px,10.5vw,48px)] rounded-full border-white/60 bg-white/80 pr-10 text-[clamp(14px,3.8vw,16px)] placeholder:opacity-70 disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPw((s) => !s)}
                disabled={isLoading}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-600 z-30 cursor-pointer disabled:opacity-50"
                aria-label={showPw ? "Hide password" : "Show password"}
              >
                {showPw ? (
                  <EyeOff className="h-[clamp(14px,3.8vw,16px)] w-[clamp(14px,3.8vw,16px)]" />
                ) : (
                  <Eye className="h-[clamp(14px,3.8vw,16px)] w-[clamp(14px,3.8vw,16px)]" />
                )}
              </button>
            </div>
          </div>

          {/* Confirm Password */}
          <div className="grid gap-1.5">
            <Label htmlFor="confirmPassword" className="text-[clamp(12px,3.4vw,14px)] text-zinc-800">
              {"Confirm Password"}
            </Label>
            <div className="relative">
              <Input
                id="confirmPassword"
                type={showPw2 ? "text" : "password"}
                placeholder="Confirm Password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                disabled={isLoading}
                className="h-[clamp(40px,10.5vw,48px)] rounded-full border-white/60 bg-white/80 pr-10 text-[clamp(14px,3.8vw,16px)] placeholder:opacity-70 disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPw2((s) => !s)}
                disabled={isLoading}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-600 z-30 cursor-pointer disabled:opacity-50"
                aria-label={showPw2 ? "Hide confirm password" : "Show confirm password"}
              >
                {showPw2 ? (
                  <EyeOff className="h-[clamp(14px,3.8vw,16px)] w-[clamp(14px,3.8vw,16px)]" />
                ) : (
                  <Eye className="h-[clamp(14px,3.8vw,16px)] w-[clamp(14px,3.8vw,16px)]" />
                )}
              </button>
            </div>
          </div>

          {/* Terms unit */}
          <div className="max-w-[95%] self-start">
            <div className="grid grid-cols-[auto_1fr] items-center gap-x-3">
              {/* checkbox column */}
              <div className="self-start">
                <Checkbox
                  id="agree"
                  className="mt-0 border-black shrink-0"
                  checked={agreed}
                  onCheckedChange={(v) => setAgreed(Boolean(v))}
                  disabled={isLoading}
                />
              </div>

              {/* text column (block so wraps inside column 2 only) */}
              <Label
                htmlFor="agree"
                className="block cursor-pointer select-none text-zinc-700 text-[12px] sm:text-[13px] leading-tight"
              >
                I agree the{" "}
                <a
                  href="/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-red-600 underline underline-offset-2"
                >
                  Terms &amp; Conditions
                </a>{" "}
                and{" "}
                <a
                  href="/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold text-red-600 underline underline-offset-2"
                >
                  privacy policy
                </a>
              </Label>
            </div>
          </div>

          {/* CTA Button: only highlighted when valid; softer gray by default */}
          <button
            type="submit"
            disabled={!isFormComplete || isLoading}
            className={[
              "my-0 h-[clamp(42px,10.8vw,48px)] w-full rounded-full text-[clamp(14px,4vw,16px)] font-semibold shadow-sm transition-all relative z-20",
              "disabled:cursor-not-allowed",
              isFormComplete && !isLoading
                ? "bg-[#CF0306] text-white hover:bg-[#B00205] hover:shadow-lg cursor-pointer"
                : "bg-[#CF0306] text-white cursor-not-allowed",
            ].join(" ")}
          >
            {isLoading ? "Creating Account..." : "Create Account"}
          </button>
        </form>
        )}

        {/* Bottom spacing scales with mascot height on mobile */}
        <p className="relative z-20 mb-[clamp(140px,28vw,240px)] flex justify-center text-center text-sm text-zinc-700">
          <span className="inline-block rounded-full bg-white/85 px-4 py-1.5 shadow-xs backdrop-blur-sm">
            {"Already have an account? "}
            <button
              type="button"
              onClick={onSwitchToLogin}
              disabled={isLoading}
              className="font-semibold text-sky-600 underline cursor-pointer disabled:opacity-50"
            >
              {"Sign In"}
            </button>
          </span>
        </p>
      </div>

      {/* Footer illustration — ellipse L➜R and mascot hugs right; matches login-screen */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-0">
        <div className="relative">
          <img
            src="/assets/Ellipse_202.svg"
            alt="Decorative curved footer shape"
            className="absolute bottom-0 left-0 w-[120%] max-w-none"
          />
          <img
            src="/assets/HAPPIER.svg"
            alt="Winking mascot"
            className="absolute bottom-0 right-0 z-10 h-[210px] w-auto sm:h-[230px]"
          />
        </div>
      </div>
    </main>
  )
}
