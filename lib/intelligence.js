'use strict';

function daysDiff(d1Str, d2Str) {
  const a = new Date(d1Str);
  const b = new Date(d2Str);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function generatePastDataIntelligence({ intake, facts, periodChanges, reviewFlags }) {
  const milestones = facts.filter((f) => f.type === 'milestone');
  const slipped = milestones.filter((m) => m.priorForecastDate && m.forecastDate && m.priorForecastDate !== m.forecastDate);
  const slipDays = slipped.map((m) => daysDiff(m.priorForecastDate, m.forecastDate)).filter((d) => d > 0);
  const avgSlipDays = slipDays.length ? Number((slipDays.reduce((s, d) => s + d, 0) / slipDays.length).toFixed(1)) : 0;

  const escalated = (periodChanges || []).filter((c) => c.direction === 'escalated' || c.direction === 'degraded' || c.direction === 'slipped');
  const staleFlags = (reviewFlags || []).filter((f) => f.type === 'STALE');
  const activeFacts = facts.filter((f) => f.status !== 'Completed');
  const hygieneScore = activeFacts.length
    ? Math.max(0, Math.round(((activeFacts.length - staleFlags.length) / activeFacts.length) * 100))
    : 100;

  const upcomingMs = milestones.filter((m) => m.status !== 'Completed');
  const predictedAtRisk = avgSlipDays > 0 ? upcomingMs.map((m) => `${m.recordId} (${m.forecastDate}) [${m.id}]`) : [];

  const insights = [
    {
      title: 'Schedule Slip Velocity',
      metric: `${avgSlipDays} days avg slip`,
      tone: avgSlipDays >= 4 ? 'bad' : avgSlipDays > 0 ? 'warn' : 'ok',
      detail: slipped.length
        ? `${slipped.length} milestone(s) slipped from ${intake.priorPeriod} to ${intake.reportingPeriod}. Downstream gates at risk: ${predictedAtRisk.slice(0, 2).join(', ') || 'None'}.`
        : `Zero milestone slips detected between ${intake.priorPeriod} and ${intake.reportingPeriod}.`,
    },
    {
      title: 'Escalation & Degradation Trend',
      metric: `${escalated.length} negative shifts`,
      tone: escalated.length >= 3 ? 'bad' : escalated.length > 0 ? 'warn' : 'ok',
      detail: escalated.length
        ? `Repeated degradation/escalation in: ${escalated.map((e) => `${e.recordId} [${e.factId}]`).join(', ')}.`
        : 'No workstreams or RAID items degraded since the prior period.',
    },
    {
      title: 'Historical Data Hygiene',
      metric: `${hygieneScore}% fresh (<=14d)`,
      tone: hygieneScore < 80 ? 'warn' : 'ok',
      detail: staleFlags.length
        ? `${staleFlags.length} record(s) exceeded the 14-day update threshold (${staleFlags.map((s) => s.recordId).join(', ')}).`
        : 'All active project records were refreshed within the 14-day reporting cadence.',
    },
  ];

  return {
    generatedAt: new Date().toISOString(),
    projectTitle: intake.projectTitle,
    reportingPeriod: intake.reportingPeriod,
    priorPeriod: intake.priorPeriod,
    avgSlipDays,
    escalatedCount: escalated.length,
    hygieneScore,
    insights,
  };
}

module.exports = {
  generatePastDataIntelligence,
};
