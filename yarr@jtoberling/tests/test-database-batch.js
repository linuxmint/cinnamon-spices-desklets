// P1 regression test: cache writes must be batched, not one full DB
// export+file-write per article (the pre-batching behaviour wrote the whole
// sqlite image N times inside a feed pass — quadratic I/O).
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { installStubs } = require('./stubs/cinnamon');

const DESKLET_DIR = path.join(__dirname, '..', 'files', 'yarr@jtoberling');

(async () => {
    const h = installStubs();
    const initSqlJs = require(path.join(DESKLET_DIR, 'sql.js'));
    const SQL = await initSqlJs();
    const DatabaseManager = require(path.join(DESKLET_DIR, 'database-manager.js'));

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yarr-batch-'));
    const dm = new DatabaseManager(dir);

    // First call creates the db file (one legitimate write); after that the
    // loop must NOT write per article anymore.
    await dm.cacheArticleData('h0', 'http://x/0', { title: 't0', description: 'd', category: '', channel: 'c', labelColor: '#fff', pubDate: '', timestamp: Date.now() });
    const writesAfterCreate = h.stats.writes;

    const N = 50;
    for (let i = 1; i <= N; i++) {
        const ok = await dm.cacheArticleData('h' + i, 'http://x/' + i, {
            title: 't' + i, description: 'd' + i, category: '', channel: 'c',
            labelColor: '#fff', pubDate: '', timestamp: Date.now(),
        });
        assert.strictEqual(ok, true, 'cacheArticleData must report success when queued');
    }
    assert.strictEqual(h.stats.writes, writesAfterCreate,
        `batched writes required: ${h.stats.writes - writesAfterCreate} extra file writes during ${N} inserts`);
    assert.strictEqual(h.errorLines().length, 0, 'no errors during batching: ' + h.errorLines()[0]);

    // End-of-pass flush persists everything in ONE write
    dm.flushAllPending();
    assert.ok(h.stats.writes > writesAfterCreate, 'flush must persist');
    const bytes = fs.readFileSync(path.join(dir, 'yarr_article_cache.db'));
    const verify = new SQL.Database(bytes);
    const rows = verify.exec("SELECT COUNT(*) FROM article_cache")[0].values[0][0];
    assert.strictEqual(rows, N + 1, `all articles persisted, got ${rows}`);

    // Shutdown path: pending changes survive cleanup() (destroy hook)
    await dm.cacheArticleData('hX', 'http://x/X', { title: 'tX', description: 'd', category: '', channel: 'c', labelColor: '#fff', pubDate: '', timestamp: Date.now() });
    dm.cleanup();
    DatabaseManager.instance = null;
    const bytes2 = fs.readFileSync(path.join(dir, 'yarr_article_cache.db'));
    const verify2 = new SQL.Database(bytes2);
    const rows2 = verify2.exec("SELECT COUNT(*) FROM article_cache")[0].values[0][0];
    assert.strictEqual(rows2, N + 2, 'cleanup() must flush pending before closing');

    fs.rmSync(dir, { recursive: true, force: true });
    console.log(`test-database-batch (P1): PASS (${N + 1} articles, writes bounded)`);
})().catch(e => { console.error('test-database-batch: FAIL -', e.message); process.exit(1); });
