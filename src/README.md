# Reference Implementation (clean-room, illustrative)

This directory contains an **original, clean-room, dependency-light** Node.js
reference implementation of the mechanism described in
[`../DEFENSIVE-PUBLICATION.md`](../DEFENSIVE-PUBLICATION.md).

> **It is illustrative, not production code.** It contains no proprietary source,
> credentials, endpoints, model identifiers, or infrastructure identifiers. It
> exists to *reduce the invention to practice* in a form anyone can read and run.

## Files

| File | What it shows |
|------|---------------|
| `hybrid-ranker.js` | The hybrid ranker: deterministic base stage (critical path), the overlay gate (enable + min-size + pre-call budget veto), a deadline-bounded re-ranker call, permutation validation, the order-preserving merge, and the **silent fail-open** to the base ordering. The LLM is injected as a pluggable `adapter`, so the module has zero external dependencies. |
| `selfcheck.js` | A runnable conformance check. It drives the ranker through a successful re-rank and through *every* failure mode (timeout, error, 429, malformed output, invalid permutation, empty, budget veto, disabled) and asserts the invariants: a valid total order is always returned, the overlay never throws to the caller, on any failure the returned order equals the base order, and the correct fallback reason is recorded. |

## How to run

Requires Node.js 18+ (uses ES modules and top-level `await`).

```bash
node src/selfcheck.js
```

Expected: all assertions print `ok` and the process exits 0 with
`44 passed, 0 failed`.

## What it demonstrates (mapping to the claims)

- **Claim 1 (fail-open contract).** `rank(...)` always resolves with a valid
  ordering; the `catch`/validation paths route every overlay failure to
  `failOpen(...)`, which returns the base ordering and records a reason without
  throwing.
- **Top-K + budget (Claims 3–4).** `estimateTokens` + the pre-call budget check veto
  an over-budget re-rank *before* any adapter call; `topK` bounds the input.
- **Deadline (Claim 5).** `withDeadline` races the adapter against `deadlineMs`; a
  breach is classified `timeout` and fails open.
- **Permutation validation + tail preservation (Claims 7–8).** `isValidPermutation`
  gates the merge; the tail beyond top-K is appended from the base order unchanged.
- **Pure overlay (Claim 12).** With `rerankEnabled: false`, the output is exactly the
  base ordering.

## Using it as a library

```js
import { rank } from './hybrid-ranker.js';

const adapter = {
  // Replace this mock with a real LLM bridge call. It must return either a string
  // containing an index array (RankGPT-style) or { order: number[] }.
  async rerank({ query, items, deadlineMs }) {
    // ...call your LLM here...
    return '[0,1,2,3,4]';
  },
};

const out = await rank(query, documents, { rerankEnabled: true, topK: 10 }, adapter);
// out.path is 'merged' or 'base'; out.results is always a valid total order.
```
