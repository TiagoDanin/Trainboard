# Architecture

## The principle

The model chooses, deterministic code calculates, and the athlete approves whatever leaves the app or enters the history.

## Processes

| Process | Lives for | Can do |
|---|---|---|
| `node server/main.ts` | As long as the service runs | Everything: HTTP, database, keys, calls to Hevy and to the connected services |
| `node server/query.ts` | One query of the coach, up to 10 seconds | Read the training database |

## The two agents

Both run inside the server, on the loop in `server/bedrock.ts`: send the conversation to the Converse API of Amazon Bedrock, stream the text, run the tools the model asks for, repeat until it answers without one. A model only reaches what its tools do.

| Agent | Model | Limit | Tools |
|---|---|---|---|
| Coach | GLM 4.7 Flash; Qwen3 VL when the message has a photo | 14 turns, 4 minutes | `server/tools.ts`: read data, save layouts and pages, leave proposals |
| Engineer | GLM 4.7 | 80 turns, 15 minutes per attempt | `server/engineer.ts`: list, search, read and edit files in a copy of the source. `server/evolve.ts` adds the type check |

On a Sprite the endpoint is the Fly gateway, which adds the AWS key. On a computer it is AWS itself, with the key in `AWS_BEARER_TOKEN_BEDROCK`.

A small model needs help from the code. Each message carries the weekday, how long ago the last workout was, the routines in Hevy with their loads, and a table of the recent lifts with ids, first load and last session, so it does not have to look them up; and a routine that piles several exercises into one is refused with an explanation. GLM runs with reasoning on, and a turn that comes back with nothing but reasoning is asked once more without it.

## Data

Two SQLite files in the data folder:

- `trainboard.db`: activities, sets, days, measurements, pages, layouts, messages, proposals, the local copy of the Hevy catalogue and routines, and the history of changes to the app.
- `vault.db`: the password hash, the session secret and the keys. It is separate so that the SQL tool of the coach cannot reach it.

The athlete is data too. `athlete.json` has the name, the UTC offset and the goal; `athlete.md` has personal rules such as allergies and session structure, and goes to the coach with every message. Neither is in the repository.

Empty means unknown and is never stored as zero. Body composition is only compared within the same scale, because two scales can disagree by kilos on the same body.

## Blocks and pages

A page is a list of blocks (`type`, `size` and a few options) and a headline. `server/blocks.ts` validates the list, refuses what does not fit the grid and computes every value. The browser draws what it receives and calculates nothing.

Each saved layout is a new row, so undo means deleting the last one. A page whose block type no longer exists still opens, without that block.

## Data sources

Hevy, Samsung Health and Apple Health have their own import. Every other source is one file in `server/connectors/` that says how to get in (`key`, `oauth` or `file`) and turns the answer of the service into activities, days and measurements. `server/connectors.ts` does the rest: the form in Sources, the OAuth login, the keys in the vault, the validation and the rows. That file is locked, so the engineer can add a service without touching how keys and data are stored.

The file name is the id of the source. After every import, `dedupe()` in `server/sources.ts` removes the activities that another app already recorded.

## Cards

`propose_record` and `propose_routines` only insert a row in `proposals`. The chat shows it as a card and the server acts after the tap:

- A **record** is validated again with the values you may have corrected, then stored.
- **Routines** are checked against Hevy's own exercise and routine ids. Each one is marked as sent right after Hevy accepts it, so trying again after a failure does not send it twice. The version that was replaced is kept in the proposal.

## Changing itself

`server/evolve.ts` takes the brief the coach wrote:

1. Copies the source to a work folder in the data disk.
2. Runs the engineer on that copy.
3. Restores the locked files: the login, the model access, the connector framework, the evolution code, the checks, the Hevy writer and the tests. Config files are restored too, so no dependency can be added.
4. Runs the type check, the build and the tests at the same time, then boots the copy on another port with a copy of the database and builds every page and every block.
5. On a failure, sends the error back to the engineer, up to 3 attempts in all.
6. Saves the current version, swaps the folders, writes a message in the chat and restarts the service.

The last 10 versions are kept for the undo in Sources.
