/**
 * {notes} DSL plugin — a Roam-style outliner on the standard shell.
 *
 * A note is a page: an OUTLINE of blocks (bullets), nested by indentation —
 * the text IS the outline.  The WORKSPACE is every note of this app in the
 * library, and the DSL is cross-file aware: `[[Page]]` / `#tag` reference other
 * pages (a tag is a page), `((uid))` references any block in the workspace,
 * `{{embed: ((uid))}}` embeds one with its children, and every page ends with
 * its LINKED REFERENCES (the referencing blocks with breadcrumbs and children)
 * and UNLINKED REFERENCES.  `wholeDocument: true`: preview.js hands render()
 * the full text.
 *
 * THE RENDERED PAGE IS THE OUTLINER (Roam's one surface): click a block's text
 * to edit it in place (a textarea; Enter = next block, Tab / Shift-Tab nest
 * and un-nest, Backspace on an empty block removes it, ↑ ↓ move between
 * blocks, Esc leaves; `[[`, `#` and `((` open a picker), click the dot to
 * ZOOM into a block (breadcrumbs lead back), the caret to fold it, the box to
 * tick a task.  Shift-click a reference to open it in the right SIDEBAR.
 * Every gesture is a text change dispatched through `dsl-edit`, so it lands in
 * the editor's undo history and the text pane shows the same outline.
 *
 *   core/notes/parse.js    the outline, the references, the edit primitives
 *   core/notes/index.js    the workspace index: resolution, backlinks, graph
 *   core/notes/search.js   Find or Create Page
 *   core/notes/graph.js    the force layout
 *   core/notes/render.js   the outline's HTML
 *   ui/notes-search.js     the Mod-k palette;  ui/notes-graph.js  the graph canvas
 *
 * Navigation goes through two app-level events (app.js): `open-record`
 * ({ id, hit, pane }) and `create-document` ({ title, content }).  DAILY NOTES:
 * the Today button / Mod-Shift-d opens (creating) the page `October 24th, 2026`.
 */

import DOMPurify from 'dompurify';
import { markdown as cmMarkdown, markdownLanguage, markdownKeymap } from '@codemirror/lang-markdown';
import { keymap, EditorView, Decoration, ViewPlugin } from '@codemirror/view';
import { EditorState, StateField, StateEffect, RangeSetBuilder, Prec } from '@codemirror/state';
import { linter } from '@codemirror/lint';
import { registerDSL } from './registry.js';
import { state } from '../ui/state.js';
import { getFrontMatterRange } from '../core/front-matter.js';
import { schemaCompletions } from '../core/fm-schema.js';
import { formatShortcut } from '../core/keys.js';
import {
  parseNote, PAGE_REF_RE, BLOCK_REF_RE, newBlockId, normKey, plainText, blockAt,
  dailyTitleOffset, setBlockContent, blockSource, indentBlock, outdentBlock, deleteBlock,
} from '../core/notes/parse.js';
import { buildIndex } from '../core/notes/index.js';
import { highlightRanges } from '../core/notes/search.js';
import {
  renderOutline, renderReferences, renderProperties, toggleTask, noteDocument, esc, blockKey,
} from '../core/notes/render.js';
import { NotesSearch } from '../ui/notes-search.js';
import { NotesGraph } from '../ui/notes-graph.js';

// ---------------------------------------------------------------------------
// The workspace index
// ---------------------------------------------------------------------------

const _ws = { index: null, at: 0, docs: [], cache: new Map() };
let _wsPromise = null;

export function currentPageId() {
  return state.library ? (state.docId ?? 'self') : 'self';
}

function _docsFromRecords(records) {
  const cur = currentPageId();
  const docs = [];
  for (const r of records) {
    const text = r.id === cur ? (state.currentContent ?? '') : String(r.data?.currentContent ?? '');
    docs.push({ id: r.id, title: r.title, apiName: r.apiName ?? null, updatedAt: r.updatedAt ?? 0, text });
  }
  if (!docs.some(d => d.id === cur)) {
    docs.push({ id: cur, title: state.title, apiName: state.data?.apiName ?? null, updatedAt: Date.now(), text: state.currentContent ?? '' });
  }
  return docs;
}

function _indexFrom(docs) {
  const seen = new Set();
  for (const d of docs) {
    seen.add(d.id);
    const c = _ws.cache.get(d.id);
    if (c && c.text === d.text && c.title === d.title) d.note = c.note;
    else { d.note = parseNote(d.text, { title: d.title }); _ws.cache.set(d.id, { text: d.text, title: d.title, note: d.note }); }
  }
  for (const id of [..._ws.cache.keys()]) if (!seen.has(id)) _ws.cache.delete(id);
  return buildIndex(docs);
}

export async function refreshWorkspace() {
  if (_wsPromise) return _wsPromise;
  _wsPromise = (async () => {
    let records = [];
    if (state.library) { try { records = await state.library.list(); } catch { records = []; } }
    _ws.docs = _docsFromRecords(records);
    _ws.index = _indexFrom(_ws.docs);
    _ws.at = Date.now();
    state.emit('notes-index', _ws.index);
    return _ws.index;
  })();
  try { return await _wsPromise; } finally { _wsPromise = null; }
}

async function _ensureIndex() {
  if (!_ws.index || Date.now() - _ws.at > 1500) return refreshWorkspace();
  return liveIndex();
}

/** The index rebuilt around the open document's current text (no library read). */
export function liveIndex() {
  if (!_ws.index) return null;
  const cur = currentPageId();
  const docs = _ws.docs.map(d => d.id === cur ? { ...d, title: state.title, text: state.currentContent ?? '' } : d);
  if (!docs.some(d => d.id === cur)) docs.push({ id: cur, title: state.title, apiName: state.data?.apiName ?? null, updatedAt: Date.now(), text: state.currentContent ?? '' });
  _ws.index = _indexFrom(docs);
  return _ws.index;
}

export function getIndex() { return _ws.index; }

state.on('document-change', () => { _ws.at = 0; _zoom = null; _edit = null; refreshWorkspace(); });
state.on('saved', () => { _ws.at = 0; });
state.on('library-change', () => { _ws.at = 0; });

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

const _hist = { stack: [], pos: -1, navigating: false };
state.on('document-change', ({ docId }) => {
  const id = docId ?? 'self';
  if (_hist.navigating) { _hist.navigating = false; return; }
  if (_hist.stack[_hist.pos] === id) return;
  _hist.stack = _hist.stack.slice(0, _hist.pos + 1);
  _hist.stack.push(id); _hist.pos = _hist.stack.length - 1;
});

function _isMobile() { return window.matchMedia('(max-width: 640px)').matches; }
function _mobilePane() { return document.getElementById('unifile-app')?.dataset.mobilePane ?? null; }
function _paneKeep() { return _isMobile() && _mobilePane() === 'render' ? 'render' : undefined; }

/** Open a page (another note, or this one at a range). `side` = the right sidebar. */
export function openPage(id, hit = null, { pane, side = false } = {}) {
  if (side && !_isMobile()) { openInSidebar(id); return; }
  const cur = currentPageId();
  if (id === cur || id === 'self') {
    if (hit) { _zoom = null; state.emit('dsl-select', { from: hit.from, to: hit.to, focus: false }); _rerender(); _scrollPageTo(hit.from); }
    return;
  }
  if (!state.library) return;
  state.emit('open-record', { id, hit, pane: pane ?? _paneKeep() });
}

export function createPage(title, content = '- ') {
  const t = String(title ?? '').trim();
  if (!t) return;
  if (!state.library) { window.alert('This document stands alone (no library) — other pages cannot be created here.'); return; }
  state.emit('create-document', { title: t, content, pane: _paneKeep() });
}

/** Today's (or an offset day's) daily note — opened, created when missing. */
export function openDaily(offset = 0) {
  const title = dailyTitleOffset(offset);
  const page = _ws.index?.resolve(title);
  if (page) openPage(page.id);
  else createPage(title);
}

function _historyGo(d) {
  const i = _hist.pos + d;
  if (i < 0 || i >= _hist.stack.length) return;
  _hist.pos = i;
  _hist.navigating = true;
  state.emit('open-record', { id: _hist.stack[i], pane: _paneKeep() });
}

/** Scroll the page to the block holding `pos`. */
function _scrollPageTo(pos) {
  const root = _lastEl?.querySelector('.rm-main');
  if (!root) return;
  for (const b of root.querySelectorAll('li.rm-block[data-doc-from]')) {
    const f = +b.dataset.docFrom, t = +b.dataset.docTo;
    if (pos >= f && pos <= t) { b.scrollIntoView({ block: 'center', behavior: 'smooth' }); b.classList.add('is-flash'); setTimeout(() => b.classList.remove('is-flash'), 1200); return; }
  }
}

// ---------------------------------------------------------------------------
// View state: zoom, collapse, sidebar, search terms
// ---------------------------------------------------------------------------

let _zoom = null;                       // { uid } | { line } — the block the page is zoomed into
const _collapsed = new Map();           // page id → Set of block keys
function _collapsedSet() { const id = currentPageId(); if (!_collapsed.has(id)) _collapsed.set(id, new Set()); return _collapsed.get(id); }

let _side = [];                         // page ids open in the right sidebar
export function openInSidebar(id) {
  if (id === currentPageId()) return;
  _side = [id, ..._side.filter(x => x !== id)].slice(0, 6);
  _rerender();
}

let _terms = [];
export function setSearchTerms(terms) {
  _terms = (terms ?? []).filter(Boolean);
  state.emit('notes-search-terms', _terms);
  _rerender();
}

function _markTerms(root, terms) {
  if (!terms.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => n.parentElement?.closest('.nb-bar, button, textarea, .rm-crumbs') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes = [];
  for (let n; (n = walker.nextNode());) if (n.nodeValue.trim()) nodes.push(n);
  for (const n of nodes) {
    const ranges = highlightRanges(n.nodeValue, terms);
    if (!ranges.length) continue;
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const [a, b] of ranges) {
      if (a > pos) frag.appendChild(document.createTextNode(n.nodeValue.slice(pos, a)));
      const m = document.createElement('mark'); m.className = 'nb-mark'; m.textContent = n.nodeValue.slice(a, b);
      frag.appendChild(m); pos = b;
    }
    if (pos < n.nodeValue.length) frag.appendChild(document.createTextNode(n.nodeValue.slice(pos)));
    n.parentNode.replaceChild(frag, n);
  }
}

// ---------------------------------------------------------------------------
// The palette and the graph (singletons)
// ---------------------------------------------------------------------------

let _search = null;
export function openSearch(opts = {}) {
  if (!_search) {
    _search = new NotesSearch({
      getIndex: () => _ensureIndex(),
      currentId: () => currentPageId(),
      onOpen: (id, hit, terms) => { setSearchTerms(terms); openPage(id, hit, { pane: hit ? 'editor' : undefined }); },
      onCreate: (title) => createPage(title),
      onInsertLink: (title) => _insertAtCaret(`[[${title}]]`),
    });
  }
  return _search.open(opts);
}

let _view = 'page';
let _graph = null;
let _lastEl = null;

export function setView(v) { if (v !== _view) { _view = v; _rerender(); } }
export function toggleView() { setView(_view === 'graph' ? 'page' : 'graph'); }

function _rerender() {
  if (_lastEl && _lastEl.isConnected) render(state.currentContent, _lastEl);
}

let _caret = 0;
state.on('editor-select', ({ from }) => { _caret = from ?? 0; });
state.on('checkout', () => { _caret = 0; });

function _insertAtCaret(text) {
  const len = (state.currentContent ?? '').length;
  const at = Math.max(0, Math.min(_caret, len));
  state.emit('dsl-edit', { changes: [{ from: at, to: at, insert: text }], selection: { anchor: at + text.length } });
}

/** Give the block at the caret an id (keeping an existing one) and copy `((uid))`. */
export function copyBlockReference() {
  const note = parseNote(state.currentContent ?? '', { title: state.title });
  const b = blockAt(note.blocks, _caret);
  if (!b || b.code) { window.alert('Put the cursor in a block first.'); return; }
  const id = b.id ?? newBlockId();
  if (!b.id) state.emit('dsl-edit', { changes: [{ from: b.to, to: b.to, insert: ' ^' + id }], selection: { anchor: _caret } });
  navigator.clipboard?.writeText(`((${id}))`).catch(() => {});
  _toast(`Copied ((${id}))`);
}

function _toast(msg) {
  const root = document.getElementById('unifile-app') ?? document.body;
  let t = root.querySelector('.nb-toast');
  if (!t) { t = document.createElement('div'); t.className = 'nb-toast'; root.appendChild(t); }
  t.textContent = msg;
  t.classList.add('is-on');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('is-on'), 1800);
}

/**
 * Make sure a block (in any page) carries a uid; returns it.  Another page's
 * text is rewritten through the library; this page's through the editor.
 */
async function _ensureUid(pageId, block) {
  if (block.id) return block.id;
  const id = newBlockId();
  if (pageId === currentPageId()) {
    state.emit('dsl-edit', { changes: [{ from: block.to, to: block.to, insert: ' ^' + id }] });
    return id;
  }
  if (!state.library) return null;
  const rec = await state.library.get(pageId);
  if (!rec) return null;
  const text = String(rec.data?.currentContent ?? '');
  const next = text.slice(0, block.to) + ' ^' + id + text.slice(block.to);
  await state.library.save(pageId, { data: { ...rec.data, currentContent: next } });
  _ws.at = 0;
  await refreshWorkspace();
  return id;
}

/** Turn an unlinked mention (in `pageId` at from..to) into `[[Title]]`. */
async function _linkMention(pageId, from, to) {
  const title = state.title;
  if (pageId === currentPageId()) { state.emit('dsl-edit', { changes: [{ from, to, insert: `[[${title}]]` }] }); return; }
  if (!state.library) return;
  const rec = await state.library.get(pageId);
  if (!rec) return;
  const text = String(rec.data?.currentContent ?? '');
  const mention = text.slice(from, to);
  const alias = normKey(mention) === normKey(title) ? '' : `|${mention}`;
  const next = text.slice(0, from) + `[[${title}${alias}]]` + text.slice(to);
  await state.library.save(pageId, { data: { ...rec.data, currentContent: next } });
  _ws.at = 0;
  await refreshWorkspace();
  _rerender();
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

const BAR_HTML = () => `
  <div class="nb-bar" data-dsl-handled="1">
    <div class="nb-bar-nav">
      <button type="button" data-act="back" title="Back (Alt+←)" aria-label="Back" ${_hist.pos > 0 ? '' : 'disabled'}>‹</button>
      <button type="button" data-act="fwd" title="Forward (Alt+→)" aria-label="Forward" ${_hist.pos < _hist.stack.length - 1 ? '' : 'disabled'}>›</button>
    </div>
    <div class="nb-seg" role="group" aria-label="View">
      <button type="button" data-act="view-page" class="${_view === 'page' ? 'is-on' : ''}">Page</button>
      <button type="button" data-act="view-graph" class="${_view === 'graph' ? 'is-on' : ''}">Graph</button>
    </div>
    ${_terms.length ? `<button type="button" class="nb-chip" data-act="clear-terms" title="Stop highlighting (Esc)">⌕ ${esc(_terms.join(' '))} <span class="nb-chip-x">×</span></button>` : ''}
    <span class="nb-bar-sp"></span>
    <button type="button" class="nb-bar-today" data-act="today" title="Today's daily note (${esc(formatShortcut('Mod-Shift-d'))})"><span aria-hidden="true">◷</span> Today</button>
    <button type="button" class="nb-bar-search" data-act="search" title="Find or create a page (${esc(formatShortcut('Mod-k'))})"><span aria-hidden="true">⌕</span> Find</button>
  </div>`;

async function render(content, el) {
  _lastEl = el;
  if (!_hist.stack.length) { _hist.stack = [currentPageId()]; _hist.pos = 0; }
  const index = await _ensureIndex();
  if (_lastEl !== el || !el.isConnected) return;
  const pageId = currentPageId();
  const page = index?.page(pageId) ?? { id: pageId, title: state.title, note: parseNote(content ?? '', { title: state.title }) };

  let root = el.querySelector(':scope > .uf-notes');
  if (!root) {
    el.innerHTML = '';
    root = document.createElement('div');
    root.className = 'uf-notes';
    root.addEventListener('click', _onClick);
    el.appendChild(root);
  }
  root.querySelector(':scope > .nb-bar')?.remove();
  root.insertAdjacentHTML('afterbegin', BAR_HTML());
  root.dataset.view = _view;

  let body = root.querySelector(':scope > .rm-body');
  let gh = root.querySelector(':scope > .nb-graph-host');
  if (_view === 'graph') {
    body?.remove();
    if (!gh) {
      gh = document.createElement('div');
      gh.className = 'nb-graph-host';
      root.appendChild(gh);
      _graph = new NotesGraph(gh, {
        getIndex: () => _ws.index,
        currentId: () => currentPageId(),
        onOpen: (id) => openPage(id),
        onCreate: (title) => createPage(title),
      });
    }
    _graph.update();
    return;
  }
  if (gh) { gh.remove(); _graph?.destroy(); _graph = null; }
  if (!body) { body = document.createElement('div'); body.className = 'rm-body'; root.appendChild(body); }

  // Zoom target: by uid, else by line (a line survives edits above it only approximately).
  let zoomBlock = null;
  if (_zoom) {
    zoomBlock = _zoom.uid ? page.note.blockIds[_zoom.uid] ?? null : page.note.blocks.find(b => b.line === _zoom.line) ?? null;
    if (!zoomBlock) _zoom = null;
  }
  const collapsed = _collapsedSet();
  const outline = renderOutline(page, { index, collapsed, zoom: zoomBlock, editable: true });
  const titleHtml = zoomBlock ? '' : `<h1 class="rm-title">${esc(state.title)}</h1>`;
  const propsHtml = zoomBlock ? '' : renderProperties(page.note, { index, pageId });
  const refsHtml = zoomBlock ? '' : renderReferences(index, pageId);
  const sideHtml = _side.map(id => {
    const p = index?.page(id);
    if (!p) return '';
    return `<section class="rm-side-pane" data-page="${esc(id)}"><div class="rm-side-head"><a class="rm-side-title" href="#" data-page="${esc(id)}">${esc(p.title)}</a>`
      + `<button type="button" class="rm-side-close" data-act="side-close" data-page="${esc(id)}" aria-label="Close">×</button></div>`
      + `<div class="rm-page is-side">${renderOutline(p, { index, editable: false })}</div></section>`;
  }).join('');
  root.classList.toggle('has-side', !!sideHtml);
  body.innerHTML = _sanitize(
    `<article class="rm-main rm-page">${titleHtml}${propsHtml}<div class="rm-outline">${outline}</div>${refsHtml}</article>`
    + (sideHtml ? `<aside class="rm-side">${sideHtml}</aside>` : ''));
  _markTerms(body.querySelector('.rm-main'), _terms);
  if (_edit) _mountEditor(body);
}

function _sanitize(html) {
  return DOMPurify.sanitize(html, { ADD_ATTR: ['target'] });
}

// ---------------------------------------------------------------------------
// Clicks on the page
// ---------------------------------------------------------------------------

function _onClick(e) {
  const t = e.target;
  const act = t.closest('[data-act]');
  if (act && t.closest('.nb-bar')) {
    e.stopPropagation();
    switch (act.dataset.act) {
      case 'back': _historyGo(-1); break;
      case 'fwd': _historyGo(1); break;
      case 'view-page': setView('page'); break;
      case 'view-graph': setView('graph'); break;
      case 'search': openSearch(); break;
      case 'today': openDaily(0); break;
      case 'clear-terms': setSearchTerms([]); break;
    }
    return;
  }
  if (t.closest('textarea.rm-edit, .rm-popup')) { e.stopPropagation(); return; }

  const ref = t.closest('a.rm-ref, a.rm-ref-page, a.rm-side-title');
  if (ref) {
    e.preventDefault(); e.stopPropagation();
    const id = ref.dataset.page;
    if (!id) createPage(ref.dataset.target);
    else openPage(id, null, { side: e.shiftKey });
    return;
  }
  const bref = t.closest('.rm-bref[data-page]');
  if (bref) {
    e.stopPropagation();
    openPage(bref.dataset.page, { from: +bref.dataset.from, to: +bref.dataset.to }, { side: e.shiftKey });
    return;
  }
  const crumb = t.closest('a.rm-crumb');
  if (crumb) {
    e.preventDefault(); e.stopPropagation();
    const line = +crumb.dataset.line;
    _zoom = line < 0 ? null : { line };
    _rerender();
    return;
  }
  if (act?.dataset.act === 'side-close') {
    e.stopPropagation();
    _side = _side.filter(x => x !== act.dataset.page);
    _rerender();
    return;
  }
  if (act?.dataset.act === 'link-mention') {
    e.stopPropagation();
    _linkMention(act.dataset.page, +act.dataset.from, +act.dataset.to);
    return;
  }
  const li = t.closest('li.rm-block');
  const inMain = !!t.closest('.rm-main .rm-outline');
  const refItem = t.closest('.rm-ref-item');
  if (refItem && !t.closest('a, button')) {
    e.stopPropagation();
    const inner = t.closest('li.rm-block');
    const from = inner ? +inner.dataset.docFrom : +refItem.dataset.from;
    const to = inner ? +inner.dataset.docTo : +refItem.dataset.to;
    openPage(refItem.dataset.page, { from, to }, { side: e.shiftKey });
    return;
  }
  const check = t.closest('button.rm-check');
  if (check && li && inMain && !t.closest('.rm-embed')) {
    e.stopPropagation();
    const b = _blockOf(li);
    if (b) state.emit('dsl-edit', { changes: [toggleTask(b)] });
    return;
  }
  if (t.closest('.rm-toggle') && li) {
    e.stopPropagation();
    const key = li.dataset.key;
    const set = _collapsedSet();
    if (set.has(key)) set.delete(key); else set.add(key);
    _rerender();
    return;
  }
  if (t.closest('.rm-bullet') && li) {
    e.stopPropagation();
    if (!inMain || t.closest('.rm-embed')) {
      // a bullet in an embed / the sidebar / a reference → open that block
      const host = t.closest('.rm-embed, .rm-side-pane, .rm-ref-item');
      const pid = host?.dataset.page ?? currentPageId();
      openPage(pid, { from: +li.dataset.docFrom, to: +li.dataset.docTo }, { side: e.shiftKey });
      return;
    }
    if (li.classList.contains('is-placeholder')) { _startEditPlaceholder(); return; }
    _zoom = li.dataset.uid ? { uid: li.dataset.uid } : { line: +li.dataset.line };
    _rerender();
    return;
  }
  if (t.closest('.rm-refcount') && li) {
    e.stopPropagation();
    if (li.dataset.uid) openSearch({ query: li.dataset.uid });
    return;
  }
  if (li && inMain && !t.closest('.rm-embed') && t.closest('.rm-content')) {
    e.stopPropagation();
    if (li.classList.contains('is-placeholder')) { _startEditPlaceholder(); return; }
    const b = _blockOf(li);
    if (b && !b.code) _startEdit(b);
    return;
  }
}

/** The live block an `<li>` stands for (by uid, else by line). */
function _blockOf(li) {
  const note = _liveNote();
  if (li.dataset.uid && note.blockIds[li.dataset.uid]) return note.blockIds[li.dataset.uid];
  return note.blocks.find(b => b.line === +li.dataset.line) ?? null;
}

function _liveNote() {
  return liveIndex()?.page(currentPageId())?.note ?? parseNote(state.currentContent ?? '', { title: state.title });
}

// ---------------------------------------------------------------------------
// Editing in place
// ---------------------------------------------------------------------------

let _edit = null;      // { line, value, caret, ta, popup }

// Playwright / console: the outliner's state.
if (typeof globalThis !== 'undefined') {
  globalThis.__ufNotesDebug = () => ({
    edit: _edit ? { line: _edit.line, value: _edit.value, caret: _edit.caret, popup: !!_edit.popup, items: _edit.popupItems?.length ?? 0, mounted: !!_edit.ta?.isConnected } : null,
    zoom: _zoom, side: _side, view: _view, terms: _terms,
  });
}

function _startEdit(block, { caret = null } = {}) {
  if (_edit && _edit.line !== block.line) _commit();
  _edit = { line: block.line, value: block.content, caret: caret ?? block.content.length, ta: null, popup: null };
  _rerenderNow();
}

/** An empty page: the first keystroke writes `- …`. */
function _startEditPlaceholder() {
  const text = state.currentContent ?? '';
  const note = parseNote(text, { title: state.title });
  const at = text.length ? text.replace(/\s+$/, '').length : note.bodyFrom;
  const insert = (text.trim() && !/\n$/.test(text.slice(0, at)) ? '\n' : '') + '- ';
  state.emit('dsl-edit', { changes: [{ from: at, to: text.length, insert }] });
  const after = parseNote(state.currentContent ?? '', { title: state.title });
  const b = after.blocks[after.blocks.length - 1];
  if (b) _startEdit(b, { caret: 0 });
}

function _rerenderNow() { _rerender(); }

/** After a render: put the textarea into the block being edited. */
function _mountEditor(body) {
  const li = [...body.querySelectorAll('.rm-main .rm-outline li.rm-block')].find(x => !x.closest('.rm-embed') && +x.dataset.line === _edit.line);
  const content = li?.querySelector(':scope > .rm-row > .rm-content');
  if (!content) { _edit = null; return; }
  li.classList.add('is-editing');
  content.innerHTML = '';
  const ta = document.createElement('textarea');
  ta.className = 'rm-edit';
  ta.rows = 1;
  ta.value = _edit.value;
  ta.spellcheck = true;
  content.appendChild(ta);
  _edit.ta = ta;
  const size = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  size();
  ta.addEventListener('input', () => { _edit.value = ta.value; _edit.caret = ta.selectionStart; size(); _updatePopup(); });
  ta.addEventListener('keyup', () => { _edit.caret = ta.selectionStart; });
  ta.addEventListener('click', () => { _edit.caret = ta.selectionStart; _updatePopup(); });
  ta.addEventListener('keydown', _onEditKey);
  ta.addEventListener('blur', () => {
    setTimeout(() => { if (_edit && _edit.ta === ta && document.activeElement !== ta && !_edit.keep) _commit(); }, 0);
  });
  ta.focus();
  const c = Math.min(_edit.caret ?? ta.value.length, ta.value.length);
  try { ta.setSelectionRange(c, c); } catch { /* ignore */ }
  if (_isMobile()) ta.scrollIntoView({ block: 'center' });
}

/** Write the textarea's text into the document (if changed) and stop editing. */
function _commit({ keepEditing = false } = {}) {
  if (!_edit) return null;
  const e = _edit;
  const b = _liveNote().blocks.find(x => x.line === e.line);
  _closePopup();
  if (!keepEditing) _edit = null;
  const value = e.value.replace(/[ \t]+$/, '');
  if (b && value !== b.content) {
    const ch = setBlockContent(b, value);
    state.emit('dsl-edit', { changes: [ch] });
  }
  if (!keepEditing) _rerenderNow();
  return b;
}

function _visibleLines() {
  const root = _lastEl?.querySelector('.rm-main .rm-outline');
  if (!root) return [];
  return [...root.querySelectorAll('li.rm-block')]
    .filter(li => !li.closest('.rm-embed') && !li.closest('li.is-collapsed > .rm-children') && !li.classList.contains('is-placeholder'))
    .map(li => +li.dataset.line);
}

function _editLine(line, { caret = null } = {}) {
  const b = _liveNote().blocks.find(x => x.line === line);
  if (b) _startEdit(b, { caret });
}

function _onEditKey(e) {
  const ta = e.currentTarget;
  if (_edit?.popup && _popupKey(e)) return;
  const value = ta.value, caret = ta.selectionStart;
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    _splitBlock(value, caret);
  } else if (e.key === 'Tab') {
    e.preventDefault();
    _edit.value = value; _edit.caret = caret;
    const b = _commit({ keepEditing: true });
    if (!b) return;
    const live = _liveNote().blocks.find(x => x.line === b.line);
    const op = e.shiftKey ? outdentBlock(state.currentContent, live) : indentBlock(state.currentContent, live);
    if (op) state.emit('dsl-edit', { changes: op.changes });
    _rerenderNow();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    _commit();
  } else if (e.key === 'Backspace' && caret === 0 && ta.selectionEnd === 0 && !value) {
    e.preventDefault();
    const lines = _visibleLines();
    const i = lines.indexOf(_edit.line);
    const b = _liveNote().blocks.find(x => x.line === _edit.line);
    if (!b || b.children.length) return;
    _edit = null;
    state.emit('dsl-edit', { changes: deleteBlock(state.currentContent, b).changes });
    const prevLine = i > 0 ? lines[i - 1] : null;
    if (prevLine != null) _editLine(prevLine); else _rerenderNow();
  } else if (e.key === 'ArrowUp' && !value.slice(0, caret).includes('\n')) {
    const lines = _visibleLines(); const i = lines.indexOf(_edit.line);
    if (i > 0) { e.preventDefault(); _edit.value = value; _commit({ keepEditing: true }); _editLine(lines[i - 1]); }
  } else if (e.key === 'ArrowDown' && !value.slice(caret).includes('\n')) {
    const lines = _visibleLines(); const i = lines.indexOf(_edit.line);
    if (i >= 0 && i < lines.length - 1) { e.preventDefault(); _edit.value = value; _commit({ keepEditing: true }); _editLine(lines[i + 1], { caret: 0 }); }
  }
}

/** Enter: the text after the caret becomes the next block (a first child when the block has children). */
function _splitBlock(value, caret) {
  const before = value.slice(0, caret), after = value.slice(caret);
  const b = _liveNote().blocks.find(x => x.line === _edit.line);
  if (!b) return;
  const key = blockKey(b);
  const asChild = b.children.length > 0 && !_collapsedSet().has(key);
  const indent = asChild ? b.indent + 2 : b.indent;
  const head = blockSource(before, b.indent, { id: b.id, bare: b.bare });
  const insert = head + '\n' + blockSource(after, indent);
  _edit = null;
  state.emit('dsl-edit', { changes: [{ from: b.from, to: b.to, insert }] });
  const newLine = b.line + before.split('\n').length;
  _editLine(newLine, { caret: 0 });
}

// --- the picker inside the block editor: [[page  #page  ((block -----------

function _popupContext() {
  const v = _edit.value.slice(0, _edit.caret);
  let m;
  if ((m = /\[\[([^\[\]]*)$/.exec(v))) return { kind: 'page', query: m[1], start: _edit.caret - m[0].length, wrap: (t) => `[[${t}]]` };
  if ((m = /\(\(([^()]*)$/.exec(v))) return { kind: 'block', query: m[1], start: _edit.caret - m[0].length, wrap: (uid) => `((${uid}))` };
  if ((m = /(^|[\s(])#([^\s#\[\]()]*)$/.exec(v))) return { kind: 'tag', query: m[2], start: _edit.caret - m[2].length - 1, wrap: (t) => /\s/.test(t) ? `#[[${t}]]` : `#${t}` };
  return null;
}

function _popupItems(c) {
  const index = _ws.index;
  const q = c.query.trim().toLowerCase();
  if (c.kind === 'block') {
    if (!q || !index) return [];
    const out = [];
    for (const p of index.list()) {
      for (const b of p.note.blocks) {
        if (b.code) continue;
        const text = plainText(b.content);
        if (text.toLowerCase().includes(q)) out.push({ label: text.slice(0, 80), small: p.title, apply: async () => (await _ensureUid(p.id, b)) ?? '' });
        if (out.length >= 12) return out;
      }
    }
    return out;
  }
  const pages = index ? index.list() : [];
  const seen = new Set();
  const items = [];
  for (const p of pages) {
    if (q && !p.title.toLowerCase().includes(q)) continue;
    seen.add(normKey(p.title));
    items.push({ label: p.title, small: p.apiName ?? '', apply: () => p.title });
  }
  if (index) for (const t of index.targetList()) {
    if (seen.has(t.key) || (q && !t.target.toLowerCase().includes(q))) continue;
    seen.add(t.key);
    items.push({ label: t.target, small: 'not created yet', apply: () => t.target });
  }
  if (q && !seen.has(normKey(c.query.trim()))) items.push({ label: c.query.trim(), small: 'new page', apply: () => c.query.trim(), mark: '+' });
  return items.slice(0, 12);
}

function _updatePopup() {
  if (!_edit?.ta) return;
  const c = _popupContext();
  if (!c) { _closePopup(); return; }
  const items = _popupItems(c);
  if (!items.length) { _closePopup(); return; }
  let pop = _edit.popup;
  if (!pop) {
    pop = document.createElement('div');
    pop.className = 'rm-popup';
    pop.addEventListener('mousedown', (e) => e.preventDefault());
    pop.addEventListener('click', (e) => { const it = e.target.closest('.rm-popup-item'); if (it) _popupPick(+it.dataset.i); });
    pop.addEventListener('mousemove', (e) => { const it = e.target.closest('.rm-popup-item'); if (it) { _edit.popupActive = +it.dataset.i; _paintPopup(); } });
    _edit.ta.closest('.rm-main')?.appendChild(pop);
    _edit.popup = pop;
    _edit.popupActive = 0;
  }
  _edit.popupCtx = c; _edit.popupItems = items;
  _edit.popupActive = Math.min(_edit.popupActive ?? 0, items.length - 1);
  pop.innerHTML = items.map((it, i) => `<div class="rm-popup-item${i === _edit.popupActive ? ' is-active' : ''}" data-i="${i}"><span class="rm-popup-mark">${esc(it.mark ?? (c.kind === 'block' ? '((' : '⊛'))}</span><span>${esc(it.label)}</span>${it.small ? `<small>${esc(it.small)}</small>` : ''}</div>`).join('');
  const main = _edit.ta.closest('.rm-main');
  const r = _edit.ta.getBoundingClientRect(), mr = main.getBoundingClientRect();
  pop.style.left = Math.max(0, r.left - mr.left) + 'px';
  pop.style.top = (r.bottom - mr.top + 4) + 'px';
}

function _paintPopup() {
  _edit?.popup?.querySelectorAll('.rm-popup-item').forEach(it => it.classList.toggle('is-active', +it.dataset.i === _edit.popupActive));
}

function _closePopup() {
  if (_edit?.popup) { _edit.popup.remove(); _edit.popup = null; }
}

function _popupKey(e) {
  const n = _edit.popupItems?.length ?? 0;
  if (e.key === 'ArrowDown') { e.preventDefault(); _edit.popupActive = (_edit.popupActive + 1) % n; _paintPopup(); return true; }
  if (e.key === 'ArrowUp') { e.preventDefault(); _edit.popupActive = (_edit.popupActive - 1 + n) % n; _paintPopup(); return true; }
  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); _popupPick(_edit.popupActive); return true; }
  if (e.key === 'Escape') { e.preventDefault(); _closePopup(); return true; }
  return false;
}

async function _popupPick(i) {
  const it = _edit?.popupItems?.[i], c = _edit?.popupCtx, ta = _edit?.ta;
  if (!it || !c || !ta) return;
  _edit.keep = true;
  const picked = await it.apply();
  _edit.keep = false;
  if (!_edit || _edit.ta !== ta) return;
  _closePopup();
  if (!picked) { ta.focus(); return; }
  const text = c.wrap(picked) + ' ';
  const v = ta.value;
  ta.value = v.slice(0, c.start) + text + v.slice(_edit.caret);
  const caret = c.start + text.length;
  _edit.value = ta.value; _edit.caret = caret;
  ta.focus();
  ta.setSelectionRange(caret, caret);
  ta.dispatchEvent(new Event('input'));
}

// ---------------------------------------------------------------------------
// Static / exports
// ---------------------------------------------------------------------------

function _renderStatic(content) {
  const index = _ws.index ?? buildIndex([{ id: 'self', title: state.title, text: content }]);
  const pageId = index.page(currentPageId()) ? currentPageId() : 'self';
  const page = index.page(pageId) ?? { id: pageId, title: state.title, note: parseNote(content, { title: state.title }) };
  return {
    propsHtml: renderProperties(page.note, { index, pageId }),
    bodyHtml: renderOutline(page, { index, editable: false }),
    refsHtml: renderReferences(index, pageId),
  };
}

function renderToString(content) {
  const r = _renderStatic(content ?? '');
  return `<div class="uf-notes"><article class="rm-page rm-main"><h1 class="rm-title">${esc(state.title)}</h1>${r.propsHtml}${r.bodyHtml}${r.refsHtml}</article></div>`;
}

async function exportHTML(content) {
  return new Blob([noteDocument({ title: state.title, ..._renderStatic(content) })], { type: 'text/html' });
}
async function exportMarkdown(content) { return new Blob([content ?? ''], { type: 'text/markdown' }); }
async function exportPDF(content) {
  const win = window.open('', '_blank');
  if (!win) return null;
  win.document.open();
  win.document.write(noteDocument({ title: state.title, ..._renderStatic(content) }).replace('</head>', '<style>@page{margin:0.75in} .rm-link-btn,.rm-toggle{display:none}</style></head>'));
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 300);
  return null;
}

// ---------------------------------------------------------------------------
// Editor (the text pane)
// ---------------------------------------------------------------------------

const refreshNotesEffect = StateEffect.define();
const setTermsEffect = StateEffect.define();
const linkMark = Decoration.mark({ class: 'cm-nb-link' });
const linkMissingMark = Decoration.mark({ class: 'cm-nb-link cm-nb-link-missing' });
const tagMark = Decoration.mark({ class: 'cm-nb-tag' });
const brefMark = Decoration.mark({ class: 'cm-nb-bref' });
const idMark = Decoration.mark({ class: 'cm-nb-id' });
const searchMark = Decoration.mark({ class: 'cm-nb-search' });

function _inlineDecos(view) {
  const builder = new RangeSetBuilder();
  const index = _ws.index;
  const ranges = [];
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.doc.sliceString(from, to);
    const re = new RegExp(PAGE_REF_RE.source, 'gu');
    for (let m; (m = re.exec(text));) {
      const isTag = m[1] == null;
      const target = (m[1] ?? m[2] ?? m[4]).split('|')[0].trim();
      const s = from + m.index + (m[3] ? m[3].length : 0);
      const missing = index && !index.resolve(target);
      ranges.push([s, from + m.index + m[0].length, isTag ? tagMark : missing ? linkMissingMark : linkMark]);
    }
    const br = new RegExp(BLOCK_REF_RE.source, 'g');
    for (let m; (m = br.exec(text));) ranges.push([from + m.index, from + m.index + m[0].length, brefMark]);
    const idRe = /(^|\s)(\^[A-Za-z0-9][\w-]*)[ \t]*$/gm;
    for (let m; (m = idRe.exec(text));) { const s = from + m.index + m[1].length; ranges.push([s, s + m[2].length, idMark]); }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let last = -1;
  for (const [a, b, d] of ranges) { if (a < last) continue; builder.add(a, b, d); last = b; }
  return builder.finish();
}

const inlinePlugin = ViewPlugin.fromClass(class {
  constructor(view) {
    this.decorations = _inlineDecos(view);
    this._off = state.on('notes-index', () => view.dispatch({ effects: refreshNotesEffect.of(null) }));
  }
  update(u) {
    if (u.docChanged || u.viewportChanged || u.transactions.some(tr => tr.effects.some(e => e.is(refreshNotesEffect)))) this.decorations = _inlineDecos(u.view);
  }
  destroy() { this._off?.(); }
}, { decorations: v => v.decorations });

function _searchDecos(doc, terms) {
  const builder = new RangeSetBuilder();
  if (!terms.length) return builder.finish();
  for (const [a, b] of highlightRanges(doc.toString(), terms)) builder.add(a, b, searchMark);
  return builder.finish();
}
const searchField = StateField.define({
  create(s) { return _searchDecos(s.doc, _terms); },
  update(deco, tr) {
    const eff = tr.effects.find(e => e.is(setTermsEffect));
    if (eff) return _searchDecos(tr.state.doc, eff.value);
    if (tr.docChanged) return _searchDecos(tr.state.doc, _terms);
    return deco;
  },
  provide: f => EditorView.decorations.from(f),
});
const termsWatcher = ViewPlugin.fromClass(class {
  constructor(view) { this._off = state.on('notes-search-terms', (terms) => view.dispatch({ effects: setTermsEffect.of(terms) })); }
  destroy() { this._off?.(); }
});

// Mod-click on a [[ref]] / #tag / ((uid)) → open (or create) it.
const linkClick = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false;
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    if (pos == null) return false;
    const line = view.state.doc.lineAt(pos);
    const index = _ws.index;
    const br = new RegExp(BLOCK_REF_RE.source, 'g');
    for (let m; (m = br.exec(line.text));) {
      const a = line.from + m.index, b = a + m[0].length;
      if (pos < a || pos > b) continue;
      e.preventDefault();
      const hit = index?.block(m[1]);
      if (hit) openPage(hit.page.id, { from: hit.block.from, to: hit.block.to });
      return true;
    }
    const re = new RegExp(PAGE_REF_RE.source, 'gu');
    for (let m; (m = re.exec(line.text));) {
      const a = line.from + m.index, b = a + m[0].length;
      if (pos < a || pos > b) continue;
      e.preventDefault();
      const target = (m[1] ?? m[2] ?? m[4]).split('|')[0].trim();
      const page = index?.resolve(target);
      if (page) openPage(page.id); else createPage(target);
      return true;
    }
    return false;
  },
});

const notesFrontMatterSchema = {
  title:   { type: 'string', doc: 'The page title — what `[[…]]` references point at.' },
  aliases: { type: 'string', doc: 'Other names this page answers to: `aliases: Alpha, The Project`.' },
  tags:    { type: 'string', doc: 'Page references as properties: `tags: work, planning`.' },
};

const SLASH = [
  ['todo', 'TODO', '{{[[TODO]]}} '], ['done', 'DONE', '{{[[DONE]]}} '],
  ['today', 'Today', () => `[[${dailyTitleOffset(0)}]]`], ['tomorrow', 'Tomorrow', () => `[[${dailyTitleOffset(1)}]]`], ['yesterday', 'Yesterday', () => `[[${dailyTitleOffset(-1)}]]`],
  ['time', 'Current time', () => new Date().toTimeString().slice(0, 5)],
  ['h1', 'Heading 1', '# '], ['h2', 'Heading 2', '## '], ['h3', 'Heading 3', '### '],
  ['page', 'Page reference', '[['], ['block', 'Block reference', '(('], ['embed', 'Block embed', '{{embed: (('],
  ['code', 'Code block', '```\n\n```'], ['bold', 'Bold', '****'], ['italic', 'Italic', '__'],
];

function notesComplete(context) {
  try {
    const doc = context.state.doc;
    const region = getFrontMatterRange(doc.toString());
    if (region && context.pos <= region.bodyFrom) return schemaCompletions(notesFrontMatterSchema, region, context.pos, context.explicit);
    const line = doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const index = _ws.index;
    const pages = index ? index.list() : [];
    const cur = currentPageId();
    const pageOpts = (close) => {
      const seen = new Set();
      const opts = pages.map(p => { seen.add(normKey(p.title)); return { label: p.title, type: 'variable', detail: p.apiName ?? undefined, boost: p.id === cur ? -1 : 0, apply: p.title + close }; });
      for (const t of index?.targetList() ?? []) if (!seen.has(t.key)) { seen.add(t.key); opts.push({ label: t.target, type: 'text', detail: 'not created yet', apply: t.target + close, boost: -1 }); }
      return opts;
    };
    let m;
    if ((m = /\[\[([^\[\]]*)$/.exec(before))) {
      const typed = m[1];
      const opts = pageOpts(']]');
      if (typed.trim() && !opts.some(o => normKey(o.label) === normKey(typed))) opts.push({ label: typed.trim(), type: 'text', detail: 'new page', apply: typed.trim() + ']]', boost: -2 });
      return { from: context.pos - typed.length, validFor: /^[^\]\[]*$/, options: opts };
    }
    if ((m = /\(\(([^()]*)$/.exec(before))) {
      const typed = m[1];
      if (!index || !typed.trim()) return null;
      const opts = [];
      for (const p of index.list()) for (const b of p.note.blocks) {
        if (b.code) continue;
        const text = plainText(b.content);
        if (!text.toLowerCase().includes(typed.toLowerCase())) continue;
        opts.push({ label: text.slice(0, 70), type: 'constant', detail: p.title, apply: async (view, _c, f, t) => {
          const uid = await _ensureUid(p.id, b);
          if (uid) view.dispatch({ changes: { from: f, to: t, insert: uid + '))' }, selection: { anchor: f + uid.length + 2 } });
        } });
        if (opts.length >= 20) break;
      }
      return { from: context.pos - typed.length, filter: false, options: opts };
    }
    if ((m = /(^|[\s(])#([^\s#\[\]()]*)$/.exec(before)) && !/^\s*#+\s*$/.test(before) && !/^\s*(?:[-*+]\s+)?#+\s*$/.test(before)) {
      const typed = m[2];
      if (!typed && !context.explicit) return null;
      return { from: context.pos - typed.length, validFor: /^[^\s#\[\]()]*$/, options: pageOpts('').map(o => ({ ...o, apply: /\s/.test(o.label) ? (view, _c, f, t) => view.dispatch({ changes: { from: f - 1, to: t, insert: `#[[${o.label}]]` } }) : o.label })) };
    }
    if ((m = /^\s*(?:[-*+]\s+)?\/(\w*)$/.exec(before)) || (m = /\s\/(\w*)$/.exec(before))) {
      const typed = m[1];
      return {
        from: context.pos - typed.length, validFor: /^\w*$/,
        options: SLASH.map(([id, label, tpl]) => ({ label, type: 'keyword', detail: id, apply: (view, _c, f, t) => {
          const text = typeof tpl === 'function' ? tpl() : tpl;
          const start = f - 1;
          const cursor = text === '```\n\n```' ? start + 4 : text === '****' ? start + 2 : text === '__' ? start + 1 : start + text.length;
          view.dispatch({ changes: { from: start, to: t, insert: text }, selection: { anchor: cursor } });
        } })),
      };
    }
  } catch { /* ignore */ }
  return null;
}

function notesLint(view) {
  const doc = view.state.doc.toString();
  const index = _ws.index;
  const out = [];
  if (!index) return out;
  const note = parseNote(doc, { title: state.title });
  for (const r of [...note.refs.blockRefs, ...note.refs.embeds]) {
    if (!index.block(r.uid)) out.push({ from: r.from, to: r.to, severity: 'warning', message: `No block ^${r.uid} anywhere in the workspace.` });
  }
  return out;
}

const notesKeymap = keymap.of([
  { key: 'Mod-k', preventDefault: true, run: () => { openSearch(); return true; } },
  { key: 'Mod-u', preventDefault: true, run: () => { openSearch(); return true; } },
  { key: 'Mod-Shift-g', preventDefault: true, run: () => { toggleView(); return true; } },
  { key: 'Mod-Shift-d', preventDefault: true, run: () => { openDaily(0); return true; } },
  { key: 'Mod-Alt-l', preventDefault: true, run: () => { openSearch({ mode: 'link' }); return true; } },
  { key: 'Alt-ArrowLeft', run: () => { _historyGo(-1); return true; } },
  { key: 'Alt-ArrowRight', run: () => { _historyGo(1); return true; } },
  { key: 'Escape', run: () => { if (!_terms.length) return false; setSearchTerms([]); return true; } },
]);

if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    if (state.data?.dslType !== 'notes') return;
    if (e.target?.closest?.('textarea.rm-edit')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K' || e.key === 'u' || e.key === 'U')) {
      if (_search?.isOpen) return;
      e.preventDefault(); openSearch();
    } else if (mod && e.shiftKey && (e.key === 'G' || e.key === 'g')) { e.preventDefault(); toggleView(); }
    else if (mod && e.shiftKey && (e.key === 'D' || e.key === 'd')) { e.preventDefault(); openDaily(0); }
  });
}

function getEditorExtensions() {
  const md = cmMarkdown({ base: markdownLanguage });
  if (!_ws.index) refreshWorkspace();
  return [
    md,
    EditorView.lineWrapping,
    EditorState.languageData.of(() => [{ autocomplete: notesComplete }]),
    keymap.of(markdownKeymap),
    Prec.high(notesKeymap),
    linter(notesLint, { delay: 600 }),
    inlinePlugin,
    searchField,
    termsWatcher,
    linkClick,
  ];
}

// ---------------------------------------------------------------------------
// Plugin definition
// ---------------------------------------------------------------------------

const notesDSL = {
  id: 'notes',
  label: 'Nt',
  version: '2.0.0',
  name: 'Notes',
  extensions: ['.md'],
  editorMode: 'markdown',
  commentTokens: { block: { open: '<!--', close: '-->' } },
  wholeDocument: true,
  themeAware: true,

  render,
  renderToString,
  print: exportPDF,
  getEditorExtensions,
  // preview.js calls teardown before EVERY whole-document render — the graph
  // canvas and an edit in progress survive it on purpose (render() reuses them).
  teardown() { /* nothing to tear down between renders */ },

  shortcuts: [
    ['Mod-k', 'Find or create a page (also <kbd>Mod-u</kbd>)'],
    ['Mod-Shift-d', "Today's daily note"],
    ['Mod-Shift-g', 'Graph / page view'],
    ['Mod-Alt-l', 'Reference a page… (inserts <code>[[Title]]</code>)'],
    ['Mod-click', 'Open the <code>[[reference]]</code> / <code>((block))</code> under the pointer'],
    ['Alt-←', 'Back to the previous page'],
    ['Alt-→', 'Forward'],
    ['Escape', 'Stop highlighting the last search'],
  ],

  actions: [
    { id: 'search', label: 'Find or create page…', glyph: '⌕', run: () => openSearch() },
    { id: 'today', label: "Today's note", glyph: '◷', run: () => openDaily(0) },
    { id: 'graph', label: 'Graph / page view', glyph: '⊛', run: () => toggleView() },
    { id: 'link', label: 'Reference a page…', glyph: '⟦', run: ({ editor } = {}) => { const v = editor?._view; if (v) _caret = v.state.selection.main.head; openSearch({ mode: 'link' }); } },
    { id: 'block-ref', label: 'Copy block reference', glyph: '(', run: ({ editor } = {}) => { const v = editor?._view; if (v) _caret = v.state.selection.main.head; copyBlockReference(); } },
  ],
  renderActions: [
    { id: 'search', label: 'Find page', glyph: '⌕', run: () => openSearch() },
    { id: 'today', label: "Today's note", glyph: '◷', run: () => openDaily(0) },
    { id: 'graph', label: 'Graph / page', glyph: '⊛', run: () => toggleView() },
    { id: 'zoom-out', label: 'Zoom out', glyph: '⇱', run: () => { if (_zoom) { _zoom = null; _rerender(); } } },
  ],

  exporters: {
    md:   { label: 'Markdown', mime: 'text/markdown', ext: '.md', export: exportMarkdown },
    html: { label: 'HTML', mime: 'text/html', ext: '.html', export: exportHTML },
    pdf:  { label: 'PDF', mime: 'application/pdf', ext: '.pdf', export: exportPDF },
  },

  detect(content) {
    return /\[\[[^\]]+\]\]|\(\([A-Za-z0-9_-]{3,}\)\)/.test(content) || /^\s*- /m.test(content);
  },
};

registerDSL(notesDSL);
export default notesDSL;
