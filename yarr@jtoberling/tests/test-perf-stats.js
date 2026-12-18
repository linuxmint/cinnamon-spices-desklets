'use strict';
/* perf-stats unit: counters, timing accumulation, formatting, reset. */
const Perf = require('../files/yarr@jtoberling/perf-stats.js');

let failed = 0;
const assert = (cond, msg) => {
    if (!cond) { console.error('FAIL:', msg); failed++; }
};

Perf.reset();
Perf.inc('ui_scheduled_events');
Perf.inc('ui_scheduled_events', 4);
assert(Perf.snapshot().ui_scheduled_events === 5, 'inc accumulates (1+4=5)');

Perf.add('ui_rebuild', 30);
Perf.add('ui_rebuild', 20);
const snap = Perf.snapshot();
assert(snap.ui_rebuild_total_ms === 50, 'add accumulates ms');
assert(snap.ui_rebuild_avg_ms === 25, 'avg computed');
assert(snap.ui_rebuild_calls === 2, 'call count tracked');

const ret = Perf.timed('noop', () => 42);
assert(ret === 42, 'timed returns fn result');
assert(Perf.snapshot().noop_calls === 1, 'timed records a call even for fast fns');

const line = Perf.formatLine();
assert(line.includes('ui_scheduled_events=5'), 'formatLine includes counts');
assert(line.includes('ui_rebuild') && line.includes('avg=25ms'), 'formatLine includes timing summary');

Perf.reset();
assert(Perf.formatLine() === '(no samples)', 'reset clears everything');

process.exit(failed ? 1 : 0);