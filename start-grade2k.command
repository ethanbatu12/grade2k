#!/bin/bash
# Double-click this file to start Grade 2K, then it opens in Safari.
cd "$(dirname "$0")"
PORT=8420
if ! lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then
  python3 serve.py $PORT >/dev/null 2>&1 &
  sleep 1
fi
open -a Safari "http://localhost:$PORT"
echo "Grade 2K is running at http://localhost:$PORT  (close this window to keep it running; it stops when you log out)"
