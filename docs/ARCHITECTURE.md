# StackMap — System Architecture

## 1. High-Level Architecture

StackMap is a modular MERN (MongoDB, Express.js, React.js, Node.js) application designed around **evidence-backed change intelligence**.

```mermaid
flowchart LR
  User["Engineer (Browser)"] --> React["React 19 + Vite + Tailwind + React Flow + GSAP"]
  React -->|"REST JSON (/api/v1/*)"| Express["Express.js API + JWT/RBAC + Zod"]
  Express --> Mongo["MongoDB (Mongoose 9 Models)"]
  Express --> Graph["Deterministic BFS Impact Engine"]
  Express --> Rules["Deterministic Completeness Checks"]
  Express --> Redact["Secret Redactor + Token Budget + Rolling Limiter"]
  Redact -->|"Sanitized Context Packet"| AI["OpenRouter / Google Gemini (@google/genai)"]
```

---

## 2. Core Architectural Boundaries

1. **Deterministic Graph & Completeness Layer (`server/src/services/graph/`, `server/src/services/analysis/`)**
   - **Edge Semantics:** `A -> B` (`sourceServiceId -> targetServiceId`) means **Service A depends on Service B**.
   - **Cycle Prevention:** Before creating a dependency edge `A -> B`, `wouldCreateCycle()` runs a forward BFS from `B` to verify `A` is not reachable. Self-dependencies and duplicate edges are also rejected.
   - **Impact Traversal:** `computeImpactAnalysis()` runs a reverse-adjacency BFS from the changed service to identify **direct dependents** (depth 1) and **indirect dependents** (depth >= 2) with full dependency paths (`Storefront -> Order Service -> Identity Service`).
   - **Completeness Rules:** `runDeterministicChecks()` verifies base test evidence, integration/contract test evidence (when dependents exist), rollback instructions, API/contract change notes (when direct dependents exist), deployment notes, runbook coverage, and runbook freshness (<=90 days) completely independently of any AI provider. Every applicable required check contributes consistently to `completenessScore`.

2. **AI Engineering Intelligence Layer (`server/src/services/ai/`)**
   - All AI calls run **exclusively on the backend** (`aiAnalysisService.js`).
   - **Supported Providers:** OpenRouter (`https://openrouter.ai/api/v1/chat/completions`, including tool-calling and reasoning models) and Google Gemini (`@google/genai`). Selected via `AI_PROVIDER=auto | openrouter | gemini`.
   - **Sanitization & Prompt Safety:** Inputs pass through `redactSecrets()` (`server/src/utils/secretRedactor.js`) to strip private keys, bearer/basic tokens, API keys (`AIza...`, `sk-...`, `sk-or-v1-...`, `ghp_...`, `github_pat_...`, `AKIA...`), DB connection credentials, and `.env`-style secrets before serialization or error logging. Prompts treat all user text as **untrusted data**.
   - **Provider-Aware Token Counting & Model Budgets (`tokenBudget.js`, `contextBuilder.js`):**
     - `countInputTokens()` mirrors each provider's actual request structure (OpenRouter `messages` + `tools`/`tool_choice` for toolcall models; Gemini `contents` + `config.systemInstruction` via `ai.models.countTokens()`).
     - `getModelBudget()` applies model-specific input/output limits (`AI_MAX_INPUT_TOKENS`, `AI_MAX_OUTPUT_TOKENS`) whenever primary or fallback candidates execute, rebuilding/trimming the compact context packet per candidate.
   - **Rolling-Window Rate Limiting & Concurrency Leases (`rateLimiter.js`):**
     - `AiRateLimiter` enforces `AI_MAX_REQUESTS_PER_MINUTE` and `AI_MAX_TOKENS_PER_MINUTE` over a true 60-second rolling window (no fixed calendar-minute boundary spikes) backed by MongoDB (`AiRateBucket`) or in-memory fallback.
     - Concurrency slots use bounded TTL leases with explicit `leaseId` and `ownerId` ownership checks so expired leases recover cleanly without stale workers releasing active slots.
     - Each outbound provider attempt acquires a lease and budget reservation independently, releasing the lease before retry backoff (`Retry-After` + bounded exponential backoff + jitter) and reconciling reserved vs actual tokens (including 0-token failures).
   - **Timeout Cancellation & Fallback Rules:**
     - Both OpenRouter (`fetch` `AbortController`) and Gemini (`config.abortSignal`) cancel underlying requests on timeout.
     - Authentication errors (`401`/`403`), invalid requests (`400`/budget exceeded), malformed outputs, local rate-limit rejections, and same-provider quota exhaustion (`quota_exhausted`) are never blindly retried or retried on another model of the same exhausted provider.
   - **Caching & Single-Flight (`aiCache.js`):**
     - Cache keys are SHA-256 hashes of the normalized packet, full graph paths, deterministic checks, runbook contents/versions, provider/model candidate chain, token budgets, `PROMPT_VERSION`, and `SCHEMA_VERSION`.
     - L1 in-memory TTL/LRU cache and L2 MongoDB cache (`Assessment.aiReport.cacheKey` filtered by `projectId` and `aiReport.generatedAt`) only store Zod-validated completed outputs, clone returned entries, and propagate `sourceAssessmentId`. Simultaneous identical requests share one execution via `runSingleFlight()`.

3. **Assessment Persistence & Decision Preservation (`server/src/controllers/assessmentController.js`, `server/src/utils/dbTransaction.js`)**
   - `withOptionalTransaction()` executes Assessment and Finding writes inside a MongoDB multi-document transaction when supported (replica set / Atlas), falling back to pre-validation and compensating rollback on standalone MongoDB instances.
   - Re-analysis increments `Assessment.analysisVersion`, refreshes linked runbooks from MongoDB, matches findings by stable identity (`findingKey` from `source`, `category`, normalized `title`, and sorted evidence references), preserves `Accepted`/`Resolved` status and `resolutionNote` when unchanged (`contentHash`), reopens materially changed findings with a `changeNotice`, and archives disappeared findings (`active: false`) into `reanalysisSummary`.

4. **Security & Authorization Layer (`server/src/middleware/auth.js`, `server/src/utils/projectAccess.js`, `server/src/controllers/integrationController.js`)**
   - **JWT & RBAC:** HS256 JWT tokens (`authToken.js`) and server-side role checks (`Admin`, `Engineer`, `Viewer`). Public registration assigns `Admin` only to the first user in an empty database and `Engineer` thereafter.
   - **Project-Scoped Access:** Non-admin users are restricted to projects they own, belong to (`memberIds`), or demo projects (`isDemo: true`) across all project and child-resource routes.
   - **GitHub & Webhooks:** GitHub tokens are encrypted with AES-256-GCM and stored in server-side `GitHubSession` records behind an `HttpOnly` cookie (`stackmap_gh_sid`), never in browser `localStorage`. GitHub repository URLs are strictly validated to `https://github.com/<owner>/<repo>`, OAuth `returnUrl` redirects are restricted to `CLIENT_ORIGIN`, and webhooks enforce 64 KB limits, Zod schemas, timing-safe secret verification, and production secret checks.

5. **Data Layer (`server/src/models/`)**
   - `User`, `Project`, `Service`, `Dependency`, `Runbook`, `Deployment`, `Assessment`, `Finding`, `AiRateBucket`, `GitHubSession`.
   - Cascade deletes ensure removing a project or service cleans up orphaned child documents.

6. **Frontend Layer (`client/src/`)**
   - **React Flow (`@xyflow/react`)** for interactive architecture visualization, criticality treatment, and direct/indirect impact path highlighting.
   - **GSAP + `@gsap/react`** (`useGSAP`) for restrained page entrances and staggered card reveals, respecting `prefers-reduced-motion`.
   - **21st.dev `MetricCard`** for pointer-scrubbable overview metrics.
