'use strict';
/* Stage-overlay guard: desklet tooltips must never linger above applications. */
const fs=require('fs'), path=require('path');
const src=fs.readFileSync(path.join(__dirname,'..','files','yarr@jtoberling','ui-display.js'),'utf8');
let failed=0; const assert=(c,m)=>{if(!c){console.error('FAIL:',m);failed++;}else console.log('ok:',m);};
assert(!/\._showTooltip\(/.test(src), 'no click-triggered stage tooltip (call sites gone)');
const hi=src.indexOf('_hideTooltip() {');
const hb=src.slice(hi, src.indexOf('\n    }\n', hi));
assert(hb.includes('remove_child'), 'hide path removes stage child');
assert(src.slice(src.indexOf('displayItems() {'), src.indexOf('displayItems() {')+300).includes('_hideTooltip()'), 'rebuild tears tooltip down first');
process.exit(failed?1:0);
