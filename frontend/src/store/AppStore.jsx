import { useSyncExternalStore } from 'react';
import { api, ApiError, getToken, setToken, setUnauthorizedHandler } from './api';

/**
 * Client-side store backed by the Sentra REST API.
 *
 * The exports below keep the same names and shapes the pages already use (useSession, submitReport, manageReport, ...),
 * so the components did not have to change. Server documents are converted to the shapes the UI expects:
 *   incident.referenceId  -> report.id        incident.isAnonymous -> report.anonymous
 *   incident.assignedTo   -> report.assigneeId  user.isActive      -> user.active
 *   notification.message  -> notification.text  notification.isRead -> notification.read
 * Every action calls the API and then reloads the lists, so the screen always shows what the server holds.
 */
export class FieldError extends Error {
  field;
  constructor(field, message) {
    super(message);
    this.field = field;
  }
}

/** Shown to visitors until the server's list loads (and if it cannot be reached). Same content the backend seeds. */
const defaultResources = () => [
  {
    id: 'r-policy-reporting',
    kind: 'policy',
    title: 'Reporting policy',
    body: 'Anyone on campus can report an incident. Administrators review every report, and you can choose to stay anonymous. Retaliating against a reporter is a policy violation.',
  },
  {
    id: 'r-policy-confidential',
    kind: 'policy',
    title: 'Confidentiality',
    body: 'Anonymous reports never reveal the reporter to staff or administrators. Named reports are visible only to the people handling them.',
  },
  {
    id: 'r-help-campus-security',
    kind: 'helpline',
    title: 'Campus Emergency & Security Desk (Internal Direct Line)',
    body: 'Why: Instant response on-campus for immediate physical safety or active security threats.',
    phone: '+91 98765 43210',
  },
  {
    id: 'r-help-emergency',
    kind: 'helpline',
    title: 'National Emergency Response (112)',
    body: 'Why: Single nationwide number for police, fire, or ambulance emergencies when off-campus or when local help is insufficient.',
    phone: '112',
  },
  {
    id: 'r-help-medical',
    kind: 'helpline',
    title: 'Campus Medical Room / Infirmary (Internal Line)',
    body: 'Why: Immediate first-aid and on-site ambulance service for physical injuries or medical crises.',
    phone: '+91 98765 43211',
  },
  {
    id: 'r-help-antiragging',
    kind: 'helpline',
    title: 'Anti-Ragging Helpline (1800-180-5522 / Campus Cell)',
    body: 'Why: Essential compliance requirement for colleges and critical for reporting harassment or student safety issues.',
    phone: '1800-180-5522',
  },
  {
    id: 'r-help-women',
    kind: 'helpline',
    title: "Women's Safety & Helpline (1091 / Campus WDC Cell)",
    body: 'Why: Dedicated, confidential response line for reporting harassment, stalking, or gender-based safety concerns.',
    phone: '1091',
  },
  {
    id: 'r-tip-specifics',
    kind: 'tip',
    title: 'Report early, with specifics',
    body: 'Note where it happened, when, and what you saw. Details help the team act quickly.',
  },
  {
    id: 'r-tip-evidence',
    kind: 'tip',
    title: 'Keep evidence safe',
    body: 'Save photos, messages, or documents. You can attach one file to a report.',
  },
  {
    id: 'r-tip-others',
    kind: 'tip',
    title: 'Look out for each other',
    body: 'If something feels unsafe, tell someone you trust or report it. You do not need proof to ask for help.',
  },
];

/* ---------- state ---------- */
let state = {
  ready: false,
  me: null,
  users: [],
  reports: [],
  owners: {},
  notifications: [],
  resources: defaultResources(),
  dashboard: null,
};
let details = {}; // full reports (with timeline), keyed by reference ID
let submitted = {}; // reports this session just filed, kept so an anonymous report can still be shown once

function compute() {
  const reports = state.reports.map((r) => {
    const d = details[r.id];
    // Use the fetched timeline only if it is at least as new as the list row.
    return d && d.updatedAt >= r.updatedAt ? { ...r, timeline: d.timeline } : r;
  });
  return {
    ready: state.ready,
    me: state.me,
    db: {
      users: state.users,
      reports,
      owners: state.owners,
      notifications: state.notifications,
      resources: state.resources,
      dashboard: state.dashboard,
      justSubmitted: submitted,
    },
  };
}
let snap = compute();
const listeners = new Set();
function emit() {
  snap = compute();
  listeners.forEach((l) => l());
}
const subscribe = (l) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const useStore = () => useSyncExternalStore(subscribe, () => snap);
/** For routes behind RequireAuth, where a signed-in user is guaranteed. */
export function useSession() {
  const s = useStore();
  if (!s.me) throw new Error('No active session');
  return { db: s.db, me: s.me };
}

/* ---------- converting API documents to the shapes the UI uses ---------- */
const adaptUser = (u) => ({
  id: u.id ?? String(u._id),
  name: u.name,
  email: u.email,
  role: u.role,
  department: u.department ?? '',
  phone: u.phone ?? '',
  active: u.isActive !== false,
  createdAt: u.createdAt,
  openCases: u.openCases,
});

function fileInfo(url) {
  const name = decodeURIComponent(String(url).split('?')[0].split('/').pop() || 'attachment');
  const ext = name.split('.').pop().toLowerCase();
  const type = ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : 'application/octet-stream';
  // Files saved by this backend come back as /api/files/...; point them at the API address the app uses.
  const link = String(url).startsWith('/api/') ? (import.meta.env?.VITE_API_URL || '/api').replace(/\/$/, '') + String(url).slice(4) : url;
  return { name, type, size: 0, dataUrl: link };
}

const adaptTimeline = (e) => ({ id: String(e._id), at: e.at, actor: e.actor, text: e.text, status: e.status, internal: !!e.internal });

function adaptReport(x) {
  const urls = x.attachments ?? [];
  return {
    id: x.referenceId,
    _id: String(x._id),
    category: x.category,
    occurredAt: x.occurredAt,
    location: x.location,
    description: x.description,
    anonymous: !!x.isAnonymous,
    reporterName: x.reporterName ?? null,
    reporterRole: x.reporter?.role ?? null,
    attachment: urls[0] ? fileInfo(urls[0]) : undefined,
    attachments: urls,
    status: x.status,
    priority: x.priority,
    assigneeId: x.assignedTo ? String(x.assignedTo) : null,
    assigneeName: x.assigneeName ?? null,
    department: x.assignedDepartment ?? null,
    createdAt: x.createdAt,
    updatedAt: x.updatedAt,
    resolvedAt: x.resolvedAt ?? null,
    timeline: (x.timeline ?? []).map(adaptTimeline),
  };
}

const adaptNotification = (n, meId) => ({
  id: String(n._id),
  userId: meId,
  at: n.createdAt,
  text: n.message,
  title: n.title,
  // A removed report cannot be opened, so that alert carries no link.
  reportId: n.type === 'incident_removed' ? undefined : (n.referenceId ?? undefined),
  read: !!n.isRead,
});

/** Server errors that name an input become FieldErrors (the forms show them next to that input). */
function toFieldError(e, map = {}) {
  if (e instanceof ApiError && e.field) return new FieldError(map[e.field] ?? e.field, e.message);
  return e;
}

/* ---------- loading data ---------- */
async function loadResources() {
  try {
    const { resources } = await api('/resources');
    state = { ...state, resources: resources.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, phone: r.phone ?? undefined })) };
    emit();
  } catch {
    /* keep the built-in content when the list cannot be loaded (for example, not signed in) */
  }
}

async function doRefresh() {
  const me = state.me;
  if (!me || !getToken()) return;
  const admin = me.role === 'administrator';
  const staff = me.role === 'staff';

  const [notifs, primary, assigned, users, dash] = await Promise.all([
    api('/notifications'),
    api(admin ? '/incidents?limit=1000&sort=updated' : '/incidents/my?limit=1000'),
    staff ? api('/incidents/assigned?limit=1000') : null,
    admin ? api('/users') : null,
    admin ? api('/dashboard/admin') : null,
  ]);
  if (!getToken()) return; // signed out while loading

  const byId = new Map();
  for (const x of [...primary.incidents, ...(assigned?.incidents ?? [])]) byId.set(x.referenceId, x);
  const rows = [...byId.values()];

  // Who filed each named report. Anonymous reports have no owner anywhere in the data.
  const owners = {};
  for (const x of rows) {
    if (!x.isAnonymous && x.reporterId) owners[x.referenceId] = String(x.reporterId);
    // The server marks an anonymous report as mine only for the person who filed it.
    else if (x.isAnonymous && x.isOwner) owners[x.referenceId] = me.id;
  }

  state = {
    ...state,
    reports: rows.map(adaptReport),
    owners,
    notifications: notifs.notifications.map((n) => adaptNotification(n, me.id)),
    users: users ? users.users.map(adaptUser) : state.users,
    dashboard: dash ?? null,
  };
  emit();
}

// Refreshes run one after another, so a refresh requested after an action always sees that action's result.
let chain = Promise.resolve();
export function refresh() {
  chain = chain.then(doRefresh, doRefresh);
  return chain;
}
const refreshQuietly = () => refresh().catch(() => {});

/** Fetches one report with its full timeline (list rows do not carry it). */
export async function loadReport(ref) {
  const row = state.reports.find((r) => r.id === ref) ?? submitted[ref];
  if (!row) return undefined;
  const data = await api(`/incidents/${row._id}`);
  const full = adaptReport(data.incident);
  details = { ...details, [full.id]: full };
  emit();
  return full;
}

let timer;
function startPolling() {
  stopPolling();
  timer = setInterval(() => {
    if (document.visibilityState === 'visible') refreshQuietly();
  }, 30000);
}
function stopPolling() {
  clearInterval(timer);
  timer = undefined;
}

function clearSession() {
  setToken(null);
  stopPolling();
  state = { ...state, me: null, users: [], reports: [], owners: {}, notifications: [], dashboard: null };
  details = {};
  submitted = {};
  emit();
}
setUnauthorizedHandler(clearSession);

(async function bootstrap() {
  loadResources();
  if (getToken()) {
    try {
      const { user } = await api('/auth/me');
      state = { ...state, me: adaptUser(user) };
      await doRefresh();
      loadResources();
      startPolling();
    } catch {
      clearSession();
    }
  }
  state = { ...state, ready: true };
  emit();
})();

/* ---------- permissions & selectors ---------- */
// A report you just submitted counts as yours even when it is anonymous (the server keeps no link for those).
export const isOwner = (d, me, r) => d.owners[r.id] === me.id || !!d.justSubmitted?.[r.id];
export const canManage = (me, r) => me.role === 'administrator' || (me.role === 'staff' && r.assigneeId === me.id);
export const canView = (d, me, r) => isOwner(d, me, r) || canManage(me, r);
/** Department handling a report. Null when nobody is assigned, or '' when none is on file. */
export function reportDepartment(d, r) {
  if (!r.assigneeId && !r.department) return null;
  return (r.department ?? '').trim();
}
export function scopeReports(d, me, scope) {
  if (scope === 'all') return me.role === 'administrator' ? d.reports : [];
  if (scope === 'assigned') return d.reports.filter((r) => r.assigneeId === me.id);
  return d.reports.filter((r) => isOwner(d, me, r));
}
/** How the reporter is described to the person viewing a report (anonymity is respected). */
export const reporterLabel = (d, me, r) =>
  r.anonymous ? (isOwner(d, me, r) ? 'You (submitted anonymously)' : 'Anonymous') : isOwner(d, me, r) ? 'You' : r.reporterName;
export const visibleTimeline = (me, r) => (canManage(me, r) ? r.timeline : r.timeline.filter((e) => !e.internal));
/** Role of the person who filed a report. Null for anonymous reports, so anonymity is kept. */
export const reporterRole = (d, r) => (r.anonymous ? null : (r.reporterRole ?? d.users.find((u) => u.id === d.owners[r.id])?.role ?? null));
/**
 * Reports filed by each user. Anonymous reports are not attributed to anyone, so they
 * are returned as a separate count and never added to a named user's total.
 */
export function reportCounts(d) {
  const byUser = {};
  let anonymous = 0;
  for (const r of d.reports) {
    if (r.anonymous) anonymous += 1;
    else {
      const o = d.owners[r.id];
      if (o) byUser[o] = (byUser[o] ?? 0) + 1;
    }
  }
  return { byUser, anonymous };
}

/* ---------- accounts ---------- */
export async function register(i) {
  try {
    const { user } = await api('/auth/register', {
      method: 'POST',
      body: { name: i.name, email: i.email, password: i.password, department: i.department },
    });
    // No session is started here: after sign-up the person signs in on the Sign In page.
    return adaptUser(user);
  } catch (e) {
    throw toFieldError(e);
  }
}
export async function login(email, password) {
  let data;
  try {
    data = await api('/auth/login', { method: 'POST', body: { email, password } });
  } catch (e) {
    throw toFieldError(e);
  }
  setToken(data.token);
  state = { ...state, me: adaptUser(data.user) };
  await refreshQuietly();
  loadResources();
  startPolling();
  emit();
  return state.me;
}
export const logout = () => clearSession();

/* ---------- reports ---------- */
/** i.attachment is a File (or undefined). Returns the new reference ID. */
export async function submitReport(i) {
  const form = new FormData();
  form.append('category', i.category);
  form.append('occurredAt', new Date(i.occurredAt).toISOString());
  form.append('location', i.location.trim());
  form.append('description', i.description.trim());
  form.append('isAnonymous', String(!!i.anonymous));
  if (i.attachment) form.append('attachments', i.attachment);
  let data;
  try {
    data = await api('/incidents', { method: 'POST', form });
  } catch (e) {
    throw toFieldError(e);
  }
  const report = adaptReport(data.incident);
  submitted = { ...submitted, [report.id]: report };
  await refreshQuietly();
  emit();
  return report.id;
}

/** Looks a report up by reference ID. Returns the full report, or a status-only view ({ restricted: true }) for someone else's anonymous report. */
export async function trackReport(ref) {
  const { incident } = await api(`/incidents/reference/${encodeURIComponent(ref)}`);
  if (incident.restricted) {
    return {
      restricted: true,
      id: incident.referenceId,
      category: incident.category,
      status: incident.status,
      createdAt: incident.createdAt,
      updatedAt: incident.updatedAt,
    };
  }
  const full = adaptReport(incident);
  details = { ...details, [full.id]: full };
  emit();
  return full;
}

/**
 * c may hold: status, note, internal, and (administrators only) priority, category, assigneeId.
 * Sent as separate calls: details, assignment, then status/note (reopening a resolved report sets the status first).
 */
export async function manageReport(id, c) {
  const r = snap.db.reports.find((x) => x.id === id);
  if (!r) throw new Error('Report not found.');
  const admin = state.me?.role === 'administrator';
  const note = c.note?.trim() ?? '';
  const statusChanged = !!c.status && c.status !== r.status;
  const calls = [];

  const sendStatus = () => api(`/incidents/${r._id}/status`, { method: 'PATCH', body: { status: c.status ?? r.status, note, isInternal: !!c.internal } });
  const sendDetails = () => {
    const body = {};
    if (c.category && c.category !== r.category) body.category = c.category;
    if (c.priority && c.priority !== r.priority) body.priority = c.priority;
    return api(`/incidents/${r._id}/details`, { method: 'PATCH', body });
  };
  const sendAssignment = () => api(`/incidents/${r._id}/assignment`, { method: 'PATCH', body: { assignedTo: c.assigneeId ?? null } });

  const detailsChanged = admin && ((c.category && c.category !== r.category) || (c.priority && c.priority !== r.priority));
  const assignChanged = admin && 'assigneeId' in c && (c.assigneeId ?? null) !== (r.assigneeId ?? null);
  const reopening = r.status === 'Resolved' && statusChanged;

  if (detailsChanged) calls.push(sendDetails);
  if (reopening && (statusChanged || note)) calls.push(sendStatus);
  if (assignChanged) calls.push(sendAssignment);
  if (!reopening && (statusChanged || note)) calls.push(sendStatus);

  if (!calls.length) throw new Error('There are no changes to save.');
  try {
    for (const call of calls) await call();
  } catch (e) {
    await refreshQuietly();
    throw toFieldError(e);
  }
  await refreshQuietly();
  await loadReport(r.id).catch(() => {});
}

/** Administrator-only. Routes a report to a department without naming a person. */
export async function assignDepartment(reportId, department) {
  const r = snap.db.reports.find((x) => x.id === reportId);
  if (!r) throw new Error('Report not found.');
  await api(`/incidents/${r._id}/assignment`, { method: 'PATCH', body: { assignedDepartment: department } });
  await refreshQuietly();
}

/** Administrator-only. Permanently removes a report, its responses, its alerts and its uploaded file. */
export async function deleteReport(id) {
  const r = snap.db.reports.find((x) => x.id === id);
  if (!r) throw new Error('That report no longer exists.');
  await api(`/incidents/${r._id}`, { method: 'DELETE' });
  await refreshQuietly();
}

/* ---------- users (administrator) ---------- */
export async function updateUser(id, patch) {
  try {
    const body = {};
    if ('role' in patch) body.role = patch.role;
    if ('department' in patch) body.department = patch.department;
    if (Object.keys(body).length) await api(`/users/${id}`, { method: 'PATCH', body });
    if ('active' in patch) await api(`/users/${id}/status`, { method: 'PATCH', body: { isActive: patch.active } });
  } finally {
    await refreshQuietly();
  }
}
export async function deleteUser(id) {
  try {
    await api(`/users/${id}`, { method: 'DELETE' });
  } finally {
    await refreshQuietly();
  }
}
/** Unlike `register`, this leaves the current session untouched. */
export async function createUser(i) {
  try {
    const { user } = await api('/users', {
      method: 'POST',
      body: { name: i.name, email: i.email, password: i.password, role: i.role, department: i.department },
    });
    await refreshQuietly();
    return adaptUser(user);
  } catch (e) {
    throw toFieldError(e);
  }
}

/* ---------- awareness hub ---------- */
export async function addResource(r) {
  await api('/resources', { method: 'POST', body: r });
  await loadResources();
}
export async function removeResource(id) {
  await api(`/resources/${id}`, { method: 'DELETE' });
  await loadResources();
}

/* ---------- notifications ---------- */
export function markRead(ids) {
  if (!state.me || !ids.length) return;
  const set = new Set(ids);
  state = { ...state, notifications: state.notifications.map((n) => (set.has(n.id) ? { ...n, read: true } : n)) };
  emit();
  const request =
    ids.length > 1
      ? api('/notifications/read-all', { method: 'PATCH' })
      : api(`/notifications/${ids[0]}/read`, { method: 'PATCH' });
  request.catch(refreshQuietly);
}

/* ---------- my profile ---------- */
export async function updateProfile(i) {
  let data;
  try {
    data = await api('/auth/profile', { method: 'PATCH', body: { name: i.name, department: i.department ?? '', phone: i.phone ?? '' } });
  } catch (e) {
    throw toFieldError(e);
  }
  state = { ...state, me: adaptUser(data.user) };
  emit();
  await refreshQuietly();
}
export async function changeEmail(newEmail, password) {
  let data;
  try {
    data = await api('/auth/email', { method: 'PATCH', body: { email: newEmail, password } });
  } catch (e) {
    throw toFieldError(e);
  }
  state = { ...state, me: adaptUser(data.user) };
  emit();
}
export async function changePassword(current, next) {
  try {
    await api('/auth/password', { method: 'PATCH', body: { currentPassword: current, newPassword: next } });
  } catch (e) {
    throw toFieldError(e, { currentPassword: 'current', newPassword: 'next' });
  }
}
