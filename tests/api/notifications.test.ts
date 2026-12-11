import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@supabase/supabase-js", async () => {
  const { supabaseMock } = await import("../helpers/supabase-mock")
  return { createClient: () => supabaseMock.client }
})

import { supabaseMock } from "../helpers/supabase-mock"
import { DELETE, GET, PATCH, POST } from "@/app/api/notifications/route"

const authUser = {
  id: "user-1",
  email: "ada@example.com",
  user_metadata: { first_name: "Ada", last_name: "Lovelace" },
}

function makeRequest(method: string, url: string, body?: unknown, token = "tok") {
  return new NextRequest(url, {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe("/api/notifications", () => {
  beforeEach(() => {
    supabaseMock.reset()
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co")
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role")
    supabaseMock.setUser(authUser)
  })

  it("returns 401 when unauthenticated", async () => {
    supabaseMock.setUser(null)
    const res = await GET(makeRequest("GET", "http://localhost/api/notifications", undefined, ""))
    expect(res.status).toBe(401)
  })

  it("lists notifications and unreadCount for the signed-in user", async () => {
    supabaseMock.onTable("notifications", (ctx) => {
      if (ctx.action === "select") {
        return {
          data: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              user_id: "user-1",
              event_key: "team-announcement-1",
              type: "team-announcement",
              title: "Announcement: Sprint Review",
              description: "Demo at 4 PM.",
              target_tab: "teams",
              target_id: "team-1",
              is_read: false,
              created_at: "2026-12-11T10:00:00Z",
            },
            {
              id: "22222222-2222-4222-8222-222222222222",
              user_id: "user-1",
              event_key: "prototype-ready-p1",
              type: "prototype-ready",
              title: "Prototype Ready",
              description: "Fintech UI ready.",
              target_tab: "prototypes",
              target_id: "p1",
              is_read: true,
              created_at: "2026-12-11T09:00:00Z",
            },
          ],
          error: null,
        }
      }
    })

    const res = await GET(makeRequest("GET", "http://localhost/api/notifications"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.tableMissing).toBe(false)
    expect(body.unreadCount).toBe(1)
    expect(body.notifications).toHaveLength(2)
    expect(body.notifications[0].targetTab).toBe("teams")
  })

  it("gracefully degrades when the notifications table is not created yet", async () => {
    supabaseMock.onTable("notifications", () => ({
      data: null,
      error: { code: "42P01", message: 'relation "public.notifications" does not exist' },
    }))

    const res = await GET(makeRequest("GET", "http://localhost/api/notifications"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ notifications: [], unreadCount: 0, tableMissing: true })
  })

  it("validates notification payloads and persists valid records on POST", async () => {
    const bad = await POST(
      makeRequest("POST", "http://localhost/api/notifications", {
        type: "not-real",
        title: "Hi",
        description: "Test",
      }),
    )
    expect(bad.status).toBe(400)

    supabaseMock.onTable("notifications", (ctx) => {
      if (ctx.action === "insert") {
        return {
          data: {
            id: "33333333-3333-4333-8333-333333333333",
            user_id: "user-1",
            event_key: ctx.payload.event_key,
            type: ctx.payload.type,
            title: ctx.payload.title,
            description: ctx.payload.description,
            target_tab: ctx.payload.target_tab,
            target_id: ctx.payload.target_id,
            is_read: false,
            created_at: "2026-12-11T12:00:00Z",
          },
          error: null,
        }
      }
    })

    const ok = await POST(
      makeRequest("POST", "http://localhost/api/notifications", {
        type: "dashboard-ready",
        eventKey: "dashboard-ready-u1",
        title: "Analytics Dashboard Ready",
        description: "Uploaded metrics.csv",
        targetId: "u1",
      }),
    )
    expect(ok.status).toBe(201)
    const body = await ok.json()
    expect(body.persisted).toBe(true)
    expect(body.notification.targetTab).toBe("utilities")
  })

  it("supports marking single notifications by UUID or eventKey and markAll on PATCH", async () => {
    const single = await PATCH(
      makeRequest("PATCH", "http://localhost/api/notifications", {
        id: "11111111-1111-4111-8111-111111111111",
      }),
    )
    expect(single.status).toBe(200)
    const q1 = supabaseMock.findQuery((q) => q.table === "notifications" && q.action === "update")
    expect(q1?.chain).toContainEqual({ method: "eq", args: ["id", "11111111-1111-4111-8111-111111111111"] })

    supabaseMock.queries.length = 0
    const all = await PATCH(makeRequest("PATCH", "http://localhost/api/notifications", { markAll: true }))
    expect(all.status).toBe(200)
    const q2 = supabaseMock.findQuery((q) => q.table === "notifications" && q.action === "update")
    expect(q2?.chain).toContainEqual({ method: "eq", args: ["is_read", false] })
  })

  it("clears read notifications via DELETE ?clearRead=true", async () => {
    const res = await DELETE(
      makeRequest("DELETE", "http://localhost/api/notifications?clearRead=true"),
    )
    expect(res.status).toBe(200)
    const q = supabaseMock.findQuery((item) => item.table === "notifications" && item.action === "delete")
    expect(q?.chain).toContainEqual({ method: "eq", args: ["is_read", true] })
  })
})
