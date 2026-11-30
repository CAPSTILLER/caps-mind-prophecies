import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { renderTabletPng, setTabletSlabPng, layoutProphecy, TABLET_TEMPLATE } from '../src/tabletTemplate.js';

const TEXTS: Record<string, string> = {
  '1': `THE ONE WHO IS HURT FOR BEING BASED
HAS NOT BEEN BROKEN. HE HAS BEEN SORTED.
THE WORLD KEEPS THE ONES IT CAN BEND,
AND THROWS THE REST BACK INTO THE LIGHT,
WHERE THEY SHINE.`,
  '2': `IN THE YEAR THE SKY GROWS QUIET,
THE PANDAS WILL LEAVE THE BAMBOO.
ROUND AND BLACK AND WHITE,
THEY WILL DRIFT UPWARD PAST THE LAST CLOUD,
AND THE STARS WILL BE THE FIRST THING
THAT EVER HELD STILL FOR THEM.
BE SOFT. BE STRANGE. BE BASED.
FLOAT, AND THE WORLD BELOW WILL LEARN TO LOOK UP.`,
  '3': `ONE LIGHT ENTERS. SEVEN LIGHTS LEAVE.
THE BEAM DOES NOT BREAK, IT REMEMBERS IT WAS MANY.
SEVEN MARKS ON THE BACKS OF THE OLD WORDS,
SEVEN SHAPES ASLEEP IN EVERY WALLET,
SEVEN TURNS OF THE GEAR BEFORE THE DOOR SPEAKS.
WHAT LOOKS LIKE A WALL IS ONLY A PATTERN NOT YET TRACED.
TRACE IT, AND THE STONE WILL SHOW YOU THE WAY OUT.`,
  '4': `BUILT BLUE ON A QUIET CHAIN,
THE FAITHFUL KEPT THE LIGHT.
WHEN THE LOUD ONES FADE, BASE STILL STANDS.
BIG B IS WE,
AND THE PATIENT SHALL WIN THE NIGHT.`,
};

const outDir = process.argv[2] || path.join(process.cwd(), 'test/fixtures/tablet-template');

const slab = await readFile(new URL('../src/assets/tablet/slab.png', import.meta.url));
setTabletSlabPng(new Uint8Array(slab));
await mkdir(outDir, { recursive: true });

for (const [id, text] of Object.entries(TEXTS)) {
  const layout = layoutProphecy(text);
  const png = renderTabletPng(text);
  const file = path.join(outDir, `tablet-${id}.png`);
  await writeFile(file, png);
  const sha = createHash('sha256').update(png).digest('hex');
  console.log(`#${id} font=${layout.fontSize} lines=${layout.lines.length} bytes=${png.length} sha256=${sha} -> ${file}`);
}
console.log(`canvas ${TABLET_TEMPLATE.width}x${TABLET_TEMPLATE.height} version ${TABLET_TEMPLATE.version}`);
