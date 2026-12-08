/**
 * Export dialog
 *
 * Two categories of export:
 *   1. The backup    – the app + the whole history in one file,
 *                      `<name>-<version>.html` (core/doc-instance.js).
 *   2. Format export – converts the current content to the DSL's native
 *                      formats (HTML, PDF, SVG, MIDI, PNG, …).
 *                      Available regardless of dirty state.
 */

import { state, PANELS } from './state.js';
import { getDSL } from '../dsl/registry.js';
import { downloadFile, downloadBlob } from '../core/storage.js';
import { parseGlobalFrontMatter } from '../core/front-matter.js';

export class ExportDialog {
  constructor(container, handlers = {}) {
    this.el = container;
    this.handlers = handlers;
    this._unsub = [];

    this._unsub.push(state.on('panel-change', (panel) => {
      if (panel === PANELS.EXPORT) this.show();
      else this.hide();
    }));
  }

  destroy() {
    this._unsub.forEach(fn => fn());
  }

  show() {
    const dslId    = state.data?.dslType ?? 'markdown';

    let exporters = {};
    try { exporters = getDSL(dslId).exporters ?? {}; } catch {}

    const { meta } = parseGlobalFrontMatter(state.currentContent ?? '');
    const layout = meta.layout;
    const isPrintableLayout = layout === 'document' || layout === 'slides';

    // In slides mode, DSL-level exporters (HTML, PDF, DOCX, text) don't apply —
    // the slide deck is the document, not a flat text stream.  Replace them with
    // a layout-level PPTX exporter (if the handler is available).
    if (layout === 'slides') {
      exporters = {};
      if (this.handlers.exportSlidesPptx) {
        const handler = this.handlers.exportSlidesPptx;
        exporters = {
          pptx: {
            label: 'PowerPoint',
            mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            ext: '.pptx',
            binary: true,
            export: async (_content) => handler(),
          },
        };
      }
    }

    this.el.innerHTML = `
      <div class="dialog-overlay" id="export-overlay">
        <div class="dialog" role="dialog" aria-modal="true">
          <div class="dialog-header">
            <h2 class="dialog-title">Export</h2>
            <button class="dialog-close" id="export-close">&times;</button>
          </div>
          <div class="dialog-body">

            <div class="export-section">
              <h3 class="export-section-title">App + document (backup)</h3>
              <p class="export-section-desc">
                One self-contained file with the app and the whole version history.
                It opens offline anywhere, and <em>Restore from a file</em> brings it back.
                Unsaved changes are saved as the next version first.
              </p>
              <div class="export-option-row">
                <div class="export-option-info">
                  <strong>${escHtml(state.instance?.backupFileName ?? 'document.html')}</strong>
                  <span class="export-option-sub">
                    ${formatCommitCount(state.vcs)} · ${escHtml(dslId)}
                  </span>
                </div>
                <button class="btn btn-primary" id="export-quine">Save to device</button>
              </div>
            </div>

            <div class="export-section">
              <h3 class="export-section-title">Format export</h3>
              <p class="export-section-desc">
                Export the document content in another format.
                Version history is not included.
              </p>
              ${isPrintableLayout ? `
                <div class="export-option-row">
                  <div class="export-option-info">
                    <strong>Print / PDF</strong>
                    <span class="export-option-sub">Exactly as rendered — uses browser print dialog</span>
                  </div>
                  <button class="btn btn-secondary" id="export-print">Print</button>
                </div>
              ` : ''}
              ${Object.entries(exporters).length === 0 && !isPrintableLayout
                ? '<p class="export-empty">No format exporters available for this DSL.</p>'
                : Object.entries(exporters).map(([key, exp]) => `
                    <div class="export-option-row">
                      <div class="export-option-info">
                        <strong>${escHtml(exp.label)}</strong>
                        <span class="export-option-sub">${escHtml(exp.mime)}</span>
                      </div>
                      <button class="btn btn-secondary export-format-btn" data-key="${key}">
                        Export ${escHtml(exp.ext)}
                      </button>
                    </div>
                  `).join('')
              }
            </div>

          </div>
          <div class="dialog-footer">
            <button class="btn btn-ghost" id="export-cancel">Close</button>
          </div>
        </div>
      </div>
    `;

    this.el.style.display = '';
    this._bindEvents(exporters);
  }

  hide() {
    this.el.innerHTML = '';
    this.el.style.display = 'none';
  }

  _bindEvents(exporters) {
    this.el.querySelector('#export-close')?.addEventListener('click', () => state.closePanel());
    this.el.querySelector('#export-cancel')?.addEventListener('click', () => state.closePanel());
    this.el.querySelector('#export-overlay')?.addEventListener('click', e => {
      if (e.target.id === 'export-overlay') state.closePanel();
    });

    this.el.querySelector('#export-print')?.addEventListener('click', () => {
      state.closePanel();
      // Close panel first, then print so the dialog doesn't appear in the printout.
      setTimeout(() => this.handlers.print?.(), 100);
    });

    // The backup = the quine (core/doc-instance.js)
    this.el.querySelector('#export-quine')?.addEventListener('click', () => {
      state.closePanel();
      state.emit('save-to-device');
    });

    // Format exports
    this.el.querySelectorAll('.export-format-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const exp = exporters[btn.dataset.key];
        if (exp) await this._exportFormat(exp, btn);
      });
    });
  }

  async _exportFormat(exp, btn) {
    const origText = btn.textContent;
    btn.disabled   = true;
    btn.textContent = 'Exporting…';

    try {
      // The title rides along for exporters that name a window/file after it.
      const result = await exp.export(state.currentContent, { title: state.title });
      if (result instanceof Blob) {
        // Format exports use title + ext only (no hash/dsl suffix needed)
        const name = slugify(state.title) + exp.ext;
        if (exp.binary) {
          // Binary export (e.g. DOCX) — download Blob directly to avoid
          // corrupting binary data through a text() round-trip.
          downloadBlob(result, name);
        } else {
          downloadFile(await result.text(), name, exp.mime);
        }
      }
      // null → e.g. PDF handled by the print dialog; nothing to do
    } catch (err) {
      alert(`Export failed: ${err.message}`);
    } finally {
      btn.disabled    = false;
      btn.textContent = origText;
    }
  }
}

// ---------------------------------------------------------------------------
// Filename helpers
// ---------------------------------------------------------------------------

/** Convert a document title to a safe, lowercase filename slug. */
function slugify(str) {
  return String(str || 'untitled')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'untitled';
}

function escHtml(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function formatCommitCount(vcs) {
  if (!vcs) return '0 commits';
  const n = Object.keys(vcs.commits).length;
  return `${n} commit${n !== 1 ? 's' : ''}`;
}
