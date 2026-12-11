import { afterEach, describe, expect, it, vi } from "vitest"
import {
  getWorkspacesAdminClient,
  isTeamLeadRole,
  normalizeTeamRole,
  TEAM_LEAD_ROLE,
  TEAM_MEMBER_ROLE,
} from "@/lib/workspaces"

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("getWorkspacesAdminClient", () => {
  it("never falls back to the anon key for server-side workspace access", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co")
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key")
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "")

    expect(getWorkspacesAdminClient()).toBeNull()
  })

  it("creates a client when the service-role key is configured", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co")
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role")

    expect(getWorkspacesAdminClient()).not.toBeNull()
  })

  it("refuses placeholder or missing project URLs", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://placeholder.supabase.co")
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-role")
    expect(getWorkspacesAdminClient()).toBeNull()

    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "")
    expect(getWorkspacesAdminClient()).toBeNull()
  })
})

describe("team role helpers", () => {
  it("recognizes persisted lead variants case-insensitively", () => {
    for (const role of ["Team Lead", "team lead", "Group Creator", "Lead", "OWNER", "admin", "  Team Lead  "]) {
      expect(isTeamLeadRole(role)).toBe(true)
    }
    for (const role of ["Team Member", "member", "", null, undefined]) {
      expect(isTeamLeadRole(role)).toBe(false)
    }
  })

  it("normalizes roles to the two values the app supports", () => {
    expect(normalizeTeamRole("Admin")).toBe(TEAM_LEAD_ROLE)
    expect(normalizeTeamRole("Group Creator")).toBe(TEAM_LEAD_ROLE)
    expect(normalizeTeamRole("Team Member")).toBe(TEAM_MEMBER_ROLE)
    expect(normalizeTeamRole(null)).toBe(TEAM_MEMBER_ROLE)
  })
})
