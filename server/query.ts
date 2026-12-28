// Runs one SELECT written by the model and prints the rows. It is a separate process so a slow query can be killed without freezing the app.
import { openReadOnly } from './db.ts';

const MAX_ROWS = 200;
const rows = [];
try {
  for (const row of openReadOnly().prepare(process.argv[2]).iterate()) if (rows.push(row) >= MAX_ROWS) break;
  console.log(JSON.stringify(rows));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
