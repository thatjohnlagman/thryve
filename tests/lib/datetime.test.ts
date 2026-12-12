import { describe, expect, it } from "vitest"
import {
  APP_TIME_ZONE,
  formatDatePH,
  formatDateTimePH,
  formatFullDatePH,
  formatFullDateTimePH,
  formatShortDatePH,
  formatTimePH,
  getManilaDateKey,
} from "@/lib/datetime"

describe("Asia/Manila datetime formatters", () => {
  it("uses Asia/Manila as the application timezone", () => {
    expect(APP_TIME_ZONE).toBe("Asia/Manila")
  })

  it("converts UTC timestamps accurately to Asia/Manila (UTC+8)", () => {
    // 2026-12-11T16:30:00Z = 2026-12-12 00:30 AM in Manila (next calendar day)
    const utcTimestamp = "2026-12-11T16:30:00.000Z"

    expect(formatTimePH(utcTimestamp)).toBe("12:30 AM")
    expect(formatDatePH(utcTimestamp)).toBe("Dec 12, 2026")
    expect(formatShortDatePH(utcTimestamp)).toBe("Dec 12")
    expect(formatDateTimePH(utcTimestamp)).toBe("Dec 12, 12:30 AM")
    expect(formatFullDatePH(utcTimestamp)).toBe("Saturday, December 12, 2026")
    expect(formatFullDateTimePH(utcTimestamp)).toBe("Dec 12, 2026, 12:30 AM PHT")
    expect(getManilaDateKey(utcTimestamp)).toBe("2026-12-12")
  })

  it("returns fallback cleanly on null or invalid inputs", () => {
    expect(formatTimePH(null, "--")).toBe("--")
    expect(formatDatePH("not-a-date", "Unknown")).toBe("Unknown")
    expect(getManilaDateKey("bad")).toBe("")
  })
})
