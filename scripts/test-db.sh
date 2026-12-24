#!/usr/bin/env bash
# Start a throwaway local PostgreSQL 16+ for the database tests (no Docker needed).
# Usage: scripts/test-db.sh start | stop
set -euo pipefail
PGBIN="${PGBIN:-$(dirname "$(command -v postgres || ls /usr/lib/postgresql/*/bin/postgres | tail -1)")}"
DATA="${PGDATA_DIR:-/tmp/workforce-pg}"
PORT="${PGPORT:-54329}"
case "${1:-start}" in
  start)
    [ -d "$DATA" ] || "$PGBIN/initdb" -D "$DATA" -U postgres -A trust >/dev/null
    "$PGBIN/pg_ctl" -D "$DATA" -o "-p $PORT -k /tmp" -l "$DATA.log" start
    echo "Ready. Run: pnpm db:test" ;;
  stop) "$PGBIN/pg_ctl" -D "$DATA" stop ;;
esac
