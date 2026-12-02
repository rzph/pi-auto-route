/**
 * local-model-router — routes short, chat-shaped prompts to a local llama.cpp
 * server (Qwen3.5-4B Q4_K_M, a 32768-token slot by default), then hands the
 * session back to the previous model. Neither the model nor the provider is
 * hardcoded: set LOCAL_PROVIDER / LOCAL_MODEL_ID to route to any other local
 * llama.cpp endpoint. The historical INKLING_* environment names still work as
 * aliases so existing installations do not break.
 *
 * Companion to auto-route: auto-route chooses the right cloud model per turn;
 * this extension takes the trivial prompts off the cloud entirely — but only
 * while the selected model is auto-route's virtual model (`auto/auto`): a
 * manually picked model is always respected and never delegates to the local
 * server. It stays out
 * of `pi.extensions` on purpose — without the local server it would do nothing
 * but warn. Setup: see local-model/README.md.
 *
 * Invariant: while a local model is current the loadout is narrowed
 * to pi's four built-ins (read, bash, edit, write) and `<available_skills>` is
 * emptied. It is therefore able to look something up or write a file when
 * selected on purpose; auto-routing still keeps work verbs on the cloud model,
 * while allowing short read-only tasks. A restore point holds the model and the
 * tool set to go back to; both sides live in one place, the `model_select`
 * handler, which fires for manual picks and for pi.setModel() alike. The tool
 * set the session started with is the safety net for a session restored
 * directly on the local model, where pi emits no model_select.
 *
 * The request-size guard is what keeps a long session alive: `contextFitsLocal`
 * adds the stripped prompt, the conversation history (from `ctx.getContextUsage()`,
 * or estimated from the projected messages when usage is unknown — right after a
 * compaction) and the new prompt, and refuses to route over
 * `LOCAL_MAX_REQUEST_TOKENS` (24 000 by default: the 32768 slot minus pi's output
 * reservation and a conservative tokenizer slack). Without it a routed turn
 * dies with `400 exceed_context_size_error`, and pi's overflow recovery can ask
 * the same local model to compact with an oversized `keepRecentTokens`.
 *
 * The tools the local turn keeps bring their own overflow: one `read` can
 * return more than the slot holds. The `context` hook therefore windows the
 * request while the local model is current, dropping the oldest messages and never
 * starting the slice on a tool result, so no call is orphaned. Pi re-adds the
 * prompt and the tool declarations after that hook, so trimming can never drop
 * them.
 *
 * The window is deliberately not the model's own limit: pi reserves
 * max(4096, 15 % of the input) tokens of output headroom, so a too small
 * `contextWindow` in models.json yields `max_completion_tokens: 1` and an
 * silently empty answer. See local-model/README.md.
 */

import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

// --- Configuration (env-overridable) ---------------------------------------

const PORT = Number(process.env.LOCAL_PORT ?? process.env.INKLING_PORT ?? 8080);
const SERVER_URL = `http://127.0.0.1:${PORT}`;
const PROVIDER = process.env.LOCAL_PROVIDER ?? process.env.INKLING_PROVIDER ?? "qwen-local";
const MODEL_ID = process.env.LOCAL_MODEL_ID ?? process.env.INKLING_MODEL_ID ?? "qwen3.5-4b-q4_k_m";
const START_SCRIPT = process.env.LOCAL_START_SCRIPT ?? process.env.INKLING_START_SCRIPT ?? "/data/llm/scripts/start-local-server.sh";
const STOP_SCRIPT = process.env.LOCAL_STOP_SCRIPT ?? process.env.INKLING_STOP_SCRIPT ?? "/data/llm/scripts/stop-local-server.sh";
const READY_TIMEOUT_MS = Number(process.env.LOCAL_READY_TIMEOUT_MS ?? process.env.INKLING_READY_TIMEOUT_MS ?? 180_000); // ~1-2 min here
const POLL_MS = 2_000;
/**
 * Hard ceiling on the local request size: the `-c 32768` slot minus the answer
 * budget (`maxTokens: 4096` in models.json) and a conservative margin for pi's
 * output reservation and tokenizer slack (chars/4 under-counts JSON, paths and
 * accented French). The historical INKLING_MAX_REQUEST_TOKENS is accepted as
 * an alias when LOCAL_MAX_REQUEST_TOKENS is not set.
 */
const MAX_REQUEST_TOKENS = Number(process.env.LOCAL_MAX_REQUEST_TOKENS ?? process.env.INKLING_MAX_REQUEST_TOKENS ?? 24_000);
/**
 * Auto-start of the local server. Disabled: prompts never launch the start
 * script on their own any more — start it with /local:start, or pick the local
 * model in /model (a manual pick still waits for the server, by design).
 * Set back to true to restore automatic warm-up on simple prompts.
 */
const AUTO_START = false;
/** Rough cost of the four built-in tool declarations, once per request. */
const BASE_TOOLS_TOKENS = 900;
/** Built-ins that fit the local window. Extension and MCP tools do not. */
const BASE_TOOLS = ["read", "bash", "edit", "write"] as const;

// --- Prompt & context classification -----------------------------------------

/**
 * Whether the local model can serve this prompt. The bar is not "is the task easy"
 * (auto-route's call) but "is this a chat turn": a short question with no code,
 * no work verbs (edit/write/bash/run). Read-only file tasks are allowed; the local model
 * can read them and they fit the window.
 */
export function isSimplePrompt(prompt: string): boolean {
	const p = prompt.trim();
	if (!p.length || p.startsWith("/")) return false;
	if (p.length > 300) return false;
	if (/```|[{}]|<\//.test(p)) return false;
	if (/\b(write|edit|bash|git\s+(?:commit|push)|patch|run\s+(?:the\s+)?tests?|run\s+(?:the\s+)?build|run\s+command)\b/i.test(p)) return false;
	if (/\b(corrige|modifie|cr[ée]e|écris|supprime|déplace|renomme|lance|execute|installe|compile|déploie|analyse)\b/i.test(p)) return false;
	// Continuation words ("continue", "vas-y", "reprends"…) resume work in
	// progress: they are never chat turns, whatever their length, and the local
	// model must not inherit a task started on the cloud.
	if (/^(?:continue\w*|vas-?y|reprends?|ensuite|fonce|go\s+on|keep\s+going|proceed|carry\s+on|resume\b|next\b|fais(?:-|\s)le|termine|finis)\b/i.test(p)) return false;
	// "lis /tmp/test.txt" is read-only; only reject paths that clearly imply write/edit
	if (/\/(home|data|tmp|usr|etc|var)\//.test(p) && !/^(?:lis|read|montre|affiche|regarde)\s/i.test(p)) return false;
	return true;
}

/**
 * Rough token estimate (chars / 4) for one projected message, mirroring pi's
 * own `estimateTokens` heuristic. Used wherever `ctx.getContextUsage()` cannot
 * answer: right after a compaction on a large-window model (whose default
 * `keepRecentTokens: 20000` is larger than this slot), and mid-turn, where the
 * tool results the local model just produced are what may overflow.
 */
export function estimateMessageTokens(msg: unknown): number {
	if (!msg || typeof msg !== "object") return 0;
	const m = msg as Record<string, unknown>;
	if (m.role === "system") return 0; // pi replays the prompt itself
	if (typeof m.summary === "string") return Math.ceil(m.summary.length / 4);
	if (typeof m.command === "string")
		return Math.ceil((m.command.length + String(m.output ?? "").length) / 4);
	const content = m.content;
	if (typeof content === "string") return Math.ceil(content.length / 4);
	if (!Array.isArray(content)) return 0;
	let chars = 0;
	for (const b of content) {
		if (!b || typeof b !== "object") continue;
		const block = b as Record<string, unknown>;
		if (block.type === "text") chars += String(block.text ?? "").length;
		else if (block.type === "thinking") chars += String(block.thinking ?? "").length;
		else if (block.type === "toolCall")
			chars += String(block.name ?? "").length + JSON.stringify(block.arguments ?? {}).length;
		else if (block.type === "image") chars += 4_800;
	}
	return Math.ceil(chars / 4);
}

function estimateHistoryTokens(ctx: ExtensionContext): number {
	const messages = ctx.sessionManager?.buildSessionProjection?.().messages;
	if (!Array.isArray(messages)) return 0;
	return messages.reduce((sum, msg) => sum + estimateMessageTokens(msg), 0);
}

/**
 * Estimate of the system prompt the local request will actually carry: the
 * chained prompt minus the `<tools>` listing and the `<available_skills>`
 * block (both are stripped for the turn), plus a flat allowance for the four
 * built-in declarations that the prompt string does not contain.
 */
export function estimateLocalPromptTokens(systemPrompt: string): number {
	const stripped = systemPrompt
		.replace(/<tools>[\s\S]*?<\/tools>/, "")
		.replace(/<available_skills>[\s\S]*?<\/available_skills>/, "")
		.replace(/<additional tools[\s\S]*?available\.\s*/i, "");
	return Math.ceil(stripped.length / 4) + BASE_TOOLS_TOKENS;
}

/**
 * Whether the local request (prompt + history + this turn) fits the configured
 * budget. Without this check a session that grew past the window returns
 * `400 exceed_context_size_error`, and overflow recovery can fail the same way.
 */
export function contextFitsLocal(
	ctx: ExtensionContext,
	prompt = "",
	systemPrompt = "",
	budget = MAX_REQUEST_TOKENS,
): boolean {
	const promptTokens = Math.ceil(prompt.length / 4);
	const usage = ctx.getContextUsage?.();
	const historyTokens =
		usage && typeof usage.tokens === "number" ? usage.tokens : estimateHistoryTokens(ctx);
	return estimateLocalPromptTokens(systemPrompt) + historyTokens + promptTokens <= budget;
}

// --- Server probe ------------------------------------------------------------

export type ServerState = "ready" | "starting" | "down";

export async function serverState(url = SERVER_URL, timeoutMs = 1_500): Promise<ServerState> {
	try {
		const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(timeoutMs) });
		if (r.ok) return "ready";
		return r.status === 503 ? "starting" : "down";
	} catch {
		return "down";
	}
}

async function waitForReady(timeoutMs: number): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if ((await serverState()) === "ready") return true;
		await new Promise((r) => setTimeout(r, POLL_MS));
	}
	return false;
}

// --- Extension ---------------------------------------------------------------

export default function (pi: ExtensionAPI) {
	/** Session state, all of it: which model and tools to give back, who started
	 *  the server, and whether the routing was ours (a manual pick is respected). */
	let restore: { model?: Model<Api>; tools?: string[] } = {};
	let sessionTools: string[] = [];
	let autoRouted = false;
	let startedByUs = false;

	const isLocalModel = (m?: Model<Api> | null): boolean => !!m && m.provider === PROVIDER && m.id === MODEL_ID;

	/** The local router only fires when the selected model is the auto-route
	 *  virtual model (`auto/auto`): a manually picked model is always respected. */
	const isAutoRoute = (m?: Model<Api> | null): boolean =>
		!!m && m.provider === "auto" && m.id === "auto";

	/** pi.setModel throws when the provider has no credentials. */
	async function setModel(model: Model<Api>): Promise<boolean> {
		try {
			return await pi.setModel(model);
		} catch {
			return false;
		}
	}

	async function leaveLocalModel(ctx: ExtensionContext): Promise<void> {
		autoRouted = false;
		const { model, tools } = restore;
		restore = {}; // first: the model_select this triggers is then a no-op
		// Fall back to the configured default when there is no recorded model (a
		// session restored directly on the local model) or when it left the catalog.
		const target =
			(model && ctx.modelRegistry.find(model.provider, model.id)) ?? defaultFromSettings(ctx);
		if (target && (await setModel(target))) pi.setActiveTools(tools ?? sessionTools);
	}

	function defaultFromSettings(ctx: ExtensionContext) {
		const { defaultProvider, defaultModel } = pi.getSettings();
		if (!defaultProvider || !defaultModel) return undefined;
		const found = ctx.modelRegistry.find(defaultProvider, defaultModel);
		return isLocalModel(found) ? undefined : found;
	}

	/**
	 * Starts the server when needed; never throws, answers "is it ready".
	 * - "wait": block until ready (`/local:start`, manual model selection).
	 * - "background": launch and return at once, so the current turn is never
	 *   stalled; the next simple prompt gets the local model.
	 */
	async function ensureServer(ctx: ExtensionContext, mode: "wait" | "background"): Promise<boolean> {
		const state = await serverState();
		if (state === "ready") return true;
		if (state === "starting") return mode === "wait" ? waitForReady(READY_TIMEOUT_MS) : false;

		ctx.ui.notify("Démarrage du serveur local…", "info");
		let result;
		try {
			result = await pi.exec("bash", [START_SCRIPT], { signal: ctx.signal, timeout: 30_000 });
		} catch (e) {
			ctx.ui.notify(`Démarrage du serveur local impossible : ${e instanceof Error ? e.message : e}`, "error");
			return false;
		}
		if (result.code !== 0) {
			ctx.ui.notify(`Démarrage du serveur local impossible : ${result.stderr.trim() || `code ${result.code}`}`, "error");
			return false;
		}
		startedByUs = result.stdout.includes("launched"); // "already-running" is not ours to kill

		if (mode === "background") {
			void waitForReady(READY_TIMEOUT_MS).then((ok) =>
				ctx.ui.notify(ok ? "Serveur local prêt" : "Serveur local : chargement trop long", ok ? "info" : "warning"),
			);
			return false;
		}
		const ok = await waitForReady(READY_TIMEOUT_MS);
		ctx.ui.notify(ok ? "Serveur local prêt" : "Serveur local indisponible", ok ? "info" : "error");
		return ok;
	}

	async function stopServer(ctx: ExtensionContext): Promise<void> {
		try {
			await pi.exec("bash", [STOP_SCRIPT], { timeout: 15_000 });
			startedByUs = false;
			ctx.ui.notify("Serveur local arrêté", "info");
		} catch (e) {
			ctx.ui.notify(`Arrêt impossible : ${e instanceof Error ? e.message : e}`, "error");
		}
	}

	pi.registerCommand("local:start", {
		description: "Démarrer le serveur local et attendre qu'il soit prêt",
		handler: async (_args, ctx) => {
			await ensureServer(ctx, "wait");
		},
	});

	pi.registerCommand("local:stop", {
		description: "Arrêter le serveur local",
		handler: async (_args, ctx) => stopServer(ctx),
	});

	pi.registerCommand("local:status", {
		description: "Afficher l'état du serveur local",
		handler: async (_args, ctx) => {
			const s = await serverState(SERVER_URL, 3_000);
			const label = s === "ready" ? "prêt" : s === "starting" ? "chargement en cours" : "arrêté";
			ctx.ui.notify(`Serveur local : ${label}`, "info");
		},
	});

	// Single home for the invariant: entering the local model saves the restore point and
	// narrows the loadout to the built-ins; leaving it, by any path, puts the
	// session's own tools back.
	pi.on("model_select", async (event, ctx) => {
		if (isLocalModel(event.model)) {
			if (isLocalModel(event.previousModel)) return; // already on the local model
			restore = { model: event.previousModel, tools: pi.getActiveTools() };
			pi.setActiveTools([...BASE_TOOLS]);
			if (await ensureServer(ctx, "wait")) return;
			ctx.ui.notify("Serveur local indisponible, retour au modèle précédent", "warning");
			await leaveLocalModel(ctx);
			return;
		}
		if (restore.tools) pi.setActiveTools(restore.tools);
		restore = {};
		autoRouted = false; // whoever left the local model, the local turn is over
	});

	pi.on("session_start", async (_event, ctx) => {
		sessionTools = pi.getActiveTools();
		restore = {};
		autoRouted = false;
		if (isLocalModel(ctx.model)) {
			// pi restored the selection without emitting model_select.
			pi.setActiveTools([...BASE_TOOLS]);
			if (AUTO_START) void ensureServer(ctx, "background");
		}
	});

	pi.on("before_agent_start", async (event, ctx) => {
		const prompt = event.messageType === "user" ? (event.prompt ?? "") : "";
		const userMessage = event.messageType === "user";
		const simpleAndFits =
			userMessage &&
			isSimplePrompt(prompt) &&
			contextFitsLocal(ctx, prompt, event.systemPrompt);
		// NEW routing to the local model: only when the selected model is the
		// auto-route virtual model. A manually picked model is always respected.
		const canRoute = simpleAndFits && isAutoRoute(ctx.model);

		if (!isLocalModel(ctx.model)) {
			if (!canRoute) return;
			if ((await serverState()) !== "ready") {
				if (AUTO_START) void ensureServer(ctx, "background"); // warm up for the next prompt
				return;
			}
			const local = ctx.modelRegistry.find(PROVIDER, MODEL_ID);
			if (!local) {
				ctx.ui.notify(`Modèle introuvable : ${PROVIDER}/${MODEL_ID}`, "error");
			} else if (await setModel(local)) {
				autoRouted = true; // model_select stripped the tools
				event.systemPromptOptions.skills = [];
				ctx.ui.notify("Requête simple → modèle local", "info");
			}
			return;
		}

		// Already local: an auto-routed turn leaves on a complex/heavy follow-up or a
		// dead server. A manual pick is kept, and the tools/skills stay stripped either way.
		if (autoRouted && (!simpleAndFits || (await serverState()) !== "ready")) {
			await leaveLocalModel(ctx);
			return;
		}
		event.systemPromptOptions.skills = [];
	});

	// The local answer is in: hand the session back before the next turn.
	pi.on("agent_settled", async (_event, ctx) => {
		if (autoRouted) await leaveLocalModel(ctx);
	});

	// Mid-turn window. The local model keeps read/bash/edit/write, so one large tool result
	// can exceed the remaining slot and trigger failed overflow recovery.
	// Dropping the oldest messages keeps
	// the request inside the window; pi re-adds the prompt and the tool
	// declarations after this hook, and the slice never starts on a tool result,
	// so no tool call is ever orphaned.
	pi.on("context", async (event, ctx) => {
		if (!isLocalModel(ctx.model) || event.messages.length === 0) return;
		const budget = Math.max(0, MAX_REQUEST_TOKENS - estimateLocalPromptTokens(ctx.getSystemPrompt()));
		const messages = event.messages;
		let tokens = 0;
		let start = 0;
		for (let i = messages.length - 1; i >= 0; i--) {
			tokens += estimateMessageTokens(messages[i]);
			if (tokens > budget) {
				start = i + 1;
				break;
			}
		}
		while (start < messages.length && messages[start]?.role === "toolResult") start++;
		if (start <= 0) return;
		return { messages: messages.slice(start) };
	});

	// Free the RAM: only a server we started, and only on a real exit.
	pi.on("session_shutdown", async (event, ctx) => {
		if (event.reason === "quit" && startedByUs) await stopServer(ctx);
	});
}
