// Runs the rating pipeline outside a browser (GitHub Actions), straight against isobowl's API,
// then writes data.json and appends this week's snapshot to history.json.
//   node update/run.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const BASE = 'https://isobowl.com';

globalThis.__cvFetch = async (url) => {
  for (let a = 0; a < 4; a++) {
    try {
      const r = await fetch(BASE + url, { headers: { accept: 'application/json', 'user-agent': 'collierville-power-rankings (weekly GitHub Action)' } });
      if (r.ok) return await r.json();
      if (r.status === 404) return null;
    } catch (e) { /* retry */ }
    await new Promise((res) => setTimeout(res, 1500 * (a + 1)));
  }
  return null;
};
globalThis.__cv = { status: '', log: [] };

const api = require('./pipeline.js');

(async () => {
  const out = await api.main();
  console.log(globalThis.__cv.log.join('\n'));
  if (!out || !out.players || !out.players.length || out.meta.tossups < 1000) {
    console.error('Pipeline returned too little data; leaving the site unchanged.');
    process.exit(1);
  }
  fs.writeFileSync(path.join(root, 'data.json'), globalThis.__cv.json);
  const histPath = path.join(root, 'history.json');
  let hist = [];
  try { hist = JSON.parse(fs.readFileSync(histPath, 'utf8')); } catch (e) { hist = []; }
  const snap = { d: out.meta.updated, p: {} };
  for (const p of out.players) snap.p[p.id] = [p.power, p.T, p.S];
  hist = hist.filter((h) => h.d !== snap.d).concat([snap]).sort((x, y) => x.d.localeCompare(y.d));
  fs.writeFileSync(histPath, JSON.stringify(hist));
  const top = out.players.filter((p) => p.status === 'cur' && p.level === 'HS').sort((a, b) => b.power - a.power).slice(0, 5);
  console.log('Top 5:', top.map((p) => p.name + ' ' + p.power).join(', '));
  if (out.meta.unmapped.length) console.log('New accounts on Collierville teams (not in the roster yet):', out.meta.unmapped.join('; '));
})().catch((e) => { console.error(e); process.exit(1); });
