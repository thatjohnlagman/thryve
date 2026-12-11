import { createClient, type SupabaseClient } from "@supabase/supabase-js"

export interface PrototypeRecord {
  id: string
  title: string
  description: string | null
  category: string | null
  prompt: string | null
  prototype_code: string | null
  v0_project_id: string | null
  v0_url: string | null
  created_at?: string
  updated_at?: string
}

export interface PrototypeChatMessage {
  id: string
  content: string
  role: "user" | "assistant"
  createdAt: string
  type?: string
  demoUrl?: string
  revisionId?: string
  version?: number
  codeUpdated?: boolean
  /** Set when the assistant output was cut off at the output token limit. */
  truncated?: boolean
}

export interface PrototypeRevision {
  id: string
  version: number
  summary: string
  prompt?: string
  createdAt: string
  code: string
}

export interface PrototypeChatThread {
  id: string
  title: string
  lastMessage: string
  updatedAt: string
  messageCount: number
  messages: PrototypeChatMessage[]
}

export interface PrototypeHistoryState {
  messages: PrototypeChatMessage[]
  threads: PrototypeChatThread[]
  activeThreadId: string | null
  revisions: PrototypeRevision[]
  currentRevisionId: string | null
}

const PROTOTYPES_BUCKET = "prototypes"

/** Create a Supabase admin client when environment credentials are available. */
export function getSupabaseAdmin(): SupabaseClient | null {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !serviceRoleKey || supabaseUrl.includes("placeholder")) {
    return null
  }
  return createClient(supabaseUrl, serviceRoleKey)
}

function getHistoryObjectPath(prototypeId: string): string {
  return `revisions/${prototypeId}/history.json`
}

/** Load prototype metadata and current code from Supabase by prototypeId or v0_project_id. */
export async function loadPrototypeRecord(
  supabase: SupabaseClient,
  idOrChatId?: string,
): Promise<PrototypeRecord | null> {
  if (!idOrChatId) return null

  const { data: byId } = await supabase
    .from("prototypes")
    .select("id, title, description, category, prompt, prototype_code, v0_project_id, v0_url, created_at, updated_at")
    .eq("id", idOrChatId)
    .maybeSingle()

  if (byId) return byId as PrototypeRecord

  const { data: byProjectId } = await supabase
    .from("prototypes")
    .select("id, title, description, category, prompt, prototype_code, v0_project_id, v0_url, created_at, updated_at")
    .eq("v0_project_id", idOrChatId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle()

  return (byProjectId as PrototypeRecord | null) ?? null
}

/**
 * Load persisted chat + revision state from Supabase Storage, seeding v1 from
 * the prototype's existing code when no history file exists yet.
 */
export async function loadPrototypeHistory(
  supabase: SupabaseClient,
  prototype: PrototypeRecord,
): Promise<PrototypeHistoryState> {
  let state: PrototypeHistoryState = {
    messages: [],
    threads: [],
    activeThreadId: null,
    revisions: [],
    currentRevisionId: null,
  }

  try {
    const { data, error } = await supabase.storage
      .from(PROTOTYPES_BUCKET)
      .download(getHistoryObjectPath(prototype.id))

    if (!error && data) {
      const parsed = JSON.parse(await data.text())
      const legacyMessages: PrototypeChatMessage[] = Array.isArray(parsed.messages) ? parsed.messages : []
      let threads: PrototypeChatThread[] = Array.isArray(parsed.threads) ? parsed.threads : []
      let activeThreadId: string | null = typeof parsed.activeThreadId === "string" ? parsed.activeThreadId : null

      // Migrate legacy flat messages array into a thread automatically
      if (threads.length === 0 && legacyMessages.length > 0) {
        const firstUser = legacyMessages.find((m) => m.role === "user")
        const lastMsg = legacyMessages[legacyMessages.length - 1]
        const migratedId = `thread-${prototype.id.slice(0, 8)}`
        threads = [
          {
            id: migratedId,
            title: firstUser ? firstUser.content.slice(0, 60) : prototype.title,
            lastMessage: lastMsg?.content.replace(/```[\s\S]*?```/g, "[Code Update]").slice(0, 120) || "",
            updatedAt: lastMsg?.createdAt || new Date().toISOString(),
            messageCount: legacyMessages.length,
            messages: legacyMessages,
          },
        ]
        activeThreadId = migratedId
      }

      const activeThread = threads.find((t) => t.id === activeThreadId) || threads[0] || null
      state = {
        messages: activeThread ? activeThread.messages : legacyMessages,
        threads,
        activeThreadId: activeThread?.id || activeThreadId,
        revisions: Array.isArray(parsed.revisions) ? parsed.revisions : [],
        currentRevisionId: typeof parsed.currentRevisionId === "string" ? parsed.currentRevisionId : null,
      }
    }
  } catch {
    // Missing history file on first open is expected.
  }

  // Ensure baseline v1 exists whenever prototype_code is present
  if (state.revisions.length === 0 && prototype.prototype_code) {
    const baselineId = `rev-1-${prototype.id.slice(0, 8)}`
    state.revisions.push({
      id: baselineId,
      version: 1,
      summary: "Initial generated prototype",
      prompt: prototype.prompt || undefined,
      createdAt: prototype.created_at || new Date().toISOString(),
      code: prototype.prototype_code,
    })
    state.currentRevisionId = baselineId
  }

  return state
}

/** Persist chat messages and revision snapshots back to Supabase Storage. */
export async function savePrototypeHistory(
  supabase: SupabaseClient,
  prototypeId: string,
  state: PrototypeHistoryState,
): Promise<boolean> {
  const payload = JSON.stringify(state)
  const { error } = await supabase.storage
    .from(PROTOTYPES_BUCKET)
    .upload(getHistoryObjectPath(prototypeId), payload, {
      contentType: "application/json",
      upsert: true,
    })

  if (error) {
    console.warn("[Prototype-Revisions] Failed to save history:", error.message)
    return false
  }
  return true
}

/** Update live prototype code and preview URL in Supabase `prototypes` table. */
export async function updatePrototypeCode(
  supabase: SupabaseClient,
  prototypeId: string,
  htmlCode: string,
): Promise<{ previewUrl: string; error?: string }> {
  const previewPath = `/api/prototypes/preview/${prototypeId}`
  const { error } = await supabase
    .from("prototypes")
    .update({
      prototype_code: htmlCode,
      v0_url: previewPath,
      status: "Ready",
      updated_at: new Date().toISOString(),
    })
    .eq("id", prototypeId)

  if (error) {
    return { previewUrl: previewPath, error: error.message }
  }
  return { previewUrl: `${previewPath}?v=${Date.now()}` }
}

/** Summarize chat threads newest-first without full message/HTML payloads for sidebar display. */
export function summarizeThreads(threads: PrototypeChatThread[]) {
  return [...threads]
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .map(({ messages: _messages, ...summary }) => summary)
}

/**
 * Strip raw HTML code from revision objects before returning metadata to the UI sidebar.
 */
export function summarizeRevisions(revisions: PrototypeRevision[]) {
  return [...revisions]
    .sort((a, b) => b.version - a.version)
    .map(({ id, version, summary, prompt, createdAt }) => ({
      id,
      version,
      summary,
      prompt,
      createdAt,
    }))
}

/**
 * Extract a complete updated HTML document from an AI response, if present.
 * Returns null when the response is purely conversational advice.
 */
export function extractUpdatedHtmlFromResponse(aiResponse: string): {
  html: string | null
  explanation: string
} {
  if (!aiResponse) return { html: null, explanation: "" }

  const htmlFenceRegex = /```(?:html)?\s*\n?([\s\S]*?)```/gi
  let match: RegExpExecArray | null
  let bestHtml: string | null = null

  while ((match = htmlFenceRegex.exec(aiResponse)) !== null) {
    const candidate = match[1].trim()
    if (/<html[\s>]/i.test(candidate) && /<\/html>/i.test(candidate)) {
      bestHtml = candidate
    }
  }

  if (bestHtml) {
    const explanation = aiResponse.replace(/```(?:html)?\s*\n?[\s\S]*?```/gi, "").trim()
    return { html: bestHtml, explanation }
  }

  const docMatch = aiResponse.match(/(<!DOCTYPE html[\s\S]*<\/html>|<html[\s\S]*<\/html>)/i)
  if (docMatch) {
    const rawHtml = docMatch[1].trim()
    const explanation = aiResponse.replace(docMatch[1], "").trim()
    return { html: rawHtml, explanation }
  }

  return { html: null, explanation: aiResponse.trim() }
}
