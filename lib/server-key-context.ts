import { AsyncLocalStorage } from "node:async_hooks"
import { extractCustomKeysFromHeaders, type RequestCustomKeys } from "@/lib/custom-api-keys"

const customKeyStorage = new AsyncLocalStorage<RequestCustomKeys>()

export function runWithRequestCustomKeys<T>(headers: Headers | null | undefined, fn: () => T): T {
  const extracted = extractCustomKeysFromHeaders(headers)
  if (
    extracted.gemini.length === 0 &&
    extracted.tavily.length === 0 &&
    extracted.geminiPreferredSlot === null &&
    extracted.tavilyPreferredSlot === null
  ) {
    return fn()
  }
  return customKeyStorage.run(extracted, fn)
}

export function getRequestCustomKeys(): RequestCustomKeys {
  return (
    customKeyStorage.getStore() || {
      gemini: [],
      tavily: [],
      geminiPreferredSlot: null,
      tavilyPreferredSlot: null,
    }
  )
}
