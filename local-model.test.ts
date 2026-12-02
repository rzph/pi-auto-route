/**
 * Tests for the local Qwen router: the prompt gate, the request-size guard
 * that keeps a long session off a 32768-token server, and the state machine
 * that owns the model/tool switches (the parts that broke at runtime before
 * ever reaching a type check).
 *
 * Run with:  node --test local-model.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

// The module reads its config at import time: point it at a test port and keep
// the readiness loop short enough that a stray poll cannot hang the run.
process.env.LOCAL_PORT = "8"; // nothing listens on a reserved port
process.env.LOCAL_READY_TIMEOUT_MS = "200";

const {
	default: localModelRouter,
	isSimplePrompt,
	contextFitsLocal,
	estimateLocalPromptTokens,
} = await import("./local-model/local-model-router.ts");

// --- Fakes -------------------------------------------------------------------

const LOCAL = { provider: "qwen-local", id: "qwen3.5-4b-q4_k_m" };
const REMOTE = { provider: "opencode-go", id: "gemini-4-argon" };
const GOOGLE = { provider: "google", id: "gemini-4-hydrogen" };
/** auto-route's virtual model: the only selection that delegates to the local server. */
const AUTO = { provider: "auto", id: "auto" };
const ALL_TOOLS = ["read", "bash", "edit", "write"];
const CLOUD_TOOLS = ["read", "bash", "edit", "write", "codemode", "mcp__spotify__play"];

/**
 * A fake pi that behaves like the real one on the point that matters: setModel
 * emits model_select with the previous model, for a manual pick and for an
 * extension call alike.
 */
function fakePi() {
	const handlers: Record<string, Array<(e: any, c: any) => Promise<unknown>>> = {};
	const commands: Record<string, (args: string, ctx: FakeCtx) => Promise<unknown>> = {};
	const state = {
		model: REMOTE as { provider: string; id: string },
		tools: [...CLOUD_TOOLS],
		execs: [] as string[][],
		notices: [] as string[],
		/** scripted answers for /health, last one repeats */
		health: [503] as number[],
		contextTokens: 200 as number | null,
		projectedMessages: [] as unknown[],
		/** the prompt string pi reports for the current loadout */
		systemPrompt: "<docs>\nPi documentation\n</docs>",
	};
	const pi = {
		on(event: string, fn: (e: any, c: any) => Promise<unknown>) {
			(handlers[event] ||= []).push(fn);
		},
		registerCommand(name: string, def: { handler: (args: string, ctx: FakeCtx) => Promise<unknown> }) {
			commands[name] = def.handler;
		},
		exec: async (command: string, args: string[]) => {
			state.execs.push([command, ...args]);
			return { stdout: "launched pid=4242", stderr: "", code: 0 };
		},
		setModel: async (model: { provider: string; id: string }) => {
			const previousModel = state.model;
			state.model = model;
			await fire("model_select", { model, previousModel, source: "set" });
			return true;
		},
		getSettings: () => ({ defaultProvider: REMOTE.provider, defaultModel: REMOTE.id }),
		getActiveTools: () => [...state.tools],
		setActiveTools: (tools: string[]) => {
			state.tools = [...tools];
		},
	};
	type FakeCtx = {
		ui: { notify: (msg: string, level?: string) => void };
		model: { provider: string; id: string };
		modelRegistry: { find: (p: string, id: string) => unknown };
		getContextUsage: () => { tokens: number | null; contextWindow: number; percent: number | null };
		sessionManager: { buildSessionProjection: () => { messages: unknown[] } };
		getSystemPrompt: () => string;
		signal?: AbortSignal;
	};
	const ctx = (): FakeCtx => ({
		ui: { notify: (msg) => state.notices.push(msg) },
		get model() {
			return state.model;
		},
		modelRegistry: {
			find: (provider, id) =>
				[AUTO, LOCAL, REMOTE, GOOGLE].find((m) => m.provider === provider && m.id === id),
		},
		getContextUsage: () => ({
			tokens: state.contextTokens,
			contextWindow: 200_000,
			percent: state.contextTokens === null ? null : (state.contextTokens / 200_000) * 100,
		}),
		sessionManager: {
			buildSessionProjection: () => ({ messages: state.projectedMessages }),
		},
		getSystemPrompt: () => state.systemPrompt,
	});
	const fire = async (event: string, payload: Record<string, unknown>, c = ctx()) => {
		let last: unknown;
		for (const fn of handlers[event] || []) last = await fn({ type: event, ...payload }, c);
		return last as any;
	};
	localModelRouter(pi as never);
	return { pi, ctx, commands, handlers, fire, state };
}

/** fetch stub: /health answers from the scripted code list, the last one repeating. */
function stubHealth(state: { health: number[] }) {
	const real = globalThis.fetch;
	let calls = 0;
	globalThis.fetch = (async () => {
		const code = state.health[Math.min(calls++, state.health.length - 1)];
		if (code === 0) throw new TypeError("connection refused");
		return { ok: code === 200, status: code } as Response;
	}) as typeof fetch;
	return () => {
		globalThis.fetch = real;
		calls = 0;
	};
}

const userTurn = (prompt: string) =>
	({
		messageType: "user",
		prompt,
		systemPrompt: "",
		systemPromptOptions: { skills: [{ name: "herdr" }] },
	}) as never;

// --- Prompt gate -------------------------------------------------------------

test("greetings and short questions are local material", () => {
	for (const p of ["bonjour", "combien font 2+2 ?", "c'est quoi un mutex ?", "what's the capital of France?"]) {
		assert.ok(isSimplePrompt(p), `expected simple: ${p}`);
	}
});

test("empty input and slash commands never route", () => {
	assert.equal(isSimplePrompt(""), false);
	assert.equal(isSimplePrompt("   "), false);
	assert.equal(isSimplePrompt("/model"), false);
	assert.equal(isSimplePrompt("/local:stop"), false);
});

test("read-only file tasks are local material", () => {
	for (const p of [
		"lis le fichier README.md",
		"lis /tmp/test.txt",
		"read package.json",
		"montre le contenu de ~/notes.md",
	]) {
		assert.ok(isSimplePrompt(p), `expected simple: ${p}`);
	}
});

test("write/bash/run tasks stay on the cloud model", () => {
	for (const p of [
		"corrige le bug dans /home/rzph/projet/src/main.ts",
		"```js\nconsole.log(1)\n```",
		"run the tests",
		"je veux un JSON avec { \"a\": 1 }",
		"git commit puis push",
		"analyse ce script shell",
	]) {
		assert.equal(isSimplePrompt(p), false, `expected not simple: ${p}`);
	}
});

test("continuation words never route: they resume work in progress", () => {
	for (const p of [
		"continue",
		"continue le refactor",
		"vas-y",
		"reprends le projet",
		"ensuite",
		"fais-le",
		"fonce",
		"go on",
		"keep going",
		"proceed",
		"next",
		"termine ça",
		"finis le job",
	]) {
		assert.equal(isSimplePrompt(p), false, `a continuation word must not reach the local model: ${p}`);
	}
});

test("length cap", () => {
	assert.ok(isSimplePrompt("a".repeat(299)));
	assert.equal(isSimplePrompt("a".repeat(301)), false);
});

// --- Routing state machine ---------------------------------------------------

test("a simple prompt routes to the local model on the built-in tools, and the session is handed back", async () => {
	const { fire, state } = fakePi();
	state.health = [200];
	state.model = AUTO; // /model → auto
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		const turn = userTurn("bonjour") as any;
		await fire("before_agent_start", turn);
		assert.deepEqual(state.model, LOCAL, "the local model answers the simple turn");
		assert.deepEqual(
			state.tools,
			ALL_TOOLS,
			"only the four built-ins fit the local window; extension and MCP tools must go",
		);
		assert.deepEqual(turn.systemPromptOptions.skills, [], "skills are stripped for the local turn");

		await fire("agent_settled", {});
		assert.deepEqual(state.model, AUTO, "the session goes back on its own");
		assert.deepEqual(state.tools, CLOUD_TOOLS, "and keeps its full tool set");
	} finally {
		restore();
	}
});

test("a simple prompt stays on the main model when session context exceeds the local window", async () => {
	const { fire, state } = fakePi();
	state.health = [200];
	state.model = AUTO;
	state.contextTokens = 50_000; // long session history
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		const turn = userTurn("pourquoi pi-auto-route utilise la regex ?") as any;
		await fire("before_agent_start", turn);
		assert.deepEqual(
			state.model,
			AUTO,
			"routing 50k tokens to a 32768-token server would fail with 400 exceed_context_size_error",
		);
		assert.deepEqual(state.tools, CLOUD_TOOLS);
		assert.equal(turn.systemPromptOptions.skills.length, 1);
	} finally {
		restore();
	}
});

test("post-compaction unknown usage falls back to projected message size", async () => {
	const { ctx, fire, state } = fakePi();
	state.health = [200];
	state.model = AUTO;
	state.contextTokens = null; // right after compaction on the main model (keepRecentTokens: 20000)
	state.projectedMessages = [
		{ role: "compactionSummary", summary: "s".repeat(90_000) },
		{ role: "user", content: "u".repeat(100_000) },
	];
	const restore = stubHealth(state);
	try {
		assert.equal(contextFitsLocal(ctx() as never, "bonjour"), false);
		await fire("session_start", {});
		await fire("before_agent_start", userTurn("bonjour"));
		assert.deepEqual(state.model, AUTO, "post-compaction history (~47.5k tokens) must not route locally");
	} finally {
		restore();
	}
});

test("a complex prompt is never routed, and cancels an earlier local routing", async () => {
	const { fire, state } = fakePi();
	state.health = [200];
	state.model = AUTO;
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		await fire("before_agent_start", userTurn("reprends le projet et corrige le build"));
		assert.deepEqual(state.model, AUTO);
		assert.deepEqual(state.tools, CLOUD_TOOLS);

		await fire("before_agent_start", userTurn("bonjour"));
		assert.deepEqual(state.model, LOCAL);
		await fire("before_agent_start", userTurn("maintenant patch le fichier de config"));
		assert.deepEqual(state.model, AUTO, "the follow-up leaves the local model before the turn runs");
		assert.deepEqual(state.tools, CLOUD_TOOLS);
	} finally {
		restore();
	}
});

test("the request-size guard measures the local prompt, not the cloud one", () => {
	// A real trusted-project prompt: tools listing + skills + docs.
	const cloudPrompt = [
		"You are a coding assistant running inside pi.",
		"<tools>\n- read: Read file contents\n- codemode: Run JavaScript that calls other tools\n</tools>",
		"<available_skills>\n" + "x".repeat(14_000) + "\n</available_skills>",
		"Additional tools may be available.\n",
		"<docs>\nMain documentation: /home/rzph/.pi/agent/install/releases/1.6.0/README.md\n</docs>",
		"<project_instructions path=\"/home/rzph/.pi/agent/AGENTS.md\">\n" +
			"Réponds toujours en français.\n".repeat(30) +
			"</project_instructions>",
	].join("\n\n");

	const local = estimateLocalPromptTokens(cloudPrompt);
	assert.ok(local < 1_500, `the stripped prompt must cost ~1k tokens, got ${local}`);
	assert.ok(
		Math.ceil(cloudPrompt.length / 4) > 3_500,
		"the cloud prompt is what the guard must not charge the local slot for",
	);
});

test("a cold server is never launched by a prompt: /local:start owns that decision", async () => {
	const { fire, state, commands } = fakePi();
	state.health = [0]; // cold: nothing listens
	state.model = AUTO;
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		await fire("before_agent_start", userTurn("bonjour"));
		assert.deepEqual(state.model, AUTO, "no automatic model load behind the user's back");
		assert.deepEqual(state.tools, CLOUD_TOOLS);
		await new Promise((r) => setTimeout(r, 50));
		assert.equal(state.execs.length, 0, "a prompt never starts the server");

		// Once started explicitly, the NEXT simple prompt goes local.
		restore(); // reset the /health call counter before the explicit start
		const restore2 = stubHealth(state);
		state.health = [0, 200];
		await commands["local:start"]("", ctxOf({ state }));
		assert.equal(state.execs.length, 1, "the explicit command started it once");
		await fire("before_agent_start", userTurn("merci"));
		assert.deepEqual(state.model, LOCAL);
	} finally {
		restore();
	}
});

test("a simple prompt never leaves a manually selected model, even with the server ready", async () => {
	const { fire, state } = fakePi();
	state.health = [200];
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		await fire("before_agent_start", userTurn("bonjour"));
		assert.deepEqual(
			state.model,
			REMOTE,
			"only the auto/auto selection delegates trivial turns to the local model",
		);
		assert.deepEqual(state.tools, CLOUD_TOOLS);
	} finally {
		restore();
	}
});

test("a manual manual pick of the local model keeps the session, and gives it the built-in tools", async () => {
	const { pi, fire, state } = fakePi();
	state.health = [200];
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		await pi.setModel(LOCAL); // /model → the local model
		assert.deepEqual(state.tools, ALL_TOOLS, "the full loadout never fits, the four built-ins do");

		await fire("before_agent_start", userTurn("reprends le projet et corrige le build"));
		assert.deepEqual(state.model, LOCAL, "a deliberate selection is not overridden");

		await pi.setModel(REMOTE);
		assert.deepEqual(state.tools, CLOUD_TOOLS, "leaving the local model by hand restores the tools");
	} finally {
		restore();
	}
});

test("the tool set is restored even when the user switches models mid-flight", async () => {
	const { pi, fire, state } = fakePi();
	state.health = [200];
	state.model = AUTO;
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		await fire("before_agent_start", userTurn("bonjour"));
		assert.deepEqual(state.tools, ALL_TOOLS);
		await pi.setModel(GOOGLE); // manual escape hatch
		assert.deepEqual(state.model, GOOGLE);
		assert.deepEqual(
			state.tools,
			CLOUD_TOOLS,
			"a switch captured while the tools were narrowed must not stick",
		);
		await fire("agent_settled", {}); // no-op, must not clobber the manual choice
		assert.deepEqual(state.model, GOOGLE);
	} finally {
		restore();
	}
});

test("a local turn whose tool results blow the window is windowed, not rejected", async () => {
	const { fire, state } = fakePi();
	state.health = [200];
	state.model = AUTO;
	const restore = stubHealth(state);
	const big = (n: number) => "x".repeat(n);
	const messages = [
		{ role: "user", content: big(4_000) },
		{ role: "assistant", content: [{ type: "toolCall", name: "read", arguments: { path: big(60) } }] },
		{ role: "toolResult", content: big(120_000) }, // ~30k tokens: over the request budget
		{ role: "assistant", content: [{ type: "text", text: "voici le fichier" }] },
	];
	try {
		await fire("session_start", {});
		await fire("before_agent_start", userTurn("bonjour"));
		assert.deepEqual(state.model, LOCAL, "on the local model, so the window hook is armed");

		const result = await fire("context", { messages });
		assert.ok(result?.messages, "the handler rewrote the request");
		assert.ok(
			!result.messages.some((m: any) => m.role === "toolResult"),
			"the oversized tool result must not be sent",
		);
		assert.notEqual(result.messages[0].role, "toolResult", "a slice never starts on an orphan result");
		assert.equal(result.messages.at(-1).role, "assistant", "the newest message always survives");
	} finally {
		restore();
	}
});

test("the cloud request is never windowed: only the local model has a small slot", async () => {
	const { fire, state } = fakePi();
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		const result = await fire("context", {
			messages: [{ role: "user", content: "x".repeat(400_000) }],
		});
		assert.equal(result, undefined, "a normal model keeps its full history untouched");
	} finally {
		restore();
	}
});

test("/local:stop runs the stop script; a server we did not start survives the session", async () => {
	const { commands, fire, state } = fakePi();
	state.health = [0];
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		await fire("session_shutdown", { reason: "quit" });
		assert.equal(state.execs.length, 0, "an externally started server is not killed on exit");

		await commands["local:stop"]("", ctxOf({ state }));
		assert.match(state.execs.at(-1)?.join(" ") ?? "", /stop-local-server\.sh/);
	} finally {
		restore();
	}
});

test("/local:start is a dedicated pi command that launches and waits for the server", async () => {
	const { commands, state } = fakePi();
	state.health = [0, 200];
	const restore = stubHealth(state);
	try {
		await commands["local:start"]("", ctxOf({ state }));
		assert.equal(state.execs.length, 1);
		assert.match(state.execs[0].join(" "), /start-local-server\.sh/);
	} finally {
		restore();
	}
});

test("reloading a session does not kill the server, and does not restart it", async () => {
	const { fire, state } = fakePi();
	state.health = [0];
	const restore = stubHealth(state);
	try {
		await fire("session_start", {});
		await fire("before_agent_start", userTurn("bonjour"));
		await new Promise((r) => setTimeout(r, 50));
		assert.equal(state.execs.length, 0, "no implicit start on session restore either");
		await fire("session_shutdown", { reason: "reload" });
		assert.equal(state.execs.length, 0, "a reload must not kill what the user started");
	} finally {
		restore();
	}
});

function ctxOf(_deps: { state: unknown }) {
	return {
		ui: { notify: () => {} },
		model: REMOTE,
		modelRegistry: { find: () => LOCAL },
	} as never;
}
