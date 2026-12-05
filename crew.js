#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const { ejectSpecs } = require('./lib/specs');
const { runFullPipeline } = require('./lib/pipeline');
const { createCrewServer } = require('./lib/server');

function loadDotEnv(cwd) {
  const envPath = path.join(cwd, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function parseArgs(argv) {
  const opts = {
    offline: false,
    dataDir: '',
    outDir: path.join(process.cwd(), 'context'),
    noOpen: false,
    eject: false,
    cliOnly: false,
    port: Number(process.env.CREW_PORT || 4747),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--offline') opts.offline = true;
    else if (a === '--no-open') opts.noOpen = true;
    else if (a === '--eject') opts.eject = true;
    else if (a === '--cli') opts.cliOnly = true;
    else if (a === '--data' && argv[i + 1]) opts.dataDir = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (a === '--port' && argv[i + 1]) opts.port = Number(argv[++i]);
  }
  return opts;
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
  } catch (_) {
    // Ignore if headless
  }
}

async function main() {
  loadDotEnv(process.cwd());
  const opts = parseArgs(process.argv.slice(2));

  if (opts.eject) {
    const written = ejectSpecs(process.cwd());
    console.log('Ejected spec files:');
    for (const f of written) console.log(`  - ${f}`);
    return;
  }

  if (opts.cliOnly) {
    const state = await runFullPipeline({
      cwd: process.cwd(),
      dataDir: opts.dataDir,
      outDir: opts.outDir,
      apiKey: opts.offline ? '' : process.env.GEMINI_API_KEY || '',
      onLog: (entry) => console.log(`[${entry.agent}] ${entry.message}`),
    });
    console.log(`\nWrote context artifacts to: ${state.outDir}`);
    console.log(`Citations: ${state.latestRun.citations.join(', ')} (${state.latestRun.citationCoverage}% fact coverage)`);
    return;
  }

  const server = createCrewServer({
    cwd: process.cwd(),
    outDir: opts.outDir,
    initialDataDir: opts.dataDir,
    defaultOffline: opts.offline,
  });

  server.listen(opts.port, '127.0.0.1', () => {
    const addr = server.address();
    const url = `http://127.0.0.1:${addr.port}`;
    console.log(`ProgramSense AI Crew running at ${url}`);
    console.log(`Context output directory: ${opts.outDir}`);
    if (!opts.noOpen) openBrowser(url);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
