/**
 * Main application controller
 *
 * Bootstraps all components, wires up event handlers, and coordinates
 * the commit → save → quine cycle.
 */

import { state, PANELS, VIEW_MODES, SPLIT_ORIENTATIONS } from './state.js';
import { VCS } from '../core/vcs.js';
import {
  loadEmbeddedData,
  captureTemplate,
  loadUserPrefs,
  saveUserPrefs,
  IS_QUINE,
  requestPersistentStorage,
} from '../core/storage.js';
import { DocInstance } from '../core/doc-instance.js';
import { pruneAssets } from '../core/assets.js';
import { isEncrypted, decryptData } from '../core/crypto.js';
import { getDSL } from '../dsl/registry.js';
import { parseGlobalFrontMatter, serializeGlobalFrontMatter } from '../core/front-matter.js';

import { initTheme } from './theme.js';
import { TopBar } from './topbar.js';
import { Editor } from './editor.js';
import { Preview } from './preview.js';
import { DslFooter } from './dsl-footer.js';
import { PianoRoll } from './piano-roll.js';
import { mountSiteNav } from './site-nav.js';
import { checkForUpdate, initServiceWorker } from './update-check.js';
import { PaneSwitch } from './pane-switch.js';
import { ActionFab } from './action-fab.js';
import { DiffView, DiffBar, DiffPanes } from './diff-view.js';
import { BlameView } from './blame-view.js';
import { migrateCommentThreads } from './comments.js';
import { ExportDialog } from './export-dialog.js';
import { SettingsPanel } from './settings-panel.js';

export class App {
  constructor() {
    this._components = {};
  }

  // ---------------------------------------------------------------------------
  // Bootstrap
  // ---------------------------------------------------------------------------

  async init() {
    // 0. Apply stored colour theme immediately (before any rendering)
    initTheme();

    // 1. Capture template BEFORE rendering any UI
    if (IS_QUINE) captureTemplate();

    // 2. Load the document — ONE per instance (core/doc-instance.js).
    //    Quine: the data embedded in this very file (+ its crash draft).
    //    PWA:   the instance's record, named by the URL (`…/pwa-abc/<name>/`).
    //    Nothing of the user's yet → the type's example.
    let data;
    try {
      data = loadEmbeddedData();
    } catch (e) {
      this._fatalError('Failed to load document data: ' + e.message);
      return;
    }

    if (isEncrypted(data)) {
      data = await this._promptDecrypt(data);
      if (!data) return; // user cancelled
    }

    const app = data.dslType ?? 'markdown';
    state.instance = new DocInstance(this._shellAdapter(app), { app, version: data.version });
    data = await state.instance.boot(data);

    // 3. Load user preferences
    const prefs = loadUserPrefs();
    state.user = { name: prefs.name ?? '', email: prefs.email ?? '' };

    // 4. Initialise the history (one linear line; a detached head from an
    //    older file is reattached, its working text kept — see instance.js)
    const vcs = new VCS(data);
    vcs.detachedHead = null;
    const currentContent = typeof data.currentContent === 'string' ? data.currentContent : vcs.headContent;

    // 5. Update state — on small screens split view is impractical; default to preview
    let viewMode = prefs.viewMode ?? VIEW_MODES.SPLIT;
    if (_isMobile() && viewMode === VIEW_MODES.SPLIT) viewMode = VIEW_MODES.PREVIEW;
    // Split layout (desktop): side by side, or stacked with the text below.
    const splitOrientation = Object.values(SPLIT_ORIENTATIONS).includes(prefs.splitOrientation)
      ? prefs.splitOrientation : SPLIT_ORIENTATIONS.VERTICAL;

    const { meta: fmMeta } = parseGlobalFrontMatter(currentContent);
    state.update({
      data,
      vcs,
      currentContent,
      isDirty: currentContent !== vcs.headContent,
      viewMode,
      splitOrientation,
      dsl: this._getDsl(data.dslType),
      primaryModel:   fmMeta.model  ?? 'flow',
      secondaryModel: fmMeta.model2 ?? null,
    });

    // 5c. Remember every edit: the instance's record (PWA) or the draft
    //     (quine), debounced.  Title changes, comments and assets persist too.
    state.on('content-change', () => this._persistSoon());
    state.on('comments-change', () => this._persistSoon());
    state.on('assets-change', () => this._persistSoon(0));
    state.on('change', () => {
      if (state.title !== this._persistedTitle) this._persistSoon();
    });
    if (!IS_QUINE) document.title = state.instance.name;
    this._persistedTitle = state.title;
    // Flush a pending write when the page is hidden / closed (iOS kills PWAs
    // without warning; a 1 s debounce would lose the last keystrokes).
    document.addEventListener('visibilitychange', () => { if (document.hidden) this._persistNow(); });
    window.addEventListener('pagehide', () => this._persistNow());

    // 5d. The file-level verbs (title dropdown, hamburger menu, shortcuts):
    //     Save (the next version, 001 …), Save to device (the backup quine),
    //     Restore from a file, New document (another instance).
    state.on('save-document',    (o) => this.saveDocument(o && typeof o === 'object' && 'message' in o ? o : {}));
    state.on('save-to-device',   () => state.instance.backupToDevice());
    state.on('open-from-device', () => state.instance.restoreFromDevice());
    state.on('new-document',     () => state.instance.newDocument());
    state.on('restore-version',  (hash) => this._restoreVersion(hash));

    // 5e. Commit diff view: toggle `data-diff` on the shell so CSS swaps the
    //     panes for the read-only diff overlay + its bottom picker bar.
    state.on('diff-change', (diff) => {
      const r = document.getElementById('unifile-app');
      if (diff) r?.setAttribute('data-diff', '1'); else r?.removeAttribute('data-diff');
    });

    // 6. Render the shell
    this._buildShell();

    // 6b. Site-nav bar — only renders when viewed in a browser tab on the web
    //     (hidden for installed PWAs and file:// downloads); see site-nav.js.
    mountSiteNav(document.getElementById('uf-site-nav'));

    // 10. Mount components
    this._mountComponents();

    // 10b. Bind model-related handlers (needs editor component from step 10)
    this._bindModelHandlers();

    // 10b-ii. Wire the mobile far-left commit-log pane + horizontal pane nav.
    this._setupMobilePanes();

    // 10c. Mirror persistence state into the history list.
    this._refreshPersistenceBanner();

    // 11. Global keyboard shortcuts
    this._bindGlobalKeys();

    // 12. PWA: register service worker + request durable storage so the OS is
    //     less likely to evict IndexedDB (best-effort; the real backstop is a
    //     user-exported .unifile.json — see the backup nudge below).
    //     The worker is kept fresh (update on launch + foreground; on the dev
    //     channel the page reloads onto a new worker — see update-check.js), so
    //     an update-driven reload flushes the 2 s-debounced draft first.
    if (!IS_QUINE && 'serviceWorker' in navigator) {
      initServiceWorker({
        beforeReload: () => this._persistNow()
      });
      requestPersistentStorage();
    }

    // 13. Offer an upgrade if a newer build has been published (non-blocking;
    //     on the dev channel a newer commit is applied automatically).
    checkForUpdate();
  }

  // ---------------------------------------------------------------------------
  // Shell
  // ---------------------------------------------------------------------------

  _buildShell() {
    const root = document.getElementById('unifile-app');
    root.innerHTML = `
      ${this._paneSwitchHtml()}
      <div id="uf-site-nav"></div>
      <div id="uf-topbar"></div>
      <div id="uf-main">
        <div id="uf-commit-log" aria-label="Save history"></div>
        <div id="uf-editor-wrap"></div>
        <div id="uf-divider" class="pane-divider">
          <button class="divider-btn divider-to-preview" title="Preview only" aria-label="Preview only">
            ${_chevronRight2()}
          </button>
          <button class="divider-btn divider-orient" title="Stack panes (preview above, text below)" aria-label="Stack panes (preview above, text below)">
            ${_splitIcon(SPLIT_ORIENTATIONS.HORIZONTAL)}
          </button>
          <div class="divider-grip" aria-hidden="true">
            <span></span><span></span><span></span><span></span><span></span>
          </div>
          <button class="divider-btn divider-to-editor" title="Editor only" aria-label="Editor only">
            ${_chevronRight2()}
          </button>
          <button class="divider-btn divider-to-split" title="Split view" aria-label="Split view">
            ${_chevronRight()}
          </button>
        </div>
        <div id="uf-preview-wrap"></div>
        <div id="uf-diff" aria-label="Commit diff"></div>
        <div id="uf-diff-mid" aria-label="Diff — middle (target)"></div>
        <div id="uf-diff-right" aria-label="Diff — right (source)"></div>
      </div>
      <div id="uf-bottom">
        <div id="uf-piano-roll"></div>
        <div id="uf-transport"></div>
        <div id="uf-diff-bar"></div>
      </div>
      <div id="uf-panels">
        <div id="uf-blame-panel"    style="display:none"></div>
        <div id="uf-export-panel"   style="display:none"></div>
        <div id="uf-settings-panel" style="display:none"></div>
      </div>
    `;

    this._initDivider();
    this._setupLayoutListeners();
  }

  // ---------------------------------------------------------------------------
  // Component mounting
  // ---------------------------------------------------------------------------

  _mountComponents() {
    const handlers = this._makeHandlers();

    this._components.topbar = new TopBar(
      document.getElementById('uf-topbar'), handlers
    );

    this._components.editor = new Editor(
      document.getElementById('uf-editor-wrap')
    );

    // Migrate any comment threads that still use the old lineNum format.
    // Must run after the editor is built so we have a CM6 doc reference.
    const editorDoc = this._components.editor.getDoc();
    if (editorDoc) migrateCommentThreads(editorDoc);

    this._components.preview = new Preview(
      document.getElementById('uf-preview-wrap')
    );

    // Append footer bars after editor/preview have mounted their content.
    // Editor uses EditorView({ parent }) which appends the CM DOM, so footer
    // ends up below it in the flex column. Preview uses innerHTML which runs
    // during Preview._build(), so appending afterwards is safe too.
    const editorFooterEl = document.createElement('div');
    editorFooterEl.id = 'uf-editor-footer';
    document.getElementById('uf-editor-wrap').appendChild(editorFooterEl);

    // Phone editing verbs (play/pause, align, undo…) live on the floating
    // action button (action-fab.js, mounted below) — no per-verb FABs.

    // The DSL transport is a global bottom bar (sticks to the screen bottom and
    // is visible in both the editor and preview panes), not a per-pane footer.
    this._components.dslFooter = new DslFooter(document.getElementById('uf-transport'));
    // Piano roll — the transport's expandable DAW-style edit surface (it
    // replaces the transport bar while open; see piano-roll.js).
    this._components.pianoRoll = new PianoRoll(document.getElementById('uf-piano-roll'));
    // Mobile pane switcher — the whole top chrome on phones (segments = tabs +
    // context + dropdown menus). Owns branch switching, the DSL/tools menu and
    // exports; replaces the mobile top bar, hamburger and commit-pane bottom bar.
    const shellCtx = { handlers, editor: this._components.editor };
    this._components.paneSwitch = new PaneSwitch(
      document.getElementById('uf-pane-switch'), shellCtx
    );
    // Phone action button: tap = primary action, hold = every action in a grid,
    // drag = snap to a corner (see action-fab.js). CSS hides it on desktop.
    this._components.actionFab = new ActionFab(document.getElementById('unifile-app'), shellCtx);
    // Read-only commit diff view + its bottom-bar picker (desktop two-column).
    this._components.diffView = new DiffView(document.getElementById('uf-diff'));
    // Mobile single-column diff panes (middle = target, right = source).
    this._components.diffPanes = new DiffPanes(
      document.getElementById('uf-diff-mid'),
      document.getElementById('uf-diff-right')
    );
    this._components.diffBar  = new DiffBar(document.getElementById('uf-diff-bar'), {
      onRestore: (hash) => this._restoreVersion(hash),
    });

    this._components.blame = new BlameView(
      document.getElementById('uf-blame-panel')
    );

    this._components.export = new ExportDialog(
      document.getElementById('uf-export-panel'),
      { renderPreview: handlers.renderPreview, print: handlers.print, exportSlidesPptx: handlers.exportSlidesPptx }
    );

    this._components.settings = new SettingsPanel(
      document.getElementById('uf-settings-panel')
    );

    // Blame, Export, Import are surfaced via the topbar's ⋯ tools dropdown
  }

  // ---------------------------------------------------------------------------
  // Handler factory
  // ---------------------------------------------------------------------------

  _makeHandlers() {
    return {
      /**
       * Save handler — the next version written to the device and the same
       * snapshot in history.  Reached from the Save pill / Cmd+S (no message)
       * and the pending node in the history list (message + major switch).
       */
      onSave: ({ message } = {}) => this.saveDocument({ message }),

      renderPreview: async () => {
        const preview = this._components.preview;
        if (!preview) return '';
        return preview.renderToString(state.currentContent, state.data?.dslType);
      },

      print: () => {
        this._components.preview?.print();
      },

      exportSlidesPptx: async () => {
        return this._components.preview?.exportSlidesPptx();
      },

      onNewDocument:  () => state.instance?.newDocument(),
    };
  }

  // ---------------------------------------------------------------------------
  // Saving — one document per instance (core/doc-instance.js):
  //   remember → every edit lands in the instance's record (debounced)
  //   SAVE     → the next version, 001 … 999, a snapshot in history (a quine
  //              also writes itself out: the file is the document)
  //   BACKUP   → `<name>-<version>.html`, the app + the whole history, out of
  //              the sandbox ("Save to device")
  // ---------------------------------------------------------------------------

  /** Whether there is anything to save (see state.needsSave). */
  get needsSave() { return state.needsSave; }

  /** Save the next version. */
  async saveDocument({ message = '' } = {}) {
    const r = await state.instance?.saveVersion({ message });
    this._refreshPersistenceBanner();
    if (r && r !== 'clean' && r !== 'busy') state.emit('saved', { version: state.latestVersion, result: r });
    return r;
  }

  /** The shell adapter DocInstance drives (see core/doc-instance.js). */
  _shellAdapter(app) {
    const self = this;
    return {
      getData: () => this._currentDataObject(),
      load: (data) => this._loadDataObject(data),
      async commit(message, tag) {
        const prefs = loadUserPrefs();
        await state.vcs.commit({
          content: state.currentContent,
          message: message || '',
          author: (prefs.name || '').trim() || 'anonymous',
          email: (prefs.email || '').trim() || '',
          tag,
        });
        state.update({ data: { ...state.data, ...state.vcs.serialize() }, isDirty: false });
      },
      patchData: (patch) => { state.data = { ...state.data, ...patch }; },
      content: () => state.currentContent ?? '',
      title: () => state.title,
      isDirty: () => !!state.isDirty,
      persistNow: () => this._persistNow(),
      preview: () => this._components.preview?.renderToString(state.currentContent, state.data?.dslType) ?? '',
      get example() { try { return getDSL(app)?.example ?? null; } catch { return null; } },
      toast: (msg) => _toast(msg),
      changed() { state.emit('device-change'); self._refreshPersistenceBanner(); },
    };
  }

  /** Debounced persist of the whole document state (instance record or quine draft). */
  _persistSoon(delay = 1000) {
    clearTimeout(this._persistTimer);
    this._persistTimer = setTimeout(() => this._persistNow(), delay);
  }

  async _persistNow() {
    clearTimeout(this._persistTimer);
    this._persistedTitle = state.title;
    await state.instance?.persist(this._currentDataObject());
  }

  /**
   * Restore a saved version: its text becomes the working text (unsaved, so
   * the editor shows it as a change on top of the current head — Save keeps
   * it).  No detached head, no branch: history stays one line.
   */
  _restoreVersion(hash) {
    if (!hash || hash === 'WORKING' || !state.vcs?.commits?.[hash]) return;
    const content = state.vcs.getContentAt(hash);
    state.closeDiff?.();
    state.update({ currentContent: content, isDirty: content !== state.vcs.headContent });
    state.emit('checkout', { hash: state.headHash, content });
    state.emit('mobile-goto-pane', 'editor');
    this._persistSoon(0);
  }

  // ---------------------------------------------------------------------------
  // Layout management — keeps divider in sync with view mode
  // ---------------------------------------------------------------------------

  _setupLayoutListeners() {
    const syncDivider = (mode) => {
      const divider = document.getElementById('uf-divider');
      if (!divider) return;
      divider.dataset.mode = mode;
    };

    state.on('view-mode-change', syncDivider);
    syncDivider(state.viewMode);

    // Split orientation → `#unifile-app[data-split-orientation]` drives the
    // stacked layout in CSS; the divider's toggle shows the OTHER layout (what a
    // click gives you). Persisted as a user preference.
    const syncOrientation = (orientation) => {
      const root = document.getElementById('unifile-app');
      if (root) root.dataset.splitOrientation = orientation;
      const btn = document.querySelector('#uf-divider .divider-orient');
      if (btn) {
        const stacked = orientation === SPLIT_ORIENTATIONS.HORIZONTAL;
        const label = stacked ? 'Side by side (text left, preview right)'
                              : 'Stack panes (preview above, text below)';
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.innerHTML = _splitIcon(stacked ? SPLIT_ORIENTATIONS.VERTICAL : SPLIT_ORIENTATIONS.HORIZONTAL);
      }
    };
    state.on('split-orientation-change', (orientation) => {
      syncOrientation(orientation);
      saveUserPrefs({ splitOrientation: orientation });
    });
    syncOrientation(state.splitOrientation);
  }

  // ---------------------------------------------------------------------------
  // Mobile panes — on phone-width screens #uf-main becomes a horizontal
  // scroll-snap strip: [commit log] · [editor] · [preview].  (PWAs can't use
  // edge-swipe navigation, so the user scrolls/pulls horizontally between panes.)
  // The CSS handles the layout; here we feed the commit-log pane and centre the
  // editor pane on entry so the strip opens on the document, not the history.
  // ---------------------------------------------------------------------------

  /**
   * Pin `--app-height` to the real *visible* viewport height in pixels.
   *
   * iOS PWAs make every CSS viewport unit unreliable for full-screen height:
   * `100vh` includes Safari chrome, `100dvh` hits the iOS 26 regression that
   * leaves a gap at the bottom, and `-webkit-fill-available` resolves short in
   * standalone.  So we measure in JS and write it to a custom property the shell
   * height reads (see app.css #unifile-app) — the canonical "viewport units on
   * mobile" fix.
   *
   * We use `visualViewport.height` (not `window.innerHeight`): with no keyboard
   * it equals the full screen in a standalone PWA, but when the soft keyboard
   * opens it shrinks to the area ABOVE the keyboard.  Since the document can't
   * scroll (see _lockWindowScroll), sizing the app to that visible area is what
   * lets the editor pane shrink so CodeMirror can keep the caret in view instead
   * of hiding it behind the keyboard.  Fall back to innerHeight where there's no
   * visualViewport.  Re-measured on resize / orientation change + a few delayed
   * ticks after launch (iOS reports a stale size for a beat while chrome settles).
   */
  _trackViewportHeight() {
    if (this._viewportTracked) return;
    this._viewportTracked = true;
    const set = () => {
      const vv = window.visualViewport;
      const h = Math.round(vv?.height ?? window.innerHeight);
      const top = Math.round(vv?.offsetTop ?? 0);
      const root = document.documentElement.style;
      root.setProperty('--app-height', `${h}px`);
      root.setProperty('--app-vv-top', `${top}px`);
      // "Soft keyboard is up" = the visual viewport is >100px shorter than the
      // tallest one seen at this window width (keyed by width so rotation gets
      // its own baseline).  Drives the hide-the-top-bar-while-typing chrome.
      const w = window.innerWidth;
      this._vvBase ||= {};
      this._vvBase[w] = Math.max(this._vvBase[w] || 0, h);
      const kbOpen = this._vvBase[w] - h > 100;
      if (kbOpen !== this._kbOpen) { this._kbOpen = kbOpen; this._updateEditingChrome?.(); }
    };
    set();
    window.addEventListener('resize', set);
    window.addEventListener('orientationchange', () => { set(); setTimeout(set, 300); });
    window.visualViewport?.addEventListener('resize', set);
    window.visualViewport?.addEventListener('scroll', set);
    window.addEventListener('pageshow', set);            // bfcache restore (iOS)
    // iOS reports a stale size for ~a frame after launch / keyboard transitions.
    [50, 200, 500].forEach(ms => setTimeout(set, ms));
  }

  /**
   * Keep the document/window pinned at (0,0).
   *
   * On iOS, when the soft keyboard is up and you scroll (or an inner scroller
   * overscrolls), Safari scrolls the whole *document* to reveal the focused
   * line — and it sticks, shifting our in-flow top/bottom bars off-screen (the
   * top bar slides up under the status bar).  The document itself must never
   * scroll; only the inner panes (.cm-scroller / preview / commit log) do.  We
   * snap any document scroll back to the origin.  `overscroll-behavior` (CSS)
   * stops the chaining in the first place; this is the belt-and-suspenders.
   */
  _lockWindowScroll() {
    if (this._scrollLocked) return;
    this._scrollLocked = true;
    const reset = () => {
      if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
      const se = document.scrollingElement;
      if (se && (se.scrollTop || se.scrollLeft)) { se.scrollTop = 0; se.scrollLeft = 0; }
    };
    window.addEventListener('scroll', reset, { passive: true });
    window.visualViewport?.addEventListener('scroll', reset);
    window.visualViewport?.addEventListener('resize', reset);
    // When a field blurs / the keyboard dismisses, settle back to the top.
    document.addEventListener('focusout', () => setTimeout(reset, 50));
  }


  /**
   * The mobile pane switcher container.  The PaneSwitch component (pane-switch.js)
   * fills it with the three context-carrying segments, their sliding thumb and
   * the dropdown menus — it is the entire top chrome on phones.
   */
  _paneSwitchHtml() {
    return `<div id="uf-pane-switch" role="tablist" aria-label="Switch pane"></div>`;
  }

  /**
   * Hide the phone top bar while typing so the keyboard-shortened viewport goes
   * to the text (`data-editing` on the shell → CSS).  Mirrors uPub's rule:
   * editor focused AND the soft keyboard genuinely open (visual-viewport
   * heuristic in _trackViewportHeight; focus alone where there's no
   * visualViewport) AND a coarse pointer — an iPad with a hardware keyboard
   * keeps its bar.  The bar returns when the keyboard is dismissed (iOS's own
   * accessory-bar ✓ blurs the editor).  The action button stays put.
   */
  _bindEditingChrome(root) {
    this._updateEditingChrome = () => {
      const focused = !!this._components.editor?.hasFocus();
      const kb = window.visualViewport ? !!this._kbOpen : true;
      const editing = _isMobile() && focused && kb && window.matchMedia('(pointer: coarse)').matches;
      root.toggleAttribute('data-editing', editing);
    };
    state.on('editor-focus', () => this._updateEditingChrome());
    document.addEventListener('focusin', () => this._updateEditingChrome());
    document.addEventListener('focusout', () => setTimeout(() => this._updateEditingChrome(), 50));
    _mql.addEventListener('change', () => this._updateEditingChrome());
    this._updateEditingChrome();
  }

  _setupMobilePanes() {
    this._trackViewportHeight();
    this._lockWindowScroll();

    const logPane = document.getElementById('uf-commit-log');
    if (logPane && this._components.topbar?.mountCommitLog) {
      this._components.topbar.mountCommitLog(logPane);
    }

    const root = document.getElementById('unifile-app');
    const VALID = ['history', 'editor', 'render'];

    // Show a single pane by setting `data-mobile-pane` — CSS displays only that
    // pane.  Revealing the editor from display:none needs a CM6 re-measure (it
    // can't lay out while hidden).  The PaneSwitch component owns the segment
    // UI + menus; we just drive the active-pane state here.
    const setPane = (pane) => {
      if (!VALID.includes(pane)) pane = 'editor';
      if (pane === 'library') pane = 'history';                    // no document list any more
      if (!_isMobile()) { root.removeAttribute('data-mobile-pane'); return; }
      root.setAttribute('data-mobile-pane', pane);
      this._components.paneSwitch?.setActive(pane);
      if (pane === 'editor') requestAnimationFrame(() => this._components.editor?.refresh());
    };

    // Programmatic pane jumps (segment taps go via the PaneSwitch component,
    // which emits this; dirty dot / other callers use it too).
    state.on('mobile-goto-pane', (pane) => setPane(pane));

    // The bottom bar is an in-flow flex child at the end of the `100dvh`
    // #unifile-app column (see app.css), so it sits flush at the true visible
    // bottom with no JS — no visualViewport pinning needed.

    this._bindEditingChrome(root);

    // Open on the editor; re-assert a valid pane whenever we (re)enter mobile.
    if (_isMobile()) setPane('editor'); else root.removeAttribute('data-mobile-pane');
    _mql.addEventListener('change', (e) => {
      if (e.matches) setPane(root.getAttribute('data-mobile-pane') || 'editor');
      else root.removeAttribute('data-mobile-pane');
    });
  }

  // ---------------------------------------------------------------------------
  // The data object
  // ---------------------------------------------------------------------------

  /** Build the canonical data object (state.data merged with the live VCS state). */
  _currentDataObject() {
    const vcsData = state.vcs?.serialize?.() ?? {};
    const data = {
      ...state.data,
      ...vcsData,
      currentContent: state.currentContent,
      dslType: state.data?.dslType,
    };
    // Document assets (images referenced by name from the text) are not
    // versioned: drop the ones nothing mentions any more — the serialized
    // history counts as a mention, so an image an old commit shows survives.
    if (data.assets && Object.keys(data.assets).length) {
      data.assets = pruneAssets(data.assets, [state.currentContent, JSON.stringify(vcsData)]);
      if (data.assets !== state.data?.assets) state.data.assets = data.assets;
    }
    return data;
  }

  /** Replace the in-memory document with a data object (mirrors init). */
  _loadDataObject(data) {
    const vcs = new VCS(data);
    vcs.detachedHead = null;                       // one line of history
    const currentContent = data.currentContent ?? vcs.headContent;
    const { meta: fmMeta } = parseGlobalFrontMatter(currentContent);
    state.clearVoiceSelections?.();
    state.update({
      data,
      vcs,
      currentContent,
      isDirty: currentContent !== vcs.headContent,
      dsl: this._getDsl(data.dslType),
      primaryModel:   fmMeta.model  ?? 'flow',
      secondaryModel: fmMeta.model2 ?? null,
    });
    this._persistedTitle = state.title;
    this._components.editor?.setValue(currentContent);
    state.emit('checkout', { hash: vcs.headHash, content: currentContent });
    state.emit('document-change', { docId: null });
    state.emit('change');
    this._refreshPersistenceBanner();
  }

  // ---------------------------------------------------------------------------
  // Persistence signalling — passive markers, no banners:
  //   • unsaved work → the dirty dot + the pending node at the top of the
  //     history list (topbar.js);
  //   • the device   → the "on device" marker on the version the last
  //     backup holds (data.backup.version).
  // ---------------------------------------------------------------------------

  /** Kept as a stable hook; there is no banner to render anymore. */
  _refreshPersistenceBanner() {
    document.getElementById('uf-draft-banner')?.remove();
    this._components?.topbar?._refreshCommitLog?.();
  }

  // ---------------------------------------------------------------------------
  // Misc
  // ---------------------------------------------------------------------------

  _getDsl(dslType) {
    try { return getDSL(dslType); }
    catch { return null; }
  }

  // ---------------------------------------------------------------------------
  // Model handlers
  // ---------------------------------------------------------------------------

  _bindModelHandlers() {
    // Keep primaryModel/secondaryModel in sync whenever the document changes.
    state.on('content-change', ({ content }) => {
      const { meta } = parseGlobalFrontMatter(content);
      const primaryModel   = meta.model  ?? 'flow';
      const secondaryModel = meta.model2 ?? null;
      if (primaryModel !== state.primaryModel || secondaryModel !== state.secondaryModel) {
        state.update({ primaryModel, secondaryModel });
      }
    });

    // Topbar model picker → patch the document's front matter.
    state.on('model-set', ({ slot, modelId }) => {
      const content = state.currentContent;
      const { meta, bodyFrom } = parseGlobalFrontMatter(content);

      if (slot === 'primary') {
        if (!modelId || modelId === 'flow') delete meta.model;
        else meta.model = modelId;
      } else {
        if (!modelId) delete meta.model2;
        else meta.model2 = modelId;
      }

      const newContent = serializeGlobalFrontMatter(meta) + content.slice(bodyFrom);
      this._components.editor?.setValue(newContent);
    });
  }

  _bindGlobalKeys() {
    document.addEventListener('keydown', (e) => {
      // Ctrl+Shift+B → blame
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'B') {
        e.preventDefault();
        if (state.activePanel === PANELS.BLAME) state.closePanel();
        else state.openPanel(PANELS.BLAME);
      }
      // Ctrl+S outside the editor (CodeMirror binds its own) → save
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault();
        state.emit('save-document');
      }
      // Ctrl+Shift+S → save to device (the backup)
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'S') {
        e.preventDefault();
        state.emit('save-to-device');
      }
      // Ctrl+Shift+O → restore from a file
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'O') {
        e.preventDefault();
        state.emit('open-from-device');
      }
      // Ctrl+Shift+E → export
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'E') {
        e.preventDefault();
        if (state.activePanel === PANELS.EXPORT) state.closePanel();
        else state.openPanel(PANELS.EXPORT);
      }
      // Ctrl+Shift+, → settings
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === ',') {
        e.preventDefault();
        if (state.activePanel === PANELS.SETTINGS) state.closePanel();
        else state.openPanel(PANELS.SETTINGS);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Pane divider (drag to resize)
  // ---------------------------------------------------------------------------

  _initDivider() {
    const divider = document.getElementById('uf-divider');
    const main    = document.getElementById('uf-main');
    if (!divider || !main) return;

    let dragging = false, didDrag = false, startPos = 0, startFirst = 50;

    // Stacked ("horizontal") split: the drag axis is Y and the FIRST pane (the
    // one before the divider) is the preview; side by side it's X / the editor.
    const stacked = () => state.splitOrientation === SPLIT_ORIENTATIONS.HORIZONTAL;
    const panes = () => {
      const editorWrap  = document.getElementById('uf-editor-wrap');
      const previewWrap = document.getElementById('uf-preview-wrap');
      return stacked() ? [previewWrap, editorWrap] : [editorWrap, previewWrap];
    };
    const axisPos  = (e) => stacked() ? e.clientY : e.clientX;
    const axisSize = (el) => stacked() ? el.clientHeight : el.clientWidth;

    // On mobile, "go to split" instead toggles between the two single-pane modes.
    const _mobilePaneToggle = () => state.setViewMode(
      state.viewMode === VIEW_MODES.PREVIEW ? VIEW_MODES.EDITOR : VIEW_MODES.PREVIEW
    );

    // ── Button clicks (to-preview / to-editor / to-split / orientation) ──────
    divider.addEventListener('click', (e) => {
      const btn = e.target.closest('.divider-btn');
      if (!btn) return;

      if (btn.classList.contains('divider-to-preview')) {
        state.setViewMode(VIEW_MODES.PREVIEW);
      } else if (btn.classList.contains('divider-to-editor')) {
        state.setViewMode(VIEW_MODES.EDITOR);
      } else if (btn.classList.contains('divider-to-split')) {
        // On mobile, never enter SPLIT — toggle between EDITOR ↔ PREVIEW instead
        if (_isMobile()) _mobilePaneToggle(); else state.setViewMode(VIEW_MODES.SPLIT);
      } else if (btn.classList.contains('divider-orient')) {
        state.toggleSplitOrientation();
      }
    });

    // ── Drag-to-resize (SPLIT + desktop only) / background-click ────────────
    divider.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('.divider-btn')) return; // buttons use click handler

      dragging = true;
      didDrag  = false;
      startPos = axisPos(e);

      // Pre-capture the first pane's share for the drag calculation
      if (state.viewMode === VIEW_MODES.SPLIT && !_isMobile()) {
        const [first] = panes();
        const total = axisSize(main);
        if (first && total) startFirst = (axisSize(first) / total) * 100;
        document.body.style.userSelect = 'none';
      }
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const d = axisPos(e) - startPos;
      if (Math.abs(d) > 4) didDrag = true;
      if (!didDrag) return;

      // Drag-to-resize only in SPLIT mode on non-mobile
      if (state.viewMode !== VIEW_MODES.SPLIT || _isMobile()) return;

      document.body.style.cursor = stacked() ? 'row-resize' : 'col-resize';
      const total    = axisSize(main);
      const pct      = (d / total) * 100;
      const newFirst = Math.max(15, Math.min(85, startFirst + pct));

      const [first, second] = panes();
      if (first)  first.style.flex  = `0 0 ${newFirst}%`;
      if (second) second.style.flex = `0 0 ${100 - newFirst}%`;
    });

    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.cursor     = '';
      document.body.style.userSelect = '';

      if (!didDrag) {
        // Background click (not on a named button).
        // In non-split modes, clicking the bar background is also a trigger:
        //   • desktop → go to SPLIT
        //   • mobile  → toggle EDITOR ↔ PREVIEW
        if (state.viewMode !== VIEW_MODES.SPLIT) {
          if (_isMobile()) _mobilePaneToggle(); else state.setViewMode(VIEW_MODES.SPLIT);
        }
        // In SPLIT mode, clicking the background (grip area) does nothing.
      }
      didDrag = false;
    });
  }

  // ---------------------------------------------------------------------------
  // Error states
  // ---------------------------------------------------------------------------

  _fatalError(msg) {
    const root = document.getElementById('unifile-app') ?? document.body;
    root.innerHTML = `
      <div style="padding:2rem;color:#f38ba8;font-family:monospace">
        <h2>Unifile failed to load</h2>
        <pre>${escHtml(msg)}</pre>
      </div>
    `;
  }

  async _promptDecrypt(data) {
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.style.cssText = `
        position:fixed;inset:0;background:rgba(0,0,0,.8);
        display:flex;align-items:center;justify-content:center;z-index:9999
      `;
      overlay.innerHTML = `
        <div style="background:#1e1e2e;padding:2rem;border-radius:8px;min-width:320px">
          <h2 style="color:#cdd6f4;margin:0 0 1rem">This document is password protected</h2>
          <input id="dp-pw" type="password" placeholder="Enter password"
            style="width:100%;padding:.5rem;background:#313244;border:1px solid #45475a;
                   color:#cdd6f4;border-radius:4px;font-size:1rem;box-sizing:border-box">
          <p id="dp-err" style="color:#f38ba8;display:none;margin:.5rem 0 0"></p>
          <div style="display:flex;gap:.5rem;margin-top:1rem;justify-content:flex-end">
            <button id="dp-cancel" style="padding:.4rem .8rem;background:#313244;
              border:none;color:#cdd6f4;border-radius:4px;cursor:pointer">Cancel</button>
            <button id="dp-ok" style="padding:.4rem .8rem;background:#89b4fa;
              border:none;color:#1e1e2e;border-radius:4px;cursor:pointer;font-weight:600">Unlock</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      const pw = overlay.querySelector('#dp-pw');
      const errEl = overlay.querySelector('#dp-err');
      pw.focus();

      overlay.querySelector('#dp-cancel').addEventListener('click', () => {
        overlay.remove(); resolve(null);
      });

      const tryDecrypt = async () => {
        const password = pw.value;
        try {
          const decrypted = await decryptData(data, password);
          overlay.remove();
          resolve(decrypted);
        } catch {
          errEl.textContent = 'Incorrect password. Try again.';
          errEl.style.display = '';
          pw.select();
        }
      };

      overlay.querySelector('#dp-ok').addEventListener('click', tryDecrypt);
      pw.addEventListener('keydown', (e) => { if (e.key === 'Enter') tryDecrypt(); });
    });
  }
}

function escHtml(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---------------------------------------------------------------------------
// Mobile breakpoint helper
// The MediaQueryList is created once; .matches is read on demand.
// ---------------------------------------------------------------------------

// Mobile = a narrow (portrait) viewport OR a short landscape touch screen (a
// phone turned sideways is wider than 640px but only ~400px tall — we still
// want the single-pane + switcher layout, just with the switcher on the right).
const _mql = window.matchMedia(
  '(max-width: 640px), (orientation: landscape) and (max-height: 500px) and (pointer: coarse)'
);
/** Returns true when the viewport is in phone/narrow mode (portrait or landscape). */
const _isMobile = () => _mql.matches;

// ---------------------------------------------------------------------------
// Divider icon helpers
// ---------------------------------------------------------------------------

/** Single right-pointing chevron — used for divider-to-split in PREVIEW mode.
 *  CSS flips it (scaleX(-1)) when data-mode="editor". */
/** A short notice at the bottom of the screen (saves, backups, restores). */
function _toast(msg) {
  let el = document.getElementById('uf-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'uf-toast';
    el.setAttribute('role', 'status');
    (document.getElementById('unifile-app') ?? document.body).appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(_toast._t);
  _toast._t = setTimeout(() => el.classList.remove('show'), 3200);
}

function _chevronRight() {
  return `<svg width="8" height="12" viewBox="0 0 8 12" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
      aria-hidden="true">
    <polyline points="1,1 7,6 1,11"/>
  </svg>`;
}

/** Double right-pointing chevrons — used for divider-to-editor (go to editor-only). */
/** Split-layout glyph: a pane split side by side (vertical) or stacked (horizontal). */
function _splitIcon(orientation) {
  const stacked = orientation === SPLIT_ORIENTATIONS.HORIZONTAL;
  return `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"
      stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">
    <rect x="1" y="1" width="10" height="10" rx="1.5"/>
    ${stacked ? '<line x1="1" y1="6" x2="11" y2="6"/>' : '<line x1="6" y1="1" x2="6" y2="11"/>'}
  </svg>`;
}

function _chevronRight2() {
  return `<svg width="10" height="12" viewBox="0 0 10 12" fill="none"
      stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
      aria-hidden="true">
    <polyline points="1,1 5,6 1,11"/>
    <polyline points="5,1 9,6 5,11"/>
  </svg>`;
}

