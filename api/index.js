'use strict';

const os = require('os');
const path = require('path');

const { ROOT_DIR, loadAllSpecs } = require('../lib/specs');
const { runFullPipeline, computePilotRoi } = require('../lib/pipeline');
const { runAnalyst, testGeminiConnection, reviewProjectTemplates } = require('../lib/analyst');
const { buildStandaloneReportHtml } = require('../lib/report');
const { DEMO_TEAMS } = require('../lib/server');
const { generatePastDataIntelligence } = require('../lib/intelligence');
const supabase = require('../lib/supabase');

function cookieValue(req, name) {
  const pair = (req.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : '';
}

function setSessionCookie(res, session, req) {
  const value = encodeURIComponent(JSON.stringify({ access: session.access_token, refresh: session.refresh_token }));
  const secure = process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `ps_session=${value}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=604800`);
}

function parseSession(req) {
  try { return JSON.parse(cookieValue(req, 'ps_session')); } catch (_) { return null; }
}

async function authenticateRequest(req, res) {
  const session = parseSession(req);
  if (!session?.access) return null;
  let activeAccessToken = session.access;
  let user = await supabase.getUser(session.access);
  if (!user && session.refresh) {
    const updated = await supabase.refreshSession(session.refresh);
    if (updated?.access_token) {
      setSessionCookie(res, updated, req);
      activeAccessToken = updated.access_token;
      user = await supabase.getUser(updated.access_token);
    }
  }
  if (user) user.accessToken = activeAccessToken;
  return user;
}

async function saveIfAuthenticated(user, teamKey, state) {
  if (!supabase.enabled || !user || !state) return;
  const team = DEMO_TEAMS[teamKey] || DEMO_TEAMS.meridian;
  await supabase.saveSnapshot(user.id, team, state, user.accessToken);
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

module.exports = async (req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const outDir = path.join(os.tmpdir(), 'ps-vercel-context');

  try {
    if (urlPath === '/api/config' && req.method === 'GET') {
      return sendJson(res, 200, {
        authEnabled: supabase.enabled,
        vercelMode: true,
        modelKeyConfigured: Boolean(process.env.GEMINI_API_KEY),
        model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      });
    }

    if (urlPath === '/api/model-status' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (body.offline) return sendJson(res, 400, { error: 'Turn off offline mode to test Gemini.' });
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim()
        ? body.apiKey.trim()
        : process.env.GEMINI_API_KEY || '';
      return sendJson(res, 200, await testGeminiConnection({
        apiKey,
        model: body.model || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      }));
    }

    if (urlPath === '/api/auth' && req.method === 'POST') {
      if (!supabase.enabled) return sendJson(res, 400, { error: 'Supabase authentication is not configured.' });
      const body = await readJsonBody(req);
      if (body.action === 'recover') {
        const email = String(body.email || '').trim().toLowerCase();
        if (!email) return sendJson(res, 400, { error: 'Enter your account email.' });
        const redirectTo = process.env.PUBLIC_APP_URL || 'https://programsense-ai.vercel.app';
        await supabase.recoverPassword(email, redirectTo);
        return sendJson(res, 200, { ok: true });
      }
      if (body.action === 'updatePassword') {
        const accessToken = String(body.accessToken || '');
        const refreshToken = String(body.refreshToken || '');
        const password = String(body.password || '');
        if (!accessToken || !refreshToken || password.length < 8) {
          return sendJson(res, 400, { error: 'A valid recovery session and password of at least 8 characters are required.' });
        }
        const user = await supabase.getUser(accessToken);
        if (!user) return sendJson(res, 401, { error: 'This reset link has expired. Request a new one.' });
        await supabase.updatePassword(accessToken, password);
        setSessionCookie(res, { access_token: accessToken, refresh_token: refreshToken }, req);
        return sendJson(res, 200, { ok: true });
      }
      if (body.action === 'logout') {
        const secure = process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        res.setHeader('Set-Cookie', `ps_session=; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=0`);
        return sendJson(res, 200, { ok: true });
      }
      const session = await supabase.signIn(String(body.email || '').trim().toLowerCase(), String(body.password || ''), body.action === 'signup', {
        full_name: String(body.name || '').trim(), role: String(body.role || ''), department: String(body.dept || '').trim(),
      });
      if (session.access_token) setSessionCookie(res, session, req);
      return sendJson(res, 200, { ok: true, needsEmailConfirmation: !session.access_token, user: session.user || null });
    }

    if (urlPath === '/api/auth' && req.method === 'GET') {
      if (!supabase.enabled) return sendJson(res, 200, { enabled: false, user: null });
      const user = await authenticateRequest(req, res);
      return sendJson(res, 200, { enabled: true, user: user ? { id: user.id, email: user.email, ...user.user_metadata } : null });
    }

    let authUser = null;
    if (supabase.enabled && !urlPath.startsWith('/api/auth') && urlPath !== '/api/config') {
      authUser = await authenticateRequest(req, res);
      if (!authUser) return sendJson(res, 401, { error: 'Please sign in again to continue.' });
    }

    if (req.method === 'POST' && urlPath === '/api/template-review') {
      const body = await readJsonBody(req);
      const question = String(body.question || '').trim();
      if (!body.state || !question) return sendJson(res, 400, { error: 'A project analysis and template question are required.' });
      const apiKey = body.offline ? '' : (typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : process.env.GEMINI_API_KEY || '');
      const answer = await reviewProjectTemplates({
        state: body.state,
        question,
        programCategory: String(body.programCategory || 'Unclassified'),
        apiKey,
        model: body.model || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
      });
      const item = { question, answer, createdAt: new Date().toISOString() };
      body.state.templateReviewHistory = [...(body.state.templateReviewHistory || []), item].slice(-40);
      await saveIfAuthenticated(authUser, body.state.teamKey, body.state);
      return sendJson(res, 200, { ok: true, answer, state: body.state });
    }

    if (req.method === 'GET' && urlPath === '/api/state') {
      return sendJson(res, 200, {
        hasKey: Boolean(process.env.GEMINI_API_KEY),
        defaultOffline: true,
        vercelMode: true,
        teams: Object.values(DEMO_TEAMS),
        initialDataDir: '',
        outDir: '/tmp/ps-vercel-context',
        state: supabase.enabled ? await supabase.latestSnapshot(authUser.id, authUser.accessToken) : null,
      });
    }

    if (req.method === 'GET' && urlPath === '/api/enterprise-intelligence') {
      if (!authUser) return sendJson(res, 401, { error: 'Supabase sign-in is required.' });
      return sendJson(res, 200, await supabase.portfolioSummary(authUser.id, authUser.accessToken));
    }

    if (req.method === 'GET' && urlPath === '/api/reports') {
      if (!authUser) return sendJson(res, 401, { error: 'Supabase sign-in is required.' });
      return sendJson(res, 200, { reports: await supabase.listReports(authUser.accessToken) || [] });
    }

    const shareReportMatch = urlPath.match(/^\/api\/reports\/([0-9a-f-]+)\/share$/i);
    if (req.method === 'POST' && shareReportMatch) {
      if (!authUser) return sendJson(res, 401, { error: 'Supabase sign-in is required.' });
      const body = await readJsonBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      if (!email) return sendJson(res, 400, { error: 'Recipient email is required.' });
      await supabase.shareReport(shareReportMatch[1], email, authUser.accessToken);
      return sendJson(res, 200, { ok: true, message: `Report shared with ${email}.` });
    }

    const readReportMatch = urlPath.match(/^\/api\/reports\/([0-9a-f-]+)$/i);
    if (req.method === 'GET' && readReportMatch) {
      if (!authUser) return sendJson(res, 401, { error: 'Supabase sign-in is required.' });
      const report = await supabase.readReport(readReportMatch[1], authUser.accessToken);
      if (!report) return sendJson(res, 404, { error: 'Report not found or not shared with this account.' });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'private, no-store');
      res.end(report.report_html);
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/run-stream') {
      const body = await readJsonBody(req);
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim()
        ? body.apiKey.trim()
        : (body.offline ? '' : process.env.GEMINI_API_KEY || '');
      const team = DEMO_TEAMS[body.teamId] || DEMO_TEAMS.meridian;

      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      const emit = (event) => {
        if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      emit({ type: 'start', project: team.name });
      try {
        const state = await runFullPipeline({
          cwd: ROOT_DIR,
          dataDir: team.dir,
          uploadedFiles: body.uploadedFiles || null,
          outDir,
          apiKey: body.offline ? '' : apiKey,
          model: body.model || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
          question: body.question || 'Draft the executive status report for this period.',
          onLog: (entry) => emit({ type: 'log', entry }),
        });
        state.teamKey = team.id;
        await saveIfAuthenticated(authUser, team.id, state);
        if (authUser && body.uploadedFiles) await supabase.saveSourceFiles(authUser.id, state.projectId, body.uploadedFiles, authUser.accessToken);
        emit({ type: 'complete', state });
      } catch (err) {
        emit({ type: 'error', error: err.message || 'Crew run failed.' });
      } finally {
        res.end();
      }
      return;
    }

    if (req.method === 'POST' && urlPath === '/api/run') {
      const body = await readJsonBody(req);
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim()
        ? body.apiKey.trim()
        : (body.offline ? '' : process.env.GEMINI_API_KEY || '');
      const team = DEMO_TEAMS[body.teamId] || DEMO_TEAMS.meridian;

      const state = await runFullPipeline({
        cwd: ROOT_DIR,
        dataDir: team.dir,
        uploadedFiles: body.uploadedFiles || null,
        outDir,
        apiKey: body.offline ? '' : apiKey,
        model: body.model || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
        question: body.question || 'Draft the executive status report for this period.',
      });
      state.teamKey = team.id;
      await saveIfAuthenticated(authUser, team.id, state);
      if (authUser && body.uploadedFiles) await supabase.saveSourceFiles(authUser.id, state.projectId, body.uploadedFiles, authUser.accessToken);
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && urlPath === '/api/flag') {
      const body = await readJsonBody(req);
      const state = body.state;
      if (!state) return sendJson(res, 400, { error: 'Missing state. Run the crew first.' });
      const flag = (state.reviewFlags || []).find((f) => f.id === body.id);
      if (!flag) return sendJson(res, 404, { error: 'Flag not found' });
      if (body.status) flag.status = body.status;
      if (typeof body.pmNote === 'string') flag.pmNote = body.pmNote;
      await saveIfAuthenticated(authUser, state.teamKey, state);
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && urlPath === '/api/approve') {
      const body = await readJsonBody(req);
      const state = body.state;
      if (!state) return sendJson(res, 400, { error: 'Missing state. Run the crew first.' });
      const approverName = String(body.approverName || '').trim();
      const decisionException = String(body.decisionException || '').trim();
      if (!approverName || !decisionException) {
        return sendJson(res, 400, { error: 'Both Approver Name and Decision Exception / Release Scope are required.' });
      }

      state.humanHandoff = {
        ...state.humanHandoff,
        approved: true,
        approverName,
        decisionException,
        approvedAt: new Date().toISOString(),
      };

      const specs = loadAllSpecs(ROOT_DIR);
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : (body.offline ? '' : process.env.GEMINI_API_KEY || '');
      const analyst = await runAnalyst({
        intake: state.intake,
        facts: state.facts,
        definitions: state.definitions,
        traces: state.traces,
        periodChanges: state.periodChanges,
        reviewFlags: state.reviewFlags,
        humanHandoff: state.humanHandoff,
        graph: state.graph,
        specs,
        apiKey,
        question: state.latestRun?.question || 'Draft the executive status report for this period.',
      });

      const updatedRun = {
        id: `RUN-${(state.runs || []).length + 1}`,
        ts: new Date().toISOString(),
        mode: analyst.mode,
        question: analyst.question,
        blindAnswer: analyst.blindAnswer,
        groundedAnswer: analyst.groundedAnswer,
        citations: analyst.citations,
        citationCoverage: analyst.citationCoverage,
        retrievedIds: analyst.retrievedIds,
        missingStill: analyst.missingStill,
        contextMd: analyst.contextMd,
      };
      state.runs = [...(state.runs || []), updatedRun];
      state.latestRun = updatedRun;
      state.logs = [
        ...(state.logs || []),
        { ts: new Date().toISOString(), agent: 'HUMAN', message: `Signed off by ${approverName}: "${decisionException}"` },
      ];
      await saveIfAuthenticated(authUser, state.teamKey, state);
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && urlPath === '/api/ask') {
      const body = await readJsonBody(req);
      const state = body.state;
      const question = String(body.question || '').trim();
      if (!state) return sendJson(res, 400, { error: 'Missing state. Run the crew first.' });
      if (!question) return sendJson(res, 400, { error: 'Question is required.' });

      const specs = loadAllSpecs(ROOT_DIR);
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : (body.offline ? '' : process.env.GEMINI_API_KEY || '');
      const analyst = await runAnalyst({
        intake: state.intake,
        facts: state.facts,
        definitions: state.definitions,
        traces: state.traces,
        periodChanges: state.periodChanges,
        reviewFlags: state.reviewFlags,
        humanHandoff: state.humanHandoff,
        graph: state.graph,
        specs,
        apiKey,
        question,
      });

      const run = {
        id: `RUN-${(state.runs || []).length + 1}`,
        ts: new Date().toISOString(),
        mode: analyst.mode,
        question,
        blindAnswer: analyst.blindAnswer,
        groundedAnswer: analyst.groundedAnswer,
        citations: analyst.citations,
        citationCoverage: analyst.citationCoverage,
        retrievedIds: analyst.retrievedIds,
        missingStill: analyst.missingStill,
        contextMd: analyst.contextMd,
      };
      state.runs = [...(state.runs || []), run];
      state.latestRun = run;
      await saveIfAuthenticated(authUser, state.teamKey, state);
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && urlPath === '/api/metrics') {
      const body = await readJsonBody(req);
      const state = body.state;
      if (!state) return sendJson(res, 400, { error: 'Missing state. Run the crew first.' });
      const merged = { ...state.pilotMetrics, ...body.metrics };
      merged.roi = computePilotRoi(merged);
      state.pilotMetrics = merged;
      await saveIfAuthenticated(authUser, state.teamKey, state);
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && urlPath === '/api/intelligence') {
      const body = await readJsonBody(req);
      let targetState = body.state;
      if (!targetState) {
        const team = DEMO_TEAMS[body.teamId] || DEMO_TEAMS.meridian;
        targetState = await runFullPipeline({ cwd: ROOT_DIR, dataDir: team.dir, outDir, apiKey: '' });
        targetState.teamKey = team.id;
      }
      targetState.teamKey = targetState.teamKey || body.teamId || 'meridian';
      const intelligence = generatePastDataIntelligence(targetState);
      if (authUser) {
        const history = await supabase.projectHistory(authUser.id, targetState.teamKey, authUser.accessToken);
        const periods = [...new Set(history.map((row) => row.reporting_period).filter((period) => period && period !== 'unknown'))];
        const previousPeriodSnapshot = history.find((row) => row.reporting_period !== intelligence.reportingPeriod);
        const previousSlip = previousPeriodSnapshot?.intelligence?.avgSlipDays;
        const slipTrend = Number.isFinite(previousSlip)
          ? ` Average milestone slip changed from ${previousSlip} to ${intelligence.avgSlipDays} days versus the prior saved analysis.`
          : '';
        intelligence.insights.push({
          title: 'Saved Reporting History',
          metric: `${periods.length} period${periods.length === 1 ? '' : 's'} saved`,
          tone: periods.length > 1 && Number.isFinite(previousSlip) && intelligence.avgSlipDays > previousSlip ? 'warn' : 'ok',
          detail: periods.length
            ? `Historical analysis is available for ${periods.slice(0, 6).join(', ')}.${slipTrend}`
            : 'This is the first saved analysis for this project. Future reporting periods will be compared against it.',
        });
      }
      targetState.intelligence = intelligence;
      await saveIfAuthenticated(authUser, targetState.teamKey || body.teamId, targetState);
      return sendJson(res, 200, { ok: true, intelligence, state: targetState });
    }

    if (req.method === 'POST' && urlPath === '/api/report') {
      const body = await readJsonBody(req);
      if (!body.state) return sendJson(res, 400, { error: 'Missing state.' });
      const html = buildStandaloneReportHtml(body.state);
      const report = authUser
        ? await supabase.createReportVersion(authUser.id, body.state.teamKey, body.state, html, authUser.accessToken)
        : null;
      return sendJson(res, 200, { ok: true, reportId: report?.id || null, version: report?.version || null, html });
    }

    return sendJson(res, 404, { error: `Unknown API route: ${urlPath}` });
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
};
