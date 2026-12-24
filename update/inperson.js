// Converts in-person tournament scoresheets (update/inperson/*.json) into the same shape as an
// isobowl tournament (teams, games, per-tossup scorelogs), so pipeline.js rates them with the
// same model. Collierville players get ids "cut:<First L>"; everyone else is a separate player.
const fs = require('fs');
const path = require('path');
const SUBJ = { 'biology': 'biology', 'chemistry': 'chemistry', 'physics': 'physics', 'earth & space': 'earth_and_space', 'earth and space': 'earth_and_space', 'math': 'math', 'mathematics': 'math', 'energy': 'energy' };

function convert(src) {
  const cv = new Set(src.collierville);
  const teamId = (t) => src.slug + '-' + t.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const teamName = (t) => (cv.has(t) ? 'Collierville (' + t + ')' : t);
  const uid = (t, name) => (cv.has(t) ? 'cut:' + name : 'cutx:' + src.slug + ':' + t + ':' + name);
  const playerMap = {};
  const teams = Object.keys(src.roster).map((t) => ({ id: teamId(t), name: teamName(t) }));
  const games = [], logs = [];
  // a sheet header can abbreviate a team ("CD2"), so name each side by the roster its players are on
  const rosterOf = (name, players) => {
    if (src.roster[name]) return name;
    let best = name, hits = 0;
    for (const [t, list] of Object.entries(src.roster)) { const h = players.filter((p) => list.includes(p)).length; if (h > hits) { hits = h; best = t; } }
    return best;
  };
  src.games.forEach((g0, gi) => {
    const g = { ...g0, teamA: rosterOf(g0.teamA, g0.playersA), teamB: rosterOf(g0.teamB, g0.playersB) };
    const id = src.slug + '-' + (g.round + '-' + g.teamA + '-' + g.teamB).toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const A = g.playersA.map((p) => uid(g.teamA, p)), B = g.playersB.map((p) => uid(g.teamB, p));
    g.playersA.forEach((p, k) => { playerMap[A[k]] = p; });
    g.playersB.forEach((p, k) => { playerMap[B[k]] = p; });
    const scorelog = [];
    let fa = 0, fb = 0;
    for (const q of g.tossups) {
      const attempts = [];
      for (const [side, ids, names] of [['a', A, g.playersA], ['b', B, g.playersB]]) {
        const s = q[side];
        const correct = names.filter((n) => s.cells[n] === '4' || s.cells[n] === '8');
        for (const n of names) {
          const v = s.cells[n];
          if (v == null) continue;
          const u = ids[names.indexOf(n)];
          if (v === '4' || v === '8') attempts.push({ userId: u, teamId: side, outcome: s.int ? 'interruptCorrect' : 'correct', points: 4, buzzPosition: null });
          else if (v === '0') attempts.push({ userId: u, teamId: side, outcome: s.int && !correct.length ? 'interruptIncorrect' : 'incorrect', points: s.int && !correct.length ? -4 : 0, buzzPosition: null });
        }
        const sc = parseFloat(s.score); if (!isNaN(sc)) { if (side === 'a') fa = sc; else fb = sc; }
      }
      // wrong answers first, then the correct one, as they happen in a room
      attempts.sort((x, y) => (x.points > 0) - (y.points > 0));
      scorelog.push({ questionNumber: q.n, subject: SUBJ[String(q.subj).toLowerCase()] || String(q.subj).toLowerCase(), activePlayers: { a: A, b: B }, slots: [{ role: 'tossup', questionId: null }], results: [{ playedAs: 'tossup', skipped: false, attempts }] });
    }
    games.push({ id, roundId: g.round, teamAId: teamId(g.teamA), teamBId: teamId(g.teamB), userIdsA: A, userIdsB: B, finalScore: { a: fa, b: fb }, sourceMatchSyncedAt: src.date + 'T15:00:00.000Z', forfeitSide: null });
    logs.push({ gameId: id, scorelog });
  });
  const T = { _id: null, slug: src.slug, name: src.name, level: 'high_school', inPerson: true, dateRange: { start: src.date + 'T00:00:00.000Z', end: src.date + 'T23:00:00.000Z' }, teams, playerMap, games };
  return { meta: { slug: src.slug, name: src.name, gameCount: games.length }, T, logs };
}

// Count-format games (format: 'counts'): only per-player, per-subject totals are known
// ([correct, negs, heard]). Each game is rebuilt as tossups that reproduce those totals exactly.
// The rating model reads only who was on the floor, who won and who negged, so this rates the
// same as the real tossups would, minus buzz order. Part-time players of a side take turns in
// consecutive runs, so a side keeps its usual number of seats. A player's optional pos[subject]
// lists where their correct buzzes came (share of the question read); wins take those positions.
const slugify = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function convertCounts(src) {
  const playerMap = {}, teams = [], seenTeam = {}, games = [], logs = [];
  const tid = (name) => { const id = src.slug + '-' + slugify(name); if (!seenTeam[id]) { seenTeam[id] = 1; teams.push({ id, name }); } return id; };
  const dates = src.games.map((g) => g.date || src.date).sort();
  for (const g of src.games) {
    const side = g.players.map((p) => p.team);
    const ids = [[], []];
    g.players.forEach((p) => { playerMap[p.key] = p.name; ids[p.team].push(p.key); });
    const scorelog = []; let qn = 0;
    const cats = [...new Set(g.players.flatMap((p) => Object.keys(p.cat)))].sort();
    for (const c of cats) {
      const has = g.players.filter((p) => p.cat[c] && p.cat[c][2] > 0);
      if (!has.length) continue;
      const N = Math.max(...has.map((p) => p.cat[c][2]));
      const present = Array.from({ length: N }, () => new Set());
      for (const sd of [0, 1]) {
        let off = 0;
        for (const p of has.filter((q) => q.team === sd).sort((x, y) => y.cat[c][2] - x.cat[c][2])) {
          const h = p.cat[c][2];
          if (h >= N) { present.forEach((st) => st.add(p.key)); continue; }
          for (let k = 0; k < h; k++) present[(off + k) % N].add(p.key);
          off = (off + h) % N;
        }
      }
      const winner = new Array(N).fill(null), extra = [];
      // where each win's buzz came (share of the question read), when the source tagged it
      const frac = {};
      for (const p of has) {
        const pos = p.pos && p.pos[c]; const w = p.cat[c][0];
        if (!pos || !pos.length || !w) continue;
        frac[p.key] = Array.from({ length: w }, (_, k) => (pos.length >= w ? pos[Math.floor((k + 0.5) * pos.length / w)] : pos[k % pos.length]));
      }
      const used = {};
      const nextFrac = (u) => { const f = frac[u]; if (!f) return null; const k = used[u] = (used[u] || 0) + 1; return f[k - 1]; };
      for (const p of has.filter((q) => q.cat[c][0] > 0).sort((x, y) => x.cat[c][2] - y.cat[c][2])) {
        let w = p.cat[c][0];
        for (let k = 0; k < N && w > 0; k++) if (winner[k] == null && present[k].has(p.key)) { winner[k] = p.key; w--; }
        while (w-- > 0) extra.push(p.key);
      }
      const negs = Array.from({ length: N }, () => []);
      for (const p of has) {
        const n = p.cat[c][1]; if (!n) continue;
        const open = []; for (let k = 0; k < N; k++) if (present[k].has(p.key) && winner[k] !== p.key) open.push(k);
        for (let j = 0; j < Math.min(n, open.length); j++) negs[open[Math.floor((j + 0.5) * open.length / Math.min(n, open.length))]].push(p.key);
      }
      const push = (room, win, ng) => {
        const attempts = ng.map((u) => ({ userId: u, teamId: side[g.players.findIndex((p) => p.key === u)] ? 'b' : 'a', outcome: 'interruptIncorrect', points: -4, buzzPosition: null }));
        if (win) {
          const f = nextFrac(win);
          attempts.push({ userId: win, teamId: side[g.players.findIndex((p) => p.key === win)] ? 'b' : 'a', outcome: f != null && f < 0.999 ? 'interruptCorrect' : 'correct', points: 4, buzzPosition: null, buzzFrac: f });
        }
        scorelog.push({ questionNumber: ++qn, subject: c, activePlayers: { a: ids[0].filter((u) => room.has(u)), b: ids[1].filter((u) => room.has(u)) }, slots: [{ role: 'tossup', questionId: null }], results: [{ playedAs: 'tossup', skipped: false, attempts }] });
      };
      for (let k = 0; k < N; k++) push(present[k], winner[k], negs[k]);
      for (const u of extra) push(new Set(ids[0].concat(ids[1])), u, []); // counts that don't fit the seats
    }
    const id = src.slug + '-' + slugify(g.id || g.round);
    const sc = g.teams.map((t) => (typeof t.score === 'number' ? t.score : null));
    games.push({ id, roundId: g.round, label: g.label || null, teamAId: tid(g.teams[0].name), teamBId: tid(g.teams[1].name), userIdsA: ids[0], userIdsB: ids[1], finalScore: sc[0] != null && sc[1] != null ? { a: sc[0], b: sc[1] } : {}, sourceMatchSyncedAt: (g.date || src.date) + 'T15:00:00.000Z', forfeitSide: null });
    logs.push({ gameId: id, scorelog });
  }
  const T = { _id: null, slug: src.slug, name: src.name, level: 'high_school', inPerson: !!src.inPerson, practice: !!src.practice, weight: src.weight || 1, countBased: true,
    dateRange: { start: dates[0] + 'T00:00:00.000Z', end: dates[dates.length - 1] + 'T23:00:00.000Z' }, teams, playerMap, games };
  return { meta: { slug: src.slug, name: src.name, gameCount: games.length }, T, logs };
}

function load(dir) {
  dir = dir || path.join(__dirname, 'inperson');
  if (!fs.existsSync(dir)) return [];
  const bySlug = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const src = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    // several files (round robin, double elimination) can share one tournament slug
    if (bySlug[src.slug]) { bySlug[src.slug].games.push(...src.games); Object.assign(bySlug[src.slug].roster || {}, src.roster || {}); }
    else bySlug[src.slug] = { ...src, games: src.games.slice(), roster: { ...(src.roster || {}) } };
  }
  return Object.values(bySlug).map((src) => (src.format === 'counts' ? convertCounts(src) : convert(src)));
}
module.exports = { load, convert, convertCounts };
