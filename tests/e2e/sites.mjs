// Fake Facebook, Business Suite, ChatGPT, Gemini, news feeds, Graph API and webhook on one local server.
// The test browser sends every address here, so nothing real can be reached.
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { build } from 'vite';
import { answer, POLITICS, STORIES } from './stories.mjs';

export const ME = '1000001';
export const PAGE = { id: '555000111', name: 'My News Page', path: '/mynewspage' };
export const GROUP = { id: '777000222', name: 'City Talk Group' };

async function assets() {
  const dir = new URL('../../test-output/', import.meta.url).pathname;
  mkdirSync(dir, { recursive: true });
  if (!existsSync(`${dir}key.pem`)) execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${dir}key.pem`, '-out', `${dir}cert.pem`, '-days', '30', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  if (!existsSync(`${dir}lexical/lexical.js`)) await build({ configFile: false, logLevel: 'error', build: { outDir: `${dir}lexical`, lib: { entry: new URL('./lexical-entry.js', import.meta.url).pathname, formats: ['iife'], name: 'x', fileName: () => 'lexical.js' } } });
  return { key: readFileSync(`${dir}key.pem`), cert: readFileSync(`${dir}cert.pem`), lexical: readFileSync(`${dir}lexical/lexical.js`) };
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export async function startSites() {
  const a = await assets();
  const state = {
    /** fb: normal | login | slow | check | noconfirm | hang | nobutton ; ai: normal | signedout | refuse | wait | lie | limit */
    fb: 'normal', ai: 'normal', suiteAsset: '', hook: 200, api: 200, approval: false, relay: true, growth: 0,
    /** How many stories the politics feed shows. */
    politics: 1, posts: [], pending: [], hooks: [], visits: [], prompts: [], clicks: 0,
  };
  const now = () => Math.floor(Date.now() / 1000);

  const relayPosts = (path) => {
    if (path.startsWith('/groups/')) return state.posts.filter((p) => p.place === 'group');
    if (path === PAGE.path) return state.posts.filter((p) => p.place === 'page');
    if (path.startsWith('/profile.php')) return state.posts.filter((p) => p.place === 'profile');
    const n = Number(path.match(/source(\d)/)?.[1]);
    if (!n) return [];
    return STORIES.map((s, i) => ({ id: `90${n}0${i}`, text: `${s.titles[(n - 1) % 3]}. People are talking about it.`, at: now() - 3600 * (i + 1), likes: 300 - i * 40 + state.growth * 50, comments: 120 - i * 15 + state.growth * 20, shares: 40, owner: `source${n}` }));
  };
  const facebook = (path, res) => {
    if (state.fb === 'login') return `<html><body><form><input name="email"><input type="password" name="pass"><button>Log in</button></form></body></html>`;
    const group = path.startsWith('/groups/');
    const pending = path.includes('my_pending_content');
    const profile = path.startsWith('/profile.php') || path === '/';
    const name = pending ? 'Your content' : group ? GROUP.name : path === PAGE.path ? PAGE.name : profile ? 'Test Person' : `${path.slice(1)} News`;
    const id = group ? GROUP.id : path === PAGE.path ? PAGE.id : profile ? ME : `9${path.replace(/\D/g, '')}00000`;
    const posts = pending ? [] : relayPosts(path);
    const records = {};
    for (const p of posts) {
      records[`S${p.id}`] = { __id: `S${p.id}`, __typename: 'Story', post_id: p.id, creation_time: p.at, url: `https://www.facebook.com/x/posts/${p.id}`, message: { __ref: `M${p.id}` }, actors: { __refs: [`A${p.owner ?? id}`] }, feedback: { __ref: `F${p.id}` } };
      records[`M${p.id}`] = { __id: `M${p.id}`, text: p.text };
      records[`A${p.owner ?? id}`] = { __id: `A${p.owner ?? id}`, id: p.owner ?? id, name };
      records[`F${p.id}`] = { __id: `F${p.id}`, reaction_count: { __ref: `R${p.id}` }, share_count: { __ref: `H${p.id}` }, 'comment_rendering_instance{}': { __ref: `C${p.id}` } };
      records[`R${p.id}`] = { __id: `R${p.id}`, count: p.likes ?? 0 };
      records[`H${p.id}`] = { __id: `H${p.id}`, count: p.shares ?? 0 };
      records[`C${p.id}`] = { __id: `C${p.id}`, comments: { __ref: `T${p.id}` } };
      records[`T${p.id}`] = { __id: `T${p.id}`, total_count: p.comments ?? 0 };
    }
    const mayPost = group || path === PAGE.path || (profile && path !== '/');
    return `<!doctype html><html><head><title>${esc(name)} | Facebook</title><script src="/lexical.js"></script></head><body><script type="application/json">{"${group ? 'groupID' : 'userID'}":"${id}","USER_ID":"${ME}","x":1${path === PAGE.path || path.includes('source') ? ',"category_name":"News"' : ''}}</script>
<script>const R=${JSON.stringify(records)};
window.require=(n)=>{if(n==='CurrentUserInitialData')return{USER_ID:'${ME}',NAME:'Test Person'};if(n==='CometRelayEnvironment'){if(${!state.relay})throw 1;return{getStore:()=>({getSource:()=>({get:(i)=>R[i],getRecordIDs:()=>Object.keys(R)})})}}throw 1}</script>
<div role="navigation">Facebook</div>${state.fb === 'slow' ? '<div role="dialog">You’re Temporarily Blocked. It looks like you were misusing this feature by going too fast.</div>' : ''}${state.fb === 'check' ? '<div role="dialog">Confirm your identity to continue</div>' : ''}
<main role="main"><h1>${esc(name)}</h1>${pending ? state.pending.map((p) => `<p>${esc(p.text)}</p>`).join('') : ''}
${mayPost ? `<div role="button" id="open" style="padding:9px;border:1px solid">${group ? 'Write something...' : 'What’s on your mind, Test?'}</div>` : ''}
${posts.map((p) => `<div role="article" style="min-height:420px"><h3>${esc(name)}</h3><a href="https://www.facebook.com/x/posts/${p.id}">1h</a><div data-ad-preview="message">${esc(p.text)}</div><span aria-label="Like: ${p.likes ?? 0} people">${p.likes ?? 0}</span><span>${p.comments ?? 0} comments</span> <span>${p.shares ?? 0} shares</span></div>`).join('')}</main><div id="layer"></div><div role="status" id="say"></div>
<script>${composer(group ? 'group' : profile ? 'profile' : 'page')}
document.getElementById('open')?.addEventListener('click',()=>setTimeout(()=>{document.getElementById('layer').innerHTML='<div role="dialog" aria-label="Create post"><h2>Create post</h2><div role="button" aria-label="Edit privacy. Sharing with Public.">Public</div><div id="ed" contenteditable="true" role="textbox" aria-placeholder="What is on your mind?" style="min-height:60px;border:1px solid"></div><div role="button" aria-label="Post" aria-disabled="true" id="post" style="padding:9px;background:#ddd">Post</div></div>';mount()},400));</script></body></html>`;
  };
  const composer = (place) => `let words='';function mount(){makeEditor(document.getElementById('ed'),(t)=>{words=t;document.getElementById('post').setAttribute('aria-disabled',String(!t.trim()))});
document.getElementById('post').addEventListener('click',async()=>{if(document.getElementById('post').getAttribute('aria-disabled')==='true')return;
const r=await (await fetch('/__post',{method:'POST',body:JSON.stringify({place:'${place}',text:words})})).json();
if(r.say)document.getElementById('say').textContent=r.say;if(r.close){const l=document.getElementById('layer');if(l&&l.innerHTML)l.innerHTML='';else editor.update(()=>{location.hash='done'})}})}`;
  const suite = (asset) => `<!doctype html><html><head><title>Meta Business Suite</title><script src="/lexical.js"></script></head><body><script type="application/json">{"USER_ID":"${ME}"}</script><div role="navigation">Business Suite</div><main role="main"><h1>Create post</h1><p>Post to ${esc(asset)}</p><div id="ed" contenteditable="true" role="textbox" aria-label="Write into the dialogue box to include text with your post." style="min-height:80px;border:1px solid"></div>${state.fb === 'nobutton' ? '' : '<div role="button" id="post" aria-disabled="true" style="padding:9px;background:#ddd">Publish</div>'}</main><div role="status" id="say"></div><script>${composer('page')}
if(${state.fb === 'nobutton'}){makeEditor(document.getElementById('ed'),()=>{})}else setTimeout(mount,300)</script></body></html>`;
  const ai = (which) => {
    const turn = which === 'gemini';
    return `<!doctype html><html><head><title>${which}</title></head><body>${state.ai === 'signedout' ? '<a href="/auth/login">Log in</a><h1>Log in to continue</h1>' : `<main id="t"></main><form onsubmit="return false"><div id="prompt-textarea" class="ProseMirror" contenteditable="true" style="min-height:40px;border:1px solid;white-space:pre-wrap"></div><button type="button" data-testid="send-button" id="composer-submit-button">Send</button></form>
<script>const t=document.getElementById('t'),p=document.getElementById('prompt-textarea');document.getElementById('composer-submit-button').onclick=async()=>{const text=p.innerText;p.innerHTML='';
const u=document.createElement('section');u.dataset.turn='user';u.innerHTML='<div data-message-author-role="user"></div>';u.firstChild.textContent=text;t.append(u);
const s=document.createElement('button');s.dataset.testid='stop-button';s.textContent='Stop';document.body.append(s);
const r=await (await fetch('/__ai',{method:'POST',body:text})).text();await new Promise(r=>setTimeout(r,400));
const b=document.createElement('section');b.dataset.turn='assistant';b.innerHTML='<div data-message-author-role="assistant"><div><div class="markdown" style="white-space:pre-wrap"></div></div></div>';b.querySelector('.markdown').textContent=r.replace(/\`\`\`(json)?/g,'');t.append(b);s.remove()}</script>`}</body></html>`;
  };
  const news = (host, q) => {
    const google = host === 'news.google.com';
    const items = host.includes('politics') ? POLITICS.slice(0, state.politics).map((s, i) => ({ t: s.titles[0], n: 0, i: 20 + i })) : STORIES.flatMap((s, i) => s.titles.map((t, n) => ({ t, n, i }))).filter((x) => google || x.n === (host.includes('two') ? 1 : 2));
    return `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title>${items.map((x) => { const pub = ['Daily Star Line', 'City Times', 'Metro Post'][x.n]; return `<item><title>${esc(google ? `${x.t} - ${pub}` : x.t)}</title><link>https://${host}/${x.i}-${x.n}</link><guid>${q}${x.i}-${x.n}</guid><pubDate>${new Date(Date.now() - (x.i + 1) * 1800e3).toUTCString()}</pubDate><description>${esc(x.t)}</description>${google ? `<source url="https://x.example">${pub}</source>` : ''}</item>`; }).join('')}</channel></rss>`;
  };

  const server = https.createServer({ key: a.key, cert: a.cert }, async (req, res) => {
    const host = (req.headers.host ?? '').split(':')[0];
    const url = new URL(req.url, `https://${host}`);
    let body = '';
    for await (const c of req) body += c;
    const send = (text, type = 'text/html', code = 200) => { res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'access-control-allow-origin': '*' }); res.end(text); };
    const json = (o, code = 200) => send(JSON.stringify(o), 'application/json', code);
    if (url.pathname === '/lexical.js') return send(a.lexical, 'text/javascript');
    if (url.pathname === '/favicon.ico') return send('', 'image/png', 404);
    if (url.pathname === '/__post') {
      state.clicks++;
      const { place, text } = JSON.parse(body);
      const post = { id: String(4000000 + state.posts.length + state.pending.length), place, text, at: now(), likes: 40, comments: 12, shares: 3 };
      if (place === 'group' && state.approval) { state.pending.push(post); return json({ close: true, say: 'Your post was submitted for approval by admins.' }); }
      state.posts.push(post);
      if (state.fb === 'hang') return; // Facebook took the post but never answers.
      if (state.fb === 'noconfirm') return json({});
      return json({ close: true, say: host.startsWith('business') ? 'Your post is published' : '' });
    }
    if (url.pathname === '/__ai') { state.prompts.push(body); const r = answer(body, state.ai); return send(typeof r === 'string' ? r : 'I can’t help with that because of our content policy.', 'text/plain'); }
    // A page that never finishes loading.
    if (url.pathname === '/stuck') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.write(`<html><body><h1>Stuck</h1>${' '.repeat(2000)}`); }
    if (host === 'www.facebook.com') { state.visits.push({ at: Date.now(), path: url.pathname }); return send(facebook(url.pathname, res)); }
    if (host === 'business.facebook.com') { state.visits.push({ at: Date.now(), path: 'suite' }); if (state.suiteAsset && url.searchParams.get('asset_id') !== state.suiteAsset) { res.writeHead(302, { location: `/latest/composer/?asset_id=${state.suiteAsset}` }); return res.end(); } return send(suite(url.searchParams.get('asset_id'))); }
    if (host === 'chatgpt.com' || host === 'gemini.google.com') return send(ai(host === 'chatgpt.com' ? 'chatgpt' : 'gemini'));
    if (host === 'graph.facebook.com') {
      if (!/^Bearer good/.test(req.headers.authorization ?? '')) return json({ error: { code: 190, message: 'Invalid token' } }, 401);
      if (url.pathname.endsWith('/me')) return json({ id: PAGE.id, name: 'Api Page', link: 'https://www.facebook.com/apipage' });
      if (req.method === 'POST') { state.posts.push({ id: `${PAGE.id}_${state.posts.length}`, place: 'api', text: JSON.parse(body).message, at: now() }); return state.api === 200 ? json({ id: state.posts.at(-1).id }) : json({ error: { code: 1, message: 'Server error' } }, 500); }
      if (url.pathname.endsWith('/feed')) return json({ data: state.posts.filter((p) => p.place === 'api').map((p) => ({ id: p.id, message: p.text, created_time: new Date(p.at * 1000).toISOString(), permalink_url: `https://www.facebook.com/${p.id}` })) });
      return json({ reactions: { summary: { total_count: 9 } }, comments: { summary: { total_count: 2 } }, shares: { count: 1 } });
    }
    if (host === 'hook.example.com') { state.hooks.push({ body: JSON.parse(body), sig: req.headers['x-autopost-signature'], raw: body }); return json({}, state.hook); }
    if (host === 'api.fake-ai.com') { const { messages } = JSON.parse(body); state.prompts.push(messages.at(-1).content); return json({ choices: [{ message: { role: 'assistant', content: answer(messages.at(-1).content) } }] }); }
    if (host === 'trends.google.com') return send(`<?xml version="1.0"?><rss xmlns:ht="https://trends.google.com/trending/rss" version="2.0"><channel><item><title>cricket final</title><ht:news_item><ht:news_item_title>Final tonight</ht:news_item_title></ht:news_item></item><item><title>metro rail</title></item></channel></rss>`, 'application/xml');
    if (host === 'news.google.com' || host.startsWith('feed-') || /rss|feed/.test(url.pathname)) return send(news(host, url.searchParams.get('q') ?? ''), 'application/xml');
    if (host === 'site.example.com') return send(`<html><body><h1>Site</h1>${STORIES.map((s, i) => `<h2><a href="/story-${i}">${s.titles[0]}</a></h2>`).join('')}</body></html>`);
    return send('not found', 'text/plain', 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { state, port: server.address().port, close: () => server.closeAllConnections() ?? server.close(), validSignature: (h, secret) => { const m = h.sig?.match(/^t=(\d+),v1=(\w+)$/); return !!m && createHmac('sha256', secret).update(`${m[1]}.${h.raw}`).digest('hex') === m[2]; } };
}
