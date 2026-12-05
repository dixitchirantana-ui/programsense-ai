'use strict';

const { DEMO_TEAMS } = require('./server');

const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
const enabled = process.env.SUPABASE_ENABLED === 'true' && Boolean(process.env.SUPABASE_URL && publishableKey);
const baseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');

async function request(path, accessToken, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Supabase request failed (${response.status}): ${body.slice(0, 500)}`);
  return body ? JSON.parse(body) : null;
}

async function ensureProject(userId, team, accessToken) {
  // Requests use the authenticated user's JWT; Postgres RLS remains in force.
  const result = await request('/rest/v1/projects?on_conflict=owner_id,team_key&select=*', accessToken, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({ owner_id: userId, team_key: team.id, title: team.name, updated_at: new Date().toISOString() }),
  });
  if (!result?.[0]) throw new Error('Could not create or load the project record.');
  return result[0];
}

async function saveSnapshot(userId, team, state, accessToken) {
  if (!enabled || !userId || !state) return;
  const project = await ensureProject(userId, team, accessToken);
  state.projectId = project.id;
  await request('/rest/v1/project_snapshots', accessToken, {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      owner_id: userId,
      project_id: project.id,
      reporting_period: state.intake?.reportingPeriod || 'unknown',
      intelligence: state.intelligence || null,
      summary: {
        projectTitle: state.intake?.projectTitle || team.name,
        rag: team.rag || null,
        openFlags: (state.reviewFlags || []).filter((flag) => flag.status === 'Open').length,
        approved: Boolean(state.humanHandoff?.approved),
        citationCoverage: state.latestRun?.citationCoverage ?? null,
        netAnnualBenefit: state.pilotMetrics?.roi?.netAnnualBenefit ?? null,
      },
      payload: state,
    }),
  });
  await request(`/rest/v1/projects?id=eq.${project.id}`, accessToken, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ updated_at: new Date().toISOString() }),
  });
}

async function saveSourceFiles(userId, projectId, files, accessToken) {
  if (!enabled || !files || !projectId) return;
  for (const [filename, content] of Object.entries(files)) {
    const safeName = filename.split(/[\\/]/).pop().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'upload.txt';
    const objectPath = `${userId}/${projectId}/${Date.now()}-${safeName}`;
    const upload = await fetch(`${baseUrl}/storage/v1/object/programsense-source-files/${objectPath}`, {
      method: 'POST',
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'text/plain; charset=utf-8',
        'x-upsert': 'false',
      },
      body: content,
    });
    if (!upload.ok) throw new Error(`Could not store source file ${safeName}: ${(await upload.text()).slice(0, 300)}`);
    await request('/rest/v1/source_files', accessToken, {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ owner_id: userId, project_id: projectId, filename: safeName, object_path: objectPath }),
    });
  }
}

async function latestSnapshot(userId, accessToken) {
  const rows = await request(`/rest/v1/project_snapshots?owner_id=eq.${userId}&select=payload,created_at&order=created_at.desc&limit=1`, accessToken);
  return rows?.[0]?.payload || null;
}

async function projectHistory(userId, teamKey, accessToken) {
  const projects = await request(`/rest/v1/projects?owner_id=eq.${userId}&team_key=eq.${encodeURIComponent(teamKey)}&select=id&limit=1`, accessToken);
  if (!projects?.[0]) return [];
  return request(`/rest/v1/project_snapshots?owner_id=eq.${userId}&project_id=eq.${projects[0].id}&select=reporting_period,intelligence,created_at&order=created_at.desc&limit=20`, accessToken);
}

async function portfolioSummary(userId, accessToken) {
  const [rows, reports] = await Promise.all([
    request(`/rest/v1/project_snapshots?owner_id=eq.${userId}&select=project_id,reporting_period,summary,created_at&order=created_at.desc&limit=500`, accessToken),
    request('/rest/v1/report_versions?select=id&limit=1000', accessToken),
  ]);
  const latestByProject = new Map();
  const periodsByProject = new Map();
  for (const row of rows || []) {
    if (!latestByProject.has(row.project_id)) latestByProject.set(row.project_id, row);
    if (row.reporting_period && row.reporting_period !== 'unknown') {
      if (!periodsByProject.has(row.project_id)) periodsByProject.set(row.project_id, new Set());
      periodsByProject.get(row.project_id).add(row.reporting_period);
    }
  }
  const latest = [...latestByProject.values()];
  const summaries = latest.map((row) => row.summary || {});
  const coverage = summaries.map((summary) => summary.citationCoverage).filter(Number.isFinite);
  return {
    projectCount: latest.length,
    reportCount: reports?.length || 0,
    reportingPeriodCount: [...periodsByProject.values()].reduce((total, periods) => total + periods.size, 0),
    openFlags: summaries.reduce((total, summary) => total + (summary.openFlags || 0), 0),
    awaitingApproval: summaries.filter((summary) => !summary.approved).length,
    averageCitationCoverage: coverage.length ? Math.round(coverage.reduce((sum, value) => sum + value, 0) / coverage.length) : null,
    projects: latest.map((row) => ({ ...row.summary, reportingPeriod: row.reporting_period, updatedAt: row.created_at })),
  };
}

async function createReportVersion(userId, teamKey, state, reportHtml, accessToken) {
  const team = DEMO_TEAMS[teamKey] || DEMO_TEAMS.meridian;
  let projectId = state.projectId;
  if (projectId) {
    const owned = await request(`/rest/v1/projects?id=eq.${projectId}&owner_id=eq.${userId}&select=id&limit=1`, accessToken);
    if (!owned?.length) projectId = null;
  }
  if (!projectId) projectId = (await ensureProject(userId, team, accessToken)).id;
  const rows = await request('/rest/v1/rpc/create_report_version', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      p_project_id: projectId,
      p_reporting_period: state.intake?.reportingPeriod || 'unknown',
      p_title: state.intake?.projectTitle || team.name,
      p_report_html: reportHtml,
      p_approved_at: state.humanHandoff?.approvedAt || null,
      p_approved_by: state.humanHandoff?.approverName || null,
    }),
  });
  const report = Array.isArray(rows) ? rows[0] : rows;
  if (!report?.id) throw new Error('Report was generated but could not be added to report history.');
  return report;
}

async function listReports(accessToken) {
  return request('/rest/v1/report_versions?select=id,project_id,title,reporting_period,version,created_at,approved_at,approved_by,owner_id&order=created_at.desc&limit=100', accessToken);
}

async function readReport(reportId, accessToken) {
  const rows = await request(`/rest/v1/report_versions?id=eq.${reportId}&select=id,title,version,report_html&limit=1`, accessToken);
  return rows?.[0] || null;
}

async function shareReport(reportId, email, accessToken) {
  return request('/rest/v1/rpc/share_report_by_email', accessToken, {
    method: 'POST',
    body: JSON.stringify({ p_report_id: reportId, p_recipient_email: email }),
  });
}

async function signIn(email, password, signup, metadata) {
  const path = signup ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password';
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(signup ? { email, password, data: metadata } : { email, password }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.msg || body.message || body.error_description || body.error || 'Authentication failed.');
  return body;
}

async function getUser(accessToken) {
  const response = await fetch(`${baseUrl}/auth/v1/user`, {
    headers: { apikey: publishableKey, Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) return null;
  return response.json();
}

async function refreshSession(refreshToken) {
  const response = await fetch(`${baseUrl}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });
  if (!response.ok) return null;
  return response.json();
}

async function recoverPassword(email, redirectTo) {
  const response = await fetch(`${baseUrl}/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
    method: 'POST',
    headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.msg || body.message || body.error_description || 'Could not send the reset email.');
  }
}

async function updatePassword(accessToken, password) {
  const response = await fetch(`${baseUrl}/auth/v1/user`, {
    method: 'PUT',
    headers: { apikey: publishableKey, Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.msg || body.message || body.error_description || 'Could not update the password.');
  return body;
}

module.exports = { enabled, signIn, getUser, refreshSession, ensureProject, saveSnapshot, saveSourceFiles, latestSnapshot, projectHistory, portfolioSummary, createReportVersion, listReports, readReport, shareReport, recoverPassword, updatePassword };
