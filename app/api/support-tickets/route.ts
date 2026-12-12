import { type NextRequest, NextResponse } from "next/server"
import nodemailer from "nodemailer"
import {
  DEFAULT_SUPPORT_RECIPIENT,
  type SupportTicket,
  buildSupportTicketEmailHtml,
  generateTicketId,
  validateSupportTicketInput,
} from "@/lib/support-tickets"
import { formatFullDateTimePH } from "@/lib/datetime"

/** Submits a support ticket and forwards it via Gmail SMTP to the support inbox. */
export async function POST(request: NextRequest) {
  try {
    let body: Record<string, unknown>
    try {
      body = (await request.json()) as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: "Invalid request payload." }, { status: 400 })
    }

    const validation = validateSupportTicketInput({
      email: typeof body.email === "string" ? body.email : "",
      subject: typeof body.subject === "string" ? body.subject : "",
      category: typeof body.category === "string" ? body.category : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
    })

    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 })
    }

    const gmailUser = process.env.GMAIL_USER?.trim()
    const gmailPass = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, "").trim()
    const recipientEmail = process.env.SUPPORT_RECIPIENT_EMAIL?.trim() || DEFAULT_SUPPORT_RECIPIENT

    if (!gmailUser || !gmailPass) {
      return NextResponse.json(
        {
          error:
            "Support email delivery is not configured on this server (missing GMAIL_USER or GMAIL_APP_PASSWORD).",
        },
        { status: 503 },
      )
    }

    const reporterName = typeof body.reporterName === "string" ? body.reporterName.trim() : undefined

    const ticket: SupportTicket = {
      ticketId: generateTicketId(),
      email: validation.value.email,
      subject: validation.value.subject,
      category: validation.value.category,
      description: validation.value.description,
      status: "Open",
      emailed: true,
      createdAt: new Date().toISOString(),
    }

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: gmailUser,
        pass: gmailPass,
      },
    })

    const plainText = [
      `Support Ticket: ${ticket.ticketId} (${ticket.status})`,
      `Category: ${ticket.category}`,
      `From: ${reporterName ? `${reporterName} <${ticket.email}>` : ticket.email}`,
      `Subject: ${ticket.subject}`,
      `Submitted: ${formatFullDateTimePH(ticket.createdAt, ticket.createdAt)}`,
      "",
      "How can we help you:",
      ticket.description || "(No additional description provided)",
    ].join("\n")

    await transporter.sendMail({
      from: `"Thryve Support" <${gmailUser}>`,
      to: recipientEmail,
      replyTo: ticket.email,
      subject: `[Thryve Support ${ticket.ticketId}] ${ticket.subject}`,
      text: plainText,
      html: buildSupportTicketEmailHtml(ticket, reporterName),
    })

    return NextResponse.json(
      {
        message: "Ticket Submitted!",
        ticket,
        recipient: recipientEmail,
      },
      { status: 201 },
    )
  } catch (error) {
    console.error("[support-tickets] Failed to send ticket email:", error)
    return NextResponse.json(
      { error: "Unable to send your support ticket right now. Please try again shortly." },
      { status: 502 },
    )
  }
}
