// Renders the extension icons from one SVG: node scripts/icons.mjs
import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';

// A speech bubble (a post) holding a rising line (a trend).
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
<rect width="128" height="128" rx="30" fill="#4f46e5"/>
<path d="M36 26h56a14 14 0 0 1 14 14v36a14 14 0 0 1-14 14H62L42 106V90h-6a14 14 0 0 1-14-14V40a14 14 0 0 1 14-14z" fill="#fff"/>
<path d="M40 72l16-16 12 11 20-23M74 43h15v15" fill="none" stroke="#4f46e5" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
mkdirSync('public/icon', { recursive: true });
writeFileSync('public/logo.svg', svg);
for (const s of [16, 32, 48, 128]) await sharp(Buffer.from(svg), { density: 300 }).resize(s, s).png().toFile(`public/icon/${s}.png`);
