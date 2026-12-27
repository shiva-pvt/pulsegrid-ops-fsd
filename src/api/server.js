import fs from 'node:fs';
import http from 'node:http';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { ForbiddenError, PERMISSIONS, requirePermission } from '../auth/rbac.js';
import { AuthError } from '../auth/token.js';
import { EventBus } from '../events/event-bus.js';

const WEB_DIR = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '../web');
const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'application/javascript; charset=utf-8' }],
  ['/styles.css', { file: 'styles.css', type: 'text/css; charset=utf-8' }]
]);

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON body');
    err.statusCode = 400;
    throw err;
  }
}

function parsePositiveId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    const err = new Error('Invalid numeric ID');
    err.statusCode = 400;
    throw err;
  }
  return id;
}

/**
 * Create the PulseGrid Ops HTTP REST + SSE server.
 *
 * @param {{
 *   store: import('../store/ops-store.js').OpsStore,
 *   authService: import('../auth/auth-service.js').AuthService,
 *   eventBus?: EventBus
 * }} deps
 */
export function createApiServer({ store, authService, eventBus = new EventBus() }) {
  function authenticateRequest(req, url) {
    const header =
      req.headers.authorization ??
      (url.searchParams.get('token') ? `Bearer ${url.searchParams.get('token')}` : undefined);
    return authService.verifyBearerHeader(header);
  }

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;

    try {
      if (method === 'GET' && STATIC_FILES.has(path)) {
        const asset = STATIC_FILES.get(path);
        const content = fs.readFileSync(nodePath.join(WEB_DIR, asset.file));
        res.writeHead(200, {
          'Content-Type': asset.type,
          'Content-Length': content.length
        });
        return res.end(content);
      }

      if (method === 'GET' && path === '/health') {
        return sendJson(res, 200, { ok: true });
      }

      if (method === 'POST' && path === '/api/auth/login') {
        const { email, password } = await readJsonBody(req);
        if (!email || !password) {
          return sendJson(res, 400, { error: 'email and password are required' });
        }
        const result = authService.authenticate({ email, password });
        return sendJson(res, 200, result);
      }

      const { user } = authenticateRequest(req, url);

      if (method === 'GET' && path === '/api/events') {
        requirePermission(user, PERMISSIONS.SERVICES_READ);
        return eventBus.subscribe(res);
      }

      if (method === 'GET' && path === '/api/services') {
        requirePermission(user, PERMISSIONS.SERVICES_READ);
        const status = url.searchParams.get('status') ?? undefined;
        return sendJson(res, 200, { services: store.listServices({ status }) });
      }

      const serviceDetailMatch = path.match(/^\/api\/services\/(\d+)$/);
      if (method === 'GET' && serviceDetailMatch) {
        requirePermission(user, PERMISSIONS.SERVICES_READ);
        const serviceId = parsePositiveId(serviceDetailMatch[1]);
        const service = store.listServices().find((s) => s.id === serviceId);
        if (!service) {
          return sendJson(res, 404, { error: `Service ${serviceId} not found` });
        }
        return sendJson(res, 200, { service });
      }

      if (method === 'POST' && path === '/api/services') {
        requirePermission(user, PERMISSIONS.SERVICES_CREATE);
        const { slug, name, ownerTeam, tier, status } = await readJsonBody(req);
        if (!slug || !name || !ownerTeam) {
          return sendJson(res, 400, { error: 'slug, name, and ownerTeam are required' });
        }
        const service = store.createService({ slug, name, ownerTeam, tier, status });
        eventBus.publish('service:created', service);
        return sendJson(res, 201, { service });
      }

      const serviceStatusMatch = path.match(/^\/api\/services\/(\d+)\/status$/);
      if (method === 'PATCH' && serviceStatusMatch) {
        requirePermission(user, PERMISSIONS.SERVICES_UPDATE_STATUS);
        const serviceId = parsePositiveId(serviceStatusMatch[1]);
        const { status } = await readJsonBody(req);
        if (!status) {
          return sendJson(res, 400, { error: 'status is required' });
        }
        const service = store.updateServiceStatus(serviceId, status);
        eventBus.publish('service:status', service);
        return sendJson(res, 200, { service });
      }

      if (method === 'GET' && path === '/api/incidents') {
        requirePermission(user, PERMISSIONS.INCIDENTS_READ);
        const status = url.searchParams.get('status') ?? undefined;
        const severity = url.searchParams.get('severity') ?? undefined;
        return sendJson(res, 200, { incidents: store.listIncidents({ status, severity }) });
      }

      if (method === 'POST' && path === '/api/incidents') {
        requirePermission(user, PERMISSIONS.INCIDENTS_CREATE);
        const { serviceId, title, severity, summary, serviceStatus } = await readJsonBody(req);
        if (!serviceId || !title || !severity) {
          return sendJson(res, 400, { error: 'serviceId, title, and severity are required' });
        }
        const incident = store.createIncident({
          serviceId: parsePositiveId(serviceId),
          reportedBy: user.id,
          title,
          severity,
          summary,
          serviceStatus
        });
        eventBus.publish('incident:created', incident);
        return sendJson(res, 201, { incident });
      }

      const transitionMatch = path.match(/^\/api\/incidents\/(\d+)\/transition$/);
      if (method === 'POST' && transitionMatch) {
        requirePermission(user, PERMISSIONS.INCIDENTS_TRANSITION);
        const incidentId = parsePositiveId(transitionMatch[1]);
        const { nextStatus, note } = await readJsonBody(req);
        if (!nextStatus) {
          return sendJson(res, 400, { error: 'nextStatus is required' });
        }
        const incident = store.transitionIncidentStatus({
          incidentId,
          actorId: user.id,
          nextStatus,
          note
        });
        eventBus.publish('incident:transition', incident);
        return sendJson(res, 200, { incident });
      }

      const timelineMatch = path.match(/^\/api\/incidents\/(\d+)\/timeline$/);
      if (method === 'GET' && timelineMatch) {
        requirePermission(user, PERMISSIONS.INCIDENTS_READ);
        const incidentId = parsePositiveId(timelineMatch[1]);
        return sendJson(res, 200, { timeline: store.getIncidentTimeline(incidentId) });
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      if (err instanceof AuthError) {
        return sendJson(res, err.statusCode ?? 401, { error: err.message });
      }
      if (err instanceof ForbiddenError) {
        return sendJson(res, err.statusCode ?? 403, { error: err.message });
      }
      if (err?.message?.includes('not found')) {
        return sendJson(res, 404, { error: err.message });
      }
      if (err?.statusCode === 400 || err?.message?.includes('Invalid incident transition')) {
        return sendJson(res, 400, { error: err.message });
      }
      return sendJson(res, 500, { error: 'Internal server error' });
    }
  });

  server.on('close', () => {
    eventBus.closeAll();
  });

  return server;
}
