#!/bin/bash
# Manage access tokens. Tokens are shown once, when created; only a hash is stored.
#
#   scripts/token.sh [--local|--remote] add-person <person-id>   e.g. add-person c3
#   scripts/token.sh [--local|--remote] add-viewer
#   scripts/token.sh [--local|--remote] list
#   scripts/token.sh [--local|--remote] revoke <hash-prefix>     from "list"
#   scripts/token.sh [--local|--remote] revoke-person <person-id>
#
# Revoking a person's last code also deletes their check-in.
#
# --local (the default) acts on the development database on this Mac.
# --remote acts on the live Cloudflare database.
set -euo pipefail
cd "$(dirname "$0")/.."

WHERE="--local"
if [ "${1:-}" = "--local" ] || [ "${1:-}" = "--remote" ]; then WHERE="$1"; shift; fi
CMD="${1:-}"; ARG="${2:-}"

run() { npx --no-install wrangler d1 execute smart-frame "$WHERE" --command "$1"; }
quiet() { run "$1" >/dev/null; }

# A person left with no working code cannot clear their own check-in, so it goes too.
forget_revoked() {
  run "DELETE FROM checkins WHERE person_id NOT IN (SELECT person_id FROM tokens WHERE role = 'cousin' AND revoked_at IS NULL AND person_id IS NOT NULL)"
}

new_token() {
  local role="$1" person="$2" token hash
  token="$(openssl rand -hex 24)"
  hash="$(printf '%s' "$token" | shasum -a 256 | cut -d' ' -f1)"
  quiet "INSERT INTO tokens (token_hash, role, person_id, created_at) VALUES ('$hash', '$role', $person, strftime('%Y-%m-%dT%H:%M:%SZ','now'))"
  echo "$token"
}

case "$CMD" in
  add-person|add-cousin)
    [[ "$ARG" =~ ^[a-z0-9_-]{1,32}$ ]] || { echo "person-id must be lowercase letters, digits, - or _" >&2; exit 1; }
    new_token cousin "'$ARG'" ;;
  add-viewer)
    new_token viewer NULL ;;
  list)
    run "SELECT substr(token_hash,1,10) AS hash, role, person_id, created_at, revoked_at FROM tokens ORDER BY created_at" ;;
  revoke)
    [[ "$ARG" =~ ^[0-9a-f]{6,64}$ ]] || { echo "give at least 6 characters of the hash" >&2; exit 1; }
    run "UPDATE tokens SET revoked_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE token_hash LIKE '$ARG%' AND revoked_at IS NULL"
    forget_revoked ;;
  revoke-person)
    [[ "$ARG" =~ ^[a-z0-9_-]{1,32}$ ]] || { echo "bad person-id" >&2; exit 1; }
    run "UPDATE tokens SET revoked_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE person_id = '$ARG' AND revoked_at IS NULL"
    forget_revoked ;;
  *)
    sed -n '2,14p' "$0"; exit 1 ;;
esac
