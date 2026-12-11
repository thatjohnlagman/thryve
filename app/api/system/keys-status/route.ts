import { GoogleGenerativeAI } from "@google/generative-ai"
import { type NextRequest, NextResponse } from "next/server"
import { maskApiKey } from "@/lib/custom-api-keys"
import {
  clearGeminiKeyCooldown,
  getGeminiKeyBySlot,
  getGeminiPoolStatus,
  markKeyQuotaExceeded,
} from "@/lib/gemini"
import { runWithRequestCustomKeys } from "@/lib/server-key-context"
import {
  clearTavilyKeyCooldown,
  getTavilyKeyBySlot,
  getTavilyPoolStatus,
  isTavilyQuotaOrAuthStatus,
  markTavilyKeyLimited,
} from "@/lib/tavily"

export const dynamic = "force-dynamic"

const PROBE_TIMEOUT_MS = 10_000

interface ProbeOutcome {
  valid: boolean
  limitHit: boolean
  maskedKey: string
  status: "ready" | "limit_hit" | "invalid" | "error"
  latencyMs: number
  error?: string
  warning?: string
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Validation request timed out")), ms)
  })
  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function probeGeminiKey(apiKey: string): Promise<ProbeOutcome> {
  const startedAt = Date.now()
  const maskedKey = maskApiKey(apiKey)
  const genAI = new GoogleGenerativeAI(apiKey)
  const probeModels = Array.from(
    new Set(["gemini-3-flash-preview", "gemini-3.1-flash-lite-preview", "gemini-3.5-flash-lite"]),
  )

  let lastErrorMessage = ""
  let sawBusy = false

  for (const modelName of probeModels) {
    try {
      const generationConfig: any = { maxOutputTokens: 8 }
      if (modelName === "gemini-3-flash-preview") {
        generationConfig.thinkingConfig = { thinkingBudget: 0 }
      }
      const model = genAI.getGenerativeModel({ model: modelName, generationConfig })
      await withTimeout(
        model.generateContent({
          contents: [{ role: "user", parts: [{ text: "OK" }] }],
        }),
        PROBE_TIMEOUT_MS,
      )
      clearGeminiKeyCooldown(apiKey)
      return {
        valid: true,
        limitHit: false,
        maskedKey,
        status: "ready",
        latencyMs: Date.now() - startedAt,
      }
    } catch (err: any) {
      const status = err?.status ?? err?.response?.status
      const msg = String(err?.message || err || "")
      lastErrorMessage = msg

      const isInvalid =
        status === 400 ||
        status === 401 ||
        status === 403 ||
        /api_key_invalid|api key not valid|invalid api key|permission denied/i.test(msg)
      if (isInvalid) {
        return {
          valid: false,
          limitHit: false,
          maskedKey,
          status: "invalid",
          latencyMs: Date.now() - startedAt,
          error: "Invalid or unauthorized Gemini API key.",
        }
      }

      const isQuota =
        status === 429 ||
        /quota|resource_exhausted|rate limit|too many requests|exceeded/i.test(msg)
      if (isQuota) {
        markKeyQuotaExceeded(apiKey)
        return {
          valid: true,
          limitHit: true,
          maskedKey,
          status: "limit_hit",
          latencyMs: Date.now() - startedAt,
          error: "Gemini API key hit its rate/quota limit (429).",
        }
      }

      if (status === 503 || /503|high demand|overloaded|timed out/i.test(msg)) {
        sawBusy = true
        continue
      }
    }
  }

  if (sawBusy) {
    clearGeminiKeyCooldown(apiKey)
    return {
      valid: true,
      limitHit: false,
      maskedKey,
      status: "ready",
      latencyMs: Date.now() - startedAt,
      warning: "Gemini endpoint is temporarily busy (503). Key appears valid.",
    }
  }

  return {
    valid: false,
    limitHit: false,
    maskedKey,
    status: "error",
    latencyMs: Date.now() - startedAt,
    error: lastErrorMessage || "Could not validate Gemini API key.",
  }
}

async function probeTavilyKey(apiKey: string): Promise<ProbeOutcome> {
  const startedAt = Date.now()
  const maskedKey = maskApiKey(apiKey)
  const response = await withTimeout(
    fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query: "technology",
        max_results: 1,
      }),
    }),
    PROBE_TIMEOUT_MS,
  )

  if (response.ok) {
    clearTavilyKeyCooldown(apiKey)
    return {
      valid: true,
      limitHit: false,
      maskedKey,
      status: "ready",
      latencyMs: Date.now() - startedAt,
    }
  }

  const errorText = await response.text().catch(() => "")

  if (response.status === 401 || response.status === 403) {
    return {
      valid: false,
      limitHit: false,
      maskedKey,
      status: "invalid",
      latencyMs: Date.now() - startedAt,
      error: "Invalid or unauthorized Tavily API key.",
    }
  }

  if (isTavilyQuotaOrAuthStatus(response.status, errorText)) {
    markTavilyKeyLimited(apiKey)
    return {
      valid: true,
      limitHit: true,
      maskedKey,
      status: "limit_hit",
      latencyMs: Date.now() - startedAt,
      error: "Tavily API key reached its usage or rate limit.",
    }
  }

  return {
    valid: false,
    limitHit: false,
    maskedKey,
    status: "error",
    latencyMs: Date.now() - startedAt,
    error: `Tavily validation returned HTTP ${response.status}`,
  }
}

export async function GET(request: NextRequest) {
  return runWithRequestCustomKeys(request.headers, async () => {
    return NextResponse.json({
      gemini: getGeminiPoolStatus(),
      tavily: getTavilyPoolStatus(),
      updatedAt: new Date().toISOString(),
    })
  })
}

export async function POST(request: NextRequest) {
  return runWithRequestCustomKeys(request.headers, async () => {
    try {
      const body = await request.json()
      const provider = body?.provider
      const rawSlot = body?.slot
      const rawApiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : ""

      if (provider !== "gemini" && provider !== "tavily") {
        return NextResponse.json({ error: "Invalid provider" }, { status: 400 })
      }

      let targetKey = rawApiKey
      let testedSlot: number | undefined

      if (typeof rawSlot === "number" && Number.isInteger(rawSlot) && rawSlot >= 1) {
        const resolved =
          provider === "gemini" ? getGeminiKeyBySlot(rawSlot) : getTavilyKeyBySlot(rawSlot)
        if (!resolved) {
          return NextResponse.json({ error: `Key slot #${rawSlot} was not found.` }, { status: 404 })
        }
        targetKey = resolved
        testedSlot = rawSlot
      } else if (!targetKey || targetKey.length < 8) {
        return NextResponse.json({ error: "Please enter a valid API key" }, { status: 400 })
      }

      const outcome =
        provider === "gemini" ? await probeGeminiKey(targetKey) : await probeTavilyKey(targetKey)

      return NextResponse.json({
        ...outcome,
        ...(testedSlot !== undefined ? { slot: testedSlot } : {}),
        pool: provider === "gemini" ? getGeminiPoolStatus() : getTavilyPoolStatus(),
      })
    } catch (error: any) {
      return NextResponse.json(
        {
          valid: false,
          limitHit: false,
          status: "error",
          error: error?.message || "Failed to validate API key",
        },
        { status: 500 },
      )
    }
  })
}
