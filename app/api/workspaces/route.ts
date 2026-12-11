import { type NextRequest, NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"
import {
  TEAM_GRADIENTS,
  TEAM_LEAD_ROLE,
  TEAM_MEMBER_ROLE,
  generateInviteCode,
  getActiveTeamMembership,
  isTeamLeadRole,
  loadProfilesMap,
  loadWorkspacesMeta,
  resolveWorkspaceUser,
  saveWorkspacesMeta,
  getWorkspacesAdminClient,
} from "@/lib/workspaces"
import { sanitizeString } from "@/lib/security"
import { notifyTeamMembers } from "@/lib/server-notifications"

const LEADER_ROLE_RE = /^(group creator|team lead|leader|owner|admin|creator)$/i

export const dynamic = "force-dynamic"
export const revalidate = 0

const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 })
const notATeamMember = () => NextResponse.json({ error: "Not a team member" }, { status: 403 })
const teamLeadRequired = () => NextResponse.json({ error: "Team lead access required" }, { status: 403 })

/** Resolve an active membership or return the 403 response to send. */
async function resolveMembership(supabase: SupabaseClient, teamId: string, userId: string) {
  const membership = await getActiveTeamMembership(supabase, teamId, userId)
  return membership ? { membership, error: null as null } : { membership: null, error: notATeamMember() }
}

/** Resolve an active lead membership or return the 403 response to send. */
async function resolveLeadMembership(supabase: SupabaseClient, teamId: string, userId: string) {
  const membership = await getActiveTeamMembership(supabase, teamId, userId)
  if (!membership) return { membership: null, error: notATeamMember() }
  if (!isTeamLeadRole(membership.role)) return { membership: null, error: teamLeadRequired() }
  return { membership, error: null as null }
}

export async function GET(request: NextRequest) {
  try {
    const supabase = getWorkspacesAdminClient()
    if (!supabase) {
      return NextResponse.json({ success: true, teams: [] })
    }

    const user = await resolveWorkspaceUser(request, supabase)
    if (!user) {
      return unauthorized()
    }

    const { searchParams } = new URL(request.url)
    const teamId = searchParams.get("teamId")

    // Team details bundle — only active members may read it.
    if (teamId) {
      const { membership, error: membershipError } = await resolveMembership(supabase, teamId, user.id)
      if (membershipError || !membership) return membershipError ?? notATeamMember()

      const meta = await loadWorkspacesMeta(supabase)

      const [{ data: teamRow }, { data: announcements }, { data: projects }, { data: members }, { data: messages }] = await Promise.all([
        supabase.from("teams").select("id, created_by").eq("id", teamId).maybeSingle(),
        supabase.from("team_announcements").select("*").eq("team_id", teamId).order("created_at", { ascending: false }),
        supabase.from("team_projects").select("*").eq("team_id", teamId).order("created_at", { ascending: false }),
        supabase.from("team_members").select("*").eq("team_id", teamId).eq("is_active", true),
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
              /^group creator$/i.test(String(m.role || "")),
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
          isUser: m.user_id === user.id,
          created_at: m.created_at,
        }
      })

      return NextResponse.json({
        success: true,
        announcements: formattedAnnouncements,
        projects: formattedProjects,
        members: formattedMembers,
        messages: formattedMessages,
        currentUserId: user.id,
        currentUserRole: membership.role,
        isLead: isTeamLeadRole(membership.role),
        teamCreatedBy: teamRow?.created_by || null,
        isLeader: isTeamLeadRole(membership.role),
      })
    }

    const meta = await loadWorkspacesMeta(supabase)

    // List only workspaces the user actively belongs to (or owns).
    const [{ data: memberships }, { data: createdTeams }] = await Promise.all([
      supabase.from("team_members").select("team_id, role").eq("user_id", user.id).eq("is_active", true),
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
    const teamRows: any[] = Array.from(combined.values())

    const teamIds = teamRows.map((t) => t.id)
    let allMembers: any[] = []
    if (teamIds.length > 0) {
      const { data } = await supabase
        .from("team_members")
        .select("team_id, user_id")
        .in("team_id", teamIds)
        .eq("is_active", true)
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
    if (!user) {
      return unauthorized()
    }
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
          created_by: user.id,
        })
        .select()
        .single()

      if (teamError || !team) {
        console.error("[Workspaces createTeam] Insert failed:", teamError)
        return NextResponse.json({ error: teamError?.message || "Failed to create team" }, { status: 500 })
      }

      const { error: memberError } = await supabase.from("team_members").insert({
        team_id: team.id,
        user_id: user.id,
        role: TEAM_LEAD_ROLE,
      })
      if (memberError) {
        console.error("[Workspaces createTeam] Member insert failed:", memberError)
      }

      const color = TEAM_GRADIENTS[Math.floor(Math.random() * TEAM_GRADIENTS.length)]
      const inviteCode = generateInviteCode(team.id)
      meta.teams[team.id] = {
        color,
        tag: "Workspace",
        inviteCode,
      }
      await saveWorkspacesMeta(supabase, meta)

      const avatar = user.name?.charAt(0).toUpperCase() || user.email?.charAt(0).toUpperCase() || "W"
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
        role: TEAM_MEMBER_ROLE,
      })
      if (memberError) {
        return NextResponse.json({ error: "Failed to join team" }, { status: 500 })
      }

      const tMeta = meta.teams[resolvedTeamId] || {
        color: TEAM_GRADIENTS[0],
        tag: "Workspace",
        inviteCode: code,
      }

      await notifyTeamMembers(supabase, {
        teamId: resolvedTeamId,
        actorUserId: user.id,
        eventKeyPrefix: `team-member-${resolvedTeamId}-${user.id}`,
        type: "team-member",
        title: `New member in ${matchedTeam.name}`,
        description: `${user.name || "A teammate"} joined the workspace.`,
        targetId: resolvedTeamId,
      })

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

      const { error: membershipError } = await resolveMembership(supabase, teamId, user.id)
      if (membershipError) return membershipError

      const { data, error } = await supabase
        .from("team_chat_messages")
        .insert({
          team_id: teamId,
          user_id: user.id,
          message,
        })
        .select()
        .single()

      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Failed to send message" }, { status: 500 })
      }

      await notifyTeamMembers(supabase, {
        teamId,
        actorUserId: user.id,
        eventKeyPrefix: `team-chat-${data.id}`,
        type: "team-chat",
        title: `New message from ${user.name || "Teammate"}`,
        description: message.length > 120 ? `${message.slice(0, 117)}...` : message,
        targetId: teamId,
      })

      return NextResponse.json({
        success: true,
        message: {
          id: data.id,
          user: user.name || "You",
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

      const { error: membershipError } = await resolveMembership(supabase, teamId, user.id)
      if (membershipError) return membershipError

      const { data, error } = await supabase
        .from("team_announcements")
        .insert({
          team_id: teamId,
          user_id: user.id,
          title,
          content: description,
        })
        .select()
        .single()

      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Failed to add announcement" }, { status: 500 })
      }

      await notifyTeamMembers(supabase, {
        teamId,
        actorUserId: user.id,
        eventKeyPrefix: `team-announcement-${data.id}`,
        type: "team-announcement",
        title: `Announcement: ${title}`,
        description: `${user.name || "Teammate"} posted: ${description.length > 110 ? `${description.slice(0, 107)}...` : description}`,
        targetId: teamId,
      })

      return NextResponse.json({
        success: true,
        announcement: {
          id: data.id,
          team_id: data.team_id,
          title: data.title,
          description: data.content,
          content: data.content,
          user: {
            name: user.name || "Workspace Member",
            avatar: (user.name?.charAt(0) || "W").toUpperCase(),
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

      const { error: membershipError } = await resolveMembership(supabase, teamId, user.id)
      if (membershipError) return membershipError

      const { data, error } = await supabase
        .from("team_projects")
        .insert({
          team_id: teamId,
          title,
          description: issue || reason || "Workspace project",
          status: "active",
          created_by: user.id,
        })
        .select()
        .single()

      if (error || !data) {
        return NextResponse.json({ error: error?.message || "Failed to create project" }, { status: 500 })
      }

      meta.projects[data.id] = { issue, reason, category, priority, url, is_pinned: false }
      await saveWorkspacesMeta(supabase, meta)

      await notifyTeamMembers(supabase, {
        teamId,
        actorUserId: user.id,
        eventKeyPrefix: `team-project-${data.id}`,
        type: "team-project",
        title: `Shared project: ${title}`,
        description: `${user.name || "Teammate"} added "${title}" to the team workspace.`,
        targetId: teamId,
      })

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

      const { data: existingProject, error: lookupError } = await supabase
        .from("team_projects")
        .select("id, team_id")
        .eq("id", projectId)
        .maybeSingle()

      if (lookupError) {
        return NextResponse.json({ error: lookupError.message || "Failed to update project" }, { status: 500 })
      }
      if (!existingProject?.team_id) {
        return NextResponse.json({ error: "Project not found" }, { status: 404 })
      }

      const { error: membershipError } = await resolveMembership(supabase, existingProject.team_id, user.id)
      if (membershipError) return membershipError

      const { data, error } = await supabase
        .from("team_projects")
        .update({ title, description: issue || reason || "Workspace project" })
        .eq("id", projectId)
        .eq("team_id", existingProject.team_id)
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

      const { error: membershipError } = await resolveMembership(supabase, teamId, user.id)
      if (membershipError) return membershipError

      const { data: teamProjects } = await supabase.from("team_projects").select("id").eq("team_id", teamId)
      if (!(teamProjects || []).some((row: any) => row.id === projectId)) {
        return NextResponse.json({ error: "Project not found" }, { status: 404 })
      }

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

      const { data: project, error: lookupError } = await supabase
        .from("team_projects")
        .select("id, team_id")
        .eq("id", projectId)
        .maybeSingle()

      if (lookupError) {
        return NextResponse.json({ error: lookupError.message || "Failed to delete project" }, { status: 500 })
      }
      if (!project?.team_id || (teamId && teamId !== project.team_id)) {
        return NextResponse.json({ error: "Project not found" }, { status: 404 })
      }

      const { error: membershipError } = await resolveMembership(supabase, project.team_id, user.id)
      if (membershipError) return membershipError

      const { error } = await supabase
        .from("team_projects")
        .delete()
        .eq("id", projectId)
        .eq("team_id", project.team_id)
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
      const { error } = await supabase
        .from("team_members")
        .delete()
        .eq("team_id", teamId)
        .eq("user_id", user.id)
      if (error) {
        return NextResponse.json({ error: error.message || "Failed to leave workspace" }, { status: 500 })
      }
      return NextResponse.json({ success: true })
    }

    if (action === "renameTeam") {
      const teamId = sanitizeString(body.teamId, { maxLength: 100 })
      const name = sanitizeString(body.name, { maxLength: 120 })
      if (!teamId || !name) {
        return NextResponse.json({ error: "teamId and name are required" }, { status: 400 })
      }
      const { error: membershipError } = await resolveLeadMembership(supabase, teamId, user.id)
      if (membershipError) return membershipError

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
      const { error: membershipError } = await resolveLeadMembership(supabase, teamId, user.id)
      if (membershipError) return membershipError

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
      const { membership, error: membershipError } = await resolveLeadMembership(supabase, teamId, user.id)
      if (membershipError) return membershipError
      if (membership?.id === memberId) {
        return NextResponse.json({ error: "Team leads cannot remove themselves" }, { status: 400 })
      }

      const [{ data: teamRow }, { data: targetMember }] = await Promise.all([
        supabase.from("teams").select("created_by").eq("id", teamId).maybeSingle(),
        supabase.from("team_members").select("user_id").eq("id", memberId).eq("team_id", teamId).maybeSingle(),
      ])
      if (targetMember?.user_id === user.id) {
        return NextResponse.json({ error: "Team leads cannot remove themselves" }, { status: 400 })
      }
      if (teamRow?.created_by && targetMember?.user_id === teamRow.created_by) {
        return NextResponse.json(
          { error: "Workspace creators cannot be removed" },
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
