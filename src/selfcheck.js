/**
 * selfcheck.js — Runnable conformance check for hybrid-ranker.js.
 *
 * Copyright 2026 Gus IT LLC (Florida, USA). AGPL-3.0-or-later.
 *
 * Exercises every fallback branch and asserts the fail-open invariants of the
 * defensive publication "Hybrid RAG Ranking with Graceful LLM Fallback":
 *   (a) every call returns a valid total order,
 *   (b) no overlay failure ever throws to the caller,
 *   (c) on any failure the returned order equals the base order,
 *   (d) the correct fallback reason is recorded,
 *   (e) a successful re-rank re-orders only the top-K and preserves the tail.
 *
 * Run:  node src/selfcheck.js
 */

'use strict';

import { rank, baseRank, DEFAULTS } from './hybrid-ranker.js';

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass += 1; console.log('  ok  -', msg); }
  else { fail += 1; console.error('  FAIL-', msg); }
}

// Fixed clock so recency boosts are deterministic.
const FIXED_NOW = Date.UTC(2026, 5, 25);
const opts = (extra) => ({ rerankEnabled: true, topK: 5, deadlineMs: 50, now: () => FIXED_NOW, ...extra });

// A small candidate set; one doc ("thermal") is a lexical near-miss.
const DOCS = [
  { id: 'd1', title: 'Battery energy storage', content: 'grid-scale battery energy storage systems' },
  { id: 'd2', title: 'Solar panels', content: 'photovoltaic solar panels for homes' },
  { id: 'd3', title: 'Energy storage overview', content: 'renewable energy storage technologies overview' },
  { id: 'd4', title: 'Wind turbines', content: 'offshore wind turbine farms' },
  { id: 'd5', title: 'Pumped hydro', content: 'pumped hydro energy storage capacity' },
  { id: 'd6', title: 'Thermal storage', content: 'thermal energy storage molten salt' },
  { id: 'd7', title: 'Hydrogen', content: 'green hydrogen production and storage' },
];
const Q = 'renewable energy storage';

const baseOrder = baseRank(Q, DOCS, { ...DEFAULTS, now: () => FIXED_NOW }).map((s) => s.doc.id);

// ── Adapters representing each behavior ──────────────────────────────────────
const adapters = {
  success: { rerank: async ({ items }) => {
    // reverse the top-K order to prove a real reordering happened
    const order = items.map((_, i) => items.length - 1 - i);
    return `Sorted: ${JSON.stringify(order)}`;
  } },
  timeout: { rerank: () => new Promise(() => {}) }, // never resolves
  error:   { rerank: async () => { throw new Error('bridge down'); } },
  ratelimited: { rerank: async () => { throw Object.assign(new Error('429'), { code: '429' }); } },
  malformed: { rerank: async () => 'I think the order is roughly the first one then others' },
  invalidPerm: { rerank: async ({ items }) => JSON.stringify(items.map(() => 0)) }, // all zeros
  empty:   { rerank: async () => '' },
};

function isTotalOrder(results, n) {
  if (results.length !== n) return false;
  const ranks = new Set(results.map((r) => r.rank));
  return ranks.size === n;
}

async function run() {
  console.log('Hybrid RAG Ranking — fail-open self-check\n');
  console.log('base order:', baseOrder.join(' > '), '\n');

  // (e) success: top-K reordered, tail preserved, never throws
  {
    const out = await rank(Q, DOCS, opts(), adapters.success);
    const ids = out.results.map((r) => r.id);
    assert(out.path === 'merged', 'success: path=merged');
    assert(isTotalOrder(out.results, DOCS.length), 'success: returns a valid total order');
    const tail = ids.slice(5);
    assert(JSON.stringify(tail) === JSON.stringify(baseOrder.slice(5)), 'success: tail (beyond top-K) preserved');
    assert(out.results.slice(0, 5).every((r) => r.reranked), 'success: top-K flagged reranked');
  }

  // (a)-(d) each failure mode: base order returned, no throw, correct reason
  const cases = [
    ['timeout', adapters.timeout, 'timeout'],
    ['error', adapters.error, 'error'],
    ['ratelimited', adapters.ratelimited, '429'],
    ['malformed', adapters.malformed, 'invalid_perm'],
    ['invalidPerm', adapters.invalidPerm, 'invalid_perm'],
    ['empty', adapters.empty, 'invalid_perm'],
  ];
  for (const [name, adapter, expectReason] of cases) {
    let threw = false; let out;
    try { out = await rank(Q, DOCS, opts(), adapter); } catch { threw = true; }
    assert(!threw, `${name}: did not throw to caller`);
    assert(out?.path === 'base', `${name}: returned base path`);
    assert(out && isTotalOrder(out.results, DOCS.length), `${name}: valid total order`);
    const ids = out.results.map((r) => r.id);
    assert(JSON.stringify(ids) === JSON.stringify(baseOrder), `${name}: order equals base order`);
    assert(out.rerank.outcome === 'fallback', `${name}: outcome=fallback`);
    assert(out.rerank.reason === expectReason, `${name}: reason=${expectReason}`);
  }

  // budget veto: pre-call skip, base path, reason=budget
  {
    const out = await rank(Q, DOCS, opts({ budgetTokens: 1 }), adapters.success);
    assert(out.path === 'base' && out.rerank.reason === 'budget', 'budget: pre-call veto returns base');
  }

  // disabled overlay: identical to base, skipped
  {
    const out = await rank(Q, DOCS, opts({ rerankEnabled: false }), adapters.success);
    const ids = out.results.map((r) => r.id);
    assert(JSON.stringify(ids) === JSON.stringify(baseOrder), 'disabled: yields exactly base order');
    assert(out.rerank.reason === 'disabled', 'disabled: reason=disabled');
  }

  // empty input
  {
    const out = await rank(Q, [], opts(), adapters.success);
    assert(out.results.length === 0, 'empty input: returns empty result, no throw');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
}

await run();
