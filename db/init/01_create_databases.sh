#!/bin/bash
# Runs once, the first time the Postgres container starts with an empty volume.
# - "n8n" database (POSTGRES_DB) holds n8n's own data (workflows, executions, credentials)
# - "pricewatch" database holds the app data (products, price history, alerts)
# - "pricewatch_readonly" role is used by the AI chat agent, so the LLM can only run SELECTs
set -e

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  CREATE DATABASE pricewatch;
  CREATE ROLE pricewatch_readonly WITH LOGIN PASSWORD '${READONLY_DB_PASSWORD:-readonly_change_me}';
EOSQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname pricewatch -f /docker-entrypoint-initdb.d/sql/schema.sql
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname pricewatch -f /docker-entrypoint-initdb.d/sql/seed.sql

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname pricewatch <<-EOSQL
  GRANT CONNECT ON DATABASE pricewatch TO pricewatch_readonly;
  GRANT USAGE ON SCHEMA public TO pricewatch_readonly;
  GRANT SELECT ON ALL TABLES IN SCHEMA public TO pricewatch_readonly;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO pricewatch_readonly;
EOSQL
