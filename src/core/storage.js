/**
 * Storage layer for unifile.
 *
 * Quine mode:  data lives in <script id="unifile-data" type="application/json">
 *              saving generates a new HTML file and triggers a download.
 *
 * PWA mode:    ONE document per installed instance (core/instance.js), kept
 *              in IndexedDB's `instances` store under `<app>/<name>`.  Its
 *              backup is a quine written out of the sandbox (writeFileOut:
 *              a folder via File System Access, else the share sheet / a
 *              download).
 */

/* global UNIFILE_MODE */
import { scriptSafeJson } from './instance.js';

const IS_QUINE = (typeof UNIFILE_MODE !== 'undefined' ? UNIFILE_MODE : 'quine') === 'quine';

const USER_PREFS_KEY = 'unifile_user_prefs';
const IDB_DB_NAME = 'unifile';
const IDB_STORE = 'documents';        // legacy: one record per app (pre-library)
const IDB_LIBRARY = 'library';        // legacy: the multi-document library (2026-10, retired)
const IDB_INSTANCES = 'instances';    // one record per instance: `<app>/<name>` (core/instance.js)
const IDB_VERSION = 3;

// ---------------------------------------------------------------------------
// HTML template capture (quine mode)
// ---------------------------------------------------------------------------

/** Snapshot of the page HTML before the app modifies the DOM. */
let _htmlTemplate = null;

/**
 * Capture the current document HTML as the quine template.
 * Must be called before the app renders any UI into the DOM.
 */
export function captureTemplate() {
  _htmlTemplate = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
}

/**
 * The quine template, wherever this app runs.  A quine captured its own page
 * at launch; a PWA carries a copy of its quine build beside app.js
 * (`quine.html`, precached by the service worker so a backup works offline).
 * @returns {Promise<string|null>}
 */
export async function loadQuineTemplate() {
  if (_htmlTemplate) return _htmlTemplate;
  if (IS_QUINE) return null;
  try {
    const res = await fetch(new URL('quine.html', document.baseURI));
    if (!res.ok) return null;
    _htmlTemplate = await res.text();
    return _htmlTemplate;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

/**
 * Load unifile data from the embedded <script id="unifile-data"> tag.
 * @returns {object}
 */
export function loadEmbeddedData() {
  const el = document.getElementById('unifile-data');
  if (!el) throw new Error('unifile-data script tag not found');
  try {
    return JSON.parse(el.textContent);
  } catch (e) {
    throw new Error('Failed to parse unifile data: ' + e.message);
  }
}

// ---------------------------------------------------------------------------
// Quine generation (quine mode)
// ---------------------------------------------------------------------------

/**
 * Generate a new quine HTML string from the captured template.
 * @param {object} newData – updated unifile data
 * @param {string} renderedPreview – HTML string of the rendered DSL content
 * @param {string} title – document title
 * @returns {string} full HTML of new quine
 */
export function generateQuine(newData, renderedPreview, title, template = _htmlTemplate) {
  if (!template) throw new Error('HTML template not captured. Call captureTemplate() first.');

  let html = template;

  // Replace the unifile-data script content — `<` escaped, so a document that
  // contains `</script>` can't end the data block early.  Replacer functions:
  // a `$&` in the document must never be read as a substitution pattern.
  html = html.replace(
    /(<script[^>]+id="unifile-data"[^>]*>)[\s\S]*?(<\/script>)/,
    (_, a, b) => `${a}\n${scriptSafeJson(newData)}\n${b}`
  );

  // Replace the no-JS preview
  html = html.replace(
    /(<div[^>]+id="noscript-preview"[^>]*>)[\s\S]*?(<\/div>)/,
    (_, a, b) => `${a}\n${renderedPreview ?? ''}\n${b}`
  );

  // Replace <title>
  html = html.replace(
    /<title>[^<]*<\/title>/,
    () => `<title>${escapeHtml(title || 'Unifile')}</title>`
  );

  return html;
}

/**
 * Trigger a browser download of a string as a file.
 * @param {string} content
 * @param {string} filename
 * @param {string} [mime='text/html']
 */
export function downloadFile(content, filename, mime = 'text/html') {
  const blob = new Blob([content], { type: mime + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Trigger a browser download of a Blob directly (binary-safe).
 * Use this instead of downloadFile() when the content is binary (e.g. DOCX).
 * @param {Blob} blob
 * @param {string} filename
 */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Save a text file OUT of the browser sandbox using the native share sheet when
 * available, falling back to a plain download.
 *
 * This is the durable-backup path, and it exists mainly for iOS: there is no
 * File System Access API on iOS Safari, and `<a download>` blobs land awkwardly
 * in Downloads.  `navigator.share({ files })` opens the OS share sheet, whose
 * "Save to Files" → iCloud Drive target puts the bytes somewhere the user
 * controls and iOS actually backs up — i.e. outside the evictable web sandbox.
 * Must be called from a user gesture (a button tap).
 *
 * @param {string} content   File contents (text)
 * @param {string} filename  Suggested filename
 * @param {string} [mime='application/json']
 * @returns {Promise<'shared'|'downloaded'|'cancelled'>}
 *   'shared'     – handed to the OS share sheet (user may still cancel the
 *                  target picker, but the data left the app's control path)
 *   'downloaded' – fell back to a browser download (desktop / no share support)
 *   'cancelled'  – user dismissed the share sheet before choosing a target
 */
export async function shareOrDownloadFile(content, filename, mime = 'application/json') {
  try {
    if (typeof navigator !== 'undefined' && navigator.canShare && typeof File !== 'undefined') {
      const file = new File([content], filename, { type: mime });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return 'shared';
      }
    }
  } catch (e) {
    // AbortError = user backed out of the share sheet; don't also download.
    if (e && e.name === 'AbortError') return 'cancelled';
    // Any other share failure (rare) → fall through to a plain download.
  }
  downloadFile(content, filename, mime);
  return 'downloaded';
}

/**
 * Best-effort request for durable ("persistent") storage so the browser is less
 * likely to evict IndexedDB under storage pressure.  Safe to call repeatedly.
 * On iOS this is granted more readily for installed (Home Screen) PWAs, but is
 * never a hard guarantee — it only reduces the eviction risk; the real backstop
 * is a user-exported .unifile.json (see shareOrDownloadFile).
 * @returns {Promise<boolean>} whether storage is now persisted
 */
export async function requestPersistentStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      if (await navigator.storage.persisted?.()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* not supported / blocked */ }
  return false;
}

// ---------------------------------------------------------------------------
// PWA IndexedDB storage
// ---------------------------------------------------------------------------

let _db = null;

async function openIDB() {
  if (_db) return _db;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_DB_NAME, IDB_VERSION);
    req.onupgradeneeded = e => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(IDB_LIBRARY)) {
        const lib = db.createObjectStore(IDB_LIBRARY, { keyPath: 'id' });
        lib.createIndex('app', 'app', { unique: false });
      }
      if (!db.objectStoreNames.contains(IDB_INSTANCES)) {
        const ins = db.createObjectStore(IDB_INSTANCES, { keyPath: 'id' });
        ins.createIndex('app', 'app', { unique: false });
      }
    };
    req.onsuccess = e => {
      _db = e.target.result;
      // Another tab upgraded the schema: drop our connection so the next call
      // reopens at the new version instead of failing forever.
      _db.onversionchange = () => { try { _db.close(); } catch {} _db = null; };
      resolve(_db);
    };
    req.onerror = () => reject(req.error);
  });
}

function _idbReq(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * The instances' IndexedDB store: one record per document instance,
 * `{ id: '<app>/<name>', app, name, data, updatedAt, handle }` — `handle` is
 * the Chromium folder the backups go into (structured-clone keeps it).
 * On iOS every Home Screen app has its own storage anyway; keying by name is
 * what keeps instances apart where the origin's storage is shared.
 */
export function idbInstanceStore() {
  const tx = async (mode) => (await openIDB()).transaction(IDB_INSTANCES, mode).objectStore(IDB_INSTANCES);
  return {
    async get(id)  { return _idbReq((await tx('readonly')).get(id)); },
    async put(rec) { await _idbReq((await tx('readwrite')).put(rec)); },
    async delete(id) { await _idbReq((await tx('readwrite')).delete(id)); },
    async list(app) {
      const all = (await _idbReq((await tx('readonly')).getAll())) ?? [];
      return all.filter(r => !app || r.app === app);
    },
  };
}

// ---------------------------------------------------------------------------
// Device files (.unifile.json)
//
// Three ways out of the sandbox, by capability — all offline:
//   • File System Access (Chromium): a FileSystemFileHandle picked once, then
//     stored on the library record, so later saves write silently (after a
//     permission check that only prompts inside a user gesture).
//   • The OS share sheet (iOS): "Save to Files" → iCloud Drive / On My iPhone.
//   • A plain download (everything else).
// ---------------------------------------------------------------------------

// The backup is a quine: `<name>-<version>.html` (the app + the whole history).
// Plain text (`.uni`, `.txt`, `.md`) and older `.unifile.json` files open too.
const UNIFILE_TYPES = [{
  description: 'unifile document (app + history)',
  accept: { 'text/html': ['.html'] },
}];
const UNIFILE_OPEN_TYPES = [{
  description: 'unifile documents',
  accept: { 'text/html': ['.html', '.htm'], 'text/plain': ['.uni', '.txt', '.md', '.abc', '.mmd'], 'application/json': ['.json'] },
}];

/** Whether this browser can link a document to a device file (Chromium). */
export function canLinkDeviceFiles() {
  return typeof window !== 'undefined' && 'showSaveFilePicker' in window && 'showOpenFilePicker' in window;
}

/**
 * Write a file OUT of the sandbox, by capability (all offline):
 *   • Chromium: into the folder `handle` (kept by the caller between saves;
 *     picked here once), else a per-file save picker;
 *   • iOS / mobile: the share sheet ("Save to Files");
 *   • else a download.
 * @returns {Promise<{ result: 'linked'|'picked'|'shared'|'downloaded'|'cancelled'|'failed', fileName: string, handle: FileSystemDirectoryHandle|null, error?: Error }>}
 */
export async function writeFileOut({ content, fileName, mime = 'text/html', handle = null, pickerId = 'unifile' }) {
  if (typeof window !== 'undefined' && (canLinkDeviceFolders() || canLinkDeviceFiles())) {
    let dir = handle?.kind === 'directory' ? handle : null;
    if (dir && !(await ensureHandleWritable(dir, { request: true }))) dir = null;
    let pickerBroken = false;
    if (!dir && canLinkDeviceFolders()) {
      try {
        dir = await pickDirectoryHandle(pickerId);
        if (!dir) return { result: 'cancelled', fileName, handle: null };
      } catch (e) {
        console.warn('[storage] folder picker unavailable:', e);
        pickerBroken = true;
      }
    }
    if (dir) {
      try { await writeFileInDirectory(dir, fileName, content); }
      catch (error) { return { result: 'failed', fileName, handle: null, error }; }
      return { result: 'linked', fileName, handle: dir };
    }
    if (!pickerBroken && canLinkDeviceFiles()) {
      try {
        const fh = await pickSaveHandle(fileName);
        if (!fh) return { result: 'cancelled', fileName, handle: null };
        await writeHandle(fh, content);
        return { result: 'picked', fileName: fh.name ?? fileName, handle: null };
      } catch (e) {
        console.warn('[storage] save picker unavailable:', e);
      }
    }
  }
  const result = await shareOrDownloadFile(content, fileName, mime);
  return { result, fileName, handle: null };
}

/**
 * Pick a document file to open: the File System Access picker where it
 * works, else an `<input type=file>`.  Null when cancelled.
 * @returns {Promise<{ text: string, fileName: string }|null>}
 */
export async function pickTextFile() {
  if (canLinkDeviceFiles()) {
    try {
      const h = await pickOpenHandle();
      if (!h) return null;
      return { text: await readHandle(h), fileName: h.name };
    } catch (e) {
      console.warn('[storage] open picker unavailable:', e);
    }
  }
  const file = await pickFileInput();
  if (!file) return null;
  return { text: await file.text(), fileName: file.name };
}

/**
 * Pick where to save a file (File System Access).  Must run inside
 * a user gesture.  Resolves null when the user cancels.
 * @param {string} suggestedName
 * @returns {Promise<FileSystemFileHandle|null>}
 */
export async function pickSaveHandle(suggestedName) {
  try {
    return await window.showSaveFilePicker({ suggestedName, types: UNIFILE_TYPES });
  } catch (e) {
    if (e?.name === 'AbortError') return null;
    throw e;
  }
}

/**
 * Pick a `.unifile.json` on the device to open (File System Access).  Resolves
 * null when the user cancels.
 * @returns {Promise<FileSystemFileHandle|null>}
 */
export async function pickOpenHandle() {
  try {
    const [h] = await window.showOpenFilePicker({ types: UNIFILE_OPEN_TYPES, multiple: false });
    return h ?? null;
  } catch (e) {
    if (e?.name === 'AbortError') return null;
    throw e;
  }
}

/**
 * Make sure we may write through a stored handle.  A handle restored from
 * IndexedDB starts in the 'prompt' state; `requestPermission` only succeeds
 * inside a user gesture (a Save tap), which is why autosave never writes to
 * the device — only an explicit Save does.
 * @returns {Promise<boolean>}
 */
/** Whether the browser can keep a folder handle (Chromium's File System Access). */
export function canLinkDeviceFolders() {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

/**
 * Pick the folder a document's versions are written into.  Null when the user
 * cancels; throws when the picker refuses (no user activation, an embedded
 * context…) so the caller can fall back to a file picker / download.
 */
export async function pickDirectoryHandle(id = 'unifile') {
  try {
    return await window.showDirectoryPicker({ id, mode: 'readwrite', startIn: 'documents' });
  } catch (e) {
    if (e?.name === 'AbortError') return null;
    throw e;
  }
}

/** Write `text` as `fileName` inside a folder handle (created / overwritten). */
export async function writeFileInDirectory(dirHandle, fileName, text) {
  const fh = await dirHandle.getFileHandle(fileName, { create: true });
  await writeHandle(fh, text);
  return fh;
}

export async function ensureHandleWritable(handle, { request = true } = {}) {
  if (!handle?.queryPermission) return false;
  const opts = { mode: 'readwrite' };
  try {
    if ((await handle.queryPermission(opts)) === 'granted') return true;
    if (!request) return false;
    return (await handle.requestPermission(opts)) === 'granted';
  } catch {
    return false;
  }
}

/** Write text through a File System Access handle. */
export async function writeHandle(handle, text) {
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

/** Read a handle's file as text. */
export async function readHandle(handle) {
  const file = await handle.getFile();
  return file.text();
}

/** Legacy alias (older callers wrote quine HTML through a handle). */
export const saveToFileHandle = writeHandle;

/**
 * Prompt for a file with a plain `<input type=file>` (every browser; the
 * fallback where File System Access is missing).  Resolves null on cancel.
 * @returns {Promise<File|null>}
 */
export function pickFileInput(accept = '.html,.htm,.uni,.txt,.md,.abc,.mmd,.json,text/html,text/plain,application/json') {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    document.body.appendChild(input);
    // There is no reliable cancel event for a file input, so a cancelled pick
    // simply never resolves — callers await it as a one-off action.
    input.addEventListener('change', () => { input.remove(); resolve(input.files?.[0] ?? null); });
    input.click();
  });
}

// ---------------------------------------------------------------------------
// User preferences (localStorage)
// ---------------------------------------------------------------------------

/**
 * Load cached user preferences (name, email, etc.).
 * @returns {{ name: string, email: string, viewMode: string }}
 */
export function loadUserPrefs() {
  try {
    const raw = localStorage.getItem(USER_PREFS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Save user preferences to localStorage.
 * @param {object} prefs
 */
export function saveUserPrefs(prefs) {
  try {
    const existing = loadUserPrefs();
    localStorage.setItem(USER_PREFS_KEY, JSON.stringify({ ...existing, ...prefs }));
  } catch {
    // localStorage may be unavailable
  }
}

// ---------------------------------------------------------------------------
// Draft auto-save (crash recovery)
// ---------------------------------------------------------------------------

// Key includes the page URL so each quine file gets its own draft slot,
// supporting multiple open unifile tabs without collisions.
const DRAFT_KEY_PREFIX = 'unifile_draft:';

function _draftKey() {
  return DRAFT_KEY_PREFIX + location.href;
}

/**
 * Persist the current editor content as a recoverable draft.
 * Called on every content-change (debounced by the caller).
 * Silently swallows storage errors (quota exceeded, private browsing, etc.).
 *
 * @param {string} content   Current editor content
 * @param {string} headHash  Current VCS head hash (to detect stale drafts)
 */
export function saveDraft(content, headHash, extra = {}) {
  try {
    localStorage.setItem(_draftKey(), JSON.stringify({ content, headHash, savedAt: Date.now(), ...extra }));
  } catch { /* storage full or unavailable */ }
}

/**
 * Load the previously saved draft for this file.
 * @returns {{ content: string, headHash: string, savedAt: number } | null}
 */
export function loadDraft() {
  try {
    const raw = localStorage.getItem(_draftKey());
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/**
 * Remove the draft for this file (called after a successful commit or save).
 */
export function clearDraft() {
  try { localStorage.removeItem(_draftKey()); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Backup watermark (which committed state was last exported to durable storage)
// ---------------------------------------------------------------------------

// Records the head hash that was last written OUT of the browser (via
// shareOrDownloadFile).  The app compares it against the current head to know
// whether committed work still lives only in the evictable sandbox, so it can
// nudge the user to back up — without nagging once they already have.
const BACKUP_KEY_PREFIX = 'unifile_backup:';

function _backupKey(scope) {
  return BACKUP_KEY_PREFIX + (scope || location.href);
}

/**
 * Record that `headHash` has been exported to durable storage.
 * @param {string} scope     Per-document key (PWA docId, else the page URL)
 * @param {string} headHash  The committed head that was backed up
 */
export function markBackedUp(scope, headHash) {
  try {
    localStorage.setItem(_backupKey(scope), JSON.stringify({ headHash, at: Date.now() }));
  } catch { /* storage full or unavailable */ }
}

/**
 * Load the last backup watermark for a document.
 * @param {string} scope
 * @returns {{ headHash: string, at: number } | null}
 */
export function loadBackupMark(scope) {
  try {
    const raw = localStorage.getItem(_backupKey(scope));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export { IS_QUINE };
