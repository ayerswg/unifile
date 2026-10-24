/**
 * {notes} — the OUTLINE parser (pure, no DOM, `test/notes.test.mjs`).
 *
 * A note is a Roam-style outline: every line is a BLOCK (a bullet), and
 * indentation nests blocks under blocks.  The text IS the outline:
 *
 *   ---
 *   title: Project Alpha
 *   ---
 *   - Goals #work
 *     - Ship the thing with [[Meeting Notes]]
 *       - a sub-point ^k3j9x2
 *     - {{[[TODO]]}} write the spec
 *   - Timeline
 *     - The key result: ((k3j9x2)) is referenced here
 *     - {{embed: ((k3j9x2))}}
 *
 * The vocabulary (Roam's):
 *   [[Page]]               a PAGE REFERENCE — by title, `aliases:` or file name
 *   #tag  #[[two words]]   the same thing: a tag IS a page reference
 *   [label]([[Page]])      an aliased page reference (also [[Page|label]])
 *   ((uid))                a BLOCK REFERENCE: the block's text shown in place
 *   {{embed: ((uid))}}     a BLOCK EMBED: the block with its children
 *   {{[[TODO]]}} / [ ]     a task;  {{[[DONE]]}} / [x] done
 *   ^uid                   the block's own id — the last thing on its line
 *   - # Heading            a block shown as a heading (h1 / ## h2 / ### h3)
 *
 * A line that is not a bullet is a top-level block of its own (a pasted
 * paragraph still reads); a line indented deeper than the bullet above it
 * CONTINUES that block (a soft line break); a fenced code block is one block.
 * Everything carries offsets into the text so the editor, the outliner's
 * inline editing, click-back and the search hits speak one coordinate system.
 */

import { parseGlobalFrontMatter } from '../front-matter.js';

export const PAGE_REF_RE = /\[\[([^\[\]]+?)\]\]|#\[\[([^\[\]]+?)\]\]|(^|[\s(])#([\p{L}_][\p{L}\p{N}_/-]*)/gu;
export const BLOCK_REF_RE = /\(\(([A-Za-z0-9][A-Za-z0-9_-]{2,})\)\)/g;
export const EMBED_RE = /\{\{(?:\[\[)?embed(?:\]\])?:\s*\(\(([A-Za-z0-9][A-Za-z0-9_-]{2,})\)\)\s*\}\}/g;
export const BLOCK_ID_RE = /(?:^|\s)\^([A-Za-z0-9][A-Za-z0-9_-]*)\s*$/;
export const TASK_RE = /^(?:\{\{\[\[(TODO|DONE)\]\]\}\}|\{\{(TODO|DONE)\}\}|\[( |x|X)\])\s?/;
export const BULLET_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

/** Normalise a title / alias / name for matching: case, whitespace, dashes. */
export function normKey(s) {
  return String(s ?? '').trim().toLowerCase().replace(/[\s_-]+/g, ' ');
}

/** A property value that may be a list: `a, b`, `[a, b]`, a single value. */
export function listValue(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v.map(String).map(s => s.trim()).filter(Boolean);
  const s = String(v).trim().replace(/^\[|\]$/g, '');
  return s.split(',').map(x => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
}

/** Code (fences + inline spans) → spaces of the same length, so refs inside it are ignored. */
export function maskCode(text) {
  const lines = text.split('\n');
  let fence = null;
  const out = [];
  for (const line of lines) {
    const fm = /^\s*(?:[-*+]\s+)?(```+|~~~+)/.exec(line);
    if (fence) {
      out.push(' '.repeat(line.length));
      if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length) fence = null;
      continue;
    }
    if (fm) { fence = fm[1]; out.push(' '.repeat(line.length)); continue; }
    out.push(line.replace(/(`+)[^`]*?\1/g, m => ' '.repeat(m.length)));
  }
  return out.join('\n');
}

/**
 * Parse the body into the outline.
 *
 * @param {string} text   the whole document
 * @param {number} base   where the body starts (after the front matter)
 * @returns {{ roots: Block[], blocks: Block[] }}  roots = top level; blocks = every block in document order
 *
 * A Block: { line (0-based, in the whole document), indent (columns), depth, from, to (the block's
 * OWN lines, continuation included, trailing whitespace trimmed), textFrom/textTo (the content
 * after the marker, before a trailing `^uid`), content (that text — continuation lines joined with
 * '\n', their indent stripped), id (uid|null), task (null|' '|'x'), heading (0-3), bare (not a
 * bullet), code (a fenced block), children, parent (Block|null), subtreeTo (the end of the last
 * descendant) }
 */
export function parseOutline(text, base = 0) {
  const src = String(text ?? '').slice(base);
  const lines = src.split('\n');
  const roots = [], blocks = [];
  const stack = [];            // open blocks by depth
  let pos = base;
  let lineNo = src === String(text ?? '') ? 0 : String(text).slice(0, base).split('\n').length - 1;
  let cur = null;              // the block continuation lines attach to
  let fence = null;

  const finish = (b) => {
    const raw = String(text).slice(b.from, b.to);
    const trimmed = raw.replace(/\s+$/, '');
    b.to = Math.max(b.textFrom, b.from + trimmed.length);     // never below the marker (`- ` keeps its space)
    const own = b.lines.map((l, i) => i === 0 ? l.text : l.text.slice(Math.min(l.indent, b.contIndent))).join('\n');
    let content = own;
    if (!b.code) {
      const idm = BLOCK_ID_RE.exec(content.split('\n').pop());
      if (idm) {
        b.id = idm[1];
        content = content.replace(/\s*\^[A-Za-z0-9][A-Za-z0-9_-]*\s*$/, '');
      }
      const tm = TASK_RE.exec(content);
      if (tm) { b.task = (tm[1] ?? tm[2]) ? ((tm[1] ?? tm[2]) === 'DONE' ? 'x' : ' ') : (tm[3] === ' ' ? ' ' : 'x'); b.taskLen = tm[0].length; }
      const hm = /^(#{1,3})\s+/.exec(content.slice(b.taskLen ?? 0));
      if (hm) b.heading = hm[1].length;
    }
    b.content = content;
    b.textTo = b.textFrom + content.length;
    delete b.lines; delete b.contIndent;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineFrom = pos;
    const lineNoHere = lineNo + i;
    pos += line.length + 1;
    const fm = /^(\s*)(?:[-*+]\s+)?(```+|~~~+)/.exec(line);

    if (fence) {
      cur.lines.push({ text: line, indent: /^\s*/.exec(line)[0].length });
      cur.to = lineFrom + line.length;
      if (fm && fm[2][0] === fence[0] && fm[2].length >= fence.length) { fence = null; }
      continue;
    }
    if (!line.trim()) continue;

    const bm = BULLET_RE.exec(line);
    const indent = (bm ? bm[1] : /^\s*/.exec(line)[0]).replace(/\t/g, '  ').length;

    // A continuation line: not a bullet, indented deeper than the open block's marker.
    if (!bm && cur && !cur.bare && indent > cur.indent) {
      cur.lines.push({ text: line, indent: /^\s*/.exec(line)[0].length });
      cur.to = lineFrom + line.length;
      if (fm) fence = fm[2];
      continue;
    }

    const b = {
      line: lineNoHere, indent, depth: 0, from: lineFrom, to: lineFrom + line.length,
      textFrom: lineFrom + (bm ? bm[0].length - bm[3].length : /^\s*/.exec(line)[0].length),
      textTo: 0, content: '', id: null, task: null, heading: 0, bare: !bm, code: !!fm,
      children: [], parent: null, subtreeTo: 0,
      lines: [{ text: bm ? bm[3] : line.trim(), indent: 0 }], contIndent: indent + 2,
    };
    if (fm) { fence = fm[2]; b.lines[0].text = bm ? bm[3] : line; }
    // Nesting: the parent is the nearest open block with a smaller indent.
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = b.bare ? null : (stack[stack.length - 1] ?? null);
    if (b.bare) stack.length = 0;
    b.parent = parent;
    b.depth = parent ? parent.depth + 1 : 0;
    if (parent) parent.children.push(b); else roots.push(b);
    blocks.push(b);
    stack.push(b);
    cur = b;
  }
  for (const b of blocks) finish(b);
  // subtreeTo: the end of the last descendant (a block with no children = its own end)
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i];
    b.subtreeTo = b.children.length ? b.children[b.children.length - 1].subtreeTo : b.to;
  }
  return { roots, blocks };
}

/** Every reference a block's content makes (offsets absolute). */
export function scanRefs(content, at, { masked = null } = {}) {
  const text = masked ?? maskCode(content);
  const pages = [], blockRefs = [], embeds = [];
  // embeds first so their ((uid)) is not also a plain reference
  EMBED_RE.lastIndex = 0;
  const embedSpans = [];
  for (let m; (m = EMBED_RE.exec(text));) {
    embeds.push({ uid: m[1], from: at + m.index, to: at + m.index + m[0].length });
    embedSpans.push([m.index, m.index + m[0].length]);
  }
  const inEmbed = (i) => embedSpans.some(([a, b]) => i >= a && i < b);
  BLOCK_REF_RE.lastIndex = 0;
  for (let m; (m = BLOCK_REF_RE.exec(text));) {
    if (inEmbed(m.index)) continue;
    blockRefs.push({ uid: m[1], from: at + m.index, to: at + m.index + m[0].length });
  }
  // aliased refs: [label]([[Page]])
  const aliasRe = /\[([^\[\]]+)\]\(\[\[([^\[\]]+?)\]\]\)/g;
  const aliasSpans = [];
  for (let m; (m = aliasRe.exec(text));) {
    pages.push({ target: m[2].trim(), alias: m[1], tag: false, from: at + m.index, to: at + m.index + m[0].length });
    aliasSpans.push([m.index, m.index + m[0].length]);
  }
  const inAlias = (i) => aliasSpans.some(([a, b]) => i >= a && i < b);
  PAGE_REF_RE.lastIndex = 0;
  for (let m; (m = PAGE_REF_RE.exec(text));) {
    if (m[1] != null) {
      if (inAlias(m.index)) continue;
      const [target, alias] = m[1].split('|');
      pages.push({ target: target.trim(), alias: alias != null ? alias.trim() : null, tag: false, from: at + m.index, to: at + m.index + m[0].length });
    } else if (m[2] != null) {
      pages.push({ target: m[2].trim(), alias: null, tag: true, from: at + m.index, to: at + m.index + m[0].length });
    } else {
      const s = m.index + m[3].length;
      pages.push({ target: m[4].replace(/\/+$/, ''), alias: null, tag: true, from: at + s, to: at + s + 1 + m[4].length });
    }
  }
  pages.sort((a, b) => a.from - b.from);
  return { pages, blockRefs, embeds };
}

/**
 * Parse one note.
 * @returns {{ meta, bodyFrom, title, aliases, properties, roots, blocks, refs, blockIds }}
 *   refs = { pages: [{ target, alias, tag, from, to, block }], blockRefs: [{ uid, from, to, block }], embeds }
 *   blockIds = uid → block
 */
export function parseNote(text, { title } = {}) {
  const src = String(text ?? '');
  const { meta, bodyFrom } = parseGlobalFrontMatter(src);
  const { roots, blocks } = parseOutline(src, bodyFrom);
  const blockIds = {};
  const refs = { pages: [], blockRefs: [], embeds: [] };
  for (const b of blocks) {
    if (b.id && !blockIds[b.id]) blockIds[b.id] = b;
    if (b.code) continue;
    const r = scanRefs(b.content, b.textFrom);
    for (const p of r.pages) { p.block = b; refs.pages.push(p); }
    for (const x of r.blockRefs) { x.block = b; refs.blockRefs.push(x); }
    for (const e of r.embeds) { e.block = b; refs.embeds.push(e); }
  }
  // tags in the front matter are page references too
  for (const t of listValue(meta.tags)) refs.pages.push({ target: t.replace(/^#/, ''), alias: null, tag: true, from: 0, to: 0, block: null, property: true });
  const properties = Object.entries(meta).filter(([k]) => k !== 'title' && k !== 'aliases');
  return {
    meta, bodyFrom, title: String(meta.title || title || '').trim(), aliases: listValue(meta.aliases), properties,
    roots, blocks, refs, blockIds,
  };
}

/** The block whose own lines hold `pos`, else the deepest block whose subtree holds it; -1 → null. */
export function blockAt(blocks, pos) {
  let best = null;
  for (const b of blocks) {
    if (pos >= b.from && pos <= b.to) return b;
    if (pos >= b.from && pos <= b.subtreeTo) best = b;
  }
  return best;
}

/** The ancestors of a block, outermost first. */
export function ancestors(b) {
  const out = [];
  for (let p = b.parent; p; p = p.parent) out.unshift(p);
  return out;
}

/** A block's content as plain text: references reduced to their titles, markup stripped. */
export function plainText(content) {
  return String(content ?? '')
    .replace(TASK_RE, '')
    .replace(/^#{1,3}\s+/, '')
    .replace(EMBED_RE, '(embed)')
    .replace(/\[([^\[\]]+)\]\(\[\[[^\[\]]+?\]\]\)/g, '$1')
    .replace(/#?\[\[([^\[\]|]+?)(?:\|([^\[\]]+))?\]\]/g, (m, t, a) => a ?? t)
    .replace(/(^|[\s(])#([\p{L}_][\p{L}\p{N}_/-]*)/gu, '$1$2')
    .replace(/\(\(([A-Za-z0-9_-]+)\)\)/g, '(($1))')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ').trim();
}

/** A short random block id (7 chars, base36). */
export function newBlockId(rand = Math.random) {
  let s = '';
  while (s.length < 7) s += Math.floor(rand() * 36).toString(36);
  return s;
}

// ---------------------------------------------------------------------------
// Daily notes — Roam's page per day, titled `October 24th, 2026`
// ---------------------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** `October 24th, 2026` for a Date. */
export function dailyTitle(d = new Date()) {
  return `${MONTHS[d.getMonth()]} ${ordinal(d.getDate())}, ${d.getFullYear()}`;
}

/** The file name a daily page gets: `2026-10-24`. */
export function dailyName(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** `October 24th, 2026` → a Date (local), or null. */
export function parseDailyTitle(title) {
  const m = /^([A-Z][a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})$/.exec(String(title ?? '').trim());
  if (!m) return null;
  const mi = MONTHS.indexOf(m[1]);
  if (mi < 0) return null;
  return new Date(Number(m[3]), mi, Number(m[2]));
}

/** The daily title `offset` days from `now`. */
export function dailyTitleOffset(offset = 0, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return dailyTitle(d);
}

// ---------------------------------------------------------------------------
// Edits — the outliner's gestures as text changes (pure; the UI dispatches them)
// ---------------------------------------------------------------------------

/** The source lines a block's content serialises to, at `indent` columns. */
export function blockSource(content, indent, { id = null, bare = false } = {}) {
  const pad = ' '.repeat(indent);
  const lines = String(content ?? '').split('\n');
  const first = (bare ? pad : pad + '- ') + lines[0];
  const rest = lines.slice(1).map(l => pad + (bare ? '' : '  ') + l);
  const out = [first, ...rest];
  if (id) out[out.length - 1] += ' ^' + id;
  return out.join('\n');
}

/** Replace a block's own text (not its children): `{ from, to, insert }`. */
export function setBlockContent(block, content) {
  return { from: block.from, to: block.to, insert: blockSource(content, block.indent, { id: block.id, bare: block.bare }) };
}

/** A new sibling bullet right after a block's subtree: the change + where its content starts. */
export function insertSiblingAfter(text, block, content = '') {
  const at = block.subtreeTo;
  const insert = '\n' + blockSource(content, block.indent);
  return { from: at, to: at, insert, caret: at + 1 + block.indent + 2 + content.length };
}

/** A new first child under a block. */
export function insertChild(text, block, content = '') {
  const at = block.to;
  const indent = block.indent + 2;
  const insert = '\n' + blockSource(content, indent);
  return { from: at, to: at, insert, caret: at + 1 + indent + 2 + content.length };
}

/** Indent a block and its subtree by two columns (null when it has no previous sibling). */
export function indentBlock(text, block) {
  const sibs = block.parent ? block.parent.children : null;
  if (sibs && sibs.indexOf(block) === 0) return null;
  if (!sibs) {
    // top level: needs a previous top-level bullet
    const prev = _prevTopLevel(text, block);
    if (!prev) return null;
  }
  return _shiftLines(text, block.from, block.subtreeTo, 2);
}

/** Outdent a block (and subtree) by its parent's step; null at top level. Following siblings become its children. */
export function outdentBlock(text, block) {
  if (!block.parent) return null;
  const step = block.indent - block.parent.indent;
  return _shiftLines(text, block.from, block.subtreeTo, -step);
}

/** Delete a block's own line(s) (not its children — they move up a level). */
export function deleteBlock(text, block) {
  const from = block.from > 0 ? block.from - 1 : block.from;   // take the preceding newline
  const to = block.from > 0 ? block.to : Math.min(text.length, block.to + 1);
  const changes = [{ from, to, insert: '' }];
  if (block.children.length) {
    const shift = _shiftLines(text, block.children[0].from, block.subtreeTo, -(block.children[0].indent - block.indent));
    changes.push(...shift.changes);
  }
  return { changes };
}

function _prevTopLevel(text, block) {
  const before = text.slice(0, block.from);
  return /(^|\n)\s*(?:[-*+]|\d+[.)])\s/.test(before);
}

function _shiftLines(text, from, to, delta) {
  const changes = [];
  let ls = text.lastIndexOf('\n', from - 1) + 1;
  while (ls <= to && ls <= text.length) {
    let le = text.indexOf('\n', ls); if (le < 0) le = text.length;
    const line = text.slice(ls, le);
    if (line.trim()) {
      if (delta > 0) changes.push({ from: ls, to: ls, insert: ' '.repeat(delta) });
      else {
        const have = /^ */.exec(line)[0].length;
        const cut = Math.min(have, -delta);
        if (cut) changes.push({ from: ls, to: ls + cut, insert: '' });
      }
    }
    if (le >= text.length) break;
    ls = le + 1;
  }
  return { changes };
}
