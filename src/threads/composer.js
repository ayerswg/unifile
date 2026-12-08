/**
 * {threads} — the note composer: a formatted message box the way Slack's
 * works, so nobody types Markdown by hand.
 *
 * A contenteditable (`.th-ed`) + a toolbar row (`.th-tools`): image · Aa ·
 * bold italic strike · link · bullets numbers tasks · quote · code · code
 * block … send.  What it holds is stored as the notes' small Markdown
 * (`value` = rich-md.js `domToMarkdown`; setting it = core `editorHtml`), so
 * the text file stays plain and readable.
 *
 * Keys (Slack's): Enter sends on a desktop, Shift+Enter is a new line (a new
 * item in a list; an empty item leaves the list); on a touch keyboard Enter is
 * a new line and the arrow button sends.  Ctrl/⌘+Enter always sends, Esc
 * cancels an edit, ↑ in an empty box edits your last note.  Mod+B / I /
 * Shift+X (strike) / Shift+U (link) / Shift+7 / Shift+8 / Shift+9 (quote) /
 * Shift+C (code) / Alt+Shift+C (code block).
 *
 * Typing Markdown still works and turns into formatting as you type:
 * `*bold*` `_italic_` `~strike~` `` `code` `` (closing mark), and at a line
 * start `- ` / `1. ` / `[] ` / `> ` / ```` ``` ````.
 */

import { editorHtml, asUrl, esc } from '../core/threads/markdown.js';
import { domToMarkdown } from './rich-md.js';

const I = {
  image: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/></svg>',
  aa: '<span class="th-aa">Aa</span>',
  bold: '<b class="th-g">B</b>',
  italic: '<i class="th-g th-gi">I</i>',
  strike: '<s class="th-g">S</s>',
  link: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
  ul: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/></svg>',
  ol: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 6h10M10 12h10M10 18h10"/><path d="M4 4.5h1.5v4M3.5 8.5h3M3.5 14a1.5 1.5 0 0 1 3 .3c0 1-3 2-3 3.2h3" stroke-width="1.5"/></svg>',
  task: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4" width="7" height="7" rx="1.5"/><path d="M5 7.6l1.4 1.4 2.6-2.8"/><rect x="3.5" y="14" width="7" height="7" rx="1.5"/><path d="M14 7.5h7M14 17.5h7"/></svg>',
  quote: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5v14M10 8h10M10 12h10M10 16h6"/></svg>',
  code: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5"/></svg>',
  pre: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9.5 9.5L7 12l2.5 2.5M14.5 9.5L17 12l-2.5 2.5"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
};

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const FORMATS = [
  { id: 'bold', title: `Bold (${MOD}B)` },
  { id: 'italic', title: `Italic (${MOD}I)` },
  { id: 'strike', title: `Strikethrough (${MOD}Shift+X)` },
  { id: 'link', title: `Link (${MOD}Shift+U)` },
  { sep: true },
  { id: 'ul', title: `Bulleted list (${MOD}Shift+8)` },
  { id: 'ol', title: `Numbered list (${MOD}Shift+7)` },
  { id: 'task', title: 'Task list — [ ]' },
  { sep: true },
  { id: 'quote', title: `Quote (${MOD}Shift+9)` },
  { id: 'code', title: `Code (${MOD}Shift+C)` },
  { id: 'pre', title: `Code block (${MOD}Alt+Shift+C)` },
];

const coarse = () => matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
const FMT_KEY = 'uf_thr_format_bar';

export class Composer {
  /**
   * @param {HTMLElement} host  — filled with the box
   * @param {object} o
   *   placeholder, sendLabel, compact (edit-in-place: Cancel/Save instead of the arrow),
   *   imageSrc(name), onImages(files) → [{name, src}], onInput(), onSubmit(), onCancel(), onEditLast()
   */
  constructor(host, o = {}) {
    this.o = o;
    this.host = host;
    host.classList.add('th-box');
    const showFmt = o.compact ? true : (localStorage.getItem(FMT_KEY) ?? (coarse() ? '0' : '1')) === '1';
    host.innerHTML = `
      <div class="th-ed" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="true"
        autocapitalize="sentences" enterkeyhint="${coarse() ? 'enter' : 'send'}" data-placeholder="${esc(o.placeholder || '')}"></div>
      <div class="th-tools${showFmt ? ' fmt-on' : ''}">
        ${o.compact ? '' : `<button type="button" data-t="image" class="th-tb" title="Add an image" aria-label="Add an image">${I.image}</button>
        <button type="button" data-t="aa" class="th-tb th-tb-aa" title="Formatting" aria-label="Show formatting">${I.aa}</button>`}
        <div class="th-fmt">${FORMATS.map(f => f.sep ? '<span class="th-tsep"></span>'
          : `<button type="button" data-t="${f.id}" class="th-tb" title="${f.title}" aria-label="${f.title}">${I[f.id]}</button>`).join('')}</div>
        <span class="th-tgap"></span>
        ${o.compact
          ? '<button type="button" data-t="cancel" class="th-tx">Cancel</button><button type="button" data-t="send" class="th-tx th-tx-go">Save</button>'
          : `<button type="button" data-t="send" class="th-send" title="${coarse() ? 'Send' : 'Send (Enter)'}" aria-label="Send">${I.send}</button>`}
      </div>
      ${o.compact ? '' : '<input type="file" accept="image/*" multiple hidden>'}`;
    this.ed = host.querySelector('.th-ed');
    this.tools = host.querySelector('.th-tools');
    this._bind();
    this._refreshEmpty();
  }

  // ── value ────────────────────────────────────────────────────────────────

  get value() { return domToMarkdown(this.ed); }

  set value(md) {
    this.ed.innerHTML = md ? editorHtml(md, { imageSrc: this.o.imageSrc }) : '';
    this._refreshEmpty();
  }

  get isEmpty() { return !this.ed.textContent.replace(/[\s​]/g, '') && !this.ed.querySelector('img,[data-asset]'); }

  setPlaceholder(p) { this.ed.dataset.placeholder = p; }

  focus({ end = true } = {}) {
    this.ed.focus({ preventScroll: true });
    if (end) {
      const r = document.createRange();
      r.selectNodeContents(this.ed);
      r.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    }
  }

  clear() { this.ed.innerHTML = ''; this._refreshEmpty(); this._state(); }

  // ── wiring ───────────────────────────────────────────────────────────────

  _bind() {
    const ed = this.ed;
    try { document.execCommand('defaultParagraphSeparator', false, 'div'); } catch { /* old engine */ }
    this.tools.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });  // keep focus + keyboard
    this.tools.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    this.tools.addEventListener('click', (e) => {
      const t = e.target.closest('[data-t]')?.dataset.t;
      if (!t) return;
      if (t === 'send') { this.o.onSubmit?.(); return; }
      if (t === 'cancel') { this.o.onCancel?.(); return; }
      if (t === 'image') { this.host.querySelector('input[type=file]').click(); return; }
      if (t === 'aa') {
        const on = this.tools.classList.toggle('fmt-on');
        localStorage.setItem(FMT_KEY, on ? '1' : '0');
        return;
      }
      if (document.activeElement !== ed) this.focus();
      this.format(t);
    });
    this.host.querySelector('input[type=file]')?.addEventListener('change', async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      if (files.length) { this.focus(); await this._images(files); }
    });

    ed.addEventListener('keydown', (e) => this._keydown(e));
    ed.addEventListener('input', (e) => this._input(e));
    ed.addEventListener('paste', (e) => this._paste(e));
    ed.addEventListener('drop', (e) => {
      const files = [...(e.dataTransfer?.files || [])].filter(f => /^image\//.test(f.type));
      if (!files.length) return;
      e.preventDefault();
      const pos = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      if (pos) { const s = getSelection(); s.removeAllRanges(); s.addRange(pos); }
      this._images(files);
    });
    // A task box in the editor ticks like the real one (the box is the li's left gutter).
    ed.addEventListener('click', (e) => {
      const li = e.target.closest('.th-ed-tasks > li');
      if (!li || e.target !== li) return;
      const x = e.clientX - li.getBoundingClientRect().left;
      if (x > 26) return;
      li.dataset.done = String(li.dataset.done !== 'true');
      this._changed();
    });
    ed.addEventListener('focus', () => this.host.classList.add('focused'));
    ed.addEventListener('blur', () => this.host.classList.remove('focused'));
    document.addEventListener('selectionchange', () => { if (document.activeElement === ed) this._state(); });
  }

  _changed() {
    this._refreshEmpty();
    this._state();
    this.o.onInput?.();
  }

  _refreshEmpty() {
    const empty = this.isEmpty && !this.ed.querySelector('li,pre,blockquote');
    this.ed.classList.toggle('is-empty', empty);
  }

  // ── keys ─────────────────────────────────────────────────────────────────

  _keydown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.toLowerCase();
    if (e.key === 'Enter') {
      if (mod) { e.preventDefault(); this.o.onSubmit?.(); return; }
      const inPre = !!this._closest('pre');
      if (!e.shiftKey && !coarse()) { e.preventDefault(); this.o.onSubmit?.(); return; }
      if (inPre) {
        e.preventDefault();
        // An empty last line in a code block + Enter leaves it (like a list).
        const pre = this._closest('pre');
        if (/\n$/.test(pre.textContent) && this._caretAtEnd(pre)) {
          pre.textContent = pre.textContent.replace(/\n$/, '');
          const div = document.createElement('div');
          div.innerHTML = '<br>';
          pre.after(div);
          this._caretIn(div);
          this._changed();
          return;
        }
        document.execCommand('insertText', false, '\n');
        return;
      }
      if (e.shiftKey) { e.preventDefault(); document.execCommand('insertParagraph'); this._fixTasks(); this._changed(); }
      return;
    }
    if (e.key === 'Escape' && this.o.onCancel) { e.preventDefault(); this.o.onCancel(); return; }
    if (e.key === 'ArrowUp' && !mod && !e.shiftKey && this.isEmpty && this.o.onEditLast) {
      if (this.o.onEditLast()) e.preventDefault();
      return;
    }
    if (e.key === 'Tab' && this._closest('li')) {
      e.preventDefault();      // nesting is not stored; keep focus in the box
      return;
    }
    if (!mod) return;
    const map = !e.shiftKey && !e.altKey ? { b: 'bold', i: 'italic' }
      : e.shiftKey && e.altKey ? { c: 'pre' }
      : { x: 'strike', u: 'link', c: 'code', '7': 'ol', '&': 'ol', '8': 'ul', '*': 'ul', '9': 'quote', '(': 'quote' };
    const id = map[k] ?? (e.shiftKey && !e.altKey ? { Digit7: 'ol', Digit8: 'ul', Digit9: 'quote' }[e.code] : null);
    if (id) { e.preventDefault(); this.format(id); }
  }

  // ── formatting ───────────────────────────────────────────────────────────

  format(id) {
    const cmd = (c, v) => document.execCommand(c, false, v);
    switch (id) {
      case 'bold': cmd('bold'); break;
      case 'italic': cmd('italic'); break;
      case 'strike': cmd('strikeThrough'); break;
      case 'ul': case 'ol': case 'task': this._list(id); break;
      case 'quote': cmd('formatBlock', this._closest('blockquote') ? 'div' : 'blockquote'); break;
      case 'pre': cmd('formatBlock', this._closest('pre') ? 'div' : 'pre'); break;
      case 'code': this._toggleCode(); break;
      case 'link': this._link(); break;
    }
    this._changed();
  }

  /**
   * Lists by hand: execCommand's insert*List merges the new list into an
   * adjacent one (bullets typed under a task list became tasks).  In a list
   * of the same kind the button takes the lines out of it; of another kind
   * it converts that list.
   */
  _list(kind) {
    const tag = kind === 'ol' ? 'OL' : 'UL';
    const tasks = kind === 'task';
    const cur = this._closest('ul, ol');
    if (cur) {
      const curKind = cur.nodeName === 'OL' ? 'ol' : cur.classList.contains('th-ed-tasks') ? 'task' : 'ul';
      if (curKind === kind) { document.execCommand(tag === 'OL' ? 'insertOrderedList' : 'insertUnorderedList'); return; }
      const sel = this._saveSel();
      let list = cur;
      if (cur.nodeName !== tag) {
        list = document.createElement(tag);
        list.append(...cur.childNodes);
        cur.replaceWith(list);
      }
      list.classList.toggle('th-ed-tasks', tasks);
      for (const li of list.children) { if (tasks) li.dataset.done ??= 'false'; else delete li.dataset.done; }
      this._restoreSel(sel);
      return;
    }
    const block = this._block();
    if (!block) return;
    const sel = this._saveSel();
    const list = document.createElement(tag);
    if (tasks) list.className = 'th-ed-tasks';
    const li = document.createElement('li');
    if (tasks) li.dataset.done = 'false';
    li.append(...block.childNodes);
    if (!li.firstChild) li.innerHTML = '<br>';
    list.append(li);
    block.replaceWith(list);
    if (!this._restoreSel(sel)) this._caretIn(li);
  }

  /** The caret's line as a direct block child of the box (a bare run of text is wrapped in a div first). */
  _block() {
    const s = getSelection();
    let n = s.anchorNode;
    if (!n || !this.ed.contains(n)) return null;
    if (n === this.ed) {
      n = this.ed.childNodes[s.anchorOffset] ?? this.ed.lastChild;
      if (!n) { const d = document.createElement('div'); d.innerHTML = '<br>'; this.ed.append(d); this._caretIn(d); return d; }
    }
    while (n.parentNode !== this.ed) n = n.parentNode;
    if (n.nodeType === 1 && /^(DIV|P)$/.test(n.nodeName)) return n;
    // a run of inline nodes directly in the box: from the previous <br>/block to the next
    const isStop = (x) => !x || (x.nodeType === 1 && (x.nodeName === 'BR' || !/^(B|STRONG|I|EM|S|STRIKE|DEL|CODE|A|SPAN|FONT|U|IMG)$/.test(x.nodeName)));
    let first = n, last = n;
    if (!isStop(n)) {
      while (!isStop(first.previousSibling)) first = first.previousSibling;
      while (!isStop(last.nextSibling)) last = last.nextSibling;
    }
    const div = document.createElement('div');
    const sel = this._saveSel();
    first.before(div);
    let x = first;
    for (;;) { const next = x.nextSibling; div.append(x); if (x === last) break; x = next; }
    if (last.nextSibling?.nodeName === 'BR') last.nextSibling.remove();
    if (div.lastChild?.nodeName === 'BR' && div.childNodes.length > 1) div.lastChild.remove();
    this._restoreSel(sel);
    return div;
  }

  _saveSel() {
    const s = getSelection();
    return s.rangeCount ? { n: s.anchorNode, o: s.anchorOffset, fn: s.focusNode, fo: s.focusOffset } : null;
  }

  _restoreSel(sel) {
    if (!sel || !sel.n?.isConnected || !this.ed.contains(sel.n)) return false;
    try {
      const s = getSelection();
      s.setBaseAndExtent(sel.n, sel.o, sel.fn?.isConnected ? sel.fn : sel.n, sel.fn?.isConnected ? sel.fo : sel.o);
      return true;
    } catch { return false; }
  }

  _toggleCode() {
    const code = this._closest('code');
    if (code) {
      code.replaceWith(...code.childNodes);
      return;
    }
    const sel = getSelection();
    const text = sel.toString();
    if (text && !text.includes('\n')) document.execCommand('insertHTML', false, `<code>${esc(text)}</code>​`);
    else if (!text) {
      document.execCommand('insertHTML', false, '<code>​</code>');
      const c = this._closest('code') || this.ed.querySelectorAll('code')[this.ed.querySelectorAll('code').length - 1];
      if (c) this._caretIn(c);
    }
  }

  _link() {
    const sel = getSelection();
    const a = this._closest('a');
    const text = sel.toString();
    const raw = window.prompt(text ? `Link “${text.slice(0, 40)}” to:` : 'Link to:', a?.getAttribute('href') || 'https://');
    if (raw == null) return;
    const url = raw.trim() ? asUrl(raw.trim()) : null;
    if (raw.trim() && !url) { alert('That doesn’t look like a web address.'); return; }
    if (a && !text) {
      if (url) a.setAttribute('href', url); else a.replaceWith(...a.childNodes);
      return;
    }
    if (!url) { document.execCommand('unlink'); return; }
    if (text) document.execCommand('createLink', false, url);
    else document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a>​`);
  }

  /** Which buttons light up for the caret. */
  _state() {
    const on = (id, v) => this.tools.querySelector(`[data-t="${id}"]`)?.classList.toggle('on', !!v);
    const q = (c) => { try { return document.queryCommandState(c); } catch { return false; } };
    const ul = this._closest('ul');
    on('bold', q('bold'));
    on('italic', q('italic'));
    on('strike', q('strikeThrough'));
    on('link', this._closest('a'));
    on('ul', ul && !ul.classList.contains('th-ed-tasks'));
    on('task', ul?.classList.contains('th-ed-tasks'));
    on('ol', this._closest('ol'));
    on('quote', this._closest('blockquote'));
    on('code', this._closest('code'));
    on('pre', this._closest('pre'));
  }

  // ── typing Markdown turns into formatting ────────────────────────────────

  _input(e) {
    if (e.inputType === 'insertText' && e.data) {
      if (e.data === ' ') this._blockShortcut();
      else if (/^[*_~`]$/.test(e.data)) this._inlineShortcut();
    }
    if (e.inputType === 'insertParagraph') this._fixTasks();
    // Chrome leaves `<br>` in an emptied box (or a stray empty <b>): reset so the placeholder shows.
    if (this.ed.innerHTML === '<br>' || this.ed.innerHTML === '<div><br></div>') this.ed.innerHTML = '';
    this._changed();
  }

  /** New tasks start open (the browser copies `data-done` from the item it split). */
  _fixTasks() {
    for (const li of this.ed.querySelectorAll('.th-ed-tasks > li')) {
      if (!li.textContent.replace(/​/g, '').trim() && !li.querySelector('img')) li.dataset.done = 'false';
      li.dataset.done ??= 'false';
    }
  }

  /** The text from the start of the caret's line to the caret (null when not plain). */
  _lineBefore() {
    const sel = getSelection();
    if (!sel.isCollapsed || !sel.rangeCount) return null;
    const node = sel.anchorNode;
    if (node?.nodeType !== 3) return null;
    // The line = this text node, when it is the first thing in its block.
    const block = node.parentNode;
    if (block !== this.ed && !/^(DIV|P|LI|BLOCKQUOTE)$/.test(block.nodeName)) return null;
    let prev = node.previousSibling;
    while (prev && prev.nodeType === 3 && !prev.data) prev = prev.previousSibling;
    if (prev && prev.nodeName !== 'BR') return null;
    return { node, block, text: node.data.slice(0, sel.anchorOffset).replace(/ /g, ' ') };
  }

  _blockShortcut() {
    const at = this._lineBefore();
    if (!at) return;
    const m = /^(-|\*|•|\d+[.)]|\[\s?\]|\[[xX]\]|>) $/.exec(at.text);
    if (!m) return;
    const inList = this._closest('li');
    const inQuote = this._closest('blockquote');
    const tok = m[1];
    if ((inList && tok !== '>') || (inQuote && tok === '>')) return;
    // drop the typed marker, then apply the block
    const r = document.createRange();
    r.setStart(at.node, 0);
    r.setEnd(at.node, at.text.length);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    document.execCommand('delete');
    if (tok === '>') this.format('quote');
    else if (/^\d/.test(tok)) this.format('ol');
    else if (tok.startsWith('[')) {
      this.format('task');
      if (/x/i.test(tok)) { const li = this._closest('li'); if (li) li.dataset.done = 'true'; }
    } else this.format('ul');
  }

  _inlineShortcut() {
    const sel = getSelection();
    const node = sel.anchorNode;
    if (!sel.isCollapsed || node?.nodeType !== 3 || this._closest('code') || this._closest('pre')) return;
    const before = node.data.slice(0, sel.anchorOffset);
    // ``` at a line start = a code block
    if (/^```$/.test(before) && this._lineBefore()?.text === '```') {
      const r = document.createRange();
      r.setStart(node, 0); r.setEnd(node, 3);
      sel.removeAllRanges(); sel.addRange(r);
      document.execCommand('delete');
      this.format('pre');
      return;
    }
    const m = /(^|[\s( ​])(\*\*|\*|__|_|~~|~|`)([^*_~`\s ](?:[^*_~`]*[^*_~`\s ])?)\2$/.exec(before);
    if (!m) return;
    const tag = { '**': 'b', '*': 'b', '__': 'b', '_': 'i', '~~': 's', '~': 's', '`': 'code' }[m[2]];
    const start = m.index + m[1].length;
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, sel.anchorOffset);
    sel.removeAllRanges();
    sel.addRange(r);
    document.execCommand('insertHTML', false, `<${tag}>${esc(m[3])}</${tag}>​`);
  }

  // ── paste ────────────────────────────────────────────────────────────────

  async _paste(e) {
    const cd = e.clipboardData;
    if (!cd) return;
    const files = [...(cd.files || [])].filter(f => /^image\//.test(f.type));
    if (files.length) { e.preventDefault(); await this._images(files); return; }
    const text = cd.getData('text/plain');
    const sel = getSelection();
    const url = asUrl(text);
    if (url && !sel.isCollapsed && sel.toString().trim()) {
      e.preventDefault();
      document.execCommand('createLink', false, url);
      this._changed();
      return;
    }
    // Everything else arrives as plain text (no foreign styles in a note).
    e.preventDefault();
    if (this._closest('pre')) document.execCommand('insertText', false, text);
    else if (/\n/.test(text)) {
      const html = text.split(/\r?\n/).map(l => `<div>${esc(l) || '<br>'}</div>`).join('');
      document.execCommand('insertHTML', false, html);
    } else document.execCommand('insertText', false, text);
    this._changed();
  }

  async _images(files) {
    const imgs = (await this.o.onImages?.(files)) || [];
    if (!imgs.length) return;
    const html = imgs.map(i => `<img class="th-img" src="${esc(i.src)}" alt="" data-asset="${esc(i.name)}">`).join('');
    this.ed.focus();
    document.execCommand('insertHTML', false, `${html}<br>`);
    this._changed();
  }

  // ── caret helpers ─────────────────────────────────────────────────────────

  _closest(sel) {
    const s = getSelection();
    let n = s.anchorNode;
    if (!n || !this.ed.contains(n)) return null;
    if (n.nodeType === 3) n = n.parentNode;
    const el = n.closest?.(sel);
    return el && this.ed.contains(el) && el !== this.ed ? el : null;
  }

  _caretIn(el, end = true) {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(!end ? true : false);
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }

  _caretAtEnd(el) {
    const s = getSelection();
    if (!s.rangeCount) return false;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.setStart(s.anchorNode, s.anchorOffset);
    return !r.toString().replace(/\n$/, '').length;
  }
}
