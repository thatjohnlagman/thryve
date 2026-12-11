import { type NextRequest, NextResponse } from "next/server"
import { generateWithFallback, searchWithGoogleGrounding } from "@/lib/gemini"
import { guardTextInput, sanitizeString } from "@/lib/security"
import { getTavilyApiKeys, searchTavilyWithRotation } from "@/lib/tavily"
import { getRequestCustomKeys, runWithRequestCustomKeys } from "@/lib/server-key-context"
import { normalizeDetailedResearch } from "@/lib/trend-research"

export const maxDuration = 60

export interface SourceDetail {
  url: string
  title: string
  publisher: string
  snippet?: string
}

interface ResearchResponse {
  detailed_research: ReturnType<typeof normalizeDetailedResearch>
  prototype_prompt: string
  sources: string[]
  sourceDetails?: SourceDetail[]
}

function derivePublisherFromUrl(url: string): string {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, "")
    if (hostname.includes("news.google.com")) return "Google News"
    if (hostname.includes("vertexaisearch.cloud.google.com")) return "Web Reference"
    const parts = hostname.split(".")
    const main = parts.length >= 2 ? parts[parts.length - 2] : hostname
    return main.charAt(0).toUpperCase() + main.slice(1)
  } catch {
    return "External Source"
  }
}

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim()
}

async function searchTavily(queries: string[]): Promise<{ text: string; sources: string[]; sourceDetails: SourceDetail[] }> {
  const { rawResultsPerQuery: results } = await searchTavilyWithRotation(queries, {
    searchDepth: "advanced",
    maxResults: 5,
  })
  const snippets: string[] = []
  const sources: string[] = []
  const sourceDetails: SourceDetail[] = []
  const seen = new Set<string>()

  for (const r of results) {
    for (const item of r?.results || []) {
      const url = (item.url || "").trim()
      if (url && /^https?:\/\//i.test(url) && !seen.has(url)) {
        seen.add(url)
        sources.push(url)
        const title = (item.title || "").trim()
        const content = (item.content || item.snippet || "").trim().slice(0, 500)
        sourceDetails.push({
          url,
          title: title || derivePublisherFromUrl(url),
          publisher: derivePublisherFromUrl(url),
          snippet: content.slice(0, 140),
        })
        snippets.push(`Source: ${title} (${url})\n${content}`)
      }
    }
  }

  return { text: snippets.join("\n\n").slice(0, 10000), sources, sourceDetails }
}

async function fetchFreeWebSources(title: string, category: string): Promise<SourceDetail[]> {
  if (process.env.VITEST) return []
  const query = `${title} ${category}`.trim()
  const details: SourceDetail[] = []
  const seen = new Set<string>()

  const addDetail = (item: SourceDetail) => {
    const cleanUrl = item.url.trim()
    if (/^https?:\/\//i.test(cleanUrl) && !seen.has(cleanUrl)) {
      seen.add(cleanUrl)
      details.push({ ...item, url: cleanUrl })
    }
  }

  try {
    const rssRes = await fetch(
      `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`,
      { signal: AbortSignal.timeout(5000) },
    )
    if (rssRes.ok) {
      const xml = await rssRes.text()
      const itemRegex = /<item>([\s\S]*?)<\/item>/gi
      let match: RegExpExecArray | null
      while ((match = itemRegex.exec(xml)) !== null && details.length < 4) {
        const block = match[1]
        const rawTitle = decodeXml(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "")
        const link = decodeXml(block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "")
        const sourceTag = decodeXml(block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || "")
        const sourceUrl = block.match(/<source[^>]*url=["']([^"']+)["']/i)?.[1] || ""
        const publisher = sourceTag || (sourceUrl ? derivePublisherFromUrl(sourceUrl) : "News Article")
        const cleanTitle = sourceTag
          ? rawTitle.replace(new RegExp(`\\s*-\\s*${sourceTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i"), "").trim()
          : rawTitle

        addDetail({
          url: link,
          title: cleanTitle || rawTitle || publisher,
          publisher,
        })
      }
    }
  } catch {
    // Ignore RSS network errors
  }

  if (details.length < 3) {
    try {
      const wikiRes = await fetch(
        `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(title)}&limit=4&namespace=0&format=json`,
        { signal: AbortSignal.timeout(4000) },
      )
      if (wikiRes.ok) {
        const data = await wikiRes.json()
        const titles: string[] = Array.isArray(data?.[1]) ? data[1] : []
        const descs: string[] = Array.isArray(data?.[2]) ? data[2] : []
        const urls: string[] = Array.isArray(data?.[3]) ? data[3] : []
        for (let i = 0; i < urls.length && details.length < 5; i++) {
          if (typeof urls[i] === "string") {
            addDetail({
              url: urls[i],
              title: titles[i] || title,
              publisher: "Wikipedia",
              snippet: descs[i] || "",
            })
          }
        }
      }
    } catch {
      // Ignore Wikipedia network errors
    }
  }

  return details.slice(0, 6)
}

export async function POST(request: NextRequest) {
  return runWithRequestCustomKeys(request.headers, async () => {
  try {
    const body = await request.json().catch(() => ({}))

    const GEMINI_API_KEY =
      process.env.GEMINI_API_KEY ||
      process.env.GEMINI_API_KEYS ||
      process.env.GEMINI_API_KEY_2 ||
      process.env.GEMINI_API_KEY_3 ||
      getRequestCustomKeys().gemini[0]
    const tavilyKeys = getTavilyApiKeys()

    if (!GEMINI_API_KEY) {
      return NextResponse.json({ error: "Missing GEMINI_API_KEY in .env.local" }, { status: 400 })
    }

    // 0. LIGHTWEIGHT SOURCES-ONLY HYDRATION (for older saved trends missing sources)
    if (body.mode === "sources") {
      const rawTitle = sanitizeString(body.title, { maxLength: 300 })
      const rawCategory = sanitizeString(body.category, { maxLength: 120 }) || "Technology"
      if (!rawTitle) {
        return NextResponse.json({ sources: [], sourceDetails: [] })
      }
      let hydratedDetails: SourceDetail[] = []
      if (tavilyKeys.length > 0) {
        const tavilyData = await searchTavily([`${rawTitle} ${rawCategory} market report analysis`])
        hydratedDetails = tavilyData.sourceDetails.slice(0, 6)
      }
      if (hydratedDetails.length === 0 && typeof searchWithGoogleGrounding === "function") {
        try {
          const grounding = await searchWithGoogleGrounding(
            `Find authoritative market research articles and reports for "${rawTitle}" (${rawCategory}).`,
          )
          const seen = new Set<string>()
          for (const s of grounding.sources || []) {
            const u = (s?.url || "").trim()
            if (/^https?:\/\//i.test(u) && !seen.has(u)) {
              seen.add(u)
              hydratedDetails.push({
                url: u,
                title: (s?.title || "").trim() || derivePublisherFromUrl(u),
                publisher: (s?.title || "").trim() && !s.title.includes(" ") ? s.title : derivePublisherFromUrl(u),
              })
            }
            if (hydratedDetails.length >= 6) break
          }
        } catch {}
      }
      if (hydratedDetails.length === 0) {
        hydratedDetails = await fetchFreeWebSources(rawTitle, rawCategory)
      }
      return NextResponse.json({
        sources: hydratedDetails.map((d) => d.url),
        sourceDetails: hydratedDetails,
      })
    }

    // 1. BOOTSTRAP SEEDS ONLY (Progressive trend generation)
    if ("bootstrap" in body && body.bootstrap && body.mode === "seeds") {
      let searchTopic = body.searchTopic
      if (typeof searchTopic === "string" && searchTopic.length > 0) {
        const guarded = guardTextInput({
          value: searchTopic,
          fieldName: "searchTopic",
          maxLength: 5000,
          allowEmpty: true,
          rejectOverLimit: true,
        })
        if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: 400 })
        searchTopic = guarded.value
      }
      const existingTrends = Array.isArray(body.existingTrends)
        ? body.existingTrends
            .map((trend: unknown) => sanitizeString(trend, { maxLength: 5000 }))
            .filter((trend: string) => trend.length > 0)
        : []
      const requestedCount = body.count || 3
      const isAutomatic = !searchTopic

      const queries = searchTopic
        ? [
            `${searchTopic} product innovation market trends user adoption 2025 OR 2026`,
            `${searchTopic} technology architecture competitive landscape case studies`,
          ]
        : [
            "AI agents SaaS autonomous workflows product innovation trends 2025 2026",
            "fintech digital platforms data analytics market opportunities user growth",
          ]

      console.log("[/api/research seeds] Searching Tavily for topic:", searchTopic || "General Technology")
      let searchContext = ""
      let seedSources: string[] = []
      if (tavilyKeys.length > 0) {
        const tavilyData = await searchTavily(queries)
        searchContext = tavilyData.text
        seedSources = tavilyData.sources.slice(0, 6)
      }

      const existingList =
        existingTrends.length > 0
          ? `\nAvoid duplicating these existing trends:\n${existingTrends.map((t: string, i: number) => `${i + 1}. ${t}`).join("\n")}`
          : ""

      const prompt = `Based on the latest market research, technology trends, and user demand:

${searchContext || "Focus on modern software products, AI agents, digital services, data analytics, and user adoption."}
${existingList}

Generate exactly ${requestedCount} innovative, actionable product/service opportunity trends for modern end users, founders, and product teams.
${searchTopic ? `Prioritize intersection with focus area: "${searchTopic}".` : ""}

Return ONLY a clean JSON object with this exact schema:
{
  "trends": [
    {
      "title": "string (crisp, professional headline)",
      "category": "string (e.g. AI Agents, Fintech, SaaS, Developer Tools, Analytics, HealthTech, ClimateTech)",
      "impact": "High" | "Medium" | "Low",
      "summary": "string (1-2 sentence executive summary of the opportunity)",
      "interpretation": "string (Strategic moat, user value proposition, and growth potential)"
    }
  ]
}`

      const rawJson = await generateWithFallback(prompt, undefined, {
        temperature: 0.4,
        responseMimeType: "application/json",
        preferredModel: "gemini-flash-lite-latest",
      })

      let seeds: any[] = []
      try {
        const parsed = JSON.parse(
          rawJson.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim()
        )
        seeds = parsed.trends || []
      } catch (err) {
        console.warn("[/api/research] Failed to parse seeds JSON:", err)
      }

      return NextResponse.json({
        seeds,
        generationType: isAutomatic ? "automatic" : "manual",
        ...(seedSources.length > 0 ? { sources: seedSources } : {}),
      })
    }

    // 2. DETAILED SINGLE-TREND ANALYSIS
    let { title, category } = body as { title?: string; category?: string }
    if (!title || !category) {
      return NextResponse.json({ error: "Missing 'title' or 'category'." }, { status: 400 })
    }

    const guardedTitle = guardTextInput({
      value: title,
      fieldName: "title",
      maxLength: 5000,
      rejectOverLimit: true,
    })
    if (!guardedTitle.ok) return NextResponse.json({ error: guardedTitle.error }, { status: 400 })
    title = guardedTitle.value

    const guardedCategory = guardTextInput({
      value: category,
      fieldName: "category",
      maxLength: 5000,
      rejectOverLimit: true,
    })
    if (!guardedCategory.ok) return NextResponse.json({ error: guardedCategory.error }, { status: 400 })
    category = guardedCategory.value

    console.log(`[/api/research detail] Deep research for: "${title}" (${category})`)
    const queries = [
      `${title} ${category} market analysis competitive landscape 2025 OR 2026`,
      `${title} implementation architecture technical requirements case study`,
      `${title} user behavior market size growth metrics`,
    ]

    let searchContext = ""
    let sources: string[] = []
    let sourceDetails: SourceDetail[] = []

    if (tavilyKeys.length > 0) {
      const tavilyData = await searchTavily(queries)
      searchContext = tavilyData.text
      sources = tavilyData.sources.slice(0, 6)
      sourceDetails = tavilyData.sourceDetails.slice(0, 6)

      // Broader single-query retry if the 3 specific queries returned no URLs
      if (sources.length === 0) {
        const fallbackTavily = await searchTavily([`${title} ${category}`])
        if (fallbackTavily.sources.length > 0) {
          searchContext = fallbackTavily.text
          sources = fallbackTavily.sources.slice(0, 6)
          sourceDetails = fallbackTavily.sourceDetails.slice(0, 6)
        }
      }
    }

    // Fallback to Gemini Google Search Grounding when Tavily is unavailable or returned no sources
    if (sources.length === 0 && typeof searchWithGoogleGrounding === "function") {
      try {
        const grounding = await searchWithGoogleGrounding(
          `Provide recent authoritative market research findings, adoption statistics, and verified web references for the trend "${title}" in the "${category}" space.`,
        )
        const seen = new Set<string>()
        for (const s of grounding.sources || []) {
          const u = (s?.url || "").trim()
          if (/^https?:\/\//i.test(u) && !seen.has(u)) {
            seen.add(u)
            sources.push(u)
            sourceDetails.push({
              url: u,
              title: (s?.title || "").trim() || derivePublisherFromUrl(u),
              publisher: derivePublisherFromUrl(u),
            })
          }
          if (sources.length >= 6) break
        }
        if (!searchContext && grounding.text) {
          searchContext = grounding.text.slice(0, 6000)
        }
      } catch (groundingErr) {
        console.warn("[/api/research detail] Google Search Grounding fallback failed:", groundingErr)
      }
    }

    // Final fallback to verified seed-phase sources if passed by the client
    if (sources.length === 0 && Array.isArray((body as any).seedSources)) {
      sources = (body as any).seedSources
        .filter((u: unknown): u is string => typeof u === "string" && /^https?:\/\//i.test(u.trim()))
        .map((u: string) => u.trim())
        .slice(0, 6)
      sourceDetails = sources.map((u) => ({ url: u, title: derivePublisherFromUrl(u), publisher: derivePublisherFromUrl(u) }))
    }

    // Zero-quota-limit free web source fallback (Google News RSS + Wikipedia) so generated trends always have clickable links
    if (sources.length === 0) {
      sourceDetails = await fetchFreeWebSources(title, category)
      sources = sourceDetails.map((d) => d.url)
    }

    const detailPrompt = `Conduct a comprehensive strategic and market analysis regarding this innovation trend:
Trend Title: ${title}
Category: ${category}

Research context & sources:
${searchContext || "Analyze based on modern product architecture, user demand, and market dynamics."}

Return ONLY a clean JSON object strictly conforming to this complete schema (fill every field with concise, concrete, specific insights — no placeholders):
{
  "detailed_research": {
    "market_need": "string (in-depth description of user pain points and market demand)",
    "key_metrics": ["string", "string", "string"],
    "competitive_advantage": "string (key differentiators and competitive moat)",
    "regulatory_considerations": "string (compliance, privacy, data governance, and security standards)",
    "implementation_complexity": "High" | "Medium" | "Low",
    "target_demographics": ["string", "string", "string"],
    "keyInsights": {
      "summary": "string (2-3 sentence researched market insight)",
      "interpretation": "string (2-3 sentence strategic business and product implication)"
    },
    "businessImpact": {
      "customerSatisfactionIncrease": "string (specific UX, speed, or user retention impact)",
      "revenueGrowthPotential": "string (concrete monetization, conversion, or expansion uplift)",
      "marketCoverageExpansion": "string (new customer segments or workflows unlocked)"
    },
    "businessModel": {
      "revenueModel": "string (pricing tiers, SaaS/usage/enterprise monetization model)",
      "keyCustomers": ["string", "string", "string"],
      "valuePropositions": ["string", "string", "string"],
      "keyPartnerships": ["string", "string", "string"],
      "strategicAlignment": "string (how product teams capture durable market advantage)",
      "risks": ["string", "string", "string"],
      "riskMitigation": ["string", "string", "string"]
    },
    "marketValidation": {
      "targetMarketSize": "string (TAM/SAM or market size data)",
      "adoptionRate": "string (current buyer and user adoption pace)",
      "revenueOpportunity": "string (commercial opportunity & willingness to pay)"
    },
    "competitiveAnalysis": {
      "currentState": "string (how incumbents solve this today and their gaps)",
      "competitivePosition": "string (clear strategic differentiation & moat)",
      "marketWindow": "string (timing & ecosystem tailwinds)",
      "competitors": ["string", "string", "string"]
    },
    "implementationDetails": {
      "technicalRequirements": "string (architecture, APIs, data pipelines, AI components)",
      "developmentTime": "string (MVP and production timeline)",
      "investmentNeeded": "string (team scope & infrastructure investment)",
      "riskFactors": ["string", "string", "string"]
    },
    "successMetrics": {
      "targetKPIs": ["string", "string", "string"],
      "pilotStrategy": "string (recommended phased beta/rollout plan)",
      "roiTimeline": "string (expected payback period)"
    },
    "supportingEvidence": {
      "caseStudies": ["string", "string"],
      "localContext": "string (global & regional market readiness context)",
      "regulatory": "string (compliance, privacy, and security considerations)"
    }
  },
  "prototype_prompt": "string (A detailed specification prompt for building a modern web/mobile prototype application that addresses this trend)"
}`

    const rawDetail = await generateWithFallback(detailPrompt, undefined, {
      temperature: 0.3,
      responseMimeType: "application/json",
      preferredModel: "gemini-flash-lite-latest",
    })

    let parsedDetail: any = {}
    try {
      parsedDetail = JSON.parse(
        rawDetail.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim()
      )
    } catch (err) {
      console.warn("[/api/research] Detail parse error:", err)
    }

    const baseDetail = parsedDetail.detailed_research || {
      market_need: "Expanding demand for automated, intelligent digital solutions.",
      key_metrics: ["Expected 30% YoY adoption", "40% efficiency improvement"],
      competitive_advantage: "High user engagement, intuitive UX, and proprietary data workflows.",
      regulatory_considerations: "Compliant with international data privacy and security standards.",
      implementation_complexity: "Medium",
      target_demographics: ["End users & professionals", "Growing business teams"],
    }

    const resp: ResearchResponse = {
      detailed_research: normalizeDetailedResearch(baseDetail, { title, category }),
      prototype_prompt:
        parsedDetail.prototype_prompt ||
        `Design a modern, intuitive, responsive user interface for ${title} with real-time interactivity, analytics dashboards, and frictionless workflows.`,
      sources,
      ...(sourceDetails.length > 0 ? { sourceDetails } : {}),
    }

    return NextResponse.json(resp)
  } catch (err: any) {
    console.error("[/api/research] Error:", err)
    return NextResponse.json({ error: err?.message || "Research generation failed" }, { status: 500 })
  }
  })
}
