/**
 * One document per instance — the unifile namesake, the pure half.
 *
 * An INSTANCE is one document living in one app:
 *   • a quine: the `.html` file itself (its data is embedded in it);
 *   • a PWA:   one installed app, named after the document — the URL is
 *     `<…>/pwa-<abbrev>/<name>/`, so installing `my-song` gives a Home Screen
 *     icon called `my-song` (the icon is the app's `{glyph}` mark: the icon
 *     says WHAT it is, the label WHICH document).  `<…>/pwa-<abbrev>/` with no
 *     name is the naming screen (templates/pwa.html) that leads to one.
 *
 * History is ONE line of versions, numbered `001`, `002` … `999` (a hard cap).
 * A version is a snapshot inside the instance (VCS commit tagged with the
 * number).  The BACKUP — what leaves the device's app sandbox — is a quine,
 * `<name>-<version>.html`: the app and the whole history in one file, which
 * opens anywhere and restores into a fresh instance (iOS deletes a Home
 * Screen app's storage with its icon, so this file IS the safety net).
 *
 * Everything here is DOM-free and unit-tested (`test/instance.test.mjs`).
 */

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_.]*(?:-[A-Za-z0-9_.]+)*$/;
export const NAME_MAX = 64;
/** Names that would collide with the PWA's own files in the URL space. */
const RESERVED_RE = /\.(html?|js|css|json|png|webmanifest|ico|txt)$/i;

/**
 * Whether a string can be a document name: letters, digits, `_`, `.` and
 * single `-` separators, no leading/trailing dash, ≤ 64 chars, and not
 * ending in a file extension (the name is a URL segment beside app.js…).
 */
export function isValidName(s) {
  const n = String(s ?? '');
  return n.length > 0 && n.length <= NAME_MAX && NAME_RE.test(n) && !RESERVED_RE.test(n);
}

/** Free text → a valid name (spaces → `-`, the rest dropped); '' when nothing usable is left. */
export function suggestName(s) {
  const n = String(s ?? '').trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9_.-]+/g, '')
    .replace(/-{2,}/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, NAME_MAX).replace(/[-.]+$/g, '');
  return isValidName(n) ? n : '';
}

/**
 * Where a PWA page sits: `/x/pwa-abc/my-song/` with dir `pwa-abc` →
 * `{ name: 'my-song', base: '/x/pwa-abc/' }`; `/x/pwa-abc/` (or its
 * index.html) → `{ name: null, base: '/x/pwa-abc/' }`.  A path without the
 * dir → the containing folder as the base, no name.
 */
export function parseInstancePath(pathname, dir) {
  const segs = String(pathname || '/').split('/');
  const i = dir ? segs.lastIndexOf(dir) : -1;
  if (i < 0) {
    const base = segs.slice(0, -1).join('/') + '/';
    return { name: null, base };
  }
  const base = segs.slice(0, i + 1).join('/') + '/';
  let name = segs[i + 1] ?? '';
  try { name = decodeURIComponent(name); } catch { /* keep raw */ }
  return { name: isValidName(name) ? name : null, base };
}

/** The URL of an instance under a base: `/pwa-abc/` + `my-song` → `/pwa-abc/my-song/`. */
export function instancePath(base, name) {
  return String(base).replace(/\/?$/, '/') + encodeURIComponent(name) + '/';
}

// ---------------------------------------------------------------------------
// Versions: 001 … 999
// ---------------------------------------------------------------------------

export const VERSION_RE = /^\d{3}$/;
export const FIRST_VERSION = '001';
export const LAST_VERSION = '999';

export function isVersion(v) { return VERSION_RE.test(String(v ?? '')) && v !== '000'; }

/** The version after `current` (`'004'` → `'005'`); `'001'` when there is none; null past 999. */
export function nextVersion(current) {
  if (!isVersion(current)) return FIRST_VERSION;
  const n = Number(current) + 1;
  return n > 999 ? null : String(n).padStart(3, '0');
}

/** Numeric order; a non-version sorts first. */
export function cmpVersion(a, b) {
  return (isVersion(a) ? Number(a) : 0) - (isVersion(b) ? Number(b) : 0);
}

/**
 * The latest version in a data object's history: the highest 3-digit tag on
 * any commit of the current line (older files may carry other tags — those
 * don't count, so their first save here is `001`).
 */
export function latestVersion(data) {
  let best = null;
  for (const c of Object.values(data?.commits ?? {})) {
    if (isVersion(c?.tag) && cmpVersion(c.tag, best) > 0) best = c.tag;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Backup files: `<name>-<version>.html`
// ---------------------------------------------------------------------------

/** `my-song` + `007` → `my-song-007.html` (no version → `my-song.html`). */
export function backupFileName(name, version, ext = '.html') {
  return `${name || 'untitled'}${isVersion(version) ? '-' + version : ''}${ext}`;
}

/**
 * The inverse, tolerant of what a device does to names: `my-song-007.html`,
 * `my-song-007 (1).html`, `my-song.html`, `my-song-007.uni` → `{ name, version }`.
 * The app's own download name (`unifile.abc.html`) carries no document name.
 */
export function parseBackupFileName(fileName) {
  let base = String(fileName ?? '').split(/[\\/]/).pop();
  base = base.replace(/\.(html?|uni|txt|json)$/i, '').replace(/\.unifile$/i, '')
    .replace(/\s*\(\d+\)$/, '').trim();
  if (/^unifile(\.[a-z]+)?$/i.test(base)) return { name: null, version: null };
  const m = /^(.+?)(?:-(\d{3}))?$/.exec(base);
  if (!m) return { name: null, version: null };
  const name = isValidName(m[1]) ? m[1] : (suggestName(m[1]) || null);
  return { name, version: isVersion(m[2]) ? m[2] : null };
}

// ---------------------------------------------------------------------------
// Data objects
// ---------------------------------------------------------------------------

/** Whether an object looks like unifile data (quine / `.unifile.json`). */
export function isUnifileData(obj) {
  return !!obj && typeof obj === 'object' && !Array.isArray(obj)
    && (obj.commits !== undefined || obj.currentContent !== undefined || obj.branches !== undefined);
}

/** A fresh data object for `app` (the historical file shape, one line `main`). */
export function emptyData(app, { title = 'Untitled', name = null, version = null, extra = {} } = {}) {
  return {
    ...(version ? { version } : {}),
    title,
    ...(name ? { apiName: name } : {}),
    dslType: app,
    currentBranch: 'main',
    branches: { main: { name: 'main', head: null } },
    commits: {},
    comments: {},
    commentThreads: {},
    password: null,
    currentContent: '',
    ...extra,
  };
}

/** Normalise loaded data: a detached head is reattached (its text kept), missing fields seeded. */
export function normaliseData(data, app) {
  const d = { ...data };
  if (!d.branches || !Object.keys(d.branches).length) d.branches = { main: { name: 'main', head: null } };
  if (!d.currentBranch || !d.branches[d.currentBranch]) d.currentBranch = Object.keys(d.branches)[0];
  if (d.detachedHead) d.detachedHead = null;
  d.commits ??= {};
  d.commentThreads ??= {};
  if (app && !d.dslType) d.dslType = app;
  return d;
}

/**
 * Whether the data holds nothing of the user's: no history and no text.
 * That is when an instance shows the example of its type.
 */
export function isBlankData(data) {
  if (!data) return true;
  const hasCommits = Object.keys(data.commits ?? {}).length > 0;
  return !hasCommits && !String(data.currentContent ?? '').trim();
}

/**
 * The backup state the history list shows: which version the device holds
 * and whether the instance has moved past it.
 */
export function backupState(data) {
  const latest = latestVersion(data);
  const on = isVersion(data?.backup?.version) ? data.backup.version : null;
  return { latest, onDevice: on, behind: !!latest && cmpVersion(latest, on) > 0 };
}

// ---------------------------------------------------------------------------
// Reading files back in
// ---------------------------------------------------------------------------

/**
 * The data embedded in a quine's HTML (`<script id="unifile-data">`), or
 * null when the text is not a quine with data.
 */
export function extractQuineData(html) {
  const m = /<script[^>]*\bid=["']unifile-data["'][^>]*>([\s\S]*?)<\/script>/i.exec(String(html ?? ''));
  if (!m) return null;
  try {
    const d = JSON.parse(m[1]);
    return isUnifileData(d) ? d : null;
  } catch { return null; }
}

/** JSON for a `<script>` element: `<` escaped so the text can never close the tag. */
export function scriptSafeJson(obj, space = 2) {
  return JSON.stringify(obj, null, space).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * What a picked file is: a quine backup / `.unifile.json` (→ `data`, the
 * whole document with its history) or plain text (`.uni`, `.txt`, `.md`…).
 */
export function describePickedFile(text, fileName) {
  const { name, version } = parseBackupFileName(fileName);
  let data = null;
  const s = String(text ?? '');
  if (/<script[^>]*unifile-data/i.test(s)) data = extractQuineData(s);
  else if (/^\s*\{/.test(s)) { try { const j = JSON.parse(s); if (isUnifileData(j)) data = j; } catch { /* text */ } }
  return { data, text: data ? String(data.currentContent ?? '') : s, name: data?.apiName ?? name, version, fileName };
}

/**
 * The document a picked file restores into THIS instance (named `name`):
 * a backup replaces it whole (history included); plain text becomes the
 * working text on top of the current history (an unsaved change — Save
 * keeps it).  Returns `{ data, replaced }`.
 */
export function restoreFromPicked(current, picked, { app, name } = {}) {
  if (picked.data) {
    const d = normaliseData(picked.data, app);
    if (name) d.apiName = name;
    if (d.dslType && app && d.dslType !== app) {
      throw new Error(`That file is a ${d.dslType} document; this app opens ${app} documents.`);
    }
    return { data: d, replaced: true };
  }
  return { data: { ...current, currentContent: picked.text }, replaced: false };
}
