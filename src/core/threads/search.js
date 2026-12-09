/**
 * {crystal} — search every note of every crystal (pure, no DOM;
 * test/threads.test.mjs).
 *
 * The header's ⌕ turns the stream into a list of NOTES matching the query
 * (message level, like Slack): every word must appear in the note's text or
 * its crystal's name (`"a phrase"` keeps words together), case- and
 * accent-insensitive.  Each hit carries a snippet of the note around the first
 * match with every occurrence marked, so the list reads in context.
 */

import { sortThreads, isRetired } from './model.js';
import { plainText, esc } from './markdown.js';

/** The note's readable text: Markdown marks dropped, one line per line. */
export function noteText(body) {
  let fence = false;
  return String(body ?? '').split('\n').map((l) => {
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return ''; }
    return fence ? l : plainText(l.replace(/^>\s?/, ''));
  }).filter(l => l.trim()).join('\n');
}

/**
 * Lower-case without accents, ONE char per char (so an index into the folded
 * string is an index into the original — the marks rely on it).
 */
export function fold(s) {
  let out = '';
  for (const ch of String(s ?? '')) {
    const f = ch.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    out += f.length === ch.length ? f : ch.toLowerCase().length === ch.length ? ch.toLowerCase() : ch;
  }
  return out;
}

/** The query's terms: words, and `"quoted phrases"` kept whole; folded, deduped. */
export function parseTerms(q) {
  const terms = [];
  String(q ?? '').replace(/"([^"]*)"?|(\S+)/g, (_, phrase, word) => {
    const t = fold((phrase ?? word ?? '').trim());
    if (t && !terms.includes(t)) terms.push(t);
    return '';
  });
  return terms;
}

/** Every `[from, to)` of any term in `text` (merged, in order). */
export function termRanges(text, terms) {
  const f = fold(text);
  const rs = [];
  for (const t of terms) {
    for (let i = f.indexOf(t); i >= 0 && t; i = f.indexOf(t, i + t.length)) rs.push([i, i + t.length]);
  }
  rs.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out = [];
  for (const r of rs) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out;
}

/**
 * A window of `text` around its first match, trimmed at word boundaries:
 * `{ text, marks }` with the marks in snippet coordinates.
 */
export function snippet(text, terms, side = 70) {
  const flat = String(text ?? '').replace(/\s*\n\s*/g, ' · ');
  const all = termRanges(flat, terms);
  const first = all[0]?.[0] ?? 0;
  let from = Math.max(0, first - side);
  let to = Math.min(flat.length, Math.max(first + side * 2, from + side * 2));
  if (from > 0) { const sp = flat.indexOf(' ', from); if (sp >= 0 && sp < first) from = sp + 1; }
  if (to < flat.length) { const sp = flat.lastIndexOf(' ', to); if (sp > (all[0]?.[1] ?? first)) to = sp; }
  // never start or end on a line separator
  while (flat.startsWith(' · ', from) && from + 3 <= first) from += 3;
  for (let cut = /\s·\s?$/.exec(flat.slice(from, to)); cut && to - cut[0].length > first; cut = /\s·\s?$/.exec(flat.slice(from, to))) to -= cut[0].length;
  const pre = from > 0 ? '…' : '';
  const post = to < flat.length ? '…' : '';
  const marks = all.filter(([a, b]) => a >= from && b <= to).map(([a, b]) => [a - from + pre.length, b - from + pre.length]);
  return { text: pre + flat.slice(from, to) + post, marks };
}

/** Escaped text with `<mark>`s on the ranges. */
export function markHtml(text, marks = []) {
  let out = '', at = 0;
  for (const [a, b] of marks) {
    out += esc(text.slice(at, a)) + `<mark>${esc(text.slice(a, b))}</mark>`;
    at = b;
  }
  return out + esc(text.slice(at));
}

/**
 * The notes matching `q`, newest first:
 * `[{ thread, comment, snippet: {text, marks}, nameMarks, retired }]`.
 * A note matches when every term is in its text OR its crystal's name — so
 * `roof quote` finds the note saying "quote" in the crystal "Roof".
 */
export function searchNotes(model, q, { limit = 200, now = Date.now() } = {}) {
  const terms = parseTerms(q);
  if (!terms.length) return [];
  const hits = [];
  for (const thread of sortThreads(model.threads)) {
    const name = fold(thread.name);
    for (const comment of thread.comments) {
      const text = noteText(comment.body);
      const f = fold(text);
      if (!terms.every(t => f.includes(t) || name.includes(t))) continue;
      const inText = terms.filter(t => f.includes(t));
      hits.push({
        thread, comment,
        snippet: inText.length ? snippet(text, inText) : snippet(text, terms),
        nameMarks: termRanges(thread.name, terms),
        retired: isRetired(thread, now),
      });
    }
  }
  hits.sort((a, b) => b.comment.at - a.comment.at);
  return hits.slice(0, limit);
}

/** The crystals whose NAME matches every term (the row of chips above the notes). */
export function searchThreads(model, q) {
  const terms = parseTerms(q);
  if (!terms.length) return [];
  return sortThreads(model.threads).filter(t => terms.every(x => fold(t.name).includes(x)));
}
