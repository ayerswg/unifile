import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parse, serialize, addThread, addComment, tasksOf, toggleTask, threadTasks, taskCounts,
  retiresAt, isRetired, onBand, openSpot, hueAt, colorAt, isoStamp, NAME_MAX,
} from '../src/core/threads/model.js';
import { renderComment, inline, asUrl, linkSelection, plainText, editorHtml } from '../src/core/threads/markdown.js';

const DOC = `# Roof
spectrum: 0.12
opened: 2026-12-01T10:00:00Z
owner: me

## 2026-12-01T10:00:00Z
Called the contractor.
- [ ] get a quote
- [x] photos

## 2026-12-02T09:30:00Z
\\# not a heading
\`\`\`
# inside a fence
\`\`\`

# Taxes
spectrum: 0.8
opened: 2026-11-20T08:00:00Z
done: 2026-12-03T14:00:00Z

## 2026-11-20T08:00:00Z
[ ] file the forms
`;

test('parse: threads, settings, comments, escapes', () => {
  const m = parse(DOC);
  assert.equal(m.threads.length, 2);
  const [roof, taxes] = m.threads;
  assert.equal(roof.name, 'Roof');
  assert.equal(roof.spectrum, 0.12);
  assert.equal(roof.opened, Date.parse('2026-12-01T10:00:00Z'));
  assert.deepEqual(roof.extra, [['owner', 'me']]);
  assert.equal(roof.comments.length, 2);
  assert.equal(roof.comments[1].body, '# not a heading\n```\n# inside a fence\n```');
  assert.equal(taxes.done, Date.parse('2026-12-03T14:00:00Z'));
});

test('serialize round-trips and orders threads by spectrum', () => {
  const m = parse(DOC);
  const text = serialize(m);
  assert.equal(serialize(parse(text)), text);
  assert.ok(text.indexOf('# Roof') < text.indexOf('# Taxes'));
  assert.match(text, /^\\# not a heading$/m);
  assert.match(text, /^# inside a fence$/m);     // fences are left alone
  m.threads[1].spectrum = 0.01;
  const moved = serialize(m);
  assert.ok(moved.indexOf('# Taxes') < moved.indexOf('# Roof'));
});

test('a ## line that is not a time is body text', () => {
  const m = parse('# A\nopened: 2026-01-01T00:00:00Z\n\n## 2026-01-01T00:00:00Z\n## hello\n');
  assert.equal(m.threads[0].comments.length, 1);
  assert.equal(m.threads[0].comments[0].body, '## hello');
  assert.equal(serialize(parse(serialize(m))), serialize(m));
});

test('addThread / addComment keep keys unique', () => {
  const m = parse('');
  const now = Date.parse('2026-12-08T12:00:00.400Z');
  const a = addThread(m, { name: 'A very long thread name that goes on', now });
  const b = addThread(m, { name: 'B', now });
  assert.equal(a.name.length, NAME_MAX);
  assert.notEqual(a.opened, b.opened);
  assert.equal(a.spectrum, 0.5);
  assert.equal(b.spectrum, 0.25);
  const c1 = addComment(a, 'one', now);
  const c2 = addComment(a, 'two', now);
  assert.equal(c2.at - c1.at, 1000);
  assert.equal(serialize(parse(serialize(m))), serialize(m));
});

test('openSpot picks the widest gap', () => {
  assert.equal(openSpot([]), 0.5);
  assert.equal(openSpot([{ spectrum: 0.5 }]), 0.25);
  assert.equal(openSpot([{ spectrum: 0.1 }, { spectrum: 0.2 }]), 0.6);
});

test('tasks: found, toggled, counted', () => {
  const body = 'intro\n- [ ] one\n[x] two\n```\n[ ] not a task\n```\n1. [ ] three';
  const ts = tasksOf(body);
  assert.deepEqual(ts.map(t => [t.text, t.done]), [['one', false], ['two', true], ['three', false]]);
  assert.equal(toggleTask(body, 1), body.replace('[x] two', '[ ] two'));
  assert.equal(toggleTask(body, 2), body.replace('1. [ ] three', '1. [x] three'));
  const m = parse(DOC);
  assert.deepEqual(taskCounts(m.threads[0]), { open: 1, total: 2 });
  assert.equal(threadTasks(m.threads[0])[0].at, Date.parse('2026-12-01T10:00:00Z'));
});

test('completion: three full days, then off the band', () => {
  const done = new Date(2026, 11, 7, 14, 0).getTime();     // Mon 7 Dec 14:00 local
  assert.equal(retiresAt(done), new Date(2026, 11, 11).getTime());  // Fri 00:00
  const t = { done, spectrum: 0.3, opened: 1 };
  assert.equal(isRetired(t, new Date(2026, 11, 10, 23, 59).getTime()), false);
  assert.equal(isRetired(t, new Date(2026, 11, 11, 0, 0).getTime()), true);
  assert.equal(onBand([t, { done: null, spectrum: 0.1, opened: 2 }], retiresAt(done)).length, 1);
});

test('colours run red → violet', () => {
  assert.equal(hueAt(0), 0);
  assert.equal(hueAt(1), 270);
  assert.match(colorAt(0.5), /^hsl\(135 /);
});

test('isoStamp drops milliseconds', () => {
  assert.equal(isoStamp(Date.parse('2026-12-08T12:00:00.400Z')), '2026-12-08T12:00:00Z');
});

test('urls and paste-to-link', () => {
  assert.equal(asUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(asUrl('www.example.com'), 'https://www.example.com');
  assert.equal(asUrl('example.co.uk/path'), 'https://example.co.uk/path');
  assert.equal(asUrl('hello world'), null);
  assert.equal(asUrl('javascript:alert(1)'), null);
  assert.equal(asUrl('notes.txt'), null);
  assert.equal(linkSelection('the docs', 'https://x.io/d'), '[the docs](https://x.io/d)');
  assert.equal(linkSelection('', 'https://x.io/d'), null);
  assert.equal(linkSelection('a [b]', 'x.io'), '[a \\[b\\]](https://x.io)');
});

test('markdown: inline, escaping, links', () => {
  assert.equal(inline('**b** *i* ~~s~~ `c*d`'), '<strong>b</strong> <em>i</em> <del>s</del> <code>c*d</code>');
  assert.equal(inline('<script>'), '&lt;script&gt;');
  assert.equal(inline('[x](javascript:alert(1))'), '[x](javascript:alert(1))'.replace(/</g, '&lt;'));
  assert.match(inline('see https://a.com/x.'), /<a href="https:\/\/a\.com\/x"[^>]*>https:\/\/a\.com\/x<\/a>\./);
  assert.match(inline('[a \\[b\\]](https://x.io)'), /<a href="https:\/\/x\.io"[^>]*>a \[b\]<\/a>/);
  assert.equal(inline('snake_case_name'), 'snake_case_name');
});

test('markdown: blocks, tasks and images', () => {
  const html = renderComment('para one\nline two\n\n- a\n- b\n\n- [ ] t1\n- [x] t2\n\n> quoted\n\n![pic](p.png) ![gone](q.png)',
    { imageSrc: (n) => n === 'p.png' ? 'data:image/png;base64,AA' : null });
  assert.match(html, /<p>para one<br>line two<\/p>/);
  assert.match(html, /<ul><li>a<\/li><li>b<\/li><\/ul>/);
  assert.match(html, /<li class="th-task" data-task="0"[^>]*>.*t1/);
  assert.match(html, /<li class="th-task done" data-task="1"/);
  assert.match(html, /<blockquote><p>quoted<\/p><\/blockquote>/);
  assert.match(html, /<img class="th-img" src="data:image\/png;base64,AA"/);
  assert.match(html, /th-img-missing" data-asset="q\.png" data-alt="gone">gone</);
  assert.equal(plainText('- [ ] **call** [Bob](https://b.co)'), 'call Bob');
});

test('editorHtml: one div per line, lists, tasks, quotes, code', () => {
  const html = editorHtml('hi **there**\n\n- a\n- [ ] t\n- [x] u\n> q\n```\nx < y\n```');
  assert.equal(html, '<div>hi <strong>there</strong></div><div><br></div><ul><li>a</li></ul>'
    + '<ul class="th-ed-tasks"><li data-done="false">t</li><li data-done="true">u</li></ul>'
    + '<blockquote><div>q</div></blockquote><pre>x &lt; y</pre>');
  assert.equal(editorHtml(''), '<div><br></div>');
});

// ── note references + search ────────────────────────────────────────────────

import { noteRef, parseNoteRef, refFromText, findNote, compactStamp, parseCompact } from '../src/core/threads/model.js';
import { searchNotes, searchThreads, parseTerms, snippet, termRanges, markHtml, noteText, fold } from '../src/core/threads/search.js';

test('note references: token, parse, paste forms, lookup', () => {
  const m = parse(DOC);
  const roof = m.threads.find(t => t.name === 'Roof');
  const c = roof.comments[1];
  const tok = noteRef(roof, c);
  assert.equal(tok, 'crystal:20261201T100000Z/20261202T093000Z');
  assert.equal(parseCompact(compactStamp(c.at)), c.at);
  assert.deepEqual(parseNoteRef(tok), { thread: roof.opened, at: c.at, token: tok });
  assert.equal(parseNoteRef('crystal:2026/x'), null);
  assert.equal(refFromText(` ${tok} `), tok);
  assert.equal(refFromText(`https://dev.unifile.app/pwa-thr/#${tok}`), tok);
  assert.equal(refFromText(`see ${tok}`), null);
  assert.equal(refFromText('https://example.com'), null);
  assert.equal(findNote(m, tok).comment, c);
  assert.equal(findNote(m, 'crystal:20200101T000000Z/20200101T000000Z').thread, null);
});

test('note references render as a card on their own line, a chip inline', () => {
  const tok = 'crystal:20261201T100000Z/20261202T093000Z';
  const seen = [];
  const renderRef = (ref, { block }) => { seen.push([ref.token, block]); return block ? '<div class="card"></div>' : '<a class="chip"></a>'; };
  const html = renderComment(`see ${tok} here\n${tok}\nafter`, { renderRef });
  assert.match(html, /<p>see <a class="chip"><\/a> here<\/p><div class="card"><\/div><p>after<\/p>/);
  assert.deepEqual(seen, [[tok, false], [tok, true]]);
  // without a renderer it is plain text; inside a URL's hash it is left alone
  assert.match(renderComment(tok), /<p>crystal:/);
  assert.doesNotMatch(inline(`https://x.app/#${tok}`, { renderRef }), /chip/);
  assert.equal(plainText(`see ${tok}`), 'see ↪');
});

test('search: terms, folding, snippets, marks', () => {
  assert.deepEqual(parseTerms('Roof  "get a" roof'), ['roof', 'get a']);
  assert.equal(fold('Café'), 'cafe');
  assert.deepEqual(termRanges('a Roof roof', ['roof']), [[2, 6], [7, 11]]);
  const long = 'word '.repeat(40) + 'needle ' + 'tail '.repeat(40);
  const s = snippet(long, ['needle']);
  assert.ok(s.text.startsWith('…') && s.text.endsWith('…'));
  assert.equal(s.text.slice(s.marks[0][0], s.marks[0][1]), 'needle');
  assert.equal(markHtml('a <b> c', [[2, 5]]), 'a <mark>&lt;b&gt;</mark> c');
  assert.equal(noteText('**Called** the [contractor](https://x.com).\n- [ ] get a quote'), 'Called the contractor.\nget a quote');
});

test('search: message level, every term in the note or its crystal name, newest first', () => {
  const m = parse(DOC);
  const hits = searchNotes(m, 'quote');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].thread.name, 'Roof');
  assert.match(markHtml(hits[0].snippet.text, hits[0].snippet.marks), /<mark>quote<\/mark>/);
  assert.equal(searchNotes(m, 'roof quote').length, 1);         // "roof" from the crystal's name
  assert.equal(searchNotes(m, 'roof').length, 2);
  assert.ok(searchNotes(m, 'roof')[0].comment.at > searchNotes(m, 'roof')[1].comment.at);
  assert.equal(searchNotes(m, 'nothing-like-this').length, 0);
  assert.equal(searchNotes(m, '  ').length, 0);
  assert.deepEqual(searchThreads(m, 'tax').map(t => t.name), ['Taxes']);
});
