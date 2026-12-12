import { isValidEmail } from "@/lib/validation"
import { formatFullDateTimePH } from "@/lib/datetime"

export const DEFAULT_SUPPORT_RECIPIENT = "johnferrydizonlagman@gmail.com"

export const SUPPORT_TICKET_CATEGORIES = [
  "Bug Report",
  "Feature Request",
  "Account & Auth",
  "General Help",
] as const

export type SupportTicketCategory = (typeof SUPPORT_TICKET_CATEGORIES)[number]
export type SupportTicketStatus = "Open" | "Resolved"

export interface SupportTicket {
  ticketId: string
  email: string
  subject: string
  category: SupportTicketCategory
  description: string
  status: SupportTicketStatus
  emailed: boolean
  createdAt: string
}

export interface SupportTicketDraft {
  email: string
  subject: string
  category?: string
  description?: string
}

const STORAGE_PREFIX = "thryve.support_tickets.v1."
const MAX_LOCAL_TICKETS = 25

/** Escapes user-supplied text before embedding inside transactional HTML emails. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** Generates a short human-readable ticket identifier like `TKT-A4F9C2`. */
export function generateTicketId(): string {
  const token =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()
      : Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, "0")
  return `TKT-${token}`
}

/** Validates and normalizes an incoming support ticket submission payload. */
export function validateSupportTicketInput(draft: SupportTicketDraft):
  | {
      ok: true
      value: {
        email: string
        subject: string
        category: SupportTicketCategory
        description: string
      }
    }
  | { ok: false; error: string } {
  const email = typeof draft.email === "string" ? draft.email.trim() : ""
  const subject = typeof draft.subject === "string" ? draft.subject.trim() : ""
  const description = typeof draft.description === "string" ? draft.description.trim() : ""
  const rawCategory = typeof draft.category === "string" ? draft.category.trim() : ""

  if (!email) {
    return { ok: false, error: "Please enter your email address." }
  }
  if (!isValidEmail(email)) {
    return { ok: false, error: "Please enter a valid email address." }
  }
  if (!subject) {
    return { ok: false, error: "Please enter a subject for your ticket." }
  }
  if (subject.length < 3) {
    return { ok: false, error: "Subject must be at least 3 characters." }
  }
  if (subject.length > 140) {
    return { ok: false, error: "Subject must be 140 characters or fewer." }
  }
  if (description.length > 3000) {
    return { ok: false, error: "Description must be 3,000 characters or fewer." }
  }

  const category: SupportTicketCategory = SUPPORT_TICKET_CATEGORIES.includes(
    rawCategory as SupportTicketCategory,
  )
    ? (rawCategory as SupportTicketCategory)
    : "General Help"

  return {
    ok: true,
    value: {
      email,
      subject,
      category,
      description,
    },
  }
}

/** Builds a clean Thryve-styled HTML email body for support ticket notifications. */
export function buildSupportTicketEmailHtml(ticket: SupportTicket, reporterName?: string): string {
  const safeSubject = escapeHtml(ticket.subject)
  const safeCategory = escapeHtml(ticket.category)
  const safeEmail = escapeHtml(ticket.email)
  const safeName = reporterName?.trim() ? escapeHtml(reporterName.trim()) : ""
  const safeDescription = ticket.description
    ? escapeHtml(ticket.description).replace(/\n/g, "<br />")
    : '<span style="color:#71717a;font-style:italic;">No additional description provided.</span>'

  return `<!DOCTYPE html>
<html>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  </head>
  <body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f4f4f5;padding:28px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:540px;background-color:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e4e4e7;box-shadow:0 8px 24px rgba(0,0,0,0.06);">
            <tr>
              <td style="padding:20px 24px;border-bottom:1px solid #f4f4f5;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                  <tr>
                    <td align="left" valign="middle">
                      <span style="display:inline-block;background-color:#CF0306;border-radius:9999px;padding:6px 14px;font-size:15px;font-weight:800;color:#ffffff;">
                        thryve
                      </span>
                    </td>
                    <td align="right" valign="middle">
                      <span style="display:inline-block;background-color:#fef2f2;color:#991b1b;border:1px solid #fecaca;border-radius:9999px;padding:4px 10px;font-size:12px;font-weight:700;">
                        ${escapeHtml(ticket.ticketId)} · ${escapeHtml(ticket.status)}
                      </span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:24px;">
                <p style="margin:0 0 6px;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:#CF0306;">
                  ${safeCategory}
                </p>
                <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#18181b;">
                  ${safeSubject}
                </h1>
                <div style="margin:0 0 18px;padding:14px 16px;background-color:#fafafa;border:1px solid #e4e4e7;border-radius:12px;font-size:14px;line-height:1.6;color:#27272a;">
                  ${safeDescription}
                </div>
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="font-size:13px;color:#52525b;">
                  <tr>
                    <td style="padding:4px 0;"><strong>From:</strong> ${safeName ? `${safeName} (${safeEmail})` : safeEmail}</td>
                  </tr>
                  <tr>
                    <td style="padding:4px 0;"><strong>Submitted:</strong> ${escapeHtml(formatFullDateTimePH(ticket.createdAt, ticket.createdAt))}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="height:5px;background-color:#CF0306;font-size:0;line-height:0;">&nbsp;</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`
}

/** Reads previously submitted support tickets from browser storage for this user. */
export function readSavedSupportTickets(userId?: string | null): SupportTicket[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${userId || "anon"}`)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Prepends a newly submitted support ticket into browser storage for quick reference. */
export function saveSupportTicketLocally(
  userId: string | null | undefined,
  ticket: SupportTicket,
): SupportTicket[] {
  const existing = readSavedSupportTickets(userId).filter((t) => t.ticketId !== ticket.ticketId)
  const next = [ticket, ...existing].slice(0, MAX_LOCAL_TICKETS)
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(`${STORAGE_PREFIX}${userId || "anon"}`, JSON.stringify(next))
    } catch {
      // Ignore storage quota errors
    }
  }
  return next
}
