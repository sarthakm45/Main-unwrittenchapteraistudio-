import type { ExploreExperience } from "./types.js";

/**
 * Generates an isolated HTML document for an Admin-authored Explore experience.
 * Preserves original HTML, CSS, JavaScript, timing, colors, and animations verbatim
 * without restyling or stripping creative behavior.
 * Isolation is enforced by both the iframe sandbox attribute (no allow-same-origin)
 * and the strict HTTP Content-Security-Policy header set by the server.
 */
export function buildExploreSandboxDocument(exp: ExploreExperience, assetOrigin: string): string {
  const html = exp.html ?? "";
  const css = exp.css ?? "";
  const js = exp.js ?? "";

  // Re-point relative /api/explore/assets/ references to explicit origin so opaque-origin sandboxed iframes resolve them cleanly
  const resolveAssetRefs = (text: string) =>
    text.replaceAll('"/api/explore/assets/', `"${assetOrigin}/api/explore/assets/`)
      .replaceAll("'/api/explore/assets/", `'${assetOrigin}/api/explore/assets/`)
      .replaceAll("(/api/explore/assets/", `(${assetOrigin}/api/explore/assets/`);

  const safeHtml = resolveAssetRefs(html);
  const safeCss = resolveAssetRefs(css);
  const safeJs = resolveAssetRefs(js);

  // If the admin pasted a complete standalone HTML document, preserve it and inject extra css/js only if provided
  const isFullDoc = /<!doctype\s+html/i.test(safeHtml) || /<html[\s>]/i.test(safeHtml);

  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline' https://fonts.googleapis.com; img-src ${assetOrigin} data: blob: https:; media-src ${assetOrigin} data: blob: https:; font-src ${assetOrigin} data: https://fonts.gstatic.com https:; connect-src 'none'; form-action 'none'; base-uri 'none';" />`;

  // In opaque-origin sandboxed iframes (no allow-same-origin), accessing window.localStorage throws SecurityError.
  // Provide an isolated in-memory fallback strictly inside the iframe so interactive experiences do not crash on mount.
  const storageShim = `<script>(function(){try{var _t=window.localStorage;void _t.length;}catch(e){var _m=new Map();var _s={getItem:function(k){return _m.has(String(k))?_m.get(String(k)):null;},setItem:function(k,v){_m.set(String(k),String(v));},removeItem:function(k){_m.delete(String(k));},clear:function(){_m.clear();},key:function(i){var a=Array.from(_m.keys());return i>=0&&i<a.length?a[i]:null;},get length(){return _m.size;}};try{Object.defineProperty(window,"localStorage",{value:_s,configurable:true});}catch(_){}}})();</script>`;

  if (isFullDoc) {
    let doc = safeHtml;
    if (/<head[^>]*>/i.test(doc)) {
      doc = doc.replace(/<head[^>]*>/i, (m) => `${m}\n${cspMeta}\n${storageShim}`);
    } else {
      doc = `${cspMeta}\n${storageShim}\n${doc}`;
    }
    if (safeCss.trim()) {
      const styleTag = `<style>\n${safeCss}\n</style>`;
      doc = /<\/head>/i.test(doc) ? doc.replace(/<\/head>/i, `${styleTag}\n</head>`) : `${styleTag}\n${doc}`;
    }
    if (safeJs.trim()) {
      const scriptTag = `<script>\n${safeJs}\n</script>`;
      doc = /<\/body>/i.test(doc) ? doc.replace(/<\/body>/i, `${scriptTag}\n</body>`) : `${doc}\n${scriptTag}`;
    }
    return doc;
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  ${cspMeta}
  ${storageShim}
  <title>${escapeTitle(exp.title)}</title>
  <style>
    html, body { margin: 0; padding: 0; min-height: 100%; }
    ${safeCss}
  </style>
</head>
<body>
  ${safeHtml}
  ${safeJs.trim() ? `<script>\n${safeJs}\n</script>` : ""}
</body>
</html>`;
}

function escapeTitle(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function buildExploreCspHeader(assetOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline' blob:",
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    `img-src ${assetOrigin} data: blob: https:`,
    `media-src ${assetOrigin} data: blob: https:`,
    `font-src ${assetOrigin} data: https://fonts.gstatic.com https:`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com",
  ].join("; ");
}
