export const CUSTOM_GEMINI_KEYS_STORAGE = "thryve.custom_api_keys.gemini"
export const CUSTOM_TAVILY_KEYS_STORAGE = "thryve.custom_api_keys.tavily"
export const PREFERRED_GEMINI_SLOT_STORAGE = "thryve.preferred_api_slot.gemini"
export const PREFERRED_TAVILY_SLOT_STORAGE = "thryve.preferred_api_slot.tavily"

export const GEMINI_KEYS_HEADER = "x-thryve-gemini-keys"
export const TAVILY_KEYS_HEADER = "x-thryve-tavily-keys"
export const GEMINI_ACTIVE_SLOT_HEADER = "x-thryve-gemini-slot"
export const TAVILY_ACTIVE_SLOT_HEADER = "x-thryve-tavily-slot"

export interface RequestCustomKeys {
  gemini: string[]
  tavily: string[]
  geminiPreferredSlot: number | null
  tavilyPreferredSlot: number | null
}

function parseSlotHeader(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== "string") return null
  const num = Number.parseInt(raw.trim(), 10)
  if (!Number.isFinite(num) || num < 1 || num > 50) return null
  return num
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

export function readClientPreferredSlot(kind: "gemini" | "tavily"): number | null {
  if (typeof window === "undefined") return null
  try {
    const storageKey =
      kind === "gemini" ? PREFERRED_GEMINI_SLOT_STORAGE : PREFERRED_TAVILY_SLOT_STORAGE
    return parseSlotHeader(window.localStorage.getItem(storageKey))
  } catch {
    return null
  }
}

export function saveClientPreferredSlot(kind: "gemini" | "tavily", slot: number | null): number | null {
  const validSlot = slot !== null && Number.isInteger(slot) && slot >= 1 && slot <= 50 ? slot : null
  if (typeof window !== "undefined") {
    try {
      const storageKey =
        kind === "gemini" ? PREFERRED_GEMINI_SLOT_STORAGE : PREFERRED_TAVILY_SLOT_STORAGE
      if (validSlot === null) {
        window.localStorage.removeItem(storageKey)
      } else {
        window.localStorage.setItem(storageKey, String(validSlot))
      }
    } catch {
      // Ignore storage quota errors
    }
  }
  return validSlot
}

export function getClientCustomKeyHeaders(): Record<string, string> {
  const gemini = readClientCustomKeys("gemini")
  const tavily = readClientCustomKeys("tavily")
  const geminiSlot = readClientPreferredSlot("gemini")
  const tavilySlot = readClientPreferredSlot("tavily")
  const headers: Record<string, string> = {}
  if (gemini.length > 0) headers[GEMINI_KEYS_HEADER] = gemini.join(",")
  if (tavily.length > 0) headers[TAVILY_KEYS_HEADER] = tavily.join(",")
  if (geminiSlot !== null) headers[GEMINI_ACTIVE_SLOT_HEADER] = String(geminiSlot)
  if (tavilySlot !== null) headers[TAVILY_ACTIVE_SLOT_HEADER] = String(tavilySlot)
  return headers
}

export function extractCustomKeysFromHeaders(headers?: Headers | null): RequestCustomKeys {
  if (!headers) {
    return { gemini: [], tavily: [], geminiPreferredSlot: null, tavilyPreferredSlot: null }
  }
  return {
    gemini: parseKeyList(headers.get(GEMINI_KEYS_HEADER)),
    tavily: parseKeyList(headers.get(TAVILY_KEYS_HEADER)),
    geminiPreferredSlot: parseSlotHeader(headers.get(GEMINI_ACTIVE_SLOT_HEADER)),
    tavilyPreferredSlot: parseSlotHeader(headers.get(TAVILY_ACTIVE_SLOT_HEADER)),
  }
}
