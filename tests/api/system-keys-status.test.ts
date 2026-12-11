import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  GEMINI_ACTIVE_SLOT_HEADER,
  GEMINI_KEYS_HEADER,
  TAVILY_ACTIVE_SLOT_HEADER,
  TAVILY_KEYS_HEADER,
} from "@/lib/custom-api-keys"

const geminiState = vi.hoisted(() => ({
  handler: undefined as ((apiKey: string, model: string) => Promise<any>) | undefined,
}))

vi.mock("@google/generative-ai", () => ({
  GoogleGenerativeAI: class {
    constructor(private apiKey: string) {}
    getGenerativeModel(config: { model: string }) {
      return {
        generateContent: async () => {
          if (geminiState.handler) return geminiState.handler(this.apiKey, config.model)
          return { response: { text: () => "OK" } }
        },
      }
    }
  },
}))

import { GET, POST } from "@/app/api/system/keys-status/route"

describe("GET / POST /api/system/keys-status", () => {
  beforeEach(() => {
    geminiState.handler = undefined
    vi.stubEnv("GEMINI_API_KEY", "AIzaSyServerGemKeyOne12345")
    vi.stubEnv("GEMINI_API_KEY_2", "AIzaSyServerGemKeyTwo67890")
    vi.stubEnv("GEMINI_API_KEY_3", "")
    vi.stubEnv("GEMINI_API_KEYS", "")
    vi.stubEnv("TAVILY_API_KEY", "tvly-ServerKeyOne11111111")
    vi.stubEnv("TAVILY_API_KEY_2", "")
    vi.stubEnv("TAVILY_API_KEY_3", "")
    vi.stubEnv("TAVILY_API_KEYS", "")
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("GET returns masked keys and X / N slot counts including custom header keys without exposing secrets", async () => {
    const req = new NextRequest("http://localhost:3000/api/system/keys-status", {
      headers: {
        [GEMINI_KEYS_HEADER]: "AIzaSyCustomUserGem99999",
        [TAVILY_KEYS_HEADER]: "tvly-CustomUserTav888888",
        [GEMINI_ACTIVE_SLOT_HEADER]: "2",
        [TAVILY_ACTIVE_SLOT_HEADER]: "2",
      },
    })

    const res = await GET(req)
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.gemini.totalKeys).toBe(3)
    expect(body.gemini.mode).toBe("manual")
    expect(body.gemini.activeSlot).toBe(2)
    expect(body.gemini.label).toBe("2 / 3")
    expect(body.gemini.keys[2].source).toBe("custom")
    expect(body.tavily.totalKeys).toBe(2)
    expect(body.tavily.mode).toBe("manual")
    expect(body.tavily.activeSlot).toBe(2)
    expect(body.tavily.label).toBe("2 / 2")
    expect(body.tavily.keys[1].source).toBe("custom")

    // Raw keys must never leak in serialized output
    const serialized = JSON.stringify(body)
    expect(serialized).not.toContain("AIzaSyServerGemKeyOne12345")
    expect(serialized).not.toContain("AIzaSyCustomUserGem99999")
    expect(serialized).not.toContain("tvly-ServerKeyOne11111111")
    expect(serialized).not.toContain("tvly-CustomUserTav888888")
  })

  it("POST rejects missing/invalid fields with 400", async () => {
    const req = new NextRequest("http://localhost:3000/api/system/keys-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "unknown", apiKey: "123" }),
    })

    const res = await POST(req)
    expect(res.status).toBe(400)
  })

  it("POST validates Gemini keys for ready, 429 limit_hit, and 401 invalid", async () => {
    geminiState.handler = async (key) => {
      if (key.includes("Ready")) return { response: { text: () => "OK" } }
      if (key.includes("Quota")) {
        const err: any = new Error("[429 Too Many Requests] quota exceeded")
        err.status = 429
        throw err
      }
      const err: any = new Error("API_KEY_INVALID")
      err.status = 400
      throw err
    }

    const readyRes = await POST(
      new NextRequest("http://localhost:3000/api/system/keys-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", apiKey: "AIzaSyReadyKey123456" }),
      }),
    )
    expect(await readyRes.json()).toMatchObject({ valid: true, limitHit: false, status: "ready" })

    const quotaRes = await POST(
      new NextRequest("http://localhost:3000/api/system/keys-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", apiKey: "AIzaSyQuotaKey123456" }),
      }),
    )
    expect(await quotaRes.json()).toMatchObject({ valid: true, limitHit: true, status: "limit_hit" })

    const invalidRes = await POST(
      new NextRequest("http://localhost:3000/api/system/keys-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", apiKey: "AIzaSyBadKey123456" }),
      }),
    )
    expect(await invalidRes.json()).toMatchObject({ valid: false, limitHit: false, status: "invalid" })
  })

  it("POST validates Tavily keys for ready, 432 limit_hit, and 401 invalid", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const payload = JSON.parse(String(init?.body || "{}"))
        if (payload.api_key === "tvly-ready-key-12345") {
          return new Response(JSON.stringify({ results: [] }), { status: 200 })
        }
        if (payload.api_key === "tvly-limit-key-12345") {
          return new Response("Plan usage limit exceeded", { status: 432 })
        }
        return new Response("Unauthorized", { status: 401 })
      }),
    )

    const readyRes = await POST(
      new NextRequest("http://localhost:3000/api/system/keys-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "tavily", apiKey: "tvly-ready-key-12345" }),
      }),
    )
    expect(await readyRes.json()).toMatchObject({ valid: true, limitHit: false, status: "ready" })

    const limitRes = await POST(
      new NextRequest("http://localhost:3000/api/system/keys-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "tavily", apiKey: "tvly-limit-key-12345" }),
      }),
    )
    expect(await limitRes.json()).toMatchObject({ valid: true, limitHit: true, status: "limit_hit" })

    const badRes = await POST(
      new NextRequest("http://localhost:3000/api/system/keys-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "tavily", apiKey: "tvly-invalid-key-123" }),
      }),
    )
    expect(await badRes.json()).toMatchObject({ valid: false, limitHit: false, status: "invalid" })
  })

  it("POST supports live testing an existing server or custom slot by slot number without exposing secrets", async () => {
    geminiState.handler = async (key) => {
      expect(key).toBe("AIzaSyServerGemKeyTwo67890")
      return { response: { text: () => "OK" } }
    }

    const slotRes = await POST(
      new NextRequest("http://localhost:3000/api/system/keys-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", slot: 2 }),
      }),
    )
    expect(slotRes.status).toBe(200)
    const slotBody = await slotRes.json()
    expect(slotBody).toMatchObject({ valid: true, limitHit: false, status: "ready", slot: 2 })
    expect(typeof slotBody.latencyMs).toBe("number")
    expect(JSON.stringify(slotBody)).not.toContain("AIzaSyServerGemKeyTwo67890")

    const missingSlotRes = await POST(
      new NextRequest("http://localhost:3000/api/system/keys-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gemini", slot: 99 }),
      }),
    )
    expect(missingSlotRes.status).toBe(404)
  })
})
