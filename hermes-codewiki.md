# Hermes Agent - CodeWiki

> **版本**: 0.11.0  
> **作者**: Nous Research  
> **许可证**: MIT  
> **项目路径**: `/Users/maomao/.hermes/hermes-agent/`

---

## 📋 目录

1. [项目概述](#项目概述)
2. [架构概览](#架构概览)
3. [核心模块详解](#核心模块详解)
4. [工具系统](#工具系统)
5. [记忆系统](#记忆系统)
6. [网关与消息平台](#网关与消息平台)
7. [CLI 命令体系](#cli-命令体系)
8. [配置与扩展](#配置与扩展)
9. [开发指南](#开发指南)

---

## 项目概述

Hermes Agent 是由 Nous Research 开发的**自改进型 AI Agent**，具有以下核心特性：

- 🧠 **闭环学习**: 从经验中创建技能，在使用过程中自我改进
- 💾 **持久记忆**: 跨会话的记忆保持，支持用户画像建模
- 🔧 **工具调用**: 40+ 内置工具，支持 MCP 协议扩展
- 🌐 **多平台**: CLI、Telegram、Discord、Slack、WhatsApp、Signal、Email
- ☁️ **随处运行**: 本地、Docker、SSH、Daytona、Modal、Singularity
- 🔍 **会话搜索**: FTS5 全文搜索 + LLM 摘要，实现跨会话回忆

### 技术栈

| 类别 | 技术 |
|------|------|
| 语言 | Python 3.11+ |
| 核心依赖 | OpenAI, Anthropic, Pydantic, Rich, Prompt Toolkit |
| 前端 | React + TypeScript (TUI/Web) |
| 构建 | uv (Python 包管理), Nix (可选) |
| 终端 | 支持 6 种后端 (local/Docker/SSH/Daytona/Modal/Singularity) |

---

## 架构概览

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           Hermes Agent 架构图                                │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐                  │
│  │   CLI TUI    │    │   Gateway    │    │    ACP       │  ← 入口层        │
│  │  (hermes)    │    │ (消息平台)    │    │ (编辑器)     │                  │
│  └──────┬───────┘    └──────┬───────┘    └──────┬───────┘                  │
│         │                   │                   │                          │
│         └───────────────────┼───────────────────┘                          │
│                             ▼                                              │
│  ┌─────────────────────────────────────────────────────────────┐          │
│  │                      AIAgent (run_agent.py)                  │          │
│  │  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐  │          │
│  │  │ MemoryManager│  │ Tool Registry│  │   Model Adapter     │  │          │
│  │  │  (记忆管理)  │  │  (工具注册)  │  │  (多模型支持)       │  │          │
│  │  └─────────────┘  └─────────────┘  └─────────────────────┘  │          │
│  └─────────────────────────────────────────────────────────────┘          │
│                             │                                              │
│         ┌───────────────────┼───────────────────┐                         │
│         ▼                   ▼                   ▼                         │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐                │
│  │ Builtin Tools│    │  MCP Tools   │    │   Skills     │  ← 能力层      │
│  │  (40+ 工具)  │    │ (外部扩展)   │    │  (技能系统)   │                │
│  └──────────────┘    └──────────────┘    └──────────────┘                │
│                                                                             │
│  ┌─────────────────────────────────────────────────────────────┐          │
│  │                      Storage Layer                          │          │
│  │  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────┐   │          │
│  │  │ MEMORY.md│ │ USER.md  │ │ SQLite   │ │ Vector Store │   │          │
│  │  │(对话记忆) │ │(用户画像)│ │(状态/会话)│ │(向量检索)   │   │          │
│  │  └──────────┘ └──────────┘ └──────────┘ └──────────────┘   │          │
│  └─────────────────────────────────────────────────────────────┘          │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 核心模块详解

### 1. Agent 核心 (`agent/`)

#### 1.1 `run_agent.py` - 主 Agent 编排器

**职责**: AI Agent 的主入口，处理对话循环、工具调用、模型交互

**核心类**:
```python
class AIAgent:
    """主 Agent 类，负责对话循环和工具调用"""
    
    def __init__(self, base_url: str, model: str, ...):
        # 初始化模型客户端、记忆管理器、工具注册表
        
    def run_conversation(self, user_message: str) -> str:
        """运行单轮对话，自动处理工具调用循环"""
        
    def _call_model(self, messages: List[Dict]) -> ModelResponse:
        """调用 LLM API，支持多提供商"""
```

**关键流程**:
1. 接收用户输入
2. 构建系统提示词（含记忆上下文）
3. 调用 LLM 获取响应
4. 如包含工具调用 → 执行工具 → 将结果返回给 LLM
5. 循环直到获得最终文本响应
6. 同步记忆存储

#### 1.2 `agent/memory_manager.py` - 记忆管理器

**职责**: 协调内置记忆提供者和外部插件记忆提供者

```python
class MemoryManager:
    """记忆管理器 - 支持多提供者架构"""
    
    def __init__(self):
        self._providers: List[MemoryProvider] = []
        
    def add_provider(self, provider: MemoryProvider):
        """注册记忆提供者（内置 + 最多一个外部）"""
        
    def prefetch(self, query: str) -> str:
        """预取相关记忆上下文"""
        
    def sync_turn(self, user_msg: str, assistant_response: str):
        """同步本轮对话到记忆存储"""
```

**记忆提供者接口**:
```python
class MemoryProvider(ABC):
    @abstractmethod
    def prefetch(self, query: str) -> str:
        """召回相关上下文"""
        
    @abstractmethod
    def sync_turn(self, user_msg: str, asst_response: str):
        """写入新记忆"""
```

#### 1.3 `agent/memory_provider.py` - 记忆提供者抽象基类

**内置实现**:
- `BuiltinMemoryProvider`: 基于 Markdown 文件的本地记忆
- `HonchoMemoryProvider`: Honcho AI 集成（用户建模）
- `HindsightMemoryProvider`: Hindsight 记忆增强

#### 1.4 其他关键模块

| 模块 | 职责 |
|------|------|
| `agent/prompt_builder.py` | 系统提示词构建 |
| `agent/model_metadata.py` | 模型元数据、Token 估算 |
| `agent/context_compressor.py` | 上下文压缩 |
| `agent/retry_utils.py` | 重试逻辑、退避策略 |
| `agent/error_classifier.py` | API 错误分类 |

---

### 2. CLI 系统 (`hermes_cli/`)

#### 2.1 `hermes_cli/main.py` - CLI 入口

**命令体系**:
```bash
hermes                    # 交互式聊天 (TUI)
hermes model              # 选择模型提供商
hermes tools              # 配置启用工具
hermes gateway            # 消息网关管理
hermes setup              # 设置向导
hermes cron               # 定时任务
hermes doctor             # 诊断检查
hermes honcho             # Honcho 记忆配置
hermes sessions browse    # 会话浏览器
```

#### 2.2 关键子模块

| 模块 | 职责 |
|------|------|
| `commands.py` | 命令实现 |
| `config.py` | 配置管理 |
| `models.py` | 模型选择 UI |
| `curses_ui.py` | TUI 界面 |
| `web_server.py` | Web 配置界面 |

---

### 3. 工具系统 (`tools/`)

#### 3.1 `tools/registry.py` - 工具注册中心

**自注册机制**:
```python
# 工具文件在模块级别自注册
from tools.registry import registry

@registry.register(
    name="file_read",
    toolset="filesystem",
    schema={...},
    requires_env=[],
)
def file_read(path: str) -> str:
    """读取文件内容"""
```

**注册表 API**:
```python
class ToolRegistry:
    def register(self, name, toolset, schema, handler, ...)
    def get_tool(self, name: str) -> ToolEntry
    def discover_builtin_tools() -> List[str]
    def dispatch(self, name: str, args: dict) -> str
```

#### 3.2 `model_tools.py` - 工具编排层

**职责**: 协调工具注册表，为 Agent 提供统一的工具调用接口

```python
def