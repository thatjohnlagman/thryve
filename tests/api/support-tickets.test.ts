import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

const { sendMailMock, createTransportMock } = vi.hoisted(() => {
  const sendMailMock = vi.fn()
  const createTransportMock = vi.fn(() => ({ sendMail: sendMailMock }))
  return { sendMailMock, createTransportMock }
})

vi.mock("nodemailer", () => ({
  default: {
    createTransport: createTransportMock,
  },
}))

import { POST } from "@/app/api/support-tickets/route"

function ticketRequest(body: unknown) {
  return new NextRequest("http://localhost/api/support-tickets", {
    method: "POST",
    body: JSON.stringify(body),
  })
}

describe("POST /api/support-tickets", () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    sendMailMock.mockReset()
    createTransportMock.mockClear()
    process.env.GMAIL_USER = "verifaiapp@gmail.com"
    process.env.GMAIL_APP_PASSWORD = "test-app-password"
    delete process.env.SUPPORT_RECIPIENT_EMAIL
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it("returns 400 when validation fails", async () => {
    const res = await POST(ticketRequest({ email: "invalid", subject: "Bug" }))
    expect(res.status).toBe(400)
    expect(createTransportMock).not.toHaveBeenCalled()
  })

  it("returns 503 when GMAIL SMTP credentials are missing", async () => {
    delete process.env.GMAIL_USER
    delete process.env.GMAIL_APP_PASSWORD

    const res = await POST(
      ticketRequest({ email: "ada@example.com", subject: "Login issue", description: "Details" }),
    )
    expect(res.status).toBe(503)
    expect(createTransportMock).not.toHaveBeenCalled()
  })

  it("sends the ticket email to johnferrydizonlagman@gmail.com by default and returns TKT ID", async () => {
    sendMailMock.mockResolvedValue({ messageId: "msg-1" })

    const res = await POST(
      ticketRequest({
        email: "ada@example.com",
        subject: "Dashboard chart overlap",
        category: "Bug Report",
        description: "Happens on iPhone PWA.",
        reporterName: "Ada Lovelace",
      }),
    )

    expect(res.status).toBe(201)
    expect(createTransportMock).toHaveBeenCalledWith({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: "verifaiapp@gmail.com",
        pass: "test-app-password",
      },
    })

    expect(sendMailMock).toHaveBeenCalledTimes(1)
    const mailArgs = sendMailMock.mock.calls[0][0]
    expect(mailArgs.to).toBe("johnferrydizonlagman@gmail.com")
    expect(mailArgs.replyTo).toBe("ada@example.com")
    expect(mailArgs.subject).toMatch(/^\[Thryve Support TKT-[A-Z0-9]{6}\] Dashboard chart overlap$/)
    expect(mailArgs.html).toContain("Dashboard chart overlap")
    expect(mailArgs.html).toContain("Happens on iPhone PWA.")

    const payload = await res.json()
    expect(payload.message).toBe("Ticket Submitted!")
    expect(payload.recipient).toBe("johnferrydizonlagman@gmail.com")
    expect(payload.ticket.ticketId).toMatch(/^TKT-[A-Z0-9]{6}$/)
    expect(payload.ticket.status).toBe("Open")
    expect(payload.ticket.emailed).toBe(true)
  })

  it("returns 502 if SMTP delivery rejects", async () => {
    sendMailMock.mockRejectedValue(new Error("SMTP auth failure"))

    const res = await POST(
      ticketRequest({
        email: "ada@example.com",
        subject: "Need help",
      }),
    )

    expect(res.status).toBe(502)
  })
})
