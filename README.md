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

You need Node 24 or newer, Yarn 1 and, to talk to the coach, [Claude Code](https://claude.com/claude-code) signed in on this computer.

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
 claude -p           built-in tools off; it only has the 8 tools of server/mcp.ts
   |- query            one SELECT, on a read-only connection
   |- view_board, build_board, save_page, delete_page
   |                   chooses among 18 blocks; server/blocks.ts computes them
   |- propose_record,  leave a card waiting in the chat
   |  propose_routines   -> you tap -> the server saves it or sends it to Hevy
   '- evolve_app       queues a change to the app itself
                         -> a second claude -p edits a copy of the source
                         -> type check, build, tests, boot on a copy of the data
                         -> live, with the previous version kept for the undo
```

More in [ARCHITECTURE.md](ARCHITECTURE.md).

## Why this needs Sprites

| Sprite feature | How Trainboard uses it |
|---|---|
| **Persistent disk** | The database, the versions of the app and the code the coach wrote stay there between visits. No external database |
| **A real computer, not a function** | The coach compiles, tests and boots a new version of the app next to the one that is running |
| **Claude Code preinstalled** | The coach and the engineer are both `claude -p` processes on the Sprite |
| **Services** | The app runs as the `http` service and restarts into the new version by itself |
| **Keep-awake** | Held while a change is being written and tested, so the Sprite does not sleep halfway |
| **Public URL** | Opens on the phone at the gym; the app has its own password |
| **Connectors** | The app finds a Claude connector of the organization and uses it, so no Claude key is stored on the Sprite |

What is tested and what is not: [docs/fly-sprites.md](docs/fly-sprites.md).

## Data sources

| Source | What it brings | How |
|---|---|---|
| Hevy | Sets, loads and reps; the coach also creates and replaces routines | API key |
| Strava | Runs, canoeing and rides | OAuth, your own API app |
| Samsung Health | Sleep, steps, heart rate, water, volleyball | The .zip export |
| Photo | Weight and body fat from a scale or a watch screen | Sent in the chat, checked on a card |

The same activity recorded by two apps is counted once.

## Repository layout

| Path | What it is |
|---|---|
| `server/main.ts` | The HTTP server: routes, login, chat stream, static files |
| `server/coach.ts`, `server/mcp.ts` | The coach: the prompt, the `claude -p` process and its tools |
| `server/blocks.ts` | The pages and every block, with the numbers computed from the database |
| `server/evolve.ts`, `server/check.ts` | The self-change: write, check, swap, undo |
| `server/routines.ts` | Hevy routines: draft, validate, send |
| `server/records.ts`, `sources.ts`, `samsung.ts` | Confirmed records and imports |
| `server/athlete.ts` | Loads who the app is for from the data folder |
| `web/` | React 19 and Vite; all colours, fonts and spacing are tokens in `styles.css` |
| `example/` | The fictional athlete used by `yarn demo` |
| `scripts/deploy.sh` | Builds and sends the app to a Sprite |
| `video/shotlist.md` | The plan of the demo video |
| `docs/` | [Setup](docs/setup.md), [Sprites](docs/fly-sprites.md), [security](docs/security.md), [limits and lessons](docs/limits-and-lessons.md), [submission](docs/SUBMISSION.md) |

About 3,800 lines of TypeScript and CSS, with six runtime dependencies: React, React DOM, fflate, lucide-react, react-body-highlighter and the Urbanist font.

## Measured

On the live Sprite, one run each unless a range is given:

- Creating, editing or deleting a page: 3 to 12 s.
- Three complete Hevy routines, drafted from the last sessions: 23 s.
- A new block ("week streak") written by the coach, checked and live: 49 s.
- First sync with Hevy: 50 workouts, 764 sets, 451 exercises in the catalogue.

## Honest limits

- **One athlete per Sprite.** There are no accounts, only a password.
- **Code the coach writes runs as the app.** The login, the checks and the code that writes to Hevy are locked, but a new block could still read the file with the keys. See [docs/security.md](docs/security.md).
- **Strava forbids using its API data with AI.** Read [docs/limits-and-lessons.md](docs/limits-and-lessons.md) before you connect it.
- It is a training tool, not medical advice.

## Set it up on your Sprite

Follow [docs/setup.md](docs/setup.md). In short: create a Sprite, write your `athlete.json` and `athlete.md`, run `scripts/deploy.sh`, create the service and connect the sources in the app.

## Credits

SpotlightCard and ShinyText from [React Bits](https://reactbits.dev), icons from [Lucide](https://lucide.dev), the body from react-body-highlighter, the Urbanist font. The photos behind the pages are AI-generated.
