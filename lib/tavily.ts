import { maskApiKey } from "@/lib/custom-api-keys"
import { getRequestCustomKeys } from "@/lib/server-key-context"

const TAVILY_ENDPOINT = "https://api.tavily.com/search"
const TAVILY_QUOTA_COOLDOWN_MS = 300_000

const tavilyQuotaUntil = new Map<string, number>()
let tavilyRoundRobinOffset = 0
let lastActiveSlotIndex = 0 // 0-based within combined key pool

export interface KeySlotStatus {
  index: number
  slot: number
  maskedKey: string
  source: "server" | "custom"
  status: "ready" | "limit_hit"
  cooldownRemainingSec: number
  isActive: boolean
}

export interface ApiKeyPoolStatus {
  activeSlot: number
  totalKeys: number
  label: string
  mode: "manual" | "auto"
  preferredSlot: number | null
  keys: KeySlotStatus[]
}

export function getTavilyServerKeys(): string[] {
  const candidates: string[] = []
  const multi = process.env.TAVILY_API_KEYS
  if (multi) {
    multi
      .split(/[\s,;]+/)
      .map((k) => k.trim())
      .filter(Boolean)
      .forEach((k) => candidates.push(k))
  }
  const singleEnvNames = [
    "TAVILY_API_KEY",
    "TAVILY_API_KEY_1",
    "TAVILY_API_KEY_2",
    "TAVILY_API_KEY_3",
    "TAVILY_API_KEY_4",
    "TAVILY_API_KEY_5",
    "TAVILY_BACKUP_API_KEY",
  ]
  for (const name of singleEnvNames) {
    const val = process.env[name]?.trim()
    if (val) candidates.push(val)
  }
  return Array.from(new Set(candidates))
}

export function getTavilyApiKeys(extraKeys: string[] = []): string[] {
  const ctxKeys = getRequestCustomKeys().tavily
  return Array.from(
    new Set([
      ...getTavilyServerKeys(),
      ...ctxKeys,
      ...extraKeys.map((k) => k.trim()).filter(Boolean),
    ]),
  )
}

export function isTavilyQuotaOrAuthStatus(status: number, bodyText = ""): boolean {
  if (status === 429 || status === 432 || status === 402 || status === 401 || status === 403) {
    return true
  }
  return /rate limit|usage limit|quota|insufficient credit|exceeded|unauthorized|invalid api key/i.test(bodyText)
}

export function getTavilyKeyBySlot(slot: number, extraKeys: string[] = []): string | null {
  if (!Number.isInteger(slot) || slot < 1) return null
  const all = getTavilyApiKeys(extraKeys)
  return all[slot - 1] ?? null
}

export function markTavilyKeyLimited(apiKey: string): void {
  if (!apiKey || process.env.VITEST) return
  tavilyQuotaUntil.set(apiKey, Date.now() + TAVILY_QUOTA_COOLDOWN_MS)
}

export function clearTavilyKeyCooldown(apiKey: string): void {
  if (!apiKey) return
  tavilyQuotaUntil.delete(apiKey)
}

function getTavilyCooldownRemainingSec(apiKey: string): number {
  const until = tavilyQuotaUntil.get(apiKey)
  if (!until) return 0
  const diff = until - Date.now()
  if (diff <= 0) {
    tavilyQuotaUntil.delete(apiKey)
    return 0
  }
  return Math.ceil(diff / 1000)
}

export function getOrderedTavilyKeys(extraKeys: string[] = []): Array<{ key: string; poolIndex: number }> {
  const all = getTavilyApiKeys(extraKeys)
  const indexed = all.map((key, poolIndex) => ({ key, poolIndex }))
  const healthy = indexed.filter((item) => getTavilyCooldownRemainingSec(item.key) === 0)
  const cooled = indexed.filter((item) => getTavilyCooldownRemainingSec(item.key) > 0)

  const preferredSlot = getRequestCustomKeys().tavilyPreferredSlot
  if (preferredSlot !== null && preferredSlot >= 1 && preferredSlot <= all.length) {
    const preferredIdx = preferredSlot - 1
    const preferredHealthy = healthy.find((item) => item.poolIndex === preferredIdx)
    if (preferredHealthy) {
      return [
        preferredHealthy,
        ...healthy.filter((item) => item.poolIndex !== preferredIdx),
        ...cooled,
      ]
    }
    return [...healthy, ...cooled]
  }

  const orderedHealthy =
    process.env.VITEST || healthy.length <= 1
      ? healthy
      : (() => {
          const offset = tavilyRoundRobinOffset++ % healthy.length
          return [...healthy.slice(offset), ...healthy.slice(0, offset)]
        })()

  return [...orderedHealthy, ...cooled]
}

export function getTavilyPoolStatus(extraKeys: string[] = []): ApiKeyPoolStatus {
  const serverKeys = getTavilyServerKeys()
  const serverSet = new Set(serverKeys)
  const allKeys = getTavilyApiKeys(extraKeys)
  const totalKeys = allKeys.length
  const rawPreferredSlot = getRequestCustomKeys().tavilyPreferredSlot
  const preferredSlot =
    rawPreferredSlot !== null && rawPreferredSlot >= 1 && rawPreferredSlot <= totalKeys
      ? rawPreferredSlot
      : null

  if (totalKeys === 0) {
    return { activeSlot: 0, totalKeys: 0, label: "0 / 0", mode: "auto", preferredSlot: null, keys: [] }
  }

  let activeIdx =
    preferredSlot !== null
      ? preferredSlot - 1
      : lastActiveSlotIndex >= 0 && lastActiveSlotIndex < totalKeys
        ? lastActiveSlotIndex
        : 0
  if (getTavilyCooldownRemainingSec(allKeys[activeIdx]) > 0) {
    const firstHealthy = allKeys.findIndex((k) => getTavilyCooldownRemainingSec(k) === 0)
    if (firstHealthy !== -1) activeIdx = firstHealthy
  }

  const keys: KeySlotStatus[] = allKeys.map((k, idx) => {
    const cooldownRemainingSec = getTavilyCooldownRemainingSec(k)
    return {
      index: idx,
      slot: idx + 1,
      maskedKey: maskApiKey(k),
      source: serverSet.has(k) ? "server" : "custom",
      status: cooldownRemainingSec > 0 ? "limit_hit" : "ready",
      cooldownRemainingSec,
      isActive: idx === activeIdx,
    }
  })

  return {
    activeSlot: activeIdx + 1,
    totalKeys,
    label: `${activeIdx + 1} / ${totalKeys}`,
    mode: preferredSlot !== null ? "manual" : "auto",
    preferredSlot,
    keys,
  }
}

export async function searchTavilyWithRotation(
  queries: string[],
  options: {
    searchDepth?: "basic" | "advanced"
    maxResults?: number
    topic?: "general" | "news"
    days?: number
    includeAnswer?: boolean
    includeRawContent?: boolean
    extraKeys?: string[]
  } = {},
): Promise<{ rawResultsPerQuery: Array<{ results?: any[] }>; usedKeySlot: number }> {
  const ordered = getOrderedTavilyKeys(options.extraKeys)
  if (ordered.length === 0) {
    return { rawResultsPerQuery: queries.map(() => ({ results: [] })), usedKeySlot: 0 }
  }

  const bodyBase = {
    search_depth: options.searchDepth ?? "advanced",
    max_results: options.maxResults ?? 5,
    ...(options.topic ? { topic: options.topic } : {}),
    ...(options.days !== undefined ? { days: options.days } : {}),
    ...(options.includeAnswer !== undefined ? { include_answer: options.includeAnswer } : {}),
    ...(options.includeRawContent !== undefined ? { include_raw_content: options.includeRawContent } : {}),
  }

  for (let i = 0; i < ordered.length; i++) {
    const { key: apiKey, poolIndex } = ordered[i]
    let hitQuotaOrAuth = false

    const responses = await Promise.all(
      queries.map(async (q) => {
        try {
          const res = await fetch(TAVILY_ENDPOINT, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({ query: q, ...bodyBase }),
          })

          if (!res.ok) {
            let errBody = ""
            try {
              errBody = typeof (res as any).text === "function" ? await res.text() : ""
            } catch {}
            if (isTavilyQuotaOrAuthStatus(res.status, errBody)) {
              hitQuotaOrAuth = true
              markTavilyKeyLimited(apiKey)
            }
            console.warn(`[Tavily] Query "${q}" on key #${poolIndex + 1} returned status ${res.status}`)
            return { results: [] }
          }

          return await res.json()
        } catch (err) {
          console.warn(`[Tavily] Fetch error for query "${q}" on key #${poolIndex + 1}:`, err)
          return { results: [] }
        }
      }),
    )

    if (!hitQuotaOrAuth || i === ordered.length - 1) {
      lastActiveSlotIndex = poolIndex
      return { rawResultsPerQuery: responses, usedKeySlot: poolIndex + 1 }
    }

    console.warn(`[Tavily] Key #${poolIndex + 1} hit limit/auth error; rotating to next Tavily key...`)
  }

  return { rawResultsPerQuery: queries.map(() => ({ results: [] })), usedKeySlot: 0 }
}
