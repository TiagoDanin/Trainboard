# Architecture

## The principle

The model chooses, deterministic code calculates, and the athlete approves whatever leaves the app or enters the history.

## Processes

| Process | Lives for | Can do |
|---|---|---|
| `node server/main.ts` | As long as the service runs | Everything: HTTP, database, keys, calls to Hevy and Strava |
| `claude -p` (coach, Sonnet) | One message, up to 4 minutes | Only the MCP tools. No shell, files or network tools |
| `node server/mcp.ts` | One message, started by the coach | Read data, save layouts and pages, leave proposals. It never opens the file with the keys |
| `claude -p` (engineer, Opus) | One change, up to 15 minutes per attempt | Read, edit and search files in a copy of the source. No shell |

## Data

Two SQLite files in the data folder:

- `trainboard.db`: activities, sets, days, measurements, pages, layouts, messages, proposals, the local copy of the Hevy catalogue and routines, and the history of changes to the app.
- `vault.db`: the password hash, the session secret and the keys. It is separate so that the SQL tool of the coach cannot reach it.

The athlete is data too. `athlete.json` has the name, the UTC offset and the goal; `athlete.md` has personal rules such as allergies and session structure, and goes to the coach with every message. Neither is in the repository.

Empty means unknown and is never stored as zero. Body composition is only compared within the same scale, because two scales can disagree by kilos on the same body.

## Blocks and pages

A page is a list of blocks (`type`, `size` and a few options) and a headline. `server/blocks.ts` validates the list, refuses what does not fit the grid and computes every value. The browser draws what it receives and calculates nothing.

Each saved layout is a new row, so undo means deleting the last one. A page whose block type no longer exists still opens, without that block.

## Cards

`propose_record` and `propose_routines` only insert a row in `proposals`. The chat shows it as a card and the server acts after the tap:

- A **record** is validated again with the values you may have corrected, then stored.
- **Routines** are checked against Hevy's own exercise and routine ids. Each one is marked as sent right after Hevy accepts it, so trying again after a failure does not send it twice. The version that was replaced is kept in the proposal.

## Changing itself

`server/evolve.ts` takes the brief the coach wrote:

1. Copies the source to a work folder in the data disk.
2. Runs the engineer on that copy.
3. Restores the locked files: the login, the evolution code, the checks, the Hevy writer and the tests. Config files are restored too, so no dependency can be added.
4. Runs the type check, the build and the tests at the same time, then boots the copy on another port with a copy of the database and builds every page and every block.
5. On a failure, sends the error back to the engineer, up to 3 attempts in all.
6. Saves the current version, swaps the folders, writes a message in the chat and restarts the service.

The last 10 versions are kept for the undo in Sources.
