import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidName, suggestName, parseInstancePath, instancePath, nextVersion, cmpVersion, isVersion,
  latestVersion, backupFileName, parseBackupFileName, extractQuineData, scriptSafeJson,
  describePickedFile, restoreFromPicked, emptyData, isBlankData, backupState, normaliseData,
} from '../src/core/instance.js';

test('names: valid file-name stems that are not the PWA\'s own files', () => {
  for (const n of ['my-song', 'Report_2026', 'v1.2', 'a']) assert.ok(isValidName(n), n);
  for (const n of ['', '-x', 'x-', 'a--b', 'has space', 'index.html', 'app.js', 'x'.repeat(65), '.hidden'])
    assert.ok(!isValidName(n), n);
  assert.equal(suggestName('  My Great Song! '), 'My-Great-Song');
  assert.equal(suggestName('!!!'), '');
});

test('parseInstancePath: the name is the segment after the PWA dir', () => {
  assert.deepEqual(parseInstancePath('/pwa-abc/my-song/', 'pwa-abc'), { name: 'my-song', base: '/pwa-abc/' });
  assert.deepEqual(parseInstancePath('/x/pwa-abc/my%20song/', 'pwa-abc'), { name: null, base: '/x/pwa-abc/' });
  assert.deepEqual(parseInstancePath('/pwa-abc/', 'pwa-abc'), { name: null, base: '/pwa-abc/' });
  assert.deepEqual(parseInstancePath('/pwa-abc/index.html', 'pwa-abc'), { name: null, base: '/pwa-abc/' });
  assert.deepEqual(parseInstancePath('/other/page.html', 'pwa-abc'), { name: null, base: '/other/' });
  assert.equal(instancePath('/pwa-abc/', 'tune'), '/pwa-abc/tune/');
  assert.equal(instancePath('/pwa-abc', 'tune'), '/pwa-abc/tune/');
});

test('versions count 001 … 999 and stop', () => {
  assert.equal(nextVersion(null), '001');
  assert.equal(nextVersion('A03'), '001');          // an older scheme's tag starts over
  assert.equal(nextVersion('009'), '010');
  assert.equal(nextVersion('998'), '999');
  assert.equal(nextVersion('999'), null);
  assert.ok(!isVersion('000'));
  assert.ok(cmpVersion('010', '009') > 0);
  assert.ok(cmpVersion('001', null) > 0);
});

test('latestVersion = the highest 3-digit tag in the history', () => {
  const d = emptyData('markdown');
  assert.equal(latestVersion(d), null);
  d.commits = { a: { tag: '001' }, b: { tag: 'A07' }, c: { tag: '012' }, e: { tag: null } };
  assert.equal(latestVersion(d), '012');
  assert.deepEqual(backupState({ ...d, backup: { version: '010' } }), { latest: '012', onDevice: '010', behind: true });
  assert.deepEqual(backupState({ ...d, backup: { version: '012' } }), { latest: '012', onDevice: '012', behind: false });
});

test('backup file names round-trip, tolerating device suffixes', () => {
  assert.equal(backupFileName('tune', '007'), 'tune-007.html');
  assert.equal(backupFileName('tune', null), 'tune.html');
  assert.deepEqual(parseBackupFileName('tune-007.html'), { name: 'tune', version: '007' });
  assert.deepEqual(parseBackupFileName('tune-007 (1).html'), { name: 'tune', version: '007' });
  assert.deepEqual(parseBackupFileName('/x/y/my-song.html'), { name: 'my-song', version: null });
  assert.deepEqual(parseBackupFileName('notes-012.uni'), { name: 'notes', version: '012' });
  assert.deepEqual(parseBackupFileName('unifile.abc.html'), { name: null, version: null });
  assert.deepEqual(parseBackupFileName('My Notes.txt'), { name: 'My-Notes', version: null });
});

test('quine data: embedded safely, read back out', () => {
  const data = { ...emptyData('markdown'), currentContent: 'a </script><b>x</b>  ' };
  const html = `<html><body><script id="unifile-data" type="application/json">\n${scriptSafeJson(data)}\n</script><script>x</script></body></html>`;
  assert.ok(!scriptSafeJson(data).includes('</script>'));
  assert.deepEqual(extractQuineData(html), data);
  assert.equal(extractQuineData('<html>no data</html>'), null);
});

test('describePickedFile: a quine, a .unifile.json, plain text', () => {
  const data = { ...emptyData('abcjs', { name: 'tune' }), currentContent: 'X:1' };
  const q = describePickedFile(`<script id="unifile-data" type="application/json">${scriptSafeJson(data)}</script>`, 'tune-004.html');
  assert.equal(q.data.currentContent, 'X:1');
  assert.equal(q.name, 'tune');
  assert.equal(q.version, '004');
  const j = describePickedFile(JSON.stringify(data), 'old.unifile.json');
  assert.equal(j.text, 'X:1');
  const t = describePickedFile('just text', 'draft.txt');
  assert.equal(t.data, null);
  assert.equal(t.text, 'just text');
  assert.equal(t.name, 'draft');
});

test('restoreFromPicked: a backup replaces the document (renamed to this instance); text is a working change', () => {
  const cur = { ...emptyData('abcjs', { name: 'here' }), currentContent: 'old', commits: { a: { tag: '001' } } };
  const backup = describePickedFile(JSON.stringify({ ...emptyData('abcjs', { name: 'there' }), currentContent: 'new' }), 'there-002.unifile.json');
  const r = restoreFromPicked(cur, backup, { app: 'abcjs', name: 'here' });
  assert.equal(r.replaced, true);
  assert.equal(r.data.apiName, 'here');
  assert.equal(r.data.currentContent, 'new');
  const t = restoreFromPicked(cur, describePickedFile('typed', 'x.txt'), { app: 'abcjs', name: 'here' });
  assert.equal(t.replaced, false);
  assert.equal(t.data.currentContent, 'typed');
  assert.deepEqual(t.data.commits, cur.commits);
  assert.throws(() => restoreFromPicked(cur, describePickedFile(JSON.stringify(emptyData('markdown')), 'a.json'), { app: 'abcjs' }));
});

test('isBlankData: no history and no text', () => {
  assert.ok(isBlankData(emptyData('markdown')));
  assert.ok(isBlankData({ ...emptyData('markdown'), currentContent: '  \n' }));
  assert.ok(!isBlankData({ ...emptyData('markdown'), currentContent: 'x' }));
  assert.ok(!isBlankData({ ...emptyData('markdown'), commits: { a: {} } }));
  assert.equal(normaliseData({ detachedHead: 'h', currentContent: 'k' }, 'upub').detachedHead, null);
});
