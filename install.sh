#!/usr/bin/env bash
set -euo pipefail

echo "=== PonyForge Environment Setup ==="

if ! command -v node &>/dev/null; then
  echo "ERROR: Node.js 18+ is required. Install from https://nodejs.org"
  exit 1
fi

NODE_VERSION=$(node -v | sed 's/v//' | cut -d. -f1)
if [ "$NODE_VERSION" -lt 18 ]; then
  echo "ERROR: Node.js 18+ required, found $(node -v)"
  exit 1
fi

for cmd in git rg; do
  if ! command -v "$cmd" &>/dev/null; then
    echo "WARNING: '$cmd' not found. Please install it."
  fi
done

npm install openai dotenv chardet iconv-lite

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from template. Please edit DEEPSEEK_API_KEY."
fi

chmod +x scripts/safe_runner.sh

mkdir -p .ponyforge/backups .ponyforge/logs/parse_errors .ponyforge/state

if [ ! -d .git ]; then
  git init
fi

echo "=== Setup Complete ==="
echo "Next: Edit .env with your DEEPSEEK_API_KEY"
echo "Then: node ponyforge.mjs --help"
