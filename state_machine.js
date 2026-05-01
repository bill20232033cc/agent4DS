const PHASES = [
  'Phase0_RepoMap',
  'Phase1_Anchor',
  'Phase2_MVP',
  'Phase3_Loops',
  'Phase4_Deliver'
];

const PERMISSIONS = {
  Phase0_RepoMap: ['code_search', 'read_file', 'repo_map', 'git_status', 'advance_phase'],
  Phase1_Anchor: [
    'code_search', 'read_file', 'repo_map',
    'propose_edit[docs/.*\\.md]',
    'advance_phase'
  ],
  Phase2_MVP: ['*'],
  Phase3_Loops: ['*'],
  Phase4_Deliver: [
    'read_file', 'run_tests', 'run_lint',
    'propose_edit[(tests/.*|docs/.*)]',
    'advance_phase'
  ]
};

const BLOCKED_RECOVERY_PHASE = {
  Phase0_RepoMap: 'Phase0_RepoMap',
  Phase1_Anchor: 'Phase0_RepoMap',
  Phase2_MVP: 'Phase1_Anchor',
  Phase3_Loops: 'Phase2_MVP',
  Phase4_Deliver: 'Phase3_Loops'
};

const PHASE_CONSTRAINTS = {
  Phase0_RepoMap: {
    systemHint: '你当前处于仓库探索阶段，不要提出任何代码修改。',
    gateToNext: null
  },
  Phase1_Anchor: {
    systemHint: '你当前处于需求锚定阶段，仅可修改 docs/*.md 文件。专注于 Domain 分析，产出 PRD.md 和 ARCH.md。',
    gateToNext: (ctx) => ctx.docsPRDExists && ctx.docsARCHExists && ctx.docsCommitted
  },
  Phase2_MVP: {
    systemHint: '你当前处于 MVP 构建阶段。首次进入必须先搭建测试验架。',
    gateToNext: (ctx) => ctx.testSuiteExists && ctx.testPassedOnce
  },
  Phase3_Loops: {
    systemHint: '你当前处于修复循环阶段。限 3 个子循环（lint→test→fix），超过转入 Phase4。',
    gateToNext: (ctx) => ctx.subLoopsCompleted || ctx.subLoopCount >= 3
  },
  Phase4_Deliver: {
    systemHint: '你当前处于交付阶段。仅可修改测试和文档文件。',
    gateToNext: null
  }
};

export function isActionAllowedInPhase(toolName, args, currentPhase) {
  const perms = PERMISSIONS[currentPhase];
  if (!perms) return false;

  for (const perm of perms) {
    if (perm === '*') return true;
    if (perm === toolName) return true;

    const match = perm.match(/^(\w+)\[(.+)\]$/);
    if (match) {
      const permTool = match[1];
      const pathPattern = match[2];
      if (permTool === toolName) {
        const filePath = args?.file_path || args?.path || '';
        if (filePath && new RegExp(`^${pathPattern}$`).test(filePath)) {
          return true;
        }
      }
    }
  }
  return false;
}

export function canAdvancePhase(currentPhase, context) {
  const constraint = PHASE_CONSTRAINTS[currentPhase];
  if (!constraint || !constraint.gateToNext) return true;
  return constraint.gateToNext(context);
}

export function getNextPhase(currentPhase) {
  const idx = PHASES.indexOf(currentPhase);
  if (idx < 0 || idx >= PHASES.length - 1) return null;
  return PHASES[idx + 1];
}

export function getRecoveryPhase(currentPhase) {
  return BLOCKED_RECOVERY_PHASE[currentPhase] || 'Phase0_RepoMap';
}

export function getPhaseSystemHint(currentPhase) {
  return PHASE_CONSTRAINTS[currentPhase]?.systemHint || '';
}

export function createPhaseContext() {
  return {
    docsPRDExists: false,
    docsARCHExists: false,
    docsCommitted: false,
    testSuiteExists: false,
    testPassedOnce: false,
    subLoopCount: 0,
    subLoopsCompleted: false,
    consecutiveFails: 0,
    editConflictCount: 0
  };
}

export function resetPhaseCounters(context, phase) {
  if (phase === 'Phase3_Loops') {
    context.subLoopCount = 0;
    context.subLoopsCompleted = false;
  }
  context.consecutiveFails = 0;
  context.editConflictCount = 0;
  return context;
}

export function handleBlockedState(currentPhase, context, reason) {
  console.error(`[BLOCKED] ${reason}. Phase: ${currentPhase}`);
  const recoveryPhase = getRecoveryPhase(currentPhase);
  resetPhaseCounters(context, recoveryPhase);
  return { blocked: true, recoveryPhase, reason };
}

const BLOCKED_ALLOWED_TOOLS = ['read_file', 'code_search', 'request_decision'];

export function isActionAllowedInBlocked(toolName) {
  return BLOCKED_ALLOWED_TOOLS.includes(toolName);
}

export { PHASES, PERMISSIONS, BLOCKED_RECOVERY_PHASE, PHASE_CONSTRAINTS };
