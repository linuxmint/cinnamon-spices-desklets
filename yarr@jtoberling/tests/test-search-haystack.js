// P4 regression test: search filtering must use a precomputed, tag-stripped,
// lowercase haystack per item instead of re-lowercasing raw HTML descriptions
// on every display rebuild (the old inline filter was the slow Search path).
const assert = require('assert');
const path = require('path');
const { installStubs } = require('./stubs/cinnamon');

const DESKLET_DIR = path.join(__dirname, '..', 'files', 'yarr@jtoberling');
installStubs();
const { Utilities } = require(path.join(DESKLET_DIR, 'utilities.js'));

// --- Correctness ---
const item = { title: 'Hello World', description: '<p>Some <b>bold</b> text</p>' };
assert.strictEqual(Utilities.matchesSearch(item, 'hello'), true, 'title match, case-insensitive');
assert.strictEqual(Utilities.matchesSearch(item, 'BOLD'), true, 'desc match after tag strip');
assert.strictEqual(Utilities.matchesSearch(item, 'some bold text'), true, 'whitespace-collapsed match');
assert.strictEqual(Utilities.matchesSearch(item, '<b>'), false, 'markup must not match (tags stripped)');
assert.strictEqual(Utilities.matchesSearch(item, 'nope'), false);
assert.strictEqual(Utilities.matchesSearch(item, ''), true, 'empty query = no filter');
assert.strictEqual(Utilities.matchesSearch(item, null), true);

// --- Invalidation on mutation (cached-article restore path mutates fields) ---
item.description = '<i>changed content here</i>';
item.title = 'New Title';
assert.strictEqual(Utilities.matchesSearch(item, 'hello'), false, 'stale term gone after mutation');
assert.strictEqual(Utilities.matchesSearch(item, 'new title'), true, 'new term matched');
assert.strictEqual(Utilities.matchesSearch(item, 'changed content'), true);

// --- Cap: huge descriptions stay bounded ---
const big = { title: 'x', description: '<div>' + 'a'.repeat(500000) + '</div>' };
const hay = Utilities.buildSearchHaystack(big);
assert.ok(hay.length <= Utilities.SEARCH_HAYSTACK_MAX, 'haystack capped at ' + Utilities.SEARCH_HAYSTACK_MAX);

// --- Perf guard: cached haystacks vs naive per-query lowercasing ---
const items = [];
for (let i = 0; i < 50; i++) {
    items.push({ title: 'Article ' + i, description: '<p>' + ('lorem ipsum dolor sit amet '.repeat(700)) + '</p>' });
}
const queries = ['ipsum', 'amet', 'Article 7', 'dolor', 'xyz-none'];
// warm caches (as a real session would after first keystroke batch)
items.forEach(it => queries.forEach(q => Utilities.matchesSearch(it, q)));
const t0 = process.hrtime.bigint();
for (let r = 0; r < 20; r++) {
    for (const it of items) {
        for (const q of queries) Utilities.matchesSearch(it, q);
    }
}
const elapsedMs = Number(process.hrtime.bigint() - t0) / 1e6;
// naive baseline would lowercase ~50*20KB strings 100x per round (~100MB/round)
assert.ok(elapsedMs < 300, 'perf guard: 10k cached lookups took ' + elapsedMs.toFixed(1) + 'ms (limit 300ms)');

console.log(`test-search-haystack (P4): PASS (10k cached lookups in ${elapsedMs.toFixed(1)}ms)`);
