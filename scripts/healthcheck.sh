#!/bin/bash
set -euo pipefail

echo "Starting Pulse production health checks..."

check_command() {
  if command -v "$1" &> /dev/null; then
    echo "OK: $1 is installed"
  else
    echo "FAIL: $1 is not installed"
    exit 1
  fi
}

check_command "node"
check_command "npm"
check_command "redis-cli"
check_command "psql"

REDIS_URL="${REDIS_URL:-redis://localhost:6379}"
POSTGRES_URL="${POSTGRES_URL:-postgres://localhost:5432/pulse}"

echo "Checking Redis connection..."
if redis-cli -u "$REDIS_URL" ping | grep -q PONG; then
  echo "OK: Redis is reachable"
else
  echo "FAIL: Redis is not reachable"
  exit 1
fi

echo "Checking Postgres connection..."
if psql "$POSTGRES_URL" -c "SELECT 1" &> /dev/null; then
  echo "OK: Postgres is reachable"
else
  echo "FAIL: Postgres is not reachable"
  exit 1
fi

echo "Checking Node.js memory..."
NODE_MEM=$(node -e "console.log(Math.floor(require('v8').getHeapStatistics().heap_size_limit / 1024 / 1024))")
echo "OK: Node.js heap limit: ${NODE_MEM}MB"

echo "All health checks passed!"
