// Smoke test: every headless (non-UI) module must load cleanly under the
// Cinnamon stubs. Catches syntax errors and bad imports at load time.
const path = require('path');
const { installStubs } = require('./stubs/cinnamon');

const DESKLET_DIR = path.join(__dirname, '..', 'files', 'yarr@jtoberling');
installStubs();

// NOTE: database-managers.js is deliberately NOT listed: it is dead code no
// module requires, and it throws at load time (extends AsyncDatabaseManager,
// which async-managers.js never exports). Tracked separately.
const MODULES = [
    'logger', 'utilities', 'feed-processors', 'async-managers',
    'favorites-managers', 'fromXML', 'article-management', 'ai-managers',
    'search-managers', 'database-manager',
];

for (const m of MODULES) {
    const mod = require(path.join(DESKLET_DIR, m + '.js'));
    // Class-only modules (e.g. database-manager) export a function
    if (!mod || (typeof mod !== 'object' && typeof mod !== 'function')) {
        throw new Error(m + ': no exports');
    }
}
console.log('test-modules-smoke: PASS (' + MODULES.length + ' modules)');
