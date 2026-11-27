// Helpers for the weekly update.
//   node tools.js verify <data.json> <hash>        check the transferred JSON against the browser's FNV-1a hash
//   node tools.js history <data.json> <history.json> [previous-history.json]
//                                                  append this run's snapshot (one per date) to the weekly history
const fs = require('fs');
const [cmd, a, b, c] = process.argv.slice(2);
function fnv1a(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return ('0000000' + h.toString(16)).slice(-8); }

if (cmd === 'verify') {
  const raw = fs.readFileSync(a, 'utf8').replace(/\s+$/, '');
  const h = fnv1a(raw);
  const data = JSON.parse(raw);
  console.log(h === b ? 'OK' : 'MISMATCH', h, 'expected', b, '| chars', raw.length, '| players', data.players.length);
  if (h !== b) process.exit(1);
} else if (cmd === 'history') {
  const data = JSON.parse(fs.readFileSync(a, 'utf8'));
  let hist = [];
  const prev = c || b;
  if (prev && fs.existsSync(prev)) { try { hist = JSON.parse(fs.readFileSync(prev, 'utf8')); } catch (e) { hist = []; } }
  const snap = { d: data.meta.updated, p: {} };
  for (const p of data.players) snap.p[p.id] = [p.power, p.T, p.S];
  hist = hist.filter((h) => h.d !== snap.d).concat([snap]).sort((x, y) => x.d.localeCompare(y.d));
  fs.writeFileSync(b, JSON.stringify(hist));
  console.log('history snapshots:', hist.length, '| latest', snap.d);
} else {
  console.log('usage: verify <data.json> <hash> | history <data.json> <history.json> [previous]');
}
