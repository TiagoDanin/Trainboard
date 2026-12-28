# Setup

You need a Fly.io organization with Sprites, the `fly` CLI signed in, Node 24 or newer and Yarn 1. On Windows, run the commands in Git Bash with `export MSYS_NO_PATHCONV=1`.

## 1. Describe the athlete

Copy `example/athlete.json` and `example/athlete.md` to `.data/` and edit them.

| File | What goes in it |
|---|---|
| `athlete.json` | Name, place, hours from UTC, first day of history to use, the weight and body fat goal with its dates |
| `athlete.md` | Rules the coach follows on every answer: allergies, injuries, session structure, language of the routines |

Optional fields of `athlete.json`: `language`, for the weekday the app writes in the titles of routines (`"pt-BR"`; English by default), and `perDumbbellUntil`, for dumbbell exercises that were logged per hand until a date (`{"incline-bench-press-dumbbell": "2026-10-03"}`).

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
  --env TRAINBOARD_DATA=/home/sprite/data --env TRAINBOARD_EVOLVE=1 -- $(node -p process.execPath) --disable-warning=ExperimentalWarning server/main.ts'
fly sprites config update -o ORG trainboard --url-auth public
fly sprites url -o ORG -s trainboard
```

The URL becomes public and the app asks for the password.

## 5. Give the coach its models

The coach uses GLM 4.7 Flash, Qwen3 VL (only for photos) and GLM 4.7 (only to change the app) in your AWS account. Tested in us-east-1.

1. In the Amazon Bedrock console, create a long-term API key.
2. In the Fly dashboard, under Sprites, Connectors, add Amazon Bedrock with that key and its region. Set the name prefix to the name of this Sprite: with no restriction, every Sprite of the organization can spend from your AWS account.

The app finds the connector by itself in up to a minute. To use other models, change `MODEL`, `PHOTO_MODEL` and `ENGINEER_MODEL` in `server/bedrock.ts`; they need to support tools in the Converse API.

## 6. Connect the sources

In the app, open Sources:

- **Hevy:** the key is in Hevy, Settings, Developer.
- **Garmin:** in Garmin Connect on the web, in English and with metric units, Activities, All Activities, Export CSV.
- **Apple Health:** in the Health app, your photo, Export All Health Data. Send the whole .zip.
- **Samsung Health:** in the phone app, Settings, Download personal data. Send the whole .zip.
- **Anything else:** ask the coach, for example "Connect my Oura". When it is live, the new card says where to get the key. For a login, create an app in the service with the callback address that the card shows. Read the [note about terms](limits-and-lessons.md#other-services-and-ai) first.

`scripts/deploy.sh` replaces the code on the Sprite, including connectors the coach wrote there. It stops and tells you when there are any.

## Variables

| Variable | Use |
|---|---|
| `TRAINBOARD_DATA` | Data folder, `.data` by default |
| `PORT` | 8080 by default |
| `AWS_BEARER_TOKEN_BEDROCK` | Bedrock API key, only for a computer without the connector |
| `AWS_REGION` | Region used with that key, `us-east-1` by default |
| `TRAINBOARD_EVOLVE=1` | Lets the coach change the app. Only for a Sprite, where a service named `http` runs it |
