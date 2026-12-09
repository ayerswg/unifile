/**
 * {crystal} — the note composer: a formatted message box the way Slack's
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
const EMPTY = '<div><br></div>';
const BLOCKISH = /^(DIV|P|LI|BLOCKQUOTE|PRE|UL|OL)$/;
const INLINE_RE = /^(B|STRONG|I|EM|S|STRIKE|DEL|CODE|A|SPAN|FONT|U|IMG|SMALL|SUB|SUP|MARK)$/;
const isInlineNode = (x) => x.nodeType === 3 || (x.nodeType === 1 && INLINE_RE.test(x.nodeName));
const hasContent = (el) => !!(el.textContent.replace(/[\s\u200b]/g, '') || el.querySelector('img'));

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
    this.ed.innerHTML = (md && editorHtml(md, { imageSrc: this.o.imageSrc, renderRef: this.o.refChip })) || EMPTY;
    this._refreshEmpty();
  }

  get isEmpty() { return !this.ed.textContent.replace(/[\s​]/g, '') && !this.ed.querySelector('img,[data-asset]'); }

  setPlaceholder(p) { this.ed.dataset.placeholder = p; }

  focus({ end = true } = {}) {
    this.ed.focus({ preventScroll: true });
    this._seed();
    if (end) this._caretEnd();
  }

  clear() {
    this.ed.innerHTML = EMPTY;
    if (document.activeElement === this.ed) this._caretIn(this.ed.firstChild, false);
    this._refreshEmpty();
    this._state();
  }

  /** An empty box still holds one line `<div>`: a first line typed as a bare text node in the box
   *  is what made a later line's `- ` turn the FIRST line into the list (Safari). */
  _seed() {
    if (this.ed.firstChild && this.ed.innerHTML !== '<br>') return false;
    this.ed.innerHTML = EMPTY;
    if (document.activeElement === this.ed) this._caretIn(this.ed.firstChild, false);
    return true;
  }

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
    ed.addEventListener('beforeinput', (e) => {
      if (e.inputType === 'insertParagraph' && !e.isComposing && this._leaveQuote()) e.preventDefault();
      // iOS can send a backspace as keyCode 229, so the keydown path never ran
      else if (e.inputType === 'deleteContentBackward' && !e.isComposing && this._unwrapAtStart()) e.preventDefault();
    });
    ed.addEventListener('focus', () => { this._seed(); this.host.classList.add('focused'); });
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
      if (!inPre && this._leaveQuote()) { e.preventDefault(); return; }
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
    if (e.key === 'Backspace' && !mod && !e.altKey && this._unwrapAtStart()) { e.preventDefault(); return; }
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
      case 'quote': this._quote(); break;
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
    const line = this._lineBlock(this._anchorNode());
    if (!line) return;
    const sel = this._saveSel();
    const li = this._wrapList(line, kind);
    if (!this._restoreSel(sel)) this._caretIn(li);
  }

  /** Turn one line block into a NEW list of its own (never merged into a neighbour). */
  _wrapList(line, kind, done = false) {
    const list = document.createElement(kind === 'ol' ? 'ol' : 'ul');
    if (kind === 'task') list.className = 'th-ed-tasks';
    const li = document.createElement('li');
    if (kind === 'task') li.dataset.done = String(done);
    li.append(...line.childNodes);
    if (!hasContent(li)) li.innerHTML = '<br>';
    list.append(li);
    line.replaceWith(list);
    return li;
  }

  /** The quote button: the caret's line into a quote of its own, or (in a quote) the quote back to lines. */
  _quote() {
    const sel = this._saveSel();
    const bq = this._closest('blockquote');
    if (bq) {
      bq.replaceWith(...bq.childNodes);
      if (!this._restoreSel(sel)) this._caretEnd();
      return;
    }
    const line = this._lineBlock(this._anchorNode());
    if (!line) return;
    const q = this._wrapQuote(line);
    if (!this._restoreSel(sel)) this._caretIn(q.firstChild);
  }

  _wrapQuote(line) {
    const q = document.createElement('blockquote');
    if (!hasContent(line)) line.innerHTML = '<br>';
    line.replaceWith(q);
    q.append(line);
    return q;
  }

  /**
   * Backspace at the very start of a list item or a quoted line takes the
   * bullet / quote off THAT line (it becomes a plain line where it stands;
   * the items below stay a list) — the word-processor way.  A second
   * Backspace then joins it to the line above as usual.
   */
  _unwrapAtStart() {
    const s = getSelection();
    if (!s.isCollapsed || !s.rangeCount || this._closest('pre')) return false;
    const li = this._closest('li');
    if (li) {
      if (!this._atStartOf(li)) return false;
      const list = li.parentNode;
      const after = [];
      for (let x = li.nextSibling; x; x = x.nextSibling) after.push(x);
      const div = document.createElement('div');
      div.append(...li.childNodes);
      if (!hasContent(div)) div.innerHTML = '<br>';
      li.remove();
      if (after.length) {
        const tail = list.cloneNode(false);
        tail.append(...after);
        list.after(tail);
      }
      list.after(div);
      if (!list.children.length) list.remove();
      this._caretIn(div, false);
      this._changed();
      return true;
    }
    const bq = this._closest('blockquote');
    if (!bq) return false;
    const line = this._lineBlock(this._anchorNode());
    if (!line || line.parentNode !== bq || !this._atStartOf(line)) return false;
    const after = [];
    for (let x = line.nextSibling; x; x = x.nextSibling) after.push(x);
    if (after.length) {
      const tail = document.createElement('blockquote');
      tail.append(...after);
      bq.after(tail);
    }
    bq.after(line);
    if (!bq.childNodes.length) bq.remove();
    this._caretIn(line, false);
    this._changed();
    return true;
  }

  /** The caret sits before anything visible in `el`. */
  _atStartOf(el) {
    const s = getSelection();
    const r = document.createRange();
    r.setStart(el, 0);
    try { r.setEnd(s.anchorNode, s.anchorOffset); } catch { return false; }
    return !r.toString().replace(/\u200b/g, '') && !r.cloneContents().querySelector('img');
  }

  /** Enter on an EMPTY line of a quote leaves the quote (like an empty list item leaves the list). */
  _leaveQuote() {
    const bq = this._closest('blockquote');
    if (!bq || this._closest('li, pre')) return false;
    const s = getSelection();
    if (!s.isCollapsed) return false;
    const line = this._lineBlock(this._anchorNode());
    if (!line || line.parentNode !== bq || hasContent(line)) return false;
    const after = [];
    for (let x = line.nextSibling; x; x = x.nextSibling) after.push(x);
    line.remove();
    const div = document.createElement('div');
    div.innerHTML = '<br>';
    if (after.length) {
      const rest = document.createElement('blockquote');
      rest.append(...after);
      bq.after(rest);
    }
    bq.after(div);
    if (!hasContent(bq)) bq.remove();
    this._caretIn(div, false);
    this._changed();
    return true;
  }

  /** The node the caret sits in or just before (the box is seeded when empty). */
  _anchorNode() {
    const s = getSelection();
    let n = s.anchorNode;
    if (!n || !this.ed.contains(n)) return null;
    if (n.nodeType === 1 && n.childNodes.length) n = n.childNodes[Math.min(s.anchorOffset, n.childNodes.length - 1)];
    if (n === this.ed) { this._seed(); n = this.ed.firstChild; }
    return n;
  }

  /**
   * The line holding `node` as a block of its own — a `<div>` directly in the
   * box or in a quote — so a list / quote takes THAT line and nothing else.
   * A bare run of text in the box (Safari's first line) is wrapped; a div
   * holding several `<br>`-separated lines is split around it.  Null in a
   * list or a code block.
   */
  _lineBlock(node) {
    if (!node || !this.ed.contains(node) || node === this.ed) return null;
    let n = node;
    while (n.parentNode !== this.ed && !BLOCKISH.test(n.parentNode.nodeName)) n = n.parentNode;
    const parent = n.parentNode;
    if (/^(LI|UL|OL|PRE)$/.test(parent.nodeName)) return null;
    if (!isInlineNode(n) && n.nodeName !== 'BR') return /^(DIV|P)$/.test(n.nodeName) ? n : null;
    // the line = the inline run around n, up to a <br> (its terminator) or a block
    const line = [];
    for (let p = n.previousSibling; p && isInlineNode(p); p = p.previousSibling) line.unshift(p);
    let q = n;
    if (n.nodeName !== 'BR') for (; q && isInlineNode(q); q = q.nextSibling) line.push(q);
    const term = q?.nodeName === 'BR' ? q : null;
    const first = line[0] || term;
    const lastOfLine = term || line[line.length - 1];
    const before = [];
    for (let p = first.previousSibling; p; p = p.previousSibling) before.unshift(p);
    const after = [];
    for (let p = lastOfLine.nextSibling; p; p = p.nextSibling) after.push(p);
    const blank = (xs) => xs.every(x => x.nodeType === 3 && !x.data);
    const lineDiv = parent !== this.ed && /^(DIV|P)$/.test(parent.nodeName);   // (the box is a div too)
    if (lineDiv && blank(before) && blank(after)) {
      if (term && line.length) term.remove();             // a trailing <br> in a div with text is noise
      return parent;
    }
    const div = document.createElement('div');
    first.before(div);
    div.append(...line);
    if (term) term.remove();
    if (!hasContent(div)) div.innerHTML = '<br>';
    if (lineDiv) {
      // split the div: [lines before] [this line] [lines after]
      if (!blank(before)) {
        const b = document.createElement('div');
        while (before.length && before[before.length - 1].nodeType === 3 && !before[before.length - 1].data) before.pop().remove();
        if (before[before.length - 1]?.nodeName === 'BR') before.pop().remove();   // the previous line's terminator
        b.append(...before);
        if (b.lastChild?.nodeName === 'BR' || !b.firstChild) b.append(document.createElement('br'));   // a blank line keeps its height
        parent.before(b);
      }
      parent.before(div);
      if (!blank(after)) {
        const c = document.createElement('div');
        c.append(...after);
        parent.before(c);
      }
      parent.remove();
    }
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
    // An emptied box: back to one empty line (Chrome leaves a bare `<br>`, Safari nothing).
    this._seed();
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

  /**
   * `- ` `* ` `1. ` `[] ` `[x] ` `> ` typed at the start of a line formats THAT line.
   * Found from the text node being typed in (not from the selection after a
   * delete — Safari's lands elsewhere, which turned an earlier line into the
   * list).  In a list item, a marker of another kind converts the list
   * (`[] ` in a bullet list → tasks); the same kind stays typed text.
   */
  _blockShortcut() {
    const sel = getSelection();
    if (!sel.isCollapsed || !sel.rangeCount) return;
    const node = sel.anchorNode;
    if (node?.nodeType !== 3 || !this.ed.contains(node) || node.parentNode.closest('pre, code')) return;
    if (!this._startsLine(node)) return;
    const off = sel.anchorOffset;
    const text = node.data.slice(0, off).replace(/\u00a0/g, ' ').replace(/^\u200b+/, '');
    const m = /^(-|\*|•|\d+[.)]|\[\s?\]|\[[xX]\]|>) $/.exec(text);
    if (!m) return;
    const tok = m[1];
    const kind = tok === '>' ? 'quote' : /^\d/.test(tok) ? 'ol' : tok.startsWith('[') ? 'task' : 'ul';
    const done = /x/i.test(tok);
    const li = node.parentNode.closest('li');
    if (li && this.ed.contains(li)) {
      if (kind === 'quote') return;
      const list = li.parentNode;
      const cur = list.nodeName === 'OL' ? 'ol' : list.classList.contains('th-ed-tasks') ? 'task' : 'ul';
      if (cur === kind && !(kind === 'task' && done)) return;
      node.deleteData(0, off);
      if (cur !== kind) {
        // this item (and nothing above it) starts a list of the new kind; the items below stay
        const rest = [];
        for (let x = li.nextSibling; x; x = x.nextSibling) rest.push(x);
        const fresh = document.createElement(kind === 'ol' ? 'ol' : 'ul');
        if (kind === 'task') fresh.className = 'th-ed-tasks';
        list.after(fresh);
        fresh.append(li);
        if (rest.length) {
          const tail = list.cloneNode(false);
          tail.append(...rest);
          fresh.after(tail);
        }
        if (!list.children.length) list.remove();
      }
      if (kind === 'task') li.dataset.done = String(done); else delete li.dataset.done;
      if (!hasContent(li)) li.innerHTML = '<br>';
      if (node.isConnected && node.data) this._caretAt(node, 0); else this._caretIn(li, false);
      return;
    }
    if (kind === 'quote' && node.parentNode.closest('blockquote')) return;
    node.deleteData(0, off);
    const line = this._lineBlock(node);
    if (!line) return;
    const box = kind === 'quote' ? this._wrapQuote(line).firstChild : this._wrapList(line, kind, done);
    if (node.isConnected && node.data && box.contains(node)) this._caretAt(node, 0);
    else this._caretIn(box, false);
  }

  /** The text node is the first thing on its line (after nothing, or a `<br>`) in a block. */
  _startsLine(node) {
    const parent = node.parentNode;
    if (parent !== this.ed && !BLOCKISH.test(parent.nodeName)) return false;
    let prev = node.previousSibling;
    while (prev && prev.nodeType === 3 && !prev.data) prev = prev.previousSibling;
    return !prev || prev.nodeName === 'BR' || (prev.nodeType === 1 && !isInlineNode(prev));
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
    // A copied note link becomes a reference chip (its preview shows once sent).
    const chip = this.o.refChip && this.o.refFromText?.(text);
    if (chip) {
      e.preventDefault();
      if (this._closest('pre')) document.execCommand('insertText', false, chip);
      else document.execCommand('insertHTML', false, `${this.o.refChip(chip)}&nbsp;`);
      this._changed();
      return;
    }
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

  _caretAt(node, offset) {
    const s = getSelection();
    s.removeAllRanges();
    const r = document.createRange();
    r.setStart(node, offset);
    r.collapse(true);
    s.addRange(r);
  }

  /** The caret at the very end of the text (inside the last line, not after its block). */
  _caretEnd() {
    let n = this.ed;
    while (n.lastChild?.nodeType === 1 && !/^(BR|IMG)$/.test(n.lastChild.nodeName)) n = n.lastChild;
    const last = n.lastChild;
    const r = document.createRange();
    if (last?.nodeType === 3) r.setStart(last, last.length);
    else if (last?.nodeName === 'BR') r.setStartBefore(last);
    else { r.selectNodeContents(n); r.collapse(false); }
    r.collapse(true);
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
