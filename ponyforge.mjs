#!/usr/bin/env node
import 'dotenv/config';
import { config } from 'dotenv';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import readline from 'readline';
import OpenAI from 'openai';

import { createTools } from './tools/index.js';
import { isActionAllowedInPhase, canAdvancePhase, getNextPhase, getRecoveryPhase, getPhaseSystemHint, createPhaseContext, resetPhaseCounters, handleBlockedState, isActionAllowedInBlocked } from './state_machine.js';
import { getPlannerSystemPrompt, getExecutorSystemPrompt, getKeyFactsSummaryPrompt, getPhase0Constraint, getPhase1Constraint, getLintTestFixPrompt } from './prompt_templates.js';
import { getOwnerIdentity, persistRunState, loadRunState, scanOrphanedRuns, markRunUnsettled, retryWithBackoff, isWorkingTreeClean, gitStash, gitStashPop, emergencyGitCommit, gitResetHard, hasParentCommit } from './error_recovery.js';
import { extractFirstJSON, truncateToTokens, PROJECT_ROOT } from './utils.js';

const MAX_CONTEXT_TOKENS = parseInt(process.env.PONYFORGE_MAX_CONTEXT || '100000', 10);
const MAX_RECENT_TURNS = 3;

const args = process.argv.slice(2);
let taskDescription = '';
let modelName = 'deepseek-v4-pro';

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--task' && args[i + 1]) { taskDescription = args[++i]; }
  else if (args[i] === '--model' && args[i + 1]) { modelName = args[++i]; }
  else if (args[i] === '--help') {
    console.log('Usage: node ponyforge.mjs --task "<description>" [--model <model>]');
    process.exit(0);
  }
}

if (!taskDescription) {
  console.error('ERROR: --task is required. Usage: node ponyforge.mjs --task "<description>"');
  process.exit(1);
}

const client = new OpenAI({
  apiKey: process.env.DEEPSEEK_API_KEY,
  baseURL: 'https://api.deepseek.com'
});

let isShuttingDown = false;
let globalStashRef = null;

function waitForUserInput(prompt, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const timer = setTimeout(() => {
      rl.close();
      resolve('DEFAULT_SAFE_PROCEED');
    }, timeoutMs);
    rl.question(`${prompt}\n> `, (answer) => {
      clearTimeout(timer);
      rl.close();
      resolve(answer.trim() || 'DEFAULT_SAFE_PROCEED');
    });
  });
}

function setupGracefulShutdown(stashRef) {
  globalStashRef = stashRef;
  const shutdown = async (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`\n[SHUTDOWN] Received ${signal}, saving state...`);
    try {
      emergencyGitCommit('[PonyForge Interrupted]', stashRef);
    } catch (err) {
      console.error('[ERROR] Emergency commit failed:', err.message);
    }
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

async function initializeRun() {
  const ownerIdentity = getOwnerIdentity();
  const runId = `run_${Date.now()}`;

  const orphans = scanOrphanedRuns(ownerIdentity);
  for (const orphan of orphans) {
    console.warn(`[RECOVERY] Found orphaned run ${orphan.runId}, marking UNSETTLED`);
    markRunUnsettled(orphan.runId);
  }

  let stashRef = null;
  if (!isWorkingTreeClean()) {
    console.log('[STARTUP] Working tree not clean, stashing changes...');
    stashRef = gitStash();
  }

  const runState = {
    runId,
    status: 'RUNNING',
    currentPhase: 'Phase0_RepoMap',
    ownerIdentity,
    taskDescription,
    modelName,
    startedAt: new Date().toISOString()
  };
  persistRunState(runId, runState);

  return { runId, runState, stashRef, ownerIdentity };
}

async function extractKeyFactsSummary(olderTurns) {
  if (olderTurns.length === 0) return [];
  const summaryPrompt = getKeyFactsSummaryPrompt();
  const conversationText = olderTurns.map(t =>
    `${t.role}: ${typeof t.content === 'string' ? t.content : JSON.stringify(t.content)}`
  ).join('\n---\n');

  try {
    const response = await retryWithBackoff(async () => {
      return await client.chat.completions.create({
        model: modelName,
        messages: [
          { role: 'system', content: summaryPrompt },
          { role: 'user', content: conversationText }
        ],
        max_tokens: 500,
        extra_body: { thinking: { type: 'enabled' } }
      });
    });
    return [{ role: 'assistant', content: `[CONTEXT SUMMARY]\n${response.choices[0].message.content}` }];
  } catch (err) {
    console.warn('[WARN] Context compression failed, keeping raw history');
    return olderTurns.slice(-2);
  }
}

async function compressMessages(messages) {
  if (messages.length <= MAX_RECENT_TURNS * 2 + 1) return messages;
  const systemMsg = messages[0];
  const recent = messages.slice(-(MAX_RECENT_TURNS * 2));
  const older = messages.slice(1, -(MAX_RECENT_TURNS * 2));
  if (older.length === 0) return messages;
  const summary = await extractKeyFactsSummary(older);
  return [systemMsg, ...summary, ...recent];
}

let tokenUsage = { total: 0, reasoning: 0, completion: 0 };
let currentReasoningEffort = 'max';
let consecutiveThinkingRounds = 0;

async function callPlanner(messages, phaseHint) {
  const systemPrompt = getPlannerSystemPrompt(phaseHint);
  const plannerMessages = [
    { role: 'system', content: systemPrompt },
    ...messages
  ];

  const response = await retryWithBackoff(async () => {
    return await client.chat.completions.create({
      model: modelName,
      messages: plannerMessages,
      extra_body: {
        thinking: { type: 'enabled' },
        reasoning_effort: currentReasoningEffort
      }
    });
  });

  const choice = response.choices[0];
  const msg = choice.message;

  if (msg.tool_calls && !msg.reasoning_content) {
    console.warn('[WARN] reasoning_content missing in tool_call response, patching empty string');
    msg.reasoning_content = '';
  }

  tokenUsage.total += response.usage?.total_tokens || 0;
  tokenUsage.reasoning += response.usage?.completion_tokens_details?.reasoning_tokens || 0;
  tokenUsage.completion += (response.usage?.completion_tokens || 0);

  checkTokenBudget();

  return msg;
}

async function callExecutor(intent, context) {
  const systemPrompt = getExecutorSystemPrompt();
  const executorMessages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: `Intent: ${intent}\n\nContext:\n${context}` }
  ];

  const response = await retryWithBackoff(async () => {
    return await client.chat.completions.create({
      model: modelName,
      messages: executorMessages,
      extra_body: {
        thinking: { type: 'enabled' },
        reasoning_effort: 'high'
      }
    });
  });

  const choice = response.choices[0];
  const msg = choice.message;

  tokenUsage.total += response.usage?.total_tokens || 0;
  tokenUsage.reasoning += response.usage?.completion_tokens_details?.reasoning_tokens || 0;
  tokenUsage.completion += (response.usage?.completion_tokens || 0);

  checkTokenBudget();

  return msg;
}

function checkTokenBudget() {
  if (tokenUsage.total > MAX_CONTEXT_TOKENS * 0.6 && currentReasoningEffort === 'max') {
    console.warn('[BUDGET] Token usage at 60%, downgrading reasoning_effort to high');
    currentReasoningEffort = 'high';
  }
  if (tokenUsage.completion > 0 && tokenUsage.reasoning / tokenUsage.completion > 5) {
    console.warn('[BUDGET] Thinking cost ratio > 5:1, downgrading reasoning_effort');
    currentReasoningEffort = 'high';
  }
}

function logParseError(rawContent, runId) {
  const logDir = path.join(PROJECT_ROOT, '.ponyforge', 'logs', 'parse_errors');
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, `${runId}_${Date.now()}.txt`);
  fs.writeFileSync(logFile, rawContent, 'utf8');
  console.warn(`[PARSE_ERROR] Raw content logged to ${logFile}`);
}

async function runAgent(task, runId, stashRef) {
  const tools = createTools({ waitForUserInput, runId });
  let phaseContext = createPhaseContext();
  let currentPhase = 'Phase0_RepoMap';
  let isBlocked = false;
  let messages = [
    { role: 'user', content: `Task: ${task}\n\nPlease begin by exploring the repository structure.` }
  ];
  let consecutiveFails = 0;
  let editConflictCount = 0;

  while (true) {
    if (isShuttingDown) break;

    const phaseHint = getPhaseSystemHint(currentPhase);
    let plannerMsg;

    try {
      plannerMsg = await callPlanner(messages, phaseHint);
    } catch (err) {
      console.error('[ERROR] Planner API call failed:', err.message);
      break;
    }

    const assistantContent = plannerMsg.content || '';
    const reasoningContent = plannerMsg.reasoning_content || '';

    if (!plannerMsg.tool_calls && !plannerMsg.content?.includes('tool_call')) {
      consecutiveThinkingRounds++;
      if (consecutiveThinkingRounds >= 3) {
        console.warn('[CIRCUIT] 3 rounds of pure thinking, forcing action');
        currentReasoningEffort = 'high';
        messages.push({ role: 'user', content: '请立即给出具体行动。不要再纯思考，必须调用一个工具。' });
        continue;
      }
      messages.push({
        role: 'assistant',
        content: assistantContent,
        reasoning_content: reasoningContent
      });
      continue;
    }
    consecutiveThinkingRounds = 0;

    let toolCall;
    if (plannerMsg.tool_calls) {
      toolCall = {
        name: plannerMsg.tool_calls[0].function.name,
        args: JSON.parse(plannerMsg.tool_calls[0].function.arguments)
      };
    } else {
      const jsonStr = extractFirstJSON(assistantContent);
      if (!jsonStr) {
        logParseError(assistantContent, runId);
        messages.push({ role: 'user', content: '输出格式错误，请输出 JSON 格式的 tool_call。' });
        continue;
      }
      try {
        const parsed = JSON.parse(jsonStr);
        toolCall = parsed.tool_call || parsed;
        if (toolCall.args && toolCall.args.intent) {
          toolCall.intent = toolCall.args.intent;
          delete toolCall.args.intent;
        }
      } catch (parseErr) {
        logParseError(assistantContent, runId);
        messages.push({ role: 'user', content: 'JSON 解析失败，请重新输出。原始内容已记录。' });
        continue;
      }
    }

    const intent = toolCall.intent || '';

    if (isBlocked && !isActionAllowedInBlocked(toolCall.name)) {
      messages.push({
        role: 'user',
        content: `BLOCKED: Tool '${toolCall.name}' not allowed in BLOCKED state. Only read_file, code_search, request_decision are allowed.`
      });
      continue;
    }

    if (!isBlocked && !isActionAllowedInPhase(toolCall.name, toolCall.args, currentPhase)) {
      messages.push({
        role: 'user',
        content: `PERMISSION_DENIED: Tool '${toolCall.name}' not allowed in ${currentPhase}. Check phase constraints.`
      });
      continue;
    }

    if (toolCall.name === 'propose_edit' || toolCall.name === 'advance_phase') {
      try {
        const executorMsg = await callExecutor(intent, JSON.stringify(toolCall.args));
        const executorResult = extractFirstJSON(executorMsg.content || '');
        if (executorResult) {
          try {
            const parsed = JSON.parse(executorResult);
            toolCall.args = { ...toolCall.args, ...parsed };
          } catch {}
        }
      } catch (err) {
        console.warn('[WARN] Executor call failed, using Planner args:', err.message);
      }
    }

    let toolResult;
    try {
      toolResult = await tools.executeTool(toolCall.name, toolCall.args);
    } catch (err) {
      toolResult = `TOOL_ERROR: ${err.message?.slice(0, 200)}`;
    }

    if (toolCall.name === 'advance_phase') {
      if (canAdvancePhase(currentPhase, phaseContext)) {
        const nextPhase = getNextPhase(currentPhase);
        if (nextPhase) {
          currentPhase = nextPhase;
          phaseContext = resetPhaseCounters(phaseContext, currentPhase);
          console.log(`[PHASE] Advanced to ${currentPhase}`);
        }
      } else {
        toolResult = `GATE_BLOCKED: Cannot advance from ${currentPhase}. Gate conditions not met.`;
      }
    }

    if (toolCall.name === 'run_tests') {
      if (toolResult.includes('NO_TEST_SUITE')) {
        consecutiveFails = 0;
        phaseContext.testSuiteExists = false;
        toolResult += '\n[INFO] No test suite found. Consider building one first.';
      } else if (toolResult.includes('FAIL')) {
        console.log('[FLAKY_CHECK] Test failed, retrying once...');
        const retryResult = await tools.executeTool('run_tests', toolCall.args);
        if (retryResult.includes('PASS')) {
          toolResult = retryResult + '\n[FLAKY] Test passed on retry — marked as FLAKY.';
          consecutiveFails = 0;
        } else {
          consecutiveFails++;
          toolResult = retryResult;
          if (consecutiveFails >= 3) {
            gitResetHard();
            const blockedResult = handleBlockedState(currentPhase, phaseContext, '3 consecutive test failures');
            isBlocked = true;
            currentPhase = blockedResult.recoveryPhase;
            toolResult += '\n[BLOCKED] 3 consecutive failures. Reset to HEAD and entering BLOCKED state.';
          }
        }
      } else if (toolResult.includes('PASS')) {
        consecutiveFails = 0;
        phaseContext.testPassedOnce = true;
        phaseContext.testSuiteExists = true;
      }
    }

    if (toolResult.includes('STALE_FILE') || toolResult.includes('MULTIPLE_MATCHES')) {
      editConflictCount++;
      if (editConflictCount >= 3) {
        toolResult += '\n[ESCALATE] 3 edit conflicts, requesting user decision.';
      }
    }

    messages.push({
      role: 'assistant',
      content: assistantContent,
      reasoning_content: reasoningContent
    });
    messages.push({
      role: 'user',
      content: `Tool ${toolCall.name} result:\n${toolResult}`
    });

    messages = await compressMessages(messages);

    if (currentPhase === 'Phase4_Deliver' && toolCall.name === 'advance_phase' && !toolResult.includes('GATE_BLOCKED')) {
      console.log('[COMPLETE] Phase4 deliverables committed. Task complete.');
      break;
    }

    const runState = loadRunState(runId);
    if (runState) {
      runState.currentPhase = currentPhase;
      persistRunState(runId, runState);
    }
  }

  return { currentPhase, isBlocked };
}

async function main() {
  console.log(`\n🐴 PonyForge v1.0.0`);
  console.log(`Task: ${taskDescription}`);
  console.log(`Model: ${modelName}\n`);

  if (!process.env.DEEPSEEK_API_KEY) {
    console.error('ERROR: DEEPSEEK_API_KEY not set. Edit .env file.');
    process.exit(1);
  }

  const { runId, runState, stashRef } = await initializeRun();
  setupGracefulShutdown(stashRef);

  try {
    const result = await runAgent(taskDescription, runId, stashRef);

    const finalState = loadRunState(runId);
    if (finalState) {
      finalState.status = result.isBlocked ? 'FAILED' : 'SUCCEEDED';
      finalState.completedAt = new Date().toISOString();
      persistRunState(runId, finalState);
    }

    if (stashRef && !result.isBlocked) {
      console.log('[CLEANUP] Restoring stashed changes...');
      gitStashPop();
    }

    try {
      execFileSync('git', ['add', '-A'], { encoding: 'utf8', cwd: PROJECT_ROOT });
      execFileSync('git', ['commit', '-m', `[PonyForge] ${taskDescription}`, '--allow-empty'], { encoding: 'utf8', cwd: PROJECT_ROOT });

      if (hasParentCommit()) {
        const diff = execFileSync('git', ['diff', 'HEAD~1', '--stat'], { encoding: 'utf8', cwd: PROJECT_ROOT });
        if (diff.trim()) {
          execFileSync('git', ['commit', '-m', '[Auto: post-hook changes]', '--allow-empty'], { encoding: 'utf8', cwd: PROJECT_ROOT });
        }
      }
    } catch (err) {
      console.warn('[WARN] Post-commit hook check failed:', err.message);
    }

    console.log(`\n🐴 PonyForge completed. Phase: ${result.currentPhase}`);
  } catch (err) {
    console.error('[FATAL] Unhandled error:', err);
    emergencyGitCommit('[PonyForge Crash]', stashRef);
    const finalState = loadRunState(runId);
    if (finalState) {
      finalState.status = 'FAILED';
      finalState.error = err.message;
      persistRunState(runId, finalState);
    }
    process.exit(1);
  }
}

main();
