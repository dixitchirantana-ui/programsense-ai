'use strict';

const { buildBm25Index, buildEntityGraph } = require('./librarian');

function buildContextMarkdown({ intake, facts, definitions, traces, periodChanges, reviewFlags, humanHandoff }) {
  const lines = [];
  lines.push(`# Context Pack — ${intake.projectTitle}`);
  lines.push(`Reporting Period: ${intake.reportingPeriod} (Prior: ${intake.priorPeriod}) | Report Date: ${intake.reportDate}`);
  lines.push('');

  lines.push('## 1. DEFINITIONS (Charter & Governance)');
  for (const d of definitions) {
    lines.push(`- [${d.id}] **${d.title}** (${d.origin.file}): ${d.text.replace(/\n+/g, ' ')}`);
  }
  lines.push('');

  lines.push('## 2. DECISION TRACES & HUMAN SIGN-OFF');
  for (const w of traces) {
    lines.push(`- [${w.id}] **${w.title}** (${w.origin.file}): ${w.text.replace(/\n+/g, ' ')}`);
  }
  lines.push(
    `- [HUMAN-SIGNOFF] Status: ${humanHandoff.approved ? 'APPROVED' : 'PENDING PM APPROVAL'} | Approver: ${
      humanHandoff.approverName || 'UNASSIGNED'
    } | Decision Exception: ${humanHandoff.decisionException || 'None signed yet'}`
  );
  lines.push('');

  lines.push('## 3. FACTS (Workstreams, RAID, Milestones)');
  for (const f of facts) {
    lines.push(`- [${f.id}] (${f.origin.system} / ${f.origin.record} / ${f.origin.file}) ${f.text}`);
  }
  lines.push('');

  lines.push('## 4. PERIOD-OVER-PERIOD CHANGES');
  if (periodChanges.length === 0) {
    lines.push('- No period-over-period changes detected.');
  } else {
    for (const c of periodChanges) {
      lines.push(`- [${c.factId}] ${c.category} — ${c.title}: ${c.prior} -> ${c.current} (${c.direction})`);
    }
  }
  lines.push('');

  lines.push('## 5. REVIEW FLAGS');
  if (reviewFlags.length === 0) {
    lines.push('- No review flags.');
  } else {
    for (const rf of reviewFlags) {
      lines.push(`- [${rf.id} / ${rf.type} / ${rf.status}] (${rf.factId}) ${rf.message} | Action: ${rf.suggestedAction}`);
    }
  }

  return lines.join('\n');
}

function retrieveTopContext({ query, facts, definitions, traces, graph, topK = 8 }) {
  const allDocs = [...facts, ...definitions, ...traces];
  const bm25 = buildBm25Index(allDocs);
  const scores = bm25.score(query);

  const ranked = allDocs
    .map((d) => ({ doc: d, score: scores[d.id] || 0 }))
    .sort((a, b) => b.score - a.score);

  const selectedIds = new Set(ranked.slice(0, topK).map((r) => r.doc.id));

  // 1-hop expansion along entity graph
  for (const edge of graph.edges) {
    if (selectedIds.has(edge.source)) selectedIds.add(edge.target);
    if (selectedIds.has(edge.target)) selectedIds.add(edge.source);
  }

  const retrieved = allDocs.filter((d) => selectedIds.has(d.id));
  return { retrieved, scores };
}

function extractCitations(text) {
  const matches = text.match(/\[(F\d+|D\d+|W\d+)\]/g) || [];
  return [...new Set(matches.map((m) => m.slice(1, -1)))];
}

function generateOfflineBlindDraft({ intake }) {
  return [
    `### 1. Executive Summary & Overall RAG`,
    `**Overall Status: Green / On Track.** ${intake.projectTitle} continues to progress steadily toward its upcoming milestones. Workstream leads report strong momentum across core delivery tracks, with routine risks being actively managed by the project team.`,
    ``,
    `### 2. Progress Since Last Period`,
    `- Completed scheduled design and build activities across primary workstreams.`,
    `- Prepared test environments and stakeholder communications for the upcoming UAT phase.`,
    ``,
    `### 3. Milestones & Schedule Changes`,
    `- All major milestones remain aligned with the baseline schedule. Minor coordination items are being tracked in weekly standups.`,
    ``,
    `### 4. Key Risks & Issues (RAID)`,
    `- Standard integration and vendor coordination risks are monitored; no critical blockers are flagged for executive escalation.`,
    ``,
    `### 5. Dependencies`,
    `- Cross-team dependencies with IT security and external vendors are progressing normally.`,
    ``,
    `### 6. Decisions Needed & Human Sign-Off`,
    `- No urgent executive decisions required this period.`,
    ``,
    `### 7. Next Steps (Next 14 Days)`,
    `- Continue test execution, finalize cutover checklists, and prepare the next status update.`,
  ].join('\n');
}

function generateOfflineGroundedDraft({ intake, facts, definitions, traces, periodChanges, reviewFlags, humanHandoff }) {
  const wsFacts = facts.filter((f) => f.type === 'workstream');
  const raidFacts = facts.filter((f) => f.type === 'raid');
  const msFacts = facts.filter((f) => f.type === 'milestone');

  const hasRed =
    wsFacts.some((f) => f.status.toLowerCase() === 'red') ||
    msFacts.some((f) => f.status.toLowerCase() === 'red') ||
    raidFacts.some((f) => String(f.severity).toLowerCase() === 'critical' && f.status.toLowerCase() === 'open');

  const hasAmber =
    wsFacts.some((f) => f.status.toLowerCase() === 'amber') ||
    msFacts.some((f) => f.status.toLowerCase() === 'amber');

  const overallRag = hasRed ? 'RED' : hasAmber ? 'AMBER' : 'GREEN';
  const ragDef = definitions[0] ? `[${definitions[0].id}]` : '';
  const openFlags = reviewFlags.filter((r) => r.status === 'Open');

  const lines = [];
  lines.push(`### 1. Executive Summary & Overall RAG`);
  lines.push(
    `**Overall Status: ${overallRag}** ${ragDef} for **${intake.projectTitle}** (${intake.reportingPeriod}). While ${
      wsFacts.filter((w) => w.status === 'Green').map((w) => `${w.workstream} [${w.id}]`).join(', ') || 'core tracks'
    } report Green, critical-path blockers and schedule slips require immediate PM and Steering Committee attention.`
  );
  lines.push('');

  lines.push(`### 2. Progress & Period-Over-Period Changes`);
  for (const w of wsFacts) {
    lines.push(`- **${w.workstream}** (${w.status}${w.priorStatus ? `, prior: ${w.priorStatus}` : ''}) [${w.id}]: ${w.text.split('Summary: ')[1] || w.title}`);
  }
  if (periodChanges.length > 0) {
    lines.push(`- **Period Deltas (${intake.priorPeriod} -> ${intake.reportingPeriod})**: ${periodChanges.map((c) => `${c.recordId} (${c.prior} -> ${c.current}) [${c.factId}]`).join('; ')}.`);
  }
  lines.push('');

  lines.push(`### 3. Milestones & Schedule Changes`);
  for (const m of msFacts) {
    const moved = m.priorForecastDate && m.forecastDate && m.priorForecastDate !== m.forecastDate ? ` *(slipped from ${m.priorForecastDate})*` : '';
    lines.push(`- **${m.recordId} — ${m.title.replace(`${m.recordId} `, '')}**: Baseline ${m.baselineDate || 'TBD'}, Forecast **${m.forecastDate || 'TBD'}** (${m.status})${moved} [${m.id}]`);
  }
  lines.push('');

  lines.push(`### 4. Key Risks & Issues (RAID)`);
  for (const r of raidFacts) {
    lines.push(`- **${r.recordId} (${r.kind} / ${r.severity})** [${r.id}]: ${r.title}. Owner: ${r.owner || '**MISSING**'}, Target: ${r.targetDate || '**MISSING**'}.`);
  }
  lines.push('');

  lines.push(`### 5. Dependencies & Review Flags (${openFlags.length} Open)`);
  if (reviewFlags.length === 0) {
    lines.push(`- No unresolved review flags.`);
  } else {
    for (const rf of reviewFlags) {
      lines.push(`- **${rf.type} (${rf.status})** [${rf.factId}]: ${rf.message}`);
    }
  }
  lines.push('');

  lines.push(`### 6. Decisions Needed & Human Sign-Off`);
  for (const w of traces) {
    lines.push(`- **[${w.id}] ${w.title}**: ${w.text.replace(/\n+/g, ' ')}`);
  }
  lines.push(
    `- **PM Sign-Off**: ${
      humanHandoff.approved
        ? `APPROVED by **${humanHandoff.approverName}** — Directive: *${humanHandoff.decisionException}*`
        : `PENDING HUMAN APPROVAL — Exception scope and Approver Name must be signed by the PM before distribution.`
    }`
  );
  lines.push('');

  lines.push(`### 7. Next Steps (Next 14 Days)`);
  lines.push(`- Resolve open Review Flags (${openFlags.map((f) => f.id).join(', ') || 'none'}) and close Critical/High blockers cited above.`);
  lines.push(`- Re-verify stale records (>14d) per governance policy ${definitions.find((d) => d.id === 'D4') ? '[D4]' : ''}.`);

  return lines.join('\n');
}

async function callGemini({ apiKey, model, prompt, baseUrl, maxOutputTokens, thinkingLevel }) {
  const endpoint = baseUrl
    ? `${baseUrl.replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(model)}:generateContent`
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        ...(maxOutputTokens ? { maxOutputTokens } : {}),
        ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  const candidate = data?.candidates?.[0];
  const text = candidate?.content?.parts?.map((part) => typeof part?.text === 'string' ? part.text : '').join('').trim() || '';
  if (!text) {
    const reason = candidate?.finishReason || data?.promptFeedback?.blockReason;
    throw new Error(reason
      ? `Gemini returned no text (finish reason: ${reason}). Its output limit may have been used for reasoning or the prompt was blocked.`
      : 'Gemini returned no text. Check the model and prompt, then try again.');
  }
  return text;
}

async function testGeminiConnection({ apiKey, model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite', geminiBaseUrl = '' }) {
  if (!apiKey) throw new Error('No Gemini API key is configured. Add a key or choose offline mode.');
  await callGemini({
    apiKey,
    model,
    baseUrl: geminiBaseUrl,
    prompt: 'Connection check. Reply only with OK.',
    maxOutputTokens: 64,
    thinkingLevel: 'MINIMAL',
  });
  return { connected: true, model };
}

async function reviewProjectTemplates({ state, question, programCategory = 'Unclassified', apiKey, model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite', geminiBaseUrl = '' }) {
  if (!apiKey) throw new Error('Gemini must be connected to use the project template review chat.');
  if (!state?.intake) throw new Error('Run the Context Crew before asking for a template review.');
  const contextMd = buildContextMarkdown({
    intake: state.intake,
    facts: state.facts || [],
    definitions: state.definitions || [],
    traces: state.traces || [],
    periodChanges: state.periodChanges || [],
    reviewFlags: state.reviewFlags || [],
    humanHandoff: state.humanHandoff || {},
  });
  const prompt = `You are a project-template review assistant. Review only the template structure and reporting coverage evidenced in the supplied project context. Do not claim to have inspected an actual template file or field unless its contents appear in the evidence. Separate observed coverage from recommendations, identify missing or ambiguous sections, and cite every project-specific observation with [F#], [D#], or [W#]. If the context is insufficient to verify a template, say so and ask for that template to be added to the project sources.\n\nProgram category: ${programCategory}\nProject: ${state.intake.projectTitle}\nUser question: ${question}\n\n--- SOURCE CONTEXT ---\n${contextMd}`;
  return callGemini({ apiKey, model, prompt, baseUrl: geminiBaseUrl, maxOutputTokens: 1200 });
}

async function runAnalyst({
  intake,
  facts,
  definitions,
  traces,
  periodChanges,
  reviewFlags,
  humanHandoff,
  graph,
  specs,
  apiKey = '',
  model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  geminiBaseUrl = '',
  question = 'Draft the executive status report for this period.',
  log = () => {},
}) {
  const mode = apiKey ? 'gemini' : 'offline';
  log('ANALYST', `Retrieving context via BM25 + 1-hop entity graph (${mode} mode)...`);

  // Ensure graph includes traces too
  const fullGraph = buildEntityGraph([...facts, ...definitions, ...traces], specs.entityTerms);
  const { retrieved } = retrieveTopContext({
    query: `${question} status milestones risks dependencies decisions`,
    facts,
    definitions,
    traces,
    graph: fullGraph,
    topK: 12,
  });

  const contextMd = buildContextMarkdown({
    intake,
    facts,
    definitions,
    traces,
    periodChanges,
    reviewFlags,
    humanHandoff,
  });

  let blindAnswer;
  let groundedAnswer;

  if (mode === 'gemini') {
    const blindPrompt = `${specs.prompts.analystBlind}\n\nProject Title: ${intake.projectTitle}\nRequest: ${question}\n\n${specs.prompts.answerShape}`;
    const groundedPrompt = `${specs.prompts.analystGrounded}\n\n${specs.prompts.answerShape}\n\nRequest: ${question}\n\n--- CONTEXT PACK ---\n${contextMd}`;

    log('ANALYST', 'Calling model for Blind draft (no project context)...');
    blindAnswer = await callGemini({ apiKey, model, prompt: blindPrompt, baseUrl: geminiBaseUrl });

    log('ANALYST', 'Calling model for Source-Grounded draft (with context.md)...');
    groundedAnswer = await callGemini({ apiKey, model, prompt: groundedPrompt, baseUrl: geminiBaseUrl });
  } else {
    blindAnswer = generateOfflineBlindDraft({ intake });
    groundedAnswer = generateOfflineGroundedDraft({
      intake,
      facts,
      definitions,
      traces,
      periodChanges,
      reviewFlags,
      humanHandoff,
    });
  }

  const citations = extractCitations(groundedAnswer);
  const totalFacts = facts.length || 1;
  const citedFactCount = citations.filter((c) => c.startsWith('F')).length;
  const citationCoverage = Math.min(100, Math.round((citedFactCount / totalFacts) * 100));

  const missingStill = reviewFlags.filter((r) => r.status === 'Open').map((r) => `${r.id}: ${r.message}`);
  if (!humanHandoff.approved) {
    missingStill.push('Human PM sign-off (Approver Name & Decision Exception) is still pending.');
  }

  log('ANALYST', `Drafted Blind vs Grounded report. Grounded cites ${citations.length} records (${citationCoverage}% fact coverage).`);

  return {
    mode,
    question,
    blindAnswer,
    groundedAnswer,
    citations,
    citationCoverage,
    retrievedIds: retrieved.map((r) => r.id),
    missingStill,
    contextMd,
    fullGraph,
  };
}

module.exports = {
  runAnalyst,
  testGeminiConnection,
  reviewProjectTemplates,
  buildContextMarkdown,
  extractCitations,
};
