#!/usr/bin/env bash
# Start any llama.cpp llama-server in the background and return.
# Defaults match the tested Qwen3.5-4B setup; every value is overridable.
# The historical INKLING_* names remain accepted as fallbacks for existing
# installations (LOCAL_* wins when both are set).
#
# Prints one status line the pi extension parses:
#   already-running | starting pid=N | launched pid=N | failed ...
#
#   LOCAL_LLAMA_DIR   llama.cpp build directory (contains llama-server)
#   LOCAL_MODEL       path to the .gguf file
#   LOCAL_PORT        port to listen on (default 8080)
#   LOCAL_CTX         context tokens (default 32768)
#   LOCAL_VK_DEVICE   Vulkan device index (default 1 = the NVIDIA GPU)
set -uo pipefail

LLAMA_DIR=${LOCAL_LLAMA_DIR:-${INKLING_LLAMA_DIR:-/data/llm/llama.cpp/llama-b12674}}
MODEL=${LOCAL_MODEL:-${INKLING_MODEL:-/data/llm/qwen/Qwen3.5-4B-Q4_K_M.gguf}}
PORT=${LOCAL_PORT:-${INKLING_PORT:-8080}}
CTX=${LOCAL_CTX:-${INKLING_CTX:-32768}}
VK_DEVICE=${LOCAL_VK_DEVICE:-${INKLING_VK_DEVICE:-1}}
LOG=${LOCAL_LOG:-${INKLING_LOG:-${MODEL%/*}/server.log}}
PIDFILE=${LOG%.*}.pid
BASE_URL="http://127.0.0.1:$PORT"

if curl -fsS --max-time 2 "$BASE_URL/health" >/dev/null 2>&1; then
	echo "already-running"
	exit 0
fi

if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
	echo "starting pid=$(cat "$PIDFILE")"
	exit 0
fi

if [ ! -x "$LLAMA_DIR/llama-server" ] || [ ! -f "$MODEL" ]; then
	echo "failed missing $LLAMA_DIR/llama-server or $MODEL"
	exit 1
fi

export LD_LIBRARY_PATH="$LLAMA_DIR"
export GGML_VK_VISIBLE_DEVICES="$VK_DEVICE"
cd "$LLAMA_DIR" || { echo "failed cannot enter $LLAMA_DIR"; exit 1; }

# setsid + nohup: the server must outlive the pi process that started it.
# --reasoning off matches the non-thinking config in models.json.example; a
# different model may need different flags, override the script in that case.
setsid nohup ./llama-server \
	-m "$MODEL" \
	--jinja --reasoning off \
	--temp 0.7 --top-p 0.8 --top-k 20 --min-p 0 \
	-c "$CTX" -ngl auto --fit on --fit-target 512 -np 1 \
	-b 512 -ub 256 -ctk q8_0 -ctv q8_0 -t 4 \
	--host 127.0.0.1 --port "$PORT" \
	>"$LOG" 2>&1 </dev/null &

echo $! >"$PIDFILE"
echo "launched pid=$(cat "$PIDFILE")"
