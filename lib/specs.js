'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

function resolveSpecPath(relPath, cwd = process.cwd()) {
  const localPath = path.join(cwd, relPath);
  const builtinPath = path.join(ROOT_DIR, relPath);
  if (fs.existsSync(localPath) && path.resolve(localPath) !== path.resolve(builtinPath)) {
    return { path: localPath, overridden: true };
  }
  return { path: builtinPath, overridden: false };
}

function loadTextSpec(relPath, cwd = process.cwd()) {
  const resolved = resolveSpecPath(relPath, cwd);
  const content = fs.readFileSync(resolved.path, 'utf8');
  return { ...resolved, relPath, content };
}

function parseEntityTerms(librarianMd) {
  const match = librarianMd.match(/## Entity Terms[\s\S]*?`([^`]+)`(?:\s*,\s*`([^`]+)`)*[\s\S]*?(?=\n## |$)/i);
  if (!match) return [];
  const section = match[0];
  const terms = [];
  const re = /`([a-zA-Z0-9_-]+)`/g;
  let m;
  while ((m = re.exec(section)) !== null) {
    terms.push(m[1].toLowerCase());
  }
  return [...new Set(terms)];
}

function extractSection(md, heading) {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`## ${escaped}\\s*\\n([\\s\\S]*?)(?=\\n## |$)`, 'i');
  const m = md.match(re);
  return m ? m[1].trim() : '';
}

function loadAllSpecs(cwd = process.cwd()) {
  const spec = loadTextSpec('SPEC.md', cwd);
  const intake = loadTextSpec(path.join('agents', '1-intake.md'), cwd);
  const harvester = loadTextSpec(path.join('agents', '2-harvester.md'), cwd);
  const librarian = loadTextSpec(path.join('agents', '3-librarian.md'), cwd);
  const curator = loadTextSpec(path.join('agents', '4-curator.md'), cwd);
  const analyst = loadTextSpec(path.join('agents', '5-analyst.md'), cwd);

  const overrides = [spec, intake, harvester, librarian, curator, analyst]
    .filter((s) => s.overridden)
    .map((s) => s.relPath);

  return {
    overrides,
    spec: spec.content,
    agents: {
      intake: intake.content,
      harvester: harvester.content,
      librarian: librarian.content,
      curator: curator.content,
      analyst: analyst.content,
    },
    entityTerms: parseEntityTerms(librarian.content),
    prompts: {
      curator: extractSection(curator.content, 'Prompt'),
      analystBlind: extractSection(analyst.content, 'Prompt: Blind'),
      analystGrounded: extractSection(analyst.content, 'Prompt: Grounded'),
      answerShape: extractSection(analyst.content, 'Answer Shape'),
    },
  };
}

function ejectSpecs(targetDir = process.cwd()) {
  const files = [
    'SPEC.md',
    path.join('agents', '1-intake.md'),
    path.join('agents', '2-harvester.md'),
    path.join('agents', '3-librarian.md'),
    path.join('agents', '4-curator.md'),
    path.join('agents', '5-analyst.md'),
  ];
  const written = [];
  for (const rel of files) {
    const src = path.join(ROOT_DIR, rel);
    const dst = path.join(targetDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    written.push(dst);
  }
  return written;
}

module.exports = {
  ROOT_DIR,
  loadAllSpecs,
  ejectSpecs,
};
