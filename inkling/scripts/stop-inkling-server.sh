#!/usr/bin/env bash
# Stop the local Qwen llama-server started by start-inkling-server.sh.
set -uo pipefail

PORT=${INKLING_PORT:-8080}
MODEL=${INKLING_MODEL:-/data/llm/qwen/Qwen3.5-4B-Q4_K_M.gguf}
LOG=${INKLING_LOG:-${MODEL%/*}/server.log}
PIDFILE=${LOG%.*}.pid

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
	kill "$(cat "$PIDFILE")" 2>/dev/null
	rm -f "$PIDFILE"
	echo "stopped"
	exit 0
fi

# No pidfile (started by hand): match the binary + model instead.
if pkill -f "llama-server.*$(basename "$MODEL")"; then
	echo "stopped"
else
	echo "not-running"
fi
