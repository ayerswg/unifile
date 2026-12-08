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
 * thread header (name · Thread|Tasks · ⋯), the scroller and the composer.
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
 * thread; drag the OPEN thread's marker = re-rank it; double-click empty band
 * = a new thread there.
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
} from '../core/threads/model.js';
import { renderComment, inline, esc } from '../core/threads/markdown.js';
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
  update: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/></svg>',
  expand: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/></svg>',
  collapse: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7l5 5-5 5M20 7l-5 5 5 5"/></svg>',
  dots: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  top: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5h12M12 20V9M7 14l5-5 5 5"/></svg>',
  bottom: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 19h12M12 4v11M7 10l5 5 5-5"/></svg>',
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
  const facets = `<path class="mk-x" d="${CRYSTAL.facets}" vector-effect="non-scaling-stroke"/>`;
  return `<svg viewBox="3 2 18 36" preserveAspectRatio="none" aria-hidden="true">${p('mk-r1')}${p('mk-r2')}${p('mk-f')}${facets}</svg>`;
})();

/** The same crystal, small, for the header and the lists: filled, facets drawn. */
const DOT_SVG = `<svg viewBox="3 2 18 36" preserveAspectRatio="none" aria-hidden="true"><path class="mk-f" d="${CRYSTAL.outline}"/><path class="mk-x" d="${CRYSTAL.facets}" vector-effect="non-scaling-stroke"/></svg>`;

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
- [ ] switch to **Tasks** (top right) to see what is left — tap a task there to jump back to its place in the thread

Paste an image straight into the box below, or select a word and paste a link to turn it into a link. **Aa** shows the formatting buttons.`, now - 30000);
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
    this._bindComposer();
    this._bindKeys();

    this._loadDocument(data, { first: true });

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

  _refreshDirty() {
    const el = document.getElementById('th-dirty');
    if (el) el.hidden = !(this.lib ? this.lib.needsSave : this.isDirty);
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
        <button id="th-name" aria-label="Crystal menu"><span class="th-dot">${DOT_SVG}</span><span class="th-name-text"></span><span class="th-caret">${ICONS.caret}</span></button>
        <span id="th-dirty" title="Not saved to the device" hidden></span>
        <div class="th-seg" role="tablist">
          <button data-view="thread" role="tab">Thread</button>
          <button data-view="tasks" role="tab">Tasks <b class="th-count"></b></button>
        </div>
        <button id="th-width" class="wr-icon-btn" hidden></button>
        <button id="th-update" class="wr-icon-btn" title="Update — reinstall the latest build" aria-label="Update to the latest build" hidden>${ICONS.update}</button>
        <button id="th-menu" class="wr-icon-btn" title="Menu" aria-label="Menu">${ICONS.dots}</button>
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

    document.getElementById('th-name').addEventListener('click', () => this.active ? this._threadMenu() : this._newThreadSheet());
    document.getElementById('th-menu').addEventListener('click', () => this._appMenu());
    const upd = document.getElementById('th-update');
    upd.hidden = IS_QUINE || location.protocol === 'file:' || !('serviceWorker' in navigator);
    upd.addEventListener('click', () => this._forceUpdate());
    document.getElementById('th-width').addEventListener('click', () => this._setLayout(this._layout() === 'full' ? 'column' : 'full'));
    this._applyLayout();
    addEventListener('resize', () => this._refreshWidthBtn());
    root.querySelector('.th-seg').addEventListener('click', (e) => {
      const v = e.target.closest('[data-view]')?.dataset.view;
      if (v) this.setView(v);
    });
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
    const counts = t ? taskCounts(t) : { open: 0, total: 0 };
    document.querySelector('.th-count').textContent = counts.open ? String(counts.open) : '';
    document.querySelectorAll('.th-seg [data-view]').forEach(b => {
      b.classList.toggle('active', b.dataset.view === this.view);
      b.setAttribute('aria-selected', String(b.dataset.view === this.view));
    });
    document.querySelector('.th-seg').hidden = !t;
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
      const cls = ['th-mk', t === this.active ? 'active' : '', t.done ? 'done' : '', isRetired(t) ? 'retired' : ''].join(' ');
      return `<span class="${cls}" data-key="${t.opened}" style="left:${(t.spectrum * 100).toFixed(2)}%;--c:${colorAt(t.spectrum, dark)}">${MARKER_SVG}</span>`;
    }).join('');
    if (document.getElementById('th-spectrum').hasAttribute('data-open')) this._renderLabels();
  }

  /** Every name under the band, stacked into lanes so none overlap. */
  _renderLabels(near = null) {
    const wrap = document.getElementById('th-labels');
    const dark = this._isDark();
    const threads = this._bandThreads();
    if (!threads.length) {
      wrap.innerHTML = '<div class="th-lb-empty">No crystals yet — double-click the band or use ⋯ → New crystal</div>';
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
      drag = { id: e.pointerId, mode: onActive ? 'move' : 'scrub', x0: e.clientX, latched: false, from: a?.spectrum };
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
        const t = d.mode === 'move' ? this.active : this._nearest(posOf(e).p);
        if (t && t !== this.active) this.select(t);
      }
      if (e.pointerType !== 'mouse') close(900);
      else this._renderLabels();
    };
    band.addEventListener('pointerup', (e) => end(e, false));
    band.addEventListener('pointercancel', (e) => end(e, true));
    band.addEventListener('dblclick', (e) => {
      const { p, x, w } = posOf(e);
      const hit = this._bandThreads().some(t => Math.abs(t.spectrum * w - x) < 10);
      if (!hit) this._newThreadSheet(p);
    });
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
        <button class="th-c-more" data-act="comment-menu" aria-label="Note menu">⋯</button></header>
        <div class="th-c-body">${renderComment(c.body, { imageSrc: this._imageSrc }) || '<p class="th-mut">(empty)</p>'}</div>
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
    }
    return out.join('');
  }

  _tasksHtml(t) {
    const all = threadTasks(t);
    const open = all.filter(x => !x.done);
    const shown = this.taskFilter === 'all' ? all : open;
    const bar = `<div class="th-tbar">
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
          <span class="th-task-text">${inline(x.text, { imageSrc: this._imageSrc }) || '<i>(empty)</i>'}</span>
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
      else if (act === 'comment-menu') this._commentMenu(+art.dataset.at);
      else if (act === 'jump') this._jumpTo(+art.dataset.at, +art.dataset.task);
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
        <button data-m="edit">Edit</button>
        <button data-m="copy">Copy text</button>
        <button data-m="delete" class="th-danger">Delete note…</button>
      </div>`);
    modal.addEventListener('click', async (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (!m) return;
      this._closeSheet();
      if (m === 'edit') {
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

  // ── Threads: new, rename, re-rank, complete, delete ──────────────────────

  _pickerHtml(value, except = null) {
    const dark = this._isDark();
    const ticks = this._bandThreads().filter(t => t !== except)
      .map(t => `<span class="th-pick-tick" style="left:${(t.spectrum * 100).toFixed(2)}%;--c:${colorAt(t.spectrum, dark)}" title="${esc(t.name)}"></span>`).join('');
    return `<div class="th-pick" style="--spectrum:${spectrumGradient(dark)}" data-value="${value}">
      <div class="th-pick-grad"></div>${ticks}<span class="th-pick-handle" style="left:${value * 100}%"></span>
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
    const get = this._bindPicker(modal, (v) => { modal.querySelector('.th-pick-handle').style.background = colorAt(v, this._isDark()); });
    modal.querySelector('.th-pick-handle').style.background = colorAt(value, this._isDark());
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

  _threadMenu() {
    const t = this.active;
    const c = taskCounts(t);
    const modal = this._openSheet(`
      <div class="wr-sheet-head th-sheet-tc"><span class="th-dot">${DOT_SVG}</span>${esc(t.name)}
        <span class="th-mut th-head-meta">${t.comments.length} ${t.comments.length === 1 ? 'note' : 'notes'} · ${c.open}/${c.total} tasks open</span></div>
      <div class="wr-menu">
        <button data-m="rename">Rename…</button>
        <button data-m="rank">Re-rank on the spectrum…</button>
        ${t.done ? '<button data-m="reopen">Reopen crystal</button>' : '<button data-m="done">✓ Complete crystal</button>'}
        <button data-m="delete" class="th-danger">Delete crystal…</button>
        <hr>
        <button data-m="all">All crystals</button>
        <button data-m="new">New crystal</button>
      </div>`);
    modal.addEventListener('click', (e) => {
      const m = e.target.closest('[data-m]')?.dataset.m;
      if (!m) return;
      this._closeSheet();
      ({
        rename: () => this._renameThread(),
        rank: () => this._rankSheet(),
        done: () => this._setDone(true),
        reopen: () => this._setDone(false),
        delete: () => this._deleteThread(),
        all: () => this._threadsSheet(),
        new: () => this._newThreadSheet(),
      })[m]?.();
    });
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
        <span class="th-dot">${DOT_SVG}</span>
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
      if (e.key === 'Escape') { this._closeSheet(); return; }
      if (mod && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); this.lib.save(); return; }
      if (mod && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); this.lib.save({ major: true }); return; }
      if (e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); this._step(e.key === 'ArrowLeft' ? -1 : 1); return; }
      if (mod && e.shiftKey && e.code === 'Backslash' && this._canWiden()) { e.preventDefault(); this._setLayout(this._layout() === 'full' ? 'column' : 'full'); return; }
      if (e.altKey && !mod && e.code === 'KeyT') { e.preventDefault(); this.setView(this.view === 'tasks' ? 'thread' : 'tasks'); return; }
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '') || document.activeElement?.isContentEditable;
      if (typing || !document.getElementById('wr-overlay').hidden) return;
      const s = document.getElementById('th-scroll');
      if (e.key === 'Home') { e.preventDefault(); s.scrollTop = 0; }
      if (e.key === 'End') { e.preventDefault(); s.scrollTop = s.scrollHeight; }
    });
  }

  // ── The app menu ──────────────────────────────────────────────────────────

  _appMenu() {
    const lib = this.lib;
    const desktop = matchMedia('(pointer: fine)').matches;
    const modal = this._openSheet(`
      <div class="wr-sheet-head">{crystal}</div>
      <div class="wr-menu">
        <button data-act="new-thread">New crystal</button>
        <button data-act="threads">All crystals</button>
        <hr>
        <button data-act="save"${lib.needsSave && lib.nextVersion ? '' : ' disabled'}>Save a copy${lib.nextVersion ? ` <span class="wr-menu-ver">${lib.nextVersion}</span>` : ''} to device${lib.needsSave ? ' <span class="wr-menu-dot"></span>' : ''}</button>
        ${lib.nextMajor ? `<button data-act="save-major">Save as new major <span class="wr-menu-ver">${lib.nextMajor}</span></button>` : ''}
        <button data-act="history">History${lib.savedVersion ? ` <span class="wr-menu-ver">${lib.savedVersion}</span>` : ''}</button>
        <button data-act="restore">Restore from a file…</button>
        <button data-act="source">Edit as text…</button>
        <button data-act="export">Export…</button>
        <hr>
        ${this._canWiden() ? `<button data-act="layout">${this._layout() === 'full' ? 'Narrow column' : 'Full width'} <span class="wr-menu-ver">${formatShortcut('Mod-Shift-\\')}</span></button>` : ''}
        ${desktop ? '<button data-act="narrow">Narrow window</button>' : ''}
        <button data-act="guide">Guide</button>
        <button data-act="settings">Settings</button>
        <button data-act="about">About</button>
      </div>`);
    modal.addEventListener('click', (e) => {
      const act = e.target.closest('button')?.dataset.act;
      if (!act) return;
      this._closeSheet();
      ({
        'new-thread': () => this._newThreadSheet(),
        threads: () => this._threadsSheet(),
        save: () => lib.save(),
        'save-major': () => lib.save({ major: true }),
        history: () => this._openHistory(),
        restore: () => this._restoreFromFile(),
        source: () => this._sourceSheet(),
        export: () => this._openExport(),
        layout: () => this._setLayout(this._layout() === 'full' ? 'column' : 'full'),
        narrow: () => { this._setLayout('column'); this._narrow(true); },
        guide: () => this._openGuide(),
        settings: () => this._openSettings(),
        about: () => this._openAbout(),
      })[act]?.();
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
        ${[...t.comments].sort((a, b) => a.at - b.at).map(x => `<div style="margin:0 0 14px"><div style="color:#888;font-size:12px">${esc(new Date(x.at).toLocaleString())}</div>${renderComment(x.body, { imageSrc: this._imageSrc })}</div>`).join('')}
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
   * user pref (`thrLayout`): the ⇔ button in the header (shown only when the
   * window is wide enough for it to matter), ⋯ → Full width / Narrow column,
   * Settings, Mod+Shift+\.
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
    this._refreshWidthBtn();
  }

  _refreshWidthBtn() {
    const b = document.getElementById('th-width');
    if (!b) return;
    const full = this._layout() === 'full';
    b.hidden = !this._canWiden();
    b.innerHTML = full ? ICONS.collapse : ICONS.expand;
    b.title = full ? 'Narrow column' : 'Full width';
    b.setAttribute('aria-label', b.title);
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
        document.getElementById('th-update')?.setAttribute('data-available', '');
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
   * The header's ⤓ button: reinstall the app from the server, whatever the
   * version check thinks. The gentle path (`_applyUpdate`) relies on the service
   * worker noticing a new build; when a phone holds on to an old worker or a
   * stale HTTP cache, that never happens. This one cannot miss: save the
   * document (it lives in IndexedDB, which is not touched), refetch the shell
   * past the HTTP cache, drop this app's service worker + caches, reload.
   */
  async _forceUpdate() {
    if (this._forcing) return;
    this._forcing = true;
    const btn = document.getElementById('th-update');
    btn?.setAttribute('data-busy', '');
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
<li><b>Double-click</b> an empty spot of the band to start a crystal there. <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> step between crystals.</li>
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
<li><b>Tasks</b> (top right, <kbd>Alt</kbd>+<kbd>T</kbd>) lists the crystal's tasks — <i>To do</i> or <i>All</i>. Tap a task's text to jump to the note it came from. Typing in the box there adds a task.</li>
</ul>
<h2>Width</h2>
<p>{crystal} fills the window at any width. On a wide screen the <b>⇔</b> button in the header (or ⋯ → Narrow column, Settings, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>\\</kbd>) gathers it into a narrow column in the middle, and the same button spreads it out again.</p>
<h2>Completing</h2>
<p>Tap the crystal's name → <b>Complete</b>. It stays on the band, faded, for three full days, then moves to the archive (⋯ → All crystals), where you can still read or reopen it.</p>
<h2>Saving</h2>
<p>Everything is remembered on this device as you go — there is one set of crystals per device. <b>Save a copy</b> (<kbd>Ctrl</kbd>+<kbd>S</kbd>) writes them out as a plain-text file, <code>crystals-A00.uni</code>, <code>crystals-A01.uni</code>… and keeps the version in History; <b>Restore from a file</b> brings a copy back.</p>`;
