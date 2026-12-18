'use strict';
/* UI marking unification guards: one read event for checkbox+title, collapsible AI summary. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'files', 'yarr@jtoberling');
const src = fs.readFileSync(path.join(ROOT, 'ui-display.js'), 'utf8');

let failed = 0;
const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); failed++; } else console.log('ok:', msg); };

// title single-click must use the SAME toggle path as the checkbox, not one-way mark-as-read
assert(!/_markItemAsRead\(item, this\.desklet\.showReadStatusCheckbox/.test(src), 'title click no longer one-way _markItemAsRead');
assert(src.includes("this.desklet._toggleReadStatus(item, null, titleLabel);"), 'title click routes to unified _toggleReadStatus');
// checkbox keeps its own handler on the same function
assert((src.match(/_toggleReadStatus\(item, readIcon, null\)/g) || []).length >= 1, 'checkbox still uses _toggleReadStatus');
// AI summary collapse/expand exists and is gated on aiResponse
assert(src.includes('visible: !item._aiCollapsed') && src.includes('aiLabel.visible = !aiLabel.visible;'), 'summaries expanded by default, collapse persisted');
assert(src.includes("'pan-up-symbolic'") && src.includes("'pan-down-symbolic'"), 'disclosure triangle icons wired both states');
// the toggle button is only created when a summary exists
const idxGate = src.indexOf('if (item.aiResponse) {');
const idxToggle = src.indexOf('sumToggleBtn');
assert(idxGate > -1 && idxToggle > idxGate, 'toggle created inside aiResponse gate');

process.exit(failed ? 1 : 0);
