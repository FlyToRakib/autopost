// The build that users get: asks for little, opens setup, and reaches Facebook without an extra question.
import { readFileSync } from 'node:fs';
import { check, done, launch, limit, step, suite, user } from './lib.mjs';
import { startSites } from './sites.mjs';
suite('production');
const sites = await startSites();
const b = await launch(sites.port, { ext: 'dist/chrome-mv3' });
step.page = b;
limit(100, () => b.close());
const u = user(b);
await step('asks only for the permissions it needs', async () => {
  const m = JSON.parse(readFileSync('dist/chrome-mv3/manifest.json', 'utf8'));
  check(!m.host_permissions.includes('*://*/*') && m.optional_host_permissions[0] === '*://*/*', 'too many sites at install');
  check(m.icons[128] && !m.permissions.includes('tabs') && !m.permissions.includes('cookies'), JSON.stringify(m.permissions));
  check(await b.js(`chrome.permissions.contains({origins:['https://chatgpt.com/*']}).then(x=>!x)`), 'ChatGPT is allowed without asking');
});
await step('setup opens; Facebook and news work at once', async () => {
  await u.click('I understand, begin');
  await b.setStore('settings', { setupStep: 2 });
  await u.click('Check sign-in');
  await u.sees('Signed in as Test Person', 40_000);
  await u.click('Continue');
  await u.fill('Paste a link', 'বাংলাদেশ');
  await u.click('Check link');
  await u.click('Add this source');
  await u.sees('Added (1)');
  check(!b.errors.length, b.errors.join('; '));
});
await b.close(); sites.close(); done(); process.exit();
