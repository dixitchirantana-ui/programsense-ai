'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const { ROOT_DIR, loadAllSpecs } = require('./specs');
const { runFullPipeline, writeContextArtifacts, computePilotRoi } = require('./pipeline');
const { runAnalyst, testGeminiConnection, reviewProjectTemplates } = require('./analyst');
const { generatePastDataIntelligence } = require('./intelligence');

const UI_DIR = path.join(ROOT_DIR, 'ui');

const DEMO_TEAMS = {
  meridian: {
    id: 'meridian',
    name: 'Project Meridian — Enterprise ERP Cloud Migration',
    programCategory: 'Enterprise Resource Planning (ERP)',
    dir: path.join(ROOT_DIR, 'demo-data', 'meridian-erp'),
    lastUpdated: '2026-12-05',
    reportingPeriod: '2026-W49',
    rag: 'Red',
    owner: 'Priya Sharma, Program Manager',
    description: '4 workstreams (Finance, Supply Chain, IAM/SSO, Data Migration), 4 RAID items, 5 milestones, with conflicting, stale, and missing fields.',
  },
  aegis: {
    id: 'aegis',
    name: 'Project Aegis — Enterprise Identity & SSO Modernization',
    programCategory: 'Identity & Access Management (IAM)',
    dir: path.join(ROOT_DIR, 'demo-data', 'aegis-iam'),
    lastUpdated: '2026-12-04',
    reportingPeriod: '2026-W49',
    rag: 'Amber',
    owner: 'M. Kapoor, IAM Program Lead',
    description: '3 workstreams, 2 RAID items, 2 milestones, covering legacy billing portal SAML adapter & hardware MFA rollout.',
  },
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveStatic(res, filePath, contentType) {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': contentType });
  fs.createReadStream(filePath).pipe(res);
}

function createCrewServer({
  cwd = process.cwd(),
  outDir = path.join(process.cwd(), 'context'),
  initialDataDir = '',
  defaultOffline = false,
  geminiBaseUrl = '',
} = {}) {
  let sessionApiKey = process.env.GEMINI_API_KEY || '';
  let sessionModel = process.env.GEMINI_MODEL || 'gemini-2.5-flash-lite';
  let currentState = null;

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    try {
      if (req.method === 'GET' && urlPath === '/') {
        return serveStatic(res, path.join(UI_DIR, 'index.html'), 'text/html; charset=utf-8');
      }
      if (req.method === 'GET' && urlPath === '/styles.css') {
        return serveStatic(res, path.join(UI_DIR, 'styles.css'), 'text/css; charset=utf-8');
      }
      if (req.method === 'GET' && urlPath === '/app.js') {
        return serveStatic(res, path.join(UI_DIR, 'app.js'), 'application/javascript; charset=utf-8');
      }
      if (req.method === 'GET' && urlPath === '/api/config') {
        return sendJson(res, 200, {
          authEnabled: false,
          vercelMode: false,
          modelKeyConfigured: Boolean(sessionApiKey),
          model: sessionModel,
        });
      }
      if (req.method === 'GET' && urlPath === '/report') {
        const rptPath = path.join(outDir, 'report.html');
        return serveStatic(res, rptPath, 'text/html; charset=utf-8');
      }

      if (req.method === 'GET' && urlPath === '/api/state') {
        return sendJson(res, 200, {
          hasKey: Boolean(sessionApiKey),
          defaultOffline,
          teams: Object.values(DEMO_TEAMS),
          initialDataDir,
          outDir,
          state: currentState,
        });
      }

      if (req.method === 'POST' && urlPath === '/api/model-status') {
        const body = await readBody(req);
        if (body.offline) return sendJson(res, 400, { error: 'Turn off offline mode to test Gemini.' });
        const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : sessionApiKey;
        const result = await testGeminiConnection({ apiKey, model: body.model || sessionModel, geminiBaseUrl });
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && urlPath === '/api/template-review') {
        const body = await readBody(req);
        if (!body.state || !String(body.question || '').trim()) {
          return sendJson(res, 400, { error: 'A project analysis and template question are required.' });
        }
        const apiKey = body.offline ? '' : (typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : sessionApiKey);
        const answer = await reviewProjectTemplates({
          state: body.state,
          question: String(body.question).trim(),
          programCategory: String(body.programCategory || 'Unclassified'),
          apiKey,
          model: body.model || sessionModel,
          geminiBaseUrl,
        });
        const item = { question: String(body.question).trim(), answer, createdAt: new Date().toISOString() };
        body.state.templateReviewHistory = [...(body.state.templateReviewHistory || []), item].slice(-40);
        currentState = body.state;
        writeContextArtifacts(outDir, currentState);
        return sendJson(res, 200, { ok: true, answer, state: currentState });
      }

      if (req.method === 'POST' && urlPath === '/api/run') {
        const body = await readBody(req);
        if (typeof body.apiKey === 'string' && body.apiKey.trim()) {
          sessionApiKey = body.apiKey.trim();
        }
        if (body.model) sessionModel = body.model;

        const team = DEMO_TEAMS[body.teamId];
        const dataDir = body.dataDir || (team ? team.dir : initialDataDir || DEMO_TEAMS.meridian.dir);

        currentState = await runFullPipeline({
          cwd,
          dataDir,
          uploadedFiles: body.uploadedFiles || null,
          outDir,
          apiKey: body.offline ? '' : sessionApiKey,
          model: sessionModel,
          geminiBaseUrl,
          question: body.question || 'Draft the executive status report for this period.',
        });

        return sendJson(res, 200, { ok: true, state: currentState });
      }

      if (req.method === 'POST' && urlPath === '/api/flag') {
        if (!currentState) return sendJson(res, 400, { error: 'Run the crew first.' });
        const body = await readBody(req);
        const flag = currentState.reviewFlags.find((f) => f.id === body.id);
        if (!flag) return sendJson(res, 404, { error: 'Flag not found' });
        if (body.status) flag.status = body.status;
        if (typeof body.pmNote === 'string') flag.pmNote = body.pmNote;
        writeContextArtifacts(outDir, currentState);
        return sendJson(res, 200, { ok: true, state: currentState });
      }

      if (req.method === 'POST' && urlPath === '/api/approve') {
        if (!currentState) return sendJson(res, 400, { error: 'Run the crew first.' });
        const body = await readBody(req);
        const approverName = String(body.approverName || '').trim();
        const decisionException = String(body.decisionException || '').trim();
        if (!approverName || !decisionException) {
          return sendJson(res, 400, { error: 'Both Approver Name and Decision Exception / Release Scope are required for human sign-off.' });
        }

        currentState.humanHandoff = {
          ...currentState.humanHandoff,
          approved: true,
          approverName,
          decisionException,
          approvedAt: new Date().toISOString(),
        };

        // Re-run Analyst so grounded draft reflects the signed human authority
        const specs = loadAllSpecs(cwd);
        const analyst = await runAnalyst({
          intake: currentState.intake,
          facts: currentState.facts,
          definitions: currentState.definitions,
          traces: currentState.traces,
          periodChanges: currentState.periodChanges,
          reviewFlags: currentState.reviewFlags,
          humanHandoff: currentState.humanHandoff,
          graph: currentState.graph,
          specs,
          apiKey: body.offline ? '' : (typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : sessionApiKey),
          model: sessionModel,
          geminiBaseUrl,
          question: currentState.latestRun?.question || 'Draft the executive status report for this period.',
        });

        const updatedRun = {
          id: `RUN-${currentState.runs.length + 1}`,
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
        currentState.runs.push(updatedRun);
        currentState.latestRun = updatedRun;
        currentState.logs.push({
          ts: new Date().toISOString(),
          agent: 'HUMAN',
          message: `Signed off by ${approverName}: "${decisionException}"`,
        });

        writeContextArtifacts(outDir, currentState);
        return sendJson(res, 200, { ok: true, state: currentState });
      }

      if (req.method === 'POST' && urlPath === '/api/ask') {
        if (!currentState) return sendJson(res, 400, { error: 'Run the crew first.' });
        const body = await readBody(req);
        const question = String(body.question || '').trim();
        if (!question) return sendJson(res, 400, { error: 'Question is required.' });

        const specs = loadAllSpecs(cwd);
        const analyst = await runAnalyst({
          intake: currentState.intake,
          facts: currentState.facts,
          definitions: currentState.definitions,
          traces: currentState.traces,
          periodChanges: currentState.periodChanges,
          reviewFlags: currentState.reviewFlags,
          humanHandoff: currentState.humanHandoff,
          graph: currentState.graph,
          specs,
          apiKey: body.offline ? '' : (typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : sessionApiKey),
          model: sessionModel,
          geminiBaseUrl,
          question,
        });

        const run = {
          id: `RUN-${currentState.runs.length + 1}`,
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
        currentState.runs.push(run);
        currentState.latestRun = run;
        writeContextArtifacts(outDir, currentState);
        return sendJson(res, 200, { ok: true, state: currentState });
      }

      if (req.method === 'POST' && urlPath === '/api/metrics') {
        if (!currentState) return sendJson(res, 400, { error: 'Run the crew first.' });
        const body = await readBody(req);
        const merged = { ...currentState.pilotMetrics, ...body };
        merged.roi = computePilotRoi(merged);
        currentState.pilotMetrics = merged;
        writeContextArtifacts(outDir, currentState);
        return sendJson(res, 200, { ok: true, state: currentState });
      }

      if (req.method === 'POST' && urlPath === '/api/intelligence') {
        const body = await readBody(req);
        let targetState = body.state || currentState;
        if (!targetState || (body.teamId && !targetState.intake?.projectTitle?.toLowerCase().includes(body.teamId))) {
          const team = DEMO_TEAMS[body.teamId] || DEMO_TEAMS.meridian;
          targetState = await runFullPipeline({ cwd, dataDir: team.dir, outDir, apiKey: '' });
          currentState = targetState;
        }
        const intelligence = generatePastDataIntelligence(targetState);
        targetState.intelligence = intelligence;
        return sendJson(res, 200, { ok: true, intelligence, state: targetState });
      }

      if (req.method === 'POST' && urlPath === '/api/close') {
        sendJson(res, 200, { ok: true });
        setTimeout(() => server.close(() => process.exit(0)), 150);
        return;
      }

      res.writeHead(404);
      res.end('Not found');
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
  });

  return server;
}

module.exports = {
  createCrewServer,
  DEMO_TEAMS,
};
