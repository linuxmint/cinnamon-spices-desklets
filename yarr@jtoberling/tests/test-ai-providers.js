// Protocol-first AI provider support: request building, reply extraction and
// model-list targets must be correct per provider family (openai-compat,
// anthropic, google/gemini, azure) and work keyless for local endpoints.
const assert = require('assert');
const path = require('path');

const AP = require(path.join(__dirname, '..', 'files', 'yarr@jtoberling', 'ai-providers.js'));

const hasHeader = (headers, name) => headers.some(h => h[0].toLowerCase() === name.toLowerCase());
const getHeader = (headers, name) => { const h = headers.find(x => x[0].toLowerCase() === name.toLowerCase()); return h ? h[1] : null; };

// --- openai-compatible ---
let r = AP.buildRequest({ provider: 'openai', model: 'gpt-6-luna', systemPrompt: 'S', userContent: 'U', apiKey: 'k' });
assert.strictEqual(r.url, 'https://api.openai.com/v1/chat/completions');
assert.strictEqual(r.body.messages[0].role, 'system');
assert.strictEqual(getHeader(r.headers, 'authorization'), 'Bearer k');
assert.throws(() => AP.buildRequest({ provider: 'openai', model: 'm', apiKey: '' }), /No API key/, 'openai requires key');

// --- anthropic: system top-level, NO role:system in messages, version header ---
r = AP.buildRequest({ provider: 'anthropic', model: 'claude-haiku-5-5', systemPrompt: 'SYS', userContent: 'USR', apiKey: 'sk' });
assert.strictEqual(r.url, 'https://api.anthropic.com/v1/messages');
assert.strictEqual(r.body.system, 'SYS');
assert.ok(!r.body.messages.some(m => m.role === 'system'), 'messages must not carry role:system');
assert.strictEqual(typeof r.body.max_tokens, 'number');
assert.strictEqual(r.body.stream, false);
assert.strictEqual(getHeader(r.headers, 'x-api-key'), 'sk');
assert.strictEqual(getHeader(r.headers, 'anthropic-version'), AP.ANTHROPIC_VERSION);

// --- google/gemini: generateContent URL shape + parts body ---
r = AP.buildRequest({ provider: 'google', model: 'gemini-3.8-flash', systemPrompt: 'SYS', userContent: 'USR', temperature: 0.3, apiKey: 'gk' });
assert.ok(r.url.endsWith('/models/gemini-3.8-flash:generateContent'), r.url);
assert.ok(r.url.startsWith('https://generativelanguage.googleapis.com/v1beta'));
assert.strictEqual(r.body.contents[0].parts[0].text, 'USR');
assert.strictEqual(r.body.systemInstruction.parts[0].text, 'SYS');
assert.strictEqual(r.body.generationConfig.temperature, 0.3);
assert.strictEqual(getHeader(r.headers, 'x-goog-api-key'), 'gk');

// --- azure: api-key header (not Bearer), openai body, custom deployments URL ---
const azUrl = 'https://res.openai.azure.com/openai/deployments/my-dep/chat/completions?api-version=2024-10-21';
r = AP.buildRequest({ provider: 'azure', model: 'my-dep', systemPrompt: 'S', userContent: 'U', customUrl: azUrl, useCustomUrl: true, apiKey: 'az' });
assert.strictEqual(r.url, azUrl);
assert.strictEqual(getHeader(r.headers, 'api-key'), 'az');
assert.ok(!hasHeader(r.headers, 'authorization'), 'azure must not send Bearer');
assert.strictEqual(r.body.messages[0].role, 'system');
assert.throws(() => AP.buildRequest({ provider: 'azure', model: 'm', apiKey: 'az' }), /No API URL/, 'azure needs endpoint');

// --- local: keyless works, no auth header; with key adds Bearer ---
r = AP.buildRequest({ provider: 'local', model: 'qwen-local', customUrl: 'http://localhost:8000/v1/chat/completions', useCustomUrl: true, apiKey: '' });
assert.ok(!hasHeader(r.headers, 'authorization'), 'keyless local sends no auth');
r = AP.buildRequest({ provider: 'local', model: 'm', customUrl: 'http://x/v1/chat/completions', useCustomUrl: true, apiKey: 'dummy' });
assert.strictEqual(getHeader(r.headers, 'authorization'), 'Bearer dummy');
assert.throws(() => AP.buildRequest({ provider: 'local', model: 'm', apiKey: '' }), /No API URL/, 'local needs endpoint');

// --- extractReplyText per family + diagnostics ---
assert.strictEqual(AP.extractReplyText({ choices: [{ message: { content: 'hi' } }] }, 'openai'), 'hi');
assert.strictEqual(AP.extractReplyText({ content: [{ type: 'thinking' }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }, 'anthropic'), 'ab');
assert.strictEqual(AP.extractReplyText({ candidates: [{ content: { parts: [{ text: 'x' }, { text: 'y' }] } }] }, 'google'), 'xy');
assert.throws(() => AP.extractReplyText({ content: [] }, 'anthropic'), /no text blocks/);
assert.throws(() => AP.extractReplyText({ error: { message: 'bad key' } }, 'openai'), /choices/, 'diagnostic names the missing field');

// --- fetchModelsTarget: query-the-API model lists ---
let t = AP.fetchModelsTarget({ provider: 'openai', apiKey: 'k' });
assert.strictEqual(t.url, 'https://api.openai.com/v1/models');
t = AP.fetchModelsTarget({ provider: 'anthropic', apiKey: 'sk' });
assert.strictEqual(t.url, 'https://api.anthropic.com/v1/models');
t = AP.fetchModelsTarget({ provider: 'google', apiKey: 'gk' });
assert.strictEqual(t.url, 'https://generativelanguage.googleapis.com/v1beta/models');
t = AP.fetchModelsTarget({ provider: 'azure', customUrl: azUrl, useCustomUrl: true, apiKey: 'az' });
assert.strictEqual(t.url, 'https://res.openai.azure.com/openai/models?api-version=2024-10-21');
assert.strictEqual(getHeader(t.headers, 'api-key'), 'az');
t = AP.fetchModelsTarget({ provider: 'local', customUrl: 'http://localhost:11434/v1/chat/completions', useCustomUrl: true, apiKey: '' });
assert.strictEqual(t.url, 'http://localhost:11434/v1/models');
assert.ok(!hasHeader(t.headers, 'authorization'), 'keyless local list needs no auth');

// --- parseModelIds across shapes ---
assert.deepStrictEqual(AP.parseModelIds({ data: [{ id: 'a' }, { id: 'b' }] }), ['a', 'b']);
assert.deepStrictEqual(AP.parseModelIds({ models: [{ name: 'models/gemini-3.8-flash' }] }), ['gemini-3.8-flash']);
assert.deepStrictEqual(AP.parseModelIds(null), []);

// --- settings migration: retired presets normalize, custom names never do ---
assert.deepStrictEqual(AP.migrateModelValue('gpt-5'), { value: 'gpt-6.2-sol', changed: true });
assert.deepStrictEqual(AP.migrateModelValue('claude-3-5-haiku'), { value: 'claude-haiku-5-5', changed: true });
assert.deepStrictEqual(AP.migrateModelValue('deepseek-coder-v2:latest'), { value: 'deepseek-chat', changed: true });
assert.deepStrictEqual(AP.migrateModelValue('gpt-4o-mini'), { value: 'gpt-4o-mini', changed: false }, 'unknown ids pass through untouched');
assert.deepStrictEqual(AP.migrateModelValue('gpt-6-luna'), { value: 'gpt-6-luna', changed: false }, 'current ids untouched');
assert.deepStrictEqual(AP.migrateModelValue('gemini-4-hydrogen'), { value: 'gemini-4-hydrogen', changed: false });
const m1 = AP.migrateModelValue('gpt-3.5-turbo');
assert.deepStrictEqual(AP.migrateModelValue(m1.value), { value: m1.value, changed: false }, 'migration is idempotent');

console.log('test-ai-providers: PASS');
