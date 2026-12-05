'use strict';

const fs = require('fs');
const path = require('path');

const { loadAllSpecs } = require('./specs');
const { runIntake } = require('./intake');
const { runHarvester } = require('./harvester');
const { runLibrarian } = require('./librarian');
const { runCurator } = require('./curator');
const { runAnalyst } = require('./analyst');
const { buildStandaloneReportHtml } = require('./report');

function computePilotRoi(metrics) {
  const manualHours = (Number(metrics.manualMinutes) || 0) / 60;
  const aiTotalHours = ((Number(metrics.aiDraftMinutes) || 0) + (Number(metrics.correctionMinutes) || 0)) / 60;
  const hoursSavedPerReport = Math.max(0, Number((manualHours - aiTotalHours).toFixed(2)));
  const grossAnnual = hoursSavedPerReport * (Number(metrics.loadedHourlyRate) || 0) * (Number(metrics.reportsPerYear) || 0);
  const annualCosts =
    (Number(metrics.modelCostYear) || 0) +
    (Number(metrics.platformCostYear) || 0) +
    (Number(metrics.setupCost) || 0) +
    (Number(metrics.reviewCostYear) || 0);
  const netAnnualBenefit = Math.round(grossAnnual - annualCosts);
  return {
    hoursSavedPerReport,
    grossAnnual: Math.round(grossAnnual),
    annualCosts: Math.round(annualCosts),
    netAnnualBenefit,
  };
}

function writeContextArtifacts(outDir, state) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(path.join(outDir, 'decisions'), { recursive: true });

  fs.writeFileSync(path.join(outDir, 'facts.json'), JSON.stringify(state.facts, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'definitions.json'), JSON.stringify(state.definitions, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'graph.json'), JSON.stringify(state.graph, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'context.md'), state.latestRun?.contextMd || '', 'utf8');
  fs.writeFileSync(path.join(outDir, 'runs.json'), JSON.stringify(state.runs, null, 2), 'utf8');

  const w1Content = [
    `# Decision Traces & Human Sign-Off — ${state.intake.projectTitle}`,
    `Reporting Period: ${state.intake.reportingPeriod}`,
    '',
    ...state.traces.map((t) => `## [${t.id}] ${t.title}\n${t.text}\n`),
    '## Human Authority Sign-Off',
    `- Approved: ${state.humanHandoff.approved}`,
    `- Approver Name: ${state.humanHandoff.approverName || 'PENDING'}`,
    `- Decision Exception / Release Scope: ${state.humanHandoff.decisionException || 'PENDING'}`,
    `- Approved At: ${state.humanHandoff.approvedAt || 'N/A'}`,
  ].join('\n');

  fs.writeFileSync(path.join(outDir, 'decisions', 'W1.md'), w1Content, 'utf8');
  fs.writeFileSync(path.join(outDir, 'report.html'), buildStandaloneReportHtml(state), 'utf8');
}

async function runFullPipeline({
  cwd = process.cwd(),
  dataDir = '',
  uploadedFiles = null,
  outDir = path.join(process.cwd(), 'context'),
  apiKey = '',
  model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  geminiBaseUrl = '',
  question = 'Draft the executive status report for this period.',
  onLog = () => {},
} = {}) {
  const logs = [];
  const log = (agent, message) => {
    const entry = { ts: new Date().toISOString(), agent, message };
    logs.push(entry);
    onLog(entry);
  };

  const specs = loadAllSpecs(cwd);
  if (specs.overrides.length > 0) {
    log('SPECS', `Using ejected/local spec overrides: ${specs.overrides.join(', ')}`);
  }

  const intake = runIntake({ dataDir, uploadedFiles, log });
  const facts = runHarvester({ intake, log });
  const librarian = runLibrarian({ intake, facts, specs, log });
  const curator = runCurator({ intake, facts, log });

  const analyst = await runAnalyst({
    intake,
    facts,
    definitions: librarian.definitions,
    traces: curator.traces,
    periodChanges: librarian.periodChanges,
    reviewFlags: curator.reviewFlags,
    humanHandoff: curator.humanHandoff,
    graph: librarian.graph,
    specs,
    apiKey,
    model,
    geminiBaseUrl,
    question,
    log,
  });

  const pilotMetrics = {
    manualMinutes: 90,
    aiDraftMinutes: 10,
    correctionMinutes: 15,
    loadedHourlyRate: 95,
    reportsPerYear: 50,
    modelCostYear: 120,
    platformCostYear: 0,
    setupCost: 500,
    reviewCostYear: 0,
    accuracyRating: 5,
    usefulnessRating: 5,
  };
  pilotMetrics.roi = computePilotRoi(pilotMetrics);

  const latestRun = {
    id: `RUN-1`,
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

  const state = {
    outDir,
    specsOverrides: specs.overrides,
    intake: {
      sourceLabel: intake.sourceLabel,
      projectTitle: intake.projectTitle,
      reportingPeriod: intake.reportingPeriod,
      priorPeriod: intake.priorPeriod,
      reportDate: intake.reportDate,
      manifest: intake.manifest,
      fallbacks: intake.fallbacks,
    },
    facts,
    definitions: librarian.definitions,
    traces: curator.traces,
    periodChanges: librarian.periodChanges,
    reviewFlags: curator.reviewFlags,
    draftRaid: curator.draftRaid,
    humanHandoff: curator.humanHandoff,
    graph: analyst.fullGraph,
    runs: [latestRun],
    latestRun,
    pilotMetrics,
    logs,
  };

  writeContextArtifacts(outDir, state);
  return state;
}

module.exports = {
  runFullPipeline,
  writeContextArtifacts,
  computePilotRoi,
};
