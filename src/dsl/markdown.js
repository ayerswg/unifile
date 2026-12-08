/**
 * Markdown DSL plugin
 *
 * Always bundled offline — no CDN fetches at runtime.
 * Rendering: marked (npm) + DOMPurify (npm), bundled by esbuild.
 * Export:    HTML blob, plain text blob, PDF via browser print dialog,
 *            DOCX via the `docx` npm package.
 *
 * Front matter: YAML block delimited by `---` at the start of the document.
 *   title, subtitle, author, date render as a centered title block; the
 *   printed-page keys (page, margin, font, header/footer slots, page-numbers,
 *   title-page — see core/page-config.js) drive the PDF export, which is a
 *   self-paginating print window (markdown-print.js) so the browser's own
 *   URL/date headers never appear.  `markdownFrontMatterSchema` feeds the
 *   shared fm-schema.js autocomplete + lint.
 *
 * Alignment: `{.center}` / `{.right}` / `{.left}` at the end of a heading or
 *   paragraph (core/md-align.js) — preview, HTML, PDF and DOCX.
 *
 * Emoji: typing `:` + letters opens an offline emoji menu (core/emoji.js,
 *   GitHub shortcodes); a complete `:shortcode:` converts on the closing colon.
 *
 * Page breaks: `===` (three or more `=` on a line) renders as a visible
 *   page-break marker in preview and forces a real page break in print/PDF/DOCX.
 *   `---` renders as a standard horizontal rule.
 */

import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { markdown as cmMarkdown, commonmarkLanguage } from '@codemirror/lang-markdown';
import { GFM } from '@lezer/markdown';
import { Language } from '@codemirror/language';
import { keymap, EditorView, ViewPlugin, Decoration, WidgetType } from '@codemirror/view';
import { RangeSetBuilder } from '@codemirror/state';
import { markdownKeymap } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { autocompletion } from '@codemirror/autocomplete';
import { linter } from '@codemirror/lint';
import { parseGlobalFrontMatter, getFrontMatterRange } from '../core/front-matter.js';
import { schemaCompletions, schemaLint } from '../core/fm-schema.js';
import { splitAlignMarker, alignClass, ALIGN_MARKER_RE } from '../core/md-align.js';
import { parsePageConfig, resolveDate, PAGE_NUMBER_POSITIONS } from '../core/page-config.js';
import { searchEmoji, emojiForShortcode } from '../core/emoji.js';
import { openPrintDocument } from './markdown-print.js';
import { state } from '../ui/state.js';
import {
  markedTablesExtension, setTableContext, tableTokenToDocx, exportTablesXlsx,
  tableEditorExtensions, tableLint, tableComplete, tableActions, tablesFrontMatterSchema, alignTables,
} from './markdown-tables.js';
import { TABLE_EXPORT_CSS } from '../core/tables/render.js';

// GFM-only editor language: CommonMark + GFM extensions (tables, strikethrough,
// task lists, autolinks) — exactly what `marked` renders with `gfm: true`.
// We deliberately exclude the Subscript (~x~) and Superscript (^x^) extensions
// that markdownLanguage bundles, because marked does NOT render those and they
// would produce false syntax highlights (e.g. ~word~ lit up as if meaningful).
const gfmEditorLanguage = new Language(
  commonmarkLanguage.data,
  commonmarkLanguage.parser.configure([GFM]),
  [],
  'markdown'
);
import { registerDSL } from './registry.js';
import {
  Document, Paragraph, TextRun, HeadingLevel,
  AlignmentType, PageBreak, Packer,
  Table, TableRow, TableCell, WidthType, LevelFormat, ImageRun
} from 'docx';
import { EXAMPLE as EXAMPLE_TEXT } from '../examples/markdown.js';

// ---------------------------------------------------------------------------
// marked configuration
// ---------------------------------------------------------------------------

marked.setOptions({ gfm: true, breaks: true });

// `===` (three or more `=` on its own line) → page-break div.
// Registered as a block extension so it takes priority over the built-in
// setext-heading tokenizer (which only applies when `===` follows text).
// `---` renders as a standard <hr>.
marked.use({
  extensions: [{
    name: 'pageBreak',
    level: 'block',
    start(src) {
      return src.match(/(?:^|\n)={3,}[ \t]*(?:\n|$)/)?.index ?? -1;
    },
    tokenizer(src) {
      const match = src.match(/^={3,}[ \t]*(?:\n|$)/);
      if (match) return { type: 'pageBreak', raw: match[0] };
    },
    renderer() {
      return '<div class="page-break"><span>page break</span></div>\n';
    }
  }]
});

// Tables with formulas and merged cells (markdown-tables.js): claims every
// `| … |` table ahead of marked's own GFM table tokenizer.  Needs
// setTableContext(fullText) before a parse so `=Other!B2` can see the whole
// document (layouts parse it in slices).
marked.use({ extensions: [markedTablesExtension] });

// Block alignment — `# Heading {.center}` / `Paragraph text {.right}`.
// marked 11 renderers receive the already-inlined text; the marker survives
// inline parsing as literal text, so strip it off the END of the rendered
// text and turn it into a class (core/md-align.js is the single definition).
marked.use({
  renderer: {
    heading(text, level) {
      const { text: t, align } = splitAlignMarker(text);
      const cls = align ? ` class="${alignClass(align)}"` : '';
      return `<h${level}${cls}>${t}</h${level}>\n`;
    },
    paragraph(text) {
      const { text: t, align } = splitAlignMarker(text);
      const cls = align ? ` class="${alignClass(align)}"` : '';
      return `<p${cls}>${t}</p>\n`;
    },
  }
});

// Strict GFM strikethrough: only ~~double-tilde~~ should render as <del>.
// marked's built-in regex is `~~?` which also accepts ~single-tilde~.
// We override the `del` tokenizer to:
//   ~~double~~ → normal del token  (strikethrough)
//   ~single~   → plain text token  (consumes the `~` so the fallback
//                tokenizer never sees it; marked chains the original when
//                the override returns `false`, so we must return truthy)
marked.use({
  tokenizer: {
    del(src) {
      const cap = /^(~~?)(?=[^\s~])([\s\S]*?[^\s~])\1(?=[^~]|$)/.exec(src);
      if (cap) {
        if (cap[1] === '~~') {
          return { type: 'del', raw: cap[0], text: cap[2],
                   tokens: this.lexer.inlineTokens(cap[2]) };
        }
        // Single tilde — consume the `~` as plain text and stop.
        return { type: 'text', raw: '~', text: '~' };
      }
      return false;
    }
  }
});

// ---------------------------------------------------------------------------
// Image extension — ![alt](url){width=40% align=right}
// ---------------------------------------------------------------------------
//
// A custom marked inline extension that handles the `{attrs}` suffix after
// standard markdown images.  Without the suffix the built-in image tokenizer
// runs unchanged.  With the suffix this extension captures:
//   width  – CSS value applied as an inline style, e.g. 40%, 320px
//   height – CSS value applied as an inline style
//   align  – left | center | right → floated / block-centred
//
// Data URLs (base64-encoded images) are explicitly allowed through DOMPurify
// so that pasted or dropped images survive the sanitise step.

marked.use({
  extensions: [{
    name: 'imageAttrs',
    level: 'inline',
    // Signal to marked where this pattern *might* start in the source
    start(src) { return src.indexOf('!['); },
    tokenizer(src) {
      // Require {attrs} suffix — fall through to built-in image for plain ![alt](url)
      const cap = /^!\[([^\[\]]*)\]\(([^)]*)\)\{([^}]*)\}/.exec(src);
      if (!cap) return;
      return {
        type:  'imageAttrs',
        raw:   cap[0],
        alt:   cap[1].trim(),
        href:  cap[2].trim(),
        attrs: parseImageAttrs(cap[3]),
      };
    },
    renderer(token) {
      return renderImageHtml(token.href, token.alt, token.attrs);
    }
  }]
});

// ---------------------------------------------------------------------------
// Front matter
// ---------------------------------------------------------------------------

/**
 * Strip YAML front matter from the start of content and return the parsed
 * key/value pairs plus the remaining body text.
 *
 * Supported block format:
 *   ---
 *   title: My Document
 *   subtitle: "A subtitle with: a colon"
 *   author: Jane Smith
 *   date: 2026-02-28
 *   ---
 */
function parseFrontMatter(content) {
  // The shared parser (core/front-matter.js) — the same one the layouts, the
  // model picker and the fm-schema lint read, so every key means one thing.
  const { meta, bodyFrom } = parseGlobalFrontMatter(content || '');
  const flat = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v == null || typeof v === 'object') continue;
    let val = String(v).trim();
    if (/^["'](.*)["']$/.test(val)) val = val.slice(1, -1);
    flat[k] = val;
  }
  return { meta: flat, body: (content || '').slice(bodyFrom) };
}

/**
 * Build the HTML for the front matter title/subtitle/author/date block.
 * Returns an empty string if none of the fields are present.
 */
function renderFrontMatterBlock(meta) {
  if (!meta.title && !meta.subtitle && !meta.author && !meta.date) return '';
  return `<div class="fm-header">
    ${meta.title    ? `<h1 class="fm-title">${escHtml(meta.title)}</h1>` : ''}
    ${meta.subtitle ? `<p class="fm-subtitle">${escHtml(meta.subtitle)}</p>` : ''}
    ${meta.author   ? `<p class="fm-author">${escHtml(meta.author)}</p>` : ''}
    ${meta.date     ? `<p class="fm-date">${escHtml(resolveDate(meta.date))}</p>` : ''}
  </div>`;
}

// ---------------------------------------------------------------------------
// Click-back: annotate rendered DOM elements with source positions
// ---------------------------------------------------------------------------

/**
 * Walk the rendered block-level DOM children of `el` and match them 1:1
 * with the marked top-level token list. Sets data-doc-from / data-doc-to
 * directly on DOM nodes (bypasses DOMPurify which strips data-* attributes).
 *
 * @param {HTMLElement} el         - container element (already has innerHTML set)
 * @param {Array}       tokens     - marked.lexer() top-level token list for `body`
 * @param {number}      bodyOffset - char offset of body start within render content
 * @param {number}      sectionBase - absolute offset of section start in the document
 */
function _annotateClickback(el, tokens, bodyOffset, sectionBase) {
  // Block-level children, skipping the optional front-matter header div
  const blockEls = Array.from(el.children).filter(
    c => !c.classList.contains('fm-header') && !c.classList.contains('preview-version-warn')
  );

  let off    = 0;  // char offset within body
  let elIdx  = 0;

  for (const token of tokens) {
    const rawLen = token.raw?.length ?? 0;

    // 'space' tokens are blank lines — no rendered element, just advance offset
    if (token.type === 'space') { off += rawLen; continue; }

    const domEl = blockEls[elIdx++];
    if (!domEl) { off += rawLen; continue; }

    const from = sectionBase + bodyOffset + off;
    const to   = from + rawLen;
    domEl.dataset.docFrom = from;
    domEl.dataset.docTo   = to;

    // For lists, annotate individual <li> elements so clicking a specific
    // list item jumps to that item's line in the source.
    if (token.type === 'list' && token.items?.length) {
      const liEls = domEl.querySelectorAll(':scope > li');
      let itemOff = off;
      token.items.forEach((item, i) => {
        const itemLen = item.raw?.length ?? 0;
        if (liEls[i]) {
          liEls[i].dataset.docFrom = sectionBase + bodyOffset + itemOff;
          liEls[i].dataset.docTo   = sectionBase + bodyOffset + itemOff + itemLen;
        }
        itemOff += itemLen;
      });
    }

    off += rawLen;
  }
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function safeHtml(raw) {
  // ADD_DATA_URI_TAGS: allow data: URIs in img src so that base64-encoded
  // images pasted/dropped by the user survive the sanitiser pass.
  return DOMPurify.sanitize(raw, { ADD_DATA_URI_TAGS: ['img'] });
}

async function render(content, el) {
  const sectionBase = parseInt(el.dataset.docFrom ?? '0', 10);
  const { meta, body } = parseFrontMatter(content || '');
  // Table formulas are computed over the whole document, not this slice.
  setTableContext(state.currentContent ?? content ?? '');
  // bodyOffset: how many chars of `content` are front matter (before `body` starts)
  const bodyOffset = (content || '').length - body.length;

  // Lex before rendering so we have token.raw lengths for position annotation
  const tokens = marked.lexer(body);
  el.innerHTML = renderFrontMatterBlock(meta) + safeHtml(marked.parse(body));

  // Annotate block elements with source positions for click-back
  _annotateClickback(el, tokens, bodyOffset, sectionBase);

  // Add copy buttons to fenced code blocks
  el.querySelectorAll('pre > code').forEach(code => {
    const btn = document.createElement('button');
    btn.className = 'copy-btn';
    btn.textContent = 'Copy';
    btn.addEventListener('click', () => {
      navigator.clipboard?.writeText(code.textContent);
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = 'Copy'; }, 1500);
    });
    code.parentElement.style.position = 'relative';
    code.parentElement.appendChild(btn);
  });

  // Place page-break ruler markers after the browser has done a layout pass
  requestAnimationFrame(() => addPageRuler(el));
}

export async function renderToString(content) {
  const { meta, body } = parseFrontMatter(content || '');
  setTableContext(content || '');
  return renderFrontMatterBlock(meta) + safeHtml(marked.parse(body));
}

// ---------------------------------------------------------------------------
// Exporters
// ---------------------------------------------------------------------------

/**
 * Element styles shared by the HTML and PDF exports (scoped to `.md-doc`
 * where it matters so the print window's page chrome stays unstyled).
 */
const EXPORT_CSS = `
  body { font-family: system-ui, sans-serif; line-height: 1.6; color: #1a1a2e; }
  h1,h2,h3,h4 { line-height: 1.3; margin-top: 1.5em; }
  h1,h2,h3,h4,h5,h6 { break-after: avoid; page-break-after: avoid; }
  .md-align-center { text-align: center; }
  .md-align-right  { text-align: right; }
  .md-align-left   { text-align: left; }
  h1.md-align-center, h2.md-align-center, h1.md-align-right, h2.md-align-right { border-bottom: none; }
  h1 { font-size: 2em; border-bottom: 1px solid #ddd; padding-bottom: .3em; }
  h2 { font-size: 1.5em; border-bottom: 1px solid #ddd; padding-bottom: .2em; }
  pre { background: #f5f5f5; padding: 1em; border-radius: 4px; overflow-x: auto; }
  code { font-family: monospace; background: #f0f0f0; padding: .1em .3em; border-radius: 3px; }
  pre code { background: none; padding: 0; }
  blockquote { border-left: 4px solid #ccc; margin-left: 0; padding-left: 1em; color: #666; }
  img { max-width: 100%; height: auto; display: block; }
  /* Image alignment helpers */
  img.img-left   { float: left;  margin: 0 1.2em 0.8em 0; display: inline-block; }
  img.img-right  { float: right; margin: 0 0 0.8em 1.2em; display: inline-block; }
  img.img-center { margin-left: auto; margin-right: auto; }
  /* Clear floats after any block that may contain floated images */
  p::after { content: ''; display: table; clear: both; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #ddd; padding: .4em .8em; }
  th { background: #f5f5f5; }
  ${TABLE_EXPORT_CSS}

  /* Front matter header block */
  .fm-header { text-align: center; margin: 1.5em 0 2.5em; padding-bottom: 1.5em; border-bottom: 1px solid #ddd; }
  .fm-title { font-size: 2.2em; font-weight: 700; border: none; padding: 0; margin: 0 0 0.25em; }
  .fm-subtitle { font-size: 1.15em; font-style: italic; color: #555; margin: 0 0 0.5em; }
  .fm-author { font-size: 0.95em; color: #555; margin: 0; }
  .fm-date { font-size: 0.85em; color: #888; margin: 0.25em 0 0; }

  /* Page break — force break when printing */
  .page-break { break-after: page; page-break-after: always; height: 0; margin: 2em 0; border-top: 1px dashed #ccc; }
  .page-break span { display: none; }
`;

/** Standalone-page CSS for the HTML export (the PDF export has its own). */
const HTML_PAGE_CSS = `
  body { max-width: 800px; margin: 40px auto; padding: 0 20px; }
  @media print {
    @page { margin: 0; }
    body { max-width: none; margin: 0; padding: 0.9in 1in; }
  }
`;

async function exportHTML(content, opts = {}) {
  const { meta } = parseFrontMatter(content || '');
  const body = await renderToString(content);
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(meta.title || opts.title || 'Export')}</title>
<style>${EXPORT_CSS}${HTML_PAGE_CSS}</style>
</head>
<body class="md-doc">${body}</body>
</html>`;
  return new Blob([html], { type: 'text/html' });
}

/**
 * PDF = a print window that paginates itself (markdown-print.js): fixed
 * pages with the front matter's margins (0.75in unless set), header/footer
 * slots and page numbers (on unless `page-numbers: off`), `@page { margin: 0 }`
 * so the browser adds no URL/date chrome of its own.
 */
async function exportPDF(content, opts = {}) {
  const { meta } = parseFrontMatter(content || '');
  const cfg = parsePageConfig(meta);
  if (!cfg.title) cfg.title = opts.title || '';
  const body = await renderToString(content);
  await openPrintDocument({ bodyHtml: body, css: EXPORT_CSS, cfg, title: cfg.title });
  return null; // handled by print dialog
}

async function exportText(content) {
  // Strip front matter from plain text export
  const { body } = parseFrontMatter(content || '');
  return new Blob([body], { type: 'text/plain' });
}

// ---------------------------------------------------------------------------
// DOCX export
// ---------------------------------------------------------------------------

const HEADING_LEVELS = [
  HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6,
];

/**
 * Convert a marked inline-tokens array to an array of docx TextRun objects.
 * `opts` carries inherited formatting (bold, italics, strike, font).
 */
function inlineToRuns(tokens = [], opts = {}) {
  const runs = [];
  for (const tok of tokens) {
    switch (tok.type) {
      case 'text':
        // text tokens may themselves have nested inline tokens
        if (tok.tokens?.length) {
          runs.push(...inlineToRuns(tok.tokens, opts));
        } else if (tok.text) {
          runs.push(new TextRun({ text: tok.text, ...opts }));
        }
        break;
      case 'escape':
        if (tok.text) runs.push(new TextRun({ text: tok.text, ...opts }));
        break;
      case 'strong':
        runs.push(...inlineToRuns(tok.tokens, { ...opts, bold: true }));
        break;
      case 'em':
        runs.push(...inlineToRuns(tok.tokens, { ...opts, italics: true }));
        break;
      case 'del':
        runs.push(...inlineToRuns(tok.tokens, { ...opts, strike: true }));
        break;
      case 'codespan':
        runs.push(new TextRun({ text: tok.text, font: 'Courier New', ...opts }));
        break;
      case 'link':
        // Render link text only (no hyperlink support for now)
        runs.push(new TextRun({ text: tok.text || tok.href, ...opts }));
        break;
      case 'br':
        runs.push(new TextRun({ break: 1 }));
        break;
      case 'html':
        // Skip raw inline HTML
        break;
      case 'image':
        // Standard markdown image with no {attrs} suffix
        runs.push(imageRunFromDataUrl(tok.href, tok.text || '', {}));
        break;
      case 'imageAttrs':
        // Extended image with {width= align= height=} attrs
        runs.push(imageRunFromDataUrl(tok.href, tok.alt || '', tok.attrs || {}));
        break;
      default:
        if (tok.text) runs.push(new TextRun({ text: tok.text, ...opts }));
        break;
    }
  }
  return runs;
}

/**
 * Build a multi-level numbering config for the docx Document.
 * `format` is LevelFormat.BULLET or LevelFormat.DECIMAL.
 * Levels 0–8 are pre-defined; paragraph indentation is applied directly
 * on each list Paragraph rather than inside the numbering definition to
 * avoid interactions that can produce unexpectedly small text.
 */
function makeNumberingConfig(reference, format) {
  return {
    reference,
    levels: Array.from({ length: 9 }, (_, level) => ({
      level,
      format,
      text: format === LevelFormat.BULLET ? '•' : `%${level + 1}.`,
      alignment: AlignmentType.LEFT,
    }))
  };
}

/**
 * Recursively convert a marked list token to an array of docx Paragraph
 * objects using the native Word numbering system.
 *
 * Bullet lists share a single 'bullet-list' numbering reference.
 * Each ordered list gets its own unique reference so that counters
 * reset independently (e.g. two separate numbered lists both start at 1).
 *
 * `level` is the 0-based nesting depth; `ctx` is the shared mutable context
 * that accumulates numbering configs and tracks the ordered-list counter.
 */
function listToParas(token, level, ctx) {
  const isOrdered = token.ordered;
  let ref;
  if (isOrdered) {
    ref = `ordered-list-${ctx.orderedListIdx++}`;
    ctx.numbering.push(makeNumberingConfig(ref, LevelFormat.DECIMAL));
  } else {
    ref = 'bullet-list'; // pre-defined config; not added per-list
  }

  const paras = [];
  for (const item of token.items) {
    // First content block inside the item is 'text' (tight list) or
    // 'paragraph' (loose list — blank lines between items).
    const firstBlock = item.tokens?.[0];
    let runs = [];
    if (firstBlock?.type === 'text') {
      const toks = firstBlock.tokens?.length
        ? firstBlock.tokens
        : [{ type: 'text', text: firstBlock.text }];
      runs = inlineToRuns(toks);
    } else if (firstBlock?.type === 'paragraph') {
      runs = inlineToRuns(firstBlock.tokens);
    }

    paras.push(new Paragraph({
      style: "Normal",
      children: runs.length ? runs : [new TextRun({ text: '' })],
      numbering: { reference: ref, level },
      indent: { left: (level + 1) * 720, hanging: 360 },
    }));

    // Remaining sub-tokens: nested lists, continuation paragraphs, etc.
    for (const subTok of item.tokens?.slice(1) ?? []) {
      if (subTok.type === 'list') {
        // Recurse one level deeper — inherits same parent ref for bullets,
        // gets its own ref for ordered so the counter resets properly.
        paras.push(...listToParas(subTok, level + 1, ctx));
      } else {
        paras.push(...tokenToParas(subTok, { indent: level + 1 }, ctx));
      }
    }
  }
  return paras;
}

/**
 * Strip a trailing `{.center}`-style marker from an inline token list (it is
 * literal text in the LAST text token) and report the alignment.
 */
function splitAlignTokens(tokens = []) {
  const last = tokens[tokens.length - 1];
  if (!last || last.type !== 'text' || !ALIGN_MARKER_RE.test(last.text || '')) return { tokens, align: null };
  const { text, align } = splitAlignMarker(last.text);
  const trimmed = { ...last, text, raw: text, tokens: undefined };
  const out = tokens.slice(0, -1);
  if (text) out.push(trimmed);
  return { tokens: out, align };
}

/** `{.center}` alignment → docx AlignmentType (undefined = inherit). */
function docxAlign(align) {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right')  return AlignmentType.RIGHT;
  if (align === 'left')   return AlignmentType.LEFT;
  return undefined;
}

/** Map a markdown table-cell alignment to a docx AlignmentType. */
function cellAlign(align) {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right')  return AlignmentType.RIGHT;
  return AlignmentType.LEFT;
}

/**
 * Extract plain text from a marked cell token (used for column-width estimation).
 * Recursively flattens nested inline tokens.
 */
function cellPlainText(cell) {
  if (!cell) return '';
  function tokText(t) {
    if (t.tokens?.length) return t.tokens.map(tokText).join('');
    return t.text || t.raw || '';
  }
  if (cell.tokens?.length) return cell.tokens.map(tokText).join('');
  return cell.text || '';
}

/**
 * Convert a marked table token to a docx Table with proper rows and cells.
 * Header row cells are rendered bold; column alignment is respected.
 *
 * Column widths are distributed proportionally by the maximum character length
 * of content in each column (header + all data rows), matching how HTML auto-
 * layout narrows short columns and widens content-heavy ones.  A minimum of
 * 720 twips (~0.5") is enforced per column so narrow columns stay readable.
 *
 * Total table width = 9360 twips (US Letter minus 1" L+R margins).
 */
function tableToDocx(token) {
  const numCols = Math.max((token.header || []).length, 1);
  const TOTAL_TWIPS = 9360;
  const MIN_COL    = 720; // ~0.5 inch minimum per column

  // Measure the longest plain-text content in each column
  const maxLens = Array(numCols).fill(1);
  (token.header || []).forEach((cell, i) => {
    maxLens[i] = Math.max(maxLens[i], cellPlainText(cell).length + 2);
  });
  (token.rows || []).forEach(row => {
    row.forEach((cell, i) => {
      if (i < numCols) maxLens[i] = Math.max(maxLens[i], cellPlainText(cell).length + 2);
    });
  });

  // Distribute twips proportionally
  const totalLen  = maxLens.reduce((a, b) => a + b, 0);
  let colWidths   = maxLens.map(len =>
    Math.max(Math.round(len / totalLen * TOTAL_TWIPS), MIN_COL)
  );

  // If enforcing minimums pushed us over budget, scale everything back down
  let sum = colWidths.reduce((a, b) => a + b, 0);
  if (sum > TOTAL_TWIPS) {
    const scale = TOTAL_TWIPS / sum;
    colWidths = colWidths.map(w => Math.max(Math.round(w * scale), 500));
    sum = colWidths.reduce((a, b) => a + b, 0);
  }
  // Give any rounding remainder to the last column so widths sum exactly
  colWidths[colWidths.length - 1] += TOTAL_TWIPS - colWidths.reduce((a, b) => a + b, 0);

  // marked stores alignment on each cell object directly (cell.align) and
  // also on the table's top-level align array; prefer the per-cell value.
  const makeCell = (cell, i, bold = false) => new TableCell({
    width: { size: colWidths[i], type: WidthType.DXA },
    children: [new Paragraph({
      style: "Normal",
      alignment: cellAlign(cell.align ?? token.align?.[i]),
      children: inlineToRuns(
        cell.tokens?.length ? cell.tokens : [{ type: 'text', text: cell.text }],
        bold ? { bold: true } : {}
      )
    })]
  });

  const headerRow = new TableRow({
    tableHeader: true,
    children: (token.header || []).map((cell, i) => makeCell(cell, i, true))
  });

  const dataRows = (token.rows || []).map(row => new TableRow({
    children: row.map((cell, i) => makeCell(cell, i, false))
  }));

  return new Table({
    columnWidths: colWidths,
    rows: [headerRow, ...dataRows]
  });
}

/**
 * Convert a single marked block token to an array of docx block elements
 * (Paragraph or Table). `indent` is used for blockquote nesting only.
 * `ctx` accumulates the numbering configs needed by lists.
 */
function tokenToParas(token, { indent = 0 } = {}, ctx) {
  switch (token.type) {
    case 'heading': {
      const level = HEADING_LEVELS[Math.min(token.depth - 1, 5)];
      const { tokens, align } = splitAlignTokens(token.tokens);
      return [new Paragraph({ heading: level, alignment: docxAlign(align), children: inlineToRuns(tokens) })];
    }

    case 'paragraph': {
      const { tokens, align } = splitAlignTokens(token.tokens);
      return [new Paragraph({
        // Explicit "Normal" style so Word never inherits the preceding
        // heading's paragraph style for this content paragraph.
        style: "Normal",
        alignment: docxAlign(align),
        children: inlineToRuns(tokens),
        indent: indent ? { left: indent * 720 } : undefined
      })];
    }

    case 'code': {
      // One paragraph per line to preserve code block line breaks in Word
      const lines = (token.text || '').split('\n');
      return lines.map((line, i) => new Paragraph({
        style: "Normal",
        children: [new TextRun({ text: line || ' ', font: 'Courier New', size: 20 })],
        spacing: i === 0 ? { before: 100 } : { before: 0, after: 0 },
      }));
    }

    case 'blockquote':
      return (token.tokens || []).flatMap(t => tokenToParas(t, { indent: indent + 1 }, ctx));

    case 'list':
      return listToParas(token, 0, ctx);

    case 'pageBreak':
      // `===` → page break in DOCX
      return [new Paragraph({ style: "Normal", children: [new PageBreak()] })];

    case 'hr':
      // `---` → empty paragraph (horizontal rule; no direct docx equivalent)
      return [new Paragraph({ style: "Normal" })];

    case 'space':
      return [new Paragraph({ style: "Normal" })];

    case 'table':
      return [tableToDocx(token)];

    case 'ufTable':
      // A `| … |` table claimed by markdown-tables.js: values computed, merges kept.
      return [tableTokenToDocx(token)];

    default:
      return [];
  }
}

async function exportDocx(content) {
  const { meta, body } = parseFrontMatter(content || '');
  setTableContext(content || '');
  const tokens = marked.lexer(body);

  // ctx accumulates numbering configs as lists are encountered and tracks
  // the per-ordered-list counter used to generate unique reference strings.
  const ctx = {
    numbering: [makeNumberingConfig('bullet-list', LevelFormat.BULLET)],
    orderedListIdx: 0,
  };

  const children = [];

  // Front matter — use dedicated paragraph styles (FMTitle / FMSubtitle /
  // FMAuthor / FMDate) so that the alignment and run properties live in the
  // style table rather than as direct paragraph properties.  Direct paragraph
  // `alignment` is also set as a belt-and-suspenders backup in case a
  // particular Word build prefers the inline property over the style entry.
  if (meta.title) {
    children.push(new Paragraph({
      style: 'Title',
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: meta.title })],
    }));
  }
  if (meta.subtitle) {
    children.push(new Paragraph({
      style: 'Subtitle',
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: meta.subtitle })],
    }));
  }
  if (meta.author) {
    children.push(new Paragraph({
      style: 'Author',
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: meta.author })],
    }));
  }
  if (meta.date) {
    children.push(new Paragraph({
      style: 'Date',
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: resolveDate(meta.date) })],
    }));
  }

  // Convert body tokens to docx block elements
  for (const token of tokens) {
    children.push(...tokenToParas(token, {}, ctx));
  }

  // Explicitly define paragraph styles so Word has a complete style table.
  //
  // - "Normal" must be defined so that `style: "Normal"` on body paragraphs
  //   reliably resolves to Calibri 11pt instead of falling back to whatever
  //   Word infers as the document default.
  //
  // - Each heading style carries `next: 'Normal'`, which is the OOXML signal
  //   that the paragraph following a heading should revert to body-text style.
  //   Without this, Word keeps using the heading style for subsequent paragraphs.
  //
  // IMPORTANT: using `styles.paragraphStyles` (not `styles.default.document`)
  // generates `<w:style>` elements in word/styles.xml, NOT `<w:docDefaults>`.
  // This means it does NOT interfere with direct paragraph `alignment` props,
  // so the centred front-matter title/subtitle/author/date paragraphs are safe.
  const doc = new Document({
    styles: {
      paragraphStyles: [
        // ── Body / default ──────────────────────────────────────────────────
        {
          id: 'Normal',
          name: 'Body',
          quickFormat: true,
          run: { font: 'Calibri', size: 22 },          // 11 pt body text
        },

        // ── Front matter block ───────────────────────────────────────────────
        // All formatting (alignment, font, size, spacing) lives in the style
        // definition.  Paragraphs also carry a direct `alignment` property as
        // a backup, but putting it here is the most reliable path for Word.
        {
          id: 'Title', name: 'Title',
          basedOn: 'Normal', next: 'Normal',
          run:       { bold: true, size: 52, font: 'Calibri' },
          paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 160 } },
        },
        {
          id: 'Subtitle', name: 'Subtitle',
          basedOn: 'Normal', next: 'Normal',
          run:       { italics: true, size: 28 },
          paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 80 } },
        },
        {
          id: 'Author', name: 'Author',
          basedOn: 'Normal', next: 'Normal',
          run:       { size: 24 },
          paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 40 } },
        },
        {
          id: 'Date', name: 'Date',
          basedOn: 'Normal', next: 'Normal',
          run:       { size: 22, color: '888888' },
          paragraph: { alignment: AlignmentType.CENTER, spacing: { after: 400 } },
        },

        // ── Headings (next: 'Normal' makes Word revert to body after a heading)
        {
          id: 'Heading1', name: 'Heading 1',
          basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run:       { bold: true, size: 32, font: 'Calibri Light', color: '2F5496' },
          paragraph: { spacing: { before: 240, after: 0 }, keepNext: true },
        },
        {
          id: 'Heading2', name: 'Heading 2',
          basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run:       { bold: true, size: 26, font: 'Calibri Light', color: '2F5496' },
          paragraph: { spacing: { before: 200, after: 0 }, keepNext: true },
        },
        {
          id: 'Heading3', name: 'Heading 3',
          basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run:       { bold: true, size: 24, font: 'Calibri Light', color: '1F3864' },
          paragraph: { spacing: { before: 160, after: 0 }, keepNext: true },
        },
        {
          id: 'Heading4', name: 'Heading 4',
          basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run:       { bold: true, size: 22, font: 'Calibri Light', color: '2F5496' },
          paragraph: { spacing: { before: 140, after: 0 }, keepNext: true },
        },
        {
          id: 'Heading5', name: 'Heading 5',
          basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run:       { bold: true, size: 22, color: '2F5496' },
          paragraph: { spacing: { before: 120, after: 0 }, keepNext: true },
        },
        {
          id: 'Heading6', name: 'Heading 6',
          basedOn: 'Normal', next: 'Normal', quickFormat: true,
          run:       { bold: true, size: 22, color: '595959' },
          paragraph: { spacing: { before: 100, after: 0 }, keepNext: true },
        },
      ],
    },
    numbering: { config: ctx.numbering },
    sections: [{ children }],
  });
  return Packer.toBlob(doc);
}

// ---------------------------------------------------------------------------
// CodeMirror 6 editor extensions
// ---------------------------------------------------------------------------

function getEditorExtensions() {
  const md = cmMarkdown({ base: gfmEditorLanguage });
  return [
    // GFM-only base: strikethrough, tables, task lists — no subscript/superscript.
    md,
    // Front-matter keys/values, table-formula functions, the `:emoji` menu (one source, see below)
    md.language.data.of({ autocomplete: markdownComplete }),
    // Tables: formula tinting, hover values, Tab between cells, TSV paste
    ...tableEditorExtensions,
    autocompletion({ addToOptions: [emojiOptionGlyph] }),
    linter(markdownLint, { delay: 500 }),
    // `:shortcode:` → emoji on the closing colon
    emojiShortcodeInput,
    // Dim a trailing `{.center}` marker so it reads as markup, not prose
    alignMarkerPlugin,
    // Continue list items on Enter, smart delete with Backspace
    keymap.of(markdownKeymap),
    // Collapse base64 image data URLs to a readable widget in the editor
    imageDataUrlPlugin,
    // Handle paste/drop of image files → insert as markdown with base64 data URL
    imageDropPaste,
    // Style for the collapsed data-URL widget.
    // verticalAlign: 'text-bottom' keeps the pill flush with the text baseline
    // so it sits in the monospaced line without pushing the line-height around.
    EditorView.theme({
      '.cm-data-url-img': {
        display: 'inline-block',
        background: 'rgba(137,180,250,.15)',
        border: '1px solid rgba(137,180,250,.3)',
        borderRadius: '3px',
        padding: '0 6px',
        fontSize: '11px',
        lineHeight: '1.6',
        color: '#89b4fa',
        cursor: 'default',
        verticalAlign: 'text-bottom',
        userSelect: 'none',
        pointerEvents: 'none'
      },
      '.cm-md-align-marker': { opacity: 0.45, fontSize: '85%' },
    })
  ];
}

// ---------------------------------------------------------------------------
// Editor — front matter schema (autocomplete + lint via core/fm-schema.js)
// ---------------------------------------------------------------------------

export const markdownFrontMatterSchema = {
  title:          { type: 'string', doc: 'Document title — the title block, the `{title}` token and the PDF filename.' },
  subtitle:       { type: 'string', doc: 'Subtitle under the title.' },
  author:         { type: 'string', doc: 'Author line of the title block (`{author}` in headers/footers).' },
  date:           { type: 'string', doc: 'Date line; `today` prints the current date (so does `{date}` when unset).' },
  'title-page':   { type: 'enum', values: ['true', 'false'], doc: 'Put the title block on a page of its own in the PDF.' },
  page:           { type: 'enum', values: ['letter', 'a4', 'a5', 'legal'], doc: 'Paper size for the PDF / document layout (or `<W>x<H>` px).' },
  margin:         { type: 'string', doc: 'Page margins, CSS shorthand (default `0.75in`): `1in`, `0.5in 0.75in`, `2cm 2.5cm 2cm 2.5cm`.' },
  font:           { type: 'string', doc: 'Body font for the PDF: `serif`, `sans`, `mono` or any font family.' },
  'font-size':    { type: 'string', doc: 'Body font size for the PDF / document layout (default 12px).' },
  'line-height':  { type: 'number', doc: 'Body line height for the PDF / document layout (default 1.6).' },
  header:         { type: 'string', doc: 'Centre header on every page. Tokens: {page} {total} {title} {subtitle} {author} {date}.' },
  'header-left':  { type: 'string', doc: 'Left header slot (same tokens as header).' },
  'header-right': { type: 'string', doc: 'Right header slot (same tokens as header).' },
  footer:         { type: 'string', doc: 'Centre footer on every page, e.g. `Page {page} of {total}`.' },
  'footer-left':  { type: 'string', doc: 'Left footer slot (same tokens as footer).' },
  'footer-right': { type: 'string', doc: 'Right footer slot (same tokens as footer).' },
  'page-numbers': { type: 'enum', values: ['on', 'off', ...PAGE_NUMBER_POSITIONS], doc: 'Page numbers: `on` (bottom centre, the default), `off`, or a corner/edge.' },
  layout:         { type: 'enum', values: ['webpage', 'document', 'slides'], doc: 'Preview layout: flowing webpage (default), paginated document, or slides.' },
  model:          { type: 'enum', values: ['flow', 'grid', 'spatial', 'timeline', 'graph'], doc: 'Primary coordinate model (flow is the default).' },
  model2:         { type: 'enum', values: ['flow', 'grid', 'spatial', 'timeline', 'graph'], doc: 'Optional secondary model.' },
  dsl:            { type: 'string', doc: 'Default DSL for sections without a `#!` shebang.' },
  theme:          { type: 'string', doc: 'Layout theme (model renderers).' },
  bg:             { type: 'string', doc: 'Background (spatial model).' },
  width:          { type: 'string', doc: 'Canvas width (spatial model).' },
  height:         { type: 'string', doc: 'Canvas height (spatial model).' },
  scale:          { type: 'string', doc: 'Canvas scale (spatial model).' },
  perspective:    { type: 'string', doc: 'Canvas perspective (spatial model).' },
  dimensions:     { type: 'string', doc: 'Grid dimensions (grid model).' },
  'show-headers': { type: 'enum', values: ['true', 'false'], doc: 'Show row/column headers (grid model).' },
  'show-grid':    { type: 'enum', values: ['true', 'false'], doc: 'Show grid lines (grid model).' },
  'frozen-rows':  { type: 'number', doc: 'Frozen header rows (grid model).' },
  'frozen-cols':  { type: 'number', doc: 'Frozen columns (grid model).' },
  start:          { type: 'string', doc: 'Timeline start (timeline model).' },
  end:            { type: 'string', doc: 'Timeline end (timeline model).' },
  ...tablesFrontMatterSchema,
};

function markdownLint(view) {
  const doc = view.state.doc.toString();
  const region = getFrontMatterRange(doc);
  const docLen = doc.length;
  const fm = region ? schemaLint(markdownFrontMatterSchema, region)
    .map(d => ({ ...d, from: Math.max(0, Math.min(d.from, docLen)), to: Math.max(0, Math.min(d.to, docLen)) }))
    .filter(d => d.from <= d.to) : [];
  // Table formula errors (#NAME?, #DIV/0!, …) on the cell they sit in.
  return fm.concat(tableLint(view));
}

// ---------------------------------------------------------------------------
// Editor — `:emoji` completion (offline, GitHub shortcodes — core/emoji.js)
// ---------------------------------------------------------------------------

// `:` + up to 30 shortcode chars at the cursor, the colon not glued to a word
// (`10:30`, `http://`, `key:value` never open the menu).
const EMOJI_QUERY_RE = /(?:^|[^\w:]):([a-z0-9_+-]{1,30})$/i;
const SHORTCODE_RE   = /(?:^|[^\w:]):([a-z0-9_+-]{2,30})$/i;

/** True inside code (fenced/indented/inline), raw HTML or a URL — no emoji there. */
function inNoEmojiZone(editorState, pos) {
  let node = syntaxTree(editorState).resolveInner(pos, -1);
  for (; node; node = node.parent) {
    if (/^(FencedCode|CodeBlock|InlineCode|CodeText|HTMLBlock|URL|Autolink)$/.test(node.name)) return true;
  }
  return false;
}

function emojiComplete(context) {
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const m = EMOJI_QUERY_RE.exec(before);
  if (!m) return null;
  if (inNoEmojiZone(context.state, context.pos)) return null;
  const hits = searchEmoji(m[1], 60);
  if (!hits.length) return null;
  return {
    from: context.pos - m[1].length - 1,
    // Already ranked by searchEmoji; CM must not re-sort or fuzzy-filter.
    filter: false,
    options: hits.map(h => ({
      label: `:${h.code}:`,
      detail: h.desc,
      type: 'emoji',
      apply: h.emoji,
      emoji: h.emoji,
    })),
  };
}

/** The glyph in front of each emoji row (autocompletion addToOptions). */
const emojiOptionGlyph = {
  position: 19,   // before CM's own icon (20) and label (50)
  render(completion) {
    if (completion.type !== 'emoji') return null;
    const span = document.createElement('span');
    span.className = 'cm-emoji-glyph';
    span.textContent = completion.emoji;
    return span;
  },
};

/** Unified completion source: front-matter schema inside the block, table functions in a formula cell, emoji elsewhere. */
function markdownComplete(context) {
  try {
    const doc = context.state.doc.toString();
    const region = getFrontMatterRange(doc);
    if (region && context.pos <= region.bodyFrom) {
      return schemaCompletions(markdownFrontMatterSchema, region, context.pos, context.explicit);
    }
    return tableComplete(context) ?? emojiComplete(context);
  } catch { return null; }
}

/** Typing the closing `:` of a known `:shortcode:` replaces it with the emoji. */
const emojiShortcodeInput = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== ':' || from !== to) return false;
  const line = view.state.doc.lineAt(from);
  const before = line.text.slice(0, from - line.from);
  const m = SHORTCODE_RE.exec(before);
  if (!m) return false;
  const emoji = emojiForShortcode(m[1]);
  if (!emoji || inNoEmojiZone(view.state, from)) return false;
  const start = from - m[1].length - 1;
  view.dispatch({
    changes: { from: start, to, insert: emoji },
    selection: { anchor: start + emoji.length },
    userEvent: 'input.type',
  });
  return true;
});

// ---------------------------------------------------------------------------
// Editor — `{.center}` marker dimming
// ---------------------------------------------------------------------------

const alignMarkDeco = Decoration.mark({ class: 'cm-md-align-marker' });

const alignMarkerPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this._build(view); }
  update(u) { if (u.docChanged || u.viewportChanged) this.decorations = this._build(u.view); }
  _build(view) {
    const b = new RangeSetBuilder();
    for (const { from, to } of view.visibleRanges) {
      for (let pos = from; pos <= to;) {
        const line = view.state.doc.lineAt(pos);
        const m = ALIGN_MARKER_RE.exec(line.text);
        if (m) {
          const start = line.from + m.index + (m[0].length - m[0].trimStart().length);
          b.add(start, line.from + m.index + m[0].length, alignMarkDeco);
        }
        pos = line.to + 1;
      }
    }
    return b.finish();
  }
}, { decorations: v => v.decorations });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ---------------------------------------------------------------------------
// Page-break ruler
// ---------------------------------------------------------------------------

/**
 * Estimated printable content height in CSS pixels for one page of a US Letter
 * document with default 1-inch margins (top + bottom), rendered at 96 DPI.
 *   11" total − 2" margins = 9" × 96 px/in = 864 px
 *
 * This is used as the reference height for both PDF (browser print) and DOCX
 * (Word default margins).  The preview ruler is intentionally approximate —
 * the preview column is wider than the printed column, so text reflows
 * differently, but heading / paragraph / image block heights give a good
 * enough visual approximation of where page boundaries will fall.
 */
const PAGE_CONTENT_HEIGHT_PX = 864;

/**
 * Insert absolutely-positioned ruler lines into the preview element (`el`)
 * to show where content will paginate in PDF / DOCX export.
 *
 * Algorithm
 * ─────────
 * 1. Walk from the top of the content accumulating height.
 * 2. Every PAGE_CONTENT_HEIGHT_PX of content → auto page break.
 * 3. Whenever a `.page-break` div (from `===` in the source) is reached
 *    before the next automatic boundary, insert a break there instead and
 *    reset the page meter from that position.
 *
 * Markers are rendered as horizontal dashed lines with a small "p2", "p3"…
 * badge on the far right so they are unobtrusive but clearly visible.
 *
 * `requestAnimationFrame` in the caller ensures layout has settled before
 * we read offsetTop / scrollHeight values.
 */
function addPageRuler(el) {
  // Page rulers are only meaningful in the standalone flow preview where the
  // whole document is in one scrollable pane.  When markdown is rendered
  // inside a layout-managed wrapper (slide part, document page, or webpage
  // section) the surrounding layout already handles pagination / flow, so
  // rulers would just add visual noise.  el.closest() includes `el` itself.
  if (el.closest?.('.uf-slide-part, .uf-doc-part, .uf-web-part')) return;

  // Make `el` the containing block so absolute children position against it.
  // `.preview-content` may already be position:relative; setting it again is harmless.
  el.style.position = 'relative';

  // Clear stale markers from the previous render
  el.querySelectorAll('.page-ruler-line').forEach(m => m.remove());

  const totalH = el.scrollHeight;
  if (totalH < 10) return; // nothing rendered yet

  // Collect manual break positions from `===` → `.page-break` divs
  const manuals = [];
  el.querySelectorAll('.page-break').forEach(pb => manuals.push(pb.offsetTop));
  manuals.sort((a, b) => a - b);

  // Walk from the content top, placing auto breaks and honouring manual ones
  const markers = [];
  let cursor   = 0; // current "page start" in px
  let pageNum  = 2; // first break starts page 2
  let mi       = 0; // index into manuals[]

  while (cursor < totalH) {
    const nextAuto = cursor + PAGE_CONTENT_HEIGHT_PX;

    // Advance the manual pointer past any break that's at or before cursor
    while (mi < manuals.length && manuals[mi] <= cursor) mi++;

    if (mi < manuals.length && manuals[mi] < nextAuto) {
      // A manual break fires before the next automatic boundary
      cursor = manuals[mi];
      markers.push({ top: cursor, page: pageNum, manual: true });
      pageNum++;
      mi++;
    } else {
      // Automatic break at the next page boundary
      cursor = nextAuto;
      if (cursor < totalH) {
        markers.push({ top: cursor, page: pageNum, manual: false });
        pageNum++;
      }
    }
  }

  // Render each marker
  for (const { top, page } of markers) {
    const line = document.createElement('div');
    line.className = 'page-ruler-line';
    line.style.top = `${top}px`;
    line.innerHTML = `<span class="page-ruler-label">p${page}</span>`;
    el.appendChild(line);
  }
}

/**
 * Parse an image attribute string like `width=40% align=right height=200px`
 * into a plain object `{ width, height, align }`.
 */
function parseImageAttrs(str) {
  const attrs = {};
  for (const m of (str || '').matchAll(/([\w-]+)=([^\s}]+)/g)) {
    attrs[m[1]] = m[2];
  }
  return attrs;
}

/**
 * Render an <img> element with optional alignment class and inline size styles.
 * `href` is passed through unchanged so that data: URLs are preserved verbatim
 * (DOMPurify is configured separately to allow them).
 */
function renderImageHtml(href, alt, attrs) {
  attrs = attrs || {};
  const styles = [];
  if (attrs.width)  styles.push(`width:${attrs.width}`);
  if (attrs.height) styles.push(`height:${attrs.height}`);
  const cls = { left: 'img-left', right: 'img-right', center: 'img-center' }[attrs.align] || '';
  return `<img src="${href}" alt="${escHtml(alt || '')}"`
    + (cls          ? ` class="${cls}"`           : '')
    + (styles.length ? ` style="${styles.join(';')}"` : '')
    + '>';
}

// ---------------------------------------------------------------------------
// DOCX image helper
// ---------------------------------------------------------------------------

/**
 * Content width of a US Letter page with 1" margins (in pixels at 72 DPI).
 * Used to convert percentage widths to absolute pixel dimensions for ImageRun.
 *   6.5 inches × 72 dpi = 468 px
 */
const DOCX_PAGE_WIDTH_PX = 468;

/**
 * Convert a data URL to an ImageRun for DOCX export.
 * If the href is not a data URL, or conversion fails, returns a TextRun with
 * bracketed alt text as a fallback.
 *
 * Width/height attrs support px and % units; when only width is given the
 * height defaults to a 4:3 ratio so the image is always valid in Word.
 */
function imageRunFromDataUrl(href, alt, attrs) {
  attrs = attrs || {};
  const dataMatch = href && href.match(/^data:(image\/([^;]+));base64,(.+)$/);
  if (!dataMatch) {
    // External URL or unsupported scheme — fall back to italic alt text
    const label = alt || href || 'image';
    return new TextRun({ text: `[Image: ${label}]`, italics: true });
  }

  const [, , subtype, base64] = dataMatch;
  const docxType = subtype.replace('jpeg', 'jpg'); // 'jpg' | 'png' | 'gif' | 'bmp' | 'svg'

  // Decode base64 → Uint8Array
  let bytes;
  try {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } catch {
    return new TextRun({ text: `[Image: ${alt || ''}]`, italics: true });
  }

  // Resolve dimensions
  let w = DOCX_PAGE_WIDTH_PX;
  let h = Math.round(w * 0.75); // default 4:3

  if (attrs.width) {
    if (attrs.width.endsWith('%'))   w = Math.round(parseFloat(attrs.width)  / 100 * DOCX_PAGE_WIDTH_PX);
    else if (attrs.width.endsWith('px')) w = parseInt(attrs.width, 10);
  }
  if (attrs.height) {
    if (attrs.height.endsWith('%'))  h = Math.round(parseFloat(attrs.height) / 100 * DOCX_PAGE_WIDTH_PX);
    else if (attrs.height.endsWith('px')) h = parseInt(attrs.height, 10);
  } else if (attrs.width) {
    // No explicit height — derive from width using 4:3
    h = Math.round(w * 0.75);
  }

  try {
    return new ImageRun({ type: docxType, data: bytes, transformation: { width: w, height: h } });
  } catch {
    return new TextRun({ text: `[Image: ${alt || ''}]`, italics: true });
  }
}

// ---------------------------------------------------------------------------
// CodeMirror — image paste / drop  +  data-URL collapse widget
// ---------------------------------------------------------------------------

/**
 * Read a File as a base64 data URL (resolves with the data: string).
 */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload  = e => resolve(/** @type {string} */ (e.target.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * Convert an image File to a base64 data URL and insert it at `pos` in the
 * CodeMirror editor as a markdown image with default attrs.
 */
async function insertImageFile(view, file, pos) {
  pos = pos ?? view.state.selection.main.head;
  const dataUrl = await readFileAsDataUrl(file);
  const snippet = `![](${dataUrl}){width=100% align=center}`;
  view.dispatch({
    changes:   { from: pos, insert: snippet },
    selection: { anchor: pos + snippet.length }
  });
}

/**
 * Small inline widget shown in the editor instead of a long base64 data URL.
 * Clicking / selecting it restores the raw text so the user can delete it.
 */
class DataUrlWidget extends WidgetType {
  constructor(mime) { super(); this.mime = mime; }
  eq(other) { return other.mime === this.mime; }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-data-url-img';
    span.textContent = `📷 ${this.mime}`;
    span.title = 'Embedded image (base64) – backspace or select line to delete';
    return span;
  }
  ignoreEvent() { return true; }
}

/**
 * ViewPlugin that collapses embedded base64 image data URLs to a compact
 * `📷 image/jpeg` pill widget.  The pill is always shown — the base64 data
 * is never exposed in the editor (use Select-All + Delete on the line, or
 * position the cursor next to the pill and press Backspace, to remove it).
 */
const imageDataUrlPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) { this.decorations = this._build(view); }
    update(update) {
      if (update.docChanged) this.decorations = this._build(update.view);
    }
    _build(view) {
      const builder = new RangeSetBuilder();
      const doc = view.state.doc.toString();

      let search = 0;
      while (true) {
        // Find `](data:image/` which marks the start of an embedded image URL
        const bracket = doc.indexOf('](data:image/', search);
        if (bracket === -1) break;

        // Verify a `![` precedes it on the same line
        const imgOpen = doc.lastIndexOf('![', bracket);
        if (imgOpen === -1 || doc.slice(imgOpen, bracket).includes('\n')) {
          search = bracket + 1; continue;
        }

        const urlStart = bracket + 2;               // 'd' in 'data:...'
        const urlEnd   = doc.indexOf(')', urlStart);
        if (urlEnd === -1) break;

        // Extract MIME type from 'data:<mime>;<enc>,...'
        const mimeEnd = doc.indexOf(';', urlStart);
        if (mimeEnd === -1 || mimeEnd > urlEnd) { search = urlEnd; continue; }
        const mime = doc.slice(urlStart + 5, mimeEnd); // drop leading 'data:'

        builder.add(urlStart, urlEnd, Decoration.replace({ widget: new DataUrlWidget(mime) }));
        search = urlEnd + 1;
      }
      return builder.finish();
    }
  },
  { decorations: v => v.decorations }
);

/**
 * EditorView DOM-event handler that intercepts paste and drop events
 * carrying image files, converts them to base64 data URLs and inserts them
 * as markdown image syntax.
 */
const imageDropPaste = EditorView.domEventHandlers({
  paste(event, view) {
    const items = Array.from(event.clipboardData?.items || []);
    const imgItem = items.find(i => i.type.startsWith('image/'));
    if (!imgItem) return false;
    event.preventDefault();
    const file = imgItem.getAsFile();
    if (file) insertImageFile(view, file);
    return true;
  },
  drop(event, view) {
    const files = Array.from(event.dataTransfer?.files || []);
    const imgFile = files.find(f => f.type.startsWith('image/'));
    if (!imgFile) return false;
    event.preventDefault();
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    insertImageFile(view, imgFile, pos ?? undefined);
    return true;
  }
});

// ---------------------------------------------------------------------------
// Plugin definition
// ---------------------------------------------------------------------------

const markdownDSL = {
  id: 'markdown',
  label: 'Md',
  version: '1.0.0',
  name: 'Markdown',
  extensions: ['.md', '.markdown'],
  editorMode: 'markdown',
  // Mod-/ (editor.js): Markdown has no line comment — the lines are wrapped in one HTML comment.
  commentTokens: { block: { open: '<!--', close: '-->' } },

  render,
  renderToString,
  getEditorExtensions,
  frontMatterSchema: markdownFrontMatterSchema,

  // Alt-Shift-F / "Align table columns": line the pipes of every table up.
  alignSource: alignTables,
  // The ⋯ menu + the phone bubble: Insert table · Align table columns.
  actions: tableActions,

  exporters: {
    html: { label: 'HTML',        mime: 'text/html',        ext: '.html', export: exportHTML },
    pdf:  { label: 'PDF (print)', mime: 'application/pdf',  ext: '.pdf',  export: exportPDF  },
    docx: {
      label: 'Word (.docx)',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ext: '.docx',
      binary: true,
      export: exportDocx
    },
    text: { label: 'Plain text',  mime: 'text/plain',       ext: '.md',   export: exportText },
    xlsx: {
      label: 'Tables as Excel (.xlsx)',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ext: '.xlsx',
      binary: true,
      export: exportTablesXlsx
    },
  },

  detect(content) {
    return /^#{1,6}\s/m.test(content) ||
           /^\s*[-*+]\s/m.test(content) ||
           /^```/m.test(content);
  }
};

// What a fresh instance opens with (core/doc-instance.js).
markdownDSL.example = EXAMPLE_TEXT;
registerDSL(markdownDSL);
export default markdownDSL;
