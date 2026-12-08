#!/usr/bin/env bash
# BSVInfo lifecycle helper used by /data/boot.sh and dev-manager.
set -euo pipefail

HERE="$(cd -- "$(dirname -- "$0")" && pwd)"
PORT="${BSVINFO_PORT:-30245}"
HOST="${BSVINFO_HOST:-127.0.0.1}"
LOG="/data/logs/bsvinfo.log"
PID_FILE="/data/dev/run/bsvinfo.pid"

log() {
  local message="$*"
  local timestamp
  timestamp="$(date '+%F %T')"
  mkdir -p "$(dirname "$LOG")"
  echo "[$timestamp] $message" | tee -a "$LOG"
}

read_pid() {
  [ -r "$PID_FILE" ] || return 1
  local pid
  pid="$(cat "$PID_FILE")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  [ "$(readlink "/proc/$pid/cwd" 2>/dev/null || true)" = "$HERE" ] || return 1
  tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q 'server/index.js' || return 1
  echo "$pid"
}

build_if_needed() {
  if [ ! -d "$HERE/node_modules" ]; then
    log "ERROR: node_modules 不存在，请先在 $HERE 执行 npm ci"
    return 1
  fi

  local needs_build=0
  if [ ! -f "$HERE/dist/index.html" ]; then
    needs_build=1
  elif find "$HERE/src" "$HERE/index.html" "$HERE/vite.config.mjs" "$HERE/package.json" "$HERE/package-lock.json" -newer "$HERE/dist/index.html" -print -quit 2>/dev/null | grep -q .; then
    needs_build=1
  fi

  if [ "$needs_build" -eq 1 ]; then
    log "构建 BSVInfo 前端 ..."
    (cd "$HERE" && npm run build) >>"$LOG" 2>&1 || {
      log "ERROR: BSVInfo 构建失败，详见 $LOG"
      return 1
    }
  fi
}

boot() {
  mkdir -p "$(dirname "$PID_FILE")"
  build_if_needed

  local pid
  if pid="$(read_pid)"; then
    if curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
      log "BSVInfo 已在运行 (pid=$pid, 127.0.0.1:$PORT)"
      return 0
    fi
    log "BSVInfo 进程存在但健康检查失败，停止后重启 (pid=$pid)"
    stop
  fi

  if ss -H -ltnp "sport = :$PORT" 2>/dev/null | grep -q "127.0.0.1:$PORT "; then
    log "ERROR: 127.0.0.1:$PORT 已被其他进程占用"
    return 1
  fi

  log "启动 BSVInfo (127.0.0.1:$PORT) ..."
  (
    cd "$HERE"
    node_args=()
    if [ -f "$HERE/.env" ]; then
      node_args+=(--env-file="$HERE/.env")
    fi
    exec env HOST="$HOST" PORT="$PORT" NODE_ENV=production \
      WOC_REQUEST_INTERVAL_MS="${WOC_REQUEST_INTERVAL_MS:-1000}" \
      node "${node_args[@]}" server/index.js
  ) >>"$LOG" 2>&1 &
  pid=$!
  echo "$pid" > "$PID_FILE"
  chmod 600 "$PID_FILE"

  for ((i=1; i<=30; i++)); do
    if ! kill -0 "$pid" 2>/dev/null; then
      rm -f "$PID_FILE"
      log "ERROR: BSVInfo 启动后退出，详见 $LOG"
      return 1
    fi
    if curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
      log "BSVInfo 已就绪 (pid=$pid, http://127.0.0.1:$PORT)"
      return 0
    fi
    sleep 1
  done

  log "ERROR: BSVInfo 30s 后仍未就绪，详见 $LOG"
  return 1
}

stop() {
  local pid
  if ! pid="$(read_pid)"; then
    rm -f "$PID_FILE"
    if ss -H -ltnp "sport = :$PORT" 2>/dev/null | grep -q "127.0.0.1:$PORT "; then
      log "ERROR: 端口 $PORT 被未注册进程占用，拒绝停止"
      return 1
    fi
    log "BSVInfo 未运行"
    return 0
  fi

  log "停止 BSVInfo (pid=$pid) ..."
  kill -TERM "$pid"
  for ((i=1; i<=150; i++)); do
    if ! kill -0 "$pid" 2>/dev/null; then
      rm -f "$PID_FILE"
      log "BSVInfo 已停止"
      return 0
    fi
    sleep 0.1
  done
  log "ERROR: BSVInfo 未在 15s 内退出"
  return 1
}

status() {
  local pid
  if pid="$(read_pid)"; then
    echo "BSVInfo UP pid=$pid url=http://127.0.0.1:$PORT"
  else
    echo "BSVInfo DOWN"
    return 1
  fi
}

case "${1:-boot}" in
  boot|start) boot ;;
  stop) stop ;;
  restart) stop; boot ;;
  status) status ;;
  *) echo "Usage: $0 [boot|start|stop|restart|status]" >&2; exit 1 ;;
esac
