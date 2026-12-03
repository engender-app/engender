/* Build-time only, like holdModulePreloads.ts: src/hooks.server.ts runs it over
   the hosted demo's document and no other.

   The demo is an invented journal on its own address. Two things in the
   document would treat it as more than that: a search engine indexing the
   persona's entries under the app's name, and the web app manifest, which is
   what lets a browser offer to install the page. */

const MANIFEST_LINK = /\s*<link rel="manifest"[^>]*>/;

export function publicDemoShell(html: string): string {
  if (!MANIFEST_LINK.test(html)) throw new Error('The demo shell has no manifest link to remove');
  if (!html.includes('<meta charset="utf-8" />')) throw new Error('The demo shell has no charset to follow');
  return html
    .replace(MANIFEST_LINK, '')
    .replace('<meta charset="utf-8" />', '<meta charset="utf-8" />\n    <meta name="robots" content="noindex" />');
}
