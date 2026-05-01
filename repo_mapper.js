import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
let Parser = null;
try { Parser = require('tree-sitter'); } catch { Parser = null; }

const PROJECT_ROOT = process.cwd();
const DEFAULT_MAP_TOKENS = 2000;

function getGitignorePatterns() {
  const gitignorePath = path.join(PROJECT_ROOT, '.gitignore');
  const patterns = ['node_modules', '.git', '.ponyforge'];
  if (fs.existsSync(gitignorePath)) {
    const content = fs.readFileSync(gitignorePath, 'utf8');
    content.split('\n').forEach(line => {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) patterns.push(trimmed);
    });
  }
  return patterns;
}

function shouldIgnore(filePath, patterns) {
  return patterns.some(p => filePath.includes(p.replace('*', '')));
}

function collectCodeFiles() {
  const patterns = getGitignorePatterns();
  const codeFiles = [];
  const extensions = ['.js', '.mjs', '.ts', '.py', '.go', '.rs', '.java', '.jsx', '.tsx'];

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (shouldIgnore(fullPath, patterns)) continue;
      if (entry.isDirectory()) { walk(fullPath); continue; }
      if (extensions.some(ext => entry.name.endsWith(ext))) {
        codeFiles.push(fullPath);
      }
    }
  }
  walk(PROJECT_ROOT);
  return codeFiles;
}

function extractSymbolsWithRegex(content) {
  const symbols = [];
  const patterns = [
    { regex: /export\s+(?:default\s+)?function\s+(\w+)/g, type: 'function' },
    { regex: /function\s+(\w+)/g, type: 'function' },
    { regex: /export\s+(?:default\s+)?class\s+(\w+)/g, type: 'class' },
    { regex: /class\s+(\w+)/g, type: 'class' },
    { regex: /export\s+(?:const|let|var)\s+(\w+)/g, type: 'variable' },
    { regex: /(?:const|let|var)\s+(\w+)\s*=/g, type: 'variable' },
  ];
  for (const { regex, type } of patterns) {
    let match;
    while ((match = regex.exec(content)) !== null) {
      symbols.push({ name: match[1], type });
    }
  }
  return symbols;
}

function extractSymbolsWithTreeSitter(content, filePath) {
  if (!Parser) return null;
  return null;
}

function extractSymbols(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const tsResult = extractSymbolsWithTreeSitter(content, filePath);
  if (tsResult) return tsResult;
  return extractSymbolsWithRegex(content);
}

function buildDependencyGraph(codeFiles) {
  const graph = {};
  for (const filePath of codeFiles) {
    const relPath = path.relative(PROJECT_ROOT, filePath);
    graph[relPath] = { imports: [], symbols: extractSymbols(filePath) };
    try {
      const content = fs.readFileSync(filePath, 'utf8');
      const importRegex = /(?:import|require)\s*\(?['"]([^'"]+)['"]/g;
      let match;
      while ((match = importRegex.exec(content)) !== null) {
        graph[relPath].imports.push(match[1]);
      }
    } catch {}
  }
  return graph;
}

function pageRank(graph, iterations = 20, damping = 0.85) {
  const nodes = Object.keys(graph);
  const n = nodes.length;
  if (n === 0) return {};

  let scores = {};
  for (const node of nodes) scores[node] = 1 / n;

  const outDegree = {};
  for (const node of nodes) {
    outDegree[node] = graph[node].imports.filter(imp =>
      nodes.some(n => n === imp || n === imp + '.js' || n === imp + '.mjs')
    ).length;
  }

  for (let iter = 0; iter < iterations; iter++) {
    const newScores = {};
    for (const node of nodes) newScores[node] = (1 - damping) / n;

    for (const node of nodes) {
      const contribution = outDegree[node] > 0 ? scores[node] / outDegree[node] : scores[node] / n;
      const targets = graph[node].imports.filter(imp =>
        nodes.some(n => n === imp || n === imp + '.js' || n === imp + '.mjs')
      );
      if (targets.length > 0) {
        for (const target of targets) {
          const resolved = nodes.find(n => n === target || n === target + '.js' || n === target + '.mjs');
          if (resolved) newScores[resolved] += damping * contribution;
        }
      } else {
        for (const other of nodes) {
          newScores[other] += damping * contribution;
        }
      }
    }
    scores = newScores;
  }
  return scores;
}

function getCommitHash() {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd: PROJECT_ROOT }).trim();
  } catch {
    return null;
  }
}

const mapCache = new Map();

export async function generateRepoMap(mapTokens) {
  const tokens = mapTokens || parseInt(process.env.PONYFORGE_MAP_TOKENS || '2000', 10);
  const commitHash = getCommitHash();

  if (commitHash && mapCache.has(commitHash)) {
    return mapCache.get(commitHash);
  }

  const codeFiles = collectCodeFiles();
  const graph = buildDependencyGraph(codeFiles);
  const scores = pageRank(graph);

  const sortedFiles = Object.entries(scores)
    .sort((a, b) => b[1] - a[1]);

  const maxChars = tokens * 4;
  let result = '';
  for (const [filePath, score] of sortedFiles) {
    const symbols = graph[filePath]?.symbols || [];
    const symbolStr = symbols.map(s => `  ${s.type}: ${s.name}`).join('\n');
    const entry = `\n${filePath} (rank: ${score.toFixed(4)})\n${symbolStr}\n`;
    if (result.length + entry.length > maxChars) break;
    result += entry;
  }

  if (commitHash) {
    mapCache.set(commitHash, result);
  }
  return result;
}

export function invalidateMapCache() {
  mapCache.clear();
}
