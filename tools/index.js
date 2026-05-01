import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import chardet from 'chardet';
import iconv from 'iconv-lite';
import { validatePath, isBinaryFile, atomicWriteFile, truncateToTokens, normalizeForMatch, findBlockInFile } from '../utils.js';
import { backupFile } from '../error_recovery.js';

const PROJECT_ROOT = process.cwd();
const MAX_TOOL_OUTPUT_TOKENS = 1000;
const MAX_READ_LINES = 80;
const MAX_REPLACE_LINES = 80;

export function createTools({ waitForUserInput, runId }) {
  const toolDefinitions = [
    {
      name: 'code_search',
      description: 'Search code in the project using ripgrep',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search pattern' },
          path: { type: 'string', description: 'Directory to search in (relative to project root)' }
        },
        required: ['query']
      }
    },
    {
      name: 'read_file',
      description: 'Read file content with line limit',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Path relative to project root' },
          offset: { type: 'number', description: 'Start line (1-based)' },
          limit: { type: 'number', description: 'Number of lines to read' }
        },
        required: ['file_path']
      }
    },
    {
      name: 'repo_map',
      description: 'Get repository symbol map with PageRank ordering',
      parameters: {
        type: 'object',
        properties: {},
        required: []
      }
    },
    {
      name: 'propose_edit',
      description: 'Propose a code edit using search/replace blocks',
      parameters: {
        type: 'object',
        properties: {
          file_path: { type: 'string', description: 'Path relative to project root' },
          search_block: { type: 'string', description: 'Exact text to find in the file' },
          replace_block: { type: 'string', description: 'Replacement text (max 80 lines)' }
        },
        required: ['file_path', 'replace_block']
      }
    },
    {
      name: 'run_tests',
      description: 'Run tests via safe_runner.sh',
      parameters: {
        type: 'object',
        properties: {
          alias: { type: 'string', description: 'Test command alias (e.g. pytest, npm_test)' }
        },
        required: ['alias']
      }
    },
    {
      name: 'run_lint',
      description: 'Run linter via safe_runner.sh',
      parameters: {
        type: 'object',
        properties: {
          alias: { type: 'string', description: 'Lint command alias (e.g. npm_lint, eslint)' }
        },
        required: ['alias']
      }
    },
    {
      name: 'git_status',
      description: 'Check working tree status',
      parameters: {
        type: 'object',
        properties: {},
        required: []
      }
    },
    {
      name: 'request_decision',
      description: 'Ask user for a decision',
      parameters: {
        type: 'object',
        properties: {
          question: { type: 'string', description: 'Question to ask the user' },
          options: { type: 'array', items: { type: 'string' }, description: 'Available options' }
        },
        required: ['question']
      }
    },
    {
      name: 'advance_phase',
      description: 'Advance to next phase and deliver artifacts',
      parameters: {
        type: 'object',
        properties: {
          deliverables: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                path: { type: 'string' },
                content: { type: 'string' }
              },
              required: ['path', 'content']
            },
            description: 'Artifacts to deliver'
          }
        },
        required: []
      }
    }
  ];

  const executors = {
    code_search: async (args) => {
      const searchArgs = ['-n', '--max-count', '50', args.query];
      if (args.path) searchArgs.push(args.path);
      try {
        const result = execFileSync('rg', searchArgs, { encoding: 'utf8', maxBuffer: 1024 * 1024, cwd: PROJECT_ROOT });
        const lines = result.split('\n').filter(Boolean);
        if (lines.length > 200) {
          return truncateToTokens(`Found ${lines.length} matches (showing first 80):\n${lines.slice(0, 80).join('\n')}`, MAX_TOOL_OUTPUT_TOKENS);
        }
        return truncateToTokens(lines.slice(0, 80).join('\n'), MAX_TOOL_OUTPUT_TOKENS);
      } catch (err) {
        if (err.code === 1) return 'No matches found.';
        return `TOOL_ERROR: code_search failed — ${err.message?.slice(0, 200)}`;
      }
    },

    read_file: async (args) => {
      const resolvedPath = validatePath(args.file_path);
      if (!fs.existsSync(resolvedPath)) return 'FILE_NOT_FOUND';
      const buffer = fs.readFileSync(resolvedPath);
      if (isBinaryFile(buffer)) return 'BINARY_UNSUPPORTED';
      const detected = chardet.detect(buffer);
      let content = iconv.decode(buffer, detected || 'utf8');
      const lines = content.split('\n');
      const offset = Math.max(1, args.offset || 1) - 1;
      const limit = Math.min(MAX_READ_LINES, args.limit || MAX_READ_LINES);
      const selected = lines.slice(offset, offset + limit);
      const numbered = selected.map((l, i) => `${offset + i + 1}→${l}`).join('\n');
      const hasMore = offset + limit < lines.length;
      return truncateToTokens(numbered + (hasMore ? '\n...<use offset/limit to read more>' : ''), MAX_TOOL_OUTPUT_TOKENS);
    },

    git_status: async () => {
      try {
        const result = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8', cwd: PROJECT_ROOT });
        return truncateToTokens(result || 'Working tree clean', MAX_TOOL_OUTPUT_TOKENS);
      } catch (err) {
        return `TOOL_ERROR: git_status failed — ${err.message?.slice(0, 200)}`;
      }
    },

    propose_edit: async (args) => {
      const resolvedPath = validatePath(args.file_path);
      const searchBlock = args.search_block || '';
      const replaceBlock = args.replace_block;

      if (replaceBlock.split('\n').length > MAX_REPLACE_LINES) {
        return 'TOOL_ERROR: replace_block exceeds 80 lines';
      }

      if (!fs.existsSync(resolvedPath)) {
        if (!searchBlock || searchBlock.trim() === '') {
          const dir = path.dirname(resolvedPath);
          fs.mkdirSync(dir, { recursive: true });
          atomicWriteFile(resolvedPath, replaceBlock);
          return `CREATED: ${args.file_path}`;
        }
        return 'FILE_NOT_FOUND';
      }

      backupFile(resolvedPath, runId);

      const fileContent = fs.readFileSync(resolvedPath, 'utf8');

      if (!searchBlock || searchBlock.trim() === '') {
        return 'TOOL_ERROR: search_block is required for existing files. Use empty search_block only for new file creation.';
      }

      const matchResult = findBlockInFile(fileContent, searchBlock);

      if (matchResult.error === 'EMPTY_SEARCH_BLOCK') {
        return 'TOOL_ERROR: EMPTY_SEARCH_BLOCK — search_block cannot be empty for existing files';
      }

      if (!matchResult.found) {
        const lineCount = fileContent.split('\n').length;
        if (lineCount <= 200) {
          return `STALE_FILE_SMALL: search_block not found, but file ≤200 lines. Use WHOLE_FILE_OVERWRITE mode: set search_block to entire file content and replace_block to the complete new file.`;
        }
        return `STALE_FILE: search_block not found. Current file content (first 80 lines):\n${fileContent.split('\n').slice(0, 80).map((l, i) => `${i + 1}→${l}`).join('\n')}`;
      }

      if (matchResult.multiple) {
        const candidates = matchResult.candidates.map(c => `lines ${c.lineStart}-${c.lineEnd}`).join('; ');
        return `MULTIPLE_MATCHES: found at ${candidates}. Add more context to search_block to disambiguate.`;
      }

      const fileLines = fileContent.split('\n');
      const newContent = [
        ...fileLines.slice(0, matchResult.lineStart - 1),
        ...replaceBlock.split('\n'),
        ...fileLines.slice(matchResult.lineEnd)
      ].join('\n');

      atomicWriteFile(resolvedPath, newContent);
      return `EDITED: ${args.file_path} (lines ${matchResult.lineStart}-${matchResult.lineEnd})`;
    },

    run_tests: async (args) => {
      const alias = args.alias;
      try {
        const result = execFileSync('bash', ['./scripts/safe_runner.sh', alias], {
          timeout: 120000, encoding: 'utf8', cwd: PROJECT_ROOT
        });
        return truncateToTokens(result, MAX_TOOL_OUTPUT_TOKENS);
      } catch (err) {
        if (err.killed && err.signal === 'SIGTERM') return 'TOOL_TIMEOUT';
        if (err.status === 2) return 'NO_TEST_SUITE';
        const output = (err.stderr || err.stdout || err.message || '').slice(0, 1000);
        return truncateToTokens(`FAIL: ${output}`, MAX_TOOL_OUTPUT_TOKENS);
      }
    },

    run_lint: async (args) => {
      const alias = args.alias;
      try {
        const result = execFileSync('bash', ['./scripts/safe_runner.sh', alias], {
          timeout: 60000, encoding: 'utf8', cwd: PROJECT_ROOT
        });
        return truncateToTokens(result, MAX_TOOL_OUTPUT_TOKENS);
      } catch (err) {
        if (err.killed && err.signal === 'SIGTERM') return 'TOOL_TIMEOUT';
        if (err.status === 2) return 'NO_LINT_SUITE';
        const output = (err.stderr || err.stdout || err.message || '').slice(0, 1000);
        return truncateToTokens(`LINT_FAIL: ${output}`, MAX_TOOL_OUTPUT_TOKENS);
      }
    },

    request_decision: async (args) => {
      const question = args.question;
      const options = args.options || [];
      const optionStr = options.length > 0 ? ` [${options.join(' / ')}]` : '';
      const answer = await waitForUserInput(`${question}${optionStr}`, 60000);
      return answer || 'DEFAULT_SAFE_PROCEED';
    },

    advance_phase: async (args) => {
      const deliverables = args.deliverables || [];
      const results = [];
      for (const d of deliverables) {
        const resolvedPath = validatePath(d.path);
        const dir = path.dirname(resolvedPath);
        fs.mkdirSync(dir, { recursive: true });
        atomicWriteFile(resolvedPath, d.content);
        results.push(`DELIVERED: ${d.path}`);
      }
      return results.length > 0 ? results.join('\n') : 'NO_DELIVERABLES';
    },

    repo_map: async () => {
      try {
        const { generateRepoMap } = await import('../repo_mapper.js');
        const map = await generateRepoMap();
        return truncateToTokens(map, MAX_TOOL_OUTPUT_TOKENS);
      } catch (err) {
        return `TOOL_ERROR: repo_map failed — ${err.message?.slice(0, 200)}`;
      }
    }
  };

  function getToolDefinitions() {
    return toolDefinitions;
  }

  async function executeTool(name, args) {
    const executor = executors[name];
    if (!executor) return `TOOL_ERROR: unknown tool '${name}'`;
    try {
      return await executor(args);
    } catch (err) {
      return `TOOL_ERROR: ${err.message?.slice(0, 200) || 'unknown error'}`;
    }
  }

  return { getToolDefinitions, executeTool };
}
