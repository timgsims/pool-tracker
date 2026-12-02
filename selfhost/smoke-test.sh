#!/usr/bin/env bash
# Checks one stack the way the app uses it, through its gateway:  smoke-test.sh /opt/docker/pool-supabase[-dev]
# Anonymous reads, a public avatar, a wrong password being refused, and a full round trip with a
# throwaway confirmed user (created and deleted with the service key): sign in, read as that user,
# upload and delete an avatar, sign out.
set -uo pipefail
TARGET=${1:?usage: smoke-test.sh /opt/docker/pool-supabase[-dev]}
set -a; . "$TARGET/.env"; set +a
GW=http://$GATEWAY_NAME
fails=0
c() { docker run --rm --network proxy curlimages/curl:8.11.1 -s "$@"; }
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1 (got $2, want $3)"; fails=$((fails+1)); fi; }

check "anon reads players" "$(c -o /dev/null -w '%{http_code}' -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" "$GW/rest/v1/players?select=id&limit=1")" 200
check "players count" "$(c -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" -H 'Prefer: count=exact' -o /dev/null -D - "$GW/rest/v1/players?select=id" | tr -d '\r' | sed -n 's/^content-range: .*\///Ip')" 9
AV=$(c -H "apikey: $ANON_KEY" -H "Authorization: Bearer $ANON_KEY" "$GW/rest/v1/players?select=avatar_url&avatar_url=not.is.null&limit=1" | sed -E 's/.*"avatar_url":"([^"?]+).*/\1/')
check "avatar URL points here" "${AV%%/storage/*}" "$API_EXTERNAL_URL"
check "avatar file served" "$(c -o /dev/null -w '%{http_code}' "$GW${AV#$API_EXTERNAL_URL}")" 200
check "browser preflight allowed" "$(c -o /dev/null -D - -X OPTIONS -H "Origin: $SITE_URL" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: apikey,authorization,content-type,x-client-info' "$GW/auth/v1/token?grant_type=password" | tr -d '\r' | sed -n 's/^access-control-allow-origin: //Ip')" '*'
check "wrong password refused" "$(c -o /dev/null -w '%{http_code}' -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' -d '{"email":"nobody@example.com","password":"wrong-password"}' "$GW/auth/v1/token?grant_type=password")" 400

EMAIL="smoke-$(date +%s)@example.com"; PASS="Smoke-$(openssl rand -hex 8)"
UID_=$(c -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\",\"email_confirm\":true}" "$GW/auth/v1/admin/users" | sed -E 's/^\{"id":"([^"]+)".*/\1/')
check "test user created" "${#UID_}" 36
TOKEN=$(c -H "apikey: $ANON_KEY" -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PASS\"}" \
  "$GW/auth/v1/token?grant_type=password" | sed -E 's/.*"access_token":"([^"]+)".*/\1/')
check "test user signs in" "$(echo "$TOKEN" | cut -c1-3)" eyJ
check "reads as signed-in user" "$(c -o /dev/null -w '%{http_code}' -H "apikey: $ANON_KEY" -H "Authorization: Bearer $TOKEN" "$GW/rest/v1/user_roles?select=role")" 200
check "uploads an avatar" "$(c -o /dev/null -w '%{http_code}' -X POST -H "apikey: $ANON_KEY" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: image/png' -H 'x-upsert: true' --data-binary 'smoke' "$GW/storage/v1/object/avatars/smoke-test")" 200
check "deletes it" "$(c -o /dev/null -w '%{http_code}' -X DELETE -H "apikey: $ANON_KEY" -H "Authorization: Bearer $TOKEN" "$GW/storage/v1/object/avatars/smoke-test")" 200
check "signs out" "$(c -o /dev/null -w '%{http_code}' -X POST -H "apikey: $ANON_KEY" -H "Authorization: Bearer $TOKEN" "$GW/auth/v1/logout")" 204
check "test user deleted" "$(c -o /dev/null -w '%{http_code}' -X DELETE -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" "$GW/auth/v1/admin/users/$UID_")" 200
echo "$fails failed"
exit $fails
