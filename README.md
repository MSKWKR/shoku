# shoku

A shared grocery list for a family, made for elderly users: large text, few steps, nothing that disappears by itself.
The interface is in Traditional Chinese (買菜清單) and is meant for iPhones, installed on the Home Screen.

- Add things by picture button, photo, voice or keyboard.
- Every phone keeps the whole list and works without a connection. Open phones update within about 10 seconds.
- One server at home, behind Tailscale, serves the app and holds the shared copy. Nothing is public.
- Claude Haiku suggests a name for a photo, which has to be confirmed. The photo itself is not kept.

## How changes by several people are combined

| Situation | Result |
|---|---|
| Different items | Every change is kept |
| Same item, different things (one buys it, one changes the quantity) | Both are kept |
| Same item, same thing | The later change wins |
| Two people add the same name | One item, with the larger quantity |
| One removes an item, another edits it | It stays removed |
| 收掉買好的東西 | Takes away only what was shown as bought on that phone |
| 復原 | Reverses only this phone's last action, unless someone changed the same thing since |

Removed items can be put back for 30 days (找回拿掉的). Everyone with the family code can change everything.

## Layout

| Path | Content |
|---|---|
| `app/` | Vite + React + TypeScript PWA; `src/lib/sync.ts` and `merge.ts` hold the phone's half of the rules above |
| `server/` | FastAPI + SQLite; `shoku/sync.py` holds the server's half, `shoku/naming.py` the photo names |
| `compose.yaml`, `deploy/` | Deployment and smoke test |
| `.github/` | CI and Dependabot |

## Setup

Needs a Docker host with Compose, a Tailscale account and, for photo names, an Anthropic API key.

1. Tailscale admin console: turn on **MagicDNS** and **HTTPS Certificates**; create an auth key that is neither
   reusable nor ephemeral.
2. Anthropic Console: create a separate workspace with a small monthly spend limit and a key in it. Optional.
3. On the host:

   ```sh
   cp .env.example .env && chmod 600 .env      # then fill it in
   mkdir -p data/db data/backups
   sudo chown 10001:10001 data/db data/backups && sudo chmod 700 data/db data/backups
   chmod -R a+rX deploy
   docker compose up -d --build
   docker compose ps                           # shoku and tailscale healthy, backup up
   ```

4. Tailscale admin console > Machines > `shoku` > **Disable key expiry**.

### Each phone

1. Install Tailscale and turn it on. For family members, **share only this machine**: Machines > `shoku` > Share, and
   send them the link. They sign in with their own free account and can reach nothing else of yours.
2. In Safari, open `https://shoku.<tailnet>.ts.net/`, then Share > **Add to Home Screen**. Use only that icon.
3. Enter whose phone it is and the family code (`SHOKU_TOKEN`), and choose a text size.

The phone ties its copy to this address. Before changing `TS_HOSTNAME` or the tailnet name, let every phone sync;
afterwards add the icon again.

## Operations

| Task | Command |
|---|---|
| Backup now (automatic at 03:00) | `docker compose exec backup python backup.py run` |
| Update | back up, `git pull`, `docker compose up -d --build` |
| Update on TrueNAS | click **Update** on the app; it follows `<docker-hub-user>/shoku:latest`. To go back, use `shoku:sha-<commit>` |
| Go back past a database change | an older version does not open a newer database: use `shoku:sha-<commit>` and restore a backup made before the update |
| Restore | `docker compose stop shoku backup`, then `docker compose run --rm backup python backup.py restore /backups/<file> --yes`, then `docker compose up -d` |
| Change the family code | new `SHOKU_TOKEN` in `.env`, `docker compose up -d`, then enter it in 設定 on every phone |

- Backups are on the same host as the data. Copy them elsewhere too.
- After a restore, every phone sends its copy again and later changes win. To undo a change made on a phone, use
  找回拿掉的 instead.
- After a snapshot rollback of the data directory, run `backup.py run` and `restore` on that new backup, so that the
  phones notice.
- **A lost phone:** revoke its share in Tailscale, then change the family code.

## Security and privacy

- Everything under `/api/` needs the family code; requests from other origins get 403. The app's own files and
  `/health` need none and hold no data.
- Photos are cropped and re-encoded on the phone, which removes the location. They go through the server to Anthropic to be
  named, and are not stored on the phone, on the server or in the backups. Backups made by versions before this one
  still hold the photos of that time.
- The daily limit (`SHOKU_PHOTO_DAILY_LIMIT`) and the workspace's spend limit protect the credit.
- Voice input uses the phone's own speech recognition; Apple may process the sound.
- The server and backup containers run as uid 10001, read-only and without capabilities; backup has no network.
  Tailscale's container runs as root, but also without capabilities.
- CI publishes an image only after the tests, Trivy, npm audit, pip-audit, CodeQL and Gitleaks have passed. Every week
  it also scans the published image again; if that fails, run the CI workflow by hand on `main` to publish a new build.
- The Tailscale image is made by others: CI lists its HIGH vulnerabilities and fails on CRITICAL ones.
- A certificate makes the machine's name visible in public certificate logs; the machine itself stays unreachable.

## Development

Needs Python 3.12+ with [uv](https://docs.astral.sh/uv/), Node 22.12+, and Docker for the image.

```sh
# server, from server/
uv sync --frozen
uv run pytest -q
uv run ruff check . && uv run ruff format --check .

# run it on http://localhost:8000
export SHOKU_TOKEN=$(openssl rand -hex 32); echo "$SHOKU_TOKEN"
uv run uvicorn --factory shoku.main:create_app
```

```sh
# app, from app/
npm ci
npm run dev          # http://localhost:5173, passes /api on to the server above
npm run lint && npm test && npm run build
npx playwright install chromium
npm run e2e          # starts its own servers and a stand-in for Anthropic
```

**Test page.** Changes are tried on the public test page before they are merged. It is the real app with a pretend
server inside (`app/src/lib/demo.ts`), so it holds no list, code or key. To update it, commit and push the result of:

```sh
deploy/test-site.sh ../grocery-prototype
```

CI publishes the image from `main`; it needs the secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN`.
`bash deploy/smoke.sh` builds the image and tries it out, from the repo root.

The font is a subset of LINE Seed TW, renamed as its license asks (`app/public/fonts/LICENSE.txt`).
