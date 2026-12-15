#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-9222}"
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
      echo "Usage: $0 [--port 9222] [--profile-dir PATH] [--chrome-path PATH]" >&2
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

# 1. Hard-block default daily browser profiles
LOWER_PROFILE="$(printf '%s' "$PROFILE_DIR" | tr '[:upper:]' '[:lower:]')/"
for banned in \
  "/library/application support/google/chrome/" \
  "/library/application support/chromium/" \
  "/library/application support/microsoft edge/" \
  "/library/application support/bravesoftware/brave-browser/" \
  "/.config/google-chrome/" \
  "/.config/chromium/" \
  "/.config/microsoft-edge/" \
  "/.config/bravesoftware/brave-browser/"; do
  if [[ "$LOWER_PROFILE" == *"$banned"* ]]; then
    echo "Refusing to launch against daily browser profile: $PROFILE_DIR" >&2
    echo "Use a dedicated isolated directory (default: GeminiWorkerChrome)." >&2
    exit 1
  fi
done

MARKER_PATH="$PROFILE_DIR/worker-session.json"
MARKER_TAG="gemini-worker-isolated-v1"
VERSION_URL="http://127.0.0.1:${PORT}/json/version"

# 2. Check if CDP port is already responding
if curl -fsS --max-time 2 "$VERSION_URL" >/dev/null 2>&1; then
  if [[ -f "$MARKER_PATH" ]] && grep -q "\"$MARKER_TAG\"" "$MARKER_PATH" && grep -q "\"port\": ${PORT}" "$MARKER_PATH"; then
    echo "[gemini-cdp-chrome-mcp] Isolated Chrome is already running on 127.0.0.1:${PORT} (Profile: ${PROFILE_DIR})."
    exit 0
  fi
  echo "Port 127.0.0.1:${PORT} is already occupied by an unmarked browser/process. Refusing to attach." >&2
  exit 1
fi

# 3. Resolve Chrome / Chromium binary
if [[ -z "$CHROME_PATH" ]]; then
  if [[ "$OS_NAME" == "Darwin" ]]; then
    if [[ -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ]]; then
      CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    fi
  else
    for candidate in google-chrome google-chrome-stable chromium chromium-browser; do
      if command -v "$candidate" >/dev/null 2>&1; then
        CHROME_PATH="$(command -v "$candidate")"
        break
      fi
    done
  fi
fi

if [[ -z "$CHROME_PATH" || ! -x "$CHROME_PATH" ]]; then
  echo "Could not locate Chrome/Chromium binary. Pass --chrome-path /path/to/chrome." >&2
  exit 1
fi

# 4. Prepare isolated profile directory and write session marker
mkdir -p "$PROFILE_DIR"
STARTED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
cat >"$MARKER_PATH" <<EOF
{
  "port": ${PORT},
  "profileDir": "${PROFILE_DIR}",
  "startedAt": "${STARTED_AT}",
  "marker": "${MARKER_TAG}"
}
EOF

# 5. Launch loopback-only isolated Chrome
nohup "$CHROME_PATH" \
  --remote-debugging-port="$PORT" \
  --remote-debugging-address=127.0.0.1 \
  --user-data-dir="$PROFILE_DIR" \
  --no-first-run \
  --no-default-browser-check \
  "https://gemini.google.com/app" >/dev/null 2>&1 &

# 6. Poll until CDP endpoint is ready (up to 10s)
READY=0
for _ in $(seq 1 20); do
  sleep 0.5
  if curl -fsS --max-time 2 "$VERSION_URL" >/dev/null 2>&1; then
    READY=1
    break
  fi
done

if [[ "$READY" -ne 1 ]]; then
  echo "Launched Chrome, but ${VERSION_URL} did not respond within 10s." >&2
  exit 1
fi

echo "[gemini-cdp-chrome-mcp] Isolated Chrome is ready!"
echo "  CDP        : http://127.0.0.1:${PORT}"
echo "  ProfileDir : ${PROFILE_DIR}"
echo "  First run: sign in to your Google account manually in the opened Chrome window, then run: node src/cli.ts health"
