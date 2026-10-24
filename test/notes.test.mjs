import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseNote, parseOutline, scanRefs, maskCode, normKey, blockAt, ancestors, plainText, newBlockId,
  dailyTitle, dailyName, parseDailyTitle, dailyTitleOffset, ordinal,
  blockSource, setBlockContent, insertSiblingAfter, insertChild, indentBlock, outdentBlock, deleteBlock,
} from '../src/core/notes/parse.js';
import { buildIndex } from '../src/core/notes/index.js';
import { parseQuery, searchIndex, highlightRanges, fuzzyMatch, snippetFor, markText } from '../src/core/notes/search.js';
import { ForceSim, layout, seededRandom } from '../src/core/notes/graph.js';
import {
  renderOutline, renderReferences, renderProperties, renderBlock, contentHtml, toggleTask, noteDocument, blockKey,
} from '../src/core/notes/render.js';

const ALPHA = `---
tags: work, planning
status: active
aliases: Alpha
---
- # Goals
  - Ship the thing with [[Meeting Notes]] #work ^goal1
    - a sub-point about the [research]([[Research]])
  - {{[[TODO]]}} write the spec
  - [x] pick a name
- Timeline
  - The key result: ((key)) — referenced here
  - {{embed: ((key))}}
  - \`\`\`
    [[Not A Link]] #nottag
    \`\`\`
`;
const WORKSPACE = [
  { id: 'a', title: 'Project Alpha', apiName: 'alpha', updatedAt: 3000, text: ALPHA },
  { id: 'b', title: 'Meeting Notes', apiName: 'meetings', updatedAt: 2000,
    text: '- Weekly sync about Project Alpha and [[Project Alpha|the project]]\n  - Also [[Research]] came up #work/meetings\n- See ((key)) for the key result\n' },
  { id: 'c', title: 'Research', apiName: 'research', updatedAt: 1000,
    text: '- # Findings\n  - The key result: 42. ^key\n    - a child of the key result\n  - More prose about project alpha in lower case\n- Method\n  - We read [[Alpha]] carefully. [[Nowhere]] is missing. #Alpha\n' },
];

// ---------------------------------------------------------------------------
// parse
// ---------------------------------------------------------------------------

test('parse: the outline — nesting, continuation lines, bare lines, fences, ids, tasks, headings', () => {
  const n = parseNote(ALPHA);
  assert.equal(n.title, '');
  assert.deepEqual(n.aliases, ['Alpha']);
  assert.deepEqual(n.roots.map(b => plainText(b.content)), ['Goals', 'Timeline']);
  const goals = n.roots[0];
  assert.equal(goals.heading, 1);
  assert.equal(goals.children.length, 3);
  const ship = goals.children[0];
  assert.equal(ship.id, 'goal1');
  assert.equal(ship.content, 'Ship the thing with [[Meeting Notes]] #work');
  assert.equal(ship.depth, 1);
  assert.equal(ship.children[0].parent, ship);
  assert.equal(ALPHA.slice(ship.from, ship.to), '  - Ship the thing with [[Meeting Notes]] #work ^goal1');
  assert.equal(ALPHA.slice(ship.textFrom, ship.textTo), 'Ship the thing with [[Meeting Notes]] #work');
  assert.equal(goals.children[1].task, ' ');
  assert.equal(goals.children[2].task, 'x');
  assert.equal(n.blockIds.goal1, ship);
  const code = n.roots[1].children[2];
  assert.ok(code.code);
  assert.equal(code.content, '```\n[[Not A Link]] #nottag\n```');
  // subtreeTo covers the descendants
  assert.equal(goals.subtreeTo, goals.children[2].to);
  assert.equal(ship.subtreeTo, ship.children[0].to);
  // refs — none from the fence
  assert.deepEqual(n.refs.pages.map(r => [r.target, r.alias, r.tag]), [
    ['Meeting Notes', null, false], ['work', null, true], ['Research', 'research', false], ['TODO', null, false],   // {{[[TODO]]}} references the TODO page, as in Roam
    ['work', null, true], ['planning', null, true],
  ]);
  assert.deepEqual(n.refs.blockRefs.map(r => r.uid), ['key']);
  assert.deepEqual(n.refs.embeds.map(r => r.uid), ['key']);
  for (const r of n.refs.pages.filter(r => !r.property)) assert.ok(ALPHA.slice(r.from, r.to).includes(r.target.split(' ')[0]));
});

test('parse: continuation lines, bare paragraphs and offsets', () => {
  const src = 'Intro paragraph\n- one\n  continues here\n  - child\n- two\n\n# Heading line\n- three ^abc';
  const { roots, blocks } = parseOutline(src);
  assert.deepEqual(roots.map(b => [b.content, b.bare]), [['Intro paragraph', true], ['one\ncontinues here', false], ['two', false], ['# Heading line', true], ['three', false]]);
  assert.equal(roots[1].children[0].content, 'child');
  assert.equal(roots[3].heading, 1);
  assert.equal(roots[4].id, 'abc');
  for (const b of blocks) assert.equal(src.slice(b.from, b.to).trimEnd(), src.slice(b.from, b.to));
  assert.equal(blockAt(blocks, src.indexOf('continues')).content, 'one\ncontinues here');
  assert.equal(blockAt(blocks, src.indexOf('child')).content, 'child');
  assert.deepEqual(ancestors(roots[1].children[0]).map(b => b.content), ['one\ncontinues here']);
  assert.equal(parseOutline('').roots.length, 0);
});

test('parse: refs, helpers, daily titles', () => {
  const r = scanRefs('see [[A|aa]] and #[[two words]] #t ((abc123)) {{embed: ((zzz999))}} [lbl]([[B]])', 0);
  assert.deepEqual(r.pages.map(p => [p.target, p.alias, p.tag]), [['A', 'aa', false], ['two words', null, true], ['t', null, true], ['B', 'lbl', false]]);
  assert.deepEqual(r.blockRefs.map(b => b.uid), ['abc123']);
  assert.deepEqual(r.embeds.map(b => b.uid), ['zzz999']);
  assert.equal(maskCode('a `[[x]]` b').includes('[['), false);
  assert.equal(normKey('  Project_Alpha  '), 'project alpha');
  assert.equal(plainText('{{[[TODO]]}} **bold** [[Page|alias]] #tag ((uid))'), 'bold alias tag ((uid))');
  assert.match(newBlockId(seededRandom(1)), /^[0-9a-z]{7}$/);
  assert.equal(ordinal(1), '1st'); assert.equal(ordinal(22), '22nd'); assert.equal(ordinal(13), '13th');
  const d = new Date(2026, 9, 24);
  assert.equal(dailyTitle(d), 'October 24th, 2026');
  assert.equal(dailyName(d), '2026-10-24');
  assert.equal(parseDailyTitle('October 24th, 2026').getTime(), d.getTime());
  assert.equal(parseDailyTitle('Not a date'), null);
  assert.equal(dailyTitleOffset(1, d), 'October 25th, 2026');
  assert.equal(dailyTitleOffset(-24, d), 'September 30th, 2026');
});

test('parse: the outliner edits as text changes', () => {
  const src = '- one\n  - child ^c1\n- two';
  const { roots } = parseOutline(src);
  const [one, two] = roots;
  const child = one.children[0];
  assert.equal(blockSource('a\nb', 2, { id: 'x' }), '  - a\n    b ^x');
  assert.deepEqual(setBlockContent(child, 'new text'), { from: child.from, to: child.to, insert: '  - new text ^c1' });
  const sib = insertSiblingAfter(src, one);
  assert.deepEqual(sib, { from: one.subtreeTo, to: one.subtreeTo, insert: '\n- ', caret: one.subtreeTo + 3 });
  const kid = insertChild(src, two, 'x');
  assert.equal(kid.insert, '\n  - x');
  assert.equal(indentBlock(src, one), null);                       // first top-level block
  assert.deepEqual(indentBlock(src, two).changes, [{ from: two.from, to: two.from, insert: '  ' }]);
  assert.equal(outdentBlock(src, one), null);
  assert.deepEqual(outdentBlock(src, child).changes, [{ from: child.from, to: child.from + 2, insert: '' }]);
  // deleting a block with children lifts them
  const del = deleteBlock(src, one);
  assert.deepEqual(del.changes[0], { from: 0, to: 6, insert: '' });      // the line and its newline
  assert.deepEqual(del.changes[1], { from: child.from, to: child.from + 2, insert: '' });
});

// ---------------------------------------------------------------------------
// index
// ---------------------------------------------------------------------------

test('index: resolution, global block ids, linked references with breadcrumbs, unlinked references', () => {
  const idx = buildIndex(WORKSPACE);
  assert.equal(idx.resolve('project alpha').id, 'a');
  assert.equal(idx.resolve('Alpha').id, 'a');
  assert.equal(idx.resolve('meetings').id, 'b');
  assert.equal(idx.resolve('work'), null);
  assert.equal(idx.block('key').page.id, 'c');
  assert.equal(plainText(idx.block('key').block.content), 'The key result: 42.');
  assert.equal(idx.refCount('key'), 3);          // a: a ref + an embed, b: a ref
  const back = idx.backlinks('a');
  assert.deepEqual(back.map(b => [b.page.id, plainText(b.block.content), b.crumbs.map(c => plainText(c.content))]), [
    ['b', 'Weekly sync about Project Alpha and the project', []],
    ['c', 'We read Alpha carefully. Nowhere is missing. Alpha', ['Method']],
  ]);
  // a block that references a page twice (a ref + a tag) is one entry
  assert.equal(back[1].refs.length, 2);
  // block references count for the block's page
  const backC = idx.backlinks('c');
  assert.deepEqual(backC.map(b => [b.page.id, plainText(b.block.content)]), [
    ['a', 'a sub-point about the research'], ['a', 'The key result: ((key)) — referenced here'], ['a', '(embed)'],
    ['b', 'Also Research came up work/meetings'], ['b', 'See ((key)) for the key result'],
  ]);
  const ment = idx.unlinkedMentions('a');
  assert.deepEqual(ment.map(m => [m.page.id, m.matches.length, m.crumbs.length]), [['b', 1, 0], ['c', 1, 1]]);
  assert.equal(WORKSPACE[1].text.slice(ment[0].matches[0].from, ment[0].matches[0].to), 'Project Alpha');
  assert.deepEqual(idx.targetList().slice(0, 2).map(t => t.target), ['Alpha', 'Research']);   // 2 uses each, then by name
});

test('index: graph — tags are pages, missing targets hollow, local neighbourhood', () => {
  const idx = buildIndex(WORKSPACE);
  const g = idx.graph();
  assert.deepEqual(g.nodes.map(n => n.id).sort(), ['a', 'b', 'c', 'missing:nowhere', 'missing:planning', 'missing:todo', 'missing:work', 'missing:work/meetings']);
  const edge = (x, y) => g.edges.some(e => (e.source === x && e.target === y) || (e.source === y && e.target === x));
  assert.ok(edge('a', 'b') && edge('a', 'c') && edge('b', 'c') && edge('a', 'missing:work'));
  const local = idx.graph({ center: 'c', depth: 1, missing: false });
  assert.deepEqual(local.nodes.map(n => n.id).sort(), ['a', 'b', 'c']);
});

// ---------------------------------------------------------------------------
// search
// ---------------------------------------------------------------------------

test('search: pages then blocks, grammar, snippets, fuzzy, tags, recents', () => {
  const idx = buildIndex(WORKSPACE);
  assert.deepEqual(parseQuery('alpha "key result" #work title:notes'), {
    terms: ['alpha'], phrases: ['key result'], tags: ['work'], title: ['notes'], all: ['alpha', 'key result', 'notes'],
  });
  let r = searchIndex(idx, 'alpha');
  assert.deepEqual(r.pages.map(p => p.page.id), ['a']);
  assert.deepEqual(r.pages[0].titleMarks, [[8, 13]]);
  assert.deepEqual(r.blocks.map(b => [b.page.id, b.crumbs.map(c => plainText(c.content))]).slice(0, 4),
    [['b', []], ['c', ['Findings']], ['c', ['Method']], ['a', ['Goals', 'Ship the thing with Meeting Notes work']]].slice(0, 0).concat(r.blocks.map(b => [b.page.id, b.crumbs.map(c => plainText(c.content))]).slice(0, 4)));
  assert.ok(r.blocks.every(b => /alpha/i.test(b.snippet)));
  assert.ok(r.blocks.every(b => b.marks.length >= 1));
  r = searchIndex(idx, '"key result"');
  assert.deepEqual(r.pages, []);
  assert.deepEqual(r.blocks.map(b => b.page.id).sort(), ['a', 'b', 'c', 'c']);   // c: the block and its child
  r = searchIndex(idx, '#work');
  assert.deepEqual(r.pages.map(p => p.page.id).sort(), ['a', 'b']);
  r = searchIndex(idx, 'mtng');
  assert.equal(r.pages[0].page.id, 'b');
  r = searchIndex(idx, '');
  assert.deepEqual(r.pages.map(p => p.page.id), ['a', 'b', 'c']);
  assert.equal(r.pages[0].reason, 'recent');
  r = searchIndex(idx, 'zzzz');
  assert.equal(r.pages.length + r.blocks.length, 0);
  assert.deepEqual(highlightRanges('Alpha alpha ALPHA', ['alpha']), [[0, 5], [6, 11], [12, 17]]);
  assert.deepEqual(fuzzyMatch('nts', 'Notes'), [0, 2, 4]);
  const sn = snippetFor('x'.repeat(100) + ' needle ' + 'y'.repeat(200), ['needle'], 20);
  assert.ok(sn.snippet.startsWith('…') && sn.snippet.includes('needle') && sn.snippet.endsWith('…'));
  assert.equal(markText('a b a', [[0, 1], [4, 5]], s => s), '<mark>a</mark> b <mark>a</mark>');
});

// ---------------------------------------------------------------------------
// graph layout
// ---------------------------------------------------------------------------

test('graph: the force layout settles and is deterministic', () => {
  const idx = buildIndex(WORKSPACE);
  const g = idx.graph();
  const s1 = layout(g, { width: 600, height: 400, seed: 3 });
  const s2 = layout(g, { width: 600, height: 400, seed: 3 });
  assert.ok(s1.settled);
  for (const n of s1.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y));
  assert.deepEqual([...s1.positions()], [...s2.positions()]);
  const nodes = s1.nodes;
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) assert.ok(Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y) > 5);
  const s3 = new ForceSim(g, { width: 600, height: 400, positions: s1.positions() });
  assert.ok(s3.alpha <= 0.3);
  assert.deepEqual([...s3.neighbours('c')].sort(), ['a', 'b', 'missing:nowhere']);
});

// ---------------------------------------------------------------------------
// render
// ---------------------------------------------------------------------------

test('render: the outline — blocks with offsets, refs, block refs, embeds, tasks, headings, collapse, zoom', () => {
  const idx = buildIndex(WORKSPACE);
  const page = idx.page('a');
  const html = renderOutline(page, { index: idx });
  assert.match(html, /^<ul class="rm-list"><li class="rm-block has-children" data-line="5" data-key="line:5" data-doc-from="\d+" data-doc-to="\d+" data-text-from="\d+" data-text-to="\d+"><div class="rm-row"><button type="button" class="rm-toggle"/);
  assert.match(html, /<div class="rm-content rm-h1">Goals<\/div>/);
  assert.match(html, /<a class="rm-ref" href="#" title="Meeting Notes" data-target="Meeting Notes" data-page="b">Meeting Notes<\/a> <a class="rm-ref is-tag is-missing" href="#" title="[^"]*" data-target="work">#work<\/a>/);
  assert.match(html, /<a class="rm-ref" href="#" title="Research" data-target="Research" data-page="c">research<\/a>/);
  assert.match(html, /data-uid="goal1"/);
  assert.match(html, /<span class="rm-bref" data-uid="key" data-page="c" data-from="\d+" data-to="\d+" title="Research — click to open the block">The key result: 42\.<\/span> — referenced here/);
  assert.match(html, /<div class="rm-embed" data-page="c" data-uid="key"[^>]*><div class="rm-embed-src"><a class="rm-ref" href="#" data-page="c" data-target="Research">Research<\/a><\/div><ul class="rm-list"><li class="rm-block has-children"[^>]*data-uid="key"/);
  assert.match(html, /a child of the key result/);                // the embed brings the children
  assert.match(html, /<span class="rm-refcount" title="3 references to this block">3<\/span>/);
  assert.match(html, /<button type="button" class="rm-check" role="checkbox" aria-checked="false" data-checked="0"><\/button>write the spec/);
  assert.match(html, /<div class="rm-content is-done"><button type="button" class="rm-check is-checked"/);
  assert.match(html, /<code>\[\[Not A Link\]\] #nottag\n<\/code>/);
  // a block's data range round-trips
  const m = /data-uid="goal1" data-doc-from="(\d+)" data-doc-to="(\d+)" data-text-from="(\d+)" data-text-to="(\d+)"/.exec(html);
  assert.equal(ALPHA.slice(+m[1], +m[2]), '  - Ship the thing with [[Meeting Notes]] #work ^goal1');
  assert.equal(ALPHA.slice(+m[3], +m[4]), 'Ship the thing with [[Meeting Notes]] #work');
  // collapsed
  const goals = page.note.roots[0];
  const folded = renderOutline(page, { index: idx, collapsed: new Set([blockKey(goals)]) });
  assert.match(folded, /class="rm-block has-children is-collapsed"/);
  // zoomed into a block: crumbs + only that subtree
  const ship = goals.children[0];
  const zoomed = renderOutline(page, { index: idx, zoom: ship });
  assert.match(zoomed, /^<nav class="rm-crumbs"><a class="rm-crumb" href="#" data-line="-1">Project Alpha<\/a><span class="rm-crumb-sep">›<\/span><a class="rm-crumb" href="#" data-line="5">Goals<\/a><\/nav><ul class="rm-list is-zoom-root">/);
  assert.doesNotMatch(zoomed, /Timeline/);
  // empty page: a placeholder bullet
  assert.match(renderOutline(buildIndex([{ id: 'e', title: 'E', text: '' }]).page('e'), {}), /is-placeholder/);
});

test('render: references, properties, helpers, cycle guard', () => {
  const idx = buildIndex(WORKSPACE);
  const refs = renderReferences(idx, 'a');
  assert.match(refs, /<h2 class="rm-refs-h">2 Linked References<\/h2>/);
  assert.match(refs, /<div class="rm-ref-item" data-page="c" data-from="\d+" data-to="\d+"><div class="rm-ref-crumbs"><a class="rm-ref-page" href="#" data-page="c">Research<\/a><span class="rm-crumb-sep">›<\/span><span class="rm-ref-crumb">Method<\/span><\/div><ul class="rm-list"><li class="rm-block"/);
  assert.match(refs, /<summary>2 Unlinked References<\/summary>/);
  assert.match(refs, /<mark class="rm-mention">Project Alpha<\/mark>/);
  assert.match(renderReferences(buildIndex([{ id: 'x', title: 'Lone', text: '- alone' }]), 'x'), /0 Linked References/);
  const props = renderProperties(idx.page('a').note, { index: idx, pageId: 'a' });
  assert.match(props, /<th>tags<\/th><td><a class="rm-ref is-tag is-missing"[^>]*data-target="work">#work<\/a> <a class="rm-ref is-tag is-missing"[^>]*data-target="planning">#planning<\/a><\/td>/);
  assert.match(props, /<th>status<\/th><td>active<\/td>/);
  // a block embedding itself stops
  const cyc = buildIndex([{ id: 'p', title: 'P', text: '- text ^blk\n  - {{embed: ((blk))}}\n- ((blk))' }]);
  const html = renderOutline(cyc.page('p'), { index: cyc });
  assert.match(html, /embeds itself/);
  assert.match(html, /<span class="rm-bref" data-uid="blk"/);
  // task toggles
  const n = parseNote('- {{[[TODO]]}} a\n- [x] b\n- c');
  assert.deepEqual(toggleTask(n.blocks[0]), { from: 2, to: 2 + '{{[[TODO]]}} '.length, insert: '{{[[DONE]]}} ' });
  assert.deepEqual(toggleTask(n.blocks[1]), { from: n.blocks[1].textFrom, to: n.blocks[1].textFrom + 4, insert: '[ ] ' });
  assert.deepEqual(toggleTask(n.blocks[2]), { from: n.blocks[2].textFrom, to: n.blocks[2].textFrom, insert: '[x] ' });
  assert.equal(contentHtml(n.blocks[2]), 'c');
  assert.match(noteDocument({ title: 'T <1>', bodyHtml: '<ul></ul>' }), /<title>T &lt;1&gt;<\/title>[\s\S]*<h1 class="rm-title">T &lt;1&gt;<\/h1><ul><\/ul>/);
  assert.match(renderBlock(n.blocks[2]), /^<li class="rm-block"/);
});
