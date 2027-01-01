// Roman Tactics for the Steam Deck. The whole game is packed in, so it plays without internet.
// With internet it looks for a newer version on the web each time it starts, plays that, and keeps it for next time. Saves are the same either way.
const { app, BrowserWindow, session, protocol, shell, net } = require('electron');
const fs = require('fs'), path = require('path');
const WEB = process.env.RT_WEB || 'https://cablelag.github.io/roman-tactics/', HOME = 'game://app/index.html';
const PACK = process.env.RT_PACK || (app.isPackaged ? path.join(process.resourcesPath, 'game') : path.join(__dirname, '..'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
protocol.registerSchemesAsPrivileged([{ scheme: 'game', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', webp: 'image/webp', avif: 'image/avif', ogg: 'audio/ogg', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
// files named after what is in them never change, so a copy is as good as the web's
const FIXED = /^(a\/[0-9a-f]{14}\.\w+|(art|game|deck)-[0-9a-f]{14}\.(js|css))$/, NEW = () => path.join(app.getPath('userData'), 'newer');
let index = null, from = 'pack';
const pull = async (f, ms) => { const r = await net.fetch(WEB + f, { cache: 'no-store', signal: AbortSignal.timeout(ms), bypassCustomProtocolHandlers: true }); if (!r.ok) throw new Error(f + ' ' + r.status); return Buffer.from(await r.arrayBuffer()); };
const write = (f, b) => { const p = path.join(NEW(), f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p + '.part', b); fs.renameSync(p + '.part', p); };
const local = f => [path.join(PACK, f), path.join(NEW(), f)].find(p => fs.existsSync(p));
const good = b => /DECK\.boot\(/.test(b) && /<\/html>\s*$/.test(b);
const waits = new Map(); // one download for each file, however many ask
function get(f) { const p = local(f); if (p) return fs.promises.readFile(p); if (!FIXED.test(f)) return Promise.reject(new Error('missing ' + f)); if (!waits.has(f)) waits.set(f, (async () => { for (let i = 1; ; i++) try { const b = await pull(f, 60000); write(f, b); return b; } catch (e) { if (i > 2) throw e; } })().finally(() => waits.delete(f))); return waits.get(f); }
async function choose() {
  const packed = fs.readFileSync(path.join(PACK, 'index.html')), kept = path.join(NEW(), 'index.html'), stamp = path.join(NEW(), 'packed.txt'), v = app.getVersion();
  // a newly downloaded app is newer than what an older one had kept
  const old = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8') : v; if (old != v) fs.rmSync(kept, { force: true }); fs.mkdirSync(NEW(), { recursive: true }); fs.writeFileSync(stamp, v);
  index = fs.existsSync(kept) ? fs.readFileSync(kept) : packed; from = fs.existsSync(kept) ? 'kept' : 'pack';
  try { const web = await pull('index.html', 5000); if (good(web.toString()) && !web.equals(index)) { const main = [...web.toString().matchAll(/(?:art|game|deck)-[0-9a-f]{14}\.(?:js|css)/g)].map(m => m[0]); await Promise.all([...new Set(main)].map(get)); index = web; from = 'web'; keep(web); } } catch (e) { console.log('no newer version:', e.message); } }
// the rest of a newer version comes in behind the game; only when all of it is here does it count as kept
async function keep(web) { try { const list = JSON.parse((await pull('sw.js', 20000)).toString().match(/new Set\((\[.*?\])\)/)[1]).filter(f => FIXED.test(f)), todo = list.filter(f => !local(f)); let i = 0; await Promise.all([1, 2, 3].map(async () => { while (i < todo.length) await get(todo[i++]); })); write('index.html', web); const want = new Set(list); for (const d of ['', 'a']) { const dir = path.join(NEW(), d); if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) { const n = path.posix.join(d, f); if (FIXED.test(n) && !want.has(n)) fs.rmSync(path.join(dir, f)); } } console.log('kept for next time:', todo.length, 'new files'); } catch (e) { console.log('not all of it arrived:', e.message); } }
async function go() {
  session.defaultSession.protocol.handle('game', async req => { const f = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html'; if (f.includes('..')) return new Response('', { status: 400 }); try { return new Response(f == 'index.html' ? index : await get(f), { headers: { 'content-type': TYPES[f.split('.').pop()] || 'application/octet-stream' } }); } catch (e) { return new Response(e.message, { status: 404 }); } });
  const w = new BrowserWindow({ width: 1280, height: 800, fullscreen: true, autoHideMenuBar: true, backgroundColor: '#0d0b12', title: 'Roman Tactics', webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } }); w.removeMenu();
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; }); w.webContents.on('will-navigate', (e, u) => { if (!u.startsWith('game://app/')) e.preventDefault(); });
  w.webContents.on('before-input-event', (e, i) => { if (i.type != 'keyDown') return; if (i.key == 'F11') w.setFullScreen(!w.isFullScreen()); if ((i.control && i.key.toLowerCase() == 'q') || (i.alt && i.key == 'F4')) app.quit(); });
  await choose(); console.log('playing from', from); await w.loadURL(HOME);
  if (process.env.RT_TEST) { const t = setInterval(async () => { const s = await w.webContents.executeJavaScript(`[document.querySelector('#deckload span')?.textContent,!!window.READY,localStorage.length,innerWidth,innerHeight]`).catch(String); console.log('state', JSON.stringify(s)); if (s[1]) { clearInterval(t); fs.writeFileSync(process.env.RT_TEST, (await w.webContents.capturePage()).toPNG()); setTimeout(() => app.quit(), +process.env.RT_STAY || 500); } }, 1500); } }
app.whenReady().then(go); app.on('window-all-closed', () => app.quit());
