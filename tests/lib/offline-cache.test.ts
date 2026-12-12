import { describe, expect, it, vi, afterEach } from "vitest"
import {
  clearUserOfflineCaches,
  getCachedAuthUser,
  getCachedChatConversations,
  getCachedChatMessages,
  getCachedNews,
  getCachedProfile,
  getCachedPrototypes,
  getCachedTeamDetails,
  getCachedTrends,
  getCachedUtilities,
  getCachedWorkspaces,
  getOfflineReadinessSummary,
  isNetworkOfflineError,
  saveCachedAuthUser,
  saveCachedChatConversations,
  saveCachedChatMessages,
  saveCachedNews,
  saveCachedProfile,
  saveCachedPrototypes,
  saveCachedTeamDetails,
  saveCachedTrends,
  saveCachedUtilities,
  saveCachedWorkspaces,
} from "@/lib/offline-cache"

function createMockStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    },
  }
}

describe("offline-cache", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("persists and restores auth user and profile offline", () => {
    const storage = createMockStorage()
    saveCachedAuthUser({ id: "u-1", email: "user@example.com" }, storage)
    saveCachedProfile({ first_name: "John", last_name: "Doe", auto_generate_prototypes: true }, storage)

    expect(getCachedAuthUser(storage)).toEqual({ id: "u-1", email: "user@example.com" })
    expect(getCachedProfile(storage)).toEqual({
      first_name: "John",
      last_name: "Doe",
      auto_generate_prototypes: true,
    })
  })

  it("persists prototypes, utilities, chat threads, messages, trends, news, and workspaces", () => {
    const storage = createMockStorage()
    saveCachedPrototypes([{ id: "p-1", title: "App" }], storage)
    saveCachedUtilities([{ id: "ut-1", name: "metrics.csv" }], storage)
    saveCachedChatConversations([{ id: "c-1", title: "Hello" }], storage)
    saveCachedChatMessages("c-1", [{ id: "m-1", content: "Hi" }], storage)
    saveCachedTrends([{ id: "t-1", title: "AI Agents" }], storage)
    saveCachedNews({ items: [{ title: "Breaking" }], updatedAt: "2026-12-10T00:00:00Z" }, storage)
    saveCachedWorkspaces([{ id: "w-1", name: "Core" }], storage)
    saveCachedTeamDetails("w-1", { members: [{ id: "m-1" }], messages: [{ id: "msg-1" }] }, storage)

    expect(getCachedPrototypes(storage)).toHaveLength(1)
    expect(getCachedUtilities(storage)).toHaveLength(1)
    expect(getCachedChatConversations(storage)).toHaveLength(1)
    expect(getCachedChatMessages("c-1", storage)).toEqual([{ id: "m-1", content: "Hi" }])
    expect(getCachedTrends(storage)).toHaveLength(1)
    expect(getCachedNews(storage)?.items).toHaveLength(1)
    expect(getCachedWorkspaces(storage)).toHaveLength(1)
    expect(getCachedTeamDetails<{ members: any[]; messages: any[] }>("w-1", storage)?.members).toHaveLength(1)
  })

  it("clears all user-scoped offline caches on sign out while keeping unrelated storage keys", () => {
    const storage = createMockStorage()
    storage.setItem("thryve_onboarding_viewed", "true")
    saveCachedAuthUser({ id: "u-1", email: "a@b.com" }, storage)
    saveCachedPrototypes([{ id: "p-1" }], storage)
    saveCachedChatMessages("c-1", [{ id: "m-1" }], storage)
    saveCachedTeamDetails("w-1", { members: [{ id: "m-1" }] }, storage)

    clearUserOfflineCaches(storage)
    expect(getCachedTeamDetails("w-1", storage)).toBeNull()

    expect(getCachedAuthUser(storage)).toBeNull()
    expect(getCachedPrototypes(storage)).toEqual([])
    expect(getCachedChatMessages("c-1", storage)).toEqual([])
    expect(storage.getItem("thryve_onboarding_viewed")).toBe("true")
  })

  it("detects offline network errors cleanly", () => {
    expect(isNetworkOfflineError(new TypeError("Failed to fetch"))).toBe(true)
    expect(isNetworkOfflineError(new Error("Offline"))).toBe(true)
    expect(isNetworkOfflineError(new Error("Validation failed"))).toBe(false)

    vi.stubGlobal("navigator", { onLine: false })
    expect(isNetworkOfflineError(new Error("Anything"))).toBe(true)
  })

  it("summarizes offline cache readiness counts accurately", async () => {
    const storage = createMockStorage()
    saveCachedPrototypes([{ id: "p-1", status: "Ready" }, { id: "p-2", status: "Failed" }], storage)
    saveCachedUtilities([{ id: "ut-1", status: "ready" }], storage)
    saveCachedChatConversations([{ id: "c-1" }], storage)
    saveCachedTrends([{ id: "t-1" }], storage)
    saveCachedWorkspaces([{ id: "w-1" }], storage)

    const summary = await getOfflineReadinessSummary(storage)
    expect(summary.prototypesCount).toBe(2)
    expect(summary.readyPrototypesCount).toBe(1)
    expect(summary.utilitiesCount).toBe(1)
    expect(summary.readyUtilitiesCount).toBe(1)
    expect(summary.conversationsCount).toBe(1)
    expect(summary.trendsCount).toBe(1)
    expect(summary.workspacesCount).toBe(1)
    expect(summary.missingPreviewsCount).toBe(2)
    expect(summary.isComplete).toBe(false)
  })
})
