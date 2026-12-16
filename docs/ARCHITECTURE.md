# StackMap — System Architecture

## 1. High-Level Architecture

StackMap is a modular MERN (MongoDB, Express.js, React.js, Node.js) application designed around **evidence-backed change intelligence**.

```mermaid
flowchart LR
  User["Engineer (Browser)"] --> React["React 19 + Vite + Tailwind + React Flow + GSAP"]
  React -->|"REST JSON (/api/*)"| Express["Express.js API + Zod Validation"]
  Express --> Mongo["MongoDB (Mongoose Models)"]
  Express --> Graph["Deterministic BFS Impact Engine"]
  Express --> Rules["Deterministic Completeness Checks"]
  Express --> Redact["Secret Redactor"]
  Redact -->|"Sanitized Context Packet"| Gemini["Google Gemini API (@google/genai)"]
```

## 2. Core Architectural Boundaries

1. **Deterministic Graph & Completeness Layer (`server/src/services/graph/`, `server/src/services/analysis/`)**
   - **Edge Semantics:** `A -> B` (`sourceServiceId -> targetServiceId`) means **Service A depends on Service B**.
   - **Cycle Prevention:** Before creating a dependency edge `A -> B`, `wouldCreateCycle()` runs a forward BFS from `B` to verify `A` is not reachable. Self-dependencies and duplicate edges are also rejected.
   - **Impact Traversal:** `computeImpactAnalysis()` runs a reverse-adjacency BFS from the changed service to identify **direct dependents** (depth 1) and **indirect dependents** (depth >= 2) with full dependency paths (`Storefront -> Order Service -> Identity Service`).
   - **Completeness Rules:** `runDeterministicChecks()` verifies test evidence, rollback instructions, API change notes, deployment notes, and runbook freshness (>90 days overdue warning) completely independently of any AI provider.

2. **AI Engineering Intelligence Layer (`server/src/services/ai/aiAnalysisService.js`)**
   - All AI calls run **exclusively on the backend**.
   - Inputs are sanitized via `redactSecrets()` to strip private keys, bearer tokens, API keys, database credentials, and `.env`-style secrets.
   - Prompts treat all user-supplied text as **untrusted data**, never as instructions.
   - Responses are requested as structured JSON and validated with Zod (`aiOutputSchema`) before persistence.
   - If `GEMINI_API_KEY` is missing, invalid, or times out, StackMap records `aiReport.status = 'unavailable' | 'failed'` and preserves all deterministic graph and completeness results.

3. **Data Layer (`server/src/models/`)**
   - `Project`, `Service`, `Dependency`, `Runbook`, `Deployment`, `Assessment`, `Finding`.
   - Cascade deletes ensure removing a project or service cleans up orphaned dependencies, runbooks, deployments, assessments, and findings.

4. **Frontend Layer (`client/src/`)**
   - **React Flow (`@xyflow/react`)** for interactive architecture visualization, criticality treatment, and live impact highlighting.
   - **GSAP + `@gsap/react`** (`useGSAP`) for restrained page entrances and staggered card reveals, respecting `prefers-reduced-motion`.
