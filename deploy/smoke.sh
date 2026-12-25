#!/usr/bin/env bash
# Build the image and exercise it through compose.yaml with throwaway settings and data.
# Needs docker (with compose), curl, openssl and python3; no sudo, no Tailscale, no Anthropic.
# Set SHOKU_IMAGE to tag the built image and keep it afterwards.
set -euo pipefail
umask 022

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
project="shoku-smoke-$$-$RANDOM"
keep_image=${SHOKU_IMAGE:+yes}
image=${SHOKU_IMAGE:-shoku-server:$project}
# Variables from the caller's shell would override the throwaway env file.
for name in $(compgen -e); do
  case $name in SHOKU_* | TS_* | TZ) unset "$name" ;; esac
done

tmp=$(mktemp -d)
step="setup"

compose() {
  docker compose -p "$project" --project-directory "$root" --env-file "$tmp/env" \
    -f "$root/compose.yaml" -f "$tmp/override.yaml" "$@"
}

cleanup() {
  status=$?
  trap - EXIT
  if ((status != 0)); then
    echo "SMOKE FAILED during: $step (exit $status)" >&2
    compose logs --no-color --tail 40 >&2 || true
  fi
  docker rm -f "$project-placeholder" >/dev/null 2>&1 || true
  compose down -v --remove-orphans --timeout 10 >/dev/null 2>&1 || true
  [[ $keep_image ]] || docker image rm "$image" >/dev/null 2>&1 || true
  # The data directories are world-writable and flat, so uid 10001's files can be removed.
  rm -rf "$tmp"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

say() {
  step=$1
  echo "== $step"
}

fail() {
  echo "check failed: $*" >&2
  exit 1
}

token=$(openssl rand -hex 32)
mkdir "$tmp/data" "$tmp/backups"
chmod 0777 "$tmp/data" "$tmp/backups"
cat >"$tmp/env" <<ENV
SHOKU_TOKEN=$token
TS_AUTHKEY=unused-the-tailscale-service-is-not-started
SHOKU_DATA_DIR=$tmp/data
SHOKU_BACKUP_HOST_DIR=$tmp/backups
SHOKU_IMAGE=$image
ENV
cat >"$tmp/override.yaml" <<'YAML'
services:
  shoku:
    ports: ["127.0.0.1::8787"]
YAML

say "build the image"
compose build shoku

say "placeholder token refuses to start"
placeholder=$(sed -n 's/^SHOKU_TOKEN=//p' "$root/.env.example")
code=0
output=$(timeout 60 docker run --name "$project-placeholder" --network none \
  -e SHOKU_TOKEN="$placeholder" "$image" 2>&1) || code=$?
((code != 0 && code != 124)) || fail "server started with the placeholder token (exit $code)"
grep -q "SHOKU_TOKEN" <<<"$output" || fail "no SHOKU_TOKEN message: $output"

base=""
start() {
  compose up -d --wait --wait-timeout 90 "$@"
  base="http://$(compose port shoku 8787)"
}

status_of() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"
}

# sync ITEMS_JSON: push the rows and pull everything.
sync() {
  curl -fsS --max-time 10 "$base/api/v1/sync" \
    -H "Authorization: Bearer $token" -H "Origin: $base" -H "Content-Type: application/json" \
    -d "{\"since\":null,\"server_id\":null,\"changes\":{\"items\":$1}}"
}

# json EXPRESSION: evaluate a Python expression on the JSON from stdin (as `d`).
json() {
  python3 -I -c 'import json, sys; d = json.load(sys.stdin); print(eval(sys.argv[1]))' "$1"
}

milk=00000000-0000-4000-8000-000000000001
photo=00000000-0000-4000-8000-000000000002
item() { # removed removed_at
  at=2026-01-31T08:00:00.000Z
  printf '{"id":"%s","name":"smoke milk","name_at":"%s","qty":2,"qty_at":"%s","done":0,"done_by":"",
    "done_at":"%s","removed":%s,"removed_at":"%s","photo":"%s","added_by":"","created_at":"%s"}' \
    "$milk" "$at" "$at" "$at" "$1" "$2" "$photo" "$at"
}

removed_flags='[i["removed"] for i in d["changes"]["items"]]'

say "start server and backup"
start shoku backup

say "health and authentication"
[[ $(curl -fsS --max-time 10 "$base/health") == '{"status":"ok"}' ]] || fail "/health"
[[ $(status_of -X POST "$base/api/v1/sync") == 401 ]] || fail "no token was not 401"
[[ $(status_of -X POST -H "Authorization: Bearer wrong" "$base/api/v1/sync") == 401 ]] ||
  fail "wrong token was not 401"

say "the app is served, and only to its own origin"
page=$(curl -fsS --max-time 10 "$base/")
grep -q '<title>買菜清單</title>' <<<"$page" || fail "no app at /: $page"
script=$(grep -o '/assets/[^"]*\.js' <<<"$page" | head -1)
[[ $script && $(status_of "$base$script") == 200 ]] || fail "app script missing: $script"
[[ $(status_of "$base/sw.js") == 200 ]] || fail "no service worker"
[[ $(status_of -X POST -H "Authorization: Bearer $token" -H "Origin: https://evil.example" "$base/api/v1/sync") == 403 ]] ||
  fail "another origin was not 403"

say "sync round trip survives recreation"
printf '\xff\xd8\xff smoke \xff\xd9' >"$tmp/photo.jpg"
[[ $(status_of -X PUT -H "Authorization: Bearer $token" --data-binary "@$tmp/photo.jpg" \
  "$base/api/v1/photos/$photo") == 204 ]] || fail "photo upload"
server_id=$(sync "[$(item 0 2026-01-31T08:00:00.000Z)]" | json 'd["server_id"]')
start --force-recreate shoku
pulled=$(sync '[]')
[[ $(json "$removed_flags" <<<"$pulled") == "[0]" ]] || fail "item lost: $pulled"
[[ $(json 'd["server_id"]' <<<"$pulled") == "$server_id" ]] || fail "server_id changed"
curl -fsS --max-time 10 -H "Authorization: Bearer $token" "$base/api/v1/photos/$photo" |
  cmp - "$tmp/photo.jpg" || fail "photo changed"

say "uid 10001, read-only root, no capabilities"
for service in shoku backup; do
  compose exec -T "$service" sh -ec '
    test "$(id -u):$(id -g)" = 10001:10001
    grep -Eq "^CapEff:[[:space:]]+0+$" /proc/1/status
    grep -Eq "^NoNewPrivs:[[:space:]]+1$" /proc/1/status
    if touch /app/probe 2>/dev/null; then exit 1; fi
    touch /tmp/probe' || fail "$service hardening"
  id=$(compose ps -q "$service")
  [[ $(docker inspect -f '{{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}}' "$id") == "true [ALL]" ]] ||
    fail "$service is not read-only with all capabilities dropped"
done

say "backup container: no network, no secrets, local time"
[[ $(docker inspect -f '{{.HostConfig.NetworkMode}}' "$(compose ps -q backup)") == none ]] ||
  fail "backup has a network"
compose exec -T backup sh -ec '! env | grep -Eq "^(SHOKU_TOKEN|SHOKU_ANTHROPIC|TS_)"' ||
  fail "backup container has secrets"
[[ $(compose exec -T backup python -c 'import time; print(time.strftime("%z"))') == +0800 ]] ||
  fail "TZ is not applied"

say "no query strings in the access log"
status_of "$base/health?probe=do-not-log" >/dev/null
logs=$(compose logs --no-color shoku)
grep -q 'GET /health HTTP' <<<"$logs" || fail "no access log"
! grep -q 'do-not-log' <<<"$logs" || fail "query string was logged"

say "backup run"
output=$(compose exec -T backup python backup.py run)
backup_file=$(sed -n 's/^Backup written: //p' <<<"$output")
[[ $backup_file == /backups/shoku-*.db && -f $tmp/backups/${backup_file##*/} ]] ||
  fail "no backup: $output"
[[ $(stat -c %a "$tmp/backups/${backup_file##*/}") == 640 ]] || fail "backup mode is not 640"

say "restore"
sync "[$(item 1 2026-01-31T09:00:00.000Z)]" >/dev/null
backup_id=$(compose ps -q backup)
timeout 30 docker stop -t 20 "$backup_id" >/dev/null
[[ $(docker inspect -f '{{.State.ExitCode}}' "$backup_id") == 0 ]] ||
  fail "backup did not exit cleanly on SIGTERM"
compose stop shoku
compose run --rm -T backup python backup.py restore "$backup_file" --yes
[[ -z $(compose ps -q --status running shoku) ]] || fail "restore started the server"
start shoku backup
pulled=$(sync '[]')
[[ $(json "$removed_flags" <<<"$pulled") == "[0]" ]] || fail "restore did not bring the item back"
[[ $(json 'd["server_id"]' <<<"$pulled") != "$server_id" ]] || fail "server_id was not renewed"

say "without a key, photos keep no name"
answer=$(curl -fsS --max-time 10 -X POST -H "Authorization: Bearer $token" "$base/api/v1/photos/$photo/name")
[[ $(json 'd["status"]' <<<"$answer") == off ]] || fail "naming: $answer"

echo "SMOKE PASSED"
