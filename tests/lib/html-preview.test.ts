import { describe, expect, it } from "vitest"
import { extractExternalCdnUrls, sanitizePreviewHtml } from "@/lib/html-preview"

describe("html-preview", () => {
  it("strips markdown fences and trailing commentary/code after </html>", () => {
    const raw = `Here is the dashboard:\n\`\`\`html\n<!DOCTYPE html><html><head><title>Test</title><script src="https://cdn.tailwindcss.com"></script></head><body class="bg-slate-900"><h1>KPI</h1></body></html>\n\`\`\`\n\`\`\`python\nimport streamlit as st\nst.caption("extra")\n\`\`\``
    const cleaned = sanitizePreviewHtml(raw, { title: "Sales.csv", kind: "dashboard" })

    expect(cleaned.startsWith("<!DOCTYPE html>")).toBe(true)
    expect(cleaned).toContain("<h1>KPI</h1>")
    expect(cleaned).not.toContain("import streamlit")
    expect(cleaned).not.toContain("```")
    expect(cleaned).toContain("data-thryve-offline-base")
    expect(cleaned).toContain("data-thryve-preview-runtime")
    expect(cleaned).toContain("flex-shrink:0")
    expect(cleaned).not.toContain("max-width:24px")
  })

  it("injects mobile responsive guardrails and icon/drawer runtime for Tailwind CDN prototypes without mutating plain HTML", () => {
    const tailwindProto = `<!DOCTYPE html><html><head><script src="https://cdn.tailwindcss.com"></script></head><body><header class="h-16"><h2>Suite</h2></header><i data-lucide="sparkles"></i></body></html>`
    const cleanedTailwind = sanitizePreviewHtml(tailwindProto, { title: "Suite", kind: "prototype" })

    expect(cleanedTailwind).toContain("@media (max-width:640px)")
    expect(cleanedTailwind).toContain("toggleMobileMenu")
    expect(cleanedTailwind).toContain("lucide.createIcons")

    const plainHtml = `<html><body>prototype</body></html>`
    expect(sanitizePreviewHtml(plainHtml, { title: "Plain", kind: "prototype" })).toBe(plainHtml)
  })

  it("unescapes entity-encoded HTML documents", () => {
    const raw = `&lt;!DOCTYPE html&gt;&lt;html&gt;&lt;head&gt;&lt;/head&gt;&lt;body&gt;&lt;h1&gt;Hi&lt;/h1&gt;&lt;/body&gt;&lt;/html&gt;`
    const cleaned = sanitizePreviewHtml(raw, { title: "Encoded", kind: "prototype" })

    expect(cleaned).toContain("<h1>Hi</h1>")
    expect(cleaned.endsWith("</html>")).toBe(true)
  })

  it("wraps legacy Python/Streamlit source cleanly instead of rendering broken raw HTML", () => {
    const python = `import streamlit as st\nimport pandas as pd\nst.set_page_config(layout="wide")\ndef main():\n    st.title("Revenue")\n`
    const cleaned = sanitizePreviewHtml(python, { title: "legacy.csv", kind: "dashboard" })

    expect(cleaned.startsWith("<!DOCTYPE html>")).toBe(true)
    expect(cleaned).toContain("Legacy / Non-HTML Dashboard Code")
    expect(cleaned).toContain("import streamlit as st")
  })

  it("closes unclosed script/body/html tags safely", () => {
    const truncated = `<!DOCTYPE html><html><head></head><body><canvas id="c"></canvas><script>const x = 1;`
    const cleaned = sanitizePreviewHtml(truncated, { title: "Truncated", kind: "dashboard" })

    expect(cleaned).toContain("</script>")
    expect(cleaned).toContain("</body>")
    expect(cleaned.endsWith("</html>")).toBe(true)
  })

  it("extracts allowlisted CDN URLs only", () => {
    const html = `
      <script src="https://cdn.tailwindcss.com"></script>
      <script src="https://cdn.jsdelivr.net/npm/chart.js"></script>
      <script src="https://unpkg.com/lucide@latest"></script>
      <link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">
      <script src="https://evil.example.com/script.js"></script>
    `
    const urls = extractExternalCdnUrls(html)
    expect(urls).toEqual([
      "https://cdn.tailwindcss.com/",
      "https://cdn.jsdelivr.net/npm/chart.js",
      "https://unpkg.com/lucide@latest",
      "https://fonts.googleapis.com/css2?family=Inter",
    ])
  })
})
