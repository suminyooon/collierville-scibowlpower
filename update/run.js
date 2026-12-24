// Runs the rating pipeline outside a browser (GitHub Actions), straight against isobowl's API,
// adds in-person tournaments from update/inperson/, then writes data.json and appends this
// week's snapshot to history.json.
//   node update/run.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const BASE = 'https://isobowl.com';

globalThis.__cvFetch = globalThis.__cvFetch || (async (url) => {
  for (let a = 0; a < 4; a++) {
    try {
      const r = await fetch(BASE + url, { headers: { accept: 'application/json', 'user-agent': 'science-bowl-power-rankings (weekly GitHub Action)' } });
      if (r.ok) return await r.json();
      if (r.status === 404) return null;
    } catch (e) { /* retry */ }
    await new Promise((res) => setTimeout(res, 1500 * (a + 1)));
  }
  return null;
});
globalThis.__cv = { status: '', log: [] };
// optional per-site settings (roster, team-name pattern) and saved scrim totals
const readJSON = (f) => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8')); } catch (e) { return null; } };
globalThis.__cvConfig = readJSON('config.json');
globalThis.__cvFrozenScrims = readJSON('scrims-frozen.json');
globalThis.__cvExtraTours = require('./inperson.js').load();

const api = require('./pipeline.js');

(async () => {
  const out = await api.main();
  console.log(globalThis.__cv.log.join('\n'));
  if (!out || !out.players || !out.players.length || out.meta.tossups < 1000) {
    console.error('Pipeline returned too little data; leaving the site unchanged.');
    process.exit(1);
  }
  const dataPath = process.env.CV_OUT_DIR ? path.join(process.env.CV_OUT_DIR, 'data.json') : path.join(root, 'data.json');
  fs.writeFileSync(dataPath, globalThis.__cv.json);
  const histPath = process.env.CV_OUT_DIR ? path.join(process.env.CV_OUT_DIR, 'history.json') : path.join(root, 'history.json');
  let hist = [];
  try { hist = JSON.parse(fs.readFileSync(path.join(root, 'history.json'), 'utf8')); } catch (e) { hist = []; }
  // snapshot: [power, tournament, scrim, scrim tossups heard, scrim correct, scrim negs]
  const snap = { d: out.meta.updated, p: {} };
  for (const p of out.players) snap.p[p.id] = [p.power, p.T, p.S].concat(p.sc ? [p.sc[1], p.sc[2], p.sc[4]] : []);
  hist = hist.filter((h) => h.d !== snap.d).concat([snap]).sort((x, y) => x.d.localeCompare(y.d));
  fs.writeFileSync(histPath, JSON.stringify(hist));
  const top = out.players.filter((p) => p.status === 'cur' && p.level === 'HS').sort((a, b) => b.power - a.power).slice(0, 5);
  console.log('Top 5:', top.map((p) => p.name + ' ' + p.power).join(', '));
  if (out.meta.unmapped.length) console.log('New accounts on ' + out.meta.school + ' teams (not in the roster yet):', out.meta.unmapped.join('; '));
})().catch((e) => { console.error(e); process.exit(1); });
