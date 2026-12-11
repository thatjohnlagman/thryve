export const CUSTOM_GEMINI_KEYS_STORAGE = "thryve.custom_api_keys.gemini"
export const CUSTOM_TAVILY_KEYS_STORAGE = "thryve.custom_api_keys.tavily"

export const GEMINI_KEYS_HEADER = "x-thryve-gemini-keys"
export const TAVILY_KEYS_HEADER = "x-thryve-tavily-keys"

export interface RequestCustomKeys {
  gemini: string[]
  tavily: string[]
}

export function parseKeyList(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== "string") return []
  return Array.from(
    new Set(
      raw
        .split(/[\s,;]+/)
        .map((k) => k.trim())
        .filter((k) => k.length >= 8),
    ),
  ).slice(0, 10)
}

export function maskApiKey(key: string): string {
  const clean = key.trim()
  if (clean.length <= 10) return "••••" + clean.slice(-3)
  return `${clean.slice(0, 5)}••••${clean.slice(-4)}`
}

export function readClientCustomKeys(kind: "gemini" | "tavily"): string[] {
  if (typeof window === "undefined") return []
  try {
    const storageKey = kind === "gemini" ? CUSTOM_GEMINI_KEYS_STORAGE : CUSTOM_TAVILY_KEYS_STORAGE
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((k) => typeof k === "string" && k.trim().length >= 8) : []
  } catch {
    return []
  }
}

export function saveClientCustomKeys(kind: "gemini" | "tavily", keys: string[]): string[] {
  const cleaned = Array.from(new Set(keys.map((k) => k.trim()).filter((k) => k.length >= 8))).slice(0, 10)
  if (typeof window !== "undefined") {
    try {
      const storageKey = kind === "gemini" ? CUSTOM_GEMINI_KEYS_STORAGE : CUSTOM_TAVILY_KEYS_STORAGE
      if (cleaned.length === 0) {
        window.localStorage.removeItem(storageKey)
      } else {
        window.localStorage.setItem(storageKey, JSON.stringify(cleaned))
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  return cleaned
}

export function getClientCustomKeyHeaders(): Record<string, string> {
  const gemini = readClientCustomKeys("gemini")
  const tavily = readClientCustomKeys("tavily")
  const headers: Record<string, string> = {}
  if (gemini.length > 0) headers[GEMINI_KEYS_HEADER] = gemini.join(",")
  if (tavily.length > 0) headers[TAVILY_KEYS_HEADER] = tavily.join(",")
  return headers
}

export function extractCustomKeysFromHeaders(headers?: Headers | null): RequestCustomKeys {
  if (!headers) return { gemini: [], tavily: [] }
  return {
    gemini: parseKeyList(headers.get(GEMINI_KEYS_HEADER)),
    tavily: parseKeyList(headers.get(TAVILY_KEYS_HEADER)),
  }
}
