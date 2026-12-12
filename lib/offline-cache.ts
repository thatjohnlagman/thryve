"use client"

import { extractExternalCdnUrls } from "@/lib/html-preview"

const CACHE_PREFIX = "thryve.offline."
export const OFFLINE_CACHE_NAME = "thryve-offline-v1"
export const SHELL_CACHE_NAME = "thryve-shell-v1"
export const CDN_CACHE_NAME = "thryve-cdn-v1"
export const OFFLINE_CACHE_EVENT = "thryve-offline-cache-updated"

export const OFFLINE_KEYS = {
  AUTH_USER: `${CACHE_PREFIX}auth_user`,
  PROFILE: `${CACHE_PREFIX}profile`,
  PROTOTYPES: `${CACHE_PREFIX}prototypes`,
  UTILITIES: `${CACHE_PREFIX}utilities`,
  CHAT_CONVERSATIONS: `${CACHE_PREFIX}chat_conversations`,
  CHAT_MESSAGES_PREFIX: `${CACHE_PREFIX}chat_messages:`,
  TRENDS: `${CACHE_PREFIX}trends`,
  NEWS: `${CACHE_PREFIX}news`,
  WORKSPACES: `${CACHE_PREFIX}workspaces`,
  TEAM_DETAILS_PREFIX: `${CACHE_PREFIX}team_details:`,
  PWA_READY_AT: `${CACHE_PREFIX}pwa_ready_at`,
} as const

export interface CachedAuthUser {
  id: string
  email: string | null
  user_metadata?: Record<string, any>
}

export interface CachedProfile {
  first_name: string | null
  last_name: string | null
  auto_generate_prototypes: boolean | null
}

export interface CachedNewsPayload {
  items: any[]
  updatedAt: string | null
}

function getStorage(customStorage?: Storage): Storage | null {
  if (customStorage) return customStorage
  if (typeof window === "undefined") return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function isBrowserOnline(): boolean {
  if (typeof navigator === "undefined") return true
  return navigator.onLine !== false
}

export function isNetworkOfflineError(error: unknown): boolean {
  if (!isBrowserOnline()) return true
  if (!(error instanceof Error)) return false
  const msg = error.message.toLowerCase()
  return (
    error.name === "TypeError" ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    msg.includes("network request failed") ||
    msg.includes("offline")
  )
}

export function saveCachedJson<T>(key: string, value: T, customStorage?: Storage): boolean {
  const storage = getStorage(customStorage)
  if (!storage) return false
  try {
    storage.setItem(key, JSON.stringify(value))
    return true
  } catch (err) {
    console.warn("[OfflineCache] Failed to persist", key, err)
    return false
  }
}

export function readCachedJson<T>(key: string, customStorage?: Storage): T | null {
  const storage = getStorage(customStorage)
  if (!storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export function removeCachedKey(key: string, customStorage?: Storage): void {
  const storage = getStorage(customStorage)
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Ignore storage removal errors
  }
}

export function saveCachedAuthUser(user: CachedAuthUser, customStorage?: Storage): boolean {
  return saveCachedJson(OFFLINE_KEYS.AUTH_USER, user, customStorage)
}

export function getCachedAuthUser(customStorage?: Storage): CachedAuthUser | null {
  return readCachedJson<CachedAuthUser>(OFFLINE_KEYS.AUTH_USER, customStorage)
}

export function clearCachedAuthUser(customStorage?: Storage): void {
  removeCachedKey(OFFLINE_KEYS.AUTH_USER, customStorage)
}

export function saveCachedProfile(profile: CachedProfile, customStorage?: Storage): boolean {
  return saveCachedJson(OFFLINE_KEYS.PROFILE, profile, customStorage)
}

export function getCachedProfile(customStorage?: Storage): CachedProfile | null {
  return readCachedJson<CachedProfile>(OFFLINE_KEYS.PROFILE, customStorage)
}

export function saveCachedPrototypes<T>(prototypes: T[], customStorage?: Storage): boolean {
  return saveCachedJson(OFFLINE_KEYS.PROTOTYPES, prototypes, customStorage)
}

export function getCachedPrototypes<T>(customStorage?: Storage): T[] {
  return readCachedJson<T[]>(OFFLINE_KEYS.PROTOTYPES, customStorage) || []
}

export function saveCachedUtilities<T>(utilities: T[], customStorage?: Storage): boolean {
  return saveCachedJson(OFFLINE_KEYS.UTILITIES, utilities, customStorage)
}

export function getCachedUtilities<T>(customStorage?: Storage): T[] {
  return readCachedJson<T[]>(OFFLINE_KEYS.UTILITIES, customStorage) || []
}

export function saveCachedChatConversations<T>(conversations: T[], customStorage?: Storage): boolean {
  return saveCachedJson(OFFLINE_KEYS.CHAT_CONVERSATIONS, conversations, customStorage)
}

export function getCachedChatConversations<T>(customStorage?: Storage): T[] {
  return readCachedJson<T[]>(OFFLINE_KEYS.CHAT_CONVERSATIONS, customStorage) || []
}

export function saveCachedChatMessages<T>(
  conversationId: string,
  messages: T[],
  customStorage?: Storage,
): boolean {
  if (!conversationId) return false
  return saveCachedJson(`${OFFLINE_KEYS.CHAT_MESSAGES_PREFIX}${conversationId}`, messages, customStorage)
}

export function getCachedChatMessages<T>(conversationId: string, customStorage?: Storage): T[] {
  if (!conversationId) return []
  return readCachedJson<T[]>(`${OFFLINE_KEYS.CHAT_MESSAGES_PREFIX}${conversationId}`, customStorage) || []
}

export function saveCachedTrends<T>(trends: T[], customStorage?: Storage): boolean {
  return saveCachedJson(OFFLINE_KEYS.TRENDS, trends, customStorage)
}

export function getCachedTrends<T>(customStorage?: Storage): T[] {
  return readCachedJson<T[]>(OFFLINE_KEYS.TRENDS, customStorage) || []
}

export function saveCachedNews(payload: CachedNewsPayload, customStorage?: Storage): boolean {
  return saveCachedJson(OFFLINE_KEYS.NEWS, payload, customStorage)
}

export function getCachedNews(customStorage?: Storage): CachedNewsPayload | null {
  return readCachedJson<CachedNewsPayload>(OFFLINE_KEYS.NEWS, customStorage)
}

export function saveCachedWorkspaces<T>(workspaces: T[], customStorage?: Storage): boolean {
  return saveCachedJson(OFFLINE_KEYS.WORKSPACES, workspaces, customStorage)
}

export function getCachedWorkspaces<T>(customStorage?: Storage): T[] {
  return readCachedJson<T[]>(OFFLINE_KEYS.WORKSPACES, customStorage) || []
}

export function saveCachedTeamDetails<T>(teamId: string, details: T, customStorage?: Storage): boolean {
  if (!teamId) return false
  return saveCachedJson(`${OFFLINE_KEYS.TEAM_DETAILS_PREFIX}${teamId}`, details, customStorage)
}

export function getCachedTeamDetails<T>(teamId?: string | null, customStorage?: Storage): T | null {
  if (!teamId) return null
  return readCachedJson<T>(`${OFFLINE_KEYS.TEAM_DETAILS_PREFIX}${teamId}`, customStorage)
}

export function clearUserOfflineCaches(customStorage?: Storage): void {
  const storage = getStorage(customStorage)
  if (!storage) return
  try {
    const keysToDelete: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (k && k.startsWith(CACHE_PREFIX)) {
        keysToDelete.push(k)
      }
    }
    keysToDelete.forEach((k) => storage.removeItem(k))
  } catch {
    // Fallback explicit removal
    Object.values(OFFLINE_KEYS).forEach((k) => removeCachedKey(k, storage))
  }
}

/**
 * Pre-warms Cache Storage with GET responses (e.g., prototype & dashboard HTML previews)
 * so previously generated artifacts load seamlessly offline inside iframes.
 */
export function notifyOfflineCacheUpdated(): void {
  if (typeof window === "undefined") return
  try {
    window.dispatchEvent(new CustomEvent(OFFLINE_CACHE_EVENT))
  } catch {
    // Ignore event dispatch failures
  }
}

export async function prewarmOfflineUrls(urls: string[]): Promise<void> {
  if (typeof window === "undefined" || !("caches" in window) || !isBrowserOnline()) return
  const unique = Array.from(
    new Set(urls.filter((u) => typeof u === "string" && u.startsWith("/api/"))),
  ).slice(0, 30)
  if (unique.length === 0) return

  try {
    const cache = await window.caches.open(OFFLINE_CACHE_NAME)
    const cdnCache = await window.caches.open(CDN_CACHE_NAME)
    const cdnUrlsToWarm = new Set<string>()

    await Promise.allSettled(
      unique.map(async (url) => {
        let htmlText = ""
        const existing = await cache.match(url)
        if (existing) {
          try {
            htmlText = await existing.clone().text()
          } catch {}
        } else {
          const res = await fetch(url, { credentials: "same-origin" })
          if (res.ok) {
            await cache.put(url, res.clone())
            try {
              htmlText = await res.clone().text()
            } catch {}
          }
        }
        if (htmlText) {
          extractExternalCdnUrls(htmlText).forEach((cdnUrl) => cdnUrlsToWarm.add(cdnUrl))
        }
      }),
    )

    if (cdnUrlsToWarm.size > 0) {
      await Promise.allSettled(
        Array.from(cdnUrlsToWarm).map(async (cdnUrl) => {
          const hit = await cdnCache.match(cdnUrl)
          if (hit) return
          const res = await fetch(cdnUrl, { mode: "no-cors", credentials: "omit" })
          if (res && (res.ok || res.type === "opaque")) {
            await cdnCache.put(cdnUrl, res.clone())
          }
        }),
      )
    }

    notifyOfflineCacheUpdated()
  } catch (err) {
    console.warn("[OfflineCache] Pre-warm skipped:", err)
  }
}

/**
 * Unregisters service workers, clears cached PWA app shells and data caches (while
 * preserving sign-in session & onboarding flag), and hard-reloads the current window
 * so installed iOS/desktop Home Screen shortcuts pull fresh updates cleanly.
 */
export async function resetAndReloadPwaApp(): Promise<void> {
  if (typeof window === "undefined") return

  const preservedAuth = getCachedAuthUser()

  // 1. Clear localStorage app data caches (keep preservedAuth + onboarding viewed flag)
  try {
    const keysToDelete: string[] = []
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i)
      if (k && k.startsWith(CACHE_PREFIX) && k !== OFFLINE_KEYS.AUTH_USER) {
        keysToDelete.push(k)
      }
    }
    keysToDelete.forEach((k) => window.localStorage.removeItem(k))
    if (preservedAuth) saveCachedAuthUser(preservedAuth)
  } catch {}

  // 2. Delete all Cache Storage entries (shell, API offline cache, CDN cache)
  if ("caches" in window) {
    try {
      const cacheKeys = await window.caches.keys()
      await Promise.allSettled(cacheKeys.map((k) => window.caches.delete(k)))
    } catch {}
  }

  // 3. Unregister active service workers so Safari/Chrome fetches a fresh sw.js + bundle
  if ("serviceWorker" in navigator) {
    try {
      const registrations = await navigator.serviceWorker.getRegistrations()
      await Promise.allSettled(registrations.map((reg) => reg.unregister()))
    } catch {}
  }

  // 4. Bust HTTP disk cache inside the installed PWA shortcut window
  const nextUrl = new URL(window.location.href)
  nextUrl.searchParams.set("app_refresh", String(Date.now()))
  window.location.replace(nextUrl.toString())
}

export interface OfflineReadinessSummary {
  isComplete: boolean
  swSupported: boolean
  swActive: boolean
  shellCached: boolean
  shellAssetsCount: number
  prototypesCount: number
  readyPrototypesCount: number
  utilitiesCount: number
  readyUtilitiesCount: number
  conversationsCount: number
  trendsCount: number
  workspacesCount: number
  newsCount: number
  previewsCachedCount: number
  missingPreviewsCount: number
  lastSyncedAt: string | null
}

export async function getOfflineReadinessSummary(customStorage?: Storage): Promise<OfflineReadinessSummary> {
  const prototypes = getCachedPrototypes<any>(customStorage)
  const utilities = getCachedUtilities<any>(customStorage)
  const conversations = getCachedChatConversations<any>(customStorage)
  const trends = getCachedTrends<any>(customStorage)
  const workspaces = getCachedWorkspaces<any>(customStorage)
  const news = getCachedNews(customStorage)
  const lastSyncedAt = readCachedJson<string>(OFFLINE_KEYS.PWA_READY_AT, customStorage)

  const readyProtoUrls = prototypes
    .filter((p) => p?.status === "Ready" && (!p.v0_url || String(p.v0_url).startsWith("/api/")))
    .map((p) => p.v0_url || `/api/prototypes/preview/${p.id}`)
  const readyUtilUrls = utilities
    .filter((u) => u?.status === "ready" && (!u.dashboardUrl || String(u.dashboardUrl).startsWith("/api/")))
    .map((u) => u.dashboardUrl || `/api/utilities/dashboard/${u.id}`)
  const expectedPreviewUrls = Array.from(new Set([...readyProtoUrls, ...readyUtilUrls])).slice(0, 30)

  let swSupported = false
  let swActive = false
  let shellAssetsCount = 0
  let shellCached = false
  let previewsCachedCount = 0
  let missingPreviewsCount = expectedPreviewUrls.length

  if (typeof window !== "undefined") {
    swSupported = "serviceWorker" in navigator
    if (swSupported) {
      try {
        const reg = await navigator.serviceWorker.getRegistration("/")
        swActive = Boolean(navigator.serviceWorker.controller || reg?.active)
      } catch {
        swActive = Boolean(navigator.serviceWorker.controller)
      }
    }

    if ("caches" in window) {
      try {
        const shellCache = await window.caches.open(SHELL_CACHE_NAME)
        const shellKeys = await shellCache.keys()
        shellAssetsCount = shellKeys.length
        const shellPaths = shellKeys.map((r) => new URL(r.url).pathname)
        shellCached = shellPaths.includes("/") && shellPaths.includes("/manifest.json")

        const apiCache = await window.caches.open(OFFLINE_CACHE_NAME)
        const apiKeys = await apiCache.keys()
        const apiPathSet = new Set(apiKeys.map((r) => new URL(r.url).pathname))
        previewsCachedCount = Array.from(apiPathSet).filter(
          (p) => p.startsWith("/api/prototypes/preview/") || p.startsWith("/api/utilities/dashboard/"),
        ).length
        missingPreviewsCount = expectedPreviewUrls.filter((u) => !apiPathSet.has(u)).length
      } catch {
        // Ignore Cache Storage access errors
      }
    }
  }

  const hasSyncedOnce = Boolean(lastSyncedAt)
  const isComplete =
    swActive &&
    shellCached &&
    hasSyncedOnce &&
    missingPreviewsCount === 0

  return {
    isComplete,
    swSupported,
    swActive,
    shellCached,
    shellAssetsCount,
    prototypesCount: prototypes.length,
    readyPrototypesCount: readyProtoUrls.length,
    utilitiesCount: utilities.length,
    readyUtilitiesCount: readyUtilUrls.length,
    conversationsCount: conversations.length,
    trendsCount: trends.length,
    workspacesCount: workspaces.length,
    newsCount: news?.items?.length || 0,
    previewsCachedCount,
    missingPreviewsCount,
    lastSyncedAt,
  }
}

/**
 * Syncs app shell assets, user lists (prototypes, dashboards, chats, workspaces, news),
 * recent conversation threads, and HTML preview URLs into offline caches.
 */
export async function warmAllOfflineCaches(accessToken?: string): Promise<OfflineReadinessSummary> {
  if (typeof window === "undefined" || !isBrowserOnline()) {
    return getOfflineReadinessSummary()
  }

  const headers: Record<string, string> = {}
  if (accessToken) {
    headers["Authorization"] = `Bearer ${accessToken}`
  }

  if ("caches" in window) {
    try {
      const shellCache = await window.caches.open(SHELL_CACHE_NAME)
      const shellUrls = ["/", "/manifest.json", "/icon.svg", "/icon-192x192.png", "/icon-512x512.png", "/apple-touch-icon.png"]
      await Promise.allSettled(
        shellUrls.map(async (u) => {
          const hit = await shellCache.match(u)
          if (hit) return
          const res = await fetch(u, { credentials: "same-origin" })
          if (res.ok) await shellCache.put(u, res.clone())
        }),
      )
    } catch {
      // Ignore shell cache warm error
    }
  }

  const user = getCachedAuthUser()
  const protoUrl = user?.id ? `/api/prototypes/generate?userId=${encodeURIComponent(user.id)}` : "/api/prototypes/generate"

  const [protoRes, utilRes, chatRes, wsRes, newsRes] = await Promise.allSettled([
    fetch(protoUrl, { headers, credentials: "same-origin", cache: "no-store" }),
    fetch("/api/utilities", { headers, credentials: "same-origin", cache: "no-store" }),
    fetch("/api/ai-chat/history", { headers, credentials: "same-origin", cache: "no-store" }),
    fetch("/api/workspaces", { headers, credentials: "same-origin", cache: "no-store" }),
    fetch("/api/news", { headers, credentials: "same-origin", cache: "no-store" }),
  ])

  const previewUrls: string[] = []

  if (protoRes.status === "fulfilled" && protoRes.value.ok) {
    try {
      const data = await protoRes.value.json()
      const list = Array.isArray(data.prototypes) ? data.prototypes : []
      saveCachedPrototypes(list)
      list
        .filter((p: any) => p?.status === "Ready")
        .forEach((p: any) => previewUrls.push(p.v0_url || `/api/prototypes/preview/${p.id}`))
    } catch {}
  }

  if (utilRes.status === "fulfilled" && utilRes.value.ok) {
    try {
      const data = await utilRes.value.json()
      const list = Array.isArray(data.utilities) ? data.utilities : []
      const mapped = list.map((item: any) => ({
        id: item.id,
        name: item.file_name,
        size: typeof item.file_size === "number" ? `${Math.max(1, Math.round(item.file_size / 1024))} KB` : item.file_size || "1 KB",
        uploadedAt: "Cached",
        charts: item.charts_count || 4,
        status: item.status || "ready",
        dashboardUrl: item.dashboard_url,
        dashboardExpiresAt: item.dashboard_expires_at,
        fileLink: item.file_link,
        generatedCode: item.generated_code,
      }))
      if (mapped.length > 0 || getCachedUtilities().length === 0) {
        saveCachedUtilities(mapped)
      }
      list
        .filter((u: any) => u?.status === "ready")
        .forEach((u: any) => previewUrls.push(u.dashboard_url || `/api/utilities/dashboard/${u.id}`))
    } catch {}
  }

  if (chatRes.status === "fulfilled" && chatRes.value.ok) {
    try {
      const data = await chatRes.value.json()
      const conversations = Array.isArray(data.conversations) ? data.conversations : []
      saveCachedChatConversations(conversations)
      await Promise.allSettled(
        conversations.slice(0, 15).map(async (conv: any) => {
          if (!conv?.id || getCachedChatMessages(conv.id).length > 0) return
          const msgRes = await fetch(`/api/ai-chat/history?conversationId=${encodeURIComponent(conv.id)}`, {
            headers,
            credentials: "same-origin",
            cache: "no-store",
          })
          if (msgRes.ok) {
            const msgData = await msgRes.json()
            if (Array.isArray(msgData.messages)) {
              saveCachedChatMessages(conv.id, msgData.messages)
            }
          }
        }),
      )
    } catch {}
  }

  if (wsRes.status === "fulfilled" && wsRes.value.ok) {
    try {
      const data = await wsRes.value.json()
      if (Array.isArray(data.teams)) {
        saveCachedWorkspaces(data.teams)
      }
    } catch {}
  }

  if (newsRes.status === "fulfilled" && newsRes.value.ok) {
    try {
      const data = await newsRes.value.json()
      if (Array.isArray(data.items) && data.items.length > 0) {
        saveCachedNews({ items: data.items.slice(0, 10), updatedAt: new Date().toISOString() })
      }
    } catch {}
  }

  if (previewUrls.length > 0) {
    await prewarmOfflineUrls(previewUrls)
  }

  saveCachedJson(OFFLINE_KEYS.PWA_READY_AT, new Date().toISOString())
  notifyOfflineCacheUpdated()
  return getOfflineReadinessSummary()
}
