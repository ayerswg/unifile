/**
 * DocInstance — the one document an app instance holds, and every file-level
 * verb on it.  Shared by all four shells (the standard CodeMirror app,
 * {write}, {draft}, {threads}); the pure rules live in core/instance.js.
 *
 *   boot        PWA: the instance's record (`<app>/<name>`, the name from the
 *               URL); quine: the embedded data (+ its crash-recovery draft).
 *               Nothing of the user's yet → the type's EXAMPLE is loaded.
 *   persist     every edit, debounced by the shell (PWA: IndexedDB; quine:
 *               the localStorage draft — a file can't rewrite itself).
 *   saveVersion the next version, `001` … `999`: a snapshot in history.  In a
 *               quine the file IS the document, so it is also written out.
 *   backup      the quine `<name>-<version>.html` (app + whole history) out of
 *               the sandbox: a folder on Chromium (picked once), the share
 *               sheet on iOS ("Save to Files"), else a download.
 *   restore     a backup (or a `.unifile.json`) replaces the document whole;
 *               plain text becomes the working text, an unsaved change.
 *   newDocument PWA: the naming screen in a browser tab — every document is
 *               its own installed app; quine: a fresh copy of this app, named.
 *
 * The SHELL adapter (each shell builds one):
 *   getData()          the current data object (history + working text)
 *   load(data)         replace the open document (no persistence)
 *   commit(msg, tag)   snapshot the working text into history
 *   patchData(patch)   merge fields into the open data object
 *   content(), title(), isDirty()
 *   persistNow()       the shell's own flush (ends in instance.persist)
 *   preview()          → HTML for a quine's no-JS fallback (may be async)
 *   example            the type's example text
 *   toast(msg)         a short notice
 *   changed()          repaint the chrome (dirty dot, version labels)
 */

import {
  IS_QUINE, idbInstanceStore, saveDraft, loadDraft, clearDraft, generateQuine,
  loadQuineTemplate, writeFileOut, pickTextFile, downloadFile,
} from './storage.js';
import {
  emptyData, normaliseData, isBlankData, latestVersion, nextVersion, backupState,
  backupFileName, parseBackupFileName, parseInstancePath, instancePath, isValidName,
  suggestName, describePickedFile, restoreFromPicked, LAST_VERSION,
} from './instance.js';

/* global UNIFILE_PWA_DIR */
const PWA_DIR = typeof UNIFILE_PWA_DIR !== 'undefined' ? UNIFILE_PWA_DIR : null;

/** Where this page sits (PWA): the template script's answer, else parsed here. */
export function instanceLocation() {
  if (typeof window !== 'undefined' && window.__ufInstance) return window.__ufInstance;
  if (typeof location === 'undefined') return { name: null, base: '/' };
  return parseInstancePath(location.pathname, PWA_DIR);
}

export class DocInstance {
  /**
   * @param {object} shell   the adapter (see the module comment)
   * @param {{ app: string, version?: string }} opts
   */
  constructor(shell, { app, version = null }) {
    this.shell = shell;
    this.app = app;
    this.buildVersion = version;
    this.isQuine = IS_QUINE;
    this.store = IS_QUINE ? null : idbInstanceStore();
    const loc = IS_QUINE ? null : instanceLocation();
    this.base = loc?.base ?? null;
    this.name = loc?.name ?? null;
    this.handle = null;
    this.exampleText = null;
    this._busy = false;
  }

  get id() { return `${this.app}/${this.name}`; }

  // ── Boot & persistence ────────────────────────────────────────────────────

  /**
   * The document to open.  `embedded` = the page's own data (the quine's
   * document; a PWA's carries only its dslType).
   * @returns {Promise<object>} the data object
   */
  async boot(embedded) {
    let data = null;
    if (this.isQuine) {
      data = normaliseData(embedded ?? emptyData(this.app), this.app);
      this.name = data.apiName && isValidName(data.apiName) ? data.apiName
        : parseBackupFileName(decodeURIComponent(location.pathname)).name;
      // The crash-recovery draft: this file's text as last left, or — when
      // versions were saved that never made it into a written file — the
      // whole document (history included).
      const draft = loadDraft();
      const head = data.branches?.[data.currentBranch]?.head ?? null;
      if (draft?.data && (draft.fileHead ?? null) === head) {
        data = normaliseData(draft.data, this.app);
      } else if (draft && typeof draft.content === 'string' && (draft.headHash ?? null) === head
          && draft.content !== data.currentContent) {
        data = { ...data, currentContent: draft.content };
      }
      this._fileHead = head;
    } else {
      if (!this.name) this.name = 'untitled';
      try {
        const rec = await this.store.get(this.id);
        if (rec?.data) { data = normaliseData(rec.data, this.app); this.handle = rec.handle ?? null; }
      } catch (e) {
        console.warn('[instance] storage unavailable:', e);
        this.store = null;
      }
      data ??= emptyData(this.app, { title: this.name, name: this.name, version: this.buildVersion });
      data.apiName = this.name;
    }
    if (isBlankData(data) && this.shell.example) {
      this.exampleText = this.shell.example;
      data = { ...data, currentContent: this.exampleText };
    }
    return data;
  }

  /** Persist the open document (PWA record / quine draft). */
  async persist(data = this.shell.getData()) {
    if (this.isQuine) {
      const head = data.branches?.[data.currentBranch]?.head ?? null;
      if (head !== this._fileHead) saveDraft(data.currentContent ?? '', head, { data, fileHead: this._fileHead });
      else if (this.shell.isDirty() && !this.isPristineExample()) saveDraft(data.currentContent ?? '', head);
      else clearDraft();
      return;
    }
    if (!this.store) return;
    try {
      await this.store.put({ id: this.id, app: this.app, name: this.name, data, handle: this.handle, updatedAt: Date.now() });
    } catch (e) {
      console.warn('[instance] persist failed:', e);
    }
  }

  // ── State the chrome shows ────────────────────────────────────────────────

  /** The example as loaded, untouched and never saved: nothing to save yet. */
  isPristineExample() {
    return this.exampleText != null && !latestVersion(this.shell.getData())
      && this.shell.content() === this.exampleText;
  }

  /** The latest saved version ('004'), null before the first. */
  get latest() { return latestVersion(this.shell.getData()); }
  /** What the next Save is called; null at the 999 cap. */
  get nextVersion() { return nextVersion(this.latest); }
  /** Whether Save has something to do. */
  get needsSave() { return this.shell.isDirty() && !this.isPristineExample(); }
  /** `{ latest, onDevice, behind }` — the backup marker in the history. */
  get backup() { return backupState(this.shell.getData()); }
  /** The file the next backup is written as. */
  get backupFileName() { return backupFileName(this.name, this.latest); }

  // ── Save a version ────────────────────────────────────────────────────────

  /**
   * Save the next version (`001` …).  A quine also writes itself out (the
   * file is the document).  @returns 'saved' | 'clean' | 'capped' | 'cancelled' | …
   */
  async saveVersion({ message = '' } = {}) {
    if (this._busy) return 'busy';
    if (!this.needsSave) return 'clean';
    const version = this.nextVersion;
    if (!version) { this.shell.toast(`This document is at ${LAST_VERSION}, the last version there is.`); return 'capped'; }
    this._busy = true;
    try {
      if (this.isQuine && !(await this._ensureQuineName())) return 'cancelled';
      await this.shell.commit(message, version);
      this.exampleText = null;
      await this.shell.persistNow();
      this.shell.changed?.();
      if (this.isQuine) {
        const r = await this._writeBackup();
        if (r === 'cancelled') this.shell.toast(`Saved ${version} — not written to a file yet (Save again to write it).`);
        return r === 'cancelled' ? 'saved' : r;
      }
      this.shell.toast(`Saved ${version}`);
      return 'saved';
    } finally {
      this._busy = false;
    }
  }

  // ── Backup: the quine out of the sandbox ─────────────────────────────────

  /**
   * Write `<name>-<latest>.html`.  Unsaved changes are saved as the next
   * version first, so the file name always names what it holds.
   */
  async backupToDevice() {
    if (this._busy) return 'busy';
    if (this.needsSave) {
      const r = await this.saveVersion();
      if (this.isQuine || r !== 'saved') return r;      // a quine's save already wrote the file
    }
    if (this.isQuine && !(await this._ensureQuineName())) return 'cancelled';
    this._busy = true;
    try { return await this._writeBackup(); }
    finally { this._busy = false; }
  }

  async _writeBackup() {
    const version = this.latest;
    const fileName = backupFileName(this.name, version);
    const template = await loadQuineTemplate();
    const data = { ...this.shell.getData(), apiName: this.name, backup: { version, at: Date.now(), fileName } };
    let content, mime = 'text/html', outName = fileName;
    if (template) {
      let preview = '';
      try { preview = (await this.shell.preview?.()) ?? ''; } catch { /* the file still works */ }
      content = generateQuine(data, preview, this.shell.title() || this.name, template);
    } else {
      // No quine copy at hand (an old install, offline before it cached):
      // the data alone still restores.
      content = JSON.stringify(data, null, 2);
      mime = 'application/json';
      outName = fileName.replace(/\.html$/, '.unifile.json');
    }
    const { result, fileName: written, handle, error } = await writeFileOut({
      content, fileName: outName, mime, handle: this.handle, pickerId: `unifile-${this.app}`,
    });
    if (result === 'failed') { this.shell.toast('Could not write the file: ' + (error?.message ?? error)); return result; }
    if (result === 'cancelled') return result;
    if (handle) this.handle = handle;
    this.shell.patchData({ backup: { version, at: data.backup.at, fileName: written } });
    // (A quine page is still the OLD file: until it is closed, its draft keeps
    // the whole document — see persist — so a reload of this file loses nothing.)
    await this.shell.persistNow();
    this.shell.changed?.();
    this.shell.toast(result === 'downloaded' ? `Downloaded ${written}` : result === 'shared' ? `Shared ${written}` : `Saved ${written}`);
    return result;
  }

  /** A quine without a document name asks once, at its first save. */
  async _ensureQuineName() {
    if (this.name) { this.shell.patchData({ apiName: this.name }); return this.name; }
    const name = promptName(suggestName(this.shell.title()));
    if (!name) return null;
    this.name = name;
    this.shell.patchData({ apiName: name });
    return name;
  }

  // ── Restore from a file ───────────────────────────────────────────────────

  async restoreFromDevice() {
    let picked;
    try { picked = await pickTextFile(); }
    catch (e) { this.shell.toast(e?.message ?? String(e)); return 'failed'; }
    if (!picked) return 'cancelled';
    const desc = describePickedFile(picked.text, picked.fileName);
    const cur = this.shell.getData();
    const hasWork = !!latestVersion(cur) || (this.needsSave && !this.isPristineExample());
    if (desc.data && hasWork
        && !confirm(`Replace “${this.name ?? this.shell.title()}” and its history with ${picked.fileName}?`)) return 'cancelled';
    let out;
    try { out = restoreFromPicked(cur, desc, { app: this.app, name: this.isQuine ? (this.name ?? desc.name) : this.name }); }
    catch (e) { this.shell.toast(e.message); return 'failed'; }
    if (this.isQuine && !this.name && out.data.apiName) this.name = out.data.apiName;
    this.exampleText = null;
    this.shell.load(out.data);
    await this.shell.persistNow();
    this.shell.changed?.();
    this.shell.toast(out.replaced ? `Restored ${picked.fileName}` : `Opened ${picked.fileName} as unsaved text`);
    return 'restored';
  }

  // ── New document ──────────────────────────────────────────────────────────

  /**
   * PWA: every document is its own installed app, so New opens the naming
   * screen in a browser tab (iOS: Safari, where "Add to Home Screen" lives).
   * Quine: a fresh copy of this app, named, downloaded.
   */
  async newDocument() {
    if (!this.isQuine) {
      const url = new URL(this.base ?? './', location.href).href;
      const w = window.open(url, '_blank', 'noopener');
      if (!w) location.href = url;
      return 'opened';
    }
    const name = promptName('');
    if (!name) return 'cancelled';
    const template = await loadQuineTemplate();
    if (!template) return 'failed';
    const data = emptyData(this.app, { title: name, name, version: this.buildVersion });
    downloadFile(generateQuine(data, '', name, template), backupFileName(name, null), 'text/html');
    this.shell.toast(`Downloaded ${backupFileName(name, null)} — open it to start.`);
    return 'downloaded';
  }

  /** The URL of another instance of this app (PWA). */
  urlFor(name) { return instancePath(this.base ?? '/', name); }
}

/** Ask for a document name until valid (or cancelled). */
export function promptName(suggested = '') {
  let hint = '';
  for (;;) {
    const raw = typeof window !== 'undefined'
      ? window.prompt(`${hint}Name this document. It names its files (${backupFileName(suggested || 'name', '001')}).\n` +
        'Letters, digits, _ . and - only.', suggested)
      : null;
    if (raw == null) return null;
    const n = raw.trim();
    if (isValidName(n)) return n;
    hint = `“${n}” isn't a valid name. `;
    suggested = suggestName(n) || suggested;
  }
}
