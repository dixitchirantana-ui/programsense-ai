'use strict';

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

module.exports = { enabled, signIn, getUser, refreshSession, ensureProject, saveSnapshot, saveSourceFiles, latestSnapshot, projectHistory };
