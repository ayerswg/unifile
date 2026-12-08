/**
 * {threads} — app shell.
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
 * Shared with {write}/{draft}: upub.css (wr-* sheets, toasts, library list),
 * ShellLibrary (documents, Save = `<name>-A00.uni`, Open from device), the VCS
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
import { VCS } from '../core/vcs.js';
import { shortHash } from '../core/hash.js';
import { assetDataUri, assetNameFor, uniqueAssetName, parseDataUri, pruneAssets } from '../core/assets.js';
import { BUILD, isDevChannel, newerBuild, remoteBuild, formatBuild, formatCommitAt } from '../core/build-info.js';
import {
  parse, serialize, sortThreads, onBand, isRetired, retiresAt, findThread, addThread, addComment,
  toggleTask, threadTasks, taskCounts, colorAt, spectrumGradient, openSpot, NAME_MAX,
} from '../core/threads/model.js';
import { renderComment, inline, linkSelection, plainText, esc } from '../core/threads/markdown.js';

const VERSION = BUILD.version;
const BUILT = BUILD.built || 'dev';
const COMMIT = BUILD.commit;
const COMMIT_AT = BUILD.commitAt;
const APP = 'threads';
const MAX_EDGE = 2000;

const ICONS = {
  back: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  dots: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
  image: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  top: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5h12M12 20V9M7 14l5-5 5 5"/></svg>',
  bottom: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 19h12M12 4v11M7 10l5 5 5-5"/></svg>',
  caret: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>',
};

function seedText(now = Date.now()) {
  const m = parse('');
  const t = addThread(m, { name: 'Welcome', spectrum: 0.18, now: now - 60000 });
  addComment(t, `This is a **thread** — a running log for something you are seeing through to the end. Every note gets a time stamp.

- The **colour band** at the top holds all your threads. Red on the left matters most, violet on the right least.
- Hover the band (or slide a finger along it) to see every thread's name; let go on one to open it.
- **Drag this thread's marker** along the band to re-rank it — its colour follows.`, now - 60000);
  addComment(t, `Tasks live inside notes:

- [x] open {threads}
- [ ] tap a box to tick it off
- [ ] switch to **Tasks** (top right) to see what is left — tap a task there to jump back here

Paste an image straight into the box below, or select a word and paste a link to turn it into a link.`, now - 30000);
  addComment(t, 'When a thread is done, open its menu (tap its name) → **Complete**. It stays on the band, faded, for three full days, then moves to the archive.', now);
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
    this.title = data.title || 'Untitled';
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
        <div id="th-band" title="Threads — hover to see them, drag the open one to re-rank">
          <div class="th-band-grad"></div>
          <div class="th-markers"></div>
        </div>
        <div id="th-labels"></div>
      </div>
      <header id="th-head">
        <button id="th-back" class="wr-icon-btn" title="Documents" aria-label="Documents"${this.lib?.enabled ? '' : ' hidden'}>${ICONS.back}</button>
        <button id="th-name" aria-label="Thread menu"><span class="th-dot"></span><span class="th-name-text"></span><span class="th-caret">${ICONS.caret}</span></button>
        <span id="th-dirty" title="Not saved to the device" hidden></span>
        <div class="th-seg" role="tablist">
          <button data-view="thread" role="tab">Thread</button>
          <button data-view="tasks" role="tab">Tasks <b class="th-count"></b></button>
        </div>
        <button id="th-menu" class="wr-icon-btn" title="Menu" aria-label="Menu">${ICONS.dots}</button>
      </header>
      <main id="th-main">
        <div id="th-scroll"><div id="th-list"></div></div>
        <div id="th-jump">
          <button id="th-top" title="Jump to the top" aria-label="Jump to the top" hidden>${ICONS.top}</button>
          <button id="th-bottom" title="Jump to the latest" aria-label="Jump to the latest" hidden>${ICONS.bottom}</button>
        </div>
      </main>
      <footer id="th-compose">
        <button id="th-attach" class="wr-icon-btn" title="Add an image" aria-label="Add an image">${ICONS.image}</button>
        <textarea id="th-input" rows="1" placeholder="Add a note…" enterkeyhint="enter" autocomplete="off"></textarea>
        <button id="th-send" title="Post (Ctrl+Enter)" aria-label="Post">${ICONS.send}</button>
        <input id="th-file" type="file" accept="image/*" multiple hidden>
      </footer>
      <div id="wr-overlay" hidden>
        <div id="wr-modal" role="dialog" aria-modal="true"></div>
      </div>`;

    document.getElementById('th-back').addEventListener('click', () => this.lib.openSheet());
    document.getElementById('th-name').addEventListener('click', () => this.active ? this._threadMenu() : this._newThreadSheet());
    document.getElementById('th-menu').addEventListener('click', () => this._appMenu());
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
    name.textContent = t ? t.name : 'Start a thread';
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
    const box = document.getElementById('th-compose');
    box.hidden = !t;
    if (!t) return;
    const input = document.getElementById('th-input');
    input.placeholder = this.view === 'tasks' ? 'Add a task…' : `Add to ${t.name}…`;
    const key = this._draftKey();
    if (input.dataset.key !== key) {
      input.value = this.data.drafts?.[key] ?? '';
      input.dataset.key = key;
      this._autosize(input);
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
      return `<span class="${cls}" data-key="${t.opened}" style="left:${(t.spectrum * 100).toFixed(2)}%;--c:${colorAt(t.spectrum, dark)}"></span>`;
    }).join('');
    if (document.getElementById('th-spectrum').hasAttribute('data-open')) this._renderLabels();
  }

  /** Every name under the band, stacked into lanes so none overlap. */
  _renderLabels(near = null) {
    const wrap = document.getElementById('th-labels');
    const dark = this._isDark();
    const threads = this._bandThreads();
    if (!threads.length) {
      wrap.innerHTML = '<div class="th-lb-empty">No threads yet — double-click the band or use ⋯ → New thread</div>';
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
    if (toBottom && this.view === 'thread') scroll.scrollTop = scroll.scrollHeight;
    else if (toBottom) scroll.scrollTop = 0;
    this._refreshJump();
  }

  _emptyHtml() {
    const archived = this.model.threads.filter(t => isRetired(t)).length;
    return `<div class="th-empty">
      <p class="th-empty-mark">{≋}</p>
      <p>No open threads.</p>
      <button class="wr-primary" data-act="new-thread">Start a thread</button>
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
        out.push(`<article class="th-c editing" data-at="${c.at}">
          <textarea class="th-edit" rows="3">${esc(c.body)}</textarea>
          <div class="th-edit-row"><button class="wr-lib-link" data-act="edit-cancel">Cancel</button><button class="wr-primary" data-act="edit-save">Save</button></div>
        </article>`);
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
        ? 'No tasks in this thread yet. Write <code>[ ]</code> at the start of a line in a note — or add one below.'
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
      else if (act === 'edit-cancel') { this.editing = null; this._renderBody(); }
      else if (act === 'edit-save') this._saveEdit(art);
      else if (act === 'jump') this._jumpTo(+art.dataset.at, +art.dataset.task);
    });
    list.addEventListener('keydown', (e) => {
      if (!e.target.classList.contains('th-edit')) return;
      if (e.key === 'Escape') { this.editing = null; this._renderBody(); }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this._saveEdit(e.target.closest('[data-at]')); }
    });
    list.addEventListener('input', (e) => { if (e.target.classList.contains('th-edit')) this._autosize(e.target); });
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
        this.editing = c.at;
        this._renderBody();
        const ta = document.querySelector('#th-list .th-edit');
        if (ta) { this._bindPaste(ta); this._autosize(ta); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); ta.scrollIntoView({ block: 'nearest' }); }
      } else if (m === 'copy') {
        try { await navigator.clipboard.writeText(c.body); this._toast('Copied'); } catch { this._toast('Could not copy'); }
      } else if (m === 'delete') {
        if (!confirm('Delete this note? (It stays in saved versions.)')) return;
        this.active.comments = this.active.comments.filter(x => x !== c);
        this._changed();
      }
    });
  }

  _saveEdit(art) {
    const c = this._comment(art?.dataset.at);
    const ta = art?.querySelector('.th-edit');
    if (!c || !ta) return;
    c.body = ta.value.trim();
    this.editing = null;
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
    const input = document.getElementById('th-input');
    input.addEventListener('input', () => {
      this._autosize(input);
      if (!this.active) return;
      const k = this._draftKey();
      if (input.value) this.data.drafts[k] = input.value; else delete this.data.drafts[k];
      this._persistSoon();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); this._post(); }
      // In the task view one line is one task: Enter posts it.
      else if (e.key === 'Enter' && !e.shiftKey && this.view === 'tasks') { e.preventDefault(); this._post(); }
    });
    this._bindPaste(input);
    document.getElementById('th-send').addEventListener('pointerdown', (e) => e.preventDefault());   // keep the keyboard up
    document.getElementById('th-send').addEventListener('click', () => this._post());
    const file = document.getElementById('th-file');
    document.getElementById('th-attach').addEventListener('click', () => { this._attachTarget = input; file.click(); });
    file.addEventListener('change', async () => {
      const files = [...file.files];
      file.value = '';
      await this._insertImages(this._attachTarget || input, files);
    });
  }

  _autosize(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight + 2, Math.round(window.innerHeight * 0.4)) + 'px';
  }

  _post() {
    const input = document.getElementById('th-input');
    const text = input.value.trim();
    if (!text || !this.active) return;
    const body = this.view === 'tasks'
      ? text.split('\n').map(l => l.trim()).filter(Boolean).map(l => /^(?:[-*+]\s+)?\[[ xX]\]/.test(l) ? l : `- [ ] ${l}`).join('\n')
      : text;
    addComment(this.active, body);
    delete this.data.drafts[this._draftKey()];
    input.value = '';
    this._autosize(input);
    this._changed({ toBottom: this.view === 'thread' });
    if (this.view === 'tasks') this._toast('Task added');
  }

  /**
   * Paste: images become document assets (`![](name)` at the caret); a URL
   * pasted over selected text turns that text into a link.
   */
  _bindPaste(ta) {
    if (ta._thPaste) return;
    ta._thPaste = true;
    ta.addEventListener('paste', async (e) => {
      const cd = e.clipboardData;
      if (!cd) return;
      const files = [...(cd.files || [])].filter(f => /^image\//.test(f.type));
      if (files.length) {
        e.preventDefault();
        await this._insertImages(ta, files);
        return;
      }
      const { selectionStart: a, selectionEnd: b, value } = ta;
      if (a === b) return;
      const link = linkSelection(value.slice(a, b), cd.getData('text/plain'));
      if (!link) return;
      e.preventDefault();
      this._replaceRange(ta, a, b, link, a + link.length);
    });
  }

  _replaceRange(ta, a, b, text, caret) {
    ta.focus();
    ta.setSelectionRange(a, b);
    // execCommand keeps the native undo stack; fall back to setRangeText.
    let ok = false;
    try { ok = document.execCommand('insertText', false, text); } catch { /* unsupported */ }
    if (!ok) ta.setRangeText(text, a, b, 'end');
    ta.setSelectionRange(caret, caret);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  async _insertImages(ta, files) {
    const refs = [];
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
      refs.push(`![](${name})`);
    }
    if (!refs.length) { this._toast('Could not read that image'); return; }
    const { selectionStart: a, selectionEnd: b, value } = ta;
    const before = a > 0 && value[a - 1] !== '\n' ? '\n' : '';
    const text = before + refs.join('\n') + '\n';
    this._replaceRange(ta, a, b, text, a + text.length);
    this._persistSoon();
  }

  // ── Threads: new, rename, re-rank, complete, delete ──────────────────────

  _pickerHtml(value, except = null) {
    const dark = this._isDark();
    const ticks = this._bandThreads().filter(t => t !== except)
      .map(t => `<span class="th-pick-tick" style="left:${(t.spectrum * 100).toFixed(2)}%" title="${esc(t.name)}"></span>`).join('');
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
      <div class="wr-sheet-head">New thread</div>
      <div class="wr-sheet-body">
        <label class="wr-field">Short name
          <input id="th-new-name" type="text" maxlength="${NAME_MAX}" placeholder="e.g. Roof, Visa, Q1 taxes" autocomplete="off" enterkeyhint="done">
        </label>
        <div class="wr-field">Importance — tap or drag along the band</div>
        ${this._pickerHtml(value)}
        <div class="th-sheet-actions"><button class="wr-primary" id="th-new-go">Start thread</button></div>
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
      document.getElementById('th-input').focus();
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    modal.querySelector('#th-new-go').addEventListener('click', go);
    setTimeout(() => name.focus(), 60);
  }

  _threadMenu() {
    const t = this.active;
    const c = taskCounts(t);
    const modal = this._openSheet(`
      <div class="wr-sheet-head th-sheet-tc"><span class="th-dot"></span>${esc(t.name)}
        <span class="th-mut th-head-meta">${t.comments.length} ${t.comments.length === 1 ? 'note' : 'notes'} · ${c.open}/${c.total} tasks open</span></div>
      <div class="wr-menu">
        <button data-m="rename">Rename…</button>
        <button data-m="rank">Re-rank on the spectrum…</button>
        ${t.done ? '<button data-m="reopen">Reopen thread</button>' : '<button data-m="done">✓ Complete thread</button>'}
        <button data-m="delete" class="th-danger">Delete thread…</button>
        <hr>
        <button data-m="all">All threads</button>
        <button data-m="new">New thread</button>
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
    const n = (window.prompt(`Thread name (up to ${NAME_MAX} characters):`, t.name) ?? '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
    if (!n || n === t.name) return;
    t.name = n;
    this._changed({ body: false });
    this._renderComposer();
    document.getElementById('th-input').placeholder = `Add to ${n}…`;
  }

  _rankSheet() {
    const t = this.active;
    const before = t.spectrum;
    const modal = this._openSheet(`
      <div class="wr-sheet-head">Re-rank “${esc(t.name)}”</div>
      <div class="wr-sheet-body">
        ${this._pickerHtml(t.spectrum, t)}
        <p class="th-mut th-small">Tip: you can also drag the thread's marker along the band at the top.</p>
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
    if (!confirm(`Delete the thread “${t.name}” and its ${t.comments.length} notes? (Saved versions keep it.)`)) return;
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
      <div class="wr-sheet-head wr-lib-head"><span>Threads</span><button class="wr-primary wr-lib-new" data-act="new">+ New</button></div>
      <div class="wr-sheet-body th-threads">
        ${sec('Open', open)}${sec('Completed — on the band for three days', done)}${sec('Archive', archived)}
        ${all.length ? '' : '<div class="wr-clean">No threads yet.</div>'}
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
      if (e.altKey && !mod && e.code === 'KeyT') { e.preventDefault(); this.setView(this.view === 'tasks' ? 'thread' : 'tasks'); return; }
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');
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
      <div class="wr-sheet-head">${esc(this.title)}</div>
      <div class="wr-menu">
        <button data-act="new-thread">New thread</button>
        <button data-act="threads">All threads</button>
        <hr>
        ${lib.enabled ? '<button data-act="documents">Documents</button>' : ''}
        <button data-act="save"${lib.needsSave && lib.nextVersion ? '' : ' disabled'}>Save${lib.nextVersion ? ` <span class="wr-menu-ver">${lib.nextVersion}</span>` : ''} to device${lib.needsSave ? ' <span class="wr-menu-dot"></span>' : ''}</button>
        ${lib.nextMajor ? `<button data-act="save-major">Save as new major <span class="wr-menu-ver">${lib.nextMajor}</span></button>` : ''}
        <button data-act="history">History${lib.savedVersion ? ` <span class="wr-menu-ver">${lib.savedVersion}</span>` : ''}</button>
        <button data-act="open-device">Open from device…</button>
        <button data-act="rename-doc">Rename document…</button>
        <button data-act="source">Edit as text…</button>
        <button data-act="export">Export…</button>
        <hr>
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
        documents: () => lib.openSheet(),
        save: () => lib.save(),
        'save-major': () => lib.save({ major: true }),
        history: () => this._openHistory(),
        'open-device': () => lib.openFromDevice(),
        'rename-doc': () => {
          const t = (window.prompt('Document title:', this.title) ?? '').trim();
          if (t && t !== this.title) this._setTitle(t);
        },
        source: () => this._sourceSheet(),
        export: () => this._openExport(),
        narrow: () => this._narrow(true),
        guide: () => this._openGuide(),
        settings: () => this._openSettings(),
        about: () => this._openAbout(),
      })[act]?.();
    });
  }

  _sourceSheet() {
    const modal = this._openSheet(`
      <div class="wr-sheet-head wr-lib-head"><span>The text</span><button class="wr-primary wr-lib-new" id="th-src-apply">Apply</button></div>
      <div class="wr-sheet-body th-src"><textarea spellcheck="false" autocapitalize="off" autocorrect="off">${esc(this.content)}</textarea>
      <p class="th-mut th-small"><code># Name</code> opens a thread, <code>spectrum:</code> / <code>opened:</code> / <code>done:</code> under it set its place and times, <code>## &lt;time&gt;</code> opens a note.</p></div>`, 'tall');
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
      if (!confirm('Restore this version? Your current threads stay in history only if saved.')) return;
      this.setContent(this.vcs.getContentAt(hash));
      this._closeSheet();
      this._toast('Restored — save to keep it');
    });
  }

  // ── Export ────────────────────────────────────────────────────────────────

  _slug() { return (this.title || 'threads').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'threads'; }

  _openExport() {
    const modal = this._openSheet(`
      <div class="wr-sheet-head">Export</div>
      <div class="wr-menu">
        <button data-act="md">Text (.md) — every thread, as written</button>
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
        <label class="wr-field">Theme
          <select id="th-set-theme"><option value="auto">System</option><option value="light">Light</option><option value="dark">Dark</option></select>
        </label>
      </div>`);
    modal.querySelector('#th-set-theme').value = this.prefs.thrTheme || 'auto';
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
        <p><b>{threads}</b> v${esc(VERSION)}
          <span class="wr-mut">· build ${esc(BUILT)}${COMMIT ? ` · ${esc(COMMIT)}${COMMIT_AT ? ` (${esc(formatCommitAt(COMMIT_AT))})` : ''}` : ''}${isDevChannel() ? ' · dev channel — every push updates' : ''}</span></p>
        <p class="wr-mut">${IS_QUINE ? 'Single-file mode — the threads and the app live in one .html file.' : 'App mode — your threads are stored on this device (IndexedDB).'}</p>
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

  // ── A tall, thin window on the desktop ────────────────────────────────────

  /**
   * Browsers only let a page resize a window it opened — or an installed app
   * window (Chromium).  So the installed app narrows itself once, on its first
   * desktop launch; in a tab the column simply stays narrow (CSS).
   */
  _narrowOnce() {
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
        this._toast('This browser won’t let a tab resize itself — install {threads} (or drag the window narrow) for the tall, thin layout.', { duration: 6000 });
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
      else this._persistNow();
    });
    window.addEventListener('pagehide', () => this._persistNow());
  }

  _autoUpdateCheck() {
    if (IS_QUINE || location.protocol === 'file:') return;
    setTimeout(async () => {
      try {
        const remote = await this._fetchRemoteVersion();
        if (!newerBuild(remote, BUILD)) return;
        if (isDevChannel()) {
          this._toast(`New build ${formatBuild(remote, { commit: true })} — updating…`, { duration: 10000 });
          this._applyUpdate();
        } else {
          this._toast(`v${remote.version} is available — tap to update`, { duration: 10000, onTap: () => this._applyUpdate() });
        }
      } catch { /* offline */ }
    }, 2500);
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
<h2>Threads</h2>
<p>A thread follows one long-running thing — a repair, an application, a project — to its end, as a log of time-stamped notes.
Any number can be open at once.</p>
<h2>The spectrum</h2>
<ul>
<li>The colour band at the top holds every thread: <b>red on the left matters most</b>, violet on the right least. The open thread wears its colour.</li>
<li><b>Hover</b> the band (or slide a finger along it) to see all the names; release on one, or click its name, to open it.</li>
<li><b>Drag the open thread's marker</b> along the band to re-rank it — or tap its name → Re-rank.</li>
<li><b>Double-click</b> an empty spot of the band to start a thread there. <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> step between threads.</li>
</ul>
<h2>Notes</h2>
<ul>
<li>Simple Markdown: <code>**bold**</code>, <code>*italic*</code>, <code>~~strike~~</code>, <code>\`code\`</code>, <code>- lists</code>, <code>&gt; quotes</code>, links.</li>
<li><b>Paste an image</b> straight into the box (or use the picture button) — it is kept with the document, not in the text.</li>
<li><b>Select some text and paste a URL</b> to turn the text into a link.</li>
<li><kbd>Ctrl</kbd>/<kbd>⌘</kbd>+<kbd>Enter</kbd> posts. A note's ⋯ edits or deletes it. The arrows on the right jump to the top or the latest.</li>
</ul>
<h2>Tasks</h2>
<ul>
<li>Start a line with <code>[ ]</code> (or <code>- [ ]</code>) to make a task; tick the box or write <code>[x]</code> to close it.</li>
<li><b>Tasks</b> (top right, <kbd>Alt</kbd>+<kbd>T</kbd>) lists the thread's tasks — <i>To do</i> or <i>All</i>. Tap a task's text to jump to the note it came from. Typing in the box there adds a task.</li>
</ul>
<h2>Completing</h2>
<p>Tap the thread's name → <b>Complete</b>. It stays on the band, faded, for three full days, then moves to the archive (⋯ → All threads), where you can still read or reopen it.</p>
<h2>Saving</h2>
<p>Everything is remembered on this device as you go. <b>Save</b> (<kbd>Ctrl</kbd>+<kbd>S</kbd>) writes the threads as a plain-text file, <code>name-A00.uni</code>, <code>name-A01.uni</code>… and keeps the version in History.</p>`;
