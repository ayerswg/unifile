/**
 * {notes} — THE WORKSPACE INDEX (pure, `test/notes.test.mjs`).
 *
 * Every note in the library parsed into its outline and cross-referenced the
 * Roam way: which page a `[[reference]]` / `#tag` names, which block a
 * `((uid))` points at (uids are global to the workspace), who references a
 * page (LINKED REFERENCES — the referencing BLOCKS, with their breadcrumbs
 * and children), who writes the title without a reference (UNLINKED
 * REFERENCES), and the graph.
 *
 * Input: the library's records flattened to `{ id, title, apiName, text,
 * updatedAt }` (`note` = a parse the caller cached).  A quine has one note;
 * references to other pages stay unresolved.
 */

import { parseNote, normKey, ancestors } from './parse.js';

export function buildIndex(docs) {
  const pages = new Map();
  const byKey = new Map();          // normalised title / alias / name → page id
  const register = (key, id) => { const k = normKey(key); if (k && !byKey.has(k)) byKey.set(k, id); };

  for (const d of docs) {
    const note = d.note ?? parseNote(d.text ?? '', { title: d.title });
    pages.set(d.id, {
      id: d.id, title: note.title || d.title || d.apiName || 'Untitled', apiName: d.apiName ?? null,
      updatedAt: d.updatedAt ?? 0, text: d.text ?? '', note,
    });
  }
  // Titles first (an alias never shadows a real title), then names, then aliases.
  for (const p of pages.values()) register(p.title, p.id);
  for (const p of pages.values()) if (p.apiName) register(p.apiName, p.id);
  for (const p of pages.values()) for (const a of p.note.aliases) register(a, p.id);

  // Global block ids (first definition wins).
  const blocks = new Map();         // uid → { page, block }
  for (const p of pages.values()) {
    for (const [uid, b] of Object.entries(p.note.blockIds)) if (!blocks.has(uid)) blocks.set(uid, { page: p, block: b });
  }

  // Resolve every reference once.
  const inbound = new Map();        // page id → [{ from: pageId, ref }]
  const blockInbound = new Map();   // uid → [{ from: pageId, ref }]
  for (const p of pages.values()) {
    for (const ref of p.note.refs.pages) {
      ref.pageId = byKey.get(normKey(ref.target)) ?? null;
      if (ref.pageId) (inbound.get(ref.pageId) ?? inbound.set(ref.pageId, []).get(ref.pageId)).push({ from: p.id, ref });
    }
    for (const ref of [...p.note.refs.blockRefs, ...p.note.refs.embeds]) {
      const hit = blocks.get(ref.uid) ?? null;
      ref.pageId = hit?.page.id ?? null;
      if (hit) {
        (blockInbound.get(ref.uid) ?? blockInbound.set(ref.uid, []).get(ref.uid)).push({ from: p.id, ref });
        (inbound.get(hit.page.id) ?? inbound.set(hit.page.id, []).get(hit.page.id)).push({ from: p.id, ref, viaBlock: ref.uid });
      }
    }
  }
  return new Index({ pages, byKey, blocks, inbound, blockInbound });
}

export class Index {
  constructor({ pages, byKey, blocks, inbound, blockInbound }) {
    this.pages = pages; this.byKey = byKey; this.blocks = blocks; this.inbound = inbound; this.blockInbound = blockInbound;
  }

  /** The page a reference names (title / alias / name / tag), or null. */
  resolve(target) {
    const id = this.byKey.get(normKey(target));
    return id ? this.pages.get(id) : null;
  }

  page(id) { return this.pages.get(id) ?? null; }

  /** `{ page, block }` for a uid, or null. */
  block(uid) { return this.blocks.get(uid) ?? null; }

  /** Pages newest first. */
  list() {
    return [...this.pages.values()].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  }

  /** How many blocks reference a uid (Roam's count beside a referenced block). */
  refCount(uid) { return (this.blockInbound.get(uid) ?? []).length; }

  /**
   * LINKED REFERENCES: every block in OTHER pages that references `pageId`
   * (a `[[ref]]`, a `#tag` or a `((uid))` into it), one entry per block,
   * grouped by page, newest page first.
   * @returns {Array<{ page, block, crumbs: Block[], refs }>}
   */
  backlinks(pageId) {
    const seen = new Map();
    const out = [];
    for (const { from, ref } of this.inbound.get(pageId) ?? []) {
      if (from === pageId || !ref.block) continue;
      const key = `${from}:${ref.block.from}`;
      let e = seen.get(key);
      if (!e) {
        const page = this.pages.get(from);
        e = { page, block: ref.block, crumbs: ancestors(ref.block), refs: [] };
        seen.set(key, e); out.push(e);
      }
      e.refs.push(ref);
    }
    return out.sort((a, b) => (b.page.updatedAt - a.page.updatedAt) || (a.block.from - b.block.from));
  }

  /**
   * UNLINKED REFERENCES: blocks in other pages whose text holds this page's
   * title (or an alias) as plain words outside a reference.
   * @returns {Array<{ page, block, matches: Array<{ from, to }> }>}
   */
  unlinkedMentions(pageId) {
    const me = this.pages.get(pageId);
    if (!me) return [];
    const names = [me.title, ...me.note.aliases].map(s => s.trim()).filter(s => s.length >= 2)
      .sort((a, b) => b.length - a.length);
    if (!names.length) return [];
    const res = names.map(n => new RegExp(`(^|[^\\p{L}\\p{N}])(${escapeRe(n)})(?![\\p{L}\\p{N}])`, 'giu'));
    const out = [];
    for (const p of this.pages.values()) {
      if (p.id === pageId) continue;
      const spans = p.note.refs.pages.map(l => [l.from, l.to]);
      const inRef = (pos) => spans.some(([a, b]) => pos >= a && pos < b);
      for (const b of p.note.blocks) {
        if (b.code) continue;
        const matches = [];
        for (const re of res) {
          re.lastIndex = 0;
          for (let m; (m = re.exec(b.content));) {
            const s = b.textFrom + m.index + m[1].length;
            if (inRef(s)) continue;
            matches.push({ from: s, to: s + m[2].length });
          }
        }
        const kept = [];
        for (const r of matches.sort((x, y) => x.from - y.from || (y.to - y.from) - (x.to - x.from))) {
          if (!kept.length || r.from >= kept[kept.length - 1].to) kept.push(r);
        }
        if (kept.length) out.push({ page: p, block: b, crumbs: ancestors(b), matches: kept });
      }
    }
    return out;
  }

  /** Every distinct page reference target with its use count — the `#`/`[[` completion. */
  targetList() {
    const m = new Map();
    for (const p of this.pages.values()) for (const r of p.note.refs.pages) {
      const k = normKey(r.target);
      const e = m.get(k) ?? m.set(k, { target: r.target, key: k, uses: 0, pageId: r.pageId }).get(k);
      e.uses++;
    }
    return [...m.values()].sort((a, b) => (b.uses - a.uses) || a.key.localeCompare(b.key));
  }

  /**
   * The GRAPH: pages as nodes, references as edges (a block reference counts
   * for its page).  A tag is a page.  `missing` adds hollow nodes for targets
   * no page answers to; `center` + `depth` limit to a neighbourhood.
   */
  graph({ missing = true, center = null, depth = Infinity } = {}) {
    const nodes = new Map();
    const edges = [];
    const edgeKeys = new Set();
    const addNode = (id, label, kind, extra = {}) => { if (!nodes.has(id)) nodes.set(id, { id, label, kind, degree: 0, ...extra }); return nodes.get(id); };
    const addEdge = (a, b) => {
      if (a === b) return;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (edgeKeys.has(key)) return;
      edgeKeys.add(key); edges.push({ source: a, target: b, kind: 'link' });
      nodes.get(a).degree++; nodes.get(b).degree++;
    };
    for (const p of this.pages.values()) addNode(p.id, p.title, 'page', { pageId: p.id, updatedAt: p.updatedAt });
    for (const p of this.pages.values()) {
      for (const ref of p.note.refs.pages) {
        if (ref.pageId) addEdge(p.id, ref.pageId);
        else if (missing && ref.target) { const id = 'missing:' + normKey(ref.target); addNode(id, ref.target, 'missing'); addEdge(p.id, id); }
      }
      for (const ref of [...p.note.refs.blockRefs, ...p.note.refs.embeds]) if (ref.pageId) addEdge(p.id, ref.pageId);
    }
    let nodeList = [...nodes.values()], edgeList = edges;
    if (center && nodes.has(center) && Number.isFinite(depth)) {
      const keep = new Set([center]);
      let frontier = [center];
      for (let d = 0; d < depth && frontier.length; d++) {
        const next = [];
        for (const e of edges) {
          if (frontier.includes(e.source) && !keep.has(e.target)) { keep.add(e.target); next.push(e.target); }
          else if (frontier.includes(e.target) && !keep.has(e.source)) { keep.add(e.source); next.push(e.source); }
        }
        frontier = next;
      }
      nodeList = nodeList.filter(n => keep.has(n.id));
      edgeList = edges.filter(e => keep.has(e.source) && keep.has(e.target));
      for (const n of nodeList) n.degree = 0;
      for (const e of edgeList) { nodes.get(e.source).degree++; nodes.get(e.target).degree++; }
    }
    return { nodes: nodeList, edges: edgeList };
  }
}

export function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export { normKey };
