'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { ejectSpecs } = require('../lib/specs');
const { runFullPipeline } = require('../lib/pipeline');

async function main() {
  const capturedPrompts = [];
  const fakeGemini = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const prompt = body.contents?.[0]?.parts?.[0]?.text || '';
      capturedPrompts.push(prompt);
      const isGrounded = prompt.includes('CONTEXT PACK');
      const reply = isGrounded
        ? '### 1. Executive Summary & Overall RAG\n**Overall Status: RED** [D1] due to Okta SAML blocker [F7] and UAT gate slip [F10].'
        : '### 1. Executive Summary & Overall RAG\n**Overall Status: Green** — All tracks look healthy.';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: reply }] } }],
        })
      );
    });
  });

  await new Promise((resolve) => fakeGemini.listen(0, '127.0.0.1', resolve));
  const port = fakeGemini.address().port;
  const fakeBaseUrl = `http://127.0.0.1:${port}`;

  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-e2e-model-'));
  const tmpOut = path.join(tmpWork, 'context');

  try {
    // Eject specs and customize Analyst + Librarian
    ejectSpecs(tmpWork);
    const analystPath = path.join(tmpWork, 'agents', '5-analyst.md');
    let analystMd = fs.readFileSync(analystPath, 'utf8');
    analystMd = analystMd.replace(
      '## Prompt: Grounded',
      '## Prompt: Grounded\nCUSTOM_SPEC_MARKER: Always highlight critical-path gates.'
    );
    fs.writeFileSync(analystPath, analystMd, 'utf8');

    const state = await runFullPipeline({
      cwd: tmpWork,
      outDir: tmpOut,
      apiKey: 'fake-test-key',
      geminiBaseUrl: fakeBaseUrl,
    });

    assert(state.specsOverrides.includes(path.join('agents', '5-analyst.md')), 'Should detect ejected spec override');
    assert(capturedPrompts.length === 2, 'Should make 2 model calls (Blind + Grounded)');
    assert(capturedPrompts[1].includes('CUSTOM_SPEC_MARKER'), 'Edited spec prompt should reach the model');
    assert(state.latestRun.mode === 'gemini', 'Run mode should be gemini');
    assert(state.latestRun.citations.includes('D1') && state.latestRun.citations.includes('F7'), 'Should parse citations from model output');
  } finally {
    fakeGemini.close();
  }

  console.log('PASS: test/e2e-model.js');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
