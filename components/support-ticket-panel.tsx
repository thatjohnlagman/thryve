"use client"

import { useEffect, useState } from "react"
import type React from "react"
import { CheckCircle2, LifeBuoy, Send, Ticket, XCircle } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  SUPPORT_TICKET_CATEGORIES,
  type SupportTicket,
  type SupportTicketCategory,
  readSavedSupportTickets,
  saveSupportTicketLocally,
  validateSupportTicketInput,
} from "@/lib/support-tickets"
import { isBrowserOnline } from "@/lib/offline-cache"
import { pushNotification } from "@/lib/notifications"
import { formatDatePH } from "@/lib/datetime"
import { supabase } from "@/lib/supabase"

interface SupportTicketPanelProps {
  userId: string | null
  userEmail: string | null
  reporterName?: string
  onClose: () => void
}

type TicketStep = "intro" | "form" | "submitted"

/** Multi-step support ticket submission and confirmation flow for Help & Feedback. */
export function SupportTicketPanel({
  userId,
  userEmail,
  reporterName,
  onClose,
}: SupportTicketPanelProps) {
  const [step, setStep] = useState<TicketStep>("intro")
  const [email, setEmail] = useState(userEmail || "")
  const [category, setCategory] = useState<SupportTicketCategory>("Bug Report")
  const [subject, setSubject] = useState("")
  const [description, setDescription] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")
  const [latestTicket, setLatestTicket] = useState<SupportTicket | null>(null)
  const [history, setHistory] = useState<SupportTicket[]>([])

  useEffect(() => {
    setHistory(readSavedSupportTickets(userId))
  }, [userId])

  useEffect(() => {
    if (userEmail && !email) {
      setEmail(userEmail)
    }
  }, [userEmail, email])

  const openForm = () => {
    setError("")
    setSubject("")
    setDescription("")
    setEmail(userEmail || "")
    setStep("form")
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return

    setError("")
    const validation = validateSupportTicketInput({ email, subject, category, description })
    if (!validation.ok) {
      setError(validation.error)
      return
    }

    if (!isBrowserOnline()) {
      setError("You appear to be offline. Reconnect to submit your support ticket.")
      return
    }

    setSubmitting(true)
    try {
      const response = await fetch("/api/support-tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: validation.value.email,
          subject: validation.value.subject,
          category: validation.value.category,
          description: validation.value.description,
          reporterName,
        }),
      })

      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(data.error || "Failed to submit support ticket")
      }

      const created = data.ticket as SupportTicket
      setLatestTicket(created)
      setHistory(saveSupportTicketLocally(userId, created))
      setStep("submitted")
      toast.success(`Support ticket ${created.ticketId} sent!`)

      supabase.auth
        .getSession()
        .then(({ data: { session } }) =>
          pushNotification(
            {
              id: `support-ticket-${created.ticketId}`,
              eventKey: `support-ticket-${created.ticketId}`,
              type: "support-ticket",
              title: `Ticket ${created.ticketId} Submitted`,
              description: `"${created.subject}" (${created.category}) was sent to support.`,
              targetTab: "profile",
              targetId: created.ticketId,
            },
            { userId, accessToken: session?.access_token },
          ),
        )
        .catch(() => null)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send support ticket.")
    } finally {
      setSubmitting(false)
    }
  }

  if (step === "submitted" && latestTicket) {
    return (
      <div className="space-y-4 py-2 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-green-50 text-green-600">
          <CheckCircle2 className="h-8 w-8" />
        </div>

        <div className="space-y-1">
          <h3 className="text-lg font-bold text-gray-900">Ticket Submitted!</h3>
          <p className="text-sm text-gray-600">
            Our support team received your request and will follow up at{" "}
            <span className="font-medium text-gray-900">{latestTicket.email}</span> as soon as possible.
          </p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-left text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono font-semibold text-gray-800">{latestTicket.ticketId}</span>
            <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-0">
              {latestTicket.status}
            </Badge>
          </div>
          <div>
            <p className="font-medium text-gray-900">{latestTicket.subject}</p>
            <p className="text-gray-500">{latestTicket.category}</p>
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row gap-2 pt-1">
          <Button variant="outline" className="w-full sm:w-1/2" onClick={openForm}>
            Submit Another
          </Button>
          <Button
            className="w-full sm:w-1/2 bg-[#7A1216] hover:bg-[#5A0E11] text-white"
            onClick={onClose}
          >
            Back to Home
          </Button>
        </div>
      </div>
    )
  }

  if (step === "form") {
    return (
      <form onSubmit={handleSubmit} className="space-y-4 py-1">
        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
            <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="ticket-email" className="text-xs font-medium text-gray-700">
            Email
          </Label>
          <Input
            id="ticket-email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={submitting}
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs font-medium text-gray-700">Category</Label>
          <div className="flex flex-wrap gap-1.5">
            {SUPPORT_TICKET_CATEGORIES.map((item) => {
              const selected = category === item
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setCategory(item)}
                  disabled={submitting}
                  className={[
                    "rounded-full px-3 py-1 text-xs font-medium border transition-colors cursor-pointer",
                    selected
                      ? "bg-[#7A1216] text-white border-[#7A1216]"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50",
                  ].join(" ")}
                >
                  {item}
                </button>
              )
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ticket-subject" className="text-xs font-medium text-gray-700">
            Subject
          </Label>
          <Input
            id="ticket-subject"
            placeholder="Brief summary of the issue or feedback"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            disabled={submitting}
            maxLength={140}
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ticket-description" className="text-xs font-medium text-gray-700">
            How can we help you <span className="font-normal text-gray-400">(optional)</span>
          </Label>
          <Textarea
            id="ticket-description"
            rows={4}
            placeholder="Share steps to reproduce, screenshots context, or feedback details..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={submitting}
            maxLength={3000}
          />
        </div>

        <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError("")
              setStep("intro")
            }}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={submitting || !email.trim() || !subject.trim()}
            className="bg-[#7A1216] hover:bg-[#5A0E11] text-white"
          >
            <Send className="w-3.5 h-3.5 mr-1.5" />
            {submitting ? "Sending..." : "Submit Ticket"}
          </Button>
        </div>
      </form>
    )
  }

  return (
    <div className="space-y-4 py-1">
      <div className="flex items-center gap-3 rounded-xl border border-red-100 bg-gradient-to-br from-red-50 to-orange-50 p-3.5">
        <img
          src="/assets/HAPPIER.svg"
          alt="Thryve Support"
          className="h-14 w-14 shrink-0 object-contain"
        />
        <div className="space-y-1 text-left">
          <p className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
            <LifeBuoy className="h-4 w-4 text-[#7A1216]" />
            We&apos;re here to help
          </p>
          <p className="text-xs text-gray-600 leading-relaxed">
            Spot a bug or have feedback on Thryve? Submit a ticket and we&apos;ll follow up directly by email.
          </p>
        </div>
      </div>

      <Button
        onClick={openForm}
        className="w-full bg-[#7A1216] hover:bg-[#5A0E11] text-white"
      >
        <Ticket className="w-4 h-4 mr-2" />
        Submit a Ticket
      </Button>

      {history.length > 0 && (
        <div className="space-y-2 pt-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
            Recent Tickets
          </p>
          <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
            {history.map((item) => (
              <div
                key={item.ticketId}
                className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-gray-700">{item.ticketId}</span>
                  <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                    {item.status}
                  </Badge>
                </div>
                <p className="mt-0.5 font-medium text-gray-900 truncate">{item.subject}</p>
                <p className="text-[11px] text-gray-500">
                  {item.category} · {formatDatePH(item.createdAt)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="text-center text-[11px] text-gray-400">App Version: Thryve v1.0.0</p>
    </div>
  )
}
