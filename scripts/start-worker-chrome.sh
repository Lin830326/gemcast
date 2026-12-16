#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-0}"
PROFILE_DIR="${PROFILE_DIR:-}"
CHROME_PATH="${CHROME_PATH:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)
      PORT="$2"
      shift 2
      ;;
    --profile-dir)
      PROFILE_DIR="$2"
      shift 2
      ;;
    --chrome-path)
      CHROME_PATH="$2"
      shift 2
      ;;
    *)
      echo "Unknown argument: $1" >&2
      echo "Usage: $0 [--port 0] [--profile-dir PATH] [--chrome-path PATH]" >&2
      exit 1
      ;;
  esac
done

OS_NAME="$(uname -s)"
if [[ -z "$PROFILE_DIR" ]]; then
  if [[ "$OS_NAME" == "Darwin" ]]; then
    PROFILE_DIR="$HOME/Library/Application Support/GeminiWorkerChrome"
  else
    PROFILE_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/GeminiWorkerChrome"
  fi
fi

# 1. Hard-block default daily browser and Desktop Gemini profiles
LOWER_PROFILE="$(printf '%s' "$PROFILE_DIR" | tr '[:upper:]' '[:lower:]')/"
for banned in \
  "/library/application support/google/chrome/" \
  "/library/application support/chromium/" \
  "/library/application support/microsoft edge/" \
  "/library/application support/bravesoftware/brave-browser/" \
  "/library/application support/gemini/" \
  "/.config/google-chrome/" \
  "/.config/chromium/" \
  "/.config/microsoft-edge/" \
  "/.config/bravesoftware/brave-browser/" \
  "/.config/gemini/"; do
  if [[ "$LOWER_PROFILE" == *"$banned"* ]]; then
    echo "Refusing to launch against daily browser or Desktop Gemini profile: $PROFILE_DIR" >&2
    echo "Use a dedicated isolated directory (default: GeminiWorkerChrome)." >&2
    exit 1
  fi
done

# 2. Delegate to the single-source-of-truth Node launcher (ephemeral port + DevToolsActivePort GUID + anti-occlusion flags)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CLI_PATH="$REPO_ROOT/src/cli.ts"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js (>= 24) is required." >&2
  exit 1
fi

ARGS=("$CLI_PATH" "launch" "--port" "$PORT" "--profile-dir" "$PROFILE_DIR")
if [[ -n "$CHROME_PATH" ]]; then
  ARGS+=("--chrome-path" "$CHROME_PATH")
fi

exec node "${ARGS[@]}"
