import { type NextRequest, NextResponse } from "next/server"
import {
  TEAM_GRADIENTS,
  generateInviteCode,
  loadProfilesMap,
  loadWorkspacesMeta,
  resolveWorkspaceUser,
  saveWorkspacesMeta,
  getWorkspacesAdminClient,
} from "@/lib/workspaces"
import { sanitizeString } from "@/lib/security"

const LEADER_ROLE_RE = /^(group creator|team lead|leader|owner|admin|creator)$/i

export const dynamic = "force-dynamic"
export const revalidate = 0

export async function GET(request: NextRequest) {
  try {
    const supabase = getWorkspacesAdminClient()
    if (!supabase) {
      return NextResponse.json({ success: true, teams: [] })
    }

    const user = await resolveWorkspaceUser(request, supabase)
    const meta = await loadWorkspacesMeta(supabase)
    const { searchParams } = new URL(request.url)
    const teamId = searchParams.get("teamId")

    // Team details bundle
    if (teamId) {
      const [{ data: teamRow }, { data: announcements }, { data: projects }, { data: members }, { data: messages }] = await Promise.all([
        supabase.from("teams").select("id, created_by").eq("id", teamId).maybeSingle(),
        supabase.from("team_announcements").select("*").eq("team_id", teamId).order("created_at", { ascending: false }),
        supabase.from("team_projects").select("*").eq("team_id", teamId).order("created_at", { ascending: false }),
        supabase.from("team_members").select("*").eq("team_id", teamId),
        supabase
          .from("team_chat_messages")
          .select("*")
          .eq("team_id", teamId)
          .order("created_at", { ascending: true })
          .limit(50),
      ])

      const userIds = [
        ...(announcements || []).map((a) => a.user_id),
        ...(members || []).map((m) => m.user_id),
        ...(messages || []).map((m) => m.user_id),
      ]
      const profilesMap = await loadProfilesMap(supabase, userIds)

      const formattedAnnouncements = (announcements || []).map((a: any) => {
        const prof = a.user_id ? profilesMap[a.user_id] : null
        return {
          id: a.id,
          team_id: a.team_id,
          title: a.title,
          description: a.content ?? a.description ?? "",
          content: a.content ?? a.description ?? "",
          user: prof || { name: "Workspace Member", avatar: "W" },
          timestamp: new Date(a.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          created_at: a.created_at,
        }
      })

      const formattedProjects = (projects || []).map((p: any) => {
        const pMeta = meta.projects[p.id] || {}
        return {
          id: p.id,
          team_id: p.team_id,
          title: p.title,
          description: p.description || "",
          issue: pMeta.issue ?? p.issue ?? p.description ?? "",
          reason: pMeta.reason ?? p.reason ?? "",
          category: pMeta.category ?? p.category ?? "General",
          priority: pMeta.priority ?? p.priority ?? "Medium",
          url: pMeta.url ?? p.url ?? "",
          is_pinned: Boolean(pMeta.is_pinned ?? p.is_pinned),
          status: p.status || "active",
          created_at: p.created_at,
        }
      })

      const formattedMembers = (members || [])
        .map((m: any) => {
          const prof = m.user_id ? profilesMap[m.user_id] : null
          const isMemberCreator = Boolean(
            (teamRow?.created_by && m.user_id && m.user_id === teamRow.created_by) ||
              LEADER_ROLE_RE.test(String(m.role || "")),
          )
          return {
            id: m.id,
            user_id: m.user_id,
            name: prof?.name || "Workspace Member",
            avatar: prof?.avatar || "W",
            role: isMemberCreator ? "Group Creator" : m.role || "Team Member",
            isCreator: isMemberCreator,
          }
        })
        .sort((a: any, b: any) => Number(b.isCreator) - Number(a.isCreator))

      const formattedMessages = (messages || []).map((m: any) => {
        const prof = m.user_id ? profilesMap[m.user_id] : null
        return {
          id: m.id,
          user: prof?.name || "Workspace Member",
          message: m.message,
          timestamp: new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          isUser: user ? m.user_id === user.id : m.user_id === null,
          created_at: m.created_at,
        }
      })

      const isCreator = Boolean(user?.id && teamRow?.created_by && teamRow.created_by === user.id)
      const isTeamLeadMember = Boolean(
        user?.id &&
          (members || []).some((m: any) => m.user_id === user.id && LEADER_ROLE_RE.test(String(m.role || ""))),
      )
      const isGuestCreator = Boolean(!user && teamRow && teamRow.created_by === null)
      const isLeader = isCreator || isTeamLeadMember || isGuestCreator

      return NextResponse.json({
        success: true,
        announcements: formattedAnnouncements,
        projects: formattedProjects,
        members: formattedMembers,
        messages: formattedMessages,
        currentUserId: user?.id || null,
        teamCreatedBy: teamRow?.created_by || null,
        isLeader,
      })
    }

    // List user's workspaces (memberships + created teams)
    let teamRows: any[] = []
    if (user) {
      const [{ data: memberships }, { data: createdTeams }] = await Promise.all([
        supabase.from("team_members").select("team_id").eq("user_id", user.id),
        supabase.from("teams").select("*").eq("created_by", user.id),
      ])

      const memberTeamIds = (memberships || []).map((m) => m.team_id)
      let joinedTeams: any[] = []
      if (memberTeamIds.length > 0) {
        const { data } = await supabase.from("teams").select("*").in("id", memberTeamIds)
        joinedTeams = data || []
      }

      const combined = new Map<string, any>()
      for (const t of [...joinedTeams, ...(createdTeams || [])]) {
        combined.set(t.id, t)
      }
      teamRows = Array.from(combined.values())
    } else {
      const { data: guestTeams } = await supabase.from("teams").select("*").is("created_by", null)
      teamRows = guestTeams || []
    }

    const teamIds = teamRows.map((t) => t.id)
    let allMembers: any[] = []
    if (teamIds.length > 0) {
      const { data } = await supabase.from("team_members").select("team_id, user_id").in("team_id", teamIds)
      allMembers = data || []
    }

    const profilesMap = await loadProfilesMap(
      supabase,
      allMembers.map((m) => m.user_id),
    )

    let metaDirty = false
    const formattedTeams = teamRows.map((team, idx) => {
      let tMeta = meta.teams[team.id]
      if (!tMeta) {
        tMeta = {
          color: TEAM_GRADIENTS[idx % TEAM_GRADIENTS.length],
          tag: "Workspace",
          inviteCode: team.invite_code || generateInviteCode(team.id),
        }
        meta.teams[team.id] = tMeta
        metaDirty = true
      }

      const membersForTeam = allMembers.filter((m) => m.team_id === team.id)
      const memberAvatars =
        membersForTeam.length > 0
          ? membersForTeam.slice(0, 3).map((m) => profilesMap[m.user_id]?.avatar || "W")
          : [user?.name?.charAt(0).toUpperCase() || "W"]

      return {
        id: team.id,
        name: team.name,
        description: team.description || "Workspace Description",
        tag: tMeta.tag || team.tag || "Workspace",
        color: tMeta.color || team.color || TEAM_GRADIENTS[0],
        inviteCode: tMeta.inviteCode || team.invite_code || generateInviteCode(team.id),
        memberAvatars,
        member_count: Math.max(membersForTeam.length, 1),
      }
    })

    if (metaDirty) {
      await saveWorkspacesMeta(supabase, meta)
    }

    return NextResponse.json({ success: true, teams: formattedTeams })
  } catch (error: any) {
    console.error("[Workspaces GET] Error:", error)
    return NextResponse.json({ error: error?.message || "Failed to load workspaces" }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = getWorkspacesAdminClient()
    if (!supabase) {
      return NextResponse.json({ error: "Supabase service is not configured" }, { status: 500 })
    }

    const body = await request.json()
    const { action } = body
    const user = await resolveWorkspaceUser(request, supabase)
    const meta = await loadWorkspacesMeta(supabase)

    if (action === "createTeam") {
      const name = sanitizeString(body.name, { maxLength: 120 })
      const description = sanitizeString(body.description, { maxLength: 1000 }) || "Workspace Description"
      if (!name) {
        return NextResponse.json({ error: "Team name is required" }, { status: 400 })
      }

      const { data: team, error: teamError } = await supabase
        .from("teams")
        .insert({
          name,
          description,
          created_by: user?.id || null,
        })
        .select()
        .single()

      if (teamError || !team) {
        console.error("[Workspaces createTeam] Insert failed:", teamError)
        return NextResponse.json({ error: teamError?.message || "Failed to create team" }, { status: 500 })
      }

      if (user?.id) {
        const { error: memberError } = await supabase.from("team_members").insert({
          team_id: team.id,
          user_id: user.id,
          role: "Group Creator",
        })
        if (memberError) {
          console.error("[Workspaces createTeam] Member insert failed:", memberError)
        }
      }

      const color = TEAM_GRADIENTS[Math.floor(Math.random() * TEAM_GRADIENTS.length)]
      const inviteCode = generateInviteCode(team.id)
      meta.teams[team.id] = {
        color,
        tag: "Workspace",
        inviteCode,
        guestCreator: !user,
      }
      await saveWorkspacesMeta(supabase, meta)

      const avatar = user?.name?.charAt(0).toUpperCase() || user?.email?.charAt(0).toUpperCase() || "W"
      return NextResponse.json({
        success: true,
        team: {
          id: team.id,
          name: team.name,
          description: team.description,
          tag: "Workspace",
          color,
          inviteCode,
          memberAvatars: [avatar],
          member_count: 1,
        },
      })
    }

    if (action === "joinTeam") {
      const code = sanitizeString(body.teamCode, { maxLength: 32 }).toUpperCase()
      if (!code) {
        return NextResponse.json({ error: "Team code is required" }, { status: 400 })
      }

      // Look up team ID from metadata inviteCode or prefix match on team ID
      let matchedTeamId = Object.entries(meta.teams).find(([, entry]) => entry.inviteCode.toUpperCase() === code)?.[0]
      const { data: allTeams } = await supabase.from("teams").select("*")
      const matchedTeam =
        (matchedTeamId ? (allTeams || []).find((t) => t.id === matchedTeamId) : null) ||
        (allTeams || []).find((t) => generateInviteCode(t.id) === code)

      if (!matchedTeam) {
        return NextResponse.json({ error: "Invalid team code" }, { status: 404 })
      }
      const resolvedTeamId: string = matchedTeam.id

      if (user?.id) {
        const { data: existing } = await supabase
          .from("team_members")
          .select("id")
          .eq("team_id", resolvedTeamId)
          .eq("user_id", user.id)
          .maybeSingle()

        if (existing) {
          return NextResponse.json({ error: "You are already a member of this team" }, { status: 400 })
        }

        const { error: memberError } = await supabase.from("team_members").insert({
          team_id: resolvedTeamId,
          user_id: user.id,
          role: "Team Member",
        })
        if (memberError) {
          return NextResponse.json({ error: "Failed to join team" }, { status: 500 })
        }
      }

      const tMeta = meta.teams[resolvedTeamId] || {
        color: TEAM_GRADIENTS[0],
        tag: "Workspace",
        inviteCode: code,
      }

      return NextResponse.json({
        success: true,
        team: {
          id: matchedTeam.id,
          name: matchedTeam.name,
          description: matchedTeam.description || "",
          tag: tMeta.tag,
          color: tMeta.color,
          inviteCode: tMeta.inviteCode,
        },
      })
    }

    if (action === "sendMessage") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      const message = sanitizeString(body.message, { maxLength: 4000 })
      if (!teamId || !message) {
        return NextResponse.json({ error: "teamId and message are required" }, { status: 400 })
      }

      const { data, error } = await supabase
        .from("team_chat_messages")
        .insert({
          team_id: teamId,
          user_id: user?.id || null,
          message,
        })
        .select()
        .single()

      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Failed to send message" }, { status: 500 })
      }

      return NextResponse.json({
        success: true,
        message: {
          id: data.id,
          user: user?.name || "You",
          message: data.message,
          timestamp: new Date(data.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          isUser: true,
          created_at: data.created_at,
        },
      })
    }

    if (action === "addAnnouncement") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      const title = sanitizeString(body.title, { maxLength: 200 })
      const description = sanitizeString(body.description, { maxLength: 2000 })
      if (!teamId || !title || !description) {
        return NextResponse.json({ error: "teamId, title, and description are required" }, { status: 400 })
      }

      const { data, error } = await supabase
        .from("team_announcements")
        .insert({
          team_id: teamId,
          user_id: user?.id || null,
          title,
          content: description,
        })
        .select()
        .single()

      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Failed to add announcement" }, { status: 500 })
      }

      return NextResponse.json({
        success: true,
        announcement: {
          id: data.id,
          team_id: data.team_id,
          title: data.title,
          description: data.content,
          content: data.content,
          user: {
            name: user?.name || "Workspace Member",
            avatar: (user?.name?.charAt(0) || "W").toUpperCase(),
          },
          timestamp: new Date(data.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      })
    }

    if (action === "createProject") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      const title = sanitizeString(body.title, { maxLength: 200 })
      const issue = sanitizeString(body.issue, { maxLength: 1000 })
      const reason = sanitizeString(body.reason, { maxLength: 1000 })
      const category = sanitizeString(body.category, { maxLength: 100 }) || "General"
      const priority = sanitizeString(body.priority, { maxLength: 50 }) || "Medium"
      const url = sanitizeString(body.url, { maxLength: 500 })

      if (!teamId || !title) {
        return NextResponse.json({ error: "teamId and title are required" }, { status: 400 })
      }

      const { data, error } = await supabase
        .from("team_projects")
        .insert({
          team_id: teamId,
          title,
          description: issue || reason || "Workspace project",
          status: "active",
          created_by: user?.id || null,
        })
        .select()
        .single()

      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Failed to create project" }, { status: 500 })
      }

      meta.projects[data.id] = { issue, reason, category, priority, url, is_pinned: false }
      await saveWorkspacesMeta(supabase, meta)

      return NextResponse.json({
        success: true,
        project: {
          ...data,
          issue,
          reason,
          category,
          priority,
          url,
          is_pinned: false,
        },
      })
    }

    if (action === "updateProject") {
      const projectId = sanitizeString(body.projectId, { maxLength: 100 })
      const title = sanitizeString(body.title, { maxLength: 200 })
      const issue = sanitizeString(body.issue, { maxLength: 1000 })
      const reason = sanitizeString(body.reason, { maxLength: 1000 })
      const category = sanitizeString(body.category, { maxLength: 100 }) || "General"
      const priority = sanitizeString(body.priority, { maxLength: 50 }) || "Medium"
      const url = sanitizeString(body.url, { maxLength: 500 })

      if (!projectId || !title) {
        return NextResponse.json({ error: "projectId and title are required" }, { status: 400 })
      }

      const { data, error } = await supabase
        .from("team_projects")
        .update({ title, description: issue || reason || "Workspace project" })
        .eq("id", projectId)
        .select()
        .single()

      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Failed to update project" }, { status: 500 })
      }

      const prevPin = meta.projects[projectId]?.is_pinned || false
      meta.projects[projectId] = { issue, reason, category, priority, url, is_pinned: prevPin }
      await saveWorkspacesMeta(supabase, meta)

      return NextResponse.json({ success: true, project: { ...data, ...meta.projects[projectId] } })
    }

    if (action === "togglePin") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      const projectId = sanitizeString(body.projectId, { maxLength: 100 })
      const currentPinStatus = Boolean(body.currentPinStatus)
      if (!teamId || !projectId) {
        return NextResponse.json({ error: "teamId and projectId are required" }, { status: 400 })
      }

      const { data: teamProjects } = await supabase.from("team_projects").select("id").eq("team_id", teamId)
      const nextPin = !currentPinStatus

      if (nextPin) {
        for (const row of teamProjects || []) {
          meta.projects[row.id] = { ...(meta.projects[row.id] || {}), is_pinned: row.id === projectId }
        }
      } else {
        meta.projects[projectId] = { ...(meta.projects[projectId] || {}), is_pinned: false }
      }
      await saveWorkspacesMeta(supabase, meta)
      return NextResponse.json({ success: true, is_pinned: nextPin })
    }

    if (action === "deleteProject") {
      const projectId = sanitizeString(body.projectId, { maxLength: 100 })
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      if (!projectId) {
        return NextResponse.json({ error: "projectId is required" }, { status: 400 })
      }

      let deleteQuery = supabase.from("team_projects").delete().eq("id", projectId)
      if (teamId) {
        deleteQuery = deleteQuery.eq("team_id", teamId)
      }
      const { error } = await deleteQuery
      if (error) {
        return NextResponse.json({ error: error.message || "Failed to delete project" }, { status: 500 })
      }

      delete meta.projects[projectId]
      await saveWorkspacesMeta(supabase, meta)
      return NextResponse.json({ success: true })
    }

    if (action === "leaveTeam") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      if (!teamId) {
        return NextResponse.json({ error: "teamId is required" }, { status: 400 })
      }
      if (user?.id) {
        const { error } = await supabase
          .from("team_members")
          .delete()
          .eq("team_id", teamId)
          .eq("user_id", user.id)
        if (error) {
          return NextResponse.json({ error: error.message || "Failed to leave workspace" }, { status: 500 })
        }
      }
      return NextResponse.json({ success: true })
    }

    if (action === "renameTeam") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      const name = sanitizeString(body.name, { maxLength: 120 })
      if (!teamId || !name) {
        return NextResponse.json({ error: "teamId and name are required" }, { status: 400 })
      }
      const { data, error } = await supabase
        .from("teams")
        .update({ name })
        .eq("id", teamId)
        .select()
        .single()
      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Failed to rename workspace" }, { status: 500 })
      }
      return NextResponse.json({ success: true, team: data })
    }

    if (action === "deleteTeam") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      if (!teamId) {
        return NextResponse.json({ error: "teamId is required" }, { status: 400 })
      }
      await Promise.all([
        supabase.from("team_chat_messages").delete().eq("team_id", teamId),
        supabase.from("team_announcements").delete().eq("team_id", teamId),
        supabase.from("team_projects").delete().eq("team_id", teamId),
        supabase.from("team_members").delete().eq("team_id", teamId),
      ])
      const { error } = await supabase.from("teams").delete().eq("id", teamId)
      if (error) {
        return NextResponse.json({ error: error.message || "Failed to delete workspace" }, { status: 500 })
      }
      delete meta.teams[teamId]
      await saveWorkspacesMeta(supabase, meta)
      return NextResponse.json({ success: true })
    }

    if (action === "removeMember") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      const memberId = sanitizeString(body.memberId, { maxLength: 100 })
      if (!teamId || !memberId) {
        return NextResponse.json({ error: "teamId and memberId are required" }, { status: 400 })
      }

      const [{ data: teamRow }, { data: teamMembers }] = await Promise.all([
        supabase.from("teams").select("id, created_by").eq("id", teamId).maybeSingle(),
        supabase.from("team_members").select("id, user_id, role").eq("team_id", teamId),
      ])

      const isCreator = Boolean(user?.id && teamRow?.created_by && teamRow.created_by === user.id)
      const isTeamLeadMember = Boolean(
        user?.id &&
          (teamMembers || []).some((m: any) => m.user_id === user.id && LEADER_ROLE_RE.test(String(m.role || ""))),
      )
      const isGuestCreator = Boolean(!user && (!teamRow || teamRow.created_by === null))

      if (!(isCreator || isTeamLeadMember || isGuestCreator)) {
        return NextResponse.json(
          { error: "Only the workspace creator or team lead can remove members" },
          { status: 403 },
        )
      }

      const targetMember = (teamMembers || []).find((m: any) => m.id === memberId)
      if (
        targetMember &&
        ((teamRow?.created_by && targetMember.user_id === teamRow.created_by) ||
          (user?.id && targetMember.user_id === user.id))
      ) {
        return NextResponse.json(
          { error: "Cannot remove the workspace creator or yourself. Use Leave Workspace instead." },
          { status: 400 },
        )
      }

      const { error } = await supabase
        .from("team_members")
        .delete()
        .eq("id", memberId)
        .eq("team_id", teamId)
      if (error) {
        return NextResponse.json({ error: error.message || "Failed to remove member" }, { status: 500 })
      }
      return NextResponse.json({ success: true })
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 })
  } catch (error: any) {
    console.error("[Workspaces POST] Error:", error)
    return NextResponse.json({ error: error?.message || "Internal server error" }, { status: 500 })
  }
}
