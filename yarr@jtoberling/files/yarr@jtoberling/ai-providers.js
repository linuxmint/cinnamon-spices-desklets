// AI provider registry + pure request/response adapters for Yarr.
// Zero dependencies (no Cinnamon globals) so every rule here is headless-testable.
// Model landscape verified against vendor docs 2026-12-17; presets rot, custom mode
// (ai_custom_model) is the escape hatch for anything not listed.

const PROVIDERS = {
    openai: {
        kind: 'openai',
        label: 'OpenAI (GPT models)',
        defaultUrl: 'https://api.openai.com/v1',
        requiresKey: true,
    },
    deepseek: {
        kind: 'openai',
        label: 'DeepSeek',
        defaultUrl: 'https://api.deepseek.com/v1',
        requiresKey: true,
    },
    anthropic: {
        kind: 'anthropic',
        label: 'Anthropic (Claude models)',
        defaultUrl: 'https://api.anthropic.com',
        requiresKey: true,
    },
    google: {
        kind: 'google',
        label: 'Google (Gemini models)',
        defaultUrl: 'https://generativelanguage.googleapis.com/v1beta',
        requiresKey: true,
    },
    azure: {
        kind: 'azure',
        label: 'Azure OpenAI',
        defaultUrl: '', // resource-specific: paste full deployments URL in settings
        requiresKey: true,
    },
    local: {
        kind: 'openai',
        label: 'Local / self-hosted (OpenAI-compatible)',
        defaultUrl: '', // must come from settings (ai_url), e.g. Ollama/vLLM/LM Studio
        requiresKey: false,
    },
    custom: {
        kind: 'openai',
        label: 'Custom API',
        defaultUrl: '',
        requiresKey: false,
    },
};

const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_MAX_TOKENS = 1024;

// --- Settings migration for retired model presets -------------------------
// Verified replacement table (OpenAI deprecations page + Anthropic docs,
// checked 2026-12-17). Anything retired but not listed here falls back to
// DEFAULT_MODEL with changed=true so callers can inform the user once.
const DEFAULT_MODEL = 'gpt-6-luna';
const RETIRED_MODEL_MAP = {
    // OpenAI: gpt-5/o3 family shut down 2026-12-11 (official replacements)
    'gpt-5': 'gpt-6.2-sol',
    'gpt-5-mini': 'gpt-6.1-terra',
    'gpt-5-nano': 'gpt-6-luna',
    'gpt-5-pro': 'gpt-6.2-sol',
    'o3': 'gpt-6.2-sol',
    'o3-pro': 'gpt-6.2-sol',
    // Anthropic: 3.x generation retired; docs suggest the 5.5 line
    'claude-3-opus': 'claude-opus-5-5',
    'claude-3-sonnet': 'claude-sonnet-5-5',
    'claude-3-haiku': 'claude-haiku-5-5',
    'claude-3-5-sonnet': 'claude-sonnet-5-5',
    'claude-3-5-haiku': 'claude-haiku-5-5',
    // DeepSeek naming drift
    'deepseek-coder': 'deepseek-chat',
    'deepseek-coder-v2:latest': 'deepseek-chat',
    'deepseek-math': 'deepseek-chat',
};

// Returns {value, changed}: retired/unknown-old ids normalize to their
// replacement (or DEFAULT_MODEL); current ids pass through untouched.
function migrateModelValue(value) {
    if (typeof value !== 'string' || !value) return { value: DEFAULT_MODEL, changed: true };
    if (currentModelIds().indexOf(value) !== -1) {
        return { value, changed: false };
    }
    if (RETIRED_MODEL_MAP[value]) return { value: RETIRED_MODEL_MAP[value], changed: true };
    // unknown ids (local aliases, new models) pass through untouched — the server decides
    return { value, changed: false };
}

function currentModelIds() {
    // Keep in sync with settings-schema.json ai_model options
    return ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna',
        'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5',
        'gemini-4-hydrogen', 'gemini-3.8-flash', 'deepseek-chat'];
}

// Build {url, headers, body} for the given provider. Throws on missing key/url.
function buildRequest(opts) {
    const {
        provider = 'openai', model, systemPrompt = '', userContent = '',
        temperature = 0.7, customUrl = '', useCustomUrl = false, apiKey = '',
    } = opts || {};

    const p = PROVIDERS[provider];
    if (!p) throw new Error(`Unknown AI provider: ${provider}`);
    if (!model) throw new Error('No model selected');

    const url = joinEndpoint((useCustomUrl && customUrl) ? customUrl : p.defaultUrl, provider, model);
    if (!url) {
        throw new Error(`No API URL configured for provider '${provider}'. Set the custom endpoint URL in settings (e.g. http://localhost:11434/v1/chat/completions for Ollama, http://localhost:8000/v1/chat/completions for vLLM).`);
    }
    if (p.requiresKey && !apiKey) {
        throw new Error(`No API key found for provider '${provider}'. Please set your API key in settings.`);
    }

    const headers = [['Content-Type', 'application/json']];

    if (p.kind === 'anthropic') {
        headers.push(['x-api-key', apiKey], ['anthropic-version', ANTHROPIC_VERSION]);
        const body = {
            model,
            max_tokens: ANTHROPIC_MAX_TOKENS,
            system: systemPrompt,          // top-level: messages[] may NOT carry role:system
            messages: [{ role: 'user', content: userContent }],
            temperature,
            stream: false,
        };
        return { url, headers, body };
    }

    if (p.kind === 'google') {
        headers.push(['x-goog-api-key', apiKey]);
        const gurl = `${url.replace(/\/+$/, '')}/models/${encodeURIComponent(model)}:generateContent`;
        const body = {
            contents: [{ role: 'user', parts: [{ text: userContent }] }],
            systemInstruction: { parts: [{ text: systemPrompt }] },
            generationConfig: { temperature },
        };
        return { url: gurl, headers, body };
    }

    // openai-compatible bodies: openai, deepseek, local, custom, azure
    const headersExtra = p.kind === 'azure' ? [['api-key', apiKey]] : (apiKey ? [['Authorization', `Bearer ${apiKey}`]] : []);
    headers.push(...headersExtra);
    const body = {
        model,
        messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
        ],
        temperature,
    };
    return { url, headers, body };
}

// Extract the reply text from a parsed JSON response, per provider kind.
function extractReplyText(jsonResponse, provider = 'openai') {
    const p = PROVIDERS[provider];
    if (!p) throw new Error(`Unknown AI provider: ${provider}`);
    if (!jsonResponse || typeof jsonResponse !== 'object') {
        throw new Error(`API response is not an object: ${typeof jsonResponse}`);
    }

    if (p.kind === 'anthropic') {
        const blocks = jsonResponse.content;
        if (!Array.isArray(blocks)) {
            throw new Error(`Anthropic response missing content array: ${JSON.stringify(jsonResponse).slice(0, 200)}`);
        }
        const text = blocks.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('');
        if (!text) throw new Error('Anthropic response contained no text blocks');
        return text;
    }

    if (p.kind === 'google') {
        const cand = jsonResponse.candidates && jsonResponse.candidates[0];
        const parts = cand && cand.content && cand.content.parts;
        if (!Array.isArray(parts)) {
            throw new Error(`Gemini response missing candidates[0].content.parts: ${JSON.stringify(jsonResponse).slice(0, 200)}`);
        }
        const text = parts.filter(b => b && typeof b.text === 'string').map(b => b.text).join('');
        if (!text) throw new Error('Gemini response contained no text parts');
        return text;
    }

    // openai-compatible
    if (!Array.isArray(jsonResponse.choices) || jsonResponse.choices.length === 0) {
        throw new Error(`API response missing 'choices': ${JSON.stringify(jsonResponse).slice(0, 200)}`);
    }
    const msg = jsonResponse.choices[0].message;
    if (!msg || typeof msg.content !== 'string' || !msg.content) {
        throw new Error(`API response choice missing message.content: ${JSON.stringify(jsonResponse.choices[0]).slice(0, 200)}`);
    }
    return msg.content;
}

// Model-list endpoints per provider kind ("query the API for model names").
// Returns {url, headers} for a GET; parse the result with parseModelIds().
function fetchModelsTarget(opts) {
    const {
        provider = 'openai', customUrl = '', useCustomUrl = false, apiKey = '',
    } = opts || {};
    const p = PROVIDERS[provider];
    if (!p) throw new Error(`Unknown AI provider: ${provider}`);

    const url = joinEndpoint((useCustomUrl && customUrl) ? customUrl : p.defaultUrl, provider, '', 'models');
    if (!url) throw new Error(`No API URL configured for provider '${provider}'.`);
    if (p.requiresKey && !apiKey) throw new Error(`No API key found for provider '${provider}'.`);

    const headers = [];
    if (p.kind === 'anthropic') headers.push(['x-api-key', apiKey], ['anthropic-version', ANTHROPIC_VERSION]);
    else if (p.kind === 'google') headers.push(['x-goog-api-key', apiKey]);
    else if (p.kind === 'azure') headers.push(['api-key', apiKey]);
    else if (apiKey) headers.push(['Authorization', `Bearer ${apiKey}`]);
    return { url, headers };
}

// Lenient model-id extraction across response shapes:
// openai/anthropic: {data:[{id}]}; google: {models:[{name:"models/x"}]};
// azure: array-ish under data/models/value with id/name entries.
function parseModelIds(json) {
    if (!json || typeof json !== 'object') return [];
    const out = [];
    const push = (v) => {
        if (typeof v === 'string' && v && out.indexOf(v) === -1) out.push(v);
        else if (v && typeof v === 'object') {
            const id = v.id || v.name;
            if (typeof id === 'string' && id) {
                const clean = id.replace(/^models\//, '');
                if (out.indexOf(clean) === -1) out.push(clean);
            }
        }
    };
    for (const key of ['data', 'models', 'value']) {
        if (Array.isArray(json[key])) json[key].forEach(push);
    }
    return out;
}


// ---- clean settings resolution (single source of truth for provider config) ----
function defaultModel(provider) {
    if (typeof DEFAULT_MODEL === 'string') return DEFAULT_MODEL;
    const m = DEFAULT_MODEL[provider] || DEFAULT_MODEL[(PROVIDERS[provider] || {}).kind] || '';
    return m;
}

// settings-like object -> normalized {provider, baseUrl, model, timeoutMs};
// migrates legacy keys (ai_url / ai_use_custom_url / ai_use_standard_model / ai_custom_model)
function resolveAiConfig(d) {
    const provider = d.ai_provider || 'openai';
    let baseUrl = (d.ai_endpoint || '').trim();
    if (!baseUrl && d.ai_use_custom_url && d.ai_url) baseUrl = String(d.ai_url).trim();
    if (!baseUrl) baseUrl = (PROVIDERS[provider] || PROVIDERS.openai || {}).defaultUrl || '';
    let model = (d.ai_model || '').trim();
    if (!model && d.ai_use_standard_model === 'optioncustom' && d.ai_custom_model) {
        model = String(d.ai_custom_model).trim();
    }
    if (!model) model = defaultModel(provider);
    let t = Number(d.ai_timeout_seconds);
    if (!Number.isFinite(t) || t < 5) t = 30;
    return { provider, baseUrl, model, timeoutMs: Math.min(t, 600) * 1000 };
}


// Well-known base URL -> protocol path per provider kind (single slash guaranteed).
function joinEndpoint(baseUrl, provider, model, purpose) {
    let b2 = ''; const b = String(baseUrl || '').replace(/\/+$/, '');
    const p = PROVIDERS[provider] || PROVIDERS.openai;
    if (!b) return '';
    let suffix;
    switch (p.kind) {
        case 'anthropic': suffix = purpose === 'models' ? '/v1/models' : '/v1/messages'; break;
        case 'google': suffix = purpose === 'models' ? '/models' : `/models/${encodeURIComponent(model || '')}:generateContent`; break;
        case 'azure': {
            const m = b.match(/^(.*?)\/openai\/deployments\//);
            const rootUrl = m ? m[1] : b;
            if (purpose === 'models') { return rootUrl + '/openai/models?api-version=2024-10-21'; }
            suffix = b.includes('/deployments/') ? '' : `/openai/deployments/${encodeURIComponent(model || '')}/chat/completions?api-version=2024-10-21`;
            break;
        }
        default: suffix = purpose === 'models' ? '/models' : '/chat/completions';
    }
    if (purpose === 'models') {
        // tolerate pasted full endpoints: strip terminal protocol paths before appending /models
        b2 = b.replace(/\/chat\/completions.*$/, '').replace(/\/v1\/messages.*$/, '').replace(/\/models\/[^:/]+:generateContent.*$/, '');
    } else {
        b2 = b;
    }
    if (!suffix) return b2;
    if (/^https?:\/\//.test(suffix)) return suffix;
    return b2.endsWith(suffix) ? b2 : b2 + suffix;
}

// model selection: preset combobox value, or free-text when "custom"
function pickModel(d) {
    // a filled-in custom name ALWAYS overrides the preset selection
    const custom = ((d && d.ai_model_custom) || '').trim();
    if (custom) return custom;
    const choice = d && d.ai_model_choice;
    if (choice && choice !== 'custom' && choice !== 'optioncustom') return choice;
    // legacy 2.1.x stored the picked model in ai_model — honor it before defaults
    const legacy = ((d && d.ai_model) || '').trim();
    if (legacy) return legacy;
    return defaultModel((d && d.ai_provider) || 'openai');
}

module.exports = { resolveAiConfig, defaultModel, joinEndpoint, pickModel, PROVIDERS, buildRequest, extractReplyText, fetchModelsTarget, parseModelIds, migrateModelValue, DEFAULT_MODEL, ANTHROPIC_VERSION };
