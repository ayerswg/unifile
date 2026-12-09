/**
 * {crystal} — the comments' Markdown (pure, no DOM; test/threads.test.mjs).
 *
 * Deliberately small: paragraphs (a single newline is a line break), **bold**,
 * *italic* / _italic_, ~~strike~~, `code`, fenced code, > quotes, - / 1. lists,
 * [text](url) links, bare http(s) URLs, ![alt](asset) images and `[ ]` / `[x]`
 * tasks (with or without a list bullet).  No headings, tables or raw HTML:
 * every character of user text is escaped, so the output needs no sanitiser.
 * Links are limited to http(s) and mailto (anything else renders as text).
 */

import { tasksOf, refRe, parseNoteRef, REF_SOURCE } from './model.js';

const REF_LINE = new RegExp(`^\\s*(${REF_SOURCE})\\s*$`);

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const SAFE_URL = /^(https?:\/\/|mailto:)/i;
const TLDS = new Set(('com net org edu gov mil int io co dev app ai me info biz xyz uk us ca au nz de fr es it nl '
  + 'be ch at se no dk fi ie pl pt cz jp cn kr in br mx ru tv fm ly gg sh so to page site online tech store blog').split(' '));

/** Normalise something that "passes as a URL" (null when it doesn't). */
export function asUrl(s) {
  const t = String(s ?? '').trim();
  if (!t || /\s/.test(t) || t.length > 2048) return null;
  if (/^https?:\/\/[^/\s]+\.[^\s]*$|^https?:\/\/localhost/i.test(t)) return t;
  if (/^mailto:[^@\s]+@[^@\s]+$/i.test(t)) return t;
  if (/^www\.[^\s.]+\.[^\s]+$/i.test(t)) return 'https://' + t;
  // bare domain (+ optional path): example.com, docs.example.co.uk/a?b=c
  // (a common TLD only — `notes.txt` or `app.js` is a file name, not a site)
  const bare = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.([a-z]{2,24})(:\d+)?([/?#]\S*)?$/i.exec(t);
  if (bare && TLDS.has(bare[2].toLowerCase())) return 'https://' + t;
  return null;
}

/**
 * Paste-to-link: the selected text becomes `[text](url)`.  Returns the
 * replacement, or null when the paste isn't a URL / there is no selection.
 */
export function linkSelection(selected, pasted) {
  const url = asUrl(pasted);
  if (!url || !String(selected ?? '').trim()) return null;
  const text = String(selected).replace(/[[\]]/g, (c) => '\\' + c);
  return `[${text}](${url})`;
}

/**
 * Render a comment body.
 * @param {string} body
 * @param {{ assets?: object, imageSrc?: (name) => string|null,
 *   renderRef?: (ref, { block: boolean }) => string }} [opts]
 *   `imageSrc(name)` resolves an asset name to a data URI (null = missing).
 *   `renderRef(ref)` draws a note reference (`crystal:…/…`, see model.js) —
 *   `block: true` for a line that is nothing but the reference (the preview
 *   card), else an inline chip.  Without it a reference stays text.
 */
export function renderComment(body, opts = {}) {
  const lines = String(body ?? '').split('\n');
  const out = [];
  let para = [];
  let list = null;          // { tag, items: [] }
  let quote = [];
  let taskNo = 0;
  const tasks = tasksOf(body);

  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(l => inline(l, opts)).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<${list.tag}${list.tasks ? ' class="th-tasklist"' : ''}>${list.items.join('')}</${list.tag}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${renderComment(quote.join('\n'), { ...opts, noTasks: true })}</blockquote>`);
    quote = [];
  };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*(```|~~~)(.*)$/.exec(line);
    if (fence) {
      flushAll();
      const code = [];
      for (i++; i < lines.length && !/^\s*(```|~~~)/.test(lines[i]); i++) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    if (!line.trim()) { flushAll(); continue; }
    if (/^>\s?/.test(line)) { flushPara(); flushList(); quote.push(line.replace(/^>\s?/, '')); continue; }
    flushQuote();
    const task = !opts.noTasks && /^\s*(?:[-*+]\s+|\d+[.)]\s+)?\[([ xX])\](\s+|$)(.*)$/.exec(line);
    if (task) {
      flushPara();
      if (!list || !list.tasks) { flushList(); list = { tag: 'ul', items: [], tasks: true }; }
      const t = tasks[taskNo];
      const n = taskNo++;
      const done = task[1] !== ' ';
      list.items.push(`<li class="th-task${done ? ' done' : ''}" data-task="${n}"${t ? ` data-line="${t.line}"` : ''}>` +
        `<button class="th-check" type="button" data-task="${n}" role="checkbox" aria-checked="${done}" aria-label="${done ? 'Done' : 'To do'}"></button>` +
        `<span class="th-task-text">${inline(task[3], opts)}</span></li>`);
      continue;
    }
    const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flushPara();
      const tag = /\d/.test(item[1]) ? 'ol' : 'ul';
      if (!list || list.tag !== tag || list.tasks) { flushList(); list = { tag, items: [] }; }
      list.items.push(`<li>${inline(item[2], opts)}</li>`);
      continue;
    }
    const refLine = opts.renderRef && REF_LINE.exec(line);
    if (refLine) {
      flushPara(); flushList();
      out.push(opts.renderRef(parseNoteRef(refLine[1]), { block: true }));
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {          // a wrapped list item
      list.items[list.items.length - 1] = list.items[list.items.length - 1].replace(/<\/li>$/, `<br>${inline(line.trim(), opts)}</li>`);
      continue;
    }
    flushList();
    para.push(line);
  }
  flushAll();
  return out.join('');
}

/** Inline Markdown on one line of text. */
export function inline(text, opts = {}) {
  const slots = [];
  const keep = (html) => `\u0000${slots.push(html) - 1}\u0000`;
  let s = String(text ?? '');

  // code spans first — nothing inside them is Markdown
  s = s.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${esc(c)}</code>`));
  // images
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => {
    const uri = opts.imageSrc?.(src) ?? null;
    if (uri) return keep(`<img class="th-img" src="${esc(uri)}" alt="${esc(alt)}" data-asset="${esc(src)}" loading="lazy">`);
    return keep(`<span class="th-img-missing" data-asset="${esc(src)}" data-alt="${esc(alt)}">${esc(alt || src)}</span>`);
  });
  // links
  s = s.replace(/\[((?:\\.|[^\]\\])+)\]\(([^)\s]+)\)/g, (m, label, href) => {
    const url = SAFE_URL.test(href) ? href : asUrl(href);
    if (!url) return keep(esc(m));
    const inner = inline(label.replace(/\\([[\]])/g, '$1'), opts);
    return keep(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${inner}</a>`);
  });
  // note references (before the escapes and bare URLs)
  if (opts.renderRef) s = s.replace(refRe(), (m) => keep(opts.renderRef(parseNoteRef(m), { block: false })));
  // \x escapes
  s = s.replace(/\\([\\`*_[\]()#~!>+.-])/g, (_, c) => keep(esc(c)));
  // bare URLs
  s = s.replace(/\bhttps?:\/\/[^\s<>"'\u0000]+[^\s<>"'.,;:!?)\]\u0000]/gi,
    (u) => keep(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`));

  s = esc(s);
  s = s.replace(/\*\*(?=\S)([^*]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__(?=\S)([^_]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?=\S)([^*]+?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_(?=\S)([^_]+?)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~(?=\S)([^~]+?)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, k) => slots[+k]);
}

/**
 * The same Markdown as the composer's DOM (src/threads/rich-md.js turns it
 * back): one `<div>` per line (a blank line = `<div><br></div>`), lists as
 * `<ul>`/`<ol>`, tasks as `<ul class="th-ed-tasks">` with `data-done` on each
 * `<li>` (the box is drawn by CSS), quotes, `<pre>` code, inline as
 * `inline()` renders it (images keep `data-asset`).
 */
export function editorHtml(body, opts = {}) {
  const lines = String(body ?? '').split('\n');
  const out = [];
  let list = null;
  let quote = [];
  const flushList = () => {
    if (list) out.push(`<${list.tag}${list.tasks ? ' class="th-ed-tasks"' : ''}>${list.items.join('')}</${list.tag}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${editorHtml(quote.join('\n'), { ...opts, noTasks: true })}</blockquote>`);
    quote = [];
  };
  const cell = (s) => inline(s, opts) || '<br>';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      flushList(); flushQuote();
      const code = [];
      for (i++; i < lines.length && !/^\s*(```|~~~)/.test(lines[i]); i++) code.push(lines[i]);
      out.push(`<pre>${esc(code.join('\n')) || '<br>'}</pre>`);
      continue;
    }
    if (/^>\s?/.test(line)) { flushList(); quote.push(line.replace(/^>\s?/, '')); continue; }
    flushQuote();
    const task = !opts.noTasks && /^\s*(?:[-*+]\s+|\d+[.)]\s+)?\[([ xX])\](\s+|$)(.*)$/.exec(line);
    if (task) {
      if (!list || !list.tasks) { flushList(); list = { tag: 'ul', items: [], tasks: true }; }
      list.items.push(`<li data-done="${task[1] !== ' '}">${cell(task[3])}</li>`);
      continue;
    }
    const item = /^\s*([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      const tag = /\d/.test(item[1]) ? 'ol' : 'ul';
      if (!list || list.tag !== tag || list.tasks) { flushList(); list = { tag, items: [] }; }
      list.items.push(`<li>${cell(item[2])}</li>`);
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      list.items[list.items.length - 1] = list.items[list.items.length - 1].replace(/<\/li>$/, `<br>${inline(line.trim(), opts)}</li>`);
      continue;
    }
    flushList();
    out.push(`<div>${cell(line)}</div>`);
  }
  flushList(); flushQuote();
  return out.join('') || '<div><br></div>';
}

/** Plain text of a line of Markdown (search, previews, the band's tooltip). */
export function plainText(text) {
  return String(text ?? '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '[$1]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(refRe(), '↪')
    .replace(/[*_~`]+/g, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
    .replace(/^\s*\[[ xX]\]\s*/, '')
    .trim();
}
