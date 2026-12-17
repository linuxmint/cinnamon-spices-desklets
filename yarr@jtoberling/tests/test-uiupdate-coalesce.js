// P3 regression test: display-update bursts must coalesce into few rebuilds
// (trailing debounce + max-wait cap) instead of one full UI rebuild per 16ms
// window while a feed pass streams item events.
const assert = require('assert');
const path = require('path');
const { installStubs } = require('./stubs/cinnamon');

const DESKLET_DIR = path.join(__dirname, '..', 'files', 'yarr@jtoberling');
installStubs();
const { UIUpdateManager } = require(path.join(DESKLET_DIR, 'async-managers.js'));

const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
    // --- Case 1: burst of 30 events over ~240ms collapses to a few rebuilds ---
    let mgr = new UIUpdateManager();
    mgr.DEBOUNCE_MS = 30;
    mgr.MAX_WAIT_MS = 120;
    let calls = 0;
    mgr.setUpdateCallback(() => calls++);
    for (let i = 0; i < 30; i++) {
        mgr.scheduleUpdate();
        await sleep(8);
    }
    await sleep(mgr.DEBOUNCE_MS + 40);
    // pre-fix behaviour fires roughly every RAF window (~15 in this span);
    // post-fix the max-wait cap bounds it to ~ceil((240+30)/120)+1
    assert.ok(calls >= 1 && calls <= 7, `burst must coalesce: ${calls} rebuilds for 30 events`);

    // --- Case 2: single event -> exactly one rebuild after quiet period ---
    mgr = new UIUpdateManager();
    mgr.DEBOUNCE_MS = 30;
    mgr.MAX_WAIT_MS = 200;
    calls = 0;
    mgr.setUpdateCallback(() => calls++);
    mgr.scheduleUpdate();
    await sleep(90);
    assert.strictEqual(calls, 1, 'single event yields one rebuild');
    await sleep(60);
    assert.strictEqual(calls, 1, 'no phantom rebuilds');

    // --- Case 3: starvation cap under continuous stream ---
    mgr = new UIUpdateManager();
    mgr.DEBOUNCE_MS = 20;
    mgr.MAX_WAIT_MS = 100;
    calls = 0;
    mgr.setUpdateCallback(() => calls++);
    const t0 = Date.now();
    while (Date.now() - t0 < 350) {
        mgr.scheduleUpdate();
        await sleep(5);
    }
    await sleep(mgr.DEBOUNCE_MS + 30);
    // continuous stream: cap forces periodic progress, but far fewer than events
    assert.ok(calls >= 2 && calls <= 8, `continuous stream bounded: ${calls} rebuilds in 350ms`);

    // --- Case 4: cleanup cancels pending work ---
    mgr = new UIUpdateManager();
    mgr.DEBOUNCE_MS = 50;
    calls = 0;
    mgr.setUpdateCallback(() => calls++);
    mgr.scheduleUpdate();
    mgr.cleanup();
    await sleep(120);
    assert.strictEqual(calls, 0, 'cleanup must cancel pending rebuild');

    // --- Case 5: immediate flush bypasses a pending debounce window ---
    mgr = new UIUpdateManager();
    mgr.DEBOUNCE_MS = 200;
    calls = 0;
    mgr.setUpdateCallback(() => calls++);
    mgr.scheduleUpdate();                      // arms a pending window
    mgr.scheduleUpdate({ immediate: true });   // interactive trigger
    assert.strictEqual(calls, 1, 'immediate fires synchronously');
    await sleep(mgr.DEBOUNCE_MS + 60);
    assert.strictEqual(calls, 1, 'cancelled debounce must not fire afterwards');

    console.log(`test-uiupdate-coalesce (P3): PASS`);
    process.exit(0); // stub timers may keep the loop alive otherwise
})().catch(e => { console.error('test-uiupdate-coalesce: FAIL -', e.message); process.exit(1); });
