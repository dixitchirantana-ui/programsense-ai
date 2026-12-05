'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { runFullPipeline } = require('../lib/pipeline');
const { createCrewServer } = require('../lib/server');

async function main() {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-e2e-offline-'));
  console.log('Running offline pipeline test in', tmpOut);

  const state = await runFullPipeline({
    outDir: tmpOut,
  });

  // 1. Verify artifacts written
  const expectedFiles = [
    'facts.json',
    'definitions.json',
    'graph.json',
    'context.md',
    'runs.json',
    'report.html',
    path.join('decisions', 'W1.md'),
  ];
  for (const f of expectedFiles) {
    assert(fs.existsSync(path.join(tmpOut, f)), `Missing artifact: ${f}`);
  }

  // 2. Verify Review Flags detected
  const flagTypes = new Set(state.reviewFlags.map((r) => r.type));
  assert(flagTypes.has('CONFLICTING'), 'Expected CONFLICTING review flag');
  assert(flagTypes.has('STALE'), 'Expected STALE review flag');
  assert(flagTypes.has('MISSING'), 'Expected MISSING review flag');
  assert(flagTypes.has('WEAKLY_SUPPORTED'), 'Expected WEAKLY_SUPPORTED review flag');

  // 3. Verify Blind vs Grounded flip
  assert(/Green \/ On Track/i.test(state.latestRun.blindAnswer), 'Blind draft should assume Green/On Track');
  assert(/Overall Status: RED/i.test(state.latestRun.groundedAnswer), 'Grounded draft should report RED');
  assert(state.latestRun.citations.length >= 5, 'Grounded draft should include >= 5 citations');
  assert(state.humanHandoff.approved === false, 'Human handoff must start unapproved');

  // 4. Verify HTTP Server endpoints end-to-end
  const serverOut = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-e2e-http-'));
  const server = createCrewServer({ outDir: serverOut, defaultOffline: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const bootRes = await fetch(`${base}/api/state`).then((r) => r.json());
    assert(bootRes.teams.length === 2, 'Expected 2 demo teams');

    const runRes = await fetch(`${base}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: 'aegis', offline: true }),
    }).then((r) => r.json());
    assert(runRes.ok && runRes.state.intake.projectTitle.includes('Aegis'), 'Should run Aegis team');

    const approveRes = await fetch(`${base}/api/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        approverName: 'Priya Sharma',
        decisionException: 'Approve 90-day billing portal adapter sunset per D2.',
      }),
    }).then((r) => r.json());
    assert(approveRes.ok && approveRes.state.humanHandoff.approved === true, 'Human sign-off should succeed');
    assert(approveRes.state.latestRun.groundedAnswer.includes('Priya Sharma'), 'Grounded draft should reflect approver');

    const rptHtml = await fetch(`${base}/report`).then((r) => r.text());
    assert(rptHtml.includes('APPROVED by Priya Sharma'), 'Standalone report.html should show human approval');
  } finally {
    server.close();
  }

  console.log('PASS: test/e2e-offline.js');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
