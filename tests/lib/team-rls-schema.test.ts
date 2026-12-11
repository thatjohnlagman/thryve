import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const schema = readFileSync(fileURLToPath(new URL("../../supabase-schema.sql", import.meta.url)), "utf8")

describe("team RLS schema", () => {
  it("does not ship permissive USING (true) policies", () => {
    expect(schema).not.toContain("USING (true)")
  })

  it("defines SECURITY DEFINER membership helpers that avoid RLS recursion", () => {
    for (const fn of ["is_active_team_member", "is_team_lead"]) {
      expect(schema).toMatch(
        new RegExp(
          `CREATE OR REPLACE FUNCTION public\\.${fn}\\(target_team_id UUID\\)[\\s\\S]*?SECURITY DEFINER[\\s\\S]*?SET search_path = public[\\s\\S]*?tm\\.is_active IS TRUE`,
        ),
      )
    }
  })

  it("scopes every team-table SELECT policy to active members", () => {
    const patterns = [
      /ON public\.teams FOR SELECT\s+USING \(public\.is_active_team_member\(id\)/,
      /ON public\.team_members FOR SELECT\s+USING \(public\.is_active_team_member\(team_id\)/,
      /ON public\.team_announcements FOR SELECT\s+USING \(public\.is_active_team_member\(team_id\)/,
      /ON public\.team_projects FOR SELECT\s+USING \(public\.is_active_team_member\(team_id\)/,
      /ON public\.team_chat_messages FOR SELECT\s+USING \(public\.is_active_team_member\(team_id\)/,
    ]

    for (const pattern of patterns) {
      expect(schema).toMatch(pattern)
    }
  })

  it("requires lead role for team administration policies", () => {
    expect(schema).toMatch(
      /ON public\.teams FOR UPDATE\s+USING \(public\.is_team_lead\(id\)\)\s+WITH CHECK \(public\.is_team_lead\(id\)\)/,
    )
    expect(schema).toMatch(/ON public\.teams FOR DELETE\s+USING \(public\.is_team_lead\(id\)\)/)
    expect(schema).toMatch(
      /ON public\.team_members FOR UPDATE\s+USING \(public\.is_team_lead\(team_id\)\)/,
    )
  })

  it("requires joins to go through the service-role API, not direct client inserts", () => {
    expect(schema).not.toMatch(/ON public\.team_members FOR INSERT/)
    expect(schema).toMatch(/role TEXT DEFAULT 'Team Member'/)
  })
})
