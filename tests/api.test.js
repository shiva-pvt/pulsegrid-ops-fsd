import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiServer } from '../src/api/server.js';
import { AuthService } from '../src/auth/auth-service.js';
import { openDatabase } from '../src/db/database.js';
import { EventBus } from '../src/events/event-bus.js';
import { OpsStore } from '../src/store/ops-store.js';

async function startTestServer() {
  const db = openDatabase(':memory:');
  const store = new OpsStore(db);
  const authService = new AuthService({
    store,
    tokenSecret: 'pulsegrid-test-secret-key-2026'
  });
  const eventBus = new EventBus();

  authService.registerUser({
    email: 'admin@pulsegrid.dev',
    name: 'Admin User',
    password: 'admin-password-123',
    role: 'admin'
  });
  authService.registerUser({
    email: 'operator@pulsegrid.dev',
    name: 'Ops User',
    password: 'ops-password-123',
    role: 'operator'
  });
  authService.registerUser({
    email: 'viewer@pulsegrid.dev',
    name: 'Viewer User',
    password: 'viewer-password-123',
    role: 'viewer'
  });

  const server = createApiServer({ store, authService, eventBus });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    close: async () => {
      eventBus.closeAll();
      await new Promise((resolve) => server.close(resolve));
      db.close();
    }
  };
}

async function login(baseUrl, email, password) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  return data.token;
}

test('API health, login, RBAC, services, incidents, and SSE stream', async (t) => {
  const ctx = await startTestServer();
  t.after(ctx.close);

  const healthRes = await fetch(`${ctx.baseUrl}/health`);
  assert.equal(healthRes.status, 200);
  assert.deepEqual(await healthRes.json(), { ok: true });

  const spaRes = await fetch(`${ctx.baseUrl}/`);
  assert.equal(spaRes.status, 200);
  assert.match(spaRes.headers.get('content-type') ?? '', /text\/html/);
  assert.match(await spaRes.text(), /PulseGrid Ops/);

  const appJsRes = await fetch(`${ctx.baseUrl}/app.js`);
  assert.equal(appJsRes.status, 200);
  assert.match(appJsRes.headers.get('content-type') ?? '', /application\/javascript/);

  const adminToken = await login(ctx.baseUrl, 'admin@pulsegrid.dev', 'admin-password-123');
  const opsToken = await login(ctx.baseUrl, 'operator@pulsegrid.dev', 'ops-password-123');
  const viewerToken = await login(ctx.baseUrl, 'viewer@pulsegrid.dev', 'viewer-password-123');

  // Viewer cannot create a service
  const forbiddenService = await fetch(`${ctx.baseUrl}/api/services`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${viewerToken}`
    },
    body: JSON.stringify({ slug: 'auth-api', name: 'Auth API', ownerTeam: 'platform' })
  });
  assert.equal(forbiddenService.status, 403);

  // Admin creates a service
  const createServiceRes = await fetch(`${ctx.baseUrl}/api/services`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`
    },
    body: JSON.stringify({ slug: 'checkout-api', name: 'Checkout API', ownerTeam: 'payments' })
  });
  assert.equal(createServiceRes.status, 201);
  const { service } = await createServiceRes.json();
  assert.equal(service.slug, 'checkout-api');

  const getServiceRes = await fetch(`${ctx.baseUrl}/api/services/${service.id}`, {
    headers: { Authorization: `Bearer ${viewerToken}` }
  });
  assert.equal(getServiceRes.status, 200);
  assert.equal((await getServiceRes.json()).service.slug, 'checkout-api');

  // Subscribe to SSE before creating an incident
  const sseController = new AbortController();
  const sseRes = await fetch(`${ctx.baseUrl}/api/events?token=${encodeURIComponent(viewerToken)}`, {
    signal: sseController.signal
  });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const decoder = new TextDecoder();

  // Read initial ": connected" comment
  const initialChunk = await reader.read();
  assert.match(decoder.decode(initialChunk.value), /: connected/);

  // Operator creates an incident
  const createIncidentRes = await fetch(`${ctx.baseUrl}/api/incidents`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opsToken}`
    },
    body: JSON.stringify({
      serviceId: service.id,
      title: 'Elevated 502 rate',
      severity: 'sev1',
      summary: 'Upstream timeout spike',
      serviceStatus: 'degraded'
    })
  });
  assert.equal(createIncidentRes.status, 201);
  const { incident } = await createIncidentRes.json();
  assert.equal(incident.status, 'open');

  // Verify SSE received incident:created
  const eventChunk = await reader.read();
  const eventText = decoder.decode(eventChunk.value);
  assert.match(eventText, /event: incident:created/);
  assert.match(eventText, /Elevated 502 rate/);
  sseController.abort();

  // Operator transitions incident to acknowledged
  const transitionRes = await fetch(`${ctx.baseUrl}/api/incidents/${incident.id}/transition`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${opsToken}`
    },
    body: JSON.stringify({ nextStatus: 'acknowledged', note: 'Investigating gateway' })
  });
  assert.equal(transitionRes.status, 200);
  const transitioned = await transitionRes.json();
  assert.equal(transitioned.incident.status, 'acknowledged');

  // Viewer can read timeline
  const timelineRes = await fetch(`${ctx.baseUrl}/api/incidents/${incident.id}/timeline`, {
    headers: { Authorization: `Bearer ${viewerToken}` }
  });
  assert.equal(timelineRes.status, 200);
  const { timeline } = await timelineRes.json();
  assert.equal(timeline.length, 2);
});
