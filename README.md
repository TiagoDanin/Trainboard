# Trainboard

**A personal training dashboard with a coach that lives on a Fly.io Sprite, builds its own pages, writes your workouts into Hevy and changes its own code when you ask.**

![The coach added a Running page after one message](docs/images/coach.png)

You connect your training apps and talk to the coach. It answers from your real history, puts what matters on the screen and adds pages for the subjects you keep coming back to. When no widget can show what you want, it writes one, tests it and puts it live, all inside the Sprite.

- **The code calculates, the coach chooses.** Every number on a block comes from SQL and TypeScript. The model picks blocks and writes headlines, notes and plans.
- **Nothing leaves without a tap.** Weigh-ins read from a photo and routines for Hevy arrive as a card. You check it and press the button.
- **It extends itself safely.** A change goes live only after the type check, the build, the tests and a boot on a copy of the data. One button undoes it.
- **One person, one Sprite.** The whole app is a Node process and two SQLite files on a disk that sleeps with the Sprite.

Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas). The screenshots show a fictional athlete.

## Try it in two minutes

You need Node 24 or newer and Yarn 1. To talk to the coach on this computer, also put a [Bedrock API key](https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html) in `AWS_BEARER_TOKEN_BEDROCK`.

```bash
yarn && yarn build
yarn demo         # a fictional athlete in .demo, 12 weeks of data
yarn start:demo   # http://localhost:8090, password: demo
```

Things to ask: [demo.md](demo.md).

## What a message does

```
 you: "Add a page for my running"
        |
 server/main.ts      checks the session, streams the answer back
        |
 server/coach.ts     asks GLM 4.7 Flash on Amazon Bedrock and runs the 8 tools of server/tools.ts
   |- query            one SELECT, on a read-only connection
   |- view_board, build_board, save_page, delete_page
   |                   chooses among 18 blocks; server/blocks.ts computes them
   |- propose_record,  leave a card waiting in the chat
   |  propose_routines   -> you tap -> the server saves it or sends it to Hevy
   '- evolve_app       queues a change to the app itself: a block, a feature, a new data source
                         -> a second agent, the engineer, edits a copy of the source
                         -> type check, build, tests, boot on a copy of the data
                         -> live, with the previous version kept for the undo
```

More in [ARCHITECTURE.md](ARCHITECTURE.md).

## Why this needs Sprites

| Sprite feature | How Trainboard uses it |
|---|---|
| **Persistent disk** | The database, the versions of the app and the code the coach wrote stay there between visits. No external database |
| **A real computer, not a function** | The coach compiles, tests and boots a new version of the app next to the one that is running |
| **Services** | The app runs as the `http` service and restarts into the new version by itself |
| **Keep-awake** | Held while a change is being written and tested, so the Sprite does not sleep halfway |
| **Public URL** | Opens on the phone at the gym; the app has its own password |
| **Connectors** | The coach runs on GLM 4.7 Flash, reads photos with Qwen3 VL and changes the app with GLM 4.7, all through the Amazon Bedrock connector. The AWS key stays in the Fly gateway and never reaches the Sprite |

What is tested and what is not: [docs/fly-sprites.md](docs/fly-sprites.md).

## Data sources

| Source | What it brings | How |
|---|---|---|
| Hevy | Sets, loads and reps; the coach also creates and replaces routines | API key |
| Garmin | Runs, rides and other activities | The CSV export of Garmin Connect |
| Apple Health | Sleep, steps, heart rate, water, weight and workouts | The .zip export |
| Samsung Health | Sleep, steps, heart rate, water, volleyball | The .zip export |
| Photo | Weight and body fat from a scale or a watch screen | Sent in the chat, checked on a card |

The same activity recorded by two apps is counted once.

### Another app

Ask the coach: "Connect my Strava". The engineer writes one file in `server/connectors/`, the checks run, and a card for the key, the login or the file appears in Sources. The connector stays on your Sprite.

The engineer cannot read the web. `server/connectors/apis.md` gives it the addresses and fields of Oura, WHOOP and Intervals.icu. For another service, put what you know in the message, for example "Connect my Strava. It uses OAuth, scope activity:read_all. Take dates from start_date_local and sports from sport_type, like Canoeing." Three trials with that message went live in under a minute each; a shorter one had produced a wrong scope.

It works for a service with an API open to one person or with a file you can export. Some to ask for: Strava, Whoop, Oura, Zwift, TrainingPeaks, Intervals.icu, Withings, MyFitnessPal, COROS, Suunto, Wahoo, Zepp, Google Calendar, Apple Calendar, Google Health, Polar, Rouvy, MyWhoosh, Cronometer, Yazio, Lifesum, Lose It!, FatSecret, Fuelin, Concept2, Hammerhead, Peloton, Frontier X, Eight Sleep, Renpho, Mi Fitness (Xiaomi), BodySpec, ClassPass, Urban Sports Club, TrainerRoad, Xert, Clue, Flo, Ultrahuman, Fitbod, Strong, Technogym, LYFTA and Google Sheets. Connectors store activities, days and body measurements, so meals or calendar events also need a change to the app. Read the terms of the service first: [some do not allow AI](docs/limits-and-lessons.md#other-services-and-ai).

## Repository layout

| Path | What it is |
|---|---|
| `server/main.ts` | The HTTP server: routes, login, chat stream, static files |
| `server/coach.ts`, `server/tools.ts`, `server/query.ts` | The coach: the prompt and its tools |
| `server/bedrock.ts` | The models, the call to Amazon Bedrock and the loop that runs the tools |
| `server/blocks.ts` | The pages and every block, with the numbers computed from the database |
| `server/evolve.ts`, `server/engineer.ts`, `server/check.ts` | The self-change: write, check, swap, undo |
| `server/routines.ts` | Hevy routines: draft, validate, send |
| `server/records.ts`, `sources.ts`, `samsung.ts`, `apple.ts` | Confirmed records and imports |
| `server/connectors.ts`, `server/connectors/` | The sources the coach can add, one file per service. Garmin is the example |
| `server/athlete.ts` | Loads who the app is for from the data folder |
| `web/` | React 19 and Vite; all colours, fonts and spacing are tokens in `styles.css` |
| `example/` | The fictional athlete used by `yarn demo` |
| `scripts/deploy.sh` | Builds and sends the app to a Sprite |
| `docs/` | [Setup](docs/setup.md), [Sprites](docs/fly-sprites.md), [security](docs/security.md), [limits and lessons](docs/limits-and-lessons.md), [submission](docs/SUBMISSION.md) |

About 4,000 lines of TypeScript and CSS, with six runtime dependencies: React, React DOM, fflate, lucide-react, react-body-highlighter and the Urbanist font.

## Measured

On a Sprite, with the fictional athlete and GLM 4.7 Flash through the connector, a few runs each:

- A question about progress: 3 to 5 s.
- Creating or editing a page: 4 to 13 s.
- Three complete Hevy routines, drafted from the last sessions: 16 to 37 s.
- One message: US$ 0.0004 to 0.004 at list price.
- A new block ("week streak") written by GLM 4.7, checked and live: 65 s, about US$ 0.11, one run. GLM 4.7 Flash did it for US$ 0.04, passed every check and **got the number wrong**; see the limits below.

First sync with a real Hevy account: 50 workouts, 764 sets, 451 exercises in the catalogue.

## Honest limits

- **One athlete per Sprite.** There are no accounts, only a password.
- **A new block can calculate wrong.** The checks prove that it compiles, builds, renders and starts, not that its number is right. Compare it with something you know before you trust it, and undo it if it is off.
- **Code the coach writes runs as the app.** The login, the checks and the code that writes to Hevy are locked, but a new block could still read the file with the keys. See [docs/security.md](docs/security.md).
- **A connector the coach writes can read the wrong field.** It is only tried with your account after it is live. Compare the first import with the app it came from.
- It is a training tool, not medical advice.

## Set it up on your Sprite

Follow [docs/setup.md](docs/setup.md). In short: create a Sprite, write your `athlete.json` and `athlete.md`, run `scripts/deploy.sh`, create the service and connect the sources in the app.

## Credits

SpotlightCard and ShinyText from [React Bits](https://reactbits.dev), icons from [Lucide](https://lucide.dev), the body from react-body-highlighter, the Urbanist font. The photos behind the pages are AI-generated.
