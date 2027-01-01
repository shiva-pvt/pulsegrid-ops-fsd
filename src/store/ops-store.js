const VALID_TRANSITIONS = Object.freeze({
  open: new Set(['acknowledged', 'resolved']),
  acknowledged: new Set(['resolved']),
  resolved: new Set(['open'])
});

/**
 * Persistence store backing users, monitored services, and incident timelines.
 */
export class OpsStore {
  /**
   * @param {import('node:sqlite').DatabaseSync} db
   */
  constructor(db) {
    this.db = db;
  }

  /**
   * Execute a synchronous SQLite write transaction cleanly.
   *
   * @template T
   * @param {() => T} fn
   * @returns {T}
   */
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  createUser({ email, name, role = 'viewer', passwordHash }) {
    const normalizedEmail = String(email).trim().toLowerCase();
    const stmt = this.db.prepare(
      `INSERT INTO users (email, name, role, password_hash)
       VALUES (?, ?, ?, ?)
       RETURNING id, email, name, role, created_at`
    );
    return stmt.get(normalizedEmail, name.trim(), role, passwordHash);
  }

  getUserByEmail(email) {
    const normalizedEmail = String(email).trim().toLowerCase();
    const stmt = this.db.prepare(
      `SELECT id, email, name, role, password_hash, created_at
       FROM users
       WHERE email = ?`
    );
    return stmt.get(normalizedEmail) ?? null;
  }

  getUserById(id) {
    const stmt = this.db.prepare(
      `SELECT id, email, name, role, created_at
       FROM users
       WHERE id = ?`
    );
    return stmt.get(id) ?? null;
  }

  getServiceById(id) {
    return this.db
      .prepare(
        `SELECT id, slug, name, owner_team, tier, status, created_at, updated_at
         FROM services
         WHERE id = ?`
      )
      .get(id) ?? null;
  }

  createService({ slug, name, ownerTeam, tier = 'tier-2', status = 'operational' }) {
    const stmt = this.db.prepare(
      `INSERT INTO services (slug, name, owner_team, tier, status)
       VALUES (?, ?, ?, ?, ?)
       RETURNING id, slug, name, owner_team, tier, status, created_at, updated_at`
    );
    return stmt.get(slug.trim(), name.trim(), ownerTeam.trim(), tier, status);
  }

  listServices({ status } = {}) {
    if (status) {
      return this.db
        .prepare(
          `SELECT id, slug, name, owner_team, tier, status, created_at, updated_at
           FROM services
           WHERE status = ?
           ORDER BY id ASC`
        )
        .all(status);
    }
    return this.db
      .prepare(
        `SELECT id, slug, name, owner_team, tier, status, created_at, updated_at
         FROM services
         ORDER BY id ASC`
      )
      .all();
  }

  updateServiceStatus(serviceId, status) {
    const row = this.db
      .prepare(
        `UPDATE services
         SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?
         RETURNING id, slug, name, owner_team, tier, status, created_at, updated_at`
      )
      .get(status, serviceId);

    if (!row) {
      throw new Error(`Service ${serviceId} not found`);
    }
    return row;
  }

  createIncident({ serviceId, reportedBy, title, severity, summary = '', serviceStatus }) {
    return this.transaction(() => {
      const incident = this.db
        .prepare(
          `INSERT INTO incidents (service_id, reported_by, title, severity, summary)
           VALUES (?, ?, ?, ?, ?)
           RETURNING id, service_id, reported_by, title, severity, status, summary, created_at, updated_at, resolved_at`
        )
        .get(serviceId, reportedBy, title.trim(), severity, summary);

      this.db
        .prepare(
          `INSERT INTO incident_events (incident_id, actor_id, event_type, note)
           VALUES (?, ?, 'created', ?)`
        )
        .run(incident.id, reportedBy, summary || title.trim());

      if (serviceStatus) {
        this.updateServiceStatus(serviceId, serviceStatus);
      }

      return incident;
    });
  }

  transitionIncidentStatus({ incidentId, actorId, nextStatus, note = '' }) {
    return this.transaction(() => {
      const current = this.db
        .prepare(`SELECT id, status FROM incidents WHERE id = ?`)
        .get(incidentId);

      if (!current) {
        throw new Error(`Incident ${incidentId} not found`);
      }

      const allowed = VALID_TRANSITIONS[current.status];
      if (!allowed || !allowed.has(nextStatus)) {
        throw new Error(
          `Invalid incident transition from '${current.status}' to '${nextStatus}'`
        );
      }

      const eventType = nextStatus === 'open' ? 'comment' : nextStatus;
      const updated = this.db
        .prepare(
          `UPDATE incidents
           SET status = ?,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
               resolved_at = CASE
                 WHEN ? = 'resolved' THEN strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                 ELSE NULL
               END
           WHERE id = ?
           RETURNING id, service_id, reported_by, title, severity, status, summary, created_at, updated_at, resolved_at`
        )
        .get(nextStatus, nextStatus, incidentId);

      this.db
        .prepare(
          `INSERT INTO incident_events (incident_id, actor_id, event_type, note)
           VALUES (?, ?, ?, ?)`
        )
        .run(incidentId, actorId, eventType, note || `Status changed to ${nextStatus}`);

      return updated;
    });
  }

  listIncidents({ status, severity } = {}) {
    const clauses = [];
    const params = [];
    if (status) {
      clauses.push('i.status = ?');
      params.push(status);
    }
    if (severity) {
      clauses.push('i.severity = ?');
      params.push(severity);
    }
    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.db
      .prepare(
        `SELECT i.id, i.service_id, s.slug AS service_slug, i.reported_by,
                i.title, i.severity, i.status, i.summary,
                i.created_at, i.updated_at, i.resolved_at
         FROM incidents i
         JOIN services s ON s.id = i.service_id
         ${whereSql}
         ORDER BY i.id DESC`
      )
      .all(...params);
  }

  getIncidentTimeline(incidentId) {
    return this.db
      .prepare(
        `SELECT e.id, e.incident_id, e.actor_id, u.name AS actor_name,
                e.event_type, e.note, e.created_at
         FROM incident_events e
         JOIN users u ON u.id = e.actor_id
         WHERE e.incident_id = ?
         ORDER BY e.id ASC`
      )
      .all(incidentId);
  }
}
