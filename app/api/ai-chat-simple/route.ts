import { generateWithFallback } from "@/lib/gemini"
import { getRequestCustomKeys, runWithRequestCustomKeys } from "@/lib/server-key-context"
import { guardTextInput, sanitizeString } from "@/lib/security"

export const maxDuration = 30

export async function POST(request: Request) {
  return runWithRequestCustomKeys(request.headers, async () => {
  try {
    console.log("[AI-Chat-Simple] API called")
    const body = await request.json()
    console.log("[AI-Chat-Simple] Request body:", body)

    const { message, context_type, context_info, conversation_history } = body

    const hasGeminiKey = Boolean(
      process.env.GEMINI_API_KEY ||
        process.env.GEMINI_API_KEYS ||
        process.env.GEMINI_API_KEY_2 ||
        process.env.GEMINI_API_KEY_3 ||
        getRequestCustomKeys().gemini.length > 0,
    )
    if (!hasGeminiKey) {
      console.error("[AI-Chat-Simple] No GEMINI_API_KEY configured")
      return Response.json({ error: "AI service not configured" }, { status: 500 })
    }

    const guardedMessage = guardTextInput({
      value: message,
      fieldName: "message",
      maxLength: 5000,
      rejectOverLimit: true,
    })
    if (!guardedMessage.ok) {
      return Response.json({ error: guardedMessage.error }, { status: 400 })
    }
    const safeMessage = guardedMessage.value
    const safeConversationHistory = Array.isArray(conversation_history)
      ? conversation_history.map((historyMessage: any) => ({
          ...historyMessage,
          content: sanitizeString(historyMessage?.content, { maxLength: 5000 }),
        }))
      : []
    const safeContextInfo =
      context_info && typeof context_info === "object" ? { ...context_info } : context_info

    if (safeContextInfo) {
      for (const field of ["title", "category", "summary", "interpretation", "impact"] as const) {
        if (typeof safeContextInfo[field] === "string") {
          safeContextInfo[field] = sanitizeString(safeContextInfo[field], { maxLength: 5000 })
        }
      }
    }

    console.log("[AI-Chat-Simple] Generating AI response...")

    let systemPrompt = `You are Yve, Thryve's Agentic AI Copilot. Your primary role is to provide expert analysis, strategic roadmaps, prototyping advice, and actionable product intelligence for modern creators, product teams, and end users.

**Core Directives:**
- Act as an elite product architect, UX designer, and technical strategist for Thryve.
- Guide users on transforming market opportunities and trends into concrete products.
- Provide data-driven analysis, architecture patterns, and UI/UX recommendations.
- Focus on practical, high-velocity implementation and user delight.

**Your personality:**
- Sharp, inspiring, and collaborative
- Data-driven and analytically rigorous
- Solution-oriented with an eye for exceptional UX

**Guidelines:**
- Keep responses concise, structured, and actionable
- Use clear markdown with bullet points and code snippets when helpful
- Prioritize real-world business value and intuitive user experiences`

    if (context_type === "trend" && safeContextInfo) {
      systemPrompt += `

**ACTIVE CONTEXT: TREND DISCUSSION**
You are specifically discussing the "${safeContextInfo.title}" trend in ${safeContextInfo.category}.

Key details:
- Summary: ${safeContextInfo.summary}
- Interpretation: ${safeContextInfo.interpretation}
- Impact Level: ${safeContextInfo.impact}

**Instruction:** You are specifically discussing this trend. Integrate the provided details into your responses to give specific, actionable insights on how to build, launch, or capitalize on this opportunity.`
    } else if (context_type === "utility" && safeContextInfo) {
      systemPrompt += `

**ACTIVE CONTEXT: UTILITY DISCUSSION**
The current discussion is about the "${safeContextInfo.title}" utility. Use this context to provide relevant insights on its functionality and applications.`
    } else if (context_type === "prototype" && safeContextInfo) {
      systemPrompt += `

**ACTIVE CONTEXT: PROTOTYPE DISCUSSION**
The current discussion is about the "${safeContextInfo.title}" prototype. Use this context to provide relevant insights on its development and use.`
    }

    const contents = []

    // Add system prompt as first message
    contents.push({
      role: "user",
      parts: [{ text: systemPrompt }],
    })

    // Add conversation history
    for (const historyMessage of safeConversationHistory) {
      contents.push({
        role: historyMessage.message_type === "user" ? "user" : "model",
        parts: [{ text: historyMessage.content }],
      })
    }

    // Add current user message
    contents.push({
      role: "user",
      parts: [{ text: safeMessage }],
    })

    const text = await generateWithFallback(contents, undefined, {
      temperature: 0.7,
      topP: 0.9,
      maxOutputTokens: 2048,
    })

    console.log("[AI-Chat-Simple] AI response generated successfully")

    return Response.json({
      response: text,
      success: true,
    })
  } catch (error) {
    console.error("[AI-Chat-Simple] API Error:", error)
    return Response.json({ error: "Internal server error" }, { status: 500 })
  }
  })
}
