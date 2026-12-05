#!/usr/bin/env bash
set -euo pipefail
port=${TEST_DB_PORT:-54329}
name=shiba-test-pg-$port
url=postgres://postgres:postgres@localhost:$port/shiba_test
docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --name "$name" -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=shiba_test -p "$port":5432 postgres:17 >/dev/null
until docker exec "$name" pg_isready -U postgres -d shiba_test >/dev/null 2>&1; do sleep 0.5; done
sleep 1
DATABASE_URL_UNPOOLED="$url" pnpm -s db:migrate
echo "fresh test database on localhost:$port"
