#!/bin/sh
# Runs once on first start: schema, n8n schema, then synthetic seed data.
set -e
for f in /docker-entrypoint-initdb.d/1-migrations/*.sql; do psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f "$f"; done
psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c 'CREATE SCHEMA IF NOT EXISTS n8n'
for f in /seeds/*.sql; do psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f "$f"; done
