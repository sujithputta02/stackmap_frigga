# StackMap — AI-Assisted Engineering Architecture & Change Intelligence

[![StackMap CI](https://github.com/sujithputta02/stackmap_frigga/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sujithputta02/stackmap_frigga/actions/workflows/ci.yml)

StackMap is a full-stack MERN (MongoDB, Express.js, React.js, Node.js) engineering architecture and change-intelligence platform. It helps software teams catalog services, map directed dependencies, run deterministic impact analysis, maintain runbooks and manual/synced deployment records, and generate structured, evidence-backed change assessments.

- **GitHub Repository:** https://github.com/sujithputta02/stackmap_frigga
- **Live Demo (Frontend):** https://stackmapfrigga-client.vercel.app
- **Docs:** [Architecture](docs/ARCHITECTURE.md) · [Implementation Status](docs/IMPLEMENTATION_STATUS.md) · [CodeZero Log](docs/CODE0_USAGE.md)

> **Product Positioning:** StackMap is an engineering workspace for declared architecture and change context—**not** a chatbot and **not** a live production APM/observability replacement.

---

## 1. Features & Functionality

- **Project Workspace:** Create, edit, and delete projects (with cascade cleanup and project-scoped access control), plus one-click loading of the reproducible **Acme Commerce Demo** dataset.
- **Service Registry:** Manage services with owner/team, technology/runtime, environment, criticality (`Low`, `Medium`, `High`, `Critical`), tags, and repository links. Search and filter across services.
- **Interactive Architecture Explorer:** Powered by `@xyflow/react` (React Flow). Visualizes directed dependencies (`A → B` means Service A depends on Service B), prevents self-dependencies, duplicates, and cycles, and highlights direct and indirect affected paths directly on the graph.
- **Deterministic Dependency Impact Analysis:** Uses reverse-adjacency BFS traversal (`server/src/services/graph/impactAnalysis.js`) to identify direct and transitive dependents with exact dependency paths (e.g., `Storefront → Order Service → Identity Service`). Works independently of any AI provider.
- **AI-Assisted Engineering Change Intelligence:** Structured backend workflow (not chat) that combines deterministic graph impact and completeness rules with OpenRouter (chat/tool-calling), Groq (OpenAI-compatible JSON/tool-calling), and/or Google Gemini (`@google/genai`) structured JSON analysis, secret redaction, model-specific token budgets, rolling-window rate/concurrency controls, and Zod schema validation.
- **Assessment Reports & Findings:** Displays overall risk, deterministic evidence completeness score, missing evidence, documentation warnings, potentially affected services, and findings linked to evidence references. Findings support `Open`, `Accepted`, and `Resolved` states with reviewer notes, preserve decisions across re-analysis via stable finding identities, and can be exported as JSON.
- **Knowledge Hub (Runbooks):** Create, edit, categorize, and review service runbooks; flags missing or overdue (>90 days) documentation.
- **Deployment History:** Log and filter manual release/deployment records (`Success`, `Failed`, `Rolled Back`, `Unknown`), alongside optional GitHub release/commit sync and secret-verified CI/CD or Kubernetes webhooks.
- **MongoDB-Backed Overview Dashboard:** Live project-scoped aggregations for projects, services, dependencies, assessments, active findings by severity/status, documentation coverage signals, and latest deployments.

---

## 2. Technologies Used

- **Frontend:** React 19, Vite 7, React Router 7, Tailwind CSS v4, `@xyflow/react` (React Flow), GSAP + `@gsap/react`, Lucide React
- **Backend:** Node.js, Express.js 4, Mongoose 9, Zod 4, Helmet, CORS, `express-rate-limit`
- **Database:** MongoDB (local / Atlas, with optional `mongodb-memory-server` fallback when `USE_IN_MEMORY_DB=true`)
- **AI Providers:** OpenRouter (`fetch` chat completions / tool-calling), Groq (`fetch` chat completions / JSON mode / tool-calling), and Google Gemini (`@google/genai`), backend-only with structured JSON output and Zod validation
- **Testing:** Vitest 3, Supertest 7, `@testing-library/react`, `mongodb-memory-server`

---

## 3. Application Architecture

```mermaid
flowchart LR
  User["Engineer (Browser)"] --> React["React 19 + Vite + Tailwind + React Flow + GSAP"]
  React -->|"REST JSON (/api/v1/*)"| Express["Express.js API + JWT/RBAC + Zod"]
  Express --> Mongo["MongoDB (Mongoose 9 Models)"]
  Express --> Graph["Deterministic BFS Impact Engine"]
  Express --> Rules["Deterministic Completeness Checks"]
  Express --> Redact["Secret Redactor + Token Budget + Limiter"]
  Redact -->|"Sanitized Context Packet"| AI["OpenRouter / Groq / Google Gemini"]
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed module boundaries, rate limiting, caching, transactions, and security controls.

### Key API Endpoints (mounted at `/api/v1` and `/api`)

- `GET /api/v1/health` — Server, AI provider configuration, and `demoAuthEnabled` status
- `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/demo`, `GET /api/v1/auth/me`
- `GET /api/v1/users`, `PATCH /api/v1/users/:userId/role` — Admin RBAC user management
- `GET /api/v1/dashboard` — Project-scoped MongoDB aggregations
- `POST /api/v1/demo/seed` — Load/reset **Acme Commerce Demo**
- `GET/POST /api/v1/projects`, `GET/PATCH/DELETE /api/v1/projects/:projectId`
- `GET/POST /api/v1/projects/:projectId/services`, `GET/PATCH/DELETE /api/v1/services/:serviceId`
- `GET /api/v1/services/:serviceId/impact` — Deterministic BFS direct/indirect impact
- `GET/POST /api/v1/projects/:projectId/dependencies`, `DELETE /api/v1/dependencies/:dependencyId`
- `GET /api/v1/projects/:projectId/architecture` — Graph nodes & edges
- `GET/POST /api/v1/projects/:projectId/runbooks`, `GET/POST /api/v1/services/:serviceId/runbooks`, `PATCH/DELETE /api/v1/runbooks/:runbookId`
- `GET/POST /api/v1/projects/:projectId/deployments`, `GET/POST /api/v1/services/:serviceId/deployments`, `DELETE /api/v1/deployments/:deploymentId`
- `GET/POST /api/v1/projects/:projectId/assessments`, `POST /api/v1/assessments/:assessmentId/analyze`, `GET /api/v1/assessments/:assessmentId`
- `PATCH /api/v1/findings/:findingId` — Update finding status (`Open`, `Accepted`, `Resolved`) and `resolutionNote`
- `GET/POST/DELETE /api/v1/integrations/github/*`, `POST /api/v1/projects/:projectId/sync-github`, `POST /api/v1/projects/:projectId/sync-local`, `POST /api/v1/services/:serviceId/sync-github`
- `POST /api/v1/webhooks/deployments`, `POST /api/v1/webhooks/kubernetes` — Secret-authenticated ingestion webhooks

---

## 4. Setup & Installation

### Prerequisites
- Node.js 20+ and npm 10+
- MongoDB (local `mongod`, MongoDB Atlas URI, or `USE_IN_MEMORY_DB=true` for local demoing)
- Optional: OpenRouter (`OPENROUTER_API_KEY`), Groq (`GROQ_API_KEY`), and/or Gemini (`GEMINI_API_KEY`) API keys for AI-assisted change analysis

### Installation

```bash
# 1. Install backend and frontend dependencies
npm --prefix server install
npm --prefix client install

# 2. Configure environment variables
cp .env.example .env
```

Edit `.env`:
```env
PORT=5001
NODE_ENV=development
MONGODB_URI=mongodb://127.0.0.1:27017/stackmap
CLIENT_ORIGIN=http://localhost:5173
USE_IN_MEMORY_DB=false
JWT_SECRET=replace_with_a_long_random_secret
WEBHOOK_SECRET=replace_with_webhook_secret
AI_PROVIDER=auto
OPENROUTER_API_KEY=replace_with_your_openrouter_api_key
OPENROUTER_MODEL=scaledown/toolcall-fast:free
OPENROUTER_FALLBACK_MODEL=openrouter/free
GROQ_API_KEY=replace_with_your_groq_api_key
GROQ_MODEL=openai/gpt-oss-120b
GROQ_FALLBACK_MODEL=openai/gpt-oss-20b
GEMINI_API_KEY=replace_with_your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
```
*(Note: Default port is `5001` to avoid conflicts with macOS AirPlay Receiver on port `5000`. Set `USE_IN_MEMORY_DB=true` if you want to run without a local MongoDB daemon. In `NODE_ENV=production`, `JWT_SECRET` must be >= 16 characters, `WEBHOOK_SECRET` must be non-default >= 12 characters for webhooks, and Demo Sign-In is disabled unless `ENABLE_DEMO_AUTH=true`.)*

---

## 5. Running the Application

Start the backend and frontend in separate terminals:

```bash
# Terminal 1: Start Express API
npm run dev:server

# Terminal 2: Start Vite React Frontend
npm run dev:client
```

Open `http://localhost:5173` in your browser, sign in (or use Quick Demo Sign In in development), and click **Load Demo Data** in the top bar to seed **Acme Commerce Demo** (6 services, 9 dependencies, runbooks, deployment records, and a sample change assessment on `Identity Service`).

You can also seed via CLI:
```bash
npm run seed
```

---

## 6. Running Tests & Checks

```bash
# Run all backend tests (48 tests across 6 Vitest suites using mongodb-memory-server and mocked AI/GitHub providers)
# + frontend tests (4 tests across 2 Vitest suites)
npm test

# Production frontend build
npm run build:client

# Secret scan across tracked git files
npm run security:scan
```

---

## 7. Screenshots & Demo

- **Live Deployed App:** https://stackmapfrigga-client.vercel.app
- **Quick Walkthrough:** Sign in (or use Quick Demo Sign-In when enabled) → load **Acme Commerce Demo** or create a project in **Settings** → inspect blast radius in **Architecture Explorer** → create an assessment in **Change Analysis** → track findings (`Open` / `Accepted` / `Resolved`) and **Re-run Analysis** cleanly across versions.

### Overview Dashboard
![StackMap Overview Dashboard](docs/screenshots/01-overview.jpg)

### Architecture Explorer
![StackMap Architecture Explorer](docs/screenshots/02-architecture-explorer.jpg)

### Change Analysis
![StackMap Change Analysis](docs/screenshots/03-change-analysis.jpg)

Additional CodeZero review screenshots are stored in `docs/screenshots/code0-task*.png`.

---

## 8. AI Development Experience (Frigga CodeZero)

StackMap was also reviewed during initial development using **Frigga CodeZero (`frigga.code0`)** in VS Code (`Code-Zero` agent):

1. **Dependency Graph & Cycle Safety (`impactAnalysis.js`):** Traced forward BFS (`wouldCreateCycle`) and reverse-adjacency BFS (`computeImpactAnalysis`).
2. **AI Token Optimization & Secret Redaction (`contextBuilder.js`, `aiCache.js`, `rateLimiter.js`):** Audited `redactSecrets` placement, caching, and rate-limiter behavior.
3. **Architecture Explorer & GSAP Accessibility (`ArchitecturePage.jsx`, `useMotion.js`):** Reviewed React Flow node/edge mapping, `useGSAP()` scoped cleanup, and `prefers-reduced-motion` guards.

Historical details and screenshots are recorded in [docs/CODE0_USAGE.md](docs/CODE0_USAGE.md) and `docs/screenshots/`.

---

## 9. Architecture Capabilities & Operational Notes

- **RBAC & Project-Scoped Authorization:** Implemented with HS256 JWT authentication and `Admin` / `Engineer` / `Viewer` roles. The first registered account becomes `Admin`; subsequent public registrations receive `Engineer`. Non-admin users can only access projects they own, are members of, or demo projects (`isDemo: true`), enforced across all child resources (`Service`, `Dependency`, `Runbook`, `Deployment`, `Assessment`, `Finding`).
- **Demo & Webhook Production Guards:** Quick Demo Sign-In (`POST /api/v1/auth/demo`) is disabled in `NODE_ENV=production` unless `ENABLE_DEMO_AUTH=true`. Webhooks (`POST /api/v1/webhooks/deployments`, `POST /api/v1/webhooks/kubernetes`) validate payloads via Zod, enforce a 64 KB body limit, compare `x-stackmap-webhook-secret` with `crypto.timingSafeEqual`, and are rejected in production if `WEBHOOK_SECRET` is missing or weak/default.
- **Server-Side GitHub OAuth State, Token Sessions & SSRF Guards:** OAuth `state` nonces (10-min TTL) and short-lived encrypted exchange codes (2-min TTL) are stored hashed/encrypted in MongoDB (`GitHubOAuthState`, with in-memory fallback only when MongoDB is disconnected) and consumed atomically on use. GitHub PATs and OAuth tokens are encrypted at rest (AES-256-GCM) in server-side `GitHubSession` records bound to an `HttpOnly` cookie (`stackmap_gh_sid`, configurable via `COOKIE_SAME_SITE=lax|none|strict` and `COOKIE_DOMAIN`) rather than stored in browser `localStorage`. Repository URLs are strictly parsed to `https://github.com/<owner>/<repo>` and outbound API calls are pinned to `https://api.github.com` with timeouts and manual redirect validation.
- **Continuous Integration:** A GitHub Actions workflow ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs `npm run security:scan`, `npm run test:server`, `npm run test:client`, and `npm run build:client` on Node 24 for pull requests to `main`.
- **AI Provider Configuration & Limits:** Supports OpenRouter (`AI_PROVIDER=openrouter`, with automatic fallback to Groq when `GROQ_API_KEY` is configured), Groq (`AI_PROVIDER=groq`), Google Gemini (`AI_PROVIDER=gemini`), or automatic preference (`AI_PROVIDER=auto`, OpenRouter → Groq → Gemini). Without a valid API key, AI analysis returns `unavailable` while deterministic graph impact and completeness checks continue working fully.
- **Rolling-Window Rate Limiter, Concurrency Leases & Caching:** `AiRateLimiter` uses a 60-second rolling window for RPM/TPM, reconciles reserved vs actual token usage (including 0-token failures), and uses TTL + owner-scoped concurrency leases (`AiRateBucket` in MongoDB or in-memory fallback). `AiResultCache` uses normalized packet keys (including graph paths, deterministic checks, evidence versions, provider/model budgets, prompt/schema versions) across L1 memory and L2 MongoDB (`Assessment.aiReport.cacheKey`), with single-flight deduplication for simultaneous identical requests.
