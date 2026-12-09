#!/usr/bin/env bash
# Jalankan Helium dengan port CDP + profil khusus agen (Linux & macOS).
#   ./scripts/start-helium.sh            # port 9222
#   PORT=9333 ./scripts/start-helium.sh
set -euo pipefail
PORT="${PORT:-9222}"
PROFILE="${PROFILE:-$HOME/.dsh-helium-profile}"

if [[ -n "${HELIUM_BROWSER_PATH:-}" ]]; then BIN="$HELIUM_BROWSER_PATH"
elif [[ -n "${HELIUM_PATH:-}" ]]; then BIN="$HELIUM_PATH"
elif [[ "$(uname)" == "Darwin" ]]; then
  for c in "/Applications/Helium.app/Contents/MacOS/Helium" "$HOME/Applications/Helium.app/Contents/MacOS/Helium"; do
    [[ -x "$c" ]] && { BIN="$c"; break; }
  done
else
  for c in helium helium-browser /usr/bin/helium /opt/helium/helium "$HOME/.local/bin/helium" "$HOME/Applications/Helium.AppImage"; do
    if command -v "$c" >/dev/null 2>&1 || [[ -x "$c" ]]; then BIN="$(command -v "$c" || echo "$c")"; break; fi
  done
fi
[[ -n "${BIN:-}" && -x "$BIN" ]] || { echo "Helium tidak ditemukan. Set HELIUM_BROWSER_PATH=/path/ke/helium (atau HELIUM_PATH lama)"; exit 1; }

if curl -fsS "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
  echo "Helium sudah berjalan dengan CDP di port $PORT"; exit 0
fi
mkdir -p "$PROFILE"
nohup "$BIN" --remote-debugging-port="$PORT" --remote-debugging-address=127.0.0.1 \
  --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check \
  --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
  >/dev/null 2>&1 &
for _ in $(seq 1 40); do
  curl -fsS "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1 && { echo "Helium siap: http://127.0.0.1:$PORT (profil: $PROFILE)"; exit 0; }
  sleep 0.5
done
echo "Helium jalan tapi port $PORT belum menjawab."; exit 1
