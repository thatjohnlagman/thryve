import { type NextRequest, NextResponse } from "next/server"
import { runWithRequestCustomKeys } from "@/lib/server-key-context"
import { generateWithFallback } from "@/lib/gemini"
import {
  extractUpdatedHtmlFromResponse,
  getSupabaseAdmin,
  loadPrototypeHistory,
  loadPrototypeRecord,
  savePrototypeHistory,
  summarizeRevisions,
  summarizeThreads,
  updatePrototypeCode,
  type PrototypeChatMessage,
  type PrototypeChatThread,
  type PrototypeHistoryState,
  type PrototypeRecord,
} from "@/lib/prototype-revisions"
import { getClientIp, guardTextInput, rateLimit, sanitizeAndDetect } from "@/lib/security"

export const maxDuration = 60

interface V0ChatRequest {
  action:
    | "getHistory"
    | "sendMessage"
    | "createProject"
    | "updateProject"
    | "revertVersion"
    | "clearChat"
    | "loadThread"
    | "deleteThread"
  chatId?: string
  prototypeId?: string
  revisionId?: string
  threadId?: string
  message?: string
  projectFiles?: { [key: string]: string }
  projectName?: string
  /** When true, asks the model to continue a previous edit that was cut off at the output limit. */
  continueEdit?: boolean
  /** Tail of the previously truncated assistant output, used to resume a continued edit. */
  previousPartial?: string
}

function emptyHistoryState(): PrototypeHistoryState {
  return { messages: [], threads: [], activeThreadId: null, revisions: [], currentRevisionId: null }
}

function getOrCreateActiveThread(
  history: PrototypeHistoryState,
  requestedThreadId: string | undefined,
  fallbackTitle: string,
  now: string,
): PrototypeChatThread {
  const targetId = requestedThreadId || history.activeThreadId
  let thread = targetId ? history.threads.find((t) => t.id === targetId) : undefined
  if (!thread) {
    const id = targetId || `thread-${Date.now()}`
    thread = {
      id,
      title: fallbackTitle,
      lastMessage: "",
      updatedAt: now,
      messageCount: 0,
      messages: [],
    }
    history.threads.unshift(thread)
  }
  history.activeThreadId = thread.id
  return thread
}

function buildWelcomeMessage(prototype: PrototypeRecord | null, now: string): PrototypeChatMessage {
  if (!prototype) {
    return {
      id: "welcome-msg",
      content:
        "Hello! I am Yve, your Agentic AI Product and Prototyping Architect. How would you like to refine, test, or expand this prototype?",
      role: "assistant",
      createdAt: now,
    }
  }

  const codeNote = prototype.prototype_code
    ? "I have the live HTML/UI code and original brief loaded."
    : "I have the prototype details loaded."

  return {
    id: `welcome-${prototype.id}`,
    content: `Hi! I'm **Yve** and I have full context on **${prototype.title}** (${prototype.category || "Prototype"}). ${codeNote}\n\nAsk me anything about how it works, or tell me what UI, copy, layout, or interactive features you'd like to modify — every update is saved as a version you can revert to anytime.`,
    role: "assistant",
    createdAt: now,
  }
}

function buildPrototypeSystemInstruction(prototype: PrototypeRecord | null): string {
  if (!prototype) {
    return `You are Yve, an elite agentic AI product architect and UI/UX engineering mentor for Thryve. You are collaborating with a product creator or developer on interactive application prototypes and user flows.
Provide clear, constructive, and actionable advice on user journeys, frontend components, state management, UI polish, micro-interactions, or feature expansions. Keep responses concise, inspiring, and technically precise.`
  }

  const currentCode = prototype.prototype_code
    ? prototype.prototype_code.slice(0, 120_000)
    : "(No generated HTML code stored yet.)"

  return `You are Yve, an elite agentic AI product architect and principal UI/UX frontend engineer for Thryve.
You are actively inspecting and editing the following live interactive prototype:

- Prototype ID: ${prototype.id}
- Title: ${prototype.title}
- Category: ${prototype.category || "Fintech"}
- Description: ${prototype.description || "N/A"}
- Original Generation Prompt: ${prototype.prompt || "N/A"}

CURRENT LIVE PROTOTYPE CODE (HTML + Tailwind + JS):
\`\`\`html
${currentCode}
\`\`\`

BEHAVIOR RULES:
1. If the user asks a QUESTION, asks whether you have context, or asks for feedback/explanation WITHOUT requesting a code or visual modification:
   - Answer concisely and accurately using real details from the prototype code and brief above.
   - Do NOT emit the HTML code unless explicitly asked to modify or show code.
2. If the user asks to MODIFY, ADD, REMOVE, FIX, REDESIGN, STYLIZE, or UPDATE anything in the prototype:
   - First write a brief 1-3 sentence explanation of the exact changes made.
   - Then output the COMPLETE, self-contained, production-ready updated HTML document inside ONE \`\`\`html ... \`\`\` fenced block starting with \`<!DOCTYPE html>\` and ending with \`</html>\`.
   - NEVER use placeholders like "<!-- rest of code -->" or omit existing working sections, scripts, Tailwind CDN, Lucide CDN, or \`lucide.createIcons();\` initialization.
   - MOBILE-FIRST & ICON SAFETY: Keep \`overflow-x-hidden\` on \`<body>\`, never use fixed \`h-16\`/\`h-20\` on \`<header>\` (use \`min-h-14 h-auto py-2.5 px-3 sm:px-6\` with \`truncate min-w-0\` title and \`hidden sm:inline-flex\` for secondary header pills), add \`shrink-0\` to every SVG, Lucide icon, status dot, and circular/square icon container, use \`flex-wrap\` or \`flex-col sm:flex-row\` on toolbars/chip rows/section headers, wrap tables in \`overflow-x-auto\`, ensure every \`onclick\` handler (including mobile menu drawer toggles) is defined, and call \`if (window.lucide) lucide.createIcons();\` on load and after dynamic DOM updates.`
}

function buildGeminiContents(historyMessages: PrototypeChatMessage[], currentPrompt: string) {
  const recent = historyMessages
    .filter((m) => !m.id.startsWith("welcome-"))
    .slice(-10)
    .map((m) => ({
      role: m.role === "user" ? ("user" as const) : ("model" as const),
      // Strip giant HTML blocks from prior chat turns so context stays focused on the latest live code in systemInstruction
      parts: [{ text: m.content.replace(/```html[\s\S]*?```/gi, "[Previous code revision applied]").trim() || m.content }],
    }))

  return [...recent, { role: "user" as const, parts: [{ text: currentPrompt }] }]
}

export async function POST(request: NextRequest) {
  return runWithRequestCustomKeys(request.headers, async () => {
  try {
    let rawBody: V0ChatRequest
    try {
      rawBody = await request.json()
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
    }

    // Basic action allowlist
    if (!rawBody?.action) {
      return NextResponse.json({ error: "action is required" }, { status: 400 })
    }

    const action: V0ChatRequest["action"] = rawBody.action
    const clientIp = getClientIp(request)
    const rlKey = `v0-chat:${clientIp}:${action}`
    const rl = rateLimit(rlKey, { windowMs: 60_000, max: action === "sendMessage" ? 30 : 10 })
    if (rl.limited) {
      return NextResponse.json({ error: "Rate limit exceeded", retryInMs: rl.resetIn }, { status: 429 })
    }

    // Reject over-limit messages before sanitization truncates them.
    if (["sendMessage", "createProject", "updateProject"].includes(action)) {
      const lengthGuard = guardTextInput({
        value: rawBody.message,
        fieldName: "message",
        maxLength: 5000,
        allowEmpty: true,
        detectInjection: false,
        rejectOverLimit: true,
      })
      if (!lengthGuard.ok) return NextResponse.json({ error: lengthGuard.error }, { status: 400 })
    }

    // Sanitize & detect injection on string fields
    const { data: body, issues } = sanitizeAndDetect(rawBody as any, [
      "message",
      "projectName",
      "prototypeId",
      "revisionId",
      "threadId",
    ])
    if (Object.values(issues).some((list) => list.some((i) => i.startsWith("injection:")))) {
      return NextResponse.json({ error: "Potential prompt injection detected", issues }, { status: 400 })
    }

    const { chatId, message, projectFiles, projectName, prototypeId, revisionId, threadId } = body

    // Guard message text for actions that require it
    if (["sendMessage", "createProject", "updateProject"].includes(action)) {
      const guarded = guardTextInput({ value: message, fieldName: "message", maxLength: 5000 })
      if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: 400 })
      body.message = guarded.value
    }

    const now = new Date().toISOString()
    const supabase = getSupabaseAdmin()
    const targetId = prototypeId || chatId
    const prototype = supabase && targetId ? await loadPrototypeRecord(supabase, targetId) : null

    if (action === "getHistory") {
      let history: PrototypeHistoryState = emptyHistoryState()
      if (supabase && prototype) {
        history = await loadPrototypeHistory(supabase, prototype)
      }

      const activeThread =
        (threadId ? history.threads.find((t) => t.id === threadId) : null) ||
        history.threads.find((t) => t.id === history.activeThreadId) ||
        history.threads[0] ||
        null

      const messages =
        activeThread && activeThread.messages.length > 0
          ? activeThread.messages
          : history.messages.length > 0
            ? history.messages
            : [buildWelcomeMessage(prototype, now)]

      return NextResponse.json({
        success: true,
        messages,
        threads: summarizeThreads(history.threads),
        activeThreadId: activeThread?.id || history.activeThreadId,
        revisions: summarizeRevisions(history.revisions),
        currentRevisionId: history.currentRevisionId,
        hasCodeContext: Boolean(prototype?.prototype_code),
        chat: {
          id: prototype?.id || chatId || "chat-session",
          title: prototype?.title || "Prototype Refinement",
          demoUrl: prototype?.v0_url || (prototype ? `/api/prototypes/preview/${prototype.id}` : undefined),
        },
      })
    }

    if (action === "clearChat") {
      let newThreadId = `thread-${Date.now()}`
      let threadsSummary: any[] = []
      if (supabase && prototype) {
        const history = await loadPrototypeHistory(supabase, prototype)
        history.activeThreadId = newThreadId
        history.messages = []
        await savePrototypeHistory(supabase, prototype.id, history)
        threadsSummary = summarizeThreads(history.threads)
      }
      return NextResponse.json({
        success: true,
        activeThreadId: newThreadId,
        threads: threadsSummary,
        messages: [buildWelcomeMessage(prototype, now)],
      })
    }

    if (action === "loadThread") {
      if (!threadId) {
        return NextResponse.json({ error: "threadId is required" }, { status: 400 })
      }
      if (!supabase || !prototype) {
        return NextResponse.json({ error: "Prototype not found" }, { status: 404 })
      }
      const history = await loadPrototypeHistory(supabase, prototype)
      const target = history.threads.find((t) => t.id === threadId)
      if (!target) {
        return NextResponse.json({ error: "Thread not found" }, { status: 404 })
      }
      history.activeThreadId = target.id
      history.messages = target.messages
      await savePrototypeHistory(supabase, prototype.id, history)

      return NextResponse.json({
        success: true,
        activeThreadId: target.id,
        threads: summarizeThreads(history.threads),
        messages: target.messages.length > 0 ? target.messages : [buildWelcomeMessage(prototype, now)],
      })
    }

    if (action === "deleteThread") {
      if (!threadId) {
        return NextResponse.json({ error: "threadId is required" }, { status: 400 })
      }
      if (!supabase || !prototype) {
        return NextResponse.json({ error: "Prototype not found" }, { status: 404 })
      }
      const history = await loadPrototypeHistory(supabase, prototype)
      history.threads = history.threads.filter((t) => t.id !== threadId)
      const nextThread = history.threads[0] || null
      history.activeThreadId = nextThread?.id || null
      history.messages = nextThread?.messages || []
      await savePrototypeHistory(supabase, prototype.id, history)

      return NextResponse.json({
        success: true,
        activeThreadId: history.activeThreadId,
        threads: summarizeThreads(history.threads),
        messages: history.messages.length > 0 ? history.messages : [buildWelcomeMessage(prototype, now)],
      })
    }

    if (action === "revertVersion") {
      if (!revisionId) {
        return NextResponse.json({ error: "revisionId is required" }, { status: 400 })
      }
      if (!supabase || !prototype) {
        return NextResponse.json({ error: "Prototype not found" }, { status: 404 })
      }

      const history = await loadPrototypeHistory(supabase, prototype)
      const targetRevision = history.revisions.find((r) => r.id === revisionId)
      if (!targetRevision) {
        return NextResponse.json({ error: "Revision not found" }, { status: 404 })
      }

      const { previewUrl, error: updateError } = await updatePrototypeCode(
        supabase,
        prototype.id,
        targetRevision.code,
      )
      if (updateError) {
        return NextResponse.json({ error: `Failed to revert prototype: ${updateError}` }, { status: 500 })
      }

      const revertMsg: PrototypeChatMessage = {
        id: `msg-revert-${Date.now()}`,
        content: `Reverted **${prototype.title}** back to **v${targetRevision.version}** (${targetRevision.summary}).`,
        role: "assistant",
        createdAt: now,
        demoUrl: previewUrl,
        revisionId: targetRevision.id,
        version: targetRevision.version,
        codeUpdated: true,
      }

      history.currentRevisionId = targetRevision.id
      const activeThread = getOrCreateActiveThread(history, threadId, prototype.title, now)
      activeThread.messages.push(revertMsg)
      activeThread.lastMessage = revertMsg.content.slice(0, 120)
      activeThread.updatedAt = now
      activeThread.messageCount = activeThread.messages.length
      history.messages = activeThread.messages
      await savePrototypeHistory(supabase, prototype.id, history)

      return NextResponse.json({
        success: true,
        prototypeCodeUpdated: true,
        newDemoUrl: previewUrl,
        threads: summarizeThreads(history.threads),
        activeThreadId: history.activeThreadId,
        revisions: summarizeRevisions(history.revisions),
        currentRevisionId: history.currentRevisionId,
        message: revertMsg,
        messages: activeThread.messages,
        chat: {
          id: prototype.id,
          title: prototype.title,
          demoUrl: previewUrl,
        },
      })
    }

    if (action === "sendMessage" || action === "updateProject") {
      const prompt = body.message || message || ""
      console.log(`[Ask-Yve] Processing message (${prototype ? `prototype=${prototype.id}` : "general"}): "${prompt.substring(0, 80)}..."`)

      let history: PrototypeHistoryState = emptyHistoryState()
      if (supabase && prototype) {
        history = await loadPrototypeHistory(supabase, prototype)
      }

      const activeThreadMessages =
        (threadId ? history.threads.find((t) => t.id === threadId)?.messages : undefined) ??
        history.threads.find((t) => t.id === history.activeThreadId)?.messages ??
        history.messages

      const systemInstruction = buildPrototypeSystemInstruction(prototype)
      const contents = buildGeminiContents(activeThreadMessages, prompt)

      /** Generates the assistant edit, surfacing whether it was cut by MAX_TOKENS. */
      const generateEdit = async (
        extraContents: typeof contents,
      ): Promise<{ text: string; truncated: boolean }> => {
        const signal: { truncated: boolean } = { truncated: false }
        const text = await generateWithFallback(extraContents, systemInstruction, {
          temperature: 0.5,
          maxOutputTokens: 16384,
          timeoutMs: 32_000,
          totalTimeoutMs: 56_000,
          truncationSignal: signal,
        })
        return { text, truncated: signal.truncated }
      }

      const continuationPrompt = (partial: string) =>
        `The previous answer was cut off at the output token limit. Continue exactly where it left off.\n` +
        `Output ONLY the missing remainder of the HTML document (no preamble, no repeated code),\n` +
        `ending cleanly with </html>\`\`\`. Do not repeat anything already sent.\n\n` +
        `Previous partial output (tail):\n${partial.slice(-2500)}`

      let aiResponse = ""
      let truncated = false
      let continuationAttempts = 0

      if (body.continueEdit && typeof body.previousPartial === "string") {
        // Resume a previously cut-off edit from its last known tail.
        aiResponse = body.previousPartial
        truncated = true
      } else {
        const first = await generateEdit(contents)
        aiResponse = first.text
        truncated = first.truncated
      }

      // Bounded continuation: if the model hit MAX_TOKENS mid-edit, ask it to emit
      // only the missing tail so large rewrites complete instead of being cut off.
      while (truncated && continuationAttempts++ < 2) {
        const more = await generateEdit([
          ...contents,
          { role: "user" as const, parts: [{ text: continuationPrompt(aiResponse) }] },
        ])
        aiResponse += `\n${more.text}`
        truncated = more.truncated
      }

      const userMsg: PrototypeChatMessage = {
        id: `user-${Date.now()}`,
        content: prompt,
        role: "user",
        createdAt: now,
      }

      let botMsg: PrototypeChatMessage = {
        id: `msg-${Date.now() + 1}`,
        content: truncated
          ? `⚠️ Edit was cut off at the output limit (partial shown below). The prototype was **not** saved. Click **Continue edit** to finish the remaining code.\n\n---\n\n${aiResponse}`
          : aiResponse,
        role: "assistant",
        createdAt: new Date().toISOString(),
        ...(truncated ? { truncated: true } : {}),
      }

      let newDemoUrl: string | undefined
      let prototypeCodeUpdated = false

      if (supabase && prototype) {
        const { html: updatedHtml, explanation } = extractUpdatedHtmlFromResponse(aiResponse)

        if (updatedHtml) {
          const { previewUrl, error: updateError } = await updatePrototypeCode(
            supabase,
            prototype.id,
            updatedHtml,
          )

          if (!updateError) {
            const nextVersion =
              history.revisions.reduce((max, rev) => Math.max(max, rev.version), 0) + 1
            const revId = `rev-${nextVersion}-${Date.now()}`
            const summary = prompt.length > 72 ? `${prompt.slice(0, 69)}...` : prompt

            history.revisions.push({
              id: revId,
              version: nextVersion,
              summary,
              prompt,
              createdAt: new Date().toISOString(),
              code: updatedHtml,
            })
            history.currentRevisionId = revId
            newDemoUrl = previewUrl
            prototypeCodeUpdated = true

            const cleanSummary =
              explanation || `Updated **${prototype.title}** and saved as **v${nextVersion}**.`
            botMsg = {
              id: `msg-${Date.now() + 1}`,
              content: `${cleanSummary}\n\n\`\`\`html\n${updatedHtml}\n\`\`\``,
              role: "assistant",
              createdAt: new Date().toISOString(),
              demoUrl: previewUrl,
              revisionId: revId,
              version: nextVersion,
              codeUpdated: true,
            }
          }
        }

        const targetThread = getOrCreateActiveThread(
          history,
          threadId,
          prompt.length > 55 ? `${prompt.slice(0, 52)}...` : prompt,
          now,
        )
        if (targetThread.messages.length === 0) {
          targetThread.title = prompt.length > 55 ? `${prompt.slice(0, 52)}...` : prompt
        }
        targetThread.messages.push(userMsg, botMsg)
        targetThread.lastMessage = botMsg.content.replace(/```[\s\S]*?```/g, "[Code Update]").slice(0, 120)
        targetThread.updatedAt = botMsg.createdAt
        targetThread.messageCount = targetThread.messages.length
        history.messages = targetThread.messages
        await savePrototypeHistory(supabase, prototype.id, history)
      }

      return NextResponse.json({
        success: true,
        prototypeCodeUpdated,
        newDemoUrl,
        truncated,
        threads: summarizeThreads(history.threads),
        activeThreadId: history.activeThreadId,
        revisions: summarizeRevisions(history.revisions),
        currentRevisionId: history.currentRevisionId,
        message: botMsg,
        chat: {
          id: prototype?.id || chatId || `chat-${Date.now()}`,
          title: prototype?.title || "Prototype Refinement",
          demoUrl: newDemoUrl || prototype?.v0_url,
        },
      })
    }

    if (action === "createProject") {
      return NextResponse.json({
        success: true,
        chatId: prototype?.id || chatId || `proj-${Date.now()}`,
        message: {
          id: `msg-${Date.now()}`,
          content: `Prototype context connected (${projectName || prototype?.title || "Prototype"}). Ask a question or describe changes to update the live prototype.`,
          role: "assistant",
          createdAt: now,
        },
      })
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 })
  } catch (error: any) {
    console.error("[Ask-Yve] Error:", error)
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 }
    )
  }
  })
}
