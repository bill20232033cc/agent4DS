## 4. 核心模块详解

### 4.1 run_agent.py - Agent 主入口

**主要职责**:
- AIAgent 类的实现，管理完整的 Agent 执行循环
- 协调工具调用、记忆管理、模型交互
- 处理错误、重试和上下文管理

**关键方法**:
```python
class AIAgent:
    def __init__(self, base_url=None, model=None, api_key=None, **kwargs):
        # 初始化配置、工具、记忆管理器等
    
    async def run_conversation(self, user_message, **kwargs):
        # 执行完整的对话循环
    
    async def _handle_tool_calls(self, tool_calls):
        # 处理工具调用
    
    async def _build_system_prompt(self):
        # 构建系统提示词（包含记忆、技能等）
```

### 4.2 agent/memory_manager.py - 记忆管理器

**核心功能**:
- 管理多个记忆提供者（内置 + 外部）
- 协调记忆的预取、同步和清理
- 防止记忆上下文污染模型输入

**关键接口**:
```python
class MemoryManager:
    def __init__(self):
        self._providers = []  # 记忆提供者列表
        self._has_external = False
    
    def add_provider(self, provider):
        # 注册提供者（最多一个外部提供者）
    
    def prefetch_all(self, query: str) -> str:
        # 从所有提供者预取相关记忆
    
    def sync_all(self, user_msg, assistant_response):
        # 同步所有提供者的记忆
    
    def build_system_prompt(self) -> str:
        # 构建系统提示词中的记忆部分
```

### 4.3 agent/memory_provider.py - 记忆提供者抽象基类

**设计模式**:
- 抽象基类，定义所有记忆提供者的接口
- 内置提供者必须实现所有方法
- 外部提供者可以选择性实现

**关键方法**:
```python
class MemoryProvider(ABC):
    @property
    def name(self) -> str:
        # 提供者名称
    
    def is_available(self) -> bool:
        # 检查是否可用
    
    def initialize(self, session_id: str, **kwargs):
        # 初始化会话
    
    def prefetch(self, query: str, **kwargs) -> str:
        # 预取相关记忆
    
    def sync_turn(self, user_msg, assistant_response):
        # 同步回合记忆
```

### 4.4 hermes_cli/main.py - CLI 主入口

**命令架构**:
```python
# 主要命令组
- hermes                     # 交互式聊天
- hermes model              # 管理模型
- hermes gateway            # 管理消息网关
- hermes setup              # 设置向导
- hermes cron               # 定时任务管理
- hermes doctor             # 诊断工具
- hermes skills             # 技能管理
```

### 4.5 tools/registry.py - 工具注册中心

**注册机制**:
```python
# 工具注册示例
from tools.registry import registry

registry.register(
    name="file_read",
    toolset="file_operations",
    schema={
        "type": "function",
        "function": {
            "name": "file_read",
            "description": "Read a file",
            "parameters": {...}
        }
    },
    handler=file_read_handler,
    check_fn=lambda: True,
    emoji="📄"
)
```

---

## 5. 配置文件结构

### 5.1 config.yaml 配置

```yaml
# 核心配置
hermes_home: "~/.hermes"
providers:
  openrouter:
    api_key: ${OPENROUTER_API_KEY}
  moonshot:
    api_key: ${MOONSHOT_API_KEY}

# 模型设置
models:
  default: "openrouter:claude-3.5-sonnet"
  providers:
    openrouter:
      base_url: "https://openrouter.ai/api/v1"
    moonshot:
      base_url: "https://api.moonshot.cn/v1"

# 工具集配置
toolsets:
  enabled:
    - file_operations
    - web_search
    - memory_tools
  disabled:
    - dangerous_commands

# 记忆配置
memory:
  provider: "builtin"  # 或 "honcho"
  builtin:
    max_memory_entries: 1000
```

### 5.2 .env 环境变量

```bash
# API Keys
OPENROUTER_API_KEY=sk-or-...
MOONSHOT_API_KEY=sk-...
OPENAI_API_KEY=sk-...

# 配置
HERMES_HOME=~/.hermes
HERMES_PROFILE=default

# 网关
TELEGRAM_BOT_TOKEN=...
DISCORD_BOT_TOKEN=...
```

### 5.3 目录结构

```
~/.hermes/
├── config.yaml                    # 主配置文件
├── .env                           # 环境变量
├── memories/
│   ├── MEMORY.md                  # 系统记忆
│   ├── USER.md                    # 用户记忆
│   └── USER.md.lock               # 锁文件
├── logs/
│   ├── agent.log                  # Agent 日志
│   ├── gateway.log                # 网关日志
│   └── errors.log                 # 错误日志
├── skills/                        # 用户技能
│   ├── apple/                     # Apple 相关技能
│   ├── creative/                  # 创意技能
│   ├── mlops/                     # MLOps 技能
│   └── ...
├── sessions/                      # 会话数据
│   └── sessions.json
├── pairing/                       # 平台配对数据
└── state.db                       # SQLite 状态数据库
```

---

## 6. 工具系统

### 6.1 内置工具分类

| 工具类别 | 主要工具 | 描述 |
|----------|----------|------|
| **文件操作** | `file_read`, `file_write`, `file_delete`, `file_list` | 文件系统操作 |
| **终端操作** | `shell_command`, `terminal_control` | 执行 shell 命令 |
| **浏览器** | `browser_open`, `browser_click`, `browser_scrape` | 浏览器自动化 |
| **网络工具** | `web_search`, `http_request` | 网络请求 |
| **记忆工具** | `memory_add`, `memory_search`, `memory_clear` | 记忆管理 |
| **定时任务** | `cron_add`, `cron_list`, `cron_remove` | 定时任务管理 |
| **技能工具** | `skill_create`, `skill_execute`, `skill_list` | 技能管理 |

### 6.2 工具集管理

```python
# 工具集定义
TOOLSETS = {
    "file_operations": {
        "tools": ["file_read", "file_write", "file_delete", "file_list"],
        "description": "Basic file operations",
        "emoji": "📁"
    },
    "web_tools": {
        "tools": ["web_search", "http_request"],
        "description": "Web browsing and requests",
        "emoji": "🌐"
    }
}
```

---

## 7. 技能系统

### 7.1 技能结构

```
skills/
├── dogfood/                    # 示例技能
│   ├── SKILL.md               # 技能描述
│   └── __init__.py            # 技能代码
├── mcp/                       # MCP 技能
│   ├── DESCRIPTION.md         # 描述
│   └── __init__.py            # MCP 集成
└── creative/                  # 创意技能
    ├── ascii-art/             # ASCII 艺术
    ├── p5js/                  # p5.js 创意编程
    └── ...
```

### 7.2 技能示例 (SKILL.md)

```markdown
# 技能名称: ASCII Art

## 描述
Create ASCII art from text or images

## 命令
`/ascii-art [text]`

## 参数
- `text`: The text to convert to ASCII art

## 示例
`/ascii-art Hello World`

## 依赖
- Python: pillow, ascii-magic
```

---

## 8. 消息网关

### 8.1 支持的平台

| 平台 | 适配器文件 | 协议 | 状态 |
|------|------------|------|------|
| Telegram | `gateway/platforms/telegram.py` | Webhooks/Long polling | ✅ |
| Discord | `gateway/platforms/discord.py` | WebSocket | ✅ |
| Slack | `gateway/platforms/slack.py` | Events API | ✅ |
| WhatsApp | `gateway/platforms/whatsapp.py` | WebSocket | ✅ |
| Email | `gateway/platforms/email.py` | SMTP/IMAP | ✅ |
| SMS | `gateway/platforms/sms.py` | Twilio | ✅ |
| WeCom | `gateway/platforms/wecom.py` | 企业微信 | ✅ |

### 8.2 网关架构

```
┌─────────────────────────────────────────────────┐
│               Gateway (gateway/run.py)          │
├─────────────────────────────────────────────────┤
│  多平台消息路由：                                  │
│  - 接收消息 → 平台适配器 → 统一格式                │
│  - 调用 AIAgent 处理消息                          │
│  - 发送响应 → 平台适配器 → 返回给用户              │
│                                                │
│  平台适配器接口:                                 │
│  class PlatformAdapter(ABC):                    │
│      async def start(self):                     │
│      async def stop(self):                      │
│      async def send_message(self, user, text):  │
│      async def receive_messages(self):          │
└─────────────────────────────────────────────────┘
```

---

## 9. 定时任务系统

### 9.1 Cron 配置

```yaml
# ~/.hermes/cron/jobs.yaml
jobs:
  - name: "daily_report"
    schedule: "0 9 * * *"  # 每天 9:00
    command: "Generate daily report"
    platform: "telegram"   # 发送到 Telegram
    users: ["@username"]   # 接收用户
  
  - name: "backup_database"
    schedule: "0 2 * * *"  # 每天 2:00
    command: "Backup the database to S3"
    silent: true           # 静默执行
```

### 9.2 调度器实现

```python
# cron/scheduler.py
class CronScheduler:
    def __init__(self):
        self.jobs = []
        self.running = False
    
    def add_job(self, job_config):
        # 添加定时任务
    
    def start(self):
        # 启动调度器
    
    def stop(self):
        # 停止调度器
    
    async def _run_job(self, job):
        # 执行任务
        # 1. 创建 Agent 实例
        # 2. 执行命令
        # 3. 发送结果到指定平台
```

---

## 10. 部署选项

### 10.1 本地部署

```bash
# 安装
curl -fsSL https://raw.githubusercontent.com/NousResearch/hermes-agent/main/scripts/install.sh | bash

# 启动
hermes setup    # 首次设置
hermes          # 启动 CLI
hermes gateway start  # 启动消息网关
```

### 10.2 Docker 部署

```dockerfile
# Dockerfile
FROM python:3.11-slim
WORKDIR /app
COPY . .
RUN pip install -e ".[all]"
CMD ["hermes", "gateway", "start"]
```

### 10.3 云部署选项

| 平台 | 配置 | 成本 |
|------|------|------|
| **VPS ($5/月)** | 直接安装 | 低 |
| **Modal** | Serverless, 按需计费 | 极低（空闲时几乎免费） |
| **Daytona** | Serverless 环境 | 低 |
| **GPU 集群** | 用于训练/推理 | 高 |

---

## 11. API 集成

### 11.1 支持的模型提供商

| 提供商 | 配置键 | 示例模型 | 状态 |
|--------|--------|----------|------|
| OpenRouter | `openrouter` | `claude-3.5-sonnet` | ✅ |
| Moonshot | `moonshot` | `kimi-k2.5` | ✅ |
| OpenAI | `openai` | `gpt-4o` | ✅ |
| Anthropic | `anthropic` | `claude-3.5-sonnet` | ✅ |
| NVIDIA NIM | `nim` | `nemotron-70b` | ✅ |
| 自定义端点 | `custom` | 任何 OpenAI 兼容 API | ✅ |

### 11.2 模型切换命令

```bash
# 查看可用模型
hermes model list

# 切换模型
hermes model set openrouter:claude-3.5-sonnet
hermes model set moonshot:kimi-k2.5
hermes model set openai:gpt-4o

# 设置默认模型
hermes config set models.default "moonshot:kimi-k2.5"
```

---

## 12. 开发指南

### 12.1 开发环境设置

```bash
# 克隆仓库
git clone https://github.com/NousResearch/hermes-agent.git
cd hermes-agent

# 安装 uv
curl -LsSf https://astral.sh/uv/install.sh | sh

# 创建虚拟环境
uv venv venv
source venv/bin/activate

# 安装开发依赖
uv pip install -e ".[all,dev]"

# 运行测试
./scripts/run_tests.sh

# 启动开发版本
./hermes
```

### 12.2 添加新工具

1. **创建工具文件** (`tools/my_tool.py`):
```python
from tools.registry import registry

def my_tool_handler(param1: str, param2: int) -> str:
    """工具处理函数"""
    return f"Result: {param1} - {param2}"

registry.register(
    name="my_tool",
    toolset="custom",
    schema={
        "type": "function",
        "function": {
            "name": "my_tool",
            "description": "My custom tool",
            "parameters": {
                "type": "object",
                "properties": {
                    "param1": {"type": "string"},
                    "param2": {"type": "integer"}
                }
            }
        }
    },
    handler=my_tool_handler,
    check_fn=lambda: True,
    emoji="🔧"
)
```

2. **工具将自动被发现和注册**

### 12.3 添加新技能

1. **创建技能目录** (`skills/my_skill/`):
```
skills/my_skill/
├── SKILL.md      # 技能文档
├── __init__.py   # 技能实现
└── config.json   # 配置（可选）
```

2. **实现技能**:
```python
# __init__.py
from skills_hub import register_skill

@register_skill(
    name="my_skill",
    description="My custom skill",
    commands=["mycommand"]
)
def execute_skill(context, args):
    """技能执行函数"""
    return "Skill executed successfully"
```

---

## 13. 故障排除

### 13.1 常见问题

| 问题 | 解决方案 |
|------|----------|
| **模型连接失败** | 检查 API 密钥、网络连接、代理设置 |
| **工具不可用** | 运行 `hermes doctor` 检查依赖 |
| **记忆不工作** | 检查记忆提供者配置、文件权限 |
| **网关无法启动** | 检查平台令牌、端口占用、防火墙 |
| **性能问题** | 检查模型配置、上下文长度、工具集 |

### 13.2 诊断命令

```bash
# 检查系统状态
hermes doctor

# 查看日志
tail -f ~/.hermes/logs/agent.log
tail -f ~/.hermes/logs/gateway.log

# 检查配置
hermes config show

# 检查工具可用性
hermes tools check

# 检查记忆系统
hermes memory status
```

---

## 14. 扩展资源

### 14.1 官方文档
- [官方文档](https://hermes-agent.nousresearch.com/docs/)
- [GitHub 仓库](https://github.com/NousResearch/hermes-agent)
- [Discord 社区](https://discord.gg/NousResearch)

### 14.2 相关项目
- [OpenClaw](https://github.com/OpenClaw/OpenClaw) - 前身项目
- [MCP](https://modelcontextprotocol.io/) - 模型上下文协议
- [Honcho AI](https://honchoai.com/) - 记忆系统

### 14.3 技能中心
- [AgentSkills.io](https://agentskills.io/) - 社区技能共享平台

---

## 15. 总结

Hermes Agent 是一个功能强大、可扩展的 AI Agent 框架，具有以下特点：

1. **模块化架构** - 清晰的责任分离，易于维护和扩展
2. **多平台支持** - 统一的接口支持多种通信平台
3. **自学习能力** - 内置的技能创建和记忆系统
4. **灵活部署** - 支持从本地到云端的多种部署方式
5. **丰富的工具集** - 40+ 内置工具，支持自定义扩展
6. **活跃的社区** - 持续的开发和更新

通过深入了解项目结构，开发者可以：
- 定制化 Agent 行为
- 添加新的工具和技能
- 集成新的模型提供商
- 扩展新的消息平台
- 优化性能和资源使用

---

*最后更新: 2026-04-24*  
*基于 Hermes Agent v0.11.0 分析*