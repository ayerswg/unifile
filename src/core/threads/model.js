/**
 * {crystal} — the document model (pure, no DOM; Node-tested in
 * test/threads.test.mjs).
 *
 * A {crystal} document is plain text: any number of THREADS, each a short
 * name, a place on the priority spectrum (0 = red, most important, on the
 * left … 1 = violet on the right), when it was opened and — once complete —
 * when it was done, followed by its timestamped COMMENTS in simple Markdown:
 *
 *   # Roof
 *   spectrum: 0.12
 *   opened: 2026-12-01T10:00:00Z
 *   done: 2026-12-05T14:00:00Z
 *
 *   ## 2026-12-01T10:00:00Z
 *   Called the contractor.
 *   - [ ] get a quote
 *   - [x] photos of the gutter ![](gutter.jpg)
 *
 *   ## 2026-12-02T09:30:00Z
 *   …
 *
 * `# name` opens a thread; `key: value` lines right under it are its settings
 * (unknown keys are kept); `## <ISO time>` opens a comment.  A comment line
 * that starts with `#` is written `\#…` so it can never read as a marker.
 * Images are document ASSETS (data.assets, outside the text — see
 * core/assets.js), referenced by name.
 *
 * The app keeps the parsed model in memory and writes it back with
 * `serialize` after every change — the text is canonical (threads in spectrum
 * order), so a diff of two saves is the edits.  Threads are keyed by their
 * `opened` time and comments by their `at` time (both unique, enforced on
 * creation), because names and positions change.
 */

export const NAME_MAX = 24;
export const HUE_SPAN = 270;          // red (0°) → violet (270°)
export const RETIRE_DAYS = 3;          // a done thread stays on the band 3 full days

const DATE_RE = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?$/;
const KEY_RE = /^([a-z][\w-]*):\s*(.*)$/i;

/** A timestamp string as written into the text (UTC, whole seconds). */
export function isoStamp(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function parseStamp(s) {
  const t = String(s ?? '').trim();
  if (!DATE_RE.test(t)) return null;
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : ms;
}

const clamp01 = (n) => Math.min(1, Math.max(0, n));
const round3 = (n) => Math.round(n * 1000) / 1000;

/** @returns {{ preamble: string, threads: Thread[] }} */
export function parse(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  // A leading front matter block is not ours (the title lives on the data object).
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, k) => k > 0 && l.trim() === '---');
    if (end > 0) i = end + 1;
  }
  const pre = [];
  const threads = [];
  let thread = null;
  let comment = null;
  let inHeader = false;
  let fence = false;

  const closeComment = () => {
    if (!comment) return;
    while (comment.lines.length && !comment.lines[comment.lines.length - 1].trim()) comment.lines.pop();
    while (comment.lines.length && !comment.lines[0].trim()) comment.lines.shift();
    comment.body = comment.lines.join('\n');
    delete comment.lines;
    thread.comments.push(comment);
    comment = null;
  };

  for (; i < lines.length; i++) {
    const line = lines[i];
    if (!fence) {
      const h1 = /^# (.*)$/.exec(line);
      if (h1) {
        closeComment();
        thread = newThread(h1[1].trim());
        threads.push(thread);
        inHeader = true;
        continue;
      }
      const h2 = thread && /^## (.*)$/.exec(line);
      if (h2) {
        const at = parseStamp(h2[1]);
        if (at != null) {
          closeComment();
          inHeader = false;
          comment = { at, lines: [] };
          continue;
        }
      }
    }
    if (!thread) { pre.push(line); continue; }
    if (inHeader) {
      if (!line.trim()) { inHeader = false; continue; }
      const kv = KEY_RE.exec(line);
      if (kv) { setKey(thread, kv[1].toLowerCase(), kv[2].trim()); continue; }
      inHeader = false;
    }
    if (!comment) {
      // Text after a thread's settings but before any comment: keep it as a
      // comment without its own time (it inherits the thread's opening).
      if (!line.trim()) continue;
      comment = { at: thread.opened, lines: [] };
    }
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    comment.lines.push(!fence && /^\\#/.test(line) ? line.slice(1) : line);
  }
  closeComment();
  for (const t of threads) if (t.opened == null) t.opened = t.comments[0]?.at ?? 0;
  return { preamble: pre.join('\n').trim(), threads: uniquify(threads) };
}

function newThread(name) {
  return { name: name || 'Untitled', spectrum: 0.5, opened: null, done: null, extra: [], comments: [] };
}

function setKey(t, key, value) {
  if (key === 'spectrum') {
    const n = parseFloat(value);
    t.spectrum = Number.isFinite(n) ? clamp01(n) : 0.5;
  } else if (key === 'opened') {
    t.opened = parseStamp(value);
  } else if (key === 'done') {
    t.done = parseStamp(value);
  } else {
    t.extra.push([key, value]);
  }
}

/** Two threads opened in the same second can't share a key — nudge the later one. */
function uniquify(threads) {
  const seen = new Set();
  for (const t of threads) {
    while (seen.has(t.opened)) t.opened += 1000;
    seen.add(t.opened);
    const at = new Set();
    for (const c of t.comments) {
      while (at.has(c.at)) c.at += 1000;
      at.add(c.at);
    }
  }
  return threads;
}

/** The canonical text: threads in spectrum order, comments in time order. */
export function serialize(model) {
  const out = [];
  if (model.preamble) out.push(model.preamble, '');
  for (const t of sortThreads(model.threads)) {
    out.push(`# ${oneLine(t.name)}`);
    out.push(`spectrum: ${round3(t.spectrum)}`);
    out.push(`opened: ${isoStamp(t.opened)}`);
    if (t.done != null) out.push(`done: ${isoStamp(t.done)}`);
    for (const [k, v] of t.extra) out.push(`${k}: ${v}`);
    out.push('');
    for (const c of [...t.comments].sort((a, b) => a.at - b.at)) {
      out.push(`## ${isoStamp(c.at)}`);
      out.push(escapeBody(c.body));
      out.push('');
    }
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.join('\n') + '\n';
}

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim() || 'Untitled';

function escapeBody(body) {
  let fence = false;
  return String(body ?? '').split('\n').map((l) => {
    if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return l; }
    return !fence && /^\\?#/.test(l) ? '\\' + l : l;
  }).join('\n').trim();
}

export function sortThreads(threads) {
  return [...threads].sort((a, b) => a.spectrum - b.spectrum || a.opened - b.opened);
}

// ── The spectrum ────────────────────────────────────────────────────────────

/** Hue (degrees) of a spectrum position: red on the left, violet on the right. */
export function hueAt(p) { return Math.round(clamp01(p) * HUE_SPAN); }

/**
 * A thread's colour for a theme.  Lightness bends with the hue so yellow and
 * green stay readable on white (they are far brighter than blue at the same L).
 */
export function colorAt(p, dark = false) {
  const h = hueAt(p);
  const bright = Math.exp(-(((h - 75) / 45) ** 2));   // 1 around yellow-green
  const l = dark ? 64 - bright * 6 : 46 - bright * 14;
  return `hsl(${h} ${dark ? 80 : 78}% ${l.toFixed(1)}%)`;
}

/** The band's CSS gradient. */
export function spectrumGradient(dark = false) {
  const stops = [];
  for (let k = 0; k <= 9; k++) stops.push(`${colorAt(k / 9, dark)} ${(k / 9 * 100).toFixed(1)}%`);
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/** Where a new thread goes when none is asked for: the middle of the widest gap. */
export function openSpot(threads) {
  const ps = threads.map(t => t.spectrum).sort((a, b) => a - b);
  if (!ps.length) return 0.5;
  const pts = [0, ...ps, 1];
  let best = { gap: -1, at: 0.5 };
  for (let k = 0; k + 1 < pts.length; k++) {
    const gap = pts[k + 1] - pts[k];
    if (gap > best.gap) best = { gap, at: (pts[k] + pts[k + 1]) / 2 };
  }
  return round3(best.at);
}

// ── Completion ──────────────────────────────────────────────────────────────

/**
 * When a done thread leaves the band: local midnight after three FULL days
 * following the day it was completed (done Monday 14:00 → Tue, Wed, Thu stay
 * → gone Friday 00:00).
 */
export function retiresAt(doneMs) {
  const d = new Date(doneMs);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1 + RETIRE_DAYS).getTime();
}

export function isRetired(t, now = Date.now()) {
  return t.done != null && now >= retiresAt(t.done);
}

/** The threads the band shows (open, or done within their three days). */
export function onBand(threads, now = Date.now()) {
  return sortThreads(threads.filter(t => !isRetired(t, now)));
}

// ── Mutations (all in place on the model) ───────────────────────────────────

export function findThread(model, key) {
  return model.threads.find(t => t.opened === key) ?? null;
}

export function addThread(model, { name, spectrum, now = Date.now() }) {
  let opened = Math.floor(now / 1000) * 1000;
  while (model.threads.some(t => t.opened === opened)) opened += 1000;
  const t = newThread(oneLine(name).slice(0, NAME_MAX));
  t.spectrum = round3(clamp01(spectrum ?? openSpot(model.threads)));
  t.opened = opened;
  model.threads.push(t);
  return t;
}

export function addComment(thread, body, now = Date.now()) {
  let at = Math.floor(now / 1000) * 1000;
  const last = thread.comments.reduce((m, c) => Math.max(m, c.at), -Infinity);
  if (at <= last) at = last + 1000;
  const c = { at, body: String(body ?? '').trim() };
  thread.comments.push(c);
  return c;
}

// ── Tasks ───────────────────────────────────────────────────────────────────

const TASK_RE = /^(\s*(?:[-*+]\s+|\d+[.)]\s+)?)\[([ xX])\](\s+|$)(.*)$/;

/** The `[ ]` / `[x]` tasks of a comment body, in order (code fences skipped). */
export function tasksOf(body) {
  const tasks = [];
  let fence = false;
  String(body ?? '').split('\n').forEach((line, lineNo) => {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
    if (fence) return;
    const m = TASK_RE.exec(line);
    if (m) tasks.push({ nth: tasks.length, line: lineNo, done: m[2] !== ' ', text: m[4].trim() });
  });
  return tasks;
}

/** The body with its `nth` task flipped (or set to `done`). */
export function toggleTask(body, nth, done) {
  let k = -1;
  let fence = false;
  return String(body ?? '').split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; return line; }
    if (fence) return line;
    const m = TASK_RE.exec(line);
    if (!m || ++k !== nth) return line;
    const next = done ?? (m[2] === ' ');
    return `${m[1]}[${next ? 'x' : ' '}]${m[3]}${m[4]}`;
  }).join('\n');
}

/** Every task of a thread with the comment it lives in. */
export function threadTasks(thread) {
  const out = [];
  for (const c of [...thread.comments].sort((a, b) => a.at - b.at)) {
    for (const t of tasksOf(c.body)) out.push({ ...t, at: c.at });
  }
  return out;
}

export function taskCounts(thread) {
  const all = threadTasks(thread);
  return { open: all.filter(t => !t.done).length, total: all.length };
}

// ── Note references (a link to one note, Slack's "Copy link") ───────────────

/**
 * A note is addressed by its crystal's `opened` time and its own `at` time
 * (notes are unique per crystal only).  In the text a reference is ONE token,
 * `crystal:20261201T100000Z/20261202T093000Z` — compact stamps, nothing the
 * Markdown reads — so a note can quote another and the text stays plain.  The
 * copied link is the app's own URL with the token as its hash (it opens the
 * app on that note from anywhere on the device); a paste of either turns into
 * the token.
 */
const COMPACT = '\\d{8}T\\d{6}Z';
export const REF_SOURCE = `crystal:(${COMPACT})\\/(${COMPACT})`;
/** A token in running text (not glued to a word, a path or a URL's `#`). */
export const refRe = () => new RegExp(`(?<![\\w/#.-])${REF_SOURCE}(?![\\w/])`, 'g');

export const compactStamp = (ms) => isoStamp(ms).replace(/[-:]/g, '');

export function parseCompact(s) {
  const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(String(s ?? ''));
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return Number.isNaN(ms) ? null : ms;
}

/** The token for a note of a crystal. */
export function noteRef(thread, comment) {
  return `crystal:${compactStamp(thread.opened)}/${compactStamp(comment.at)}`;
}

/** `{ thread, at, token }` of a token's two stamps (null when malformed). */
export function parseNoteRef(token) {
  const m = new RegExp(`^${REF_SOURCE}$`).exec(String(token ?? '').trim());
  if (!m) return null;
  const thread = parseCompact(m[1]), at = parseCompact(m[2]);
  return thread == null || at == null ? null : { thread, at, token: m[0] };
}

/**
 * The token a PASTE (or an opened URL's hash) carries: the bare token, or any
 * URL / hash ending in `#crystal:…` — whatever the origin, so a link copied on
 * dev.unifile.app still lands.  Null for anything else.
 */
export function refFromText(text) {
  const t = String(text ?? '').trim();
  if (!t || /\s/.test(t)) return null;
  const m = new RegExp(`(?:^|#)(${REF_SOURCE})$`).exec(t);
  return m ? parseNoteRef(m[1])?.token ?? null : null;
}

/** `{ thread, comment }` a reference points at (either may be null). */
export function findNote(model, ref) {
  const r = typeof ref === 'string' ? parseNoteRef(ref) : ref;
  if (!r) return { thread: null, comment: null };
  const thread = findThread(model, r.thread);
  return { thread, comment: thread?.comments.find(c => c.at === r.at) ?? null };
}
