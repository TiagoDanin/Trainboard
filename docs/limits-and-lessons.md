# Limits and lessons

## Limits

- **One athlete, one password.** No accounts and no sharing.
- **Fixed UTC offset.** A place with daylight saving is off by an hour for part of the year.
- **Hevy has no delete in its API.** The coach can create and replace routines, and you delete them in the app. Replacing works on a real account; creating one from nothing has only run in the tests.
- **Loads the coach does not know stay empty.** It does not guess the next plate of a machine: it keeps the current load and says so in the note.
- **Lists written by the coach are a snapshot.** Blocks of the app update by themselves; a `plan` or `note` block keeps what was written.
- **Samsung Health has no API here.** Sleep and steps are as recent as the last .zip.

## Strava and AI

The Strava API policy does not allow its data to be used with AI models, and it limits how long the data may be cached. The coach reads the same database that the Strava import fills. If you connect Strava, that is your decision and Strava may revoke the access. The app works without it.

## Lessons

- **Let the code do the arithmetic.** With numbers computed in one place, a page built by the coach and a page built by hand cannot disagree.
- **A draft plus a tap beats a permission question.** The coach does the work in one go, and you review something concrete.
- **The result is the last JSON line.** Claude Code can print a JSON warning before its answer. Reading the first line broke the first self-change.
- **Undo needs a floor.** Pressing it repeatedly could empty a page the coach had created. It now stops at the first version.
- **Hevy names the same exercise in several ways**, and by language. Progress broke into separate lines until names were mapped to one key per lift.
- **Two scales, two bodies.** They disagreed by 8 kg of muscle on the same person, so trends never mix sources.
