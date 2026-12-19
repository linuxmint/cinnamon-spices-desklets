# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](http://keepachangelog.com/en/1.0.0/)
and this project adheres to [Semantic Versioning](http://semver.org/spec/v2.0.0.html).

## [2.3.0] - 2026-12-18
- Follow-ups in the same release: prompt-example buttons RESTORED and system prompt kept at section bottom; model selection = end-of-2026 presets + Custom free-text (custom always overrides); local preset relabeled 'Local provider'.
- AI summary disclosure: real triangles (pan-up/pan-down), cached summaries start CLOSED after restart while a live-finished summary opens immediately; global open/close-all buttons in the header.
- Search is a small themed ModalDialog (proven keyboard modality) instead of the fullscreen system modal; Enter/Esc/buttons all work.
- Summary trigger uses a bundled theme-independent sparkle icon (CSS background), state icons unchanged symbolic.
- Security/hygiene: HTTP responses capped at 5 MiB; user filter strings length-capped with literal-escape fallback against malformed/ReDoS patterns; logger diagnostics gated behind enableDebugLogs (errors always log); dead popup helper removed; content-extractor shell command deduped into pure buildDumpCommand with unit tests; settings callbacks (examples, refresh) wired onto the desklet instance.
- Configurable max content per LLM call (ai_max_content_chars, default 32768, 4k-2M) replacing the hardcoded 16384 truncation; truncation is logged.
- Migration audit: legacy ai_model honored in pickModel chain (custom > preset > legacy > provider default); resolveAiConfig migrates 2.1.x keys point-of-use; sql.js boundary coerces Date/object params.- AI settings v2: endpoint is now a well-known BASE url — protocol path (/chat/completions, /v1/messages, :generateContent, /models) appended per provider kind with slash-dedupe; model = recommended end-of-2026 preset list + Custom free-text; temperature range raised to 2.0 and moved up in the AI section; prompt-example buttons restored and system prompt moved to the bottom of the section.
- Actor-lifecycle hardening: stale _articleDOMRefs dropped on rebuild and validated with isDestroyed() before async AI-insertion touches them (use-of-destroyed-actor was a Gjs-CRITICAL GC-sweep source per cinnamon-spices-applets#7090/#6933 family).
- Kill the stage-overlay click thief: single-click no longer spawns a global-stage tooltip (it intercepted mouse events meant for apps stacked above the desklet); hide path now removes the stage child, rebuilds tear tooltips down first, auto-hide shortened 5s to 3s. Hover tooltips untouched.
- AI settings refactor to one clean surface: single ai_endpoint entry (legacy ai_url/ai_use_custom_url migrate transparently), single free-text ai_model (the standard/custom combobox trio removed), new ai_timeout_seconds spinbutton (default 30, 5-600) driving both the summary race and the content-fetch kill timer (was hardcoded 15/30 s); six prompt-example buttons dropped. resolveAiConfig() is the pure, unit-tested source of truth.
- Unify article marking into ONE read event: single-click on the title now toggles read state through the same _toggleReadStatus path as the checkbox (was one-way mark-as-read + separate dim styling); double-click still opens the viewer. Added a per-article expand/collapse icon for existing AI summaries (collapsed by default instead of always-on inline block).
- Perf instrumentation for IRL diagnosis: new perf-stats.js counters (UI rebuild timings incl. immediate/coalesced flush counts, per-database save counts+ms, cleanup pruned rows); "[Yarr PERF]" summary logged every 5 min while the new "Performance debug logging" switch is on (default ON for testing builds)
- Remove focus-restoration machinery: periodic 15-minute focus checker and every set_can_focus(true) escalation (actor/mainBox/scrollView) deleted — a desklet must not grab or hold stage focus outside user-opened dialogs; the escalations contradicted the project's own documented non-escalating doctrine (REAMDE.focusrestoration.md) and caused sticky focus theft from other applications. Resume/wake path keeps only safe show()/reactive reconciliation. Guard test added.
- AI layer rewritten protocol-first (new ai-providers.js): correct request/response formats for Anthropic (messages API), Google Gemini (generateContent), Azure OpenAI (api-key header) and keyless local/self-hosted OpenAI-compatible endpoints (vLLM/Ollama/LM Studio); previously only OpenAI-shaped payloads worked and any missing API key blocked local use. Model presets refreshed to the 2026-12 generation; retired IDs migrate automatically at point of use (verified replacement table), custom/free-text model names are never touched. fetchModelsTarget/parseModelIds prepare "query the API for model names". Settings: provider combobox gained Google/Azure/Local; endpoint URL tooltip documents local + Azure examples.
- Interactive display updates (settings changes) flush instantly via scheduleUpdate({immediate:true}); bulk item events keep coalescing — no perceptible lag on clicks, debounced rebuilds in the background
- Coalesce display updates: trailing debounce (250ms) with a 1s max-wait cap replaces the 16ms-window scheduler, so a feed burst yields a few UI rebuilds instead of one per window
- Search uses a precomputed per-item haystack (tag-stripped, lowercased, capped at 8K) instead of re-lowercasing raw HTML descriptions on every display rebuild; markup no longer produces false matches
- Implement cleanupOldRecords (was a no-op stub): prune cached articles and read status older than the new "Cache retention period" setting (default 180 days, 7-730), with VACUUM; stops unbounded database growth
- Batch article-cache persistence: INSERTs are queued and flushed once per feed pass / debounce window / shutdown instead of a full DB export+write per article (removes quadratic I/O during refresh)
- Fix article_cache schema: CREATE TABLE lacked last_accessed since v2.1.0 while INSERT/SELECT referenced it — every cache write failed on fresh databases (#1977 root cause); existing DBs migrate via ALTER TABLE on open

## [2.1.2] - 2026-12-17
- Rate-limit identical errors in Logger to prevent session-log flooding (#1977)
- Format Error objects as "Name: message" instead of empty "{}"
- Remove dead database-managers.js (unused parallel implementation, broken at load time)
- Add headless test suite under tests/

## [2.1.1] - 2025-09-06
- High CPU% fixup and remove xsession-errors pollution

## [2.1.0] - 2025-08-21
- Stability improvements
- Using SQL.js for sqlite operations
- Adding header feedbar 

## [2.0.0] - 2025-08-08

- Updates
- Fix: Keep aiResponse on refresh
- Cleanup

## [1.4.2] - 2025-03-30

- Performance optimization

## [1.4.1] - 2025-02-09

- Add Density feature, fixin password dialog width

## [1.4.0] - 2025-02-09

- Add favorite feature like filtering and saving to favorites

## [1.3.1] - 2025-02-09

- Add option to hide feed button and timestamp from Settings - Display options

## [1.3.0] - 2025-02-08

- Search dialog improvements
- Dynamic tooltips for articles - to save resources
- Performance improvements
- Visual improvements

## [1.2.4] - 2024-07-21

- Enable Custom pr viders and models (eg: https://api.deepseek.com Model: deepseek-coder-v2)

## [1.2.3] - 2024-07-02

- Alternate row display settings

## [1.2.2] - 2024-06-28

- Enhanced logging of AI errors
- Remove tooltips from 1st buttons to improve efficiency

## [1.2.1] - 2024-03-11

- Fixing translations (Thanks for Örs Vajda and haggen88)

## [1.2.0] - 2024-03-10

- AI Handling
- Copy feature
- Display enhancements

## [1.1.1] - 2024-03-03

- Performance improvement
- Enhance AI functionality
- Translation support

## [1.1.0] - 2024-02-27

- Experimental ChatGPT AI features

## [1.0.1] - 2024-01-16

- Fix byteArray import bug [#1036](https://github.com/linuxmint/cinnamon-spices-desklets/issues/1036)

## [1.0.0] - 2023-10-13

- Initial version
