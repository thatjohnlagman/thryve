import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@supabase/supabase-js", async () => {
  const { supabaseMock } = await import("../helpers/supabase-mock")
  return { createClient: () => supabaseMock.client }
})

import { supabaseMock } from "../helpers/supabase-mock"
import { GET, POST } from "@/app/api/workspaces/route"

function postReq(body: unknown, token?: string) {
  return new NextRequest("http://localhost/api/workspaces", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  supabaseMock.reset()
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co")
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role")
  supabaseMock.setStorageDownload(async () => ({ data: null, error: { message: "Not found" } }))
})

describe("/api/workspaces", () => {
  it("requires a team name on createTeam", async () => {
    const res = await POST(postReq({ action: "createTeam", name: "  " }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Team name is required" })
  })

  it("creates a workspace using core schema columns and generates inviteCode & color", async () => {
    supabaseMock.setUser({ id: "user-1", email: "john@example.com", user_metadata: { first_name: "John" } })
    supabaseMock.onTable("teams", (ctx) => ({
      data: {
        id: "12345678-aaaa-bbbb-cccc-1234567890ab",
        name: ctx.payload.name,
        description: ctx.payload.description,
        created_by: ctx.payload.created_by,
      },
      error: null,
    }))
    supabaseMock.onTable("team_members", () => ({ data: { id: "mem-1" }, error: null }))

    const res = await POST(postReq({ action: "createTeam", name: "Testing", description: "asassas" }, "tok"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.team).toMatchObject({
      name: "Testing",
      description: "asassas",
      inviteCode: "123456",
      member_count: 1,
    })

    const insertQuery = supabaseMock.findQuery((q) => q.table === "teams" && q.action === "insert")
    expect(Object.keys(insertQuery?.payload).sort()).toEqual(["created_by", "description", "name"])
  })

  it("loads team details bundle including announcements, projects, members, and messages", async () => {
    supabaseMock.onTable("team_announcements", () => ({
      data: [{ id: "a1", team_id: "t1", title: "Launch", content: "Ship it", created_at: "2026-12-10T01:00:00Z" }],
      error: null,
    }))
    supabaseMock.onTable("team_projects", () => ({
      data: [{ id: "p1", team_id: "t1", title: "Dashboard", description: "Analytics", status: "active", created_at: "2026-12-10T01:00:00Z" }],
      error: null,
    }))
    supabaseMock.onTable("team_members", () => ({
      data: [{ id: "m1", team_id: "t1", user_id: null, role: "Team Lead" }],
      error: null,
    }))
    supabaseMock.onTable("team_chat_messages", () => ({
      data: [{ id: "c1", team_id: "t1", user_id: null, message: "Hello team", created_at: "2026-12-10T01:00:00Z" }],
      error: null,
    }))

    const res = await GET(new NextRequest("http://localhost/api/workspaces?teamId=t1"))
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.announcements[0].description).toBe("Ship it")
    expect(data.projects[0].title).toBe("Dashboard")
    expect(data.messages[0].message).toBe("Hello team")
    expect(data.members[0].role).toBe("Group Creator")
    expect(data.members[0].isCreator).toBe(true)
  })

  it("returns 404 when joining with an unknown invite code", async () => {
    supabaseMock.onTable("teams", () => ({ data: [], error: null }))
    const res = await POST(postReq({ action: "joinTeam", teamCode: "ZZZZZZ" }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Invalid team code" })
  })

  it("deletes a project and removes metadata", async () => {
    supabaseMock.onTable("team_projects", () => ({ data: null, error: null }))
    const res = await POST(postReq({ action: "deleteProject", teamId: "t1", projectId: "p1" }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })

    const deleteQ = supabaseMock.findQuery((q) => q.table === "team_projects" && q.action === "delete")
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["id", "p1"] })
  })

  it("allows an authenticated user to leave a workspace", async () => {
    supabaseMock.setUser({ id: "user-1", email: "john@example.com" })
    supabaseMock.onTable("team_members", () => ({ data: null, error: null }))
    const res = await POST(postReq({ action: "leaveTeam", teamId: "t1" }, "tok"))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })

    const deleteQ = supabaseMock.findQuery((q) => q.table === "team_members" && q.action === "delete")
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["team_id", "t1"] })
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["user_id", "user-1"] })
  })

  it("renames a workspace, removes a member as leader, and deletes a workspace", async () => {
    supabaseMock.setUser({ id: "leader-1", email: "lead@example.com" })
    supabaseMock.onTable("teams", () => ({ data: { id: "t1", name: "Renamed", created_by: "leader-1" }, error: null }))
    supabaseMock.onTable("team_members", (ctx) => {
      if (ctx.action === "select") {
        return {
          data: [
            { id: "m-lead", user_id: "leader-1", role: "Team Lead" },
            { id: "m1", user_id: "member-2", role: "Team Member" },
          ],
          error: null,
        }
      }
      return { data: null, error: null }
    })
    supabaseMock.onTable("team_projects", () => ({ data: null, error: null }))
    supabaseMock.onTable("team_announcements", () => ({ data: null, error: null }))
    supabaseMock.onTable("team_chat_messages", () => ({ data: null, error: null }))

    const renameRes = await POST(postReq({ action: "renameTeam", teamId: "t1", name: "Renamed" }, "tok"))
    expect(renameRes.status).toBe(200)
    expect((await renameRes.json()).team.name).toBe("Renamed")

    const rmRes = await POST(postReq({ action: "removeMember", teamId: "t1", memberId: "m1" }, "tok"))
    expect(rmRes.status).toBe(200)

    const delRes = await POST(postReq({ action: "deleteTeam", teamId: "t1" }, "tok"))
    expect(delRes.status).toBe(200)
  })

  it("blocks non-leader members from removing workspace members (403)", async () => {
    supabaseMock.setUser({ id: "member-2", email: "member@example.com" })
    supabaseMock.onTable("teams", () => ({ data: { id: "t1", created_by: "leader-1" }, error: null }))
    supabaseMock.onTable("team_members", () => ({
      data: [
        { id: "m-lead", user_id: "leader-1", role: "Team Lead" },
        { id: "m2", user_id: "member-2", role: "Team Member" },
        { id: "m3", user_id: "member-3", role: "Team Member" },
      ],
      error: null,
    }))

    const res = await POST(postReq({ action: "removeMember", teamId: "t1", memberId: "m3" }, "tok"))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: "Only the workspace creator or team lead can remove members" })
  })
})
