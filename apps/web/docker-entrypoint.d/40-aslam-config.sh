#!/bin/sh
set -eu

API_URL="${ASLAM_API_URL:-http://127.0.0.1:3001}"
ESCAPED_API_URL=$(printf '%s' "$API_URL" | sed 's/[\\"]/\\&/g')
printf 'window.ASLAM_API_URL="%s";\n' "$ESCAPED_API_URL" > /usr/share/nginx/html/config.js
