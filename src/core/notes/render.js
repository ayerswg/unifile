/**
 * {notes} — the OUTLINER renderer (pure: marked only, no DOM; `test/notes.test.mjs`).
 *
 * The page is the outline drawn the Roam way: a bullet per block, children
 * nested with a guide line, a caret to collapse a block with children, the
 * dot to zoom into it.  Every block's content is inline Markdown (bold,
 * italic, code, links, images) plus the reference vocabulary:
 *
 *   [[Page]] #tag #[[tag]] [label]([[Page]])  → <a class="rm-ref">   (`is-tag`; `is-missing` = no page yet)
 *   ((uid))                                   → <span class="rm-bref"> holding the referenced block's text
 *   {{embed: ((uid))}}                        → <div class="rm-embed"> with the block AND its children
 *   {{[[TODO]]}} / [ ]                        → <button class="rm-check"> (the page flips the text)
 *   - # Heading                               → the content as a heading (rm-h1 … rm-h3)
 *
 * Every `<li class="rm-block">` carries `data-doc-from/to` (its own lines),
 * `data-text-from/to` (its content) and `data-line`, so the preview's
 * click-back, the inline editor and the search marks know where it lives in
 * the text.  Resolution needs the workspace index; the renderer reads it from
 * a per-call context so embeds and linked references render in THEIR page's
 * context.  Not sanitised here — the DSL runs DOMPurify (a Node test has no
 * DOM); nothing here emits user text unescaped.
 */

import { Marked } from 'marked';
import {
  PAGE_REF_RE, BLOCK_REF_RE, EMBED_RE, TASK_RE, plainText, ancestors, listValue,
} from './parse.js';

export function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------------------
// The render context
// ---------------------------------------------------------------------------

const ctx = {
  index: null, pageId: null, depth: 0, embedStack: [],
  collapsed: null,     // Set of block keys folded in the view (uid, else `line:<n>`)
  editable: false,     // the open page: bullets zoom, content edits
};

function withContext(patch, fn) {
  const prev = { ...ctx };
  Object.assign(ctx, patch);
  try { return fn(); } finally { Object.assign(ctx, prev); }
}

/** A block's key in the collapsed set. */
export function blockKey(b) { return b.id ? b.id : `line:${b.line}`; }

// ---------------------------------------------------------------------------
// Inline extensions
// ---------------------------------------------------------------------------

function refHtml(target, label, { tag = false } = {}) {
  const page = ctx.index?.resolve(target) ?? null;
  const cls = ['rm-ref', tag ? 'is-tag' : '', page ? '' : 'is-missing'].filter(Boolean).join(' ');
  const title = page ? page.title : `“${target}” — no page yet (click to create it)`;
  return `<a class="${cls}" href="#" title="${esc(title)}" data-target="${esc(target)}"${page ? ` data-page="${esc(page.id)}"` : ''}>${label}</a>`;
}

const pageRefExt = {
  name: 'rmPageRef', level: 'inline',
  start(src) {
    const re = new RegExp(PAGE_REF_RE.source, 'u');
    const m = re.exec(src); if (!m) return undefined;
    return m[1] != null || m[2] != null ? m.index : m.index + m[3].length;
  },
  tokenizer(src) {
    let m = /^\[([^\[\]]+)\]\(\[\[([^\[\]]+?)\]\]\)/.exec(src);
    if (m) return { type: 'rmPageRef', raw: m[0], target: m[2].trim(), label: m[1], tag: false };
    m = /^\[\[([^\[\]]+?)\]\]/.exec(src);
    if (m) { const [t, a] = m[1].split('|'); return { type: 'rmPageRef', raw: m[0], target: t.trim(), label: (a ?? t).trim(), tag: false }; }
    m = /^#\[\[([^\[\]]+?)\]\]/.exec(src);
    if (m) return { type: 'rmPageRef', raw: m[0], target: m[1].trim(), label: '#' + m[1].trim(), tag: true };
    m = /^#([\p{L}_][\p{L}\p{N}_/-]*)/u.exec(src);
    if (m) { const t = m[1].replace(/\/+$/, ''); return { type: 'rmPageRef', raw: '#' + t, target: t, label: '#' + t, tag: true }; }
    return undefined;
  },
  renderer(tok) { return refHtml(tok.target, esc(tok.label), { tag: tok.tag }); },
};

const embedExt = {
  name: 'rmEmbed', level: 'inline',
  start(src) { const m = new RegExp(EMBED_RE.source).exec(src); return m ? m.index : undefined; },
  tokenizer(src) {
    const m = new RegExp('^' + EMBED_RE.source).exec(src);
    return m ? { type: 'rmEmbed', raw: m[0], uid: m[1] } : undefined;
  },
  renderer(tok) {
    const hit = ctx.index?.block(tok.uid) ?? null;
    if (!hit) return `<span class="rm-bref is-missing" title="No block ^${esc(tok.uid)} in the workspace">{{embed: ((${esc(tok.uid)}))}}</span>`;
    const key = `${hit.page.id}:${hit.block.from}`;
    if (ctx.depth >= 3 || ctx.embedStack.includes(key)) return `<span class="rm-bref is-missing">(embeds itself)</span>`;
    const inner = withContext({ pageId: hit.page.id, depth: ctx.depth + 1, embedStack: [...ctx.embedStack, key], editable: false }, () => renderBlock(hit.block));
    return `<div class="rm-embed" data-page="${esc(hit.page.id)}" data-uid="${esc(tok.uid)}" data-from="${hit.block.from}" data-to="${hit.block.to}">`
      + `<div class="rm-embed-src"><a class="rm-ref" href="#" data-page="${esc(hit.page.id)}" data-target="${esc(hit.page.title)}">${esc(hit.page.title)}</a></div>`
      + `<ul class="rm-list">${inner}</ul></div>`;
  },
};

const blockRefExt = {
  name: 'rmBlockRef', level: 'inline',
  start(src) { const m = new RegExp(BLOCK_REF_RE.source).exec(src); return m ? m.index : undefined; },
  tokenizer(src) {
    const m = new RegExp('^' + BLOCK_REF_RE.source).exec(src);
    return m ? { type: 'rmBlockRef', raw: m[0], uid: m[1] } : undefined;
  },
  renderer(tok) {
    const hit = ctx.index?.block(tok.uid) ?? null;
    if (!hit) return `<span class="rm-bref is-missing" title="No block ^${esc(tok.uid)} in the workspace">((${esc(tok.uid)}))</span>`;
    const key = `${hit.page.id}:${hit.block.from}`;
    const inner = ctx.depth >= 3 || ctx.embedStack.includes(key)
      ? esc(plainText(hit.block.content))
      : withContext({ pageId: hit.page.id, depth: ctx.depth + 1, embedStack: [...ctx.embedStack, key] }, () => contentHtml(hit.block));
    return `<span class="rm-bref" data-uid="${esc(tok.uid)}" data-page="${esc(hit.page.id)}" data-from="${hit.block.from}" data-to="${hit.block.to}" title="${esc(hit.page.title)} — click to open the block">${inner}</span>`;
  },
};

export const md = new Marked({ gfm: true, breaks: true });
md.use({ extensions: [embedExt, blockRefExt, pageRefExt] });

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

/** The inline HTML of a block's content (task macro and heading marks stripped). */
export function contentHtml(b) {
  let text = b.content;
  if (b.code) return md.parse(text);
  if (b.task) text = text.slice(b.taskLen ?? 0);
  if (b.heading) text = text.replace(/^#{1,3}\s+/, '');
  if (!text.trim()) return '';
  // A fenced code block inside a bullet (continuation lines)
  if (/^```/.test(text)) return md.parse(text);
  return md.parseInline(text);
}

/** One `<li class="rm-block">` with its children. */
export function renderBlock(b) {
  const key = blockKey(b);
  const folded = !!ctx.collapsed?.has(key);
  const kids = b.children.length;
  const cls = ['rm-block', kids ? 'has-children' : '', folded ? 'is-collapsed' : '', b.bare ? 'is-bare' : '', b.code ? 'is-code' : ''].filter(Boolean).join(' ');
  const refs = b.id && ctx.index ? ctx.index.refCount(b.id) : 0;
  const check = b.task ? `<button type="button" class="rm-check${b.task === 'x' ? ' is-checked' : ''}" role="checkbox" aria-checked="${b.task === 'x'}" data-checked="${b.task === 'x' ? 1 : 0}"></button>` : '';
  const content = contentHtml(b);
  const hcls = b.heading ? ` rm-h${b.heading}` : '';
  return `<li class="${cls}" data-line="${b.line}" data-key="${esc(key)}"${b.id ? ` data-uid="${esc(b.id)}"` : ''} data-doc-from="${b.from}" data-doc-to="${b.to}" data-text-from="${b.textFrom}" data-text-to="${b.textTo}">`
    + `<div class="rm-row">`
    + (kids ? `<button type="button" class="rm-toggle" aria-label="${folded ? 'Expand' : 'Collapse'}" title="${folded ? 'Expand' : 'Collapse'}"></button>` : '')
    + `<button type="button" class="rm-bullet" title="${ctx.editable ? 'Zoom in' : 'Open here'}" aria-label="Zoom into this block"><span class="rm-dot"></span></button>`
    + `<div class="rm-content${hcls}${b.task === 'x' ? ' is-done' : ''}">${check}${content || '<span class="rm-empty"></span>'}</div>`
    + (refs ? `<span class="rm-refcount" title="${refs} ${refs === 1 ? 'reference' : 'references'} to this block">${refs}</span>` : '')
    + `</div>`
    + (kids ? `<ul class="rm-children rm-list">${b.children.map(renderBlock).join('')}</ul>` : '')
    + `</li>`;
}

/** A list of sibling blocks. */
export function renderList(blocks) {
  return `<ul class="rm-list">${blocks.map(renderBlock).join('')}</ul>`;
}

/**
 * The open page's outline: the whole page, or — zoomed — one block as the
 * root with its ancestors as breadcrumbs.
 * @param {object} page   an index page ({ note, title, id })
 * @param {object} opts   { index, collapsed, zoom: Block|null, editable }
 */
export function renderOutline(page, { index = null, collapsed = null, zoom = null, editable = true } = {}) {
  return withContext({ index, pageId: page.id, depth: 0, embedStack: [], collapsed, editable }, () => {
    if (zoom) {
      const crumbs = [{ label: page.title, line: -1 }, ...ancestors(zoom).map(a => ({ label: plainText(a.content) || '…', line: a.line }))];
      const crumbHtml = `<nav class="rm-crumbs">${crumbs.map(c => `<a class="rm-crumb" href="#" data-line="${c.line}">${esc(c.label)}</a>`).join('<span class="rm-crumb-sep">›</span>')}</nav>`;
      const zoomKey = blockKey(zoom);
      const wasFolded = collapsed?.has(zoomKey);
      if (wasFolded) collapsed.delete(zoomKey);       // the zoomed block always shows its children
      const html = `<ul class="rm-list is-zoom-root">${renderBlock(zoom)}</ul>`;
      if (wasFolded) collapsed.add(zoomKey);
      return crumbHtml + html;
    }
    if (!page.note.roots.length) return `<ul class="rm-list"><li class="rm-block is-placeholder" data-line="-1"><div class="rm-row"><button type="button" class="rm-bullet"><span class="rm-dot"></span></button><div class="rm-content"><span class="rm-empty"></span></div></div></li></ul>`;
    return renderList(page.note.roots);
  });
}

/** The properties table (front matter other than title/aliases). */
export function renderProperties(note, { index = null, pageId = null } = {}) {
  const rows = [];
  for (const [k, v] of note.properties) {
    if (v == null || v === '' || typeof v === 'object') continue;
    const val = k === 'tags'
      ? listValue(v).map(t => withContext({ index, pageId }, () => refHtml(t.replace(/^#/, ''), '#' + esc(t.replace(/^#/, '')), { tag: true }))).join(' ')
      : withContext({ index, pageId }, () => md.parseInline(String(v)));
    rows.push(`<tr><th>${esc(k)}</th><td>${val}</td></tr>`);
  }
  return rows.length ? `<table class="rm-props"><tbody>${rows.join('')}</tbody></table>` : '';
}

/** Breadcrumbs for a referenced block: `Page › parent › …` (plain text). */
function crumbsHtml(page, crumbs) {
  const parts = [`<a class="rm-ref-page" href="#" data-page="${esc(page.id)}">${esc(page.title)}</a>`];
  for (const a of crumbs) parts.push(`<span class="rm-ref-crumb">${esc(plainText(a.content).slice(0, 60) || '…')}</span>`);
  return `<div class="rm-ref-crumbs">${parts.join('<span class="rm-crumb-sep">›</span>')}</div>`;
}

/**
 * LINKED REFERENCES + UNLINKED REFERENCES for a page.
 */
export function renderReferences(index, pageId) {
  if (!index) return '';
  const page = index.page(pageId);
  const back = index.backlinks(pageId);
  const mentions = index.unlinkedMentions(pageId);
  let html = `<section class="rm-refs${back.length ? '' : ' is-empty'}">`;
  html += `<h2 class="rm-refs-h">${back.length} Linked ${back.length === 1 ? 'Reference' : 'References'}</h2>`;
  if (!back.length) html += `<p class="rm-refs-note">Blocks in other pages that write <code>[[${esc(page?.title ?? '')}]]</code>, <code>#${esc(page?.title ?? '')}</code> or reference one of this page's blocks show up here.</p>`;
  let lastPage = null;
  for (const b of back) {
    if (b.page.id !== lastPage) {
      if (lastPage) html += '</div>';
      html += `<div class="rm-ref-group">`;
      lastPage = b.page.id;
    }
    const inner = withContext({ index, pageId: b.page.id, depth: 1, embedStack: [], collapsed: null, editable: false }, () => renderBlock(b.block));
    html += `<div class="rm-ref-item" data-page="${esc(b.page.id)}" data-from="${b.block.from}" data-to="${b.block.to}">${crumbsHtml(b.page, b.crumbs)}<ul class="rm-list">${inner}</ul></div>`;
  }
  if (lastPage) html += '</div>';
  if (mentions.length) {
    html += `<details class="rm-unlinked"><summary>${mentions.length} Unlinked ${mentions.length === 1 ? 'Reference' : 'References'}</summary>`;
    for (const m of mentions) {
      let s = '', p = 0;
      const text = m.block.content;
      for (const r of m.matches) {
        s += esc(text.slice(p, r.from - m.block.textFrom)) + `<mark class="rm-mention">${esc(text.slice(r.from - m.block.textFrom, r.to - m.block.textFrom))}</mark>`;
        p = r.to - m.block.textFrom;
      }
      s += esc(text.slice(p));
      html += `<div class="rm-ref-item rm-ref-mention" data-page="${esc(m.page.id)}" data-from="${m.block.from}" data-to="${m.block.to}">${crumbsHtml(m.page, m.crumbs)}`
        + `<div class="rm-ref-text">${s}</div>`
        + `<button type="button" class="rm-link-btn" data-act="link-mention" data-page="${esc(m.page.id)}" data-from="${m.matches[0].from}" data-to="${m.matches[0].to}" title="Turn the mention into a reference">Link</button></div>`;
    }
    html += '</details>';
  }
  return html + '</section>';
}

/** The text of a block's task flipped: a change over the block's content start. */
export function toggleTask(block) {
  const m = TASK_RE.exec(block.content);
  const macro = m && (m[1] || m[2]);
  const done = block.task === 'x';
  const insert = macro ? (done ? '{{[[TODO]]}} ' : '{{[[DONE]]}} ') : (done ? '[ ] ' : '[x] ');
  return { from: block.textFrom, to: block.textFrom + (m ? m[0].length : 0), insert };
}

/** The CSS a standalone HTML export carries. */
export const NOTES_EXPORT_CSS = `
body { font: 16px/1.55 -apple-system, system-ui, sans-serif; color: #1a1a1a; background: #fff; max-width: 760px; margin: 40px auto; padding: 0 20px; }
h1.rm-title { font-size: 2em; margin: 0 0 .5em; }
.rm-props { border-collapse: collapse; margin: 0 0 1.5em; font-size: .92em; }
.rm-props th { text-align: left; color: #707070; font-weight: 500; padding: 3px 18px 3px 0; vertical-align: top; }
ul.rm-list { list-style: none; margin: 0; padding: 0; }
ul.rm-children { margin-left: 11px; padding-left: 18px; border-left: 1px solid #e6e6e6; }
.rm-row { display: flex; align-items: flex-start; gap: 6px; padding: 2px 0; }
.rm-toggle { display: none; }
.rm-bullet { flex: 0 0 auto; width: 18px; height: 24px; border: 0; background: none; padding: 0; display: flex; align-items: center; justify-content: center; }
.rm-dot { width: 6px; height: 6px; border-radius: 50%; background: #9a9a9a; display: block; }
.rm-content { flex: 1; min-width: 0; }
.rm-h1 { font-size: 1.5em; font-weight: 700; } .rm-h2 { font-size: 1.25em; font-weight: 700; } .rm-h3 { font-size: 1.1em; font-weight: 600; }
.rm-ref { color: #1a8cf5; text-decoration: none; } .rm-ref.is-tag { background: rgba(26,140,245,.1); border-radius: 4px; padding: 0 .3em; }
.rm-ref.is-missing { color: #8a8a8a; }
.rm-bref { border-bottom: 1px solid rgba(26,140,245,.4); } .rm-bref.is-missing { color: #8a8a8a; font-family: ui-monospace, monospace; font-size: .85em; }
.rm-embed { border-left: 3px solid rgba(26,140,245,.4); background: rgba(0,0,0,.03); padding: 6px 10px; margin: 4px 0; border-radius: 4px; }
.rm-embed-src { font-size: .78em; color: #707070; }
.rm-check { width: 15px; height: 15px; border: 1.5px solid #8a8a8a; border-radius: 3px; background: #fff; vertical-align: -2px; margin-right: 6px; padding: 0; }
.rm-check.is-checked { background: #1a8cf5; border-color: #1a8cf5; } .rm-content.is-done { color: #8a8a8a; text-decoration: line-through; }
.rm-refcount { font-size: .75em; color: #1a8cf5; background: rgba(26,140,245,.12); border-radius: 10px; padding: 0 6px; margin-left: 4px; }
.rm-refs { margin-top: 3em; padding-top: 1em; border-top: 1px solid #e4e4e4; }
.rm-refs-h { font-size: .85em; color: #707070; font-weight: 600; margin: 0 0 .8em; }
.rm-ref-item { margin: .6em 0 1em; }
.rm-ref-crumbs { font-size: .8em; color: #707070; margin-bottom: 2px; } .rm-ref-page { color: inherit; font-weight: 600; text-decoration: none; }
.rm-crumb-sep { margin: 0 .4em; color: #b0b0b0; }
.rm-ref-text { white-space: pre-wrap; }
.rm-link-btn { display: none; }
pre, code { font-family: ui-monospace, Menlo, monospace; font-size: .9em; }
pre { background: rgba(0,0,0,.05); padding: 10px 12px; border-radius: 6px; overflow: auto; }
img { max-width: 100%; }
`;

/** A standalone HTML document for the export. */
export function noteDocument({ title, propsHtml = '', bodyHtml, refsHtml = '' }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${NOTES_EXPORT_CSS}</style></head>
<body><article class="rm-page"><h1 class="rm-title">${esc(title)}</h1>${propsHtml}${bodyHtml}${refsHtml}</article></body></html>`;
}
