#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA="$HOME/.local/share/doubao-work-gui"
PORT="${DOUBAO_GUI_PORT:-3788}"
URL="http://127.0.0.1:$PORT"
PIDFILE="$DATA/server.pid"
mkdir -p "$DATA"

if [ "$1" = "stop" ]; then
  if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
    kill "$(cat "$PIDFILE")" && echo "已停止豆包工作服务"
  else
    pkill -f "$DIR/server.mjs" 2>/dev/null || true
    echo "服务未在运行"
  fi
  rm -f "$PIDFILE"
  exit 0
fi

find_node() {
  local c
  for c in "$HOME/.workbuddy/binaries/node/versions/"*/bin/node "$HOME/.nvm/versions/node/"*/bin/node; do
    if [ -x "$c" ]; then echo "$c"; return 0; fi
  done
  if command -v node >/dev/null 2>&1; then command -v node; return 0; fi
  for c in /usr/local/bin/node /usr/bin/node /opt/node*/bin/node; do
    if [ -x "$c" ]; then echo "$c"; return 0; fi
  done
  return 1
}
NODE="$(find_node || true)"
if [ -z "$NODE" ]; then
  echo "未找到 Node.js（需要 18 或更高版本）。请先安装 nodejs。"
  exit 1
fi
export PATH="$(dirname "$NODE"):$HOME/.local/bin:$PATH"

if ! curl -s -o /dev/null --max-time 1 "$URL/api/health"; then
  if [ -f "$PIDFILE" ]; then kill "$(cat "$PIDFILE")" 2>/dev/null || true; fi
  DOUBAO_GUI_PORT="$PORT" nohup "$NODE" "$DIR/server.mjs" > "$DATA/server.log" 2>&1 &
  echo $! > "$PIDFILE"
  for i in $(seq 1 40); do
    curl -s -o /dev/null --max-time 1 "$URL/api/health" && break
    sleep 0.2
  done
fi

if ! curl -s -o /dev/null --max-time 1 "$URL/api/health"; then
  echo "豆包工作服务启动失败，日志：$DATA/server.log"
  tail -n 5 "$DATA/server.log" 2>/dev/null || true
  exit 1
fi

open_app() {
  local b
  for b in google-chrome google-chrome-stable chromium chromium-browser microsoft-edge brave-browser; do
    if command -v "$b" >/dev/null 2>&1; then
      "$b" --app="$URL" --class=DoubaoWork --user-data-dir="$DATA/browser-profile" --no-first-run >/dev/null 2>&1 &
      return 0
    fi
  done
  return 1
}

if [ "$1" = "--browser" ]; then
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 & else echo "请在浏览器打开 $URL"; fi
  exit 0
fi
if ! open_app; then
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 & else echo "请在浏览器打开 $URL"; fi
fi
