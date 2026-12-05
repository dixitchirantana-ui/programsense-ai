'use strict';

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function mdToHtml(md) {
  return esc(md)
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\[(F\d+|D\d+|W\d+)\]/g, '<span class="cite">[$1]</span>')
    .replace(/^- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`)
    .replace(/\n\n+/g, '<br/>');
}

function buildStandaloneReportHtml(state) {
  const { intake, facts, definitions, traces, periodChanges, reviewFlags, draftRaid, humanHandoff, latestRun, pilotMetrics } = state;
  const roi = pilotMetrics?.roi || {};

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>ProgramSense AI — Executive Status Report (${esc(intake.projectTitle)})</title>
<style>
  :root { --bg: #0f172a; --card: #1e293b; --text: #e2e8f0; --muted: #94a3b8; --accent: #38bdf8; --ok: #34d399; --warn: #fbbf24; --bad: #f87171; --border: #334155; }
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background: var(--bg); color: var(--text); margin: 0; padding: 28px; line-height: 1.55; }
  .wrap { max-width: 1120px; margin: 0 auto; }
  h1, h2, h3 { margin: 0 0 10px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 1px solid var(--border); padding-bottom: 16px; margin-bottom: 24px; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700; }
  .badge.approved { background: rgba(52,211,153,0.18); color: var(--ok); border: 1px solid var(--ok); }
  .badge.pending { background: rgba(251,191,36,0.18); color: var(--warn); border: 1px solid var(--warn); }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-bottom: 20px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 18px; margin-bottom: 18px; }
  .cite { background: rgba(56,189,248,0.18); color: var(--accent); padding: 1px 6px; border-radius: 6px; font-family: ui-monospace, monospace; font-size: 12px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 600; }
  .muted { color: var(--muted); font-size: 13px; }
  ul { margin: 6px 0 12px 20px; padding: 0; }
  .print-actions { display: flex; justify-content: flex-end; margin-bottom: 16px; }
  .print-btn { appearance: none; border: 0; border-radius: 8px; padding: 10px 14px; background: #0284c7; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
  @media print {
    :root { --bg: #fff; --card: #fff; --text: #111827; --muted: #475569; --accent: #0369a1; --ok: #047857; --warn: #a16207; --bad: #b91c1c; --border: #cbd5e1; }
    body { background: #fff !important; color: #111827; padding: 0; font-size: 10pt; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    .wrap { max-width: none; }
    .card { background: #fff !important; color: #111827; box-shadow: none; break-inside: avoid; }
    .print-actions { display: none; }
    table { font-size: 9pt; }
    thead { display: table-header-group; }
    tr { break-inside: avoid; }
    h1, h2, h3 { break-after: avoid; }
  }
  @media (max-width: 820px) { .grid-2 { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <div class="print-actions"><button class="print-btn" type="button" onclick="window.print()">Save as PDF / Print</button></div>
  <div class="header">
    <div>
      <h1>ProgramSense AI — Executive Status Report</h1>
      <div class="muted">${esc(intake.projectTitle)} · Period: ${esc(intake.reportingPeriod)} (vs ${esc(intake.priorPeriod)}) · Generated: ${esc(new Date().toISOString())}</div>
    </div>
    <div>
      <span class="badge ${humanHandoff.approved ? 'approved' : 'pending'}">
        ${humanHandoff.approved ? `APPROVED by ${esc(humanHandoff.approverName)}` : 'PENDING PM APPROVAL'}
      </span>
    </div>
  </div>

  <div class="card">
    <h2>Human Authority Sign-Off</h2>
    <p><strong>Approver:</strong> ${esc(humanHandoff.approverName || 'Pending PM Sign-Off')}</p>
    <p><strong>Decision Exception / Release Scope:</strong> ${esc(humanHandoff.decisionException || 'None signed yet')}</p>
  </div>

  <div class="grid-2">
    <div class="card">
      <h2>Blind Draft (No Project Context)</h2>
      <div class="muted" style="margin-bottom:10px;">Generated without retrieved FACTS, DEFINITIONS, or DECISION TRACES.</div>
      <div>${mdToHtml(latestRun?.blindAnswer || '')}</div>
    </div>
    <div class="card" style="border-color: var(--accent);">
      <h2>Source-Grounded Draft (Cited &amp; Verified)</h2>
      <div class="muted" style="margin-bottom:10px;">Citations: ${esc((latestRun?.citations || []).join(', '))} · Fact Coverage: ${esc(latestRun?.citationCoverage ?? 0)}%</div>
      <div>${mdToHtml(latestRun?.groundedAnswer || '')}</div>
    </div>
  </div>

  <div class="card">
    <h2>Evidence &amp; Period-Over-Period Change View</h2>
    <table>
      <thead><tr><th>Fact</th><th>Category</th><th>Record</th><th>Prior</th><th>Current</th><th>Direction</th></tr></thead>
      <tbody>
        ${periodChanges.map((c) => `<tr><td><span class="cite">[${esc(c.factId)}]</span></td><td>${esc(c.category)}</td><td>${esc(c.title)}</td><td>${esc(c.prior)}</td><td>${esc(c.current)}</td><td>${esc(c.direction)}</td></tr>`).join('')}
      </tbody>
    </table>
  </div>

  <div class="card">
    <h2>Review Flags &amp; Draft RAID Entries</h2>
    <table>
      <thead><tr><th>ID</th><th>Type</th><th>Status</th><th>Fact</th><th>Message</th></tr></thead>
      <tbody>
        ${reviewFlags.map((rf) => `<tr><td>${esc(rf.id)}</td><td>${esc(rf.type)}</td><td>${esc(rf.status)}</td><td><span class="cite">[${esc(rf.factId)}]</span></td><td>${esc(rf.message)}</td></tr>`).join('')}
      </tbody>
    </table>
    ${draftRaid.length ? `<p class="muted" style="margin-top:12px;">Draft RAID entries (human review required): ${draftRaid.map((d) => `${esc(d.id)}: ${esc(d.title)} [${esc(d.status)}]`).join(' | ')}</p>` : ''}
  </div>

  <div class="card">
    <h2>Pilot Measurement &amp; Annualized ROI</h2>
    <p class="muted">
      Manual Baseline: ${esc(pilotMetrics?.manualMinutes ?? 90)} min · AI-Assisted Draft + Review: ${esc((pilotMetrics?.aiDraftMinutes ?? 12) + (pilotMetrics?.correctionMinutes ?? 15))} min ·
      Hours Saved / Report: ${esc(roi.hoursSavedPerReport ?? 1.05)} h ·
      Net Annualized Value: <strong>$${esc((roi.netAnnualBenefit ?? 0).toLocaleString())}</strong>
    </p>
  </div>

  <div class="card">
    <h2>Source Provenance Ledger (${facts.length} Facts, ${definitions.length} Definitions, ${traces.length} Decision Traces)</h2>
    <table>
      <thead><tr><th>ID</th><th>System</th><th>Record</th><th>File</th><th>Summary</th></tr></thead>
      <tbody>
        ${facts.map((f) => `<tr><td><span class="cite">[${esc(f.id)}]</span></td><td>${esc(f.origin.system)}</td><td>${esc(f.origin.record)}</td><td>${esc(f.origin.file)}</td><td>${esc(f.title)}</td></tr>`).join('')}
        ${definitions.map((d) => `<tr><td><span class="cite">[${esc(d.id)}]</span></td><td>${esc(d.origin.system)}</td><td>${esc(d.origin.record)}</td><td>${esc(d.origin.file)}</td><td>${esc(d.title)}</td></tr>`).join('')}
        ${traces.map((w) => `<tr><td><span class="cite">[${esc(w.id)}]</span></td><td>${esc(w.origin.system)}</td><td>${esc(w.origin.record)}</td><td>${esc(w.origin.file)}</td><td>${esc(w.title)}</td></tr>`).join('')}
      </tbody>
    </table>
  </div>
</div>
</body>
</html>`;
}

module.exports = {
  buildStandaloneReportHtml,
};
