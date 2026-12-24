// Puts screenshots side by side for a quick look: node tests/e2e/sheet.mjs out.png a b c
import sharp from 'sharp';
const [out, ...names] = process.argv.slice(2);
const imgs = await Promise.all(names.map(async (n) => { const { data, info } = await sharp(`test-output/${n}.png`).resize({ height: 1000, width: 1000, fit: 'inside', withoutEnlargement: true }).toBuffer({ resolveWithObject: true }); return { data, info }; }));
let x = 0;
const comp = imgs.map(({ data, info }) => { const o = { input: data, left: x, top: 0 }; x += info.width + 10; return o; });
await sharp({ create: { width: x, height: Math.max(...imgs.map((i) => i.info.height)), channels: 3, background: '#888' } }).composite(comp).png().toFile(`test-output/${out}`);
