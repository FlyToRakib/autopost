import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

const test = !!process.env.AUTOPOST_TEST;
export default defineConfig({
  srcDir: 'src',
  outDir: 'dist',
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: 'Autopost: Trending Posts for Facebook',
    short_name: 'Autopost',
    description: 'Finds the topic people care about now, writes a post about it and publishes it to your Facebook Page, Group or profile.',
    minimum_chrome_version: '125',
    permissions: ['storage', 'unlimitedStorage', 'alarms', 'scripting', 'notifications', 'idle'],
    // Asked for when the user turns on "Start with computer" or "Keep computer awake".
    optional_permissions: ['background', 'power'],
    host_permissions: test ? ['*://*/*'] : ['https://www.facebook.com/*', 'https://business.facebook.com/*', 'https://graph.facebook.com/*', 'https://news.google.com/*', 'https://trends.google.com/*'],
    // One site at a time, when the user adds a source, an AI account or a webhook.
    ...(test ? {} : { optional_host_permissions: ['*://*/*'] }),
    action: { default_title: 'Autopost' },
    commands: { pause: { suggested_key: { default: 'Alt+Shift+A' }, description: 'Pause or resume Autopost' } },
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'" },
  },
});
