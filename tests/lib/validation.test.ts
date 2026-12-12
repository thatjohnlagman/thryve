import { describe, expect, it } from "vitest"

import {
  isLoginFormComplete,
  isRegisterFormComplete,
  isValidEmail,
  isValidOtpCode,
  normalizeOtpCode,
  validatePasswordChangeInput,
} from "@/lib/validation"

describe("isValidEmail", () => {
  it("accepts ordinary addresses", () => {
    expect(isValidEmail("ana@example.com")).toBe(true)
    expect(isValidEmail("juan.delacruz+tag@sub.bank.example.co.uk")).toBe(true)
  })

  it("rejects malformed addresses", () => {
    for (const value of [
      "",
      "not-an-email",
      "missing@tld",
      "two @at.signs.com",
      "space inside@example.com",
      "trailing@example.com ",
      "@example.com",
      "user@.com",
    ]) {
      expect(isValidEmail(value), value).toBe(false)
    }
  })
})

describe("isRegisterFormComplete", () => {
  const valid = {
    firstName: "Ana",
    lastName: "Reyes",
    email: "ana@example.com",
    department: "product",
    password: "s3cret!",
    confirm: "s3cret!",
    agreed: true,
  }

  it("accepts a fully valid form", () => {
    expect(isRegisterFormComplete(valid)).toBe(true)
  })

  it("requires every field to be filled", () => {
    expect(isRegisterFormComplete({ ...valid, firstName: "  " })).toBe(false)
    expect(isRegisterFormComplete({ ...valid, lastName: "" })).toBe(false)
    expect(isRegisterFormComplete({ ...valid, email: "" })).toBe(false)
    expect(isRegisterFormComplete({ ...valid, department: "" })).toBe(false)
    expect(isRegisterFormComplete({ ...valid, password: "" })).toBe(false)
    expect(isRegisterFormComplete({ ...valid, confirm: "" })).toBe(false)
  })

  it("requires the passwords to match", () => {
    expect(isRegisterFormComplete({ ...valid, confirm: "s3cret" })).toBe(false)
  })

  it("requires a valid email", () => {
    expect(isRegisterFormComplete({ ...valid, email: "ana(at)example.com" })).toBe(false)
  })

  it("requires the terms checkbox", () => {
    expect(isRegisterFormComplete({ ...valid, agreed: false })).toBe(false)
  })
})

describe("isLoginFormComplete", () => {
  it("requires a valid email and a non-empty password", () => {
    expect(isLoginFormComplete("ana@example.com", "hunter2")).toBe(true)
  })

  it("rejects an incomplete form", () => {
    expect(isLoginFormComplete("ana@example.com", "   ")).toBe(false)
    expect(isLoginFormComplete("not-an-email", "hunter2")).toBe(false)
    expect(isLoginFormComplete("", "")).toBe(false)
  })
})

describe("OTP code validation", () => {
  it("normalizes whitespace out of OTP tokens", () => {
    expect(normalizeOtpCode(" 123 456 ")).toBe("123456")
  })

  it("accepts 6 to 8 numeric digits and rejects invalid tokens", () => {
    expect(isValidOtpCode("042819")).toBe(true)
    expect(isValidOtpCode("89457783")).toBe(true)
    expect(isValidOtpCode("123 456")).toBe(true)
    expect(isValidOtpCode("12345")).toBe(false)
    expect(isValidOtpCode("123456789")).toBe(false)
    expect(isValidOtpCode("12ab56")).toBe(false)
    expect(isValidOtpCode("")).toBe(false)
  })
})

describe("validatePasswordChangeInput", () => {
  it("validates current password, minimum length, difference, and confirmation match", () => {
    expect(
      validatePasswordChangeInput({ currentPassword: "", newPassword: "newpass1", confirmPassword: "newpass1" }),
    ).toEqual({ ok: false, error: "Current password is required." })

    expect(
      validatePasswordChangeInput({ currentPassword: "oldpass", newPassword: "123", confirmPassword: "123" }),
    ).toEqual({ ok: false, error: "New password must be at least 6 characters long." })

    expect(
      validatePasswordChangeInput({ currentPassword: "samepass", newPassword: "samepass", confirmPassword: "samepass" }),
    ).toEqual({ ok: false, error: "New password must be different from your current password." })

    expect(
      validatePasswordChangeInput({ currentPassword: "oldpass", newPassword: "newpass1", confirmPassword: "newpass2" }),
    ).toEqual({ ok: false, error: "New passwords do not match." })

    expect(
      validatePasswordChangeInput({ currentPassword: "oldpass", newPassword: "newpass1", confirmPassword: "newpass1" }),
    ).toEqual({ ok: true })
  })
})
