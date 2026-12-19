/*
 * perf-stats.js — tiny in-process performance counters for IRL diagnosis.
 * Pure module (no GI imports) so it stays headless-testable.
 * Usage from other modules:
 *   const Perf = require('./perf-stats.js');
 *   Perf.inc('ui_rebuilds');
 *   const t0 = Date.now(); ...work...; Perf.add('ui_rebuild_ms', Date.now() - t0);
 *   Logger.info('[Yarr PERF] ' + Perf.formatLine());
 */
'use strict';

const Var = {
    COUNTS: {},   // name -> accumulated integer
    SUMS_MS: {},  // name -> accumulated milliseconds
    CALLS: {},    // name -> invocation count (for averages)
};

function inc(name, n) {
    Var.COUNTS[name] = (Var.COUNTS[name] || 0) + (n === undefined ? 1 : n);
}

function add(name, ms) {
    Var.SUMS_MS[name] = (Var.SUMS_MS[name] || 0) + ms;
    Var.CALLS[name] = (Var.CALLS[name] || 0) + 1;
}

function timed(name, fn) {
    const t0 = Date.now();
    try {
        return fn();
    } finally {
        add(name, Date.now() - t0);
    }
}

function snapshot() {
    const out = {};
    for (const k of Object.keys(Var.COUNTS)) out[k] = Var.COUNTS[k];
    for (const k of Object.keys(Var.SUMS_MS)) {
        out[k + '_total_ms'] = Var.SUMS_MS[k];
        out[k + '_avg_ms'] = Var.CALLS[k] ? Math.round(Var.SUMS_MS[k] / Var.CALLS[k]) : 0;
        out[k + '_calls'] = Var.CALLS[k];
    }
    return out;
}

function formatLine() {
    const parts = [];
    for (const k of Object.keys(Var.COUNTS)) parts.push(`${k}=${Var.COUNTS[k]}`);
    for (const k of Object.keys(Var.SUMS_MS)) {
        const avg = Var.CALLS[k] ? Math.round(Var.SUMS_MS[k] / Var.CALLS[k]) : 0;
        parts.push(`${k}: n=${Var.CALLS[k]} tot=${Var.SUMS_MS[k]}ms avg=${avg}ms`);
    }
    return parts.join(' ') || '(no samples)';
}

function reset() {
    Var.COUNTS = {};
    Var.SUMS_MS = {};
    Var.CALLS = {};
}

module.exports = { inc, add, timed, snapshot, formatLine, reset };