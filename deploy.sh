#!/usr/bin/env bash
set -e

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "=== Deploy Live.siapp.in ($APP_DIR) ==="
PREV_LOCK_HASH="$(sha1sum package-lock.json 2>/dev/null | awk '{print $1}' || true)"

git pull origin main

NEW_LOCK_HASH="$(sha1sum package-lock.json 2>/dev/null | awk '{print $1}' || true)"
if [ ! -d node_modules ] || [ "$PREV_LOCK_HASH" != "$NEW_LOCK_HASH" ]; then
  echo "Memperbarui dependensi npm..."
  npm install --omit=dev --no-audit --no-fund
fi

PORT_VAL="$(grep -E '^PORT=' .env 2>/dev/null | tail -n 1 | cut -d= -f2 | tr -d '[:space:]' || true)"
PORT_VAL="${PORT_VAL:-3456}"
TARGET_PATTERN="$APP_DIR/src/server.js"

find_pids() {
  local p1 p2
  p1="$(pgrep -f "$TARGET_PATTERN" || true)"
  p2="$(lsof -tiTCP:"$PORT_VAL" -sTCP:LISTEN 2>/dev/null || true)"
  echo "$p1 $p2" | tr ' ' '
' | awk 'NF && !seen[$0]++' | tr '
' ' ' | sed 's/[[:space:]]*$//'
}

OLD_PIDS="$(find_pids)"
if [ -n "$OLD_PIDS" ]; then
  echo "Menghentikan proses Node lama: $OLD_PIDS"
  kill $OLD_PIDS 2>/dev/null || true
  sleep 2
  STILL_ALIVE="$(find_pids)"
  if [ -n "$STILL_ALIVE" ]; then
    echo "Memaksa berhenti PID yang tersisa: $STILL_ALIVE"
    kill -9 $STILL_ALIVE 2>/dev/null || true
    sleep 1
  fi
fi

# Tunggu sebentar jika supervisor/aaPanel melakukan auto-restart sendiri
sleep 2
NEW_PIDS="$(find_pids)"
if [ -z "$NEW_PIDS" ]; then
  echo "Menyalakan proses Node baru..."
  nohup node "$APP_DIR/src/server.js" >> "$APP_DIR/server.log" 2>&1 < /dev/null &
  sleep 2
  NEW_PIDS="$(find_pids)"
fi

if [ -z "$NEW_PIDS" ]; then
  echo "ERROR: Proses Node gagal menyala! Cek $APP_DIR/server.log"
  tail -n 30 "$APP_DIR/server.log" || true
  exit 1
fi

HTTP_CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT_VAL}/stage" || true)"
echo "PID aktif  : $NEW_PIDS"
echo "HTTP /stage: $HTTP_CODE (port $PORT_VAL)"
node -e "import('dotenv/config').then(() => { const k=(process.env.GEMINI_API_KEY||'').trim(); console.log('Gemini Key:', k ? k.slice(0,6)+'...'+k.slice(-4) : 'KOSONG', '| Model:', process.env.GEMINI_TEXT_MODEL || 'gemini-3.1-flash-lite', '| TTS:', process.env.USE_GEMINI_TTS, '| Saver:', process.env.TOKEN_SAVER_MODE ?? 'true'); })"
echo "=== SELESAI ==="
