const OFFLINE_FALLBACK_STYLE = `<style data-thryve-offline-base="1">
:where(*,*::before,*::after){box-sizing:border-box;}
:where(html,body){font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:0;line-height:1.5;-webkit-font-smoothing:antialiased;overflow-x:clip;max-width:100%;}
:where(body.bg-slate-900,body.bg-zinc-900,body.bg-gray-900){background:#0f172a;color:#f1f5f9;padding:1.25rem;}
:where(table){width:100%;border-collapse:collapse;}
:where(th,td){padding:.5rem .75rem;text-align:left;border-bottom:1px solid rgba(148,163,184,.25);}
:where(canvas,img){max-width:100%;}
:where(svg,i[data-lucide]){flex-shrink:0;}
:where([class*="rounded-full"],[class*="rounded-xl"],[class*="rounded-lg"]):has(> svg:only-child, > i[data-lucide]:only-child){flex-shrink:0;}
:where([class*="w-2"][class*="rounded-full"],[class*="w-2.5"][class*="rounded-full"],[class*="w-3"][class*="rounded-full"],[class*="w-8"][class*="rounded-full"],[class*="w-9"][class*="rounded-full"],[class*="w-10"][class*="rounded-full"],[class*="w-12"][class*="rounded-full"]){flex-shrink:0;}
@media (max-width:640px){
  header{height:auto !important;min-height:3.5rem;padding-top:.625rem !important;padding-bottom:.625rem !important;padding-left:.75rem !important;padding-right:.75rem !important;gap:.5rem;flex-wrap:wrap;}
  header :where(h1,h2,h3){font-size:1rem !important;line-height:1.25 !important;min-width:0;}
  header :where(button,a,[role="button"]){white-space:nowrap;flex-shrink:0;}
  :where(main,section,article) :where(div.flex.justify-between,div.flex.items-center.gap-3,div.flex.items-center.gap-4){flex-wrap:wrap;row-gap:.5rem;max-width:100%;}
  :where(button,[role="button"]){max-width:100%;}
  :where(table){display:block;overflow-x:auto;-webkit-overflow-scrolling:touch;}
  :where(th,td){white-space:nowrap;}
}
</style>`

const PREVIEW_RUNTIME_SCRIPT = `<script data-thryve-preview-runtime="1">
(function(){
  function hydrateIcons(){
    try{
      if(window.lucide && typeof window.lucide.createIcons === 'function'){
        window.lucide.createIcons();
      }
    }catch(e){}
  }
  if(document.readyState === 'loading'){
    document.addEventListener('DOMContentLoaded', hydrateIcons);
  }else{
    hydrateIcons();
  }
  window.addEventListener('load', hydrateIcons);
  var iconTimer = null;
  if(typeof MutationObserver !== 'undefined' && document.body){
    new MutationObserver(function(mutations){
      for(var i=0;i<mutations.length;i++){
        if(mutations[i].addedNodes && mutations[i].addedNodes.length){
          if(document.querySelector('i[data-lucide]')){
            clearTimeout(iconTimer);
            iconTimer = setTimeout(hydrateIcons, 60);
          }
          break;
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }
  if(typeof window.toggleMobileMenu !== 'function'){
    window.toggleMobileMenu = function(){
      var aside = document.querySelector('aside,[data-mobile-menu]');
      if(!aside) return;
      var open = aside.getAttribute('data-thryve-drawer-open') === '1';
      if(open){
        aside.removeAttribute('data-thryve-drawer-open');
        aside.style.display = '';
        aside.style.position = '';
        aside.style.inset = '';
        aside.style.zIndex = '';
        aside.style.maxWidth = '';
        aside.style.overflowY = '';
      }else{
        aside.setAttribute('data-thryve-drawer-open', '1');
        aside.style.display = 'flex';
        aside.style.position = 'fixed';
        aside.style.inset = '0 auto 0 0';
        aside.style.zIndex = '60';
        aside.style.maxWidth = '82vw';
        aside.style.overflowY = 'auto';
      }
    };
  }
})();
</script>`

const ALLOWED_CDN_HOSTS = new Set([
  "cdn.tailwindcss.com",
  "cdn.jsdelivr.net",
  "unpkg.com",
  "cdnjs.cloudflare.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
])

export interface PreviewSanitizeOptions {
  title: string
  subtitle?: string
  kind?: "dashboard" | "prototype"
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function unescapeHtmlEntitiesIfNeeded(input: string): string {
  const trimmed = input.trim()
  if (/^&lt;(?:!DOCTYPE\s+html|html[\s>])/i.test(trimmed)) {
    return trimmed
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, "&")
  }
  return trimmed
}

function looksLikeNonHtmlSource(code: string): boolean {
  const hasHtmlDoc = /<(?:!DOCTYPE\s+html|html|head|body)\b/i.test(code)
  if (hasHtmlDoc) return false
  const hasPythonOrCodeMarkers =
    /\b(?:import streamlit|import pandas|import plotly|st\.set_page_config|def main\(|if __name__\s*==\s*["']__main__["'])\b/i.test(
      code,
    )
  const hasHtmlElements = /<(?:div|section|main|header|canvas|table|h1|h2)\b/i.test(code)
  return hasPythonOrCodeMarkers || !hasHtmlElements
}

function renderNonHtmlNoticePage(sourceCode: string, options: PreviewSanitizeOptions): string {
  const safeTitle = escapeHtml(options.title || (options.kind === "dashboard" ? "Analytics Dashboard" : "Prototype"))
  const safeSnippet = escapeHtml(sourceCode.slice(0, 12000))
  const label = options.kind === "dashboard" ? "Legacy / Non-HTML Dashboard Code" : "Prototype Source Preview"

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <style>
    body{margin:0;font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;padding:24px;}
    .card{max-width:860px;margin:0 auto;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:24px;}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:600;background:rgba(239,68,68,.15);color:#fca5a5;border:1px solid rgba(239,68,68,.35);}
    h1{margin:12px 0 6px;font-size:22px;color:#fff;}
    p{margin:0 0 16px;font-size:14px;color:#94a3b8;line-height:1.5;}
    pre{margin:0;padding:16px;border-radius:12px;background:#020617;color:#cbd5e1;font-size:12px;line-height:1.5;overflow:auto;max-height:60vh;white-space:pre-wrap;word-break:break-word;}
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">${label}</span>
    <h1>${safeTitle}</h1>
    <p>This saved revision contains non-HTML source code (for example Python/Streamlit) rather than standalone HTML. Re-run analysis or ask Yve to convert it to an HTML dashboard to preview interactively.</p>
    <pre>${safeSnippet}</pre>
  </div>
</body>
</html>`
}

export function sanitizePreviewHtml(rawCode: string | null | undefined, options: PreviewSanitizeOptions): string {
  const safeTitle = escapeHtml(options.title || "Thryve Preview")
  const safeSubtitle = escapeHtml(options.subtitle || "Ready.")

  if (!rawCode || !rawCode.trim()) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  ${OFFLINE_FALLBACK_STYLE}
</head>
<body class="bg-slate-900 text-slate-100" style="padding:32px;">
  <h1 style="margin:0 0 8px;font-size:22px;">${safeTitle}</h1>
  <p style="margin:0;color:#94a3b8;">${safeSubtitle}</p>
</body>
</html>`
  }

  let cleaned = unescapeHtmlEntitiesIfNeeded(rawCode)

  // Unwrap fenced html block if wrapped or followed by extra commentary/code blocks
  const fencedHtmlMatch = cleaned.match(/```html\s*\n([\s\S]*?)```/i)
  if (fencedHtmlMatch && fencedHtmlMatch[1]) {
    cleaned = fencedHtmlMatch[1].trim()
  } else {
    cleaned = cleaned
      .replace(/^```(?:html)?\s*\n?/i, "")
      .replace(/\n?```\s*$/i, "")
      .trim()
  }

  // Extract clean HTML document boundaries if extraneous text/code precedes <!DOCTYPE or trails </html>
  const docStartMatch = cleaned.match(/<!DOCTYPE\s+html[\s>]|<html[\s>]/i)
  if (docStartMatch && docStartMatch.index !== undefined) {
    cleaned = cleaned.slice(docStartMatch.index)
    const lastHtmlClose = cleaned.toLowerCase().lastIndexOf("</html>")
    if (lastHtmlClose !== -1) {
      cleaned = cleaned.slice(0, lastHtmlClose + "</html>".length)
    }
  }

  if (looksLikeNonHtmlSource(cleaned)) {
    return renderNonHtmlNoticePage(cleaned, options)
  }

  // Inject baseline styles only when external Tailwind CDN is used and </head> exists,
  // preserving clean pass-through for standalone inline HTML pages.
  const usesTailwindCdn = /cdn\.tailwindcss\.com/i.test(cleaned)
  if (
    /<\/head>/i.test(cleaned) &&
    usesTailwindCdn &&
    !cleaned.includes("data-thryve-offline-base")
  ) {
    cleaned = cleaned.replace(/<\/head>/i, `${OFFLINE_FALLBACK_STYLE}\n</head>`)
  }

  // Wrap partial HTML fragment in a complete document
  if (!/<html[\s>]/i.test(cleaned)) {
    cleaned = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  ${OFFLINE_FALLBACK_STYLE}
</head>
<body class="bg-slate-900 text-slate-100">
${cleaned}
</body>
</html>`
  }

  // Repair unclosed trailing <script> or missing </body></html>
  const lastScriptOpen = cleaned.toLowerCase().lastIndexOf("<script")
  const lastScriptClose = cleaned.toLowerCase().lastIndexOf("</script>")
  if (lastScriptOpen !== -1 && lastScriptOpen > lastScriptClose) {
    cleaned += "\n</script>"
  }
  if (!/<\/body>/i.test(cleaned)) {
    cleaned += "\n</body>"
  }
  if (usesTailwindCdn && !cleaned.includes("data-thryve-preview-runtime")) {
    cleaned = cleaned.replace(/<\/body>/i, `${PREVIEW_RUNTIME_SCRIPT}\n</body>`)
  }
  if (!/<\/html>/i.test(cleaned)) {
    cleaned += "\n</html>"
  }

  return cleaned
}

export function extractExternalCdnUrls(html: string): string[] {
  if (!html) return []
  const urls = new Set<string>()
  const attrRegex = /(?:src|href)=["'](https:\/\/[^"']+)["']/gi
  let match: RegExpExecArray | null
  while ((match = attrRegex.exec(html)) !== null) {
    try {
      const parsed = new URL(match[1])
      if (ALLOWED_CDN_HOSTS.has(parsed.hostname)) {
        urls.add(parsed.toString())
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return Array.from(urls)
}
