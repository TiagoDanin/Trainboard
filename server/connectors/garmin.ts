// Garmin only opens its API to companies, so this reads the list of activities that Garmin Connect exports.
import type { Connector } from '../connectors.ts';
import { clockToSeconds, csvObjects, num, UserError } from '../util.ts';

/** The first match wins: "Treadmill Running" is not a run on the street. */
const SPORTS: [RegExp, string][] = [
  [/treadmill/i, 'treadmill'], [/running/i, 'run'], [/walking|hiking/i, 'walk'], [/indoor cycling|spin/i, 'spinning'], [/cycling|biking/i, 'cycling'],
  [/indoor rowing/i, 'rowing-machine'], [/rowing|kayak|canoe|paddl/i, 'canoe'], [/volleyball/i, 'volleyball'], [/elliptical/i, 'elliptical'], [/strength/i, 'strength'],
];
const number = (text: string | undefined) => num(text?.replaceAll(',', ''));
const METERS = /swim/i;

export default {
  name: 'Garmin', kind: 'file', accept: '.csv,text/csv',
  help: 'Runs, rides and other activities. In Garmin Connect on the web, in English and with metric units: Activities, All Activities, Export CSV.',
  parse(text) {
    const rows = csvObjects(text);
    if (!rows.length || !('Activity Type' in rows[0]) || !('Date' in rows[0])) throw new UserError('This is not the CSV of Garmin Connect in English. Export it from Activities, All Activities.');
    return {
      activities: rows.map((r) => {
        const type = r['Activity Type'];
        const distance = number(r.Distance);
        const seconds = clockToSeconds(r.Time ?? '');
        return {
          id: r.Date, date: r.Date.slice(0, 10), time: r.Date.slice(11, 16), title: r.Title, sport: SPORTS.find(([name]) => name.test(type))?.[1] ?? 'other',
          km: distance ? (METERS.test(type) ? distance / 1000 : distance) : null, seconds: seconds === null ? null : Math.round(seconds), kcal: number(r.Calories), avg_hr: number(r['Avg HR']),
        };
      }),
    };
  },
} satisfies Connector;
