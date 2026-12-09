/**
 * {crystal} (build id `threads`) — app shell.
 *
 * Long-running tasks followed to their end: each THREAD is a timestamped run
 * of comments (simple Markdown, pasted images, `[ ]` tasks), and every thread
 * sits on the PRIORITY SPECTRUM — the colour band that IS the top bar, red on
 * the left (most important) to violet on the right.  The open thread wears its
 * colour (`--tc`, also `--accent`, so outlines, buttons and links follow).
 *
 * Phone-first and built for a tall, thin window: one column, the band, a slim
 * header (the crystal's name = THE menu · ⌕ search), the scroller and the composer.
 *
 * ONE document per device: there is no document list and no back arrow — the
 * shell still keeps its record through ShellLibrary (autosave, Save =
 * `threads-A00.uni` backups, History), named `threads` from the start so a
 * save never asks.  "Restore from a file" replaces the threads with a saved
 * copy (an unsaved change until the next Save).
 *
 * Notes are written in a formatted box (composer.js, Slack's manners) and
 * stored as the small Markdown (core/threads/markdown.js).
 *
 * Shared with {write}/{draft}: upub.css (wr-* sheets, toasts), the VCS
 * history, the iOS viewport rules (see CLAUDE.md "Mobile / iOS").  The text is
 * the document (core/threads/model.js); the app keeps the parsed model and
 * writes the canonical text back after every change.
 *
 * Band gestures (`_bindBand`): hover = every thread's name appears under the
 * band (the nearest one lit); tap / scrub-and-release = open the nearest
 * thread; drag the OPEN thread's marker = re-rank it; a plain tap on an empty
 * stretch of the band = a new thread there.
 */

import {
  IS_QUINE, captureTemplate, loadEmbeddedData, generateQuine,
  shareOrDownloadFile, requestPersistentStorage, loadUserPrefs, saveUserPrefs,
  saveDraft, loadDraft, clearDraft,
} from '../core/storage.js';
import { ShellLibrary } from '../upub/library.js';
import { pickDocumentFromDevice } from '../core/device-file.js';
import { VCS } from '../core/vcs.js';
import { shortHash } from '../core/hash.js';
import { assetDataUri, assetNameFor, uniqueAssetName, parseDataUri, pruneAssets } from '../core/assets.js';
import { BUILD, isDevChannel, newerBuild, remoteBuild, formatBuild, formatCommitAt } from '../core/build-info.js';
import {
  parse, serialize, sortThreads, onBand, isRetired, retiresAt, findThread, addThread, addComment,
  toggleTask, threadTasks, taskCounts, colorAt, spectrumGradient, openSpot, NAME_MAX,
  noteRef, parseNoteRef, refFromText, findNote,
} from '../core/threads/model.js';
import { renderComment, inline, esc } from '../core/threads/markdown.js';
import { searchNotes, searchThreads, parseTerms, markHtml, noteText, termRanges } from '../core/threads/search.js';
import { Composer } from './composer.js';
import { appMarkHtml, CRYSTAL } from '../core/brand.js';
import { formatShortcut } from '../core/keys.js';

const VERSION = BUILD.version;
const BUILT = BUILD.built || 'dev';
const COMMIT = BUILD.commit;
const COMMIT_AT = BUILD.commitAt;
const APP = 'threads';
const MAX_EDGE = 2000;

const ICONS = {
  top: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5h12M12 20V9M7 14l5-5 5 5"/></svg>',
  bottom: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 19h12M12 4v11M7 10l5 5 5-5"/></svg>',
  search: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20.5 20.5"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  link: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  caret: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
};

/**
 * A band marker = the crystal's silhouette (the {crystal} mark's outline): the
 * crystal's own colour inside a page-colour ring and a text-colour ring, so it
 * reads on any part of the band.  Three passes of the same path — outer ring,
 * inner ring, fill — with non-scaling strokes, so the rings stay in px at
 * every marker size (the CSS sets the widths per state).
 */
const MARKER_SVG = (() => {
  const p = (cls) => `<path class="${cls}" d="${CRYSTAL.outline}" vector-effect="non-scaling-stroke"/>`;
  return `<svg viewBox="3 2 18 36" preserveAspectRatio="none" aria-hidden="true">${p('mk-g')}${p('mk-r1')}${p('mk-r2')}${p('mk-f')}</svg>`;
})();

function seedText(now = Date.now()) {
  const m = parse('');
  const t = addThread(m, { name: 'Welcome', spectrum: 0.18, now: now - 60000 });
  addComment(t, `Life is a jumble until you break it into its parts. Each part — a repair, an application, a move, a project — becomes a **crystal**, and every crystal grows a **thread**: a running log of time-stamped notes you add until it is seen through to the end.

This is your first crystal. Its thread is what you are reading now.

- The **colour band** at the top holds all your crystals. Red on the left matters most, violet on the right least — what comes first is crystal clear.
- Hover the band (or slide a finger along it) to see every crystal's name; let go on one to open it.
- **Drag this crystal's marker** along the band to re-rank it — its colour follows.`, now - 60000);
  addComment(t, `Tasks live inside notes:

- [x] open {crystal}
- [ ] tap a box to tick it off
- [ ] open **Tasks** from the menu (tap the crystal's name) to see what is left — tap a task there to jump back to its place in the thread

Paste an image straight into the box below, or select a word and paste a link to turn it into a link. **Aa** shows the formatting buttons.

A note's ⋯ → **Copy link** copies a link to it; paste that into another note and it shows a preview you can tap to jump back. The ⌕ at the top right searches every note of every crystal.`, now - 30000);
  addComment(t, 'When a crystal is done, open its menu (tap its name) → **Complete**. It stays on the band, faded, for three full days, then moves to the archive — its whole thread kept, clear as the day you closed it.', now);
  return serialize(m);
}

export class ThreadsApp {
  async init() {
    this.version = VERSION;
    if (IS_QUINE) captureTemplate();
    this.lib = new ShellLibrary(this, { app: APP, version: VERSION });
    const { data } = await this.lib.boot(loadEmbeddedData(), 'threads');
    this.prefs = loadUserPrefs();
    this._applyTheme(this.prefs.thrTheme || 'auto');
    this.view = 'thread';
    this.taskFilter = 'open';
    this.editing = null;          // the comment `at` being edited in place

    this._buildShell();
    this._trackViewportHeight();
    this._lockWindowScroll();
    this._bindBand();
    this._bindList();
    this._bindListKeys();
    this._bindComposer();
    this._bindKeys();

    this._loadDocument(data, { first: true });
    this._openHash();
    addEventListener('hashchange', () => this._openHash());

    if (IS_QUINE) {
      const draft = loadDraft();
      if (draft && draft.headHash === this.vcs.headHash && draft.content !== this.content) this.setContent(draft.content);
    }
    if (!IS_QUINE && 'serviceWorker' in navigator) {
      this._bindServiceWorker();
      requestPersistentStorage();
    }
    this._autoUpdateCheck();
    this._narrowOnce();
    setInterval(() => this._renderBand(), 60 * 60 * 1000);   // done threads retire at midnight
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => this._applyColor());
  }

  // ── Document ──────────────────────────────────────────────────────────────

  get isDirty() { return this.content !== (this.vcs.headContent ?? ''); }

  /** Replace the open document (launch, library open/new, a picked file). */
  _loadDocument(data, { first = false } = {}) {
    this.data = data;
    this.vcs = new VCS(data);
    this.vcs.detachedHead = null;
    if (!data.apiName) data.apiName = 'crystal';          // one document per device: no name to ask for
    this.title = !data.title || data.title === 'Untitled' || data.title === 'Threads' ? 'Crystals' : data.title;   // 'Threads' = the app's old name
    document.title = this.title;
    let text = data.currentContent ?? this.vcs.headContent ?? '';
    if (first && !text && !this.vcs.headHash) text = seedText();
    this.content = text;
    this.model = parse(text);
    this.data.drafts = { ...(this.data.drafts || {}) };
    this.data.assets = { ...(this.data.assets || {}) };
    this.editing = null;
    const want = this.data.activeThread;
    const band = onBand(this.model.threads);
    this.active = findThread(this.model, want) ?? band[0] ?? sortThreads(this.model.threads)[0] ?? null;
    this._renderAll({ toBottom: true });
    this._refreshDirty();
    if (first && !data.currentContent && text) this._persistSoon();
  }

  /** The text changed under us (history restore, source edit). */
  setContent(text) {
    const key = this.active?.opened;
    this.content = text;
    this.model = parse(text);
    this.active = findThread(this.model, key) ?? onBand(this.model.threads)[0] ?? null;
    this.editing = null;
    this._renderAll();
    this._refreshDirty();
    this._persistSoon();
  }

  /** Every model mutation ends here: canonical text, persist, redraw. */
  _changed({ body = true, toBottom = false } = {}) {
    this.content = serialize(this.model);
    this._refreshDirty();
    this._persistSoon();
    this._renderBand();
    this._renderHead();
    this._applyColor();
    if (body) this._renderBody({ toBottom });
  }

  _currentData() {
    const data = {
      ...this.data,
      ...this.vcs.serialize(),
      version: VERSION,
      title: this.title,
      dslType: APP,
      currentContent: this.content,
      activeThread: this.active?.opened ?? null,
    };
    return data;
  }

  _persistSoon() {
    clearTimeout(this._persistTimer);
    this._persistTimer = setTimeout(() => this._persistNow(), 400);
  }

  async _persistNow() {
    clearTimeout(this._persistTimer);
    this.data = this._currentData();
    if (IS_QUINE) saveDraft(this.content, this.vcs.headHash);
    else await this.lib.persist(this.data);
  }

  /** The history snapshot of a save (ShellLibrary.save writes the file first). */
  async commit(message, tag) {
    const author = (this.prefs.name || '').trim() || 'anonymous';
    const email = (this.prefs.email || '').trim() || '';
    await this.vcs.commit({ content: this.content, message: message || '', author, email, tag });
    // Images no text, draft or saved version mentions any more go now.
    const texts = [this.content, ...Object.values(this.data.drafts || {}), JSON.stringify(this.vcs.serialize().commits)];
    this.data.assets = pruneAssets(this.data.assets || {}, texts);
    clearDraft();
    this._refreshDirty();
    await this._persistNow();
  }

  _setTitle(title) {
    this.title = title;
    document.title = title;
    this._persistSoon();
  }

  /** Unsaved to the device: a dot on the menu caret (and on the menu's Save row). */
  _refreshDirty() {
    document.getElementById('th-name')?.classList.toggle('needs-save', !!(this.lib ? this.lib.needsSave : this.isDirty));
  }

  // ── Shell ─────────────────────────────────────────────────────────────────

  _buildShell() {
    const root = document.getElementById('unifile-app');
    root.className = 'wr-app th-app';
    root.innerHTML = `
      <div id="th-spectrum">
        <div id="th-band" title="Crystals — hover to see them, drag the open one to re-rank">
          <div class="th-band-grad"></div>
          <div class="th-markers"></div>
        </div>
        <div id="th-labels"></div>
      </div>
      <header id="th-head">
        <button id="th-name" aria-label="Menu"><span class="th-dot"></span><span class="th-name-text"></span><span class="th-view-tag" hidden>Tasks</span><span class="th-caret">${ICONS.caret}</span></button>
        <label id="th-search">${ICONS.search}<input id="th-q" type="search" placeholder="Search every note" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="Search every note"><button id="th-q-close" type="button" class="wr-icon-btn" title="Close search (Esc)" aria-label="Close search">${ICONS.close}</button></label>
        <button id="th-find" class="wr-icon-btn" title="Search (${formatShortcut('Mod-k')})" aria-label="Search">${ICONS.search}</button>
      </header>
      <main id="th-main">
        <div id="th-scroll"><div id="th-list"></div></div>
        <div id="th-jump">
          <button id="th-top" title="Jump to the top" aria-label="Jump to the top" hidden>${ICONS.top}</button>
          <button id="th-bottom" title="Jump to the latest" aria-label="Jump to the latest" hidden>${ICONS.bottom}</button>
        </div>
      </main>
      <footer id="th-compose"></footer>
      <div id="wr-overlay" hidden>
        <div id="wr-modal" role="dialog" aria-modal="true"></div>
      </div>`;

    document.getElementById('th-name').addEventListener('click', () => this._menu());
    document.getElementById('th-find').addEventListener('click', () => this.openSearch());
    this._bindSearch();
    this._applyLayout();
    document.getElementById('wr-overlay').addEventListener('click', (e) => {
      if (e.target.id === 'wr-overlay') this._closeSheet();
    });
    const scroll = document.getElementById('th-scroll');
    scroll.addEventListener('scroll', () => this._refreshJump(), { passive: true });
    document.getElementById('th-top').addEventListener('click', () => scroll.scrollTo({ top: 0, behavior: 'smooth' }));
    document.getElementById('th-bottom').addEventListener('click', () => scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'smooth' }));
  }

  _renderAll(opts = {}) {
    this._applyColor();
    this._renderBand();
    this._renderHead();
    this._renderBody(opts);
    this._renderComposer();
  }

  _isDark() {
    const forced = document.documentElement.getAttribute('data-wr-theme');
    if (forced) return forced === 'dark';
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }

  /** The open thread's colour on the whole app (outlines, buttons, links). */
  _applyColor() {
    const root = document.getElementById('unifile-app');
    const dark = this._isDark();
    const p = this.active?.spectrum;
    if (p == null) {
      root.style.removeProperty('--tc');
      root.style.removeProperty('--accent');
    } else {
      const c = colorAt(p, dark);
      root.style.setProperty('--tc', c);
      root.style.setProperty('--accent', c);
    }
    root.style.setProperty('--on-tc', dark ? '#111' : '#fff');
    root.style.setProperty('--spectrum', spectrumGradient(dark));
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim() || '#181818');
  }

  _renderHead() {
    const t = this.active;
    const name = document.querySelector('#th-name .th-name-text');
    name.textContent = t ? t.name : 'Start a crystal';
    document.getElementById('th-name').classList.toggle('is-done', !!t?.done);
    document.querySelector('#th-name .th-view-tag').hidden = !t || this.view !== 'tasks';
  }

  _renderComposer() {
    const t = this.active;
    document.getElementById('th-compose').hidden = !t;
    if (!t) return;
    const box = this.composer;
    box.setPlaceholder(this.view === 'tasks' ? 'Add a task — one per line' : `Message ${t.name}`);
    const key = this._draftKey();
    if (this._composerKey !== key) {
      if (this._composerKey) this._flushDraft();
      box.value = this.data.drafts?.[key] ?? '';
      this._composerKey = key;
    }
  }

  _draftKey() { return this.active ? `${this.active.opened}:${this.view === 'tasks' ? 'task' : 'note'}` : ''; }

  setView(view) {
    if (view === this.view || !this.active) return;
    this.view = view;
    this.editing = null;
    this._renderHead();
    this._renderBody({ toBottom: view === 'thread' });
    this._renderComposer();
  }

  /** Open another thread. */
  select(t, { view } = {}) {
    if (!t) return;
    if (this.search) this.closeSearch({ restore: false });
    this.active = t;
    this.editing = null;
    if (view) this.view = view;
    this._renderAll({ toBottom: this.view === 'thread' });
    this._persistSoon();
  }

  // ── The band ──────────────────────────────────────────────────────────────

  _bandThreads() {
    const list = onBand(this.model.threads);
    if (this.active && !list.includes(this.active)) list.push(this.active);   // an archived one being read
    return sortThreads(list);
  }

  _renderBand() {
    const marks = document.querySelector('#th-band .th-markers');
    const dark = this._isDark();
    const threads = this._bandThreads();
    marks.innerHTML = threads.map(t => {
      const cls = ['th-mk', t === this.active ? 'active' : '', t === this.found ? 'found' : '', t.done ? 'done' : '', isRetired(t) ? 'retired' : ''].join(' ');
      return `<span class="${cls}" data-key="${t.opened}" style="left:${(t.spectrum * 100).toFixed(2)}%;--c:${colorAt(t.spectrum, dark)}">${MARKER_SVG}</span>`;
    }).join('');
    document.getElementById('th-spectrum').toggleAttribute('data-found', !!this.found);
    if (document.getElementById('th-spectrum').hasAttribute('data-open')) this._renderLabels(this.found);
  }

  /** Every name under the band, stacked into lanes so none overlap. */
  _renderLabels(near = null) {
    const wrap = document.getElementById('th-labels');
    const dark = this._isDark();
    const threads = this._bandThreads();
    if (!threads.length) {
      wrap.innerHTML = '<div class="th-lb-empty">No crystals yet — click the band to start one</div>';
      wrap.style.height = '';
      return;
    }
    wrap.innerHTML = threads.map(t => `<button class="th-lb${t === this.active ? ' active' : ''}${t === near ? ' near' : ''}${t.done ? ' done' : ''}" data-key="${t.opened}" style="--c:${colorAt(t.spectrum, dark)}">${t.done ? '✓ ' : ''}${esc(t.name)}</button>`).join('');
    const W = wrap.clientWidth;
    const lanes = [];
    const LANE = 26;
    for (const el of wrap.children) {
      const t = threads.find(x => String(x.opened) === el.dataset.key);
      const w = el.offsetWidth;
      let x = t.spectrum * W - w / 2;
      x = Math.max(2, Math.min(W - w - 2, x));
      let lane = lanes.findIndex(right => right + 4 <= x);
      if (lane < 0) { lane = lanes.length; lanes.push(-Infinity); }
      lanes[lane] = x + w;
      el.style.left = `${x}px`;
      el.style.top = `${lane * LANE}px`;
    }
    wrap.style.height = `${lanes.length * LANE + 6}px`;
  }

  _nearest(p, threads = this._bandThreads()) {
    let best = null, d = Infinity;
    for (const t of threads) {
      const dd = Math.abs(t.spectrum - p);
      if (dd < d) { d = dd; best = t; }
    }
    return best;
  }

  _bindBand() {
    const spec = document.getElementById('th-spectrum');
    const band = document.getElementById('th-band');
    const labels = document.getElementById('th-labels');
    let drag = null;
    let closeTimer = null;
    const open = () => { clearTimeout(closeTimer); if (!spec.hasAttribute('data-open')) { spec.setAttribute('data-open', ''); this._renderLabels(); } };
    const close = (ms = 0) => {
      clearTimeout(closeTimer);
      closeTimer = setTimeout(() => { spec.removeAttribute('data-open'); labels.innerHTML = ''; labels.style.height = ''; }, ms);
    };
    const posOf = (e) => {
      const r = band.getBoundingClientRect();
      return { p: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), x: e.clientX - r.left, w: r.width };
    };
    const highlight = (t) => {
      labels.querySelectorAll('.th-lb').forEach(el => el.classList.toggle('near', t && el.dataset.key === String(t.opened)));
      band.querySelectorAll('.th-mk').forEach(el => el.classList.toggle('near', t && el.dataset.key === String(t.opened)));
    };

    spec.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') open(); });
    spec.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !drag) close(250); });
    band.addEventListener('pointermove', (e) => {
      if (drag) return;
      if (e.pointerType === 'mouse') highlight(this._nearest(posOf(e).p));
    });

    band.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      const { p, x, w } = posOf(e);
      const reach = e.pointerType === 'mouse' ? 10 : 22;
      const a = this.active && !isRetired(this.active) ? this.active : null;
      const onActive = a && Math.abs(a.spectrum * w - x) <= reach;
      drag = { id: e.pointerId, mode: onActive ? 'move' : 'scrub', x0: e.clientX, moved: false, reach, latched: false, from: a?.spectrum };
      try { band.setPointerCapture(e.pointerId); } catch { /* stale id */ }
      open();
      highlight(onActive ? a : this._nearest(p));
      e.preventDefault();
    });
    band.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const { p } = posOf(e);
      if (drag.mode === 'move') {
        if (!drag.latched && Math.abs(e.clientX - drag.x0) < 4) return;
        drag.latched = true;
        spec.setAttribute('data-moving', '');
        this.active.spectrum = Math.round(p * 1000) / 1000;
        this._applyColor();
        this._renderBand();
        this._renderLabels(this.active);
      } else {
        if (Math.abs(e.clientX - drag.x0) >= 6) drag.moved = true;
        highlight(this._nearest(p));
      }
    });
    const end = (e, cancelled) => {
      if (!drag || e.pointerId !== drag.id) return;
      const d = drag;
      drag = null;
      spec.removeAttribute('data-moving');
      if (cancelled) {
        if (d.latched && this.active) { this.active.spectrum = d.from; this._changed({ body: false }); }
      } else if (d.mode === 'move' && d.latched) {
        this._changed({ body: false });
        this._toast(`${this.active.name} re-ranked`);
      } else {
        // A plain tap on an empty stretch of the band starts a crystal there; a
        // tap on a marker (or a scrub, released anywhere) opens the nearest one.
        const { p, x, w } = posOf(e);
        const onMarker = this._bandThreads().some(t => Math.abs(t.spectrum * w - x) <= d.reach);
        if (d.mode === 'scrub' && !d.moved && !onMarker) {
          close(0);
          this._newThreadSheet(Math.round(p * 1000) / 1000);
          return;
        }
        const t = d.mode === 'move' ? this.active : this._nearest(p);
        if (t && t !== this.active) this.select(t);
      }
      if (e.pointerType !== 'mouse') close(900);
      else this._renderLabels();
    };
    band.addEventListener('pointerup', (e) => end(e, false));
    band.addEventListener('pointercancel', (e) => end(e, true));
    labels.addEventListener('pointerdown', (e) => { if (e.target.closest('.th-lb')) open(); });
    labels.addEventListener('click', (e) => {
      const key = e.target.closest('.th-lb')?.dataset.key;
      if (!key) return;
      const t = findThread(this.model, +key);
      if (t) this.select(t);
      close(e.pointerType === 'mouse' ? 0 : 300);
    });
  }

  // ── The thread & task views ──────────────────────────────────────────────

  _imageSrc = (name) => {
    const a = this.data.assets?.[name];
    return a ? assetDataUri(a) : null;
  };

  _renderBody({ toBottom = false } = {}) {
    // An edit in progress survives a redraw (a task ticked elsewhere, the band…).
    if (this.editing != null && this._editBox?.ed.isConnected) this._editValue = this._editBox.value;
    this._editBox = null;
    const list = document.getElementById('th-list');
    const scroll = document.getElementById('th-scroll');
    const t = this.active;
    if (this.search) {
      list.className = 'is-search';
      list.innerHTML = this._searchHtml();
      this._refreshJump();
      return;
    }
    list.className = this.view === 'tasks' && t ? 'is-tasks' : 'is-thread';
    if (!t) {
      list.innerHTML = this._emptyHtml();
    } else if (this.view === 'tasks') {
      list.innerHTML = this._tasksHtml(t);
    } else {
      list.innerHTML = this._threadHtml(t);
    }
    this._mountEdit();
    if (toBottom && this.view === 'thread') scroll.scrollTop = scroll.scrollHeight;
    else if (toBottom) scroll.scrollTop = 0;
    this._refreshJump();
  }

  _emptyHtml() {
    const archived = this.model.threads.filter(t => isRetired(t)).length;
    return `<div class="th-empty">
      <p class="th-empty-mark">${appMarkHtml(APP)}</p>
      <p>No open crystals.</p>
      <button class="wr-primary" data-act="new-thread">Start a crystal</button>
      ${archived ? `<button class="wr-lib-link" data-act="all-threads">${archived} in the archive</button>` : ''}
    </div>`;
  }

  _threadHtml(t) {
    const comments = [...t.comments].sort((a, b) => a.at - b.at);
    const out = [];
    out.push(`<div class="th-opened">Opened ${esc(fmtDay(t.opened))} · ${esc(fmtTime(t.opened))}</div>`);
    let day = null;
    for (const c of comments) {
      const d = dayKey(c.at);
      if (d !== day) { day = d; out.push(`<div class="th-day"><span>${esc(fmtDay(c.at))}</span></div>`); }
      if (this.editing === c.at) {
        out.push(`<article class="th-c editing" data-at="${c.at}"><div class="th-edit-host"></div></article>`);
        continue;
      }
      out.push(`<article class="th-c" data-at="${c.at}">
        <header><time datetime="${new Date(c.at).toISOString()}" title="${esc(new Date(c.at).toLocaleString())}">${esc(fmtTime(c.at))}</time>
        <span class="th-c-acts"><button class="th-c-link" data-act="copy-link" title="Copy link to this note" aria-label="Copy link to this note">${ICONS.link}</button><button class="th-c-more" data-act="comment-menu" aria-label="Note menu">⋯</button></span></header>
        <div class="th-c-body">${renderComment(c.body, { imageSrc: this._imageSrc, renderRef: this._renderRef }) || '<p class="th-mut">(empty)</p>'}</div>
      </article>`);
    }
    if (!comments.length) out.push('<div class="th-hint">Nothing here yet — write the first note below.</div>');
    if (t.done) {
      const gone = retiresAt(t.done);
      out.push(`<div class="th-done-note">
        <span>✓ Completed ${esc(fmtDay(t.done))} · ${esc(fmtTime(t.done))}</span>
        <span class="th-mut">${isRetired(t) ? 'Archived' : `On the band until the end of ${esc(fmtDay(gone - 1))}`}</span>
        <button class="wr-lib-link" data-act="reopen">Reopen</button>
      </div>`);
    } else {
      out.push(`<div class="th-complete"><button class="th-complete-btn" data-act="complete" title="Mark this crystal done — it stays on the band for three days">✓ Complete crystal</button></div>`);
    }
    return out.join('');
  }

  _tasksHtml(t) {
    const all = threadTasks(t);
    const open = all.filter(x => !x.done);
    const shown = this.taskFilter === 'all' ? all : open;
    const bar = `<div class="th-tbar">
      <button class="th-tback" data-act="to-thread" title="Back to the thread (Alt+T)">‹ Thread</button>
      <div class="th-seg th-seg-sm">
        <button data-filter="open" class="${this.taskFilter === 'open' ? 'active' : ''}">To do <b>${open.length}</b></button>
        <button data-filter="all" class="${this.taskFilter === 'all' ? 'active' : ''}">All <b>${all.length}</b></button>
      </div></div>`;
    if (!shown.length) {
      const msg = !all.length
        ? 'No tasks in this thread yet. Add one below — every line is a task.'
        : 'Nothing left to do here. ✓';
      return bar + `<div class="th-hint">${msg}</div>`;
    }
    return bar + '<ul class="th-tlist">' + shown.map(x => `
      <li class="th-trow${x.done ? ' done' : ''}" data-at="${x.at}" data-task="${x.nth}">
        <button class="th-check" type="button" data-task="${x.nth}" role="checkbox" aria-checked="${x.done}" aria-label="${x.done ? 'Done' : 'To do'}"></button>
        <button class="th-tjump" data-act="jump" title="Show this task in the thread">
          <span class="th-task-text">${inline(x.text, { imageSrc: this._imageSrc, renderRef: this._renderRef }) || '<i>(empty)</i>'}</span>
          <span class="th-tmeta">${esc(fmtDay(x.at))} · ${esc(fmtTime(x.at))} ↗</span>
        </button>
      </li>`).join('') + '</ul>';
  }

  _refreshJump() {
    const s = document.getElementById('th-scroll');
    const far = 240;
    document.getElementById('th-top').hidden = s.scrollTop < far;
    document.getElementById('th-bottom').hidden = s.scrollHeight - s.clientHeight - s.scrollTop < far;
  }

  _comment(at) { return this.active?.comments.find(c => c.at === +at) ?? null; }

  _bindList() {
    const list = document.getElementById('th-list');
    list.addEventListener('click', (e) => {
      if (this.search) { this._searchClick(e); return; }
      const ref = e.target.closest('[data-ref]');
      if (ref && !ref.closest('.th-ed') && !e.target.closest('a[href^="http"], a[href^="mailto"]')) {
        e.preventDefault();
        this._goToRef(ref.dataset.ref);
        return;
      }
      const check = e.target.closest('.th-check');
      if (check) {
        const host = check.closest('[data-at]');
        const c = this._comment(host?.dataset.at);
        if (!c) return;
        c.body = toggleTask(c.body, +check.dataset.task);
        this._changed({ body: false });
        this._patchAfterToggle(host, check);
        return;
      }
      const filt = e.target.closest('[data-filter]');
      if (filt) { this.taskFilter = filt.dataset.filter; this._renderBody(); return; }
      const img = e.target.closest('img.th-img');
      if (img) { this._showImage(img); return; }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      const art = e.target.closest('[data-at]');
      if (act === 'new-thread') this._newThreadSheet();
      else if (act === 'all-threads') this._threadsSheet();
      else if (act === 'reopen') this._setDone(false);
      else if (act === 'complete') this._setDone(true);
      else if (act === 'comment-menu') this._commentMenu(+art.dataset.at);
      else if (act === 'copy-link') this._copyLink(this.active, this._comment(art.dataset.at));
      else if (act === 'to-thread') this.setView('thread');
      else if (act === 'jump') this._jumpTo(+art.dataset.at, +art.dataset.task);
    });
  }

  _bindListKeys() {
    document.getElementById('th-list').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const ref = e.target.closest?.('.th-ref-card[data-ref]');
      if (ref) { e.preventDefault(); this._goToRef(ref.dataset.ref); }
    });
  }

  /** A task ticked: update in place (no re-render, no scroll jump). */
  _patchAfterToggle(host, check) {
    const done = check.getAttribute('aria-checked') !== 'true';
    check.setAttribute('aria-checked', String(done));
    check.setAttribute('aria-label', done ? 'Done' : 'To do');
    (check.closest('.th-task, .th-trow'))?.classList.toggle('done', done);
    if (this.view === 'tasks' && this.taskFilter === 'open' && done) {
      const row = check.closest('.th-trow');
      row?.classList.add('leaving');
      setTimeout(() => this._renderBody(), 450);
    } else if (this.view === 'tasks') {
      const bar = document.querySelector('.th-tbar');
      if (bar) bar.outerHTML = this._tasksHtml(this.active).match(/^<div class="th-tbar">[\s\S]*?<\/div><\/div>/)[0];
    }
  }

  _jumpTo(at, nth) {
    this.view = 'thread';
    this.editing = null;
    this._renderHead();
    this._renderBody();
    this._renderComposer();
    const art = document.querySelector(`#th-list .th-c[data-at="${at}"]`);
    if (!art) return;
    const target = (nth != null && art.querySelector(`.th-task[data-task="${nth}"]`)) || art;
    target.scrollIntoView({ block: 'center' });
    for (const el of new Set([art, target])) {
      el.classList.remove('flash');
      void el.offsetWidth;
      el.classList.add('flash');
    }
  }

  _commentMenu(at) {
    const c = this._comment(at);
    if (!c) return;
    const modal = this._openSheet(`
      <div class="wr-sheet-head">Note · ${esc(fmtDay(c.at))} ${esc(fmtTime(c.at))}</div>
      <div class="wr-menu">
        <button data-m="link">Copy link</button>
        <button data-m="edit">Edit</button>
        <button data-m="copy">Copy text</button>
        <button data-m="delete" class="th-danger">Delete note…</button>
      </div>`);
    modal.addEventListener('click', async (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (!m) return;
      this._closeSheet();
      if (m === 'link') {
        this._copyLink(this.active, c);
      } else if (m === 'edit') {
        this._startEdit(c.at);
      } else if (m === 'copy') {
        try { await navigator.clipboard.writeText(c.body); this._toast('Copied'); } catch { this._toast('Could not copy'); }
      } else if (m === 'delete') {
        if (!confirm('Delete this note? (It stays in saved versions.)')) return;
        this.active.comments = this.active.comments.filter(x => x !== c);
        this._changed();
      }
    });
  }

  /** Edit a note in place — the same formatted box, Enter saves, Esc cancels. */
  _startEdit(at) {
    if (this.view !== 'thread') { this.view = 'thread'; this._renderHead(); this._renderComposer(); }
    this.editing = at;
    this._editValue = null;
    this._renderBody();
    const art = document.querySelector(`#th-list .th-c[data-at="${at}"]`);
    art?.scrollIntoView({ block: 'nearest' });
    this._editBox?.focus();
  }

  _mountEdit() {
    if (this.editing == null) return;
    const host = document.querySelector('#th-list .th-edit-host');
    const c = this._comment(this.editing);
    if (!host || !c) return;
    this._editBox = new Composer(host, {
      compact: true,
      refChip: this._refChip,
      refFromText,
      placeholder: 'Empty — Save deletes the note',
      imageSrc: this._imageSrc,
      onImages: (files) => this._storeImages(files),
      onSubmit: () => this._saveEdit(),
      onCancel: () => { this.editing = null; this._editValue = null; this._renderBody(); },
    });
    this._editBox.value = this._editValue ?? c.body;
  }

  _saveEdit() {
    const c = this._comment(this.editing);
    if (!c || !this._editBox) return;
    c.body = this._editBox.value.trim();
    this.editing = null;
    this._editValue = null;
    if (!c.body) this.active.comments = this.active.comments.filter(x => x !== c);
    this._changed();
  }

  _showImage(img) {
    const modal = this._openSheet(`
      <div class="wr-sheet-head">${esc(img.alt || img.dataset.asset || 'Image')}</div>
      <div class="wr-sheet-body th-img-view"><img src="${esc(img.src)}" alt="${esc(img.alt)}"></div>`, 'tall');
    modal.querySelector('img').addEventListener('click', () => this._closeSheet());
  }

  // ── Composer ──────────────────────────────────────────────────────────────

  _bindComposer() {
    this.composer = new Composer(document.getElementById('th-compose'), {
      placeholder: 'Message',
      refChip: this._refChip,
      refFromText,
      imageSrc: this._imageSrc,
      onImages: (files) => this._storeImages(files),
      onSubmit: () => this._post(),
      onInput: () => {
        clearTimeout(this._draftTimer);
        this._draftTimer = setTimeout(() => this._flushDraft(), 250);
      },
      // ↑ in an empty box edits your last note (Slack).
      onEditLast: () => {
        if (this.view !== 'thread' || !this.active?.comments.length) return false;
        const last = this.active.comments.reduce((m, c) => (c.at > m.at ? c : m));
        this._startEdit(last.at);
        return true;
      },
    });
  }

  /** The box's text → the open thread's draft (kept with the document, not the text). */
  _flushDraft() {
    clearTimeout(this._draftTimer);
    const k = this._composerKey;
    if (!k || !this.composer) return;
    const v = this.composer.value;
    if (v) this.data.drafts[k] = v; else delete this.data.drafts[k];
    this._persistSoon();
  }

  _post() {
    if (!this.active) return;
    const text = this.composer.value.trim();
    if (!text) return;
    clearTimeout(this._draftTimer);
    // In the task view every line is a task (one already written as a task stays one).
    const body = this.view === 'tasks'
      ? text.split('\n').map(l => l.trim()).filter(Boolean)
        .map(l => (/^(?:[-*+]\s+)?\[[ xX]\]/.test(l) ? l : `- [ ] ${l.replace(/^(?:[-*+]|\d+[.)])\s+/, '')}`)).join('\n')
      : text;
    addComment(this.active, body);
    delete this.data.drafts[this._draftKey()];
    this.composer.clear();
    this._changed({ toBottom: this.view === 'thread' });
    if (this.view === 'tasks') this._toast('Task added');
  }

  /** Pasted / picked images → document assets; `[{ name, src }]` for the box. */
  async _storeImages(files) {
    const out = [];
    for (const f of files) {
      const enc = await encodeImage(f);
      if (!enc) continue;
      const assets = this.data.assets;
      let name = Object.keys(assets).find(n => assets[n].type === enc.type && assets[n].data === enc.data);
      if (!name) {
        const base = f.name && !/^image\.\w+$/i.test(f.name) ? f.name : `paste-${stampName()}`;
        name = uniqueAssetName(assetNameFor(base, enc.type), assets);
        assets[name] = enc;
      }
      out.push({ name, src: assetDataUri(assets[name]) });
    }
    if (!out.length) this._toast('Could not read that image');
    else this._persistSoon();
    return out;
  }

  // ── Note references (Slack's "Copy link") ─────────────────────────────────

  /**
   * A note's link: the app's own URL with the reference as its hash (it opens
   * {crystal} on that note), or the bare token where there is no web address
   * (a quine on file:).  Pasted into a note it becomes a reference — a
   * preview card on a line of its own, a chip inside a sentence.
   */
  async _copyLink(t, c) {
    if (!t || !c) return;
    const tok = noteRef(t, c);
    const link = /^https?:$/.test(location.protocol) ? `${location.origin}${location.pathname}#${tok}` : tok;
    if (await copyText(link)) this._toast('Link copied — paste it into a note to quote this one');
    else this._toast('Could not copy the link');
  }

  /** A reference in a rendered note: the preview card (own line) or a chip. */
  _renderRef = (ref, { block = false } = {}) => {
    const { thread: t, comment: c } = ref ? findNote(this.model, ref) : { thread: null, comment: null };
    const tok = esc(ref?.token ?? '');
    if (!c) {
      const what = t ? `a note in ${esc(t.name)} that is no longer there` : 'a note that is no longer here';
      return block
        ? `<div class="th-ref-card missing"${t ? ` data-ref="${tok}"` : ''}>↪ ${what}</div>`
        : '<span class="th-ref-chip missing">↪ missing note</span>';
    }
    const color = colorAt(t.spectrum, this._isDark());
    const when = `${esc(fmtDay(c.at))} · ${esc(fmtTime(c.at))}`;
    if (!block) {
      return `<a class="th-ref-chip" href="#${tok}" data-ref="${tok}" style="--c:${color}" title="Open this note"><span class="th-dot"></span>${esc(t.name)} <span class="th-ref-when">${when}</span></a>`;
    }
    // A short note shows whole; a long one is cut to a few lines (the card opens it all).
    const plain = noteText(c.body);
    const long = plain.length > 280 || plain.split('\n').length > 5 || /```|~~~/.test(c.body);
    const body = renderComment(c.body, { imageSrc: this._imageSrc, renderRef: (r) => this._renderRef(r, { block: false }) });
    return `<div class="th-ref-card${long ? ' is-long' : ''}" role="link" tabindex="0" data-ref="${tok}" style="--c:${color}" title="Open this note">
      <div class="th-ref-head"><span class="th-dot"></span><b>${esc(t.name)}</b><span class="th-ref-when">${when}${t.done ? ' · ✓' : ''}</span></div>
      <div class="th-ref-body">${body || '<p class="th-mut">(empty)</p>'}</div>
      ${long ? '<div class="th-ref-more">Open the whole note ›</div>' : ''}
    </div>`;
  };

  /** A reference inside the composer: a chip that is one unit (Backspace takes it whole). */
  _refChip = (ref) => {
    const r = typeof ref === 'string' ? parseNoteRef(ref) : ref;
    if (!r) return esc(String(ref ?? ''));
    const { thread: t, comment: c } = findNote(this.model, r);
    const color = t ? colorAt(t.spectrum, this._isDark()) : 'var(--dim)';
    const label = c ? `${esc(t.name)} · ${esc(fmtDay(c.at))} ${esc(fmtTime(c.at))}` : 'missing note';
    return `<span class="th-ref-chip" contenteditable="false" data-ref="${esc(r.token)}" style="--c:${color}"><span class="th-dot"></span>${label}</span>`;
  };

  /** A reference in the exported page: plain text. */
  _staticRef = (ref) => {
    const { thread: t, comment: c } = ref ? findNote(this.model, ref) : {};
    return c ? `<i>↪ ${esc(t.name)} · ${esc(new Date(c.at).toLocaleString())}</i>` : '<i>↪ a missing note</i>';
  };

  _goToRef(token) {
    const r = parseNoteRef(token);
    const { thread: t, comment: c } = r ? findNote(this.model, r) : {};
    if (!t) { this._toast('That note is no longer here'); return; }
    this._showNote(t, c?.at ?? null);
    if (!c) this._toast('That note was deleted — here is its crystal');
  }

  /** Opened with `#crystal:…/…` (a copied link followed from outside the app). */
  _openHash() {
    let h = location.hash;
    try { h = decodeURIComponent(h); } catch { /* keep */ }
    const tok = refFromText(h);
    if (!tok) return;
    history.replaceState(null, '', location.pathname + location.search);
    this._closeSheet();
    this._goToRef(tok);
  }

  /** Open a crystal's thread on one note: scrolled to, flashed, the search terms marked. */
  _showNote(t, at, { terms = [] } = {}) {
    if (this.search) this.closeSearch({ restore: false });
    this.active = t;
    this.view = 'thread';
    this.editing = null;
    this._renderAll({ toBottom: true });
    this._persistSoon();
    if (at == null) return;
    const art = document.querySelector(`#th-list .th-c[data-at="${at}"]`);
    if (!art) return;
    if (terms.length) markTerms(art.querySelector('.th-c-body'), terms);
    art.scrollIntoView({ block: 'center' });
    art.classList.remove('flash');
    void art.offsetWidth;
    art.classList.add('flash');
  }

  // ── Search (the header's ⌕) ───────────────────────────────────────────────

  /**
   * The header becomes one search field and the stream the matching NOTES of
   * every crystal (newest first, the words marked in context).  Tapping a hit
   * lights its crystal on the band; tapping it again, its Open button or
   * Enter opens the crystal's thread on that note.
   */
  _bindSearch() {
    const q = document.getElementById('th-q');
    q.addEventListener('input', () => {
      if (!this.search) return;
      this.search.q = q.value;
      this._selectHit(-1, { render: false });
      this._renderBody();
      document.getElementById('th-scroll').scrollTop = 0;
    });
    q.addEventListener('keydown', (e) => {
      if (!this.search) return;
      const n = this._hits?.length ?? 0;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!n) return;
        const down = e.key === 'ArrowDown';
        const i = this.search.sel < 0 ? (down ? 0 : n - 1) : (this.search.sel + (down ? 1 : -1) + n) % n;
        this._selectHit(i);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const hit = this._hits?.[Math.max(0, this.search.sel)];
        if (hit && (this.search.sel >= 0 || !matchMedia('(pointer: coarse)').matches)) this._openHit(hit);
        else q.blur();                                  // a phone's "search" key: drop the keyboard, read the list
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.closeSearch();
      }
    });
    document.getElementById('th-q-close').addEventListener('click', (e) => { e.preventDefault(); this.closeSearch(); });
  }

  openSearch() {
    const q = document.getElementById('th-q');
    if (!this.search) {
      this._closeSheet();
      if (this.editing != null) { this.editing = null; this._editValue = null; }
      this._flushDraft();
      this.search = { q: '', sel: -1, scroll: document.getElementById('th-scroll').scrollTop };
      q.value = '';
      document.getElementById('unifile-app').setAttribute('data-search', '');
      this._renderBody();
    }
    q.focus();
    q.select();
  }

  closeSearch({ restore = true } = {}) {
    if (!this.search) return;
    const { scroll } = this.search;
    this.search = null;
    this._hits = null;
    this.found = null;
    document.getElementById('unifile-app').removeAttribute('data-search');
    document.getElementById('th-q').blur();
    this._renderBand();
    if (restore) {
      this._renderBody();
      document.getElementById('th-scroll').scrollTop = scroll;
      this._refreshJump();
    }
  }

  _searchHtml() {
    const q = this.search.q;
    const terms = parseTerms(q);
    if (!terms.length) {
      this._hits = [];
      return '<div class="th-hint th-s-hint">Search every note in every crystal.<br><span class="th-mut">All the words must appear · "quote" a phrase · the crystal\'s name counts too</span></div>';
    }
    const dark = this._isDark();
    const hits = this._hits = searchNotes(this.model, q);
    const names = searchThreads(this.model, q);
    const out = [];
    if (names.length) {
      out.push(`<div class="th-s-crystals"><span class="th-mut">Crystals</span>${names.map(t =>
        `<button class="th-s-crystal${t === this.found && this.search.sel < 0 ? ' sel' : ''}" data-key="${t.opened}" style="--c:${colorAt(t.spectrum, dark)}"><span class="th-dot"></span><span>${markHtml(t.name, termRanges(t.name, terms))}</span></button>`).join('')}</div>`);
    }
    out.push(`<div class="th-s-count">${hits.length ? `${hits.length === 200 ? '200+' : hits.length} ${hits.length === 1 ? 'note' : 'notes'}` : 'No notes match'}</div>`);
    hits.forEach((h, i) => {
      const t = h.thread, c = h.comment;
      out.push(`<div class="th-s-hit${i === this.search.sel ? ' sel' : ''}" data-i="${i}" style="--c:${colorAt(t.spectrum, dark)}">
        <div class="th-s-head"><span class="th-dot"></span><b>${markHtml(t.name, h.nameMarks)}</b>
          <span class="th-s-when">${esc(fmtDay(c.at))} · ${esc(fmtTime(c.at))}${h.retired ? ' · archived' : t.done ? ' · completed' : ''}</span>
          <button class="th-s-go" data-act="s-go" title="Open the thread on this note">Open ›</button></div>
        <div class="th-s-snip">${markHtml(h.snippet.text, h.snippet.marks) || '<i class="th-mut">(an image)</i>'}</div>
      </div>`);
    });
    return out.join('');
  }

  /** Select a hit: its row lit, its crystal lit on the band. */
  _selectHit(i, { render = true } = {}) {
    if (!this.search) return;
    this.search.sel = i;
    this.found = this._hits?.[i]?.thread ?? null;
    this._renderBand();
    if (!render) return;
    document.querySelectorAll('#th-list .th-s-hit.sel, #th-list .th-s-crystal.sel').forEach(el => el.classList.remove('sel'));
    const row = document.querySelector(`#th-list .th-s-hit[data-i="${i}"]`);
    row?.classList.add('sel');
    row?.scrollIntoView({ block: 'nearest' });
  }

  _openHit(hit) {
    this._showNote(hit.thread, hit.comment.at, { terms: parseTerms(this.search?.q ?? '') });
  }

  _searchClick(e) {
    const chip = e.target.closest('.th-s-crystal');
    if (chip) {
      const t = findThread(this.model, +chip.dataset.key);
      if (!t) return;
      if (chip.classList.contains('sel')) { this._showNote(t, null); return; }
      this._selectHit(-1);
      this.found = t;
      this._renderBand();
      chip.classList.add('sel');
      return;
    }
    const row = e.target.closest('.th-s-hit');
    if (!row) return;
    const i = +row.dataset.i;
    const hit = this._hits?.[i];
    if (!hit) return;
    if (e.target.closest('[data-act="s-go"]') || this.search.sel === i) { this._openHit(hit); return; }
    this._selectHit(i);
  }

  // ── Threads: new, rename, re-rank, complete, delete ──────────────────────

  _pickerHtml(value, except = null) {
    const dark = this._isDark();
    const ticks = this._bandThreads().filter(t => t !== except)
      .map(t => `<span class="th-mk th-pick-tick" style="left:${(t.spectrum * 100).toFixed(2)}%;--c:${colorAt(t.spectrum, dark)}" title="${esc(t.name)}">${MARKER_SVG}</span>`).join('');
    return `<div class="th-pick" style="--spectrum:${spectrumGradient(dark)}" data-value="${value}">
      <div class="th-pick-grad"></div>${ticks}<span class="th-mk active th-pick-handle" style="left:${value * 100}%">${MARKER_SVG}</span>
    </div>
    <div class="th-pick-legend"><span>most important</span><span>least</span></div>`;
  }

  _bindPicker(modal, onChange) {
    const pick = modal.querySelector('.th-pick');
    const handle = pick.querySelector('.th-pick-handle');
    let id = null;
    const set = (e) => {
      const r = pick.getBoundingClientRect();
      const v = Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 1000) / 1000;
      pick.dataset.value = String(v);
      handle.style.left = `${v * 100}%`;
      onChange?.(v);
    };
    pick.addEventListener('pointerdown', (e) => { id = e.pointerId; try { pick.setPointerCapture(id); } catch { /* */ } set(e); e.preventDefault(); });
    pick.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
    pick.addEventListener('pointerup', () => { id = null; });
    pick.addEventListener('pointercancel', () => { id = null; });
    return () => +pick.dataset.value;
  }

  _newThreadSheet(at = null) {
    const value = at ?? openSpot(onBand(this.model.threads));
    const modal = this._openSheet(`
      <div class="wr-sheet-head">New crystal</div>
      <div class="wr-sheet-body">
        <label class="wr-field">Short name
          <input id="th-new-name" type="text" maxlength="${NAME_MAX}" placeholder="e.g. Roof, Visa, Q1 taxes" autocomplete="off" enterkeyhint="done">
        </label>
        <div class="wr-field">Importance — tap or drag along the band</div>
        ${this._pickerHtml(value)}
        <div class="th-sheet-actions"><button class="wr-primary" id="th-new-go">Start crystal</button></div>
      </div>`);
    const get = this._bindPicker(modal, (v) => { modal.querySelector('.th-pick-handle').style.setProperty('--c', colorAt(v, this._isDark())); });
    modal.querySelector('.th-pick-handle').style.setProperty('--c', colorAt(value, this._isDark()));
    const name = modal.querySelector('#th-new-name');
    const go = () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      this._closeSheet();
      const t = addThread(this.model, { name: n, spectrum: get() });
      this.active = t;
      this.view = 'thread';
      this._changed({ toBottom: true });
      this._renderComposer();
      this.composer.focus();
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    modal.querySelector('#th-new-go').addEventListener('click', go);
    setTimeout(() => name.focus(), 60);
  }

  _renameThread() {
    const t = this.active;
    const n = (window.prompt(`Crystal name (up to ${NAME_MAX} characters):`, t.name) ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
    if (!n || n === t.name) return;
    t.name = n;
    this._changed({ body: false });
    this._renderComposer();
    this.composer.setPlaceholder(`Message ${n}`);
  }

  _rankSheet() {
    const t = this.active;
    const before = t.spectrum;
    const modal = this._openSheet(`
      <div class="wr-sheet-head">Re-rank “${esc(t.name)}”</div>
      <div class="wr-sheet-body">
        ${this._pickerHtml(t.spectrum, t)}
        <p class="th-mut th-small">Tip: you can also drag the crystal's marker along the band at the top.</p>
        <div class="th-sheet-actions"><button class="wr-lib-link" id="th-rank-cancel">Cancel</button><button class="wr-primary" id="th-rank-go">Done</button></div>
      </div>`);
    this._bindPicker(modal, (v) => { t.spectrum = v; this._applyColor(); this._renderBand(); });
    modal.querySelector('#th-rank-go').addEventListener('click', () => { this._closeSheet(); this._changed({ body: false }); });
    modal.querySelector('#th-rank-cancel').addEventListener('click', () => { t.spectrum = before; this._closeSheet(); this._applyColor(); this._renderBand(); });
  }

  _setDone(done) {
    const t = this.active;
    if (!t) return;
    t.done = done ? Date.now() : null;
    this._changed({ toBottom: done });
    this._toast(done ? `${t.name} completed — it leaves the band in three days` : `${t.name} reopened`);
  }

  _deleteThread() {
    const t = this.active;
    if (!confirm(`Delete the crystal “${t.name}” and its ${t.comments.length} notes? (Saved versions keep it.)`)) return;
    this.model.threads = this.model.threads.filter(x => x !== t);
    this.active = onBand(this.model.threads)[0] ?? null;
    this.view = 'thread';
    this._changed({ toBottom: true });
    this._renderComposer();
  }

  /** Every thread: on the band (by rank), completed, and the archive. */
  _threadsSheet() {
    const dark = this._isDark();
    const all = sortThreads(this.model.threads);
    const open = all.filter(t => !t.done);
    const done = all.filter(t => t.done && !isRetired(t));
    const archived = all.filter(t => isRetired(t)).sort((a, b) => b.done - a.done);
    const row = (t) => {
      const c = taskCounts(t);
      const last = t.comments.reduce((m, x) => Math.max(m, x.at), t.opened);
      return `<button class="th-trow-t${t === this.active ? ' current' : ''}" data-key="${t.opened}" style="--c:${colorAt(t.spectrum, dark)}">
        <span class="th-dot"></span>
        <span class="th-tt-name">${esc(t.name)}</span>
        <span class="th-tt-meta">${c.total ? `${c.open}/${c.total} · ` : ''}${esc(ago(last))}</span>
      </button>`;
    };
    const sec = (title, list) => list.length ? `<h4 class="th-sec">${title}</h4>${list.map(row).join('')}` : '';
    const modal = this._openSheet(`
      <div class="wr-sheet-head wr-lib-head"><span>Crystals</span><button class="wr-primary wr-lib-new" data-act="new">+ New</button></div>
      <div class="wr-sheet-body th-threads">
        ${sec('Open', open)}${sec('Completed — on the band for three days', done)}${sec('Archive', archived)}
        ${all.length ? '' : '<div class="wr-clean">No crystals yet.</div>'}
      </div>`, 'tall');
    modal.addEventListener('click', (e) => {
      if (e.target.closest('[data-act="new"]')) { this._closeSheet(); this._newThreadSheet(); return; }
      const key = e.target.closest('[data-key]')?.dataset.key;
      const t = key && findThread(this.model, +key);
      if (!t) return;
      this._closeSheet();
      this.select(t, { view: 'thread' });
    });
  }

  _step(dir) {
    const list = this._bandThreads();
    const i = list.indexOf(this.active);
    const t = list[(i + dir + list.length) % list.length];
    if (t && t !== this.active) this.select(t);
  }

  _bindKeys() {
    document.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === 'Escape') {
        if (!document.getElementById('wr-overlay').hidden) this._closeSheet();
        else if (this.search) this.closeSearch();
        return;
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); this.openSearch(); return; }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); this.lib.save(); return; }
      if (mod && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); this.lib.save({ major: true }); return; }
      // Crystals switch like browser tabs: Ctrl+Tab / Ctrl+Shift+Tab (and Ctrl+PageDown /
      // PageUp, which a browser tab lets through where it keeps Ctrl+Tab for itself).
      if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === 'Tab') { e.preventDefault(); this._step(e.shiftKey ? -1 : 1); return; }
      if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === 'PageDown' || e.key === 'PageUp')) { e.preventDefault(); this._step(e.key === 'PageUp' ? -1 : 1); return; }
      if (mod && e.shiftKey && e.code === 'Backslash' && this._canWiden()) { e.preventDefault(); this._setLayout(this._layout() === 'full' ? 'column' : 'full'); return; }
      if (e.altKey && !mod && e.code === 'KeyT') { e.preventDefault(); this.setView(this.view === 'tasks' ? 'thread' : 'tasks'); return; }
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || document.activeElement?.isContentEditable;
      if (typing || !document.getElementById('wr-overlay').hidden) return;
      if (e.key === '/' && !mod) { e.preventDefault(); this.openSearch(); return; }
      const s = document.getElementById('th-scroll');
      if (e.key === 'Home') { e.preventDefault(); s.scrollTop = 0; }
      if (e.key === 'End') { e.preventDefault(); s.scrollTop = s.scrollHeight; }
    });
  }

  // ── The app menu ──────────────────────────────────────────────────────────

  /**
   * THE menu — the header's only one (the crystal's name opens it): this
   * crystal (Tasks / Thread, rename, re-rank, complete, delete), the crystals
   * (all, new), the document (save, history, restore, text, export) and the
   * app (width, update, guide, settings, about).
   */
  _menu() {
    const t = this.active;
    const lib = this.lib;
    const c = t ? taskCounts(t) : null;
    const desktop = matchMedia('(pointer: fine)').matches;
    const canForce = !IS_QUINE && location.protocol !== 'file:' && 'serviceWorker' in navigator;
    const head = t
      ? `<div class="wr-sheet-head th-sheet-tc"><span class="th-dot"></span>${esc(t.name)}
          <span class="th-mut th-head-meta">${t.comments.length} ${t.comments.length === 1 ? 'note' : 'notes'} · ${c.open}/${c.total} tasks open</span></div>`
      : '<div class="wr-sheet-head">{crystal}</div>';
    const crystal = t ? `
        ${this.view === 'tasks'
          ? '<button data-m="thread">Back to the thread</button>'
          : `<button data-m="tasks">Tasks${c.open ? ` <span class="wr-menu-ver">${c.open} open</span>` : ''}</button>`}
        <button data-m="rename">Rename…</button>
        <button data-m="rank">Re-rank on the spectrum…</button>
        ${t.done ? '<button data-m="reopen">Reopen crystal</button>' : '<button data-m="done">✓ Complete crystal</button>'}
        <button data-m="delete" class="th-danger">Delete crystal…</button>
        <hr>` : '';
    const modal = this._openSheet(`${head}
      <div class="wr-menu">${crystal}
        <button data-m="all">All crystals</button>
        <button data-m="new">New crystal</button>
        <hr>
        <button data-m="save"${lib.needsSave && lib.nextVersion ? '' : ' disabled'}>Save a copy${lib.nextVersion ? ` <span class="wr-menu-ver">${lib.nextVersion}</span>` : ''} to device${lib.needsSave ? ' <span class="wr-menu-dot"></span>' : ''}</button>
        ${lib.nextMajor ? `<button data-m="save-major">Save as new major <span class="wr-menu-ver">${lib.nextMajor}</span></button>` : ''}
        <button data-m="history">History${lib.savedVersion ? ` <span class="wr-menu-ver">${lib.savedVersion}</span>` : ''}</button>
        <button data-m="restore">Restore from a file…</button>
        <button data-m="source">Edit as text…</button>
        <button data-m="export">Export…</button>
        <hr>
        ${this._canWiden() ? `<button data-m="layout">${this._layout() === 'full' ? 'Narrow column' : 'Full width'} <span class="wr-menu-ver">${formatShortcut('Mod-Shift-\\')}</span></button>` : ''}
        ${desktop ? '<button data-m="narrow">Narrow window</button>' : ''}
        ${canForce ? `<button data-m="update">Update — reinstall the latest build${this._updateAvailable ? ' <span class="wr-menu-dot"></span>' : ''}</button>` : ''}
        <button data-m="guide">Guide</button>
        <button data-m="settings">Settings</button>
        <button data-m="about">About</button>
      </div>`);
    modal.addEventListener('click', (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (!m) return;
      this._closeSheet();
      ({
        tasks: () => this.setView('tasks'),
        thread: () => this.setView('thread'),
        rename: () => this._renameThread(),
        rank: () => this._rankSheet(),
        done: () => this._setDone(true),
        reopen: () => this._setDone(false),
        delete: () => this._deleteThread(),
        search: () => this.openSearch(),
        all: () => this._threadsSheet(),
        new: () => this._newThreadSheet(),
        save: () => lib.save(),
        'save-major': () => lib.save({ major: true }),
        history: () => this._openHistory(),
        restore: () => this._restoreFromFile(),
        source: () => this._sourceSheet(),
        export: () => this._openExport(),
        layout: () => this._setLayout(this._layout() === 'full' ? 'column' : 'full'),
        narrow: () => { this._setLayout('column'); this._narrow(true); },
        update: () => this._forceUpdate(),
        guide: () => this._openGuide(),
        settings: () => this._openSettings(),
        about: () => this._openAbout(),
      })[m]?.();
    });
  }

  /** One document per device: a saved copy REPLACES the threads (an unsaved change until the next save). */
  async _restoreFromFile() {
    let picked;
    try { picked = await pickDocumentFromDevice({}); } catch (e) { this._toast(e?.message ?? String(e)); return; }
    if (!picked) return;
    const text = picked.data ? String(picked.data.currentContent ?? '') : picked.text;
    const m = parse(text);
    if (!m.threads.length) { this._toast(`No crystals in ${picked.fileName}`); return; }
    if (!confirm(`Replace your crystals with the ${m.threads.length} in “${picked.fileName}”? (Your current crystals stay in History if you saved them.)`)) return;
    if (picked.data?.assets) this.data.assets = { ...this.data.assets, ...picked.data.assets };
    this.setContent(serialize(m));
    this._toast(`Restored from ${picked.fileName}`);
  }

  _sourceSheet() {
    const modal = this._openSheet(`
      <div class="wr-sheet-head wr-lib-head"><span>The text</span><button class="wr-primary wr-lib-new" id="th-src-apply">Apply</button></div>
      <div class="wr-sheet-body th-src"><textarea spellcheck="false" autocapitalize="off" autocorrect="off">${esc(this.content)}</textarea>
      <p class="th-mut th-small"><code># Name</code> opens a crystal, <code>spectrum:</code> / <code>opened:</code> / <code>done:</code> under it set its place and times, <code>## &lt;time&gt;</code> opens a note.</p></div>`, 'tall');
    modal.querySelector('#th-src-apply').addEventListener('click', () => {
      const text = modal.querySelector('textarea').value;
      this._closeSheet();
      if (text !== this.content) { this.setContent(serialize(parse(text))); this._toast('Text applied'); }
    });
  }

  // ── History (the {write} sheet, verbatim in spirit) ──────────────────────

  _openHistory() {
    const commits = this.vcs.log();
    const dev = this.lib.device;
    const fmt = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const cur = this.lib.savedVersion, next = this.lib.nextVersion, major = this.lib.nextMajor;
    const label = !cur ? 'Never saved to the device' : this.isDirty ? `Changed since ${esc(cur)}` : `${esc(cur)} not on the device`;
    const pending = this.lib.needsSave ? `
      <div class="wr-pending">
        <div class="wr-pending-head"><span class="wr-node"></span>${label}</div>
        <div class="wr-pending-row">
          <input id="wr-commit-msg" type="text" placeholder="A note on this version (optional)" autocomplete="off">
          <button id="wr-commit-btn" class="wr-primary"${next ? '' : ' disabled'}>Save <b id="wr-commit-next">${esc(next ?? '—')}</b></button>
        </div>
        ${major ? `<label class="wr-pending-major"><input type="checkbox" id="wr-commit-major"> new major version (${esc(major)})</label>` : ''}
      </div>` : `<div class="wr-clean">On the device as ${esc(dev?.fileName ?? cur ?? '')}.</div>`;
    const list = commits.length ? commits.map(c => `
      <div class="wr-commit" data-hash="${c.hash}">
        <div class="wr-commit-line">
          <span class="wr-commit-msg">${esc(c.message || '(no message)')}</span>
          <span class="wr-tag">${esc(c.tag || shortHash(c.hash))}</span>
          ${dev && dev.savedHead === c.hash ? '<span class="wr-tag wr-exported">on device</span>' : ''}
        </div>
        <div class="wr-commit-meta">${esc(c.author || '')} · ${fmt(c.timestamp)}</div>
        <button class="wr-restore" data-hash="${c.hash}">Restore</button>
      </div>`).join('') : '<div class="wr-clean">No saves yet.</div>';
    const modal = this._openSheet(`
      <div class="wr-sheet-head">History</div>
      <div class="wr-sheet-body">${pending}<div class="wr-log">${list}</div></div>`, 'tall');
    modal.querySelector('#wr-commit-major')?.addEventListener('change', (e) => {
      const el = modal.querySelector('#wr-commit-next');
      if (el) el.textContent = e.target.checked ? (major ?? '—') : (next ?? '—');
    });
    modal.querySelector('#wr-commit-btn')?.addEventListener('click', async () => {
      const msg = modal.querySelector('#wr-commit-msg').value.trim();
      const isMajor = !!modal.querySelector('#wr-commit-major')?.checked;
      this._closeSheet();
      await this.lib.save({ message: msg, major: isMajor });
    });
    modal.addEventListener('click', (e) => {
      const btn = e.target.closest('.wr-restore');
      if (!btn) return;
      const hash = btn.dataset.hash;
      if (hash === this.vcs.headHash && !this.isDirty) { this._closeSheet(); return; }
      if (!confirm('Restore this version? Your current crystals stay in history only if saved.')) return;
      this.setContent(this.vcs.getContentAt(hash));
      this._closeSheet();
      this._toast('Restored — save to keep it');
    });
  }

  // ── Export ────────────────────────────────────────────────────────────────

  _slug() { return (this.title || 'crystal').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'crystal'; }

  _openExport() {
    const modal = this._openSheet(`
      <div class="wr-sheet-head">Export</div>
      <div class="wr-menu">
        <button data-act="md">Text (.md) — every crystal, as written</button>
        <button data-act="html">Web page (.html) — readable, images included</button>
        ${IS_QUINE ? '<button data-act="quine">Save a copy (.html) — app + document in one file</button>' : ''}
      </div>`);
    modal.addEventListener('click', async (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (!act) return;
      this._closeSheet();
      try {
        if (act === 'md') await shareOrDownloadFile(this.content, this._slug() + '.md', 'text/markdown');
        if (act === 'html') await shareOrDownloadFile(this._staticPage(), this._slug() + '.html', 'text/html');
        if (act === 'quine') await shareOrDownloadFile(generateQuine(this._currentData(), this._staticBody(), this.title), this._slug() + '.html', 'text/html');
      } catch (err) {
        if (err?.name !== 'AbortError') this._toast('Export failed: ' + err.message);
      }
    });
  }

  _staticBody() {
    return sortThreads(this.model.threads).map(t => {
      const c = colorAt(t.spectrum, false);
      return `<section style="border-left:4px solid ${c};padding:4px 0 4px 14px;margin:0 0 28px">
        <h2 style="color:${c};margin:0 0 4px">${esc(t.name)}${t.done ? ' ✓' : ''}</h2>
        <p style="color:#888;margin:0 0 12px;font-size:13px">Opened ${esc(new Date(t.opened).toLocaleString())}${t.done ? ` · completed ${esc(new Date(t.done).toLocaleString())}` : ''}</p>
        ${[...t.comments].sort((a, b) => a.at - b.at).map(x => `<div style="margin:0 0 14px"><div style="color:#888;font-size:12px">${esc(new Date(x.at).toLocaleString())}</div>${renderComment(x.body, { imageSrc: this._imageSrc, renderRef: this._staticRef })}</div>`).join('')}
      </section>`;
    }).join('');
  }

  _staticPage() {
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(this.title)}</title><style>body{font:15px/1.55 -apple-system,system-ui,sans-serif;max-width:640px;margin:32px auto;padding:0 18px;color:#1a1a1a}
img{max-width:100%;border-radius:6px}code{background:#f1f1ee;padding:0 3px;border-radius:3px}pre{background:#f1f1ee;padding:8px;overflow:auto}
blockquote{margin:0;padding-left:12px;border-left:3px solid #ddd;color:#555}.th-tasklist{list-style:none;padding-left:0}
.th-check{display:inline-block;width:14px;height:14px;border:1.5px solid #888;border-radius:3px;margin-right:8px;vertical-align:-2px;background:none;padding:0}
.th-task.done .th-check{background:#888}.th-task.done .th-task-text{text-decoration:line-through;color:#888}</style></head>
<body><h1>${esc(this.title)}</h1>${this._staticBody()}</body></html>`;
  }

  // ── Guide / Settings / About ─────────────────────────────────────────────

  _openGuide() {
    this._openSheet(`
      <div class="wr-sheet-head">Guide</div>
      <div class="wr-sheet-body wr-prose th-guide">${GUIDE_HTML}</div>`, 'tall');
  }

  _openSettings() {
    const modal = this._openSheet(`
      <div class="wr-sheet-head">Settings</div>
      <div class="wr-sheet-body">
        <label class="wr-field">Your name <input id="th-set-name" type="text" value="${esc(this.prefs.name || '')}" autocomplete="name" placeholder="Stamped on saved versions"></label>
        <label class="wr-field">Width on a wide screen
          <select id="th-set-layout"><option value="full">The full window</option><option value="column">A narrow column</option></select>
        </label>
        <label class="wr-field">Theme
          <select id="th-set-theme"><option value="auto">System</option><option value="light">Light</option><option value="dark">Dark</option></select>
        </label>
      </div>`);
    modal.querySelector('#th-set-theme').value = this.prefs.thrTheme || 'auto';
    modal.querySelector('#th-set-layout').value = this._layout();
    modal.querySelector('#th-set-layout').addEventListener('change', (e) => this._setLayout(e.target.value));
    modal.querySelector('#th-set-name').addEventListener('change', (e) => { this.prefs.name = e.target.value; saveUserPrefs({ name: e.target.value }); });
    modal.querySelector('#th-set-theme').addEventListener('change', (e) => {
      this.prefs.thrTheme = e.target.value;
      saveUserPrefs({ thrTheme: e.target.value });
      this._applyTheme(e.target.value);
      this._renderAll();
    });
  }

  _applyTheme(mode) {
    const root = document.documentElement;
    if (mode === 'light' || mode === 'dark') root.setAttribute('data-wr-theme', mode);
    else root.removeAttribute('data-wr-theme');
  }

  _openAbout() {
    const canUpdate = !IS_QUINE && location.protocol !== 'file:';
    const modal = this._openSheet(`
      <div class="wr-sheet-head">About</div>
      <div class="wr-sheet-body">
        <p><b>{crystal}</b> v${esc(VERSION)}
          <span class="wr-mut">· build ${esc(BUILT)}${COMMIT ? ` · ${esc(COMMIT)}${COMMIT_AT ? ` (${esc(formatCommitAt(COMMIT_AT))})` : ''}` : ''}${isDevChannel() ? ' · dev channel — every push updates' : ''}</span></p>
        <p class="wr-mut">${IS_QUINE ? 'Single-file mode — the crystals and the app live in one .html file.' : 'App mode — your crystals are stored on this device (IndexedDB).'}</p>
        <p class="wr-mut">Fully offline. Nothing leaves your device. <br>unifile.app</p>
        ${canUpdate ? '<button id="wr-update-btn" class="wr-primary">Check for updates</button><div id="wr-update-status" class="wr-mut"></div>' : ''}
      </div>`);
    modal.querySelector('#wr-update-btn')?.addEventListener('click', () => this._checkUpdate(modal));
  }

  // ── Sheets & toasts (the wr-* sheet from upub.css) ────────────────────────

  _openSheet(html, cls = '') {
    const overlay = document.getElementById('wr-overlay');
    const modal = document.getElementById('wr-modal');
    modal.className = cls;
    modal.innerHTML = html;
    overlay.hidden = false;
    requestAnimationFrame(() => overlay.classList.add('open'));
    return modal;
  }

  _closeSheet() {
    const overlay = document.getElementById('wr-overlay');
    if (overlay.hidden) return;
    overlay.classList.remove('open');
    overlay.hidden = true;
    document.getElementById('wr-modal').innerHTML = '';
  }

  _toast(msg, { onTap, duration = 2600 } = {}) {
    document.querySelector('.wr-toast')?.remove();
    const el = document.createElement('div');
    el.className = 'wr-toast' + (onTap ? ' wr-toast-action' : '');
    el.textContent = msg;
    if (onTap) el.addEventListener('click', () => { el.textContent = 'Updating…'; onTap(); });
    document.getElementById('unifile-app').appendChild(el);
    setTimeout(() => el.classList.add('show'), 10);
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 400); }, duration);
  }

  // ── Width: fluid by default, a narrow column on request ───────────────────

  /**
   * The app is fluid: it fills the window at every width ('full', the
   * default). On a wide screen it can instead be a centred ≤ 520px column
   * ('column').  The choice is a
   * user pref (`thrLayout`): the menu → Full width / Narrow column (shown only
   * when the window is wide enough for it to matter), Settings, Mod+Shift+\.
   */
  _layout() { return this.prefs?.thrLayout === 'column' ? 'column' : 'full'; }

  _canWiden() { return innerWidth >= 600; }

  _setLayout(v) {
    this.prefs.thrLayout = v;
    saveUserPrefs({ thrLayout: v });
    this._applyLayout();
    if (document.getElementById('th-spectrum')?.hasAttribute('data-open')) this._renderLabels();
  }

  _applyLayout() {
    document.getElementById('unifile-app').dataset.layout = this._layout();
  }

  // ── A tall, thin window on the desktop ────────────────────────────────────

  /**
   * Browsers only let a page resize a window it opened — or an installed app
   * window (Chromium).  So the installed app narrows itself once, on its first
   * desktop launch; in a tab the column simply stays narrow (CSS).
   */
  _narrowOnce() {
    if (this._layout() !== 'column') return;               // fluid by default: never shrink the window unasked
    if (localStorage.getItem('uf_thr_narrowed')) return;
    if (!matchMedia('(display-mode: standalone)').matches || !matchMedia('(pointer: fine)').matches) return;
    localStorage.setItem('uf_thr_narrowed', '1');
    this._narrow(false);
  }

  _narrow(tell) {
    const w = 430;
    const h = Math.min(screen.availHeight || 900, 1100);
    const before = window.outerWidth;
    try { window.resizeTo(w, h); } catch { /* not allowed */ }
    if (tell) setTimeout(() => {
      if (Math.abs(window.outerWidth - before) < 4 && before > w + 20) {
        this._toast('This browser won’t let a tab resize itself — install {crystal} (or drag the window narrow) for the tall, thin layout.', { duration: 6000 });
      }
    }, 300);
  }

  // ── Updates (as in {write}) ──────────────────────────────────────────────

  _bindServiceWorker() {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(console.warn);
    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', async () => {
      if (!hadController) { hadController = true; return; }
      if (this._reloading) return;
      this._reloading = true;
      try { await this._persistNow(); } catch { /* best effort */ }
      location.reload();
    });
    const poke = () => navigator.serviceWorker.getRegistration().then(reg => reg?.update()).catch(() => {});
    poke();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') { poke(); this._renderBand(); }
      else { this._flushDraft(); this._persistNow(); }
    });
    window.addEventListener('pagehide', () => { this._flushDraft(); this._persistNow(); });
  }

  _autoUpdateCheck() {
    if (IS_QUINE || location.protocol === 'file:') return;
    setTimeout(async () => {
      try {
        const remote = await this._fetchRemoteVersion();
        if (!newerBuild(remote, BUILD)) return;
        this._updateAvailable = true;           // a dot on the menu's Update row
        if (isDevChannel()) {
          this._toast(`New build ${formatBuild(remote, { commit: true })} — updating…`, { duration: 10000 });
          this._applyUpdate();
        } else {
          this._toast(`v${remote.version} is available — tap to update`, { duration: 10000, onTap: () => this._applyUpdate() });
        }
      } catch { /* offline */ }
    }, 2500);
  }

  /**
   * The menu's Update row: reinstall the app from the server, whatever the
   * version check thinks. The gentle path (`_applyUpdate`) relies on the service
   * worker noticing a new build; when a phone holds on to an old worker or a
   * stale HTTP cache, that never happens. This one cannot miss: save the
   * document (it lives in IndexedDB, which is not touched), refetch the shell
   * past the HTTP cache, drop this app's service worker + caches, reload.
   */
  async _forceUpdate() {
    if (this._forcing) return;
    this._forcing = true;
    this._toast('Updating…', { duration: 15000 });
    try { this._flushDraft(); await this._persistNow(); } catch { /* best effort */ }
    this._reloading = true; // the controllerchange listener must not reload mid-way
    const step = (p, ms = 8000) => Promise.race([p, new Promise(r => setTimeout(r, ms))]).catch(() => {});
    // Refresh the HTTP cache so the reload cannot pick up a stale app.js.
    await step(Promise.all(['./', './index.html', './app.js', './app.css', './manifest.json', './sw.js']
      .map(u => fetch(u, { cache: 'reload' }))));
    await step((async () => {
      const regs = await navigator.serviceWorker.getRegistrations();
      const scope = new URL('./', location.href).href;
      await Promise.all(regs.filter(r => r.scope === scope).map(r => r.unregister()));
    })());
    await step((async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k.startsWith('unifile-thr')).map(k => caches.delete(k)));
    })());
    location.reload();
  }

  async _fetchRemoteVersion() {
    const res = await fetch(`../version.json?_=${Date.now()}`, { cache: 'no-store' });
    return remoteBuild(await res.json());
  }

  async _applyUpdate() {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) { location.reload(); return; }
    await reg.update();
    const drive = (sw) => {
      if (!sw) return;
      if (sw.state === 'installed') sw.postMessage('skipWaiting');
      else sw.addEventListener('statechange', () => { if (sw.state === 'installed') sw.postMessage('skipWaiting'); });
    };
    if (reg.waiting) drive(reg.waiting);
    else if (reg.installing) drive(reg.installing);
    else reg.addEventListener('updatefound', () => drive(reg.installing));
  }

  async _checkUpdate(modal) {
    const status = modal.querySelector('#wr-update-status');
    const btn = modal.querySelector('#wr-update-btn');
    status.textContent = 'Checking…';
    try {
      const remote = await this._fetchRemoteVersion();
      if (!newerBuild(remote, BUILD)) { status.textContent = `Up to date (${formatBuild(BUILD, { version: true })}).`; return; }
      status.textContent = isDevChannel() ? `New build ${formatBuild(remote, { commit: true })} available.` : `v${remote.version} available.`;
      btn.textContent = 'Update & reload';
      btn.onclick = () => { btn.textContent = 'Updating…'; btn.disabled = true; this._applyUpdate(); };
    } catch {
      status.textContent = 'Could not reach unifile.app (offline?).';
    }
  }

  // ── iOS viewport (see CLAUDE.md "Mobile / iOS" — load-bearing) ───────────

  _trackViewportHeight() {
    const set = () => {
      const vv = window.visualViewport;
      const root = document.documentElement.style;
      root.setProperty('--app-height', `${Math.round(vv?.height ?? window.innerHeight)}px`);
      root.setProperty('--app-vv-top', `${Math.round(vv?.offsetTop ?? 0)}px`);
    };
    set();
    window.addEventListener('resize', () => { set(); if (document.getElementById('th-spectrum')?.hasAttribute('data-open')) this._renderLabels(); });
    window.addEventListener('orientationchange', () => { set(); setTimeout(set, 300); });
    window.visualViewport?.addEventListener('resize', set);
    window.visualViewport?.addEventListener('scroll', set);
    window.addEventListener('pageshow', set);
    [50, 200, 500].forEach(ms => setTimeout(set, ms));
  }

  _lockWindowScroll() {
    const reset = () => {
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
      const se = document.scrollingElement;
      if (se && (se.scrollTop || se.scrollLeft)) { se.scrollTop = 0; se.scrollLeft = 0; }
    };
    window.addEventListener('scroll', reset, { passive: true });
    window.visualViewport?.addEventListener('scroll', reset);
    window.visualViewport?.addEventListener('resize', reset);
    document.addEventListener('focusout', () => setTimeout(reset, 50));
  }
}

// ── helpers ─────────────────────────────────────────────────────────────────

/** Copy text: the async clipboard, else the old selection trick (file:, older WebKit). */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* no */ }
  ta.remove();
  return ok;
}

/** Wrap every occurrence of the terms in `root`'s text in `<mark class="th-hl">`. */
function markTerms(root, terms) {
  if (!root || !terms.length) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.trim()) nodes.push(n);
  for (const n of nodes) {
    const rs = termRanges(n.data, terms);
    for (let k = rs.length - 1; k >= 0; k--) {
      const [a, b] = rs[k];
      const mid = n.splitText(a);
      mid.splitText(b - a);
      const mark = document.createElement('mark');
      mark.className = 'th-hl';
      mid.parentNode.replaceChild(mark, mid);
      mark.appendChild(mid);
    }
  }
}

const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

function fmtDay(ms) {
  const d = new Date(ms);
  const today = new Date();
  const y = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (dayKey(ms) === dayKey(today.getTime())) return 'Today';
  if (dayKey(ms) === dayKey(y.getTime())) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}

const fmtTime = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

function ago(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 30) return `${d} days ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function stampName() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const readAsDataUrl = (file) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(file);
});

const loadImage = (src) => new Promise((res, rej) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = rej;
  img.src = src;
});

/** `{ type, data }` for an image file; big rasters scaled to MAX_EDGE (PNG stays PNG). */
async function encodeImage(file) {
  const uri = await readAsDataUrl(file);
  const parsed = parseDataUri(uri);
  if (!parsed) return null;
  if (file.type === 'image/svg+xml' || file.type === 'image/gif') return parsed;
  try {
    const img = await loadImage(uri);
    const max = Math.max(img.naturalWidth, img.naturalHeight);
    if (!max || max <= MAX_EDGE) return parsed;
    const k = MAX_EDGE / max;
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return parseDataUri(c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.86)) || parsed;
  } catch {
    return parsed;
  }
}

const GUIDE_HTML = `
<h2>Crystals</h2>
<p>{crystal} breaks life down into its parts and makes each one crystal clear. A <b>crystal</b> is one long-running thing — a repair, an application, a move, a project — and its <b>thread</b> is the log of time-stamped notes that follows it to its end.
Any number of crystals can be open at once.</p>
<h2>The spectrum</h2>
<ul>
<li>The colour band at the top holds every crystal: <b>red on the left matters most</b>, violet on the right least. The open crystal wears its colour.</li>
<li><b>Hover</b> the band (or slide a finger along it) to see all the names; release on one, or click its name, to open it.</li>
<li><b>Drag the open crystal's marker</b> along the band to re-rank it — or tap its name → Re-rank.</li>
<li><b>Click an empty spot</b> of the band to start a crystal there. <kbd>Ctrl</kbd>+<kbd>Tab</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Tab</kbd> step between crystals, like browser tabs (in a browser tab, which keeps those for itself, <kbd>Ctrl</kbd>+<kbd>PgDn</kbd> / <kbd>PgUp</kbd>).</li>
<li>Done with one? <b>Complete crystal</b> at the end of its thread (or in the menu). It stays on the band, hollow, for three days, then moves to the archive.</li>
</ul>
<h2>Notes</h2>
<ul>
<li>Write in the box at the bottom like a chat message. <b>Aa</b> shows the formatting buttons — bold, italic, strike, link, lists, tasks, quote, code.</li>
<li>Or type it: <code>*bold*</code> <code>_italic_</code> <code>~strike~</code> <code>\`code\`</code>, and at the start of a line <code>- </code> <code>1. </code> <code>[] </code> <code>&gt; </code> <code>\`\`\`</code> — it turns into formatting as you type.</li>
<li><b>Paste an image</b> straight into the box (or use the picture button) — it is kept with the crystals, not in the text.</li>
<li><b>Select some text and paste a URL</b> to turn the text into a link.</li>
<li>On a computer <kbd>Enter</kbd> sends and <kbd>Shift</kbd>+<kbd>Enter</kbd> starts a new line; on a phone <kbd>Enter</kbd> is a new line and the arrow sends.
<kbd>↑</kbd> in an empty box edits your last note. A note's ⋯ edits or deletes it. The arrows on the right jump to the top or the latest.</li>
</ul>
<h2>Tasks</h2>
<ul>
<li>Use the task-list button (or type <code>[] </code> at the start of a line) to make tasks; tick a box to close it.</li>
<li><b>Tasks</b> (in the menu under the crystal's name, <kbd>Alt</kbd>+<kbd>T</kbd>) lists the crystal's tasks — <i>To do</i> or <i>All</i>. Tap a task's text to jump to the note it came from. Typing in the box there adds a task.</li>
</ul>
<h2>Links between notes</h2>
<ul>
<li>A note's ⋯ → <b>Copy link</b> (or the link button that appears when you hover a note) copies a link to that one note.</li>
<li>Paste it into another note: on a line of its own it shows a preview — the whole note when it is short, its first lines when it is long — and inside a sentence a small chip. Tap either to jump to the note, in its own crystal.</li>
<li>The link also works from outside the app: open it on this device and {crystal} opens on that note.</li>
</ul>
<h2>Search</h2>
<ul>
<li>The <b>⌕</b> at the top right (<kbd>Ctrl</kbd>+<kbd>K</kbd>, or <kbd>/</kbd>) turns the header into a search field and the stream into every matching note of every crystal, newest first, the words highlighted.</li>
<li>Every word must appear (in the note or its crystal's name); put a phrase in "quotes" to keep it together.</li>
<li>Tap a result to light its crystal on the band; tap it again (or <b>Open</b>, or <kbd>Enter</kbd>) to open that crystal's thread on the note. <kbd>Esc</kbd> or × closes the search.</li>
</ul>
<h2>Width</h2>
<p>{crystal} fills the window at any width. On a wide screen the menu (tap the crystal's name → Narrow column, or Settings, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>\\</kbd>) gathers it into a narrow column in the middle, and the same entry spreads it out again.</p>
<h2>Completing</h2>
<p>Tap the crystal's name → <b>Complete</b>. It stays on the band, faded, for three full days, then moves to the archive (the menu → All crystals), where you can still read or reopen it.</p>
<h2>Saving</h2>
<p>Everything is remembered on this device as you go — there is one set of crystals per device. <b>Save a copy</b> (<kbd>Ctrl</kbd>+<kbd>S</kbd>) writes them out as a plain-text file, <code>crystals-A00.uni</code>, <code>crystals-A01.uni</code>… and keeps the version in History; <b>Restore from a file</b> brings a copy back.</p>`;
