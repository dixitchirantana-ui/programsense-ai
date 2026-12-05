'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const vercelHandler = require('../api/index');

async function main() {
  // 1. UI & Phase-Gating Static Regression Checks
  const indexHtml = fs.readFileSync(path.join(ROOT, 'ui', 'index.html'), 'utf8');
  const stylesCss = fs.readFileSync(path.join(ROOT, 'ui', 'styles.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'ui', 'app.js'), 'utf8');

  assert(indexHtml.includes('App Developed by Chirantana Dixit'), 'Missing Chirantana Dixit attribution');
  assert(indexHtml.includes('id="stepbar"') && indexHtml.includes('class="stepbar hidden"'), 'Stepbar must be hidden before login');
  assert(indexHtml.includes('data-step="crew" disabled'), 'Step 2 must be disabled initially');
  assert(indexHtml.includes('data-step="review" disabled'), 'Step 3 must be disabled initially');
  assert(indexHtml.includes('data-step="compare" disabled'), 'Step 4 must be disabled initially');
  assert(indexHtml.includes('data-step="pilot" disabled'), 'Step 5 must be disabled initially');
  assert(indexHtml.includes('id="btnSettingsGear"') && indexHtml.includes('id="darkModeToggle"') && indexHtml.includes('id="btnSettingsLogout"'), 'Missing Settings gear controls');
  assert(indexHtml.includes('id="visualDashboard"') && indexHtml.includes('id="homeNameFilter"') && indexHtml.includes('id="homeDateFilter"'), 'Missing Visual Dashboard or Home filters');
  assert(stylesCss.includes('body.dark .home-hero') && stylesCss.includes('body.dark .pill.ok') && stylesCss.includes('body.dark .missing-box'), 'Missing dark mode contrast overrides');
  assert(indexHtml.includes('id="btnGenIntel"') && indexHtml.includes('id="intelOutput"'), 'Missing Past-Data Intelligence UI');
  assert(appJs.includes('function isStepUnlocked(step)') && appJs.includes('function renderVisualDashboard()'), 'Missing phase gating or visual dashboard JS');

  // 2. Vercel Serverless Handler Full End-to-End Regression
  const server = http.createServer((req, res) => vercelHandler(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  try {
    const boot = await fetch(`${base}/api/state`).then((r) => r.json());
    assert(boot.vercelMode === true, 'Expected vercelMode: true');
    assert(boot.teams.length >= 2 && boot.teams[0].lastUpdated, 'Teams must include lastUpdated for date filter');

    const runRes = await fetch(`${base}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: 'meridian', offline: true }),
    }).then((r) => r.json());
    assert(runRes.ok && runRes.state.facts.length >= 10, 'Run should harvest >= 10 facts');
    assert(runRes.state.humanHandoff.approved === false, 'Report must start unapproved');

    const intelRes = await fetch(`${base}/api/intelligence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: 'meridian', state: runRes.state }),
    }).then((r) => r.json());
    assert(intelRes.ok && intelRes.intelligence.insights.length === 3 && intelRes.intelligence.avgSlipDays > 0, 'Past-Data Intelligence should compute slip velocity & insights');

    const flagId = runRes.state.reviewFlags[0].id;
    const flagRes = await fetch(`${base}/api/flag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: flagId, status: 'Resolved', state: runRes.state }),
    }).then((r) => r.json());
    assert(flagRes.ok && flagRes.state.reviewFlags[0].status === 'Resolved', 'Flag update should persist in stateless mode');

    // Approve without name should fail 400
    const badApprove = await fetch(`${base}/api/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approverName: '', decisionException: 'test', state: flagRes.state }),
    });
    assert(badApprove.status === 400, 'Approve without Approver Name must return 400');

    const approveRes = await fetch(`${base}/api/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        approverName: 'Chirantana Dixit, Program Manager',
        decisionException: 'Scoped Finance UAT entry approved; Payroll gated on ISS-104.',
        state: flagRes.state,
      }),
    }).then((r) => r.json());
    assert(approveRes.ok && approveRes.state.humanHandoff.approved === true, 'Valid human sign-off should succeed');

    const askRes = await fetch(`${base}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What slipped since last period?', state: approveRes.state }),
    }).then((r) => r.json());
    assert(askRes.ok && askRes.state.runs.length >= 3, 'Follow-up ask should append run');

    const metricsRes = await fetch(`${base}/api/metrics`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ metrics: { manualMinutes: 120, aiDraftMinutes: 10, correctionMinutes: 10, loadedHourlyRate: 100, reportsPerYear: 50, modelCostYear: 200, setupCost: 0 }, state: askRes.state }),
    }).then((r) => r.json());
    assert(metricsRes.ok && metricsRes.state.pilotMetrics.roi.netAnnualBenefit > 0, 'ROI calculation should succeed');

    const rptHtml = await fetch(`${base}/api/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: metricsRes.state }),
    }).then((r) => r.text());
    assert(rptHtml.includes('APPROVED by Chirantana Dixit, Program Manager'), 'Standalone report should reflect human approval');
  } finally {
    server.close();
  }

  console.log('PASS: test/e2e-regression.js');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
