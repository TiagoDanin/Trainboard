# Facts about some services, for whoever writes a connector

Taken from the official API references in December 2026. Every service here answers in JSON.

## Oura

- `oauth`. Authorize at `https://cloud.ouraring.com/oauth/authorize`, token at `https://api.ouraring.com/oauth/token`, scope `daily workout`. The athlete creates the app at cloud.ouraring.com/oauth/applications.
- `https://api.ouraring.com/v2/usercollection/<name>?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD&next_token=...` answers `{ data, next_token }`. Repeat with both dates until `next_token` is empty.
- `daily_activity`: `day`, `steps`, `total_calories` (kcal). Its walking distance is an estimate, leave it out.
- `sleep`: one row per period. `day`, `type` (the night is `long_sleep`), `total_sleep_duration` in seconds, `lowest_heart_rate`.
- `daily_sleep`: `day` and `score`, nothing else of use.
- `workout`: `id`, `day`, `activity`, `calories`, `distance` in meters, `start_datetime` and `end_datetime` with the local offset. No heart rate.

## WHOOP

- `oauth`. Authorize at `https://api.prod.whoop.com/oauth/oauth2/auth`, token at `https://api.prod.whoop.com/oauth/oauth2/token`, scope `offline read:workout read:sleep read:recovery`. Without `offline` there is no refresh token. The athlete creates the app at developer-dashboard.whoop.com.
- `https://api.prod.whoop.com/developer/v2/<path>?limit=25&start=<ISO>&end=<ISO>&nextToken=...` answers `{ records, next_token }`. 25 is the largest limit.
- `activity/workout`: `id`, `sport_name`, `start` and `end` in UTC, `timezone_offset` like `-05:00` to add to them, `score.average_heart_rate`, `score.kilojoule` (divide by 4.184 for kcal), `score.distance_meter`. `score` is missing until `score_state` is `SCORED`.
- `activity/sleep`: `id`, `nap`, `start`, `end`, `timezone_offset`, `score.sleep_performance_percentage`, `score.stage_summary` with `total_light_sleep_time_milli`, `total_slow_wave_sleep_time_milli` and `total_rem_sleep_time_milli`. The day is the local date of `end`.
- `recovery`: `sleep_id`, `score.resting_heart_rate`.

## Intervals.icu

- `key`, with one field, the API key from Settings, Developer. Header `Authorization: Basic ` and the base64 of `API_KEY:<key>`, where `API_KEY` is that literal word. The athlete id `0` means the owner of the key.
- `https://intervals.icu/api/v1/athlete/0/activities?oldest=YYYY-MM-DD&newest=YYYY-MM-DD` answers a list, in one page: `id`, `start_date_local`, `type`, `name`, `distance` in meters, `moving_time` in seconds, `calories`, `average_heartrate`, `average_temp`.
- `https://intervals.icu/api/v1/athlete/0/wellness?oldest=YYYY-MM-DD&newest=YYYY-MM-DD` answers a list with one row per day: `id` is the date, `restingHR`, `sleepSecs`, `sleepScore`, `steps`, `weight` in kg, `bodyFat` in percent.
