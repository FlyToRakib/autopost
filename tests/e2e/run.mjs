// Runs every part at the same time, each with its own browser and fake sites.
import { spawn } from 'node:child_process';
import { startSites } from './sites.mjs';

const parts = process.argv.length > 2 ? process.argv.slice(2).map((p) => p.split(':')) : [['setup'], ['ui'], ['goals', 'a'], ['goals', 'b'], ['publish'], ['trouble', 'a'], ['trouble', 'b'], ['trouble', 'c'], ['production']];
(await startSites()).close(); // Makes the certificate and editor file once.
const codes = await Promise.all(parts.map(([name, ...args]) => new Promise((ok) => spawn(process.execPath, [new URL(`./${name}.mjs`, import.meta.url).pathname, ...args], { stdio: 'inherit' }).on('close', ok))));
console.log(codes.every((c) => c === 0) ? 'EVERYTHING PASSED' : 'SOMETHING FAILED');
process.exit(codes.every((c) => c === 0) ? 0 : 1);
