// Regression test for linuxmint/cinnamon-spices-desklets#1977:
// a failing article-cache write must not flood the session log.
// Seeds a valid-but-schema-less sqlite file as yarr_article_cache.db in a
// read-only dir, then runs N cacheArticleData calls like a feed refresh.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { installStubs } = require('./stubs/cinnamon');

const DESKLET_DIR = path.join(__dirname, '..', 'files', 'yarr@jtoberling');
const N = 50;

(async () => {
    const h = installStubs();

    // Seed corrupt cache DB: valid sqlite, but WITHOUT the article_cache table
    const initSqlJs = require(path.join(DESKLET_DIR, 'sql.js'));
    const SQL = await initSqlJs();
    const seed = new SQL.Database();
    seed.run('CREATE TABLE decoy (x INTEGER)');
    const bytes = Buffer.from(seed.export());

    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yarr-1977-'));
    const dbPath = path.join(targetDir, 'yarr_article_cache.db');
    fs.writeFileSync(dbPath, bytes);
    fs.chmodSync(targetDir, 0o555); // read-only: persistence cannot succeed

    const DatabaseManager = require(path.join(DESKLET_DIR, 'database-manager.js'));
    const dm = new DatabaseManager(targetDir);

    let successes = 0;
    for (let i = 0; i < N; i++) {
        const ok = await dm.cacheArticleData('hash' + i, 'http://example.com/' + i, {
            title: 't' + i, description: 'd', category: '', channel: 'c',
            labelColor: '#fff', pubDate: '', timestamp: Date.now(),
        });
        if (ok) successes++;
    }
    assert.strictEqual(successes, 0, 'no article may report cached when writes fail');

    const errs = h.errorLines();
    // Pre-fix behaviour: one line per article (N lines, message "{}").
    // Post-fix: identical messages collapse to a single line per window.
    assert.ok(errs.length <= 2, `error flood: ${errs.length} lines for ${N} articles`);
    // The underlying cause must be visible, not swallowed as "{}"
    assert.ok(/no such table/.test(errs.join('\n')), 'root cause hidden: ' + errs[0]);

    fs.chmodSync(targetDir, 0o755);
    fs.rmSync(targetDir, { recursive: true, force: true });
    console.log(`test-database-manager-flood (#1977): PASS (${N} articles -> ${errs.length} error line(s))`);
})().catch(e => { console.error('test-database-manager-flood: FAIL -', e.message); process.exit(1); });
