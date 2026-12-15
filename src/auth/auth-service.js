import { hashPassword, verifyPassword } from './password.js';
import { ROLES } from './rbac.js';
import { AuthError, createToken, verifyToken } from './token.js';

/**
 * Coordinates user registration, credential verification, and bearer-token auth.
 */
export class AuthService {
  /**
   * @param {{ store: import('../store/ops-store.js').OpsStore, tokenSecret: string, tokenTtlSeconds?: number }} config
   */
  constructor({ store, tokenSecret, tokenTtlSeconds = 3600 }) {
    if (!store) {
      throw new Error('OpsStore instance is required');
    }
    if (typeof tokenSecret !== 'string' || tokenSecret.length < 16) {
      throw new Error('tokenSecret must be at least 16 characters');
    }
    this.store = store;
    this.tokenSecret = tokenSecret;
    this.tokenTtlSeconds = tokenTtlSeconds;
  }

  registerUser({ email, name, password, role = 'viewer' }) {
    if (!ROLES.includes(role)) {
      throw new Error(`Invalid role '${role}'`);
    }
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('User name is required');
    }
    const passwordHash = hashPassword(password);
    return this.store.createUser({ email, name, role, passwordHash });
  }

  authenticate({ email, password, nowMs = Date.now() }) {
    const userRow = this.store.getUserByEmail(email);
    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      throw new AuthError('Invalid email or password');
    }
    const { password_hash: _ignored, ...user } = userRow;
    const token = createToken(
      { sub: user.id, email: user.email, role: user.role },
      this.tokenSecret,
      { ttlSeconds: this.tokenTtlSeconds, nowMs }
    );
    return { token, user };
  }

  verifyBearerHeader(headerValue, { nowMs = Date.now() } = {}) {
    if (typeof headerValue !== 'string' || !headerValue.startsWith('Bearer ')) {
      throw new AuthError('Missing Bearer authorization header');
    }
    const token = headerValue.slice('Bearer '.length).trim();
    const claims = verifyToken(token, this.tokenSecret, { nowMs });
    const user = this.store.getUserById(claims.sub);
    if (!user) {
      throw new AuthError('Account no longer exists');
    }
    return { user, claims };
  }
}
