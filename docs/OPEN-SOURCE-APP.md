# Planned Open-Source Reference App

This defensive publication is intended to seed a small, self-contained open-source
application that demonstrates the **hybrid RAG ranking with graceful LLM fallback**
pattern end-to-end. This document sketches that app: what it does, its minimal
architecture, how it maps to the invention, and a generic deployment plan.

> The deployment sketch uses only generic Kubernetes/Helm primitives. It contains
> **no** internal cluster names, namespaces, registries, hostnames, or credentials.

## 1. What the app does

A stateless HTTP service, `rank-svc`, that exposes a ranking endpoint:

```
POST /rank
{
  "query": "renewable energy storage",
  "documents": [ { "id": "...", "title": "...", "content": "...", "updated_at": "..." }, ... ],
  "options": { "rerankEnabled": true, "topK": 10, "deadlineMs": 1500, "budgetTokens": 4000 }
}

200 OK
{
  "path": "merged" | "base",
  "results": [ { "id": "...", "rank": 0, "baseScore": 0.71, "reranked": true }, ... ],
  "rerank": { "outcome": "success" | "fallback", "reason": null | "timeout" | ... }
}
```

The endpoint **always** returns a valid ordering. The optional LLM re-rank either
improves the top-K or fails open silently (the `rerank` block is telemetry, not an
error).

A `GET /metrics` endpoint exposes Prometheus-style counters: `rerank_attempts`,
`rerank_success`, `rerank_fallbacks{reason}`, and base/e2e latency histograms.

## 2. Minimal architecture

```mermaid
graph LR
    C[Client / RAG pipeline] -->|POST /rank| SVC[rank-svc<br/>HTTP handler]
    SVC --> CORE[hybrid-ranker core<br/>base + overlay gate + fail-open merge]
    CORE -->|optional, bounded, deadline| ADP[reranker adapter]
    ADP -.-> MOCK[mock adapter]
    ADP -.-> LLM[LLM bridge adapter]
    CORE --> MET[/GET /metrics/]
```

Components:

| Component | Responsibility |
|-----------|----------------|
| `rank-svc` HTTP handler | Validate request, call the core ranker, shape the response |
| `hybrid-ranker` core | The published mechanism (this repo's `src/hybrid-ranker.js`) |
| reranker adapter | Pluggable: a mock for offline/dev, or an LLM-bridge adapter for prod |
| metrics endpoint | Expose fallback counters and latency histograms |

The core is exactly the clean-room module in [`../src/`](../src/); the app is a thin
HTTP shell around it plus a real LLM-bridge adapter.

## 3. Mapping to the invention

| Invention element | App realization |
|-------------------|-----------------|
| Deterministic critical path (R1, R2) | `hybrid-ranker` base stage runs in-process, no network |
| Top-K bound (R3) | `options.topK`, default 10 |
| Pre-call budget veto (R4) | `options.budgetTokens` checked before the adapter call |
| Deadline (R5) | `options.deadlineMs`, enforced by the core's deadline race |
| Silent fail-open (R6, R7) | Adapter failure → `path:"base"`, HTTP 200, no error to client |
| Permutation-validated merge (R8, R9) | Core validates and merges; tail preserved |
| Observability (R11) | `GET /metrics` + per-response `rerank` telemetry block |
| Externalized config (R12) | All knobs from request `options` and/or env defaults |

## 4. Deployment sketch (generic Kubernetes / AKS)

A single stateless Deployment + Service + HorizontalPodAutoscaler. The LLM bridge
endpoint and any model id are supplied via a ConfigMap / Secret at deploy time —
**never** baked into the image.

```yaml
# rank-svc.deployment.yaml (illustrative; no real identifiers)
apiVersion: apps/v1
kind: Deployment
metadata:
  name: rank-svc
spec:
  replicas: 2
  selector:
    matchLabels: { app: rank-svc }
  template:
    metadata:
      labels: { app: rank-svc }
    spec:
      containers:
        - name: rank-svc
          image: <your-registry>/rank-svc:1.0.0
          ports: [ { containerPort: 8080 } ]
          env:
            - name: RERANK_ENABLED
              value: "true"
            - name: RERANK_TOP_K
              value: "10"
            - name: RERANK_DEADLINE_MS
              value: "1500"
            - name: RERANK_BUDGET_TOKENS
              value: "4000"
            - name: RERANK_MODEL
              valueFrom: { configMapKeyRef: { name: rank-svc-config, key: model } }
            - name: LLM_BRIDGE_URL
              valueFrom: { secretKeyRef: { name: rank-svc-secrets, key: bridgeUrl } }
          readinessProbe: { httpGet: { path: /healthz, port: 8080 } }
          livenessProbe:  { httpGet: { path: /healthz, port: 8080 } }
---
apiVersion: v1
kind: Service
metadata: { name: rank-svc }
spec:
  selector: { app: rank-svc }
  ports: [ { port: 80, targetPort: 8080 } ]
```

```bash
# Generic apply (substitute your own registry/namespace)
kubectl apply -f rank-svc.deployment.yaml
kubectl rollout status deployment/rank-svc
```

Or as a Helm chart with `values.yaml` exposing `rerank.enabled`, `rerank.topK`,
`rerank.deadlineMs`, `rerank.budgetTokens`, `rerank.model`, and `llmBridge.url`.

**Operational note.** Because the ranker fails open, an LLM-bridge outage does
**not** require a `rank-svc` rollback or scale event — the service keeps returning
base rankings and the `rerank_fallbacks` metric rises. This is the operational
payoff of the architecture: the dependency's availability is decoupled from the
service's availability.

## 5. Roadmap

1. **v0** — library + self-check (this repo's `src/`).
2. **v1** — `rank-svc` HTTP service + mock and LLM-bridge adapters + `/metrics`.
3. **v2** — BM25 base option; optional hybrid dense+lexical base; pluggable budget
   governor.
4. **v3** — A/B evaluation harness (ΔnDCG@K on a labeled set) and a fault-injection
   conformance suite asserting the fail-open invariants.
