import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { PROJECT_ROOT } from './utils.js';

const STATE_DIR = path.join(PROJECT_ROOT, '.ponyforge', 'state');

function getBootId() {
  if (process.platform === 'linux') {
    return fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
  }
  const result = execFileSync('sysctl', ['-n', 'kern.boottime'], { encoding: 'utf8' });
  const match = result.match(/sec = (\d+)/);
  return match ? match[1] : String(Date.now());
}

export function getOwnerIdentity() {
  return {
    pid: process.pid,
    process_start_time: Math.floor(process.uptime() * 1000),
    boot_id: getBootId()
  };
}

export function persistRunState(runId, state) {
  const filePath = path.join(STATE_DIR, `run_${runId}.json`);
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
}

export function loadRunState(runId) {
  const filePath = path.join(STATE_DIR, `run_${runId}.json`);
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function scanOrphanedRuns(currentOwner) {
  if (!fs.existsSync(STATE_DIR)) return [];
  const files = fs.readdirSync(STATE_DIR).filter(f => f.startsWith('run_') && f.endsWith('.json'));
  const orphans = [];
  for (const file of files) {
    const state = JSON.parse(fs.readFileSync(path.join(STATE_DIR, file), 'utf8'));
    if (state.status === 'RUNNING') {
      const owner = state.ownerIdentity;
      if (!owner || owner.pid !== currentOwner.pid || owner.boot_id !== currentOwner.boot_id) {
        orphans.push({ runId: state.runId, state });
      }
    }
  }
  return orphans;
}

export function markRunUnsettled(runId) {
  const state = loadRunState(runId);
  if (state) {
    state.status = 'UNSETTLED';
    persistRunState(runId, state);
  }
}

export function classifyAPIError(error) {
  const status = error?.status || error?.response?.status;
  if (status === 401 || status === 403) return { type: 'AUTH_FAILED', recoverable: false };
  if (status === 429) return { type: 'RATE_LIMITED', recoverable: true };
  if (status >= 500) return { type: 'SERVER_ERROR', recoverable: true };
  if (status === 400) return { type: 'BAD_REQUEST', recoverable: true };
  if (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT') return { type: 'NETWORK_ERROR', recoverable: true };
  return { type: 'UNKNOWN', recoverable: false };
}

export async function retryWithBackoff(fn, maxRetries = 3) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const classified = classifyAPIError(err);
      if (!classified.recoverable || attempt === maxRetries) throw err;
      const delay = Math.pow(2, attempt) * 1000;
      console.warn(`[RETRY] ${classified.type}, waiting ${delay}ms (attempt ${attempt + 1}/${maxRetries})`);
      await new Promise(r => setTimeout(r, delay));
    }
  }
}

export function backupFile(filePath, runId) {
  const timestamp = Date.now();
  const backupDir = path.join(PROJECT_ROOT, '.ponyforge', 'backups', runId, String(timestamp));
  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, path.basename(filePath));
  fs.copyFileSync(filePath, backupPath);
  return backupPath;
}

export function isWorkingTreeClean() {
  try {
    const result = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8', cwd: PROJECT_ROOT });
    return result.trim().length === 0;
  } catch {
    return true;
  }
}

export function gitStash() {
  try {
    execFileSync('git', ['stash', '--include-untracked'], { encoding: 'utf8', cwd: PROJECT_ROOT });
    return 'stash@{0}';
  } catch {
    return null;
  }
}

export function gitStashPop() {
  try {
    execFileSync('git', ['stash', 'pop'], { encoding: 'utf8', cwd: PROJECT_ROOT });
    return true;
  } catch {
    return false;
  }
}

export function emergencyGitCommit(message = '[PonyForge Interrupted]', stashRef = null) {
  try {
    if (stashRef) {
      gitStashPop();
    }
    execFileSync('git', ['add', '-A'], { encoding: 'utf8', cwd: PROJECT_ROOT });
    execFileSync('git', ['commit', '-m', message, '--allow-empty'], { encoding: 'utf8', cwd: PROJECT_ROOT });
  } catch {
    console.warn('[WARN] emergency git commit failed');
  }
}

export function gitResetHard() {
  execFileSync('git', ['reset', '--hard', 'HEAD'], { encoding: 'utf8', cwd: PROJECT_ROOT });
}

export function hasParentCommit() {
  try {
    execFileSync('git', ['rev-parse', '--verify', 'HEAD~1'], { encoding: 'utf8', cwd: PROJECT_ROOT });
    return true;
  } catch {
    return false;
  }
}
