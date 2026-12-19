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

// v2.x regression guards
const ud = fs.readFileSync(path.join(ROOT, 'ui-display.js'), 'utf8');
const fc = fs.readFileSync(path.join(ROOT, 'feed-collection.js'), 'utf8');
const am = fs.readFileSync(path.join(ROOT, 'ai-managers.js'), 'utf8');
const dj = fs.readFileSync(path.join(ROOT, 'desklet.js'), 'utf8');
const hu = fs.readFileSync(path.join(ROOT, 'po', 'hu.po'), 'utf8');
assert(AP.pickModel({ ai_model_choice: 'gpt-6-luna', ai_model_custom: ' my-qwen ' }) === 'my-qwen', 'custom overrides preset');
assert(dj.includes("bind('ai_model_choice'") && dj.includes("bind('ai_model_custom'"), 'new model keys bound');
assert(am.includes('_customEntered') && am.includes("_providerId0 !== 'local'"), 'no migration for custom/local');
assert(fc.includes('timeoutMs = 15000') && !fc.includes('timed out after 15 seconds'), 'httpRequest timeout parameterized');
{
    const seg = am.slice(am.indexOf('_performSummarization('), am.indexOf('httpRequest('));
    assert(seg.includes('const _toMs =') && am.includes('JSON.stringify(apiReq.body),\n            _toMs'), 'ai call passes configured timeout from its own scope');
}
assert(ud.includes('if (item.aiResponse) {'), 'cached summary rendered at row build');
assert(!ud.includes('Stored DOM reference for article key'), 'DOM-ref debug flood removed');
assert(!ud.includes("safeDisplayUpdate('read-toggle')"), 'read toggle no rebuild');
assert(ud.includes('pan-up-symbolic') && ud.includes('pan-down-symbolic'), 'disclosure triangle icons wired');
assert(sch.ai_provider.options['Local'] === 'local', 'provider label is plain Local');
assert(hu.includes('API végpont URL') && hu.includes('Egyéni modell neve'), 'hu.po synced with new strings');

assert(ud.includes('aiLabel.visible = true;'), 'live summary arrival opens by default');

assert(ud.includes('_setAllAISummaries(true)') && ud.includes('_setAllAISummaries(false)'), 'global open/close wired in header');
assert(!ud.includes('tooltip_text'), 'no St.tooltip_text ctor property (unsupported by StButton)');

{
    const sb = ud.slice(ud.indexOf("searchButton, 'clicked'"), ud.indexOf('// Connect clear button'));
    assert(sb.includes('ModalDialog.ModalDialog') && sb.includes('dialog.open()'), 'search reuses proven ModalDialog keyboard path');
    assert(ud.includes('yarr-search-dialog'), 'search modal uses transparent-backdrop style class');
}

assert(fs.existsSync(path.join(ROOT, 'yarr-ai-summary.svg')), 'bundled AI sparkle icon shipped');
assert(ud.includes('yarr-ai-icon'), 'AI trigger uses bundled icon via CSS');

assert(AP.pickModel({}) === AP.defaultModel('openai'), 'empty config falls back to provider default');
assert(AP.pickModel({ ai_provider: 'anthropic', ai_model: 'gpt-4o-mini' }) === 'gpt-4o-mini', 'legacy ai_model honored before default');

{
    const fcs = fs.readFileSync(path.join(ROOT, 'feed-collection.js'), 'utf8');
    assert(fcs.includes('MAX_HTTP_BODY_BYTES') && fcs.includes('HTTP body too large'), 'http responses size-capped against abusive feeds');
}

{
    assert(sch.ai_max_content_chars && sch.ai_max_content_chars.default === 32768 && sch.ai_max_content_chars.max === 2097152, 'content cap setting 32k default / 2M max');
    const ams = fs.readFileSync(path.join(ROOT, 'ai-managers.js'), 'utf8');
    assert(!ams.includes('> 16384'), 'hardcoded 16k truncation replaced by setting');
    const djs = fs.readFileSync(path.join(ROOT, 'desklet.js'), 'utf8');
    assert(djs.includes("bind('ai_max_content_chars'"), 'content cap bound in desklet');
}

{
    const ams2 = fs.readFileSync(path.join(ROOT, 'ai-managers.js'), 'utf8');
    assert(!ams2.includes('/usr/bin/${dumptool}'), 'no inline dumptool command builds remain');
    const djs2 = fs.readFileSync(path.join(ROOT, 'desklet.js'), 'utf8');
    assert(djs2.includes('onAIPromptExample1()') && djs2.includes('onRefreshFeeds()'), 'settings callbacks present on desklet instance');
}

process.exit(failed ? 1 : 0);
