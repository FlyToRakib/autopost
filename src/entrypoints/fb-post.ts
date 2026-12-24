import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script';
import { fill, submit } from '@/facebook/composer';

/** Loaded only into the Facebook tab of the work window, and only to post. */
export default defineUnlistedScript(() => {
  (globalThis as any).__autopostPost = { fill, submit };
});
