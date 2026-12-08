/**
 * unifile brand — the `{…}` signature, single source of truth.
 *
 * Curly braces in a monospaced font ARE the unifile mark.  Every app has two
 * spellings, both set in braces:
 *
 *   name  — the app's name in braces, e.g. `{compose}`   (manifest name,
 *           home-screen label, site listing, About, page titles)
 *   mark  — a single UTF-8 TEXT glyph (never an emoji) that describes it,
 *           in braces, e.g. `{♪}`  (the app icon, the in-app title mark)
 *
 * Keyed by variant / DSL id (the keys of DSL_META in build/build.mjs).  Node
 * imports this too (build/icons.mjs, build/render-site.mjs) — keep it
 * dependency-free plain ESM with no DOM.
 *
 * Glyph choices are deliberately text-presentation code points: ¶ U+00B6,
 * ◇ U+25C7, ♪ U+266A, ✎ U+270E, ⌂ U+2302, ▭ U+25AD, ▦ U+25A6, ⊛ U+229B — none has an emoji variant, so they
 * render as monochrome text on every platform (iOS included).
 *
 * The one exception is {crystal} (build id `threads`): its mark is a DRAWING
 * between the braces — a faceted quartz crystal (`CRYSTAL`), not a code point.
 * `shape` names it; such an app has no glyph, so anything that shows a mark
 * uses `appMarkHtml()` (an inline SVG set one mono cell wide) — `appMark()`
 * is the plain-text fallback and reads `{}` for it.
 */

export const APPS = {
  markdown: { name: 'document', glyph: '¶', abbrev: 'md',   edits: 'Markdown' },
  mermaid:  { name: 'diagram',  glyph: '◇', abbrev: 'mer',  edits: 'Mermaid' },
  abcjs:    { name: 'compose',  glyph: '♪', abbrev: 'abc',  edits: 'ABC notation' },
  upub:     { name: 'write',    glyph: '✎', abbrev: 'upub', edits: 'Markdown books' },
  udraft:   { name: 'draft',    glyph: '⌂', abbrev: 'dft',  edits: 'floor plans' },
  slides:   { name: 'slides',   glyph: '▭', abbrev: 'sld',  edits: 'Marp slide decks' },
  spreadsheet: { name: 'spreadsheet', glyph: '▦', abbrev: 'sht', edits: 'spreadsheets' },
  notes:    { name: 'notes',    glyph: '⊛', abbrev: 'nts',  edits: 'connected notes' },
  // Build id / dslType / abbrev stay `threads` / `thr` (the PWA scope, the
  // IndexedDB `app` key and every saved document depend on them).
  threads:  { name: 'crystal',  glyph: '',  shape: 'crystal', abbrev: 'thr', edits: 'long-running tasks' },
};

/** Wrap anything in the signature braces: brace('compose') → '{compose}'. */
export const brace = (s) => `{${s}}`;

/** '{compose}' — the app's display name. Unknown id → '{unifile}'. */
export function appName(id) {
  return brace(APPS[id]?.name ?? 'unifile');
}

/** '{♪}' — the app's icon mark. Unknown id → '{}'. */
export function appMark(id) {
  return brace(APPS[id]?.glyph ?? '');
}

/** The bare glyph ('♪'), for callers that set their own braces. */
export function appGlyph(id) {
  return APPS[id]?.glyph ?? '';
}

/**
 * The {crystal} mark, in a 24 × 40 box (one mono cell: 0.6em × 1em).  Drawn
 * from the user's sketch: a hexagonal prism seen face-on (three faces, edges
 * at x = 3, 7.5, 16.5, 21 — the side faces half the front's width), a
 * pointed termination on top and a shallow one below.
 *   outline — the silhouette (also the spectrum band's marker, src/threads/)
 *   facets  — the inner edges
 */
export const CRYSTAL = {
  w: 24, h: 40,
  outline: 'M12 2L21 11V30L12 38L3 30V11Z',
  facets: 'M3 11L7.5 13.5H16.5L21 11M12 2L7.5 13.5M12 2L16.5 13.5M7.5 13.5V32.5M16.5 13.5V32.5M3 30L7.5 32.5H16.5L21 30M7.5 32.5L12 38M16.5 32.5L12 38',
};

/** Path data of an app's drawn mark (outline + facets), or null for a glyph app. */
export function appShapePath(id) {
  return APPS[id]?.shape === 'crystal' ? `${CRYSTAL.outline}${CRYSTAL.facets}` : null;
}

/**
 * The bare mark as an inline SVG (one mono cell, `currentColor` lines), for a
 * drawn mark; null for a glyph app.
 */
export function appShapeSvg(id, { strokeWidth = 2.4 } = {}) {
  const d = appShapePath(id);
  if (!d) return null;
  return `<svg class="uf-mark-shape" viewBox="0 0 ${CRYSTAL.w} ${CRYSTAL.h}" aria-hidden="true"`
    + ` style="display:inline-block;width:.6em;height:1em;vertical-align:-.2em;overflow:visible"`
    + ` fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linejoin="round" stroke-linecap="round">`
    + `<path d="${d}"/></svg>`;
}

const _esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** '{♪}' as HTML — escaped text, or the braces around the drawn mark. */
export function appMarkHtml(id) {
  const svg = appShapeSvg(id);
  return svg ? `{${svg}}` : _esc(appMark(id));
}
