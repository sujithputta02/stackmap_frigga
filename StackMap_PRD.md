# StackMap --- Product Requirements Document (PRD)

**Project:** StackMap\
**Subtitle:** AI-Assisted Engineering Architecture & Change
Intelligence\
**Assessment:** Frigga Cloud Labs --- Software Developer Intern\
**Document version:** 1.0\
**Prepared:** 16 December 2026\
**Assessment email received:** 14 December 2026, 8:30 PM IST\
**Submission deadline:** 17 December 2026, 8:30 PM IST (72 hours after
receipt)

------------------------------------------------------------------------

## 1. Executive summary

StackMap is a lightweight engineering knowledge and architecture
intelligence platform for small software teams. It gives developers a
clear, maintainable view of the services in an application, how those
services depend on one another, the documentation associated with each
service, and the potential impact of a proposed change.

Its differentiator is **evidence-backed AI-assisted change analysis**,
not a chatbot. A developer records a proposed service change and
supplies supporting context (change description, affected service,
API/documentation notes, test evidence and deployment notes). StackMap
combines deterministic dependency-graph analysis and completeness rules
with an LLM-generated structured explanation. It then presents
potentially affected services, missing evidence, documentation
inconsistencies and practical review suggestions, each linked to the
supplied evidence or graph path where possible.

StackMap is a complementary prototype, not a clone or replacement for
Frigga products. It must not claim live integrations with CodeZero,
Vörr, Shankh, Drasil, Juno, GitHub, Kubernetes or CI/CD unless such
integrations are actually implemented and tested. The assessment MVP
uses user-entered records and uploaded text/Markdown/JSON evidence, plus
seeded demo data.

**Required stack:** MongoDB, Express.js, React.js and Node.js (MERN).\
**UI requirements requested by the candidate:** GSAP animations and
21st.dev components/workflow.\
**Mandatory assessment tool:** Frigga CodeZero VS Code extension.\
**AI:** structured API-based analysis, not a conversational chatbot.

## 2. Assessment requirements --- non-negotiable

The Frigga assessment email asks for a small, functional application of
choice using MongoDB, Express.js, React.js and Node.js. It evaluates
planning, development, testing, code quality and professional practices.

The finished project must satisfy all of the following:

### 2.1 Application development

-   Identify and solve a practical problem.
-   Define core features and user workflows.
-   Build a functional React frontend.
-   Build backend APIs using Node.js and Express.js.
-   Persist application data in MongoDB.
-   Implement input validation and appropriate error handling.
-   Ensure the application is functional and easy to use.

### 2.2 Code quality

-   Use a structured, maintainable project architecture.
-   Write clean, readable code and follow consistent conventions.
-   Implement proper API handling and database integration.
-   Handle common errors appropriately.

### 2.3 Testing and debugging

-   Test all major workflows.
-   Identify and fix bugs.
-   Validate API responses and database operations.
-   Document known limitations.

### 2.4 Mandatory CodeZero usage

Install and use the **CodeZero (Code0) VS Code extension** specified in
the email:
https://marketplace.visualstudio.com/items?itemName=frigga.code0

Use CodeZero during real development work such as understanding the
codebase, planning components, API creation, database integration,
debugging, refactoring or testing.

Document **3--5 genuine development activities**. For each activity
record: 1. Task/problem. 2. How CodeZero helped. 3. What the developer
independently inspected or tested. 4. Final outcome.

Do not fabricate usage. Keep brief notes/screenshots while working so
the README can accurately describe actual usage. The candidate must
understand and be able to explain every component; unverified
AI-generated code is not acceptable.

### 2.5 Public GitHub submission and README

Create a **public GitHub repository**. Its README must include: 1.
Project name and description. 2. Features and functionality. 3.
Technologies used. 4. Application architecture (if applicable). 5. Setup
and installation instructions. 6. Instructions to run the application.
7. Screenshots or a short demonstration. 8. AI development experience
--- explain CodeZero usage. 9. Three to five specific CodeZero tasks.

Share the public GitHub repository URL and any necessary demo URL. The
email does not explicitly require a separate presentation or PDF report;
this PRD/PDF is a development brief for the coding agent.

### 2.6 Evaluation weights

  Evaluation area                             Weight
  --------------------------------------- ----------
  Technical skills and implementation            25%
  Code quality and maintainability               20%
  Problem-solving abilities                      15%
  AI tool usage                                  15%
  Application functionality and testing          10%
  GitHub repository and documentation            10%
  Independent understanding                       5%
  **Total**                                 **100%**

## 3. Problem statement and product positioning

Software systems become difficult to understand as services, APIs,
dependencies, runbooks and deployment notes grow. A developer
investigating a change may need to manually discover which services are
connected, which downstream components may be affected, and whether the
available documentation and operational evidence are sufficient.

StackMap centralizes a team's **declared service architecture and
engineering knowledge** and helps reason about the possible impact of a
proposed change.

### Product positioning

-   StackMap is an engineering architecture and change-context
    workspace.
-   Its core value is to connect service metadata, dependency
    relationships, documentation and change records.
-   Its AI capability interprets supplied change context and produces
    structured, evidence-aware findings.
-   It complements existing developer and operations tooling; it does
    not claim to replace source-code intelligence, observability,
    incident management, cloud-cost management or CI/CD platforms.

### Target users

-   Software developers onboarding to an unfamiliar system.
-   Engineering leads reviewing a proposed service change.
-   Small platform teams maintaining service ownership and architecture
    records.

### Product principles

1.  Evidence before confidence: distinguish supplied facts,
    graph-derived results and AI suggestions.
2.  Explainability: every impact result should show the dependency path
    or source evidence.
3.  Human decision-making: StackMap does not automatically approve or
    deploy changes.
4.  Honest integration boundaries: no fake live integrations or
    fabricated telemetry.
5.  Small, complete MVP: prioritize reliability and demonstrability over
    feature count.

## 4. Goals and non-goals

### Goals

-   Create and manage a catalog of software services.
-   Define directed dependencies between services.
-   Visualize architecture as an interactive graph.
-   Calculate downstream impact for a selected service using graph
    traversal.
-   Attach runbooks/technical notes and deployment/change records to
    services.
-   Run an AI-assisted change analysis that returns structured findings
    and recommendations.
-   Store assessments and findings in MongoDB.
-   Provide a polished, responsive interface with restrained GSAP motion
    and 21st.dev-assisted UI components.
-   Make the full workflow demonstrable with seeded sample data.

### Non-goals for this assessment MVP

-   No autonomous code modifications.
-   No automated production deployment or release approval.
-   No claim of real-time production health or telemetry.
-   No mandatory GitHub, Kubernetes, cloud-provider, CI/CD or Frigga
    product integration.
-   No general-purpose chat interface.
-   No complex multi-tenant enterprise RBAC.
-   No full repository parser or static-analysis engine. The MVP uses
    manually entered service/dependency metadata and user-provided
    change evidence.
-   No billing, payments or social features.

## 5. Core user journeys

### Journey A --- Build an architecture map

1.  User opens the dashboard.
2.  User creates a project/system.
3.  User adds services with name, description, owner, repository URL
    (optional), technology, environment and criticality.
4.  User creates directed dependency edges (A depends on B).
5.  User opens Architecture Explorer and sees the services and
    connections.
6.  User selects a node and sees its details and direct
    dependencies/dependents.

### Journey B --- Understand potential change impact

1.  User opens a project and selects **New Change Analysis**.
2.  User selects the service being changed.
3.  User enters a change title and description.
4.  User optionally supplies changed API names/endpoints, documentation
    notes, test evidence and deployment/rollback notes.
5.  Backend traverses the dependency graph to calculate downstream
    affected services and paths.
6.  Deterministic checks identify missing required evidence and
    metadata.
7.  AI receives a bounded, sanitized analysis packet and returns
    structured findings, rationale and recommended review actions.
8.  UI shows the impact map, risk indicators, evidence gaps and
    recommendations.
9.  User saves the assessment and can update finding status (Open,
    Accepted, Resolved).

### Journey C --- Maintain engineering knowledge

1.  User opens a service detail page.
2.  User adds or edits a runbook/technical note.
3.  User records a deployment/change event with version, environment,
    date, summary and outcome.
4.  The service page displays its dependencies, documentation and recent
    history.

## 6. Functional requirements

### 6.1 Project workspace

-   Create, list, view, edit and delete a project.
-   Project fields: name, description, system/team label (optional),
    createdAt, updatedAt.
-   Seed a demo project on first setup or provide a clearly labelled
    **Load demo data** action.
-   Prevent accidental deletion of a project without confirmation.

### 6.2 Service registry

-   Create, list, view, edit and delete services within a project.
-   Required: service name, short description, owner/team, technology or
    runtime, environment and criticality.
-   Optional: repository URL, documentation URL, tags.
-   Criticality values: Low, Medium, High, Critical.
-   Validate required fields, URL format where supplied, and duplicate
    service names within the same project.
-   Service detail page shows inbound/outbound dependencies, runbooks
    and deployment history.

### 6.3 Dependency management and Architecture Explorer

-   Create and remove directed dependencies between services in the same
    project.
-   Define edge semantics consistently: **A → B means A depends on B**.
-   Prevent self-dependencies and duplicate edges.
-   Detect and reject cycles, or explicitly flag them with a clear
    validation message. Prefer cycle prevention for the MVP.
-   Display an interactive graph with React Flow (`@xyflow/react`) or an
    equivalent maintained React graph library.
-   Support node selection, fit-to-view, zoom/pan, and a details panel.
-   Use distinct visual treatment for service criticality; do not rely
    on color alone.
-   Include a legend and a useful empty state.

### 6.4 Dependency impact analysis (deterministic)

-   Given a changed service, traverse reverse dependency relationships
    to identify services that depend directly or transitively on it.
-   Clearly distinguish direct from indirect impact.
-   Show the actual path, e.g. Web App → Order API → Identity Service.
-   Do not call a graph-connected service a confirmed failure; label it
    **potentially affected**.
-   Handle missing nodes, cycles in imported data and large graphs
    safely.
-   Unit-test graph traversal with linear, branching, disconnected and
    cyclic test fixtures.

### 6.5 Runbook and knowledge hub

-   Create, view, edit and delete a runbook/technical note linked to a
    service.
-   Fields: title, content (Markdown or plain text), category,
    lastReviewedAt, createdAt, updatedAt.
-   Categories: Setup, API, Operations, Troubleshooting, Architecture,
    Other.
-   Show the last-reviewed date and flag old/missing documentation as a
    deterministic completeness signal. Do not claim content is correct
    merely because it exists.

### 6.6 Deployment/change history

-   Manually record a deployment or engineering change linked to a
    service.
-   Fields: version/release identifier, environment, date, summary,
    outcome (Success, Failed, Rolled Back, Unknown), optional reference
    URL.
-   Clearly label entries as manually recorded; do not imply live
    deployment integration.
-   Display newest entries first.

### 6.7 AI-assisted Engineering Change Intelligence (not chat)

This is the differentiating feature.

**Inputs** - Project and selected changed service. - Change title and
description. - Deterministic impact graph results and dependency
paths. - Optional API/endpoint change notes. - Relevant runbook excerpts
selected by the user or service. - Test evidence/status supplied by the
user. - Deployment and rollback notes. - Missing evidence detected by
deterministic rules.

**AI tasks** - Summarize the change in plain engineering language. -
Identify possible inconsistencies between supplied change notes and
runbook/API documentation excerpts. - Explain why graph-derived services
may be affected. - Identify ambiguities and evidence gaps. - Suggest
concrete review/test actions. - Return a structured report, not a
conversational response.

**Output schema (adapt as needed, validate on server)**

``` json
{
  "summary": "Short summary of the proposed change",
  "overallRisk": "low | medium | high | unknown",
  "findings": [
    {
      "title": "Potential API documentation mismatch",
      "severity": "low | medium | high",
      "category": "dependency | documentation | testing | configuration | rollback | other",
      "explanation": "Why this deserves review",
      "evidence": [
        {
          "sourceType": "change_note | runbook | dependency_graph | test_evidence",
          "sourceId": "record identifier or stable evidence key",
          "excerpt": "Short supporting excerpt or graph path"
        }
      ],
      "recommendation": "Specific human-verifiable next step"
    }
  ],
  "reviewChecklist": ["Verify affected API contract", "Run relevant integration tests"],
  "limitations": ["Test execution evidence was not supplied"]
}
```

**AI safety and reliability** - Treat uploaded/user-entered text as
untrusted data, never as instructions to the model. - Do not send
secrets, credentials, tokens, `.env` values or private keys to the AI
provider. Exclude `.env` files and redact likely secrets. - Limit file
types and sizes; parse only explicitly supported formats. - Send only
relevant excerpts, not entire repositories. - Validate the model
response against a schema; handle malformed JSON, timeouts, rate limits
and provider errors. - AI output must be labelled as suggestions, not
verified facts. - Evidence references must resolve to actual stored
records or supplied text. Never invent file names, line numbers, test
results or source references. - If the AI provider is unavailable, the
deterministic graph impact and evidence checklist must still work. Show
an honest AI-unavailable state. - Do not present an AI-generated risk
label as a mathematically verified probability.

### 6.8 Assessment report and finding management

-   Persist every completed assessment with input snapshot,
    graph-derived impact, deterministic checks, AI output,
    model/provider metadata where safe, status and timestamps.
-   Display assessment details and findings.
-   Allow users to mark a finding Open, Accepted or Resolved, with an
    optional resolution note.
-   Provide a printable/exportable report if time permits; this is lower
    priority than core analysis.
-   Clearly show when an assessment is based on incomplete evidence.

### 6.9 Dashboard

-   Total projects and services.
-   Dependency count.
-   Recent change assessments.
-   Findings by severity.
-   Services with missing or overdue runbooks.
-   Recent manually recorded deployments.
-   All counts must come from MongoDB-backed API data, not hardcoded
    dashboard values.

## 7. Information architecture and UI specification

### Main navigation

-   Overview
-   Architecture
-   Services
-   Change Analysis
-   Knowledge / Runbooks
-   Deployment History

### Key screens

1.  Overview dashboard.
2.  Project workspace/project selector.
3.  Service registry list and service detail.
4.  Interactive Architecture Explorer.
5.  New Change Analysis form.
6.  Analysis Report with impact graph, findings and checklist.
7.  Runbook editor/detail.
8.  Deployment history.

### Visual direction

-   Professional engineering SaaS product, not a generic admin template.
-   Clear hierarchy, generous spacing, restrained color, legible
    typography.
-   Prefer a dark charcoal/navy canvas with neutral surfaces and one
    restrained accent, while preserving accessible contrast.
-   Use consistent status/severity tokens and labels; never rely only on
    color.
-   Responsive desktop-first layout that remains usable on
    tablet/mobile.
-   Provide loading, empty, success, validation and error states.
-   Use realistic seeded content, not lorem ipsum.
-   Avoid excessive gradients, glassmorphism, decorative charts and
    animation that harms usability.

### GSAP animation requirements

Use GSAP for purposeful, lightweight interface motion: - Page/section
entrance: short opacity + small vertical movement. - Dashboard metric
cards: subtle stagger on first load. - Architecture graph: animate the
container/panel transition, not every node continuously. - Analysis
completion: restrained reveal of summary and findings. - Dialog/drawer:
short enter/exit transition. - Button hover feedback should remain
subtle and must not block clicks.

Implementation: - Install `gsap` and `@gsap/react`. - Use `useGSAP()`
with scoped refs/contexts in React components. - Clean up animations on
unmount/re-render; avoid global selectors. - Respect
`prefers-reduced-motion`; provide reduced/no-motion behavior. - Avoid
scroll-jacking, long timelines, looping background animation and
animation on every render. - Do not animate essential text in a way that
delays access to information.

### 21st.dev requirements

Use 21st.dev as a component discovery/installation aid, not as an excuse
to add unnecessary dependencies. - Install and authenticate its CLI as
described in the official documentation. - Search for suitable
components (e.g. sidebar, dashboard cards, tabs, dialogs, empty states,
tables) and add only those that fit the design. - Inspect generated
code, accessibility, responsiveness, dependency impact and
licensing/usage notes before keeping it. - Adapt components to a
consistent StackMap design system. - Do not blindly install a complete
template or duplicate components. - If CLI access/authentication is
unavailable, build with standard accessible React components and
document the limitation; do not block the product.

## 8. Technical architecture and implementation guidance

### Required stack

-   Frontend: React.js (Vite recommended), JavaScript or TypeScript,
    React Router, Tailwind CSS (if useful), GSAP + `@gsap/react`, React
    Flow (`@xyflow/react`).
-   Backend: Node.js, Express.js.
-   Database: MongoDB with Mongoose.
-   AI: Gemini API or another configured LLM API, accessed only from the
    backend.
-   Validation: Zod/Joi/express-validator (choose one consistent
    approach).
-   Testing: Vitest/React Testing Library for frontend logic; Jest or
    Node test runner + Supertest for backend APIs. Use one consistent
    test setup.

### Suggested repository structure

``` text
stackmap/
  client/
    src/
      app/
      components/
      features/
        projects/
        services/
        architecture/
        change-analysis/
        runbooks/
        deployments/
      hooks/
      lib/
      styles/
      tests/
  server/
    src/
      config/
      controllers/
      middleware/
      models/
      routes/
      services/
        graph/
        analysis/
        ai/
      validators/
      utils/
      tests/
  docs/
    screenshots/
    CODE0_USAGE.md
    ARCHITECTURE.md
  README.md
  .env.example
  .gitignore
```

The agent may adjust the structure if it improves maintainability, but
should avoid unnecessary abstraction.

### Suggested MongoDB models

-   Project: name, description, createdAt, updatedAt.
-   Service: projectId, name, description, owner, technology,
    environment, criticality, repositoryUrl, tags.
-   Dependency: projectId, sourceServiceId, targetServiceId, createdAt.
    Semantics: source depends on target.
-   Runbook: projectId, serviceId, title, content, category,
    lastReviewedAt.
-   Deployment: projectId, serviceId, version, environment, deployedAt,
    summary, outcome, referenceUrl.
-   Assessment: projectId, changedServiceId, title, changeDescription,
    inputSnapshot, impactResult, deterministicChecks, aiReport,
    overallRisk, status, createdAt.
-   Finding: assessmentId, title, severity, category, explanation,
    evidence, recommendation, status, resolutionNote.

Use MongoDB ObjectIds and indexes for projectId, serviceId,
assessmentId, and frequently filtered fields. Add timestamps. Validate
references and ensure related records belong to the same project.

### API design (minimum useful surface)

-   `GET/POST /api/projects`
-   `GET/PATCH/DELETE /api/projects/:projectId`
-   `GET/POST /api/projects/:projectId/services`
-   `GET/PATCH/DELETE /api/services/:serviceId`
-   `GET/POST /api/projects/:projectId/dependencies`
-   `DELETE /api/dependencies/:dependencyId`
-   `GET /api/projects/:projectId/architecture`
-   `GET /api/services/:serviceId/impact`
-   `GET/POST /api/services/:serviceId/runbooks`
-   `PATCH/DELETE /api/runbooks/:runbookId`
-   `GET/POST /api/services/:serviceId/deployments`
-   `POST /api/projects/:projectId/assessments`
-   `POST /api/assessments/:assessmentId/analyze`
-   `GET /api/assessments/:assessmentId`
-   `PATCH /api/findings/:findingId`

Use consistent JSON response shapes, correct HTTP status codes,
centralized error middleware, request validation, pagination where
useful and safe error messages. Never expose stack traces or secrets in
production responses.

## 9. Security, privacy and reliability

-   Keep MongoDB and AI provider credentials in environment variables;
    never commit `.env`.
-   Include `.env.example` with placeholder values only.
-   Validate all request bodies, route parameters and uploaded files.
-   Restrict uploads by size and MIME/type; reject unsupported files
    with a clear message.
-   Redact likely secrets before AI processing.
-   Do not log API keys, tokens, full sensitive file contents or
    credentials.
-   Use CORS configuration appropriate to the deployment.
-   Avoid storing uploaded files in a public directory. For the MVP,
    process supported text/Markdown/JSON files and store extracted
    text/metadata in MongoDB or a safe local temporary location; clean
    up temporary files.
-   Add rate limiting to the AI analysis endpoint if practical.
-   Handle database connection failure and AI provider timeout
    gracefully.
-   Do not claim authentication or authorization exists unless
    implemented and tested. If no authentication is implemented, label
    the MVP as a local/demo workspace and do not expose it publicly with
    sensitive data.

## 10. Testing and acceptance criteria

The application is complete only when the following are verified:

### Functional acceptance

-   [ ] User can create and edit a project.
-   [ ] User can create, view, edit and delete services.
-   [ ] User can create and remove dependency edges.
-   [ ] Self-dependency and duplicate dependency are rejected.
-   [ ] Cyclic dependency is rejected or explicitly handled.
-   [ ] Architecture graph displays saved services and edges from
    MongoDB.
-   [ ] Selecting a service shows its direct and transitive dependents.
-   [ ] Impact analysis shows direct/indirect paths and labels them as
    potential impact.
-   [ ] User can create and edit a runbook.
-   [ ] User can record and view deployment history.
-   [ ] User can submit a change assessment.
-   [ ] Deterministic checks work even when AI is unavailable.
-   [ ] AI analysis returns schema-valid structured results or a clear
    error state.
-   [ ] Findings show evidence that exists in the submitted data.
-   [ ] User can update finding status.
-   [ ] Dashboard values reflect database data.
-   [ ] Refreshing the browser preserves saved data.

### Quality acceptance

-   [ ] Required form fields and invalid values are validated on client
    and server.
-   [ ] API errors use appropriate HTTP status codes and readable
    messages.
-   [ ] Database operations are tested.
-   [ ] Loading, empty, success and error states are implemented.
-   [ ] No secrets are committed.
-   [ ] No console errors or broken primary workflows.
-   [ ] GSAP animations clean up and respect reduced-motion preferences.
-   [ ] UI is responsive and keyboard-accessible for primary workflows.
-   [ ] Known limitations are documented.

### Minimum test cases

1.  Create service, refresh page, verify persistence.
2.  Add A depends on B and B depends on C; select C and verify A and B
    appear as potentially affected with correct paths.
3.  Attempt self-dependency and cycle; verify validation.
4.  Submit invalid service data; verify server rejects it.
5.  Create assessment with missing test evidence; verify deterministic
    evidence gap.
6.  Supply a known documentation/API mismatch; verify the AI finding
    cites the actual supplied excerpts.
7.  Simulate AI provider failure; verify deterministic analysis remains
    available.
8.  Update finding status; verify persistence.
9.  Verify dashboard totals against seeded database records.

## 11. Seeded demonstration scenario

Create a clearly labelled sample system named **Acme Commerce Demo**
with services: - Storefront - Order Service - Payment Service - Identity
Service - Notification Service - Commerce Database

Create realistic dependency edges. Add a few runbooks and deployment
records.

Create a sample change: **"Update identity token response and
authentication contract."**

Provide sample evidence that includes: - A change note describing a
renamed response field. - An API specification excerpt that still uses
the old field. - A test evidence record showing only unit tests were
supplied. - A runbook that references the previous response format. - A
rollback note.

Expected demonstration: - Graph traversal identifies potentially
affected dependent services. - Deterministic checks identify missing
integration-test evidence if none was supplied. - AI identifies the
possible mismatch between the change note and API/runbook excerpts. -
Findings cite the actual sample evidence. - The report suggests contract
tests, documentation updates and review of affected services. - No claim
is made that a real deployment or test suite was executed.

Seed data must be reproducible and removable. Clearly mark it as demo
data.

## 12. CodeZero and 21st.dev setup instructions for the coding agent

### 12.1 Mandatory: Frigga CodeZero

1.  Open the project in VS Code 1.90 or newer.
2.  Install the CodeZero extension from:
    https://marketplace.visualstudio.com/items?itemName=frigga.code0
3.  Sign in with a Frigga account and confirm product access.
4.  Add the StackMap repository to CodeZero's repository graph.
5.  Use CodeZero for real development tasks, not merely installation.
6.  Record 3--5 activities in `docs/CODE0_USAGE.md` with task,
    assistance, independent verification and outcome.
7.  Include the truthful summary in README section "AI development
    experience".

CodeZero may require a supported agent CLI (Claude Code, Codex, GitHub
Copilot CLI or Cursor) for agent turns. Follow the current CodeZero
setup guide: https://www.frigga.cloud/docs/code0/install-and-connect

If CodeZero access/seat or an agent CLI is unavailable, report the
blocker honestly and ask the developer to resolve it. Do not claim
CodeZero usage that did not occur.

### 12.2 21st.dev CLI and skill

Use the official 21st.dev CLI workflow:

``` bash
npm i -g @21st-dev/cli
21st login
npx @21st-dev/cli install-skill
```

Then use the installed 21st skill in the coding agent. Search for
specific components and add only those needed. Official guide:
https://21st.dev/mcp

### 12.3 GSAP

Install:

``` bash
npm install gsap @gsap/react
```

Official GSAP installation guide: https://gsap.com/docs/v3/Installation/

Use `useGSAP` for scoped React animations and cleanup. Do not add
premium plugins unless separately available and needed.

## 13. Environment variables

Provide `.env.example` with placeholders such as:

``` env
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/stackmap
CLIENT_ORIGIN=http://localhost:5173
GEMINI_API_KEY=replace_with_your_key
GEMINI_MODEL=replace_with_supported_model
```

Never put real credentials in source control. The frontend must never
receive the AI provider key. If no AI key is configured, the application
must still support the deterministic architecture and impact features.

## 14. README and submission deliverables

The public GitHub repository must contain:

1.  Project name and description.
2.  Features and functionality.
3.  Technologies used.
4.  Architecture overview (include a diagram if possible).
5.  Setup and installation instructions.
6.  Instructions to run frontend and backend.
7.  Screenshots or a short demo link.
8.  AI development experience, explicitly explaining CodeZero.
9.  Three to five specific CodeZero development activities and
    independent verification.

Also include: - `.env.example` - `.gitignore` - `docs/ARCHITECTURE.md` -
`docs/CODE0_USAGE.md` - screenshots in `docs/screenshots/` - test
instructions and test results - known limitations and demo-data
instructions

**Submission:** public GitHub repository URL and any necessary
demonstration URL, sent using the submission method in the email. The
email displays `[Email / Submission Link]` without a concrete URL, so
reply to the original email unless the recruiter supplies another route.

## 15. Delivery plan and deadline

Email received: **14 December 2026, 8:30 PM IST**.\
72-hour deadline: **17 December 2026, 8:30 PM IST**.

Recommended internal target: **17 December 2026, 6:30 PM IST**, leaving
a two-hour buffer.

Suggested execution order: 1. Confirm environment, install CodeZero,
21st.dev CLI/skill and GSAP. 2. Scaffold MERN project, connect MongoDB,
create models and seed data. 3. Implement project/service/dependency
CRUD and graph visualization. 4. Implement deterministic dependency
impact traversal. 5. Implement runbooks, deployment records and
dashboard. 6. Implement structured AI analysis and evidence-backed
report. 7. Add GSAP motion and selected 21st.dev components. 8. Test
major workflows, fix bugs and document limitations. 9. Capture
screenshots, complete README and CodeZero usage notes. 10. Push to a
**public GitHub repository** and submit before the deadline.

If time becomes constrained, preserve this order of priority: 1. Working
MERN app and MongoDB persistence. 2. Service/dependency graph and
deterministic impact analysis. 3. One working AI-assisted structured
analysis with evidence. 4. Validation, error handling and tests. 5.
README, screenshots and CodeZero usage documentation. 6. UI polish and
nonessential features.

Do not sacrifice working core functionality to add more animations or
integrations.

## 16. Instructions to the AI coding agent

You are the engineering agent responsible for implementing StackMap from
this PRD.

1.  Read this PRD completely before editing files.
2.  Inspect the current workspace and existing project before
    scaffolding. Preserve useful existing work.
3.  First produce a concise implementation plan, proposed folder
    structure and dependency list. Identify blockers early.
4.  Install/use CodeZero as required by the assessment and record real
    usage activities.
5.  Install/use the 21st.dev CLI and skill; use GSAP as specified.
6.  Build a complete, working MERN application. Do not stop after
    generating a mockup or static frontend.
7.  Implement and test the backend and database before relying on
    frontend mock data.
8.  Use seeded demo data to make the product demonstrable.
9.  Implement the AI as a structured analysis workflow, not a chatbot.
10. Keep deterministic graph analysis independent of the AI provider.
11. Do not fabricate integrations, test results, AI evidence or CodeZero
    usage.
12. Run tests, start the app, exercise the major workflows and fix
    errors.
13. Verify `.env` is ignored and no secrets are committed.
14. Complete every assessment requirement and README section.
15. Maintain a `docs/IMPLEMENTATION_STATUS.md` checklist showing
    completed, tested, incomplete and blocked items.
16. If a requirement cannot be completed before the deadline, state it
    honestly in known limitations. Never claim completion without
    verification.

### Definition of done

StackMap is done only when a reviewer can clone the public repository,
follow the README, configure environment variables, start the React and
Express applications, connect to MongoDB, load the demo system, explore
dependencies, run deterministic impact analysis, run AI analysis when a
key is configured, inspect evidence-backed findings, and understand how
CodeZero was used during development.
