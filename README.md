# Hybrid RAG Ranking with Graceful LLM Fallback

> A two-stage retrieval ranker in which a deterministic, always-available lexical
> stage owns the critical path and an optional language-model re-ranking stage —
> bounded to a top-K subset and governed by a budget — runs off the critical path
> and **fails open** to the deterministic result on any timeout, error, or budget
> breach, without surfacing that failure to the caller.

---

**⚖️ DEFENSIVE PUBLICATION / PRIOR ART**

This repository is a **Technical Defensive Publication**. It is published to
establish a dated, citable record of prior art so that the technique described
herein remains free for anyone to practice and **cannot be patented by others**.

| Field | Value |
|-------|-------|
| Publisher / Copyright holder | **Gus IT LLC** (Florida, USA) |
| Author | **Gustavo Assuncao, PhD** |
| Publication date | **2026-06-25** |
| Version | **1.0** |
| Document type | Technical Defensive Publication (public prior art) |
| Classification | Public |
| License | AGPL-3.0-or-later (copyleft; commercial license available) |
| Deposit channel | To be assigned (IP.com / Zenodo / arXiv) — establishes a public, dated, citable prior-art record |

![status](https://img.shields.io/badge/status-published-success)
![type](https://img.shields.io/badge/type-defensive--publication-blue)
![license](https://img.shields.io/badge/license-AGPL--3.0-green)
![prior-art](https://img.shields.io/badge/prior--art-established_2026--06--25-informational)

---

## Abstract

Retrieval-augmented generation (RAG) pipelines increasingly insert a
language-model (LLM) re-ranking stage between candidate retrieval and answer
synthesis, because LLM re-rankers materially improve ordering quality. But LLM
re-rankers are slow, expensive, rate-limited, and occasionally unavailable. The
naive integration — call the retriever, then *await* the LLM re-ranker, then
return — promotes the slow, failure-prone stage onto the **critical path**: the
end-to-end latency, availability, and cost of retrieval all become hostage to the
LLM provider. A single provider timeout or a tripped spend cap turns a sub-100 ms
retrieval into a multi-second failure.

This publication describes a hybrid ranking architecture that inverts the
dependency. A deterministic lexical stage (TF-IDF-style scoring with title and
recency boosts) is the **critical path** and *always* returns a fully-ordered
result within a tight latency budget. The LLM re-ranking stage is structurally a
**non-critical-path enhancement**: it is invoked only on a bounded top-K subset of
the already-ordered deterministic output, it is governed by a per-call budget and
time bound, and — the central novelty — on **any** failure (bridge unavailability,
timeout, malformed output, or budget breach) the system **fails open**, returning
the deterministic ranking unchanged and *without surfacing the failure to the
caller*. The contract guarantees a valid, ordered result on every call; the LLM
can only ever *improve* the ordering, never degrade availability or latency.

The disclosure provides the architecture, the fail-open state machine, the
top-K/budget cost-bounding mechanics, a data model, a clean-room reference
implementation, a worked example, security and failure-mode analysis, framework
mappings, an evaluation methodology, and an enumerated set of inventive claims
(one independent plus fourteen dependent).

## Why this is published

We believe two-stage retrieval that *fails open from an LLM re-ranker to a
deterministic ranker* is a robustness pattern that should remain **freely
practiceable by everyone** — RAG infrastructure authors, search teams, and agent
builders alike. Rather than seek a patent on the fail-open guarantee, Gus IT LLC
publishes it defensively. By placing a complete, enabling, dated technical
description in the public domain under AGPL-3.0-or-later, we create prior art that bars a
later party from patenting the same technique and asserting it against
practitioners. The reference implementation is original, clean-room, and
dependency-light so that anyone can read it, run it, and adopt the pattern.

## Table of Contents

- **[DEFENSIVE-PUBLICATION.md](DEFENSIVE-PUBLICATION.md)** — the full technical
  whitepaper (architecture, mechanics, data model, claims, evaluation, appendices).
- **[docs/PRIOR-ART.md](docs/PRIOR-ART.md)** — prior-art landscape and delta table.
- **[docs/FIGURES.md](docs/FIGURES.md)** — all figures with captions.
- **[docs/OPEN-SOURCE-APP.md](docs/OPEN-SOURCE-APP.md)** — planned open-source
  reference app and deployment sketch.
- **[src/](src/)** — clean-room illustrative reference implementation
  ([src/README.md](src/README.md)).
- **[LICENSE](LICENSE)** — AGPL-3.0-or-later.
- **[NOTICE](NOTICE)** — attribution and defensive-publication statement.
- **[CITATION.cff](CITATION.cff)** — citation metadata.

## Planned open-source app

This repository is intended to seed a small open-source reference application: a
self-contained hybrid RAG ranking service that demonstrates the fail-open pattern
end-to-end, with a pluggable re-ranker adapter and a generic Kubernetes/AKS
deployment sketch. See **[docs/OPEN-SOURCE-APP.md](docs/OPEN-SOURCE-APP.md)**.

## License & Citation

Licensed under the **GNU Affero General Public License v3.0** — see [LICENSE](LICENSE). The AGPL-3.0-or-later
express patent grant is intentional for a prior-art release.

To cite this publication, see [CITATION.cff](CITATION.cff). Short form:

> Assuncao, Gustavo (2026). *Hybrid RAG Ranking with Graceful LLM Fallback.*
> Technical Defensive Publication, v1.0, Gus IT LLC. Published 2026-06-25.
