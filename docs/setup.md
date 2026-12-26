# Setup

You need a Fly.io organization with Sprites, the `fly` CLI signed in, Node 24 or newer and Yarn 1. On Windows, run the commands in Git Bash with `export MSYS_NO_PATHCONV=1`.

## 1. Describe the athlete

Copy `example/athlete.json` and `example/athlete.md` to `.data/` and edit them.

| File | What goes in it |
|---|---|
| `athlete.json` | Name, place, hours from UTC, first day of history to use, the weight and body fat goal with its dates |
| `athlete.md` | Rules the coach follows on every answer: allergies, injuries, session structure, language of the routines |

Optional field of `athlete.json`: `perDumbbellUntil`, for dumbbell exercises that were logged per hand until a date (`{"incline-bench-press-dumbbell": "2026-10-03"}`).

## 2. Create the database

```bash
yarn && yarn build
mkdir -p .data/seed && cp .data/athlete.md .data/seed/
yarn seed          # creates the database; the password is in .data/seed/senha.txt
yarn start         # http://localhost:8080
```

`yarn seed` can also load a workspace of CSV files with Portuguese column names; `server/seed.ts` lists them. Without them the database starts empty and the sources fill it.

## 3. Create the Sprite

```bash
fly sprites create -o ORG trainboard --skip-console
fly sprites exec -o ORG -s trainboard -- bash -lc 'mkdir -p ~/data ~/app'
for f in athlete.json trainboard.db vault.db; do
  fly sprites file push -o ORG -s trainboard .data/$f /home/sprite/data/$f
done
```

Stop the local server before you copy the databases, so that everything is written to the files.

## 4. Send the app

```bash
scripts/deploy.sh ORG trainboard
```

The first time, the script stops at the restart because the service does not exist yet. Create it:

```bash
fly sprites exec -o ORG -s trainboard -- bash -lc 'cd ~/app && sprite-env services create http --dir ~/app --http-port 8080 --restart always \
  --env TRAINBOARD_DATA=/home/sprite/data --env TRAINBOARD_EVOLVE=1 -- $(which node) --disable-warning=ExperimentalWarning server/main.ts'
fly sprites config update -o ORG trainboard --url-auth public
fly sprites url -o ORG -s trainboard
```

The URL becomes public and the app asks for the password.

## 5. Give the coach access to Claude

The app looks in this order:

1. The token saved in Sources: from `claude setup-token`, or an API key.
2. The Claude or Anthropic connector of the organization. Create it in the Fly dashboard, under Sprites, Connectors, and allow this Sprite to use it. **Leave the token empty in Sources**, because a saved token wins.

## 6. Connect the sources

In the app, open Sources:

- **Hevy:** the key is in Hevy, Settings, Developer.
- **Strava:** create an app at strava.com/settings/api, with the address of the Sprite (without `https://`) as the callback domain. Read the [note about the Strava policy](limits-and-lessons.md#strava-and-ai) first.
- **Samsung Health:** in the phone app, Settings, Download personal data. Send the whole .zip.

## Variables

| Variable | Use |
|---|---|
| `TRAINBOARD_DATA` | Data folder, `.data` by default |
| `PORT` | 8080 by default |
| `TRAINBOARD_CLAUDE_LOCAL=1` | Uses the Claude Code login of this computer |
| `TRAINBOARD_EVOLVE=1` | Lets the coach change the app. Only for a Sprite, where a service named `http` runs it |
