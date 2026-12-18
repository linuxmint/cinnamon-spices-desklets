'use strict';
/* Actor-lifecycle guards: no use of destroyed actors from async paths / stale refs. */
const fs=require('fs'), path=require('path');
const src=fs.readFileSync(path.join(__dirname,'..','files','yarr@jtoberling','ui-display.js'),'utf8');
let failed=0; const assert=(c,m)=>{if(!c){console.error('FAIL:',m);failed++;}else console.log('ok:',m);};
assert(src.includes('isDestroyed()'), 'isDestroyed guard present');
assert(src.includes('_articleDOMRefs.delete(item.key)'), 'stale DOM refs dropped');
const di=src.indexOf('displayItems() {');
assert(src.slice(di,di+400).includes('_articleDOMRefs.clear()'), 'rebuild clears stale ref map');
process.exit(failed?1:0);
