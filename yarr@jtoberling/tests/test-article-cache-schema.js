// Regression test for the #1977 root cause: article_cache CREATE TABLE lacked
// last_accessed while INSERT/SELECT referenced it -> every cache write failed
// on fresh databases since v2.1.0 (#1551 introduced the column references).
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

    // --- Case 1: fresh database, cache write must succeed ---
    const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'yarr-schema1-'));
    const dm1 = new DatabaseManager(dir1);
    const ok1 = await dm1.cacheArticleData('h1', 'http://x/1', {
        title: 't', description: 'd', category: '', channel: 'c',
        labelColor: '#fff', pubDate: '', timestamp: Date.now(),
    });
    assert.strictEqual(ok1, true, 'fresh-db cache write must succeed');
    const errs1 = h.errorLines();
    assert.strictEqual(errs1.length, 0, 'no errors expected, got: ' + errs1.join(' | '));

    // Read paths must work too (they SELECT last_accessed)
    const cached = await dm1.getArticleFromCache('h1');
    assert.ok(cached && cached.title === 't', 'getArticleFromCache must return the row');
    const isC = await dm1.isArticleCached('h1');
    assert.strictEqual(isC.isCached, true, 'isArticleCached must see the row');
    assert.strictEqual(h.errorLines().length, 0, 'read paths error-free');
    fs.rmSync(dir1, { recursive: true, force: true });

    // --- Case 2: legacy database without the column migrates on open ---
    DatabaseManager.instance = null; // singleton reset between cases
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'yarr-schema2-'));
    const legacy = new SQL.Database();
    legacy.run(`CREATE TABLE IF NOT EXISTS article_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        article_hash TEXT UNIQUE NOT NULL,
        article_link TEXT NOT NULL,
        title TEXT, description TEXT, category TEXT, channel TEXT,
        labelColor TEXT, pubDate TEXT, timestamp INTEGER,
        ai_response TEXT, provider TEXT, model TEXT
    )`); // pre-fix schema: NO last_accessed
    fs.writeFileSync(path.join(dir2, 'yarr_article_cache.db'), Buffer.from(legacy.export()));
    const dm2 = new DatabaseManager(dir2);
    const ok2 = await dm2.cacheArticleData('h2', 'http://x/2', {
        title: 't2', description: 'd2', category: '', channel: 'c',
        labelColor: '#fff', pubDate: '', timestamp: Date.now(),
    });
    assert.strictEqual(ok2, true, 'migrated legacy db must accept cache writes');
    // Migration must persist: flush pending (batched writes), then reopen from disk
    dm2.flushAllPending();
    const bytes = fs.readFileSync(path.join(dir2, 'yarr_article_cache.db'));
    const verify = new SQL.Database(bytes);
    const cols = verify.exec("PRAGMA table_info(article_cache)")[0].values.map(r => r[1]);
    assert.ok(cols.includes('last_accessed'), 'last_accessed persisted to disk');
    fs.rmSync(dir2, { recursive: true, force: true });

    console.log('test-article-cache-schema (#1977 root cause): PASS');
})().catch(e => { console.error('test-article-cache-schema: FAIL -', e.message); process.exit(1); });
