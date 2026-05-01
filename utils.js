import path from 'path';
import fs from 'fs';

export const PROJECT_ROOT = process.cwd();

export function validatePath(inputPath) {
  const resolved = path.resolve(PROJECT_ROOT, inputPath);
  const normalized = path.normalize(resolved);
  if (!normalized.startsWith(PROJECT_ROOT + path.sep) && normalized !== PROJECT_ROOT) {
    throw new Error(`PATH_ESCAPE: path '${inputPath}' resolves outside project root`);
  }
  return normalized;
}

export function isBinaryFile(buffer) {
  for (let i = 0; i < Math.min(buffer.length, 8000); i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export function atomicWriteFile(targetPath, content) {
  const dir = path.dirname(targetPath);
  const tmpFile = path.join(dir, '.ponyforge_tmp_' + Date.now());
  fs.writeFileSync(tmpFile, content, 'utf8');
  fs.renameSync(tmpFile, targetPath);
}

export function truncateToTokens(text, maxTokens) {
  const approxChars = maxTokens * 4;
  if (text.length <= approxChars) return text;
  return text.slice(0, approxChars) + `\n...<truncated, total ${text.length} chars>`;
}

export function extractFirstJSON(text) {
  let depth = 0, start = -1, inString = false, escape = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (escape) { escape = false; continue; }
    if (ch === '\\' && inString) { escape = true; continue; }
    if (ch === '"' && !escape) { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') { if (depth === 0) start = i; depth++; }
    if (ch === '}') { depth--; if (depth === 0 && start !== -1) return text.slice(start, i + 1); }
  }
  return null;
}

export function normalizeForMatch(str) {
  return str
    .replace(/\r\n/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/\s+$/gm, '');
}

export function findBlockInFile(fileContent, searchBlock) {
  const fileLines = fileContent.split('\n');
  const searchLines = normalizeForMatch(searchBlock).split('\n');
  const normalizedFileLines = fileLines.map(l => normalizeForMatch(l));

  if (searchLines.length === 0 || (searchLines.length === 1 && searchLines[0] === '')) {
    return { found: false, error: 'EMPTY_SEARCH_BLOCK' };
  }

  const candidates = [];
  for (let i = 0; i <= normalizedFileLines.length - searchLines.length; i++) {
    let match = true;
    for (let j = 0; j < searchLines.length; j++) {
      if (normalizedFileLines[i + j] !== searchLines[j]) { match = false; break; }
    }
    if (match) candidates.push({ lineStart: i + 1, lineEnd: i + searchLines.length });
  }

  if (candidates.length === 0) return { found: false };
  if (candidates.length === 1) return { found: true, ...candidates[0] };
  return { found: true, multiple: true, candidates };
}
