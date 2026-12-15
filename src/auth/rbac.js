export const ROLES = Object.freeze(['admin', 'operator', 'viewer']);

export const PERMISSIONS = Object.freeze({
  SERVICES_READ: 'services:read',
  SERVICES_CREATE: 'services:create',
  SERVICES_UPDATE_STATUS: 'services:update_status',
  INCIDENTS_READ: 'incidents:read',
  INCIDENTS_CREATE: 'incidents:create',
  INCIDENTS_TRANSITION: 'incidents:transition',
  INCIDENTS_COMMENT: 'incidents:comment',
  USERS_MANAGE: 'users:manage'
});

const VIEWER_PERMS = [
  PERMISSIONS.SERVICES_READ,
  PERMISSIONS.INCIDENTS_READ
];

const OPERATOR_PERMS = [
  ...VIEWER_PERMS,
  PERMISSIONS.SERVICES_UPDATE_STATUS,
  PERMISSIONS.INCIDENTS_CREATE,
  PERMISSIONS.INCIDENTS_TRANSITION,
  PERMISSIONS.INCIDENTS_COMMENT
];

const ADMIN_PERMS = [
  ...OPERATOR_PERMS,
  PERMISSIONS.SERVICES_CREATE,
  PERMISSIONS.USERS_MANAGE
];

const ROLE_MATRIX = Object.freeze({
  viewer: new Set(VIEWER_PERMS),
  operator: new Set(OPERATOR_PERMS),
  admin: new Set(ADMIN_PERMS)
});

export class ForbiddenError extends Error {
  constructor(message = 'Forbidden', statusCode = 403) {
    super(message);
    this.name = 'ForbiddenError';
    this.statusCode = statusCode;
  }
}

/**
 * Check whether a role grants the specified permission.
 *
 * @param {string} role
 * @param {string} permission
 * @returns {boolean}
 */
export function hasPermission(role, permission) {
  const perms = ROLE_MATRIX[role];
  return Boolean(perms && perms.has(permission));
}

/**
 * Assert that an authenticated user has the required permission.
 *
 * @param {{ role?: string } | null | undefined} user
 * @param {string} permission
 */
export function requirePermission(user, permission) {
  if (!user || !hasPermission(user.role, permission)) {
    throw new ForbiddenError(`Role '${user?.role ?? 'anonymous'}' lacks '${permission}'`);
  }
}
