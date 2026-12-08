#!/bin/zsh
cd "$(dirname "$0")"

if [[ -x .venv/bin/python ]]; then
  .venv/bin/python platform_server.py
elif command -v python3 >/dev/null 2>&1; then
  python3 platform_server.py
elif command -v python >/dev/null 2>&1; then
  python platform_server.py
else
  osascript -e 'display dialog "未检测到 Python 3。请先安装 Python 3，或改用截图、录屏和导出摘要查看平台结果。" buttons {"OK"} default button 1'
  exit 1
fi
