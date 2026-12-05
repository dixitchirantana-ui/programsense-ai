'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_DEMO_DIR = path.join(ROOT_DIR, 'demo-data', 'meridian-erp');

function parseCsv(text) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const splitRow = (line) => {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitRow(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = splitRow(line);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] !== undefined ? cols[idx] : '';
    });
    return obj;
  });
}

function classifyFileName(name) {
  const lower = name.toLowerCase();
  if (lower.includes('workstream') || lower.includes('status') || lower.includes('tracker')) return 'workstreams';
  if (lower.includes('raid') || lower.includes('risk') || lower.includes('issue')) return 'raid';
  if (lower.includes('milestone') || lower.includes('schedule')) return 'milestones';
  if (lower.includes('charter') || lower.includes('glossary') || lower.includes('wiki') || lower.includes('policy')) return 'charter';
  if (lower.includes('decision') || lower.includes('chat') || lower.includes('steer') || lower.includes('notes')) return 'decisions';
  return null;
}

function readUploadedOrDiskFiles(dataDir, uploadedFiles) {
  const rawFiles = {};
  if (uploadedFiles && Object.keys(uploadedFiles).length > 0) {
    for (const [name, content] of Object.entries(uploadedFiles)) {
      rawFiles[path.basename(name)] = String(content);
    }
    return { sourceLabel: 'Uploaded Folder', rawFiles };
  }

  const targetDir = dataDir && fs.existsSync(dataDir) ? path.resolve(dataDir) : DEFAULT_DEMO_DIR;
  const entries = fs.readdirSync(targetDir, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.isFile() && /\.(json|csv|md|txt)$/i.test(ent.name)) {
      rawFiles[ent.name] = fs.readFileSync(path.join(targetDir, ent.name), 'utf8');
    }
  }
  return { sourceLabel: targetDir, rawFiles };
}

function parseStructuredFile(name, content) {
  if (name.toLowerCase().endsWith('.json')) {
    return JSON.parse(content);
  }
  if (name.toLowerCase().endsWith('.csv')) {
    return parseCsv(content);
  }
  return content;
}

function runIntake({ dataDir, uploadedFiles, log = () => {} }) {
  log('INTAKE', 'Scanning project exports...');
  const { sourceLabel, rawFiles } = readUploadedOrDiskFiles(dataDir, uploadedFiles);

  const classified = {
    workstreams: null,
    raid: null,
    milestones: null,
    charter: null,
    decisions: null,
  };
  const manifest = [];
  const fallbacks = [];

  for (const [name, content] of Object.entries(rawFiles)) {
    const role = classifyFileName(name);
    if (!role) {
      log('INTAKE', `Skipped unrecognized file: ${name}`);
      continue;
    }
    try {
      const parsed = parseStructuredFile(name, content);
      classified[role] = { file: name, data: parsed };
      manifest.push({ file: name, role, fallback: false, bytes: Buffer.byteLength(content, 'utf8') });
      log('INTAKE', `Classified ${name} -> ${role}`);
    } catch (err) {
      log('INTAKE', `Failed to parse ${name}: ${err.message}`);
    }
  }

  const defaultMap = {
    workstreams: 'workstreams.json',
    raid: 'raid.json',
    milestones: 'milestones.json',
    charter: 'charter.md',
    decisions: 'decisions.md',
  };

  for (const [role, defaultFile] of Object.entries(defaultMap)) {
    if (!classified[role]) {
      const fallbackPath = path.join(DEFAULT_DEMO_DIR, defaultFile);
      const content = fs.readFileSync(fallbackPath, 'utf8');
      classified[role] = { file: `${defaultFile} (demo fallback)`, data: parseStructuredFile(defaultFile, content) };
      manifest.push({ file: defaultFile, role, fallback: true, bytes: Buffer.byteLength(content, 'utf8') });
      fallbacks.push(role);
      log('INTAKE', `Missing ${role} export; using demo fallback (${defaultFile})`);
    }
  }

  const projectTitle =
    (classified.workstreams.data && classified.workstreams.data.project) ||
    (classified.milestones.data && classified.milestones.data.project) ||
    'Enterprise Project';

  const reportingPeriod =
    (classified.workstreams.data && classified.workstreams.data.reportingPeriod) || '2026-W49';
  const priorPeriod =
    (classified.workstreams.data && classified.workstreams.data.priorPeriod) || '2026-W48';
  const reportDate =
    (classified.workstreams.data && classified.workstreams.data.reportDate) || '2026-12-05';

  return {
    sourceLabel,
    projectTitle,
    reportingPeriod,
    priorPeriod,
    reportDate,
    manifest,
    fallbacks,
    sources: classified,
  };
}

module.exports = {
  runIntake,
  DEFAULT_DEMO_DIR,
};
