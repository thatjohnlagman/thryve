import { GoogleGenerativeAI } from "@google/generative-ai"
import { generateFallbackDashboardHtml } from "@/lib/dashboard-fallback"
import { maskApiKey } from "@/lib/custom-api-keys"
import { getRequestCustomKeys } from "@/lib/server-key-context"
import type { ApiKeyPoolStatus, KeySlotStatus } from "@/lib/tavily"

// Known overloaded/stalled aliases that hang before failing; demoted or skipped
const STALLED_ENV_ALIASES = new Set(["gemini-flash-latest", "gemini-3.6-flash", "gemini-3.8-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"])
const ENV_MODEL = process.env.GEMINI_MODEL

// Active Gemini models ordered by measured latency & reliability
export const DEFAULT_GEMINI_MODEL =
  ENV_MODEL && !STALLED_ENV_ALIASES.has(ENV_MODEL) ? ENV_MODEL : "gemini-3-flash-preview"

export const ACTIVE_GEMINI_MODELS = [
  DEFAULT_GEMINI_MODEL,
  "gemini-3-flash-preview",
  "gemini-3.5-flash-lite",
  "gemini-flash-lite-latest",
  "gemini-3.1-flash-lite-preview",
]

// Short in-memory cooldown for failing/timed-out models and rate-limited keys
const MODEL_COOLDOWN_MS = 20_000
const KEY_QUOTA_COOLDOWN_MS = 35_000
const KEY_AUTH_COOLDOWN_MS = 300_000
const unhealthyUntil = new Map<string, number>()
const keyQuotaUntil = new Map<string, number>()
let roundRobinKeyOffset = 0
let lastGeminiActiveSlotIndex = 0

function isModelInCooldown(modelName: string): boolean {
  if (process.env.VITEST) return false
  const until = unhealthyUntil.get(modelName)
  if (!until) return false
  if (Date.now() > until) {
    unhealthyUntil.delete(modelName)
    return false
  }
  return true
}

export function markModelUnhealthy(modelName: string): void {
  if (process.env.VITEST) return
  unhealthyUntil.set(modelName, Date.now() + MODEL_COOLDOWN_MS)
}

export function isQuotaOrAuthError(err: unknown): boolean {
  if (!err) return false
  const anyErr = err as any
  if (anyErr?.status === 429 || anyErr?.status === 401 || anyErr?.status === 403) return true
  const msg = anyErr?.message ? String(anyErr.message) : String(err)
  return /\b(?:429|401|403)\b|too many requests|quota|resource_exhausted|exceeded your current quota|api key not valid|api_key_invalid/i.test(
    msg,
  )
}

export function markKeyQuotaExceeded(apiKey: string, durationMs = KEY_QUOTA_COOLDOWN_MS): void {
  if (!apiKey || process.env.VITEST) return
  keyQuotaUntil.set(apiKey, Date.now() + durationMs)
}

export function clearGeminiKeyCooldown(apiKey: string): void {
  if (!apiKey) return
  keyQuotaUntil.delete(apiKey)
}

export function getGeminiKeyBySlot(slot: number, extraKeys: string[] = []): string | null {
  if (!Number.isInteger(slot) || slot < 1) return null
  const all = getGeminiApiKeys(extraKeys)
  return all[slot - 1] ?? null
}

function isKeyInCooldown(apiKey: string): boolean {
  return getGeminiCooldownRemainingSec(apiKey) > 0
}

function getGeminiCooldownRemainingSec(apiKey: string): number {
  if (process.env.VITEST) return 0
  const until = keyQuotaUntil.get(apiKey)
  if (!until) return 0
  const diff = until - Date.now()
  if (diff <= 0) {
    keyQuotaUntil.delete(apiKey)
    return 0
  }
  return Math.ceil(diff / 1000)
}

export function getGeminiServerKeys(): string[] {
  const candidates: string[] = []
  const multi = process.env.GEMINI_API_KEYS
  if (multi) {
    multi
      .split(/[\s,;]+/)
      .map((k) => k.trim())
      .filter(Boolean)
      .forEach((k) => candidates.push(k))
  }
  const singleEnvNames = [
    "GEMINI_API_KEY",
    "GEMINI_API_KEY_1",
    "GEMINI_API_KEY_2",
    "GEMINI_API_KEY_3",
    "GEMINI_API_KEY_4",
    "GEMINI_API_KEY_5",
    "GEMINI_BACKUP_API_KEY",
  ]
  for (const name of singleEnvNames) {
    const val = process.env[name]?.trim()
    if (val) candidates.push(val)
  }
  return Array.from(new Set(candidates))
}

/**
 * Collects configured Gemini API keys from server env vars plus any per-request custom keys,
 * ordered with healthy keys first.
 */
export function getGeminiApiKeys(extraKeys: string[] = []): string[] {
  const ctxKeys = getRequestCustomKeys().gemini
  return Array.from(
    new Set([
      ...getGeminiServerKeys(),
      ...ctxKeys,
      ...extraKeys.map((k) => k.trim()).filter(Boolean),
    ]),
  )
}

export function getGeminiPoolStatus(extraKeys: string[] = []): ApiKeyPoolStatus {
  const serverKeys = getGeminiServerKeys()
  const serverSet = new Set(serverKeys)
  const allKeys = getGeminiApiKeys(extraKeys)
  const totalKeys = allKeys.length
  const rawPreferredSlot = getRequestCustomKeys().geminiPreferredSlot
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
      : lastGeminiActiveSlotIndex >= 0 && lastGeminiActiveSlotIndex < totalKeys
        ? lastGeminiActiveSlotIndex
        : 0
  if (getGeminiCooldownRemainingSec(allKeys[activeIdx]) > 0) {
    const firstHealthy = allKeys.findIndex((k) => getGeminiCooldownRemainingSec(k) === 0)
    if (firstHealthy !== -1) activeIdx = firstHealthy
  }

  const keys: KeySlotStatus[] = allKeys.map((k, idx) => {
    const cooldownRemainingSec = getGeminiCooldownRemainingSec(k)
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

export function getHealthyGeminiApiKeys(): string[] {
  const all = getGeminiApiKeys()
  const healthy = all.filter((k) => !isKeyInCooldown(k))
  const cooled = all.filter((k) => isKeyInCooldown(k))

  const orderedHealthy =
    process.env.VITEST || healthy.length <= 1
      ? healthy
      : (() => {
          const offset = roundRobinKeyOffset++ % healthy.length
          return [...healthy.slice(offset), ...healthy.slice(0, offset)]
        })()

  // Keep cooled keys at the tail (never drop keys outright) so short RPM resets remain reachable across multi-model fallbacks
  const list = [...orderedHealthy, ...cooled]

  const preferredSlot = getRequestCustomKeys().geminiPreferredSlot
  if (preferredSlot !== null && preferredSlot >= 1 && preferredSlot <= all.length) {
    const chosenKey = all[preferredSlot - 1]
    if (!isKeyInCooldown(chosenKey) && list.includes(chosenKey)) {
      return [chosenKey, ...list.filter((k) => k !== chosenKey)]
    }
  }

  return list
}

/**
 * Returns deduplicated candidate models in priority order, optionally putting a healthy preferred model first.
 */
export function getCandidateModels(preferredModel?: string): string[] {
  const validPreferred = preferredModel && !STALLED_ENV_ALIASES.has(preferredModel) ? preferredModel : undefined
  const base = Array.from(new Set((validPreferred ? [validPreferred, ...ACTIVE_GEMINI_MODELS] : ACTIVE_GEMINI_MODELS).filter(Boolean)))
  const healthy = base.filter((m) => !isModelInCooldown(m))
  const cooled = base.filter((m) => isModelInCooldown(m))
  // Keep cooled models at the tail so transient 503s never leave only slow/legacy models
  return [...healthy, ...cooled]
}

export function getGeminiClient(explicitApiKey?: string): GoogleGenerativeAI {
  const apiKey = explicitApiKey || getHealthyGeminiApiKeys()[0]
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is missing. Please add it to your .env.local file.")
  }
  return new GoogleGenerativeAI(apiKey)
}

/**
 * Call Gemini with automatic API key rotation (on 429/quota) and model fallback across active models
 */
export async function generateWithFallback(
  prompt: string | any[],
  systemInstruction?: string,
  config: {
    temperature?: number
    maxOutputTokens?: number
    topP?: number
    responseMimeType?: string
    preferredModel?: string
    timeoutMs?: number
    totalTimeoutMs?: number
    /** Optional out-signal set to `true` when the winning response was cut by MAX_TOKENS. */
    truncationSignal?: { truncated: boolean }
  } = {}
): Promise<string> {
  const keysToTry = getHealthyGeminiApiKeys()
  if (keysToTry.length === 0) {
    throw new Error("GEMINI_API_KEY environment variable is missing. Please add it to your .env.local file.")
  }
  // Unique models to try in priority order
  const modelsToTry = getCandidateModels(config.preferredModel)
  const timeoutMs = config.timeoutMs ?? ((config.maxOutputTokens ?? 8192) > 4096 ? 26_000 : 14_000)
  const totalTimeoutMs = config.totalTimeoutMs ?? 52_000
  const deadline = Date.now() + totalTimeoutMs

  let lastError: any = null
  const exhaustedKeys = new Set<string>()

  // Model-outer, key-inner rotation: try fastest models across healthy keys before slower fallback models
  for (const modelName of modelsToTry) {
    if (!process.env.VITEST && Date.now() >= deadline) break

    for (let keyIdx = 0; keyIdx < keysToTry.length; keyIdx++) {
      if (!process.env.VITEST && Date.now() >= deadline) break

      const apiKey = keysToTry[keyIdx]
      if (exhaustedKeys.has(apiKey)) continue

      const genAI = getGeminiClient(apiKey)
      const remainingMs = process.env.VITEST ? timeoutMs : Math.max(1000, deadline - Date.now())
      const attemptTimeoutMs = Math.min(timeoutMs, remainingMs)

      try {
        const generationConfig: any = {
          temperature: config.temperature ?? 0.7,
          maxOutputTokens: config.maxOutputTokens ?? 16384,
          topP: config.topP ?? 0.9,
          responseMimeType: config.responseMimeType,
        }
        if (!process.env.VITEST && modelName === "gemini-3-flash-preview") {
          generationConfig.thinkingConfig = { thinkingBudget: 0 }
        }

        const model = genAI.getGenerativeModel({
          model: modelName,
          systemInstruction: systemInstruction || undefined,
          generationConfig,
        })

        const contents = Array.isArray(prompt) ? prompt : [{ role: "user", parts: [{ text: prompt }] }]
        const generatePromise = model.generateContent({ contents })
        const result = process.env.VITEST
          ? await generatePromise
          : await Promise.race([
            generatePromise,
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error(`Gemini model ${modelName} timed out after ${attemptTimeoutMs}ms`)), attemptTimeoutMs)
            ),
          ])
        const response = await result.response
        const text = response.text()
        const truncated =
          response.candidates?.[0]?.finishReason === "MAX_TOKENS"
        if (text) {
          if (config.truncationSignal) config.truncationSignal.truncated = truncated
          const idx = getGeminiApiKeys().indexOf(apiKey)
          if (idx !== -1) lastGeminiActiveSlotIndex = idx
          return text
        }
      } catch (err: any) {
        lastError = err
        const msg = err instanceof Error ? err.message : String(err)
        if (isQuotaOrAuthError(err)) {
          const isAuthFailure = /\b(?:401|403)\b|api key not valid|api_key_invalid/i.test(msg)
          if (isAuthFailure && keysToTry.length > 1) {
            exhaustedKeys.add(apiKey)
          }
          markKeyQuotaExceeded(apiKey, isAuthFailure ? KEY_AUTH_COOLDOWN_MS : KEY_QUOTA_COOLDOWN_MS)
          console.warn(`[Gemini] API key #${keyIdx + 1} hit quota/auth limit on ${modelName}; rotating key...`)
          continue
        }
        markModelUnhealthy(modelName)
        console.warn(`[Gemini] Attempt with model ${modelName} (key #${keyIdx + 1}) failed:`, msg)
        // 503 overload and timeouts are model-level issues; move straight to the next model instead of retrying all keys on a stalled model
        if (/\b503\b|service unavailable|high demand|timed out/i.test(msg)) {
          break
        }
      }
    }
  }

  throw lastError || new Error("Failed to generate content with any Gemini model")
}

/**
 * Google Search Grounding via Gemini REST API
 * Automatically rotates API keys on quota limits and falls back to ungrounded generation if search grounding fails
 */
export async function searchWithGoogleGrounding(
  prompt: string,
  systemInstruction?: string
): Promise<{ text: string; searchQueries?: string[]; sources?: { title: string; url: string }[] }> {
  const keysToTry = getHealthyGeminiApiKeys()
  if (keysToTry.length === 0) throw new Error("GEMINI_API_KEY is required for search grounding")

  const modelsToTry = getCandidateModels()

  for (let keyIdx = 0; keyIdx < keysToTry.length; keyIdx++) {
    const apiKey = keysToTry[keyIdx]
    for (const model of modelsToTry) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`

        const payload: any = {
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }],
            },
          ],
          tools: [
            {
              googleSearch: {}, // Native Google Search Grounding tool
            },
          ],
        }

        if (systemInstruction) {
          payload.systemInstruction = {
            parts: [{ text: systemInstruction }],
          }
        }

        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })

        if (!res.ok) {
          const errorText = await res.text()
          console.warn(`[Gemini Search Grounding] Model ${model} (key #${keyIdx + 1}) returned ${res.status}: ${errorText.substring(0, 150)}`)
          if (res.status === 429 || res.status === 401 || res.status === 403) {
            markKeyQuotaExceeded(apiKey)
            break
          }
          continue
        }

        const data = await res.json()
        const candidate = data.candidates?.[0]
        const text = candidate?.content?.parts?.[0]?.text || ""

        // Extract search grounding metadata
        const groundingMetadata = candidate?.groundingMetadata || {}
        const searchQueries = groundingMetadata.webSearchQueries || []
        const sources: { title: string; url: string }[] = []

        if (groundingMetadata.groundingChunks) {
          for (const chunk of groundingMetadata.groundingChunks) {
            if (chunk.web?.uri) {
              sources.push({
                title: chunk.web.title || "Source",
                url: chunk.web.uri,
              })
            }
          }
        }

        if (text) {
          return { text, searchQueries, sources }
        }
      } catch (err: any) {
        console.warn(`[Gemini Search Grounding] Error on ${model} (key #${keyIdx + 1}):`, err?.message || err)
      }
    }
  }

  // Graceful fallback to direct generation if search grounding quota is exceeded
  console.log(`[Gemini Search Grounding] Falling back to standard generative completion...`)
  const fallbackText = await generateWithFallback(prompt, systemInstruction)
  return { text: fallbackText, sources: [] }
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/**
 * Deterministic interactive prototype HTML fallback when all external AI keys/models are rate-limited (429) or overloaded (503).
 */
export function generateFallbackPrototypeHtml(params: {
  title: string
  description?: string
  category?: string
  prompt?: string
}): string {
  const safeTitle = escapeHtmlText(params.title || "Thryve Interactive Solution")
  const safeCategory = escapeHtmlText(params.category || "Product")
  const safeDesc = escapeHtmlText(
    params.description ||
    params.prompt?.slice(0, 180) ||
    "Interactive multi-view workspace generated cleanly for rapid validation.",
  )
  const safePrompt = escapeHtmlText((params.prompt || params.description || params.title).slice(0, 420))

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="https://unpkg.com/lucide@latest"></script>
</head>
<body class="bg-slate-950 text-slate-100 min-h-screen font-sans antialiased overflow-x-hidden">
  <div class="max-w-5xl mx-auto px-4 py-6 sm:py-8 space-y-6">
    <header class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-800">
      <div class="min-w-0">
        <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-red-500/15 text-red-300 border border-red-500/30 whitespace-nowrap">${safeCategory}</span>
        <h1 class="text-xl sm:text-2xl font-bold text-white mt-2 break-words">${safeTitle}</h1>
        <p class="text-sm text-slate-400 mt-1">${safeDesc}</p>
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button id="runSimBtn" onclick="simulateAction()" class="w-full sm:w-auto justify-center px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold transition flex items-center gap-2 whitespace-nowrap">
          <i data-lucide="play" class="w-4 h-4 shrink-0"></i> Run Workflow
        </button>
      </div>
    </header>

    <nav class="flex flex-wrap gap-2" role="tablist">
      <button onclick="switchTab('overview', this)" class="tab-btn px-4 py-2 rounded-xl text-sm font-semibold bg-slate-800 text-white border border-slate-700">Overview</button>
      <button onclick="switchTab('workflows', this)" class="tab-btn px-4 py-2 rounded-xl text-sm font-medium bg-slate-900 text-slate-400 border border-slate-800 hover:text-white">Automation Flow</button>
      <button onclick="switchTab('spec', this)" class="tab-btn px-4 py-2 rounded-xl text-sm font-medium bg-slate-900 text-slate-400 border border-slate-800 hover:text-white">Spec &amp; Notes</button>
    </nav>

    <section id="tab-overview" class="tab-panel space-y-4">
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div class="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p class="text-xs uppercase tracking-wider text-slate-400">Active Sessions</p>
          <p id="kpiSessions" class="text-2xl font-bold text-white mt-1">1,284</p>
          <p class="text-xs text-emerald-400 mt-1">+18.4% this week</p>
        </div>
        <div class="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p class="text-xs uppercase tracking-wider text-slate-400">Completion Rate</p>
          <p id="kpiRate" class="text-2xl font-bold text-emerald-400 mt-1">94.2%</p>
          <p class="text-xs text-slate-400 mt-1">Live telemetry ready</p>
        </div>
        <div class="bg-slate-900 border border-slate-800 rounded-2xl p-4">
          <p class="text-xs uppercase tracking-wider text-slate-400">Avg Latency</p>
          <p id="kpiLatency" class="text-2xl font-bold text-indigo-400 mt-1">142 ms</p>
          <p class="text-xs text-slate-400 mt-1">Optimal health</p>
        </div>
      </div>

      <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <div class="flex items-center justify-between">
          <h2 class="text-base font-semibold text-white">Interactive Activity Queue</h2>
          <span id="statusPill" class="text-xs px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Ready</span>
        </div>
        <div id="activityFeed" class="space-y-2 text-sm text-slate-300">
          <div class="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800">
            <span>Initialize ${safeCategory} workspace rules</span>
            <span class="text-xs text-emerald-400 font-medium">Completed</span>
          </div>
          <div class="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800">
            <span>Validate user onboarding triggers</span>
            <span class="text-xs text-amber-400 font-medium">Active</span>
          </div>
        </div>
      </div>
    </section>

    <section id="tab-workflows" class="tab-panel hidden space-y-4">
      <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <h2 class="text-base font-semibold text-white">Interactive Stage Controls</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label class="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
            <span class="text-sm text-slate-200">Auto-Routing Enabled</span>
            <input type="checkbox" checked class="accent-red-600 w-4 h-4" />
          </label>
          <label class="flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800 cursor-pointer">
            <span class="text-sm text-slate-200">Real-Time Guardrails</span>
            <input type="checkbox" checked class="accent-red-600 w-4 h-4" />
          </label>
        </div>
      </div>
    </section>

    <section id="tab-spec" class="tab-panel hidden">
      <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-2">
        <h2 class="text-base font-semibold text-white">Solution Brief</h2>
        <p class="text-sm text-slate-300 leading-relaxed">${safePrompt}</p>
      </div>
    </section>
  </div>

  <script>
    if (window.lucide) window.lucide.createIcons();
    let runs = 1284;
    function switchTab(id, btn) {
      document.querySelectorAll('.tab-panel').forEach(el => el.classList.add('hidden'));
      document.getElementById('tab-' + id).classList.remove('hidden');
      document.querySelectorAll('.tab-btn').forEach(b => {
        b.className = 'tab-btn px-4 py-2 rounded-xl text-sm font-medium bg-slate-900 text-slate-400 border border-slate-800 hover:text-white';
      });
      btn.className = 'tab-btn px-4 py-2 rounded-xl text-sm font-semibold bg-slate-800 text-white border border-slate-700';
    }
    function simulateAction() {
      runs += 1;
      document.getElementById('kpiSessions').textContent = runs.toLocaleString();
      const row = document.createElement('div');
      row.className = 'flex items-center justify-between p-3 rounded-xl bg-slate-950 border border-slate-800';
      row.innerHTML = '<span>Workflow execution #' + (runs - 1284) + '</span><span class="text-xs text-emerald-400 font-medium">Verified</span>';
      document.getElementById('activityFeed').prepend(row);
    }
  </script>
</body>
</html>`
}

/**
 * Generates a complete, interactive, mobile-first single-file HTML/Tailwind web app prototype
 */
export async function generateInteractivePrototypeUI(params: {
  prompt: string
  title: string
  description?: string
  category?: string
}): Promise<string> {
  const { prompt, title, description = "", category = "Fintech" } = params

  const systemPrompt = `You are an elite principal UI/UX frontend engineer creating an interactive, self-contained, production-grade prototype for "Thryve", an autonomous agentic AI product prototyping and data analysis platform.

CRITICAL SPECIFICATIONS:
1. OUTPUT: Output ONLY valid, raw, complete HTML code starting with <!DOCTYPE html> and ending with </html>. Do NOT wrap in markdown fences (\`\`\`html).
2. STYLING & ICONS:
   - Include Tailwind CSS via CDN: <script src="https://cdn.tailwindcss.com"></script>
   - Include Lucide Icons via CDN: <script src="https://unpkg.com/lucide@latest"></script>
   - Font: Inter or Poppins via Google Fonts (<link rel="preconnect" href="https://fonts.googleapis.com">...)
   - Theme Colors: Incorporate a modern, premium design aesthetic (rich indigo, violet, or emerald accents, sleek slate/neutral cards, subtle glassmorphism, clean borders).
3. INTERACTIVITY:
   - Provide genuine JavaScript click handlers, state management, and realistic mock user flows.
   - Tabs must switch views.
   - Buttons must trigger modals, submit mock actions, or update live metrics and charts.
   - Include functional cards, live filters, and meaningful data visualization.
4. MOBILE-FIRST RESPONSIVE UI/UX & ICON SAFETY (STRICT — MUST PASS ON 360px-390px MOBILE SCREENS):
   - ROOT OVERFLOW: Apply \`overflow-x-hidden\` on \`<body>\` / root wrapper so the page NEVER scrolls horizontally on mobile.
   - HEADERS: NEVER use fixed heights like \`h-16\` or \`h-20\` on \`<header>\`. Always use \`min-h-14 sm:min-h-16 h-auto py-2.5 px-3 sm:px-6\`. Keep mobile headers uncluttered: hamburger button (\`shrink-0\`) + single-line \`truncate min-w-0\` title + at most 1 compact \`whitespace-nowrap shrink-0\` primary button + icon button. Hide secondary status/category pills on small screens using \`hidden sm:inline-flex\`.
   - ICON INTEGRITY (ZERO CLIPPING OR SQUISHING): Every Lucide icon (\`<i data-lucide="...">\`), inline SVG, status dot, and circular/square icon/avatar container MUST include \`shrink-0\` and explicit sizing (e.g. \`w-4 h-4 shrink-0\`, \`w-9 h-9 rounded-full shrink-0 flex items-center justify-center\`). Use ONLY valid standard Lucide icon names (\`home\`, \`layout-dashboard\`, \`bar-chart-3\`, \`trending-up\`, \`users\`, \`settings\`, \`bell\`, \`menu\`, \`x\`, \`sparkles\`, \`zap\`, \`shield\`, \`check-circle\`, \`plus\`, \`search\`, \`download\`, \`arrow-right\`, \`play\`, \`layers\`, \`activity\`, \`wallet\`, \`clock\`, \`filter\`, \`chevron-right\`). Call \`if (window.lucide) lucide.createIcons();\` on \`DOMContentLoaded\` AND after any dynamic \`innerHTML\` update.
   - WORKING MOBILE NAVIGATION: If you include a desktop sidebar (\`<aside class="hidden md:flex ...">\`), you MUST implement a complete working slide-over mobile drawer (with backdrop, close button, and tab links that close the drawer on click) AND define the exact JS toggle function referenced by \`onclick\` — NEVER reference an undefined \`toggleMobileMenu()\` function. Also consider a horizontally scrollable mobile tab bar (\`md:hidden flex overflow-x-auto gap-2\`) for effortless mobile navigation.
   - ACTION ROWS, CONTROLS & TABLES: All section headers with CTA buttons, filter bars, chip/amount selectors, and toolbars MUST use \`flex-col sm:flex-row\` or \`flex-wrap gap-2\` with \`whitespace-nowrap\` on buttons/pills and \`w-full sm:w-auto\` on primary CTAs so nothing overflows off the right edge on mobile. Wrap every \`<table>\` in \`<div class="overflow-x-auto">\` and add \`whitespace-nowrap\` to badges and action buttons inside cells.
   - NO empty placeholder images or broken external links. Use inline SVG, Lucide icons, or CSS gradients for avatars and visuals.
5. MODULARITY & SPEED (CRITICAL — NO TRUNCATION):
   - Keep code clean, modular, and data-driven (~200-320 lines total HTML+JS) by rendering repeated list items, metric cards, or table rows from compact JS arrays instead of duplicating repetitive HTML blocks.
   - Include full interactivity (working tabs, simulated actions, filters, modals) and ALWAYS close cleanly with </script></body></html>.`

  const userPrompt = `Build an interactive prototype for:
Title: ${title}
Category: ${category}
Description: ${description}
Detailed Feature Prompt:
${prompt}

Keep the HTML clean, modular, and concise (~200-320 lines using compact JS data arrays where helpful) while ensuring all views, tabs, modal actions, and interactive widgets work end-to-end and close cleanly with </script></body></html>.`

  let generatedHtml: string
  try {
    generatedHtml = await generateWithFallback(userPrompt, systemPrompt, {
      temperature: 0.55,
      maxOutputTokens: 16384,
      timeoutMs: 32_000,
      totalTimeoutMs: 56_000,
    })
  } catch (err) {
    if (process.env.VITEST) {
      throw err
    }
    console.warn("[Gemini] All live keys/models failed for prototype UI; serving structured interactive fallback:", err)
    return generateFallbackPrototypeHtml({ title, description, category, prompt })
  }

  // Strip code fences if the model included them
  generatedHtml = generatedHtml
    .replace(/^```html\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim()

  return generatedHtml
}

/**
 * Generates an interactive, self-contained business analytics dashboard from CSV data
 */
export async function generateInteractiveDashboardUI(params: {
  csvSample: string
  fileName: string
}): Promise<{ html: string; chartsCount: number; summary: string }> {
  const { csvSample, fileName } = params

  const systemPrompt = `You are a Principal Data Scientist and Frontend Engineer specializing in high-impact executive dashboards.
Your task is to analyze the provided CSV dataset and generate an interactive, self-contained HTML dashboard with metrics, interactive Chart.js charts, and business intelligence insights.

CRITICAL SPECIFICATIONS:
1. OUTPUT: Return ONLY valid HTML starting with <!DOCTYPE html> and ending with </html>. Do not wrap in markdown fences.
2. LIBRARIES:
   - Include Tailwind CSS: <script src="https://cdn.tailwindcss.com"></script>
   - Include Chart.js: <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
   - Include Lucide Icons: <script src="https://unpkg.com/lucide@latest"></script>
3. CONTENT:
   - Top Header with dataset name, last updated timestamp, and export button.
   - KPI Summary Cards: 4 key metric cards with % change badges.
   - 3 to 4 Interactive Charts: Rendered with Chart.js (\`new Chart(...)\`) for categories, trends, and breakdown.
   - Data Table: Preview of the top 6-8 sample rows with styled Tailwind table.
   - AI Insights Panel: 3 concise bullet findings and strategic business recommendations.
4. DATA EFFICIENCY & SCRIPT INTEGRITY (CRITICAL TO AVOID TRUNCATION):
   - DO NOT write huge hand-coded HTML <tr> table blocks or raw full-CSV arrays.
   - Store at most 6 compact sample row objects in \`const sampleRows = [...]\` and render the preview table dynamically in JS.
   - Pre-aggregate chart labels (max 5-8 items) directly inside each Chart.js dataset config.
   - Keep HTML/CSS modular with Tailwind utility classes and avoid verbose inline SVG/CSS bloat.
   - YOU MUST ALWAYS cleanly close all script tags and HTML tags: </script></body></html>. Never leave unfinished code.
5. BRANDING: Dark executive theme (slate-900 / zinc-900 background) with clean typography and rounded cards.`

  const userPrompt = `Dataset File: ${fileName}
Data Sample (Headers & Rows):
${csvSample}

Generate a complete, fully-functioning executive dashboard with 4 Chart.js charts via \`new Chart(...)\` and close cleanly with </html>.`

  let generatedHtml: string
  try {
    generatedHtml = await generateWithFallback(userPrompt, systemPrompt, {
      temperature: 0.4,
      maxOutputTokens: 32768,
      timeoutMs: 40_000,
      totalTimeoutMs: 56_000,
    })

    generatedHtml = generatedHtml
      .replace(/^```html\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim()

    // Validate that the generated HTML is complete and valid
    const isComplete =
      generatedHtml.includes("</html>") &&
      generatedHtml.includes("</script>") &&
      generatedHtml.includes("new Chart")

    if (!isComplete) {
      throw new Error(
        `Gemini dashboard output was truncated or incomplete (includes </html>: ${generatedHtml.includes("</html>")}, includes new Chart: ${generatedHtml.includes("new Chart")})`
      )
    }
  } catch (err) {
    if (process.env.VITEST) {
      throw err
    }
    console.warn("[Gemini] All live models/keys unavailable for dashboard UI; serving structured fallback:", err)
    return {
      html: generateFallbackDashboardHtml(fileName, csvSample),
      chartsCount: 2,
      summary: `Structured Executive Dashboard generated for ${fileName}`,
    }
  }

  return {
    html: generatedHtml,
    chartsCount: 4,
    summary: `Executive Dashboard generated for ${fileName}`,
  }
}
