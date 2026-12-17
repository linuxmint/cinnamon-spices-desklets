// Unit tests for logger.js: error de-duplication (#1977) and Error formatting.
const assert = require('assert');
const path = require('path');
const { installStubs } = require('./stubs/cinnamon');

const DESKLET_DIR = path.join(__dirname, '..', 'files', 'yarr@jtoberling');

const h = installStubs();
const L = require(path.join(DESKLET_DIR, 'logger.js'));
h.reset(); // drop module-load diagnostics

// 1. Identical errors inside the window are emitted once
for (let i = 0; i < 100; i++) L.error('Failed to cache article data:', {});
assert.strictEqual(h.errorLines().length, 1, '100 identical errors must produce 1 line');
assert.ok(h.errorLines()[0].includes('Failed to cache article data:'), 'message preserved');

// 2. After the window expires, repeats fold into one summary line
const realNow = Date.now;
let t = realNow();
Date.now = () => (t += 31000);
L.error('Failed to cache article data:', {});
Date.now = realNow;
assert.strictEqual(h.errorLines().length, 2, 'second emission after window');
assert.ok(/suppressed 99 identical errors/.test(h.errorLines()[1]), 'summary count: ' + h.errorLines()[1]);

// 3. Error objects format as "Name: message", never "{}"
h.reset();
L.error('ctx:', new TypeError('disk full'));
assert.strictEqual(h.errorLines()[0], '[Yarr Error] ctx: TypeError: disk full');

// 4. Distinct messages are independent
h.reset();
L.error('a', {}); L.error('b', {}); L.error('a', {});
assert.strictEqual(h.errorLines().length, 2, 'dedupe is per-message');

console.log('test-logger: PASS');
