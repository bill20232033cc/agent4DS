# PonyForge Agent 运行规则

> 本文档定义了 PonyForge Coding Agent 的运行时行为约束，供人类开发者理解和 AI 代理遵循。

## 1. 架构概述

PonyForge 是 DeepSeek V4 Pro 驱动的 Coding Agent CLI，采用**单模型双角色**架构：

- **Planner**（`reasoning_effort=max`）：宏观阶段流转、任务拆解、工具路由
- **Executor**（`reasoning_effort=high`）：生成精确的 search_block/replace_block 代码块

## 2. 阶段状态机

Agent 严格按 5 个阶段顺序流转，不可跳跃：

| 阶段 | 允许操作 | 禁止操作 | 进入下一阶段条件 |
|------|----------|----------|------------------|
| **Phase0_RepoMap** | code_search, read_file, repo_map, git_status, advance_phase | 任何代码修改 | 无（直接进入 Phase1） |
| **Phase1_Anchor** | code_search, read_file, repo_map, propose_edit（仅限 `docs/*.md`）, advance_phase | 业务逻辑代码 | `docs/PRD.md` + `docs/ARCH.md` 已 commit |
| **Phase2_MVP** | 全部工具 | 无 | 测试验架已搭建 + 至少 PASS 一次 |
| **Phase3_Loops** | 全部工具 | 无 | lint→test→fix 子循环完成或达 3 次上限 |
| **Phase4_Deliver** | read_file, run_tests, run_lint, propose_edit（仅限 `tests/*` 和 `docs/*`） | 修改业务代码 | 无（终态） |

## 3. BLOCKED 状态

### 触发条件
- 连续 3 次测试 FAIL
- API 认证失败（401/403）
- 工具路径校验连续违规 3 次

### 恢复后行为
- 仅允许 `read_file`, `code_search`, `request_decision`
- 阶段回退到前一个安全检查点
- 所有阶段计数器重置为 0

### 阶段回退映射
| 触发 BLOCKED 时的阶段 | 回退到的阶段 |
|----------------------|--------------|
| Phase1_Anchor | Phase0_RepoMap |
| Phase2_MVP | Phase1_Anchor |
| Phase3_Loops | Phase2_MVP |
| Phase4_Deliver | Phase3_Loops |

## 4. 安全红线

### Shell 注入防范
- 所有 Shell 调用必须使用 `execFileSync(cmd, [arg1, arg2])` 参数数组模式
- **严禁**使用 `execSync(stringCommand)` 字符串拼接

### 路径逃逸防范
- 所有路径参数执行 `path.normalize()` + 项目根目录前缀 jail 校验
- 拒绝 `../` 穿越和绝对路径逃逸

### 文件写入安全
- 原子写入：临时文件写在目标同目录 → `fs.renameSync`
- **禁止**使用 `os.tmpdir()`（跨设备 rename 会抛 EXDEV 错误）
- 编辑前自动备份到 `.ponyforge/backups/<run_id>/<timestamp>/`

### 文件编码
- 自动检测编码（chardet + iconv-lite）
- 二进制文件（NULL 字节检测）标记为 `BINARY_UNSUPPORTED` 并拒绝编辑

## 5. 成本控制

### Token 预算
- 默认 `MAX_CONTEXT_TOKENS = 100000`
- 用量达 60% → 降级 `reasoning_effort` 从 max 到 high

### Thinking 成本控制
- `reasoning_tokens / completion_tokens > 5:1` → 自动降级
- 纯思考 3 轮无 tool call → 强制降级并追加"请立即给出具体行动"

## 6. 上下文压缩

- 保留最近 3 轮原始对话
- 更早历史通过 LLM 压缩为结构化摘要
- 摘要格式：Bullet-point，提取核心决策、错误模式
- `[UNRESOLVED]`（未解决错误）和 `[PENDING_DECISION]`（待确认决策）**永不压缩**

## 7. 崩溃恢复

### OwnerIdentity 三元组
- `pid` + `process_start_time` + `boot_id`
- 启动时扫描 `RUNNING` 状态的 run，不匹配的标记为 `UNSETTLED`

### Git 状态管理
- 工作区不干净 → `git stash` 保存现场
- 正常完成 → `git stash pop` 恢复用户修改
- 被中断（SIGTERM/SIGINT）→ 不 pop（避免冲突）
- emergency commit 前 → 先 pop stash，将用户修改一起提交

## 8. 编辑格式回退流程

1. search_block/replace_block 精确匹配 → 成功
2. search_block 匹配到多处 → 返回候选行号 + 上下文
3. search_block 未匹配 → 返回原始文件内容让 Executor 重新生成 diff
4. 仍失败 + 文件 ≤200 行 → fallback whole_file_overwrite
5. 超过 3 次冲突 → 转入 `request_decision`

## 9. 工具超时

| 工具 | 超时时间 |
|------|----------|
| run_tests | 120 秒 |
| run_lint | 60 秒 |
| request_decision | 60 秒（无响应则使用默认策略） |

## 10. Flaky Test 处理

- FAIL → 自动重跑 1 次 → PASS = 标记 FLAKY，FAIL = 确认计数
- `NO_TEST_SUITE` 不计入连续失败
