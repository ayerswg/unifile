/**
 * {crystal} — the composer's DOM back to the notes' Markdown.
 *
 * The inverse of core/threads/markdown.js `editorHtml`, tolerant of whatever
 * a contenteditable makes of it (Chrome's divs, Safari's brs, `<b>` from
 * execCommand, a span with `font-weight: bold` from a paste…).  Text is
 * escaped so a literal `*` or `[` the user TYPED stays literal; formatting
 * only comes from elements.  Zero-width spaces (the composer's caret parking
 * after an auto-formatted run) are dropped.
 */

const INLINE = new Set(['#text', 'B', 'STRONG', 'I', 'EM', 'S', 'STRIKE', 'DEL', 'CODE', 'A', 'SPAN', 'FONT', 'U', 'IMG', 'BR', 'SMALL', 'SUB', 'SUP', 'MARK']);

const isInline = (n) => n.nodeType === 3 || INLINE.has(n.nodeName);

/** The Markdown of a composer root. */
export function domToMarkdown(root) {
  const lines = blocks(root);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  while (lines.length && !lines[0].trim()) lines.shift();
  return lines.join('\n');
}

function blocks(parent) {
  const lines = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const md = inlineMd(run);
    run = [];
    if (md.replace(/\n/g, '').trim() || md.includes('\n')) lines.push(...paraLines(md));
  };
  for (const n of parent.childNodes) {
    if (n.nodeType === 8) continue;                          // comments
    if (isInline(n)) { run.push(n); continue; }
    flush();
    switch (n.nodeName) {
      case 'UL': case 'OL': lines.push(...listLines(n)); break;
      case 'BLOCKQUOTE': {
        const inner = blocks(n);
        while (inner.length && !inner[inner.length - 1].trim()) inner.pop();
        lines.push(...inner.map(l => (l ? `> ${l}` : '>')));
        break;
      }
      case 'PRE': lines.push('```', ...preText(n).replace(/\n$/, '').split('\n'), '```'); break;
      case 'HR': lines.push('---'); break;
      default: {                                             // DIV, P, H1…, LI outside a list
        const hasBlock = [...n.childNodes].some(c => !isInline(c) && c.nodeType !== 8);
        if (hasBlock) { lines.push(...blocks(n)); break; }
        const md = inlineMd([...n.childNodes]);
        lines.push(...(md.trim() || md.includes('\n') ? paraLines(md) : ['']));
      }
    }
  }
  flush();
  return lines;
}

/** A paragraph's lines (a trailing `<br>` is the browser's placeholder, not a line). */
function paraLines(md) {
  const ls = md.replace(/\n$/, '').split('\n');
  return ls.map(escapeLineStart);
}

function listLines(list) {
  const out = [];
  const tasks = list.classList?.contains('th-ed-tasks');
  let k = 0;
  for (const li of list.children) {
    if (li.nodeName !== 'LI') {
      if (li.nodeName === 'UL' || li.nodeName === 'OL') out.push(...listLines(li));
      continue;
    }
    const own = [...li.childNodes].filter(c => c.nodeName !== 'UL' && c.nodeName !== 'OL');
    let text = inlineMd(own.flatMap(c => (isInline(c) ? [c] : [...c.childNodes, brNode]))).replace(/\n+$/, '');
    text = text.split('\n').map(s => s.trim()).filter(Boolean).join('\n  ');   // a wrapped item continues indented
    k++;
    const mark = tasks ? `- [${li.dataset.done === 'true' ? 'x' : ' '}]` : list.nodeName === 'OL' ? `${k}.` : '-';
    out.push(text ? `${mark} ${text}` : mark);
    for (const sub of li.children) if (sub.nodeName === 'UL' || sub.nodeName === 'OL') out.push(...listLines(sub));
  }
  return out;
}
const brNode = { nodeType: 1, nodeName: 'BR', childNodes: [] };

function preText(n) {
  let s = '';
  for (const c of n.childNodes) {
    if (c.nodeType === 3) s += c.data;
    else if (c.nodeName === 'BR') s += '\n';
    else if (c.nodeName === 'DIV' || c.nodeName === 'P') s += (s && !s.endsWith('\n') ? '\n' : '') + preText(c) + '\n';
    else s += preText(c);
  }
  return s.replace(/​/g, '');
}

function inlineMd(nodes, ctx = {}) {
  let s = '';
  for (const n of nodes) s += nodeMd(n, ctx);
  return s;
}

function nodeMd(n, ctx) {
  if (n.nodeType === 3) return escapeText(n.data.replace(/​/g, '').replace(/ /g, ' '));
  if (n.nodeType !== 1) return '';
  const kids = () => inlineMd([...n.childNodes], ctx);
  const style = n.getAttribute?.('style') || '';
  switch (n.nodeName) {
    case 'BR': return '\n';
    case 'IMG': {
      const name = n.dataset?.asset;
      return name ? `![${escapeAlt(n.getAttribute('alt') || '')}](${name})` : '';
    }
    case 'B': case 'STRONG': return ctx.b ? kids() : wrap('**', inlineMd([...n.childNodes], { ...ctx, b: true }));
    case 'I': case 'EM': return ctx.i ? kids() : wrap('_', inlineMd([...n.childNodes], { ...ctx, i: true }));
    case 'S': case 'STRIKE': case 'DEL': return ctx.s ? kids() : wrap('~~', inlineMd([...n.childNodes], { ...ctx, s: true }));
    case 'CODE': {
      const t = n.textContent.replace(/​/g, '').replace(/ /g, ' ');
      if (!t.trim()) return t;
      if (t.includes('`')) return escapeText(t);
      return wrapRaw('`', t);
    }
    case 'A': {
      const href = n.getAttribute('href') || '';
      const label = kids();
      if (!href || !label.trim()) return label;
      if (label === escapeText(href)) return href;          // a bare URL stays bare
      return `[${label}](${href.replace(/[()\s]/g, encodeURIComponent)})`;
    }
    case 'SPAN': {
      if (n.dataset?.ref) return n.dataset.ref;               // a note reference chip = its token
      if (n.classList?.contains('th-img-missing') && n.dataset.asset) return `![${escapeAlt(n.dataset.alt || '')}](${n.dataset.asset})`;
      let out = kids();
      if (/font-weight:\s*(bold|[6-9]00)/.test(style) && !ctx.b) out = wrap('**', out);
      if (/font-style:\s*italic/.test(style) && !ctx.i) out = wrap('_', out);
      if (/line-through/.test(style) && !ctx.s) out = wrap('~~', out);
      return out;
    }
    default: return kids();
  }
}

/** `**` around a run — per line, its edge spaces moved outside (`** x**` would not render). */
function wrap(m, inner) {
  return inner.split('\n').map((part) => {
    const p = /^(\s*)([\s\S]*?)(\s*)$/.exec(part);
    return p[2] ? `${p[1]}${m}${p[2]}${m}${p[3]}` : part;
  }).join('\n');
}
const wrapRaw = (m, t) => {
  const mm = /^(\s*)([\s\S]*?)(\s*)$/.exec(t);
  return `${mm[1]}${m}${mm[2]}${m}${mm[3]}`;
};

/** Typed text stays literal: escape what the renderer would read as Markdown. */
export function escapeText(t) {
  return t
    .replace(/[\\`*[\]]/g, (c) => '\\' + c)
    .replace(/~(?=~)|(?<=~)~/g, '\\~')
    .replace(/(^|[^\w\\])_/g, '$1\\_')
    .replace(/_(?!\w)/g, (m, i, s) => (s[i - 1] === '\\' ? m : '\\_'));
}
const escapeAlt = (t) => t.replace(/[\]\\]/g, (c) => '\\' + c);

/** A paragraph line that would read as a list item / quote is escaped at its start. */
function escapeLineStart(line) {
  return line
    .replace(/^(\s*)([-+>])(?=\s|$)/, '$1\\$2')
    .replace(/^(\s*)(\d+)([.)])(?=\s)/, '$1$2\\$3');
}
