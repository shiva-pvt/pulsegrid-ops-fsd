const TOKEN_KEY = 'pulsegrid_token';

const state = {
  token: localStorage.getItem(TOKEN_KEY) || '',
  user: null,
  services: [],
  incidents: [],
  eventSource: null
};

const el = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function connectSse() {
  if (state.eventSource) {
    state.eventSource.close();
  }
  if (!state.token) {
    return;
  }
  const es = new EventSource(`/api/events?token=${encodeURIComponent(state.token)}`);
  es.onopen = () => el('sse-dot').classList.add('live');
  es.onerror = () => el('sse-dot').classList.remove('live');
  for (const evt of ['service:created', 'service:status', 'incident:created', 'incident:transition']) {
    es.addEventListener(evt, () => refreshAll());
  }
  state.eventSource = es;
}

function renderServices() {
  const container = el('services-list');
  const select = el('inc-service');
  container.innerHTML = '';
  select.innerHTML = '';

  for (const svc of state.services) {
    const opt = document.createElement('option');
    opt.value = svc.id;
    opt.textContent = svc.name;
    select.appendChild(opt);

    const row = document.createElement('div');
    row.className = 'item';
    row.innerHTML = `
      <div>
        <strong>${svc.name}</strong>
        <div class="meta">${svc.slug} · ${svc.owner_team}</div>
      </div>
      <span class="badge">${svc.status}</span>
    `;
    container.appendChild(row);
  }
}

function renderIncidents() {
  const container = el('incidents-list');
  container.innerHTML = '';

  for (const inc of state.incidents) {
    const row = document.createElement('div');
    row.className = 'item';
    const nextAction =
      inc.status === 'open'
        ? 'acknowledged'
        : inc.status === 'acknowledged'
          ? 'resolved'
          : null;

    row.innerHTML = `
      <div>
        <strong>${inc.title}</strong>
        <div class="meta">${inc.service_slug} · ${inc.severity.toUpperCase()} · ${inc.status}</div>
      </div>
      <div class="actions">
        ${nextAction ? `<button class="btn secondary" data-transition="${inc.id}:${nextAction}">${nextAction}</button>` : ''}
        <button class="btn secondary" data-timeline="${inc.id}">Timeline</button>
      </div>
    `;
    container.appendChild(row);
  }
}

async function refreshAll() {
  const filter = el('incident-filter').value;
  const [svcData, incData] = await Promise.all([
    api('/api/services'),
    api(`/api/incidents${filter ? `?status=${encodeURIComponent(filter)}` : ''}`)
  ]);
  state.services = svcData.services;
  state.incidents = incData.incidents;
  renderServices();
  renderIncidents();
}

function showDashboard(userLabel) {
  el('auth-panel').classList.add('hidden');
  el('dashboard').classList.remove('hidden');
  el('user-bar').classList.remove('hidden');
  el('user-label').textContent = userLabel;
  connectSse();
  refreshAll().catch(console.error);
}

el('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  el('login-error').classList.add('hidden');
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: el('login-email').value,
        password: el('login-password').value
      })
    });
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem(TOKEN_KEY, data.token);
    showDashboard(`${data.user.name} (${data.user.role})`);
  } catch (err) {
    el('login-error').textContent = err.message;
    el('login-error').classList.remove('hidden');
  }
});

el('logout-btn').addEventListener('click', () => {
  localStorage.removeItem(TOKEN_KEY);
  state.token = '';
  if (state.eventSource) {
    state.eventSource.close();
  }
  el('sse-dot').classList.remove('live');
  el('dashboard').classList.add('hidden');
  el('user-bar').classList.add('hidden');
  el('auth-panel').classList.remove('hidden');
});

el('service-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/services', {
    method: 'POST',
    body: JSON.stringify({
      slug: el('svc-slug').value,
      name: el('svc-name').value,
      ownerTeam: el('svc-team').value
    })
  });
  e.target.reset();
  await refreshAll();
});

el('incident-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await api('/api/incidents', {
    method: 'POST',
    body: JSON.stringify({
      serviceId: Number(el('inc-service').value),
      title: el('inc-title').value,
      severity: el('inc-severity').value
    })
  });
  e.target.reset();
  await refreshAll();
});

el('incidents-list').addEventListener('click', async (e) => {
  const transition = e.target.getAttribute('data-transition');
  if (transition) {
    const [id, nextStatus] = transition.split(':');
    await api(`/api/incidents/${id}/transition`, {
      method: 'POST',
      body: JSON.stringify({ nextStatus })
    });
    await refreshAll();
    return;
  }

  const timelineId = e.target.getAttribute('data-timeline');
  if (timelineId) {
    const { timeline } = await api(`/api/incidents/${timelineId}/timeline`);
    el('timeline-panel').classList.remove('hidden');
    el('timeline-list').innerHTML = timeline
      .map((item) => `<li class="item"><span>${item.event_type}: ${item.note}</span><span class="meta">${item.actor_name}</span></li>`)
      .join('');
  }
});

el('incident-filter').addEventListener('change', () => refreshAll());
el('refresh-services').addEventListener('click', () => refreshAll());
el('close-timeline').addEventListener('click', () => el('timeline-panel').classList.add('hidden'));

if (state.token) {
  showDashboard('Signed in');
}
