import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import type { NextRequest } from "next/server"

export interface TeamMetaEntry {
  color: string
  tag: string
  inviteCode: string
  guestCreator?: boolean
}

export interface ProjectMetaEntry {
  issue?: string
  reason?: string
  category?: string
  priority?: string
  url?: string
  is_pinned?: boolean
}

export interface WorkspacesMetaStore {
  teams: Record<string, TeamMetaEntry>
  projects: Record<string, ProjectMetaEntry>
}

export const TEAM_GRADIENTS = [
  "bg-gradient-to-br from-red-500 to-red-600",
  "bg-gradient-to-br from-purple-500 to-purple-600",
  "bg-gradient-to-br from-cyan-500 to-cyan-600",
  "bg-gradient-to-br from-orange-500 to-orange-600",
  "bg-gradient-to-br from-green-500 to-green-600",
]

const META_BUCKET = "utilities-files"
const META_PATH = "workspaces/meta.json"

export const TEAM_LEAD_ROLE = "Team Lead"
export const TEAM_MEMBER_ROLE = "Team Member"

export interface ActiveTeamMembership {
  id: string
  role: string
  is_active: boolean
}

/** True when a persisted team role carries administrative privileges. */
export function isTeamLeadRole(role?: string | null): boolean {
  const normalized = (role || "").trim().toLowerCase()
  return (
    normalized === "team lead" ||
    normalized === "group creator" ||
    normalized === "lead" ||
    normalized === "owner" ||
    normalized === "admin"
  )
}

/** Collapse persisted role variants into the two roles the app supports. */
export function normalizeTeamRole(role?: string | null): string {
  return isTeamLeadRole(role) ? TEAM_LEAD_ROLE : TEAM_MEMBER_ROLE
}

/**
 * Look up the caller's *active* membership in a team.
 *
 * Team reads and writes go through the service-role client (which bypasses RLS),
 * so every route must call this before touching team-scoped data.
 */
export async function getActiveTeamMembership(
  supabase: SupabaseClient,
  teamId: string,
  userId: string,
): Promise<ActiveTeamMembership | null> {
  if (!teamId || !userId) return null

  const { data, error } = await supabase
    .from("team_members")
    .select("id, role, is_active")
    .eq("team_id", teamId)
    .eq("user_id", userId)
    .eq("is_active", true)
    .maybeSingle()

  if (error || !data) return null

  return {
    id: data.id,
    role: normalizeTeamRole(data.role),
    is_active: data.is_active !== false,
  }
}

/**
 * Create the service-role Supabase client used for workspace reads/writes.
 *
 * Deliberately does not fall back to the anon key: server-side workspace code
 * bypasses RLS, so it must only run with the service-role credential.
 */
export function getWorkspacesAdminClient(): SupabaseClient | null {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey || supabaseUrl.includes("placeholder")) {
    return null
  }
  return createClient(supabaseUrl, serviceRoleKey)
}

/** Extract authenticated user from Authorization Bearer header, returning null for guest sessions. */
export async function resolveWorkspaceUser(
  request: NextRequest,
  supabase: SupabaseClient,
): Promise<{ id: string; email?: string; name?: string } | null> {
  try {
    const authHeader = request.headers.get("authorization")
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice(7).trim()
      if (token) {
        const {
          data: { user },
        } = await supabase.auth.getUser(token)
        if (user) {
          const first = (user.user_metadata?.first_name || "").trim()
          const last = (user.user_metadata?.last_name || "").trim()
          return {
            id: user.id,
            email: user.email,
            name: `${first} ${last}`.trim() || user.email?.split("@")[0] || "User",
          }
        }
      }
    }
  } catch {
    // Guest fallback when unauthenticated
  }
  return null
}

/** Generate a 6-character uppercase alphanumeric invite code. */
export function generateInviteCode(seedId?: string): string {
  if (seedId) {
    return seedId.replace(/-/g, "").slice(0, 6).toUpperCase()
  }
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  let code = ""
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)]
  }
  return code
}

const WORKSPACES_META_TTL_MS = 10_000
let cachedWorkspacesMeta: { data: WorkspacesMetaStore; expiresAt: number } | null = null

/** Load workspace metadata (invite codes, colors, project details & pins) from Supabase Storage. */
export async function loadWorkspacesMeta(supabase: SupabaseClient): Promise<WorkspacesMetaStore> {
  if (!process.env.VITEST && cachedWorkspacesMeta && Date.now() < cachedWorkspacesMeta.expiresAt) {
    return cachedWorkspacesMeta.data
  }
  try {
    const { data, error } = await supabase.storage.from(META_BUCKET).download(META_PATH)
    if (!error && data) {
      const parsed = JSON.parse(await data.text())
      const resolved: WorkspacesMetaStore = {
        teams: parsed?.teams && typeof parsed.teams === "object" ? parsed.teams : {},
        projects: parsed?.projects && typeof parsed.projects === "object" ? parsed.projects : {},
      }
      if (!process.env.VITEST) {
        cachedWorkspacesMeta = { data: resolved, expiresAt: Date.now() + WORKSPACES_META_TTL_MS }
      }
      return resolved
    }
  } catch {
    // First run with no metadata file yet.
  }
  return { teams: {}, projects: {} }
}

/** Persist workspace metadata back to Supabase Storage. */
export async function saveWorkspacesMeta(supabase: SupabaseClient, meta: WorkspacesMetaStore): Promise<boolean> {
  cachedWorkspacesMeta = null
  const { error } = await supabase.storage.from(META_BUCKET).upload(META_PATH, JSON.stringify(meta), {
    contentType: "application/json",
    upsert: true,
  })
  if (error) {
    console.warn("[Workspaces] Failed to save metadata:", error.message)
    return false
  }
  if (!process.env.VITEST) {
    cachedWorkspacesMeta = { data: meta, expiresAt: Date.now() + WORKSPACES_META_TTL_MS }
  }
  return true
}

/** Batch-lookup display names and initials from public.profiles without relying on PostgREST FK joins. */
export async function loadProfilesMap(
  supabase: SupabaseClient,
  userIds: (string | null | undefined)[],
): Promise<Record<string, { name: string; avatar: string }>> {
  const uniqueIds = Array.from(new Set(userIds.filter((id): id is string => Boolean(id))))
  const map: Record<string, { name: string; avatar: string }> = {}
  if (uniqueIds.length === 0) return map

  const { data } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, email")
    .in("id", uniqueIds)

  for (const row of data || []) {
    const full = `${row.first_name || ""} ${row.last_name || ""}`.trim()
    const name = full || row.email?.split("@")[0] || "Team Member"
    const avatar = (row.first_name?.charAt(0) || row.email?.charAt(0) || "U").toUpperCase()
    map[row.id] = { name, avatar }
  }
  return map
}
