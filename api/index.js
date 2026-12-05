'use strict';

const os = require('os');
const path = require('path');

const { ROOT_DIR, loadAllSpecs } = require('../lib/specs');
const { runFullPipeline, computePilotRoi } = require('../lib/pipeline');
const { runAnalyst } = require('../lib/analyst');
const { buildStandaloneReportHtml } = require('../lib/report');
const { DEMO_TEAMS } = require('../lib/server');
const { generatePastDataIntelligence } = require('../lib/intelligence');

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
    if (req.method === 'GET' && urlPath === '/api/state') {
      return sendJson(res, 200, {
        hasKey: Boolean(process.env.GEMINI_API_KEY),
        defaultOffline: true,
        vercelMode: true,
        teams: Object.values(DEMO_TEAMS),
        initialDataDir: '',
        outDir: '/tmp/ps-vercel-context',
        state: null,
      });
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
        model: body.model || process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite',
        question: body.question || 'Draft the executive status report for this period.',
      });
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
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : '';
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
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && urlPath === '/api/ask') {
      const body = await readJsonBody(req);
      const state = body.state;
      const question = String(body.question || '').trim();
      if (!state) return sendJson(res, 400, { error: 'Missing state. Run the crew first.' });
      if (!question) return sendJson(res, 400, { error: 'Question is required.' });

      const specs = loadAllSpecs(ROOT_DIR);
      const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : '';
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
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && urlPath === '/api/metrics') {
      const body = await readJsonBody(req);
      const state = body.state;
      if (!state) return sendJson(res, 400, { error: 'Missing state. Run the crew first.' });
      const merged = { ...state.pilotMetrics, ...body.metrics };
      merged.roi = computePilotRoi(merged);
      state.pilotMetrics = merged;
      return sendJson(res, 200, { ok: true, state });
    }

    if (req.method === 'POST' && urlPath === '/api/intelligence') {
      const body = await readJsonBody(req);
      let targetState = body.state;
      if (!targetState) {
        const team = DEMO_TEAMS[body.teamId] || DEMO_TEAMS.meridian;
        targetState = await runFullPipeline({ cwd: ROOT_DIR, dataDir: team.dir, outDir, apiKey: '' });
      }
      const intelligence = generatePastDataIntelligence(targetState);
      targetState.intelligence = intelligence;
      return sendJson(res, 200, { ok: true, intelligence, state: targetState });
    }

    if (req.method === 'POST' && urlPath === '/api/report') {
      const body = await readJsonBody(req);
      if (!body.state) return sendJson(res, 400, { error: 'Missing state.' });
      const html = buildStandaloneReportHtml(body.state);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(html);
      return;
    }

    return sendJson(res, 404, { error: `Unknown API route: ${urlPath}` });
  } catch (err) {
    return sendJson(res, 500, { error: err.message });
  }
};
