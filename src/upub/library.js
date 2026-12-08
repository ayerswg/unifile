/**
 * The uPub-style shells' ({write}, {draft}, {threads}) side of the ONE
 * document an app instance holds — a thin wrapper over core/doc-instance.js
 * (shared with the standard app), so these shells keep their own words:
 *
 *   lib.boot(embedded)      on launch → { data } to load (the example when
 *                           nothing of the user's exists yet)
 *   lib.persist(data)       from the shell's debounced autosave
 *   lib.save({ message })   the next version, 001 … 999
 *   lib.saveToDevice()      the backup: `<name>-<version>.html`
 *   lib.openFromDevice()    restore from a backup / open a text file
 *   lib.newDocument()       another instance (PWA: the naming screen)
 *   lib.needsSave / nextVersion / savedVersion / backup   for the chrome
 *
 * The shell provides `_currentData()`, `_loadDocument(data)`,
 * `commit(message, tag)`, `_persistNow()`, `_toast(msg)`, `_refreshDirty()`,
 * `title`, `content`, `isDirty`, `data` and, for a quine's no-JS fallback,
 * an optional `_previewHtml()`.
 */

import { DocInstance } from '../core/doc-instance.js';
import { loadDraft } from '../core/storage.js';

export class ShellLibrary {
  /**
   * @param {object} shell
   * @param {{ app: string, version?: string, example?: string }} opts
   */
  constructor(shell, { app, version, example = null }) {
    this.shell = shell;
    this.app = app;
    this.instance = new DocInstance({
      getData: () => shell._currentData(),
      load: (data) => shell._loadDocument(data),
      commit: (message, tag) => shell.commit(message, tag),
      patchData: (patch) => Object.assign(shell.data, patch),
      content: () => shell.content ?? '',
      title: () => shell.title,
      isDirty: () => !!shell.isDirty,
      persistNow: () => shell._persistNow(),
      preview: () => shell._previewHtml?.() ?? '',
      example,
      toast: (msg) => shell._toast(msg),
      changed: () => shell._refreshDirty?.(),
    }, { app, version });
  }

  /** There is no document list any more (one document per instance). */
  get enabled() { return false; }
  get isQuine() { return this.instance.isQuine; }
  get name() { return this.instance.name; }

  async boot(embedded) { return { data: await this.instance.boot(embedded) }; }
  async persist(data) { return this.instance.persist(data); }

  get savedVersion() { return this.instance.latest; }
  get nextVersion() { return this.instance.nextVersion; }
  get needsSave() { return this.instance.needsSave; }
  get backup() { return this.instance.backup; }
  get backupFileName() { return this.instance.backupFileName; }

  save({ message = '' } = {}) { return this.instance.saveVersion({ message }); }
  saveToDevice() { return this.instance.backupToDevice(); }
  openFromDevice() { return this.instance.restoreFromDevice(); }
  newDocument() { return this.instance.newDocument(); }
  /** Kept for callers of the old list sheet: nothing to open. */
  openSheet() {}
}

/** Re-exported for the shells' first-run checks. */
export { loadDraft };
