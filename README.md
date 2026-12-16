# StackMap — AI-Assisted Engineering Architecture & Change Intelligence

StackMap is a full-stack MERN (MongoDB, Express.js, React.js, Node.js) engineering architecture and change-intelligence platform. It helps software teams catalog services, map directed dependencies, run deterministic impact analysis, maintain runbooks and manual deployment records, and generate structured, evidence-backed change assessments.

> **Product Positioning:** StackMap is an engineering workspace for declared architecture and change context—**not** a chatbot and **not** a live CI/CD or production observability integration.

---

## 1. Features & Functionality

- **Project Workspace:** Create, edit, and delete projects (with cascade cleanup), plus one-click loading of the reproducible **Acme Commerce Demo** dataset.
- **Service Registry:** Manage services with owner/team, technology/runtime, environment, criticality (`Low`, `Medium`, `High`, `Critical`), tags, and repository links. Search and filter across services.
- **Interactive Architecture Explorer:** Powered by `@xyflow/react` (React Flow). Visualizes directed dependencies (`A → B` means Service A depends on Service B), prevents self-dependencies, duplicates, and cycles, and highlights potentially affected nodes directly on the graph.
- **Deterministic Dependency Impact Analysis:** Uses reverse-adjacency BFS traversal (`server/src/services/graph/impactAnalysis.js`) to identify direct and transitive dependents with exact dependency paths (e.g., `Storefront → Order Service → Identity Service`). Works independently of any AI provider.
- **AI-Assisted Engineering Change Intelligence:** Structured backend workflow (not chat) that combines deterministic graph impact and completeness rules with Google Gemini (`@google/genai`) structured JSON analysis, secret redaction, and Zod schema validation.
- **Assessment Reports & Findings:** Displays overall risk, evidence completeness score, missing evidence, potentially affected services, and findings linked to supplied evidence. Findings can be marked `Open`, `Accepted`, or `Resolved`, and reports can be exported as JSON.
- **Knowledge Hub (Runbooks):** Create, edit, categorize, and review service runbooks; flags missing or overdue (>90 days) documentation.
- **Manual Deployment History:** Log and filter manual release/deployment records (`Success`, `Failed`, `Rolled Back`, `Unknown`), clearly labeled as manual audit entries.
- **MongoDB-Backed Overview Dashboard:** Live counts for projects, services, dependencies, assessments, findings by severity/status, documentation coverage signals, and latest deployments.

---

## 2. Technologies Used

- **Frontend:** React 19, Vite 7, React Router 7, Tailwind CSS v4, `@xyflow/react` (React Flow), GSAP + `@gsap/react`, Lucide React
- **Backend:** Node.js, Express.js, Mongoose, Zod, Helmet, CORS, `express-rate-limit`
- **Database:** MongoDB (local / Atlas, with optional `mongodb-memory-server` fallback when `USE_IN_MEMORY_DB=true`)
- **AI Provider:** Google Gemini API (`@google/genai`), backend-only with structured JSON output and Zod validation
- **Testing:** Vitest, Supertest, `@testing-library/react`, `mongodb-memory-server`

---

## 3. Application Architecture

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

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed module boundaries and security controls.

### Key API Endpoints

- `GET /api/health` — Server & AI configuration status
- `GET /api/dashboard` — MongoDB-backed overview metrics
- `POST /api/demo/seed` — Load/reset **Acme Commerce Demo**
- `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:projectId`
- `GET/POST /api/projects/:projectId/services`, `GET/PATCH/DELETE /api/services/:serviceId`
- `GET /api/services/:serviceId/impact` — Deterministic BFS direct/indirect impact
- `GET/POST /api/projects/:projectId/dependencies`, `DELETE /api/dependencies/:dependencyId`
- `GET /api/projects/:projectId/architecture` — Graph nodes & edges
- `GET/POST /api/services/:serviceId/runbooks`, `PATCH/DELETE /api/runbooks/:runbookId`
- `GET/POST /api/services/:serviceId/deployments`, `DELETE /api/deployments/:deploymentId`
- `GET/POST /api/projects/:projectId/assessments`, `POST /api/assessments/:assessmentId/analyze`, `GET /api/assessments/:assessmentId`
- `PATCH /api/findings/:findingId` — Update finding status (`Open`, `Accepted`, `Resolved`)

---

## 4. Setup & Installation

### Prerequisites
- Node.js 20+ and npm 10+
- MongoDB (local `mongod`, MongoDB Atlas URI, or `USE_IN_MEMORY_DB=true` for quick local demoing)
- Optional: OpenRouter API key (`OPENROUTER_API_KEY`) or Gemini API key (`GEMINI_API_KEY`) for AI-assisted change analysis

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
AI_PROVIDER=openrouter
OPENROUTER_API_KEY=replace_with_your_openrouter_api_key
OPENROUTER_MODEL=scaledown/toolcall-fast:free
OPENROUTER_FALLBACK_MODEL=openrouter/free
```
*(Note: Default port is `5001` to avoid conflicts with macOS AirPlay Receiver on port `5000`. Set `USE_IN_MEMORY_DB=true` if you want to run without a local MongoDB daemon.)*

---

## 5. Running the Application

Start the backend and frontend in separate terminals:

```bash
# Terminal 1: Start Express API
npm run dev:server

# Terminal 2: Start Vite React Frontend
npm run dev:client
```

Open `http://localhost:5173` in your browser and click **Load Demo Data** in the top bar to seed **Acme Commerce Demo** (6 services, 9 dependencies, runbooks, deployment records, and a sample change assessment on `Identity Service`).

You can also seed via CLI:
```bash
npm run seed
```

---

## 6. Running Tests

```bash
# Run all backend unit & integration tests (9 tests) + frontend tests (1 test)
npm test
```

---

## 7. Screenshots & Demo

### Overview Dashboard
![StackMap Overview Dashboard](docs/screenshots/01-overview.jpg)

### Architecture Explorer
![StackMap Architecture Explorer](docs/screenshots/02-architecture-explorer.jpg)

### Change Analysis
![StackMap Change Analysis](docs/screenshots/03-change-analysis.jpg)

Additional CodeZero review screenshots are stored in `docs/screenshots/code0-task*.png`.

---

## 8. AI Development Experience (Frigga CodeZero)

StackMap was reviewed and verified using **Frigga CodeZero (`frigga.code0`)** in VS Code (`Code-Zero` agent). Three genuine engineering review tasks were completed and independently verified:

1. **Dependency Graph & Cycle Safety (`impactAnalysis.js`):** Used CodeZero to trace forward BFS (`wouldCreateCycle`) and reverse-adjacency BFS (`computeImpactAnalysis`), confirming `displayPath` ordering and cycle termination. Verified with `impactAnalysis.test.js` (4/4 passed).
2. **AI Token Optimization & Secret Redaction (`contextBuilder.js`, `aiCache.js`, `rateLimiter.js`):** Used CodeZero to audit `redactSecrets` placement before serialization, L1/L2 cache behavior, and `AiRateLimiter` RPM/TPM/429 handling. Verified with `aiOptimization.test.js` (11/11 passed).
3. **Architecture Explorer & GSAP Accessibility (`ArchitecturePage.jsx`, `useMotion.js`):** Used CodeZero to verify React Flow node/edge mapping, `useGSAP()` scoped cleanup, and `prefers-reduced-motion` guards. Verified with `npm --prefix client test` and `vite build`.

Full details and screenshots are recorded in [docs/CODE0_USAGE.md](docs/CODE0_USAGE.md) and `docs/screenshots/`.

---

## 9. Architecture Capabilities & Operational Notes

- **RBAC Workspace Authentication:** Implemented with JWT authentication and `Admin` / `Engineer` / `Viewer` roles (first registered user or Demo Sign-In is `Admin`).
- **Manual + GitHub / CI/CD / Kubernetes Records:** Supports manual entries, live GitHub Release & `README.md` sync (`POST /api/services/:serviceId/sync-github`), CI/CD deployment webhooks (`POST /api/webhooks/deployments`), and Kubernetes telemetry webhooks (`POST /api/webhooks/kubernetes`).
- **AI Provider Optional:** Without a valid `OPENROUTER_API_KEY` (or optional `GEMINI_API_KEY`), AI findings return `unavailable`, while deterministic graph impact and completeness checks continue working fully.
- **Shared MongoDB Rate & Cache Controls:** Concurrency slots, RPM/TPM minute buckets (`AiRateBucket`), and L2 AI report caching (`Assessment.aiReport.cacheKey`) are backed by MongoDB when connected, with in-memory fallback when offline.
