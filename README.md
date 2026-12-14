# pulsegrid-ops-fsd

Full-stack operational reliability and incident command platform built on Node.js (`>=22.5`), native SQLite persistence (`node:sqlite`), HMAC-signed session auth with RBAC, REST + SSE streams, and a vanilla web console.

## Milestones

- [x] **Milestone 1:** Repository scaffold, relational SQLite schema (`users`, `services`, `incidents`, `incident_events`), `OpsStore` data layer, and unit tests
- [ ] **Milestone 2:** `scrypt` password hashing, HMAC-SHA256 session tokens, and RBAC authorization middleware
- [ ] **Milestone 3:** REST endpoints and real-time Server-Sent Events (SSE) stream
- [ ] **Milestone 4:** Interactive operations web console (SPA)
- [ ] **Milestone 5:** End-to-end tests, OpenAPI spec, Dockerfile, and CI workflow

## Local Development

```bash
npm test
```
