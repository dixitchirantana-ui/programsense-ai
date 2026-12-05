'use strict';

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

function parseDefinitions(charterContent, fileName) {
  if (typeof charterContent !== 'string') {
    charterContent = JSON.stringify(charterContent, null, 2);
  }
  const defs = [];
  const sections = charterContent.split(/\n(?=##\s+)/);
  let autoIdx = 1;
  for (const sec of sections) {
    const trimmed = sec.trim();
    if (!trimmed.startsWith('## ')) continue;
    const firstLineEnd = trimmed.indexOf('\n');
    const heading = (firstLineEnd === -1 ? trimmed : trimmed.slice(0, firstLineEnd)).replace(/^##\s+/, '').trim();
    const body = firstLineEnd === -1 ? '' : trimmed.slice(firstLineEnd + 1).trim();
    const idMatch = heading.match(/\((D\d+)\)/i);
    const id = idMatch ? idMatch[1].toUpperCase() : `D${autoIdx++}`;
    defs.push({
      id,
      title: heading.replace(/\s*\(D\d+\)\s*/i, '').trim(),
      text: body,
      origin: {
        system: 'Project Charter',
        record: id,
        file: fileName,
        period: 'Baseline',
      },
    });
  }
  return defs;
}

function buildBm25Index(docs) {
  const k1 = 1.5;
  const b = 0.75;
  const N = docs.length || 1;
  const df = Object.create(null);
  const docTokens = docs.map((doc) => {
    const tokens = tokenize(`${doc.title || ''} ${doc.text || ''} ${doc.workstream || ''}`);
    const tf = Object.create(null);
    const seen = new Set();
    for (const tok of tokens) {
      tf[tok] = (tf[tok] || 0) + 1;
      if (!seen.has(tok)) {
        seen.add(tok);
        df[tok] = (df[tok] || 0) + 1;
      }
    }
    return { id: doc.id, len: tokens.length, tf };
  });

  const avgdl = docTokens.reduce((sum, d) => sum + d.len, 0) / N || 1;

  function score(query) {
    const qTokens = tokenize(query);
    const scores = Object.create(null);
    for (const d of docTokens) {
      let s = 0;
      for (const qt of qTokens) {
        const freq = d.tf[qt] || 0;
        if (!freq) continue;
        const nq = df[qt] || 0;
        const idf = Math.log((N - nq + 0.5) / (nq + 0.5) + 1);
        const denom = freq + k1 * (1 - b + (b * d.len) / avgdl);
        s += idf * ((freq * (k1 + 1)) / (denom || 1));
      }
      scores[d.id] = Number(s.toFixed(4));
    }
    return scores;
  }

  return { docCount: N, avgdl: Number(avgdl.toFixed(2)), df, score };
}

function computePeriodChanges(facts) {
  const changes = [];
  for (const f of facts) {
    if (f.type === 'milestone') {
      const dateMoved = f.priorForecastDate && f.forecastDate && f.priorForecastDate !== f.forecastDate;
      const statusMoved = f.priorStatus && f.status && f.priorStatus !== f.status;
      if (dateMoved || statusMoved) {
        changes.push({
          factId: f.id,
          recordId: f.recordId,
          category: 'Milestone',
          title: f.title,
          prior: `${f.priorStatus || 'N/A'} (${f.priorForecastDate || 'TBD'})`,
          current: `${f.status} (${f.forecastDate || 'TBD'})`,
          direction: f.status === 'Completed' ? 'improved' : 'slipped',
        });
      }
    } else if (f.type === 'workstream') {
      if (f.priorStatus && f.status && f.priorStatus !== f.status) {
        changes.push({
          factId: f.id,
          recordId: f.recordId,
          category: 'Workstream RAG',
          title: f.workstream,
          prior: f.priorStatus,
          current: f.status,
          direction: f.status === 'Green' ? 'improved' : 'degraded',
        });
      }
    } else if (f.type === 'raid') {
      if (f.priorSeverity && f.severity && f.priorSeverity !== f.severity) {
        changes.push({
          factId: f.id,
          recordId: f.recordId,
          category: `RAID (${f.kind})`,
          title: f.recordId,
          prior: f.priorSeverity,
          current: f.severity,
          direction: f.priorSeverity === 'New' ? 'new' : 'escalated',
        });
      }
    }
  }
  return changes;
}

function buildEntityGraph(records, entityTerms) {
  const nodes = records.map((r) => ({
    id: r.id,
    kind: r.id.startsWith('F') ? (r.type || 'fact') : r.id.startsWith('D') ? 'definition' : 'decision',
    label: r.recordId || r.id,
    title: r.title,
    status: r.status || r.severity || '',
    entities: [],
  }));

  const termBuckets = Object.create(null);
  for (const node of nodes) {
    const rec = records.find((r) => r.id === node.id);
    const hay = `${rec.title || ''} ${rec.text || ''} ${rec.workstream || ''}`.toLowerCase();
    for (const term of entityTerms) {
      if (hay.includes(term)) {
        node.entities.push(term);
        if (!termBuckets[term]) termBuckets[term] = [];
        termBuckets[term].push(node.id);
      }
    }
  }

  const edgeMap = new Map();
  for (const [term, ids] of Object.entries(termBuckets)) {
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i];
        const b = ids[j];
        const key = a < b ? `${a}--${b}` : `${b}--${a}`;
        if (!edgeMap.has(key)) {
          edgeMap.set(key, { source: a, target: b, entities: [] });
        }
        edgeMap.get(key).entities.push(term);
      }
    }
  }

  return {
    nodes,
    edges: Array.from(edgeMap.values()),
    entityTerms,
  };
}

function runLibrarian({ intake, facts, specs, log = () => {} }) {
  log('LIBRARIAN', 'Extracting charter DEFINITIONS, building BM25 index, period diff, and entity graph...');
  const definitions = parseDefinitions(intake.sources.charter.data, intake.sources.charter.file);
  const periodChanges = computePeriodChanges(facts);
  const allDocs = [...facts, ...definitions];
  const bm25 = buildBm25Index(allDocs);
  const graph = buildEntityGraph(allDocs, specs.entityTerms);

  log(
    'LIBRARIAN',
    `Indexed ${definitions.length} DEFINITIONS, ${periodChanges.length} period-over-period changes, ${graph.nodes.length} graph nodes, ${graph.edges.length} entity links.`
  );

  return {
    definitions,
    periodChanges,
    bm25,
    graph,
  };
}

module.exports = {
  runLibrarian,
  buildBm25Index,
  buildEntityGraph,
};
