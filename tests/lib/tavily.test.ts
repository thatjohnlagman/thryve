import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TAVILY_ACTIVE_SLOT_HEADER, TAVILY_KEYS_HEADER } from "@/lib/custom-api-keys"
import { runWithRequestCustomKeys } from "@/lib/server-key-context"
import {
  getTavilyApiKeys,
  getTavilyPoolStatus,
  markTavilyKeyLimited,
  searchTavilyWithRotation,
} from "@/lib/tavily"

describe("lib/tavily multi-key rotation & pool status", () => {
  beforeEach(() => {
    vi.stubEnv("TAVILY_API_KEY", "tvly-server-primary-111111")
    vi.stubEnv("TAVILY_API_KEY_2", "tvly-server-backup-222222")
    vi.stubEnv("TAVILY_API_KEY_3", "tvly-server-backup-333333")
    vi.stubEnv("TAVILY_API_KEYS", "")
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("collects and deduplicates server keys plus per-request custom header keys", () => {
    vi.stubEnv("TAVILY_API_KEYS", "tvly-server-primary-111111, tvly-multi-extra-444444")
    const headers = new Headers({
      [TAVILY_KEYS_HEADER]: "tvly-custom-user-555555,tvly-server-backup-222222",
    })

    const keys = runWithRequestCustomKeys(headers, () => getTavilyApiKeys())
    expect(keys).toEqual([
      "tvly-server-primary-111111",
      "tvly-multi-extra-444444",
      "tvly-server-backup-222222",
      "tvly-server-backup-333333",
      "tvly-custom-user-555555",
    ])
  })

  it("rotates cleanly to the next Tavily key when the first key hits 429 or 402", async () => {
    const usedAuthHeaders: string[] = []
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const auth = String((init?.headers as Record<string, string>)?.Authorization || "")
      usedAuthHeaders.push(auth)

      if (auth.includes("tvly-server-primary-111111")) {
        return new Response("Usage limit exceeded", { status: 432 })
      }
      if (auth.includes("tvly-server-backup-222222")) {
        return new Response("Too many requests", { status: 429 })
      }
      return new Response(
        JSON.stringify({ results: [{ title: "Rotated Result", url: "https://example.com" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )
    })
    vi.stubGlobal("fetch", fetchMock)

    const result = await searchTavilyWithRotation(["ai trends"], { maxResults: 3 })

    expect(usedAuthHeaders).toEqual([
      "Bearer tvly-server-primary-111111",
      "Bearer tvly-server-backup-222222",
      "Bearer tvly-server-backup-333333",
    ])
    expect(result.usedKeySlot).toBe(3)
    expect(result.rawResultsPerQuery[0].results?.[0]?.title).toBe("Rotated Result")
  })

  it("reports masked X / N pool status and reflects limit cooldowns", () => {
    vi.stubEnv("TAVILY_API_KEY", "tvly-unique-pool-aaaa1111")
    vi.stubEnv("TAVILY_API_KEY_2", "tvly-unique-pool-bbbb2222")
    vi.stubEnv("TAVILY_API_KEY_3", "")

    const prevVitest = process.env.VITEST
    try {
      delete process.env.VITEST
      markTavilyKeyLimited("tvly-unique-pool-aaaa1111")
    } finally {
      if (prevVitest !== undefined) process.env.VITEST = prevVitest
    }

    const headers = new Headers({
      [TAVILY_KEYS_HEADER]: "tvly-unique-custom-cccc3333",
    })

    const status = runWithRequestCustomKeys(headers, () => getTavilyPoolStatus())
    expect(status.totalKeys).toBe(3)
    expect(status.keys).toHaveLength(3)
    expect(status.keys[0]).toMatchObject({
      slot: 1,
      source: "server",
      status: "limit_hit",
    })
    expect(status.keys[0].maskedKey).not.toContain("aaaa1111")
    expect(status.keys[0].cooldownRemainingSec).toBeGreaterThan(0)
    expect(status.keys[1]).toMatchObject({
      slot: 2,
      source: "server",
      status: "ready",
    })
    expect(status.keys[2]).toMatchObject({
      slot: 3,
      source: "custom",
      status: "ready",
    })
    // Active slot skips cooled slot #1
    expect(status.activeSlot).toBeGreaterThanOrEqual(2)
    expect(status.label).toBe(`${status.activeSlot} / 3`)
  })

  it("prioritizes manually chosen Tavily slot via header in both status and search rotation", async () => {
    const usedAuthHeaders: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const auth = String((init?.headers as Record<string, string>)?.Authorization || "")
        usedAuthHeaders.push(auth)
        if (auth.includes("tvly-server-backup-222222")) {
          return new Response("Too many requests", { status: 429 })
        }
        return new Response(JSON.stringify({ results: [{ title: "OK" }] }), { status: 200 })
      }),
    )

    const headers = new Headers({ [TAVILY_ACTIVE_SLOT_HEADER]: "2" })
    const pool = runWithRequestCustomKeys(headers, () => getTavilyPoolStatus())
    expect(pool.mode).toBe("manual")
    expect(pool.preferredSlot).toBe(2)
    expect(pool.activeSlot).toBe(2)
    expect(pool.label).toBe("2 / 3")

    // Choosing slot #2 puts key #2 first, then fails over to #1 if #2 returns 429
    const res = await runWithRequestCustomKeys(headers, () =>
      searchTavilyWithRotation(["pinned test"], { maxResults: 1 }),
    )
    expect(usedAuthHeaders).toEqual([
      "Bearer tvly-server-backup-222222",
      "Bearer tvly-server-primary-111111",
    ])
    expect(res.usedKeySlot).toBe(1)
  })
})
