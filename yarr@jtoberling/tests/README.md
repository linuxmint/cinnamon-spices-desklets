# Yarr headless tests

Run: `node tests/run-tests.js` (from the desklet root; needs only Node, no deps).

## Scope

The Cinnamon desklet runtime offers no test framework, but the modules are
CommonJS, so everything that does not touch UI can be exercised headless
under Node with GJS-style stubs (`stubs/cinnamon.js`).

- `test-logger.js` — error de-duplication window and Error-object formatting (#1977)
- `test-database-manager-flood.js` — regression for #1977: failing cache writes must not produce one log line per article
- `test-modules-smoke.js` — all non-UI modules load cleanly

Not covered headless: `desklet.js`, `ui-display.js`, `ui-components.js`
(Cinnamon widget/toolkit bindings). Those need a real Cinnamon session.

## Fidelity caveat

Node semantics differ from Cinnamon's embedded SpiderMonkey; GLib/Gio calls
are Node-backed stand-ins (real filesystem errors, e.g. EACCES on read-only
dirs, exercise the same catch paths as ENOSPC). These are logic-level tests,
not runtime-fidelity tests.
