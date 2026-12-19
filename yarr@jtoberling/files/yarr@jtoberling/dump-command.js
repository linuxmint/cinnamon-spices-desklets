'use strict';
// Pure builder for the content-extractor shell command (no GI deps, unit-testable).
// Quoting contract: URL single-quote POSIX-escaped; timeout integer-clamped.
function buildDumpCommand(url, dumptool, timeoutMs) {
    const toS = Math.min(600, Math.max(5, Math.round((Number(timeoutMs) || 30000) / 1000)));
    const tool = String(dumptool || 'w3m').replace(/[^a-z0-9_-]/gi, '');
    const escaped = String(url || '').replace(/'/g, "'\\''");
    return `/usr/bin/timeout -k ${toS} ${toS} /usr/bin/${tool} -dump '${escaped}' || echo 'ERROR: TIMEOUT'`;
}
module.exports = { buildDumpCommand };
