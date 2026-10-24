/**
 * {notes} — FIND OR CREATE PAGE (pure, `test/notes.test.mjs`).
 *
 * Roam's search box in the app's terms: one query over the workspace; the
 * PAGES whose title matches come first (matched letters marked), then the
 * BLOCKS whose text holds the terms, each with its page and breadcrumb and
 * every term highlighted.  A title no page carries offers "Create page".
 *
 *   words        all must match (AND), case-insensitive
 *   "a phrase"   matched literally
 *   #tag         pages referencing that page (tags are pages)
 *   title:word   the word must be in the title
 *
 * `highlightRanges(text, terms)` gives the editor / page their marks after a
 * hit is opened.
 */

import { escapeRe } from './index.js';
import { plainText, ancestors } from './parse.js';

export function parseQuery(q) {
  const terms = [], phrases = [], tags = [], title = [];
  const re = /"([^"]*)"|#([\p{L}\p{N}_/-]+)|title:(\S+)|(\S+)/gu;
  for (let m; (m = re.exec(String(q ?? '')));) {
    if (m[1] != null) { if (m[1].trim()) phrases.push(m[1].trim().toLowerCase()); }
    else if (m[2]) tags.push(m[2].toLowerCase());
    else if (m[3]) title.push(m[3].toLowerCase());
    else if (m[4]) terms.push(m[4].toLowerCase());
  }
  return { terms, phrases, tags, title, all: [...terms, ...phrases, ...title] };
}

/** Case-insensitive subsequence match (`mtng` in `Meeting`): the matched indexes, or null. */
export function fuzzyMatch(needle, hay) {
  const n = needle.toLowerCase(), h = hay.toLowerCase();
  if (!n) return null;
  const idx = [];
  let j = 0;
  for (let i = 0; i < h.length && j < n.length; i++) if (h[i] === n[j]) { idx.push(i); j++; }
  return j === n.length ? idx : null;
}

/** All `[from, to)` ranges of every term in `text`, merged + sorted. */
export function highlightRanges(text, terms) {
  const t = String(text ?? '');
  const lower = t.toLowerCase();
  const out = [];
  for (const term of terms) {
    const q = String(term).toLowerCase();
    if (!q) continue;
    let i = lower.indexOf(q);
    while (i >= 0) { out.push([i, i + q.length]); i = lower.indexOf(q, i + 1); }
  }
  return mergeRanges(out);
}

export function mergeRanges(ranges) {
  const s = ranges.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const r of s) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** A block's text trimmed around its first match: `{ snippet, marks }`. */
export function snippetFor(text, terms, ctx = 70) {
  const marks = highlightRanges(text, terms);
  if (!marks.length || text.length <= ctx * 2) return { snippet: text, marks };
  const first = marks[0][0];
  let s = Math.max(0, first - ctx);
  while (s > 0 && /\S/.test(text[s - 1]) && first - s < ctx + 12) s--;
  let e = Math.min(text.length, first + ctx * 2);
  while (e < text.length && /\S/.test(text[e]) && e - first < ctx * 2 + 12) e++;
  const pre = s > 0 ? '…' : '', post = e < text.length ? '…' : '';
  const body = text.slice(s, e);
  return { snippet: pre + body + post, marks: highlightRanges(body, terms).map(([a, b]) => [a + pre.length, b + pre.length]) };
}

/**
 * Search the index.
 * @returns {{ pages: Array<{ page, score, titleMarks, reason }>, blocks: Array<{ page, block, crumbs, snippet, marks, score }> }}
 */
export function searchIndex(index, query, { pageLimit = 12, blockLimit = 40, now = Date.now() } = {}) {
  const q = parseQuery(query);
  const all = index.list();
  if (!q.all.length && !q.tags.length) {
    return { pages: all.slice(0, pageLimit).map(page => ({ page, score: 0, titleMarks: [], reason: 'recent' })), blocks: [] };
  }
  const tagOk = (page) => {
    if (!q.tags.length) return true;
    const have = new Set(page.note.refs.pages.map(r => r.target.toLowerCase()));
    return q.tags.every(t => [...have].some(h => h === t || h.startsWith(t + '/')));
  };
  const recency = (page) => Math.max(0, 10 - Math.max(0, (now - (page.updatedAt || 0)) / 86400000) * 1.5);
  const fuzzyOnly = q.all.length === 1 && !q.phrases.length && !q.title.length;

  const pages = [];
  const blocks = [];
  for (const page of all) {
    if (!tagOk(page)) continue;
    const titleLower = page.title.toLowerCase();
    // Pages: every term (and title: filter) in the title, or a fuzzy single term.
    let pScore = 0, pFail = false, fuzzy = [];
    for (const term of [...q.all]) {
      if (titleLower.includes(term)) pScore += titleLower === term ? 100 : titleLower.startsWith(term) ? 60 : 40;
      else if (fuzzyOnly) { const fz = fuzzyMatch(term, page.title); if (fz) { fuzzy = fz; pScore += 12; } else pFail = true; }
      else pFail = true;
    }
    if (!pFail && (q.all.length || q.tags.length)) {
      const titleMarks = mergeRanges([...fuzzy.map(i => [i, i + 1]), ...highlightRanges(page.title, q.all)]);
      pages.push({ page, score: pScore + q.tags.length * 30 + recency(page), titleMarks, reason: q.all.length ? 'title' : 'tag' });
    }
    // Blocks: every term in the block's text (title: filter already applied via tagOk/title check).
    if (q.title.length && !q.title.every(t => titleLower.includes(t))) continue;
    const terms = [...q.terms, ...q.phrases];
    if (!terms.length) continue;
    for (const b of page.note.blocks) {
      const text = plainText(b.content);
      const lower = text.toLowerCase();
      if (!terms.every(t => lower.includes(t))) continue;
      const { snippet, marks } = snippetFor(text, terms);
      const score = terms.length * 10 + (b.heading ? 8 : 0) + (b.depth === 0 ? 2 : 0) + recency(page) / 2;
      blocks.push({ page, block: b, crumbs: ancestors(b), snippet, marks, score });
    }
  }
  pages.sort((a, b) => (b.score - a.score) || (b.page.updatedAt - a.page.updatedAt));
  blocks.sort((a, b) => (b.score - a.score) || (b.page.updatedAt - a.page.updatedAt) || (a.block.from - b.block.from));
  return { pages: pages.slice(0, pageLimit), blocks: blocks.slice(0, blockLimit) };
}

/** Wrap the marked ranges of `text` with `open`/`close`, escaping with `esc`. */
export function markText(text, marks, esc, open = '<mark>', close = '</mark>') {
  let out = '', pos = 0;
  for (const [a, b] of marks) {
    if (a < pos) continue;
    out += esc(text.slice(pos, a)) + open + esc(text.slice(a, b)) + close;
    pos = b;
  }
  return out + esc(text.slice(pos));
}

export { escapeRe };
