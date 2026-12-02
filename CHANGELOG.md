# Changelog

## 1.6.0

- The local add-on is no longer named after a particular model: directory `inkling/` → `local-model/`, router `inkling-auto-router.ts` → `local-model-router.ts`, scripts `start/stop-local-server.sh`, test `local-model.test.ts`. The Qwen setup stays as the documented example, not the identity of the add-on.
- `LOCAL_PROVIDER`, `LOCAL_MODEL_ID`, `LOCAL_PORT`, `LOCAL_START_SCRIPT`, `LOCAL_STOP_SCRIPT`, `LOCAL_MAX_REQUEST_TOKENS`, `LOCAL_LLAMA_DIR`, `LOCAL_MODEL`, `LOCAL_CTX`, `LOCAL_VK_DEVICE` and `LOCAL_LOG` are the new names. Every historical `INKLING_*` variable remains accepted as a fallback, so an existing install keeps working; the README has the migration table.
- Renamed the exported helpers to `contextFitsLocal` / `isLocalModel` / `leaveLocalModel`, and made the user-facing messages model-agnostic. The only remaining `inkling` mentions are those compatibility aliases and the historical research notes.

## 1.5.1

- Local add-on: the deployed Qwen provider had `reasoning: true` / `enable_thinking: true` in `~/.pi/agent/models.json` while the script and the benchmark prescribe non-thinking (the measured loop produced truncated answers at 2200 tokens). The example config and the deployed config now agree; the README spells out that both sides must match.
- Reconciled the shipped router with the deployed one: `AUTO_START = false` is now in the repo too. A prompt never starts the server behind the user's back; `/local:start` or a manual model pick does. The two tests that assumed implicit warm-up were updated accordingly.
- Added the Qwen3.5-4B switch notes (32k context, 20 tok/s, 3552 MiB VRAM, 24k routing ceiling) and the research reports behind it.

## 1.5.0

- Per-turn cost refinement: once the tier is chosen, `cheapestAtLeastAsCapable` picks the cheapest model **for this exact context size** among those at or above the tier's capacity floor (the output-price proxy is untouched, so the difficulty decision can never be weakened). The estimate is `context tokens x input price + 2000 x output price`, with the catalog's large-context price tiers applied (pi-ai's `inputTokensAbove` rule, strictly greater). Unknown prices and ties keep the tier representative; cache reads are deliberately ignored (unknowable before the request, and ignoring them stays conservative).
- Why: `buildTiers` ranked by output price only, which misses the dominant cost of long sessions — the context re-sent every turn. A model with equal-or-higher output price but cheaper input now wins on large contexts while losing on short ones, which is exactly the intended behaviour.
- `candidatePool` factored out of `buildTiers` so the refinement sees the same `avoid`-filtered pool as the tiers.
- 9 tests (`cost.test.ts`): unknown pricing, the 200k threshold boundary, short-vs-long context flip, capability floor, tie stability, and a price tier flipping the winner on huge contexts.

## Unreleased

- Continuation words ("continue", "vas-y", "reprends", "go on", "ensuite", "finis ça"…) are rejected by `isSimplePrompt`: they resume work in progress and are never chat turns, whatever their length — the local 4B model must not inherit a task started on the cloud. Anchored at the start of the message, so a question merely containing "continue" keeps its own verdict.
- The local router now only takes over a simple prompt when the selected model is auto-route's virtual model (`auto/auto`). A manually picked model — cloud or local — is never overridden: delegating trivial turns to the local server is a feature of the `auto` selection, not of the session. The routing gate gained an `isAutoRoute(ctx.model)` condition, the follow-up logic (leaving the local model on a complex prompt or a dead server) is unchanged, and the tests now run their routing scenarios from the `auto/auto` selection — plus a new test proving a ready server never steals a turn from a manually selected model.
- The local server commands are now `/local:start`, `/local:stop` and `/local:status`, registered as three distinct pi commands rather than arguments to `/local`. Script filenames and `INKLING_*` environment variables remain unchanged for compatibility.
- The default local model is now **Qwen3.5-4B Q4_K_M** instead of Inkling 2 Mini, following measured on-hardware tests (`inkling/qwen3.5-benchmark.md`). llama.cpp serves a real 32 768-token window in about 3 552 MiB of VRAM, generation is around 20 tokens/s, a 27 574-token retrieval probe passed, and pi completed an end-to-end `read` tool call. Non-thinking is deliberate: Qwen's thinking repeatedly exhausted small output budgets. Inkling remains available in the saved configuration for rollback; it was better on one small Python test, so this is a context/speed/tooling trade-off rather than a universal quality claim.
- The active provider is `qwen-local/qwen3.5-4b-q4_k_m` (`contextWindow: 32768`, `maxTokens: 4096`). The launch scripts now use KV `q8_0`, bounded batches and non-thinking; the router's historical file, command and environment names remain compatible. `INKLING_MAX_REQUEST_TOKENS` defaults to 24 000 and the documented compaction override is 6 000 reserved / 12 000 recent tokens.
- Inkling turns no longer die with `400 exceed_context_size_error`. `before_agent_start` now sizes the request before routing (`contextFitsInkling`): the stripped local prompt, the conversation history (`ctx.getContextUsage()`, or an estimate over the projected messages when usage is unknown — exactly the state right after a compaction, which is where the failure came from) and the new prompt must stay under `INKLING_MAX_REQUEST_TOKENS` (4 500). A session that grew past the slot now keeps its normal model instead of routing 43k tokens to a 6 144-token llama.cpp slot, where the turn and pi's overflow-recovery compaction both fail.
- Inkling is no longer tool-less: while it is the current model the loadout is narrowed to pi's four built-ins (`read`, `bash`, `edit`, `write`, ~540 tokens of schema) instead of being emptied, and `systemPromptOptions.skills` is cleared for the turn. What never fit was the *full* session loadout — extension and MCP declarations plus `<available_skills>` (~8.5k tokens) — so the local model can now look something up and write a file, which it could not do at all before. **Auto-routing also allows read-only file tasks** (short prompts like "lis le fichier README.md" or "read /tmp/test.txt"), while write/edit/run/build tasks still go to the cloud model.
- A mid-turn window backs the tools up: the `context` hook, armed only while Inkling is current, drops the oldest messages so one large `read`/`bash` result cannot push the request over the slot — the failure that used to end in pi's overflow recovery compacting ON the 6 144-token model, i.e. the 400 twice over. A slice never starts on a tool result, so no tool call is orphaned.
- Tests: +5 (long session stays on the main model, post-compaction estimate, stripped-prompt measurement, the windowed local turn, and the cloud request that must stay untouched) and updated tool expectations for the narrowed loadout.

## 1.4.0

- Measured and documented the two constraints that decide every local-model number (`inkling/README.md`): llama.cpp refuses a request larger than `-c` (pi's tool prompt is ~8.5k tokens, ~730 without tools), and pi reserves `max(4096, 15 %)` tokens of output headroom, which made a `contextWindow: 4096` model answer with `max_completion_tokens: 1` — silently empty. The add-on now ships `-c 6144` / `contextWindow: 6144` / `maxTokens: 1300` plus per-model compaction overrides.
- `leaveInkling` restores the recorded model if it is still in the catalog, else the configured default, and a manual model switch during a local turn ends the routing instead of being overwritten by it.

- New optional add-on, `inkling/`: a companion router that sends short, tool-free prompts to a local llama.cpp model (zero cost, offline) and hands the session back on the next turn. Ships as files to copy, deliberately **outside** `pi.extensions` — without a local server it would only warn. Includes `start-inkling-server.sh` (detached launch, never kills a server it did not start), a `models.json` example and `inkling/README.md`.
- The local router owns exactly one invariant, enforced in one place (the `model_select` handler, which fires for manual picks and for `pi.setModel()` alike): Inkling is current only with the tools stripped, since pi's tool prompt (~8.5k tokens) does not fit its window. A manual model pick is respected and never routed away from; a cold server warms up in the background instead of stalling the current turn.
- `npm run typecheck` (`tsc`, strict) and a CI workflow: extensions are loaded by jiti without type checking, so a wrong API call — `ctx.exec()` instead of `pi.exec()` — used to fail only at runtime, inside a turn.
- `sanitizeContextMessages` now takes pi's own context type (`ContextEvent["messages"][number]`, i.e. LLM messages plus custom transcript entries). It was typed as the pi-ai `Message[]` the `context` event does not deliver; the mismatch surfaced as soon as the file was typechecked.
- Tests: +11 for the local add-on (`inkling.test.ts`): the prompt gate, plus the model/tool state machine driven through a fake pi whose `setModel` emits `model_select` like the real one — that is where the restored-tool-set and manual-switch regressions live. The failover test now reads `errorMessage` through one asserting helper instead of 13 non-null assertions.

## 1.3.3

- Any configured provider key can unlock a free classifier, not just `opencode-go`: the router scans every provider holding a key (`getAll` + `getApiKeyForProvider`) and tries them in order, so an OpenCode key sitting under an unexpected provider name is found too.
- A key the classifier rejects now falls through to the next candidate instead of silently dropping to the local heuristic.
- README: new "Free classifiers and borrowed keys" section, including the limit — OpenCode validates the credential itself, so a Google key gets 401 and never unlocks Jev.

## 1.3.2

- OpenCode Go subscribers now get `opencode/jev-1.13-free` classification out of the box without configuring the `opencode` Zen provider globally (which would otherwise expose pay-as-you-go chat models that fail with HTTP 402).

## 1.3.1

- npm version badge and package link in the README.
- Releases now publish to npm through trusted publishing (GitHub Actions OIDC): pushing a `v*` tag publishes the matching package.json version, no npm token on disk.

## 1.3.0

- Bilingual heuristic: every signal regex gained English alternations; the French patterns stay. Paths, code blocks, message length and the terminal-paste penalty were already language-neutral.
- Hybrid classifier mode: when a classifier model is available — auto-detected across all providers (TypeSafe Jev, OpenRouter decision models, Cloudflare Clef, GitHub Copilot decision models, OpenCode `jev-1.13-free`) — the router asks it one multiple-choice question (light / standard / complex / heavy) and maps the answer straight to the four tiers with their thinking levels. Only the user message is sent, truncated to 16k chars; never the system prompt, history or tool results. Free classifiers are preferred, then the cheaper ones; one classification per new turn, never on retries or continuations. The status line now shows the source: `local` or the classifier id (e.g. `jev-1.13-free`).
- The zero-requirements install keeps working: confidence below 0.50, a 4-second timeout, any classifier error, or no classifier at all silently falls back to the local bilingual heuristic — no key, no config, no network.

## 1.2.0

- Economy and quality fixed together, measured on 926 real turns:
  - turns routed to an expensive tier: 104 → 85;
  - heaviest-quartile turns sent to the cheapest tier: 82/232 → 53/232;
  - Spearman correlation with real difficulty: +0.288 → +0.339.
- The `ACTION` verb list now recognises the spoken French imperatives (`fais`, `faire`, `regarde`, `prend`, `donne`, `met`, `lance`, `écris`, `essaie`, `montre`). They were as frequent as the formal verbs in real prompts but matched nothing, so "fais le portage français" — 49 tool calls, 82k output tokens — scored 0.10 and landed in `eco`.
- Upper thresholds raised from 0.50/0.70 to 0.60/0.75: a path plus one verb is a routine request and no longer reaches `strong` ("corrige le bug dans src/foo.ts" used to).
- Tests: 20 cases (the threshold table, the spoken imperatives, and a regression guard on the path-plus-verb over-provisioning).

## 1.1.0

- Provider-agnostic: the failover now recognizes provider-wide limits from any provider (Anthropic rate limits, Google `RESOURCE_EXHAUSTED`, OpenAI `insufficient_quota`, OpenCode usage limits), not only OpenCode-specific errors.
- Transient rate limits keep their original message text; only errors pi refuses to retry are rewritten into a retryable 429.
- Models without pricing data are no longer dropped from the catalog; they rank at a mid cost.
- The denylist path honors `PI_CODING_AGENT_DIR` instead of a hardcoded home directory.
- Packaged as a pi package: install with `pi install npm:pi-auto-route`.
- Tests: 18 cases covering the heuristic calibration and the failover lifecycle.

## 1.0.0

- Initial release.
- `auto` virtual model routing every turn by a locally calibrated difficulty heuristic (0.30 / 0.50 / 0.70 thresholds, 880 real turns).
- Four tiers (eco, standard, strong, frontier) with a thinking-level cap per tier.
- One model switch per turn: the starting model plans and makes the first `edit`/`write`.
- Automatic failover on timeouts and overloads, provider-wide avoidance on quota 429s, persistent denylist for permanent errors (400/404/410).
