#!/bin/sh
# Gate: nothing serves traffic until the schema is current AND the append-only
# invariants are proven to be in force.
#
# `set -e` matters more than usual here. Without it a failed `migrate deploy`
# would be logged and then the app would start anyway, serving requests against
# a schema it does not match — which presents as a scatter of 500s rather than
# as "the deploy failed".
set -e

cd /app/web

echo "[entrypoint] applying migrations"
../node_modules/prisma/build/index.js migrate deploy --schema prisma/schema.prisma

echo "[entrypoint] verifying database invariants"
# Verify only. `prisma migrate deploy` owns the schema; this proves the triggers
# actually refuse the writes they claim to, by attempting them.
node scripts/db-invariants.mjs

cd /app
echo "[entrypoint] starting: $*"
exec "$@"
