/**
 * The file-level menu rows and the History sheet, shared by the uPub-style
 * shells ({write}, {draft}, {threads}) — one document per instance, one line
 * of versions `001` … `999` (core/doc-instance.js via upub/library.js).
 *
 * The shell provides: `lib` (ShellLibrary), `vcs`, `isDirty`, `_openSheet`,
 * `_closeSheet`, `_toast`, `setContent(text)`.
 */

import { shortHash } from '../core/hash.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The menu's file rows: Save ‹next›, Save to device (PWA), History,
 * Restore from a file, New document.  `data-act` = save · save-device ·
 * history · open-device · new.
 */
export function menuFileItems(lib) {
  const next = lib.nextVersion, latest = lib.savedVersion;
  return `
        <button data-act="save"${lib.needsSave && next ? '' : ' disabled'}>Save${next ? ` <span class="wr-menu-ver">${esc(next)}</span>` : ''}${lib.needsSave ? ' <span class="wr-menu-dot"></span>' : ''}</button>
        ${lib.isQuine ? '' : `<button data-act="save-device">Save to device${lib.backup.behind ? ' <span class="wr-menu-dot"></span>' : ''} <span class="wr-menu-ver">${esc(lib.backupFileName)}</span></button>`}
        <button data-act="history">History${latest ? ` <span class="wr-menu-ver">${esc(latest)}</span>` : ''}</button>
        <button data-act="open-device">Restore from a file…</button>
        <button data-act="new">New document${lib.isQuine ? ' (a fresh copy)' : ' (install another)'}…</button>`;
}

/** The History sheet: the pending save, the backup row, every version (Restore). */
export function openHistorySheet(shell) {
  const lib = shell.lib;
  const commits = shell.vcs.log();
  const bk = lib.backup;
  const fmtDate = (t) => new Date(t).toLocaleString(undefined,
    { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  const cur = lib.savedVersion, next = lib.nextVersion;
  let pending;
  if (lib.needsSave) {
    pending = `
      <div class="wr-pending">
        <div class="wr-pending-head"><span class="wr-node"></span>${cur ? `Changed since ${esc(cur)}` : 'Not saved yet'}</div>
        <div class="wr-pending-row">
          <input id="wr-commit-msg" type="text" placeholder="A note on this version (optional)" autocomplete="off">
          <button id="wr-commit-btn" class="wr-primary"${next ? '' : ' disabled'}>Save <b>${esc(next ?? '—')}</b></button>
        </div>
      </div>`;
  } else if (cur && bk.behind && !lib.isQuine) {
    pending = `
      <div class="wr-pending">
        <div class="wr-pending-head"><span class="wr-node"></span>${bk.onDevice ? `The device has ${esc(bk.onDevice)}` : 'Not backed up to the device yet'}</div>
        <div class="wr-pending-row">
          <span class="wr-mut">${esc(lib.backupFileName)}</span>
          <button id="wr-backup-btn" class="wr-primary">Save to device</button>
        </div>
      </div>`;
  } else {
    pending = cur ? `<div class="wr-clean">${bk.onDevice === cur ? `On the device as ${esc(lib.backupFileName)}.` : `Saved as ${esc(cur)}.`}</div>` : '';
  }

  const list = commits.length ? commits.map(c => `
      <div class="wr-commit" data-hash="${c.hash}">
        <div class="wr-commit-line">
          <span class="wr-commit-msg">${esc(c.message || '(no message)')}</span>
          <span class="wr-tag">${esc(c.tag || shortHash(c.hash))}</span>
          ${bk.onDevice && c.tag === bk.onDevice ? '<span class="wr-tag wr-exported" title="The last backup holds this version">on device</span>' : ''}
        </div>
        <div class="wr-commit-meta">${esc(c.author || '')} · ${fmtDate(c.timestamp)}</div>
        <button class="wr-restore" data-hash="${c.hash}">Restore</button>
      </div>`).join('') : '<div class="wr-clean">No versions yet.</div>';

  const modal = shell._openSheet(`
      <div class="wr-sheet-head">History</div>
      <div class="wr-sheet-body">${pending}<div class="wr-log">${list}</div></div>`, 'tall');

  modal.querySelector('#wr-commit-btn')?.addEventListener('click', async () => {
    const msg = modal.querySelector('#wr-commit-msg').value.trim();
    shell._closeSheet();
    await lib.save({ message: msg });
  });
  modal.querySelector('#wr-backup-btn')?.addEventListener('click', async () => {
    shell._closeSheet();
    await lib.saveToDevice();
  });
  modal.addEventListener('click', (e) => {
    const btn = e.target.closest('.wr-restore');
    if (!btn) return;
    const hash = btn.dataset.hash;
    if (hash === shell.vcs.headHash && !shell.isDirty) { shell._closeSheet(); return; }
    if (!confirm('Restore this version into the editor? Your current text stays in history only if saved.')) return;
    shell.setContent(shell.vcs.getContentAt(hash));
    shell._closeSheet();
    shell._toast('Restored — save to keep it');
  });
}
