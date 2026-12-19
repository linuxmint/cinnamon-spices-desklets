// P2 regression test: cleanupOldRecords must prune stale rows per retention
// setting (was a no-op stub while the hourly timer called it), persist the
// result, and never throw on missing/empty databases.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { installStubs } = require('./stubs/cinnamon');

const DESKLET_DIR = path.join(__dirname, '..', 'files', 'yarr@jtoberling');
const DAY_MS = 86400000;

(async () => {
    const h = installStubs();
    const initSqlJs = require(path.join(DESKLET_DIR, 'sql.js'));
    const SQL = await initSqlJs();
    const DatabaseManager = require(path.join(DESKLET_DIR, 'database-manager.js'));

    const now = Date.now();
    const mkDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'yarr-clean-'));

    // --- Case A: default-ish 180d retention prunes only the old rows ---
    let dir = mkDir();
    let cache = new SQL.Database();
    cache.run(`CREATE TABLE IF NOT EXISTS article_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT, article_hash TEXT UNIQUE NOT NULL,
        article_link TEXT NOT NULL, title TEXT, description TEXT, category TEXT,
        channel TEXT, labelColor TEXT, pubDate TEXT, timestamp INTEGER,
        last_accessed INTEGER, ai_response TEXT, provider TEXT, model TEXT)`);
    cache.run(`INSERT INTO article_cache (article_hash, article_link, timestamp, last_accessed) VALUES
        ('old1','http://x/o1',${now - 200 * DAY_MS},${Math.floor((now - 200 * DAY_MS) / 1000)}),
        ('old2','http://x/o2',${now - 400 * DAY_MS},${Math.floor((now - 400 * DAY_MS) / 1000)}),
        ('fresh','http://x/f',${now - 5 * DAY_MS},${Math.floor((now - 5 * DAY_MS) / 1000)})`);
    fs.writeFileSync(path.join(dir, 'yarr_article_cache.db'), Buffer.from(cache.export()));

    let dm = new DatabaseManager(dir);
    let pruned = await dm.cleanupOldRecords(180);
    assert.strictEqual(pruned, 2, 'exactly the two >180d rows pruned, got ' + pruned);
    let back = new SQL.Database(fs.readFileSync(path.join(dir, 'yarr_article_cache.db')));
    let hashes = back.exec("SELECT article_hash FROM article_cache ORDER BY article_hash")[0].values.map(r => r[0]);
    assert.deepStrictEqual(hashes, ['fresh'], 'only fresh row survives on disk');
    dm.cleanup(); DatabaseManager.instance = null;
    fs.rmSync(dir, { recursive: true, force: true });

    // --- Case B: custom retention (30d) also removes a 100d-old row ---
    dir = mkDir();
    cache = new SQL.Database();
    cache.run(`CREATE TABLE IF NOT EXISTS article_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT, article_hash TEXT UNIQUE NOT NULL,
        article_link TEXT NOT NULL, title TEXT, description TEXT, category TEXT,
        channel TEXT, labelColor TEXT, pubDate TEXT, timestamp INTEGER,
        last_accessed INTEGER, ai_response TEXT, provider TEXT, model TEXT)`);
    cache.run(`INSERT INTO article_cache (article_hash, article_link, timestamp, last_accessed) VALUES
        ('mid','http://x/m',${now - 100 * DAY_MS},${Math.floor((now - 100 * DAY_MS) / 1000)})`);
    fs.writeFileSync(path.join(dir, 'yarr_article_cache.db'), Buffer.from(cache.export()));
    dm = new DatabaseManager(dir);
    pruned = await dm.cleanupOldRecords(30);
    assert.strictEqual(pruned, 1, 'retention respected (30d prunes 100d row)');
    dm.cleanup(); DatabaseManager.instance = null;
    fs.rmSync(dir, { recursive: true, force: true });

    // --- Case C: read-status pruning ---
    dir = mkDir();
    let rd = new SQL.Database();
    rd.run(`CREATE TABLE IF NOT EXISTS read_articles (id TEXT PRIMARY KEY, timestamp INTEGER)`);
    rd.run(`CREATE TABLE IF NOT EXISTS read_status (id INTEGER PRIMARY KEY AUTOINCREMENT, article_hash TEXT UNIQUE NOT NULL, read_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
    rd.run(`INSERT INTO read_articles VALUES ('oldr',${now - 200 * DAY_MS}),('freshr',${now})`);
    fs.writeFileSync(path.join(dir, 'yarr_read_status.db'), Buffer.from(rd.export()));
    dm = new DatabaseManager(dir);
    await dm.cleanupOldRecords(180);
    back = new SQL.Database(fs.readFileSync(path.join(dir, 'yarr_read_status.db')));
    let ids = back.exec("SELECT id FROM read_articles")[0].values.map(r => r[0]);
    assert.deepStrictEqual(ids, ['freshr'], 'read_articles pruned');
    dm.cleanup(); DatabaseManager.instance = null;
    fs.rmSync(dir, { recursive: true, force: true });

    // --- Case D: empty dir / no databases -> no throw ---
    dir = mkDir();
    dm = new DatabaseManager(dir);
    const res = await dm.cleanupOldRecords(180); // creates dbs, prunes nothing
    assert.ok(res === 0 || typeof res === 'number', 'graceful on empty state');
    dm.cleanup(); DatabaseManager.instance = null;
    fs.rmSync(dir, { recursive: true, force: true });

    console.log('test-cleanup-old-records (P2): PASS');
})().catch(e => { console.error('test-cleanup-old-records: FAIL -', e.message); process.exit(1); });
