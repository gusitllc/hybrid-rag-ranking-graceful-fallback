# Prior-Art Landscape

This document expands the prior-art analysis in
[`../DEFENSIVE-PUBLICATION.md`](../DEFENSIVE-PUBLICATION.md) §4–§5. It separates
the **well-trodden** ground (which this work adopts) from the **candidate-novel**
contribution, and provides the per-feature delta table.

## 1. Well-trodden (adopted as prior art)

| Area | Representative prior art | Used here as |
|------|--------------------------|--------------|
| Lexical ranking | TF-IDF (Spärck Jones 1972); BM25 (Robertson & Walker 1994) | The deterministic base ranker `B` |
| Title/recency signals | Standard IR feature engineering | Score boosts in `B` |
| Two-stage retrieve-then-rerank | Cohere Rerank (2023+); ColBERT / ColBERTv2 (2020, 2022) | The overall retrieve→rerank shape |
| Listwise LLM re-ranking | RankGPT (Sun et al., EMNLP 2023) | The overlay prompting style (index ordering) |
| Rank combination | Reciprocal Rank Fusion (Cormack et al. 2009) | Contrast — a fusion, not a fallback |
| Diversity re-ranking | MMR (Carbonell & Goldstein 1998) | Optional composable base variant |
| Resilience patterns | Circuit breaker / bulkhead / timeout (Nygard, *Release It!* 2007) | Contrast — ops middleware, not a ranker contract |
| Spend governance | Per-call / org LLM budget caps | The budget signal feeding the pre-call veto |

## 2. Candidate-novel (this disclosure's contribution)

The synthesis — not any single component — is the contribution:

1. **Criticality inversion**: the deterministic stage is the *critical path*; the
   LLM re-ranker is a *non-critical overlay*. The caller's contract depends only on
   the deterministic stage.
2. **Silent fail-open contract**: any re-ranker failure (timeout, error, 429,
   malformed output, invalid permutation, or budget breach) returns the
   deterministic ordering and is **not surfaced to the caller** — it is a non-event
   in the return value, visible only via telemetry.
3. **Pre-call budget veto**: a projected over-budget re-rank is skipped *before*
   the call, converting a would-be mid-request error into a routine base-path
   return.
4. **Permutation-validated, tail-preserving merge**: re-ranker output replaces the
   top-K only if it is a valid permutation of the top-K index set; documents outside
   the window keep their base order.

## 3. Prior-art delta table

| Prior source | What it has | What it LACKS | What THIS adds |
|--------------|-------------|---------------|----------------|
| Cohere Rerank API | Quality cross-encoder re-ranking | Re-rank is a mandatory dependency; failure fails the request | LLM re-rank as non-critical overlay; failure returns base silently |
| RankGPT (Sun 2023) | Listwise LLM re-ranking via index prompts | No fail-open contract; malformed output is an error; no budget/top-K gate tied to fallback | Permutation-validated, budget-gated, deadline-bounded fail-open wrapper |
| ColBERT / ColBERTv2 | Neural late-interaction re-ranking | Re-rank on the critical path; availability tied to the model service | Criticality inversion — deterministic stage owns availability/latency |
| Reciprocal Rank Fusion | Robust combination of ranked lists | Assumes all lists present; no fail-open relationship | A directional fallback (base ← rerank) with silent degradation |
| Circuit breaker (Nygard) | Trips on remote failure; sheds load | Generic middleware; trips often surfaced; not a ranker contract | Fail-open as part of the ranker's functional contract; caller never sees the trip |
| Budget caps | Enforce spend ceilings | Breach typically raised mid-request | Pre-call veto routing to base as a non-event |
| Naive retrieve→await-rerank | Simple; gets quality boost | Slow path is critical path | Decouples availability/latency/cost from the LLM |

## 4. Honesty attestation

These searches are **directional, not exhaustive**. They reflect a good-faith
review of widely-known products and literature as of June 2026. We do not claim to
have located every relevant reference. The purpose of this publication is to
**establish** public prior art as of 2026-06-25 so the described technique remains
freely practiceable and cannot be patented by others; it is not an adjudication of
any third party's novelty.
