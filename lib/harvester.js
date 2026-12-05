'use strict';

function normalizeRows(data, arrayKey) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data[arrayKey])) return data[arrayKey];
  return [];
}

function runHarvester({ intake, log = () => {} }) {
  log('HARVESTER', 'Normalizing workstreams, RAID log, and milestones into FACTS...');
  const facts = [];
  let idx = 1;
  const nextId = () => `F${idx++}`;

  const wsRows = normalizeRows(intake.sources.workstreams.data, 'workstreams');
  for (const ws of wsRows) {
    const id = nextId();
    facts.push({
      id,
      type: 'workstream',
      recordId: ws.id || id,
      workstream: ws.name || ws.workstream || 'General',
      title: `${ws.name || ws.id}: ${ws.status || 'Unknown'}`,
      text: `Workstream "${ws.name}" (${ws.id || 'N/A'}) led by ${ws.lead || 'Unassigned'} is ${ws.status || 'Unknown'} (prior: ${ws.priorStatus || 'N/A'}, updated ${ws.updatedAt || 'unknown'}). Summary: ${ws.summary || ''}`,
      status: ws.status || 'Unknown',
      priorStatus: ws.priorStatus || '',
      owner: ws.lead || '',
      updatedAt: ws.updatedAt || '',
      period: intake.reportingPeriod,
      origin: {
        system: 'Workstream Tracker',
        record: ws.id || id,
        file: intake.sources.workstreams.file,
        period: intake.reportingPeriod,
      },
    });
  }

  const raidRows = normalizeRows(intake.sources.raid.data, 'items');
  for (const item of raidRows) {
    const id = nextId();
    facts.push({
      id,
      type: 'raid',
      kind: item.kind || 'Risk',
      recordId: item.id || id,
      workstream: item.workstream || 'Program-Wide',
      title: `${item.id || id} (${item.kind || 'RAID'} / ${item.severity || 'Medium'}): ${item.title}`,
      text: `${item.kind || 'RAID'} ${item.id || id} [${item.severity || 'Medium'}, ${item.status || 'Open'}] in "${item.workstream || 'Program-Wide'}": ${item.title}. Owner: ${item.owner || 'MISSING'}. Target: ${item.targetDate || 'MISSING'}. Mitigation: ${item.mitigation || 'MISSING'}. (Prior severity: ${item.priorSeverity || 'N/A'}, updated ${item.updatedAt || 'unknown'})`,
      status: item.status || 'Open',
      severity: item.severity || 'Medium',
      priorSeverity: item.priorSeverity || '',
      owner: item.owner || '',
      targetDate: item.targetDate || '',
      mitigation: item.mitigation || '',
      updatedAt: item.updatedAt || '',
      period: intake.reportingPeriod,
      origin: {
        system: 'RAID Log',
        record: item.id || id,
        file: intake.sources.raid.file,
        period: intake.reportingPeriod,
      },
    });
  }

  const msRows = normalizeRows(intake.sources.milestones.data, 'milestones');
  for (const ms of msRows) {
    const id = nextId();
    facts.push({
      id,
      type: 'milestone',
      recordId: ms.id || id,
      workstream: ms.workstream || 'Program-Wide',
      title: `${ms.id || id} ${ms.name}: ${ms.status} (forecast ${ms.forecastDate || 'TBD'})`,
      text: `Milestone ${ms.id || id} "${ms.name}" (${ms.workstream || 'Program-Wide'}): Baseline ${ms.baselineDate || 'TBD'}, Prior Forecast ${ms.priorForecastDate || 'TBD'} (${ms.priorStatus || 'N/A'}), Current Forecast ${ms.forecastDate || 'TBD'} (${ms.status || 'Unknown'}). Updated ${ms.updatedAt || 'unknown'}.`,
      status: ms.status || 'Unknown',
      priorStatus: ms.priorStatus || '',
      baselineDate: ms.baselineDate || '',
      priorForecastDate: ms.priorForecastDate || '',
      forecastDate: ms.forecastDate || '',
      updatedAt: ms.updatedAt || '',
      period: intake.reportingPeriod,
      origin: {
        system: 'Milestone Schedule',
        record: ms.id || id,
        file: intake.sources.milestones.file,
        period: intake.reportingPeriod,
      },
    });
  }

  log('HARVESTER', `Harvested ${facts.length} atomic FACTS (${wsRows.length} workstreams, ${raidRows.length} RAID, ${msRows.length} milestones).`);
  return facts;
}

module.exports = {
  runHarvester,
};
