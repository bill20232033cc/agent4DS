# PonyForge 项目开发规则

> 本文档记录 PonyForge 项目的开发规范、安全红线和已知陷阱，帮助团队成员高效协作并避免常见错误。

## 1. 模块规范

### 1.1 ESM 模块系统

- 所有 `.mjs` 文件使用 ESM 模块系统
- **本地文件 import 必须带 `.js` 扩展名**：
  ```javascript
  import { foo } from './state_machine.js';  // ✅ 正确
  import { foo } from './state_machine';       // ❌ ERR_MODULE_NOT_FOUND
  ```
- 使用 `import 'dotenv/config'` 而非 `require('dotenv').config()`

### 1.2 可选原生模块加载

在 `.mjs` 中使用 `require` 加载原生模块时，必须通过 `createRequire` 桥接：

```javascript
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
let parser;
try { parser = require('tree-sitter'); } catch { parser = null; }
```

### 1.3 避免循环依赖

- 工具模块（`tools/index.js`）**不得**直接 import 编排器（`ponyforge.mjs`）
- 使用**工厂函数 + 回调注入**模式：
  ```javascript
  // tools/index.js
  export function createTools({ waitForUserInput, runId }) { ... }

  // ponyforge.mjs
  const tools = createTools({ waitForUserInput: myWaitFn, runId });
  ```

## 2. 安全红线

### 2.1 Shell 注入防范

- 所有 Shell 调用必须使用 `execFileSync(cmd, [arg1, arg2])` 参数数组模式
- **严禁**使用 `execSync(stringCommand)` 字符串拼接

### 2.2 路径校验

- 所有文件路径参数必须执行 `path.normalize()` + 项目根目录前缀校验
- 拒绝 `../` 穿越和绝对路径逃逸

### 2.3 原子写入

- 临时文件必须放在**目标文件同目录下**
- 使用 `fs.renameSync(tmpFile, targetPath)` 完成原子写入
- **禁止**使用 `os.tmpdir()`（跨设备 rename 会抛 EXDEV 错误）

## 3. API 调用规范

### 3.1 DeepSeek thinking mode

- `thinking: { type: 'enabled' }` 通过 `extra_body` 传入
- 有 tool call 的轮次间，`reasoning_content` **必须**随 assistant message 传回 API
- 若 API 返回缺少 `reasoning_content` → 警告 + 自动补空字符串，**不中断流程**

### 3.2 错误重试

- 429/5xx → 指数退避（1s → 2s → 4s → 8s），最多 3 次
- 401/403 → 立即转入 BLOCKED，**不重试**
- 400 → 检查 reasoning_content 是否丢失，修正后重试 1 次

## 4. 已知陷阱

### 4.1 JSON 解析陷阱

- 模型返回的 JSON 可能包含多个对象或嵌套在文本中
- 必须使用**括号平衡计数法**提取第一个完整 JSON 对象
- 必须**跳过 JSON 字符串值内的花括号**（否则 `{"intent": "修复 {bug}"}` 会误判）
- JSON parse 异常时，原始返回值写入 `.ponyforge/logs/parse_errors/`

### 4.2 git 操作陷阱

- **空仓库无 HEAD**：`git diff HEAD` 之前先执行 `git rev-parse --verify HEAD` 预检
- **首次 commit 无 HEAD~1**：`git rev-parse --verify HEAD~1` 预检，不存在时跳过 post-hook diff 检查
- **git stash 恢复时机**：
  - 正常完成 → pop
  - SIGTERM 中断 → 不 pop
  - emergency commit 前 → 先 pop

### 4.3 文件匹配陷阱

- `findBlockInFile` 必须先做**空白归一化**再匹配
- 空 searchBlock → 返回 `EMPTY_SEARCH_BLOCK` 错误，防止海量候选
- 匹配到多处 → 返回所有候选行号

### 4.4 Node.js 弃用警告

- `punycode` 模块已弃用（`DEP0040`），但 openai SDK 仍在使用
- 这是 SDK 内部依赖，不影响功能，可忽略该警告

## 5. 测试规范

### 5.1 安全执行脚本

- 所有测试必须通过 `scripts/safe_runner.sh` 执行
- 白名单模式，只接受预定义子命令：`pytest`, `npm_test`, `node_check`, `npm_lint`, `eslint`
- 测试超时 120s，lint 超时 60s

### 5.2 测试套件不存在处理

- `NO_TEST_SUITE` 不计入连续失败
- 转为搭建测试验架

## 6. 部署规范

### 6.1 环境变量持久化

- 使用 `.env` 文件 + `dotenv` 包
- **不依赖** Shell session 环境变量（终端关闭后丢失）

### 6.2 调度配置

- Linux：systemd service + timer（每晚 23:00 启动）
- macOS：launchd plist（等价配置）
- 日志写入 `~/.ponyforge/logs/`，按日期轮转
