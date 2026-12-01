/**
 * Tests for the per-turn cost refinement: the tier keeps deciding capability,
 * the cheapest model AT LEAST as capable wins for this exact context size.
 *
 * Run with:  node --test cost.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { estimateContextTokens, estimateTurnCost, cheapestAtLeastAsCapable } = await import(
	"./auto-route.ts"
);

/** Minimal model factory: only the fields the cost path reads. */
function model(id: string, cost?: { input: number; output: number; tiers?: any[] }): any {
	return { id, provider: "p", cost: cost && { cacheRead: 0, cacheWrite: 0, ...cost } };
}

test("estimateTurnCost: unknown pricing yields undefined, never a fake zero", () => {
	assert.equal(estimateTurnCost(model("noprice"), 10_000), undefined);
});

test("estimateTurnCost: context x input + output x output, per million tokens", () => {
	// 10k context at 1.25 + 2k output at 10 = 0.0125 + 0.02
	const cost = estimateTurnCost(model("pro", { input: 1.25, output: 10 }), 10_000, 2_000)!;
	assert.ok(Math.abs(cost - 0.0325) < 1e-9, `got ${cost}`);
});

test("estimateTurnCost: the 200k price tier applies only above its threshold", () => {
	const m = model("pro", {
		input: 1.25,
		output: 10,
		tiers: [{ inputTokensAbove: 200_000, input: 2.5, output: 15, cacheRead: 0, cacheWrite: 0 }],
	});
	const below = estimateTurnCost(m, 200_000, 0)!; // strictly greater rule: no tier at exactly 200k
	assert.ok(Math.abs(below - 0.25) < 1e-9, `got ${below}`);
	const above = estimateTurnCost(m, 200_001, 0)!;
	assert.ok(Math.abs(above - 0.5000025) < 1e-9, `got ${above}`);
});

test("estimateContextTokens: chars / 4 over string and block content", () => {
	const messages = [
		{ role: "user", content: "a".repeat(400) }, // 100 tokens
		{ role: "assistant", content: [{ type: "text", text: "b".repeat(396) }] },
	] as any;
	const tokens = estimateContextTokens(messages);
	assert.ok(tokens >= 199 && tokens <= 260, `got ${tokens}`); // JSON overhead on the block form
});

test("cheaper input only wins when the context is large enough", () => {
	// Representative: 1.25 in / 10 out. Challenger: 0.5 in / 12 out (at least as
	// capable by the output-price proxy, cheaper input, pricier output).
	const pro = model("pro", { input: 1.25, output: 10 });
	const cheapIn = model("cheapIn", { input: 0.5, output: 12 });
	const pool = [pro, cheapIn];
	// Short turn: output dominates, the challenger is more expensive.
	assert.equal(cheapestAtLeastAsCapable(pool, pro, 1_000), pro);
	// Long session: re-sent context dominates, the challenger wins.
	assert.equal(cheapestAtLeastAsCapable(pool, pro, 100_000), cheapIn);
});

test("a less capable model is never picked, even nearly free", () => {
	const pro = model("pro", { input: 1.25, output: 10 });
	const flash = model("flash", { input: 0.05, output: 0.4 }); // output < 10: below the floor
	assert.equal(cheapestAtLeastAsCapable([pro, flash], pro, 500_000), pro);
});

test("unknown prices never displace the representative", () => {
	const pro = model("pro", { input: 1.25, output: 10 });
	const unknown = model("unknown"); // no pricing at all
	assert.equal(cheapestAtLeastAsCapable([pro, unknown], pro, 500_000), pro);
	// And an unpriced representative is returned as-is.
	assert.equal(cheapestAtLeastAsCapable([pro, unknown], unknown, 500_000), unknown);
});

test("equal estimated cost keeps the representative (stability)", () => {
	const a = model("a", { input: 1, output: 5 });
	const b = model("b", { input: 2, output: 2.5 }); // same capability proxy, different mix
	const pool = [a, b];
	// 10k ctx, 2k out: a = 0.01 + 0.01 = 0.02 ; b = 0.02 + 0.005 = 0.025 -> a stays
	assert.equal(cheapestAtLeastAsCapable(pool, a, 10_000), a);
	// Exact tie: 0 ctx, 2k out would tie only with equal outputs; build one instead:
	const c = model("c", { input: 1, output: 5 });
	assert.equal(cheapestAtLeastAsCapable([a, c], a, 50_000), a);
});

test("price tiers can flip the winner on huge contexts", () => {
	// Representative is cheaper below 200k, more expensive above it.
	const a = model("a", {
		input: 1,
		output: 10,
		tiers: [{ inputTokensAbove: 200_000, input: 8, output: 10, cacheRead: 0, cacheWrite: 0 }],
	});
	const b = model("b", { input: 2, output: 10 }); // same capability proxy
	assert.equal(cheapestAtLeastAsCapable([a, b], a, 100_000), a); // a: 0.1+0.02 < b: 0.2+0.02
	assert.equal(cheapestAtLeastAsCapable([a, b], a, 300_000), b); // a: 2.4+0.02 > b: 0.6+0.02
});
