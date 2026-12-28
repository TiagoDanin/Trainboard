// Builds every page, and every block of the catalog, on the data folder it is given. A changed version must pass this before it goes live.
import { buildScreen, CATALOG, listPages } from './blocks.ts';

for (const page of listPages()) {
  const { blocks } = buildScreen(page.id);
  if (/NaN|undefined|Infinity/.test(JSON.stringify(blocks))) throw new Error(`Page ${page.id} has an invalid number: ${JSON.stringify(blocks).slice(0, 600)}`);
}
for (const [type, { build }] of Object.entries(CATALOG)) {
  const block = build({ type, size: 'wide', title: 'Title', text: 'Text', items: [{ name: 'a', value: 'b' }] });
  if (!block.label || !block.viz) throw new Error(`Block ${type} has no label or viz.`);
}
// Importing it loads every connector and refuses the malformed ones. Their services are not called: the check has no keys.
await import('./connectors.ts');
console.log('ok');
