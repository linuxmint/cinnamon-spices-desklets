'use strict';
/* Focus-hygiene guard: desklets must not escalate stage focus or run
 * periodic focus-restoration machinery (see REAMDE.focusrestoration.md
 * doctrine: non-escalating, top-level can_focus stays false, no stage tricks).
 * Dialog input focus (user-initiated modals) remains legitimate. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'files', 'yarr@jtoberling');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

let failed = 0;
const assert = (cond, msg) => {
    if (!cond) { console.error('FAIL:', msg); failed++; }
    else console.log('ok:', msg);
};

const desklet = read('desklet.js');
assert(!desklet.includes('_startPeriodicFocusCheck'), 'no periodic focus-check timer');
assert(!desklet.includes('_checkAndRestoreFocus'), 'no focus-loss checker');
assert(!desklet.includes('_restoreDeskletFocus'), 'no focus-restoration escalator');
assert(!/\.set_can_focus\(true\)/.test(desklet), 'desklet.js never escalates set_can_focus(true)');
assert(!/global\.stage\.set_key_focus/.test(desklet), 'no stage focus grabs outside dialogs');

// Dialogs may still focus their own entry field when opened by user action.
for (const f of ['ui-display.js', 'ui-components.js', 'article-management.js']) {
    const src = read(f);
    if (src.includes('set_key_focus')) {
        // every hit must sit right after a dialog.open() call
        const lines = src.split('\n');
        let ok = true;
        lines.forEach((l, i) => {
            if (l.includes('set_key_focus') && !lines.slice(Math.max(0, i - 6), i).some(x => x.includes('dialog.open') || x.includes('_searchPopup'))) ok = false;
        });
        assert(ok, f + ': set_key_focus only in dialog-open context');
    }
}

process.exit(failed ? 1 : 0);