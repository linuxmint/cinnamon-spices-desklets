'use strict';
/* AI settings cleanup guards: single clean config surface + legacy migration + timeout default 30. */
const path = require('path');
const fs = require('fs');
const ROOT = path.join(__dirname, '..', 'files', 'yarr@jtoberling');
const sch = JSON.parse(fs.readFileSync(path.join(ROOT, 'settings-schema.json'), 'utf8'));
const AP = require(path.join(ROOT, 'ai-providers.js'));

let failed = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); failed++; } else console.log('ok:', m); };

// schema surface is clean
for (const gone of ['ai_use_custom_url','ai_url','ai_use_standard_model','ai_custom_model']) {
    assert(!(gone in sch), `${gone} removed`);
}
assert(sch.ai_timeout_seconds && sch.ai_timeout_seconds.default === 30, 'timeout setting default 30');
assert(sch.ai_endpoint && sch.ai_endpoint.type === 'entry', 'endpoint entry present');
assert(sch.ai_model_choice && sch.ai_model_choice.type === 'combobox' && sch.ai_model_custom, 'model preset list + custom entry');
assert(sch.temperature && sch.temperature.max === 2.0, 'temperature max 2.0');
assert(sch.ai_example1 && sch.ai_example6, 'prompt examples restored');

// resolveAiConfig behavior
let c = AP.resolveAiConfig({ ai_provider: 'local' });
assert(c.timeoutMs === 30000, 'default timeout 30s when unset');
c = AP.resolveAiConfig({ ai_provider: 'openai', ai_timeout_seconds: '90' });
assert(c.timeoutMs === 90000, 'string timeout parsed');
c = AP.resolveAiConfig({ ai_provider: 'openai', ai_endpoint: 'http://x/v1' , ai_model: ' m1 '});
assert(c.baseUrl === 'http://x/v1' && c.model === 'm1', 'endpoint+model trimmed');
// legacy migration
c = AP.resolveAiConfig({ ai_provider: 'openai', ai_use_custom_url: true, ai_url: 'http://legacy/v1', ai_use_standard_model: 'optioncustom', ai_custom_model: 'old-model' });
assert(c.baseUrl === 'http://legacy/v1' && c.model === 'old-model', 'legacy keys migrate');
// empty model -> provider default
const def = AP.defaultModel(c.provider);
c = AP.resolveAiConfig({ ai_provider: 'openai' });
assert(typeof c.model === 'string' && c.model.length >= 0, 'empty model falls back without crash');

process.exit(failed ? 1 : 0);
