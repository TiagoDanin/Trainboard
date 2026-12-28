# Limits and lessons

## Limits

- **One athlete, one password.** No accounts and no sharing.
- **Fixed UTC offset.** A place with daylight saving is off by an hour for part of the year.
- **Hevy has no delete in its API.** The coach can create and replace routines, and you delete them in the app. Replacing works on a real account; creating one from nothing has only run in the tests.
- **Loads the coach does not know stay empty.** It does not guess the next plate of a machine: it keeps the current load and says so in the note.
- **GLM 4.7 Flash still misreads some requests.** Asked in Portuguese for the workout of a Thursday, it answered twice with the volleyball of another day. Requests in English did better. Routines can take from 8 to more than 50 seconds.
- **Lists written by the coach are a snapshot.** Blocks of the app update by themselves; a `plan` or `note` block keeps what was written.
- **Samsung Health has no API here.** Sleep and steps are as recent as the last .zip.
- **Garmin has no API for one person.** It only opens to companies, so the app reads the CSV of Garmin Connect. That import and the Apple Health one were tested with files made for the tests.
- **A new connector is not proven by the checks.** They show that it compiles and loads, not that the service answers as the engineer expects. In a trial, a first Oura connector passed every check and read the minutes of sleep from an endpoint that only has the score.

## Other services and AI

A connector fills the database that the coach reads, and the coach is an AI model. Each service has its own terms for that. The [Strava API policy](https://www.strava.com/legal/api_policy), for example, does not allow data from its API in AI applications, which is why Strava is not in this repository. If you ask the coach to connect a service like that, it is your decision, on your Sprite and with your own API app, and the service may revoke the access.

## Lessons

- **Let the code do the arithmetic.** With numbers computed in one place, a page built by the coach and a page built by hand cannot disagree.
- **A draft plus a tap beats a permission question.** The coach does the work in one go, and you review something concrete.
- **Give a small model less to look up.** GLM 4.7 Flash invented exercise ids and loads until each message carried them in a table computed by the app. With real data it also followed an old plan instead of the routine of the day, until the routines came with the message too.
- **Do not let a small model write a date.** It was off by a day even with the calendar in the message. Now it names the weekday and the app writes the date in the title.
- **Passing the checks is not being right.** Twice GLM 4.7 Flash wrote a week streak block that compiled and rendered with a wrong count. Changes to the app now go to GLM 4.7.
- **Undo needs a floor.** Pressing it repeatedly could empty a page the coach had created. It now stops at the first version.
- **Hevy names the same exercise in several ways**, and by language. Progress broke into separate lines until names were mapped to one key per lift.
- **Two scales, two bodies.** They disagreed by 8 kg of muscle on the same person, so trends never mix sources.
