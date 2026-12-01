#!/usr/bin/env bash
# Stop the llama-server started by start-local-server.sh.
# LOCAL_* wins over the historical INKLING_* aliases; both are optional.
set -uo pipefail

PORT=${LOCAL_PORT:-${INKLING_PORT:-8080}}
MODEL=${LOCAL_MODEL:-${INKLING_MODEL:-/data/llm/qwen/Qwen3.5-4B-Q4_K_M.gguf}}
LOG=${LOCAL_LOG:-${INKLING_LOG:-${MODEL%/*}/server.log}}
PIDFILE=${LOG%.*}.pid

if [ -f "$PIDFILE" ]; then
	PID=$(cat "$PIDFILE")
	if kill -0 "$PID" 2>/dev/null; then
		kill "$PID"
		echo "stopped pid=$PID"
	else
		echo "already-stopped pid=$PID"
	fi
	rm -f "$PIDFILE"
else
	echo "no pidfile $PIDFILE"
fi
