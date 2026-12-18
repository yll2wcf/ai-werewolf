#!/usr/bin/env bash
# 一次性环境准备：Node 依赖 + 语音合成用的 Python 虚拟环境（edge-tts）
set -euo pipefail
cd "$(dirname "$0")/.."
npm install
if [ ! -x .venv/bin/python ]; then python3 -m venv .venv; fi
.venv/bin/pip install -q --upgrade edge-tts
echo "✅ 环境就绪：npm run dev 启动开发模式"
