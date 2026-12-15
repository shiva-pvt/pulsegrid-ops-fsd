import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { AuthService } from '../src/auth/auth-service.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { ForbiddenError, PERMISSIONS, hasPermission, requirePermission } from '../src/auth/rbac.js';
import { AuthError, createToken, verifyToken } from '../src/auth/token.js';
import { openDatabase } from '../src/db/database.js';
import { OpsStore } from '../src/store/ops-store.js';

const TEST_SECRET = 'pulsegrid-test-secret-key-012345';

describe('Password hashing', () => {
  it('generates distinct salted scrypt hashes and verifies accurately', () => {
    const h1 = hashPassword('correct-horse-battery');
    const h2 = hashPassword('correct-horse-battery');

    assert.notEqual(h1, h2);
    assert.ok(h1.startsWith('scrypt$'));
    assert.equal(verifyPassword('correct-horse-battery', h1), true);
    assert.equal(verifyPassword('wrong-password', h1), false);
    assert.equal(verifyPassword('correct-horse-battery', 'invalid-hash-format'), false);
  });

  it('rejects short passwords', () => {
    assert.throws(() => hashPassword('short'), /at least 8 characters/);
  });
});

describe('Token signing and verification', () => {
  it('signs and verifies valid tokens and rejects tampered or expired ones', () => {
    const now = 1_700_000_000_000;
    const token = createToken({ sub: 42, role: 'operator' }, TEST_SECRET, {
      ttlSeconds: 60,
      nowMs: now
    });

    const claims = verifyToken(token, TEST_SECRET, { nowMs: now + 30_000 });
    assert.equal(claims.sub, 42);
    assert.equal(claims.role, 'operator');

    assert.throws(() => verifyToken(token, TEST_SECRET, { nowMs: now + 61_000 }), (err) => {
      assert.ok(err instanceof AuthError);
      assert.equal(err.statusCode, 401);
      return true;
    });

    const parts = token.split('.');
    const tampered = `${parts[0]}.${parts[1]}.tampered`;
    assert.throws(() => verifyToken(tampered, TEST_SECRET, { nowMs: now }), AuthError);
  });
});

describe('RBAC matrix', () => {
  it('enforces distinct permissions for viewer, operator, and admin', () => {
    assert.equal(hasPermission('viewer', PERMISSIONS.INCIDENTS_READ), true);
    assert.equal(hasPermission('viewer', PERMISSIONS.INCIDENTS_CREATE), false);
    assert.equal(hasPermission('operator', PERMISSIONS.INCIDENTS_CREATE), true);
    assert.equal(hasPermission('operator', PERMISSIONS.SERVICES_CREATE), false);
    assert.equal(hasPermission('admin', PERMISSIONS.SERVICES_CREATE), true);
    assert.equal(hasPermission('admin', PERMISSIONS.USERS_MANAGE), true);

    assert.doesNotThrow(() => requirePermission({ role: 'operator' }, PERMISSIONS.INCIDENTS_TRANSITION));
    assert.throws(() => requirePermission({ role: 'viewer' }, PERMISSIONS.INCIDENTS_TRANSITION), (err) => {
      assert.ok(err instanceof ForbiddenError);
      assert.equal(err.statusCode, 403);
      return true;
    });
  });
});

describe('AuthService integration with OpsStore', () => {
  let db;
  let store;
  let auth;

  beforeEach(() => {
    db = openDatabase(':memory:');
    store = new OpsStore(db);
    auth = new AuthService({ store, tokenSecret: TEST_SECRET, tokenTtlSeconds: 120 });
  });

  afterEach(() => {
    db.close();
  });

  it('registers users, authenticates credentials, and resolves bearer tokens', () => {
    const created = auth.registerUser({
      email: 'Ops@PulseGrid.dev',
      name: 'Ada Operator',
      password: 'strong-password-99',
      role: 'operator'
    });
    assert.equal(created.email, 'ops@pulsegrid.dev');
    assert.equal('password_hash' in created, false);

    const { token, user } = auth.authenticate({
      email: 'ops@pulsegrid.dev',
      password: 'strong-password-99'
    });
    assert.equal(user.role, 'operator');
    assert.equal('password_hash' in user, false);

    const verified = auth.verifyBearerHeader(`Bearer ${token}`);
    assert.equal(verified.user.id, created.id);
    assert.equal(verified.claims.role, 'operator');
  });

  it('rejects bad passwords and missing bearer headers with 401 AuthError', () => {
    auth.registerUser({
      email: 'viewer@pulsegrid.dev',
      name: 'Sam Viewer',
      password: 'viewer-password-1',
      role: 'viewer'
    });

    assert.throws(
      () => auth.authenticate({ email: 'viewer@pulsegrid.dev', password: 'wrong' }),
      AuthError
    );
    assert.throws(() => auth.verifyBearerHeader('Basic abc'), AuthError);
  });
});
