# PulseGrid Ops

Full-stack service health and incident command platform built with Node.js 22 (`node:sqlite`, `node:http`, `node:test`), RBAC, and real-time Server-Sent Events (SSE).

## Architecture

```mermaid
flowchart LR
  SPA["Web SPA (src/web)"] -->|REST + Bearer JWT| API["HTTP Server (src/api/server.js)"]
  SPA -->|EventSource /api/events| SSE["EventBus (src/events/event-bus.js)"]
  API --> Auth["AuthService + RBAC (src/auth)"]
  API --> Store["OpsStore (src/store/ops-store.js)"]
  API --> SSE
  Store --> DB[("SQLite (node:sqlite)")]
```

## Quickstart

```bash
npm test
node src/index.js
```

API specification: [docs/openapi.yaml](docs/openapi.yaml).
