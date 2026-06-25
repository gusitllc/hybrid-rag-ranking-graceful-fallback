# Figures

All figures from [`../DEFENSIVE-PUBLICATION.md`](../DEFENSIVE-PUBLICATION.md),
collected with captions. They render natively on GitHub via Mermaid.

---

## Figure 1 — System architecture

The base ranker is the only path the caller strictly depends on; everything to the
right of the gate is best-effort.

```mermaid
graph TD
    Q[Query q + candidate set D] --> B[Deterministic Base Ranker<br/>TF-IDF + title/recency boosts]
    B --> OB[(Ordered base result O_B)]
    OB --> GATE{Overlay gate:<br/>enabled? &nbsp; budget OK? &nbsp; size > min?}
    GATE -- no --> RET[Return O_B]
    GATE -- yes --> TOPK[Select top-K subset D_K]
    TOPK --> M[LLM Re-ranker M<br/>listwise index ordering]
    M -- success + valid permutation --> MERGE[Merge: O_M over D_K,<br/>O_B tail preserved]
    M -- error / timeout / budget / malformed --> FALLBACK[Fail open]
    MERGE --> RET2[Return merged result]
    FALLBACK --> RET3[Return O_B silently]
    RET --> CALLER([Caller])
    RET2 --> CALLER
    RET3 --> CALLER
    M -. failure telemetry .-> METRICS[/Metrics: rerank_attempts,<br/>rerank_fallbacks, reasons/]
```

---

## Figure 2 — Fail-open state machine

Every edge that is not a clean success funnels to `ReturnBase`, and `ReturnBase`
never throws.

```mermaid
stateDiagram-v2
    [*] --> Base
    Base --> Gate: O_B ready
    Gate --> ReturnBase: disabled / too few docs / over budget
    Gate --> AttemptRerank: enabled & within budget
    AttemptRerank --> Validate: adapter returned within deadline
    AttemptRerank --> FailOpen: error / timeout / 429 / empty
    Validate --> Merge: O_M is a valid permutation of D_K
    Validate --> FailOpen: malformed / not a permutation
    Merge --> ReturnMerged
    FailOpen --> ReturnBase: record reason, do NOT throw
    ReturnBase --> [*]
    ReturnMerged --> [*]
```

---

## Figure 3 — Logical data model

`RERANK_EVENT` is telemetry-only; it never affects the returned `SCORED_DOC` list
beyond setting `reranked` flags.

```mermaid
erDiagram
    QUERY ||--o{ SCORED_DOC : ranks
    DOCUMENT ||--|| SCORED_DOC : becomes
    RANK_INVOCATION ||--o{ SCORED_DOC : produces
    RANK_INVOCATION ||--o| RERANK_EVENT : may_emit

    DOCUMENT {
        string id
        string title
        string content
        timestamp updated_at
    }
    SCORED_DOC {
        int index "original position in D"
        float base_score "[0,1] from B"
        int final_rank "position in returned order"
        bool reranked "true if in top-K and merge applied"
    }
    RANK_INVOCATION {
        string query
        int candidate_count "|D|"
        int top_k "K used"
        string path "base | merged"
        int latency_ms
    }
    RERANK_EVENT {
        string outcome "success | fallback"
        string reason "timeout|error|429|budget|malformed|invalid_perm|empty"
        int tokens_estimated
        int deadline_ms
    }
```

---

## Figure 4 — Worked-example sequence

Shows both the success merge and the fail-open branch returning `O_B` silently.

```mermaid
sequenceDiagram
    participant C as Caller
    participant R as HybridRanker.rank
    participant B as BaseRanker
    participant G as OverlayGate
    participant M as LLM Adapter
    C->>R: rank(q, D, opts, adapter)
    R->>B: baseRank(q, D)
    B-->>R: O_B = [d3,d7,d1,d9,d5,...]
    R->>G: gate(enabled, |D|, budget)
    G-->>R: attempt (within budget)
    R->>M: rerank(q, topK=[d3,d7,d1,d9,d5], deadline=1500ms)
    alt success within deadline
        M-->>R: order [2,0,1,4,3]
        R->>R: validate permutation ✓
        R->>R: merge → [d1,d3,d7,d5,d9] ++ tail
        R-->>C: merged result (path=merged)
    else timeout / error / 429 / malformed
        M--xR: failure
        R->>R: record fallback reason
        R-->>C: O_B unchanged (path=base), no throw
    end
```
