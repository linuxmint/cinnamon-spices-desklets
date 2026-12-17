#!/usr/bin/env node
// Test runner: executes every test-*.js in this directory as an isolated
// Node process (fresh module registry per test — DatabaseManager is a
// singleton). Zero dependencies; exit code 1 on any failure.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const tests = fs.readdirSync(__dirname)
    .filter(f => f.startsWith('test-') && f.endsWith('.js'))
    .sort();

let failed = 0;
for (const t of tests) {
    const r = spawnSync(process.execPath, [path.join(__dirname, t)], { stdio: 'inherit' });
    if (r.status !== 0) failed++;
}

console.log(`\n${tests.length - failed}/${tests.length} test files passed`);
process.exit(failed ? 1 : 0);
