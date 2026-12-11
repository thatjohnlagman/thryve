// News aggregation powered by Tavily Search + Gemini Intelligence
import { NextResponse } from "next/server"
import { headers } from "next/headers"
import { generateWithFallback } from "@/lib/gemini"
import { getTavilyApiKeys, searchTavilyWithRotation } from "@/lib/tavily"
import { getRequestCustomKeys, runWithRequestCustomKeys } from "@/lib/server-key-context"

export const dynamic = "force-dynamic"
export const revalidate = 0
export const maxDuration = 45

interface NewsItem {
  title: string
  summary: string
  source: string
  url: string
  imageUrl: string
  publishedAt: string
}

function extractDateFromUrl(url: string): string {
  const match = url.match(/(?:\/|[-_])(202[0-9])[/-](0[1-9]|1[0-2])[/-](0[1-9]|[12][0-9]|3[01])(?:\/|[-_.]|$)/)
  if (!match) return ""
  return `${match[1]}-${match[2]}-${match[3]}`
}

function extractDateFromText(text: string): string {
  if (!text) return ""
  const isoMatch = text.match(/\b(202[0-9])-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])\b/)
  if (isoMatch) return isoMatch[0]
  const namedMatch = text.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+([0-3]?\d),\s+(202[0-9])\b/i,
  )
  if (namedMatch) {
    const parsed = new Date(`${namedMatch[1]} ${namedMatch[2]}, ${namedMatch[3]}`)
    if (!isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10)
    }
  }
  return ""
}

function normalizePublishedAt(modelDate: string | undefined, verifiedSourceDate?: string): string {
  const verified = (verifiedSourceDate || "").trim()
  const candidate = (modelDate || "").trim()

  if (verified && !/^\d{4}$/.test(verified)) {
    return verified
  }
  if (!candidate) return "Recently"
  // Never allow bare years like "2026" (which JS Date parses as Jan 1, 2026) or hallucinated Jan 1 dates
  if (/^\d{4}$/.test(candidate)) return "Recently"
  if (/^\d{4}-01-01(?:T.*)?$/i.test(candidate) || /^jan\.?\s*0?1,?\s*\d{4}$/i.test(candidate)) {
    return "Recently"
  }
  return candidate
}

function readSafeRequestHeaders(): Headers | undefined {
  try {
    return headers()
  } catch {
    return undefined
  }
}

export async function GET() {
  return runWithRequestCustomKeys(readSafeRequestHeaders(), async () => {
  try {
    const tavilyKeys = getTavilyApiKeys()
    const GEMINI_API_KEY =
      process.env.GEMINI_API_KEY ||
      process.env.GEMINI_API_KEYS ||
      process.env.GEMINI_API_KEY_2 ||
      process.env.GEMINI_API_KEY_3 ||
      getRequestCustomKeys().gemini[0]

    if (tavilyKeys.length === 0 || !GEMINI_API_KEY) {
      return NextResponse.json({
        items: [],
        error: "Missing TAVILY_API_KEY or GEMINI_API_KEY in .env.local",
      })
    }

    const queries = [
      "AI agents autonomous workflows product innovation technology 2025 OR 2026",
      "fintech digital banking open finance payments innovation 2025 OR 2026",
      "generative AI data analytics SaaS product development news",
      "site:business.inquirer.net technology fintech business Philippines 2025 OR 2026",
      "site:bworldonline.com technology finance innovation Philippines",
    ]

    console.log("[/api/news] Querying live news with Tavily Search API...")
    const tavilyResults = await conductTavilySearch(queries, {
      perQueryMaxResults: 4,
      totalCharsLimit: 14000,
    })

    console.log("[/api/news] Tavily returned authentic sources:", tavilyResults.sources.length)

    if (tavilyResults.sources.length === 0) {
      return NextResponse.json({
        items: [],
        error: "No news sources found via search",
      })
    }

    const formatPrompt = `You are a product and market intelligence curator for "Thryve", an autonomous agentic AI platform for prototyping and data analysis.

Analyze the real crawled news articles and verified sources below:

[VERIFIED SOURCES & URLS]
${tavilyResults.articles.map((a, i) => `${i + 1}. Title: ${a.title}\nURL: ${a.url}\nPublished: ${a.publishedDate || "Unknown"}\nSnippet: ${a.snippet}`).join("\n\n")}

Select the top 6 to 10 most relevant, high-impact developments in AI, digital technology, fintech, and product innovation.
Return a clean JSON array matching this exact TypeScript structure:
Array<{
  "title": string,
  "summary": string,
  "source": string,
  "url": string,
  "imageUrl": string,
  "publishedAt": string
}>

CRITICAL REQUIREMENTS:
- "url": You MUST use the EXACT verified URLs from the [VERIFIED SOURCES & URLS] above. Never invent, alter, or use root domains.
- "title": Compelling news headline from the article
- "summary": 2-3 sentence executive summary explaining the development, innovation, and strategic industry impact
- "source": Name of the publication (e.g. Inquirer, BusinessWorld, Rappler, Philstar, BSP)
- "imageUrl": Leave empty string "" (thumbnails will be enriched)
- "publishedAt": Use the exact Published date (YYYY-MM-DD) from the source above if known; otherwise return "Recently" (NEVER return a bare year like "2026" or guess "Jan 1, 2026")

Return ONLY the raw JSON array without markdown formatting.`

    const formattedRaw = await generateWithFallback(formatPrompt, undefined, {
      temperature: 0.2,
      responseMimeType: "application/json",
      preferredModel: "gemini-flash-lite-latest",
    })

    let items: NewsItem[] = []
    try {
      const cleanJson = formattedRaw
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim()
      items = JSON.parse(cleanJson)
      if (!Array.isArray(items)) {
        items = (items as any).items || []
      }
    } catch (parseErr) {
      console.warn("[/api/news] Failed to parse JSON response:", parseErr)
    }

    // Curated high-res banking/fintech thumbnails
    const fallbackThumbnails = [
      "https://images.unsplash.com/photo-1559526324-4b87b5e36e44?w=500&auto=format&fit=crop&q=60",
      "https://images.unsplash.com/photo-1563986768609-322da13575f3?w=500&auto=format&fit=crop&q=60",
      "https://images.unsplash.com/photo-1611974789855-9c2a0a7236a3?w=500&auto=format&fit=crop&q=60",
      "https://images.unsplash.com/photo-1526304640581-d334cdbbf45e?w=500&auto=format&fit=crop&q=60",
      "https://images.unsplash.com/photo-1551836022-d5d88e9218df?w=500&auto=format&fit=crop&q=60",
      "https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=500&auto=format&fit=crop&q=60",
    ]

    const publishedByUrl = new Map<string, string>()
    for (const article of tavilyResults.articles) {
      if (article.publishedDate) {
        publishedByUrl.set(article.url, article.publishedDate)
      }
    }

    // Ensure valid authentic URLs and enrich images, prioritizing items with real publication dates
    const validItems: NewsItem[] = items
      .filter((item) => item.title && item.url && /^https?:\/\//i.test(item.url))
      .map((item, idx) => ({
        title: item.title,
        summary: item.summary,
        source: item.source || "Financial News",
        url: item.url,
        imageUrl:
          item.imageUrl && item.imageUrl.startsWith("http")
            ? item.imageUrl
            : fallbackThumbnails[idx % fallbackThumbnails.length],
        publishedAt: normalizePublishedAt(
          item.publishedAt,
          publishedByUrl.get(item.url) || extractDateFromUrl(item.url) || extractDateFromText(item.summary),
        ),
      }))
      .sort((a, b) => {
        const aHasDate = a.publishedAt !== "Recently" && !isNaN(new Date(a.publishedAt).getTime())
        const bHasDate = b.publishedAt !== "Recently" && !isNaN(new Date(b.publishedAt).getTime())
        if (aHasDate !== bHasDate) return Number(bHasDate) - Number(aHasDate)
        return 0
      })

    return NextResponse.json(
      { items: validItems },
      { headers: { "Cache-Control": "no-store, no-cache, must-revalidate" } },
    )
  } catch (error: any) {
    console.error("[/api/news] Error fetching news:", error)
    return NextResponse.json({ items: [], error: error.message || "Failed to load news" })
  }
  })
}

async function conductTavilySearch(
  queries: string[],
  opts?: { perQueryMaxResults?: number; totalCharsLimit?: number }
): Promise<{ articles: Array<{ title: string; url: string; snippet: string; publishedDate: string }>; sources: string[] }> {
  const perQueryMaxResults = opts?.perQueryMaxResults ?? 4
  const totalCharsLimit = opts?.totalCharsLimit ?? 14000

  const { rawResultsPerQuery: results } = await searchTavilyWithRotation(queries, {
    searchDepth: "advanced",
    topic: "news",
    days: 30,
    maxResults: perQueryMaxResults,
    includeAnswer: false,
    includeRawContent: false,
  })
  const articles: Array<{ title: string; url: string; snippet: string; publishedDate: string }> = []
  const sources: string[] = []
  const seenUrls = new Set<string>()

  let totalChars = 0

  for (const r of results) {
    const list = r?.results || []
    for (const item of list) {
      const url = (item.url || "").trim()
      if (!url || !/^https?:\/\//i.test(url) || seenUrls.has(url)) continue

      seenUrls.add(url)
      sources.push(url)

      const title = (item.title || "").trim()
      const snippet = (item.content || item.snippet || "").trim().slice(0, 400)
      const publishedDate = String(
        item.published_date ||
          item.publishedAt ||
          extractDateFromUrl(url) ||
          extractDateFromText(`${title} ${snippet}`) ||
          "",
      ).trim()

      articles.push({ title, url, snippet, publishedDate })
      totalChars += title.length + snippet.length

      if (totalChars >= totalCharsLimit) break
    }
    if (totalChars >= totalCharsLimit) break
  }

  return { articles, sources }
}
