// Village League TV - tiny zero-dependency server.
// Run:  ADMIN_PASSWORD=yourpassword node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
// hosts sometimes add spaces/quotes/newlines around variables, so they are cleaned
const cleanEnv = v => String(v ?? '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
// OPTIONAL: if your host does not pass environment variables to the app, type the admin password between the quotes:
const ADMIN_PASSWORD_HARDCODED = '';
const PASS = cleanEnv(process.env.ADMIN_PASSWORD ?? process.env.ADMIN_PASS) || cleanEnv(ADMIN_PASSWORD_HARDCODED) || 'admin123';
const USING_DEFAULT_PASS = PASS === 'admin123';
const DB_FILE = path.join(__dirname, 'data.json');
const TOKEN = crypto.createHash('sha256').update('vltv:' + PASS).digest('hex');
const uid = () => crypto.randomBytes(4).toString('hex');

// ---------- storage ----------
function seed() {
  const now = Date.now();
  return {
    rev: 1,
    leagueName: 'Village League TV',
    siteName: 'Rock Videos',
    matches: [],
    commentary: []
  };
}
let db;
try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { db = seed(); save(false); }

db.siteName = db.siteName || 'Rock Videos';
db.siteLogo = db.siteLogo || '';
db.defaultOverlay = db.defaultOverlay || null;   // screen layout used by every match that has no layout of its own
db.defaultCrop = db.defaultCrop || null;
const APP_LOGO = 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRJvZ8m0GeeOMKrvLRZ59HZwFp5Yc-f8JiERU0Gnt-d2Q&s=10';
if (!db.siteLogoInit) { if (!db.siteLogo) db.siteLogo = APP_LOGO; db.siteLogoInit = true; save(false); }
if (!Array.isArray(db.backgrounds)) db.backgrounds = [
  { id: 'champions', name: 'Champions League', url: '/backgrounds/champions.webp' },
  { id: 'zigzag', name: 'Purple zigzag', url: '/backgrounds/zigzag.webp' }];
const bgRef = v => { const t = str(v, 500); return /^[a-z0-9-]{1,40}$/.test(t) || isLogo(t) ? t : ''; };

// team library (built from existing matches the first time)
db.teams = Array.isArray(db.teams) ? db.teams : [];
if (!db.teams.length) {
  const seen = new Map();
  for (const m of db.matches) for (const [n, l] of [[m.home, m.homeLogo], [m.away, m.awayLogo]])
    if (n && !['Home', 'Away'].includes(n) && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), { id: uid(), name: n, logo: l || '' });
  db.teams = [...seen.values()]; save(false);
}
// commentary used to be one shared list; move it onto the matches that are not finished (once)
if (!db.commentaryMoved) {
  if (Array.isArray(db.commentary) && db.commentary.length)
    for (const m of db.matches) if (m.status !== 'finished' && !(m.commentary && m.commentary.length))
      m.commentary = db.commentary.map(c => ({ label: c.label, url: c.url }));
  db.commentaryMoved = true; save(false);
}
// remove the old hard-coded demo teams (Hunters FC, Eagles United, Rock Rangers, Valley Stars) from existing data, once
if (!db.demoPurged) {
  const DEMO = ['hunters fc', 'eagles united', 'eagle united', 'rock rangers', 'valley stars', 'valley'];
  const isDemo = n => DEMO.includes(String(n || '').trim().toLowerCase());
  db.matches = db.matches.filter(m => !(isDemo(m.home) || isDemo(m.away)));
  db.teams = (db.teams || []).filter(t => !isDemo(t.name));
  db.demoPurged = true; save(false);
}
const cleanTeam = b => ({ name: str(b.name, 40), logo: isLogo(str(b.logo, 500)) ? str(b.logo, 500) : '' });

function save(bump = true) {
  if (bump) db.rev++;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

// ---------- validation ----------
const str = (v, n = 120) => String(v ?? '').trim().slice(0, n);
const isUrl = u => /^https?:\/\//i.test(u);
const isLogo = u => isUrl(u) || /^\/(logos|backgrounds)\/[\w.-]+\.(png|webp|jpe?g|svg|gif)$/i.test(u); // own club badges live in /logos
// Screen layout drawn over the video: liquid-glass panels and logos, positioned in % of the picture
function cleanOverlay(o) {
  if (!o || !Array.isArray(o.panels)) return null;
  const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.round(Math.max(lo, Math.min(hi, v)) * 10) / 10 : d; };
  const panels = o.panels.slice(0, 8).map((p, i) => {
    const logo = p && p.type === 'logo';
    const x = num(p.x, 0, 100, 0), y = num(p.y, 0, 100, 0);
    return {
      id: str(p.id, 12).replace(/[^\w-]/g, '') || 'p' + i,
      type: logo ? 'logo' : 'glass',
      x, y, w: num(p.w, 2, 100 - x, 20), h: num(p.h, 2, 100 - y, 10),
      opacity: num(p.opacity, 0, 100, 100),
      color: /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : '#ffffff',
      tint: num(p.tint, 0, 100, 0), blur: num(p.blur, 0, 30, 8), radius: num(p.radius, 0, 50, 10), shine: num(p.shine, 0, 100, 70),
      src: logo && isLogo(str(p.src, 500)) ? str(p.src, 500) : ''
    };
  });
  return { panels };
}
// Crop: percent of the picture cut off each side (the cut part is not shown; the rest is zoomed to fill)
function cleanCrop(c) {
  if (!c || typeof c !== 'object') return null;
  const n = v => { v = Number(v); return Number.isFinite(v) ? Math.round(Math.max(0, Math.min(45, v)) * 10) / 10 : 0; };
  const o = { t: n(c.t), r: n(c.r), b: n(c.b), l: n(c.l), stretch: !!c.stretch };
  return o.t || o.r || o.b || o.l ? o : null;
}
function cleanMatch(b, id) {
  const sources = (Array.isArray(b.sources) ? b.sources : [])
    .map(s => ({ type: s.type === 'embed' ? 'embed' : 'hls', url: str(s.url, 1000), label: str(s.label, 40) }))
    .filter(s => isUrl(s.url)).slice(0, 5);
  const k = new Date(b.kickoff);
  const logo = v => isLogo(str(v, 500)) ? str(v, 500) : '';
  const tid = v => /^[a-f0-9]{1,16}$/.test(String(v || '')) ? String(v) : '';
  return {
    id,
    extId: /^fd:\d{1,12}$/.test(String(b.extId || '')) ? String(b.extId) : '',
    homeId: tid(b.homeId), awayId: tid(b.awayId),
    home: str(b.home, 40) || 'Home',
    away: str(b.away, 40) || 'Away',
    homeLogo: logo(b.homeLogo),
    awayLogo: logo(b.awayLogo),
    league: str(b.league, 40) || 'Village League',
    leagueLogo: logo(b.leagueLogo),
    bg: bgRef(b.bg),
    overlay: cleanOverlay(b.overlay),
    crop: cleanCrop(b.crop),
    kickoff: isNaN(k) ? new Date().toISOString() : k.toISOString(),
    status: ['upcoming', 'live', 'finished'].includes(b.status) ? b.status : 'upcoming',
    pinned: !!b.pinned,
    sources,
    commentary: (Array.isArray(b.commentary) ? b.commentary : [])
      .map(c => ({ label: str(c.label, 40) || 'Commentary', url: str(c.url, 1000) }))
      .filter(c => isUrl(c.url)).slice(0, 5)
  };
}

// ---------- helpers ----------
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = '';
    req.on('data', c => { d += c; if (d.length > 200000) { reject(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
  });
}
const sendFile = (res, name, type = 'text/html') => {
  try { send(res, 200, fs.readFileSync(path.join(__dirname, name), 'utf8'), type); }
  catch { send(res, 404, { error: 'missing ' + name }); }
};

// ---------- HLS proxy (fixes CORS / hotlink blocks; needs Node 18+) ----------
// The player first tries the stream link directly. If the browser blocks it (usually CORS),
// it retries through /proxy, where this server fetches the stream and relays it.
const dns = require('dns').promises;
const net = require('net');
const discoveredHosts = new Map(); // hosts found inside playlists -> expiry time
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';

// The proxy turns itself off when many people are watching (it would overload the server).
const PROXY_MAX_VIEWERS = +process.env.PROXY_MAX_VIEWERS || 100;
const seenViewers = new Map(); // viewer id -> last seen
function viewerCount() {
  const now = Date.now();
  for (const [k, t] of seenViewers) if (now - t > 15000) seenViewers.delete(k);
  return seenViewers.size;
}

function dbHosts() {
  const s = new Set();
  for (const m of db.matches) for (const x of m.sources) { try { s.add(new URL(x.url).hostname); } catch {} }
  return s;
}
function isPrivateIp(ip) {
  ip = ip.replace(/^::ffff:/, '');
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return /^(::1?|f[cd]|fe80)/i.test(ip);
}
async function hostIsPublic(h) {
  if (net.isIP(h)) return !isPrivateIp(h);
  try { return (await dns.lookup(h, { all: true })).every(a => !isPrivateIp(a.address)); } catch { return false; }
}

async function proxy(req, res, u) {
  let target;
  try { target = new URL(u); } catch { return send(res, 400, { error: 'bad url' }); }
  if (!/^https?:$/.test(target.protocol)) return send(res, 400, { error: 'bad url' });

  // only hosts the admin saved, or hosts that appear inside their playlists (never an open proxy)
  const trusted = dbHosts().has(target.hostname);
  if (!trusted) {
    const exp = discoveredHosts.get(target.hostname);
    if (!exp || exp < Date.now() || !(await hostIsPublic(target.hostname))) return send(res, 403, { error: 'host not allowed' });
  }

  const headers = { 'User-Agent': UA, 'Accept': '*/*' };
  if (req.headers.range) headers.Range = req.headers.range;
  let up;
  try { up = await fetch(target, { headers, redirect: 'follow', signal: AbortSignal.timeout(20000) }); }
  catch (e) { return send(res, 502, { error: 'upstream unreachable: ' + (e.cause?.code || e.message) }); }
  if (!up.ok && up.status !== 206) return send(res, up.status, { error: 'upstream ' + up.status });

  const buf = Buffer.from(await up.arrayBuffer());
  if (buf.subarray(0, 7).toString() === '#EXTM3U') {
    const base = new URL(up.url);
    const abs = ref => {
      if (/^data:/i.test(ref)) return ref;
      const r = new URL(ref, base);
      // signed streams: segments on the same host often need the same token as the playlist
      if (!r.search && target.search && r.hostname === base.hostname) r.search = target.search;
      discoveredHosts.set(r.hostname, Date.now() + 6 * 3600e3);
      return '/proxy?u=' + encodeURIComponent(r.href);
    };
    const text = buf.toString('utf8').split(/\r?\n/).map(line => {
      if (!line.trim()) return line;
      if (line.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, x) => 'URI="' + abs(x) + '"');
      return abs(line.trim());
    }).join('\n');
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
    return res.end(text);
  }
  const h = { 'Content-Type': up.headers.get('content-type') || 'video/mp2t', 'Cache-Control': 'no-store' };
  if (up.headers.get('content-range')) h['Content-Range'] = up.headers.get('content-range');
  res.writeHead(up.status, h);
  res.end(buf);
}


// ---------- automatic fixtures (football-data.org) ----------
// Needs a free API token from https://www.football-data.org  ->  set it as FOOTBALL_DATA_API_KEY
// If your host does not pass environment variables to the app, paste your football-data.org token between the quotes below.
// Keep this file PRIVATE (never upload it to a public GitHub repo with the token inside).
const FD_KEY_HARDCODED = '9bcb69ee5cb949ba8c91f636e192dbe1';
const FD_KEY = cleanEnv(process.env.FOOTBALL_DATA_API_KEY) || cleanEnv(FD_KEY_HARDCODED);
const FD_BASE = cleanEnv(process.env.FOOTBALL_DATA_BASE) || 'https://api.football-data.org/v4';
const FD_DELAY = +process.env.FD_DELAY_MS || 6500; // free plan = 10 requests a minute, so requests are spaced out

const FD_COMPS = { PL: 'Premier League', PD: 'La Liga', CL: 'Champions League', BL1: 'Bundesliga', SA: 'Serie A', FL1: 'Ligue 1' };
// Premier League, La Liga and Champions League: every team. The other leagues: only the big teams below.
const FULL_COMPS = ['PL', 'PD', 'CL'];
const BIG_TEAMS = [/bayern/, /paris saint germain|^psg$/, /^milan$/, /^inter(nazionale)?( milano)?$/, /juventus/, /dortmund/, /napoli/];
// competition badge + card background (background ids exist in the Settings -> Card backgrounds list)
const COMP_STYLE = {
  PL: { logo: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRZRkF0tC01r2m2mKYLCNShSKuRS_BFzdYTud2TrB4yHg&s=10', bg: 'zigzag' },
  CL: { logo: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTMfMmepwUheyj7y8fHBlpmJ96r6hsWkbupYSB976-EuQ&s=10', bg: 'champions' },
  PD: { logo: 'https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRkGtrsnaXnizognCQhNSb2fI2JYbSU6_qYm6WVMsVedg&s=10', bg: '' }
};
const DEFAULT_SYNC = { enabled: true, comps: Object.keys(FD_COMPS), everyHours: 6, last: null, v: 2 };
db.sync = Object.assign({}, DEFAULT_SYNC, db.sync || {});
if (db.sync.v !== 2) { db.sync.comps = DEFAULT_SYNC.comps.slice(); db.sync.v = 2; }
let syncing = false;
const sleep = ms => new Promise(r => setTimeout(r, ms));

let clubIndex = null;
const norm = n => String(n || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\b(fc|afc|cf|ac|as|sc|fk|ud|rc|cd|club|de|1907|calcio)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
function clubs() {
  if (clubIndex) return clubIndex;
  clubIndex = new Map();
  try { for (const c of JSON.parse(fs.readFileSync(path.join(__dirname, 'clubs.json'), 'utf8'))) { clubIndex.set(norm(c.name), c); clubIndex.set(norm(String(c.id).replace(/-/g, ' ')), c); } } catch {}
  return clubIndex;
}
const isBig = t => [t.name, t.shortName, t.tla].some(n => n && BIG_TEAMS.some(re => re.test(norm(n))));
function teamFor(apiTeam) {
  const names = [apiTeam.name, apiTeam.shortName].filter(Boolean);
  let team = null;
  for (const n of names) { team = db.teams.find(t => norm(t.name) === norm(n)); if (team) break; }
  if (team) return team;
  let club = null;
  for (const n of names) { club = clubs().get(norm(n)); if (club) break; }
  const name = str(club ? club.name : (apiTeam.shortName || apiTeam.name), 40);
  const logo = club ? club.logo : (isUrl(apiTeam.crest || '') ? str(apiTeam.crest, 500) : '');
  team = { id: uid(), name, logo };
  if (db.teams.length < 500) db.teams.push(team);
  return team;
}
const mapStatus = s => ['IN_PLAY', 'PAUSED', 'LIVE'].includes(s) ? 'live' : ['FINISHED', 'AWARDED'].includes(s) ? 'finished' : 'upcoming';

async function fdGet(pathAndQuery) {
  const r = await fetch(FD_BASE + pathAndQuery, { headers: { 'X-Auth-Token': FD_KEY }, signal: AbortSignal.timeout(30000) });
  if (r.status === 429) throw new Error('API rate limit reached - try again in a minute');
  if (r.status === 401 || r.status === 403) throw new Error('API rejected the key (HTTP ' + r.status + ') - check the token and that your plan includes this competition');
  if (!r.ok) throw new Error('API error HTTP ' + r.status);
  return r.json();
}

// Shows only each team's NEXT match (or the one in play). Everything else from the API is skipped / cleaned away.
async function syncFixtures(trigger = 'manual') {
  if (!FD_KEY) throw new Error('FOOTBALL_DATA_API_KEY is not set on the server');
  if (syncing) throw new Error('A sync is already running');
  syncing = true;
  const res = { at: new Date().toISOString(), trigger, added: 0, updated: 0, removed: 0, errors: [] };
  try {
    const comps = db.sync.comps.filter(c => FD_COMPS[c]);
    const all = [];
    for (let i = 0; i < comps.length; i++) {
      if (i) await sleep(FD_DELAY);
      try {
        const data = await fdGet('/competitions/' + comps[i] + '/matches');
        for (const fx of data.matches || []) all.push({ fx, code: comps[i] });
      } catch (e) { res.errors.push(comps[i] + ': ' + e.message); }
    }
    const valid = all.filter(({ fx }) => fx && fx.id && fx.homeTeam && fx.awayTeam && fx.homeTeam.name && fx.awayTeam.name
      && fx.status !== 'CANCELLED' && !isNaN(new Date(fx.utcDate)));

    // each tracked team's next unfinished match
    const nextOf = new Map();
    for (const it of valid) {
      const { fx, code } = it;
      if (mapStatus(fx.status) === 'finished' || ['POSTPONED', 'SUSPENDED'].includes(fx.status)) continue;
      for (const side of [fx.homeTeam, fx.awayTeam]) {
        if (!FULL_COMPS.includes(code) && !isBig(side)) continue;
        const key = side.id || norm(side.name), cur = nextOf.get(key);
        if (!cur || new Date(fx.utcDate) < new Date(cur.fx.utcDate)) nextOf.set(key, it);
      }
    }
    const wanted = new Set([...nextOf.values()].map(x => 'fd:' + x.fx.id));

    for (const { fx, code } of valid) {
      const ext = 'fd:' + fx.id, status = mapStatus(fx.status), kick = new Date(fx.utcDate).toISOString(), st = COMP_STYLE[code] || {};
      const cur = db.matches.find(x => x.extId === ext);
      if (cur) {
        let changed = false;
        if (cur.kickoff !== kick) { cur.kickoff = kick; changed = true; }
        const ns = (cur.status === 'live' && status === 'upcoming') ? 'live' : status;   // never pull a match the admin set live back
        if (cur.status !== ns) { cur.status = ns; changed = true; }
        if (!cur.leagueLogo && st.logo) { cur.leagueLogo = st.logo; changed = true; }
        if (!cur.bg && st.bg) { cur.bg = st.bg; changed = true; }
        if (changed) res.updated++;
      } else if (wanted.has(ext)) {
        const h = teamFor(fx.homeTeam), w = teamFor(fx.awayTeam);
        db.matches.push(cleanMatch({ extId: ext, home: h.name, away: w.name, homeId: h.id, awayId: w.id, homeLogo: h.logo, awayLogo: w.logo,
          league: FD_COMPS[code], leagueLogo: st.logo || '', bg: st.bg || '', kickoff: kick, status, pinned: false, sources: [], commentary: [] }, uid()));
        res.added++;
      }
    }

    // tidy up automatic matches that are no longer a team's next match (only when every competition was read OK;
    // matches with stream links, commentary or a pin are never removed)
    if (!res.errors.length && valid.length) {
      const before = db.matches.length, old = Date.now() - 2 * 86400000;
      db.matches = db.matches.filter(m => {
        if (!m.extId || m.pinned || m.status === 'live' || (m.sources && m.sources.length) || (m.commentary && m.commentary.length)) return true;
        if (m.status === 'finished') return new Date(m.kickoff).getTime() > old;
        return wanted.has(m.extId);
      });
      res.removed = before - db.matches.length;
    }
    db.sync.last = res;
    save(res.added > 0 || res.updated > 0 || res.removed > 0);
    return res;
  } finally { syncing = false; }
}
function scheduleSync() {
  if (!FD_KEY) return;
  const tick = () => { if (db.sync.enabled) syncFixtures('auto').then(r => console.log('Fixtures sync:', r.added, 'added,', r.updated, 'updated,', r.removed, 'removed', r.errors.length ? r.errors : ''), e => console.log('Fixtures sync failed:', e.message)); };
  setTimeout(tick, 5000);
  setInterval(tick, Math.max(1, +db.sync.everyHours || 6) * 3600e3);
}
const syncInfo = () => ({ keySet: !!FD_KEY, running: syncing, comps: FD_COMPS, selected: db.sync.comps, enabled: db.sync.enabled, last: db.sync.last });

// ---------- server ----------
http.createServer(async (req, res) => {
  try {
    const p = new URL(req.url, 'http://x').pathname;
    const m = req.method;

    if (m === 'GET' && (p === '/' || p === '/index.html')) return sendFile(res, 'index.html');
    if (m === 'GET' && (p === '/admin' || p === '/admin.html')) return sendFile(res, 'admin.html');
    if (m === 'GET' && (p === '/match' || p === '/match.html')) return sendFile(res, 'match.html');
    const STATIC = { '/common.js': 'application/javascript', '/overlay.js': 'application/javascript', '/common.css': 'text/css', '/manifest.json': 'application/manifest+json' };
    if (m === 'GET' && STATIC[p]) return sendFile(res, p.slice(1), STATIC[p]);

    if (m === 'GET' && (p.startsWith('/logos/') || p.startsWith('/backgrounds/'))) {
      const name = path.basename(p); // badges are looked up in /logos, or next to server.js if they were uploaded flat
      let f = path.join(__dirname, p.split('/')[1], name);
      if (!fs.existsSync(f) && (name === 'clubs.json' || /\.(png|webp|jpe?g|svg|gif)$/i.test(name))) f = path.join(__dirname, name);
      try { const buf = fs.readFileSync(f); res.writeHead(200, { 'Content-Type': { '.png': 'image/png', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml' }[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=604800' }); return res.end(buf); }
      catch { return send(res, 404, { error: 'not found' }); }
    }

    if (m === 'GET' && p === '/proxy') {
      if (viewerCount() >= PROXY_MAX_VIEWERS) return send(res, 503, { error: 'proxy off: too many viewers' });
      return await proxy(req, res, new URL(req.url, 'http://x').searchParams.get('u') || '');
    }

    if (m === 'GET' && p === '/api/state') {
      const cid = new URL(req.url, 'http://x').searchParams.get('c');
      if (cid) seenViewers.set(cid.slice(0, 40), Date.now());
      return send(res, 200, { proxyOk: viewerCount() < PROXY_MAX_VIEWERS, teams: db.teams, rev: db.rev, leagueName: db.leagueName, siteName: db.siteName, siteLogo: db.siteLogo, defaultOverlay: db.defaultOverlay, defaultCrop: db.defaultCrop, backgrounds: db.backgrounds, matches: db.matches, commentary: db.commentary });
    }

    if (m === 'POST' && p === '/api/login') {
      const b = await readBody(req);
      if (String(b.password ?? '').trim() === PASS) return send(res, 200, { token: TOKEN });
      return setTimeout(() => send(res, 401, { error: 'Wrong password' + (USING_DEFAULT_PASS ? ' (no ADMIN_PASSWORD is set on this server, so the default is in use)' : '') }), 800);
    }

    if (p.startsWith('/api/admin/')) {
      if (req.headers['x-token'] !== TOKEN) return send(res, 401, { error: 'unauthorized' });

      if (m === 'POST' && p === '/api/admin/matches') {
        const match = cleanMatch(await readBody(req), uid());
        db.matches.push(match); save();
        return send(res, 200, match);
      }
      const mm = p.match(/^\/api\/admin\/matches\/([a-f0-9]+)$/);
      if (mm) {
        const i = db.matches.findIndex(x => x.id === mm[1]);
        if (i < 0) return send(res, 404, { error: 'not found' });
        if (m === 'PUT') { const body = await readBody(req); const nm = cleanMatch(body, mm[1]); if (body.overlay === undefined) nm.overlay = db.matches[i].overlay || null; if (body.crop === undefined) nm.crop = db.matches[i].crop || null; nm.extId = db.matches[i].extId || ''; db.matches[i] = nm; save(); return send(res, 200, db.matches[i]); }
        if (m === 'DELETE') { db.matches.splice(i, 1); save(); return send(res, 200, { ok: true }); }
      }
      if (m === 'POST' && p === '/api/admin/teams') {
        const t = cleanTeam(await readBody(req));
        if (!t.name) return send(res, 400, { error: 'Team name required' });
        const ex = db.teams.find(x => x.name.toLowerCase() === t.name.toLowerCase());
        if (ex) { if (t.logo) ex.logo = t.logo; save(); return send(res, 200, ex); }
        if (db.teams.length >= 500) return send(res, 400, { error: 'Too many teams' });
        t.id = uid(); db.teams.push(t); save(); return send(res, 200, t);
      }
      const tm = p.match(/^\/api\/admin\/teams\/([a-f0-9]+)$/);
      if (tm) {
        const i = db.teams.findIndex(x => x.id === tm[1]);
        if (i < 0) return send(res, 404, { error: 'not found' });
        if (m === 'PUT') {
          const t = cleanTeam(await readBody(req));
          if (!t.name) return send(res, 400, { error: 'Team name required' });
          t.id = tm[1]; db.teams[i] = t;
          for (const x of db.matches) {
            if (x.homeId === t.id) { x.home = t.name; x.homeLogo = t.logo; }
            if (x.awayId === t.id) { x.away = t.name; x.awayLogo = t.logo; }
          }
          save(); return send(res, 200, t);
        }
        if (m === 'DELETE') { db.teams.splice(i, 1); save(); return send(res, 200, { ok: true }); }
      }
      if (m === 'GET' && p === '/api/admin/sync') return send(res, 200, syncInfo());
      if (m === 'PUT' && p === '/api/admin/sync') {
        const b = await readBody(req);
        db.sync.enabled = !!b.enabled;
        db.sync.comps = (Array.isArray(b.comps) ? b.comps : []).filter(c => FD_COMPS[c]);
        save(false); return send(res, 200, syncInfo());
      }
      if (m === 'POST' && p === '/api/admin/sync/run') {
        try { const r = await syncFixtures('manual'); return send(res, 200, r); }
        catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (m === 'PUT' && p === '/api/admin/commentary') {
        const b = await readBody(req);
        db.commentary = (Array.isArray(b.commentary) ? b.commentary : [])
          .map(c => ({ id: str(c.id, 20) || uid(), label: str(c.label, 40), url: str(c.url, 1000) }))
          .filter(c => c.label && isUrl(c.url)).slice(0, 10);
        save(); return send(res, 200, { ok: true });
      }
      if (m === 'POST' && p === '/api/admin/backgrounds') {
        const b = await readBody(req);
        const url = str(b.url, 500);
        if (!isUrl(url) && !isLogo(url)) return send(res, 400, { error: 'Enter a full picture link starting with http' });
        if (db.backgrounds.length >= 20) return send(res, 400, { error: 'Up to 20 backgrounds - delete one first' });
        const bg = { id: uid(), name: str(b.name, 40) || 'Background', url };
        db.backgrounds.push(bg); save(); return send(res, 200, bg);
      }
      const bgm = p.match(/^\/api\/admin\/backgrounds\/([a-f0-9]+)$/);
      if (bgm && m === 'DELETE') { db.backgrounds = db.backgrounds.filter(x => x.id !== bgm[1]); save(); return send(res, 200, { ok: true }); }
      if (m === 'PUT' && p === '/api/admin/layout') {      // one layout for ALL matches
        const b = await readBody(req);
        db.defaultOverlay = cleanOverlay(b.overlay); db.defaultCrop = cleanCrop(b.crop);
        if (b.clearMatches) for (const x of db.matches) { x.overlay = null; x.crop = null; }   // drop layouts set on single matches
        save(); return send(res, 200, { ok: true });
      }
      if (m === 'PUT' && p === '/api/admin/settings') {
        const b = await readBody(req);
        db.leagueName = str(b.leagueName, 50) || db.leagueName;
        db.siteName = str(b.siteName, 40) || db.siteName;
        if (b.siteLogo !== undefined) db.siteLogo = isLogo(str(b.siteLogo, 500)) ? str(b.siteLogo, 500) : '';
        save();
        return send(res, 200, { ok: true });
      }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 400, { error: String(e.message || e) });
  }
}).listen(PORT, () => {
  scheduleSync();
  console.log(FD_KEY ? 'Auto fixtures: ON (football-data.org)' : 'Auto fixtures: OFF (set FOOTBALL_DATA_API_KEY to enable)');
  console.log(`Viewer: http://localhost:${PORT}/`);
  console.log(`Admin:  http://localhost:${PORT}/admin   (password: ${PASS === 'admin123' ? 'admin123 - change it with ADMIN_PASSWORD' : '[from ADMIN_PASSWORD]'})`);
});
