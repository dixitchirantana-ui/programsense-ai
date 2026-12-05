'use strict';

function daysBetween(a, b) {
  const d1 = new Date(a);
  const d2 = new Date(b);
  if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) return 0;
  return Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
}

function parseDecisionThreads(decisionsContent, fileName) {
  if (typeof decisionsContent !== 'string') {
    decisionsContent = JSON.stringify(decisionsContent, null, 2);
  }
  const traces = [];
  const sections = decisionsContent.split(/\n(?=##\s+)/);
  let autoIdx = 1;
  for (const sec of sections) {
    const trimmed = sec.trim();
    if (!trimmed.startsWith('## ')) continue;
    const firstLineEnd = trimmed.indexOf('\n');
    const heading = (firstLineEnd === -1 ? trimmed : trimmed.slice(0, firstLineEnd)).replace(/^##\s+/, '').trim();
    const body = firstLineEnd === -1 ? '' : trimmed.slice(firstLineEnd + 1).trim();
    const idMatch = heading.match(/\((W\d+)\)/i);
    const id = idMatch ? idMatch[1].toUpperCase() : `W${autoIdx++}`;
    traces.push({
      id,
      title: heading.replace(/\s*\(W\d+\)\s*/i, '').trim(),
      text: body,
      origin: {
        system: 'Decision & Steering Notes',
        record: id,
        file: fileName,
        period: 'Current',
      },
    });
  }
  return traces;
}

function detectReviewFlags({ facts, reportDate }) {
  const flags = [];
  let flagIdx = 1;
  const addFlag = (type, severity, factId, recordId, message, suggestedAction) => {
    flags.push({
      id: `RF-${flagIdx++}`,
      type,
      severity,
      factId,
      recordId,
      message,
      suggestedAction,
      status: 'Open', // Open | Resolved | Acknowledged
      pmNote: '',
    });
  };

  const workstreams = facts.filter((f) => f.type === 'workstream');
  const raidItems = facts.filter((f) => f.type === 'raid');
  const milestones = facts.filter((f) => f.type === 'milestone');

  // 1. CONFLICTING: Green workstream with open High/Critical RAID or Red/Amber milestone
  for (const ws of workstreams) {
    if (String(ws.status).toLowerCase() === 'green') {
      const highRaid = raidItems.find(
        (r) =>
          r.workstream === ws.workstream &&
          String(r.status).toLowerCase() === 'open' &&
          ['high', 'critical'].includes(String(r.severity).toLowerCase())
      );
      if (highRaid) {
        addFlag(
          'CONFLICTING',
          'High',
          ws.id,
          `${ws.recordId} vs ${highRaid.recordId}`,
          `Workstream "${ws.workstream}" reports Green [${ws.id}], but open ${highRaid.severity} ${highRaid.kind} ${highRaid.recordId} exists [${highRaid.id}].`,
          `Confirm whether "${ws.workstream}" should be Amber per RAG rules [D1], or document why ${highRaid.recordId} does not impact UAT.`
        );
      }
      if (/on schedule|expects uat sign-off/i.test(ws.text)) {
        const blockedMs = milestones.find((m) => String(m.status).toLowerCase() === 'red');
        if (blockedMs) {
          addFlag(
            'WEAKLY_SUPPORTED',
            'Medium',
            ws.id,
            ws.recordId,
            `"${ws.workstream}" claims UAT sign-off on schedule [${ws.id}], while UAT Entry Gate (${blockedMs.recordId}) is Red [${blockedMs.id}].`,
            `Clarify whether Finance UAT depends on ${blockedMs.recordId} or requires a scoped exception.`
          );
        }
      }
    }
  }

  // 2. STALE: updatedAt > 14 days before reportDate
  for (const f of facts) {
    if (!f.updatedAt || f.status === 'Completed') continue;
    const age = daysBetween(f.updatedAt, reportDate);
    if (age > 14) {
      addFlag(
        'STALE',
        'Medium',
        f.id,
        f.recordId,
        `${f.recordId} (${f.title}) was last updated ${f.updatedAt} (${age} days ago, >14d threshold [D4]).`,
        `Verify current status with ${f.owner || 'workstream lead'} before executive release.`
      );
    }
  }

  // 3. MISSING: Open RAID missing owner, targetDate, or mitigation
  for (const r of raidItems) {
    if (String(r.status).toLowerCase() !== 'open') continue;
    const missing = [];
    if (!r.owner) missing.push('owner');
    if (!r.targetDate) missing.push('targetDate');
    if (!r.mitigation) missing.push('mitigation');
    if (missing.length > 0) {
      addFlag(
        'MISSING',
        'High',
        r.id,
        r.recordId,
        `${r.recordId} (${r.kind}, ${r.severity}) is missing required fields: ${missing.join(', ')}.`,
        `Assign accountable owner, target date, and mitigation plan for ${r.recordId}.`
      );
    }
  }

  return flags;
}

function generateDraftRaidEntries({ facts, reviewFlags }) {
  const drafts = [];
  const staleCutover = facts.find((f) => f.type === 'workstream' && /11\.5 hours|cutover/i.test(f.text));
  if (staleCutover) {
    drafts.push({
      id: 'DRAFT-RSK-1',
      kind: 'Risk',
      title: 'Mock Cutover #1 exceeded 8h SLA (11.5h); weekend Go-Live window at risk',
      severity: 'High',
      owner: staleCutover.owner || 'TBD',
      sourceCitation: staleCutover.id,
      status: 'DRAFT — Requires PM Approval',
    });
  }
  const missingFlag = reviewFlags.find((rf) => rf.type === 'MISSING');
  if (missingFlag) {
    drafts.push({
      id: 'DRAFT-ACT-1',
      kind: 'Action',
      title: `Escalate unowned item (${missingFlag.recordId}) to Procurement / Vendor Lead`,
      severity: 'High',
      owner: 'PMO / Vendor Lead',
      sourceCitation: missingFlag.factId,
      status: 'DRAFT — Requires PM Approval',
    });
  }
  return drafts;
}

function runCurator({ intake, facts, log = () => {} }) {
  log('CURATOR', 'Extracting DECISION TRACES and scanning for Review Flags...');
  const traces = parseDecisionThreads(intake.sources.decisions.data, intake.sources.decisions.file);
  const reviewFlags = detectReviewFlags({ facts, reportDate: intake.reportDate });
  const draftRaid = generateDraftRaidEntries({ facts, reviewFlags });

  const humanHandoff = {
    approved: false,
    approverName: '',
    decisionException: '',
    approvedAt: null,
    suggestedException: traces[0]
      ? `Approve Option 2: Scoped Finance non-payroll UAT entry while holding Payroll/HR on ISS-104 closure by 2026-12-10.`
      : 'Confirm release scope and open RAID mitigations.',
  };

  log(
    'CURATOR',
    `Prepared ${traces.length} decision traces, ${reviewFlags.length} review flags, and ${draftRaid.length} draft RAID entries. PM decisions will be collected in Review & Approve.`
  );

  return {
    traces,
    reviewFlags,
    draftRaid,
    humanHandoff,
  };
}

module.exports = {
  runCurator,
};
