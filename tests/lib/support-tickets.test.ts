import { describe, expect, it } from "vitest"
import {
  buildSupportTicketEmailHtml,
  escapeHtml,
  generateTicketId,
  validateSupportTicketInput,
} from "@/lib/support-tickets"

describe("support ticket helpers", () => {
  it("generates TKT-XXXXXX IDs", () => {
    const id = generateTicketId()
    expect(id).toMatch(/^TKT-[A-Z0-9]{6}$/)
  })

  it("validates email, subject, optional description, and category fallback", () => {
    expect(validateSupportTicketInput({ email: "", subject: "Help" })).toEqual({
      ok: false,
      error: "Please enter your email address.",
    })
    expect(validateSupportTicketInput({ email: "bad", subject: "Help" })).toEqual({
      ok: false,
      error: "Please enter a valid email address.",
    })
    expect(validateSupportTicketInput({ email: "ada@example.com", subject: "Hi" })).toEqual({
      ok: false,
      error: "Subject must be at least 3 characters.",
    })

    const ok = validateSupportTicketInput({
      email: " ada@example.com ",
      subject: " Export button unresponsive ",
      category: "Unknown Category",
      description: "",
    })
    expect(ok).toEqual({
      ok: true,
      value: {
        email: "ada@example.com",
        subject: "Export button unresponsive",
        category: "General Help",
        description: "",
      },
    })
  })

  it("escapes user-supplied HTML in ticket notification emails", () => {
    expect(escapeHtml(`<script>alert("x")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    )
    const html = buildSupportTicketEmailHtml(
      {
        ticketId: "TKT-123ABC",
        email: "ada@example.com",
        subject: "<Urgent> Bug",
        category: "Bug Report",
        description: "Line 1\nLine <2>",
        status: "Open",
        emailed: true,
        createdAt: "2026-12-11T14:00:00.000Z",
      },
      "Ada <Lovelace>",
    )
    expect(html).toContain("TKT-123ABC")
    expect(html).toContain("&lt;Urgent&gt; Bug")
    expect(html).toContain("Line 1<br />Line &lt;2&gt;")
    expect(html).toContain("Ada &lt;Lovelace&gt;")
  })
})
