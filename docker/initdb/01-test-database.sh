#!/bin/bash
# Runs once, on first start of an empty data volume.
#
# The suite needs its own database: `src/lib/db.ts` refuses to run under Vitest
# unless TEST_DATABASE_URL is set, precisely so a test run can never reach the
# database a person is using. Two databases in one container keeps that
# separation without a second compute.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-SQL
  CREATE DATABASE pny_test OWNER $POSTGRES_USER;
SQL

echo "created database pny_test"
