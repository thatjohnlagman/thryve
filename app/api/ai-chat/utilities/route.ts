// Code-aware AI Chat API specifically for utilities
import { GoogleGenerativeAI } from "@google/generative-ai"
import { NextRequest, NextResponse } from "next/server"
import { runWithRequestCustomKeys } from "@/lib/server-key-context"
import { guardTextInput, sanitizeString } from "@/lib/security"
import {
  getCandidateModels,
  getGeminiClient,
  getHealthyGeminiApiKeys,
  isQuotaOrAuthError,
  markKeyQuotaExceeded,
  markModelUnhealthy,
} from "@/lib/gemini"

// Use fast active model unless explicitly overridden via GEMINI_UTILITIES_MODEL
const UTILITIES_MODEL = process.env.GEMINI_UTILITIES_MODEL || undefined

// Sentinel to verify full code reception
const CODE_SENTINEL = "# END_OF_CODE" as const

function extractPythonBlocks(text: string): string[] {
  const blocks: string[] = []
  const regex = /```(?:python)?\s*\n([\s\S]*?)```/gi
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) !== null) {
    blocks.push(match[1].trim())
  }
  return blocks
}

function needsContinuation(code: string | null | undefined) {
  if (!code) return true
  if (!code.includes(CODE_SENTINEL)) return true
  return false
}

async function generateWithContinuation(preferredModel: string | undefined, prompt: string, existingCode?: string) {
  const modelsToTry = getCandidateModels(preferredModel)
  const configuredKeys = getHealthyGeminiApiKeys()
  const keysToTry = configuredKeys.length > 0 ? configuredKeys : process.env.VITEST ? ["test-key"] : []
  if (keysToTry.length === 0) {
    throw new Error("GEMINI_API_KEY is not configured")
  }

  const fullResponses: string[] = []
  let attempt = 0
  let assembledCode: string | undefined
  let currentPrompt = prompt
  let usedModel = modelsToTry[0] || "gemini-3.5-flash-lite"

  while (attempt < 3) {
    attempt++
    let response = ""
    let lastErr: any = null

    for (let keyIdx = 0; keyIdx < keysToTry.length && !response; keyIdx++) {
      const apiKey = keysToTry[keyIdx]
      const client = new GoogleGenerativeAI(apiKey)

      for (const modelName of modelsToTry) {
        try {
          const model = client.getGenerativeModel({
            model: modelName,
            generationConfig: {
              temperature: 0.65,
            },
          })
          const generatePromise = model.generateContent(currentPrompt)
          const result = process.env.VITEST
            ? await generatePromise
            : await Promise.race([
                generatePromise,
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error(`Utilities-AI model ${modelName} timed out`)), 20_000)
                ),
              ])
          response = result.response.text()
          if (response) {
            usedModel = modelName
            break
          }
        } catch (err: any) {
          lastErr = err
          if (isQuotaOrAuthError(err)) {
            markKeyQuotaExceeded(apiKey)
            console.warn(`[Utilities-AI] Key #${keyIdx + 1} hit quota/auth on ${modelName}; rotating key...`)
            break
          }
          markModelUnhealthy(modelName)
          console.warn(`[Utilities-AI] Attempt with model ${modelName} failed:`, err?.message || err)
        }
      }
    }

    if (!response) {
      throw lastErr || new Error("All Gemini models failed to respond")
    }

    fullResponses.push(response)

    // Try to extract latest python block (prefer the longest)
    const blocks = extractPythonBlocks(fullResponses.join("\n\n"))
    if (blocks.length) {
      assembledCode = blocks.sort((a, b) => b.length - a.length)[0]
    }

    // Stop immediately on conversational replies that did not emit any code block
    if (!blocks.length && !response.includes("```")) break

    if (!needsContinuation(assembledCode)) break

    // Build continuation prompt focusing on remaining code
    const partialTail = (assembledCode || "").slice(-1200)
    currentPrompt = `The previous response did not include the sentinel '${CODE_SENTINEL}'. Continue ONLY the remaining Python Streamlit dashboard code starting exactly where it left off. \nDo NOT repeat earlier lines already provided. \nOutput ONLY a single \n\n\`\`\`python\n...code...\n\`\`\` block that when concatenated to prior code forms the full program ending with '${CODE_SENTINEL}'. \nTail already have (DO NOT repeat):\n${partialTail}`
  }

  const combined = fullResponses.join("\n\n")
  return { raw: combined, assembledCode, usedModel }
}

export async function POST(request: NextRequest) {
  return runWithRequestCustomKeys(request.headers, async () => {
  try {
    const body = await request.json()
    const { action } = body
    let { message, conversationHistory, utilityContext } = body

    const isLegacyChatAction = action === "create-chat" || action === "send-message"
    if (action !== "deploy_version" && (!isLegacyChatAction || message !== undefined)) {
      const guarded = guardTextInput({
        value: message,
        fieldName: "message",
        maxLength: 5000,
        allowEmpty: isLegacyChatAction,
        rejectOverLimit: true,
      })
      if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: 400 })
      message = guarded.value
      body.message = message
    }

    if (utilityContext && typeof utilityContext === "object") {
      utilityContext = { ...utilityContext }
      for (const field of ["file_name", "file_size", "status"] as const) {
        if (typeof utilityContext[field] === "string") {
          utilityContext[field] = sanitizeString(utilityContext[field], { maxLength: 5000 })
        }
      }
    }

    if (Array.isArray(conversationHistory)) {
      conversationHistory = conversationHistory.map((historyMessage: any) => ({
        ...historyMessage,
        content: sanitizeString(historyMessage?.content, { maxLength: 5000 }),
      }))
    }

    console.log("[Utilities-AI] Processing code-aware request:", {
      action,
      message: message?.substring(0, 50) + "...",
      hasUtilityContext: !!utilityContext,
      utilityId: utilityContext?.id,
      fileName: utilityContext?.file_name
    })

    // Handle different actions (keeping backward compatibility)
    if (action === "create-chat" || action === "send-message") {
      // Legacy support - redirect to simple AI chat
      const response = await fetch(`${process.env.NEXT_PUBLIC_BASE_URL || ''}/api/ai-chat-simple`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      return new NextResponse(response.body, {
        status: response.status,
        headers: response.headers
      })
    }

    // Handle deploy_version action
    if (action === "deploy_version") {
      const { utility_id, version_id, versionData, utilityData } = body
      
      if (!utility_id || !version_id || !versionData || !utilityData) {
        return NextResponse.json({ 
          error: "Missing required data. Please ensure version and utility data are provided." 
        }, { status: 400 })
      }

      try {
        console.log("[Utilities-AI] Deploying version:", { utility_id, version_id })

        if (!versionData.generated_code) {
          return NextResponse.json({ error: "No code found for this version" }, { status: 400 })
        }

        // Deploy using the generate-dashboard API
        const deployResponse = await fetch(`${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'}/api/generate-dashboard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            utilityId: utility_id,
            fileName: utilityData.file_name,
            generatedCode: versionData.generated_code,
            isRedeployment: true,
            versionId: version_id
          })
        })

        const deployResult = await deployResponse.json()

        if (deployResult.success) {
          console.log("[Utilities-AI] Version deployment successful:", {
            version_id,
            dashboardUrl: deployResult.dashboardUrl
          })

          // Return success - let client handle database updates
          return NextResponse.json({
            success: true,
            dashboardUrl: deployResult.dashboardUrl,
            sandboxId: deployResult.sandboxId,
            message: `Version ${versionData.version_number} deployed successfully`
          })
        } else {
          console.error("[Utilities-AI] Deployment failed:", deployResult.error)
          return NextResponse.json({
            success: false,
            error: deployResult.error || "Deployment failed"
          }, { status: 500 })
        }
      } catch (error) {
        console.error("[Utilities-AI] Error in deploy_version:", error)
        return NextResponse.json({
          success: false,
          error: error instanceof Error ? error.message : "Unknown error"
        }, { status: 500 })
      }
    }

    // For code-aware functionality, we'll work with the data passed from the client
    // since client-side has proper authentication context
    let existingCode = typeof utilityContext?.generated_code === "string"
      ? sanitizeString(utilityContext.generated_code, { maxLength: 200_000 })
      : utilityContext?.generated_code || null
    
    console.log("[Utilities-AI] Using client-provided context:", {
      hasGeneratedCode: !!existingCode,
      codeLength: existingCode?.length || 0,
      codePreview: existingCode ? existingCode.substring(0, 100) + "..." : "No code"
    })

    // Build conversation context
    const conversationContext = conversationHistory
      ?.slice(-10) // Last 10 messages for context
      ?.map((msg: any) => `${msg.message_type === "user" ? "User" : "Assistant"}: ${msg.content}`)
      ?.join("\n") || ""

    const isHtmlCode = Boolean(existingCode && (/<html/i.test(existingCode) || /<!doctype/i.test(existingCode)))
    const existingFenceLang = isHtmlCode ? "html" : "python"

    // Create code-aware system prompt
    const systemPrompt = `You are Yve, an expert data analysis and dashboard assistant. You are helping users understand their uploaded datasets and customize their interactive dashboards.

CURRENT CONTEXT:
${utilityContext ? `
- Working with file: ${utilityContext.file_name}
- File size: ${utilityContext.file_size}
- Status: ${utilityContext.status}
- Charts generated: ${utilityContext.charts_count || 0}
- Has existing dashboard code: ${!!existingCode}
` : 'No specific utility context'}

${existingCode ? `
EXISTING DASHBOARD CODE (ANALYZE THIS FOR QUESTIONS OR REVISIONS):
\`\`\`${existingFenceLang}
${existingCode.slice(0, 60000)}
\`\`\`

This is the current dashboard code for the file "${utilityContext?.file_name}".
` : `
NO EXISTING CODE FOUND - This utility may not have generated dashboard code yet.
If the user asks for code modifications, explain that you need the dashboard to be generated first.
`}

CRITICAL INSTRUCTIONS:
- If the user is asking a QUESTION (e.g., whether you have context, what columns exist, what insights the data shows) and NOT asking to modify code: answer concisely and accurately in plain markdown WITHOUT outputting any code blocks.
- ONLY when the user explicitly asks to modify, add, change, or fix the dashboard code:
  1. Start your response with: "Your request has been revised! Here's the updated dashboard code:"
  2. Return the complete updated code inside ONE single fenced block ending with the sentinel line: ${CODE_SENTINEL}
  3. Never use ellipsis or omit sections.

Previous conversation:
${conversationContext}

Current user message: ${message}`

    const { raw, assembledCode, usedModel } = await generateWithContinuation(UTILITIES_MODEL, systemPrompt, existingCode)
    const response = raw

    console.log("[Utilities-AI] Generated response length:", response.length, {
      model: usedModel,
      hasAssembledCode: !!assembledCode,
      assembledCodeLength: assembledCode?.length,
      hasSentinel: assembledCode?.includes(CODE_SENTINEL),
    })

    // Check if this is a code revision response
    const isCodeRevision =
      /your request has been revised/i.test(response) ||
      response.includes("```python") ||
      response.includes("```html")

    // If code revision but sentinel missing, append a warning (client may optionally request continuation)
    let finalMessage = response
    if (isCodeRevision && response.includes("```") && (!assembledCode || !assembledCode.includes(CODE_SENTINEL))) {
      finalMessage += `\n\n(Note: The code may have been truncated before the sentinel ${CODE_SENTINEL}. You can ask: 'Continue the missing tail of the code ending with ${CODE_SENTINEL}' to retrieve the remainder.)`
    }

    // For code updates, we'll let the client handle database updates
    // since it has proper authentication context
    if (isCodeRevision) {
      console.log("[Utilities-AI] Code revision detected - client will handle database update")
    }

    return NextResponse.json({
      message: finalMessage,
      isCodeRevision,
      hasUpdatedCode: isCodeRevision,
      model: usedModel,
      sentinel: CODE_SENTINEL,
      complete: !needsContinuation(assembledCode),
    })

  } catch (error) {
    console.error("[Utilities-AI] Error:", error)
    return NextResponse.json(
      { error: "Failed to process your request. Please try again." },
      { status: 500 }
    )
  }
  })
}
