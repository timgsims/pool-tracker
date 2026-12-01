#!/usr/bin/env bash
# Copies Pool Tracker from the Supabase cloud project into a fresh self-hosted stack:
#   copy-from-cloud.sh /opt/docker/pool-supabase[-dev]
# Needs ~/pool-migration/live.env (LIVE_DB_URI, the session pooler URI from .env.scripts).
# Copies: the public schema with its data, logins (auth.users + identities, password hashes
# included, so everyone keeps their password), the avatars bucket with its policy and files.
# Not copied: sessions (everyone signs in once more) and Supabase's own internal tables.
# Run it on an empty stack only: it stops at the first error rather than merge into old data.
set -euo pipefail

TARGET=${1:?usage: copy-from-cloud.sh /opt/docker/pool-supabase[-dev]}
W=~/pool-migration/run-$(date +%Y%m%d-%H%M%S)
IMG=supabase/postgres:17.6.1.136
OLD=https://cisnbtctjoxorjlxicdt.supabase.co
mkdir -p "$W"; chmod 700 "$W"
set -a; . ~/pool-migration/live.env; . "$TARGET/.env"; set +a
DB=$(docker compose --project-directory "$TARGET" ps -q db)
NET=$(basename "$TARGET")_internal

dump() { docker run --rm --env-file ~/pool-migration/live.env -v "$W:/w" --entrypoint sh $IMG -c "$1"; }
sql() { docker exec -i "$DB" psql -X -q -v ON_ERROR_STOP=1 -U "$1" -d postgres; }

echo "-> dumping from the cloud project into $W"
dump 'pg_dump "$LIVE_DB_URI" -n public --no-owner --section=pre-data -f /w/1-pre.sql'
dump 'pg_dump "$LIVE_DB_URI" -n public --no-owner --section=data -f /w/3-data.sql'
dump 'pg_dump "$LIVE_DB_URI" -n public --no-owner --section=post-data -f /w/4-post.sql'
dump 'pg_dump "$LIVE_DB_URI" --data-only --column-inserts -t auth.users -t auth.identities -f /w/2-auth.sql'
dump 'psql "$LIVE_DB_URI" -At -F "	" -c "select name, coalesce(metadata->>'"'"'mimetype'"'"', '"'"'image/jpeg'"'"') from storage.objects where bucket_id = '"'"'avatars'"'"'" > /w/avatars.tsv'
dump 'psql "$LIVE_DB_URI" -At -c "select count(*) from public.players" -c "select count(*) from public.matches" -c "select count(*) from public.games" -c "select count(*) from auth.users" > /w/counts-cloud.txt'

# The public schema and its default privileges already exist in a fresh stack (and only
# supabase_admin may change the latter).
sed -i '/^CREATE SCHEMA public;$/d; /^COMMENT ON SCHEMA public IS/d' "$W/1-pre.sql"
sed -i '/^ALTER DEFAULT PRIVILEGES /d' "$W/4-post.sql"

echo "-> restoring"
sql postgres < "$W/1-pre.sql"
sql supabase_admin < "$W/2-auth.sql"
sql postgres < "$W/3-data.sql"
sql postgres < "$W/4-post.sql"
sql supabase_admin <<SQL
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true);
create policy "Authenticated users can manage avatars" on storage.objects as permissive for all to authenticated
  using (bucket_id = 'avatars') with check (bucket_id = 'avatars');
update public.players set avatar_url = replace(avatar_url, '$OLD', '$API_EXTERNAL_URL') where avatar_url like '$OLD%';
SQL

echo "-> copying avatar files"
mkdir -p "$W/avatars"
while IFS=$'\t' read -r name mime; do
  curl -sfS -o "$W/avatars/$name" "$OLD/storage/v1/object/public/avatars/$name"
  docker run --rm --network "$NET" -v "$W/avatars:/a:ro" curlimages/curl:8.11.1 -sfS -o /dev/null \
    -X POST -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "Content-Type: $mime" -H "x-upsert: true" \
    --data-binary "@/a/$name" "http://storage:5000/object/avatars/$name"
  echo "   $name"
done < "$W/avatars.tsv"

echo "-> checking counts (cloud vs here)"
sql postgres <<'SQL' > "$W/counts-here.txt"
\pset tuples_only on
\pset format unaligned
select count(*) from public.players;
select count(*) from public.matches;
select count(*) from public.games;
select count(*) from auth.users;
SQL
paste "$W/counts-cloud.txt" "$W/counts-here.txt" | awk 'BEGIN{split("players matches games users",n)} {print "   " n[NR] ": " $1 " vs " $2; if ($1 != $2) bad=1} END{exit bad}'
docker compose --project-directory "$TARGET" restart rest >/dev/null
echo "done"
