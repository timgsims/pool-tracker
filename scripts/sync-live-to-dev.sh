#!/usr/bin/env bash
# Copies all game data and avatars from live to dev, keeping dev's logins and user_roles.
# Both databases are self-hosted on mako-sentinel since 19 Dec 2026 (before that this copied
# between the two Supabase cloud projects). Run it ON Sentinel:
#   scp scripts/sync-live-to-dev.sh sentinel-admin@192.168.0.50:~/pool-migration/ && \
#   ssh sentinel-admin@192.168.0.50 '~/pool-migration/sync-live-to-dev.sh'
set -euo pipefail

LIVE=/opt/docker/pool-supabase
DEV=/opt/docker/pool-supabase-dev
LDB=$(docker compose --project-directory "$LIVE" ps -q db)
DDB=$(docker compose --project-directory "$DEV" ps -q db)
TABLES="players seasons rules matches games tournaments tournament_rounds tournament_participants season_rankings"
W=$(mktemp -d); chmod 700 "$W"; trap 'rm -rf "$W"' EXIT

echo "-> dumping live data"
docker exec "$LDB" pg_dump -U supabase_admin -d postgres --data-only --no-owner --no-acl \
  $(for t in $TABLES; do printf -- '-t public.%s ' "$t"; done) -t storage.objects > "$W/data.sql"
# Avatar links name the live API; dev serves its own copies
sed -i 's#https://pool-api\.simsey\.co\.nz/#https://pooldev-api.simsey.co.nz/#g' "$W/data.sql"

echo "-> saving dev user_roles"
docker exec "$DDB" psql -U supabase_admin -d postgres -At -c \
  "COPY (SELECT user_id, role, player_id FROM public.user_roles) TO STDOUT" > "$W/roles.tsv"

echo "-> replacing dev data"
{
  echo "BEGIN;"
  echo "SET session_replication_role = replica;"
  echo "TRUNCATE $(for t in $TABLES; do printf 'public.%s, ' "$t"; done) storage.objects CASCADE;"
  cat "$W/data.sql"
  echo "DELETE FROM public.user_roles;"
  echo "COPY public.user_roles (user_id, role, player_id) FROM STDIN;"
  cat "$W/roles.tsv"
  printf '\\.\n'
  echo "SET session_replication_role = DEFAULT;"
  echo "COMMIT;"
} | docker exec -i "$DDB" psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres

echo "-> copying avatar files"
sudo rsync -a --delete "$LIVE/data/storage/" "$DEV/data/storage/"

echo "-> counts (live vs dev)"
for t in players matches games; do
  l=$(docker exec "$LDB" psql -U supabase_admin -d postgres -At -c "select count(*) from public.$t")
  d=$(docker exec "$DDB" psql -U supabase_admin -d postgres -At -c "select count(*) from public.$t")
  echo "   $t: $l vs $d"
done
echo "done: dev refreshed from live"
