#!/bin/zsh
set -e

SCRIPT_DIR="${0:A:h}"
PORT=8765

cd "$SCRIPT_DIR"

if ! command -v python3 >/dev/null 2>&1; then
  osascript -e 'display dialog "未找到 Python 3，无法启动本地网页服务。" buttons {"好"} default button 1'
  exit 1
fi

open "http://127.0.0.1:${PORT}"
echo "门店 SKU 容量协作工作台已启动"
echo "地址：http://127.0.0.1:${PORT}"
echo "关闭此终端窗口即可停止服务。"
python3 -m http.server "$PORT" --bind 127.0.0.1
