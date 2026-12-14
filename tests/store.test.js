import assert from 'node:assert/strict';
import { describe, it, beforeEach, afterEach } from 'node:test';

import { openDatabase } from '../src/db/database.js';
import { OpsStore } from '../src/store/ops-store.js';

describe('OpsStore SQLite persistence', () => {
  let db;
  let store;

  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new OpsStore(db);
  });

  afterEach(() => {
    db.close();
  });

  it('creates users with normalized emails and enforces uniqueness', () => {
    const user = store.createUser({
      email: '  Ops.Lead@PulseGrid.dev ',
      name: 'Ada OnCall',
      role: 'admin',
      passwordHash: 'scrypt:dummy-hash'
    });

    assert.equal(user.email, 'ops.lead@pulsegrid.dev');
    assert.equal(user.role, 'admin');

    const fetched = store.getUserByEmail('OPS.LEAD@PULSEGRID.DEV');
    assert.equal(fetched.id, user.id);
    assert.equal(fetched.password_hash, 'scrypt:dummy-hash');

    assert.throws(() =>
      store.createUser({
        email: 'ops.lead@pulsegrid.dev',
        name: 'Duplicate',
        role: 'viewer',
        passwordHash: 'x'
      })
    );
  });

  it('manages service catalog and rejects unknown service updates', () => {
    const checkout = store.createService({
      slug: 'checkout-api',
      name: 'Checkout API',
      ownerTeam: 'payments',
      tier: 'tier-1'
    });
    const billing = store.createService({
      slug: 'billing-worker',
      name: 'Billing Worker',
      ownerTeam: 'finance',
      status: 'degraded'
    });

    assert.equal(store.listServices().length, 2);
    assert.equal(store.listServices({ status: 'degraded' })[0].id, billing.id);

    const updated = store.updateServiceStatus(checkout.id, 'maintenance');
    assert.equal(updated.status, 'maintenance');

    assert.throws(
      () => store.updateServiceStatus(999, 'outage'),
      /Service 999 not found/
    );
  });

  it('records atomic incident lifecycle transitions and audit timeline', () => {
    const operator = store.createUser({
      email: 'oncall@pulsegrid.dev',
      name: 'Sam Engineer',
      role: 'operator',
      passwordHash: 'hash'
    });
    const svc = store.createService({
      slug: 'edge-gateway',
      name: 'Edge Gateway',
      ownerTeam: 'platform',
      tier: 'tier-1'
    });

    const incident = store.createIncident({
      serviceId: svc.id,
      reportedBy: operator.id,
      title: 'Elevated 502 rate in ap-south-1',
      severity: 'sev1',
      summary: 'Upstream TLS pool exhausted',
      serviceStatus: 'outage'
    });

    assert.equal(incident.status, 'open');
    assert.equal(store.listServices({ status: 'outage' }).length, 1);

    const ack = store.transitionIncidentStatus({
      incidentId: incident.id,
      actorId: operator.id,
      nextStatus: 'acknowledged',
      note: 'Rotating ingress workers'
    });
    assert.equal(ack.status, 'acknowledged');
    assert.equal(ack.resolved_at, null);

    const resolved = store.transitionIncidentStatus({
      incidentId: incident.id,
      actorId: operator.id,
      nextStatus: 'resolved',
      note: 'Latency and 5xx returned to baseline'
    });
    assert.equal(resolved.status, 'resolved');
    assert.ok(resolved.resolved_at);

    assert.throws(
      () =>
        store.transitionIncidentStatus({
          incidentId: incident.id,
          actorId: operator.id,
          nextStatus: 'acknowledged'
        }),
      /Invalid incident transition/
    );

    const openList = store.listIncidents({ status: 'open' });
    assert.equal(openList.length, 0);

    const resolvedList = store.listIncidents({ status: 'resolved', severity: 'sev1' });
    assert.equal(resolvedList.length, 1);
    assert.equal(resolvedList[0].service_slug, 'edge-gateway');

    const timeline = store.getIncidentTimeline(incident.id);
    assert.deepEqual(
      timeline.map((e) => e.event_type),
      ['created', 'acknowledged', 'resolved']
    );
    assert.equal(timeline[0].actor_name, 'Sam Engineer');
  });

  it('rolls back incident creation when foreign-key constraints fail', () => {
    const user = store.createUser({
      email: 'user@pulsegrid.dev',
      name: 'User',
      role: 'viewer',
      passwordHash: 'hash'
    });

    assert.throws(() =>
      store.createIncident({
        serviceId: 404,
        reportedBy: user.id,
        title: 'Orphan incident',
        severity: 'sev2'
      })
    );

    assert.equal(store.listIncidents().length, 0);
  });
});
