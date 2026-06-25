/**
 * hybrid-ranker.js — Clean-room illustrative reference implementation for the
 * defensive publication "Hybrid RAG Ranking with Graceful LLM Fallback".
 *
 * Copyright 2026 Gus IT LLC (Florida, USA). AGPL-3.0-or-later.
 *
 * THIS IS ILLUSTRATIVE, CLEAN-ROOM CODE — not production code. It contains no
 * proprietary source, credentials, endpoints, or infrastructure identifiers. It
 * exists to demonstrate, in runnable form, the NOVEL MECHANISM:
 *
 *   - a deterministic lexical base ranker that ALWAYS returns a total order
 *     (the critical path), and
 *   - an OPTIONAL LLM re-ranking overlay that is bounded (top-K + pre-call budget),
 *     deadline-limited, permutation-validated, and SILENTLY FAILS OPEN to the base
 *     ordering on any failure — never surfacing that failure to the caller.
 *
 * The LLM is injected as a pluggable `adapter`, so this file has zero external
 * dependencies and can run on stock Node.js.
 */

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Configuration defaults (all externally overridable per call — R12)
// ─────────────────────────────────────────────────────────────────────────────
const DEFAULTS = Object.freeze({
  rerankEnabled: false,   // master switch for the overlay
  topK: 10,               // max docs sent to the re-ranker (R3)
  minDocsForRerank: 3,    // skip overlay below this candidate count (R9 gate)
  deadlineMs: 1500,       // per-call deadline; breach => fail open (R5)
  budgetTokens: 4000,     // pre-call token budget ceiling (R4)
  snippetChars: 200,      // content snippet cap fed to the re-ranker
  titleChars: 100,        // title cap fed to the re-ranker
  recencyBoost7d: 0.3,
  recencyBoost30d: 0.1,
  now: () => Date.now(),  // injectable clock => deterministic recency in tests
});

// ─────────────────────────────────────────────────────────────────────────────
// Deterministic base ranker (the critical path — R1, R2)
// ─────────────────────────────────────────────────────────────────────────────

/** Lowercase, strip punctuation, split on whitespace, drop empties. */
function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .split(/\s+/)
    .filter(Boolean);
}

/** Within-document term frequency map. */
function termFrequency(tokens) {
  const tf = Object.create(null);
  for (const t of tokens) tf[t] = (tf[t] || 0) + 1;
  const total = tokens.length || 1;
  for (const k of Object.keys(tf)) tf[k] /= total;
  return tf;
}

/** Score one document against the query. Pure, CPU-only, clamped to [0,1]. */
function baseScore(query, doc, cfg) {
  const qTokens = tokenize(query);
  const text = typeof doc === 'string' ? doc : (doc.content || doc.text || '');
  const docTf = termFrequency(tokenize(text));

  let rel = 0;
  for (const qt of qTokens) if (docTf[qt]) rel += docTf[qt];

  const titleTokens = tokenize(doc.title || doc.name || '');
  for (const qt of qTokens) if (titleTokens.includes(qt)) { rel += 0.5; break; }

  const stamp = doc.updated_at || doc.created_at;
  if (stamp) {
    const ageDays = (cfg.now() - new Date(stamp).getTime()) / 86400000;
    if (ageDays < 7) rel += cfg.recencyBoost7d;
    else if (ageDays < 30) rel += cfg.recencyBoost30d;
  }
  return Math.min(rel, 1);
}

/** Produce the deterministic total order O_B. Stable: ties keep input order. */
function baseRank(query, documents, cfg) {
  const scored = documents.map((doc, index) => ({
    index, doc, baseScore: baseScore(query, doc, cfg), reranked: false,
  }));
  scored.sort((a, b) => (b.baseScore - a.baseScore) || (a.index - b.index));
  return scored;
}

// ─────────────────────────────────────────────────────────────────────────────
// Overlay helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Rough token estimate for the top-K prompt (illustrative budget model). */
function estimateTokens(query, topDocs, cfg) {
  let chars = query.length + 64; // prompt scaffold
  for (const s of topDocs) {
    chars += Math.min((s.doc.title || '').length, cfg.titleChars);
    chars += Math.min((s.doc.content || s.doc.text || '').length, cfg.snippetChars);
    chars += 8;
  }
  return Math.ceil(chars / 4); // ~4 chars/token heuristic
}

/** Validate that `order` is a permutation of 0..n-1 (R8). */
function isValidPermutation(order, n) {
  if (!Array.isArray(order) || order.length !== n) return false;
  const seen = new Set();
  for (const i of order) {
    if (!Number.isInteger(i) || i < 0 || i >= n || seen.has(i)) return false;
    seen.add(i);
  }
  return true;
}

/** Race a promise against a deadline; reject with a TIMEOUT marker on breach. */
function withDeadline(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('deadline'), { code: 'timeout' })), ms);
    Promise.resolve(promise).then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// The composed hybrid ranker (Claim 1)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * rank(query, documents, options, adapter) -> { results, path, rerank, metrics }
 *
 * ALWAYS resolves with a valid total ordering. Never rejects due to the overlay.
 *
 * @param adapter Optional async re-ranker:
 *        adapter.rerank({ query, items, deadlineMs }) -> string | { order: number[] }
 *        `items` is the top-K array of { title, snippet }. The adapter may return
 *        raw text containing an index array (RankGPT-style) or a structured order.
 */
async function rank(query, documents, options = {}, adapter = null) {
  const cfg = { ...DEFAULTS, ...options };
  const metrics = { attempts: 0, success: 0, fallbacks: 0, lastReason: null };

  // ── Critical path: always produce O_B ────────────────────────────────────
  if (!Array.isArray(documents) || documents.length === 0) {
    return { results: [], path: 'base', rerank: { outcome: 'skipped', reason: 'empty' }, metrics };
  }
  const base = baseRank(query, documents, cfg);

  // ── Overlay gate (R3, R4, R9) ─────────────────────────────────────────────
  const gateReason = overlayGateReason(base, adapter, cfg);
  if (gateReason) {
    return { results: shape(base), path: 'base', rerank: { outcome: 'skipped', reason: gateReason }, metrics };
  }

  const topDocs = base.slice(0, cfg.topK);

  // ── Pre-call budget veto (R4) — a breach is NOT an error ──────────────────
  const estTokens = estimateTokens(query, topDocs, cfg);
  if (estTokens > cfg.budgetTokens) {
    return failOpen(base, metrics, 'budget', { estTokens });
  }

  // ── Attempt the overlay under a deadline; ANY failure => fail open (R5–R7)─
  metrics.attempts += 1;
  try {
    const items = topDocs.map((s) => ({
      title: String(s.doc.title || '').slice(0, cfg.titleChars),
      snippet: String(s.doc.content || s.doc.text || '').slice(0, cfg.snippetChars),
    }));
    const raw = await withDeadline(
      adapter.rerank({ query, items, deadlineMs: cfg.deadlineMs }),
      cfg.deadlineMs,
    );
    const order = parseOrder(raw);
    if (!isValidPermutation(order, topDocs.length)) {
      return failOpen(base, metrics, 'invalid_perm');
    }
    // ── Validated, order-preserving merge (R8, R9) ──────────────────────────
    const merged = order.map((i) => ({ ...topDocs[i], reranked: true }));
    const tail = base.slice(cfg.topK);
    metrics.success += 1;
    return { results: shape([...merged, ...tail]), path: 'merged', rerank: { outcome: 'success', reason: null }, metrics };
  } catch (err) {
    return failOpen(base, metrics, classifyFailure(err));
  }
}

/** Map a thrown error to a categorized fallback reason. */
function classifyFailure(err) {
  const code = err?.code;
  if (code === 'timeout' || code === '429' || code === 'empty') return code;
  return 'error';
}

/** Decide whether to skip the overlay; returns a reason string or null. */
function overlayGateReason(base, adapter, cfg) {
  if (!cfg.rerankEnabled) return 'disabled';
  if (typeof adapter?.rerank !== 'function') return 'no_adapter';
  if (base.length < cfg.minDocsForRerank) return 'too_few_docs';
  return null;
}

/** Parse an adapter response into an index order (accepts text or structured). */
function parseOrder(raw) {
  if (raw && Array.isArray(raw.order)) return raw.order;
  const text = typeof raw === 'string' ? raw : '';
  const m = /\[[\d,\s]+\]/.exec(text);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

/** Record a fallback and return the base ordering — never throws (R6, R7, R11). */
function failOpen(base, metrics, reason, extra) {
  metrics.fallbacks += 1;
  metrics.lastReason = reason;
  return { results: shape(base), path: 'base', rerank: { outcome: 'fallback', reason, ...extra }, metrics };
}

/** Project the internal scored list to a stable public result shape. */
function shape(list) {
  return list.map((s, rank) => ({
    id: s.doc && s.doc.id !== undefined ? s.doc.id : s.index,
    index: s.index,
    rank,
    baseScore: Number(s.baseScore.toFixed(6)),
    reranked: !!s.reranked,
  }));
}

export {
  rank, baseRank, baseScore, tokenize, termFrequency,
  isValidPermutation, parseOrder, estimateTokens, DEFAULTS,
};
