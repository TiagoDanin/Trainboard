# CLAUDE.md

Working notes for agents on this repository. What the project is: [README.md](README.md). How it works: [ARCHITECTURE.md](ARCHITECTURE.md).

## Rules

- The model never calculates a number that is shown. New numbers go in `server/blocks.ts`.
- Anything that writes to an outside account or to the history goes through a proposal card first.
- No personal data in the repository: no real health values, names, keys or the address of a private Sprite. The athlete lives in the data folder. Screenshots use `yarn demo`.
- Interface text, code, comments and commits in English. Colours, fonts and spacing only through the tokens in `web/src/styles.css`.
- Node runs the TypeScript files directly: only erasable syntax, and imports with the `.ts` extension.
- No new dependency for something that takes a few lines.
- Schema changes are additive (`CREATE TABLE IF NOT EXISTS`).
- Commits follow Conventional Commits: `type(scope): description`.

## Commands

```bash
yarn build         # type check and bundle
yarn test
yarn demo && yarn start:demo
```

A change to the interface is done after you look at it at 390, 1440 and 2560 pixels wide.

## Add a source

Write `server/connectors/<service>.ts` with a default export of type `Connector`; `garmin.ts` is the example. The form, the login, the keys and the saving are in `server/connectors.ts`. Strava stays out of the repository because its API policy does not allow AI applications.

## Add a block

1. Write a builder in `server/blocks.ts` and register it in `CATALOG`. It returns a label, an optional value and a `viz`.
2. If no `viz` fits, add a kind to the `Viz` type and draw it in `web/src/Blocks.tsx`.
3. It has to render with an empty database. `server/check.ts` builds every block.
