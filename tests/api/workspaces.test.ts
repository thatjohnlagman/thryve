import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

vi.mock("@supabase/supabase-js", async () => {
  const { supabaseMock } = await import("../helpers/supabase-mock")
  return { createClient: () => supabaseMock.client }
})

import { supabaseMock } from "../helpers/supabase-mock"
import { GET, POST } from "@/app/api/workspaces/route"

const user = { id: "user-1", email: "john@example.com", user_metadata: { first_name: "John" } }

function postReq(body: unknown, token = "tok") {
  return new NextRequest("http://localhost/api/workspaces", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
    body: JSON.stringify(body),
  })
}

function getReq(query = "", token = "tok") {
  return new NextRequest(`http://localhost/api/workspaces${query}`, {
    method: "GET",
    headers: token ? { authorization: `Bearer ${token}` } : undefined,
  })
}

/** Register the membership lookup used by authorization checks. */
function mockMembership(role: "Team Lead" | "Team Member", id = "mem-1") {
  supabaseMock.onTable("team_members", (ctx) => {
    if (ctx.action !== "select") return
    if (ctx.selectArg === "id, role, is_active") {
      return { data: { id, role, is_active: true }, error: null }
    }
  })
}

function mockNoMembership() {
  supabaseMock.onTable("team_members", (ctx) => {
    if (ctx.action === "select" && ctx.selectArg === "id, role, is_active") {
      return { data: null, error: null }
    }
  })
}

beforeEach(() => {
  supabaseMock.reset()
  stubSupabaseEnv()
  supabaseMock.setUser(user)
  supabaseMock.setStorageDownload(async () => ({ data: null, error: { message: "Not found" } }))
})

function stubSupabaseEnv() {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co")
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role")
}

describe("GET /api/workspaces", () => {
  it("rejects anonymous requests for a team bundle", async () => {
    supabaseMock.setUser(null)
    const res = await GET(getReq("?teamId=t1", ""))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: "Unauthorized" })
  })

  it("returns 403 for authenticated non-members and never reads team data", async () => {
    mockNoMembership()

    const res = await GET(getReq("?teamId=t1"))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: "Not a team member" })
    expect(supabaseMock.findQuery((q) => q.table === "team_announcements")).toBeUndefined()
    expect(supabaseMock.findQuery((q) => q.table === "team_chat_messages")).toBeUndefined()
  })

  it("checks active membership before loading the team bundle", async () => {
    mockMembership("Team Member")
    supabaseMock.onTable("team_announcements", () => ({ data: [], error: null }))
    supabaseMock.onTable("team_projects", () => ({ data: [], error: null }))
    supabaseMock.onTable("team_chat_messages", () => ({ data: [], error: null }))
    supabaseMock.onTable("team_members", (ctx) => {
      if (ctx.selectArg === "*") return { data: [], error: null }
    })

    const res = await GET(getReq("?teamId=t1"))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.currentUserId).toBe("user-1")
    expect(body.currentUserRole).toBe("Team Member")
    expect(body.isLead).toBe(false)
    expect(body.isLeader).toBe(false)

    const membershipQuery = supabaseMock.findQuery(
      (q) => q.table === "team_members" && q.selectArg === "id, role, is_active",
    )
    expect(membershipQuery?.chain).toContainEqual({ method: "eq", args: ["team_id", "t1"] })
    expect(membershipQuery?.chain).toContainEqual({ method: "eq", args: ["user_id", "user-1"] })
    expect(membershipQuery?.chain).toContainEqual({ method: "eq", args: ["is_active", true] })
  })

  it("loads team details bundle including announcements, projects, members, and messages", async () => {
    mockMembership("Team Lead")
    supabaseMock.onTable("teams", () => ({ data: { id: "t1", created_by: "user-1" }, error: null }))
    supabaseMock.onTable("team_announcements", () => ({
      data: [{ id: "a1", team_id: "t1", title: "Launch", content: "Ship it", created_at: "2026-12-10T01:00:00Z" }],
      error: null,
    }))
    supabaseMock.onTable("team_projects", () => ({
      data: [{ id: "p1", team_id: "t1", title: "Dashboard", description: "Analytics", status: "active", created_at: "2026-12-10T01:00:00Z" }],
      error: null,
    }))
    supabaseMock.onTable("team_members", (ctx) => {
      if (ctx.selectArg === "*") {
        return { data: [{ id: "m1", team_id: "t1", user_id: "user-1", role: "Team Lead" }], error: null }
      }
    })
    supabaseMock.onTable("team_chat_messages", () => ({
      data: [{ id: "c1", team_id: "t1", user_id: null, message: "Hello team", created_at: "2026-12-10T01:00:00Z" }],
      error: null,
    }))

    const res = await GET(getReq("?teamId=t1"))
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.announcements[0].description).toBe("Ship it")
    expect(data.projects[0].title).toBe("Dashboard")
    expect(data.messages[0].message).toBe("Hello team")
    expect(data.isLead).toBe(true)
    expect(data.isLeader).toBe(true)
    expect(data.teamCreatedBy).toBe("user-1")
    expect(data.members[0]).toMatchObject({ role: "Group Creator", isCreator: true })
  })

  it("only lists workspaces with an active membership and rejects anonymous list requests", async () => {
    supabaseMock.setUser(null)
    const anon = await GET(getReq("", ""))
    expect(anon.status).toBe(401)
    expect(supabaseMock.findQuery((q) => q.table === "teams")).toBeUndefined()

    supabaseMock.setUser(user)
    supabaseMock.onTable("team_members", (ctx) => {
      if (ctx.selectArg === "team_id, role") {
        return { data: [{ team_id: "t1", role: "Team Lead" }], error: null }
      }
      if (ctx.selectArg === "team_id, user_id") {
        return { data: [{ team_id: "t1", user_id: "user-1" }], error: null }
      }
    })
    supabaseMock.onTable("teams", (ctx) => {
      if (ctx.action === "select" && ctx.single) return { data: null, error: null }
      return { data: [{ id: "t1", name: "Alpha", invite_code: "INV1" }], error: null }
    })

    const res = await GET(getReq())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.teams).toHaveLength(1)
    expect(body.teams[0].id).toBe("t1")

    const membershipQuery = supabaseMock.findQuery(
      (q) => q.table === "team_members" && q.selectArg === "team_id, role",
    )
    expect(membershipQuery?.chain).toContainEqual({ method: "eq", args: ["user_id", "user-1"] })
    expect(membershipQuery?.chain).toContainEqual({ method: "eq", args: ["is_active", true] })

    const membersQuery = supabaseMock.findQuery(
      (q) => q.table === "team_members" && q.selectArg === "team_id, user_id",
    )
    expect(membersQuery?.chain).toContainEqual({ method: "eq", args: ["is_active", true] })
    expect(supabaseMock.findQuery((q) => q.table === "teams" && q.chain.some((c) => c.method === "is"))).toBeUndefined()
  })
})

describe("POST /api/workspaces", () => {
  it("rejects anonymous callers before running any query", async () => {
    supabaseMock.setUser(null)
    const res = await POST(postReq({ action: "createTeam", name: "Testing" }, ""))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: "Unauthorized" })
    expect(supabaseMock.queries).toHaveLength(0)
  })

  it("requires a team name on createTeam", async () => {
    const res = await POST(postReq({ action: "createTeam", name: "  " }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Team name is required" })
  })

  it("creates a workspace with the caller as Team Lead", async () => {
    supabaseMock.onTable("teams", (ctx) => ({
      data: {
        id: "12345678-aaaa-bbbb-cccc-1234567890ab",
        name: ctx.payload.name,
        description: ctx.payload.description,
        created_by: ctx.payload.created_by,
      },
      error: null,
    }))

    const res = await POST(postReq({ action: "createTeam", name: "Testing", description: "asassas" }))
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
    expect(insertQuery?.payload.created_by).toBe("user-1")

    const memberInsert = supabaseMock.findQuery((q) => q.table === "team_members" && q.action === "insert")
    expect(memberInsert?.payload).toMatchObject({ team_id: body.team.id, user_id: "user-1", role: "Team Lead" })
  })

  it("returns 404 when joining with an unknown invite code", async () => {
    supabaseMock.onTable("teams", () => ({ data: [], error: null }))
    const res = await POST(postReq({ action: "joinTeam", teamCode: "ZZZZZZ" }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: "Invalid team code" })
  })

  it("joins a team as a regular member and never as a lead", async () => {
    supabaseMock.onTable("teams", () => ({ data: [{ id: "team-1", name: "Alpha" }], error: null }))
    supabaseMock.onTable("team_members", (ctx) => {
      if (ctx.action === "select") return { data: null, error: null }
    })

    const res = await POST(postReq({ action: "joinTeam", teamCode: "TEAM1" }))
    expect(res.status).toBe(200)

    const insert = supabaseMock.findQuery((q) => q.table === "team_members" && q.action === "insert")
    expect(insert?.payload).toMatchObject({ team_id: "team-1", user_id: "user-1", role: "Team Member" })
  })

  it("blocks non-members from posting chat messages", async () => {
    mockNoMembership()
    const res = await POST(postReq({ action: "sendMessage", teamId: "t1", message: "hi" }))
    expect(res.status).toBe(403)
    expect(supabaseMock.findQuery((q) => q.table === "team_chat_messages")).toBeUndefined()
  })

  it("allows active members to post chat messages", async () => {
    mockMembership("Team Member")
    supabaseMock.onTable("team_chat_messages", (ctx) => {
      if (ctx.action === "insert") {
        return {
          data: { id: "c1", team_id: "t1", message: ctx.payload.message, created_at: "2026-12-10T01:00:00Z" },
          error: null,
        }
      }
    })

    const res = await POST(postReq({ action: "sendMessage", teamId: "t1", message: "Hello" }))
    expect(res.status).toBe(200)
    const insert = supabaseMock.findQuery((q) => q.table === "team_chat_messages" && q.action === "insert")
    expect(insert?.payload).toEqual({ team_id: "t1", user_id: "user-1", message: "Hello" })
  })

  it("blocks non-members from creating announcements", async () => {
    mockNoMembership()
    const res = await POST(postReq({ action: "addAnnouncement", teamId: "t1", title: "T", description: "D" }))
    expect(res.status).toBe(403)
    expect(supabaseMock.findQuery((q) => q.table === "team_announcements")).toBeUndefined()
  })

  it("allows active members to create announcements", async () => {
    mockMembership("Team Member")
    supabaseMock.onTable("team_announcements", (ctx) => {
      if (ctx.action === "insert") {
        return {
          data: { id: "a1", team_id: "t1", title: ctx.payload.title, content: ctx.payload.content, created_at: "2026-12-10T01:00:00Z" },
          error: null,
        }
      }
    })

    const res = await POST(postReq({ action: "addAnnouncement", teamId: "t1", title: "Launch", description: "Ship it" }))
    expect(res.status).toBe(200)
    const insert = supabaseMock.findQuery((q) => q.table === "team_announcements" && q.action === "insert")
    expect(insert?.payload).toEqual({ team_id: "t1", user_id: "user-1", title: "Launch", content: "Ship it" })
  })

  it("blocks non-members from creating projects", async () => {
    mockNoMembership()
    const res = await POST(postReq({ action: "createProject", teamId: "t1", title: "P" }))
    expect(res.status).toBe(403)
    expect(supabaseMock.findQuery((q) => q.table === "team_projects" && q.action === "insert")).toBeUndefined()
  })

  it("allows active members to create projects owned by the caller", async () => {
    mockMembership("Team Member")
    supabaseMock.onTable("team_projects", (ctx) => {
      if (ctx.action === "insert") {
        return { data: { id: "p1", team_id: "t1", title: ctx.payload.title }, error: null }
      }
    })

    const res = await POST(postReq({ action: "createProject", teamId: "t1", title: "Alpha" }))
    expect(res.status).toBe(200)
    const insert = supabaseMock.findQuery((q) => q.table === "team_projects" && q.action === "insert")
    expect(insert?.payload).toMatchObject({ team_id: "t1", title: "Alpha", created_by: "user-1" })
  })

  it("blocks non-members from updating or deleting projects", async () => {
    mockNoMembership()
    supabaseMock.onTable("team_projects", (ctx) => {
      if (ctx.action === "select" && ctx.single) return { data: { id: "p1", team_id: "t1" }, error: null }
    })

    const update = await POST(postReq({ action: "updateProject", projectId: "p1", title: "New" }))
    expect(update.status).toBe(403)

    const remove = await POST(postReq({ action: "deleteProject", projectId: "p1", teamId: "t1" }))
    expect(remove.status).toBe(403)
    expect(supabaseMock.findQuery((q) => q.table === "team_projects" && q.action === "delete")).toBeUndefined()
  })

  it("lets active members update a project and scopes the update to its team", async () => {
    mockMembership("Team Member")
    supabaseMock.onTable("team_projects", (ctx) => {
      if (ctx.action === "select" && ctx.single) return { data: { id: "p1", team_id: "t1" }, error: null }
      if (ctx.action === "update") return { data: { id: "p1", team_id: "t1", title: ctx.payload.title }, error: null }
    })

    const res = await POST(postReq({ action: "updateProject", projectId: "p1", title: "New title" }))
    expect(res.status).toBe(200)

    const update = supabaseMock.findQuery((q) => q.table === "team_projects" && q.action === "update")
    expect(update?.chain).toContainEqual({ method: "eq", args: ["id", "p1"] })
    expect(update?.chain).toContainEqual({ method: "eq", args: ["team_id", "t1"] })
  })

  it("deletes a project only for active members", async () => {
    mockMembership("Team Member")
    supabaseMock.onTable("team_projects", (ctx) => {
      if (ctx.action === "select" && ctx.single) return { data: { id: "p1", team_id: "t1" }, error: null }
      if (ctx.action === "delete") return { data: null, error: null }
    })

    const res = await POST(postReq({ action: "deleteProject", teamId: "t1", projectId: "p1" }))
    expect(res.status).toBe(200)

    const deleteQ = supabaseMock.findQuery((q) => q.table === "team_projects" && q.action === "delete")
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["id", "p1"] })
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["team_id", "t1"] })
  })

  it("blocks non-members from pinning projects", async () => {
    mockNoMembership()
    const res = await POST(postReq({ action: "togglePin", teamId: "t1", projectId: "p1" }))
    expect(res.status).toBe(403)
    expect(supabaseMock.storageCalls.filter((c) => c.method === "upload")).toHaveLength(0)
  })

  it("only pins projects that belong to the member's team", async () => {
    mockMembership("Team Member")
    supabaseMock.onTable("team_projects", (ctx) => {
      if (ctx.action === "select" && ctx.selectArg === "id") {
        return { data: [{ id: "p1" }], error: null }
      }
    })

    const res = await POST(postReq({ action: "togglePin", teamId: "t1", projectId: "p1" }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, is_pinned: true })

    const upload = supabaseMock.storageCalls.find((c) => c.method === "upload")
    expect(upload).toBeDefined()
    expect(JSON.parse(upload!.args[1]).projects.p1.is_pinned).toBe(true)
  })

  it("only allows team leads to rename a workspace", async () => {
    mockMembership("Team Member")
    const denied = await POST(postReq({ action: "renameTeam", teamId: "t1", name: "Renamed" }))
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual({ error: "Team lead access required" })
    expect(supabaseMock.findQuery((q) => q.table === "teams" && q.action === "update")).toBeUndefined()

    supabaseMock.reset()
    stubSupabaseEnv()
    supabaseMock.setUser(user)
    supabaseMock.setStorageDownload(async () => ({ data: null, error: { message: "Not found" } }))
    mockMembership("Team Lead")
    supabaseMock.onTable("teams", (ctx) => {
      if (ctx.action === "update") return { data: { id: "t1", name: ctx.payload.name }, error: null }
    })

    const allowed = await POST(postReq({ action: "renameTeam", teamId: "t1", name: "Renamed" }))
    expect(allowed.status).toBe(200)
    expect((await allowed.json()).team.name).toBe("Renamed")
  })

  it("only allows team leads to delete a workspace", async () => {
    mockMembership("Team Member")
    const denied = await POST(postReq({ action: "deleteTeam", teamId: "t1" }))
    expect(denied.status).toBe(403)
    expect(supabaseMock.findQuery((q) => q.table === "teams" && q.action === "delete")).toBeUndefined()

    supabaseMock.reset()
    stubSupabaseEnv()
    supabaseMock.setUser(user)
    supabaseMock.setStorageDownload(async () => ({ data: null, error: { message: "Not found" } }))
    mockMembership("Team Lead")
    supabaseMock.onTable("teams", (ctx) => {
      if (ctx.action === "delete") return { data: null, error: null }
    })

    const allowed = await POST(postReq({ action: "deleteTeam", teamId: "t1" }))
    expect(allowed.status).toBe(200)
    expect(await allowed.json()).toEqual({ success: true })
  })

  it("only allows team leads to remove other members", async () => {
    mockMembership("Team Member")
    const denied = await POST(postReq({ action: "removeMember", teamId: "t1", memberId: "m2" }))
    expect(denied.status).toBe(403)
    expect(supabaseMock.findQuery((q) => q.table === "team_members" && q.action === "delete")).toBeUndefined()

    supabaseMock.reset()
    stubSupabaseEnv()
    supabaseMock.setUser(user)
    supabaseMock.setStorageDownload(async () => ({ data: null, error: { message: "Not found" } }))
    mockMembership("Team Lead")
    const allowed = await POST(postReq({ action: "removeMember", teamId: "t1", memberId: "m2" }))
    expect(allowed.status).toBe(200)

    const deleteQ = supabaseMock.findQuery((q) => q.table === "team_members" && q.action === "delete")
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["id", "m2"] })
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["team_id", "t1"] })
  })

  it("prevents a lead from removing their own membership", async () => {
    mockMembership("Team Lead", "mem-1")
    const res = await POST(postReq({ action: "removeMember", teamId: "t1", memberId: "mem-1" }))
    expect(res.status).toBe(400)
    expect(supabaseMock.findQuery((q) => q.table === "team_members" && q.action === "delete")).toBeUndefined()
  })

  it("allows an authenticated user to leave a workspace", async () => {
    const res = await POST(postReq({ action: "leaveTeam", teamId: "t1" }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })

    const deleteQ = supabaseMock.findQuery((q) => q.table === "team_members" && q.action === "delete")
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["team_id", "t1"] })
    expect(deleteQ?.chain).toContainEqual({ method: "eq", args: ["user_id", "user-1"] })
  })

  it("prevents a team lead from removing the workspace creator", async () => {
    mockMembership("Team Lead", "lead-membership")
    supabaseMock.onTable("teams", () => ({ data: { created_by: "creator-1" }, error: null }))
    supabaseMock.onTable(
      "team_members",
      () => ({ data: { user_id: "creator-1" }, error: null }),
      (ctx) => ctx.selectArg === "user_id",
    )

    const res = await POST(postReq({ action: "removeMember", teamId: "t1", memberId: "creator-membership" }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Workspace creators cannot be removed" })
    expect(supabaseMock.findQuery((q) => q.table === "team_members" && q.action === "delete")).toBeUndefined()
  })
})
