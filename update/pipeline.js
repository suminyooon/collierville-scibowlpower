/* Collierville Power Rankings — isobowl data pipeline.
 *
 * Runs inside a browser tab on https://isobowl.com (it needs isobowl's same-origin API).
 * It fetches every premier tournament, rates every player in them (Collierville players are
 * reported, everyone else is the reference field), adds scrim stats and the team's
 * spreadsheet history, and leaves the site's data as JSON in window.__cv.json, with an
 * FNV-1a hash in window.__cv.hash.
 *
 * Power reads like points per game (20 tossups heard) in a room of seven median premier
 * players: celerity-weighted tossup points minus 4 per neg, blended 60/40 with scrims.
 */
(function (root) {
  'use strict';

  const CFG = {
    version: 1,
    halfLifeDays: 150,      // recency: data loses half its weight every 150 days before a player's latest data
    celerityC: 1.0,         // a correct buzz is worth 1 + C x (share of the question still unread): up to 2x
    refOthers: 7,           // reference room: the player plus 7 median premier players
    priorGen: 30,           // pseudo-tossups at the median that every player starts with
    priorSubj: 15,          // pseudo-tossups pulling a subject rating toward the player's general rating
    priorEvent: 20,         // weaker prior for single-event and single-season ratings
    kCel: 8, kCelSubj: 4,   // shrinkage of celerity multipliers (pseudo-wins)
    kNeg: 60, kNegSubj: 20, // shrinkage of neg rates (pseudo-tossups)
    minEligGen: 40, minEligSubj: 15,
    blendT: 0.6, blendS: 0.4,
    relKT: 25, relKS: 60,   // subject-level sample sizes at which tournament / scrim data is half-reliable
    relKTo: 150, relKSo: 360, // the same for overall power (tossups heard)
    scrimK: 30, scrimKAll: 100,
    calibMax: 600, calibMinT: 60, calibMinS: 120,
    // Frozen scrim calibration, fitted 2026-11-27 on 93 premier players with both scrims and
    // tournament games. Set to null to recompute from a fresh sample (~600 extra requests).
    calib: {
      cal: { a: -0.6484, b: 1.0652, r: 0.575, n: 93 },
      calS: [
        { a: -0.3947, b: 1.077, r: 0.709, n: 61 }, { a: -0.3357, b: 0.993, r: 0.664, n: 57 },
        { a: -0.3744, b: 1.1691, r: 0.657, n: 53 }, { a: -0.8308, b: 0.9274, r: 0.558, n: 52 },
        { a: -0.7001, b: 1.0517, r: 0.62, n: 49 }, { a: -0.6484, b: 1.0652, r: 0.575, n: 93 }
      ],
      negRatio: 0.4272, convAll: 0.2171, negAllS: 0.0767,
      subjFactor: [1.1806, 0.9851, 0.9398, 0.8356, 0.9479, 0.7727]
    },
    maxIter: 3000, tol: 1e-8,
    inactiveDays: 450,
    teamPattern: /collierville/i,
    schoolName: 'Collierville',
    seasonDates: { '2023-24': '2024-01-15', '2024-25': '2025-01-15', '2025-26': '2026-01-15' },
    // Collierville roster. accounts = isobowl account ids; sheet rows match on name.
    players: [
      { id: 'indhraneel-g', name: 'Indhraneel G', status: 'cur', level: 'HS', accounts: ['6a274c0b24079ae2a98e7bea'] },
      { id: 'sanjeev-b', name: 'Sanjeev B', status: 'cur', level: 'HS', accounts: ['6a4ec93cf82c9dd29df86b7b'] },
      { id: 'jacob-l', name: 'Jacob L', status: 'cur', level: 'HS', accounts: ['69b4161f51074be782cddc8a', '69fd45bea04dfd0d3cba4f3f'] },
      { id: 'santhosh-b', name: 'Santhosh B', status: 'cur', level: 'HS', accounts: ['69ffbf25a04dfd0d3cba8f64', '6a7a8c6038dc4882f9d025dc'] },
      { id: 'tahmeed-s', name: 'Tahmeed S', status: 'cur', level: 'HS', accounts: ['6a087331a88e4f800d42556c'] },
      { id: 'charith-n', name: 'Charith N', status: 'cur', level: 'HS', accounts: ['69f27f9ff9d1dfe6692236d1'] },
      { id: 'nithin-b', name: 'Nithin B', status: 'cur', level: 'HS', accounts: ['6a09e1766230d878705f85c4', '6a0889856230d878705f0bfd'] },
      { id: 'jihoon-y', name: 'Jihoon Y', status: 'cur', level: 'HS', accounts: ['6a68006ed77d211987860e2e'] },
      { id: 'rebecca-y', name: 'Rebecca Y', status: 'cur', level: 'HS', accounts: ['69e2f689c4f7015214c6ee67'] },
      { id: 'tanav-p', name: 'Tanav P', status: 'cur', level: 'HS', accounts: ['6a30a944818435dceb211e5e'] },
      { id: 'isaac-h', name: 'Isaac H', status: 'cur', level: 'HS', accounts: ['6a4ec948f82c9dd29df86b80'] },
      { id: 'prathiksha-s', name: 'Prathiksha S', status: 'cur', level: 'HS', accounts: ['6a0883296230d878705f0072'] },
      { id: 'angeline-c', name: 'Angeline C', status: 'cur', level: 'HS', accounts: ['6a3735c06838c3765cb8de01'] },
      { id: 'nhi-l', name: 'Nhi L', status: 'cur', level: 'HS', accounts: ['6a0880666230d878705ef958'] },
      { id: 'shrihan-c', name: 'Shrihan C', status: 'inactive', level: 'HS', accounts: ['6a088ac36230d878705f0e4c'] },
      { id: 'ishan-a', name: 'Ishan A', status: 'inactive', level: 'HS', accounts: ['69b09c2ad81009ff614dfde8'] },
      { id: 'josh-r', name: 'Josh R', status: 'inactive', level: 'HS', accounts: [] },
      { id: 'cherry-b', name: 'Cherry B', status: 'inactive', level: 'HS', accounts: [] },
      { id: 'bethany-c', name: 'Bethany C', status: 'cur', level: 'HS', accounts: [] },
      { id: 'kate-w', name: 'Kate W', status: 'cur', level: 'HS', accounts: [] },
      { id: 'amrutha-g', name: 'Amrutha G', status: 'cur', level: 'HS', accounts: [] },
      { id: 'parthiv-n', name: 'Parthiv N', status: 'cur', level: 'HS', accounts: [] },
      { id: 'owen-f', name: 'Owen F', status: 'cur', level: 'HS', accounts: [] },
      { id: 'bhavya-d', name: 'Bhavya D', status: 'cur', level: 'HS', accounts: [] },
      { id: 'aatish-s', name: 'Aatish S', status: 'cur', level: 'HS', accounts: [] },
      { id: 'sumir-s', name: 'Sumir S', status: 'cur', level: 'HS', accounts: [] },
      { id: 'raga-s', name: 'Raga S', status: 'cur', level: 'HS', accounts: [] },
      { id: 'kai-a', name: 'Kai A', status: 'inactive', level: 'HS', accounts: [] },
      { id: 'daniel-h', name: 'Daniel H', status: 'cur', level: 'HS', accounts: ['6a04f8d634f3e5cbba3abf03'] },
      { id: 'shazeb-b', name: 'Shazeb B', status: 'cur', level: 'MS', accounts: ['6a04f88034f3e5cbba3abefc'] },
      { id: 'sumin-y', name: 'Sumin Y', status: 'alum', grad: 2026, level: 'HS', accounts: ['69b09b74d81009ff614dfddd'] },
      { id: 'rehan-k', name: 'Rehan K', status: 'alum', grad: 2026, level: 'HS', accounts: ['6a30aa58818435dceb211e7d', '69defe831244cc5a8c6b8a8d'] },
      { id: 'shreyansh-a', name: 'Shreyansh A', status: 'alum', grad: 2026, level: 'HS', accounts: [] },
      { id: 'sai-b', name: 'Sai B', status: 'alum', grad: 2026, level: 'HS', accounts: [] },
      { id: 'sai-v', name: 'Sai V', status: 'alum', grad: 2026, level: 'HS', accounts: [] },
      { id: 'kal-k', name: 'Kal K', status: 'alum', grad: 2025, level: 'HS', accounts: [] }
    ],
    // Team spreadsheet: [invis, games, TUH, buzzes, points, corrects, negs]. Points are trusted over corrects.
    sheet: {
      '2025-26': {
        'Sumin Y': [5, 22, 441, 122, 308, 89, 17], 'Rehan K': [3, 13, 267, 71, 100, 42, 17],
        'Shreyansh A': [3, 15, 292, 57, 88, 30, 8], 'Ishan A': [5, 22, 443, 49, 112, 35, 1],
        'Josh R': [1, 4, 92, 22, 24, 8, 2], 'Sai B': [3, 7.5, 150, 9, 28, 7, 0],
        'Cherry B': [3, 15, 294, 15, 52, 13, 0], 'Angeline C': [3, 13, 263, 22, 44, 11, 0],
        'Jacob L': [3, 14, 292, 30, 36, 12, 3], 'Tahmeed S': [2, 7, 146, 10, 16, 5, 1],
        'Santhosh B': [3, 13, 269, 35, 20, 11, 6], 'Charith N': [4, 17.5, 356, 14, 24, 9, 3],
        'Rebecca Y': [1, 2, 46, 4, 0, 1, 1], 'Bethany C': [1, 1, 23, 1, 0, 0, 0],
        'Tanav P': [1, 3, 69, 10, -4, 1, 2]
      },
      '2024-25': {
        'Rehan K': [4, 23, 474, 84, 180, 51, 6], 'Shreyansh A': [2, 9, 170, 41, 68, 20, 3],
        'Sumin Y': [4, 15, 315, 38, 92, 27, 5], 'Parthiv N': [3, 12, 204, 33, 72, 19, 1],
        'Bethany C': [6, 19, 340, 40, 76, 21, 2], 'Angeline C': [3, 10, 199, 22, 40, 10, 0],
        'Ishan A': [3, 12, 204, 23, 40, 11, 1], 'Kal K': [2, 10, 190, 30, 48, 6, 4],
        'Cherry B': [2, 7, 101, 25, 28, 7, 0], 'Sai V': [2, 5, 96, 11, 16, 4, 0],
        'Owen F': [2, 8, 124, 29, 24, 12, 6], 'Amrutha G': [4, 12, 201, 21, 24, 6, 0],
        'Kate W': [3, 9, 147, 19, 4, 3, 2], 'Bhavya D': [1, 1, 20, 1, 4, 1, 0],
        'Aatish S': [1, 2, 39, 4, 0, 0, 0], 'Sumir S': [1, 3, 69, 8, 0, 0, 0],
        'Santhosh B': [1, 4, 32, 5, -4, 1, 2]
      },
      '2023-24': {
        'Sumin Y': [1, 6, 115, 27, 72, 18, 0], 'Shreyansh A': [1, 7, 161, 17, 24, 8, 2],
        'Rehan K': [1, 6, 94, 4, 8, 2, 0], 'Parthiv N': [1, 6, 115, 8, 4, 1, 0]
      }
    }
  };

  // Another school's site sets root.__cvConfig (update/config.json) before loading this file.
  const OVR = root.__cvConfig;
  if (OVR) {
    for (const [k, v] of Object.entries(OVR)) if (k !== 'teamPattern' && k !== 'about') CFG[k] = v;
    if (OVR.teamPattern) CFG.teamPattern = new RegExp(OVR.teamPattern, 'i');
  }

  // ---------------------------------------------------------------- utilities
  const DAY = 86400000;
  const NS = 6; // core subjects
  const SUBJECTS = ['bio', 'chem', 'phys', 'math', 'ess', 'energy'];
  const SUBJ_MAP = {
    biology: 0, bio: 0, life_science: 0, chemistry: 1, chem: 1, physics: 2, phys: 2,
    math: 3, mathematics: 3, earth_and_space: 4, earth_and_space_science: 4, earth_science: 4,
    astronomy: 4, ess: 4, energy: 5
  };
  const subjIndex = (raw) => { const k = String(raw || '').toLowerCase(); return k in SUBJ_MAP ? SUBJ_MAP[k] : NS; };
  const toDay = (iso) => { if (!iso) return null; const t = Date.parse(iso); return isNaN(t) ? null : t / DAY; };
  // dates as seen in US Central time (UTC-6), so an evening game keeps its own date
  const dayISO = (d) => new Date(Math.floor(d - 0.25) * DAY).toISOString().slice(0, 10);
  const logit = (p) => Math.log(p / (1 - p));
  const sigmoid = (x) => 1 / (1 + Math.exp(-x));
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const rd = (x, k = 2) => (x == null || !isFinite(x)) ? null : Math.round(x * Math.pow(10, k)) / Math.pow(10, k);
  const median = (a) => { if (!a.length) return 1; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const wcount = (s) => { s = String(s || '').trim(); return s ? s.split(/\s+/).length : 0; };
  const halfW = (age) => Math.pow(2, -Math.max(0, age) / CFG.halfLifeDays);
  const cleanName = (n) => String(n || '').replace(/[\[(].*?[\])]/g, '').replace(/\s+/g, ' ').trim();
  function fnv1a(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return ('0000000' + h.toString(16)).slice(-8); }

  // ---------------------------------------------------------------- model
  // Buzz-race model: on each tossup the winner is drawn from the players on the floor plus a
  // "nobody" option, with chances proportional to strength g. Fitted with the MM algorithm
  // (Hunter 2004), per-player recency weights, sheet seasons as reference-room chunks, and a
  // prior of pseudo-tossups toward prior[i]. The priors anchor the scale (strength 1 is a typical
  // premier player), so there is no rescaling between iterations and every player's value is
  // exactly the conditional optimum given everyone else (which solveSingle reproduces).
  function fit(m) {
    const { tossups: tos, np, nt, prior, priorN, elig, active } = m;
    const chunks = m.chunks || [];
    const W = new Float64Array(np), D = new Float64Array(nt), tN = new Float64Array(nt);
    for (const t of tos) {
      tN[t.T]++;
      if (t.win < 0) D[t.T]++;
      else { const k = t.room.indexOf(t.win); W[t.win] += k >= 0 ? t.rw[k] : 1; }
    }
    for (const c of chunks) W[c.i] += c.w * c.k;
    let g = new Float64Array(np), g0 = new Float64Array(nt).fill(1);
    for (let i = 0; i < np; i++) g[i] = prior[i] || 1;
    let cref = CFG.refOthers + 1, it = 0, maxRel = 1;
    for (; it < CFG.maxIter; it++) {
      const den = new Float64Array(np), den0 = new Float64Array(nt);
      for (const t of tos) {
        let S = g0[t.T]; const room = t.room;
        for (let k = 0; k < room.length; k++) S += g[room[k]];
        const inv = 1 / S;
        for (let k = 0; k < room.length; k++) den[room[k]] += t.rw[k] * inv;
        den0[t.T] += inv;
      }
      for (const c of chunks) den[c.i] += c.w * c.n / (g[c.i] + cref);
      const ng = new Float64Array(np);
      for (let i = 0; i < np; i++) {
        if (!active[i]) { ng[i] = g[i]; continue; }
        const pc = prior[i] || 1;
        const k0 = priorN * pc / (pc + cref);
        ng[i] = (W[i] + k0) / (den[i] + priorN / (g[i] + cref));
      }
      const ng0 = new Float64Array(nt);
      for (let T = 0; T < nt; T++) ng0[T] = tN[T] > 0 ? Math.max(D[T], 0.5) / den0[T] : g0[T];
      let s0 = 0, sN = 0;
      for (let T = 0; T < nt; T++) if (tN[T] > 0) { s0 += tN[T] * ng0[T]; sN += tN[T]; }
      cref = CFG.refOthers + (sN > 0 ? s0 / sN : 1);
      maxRel = 0;
      for (let i = 0; i < np; i++) if (active[i]) { const d = Math.abs(ng[i] - g[i]) / g[i]; if (d > maxRel) maxRel = d; }
      g = ng; g0 = ng0;
      if (maxRel < CFG.tol) break;
    }
    const med = elig.length ? median(elig.map((i) => g[i])) : 1;
    return { g, g0, cref, iters: it, maxRel, med, tN };
  }

  // One player's strength with everyone else held fixed (used for history and single events).
  function solveSingle(i, tos, chunks, model, priorC, priorN, wfn) {
    const { g, g0, cref } = model;
    let W = 0;
    const oth = [], wts = [];
    for (const t of tos) {
      const w = wfn(t.d, t); wts.push(w);
      if (t.win === i) W += w;
      let S = g0[t.T];
      for (const j of t.room) if (j !== i) S += g[j];
      oth.push(S);
    }
    const cw = chunks.map((c) => wfn(c.d));
    chunks.forEach((c, k) => { W += cw[k] * c.k; });
    const k0 = priorN * priorC / (priorC + cref);
    let gi = priorC || 1;
    for (let it = 0; it < 300; it++) {
      let den = priorN / (gi + cref);
      for (let k = 0; k < oth.length; k++) den += wts[k] / (oth[k] + gi);
      for (let k = 0; k < chunks.length; k++) den += cw[k] * chunks[k].n / (gi + cref);
      const ng = (W + k0) / den;
      if (Math.abs(ng - gi) < 1e-10 * gi) { gi = ng; break; }
      gi = ng;
    }
    return gi;
  }

  const powerOf = (m, p, nu) => 20 * (4 * m * p - 4 * nu);

  // Rates one level's pool (HS or MS): joint fits for the general model and each subject,
  // celerity multipliers, neg rates and tournament power for every player.
  function ratePool(lvl, ctx) {
    const { np, nt } = ctx;
    const tos = ctx.tossups.filter((t) => t.lvl === lvl);
    const chunks = lvl === 'HS' ? ctx.chunks : [];
    const last = new Float64Array(np).fill(-1e9), active = new Uint8Array(np);
    for (const t of tos) for (const j of t.room) { active[j] = 1; if (t.d > last[j]) last[j] = t.d; }
    for (const c of chunks) { active[c.i] = 1; if (c.d > last[c.i]) last[c.i] = c.d; }
    for (const t of tos) t.rw = t.room.map((j) => halfW(last[j] - t.d) * (t.wf || 1));
    for (const c of chunks) c.w = halfW(last[c.i] - c.d);

    const rawGen = new Float64Array(np), rawS = Array.from({ length: NS }, () => new Float64Array(np));
    const shareCount = new Float64Array(NS);
    for (const t of tos) {
      if (!t.single && t.s < NS) shareCount[t.s]++;
      for (const j of t.room) { if (!t.single) rawGen[j]++; if (t.s < NS) rawS[t.s][j]++; }
    }
    const scTot = shareCount.reduce((a, b) => a + b, 0) || 1;
    const share = Array.from(shareCount, (c) => c / scTot);
    const eligOf = (arr, min) => { const out = []; for (let i = 0; i < np; i++) if (arr[i] >= min) out.push(i); return out; };
    const ones = new Float64Array(np).fill(1);

    const genTos = tos.filter((t) => !t.single);
    const gen = fit({ tossups: genTos, np, nt, prior: ones, priorN: CFG.priorGen, chunks, elig: eligOf(rawGen, CFG.minEligGen), active });
    const subj = [];
    for (let s = 0; s < NS; s++) {
      subj.push(fit({ tossups: tos.filter((t) => t.s === s), np, nt, prior: gen.g, priorN: CFG.priorSubj, chunks: [], elig: eligOf(rawS[s], CFG.minEligSubj), active }));
    }

    // celerity multipliers and neg rates (recency-weighted, shrunk)
    let mSum = 0, mN = 0, negTot = 0, heardTot = 0;
    const wm = new Float64Array(np), ww = new Float64Array(np), hw = new Float64Array(np), nw = new Float64Array(np);
    const wmS = Array.from({ length: NS }, () => new Float64Array(np)), wwS = Array.from({ length: NS }, () => new Float64Array(np));
    const hwS = Array.from({ length: NS }, () => new Float64Array(np)), nwS = Array.from({ length: NS }, () => new Float64Array(np));
    for (const t of tos) {
      for (let k = 0; k < t.room.length; k++) { const j = t.room[k], w = t.rw[k]; hw[j] += w; heardTot++; if (t.s < NS) hwS[t.s][j] += w; }
      for (const j of t.negs) { const k = t.room.indexOf(j); const w = k >= 0 ? t.rw[k] : 1; nw[j] += w; negTot++; if (t.s < NS) nwS[t.s][j] += w; }
      if (t.win >= 0 && t.cel !== false) {
        const k = t.room.indexOf(t.win); const w = k >= 0 ? t.rw[k] : 1;
        mSum += t.m; mN++; wm[t.win] += w * t.m; ww[t.win] += w;
        if (t.s < NS) { wmS[t.s][t.win] += w * t.m; wwS[t.s][t.win] += w; }
      }
    }
    const chunkN = new Float64Array(np);
    for (const c of chunks) { hw[c.i] += c.w * c.n; nw[c.i] += c.w * c.negs; chunkN[c.i] += c.w * c.n; }
    const mbar = mN ? mSum / mN : 1.15;
    const nubar = heardTot ? negTot / heardTot : 0.03;
    const m = new Float64Array(np), nu = new Float64Array(np);
    const mS = Array.from({ length: NS }, () => new Float64Array(np)), nuS = Array.from({ length: NS }, () => new Float64Array(np));
    const T = new Float64Array(np), TS = Array.from({ length: NS }, () => new Float64Array(np)), nTS = Array.from({ length: NS }, () => new Float64Array(np));
    for (let i = 0; i < np; i++) {
      if (!active[i]) continue;
      m[i] = (wm[i] + mbar * CFG.kCel) / (ww[i] + CFG.kCel);
      nu[i] = (nw[i] + nubar * CFG.kNeg) / (hw[i] + CFG.kNeg);
      // overall tournament power comes from the general model (all tossups together), which
      // treats players with and without subject-level data the same way
      T[i] = powerOf(m[i], gen.g[i] / (gen.g[i] + gen.cref), nu[i]);
      for (let s = 0; s < NS; s++) {
        mS[s][i] = (wmS[s][i] + m[i] * CFG.kCelSubj) / (wwS[s][i] + CFG.kCelSubj);
        nuS[s][i] = (nwS[s][i] + nu[i] * CFG.kNegSubj) / (hwS[s][i] + CFG.kNegSubj);
        const p = subj[s].g[i] / (subj[s].g[i] + subj[s].cref);
        TS[s][i] = powerOf(mS[s][i], p, nuS[s][i]);
        nTS[s][i] = hwS[s][i] + share[s] * chunkN[i];
      }
    }
    return { lvl, tos, chunks, gen, subj, share, mbar, nubar, m, nu, mS, nuS, T, TS, nTS, hw, rawGen, rawS, active, last };
  }

  // ---------------------------------------------------------------- fetching
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function getJSON(url) {
    if (root.__cvFetch) return root.__cvFetch(url);
    const cache = root.__cvCache;
    if (cache && cache.has(url)) return cache.get(url);
    for (let a = 0; a < 3; a++) {
      try {
        const r = await fetch(url);
        if (r.ok) { const j = await r.json(); if (cache) cache.set(url, j); return j; }
        if (r.status === 404) return null;
      } catch (e) { /* retry */ }
      await sleep(600 * (a + 1));
    }
    return null;
  }
  async function pool(items, n, fn) {
    const out = new Array(items.length); let next = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) { const k = next++; out[k] = await fn(items[k], k); }
    }));
    return out;
  }

  // ---------------------------------------------------------------- main
  async function main() {
    const st = root.__cv;
    const say = (s) => { st.status = s; st.log.push(new Date().toISOString().slice(11, 19) + ' ' + s); };
    const t0 = Date.now();
    say('listing tournaments');
    const list = (((await getJSON('/api/tournaments')) || {}).tournaments || []).filter((t) => (t.gameCount || 0) > 0);
    const tours = [];
    let done = 0;
    await pool(list, 3, async (t) => {
      const full = ((await getJSON('/api/tournaments/' + t.slug)) || {}).tournament;
      if (full && full.games && full.games.length) {
        const logs = ((await getJSON('/api/tournaments/' + t.slug + '/scorelogs')) || {}).logs || [];
        tours.push({ meta: t, T: full, logs });
      }
      say('fetched tournaments ' + (++done) + '/' + list.length);
    });
    // in-person tournaments from scoresheets (converted by update/inperson.js)
    for (const x of (root.__cvExtraTours || [])) { tours.push(x); say('added in-person ' + x.T.slug + ': ' + x.T.games.length + ' games'); }
    tours.sort((a, b) => (toDay(a.T.dateRange && a.T.dateRange.start) || 0) - (toDay(b.T.dateRange && b.T.dateRange.start) || 0) || a.T.slug.localeCompare(b.T.slug));

    // question lengths, for normalizing buzz positions
    for (const tour of tours) {
      let numeric = 0;
      for (const l of tour.logs) for (const q of l.scorelog || []) for (const r of q.results || []) for (const a of r.attempts || []) if (typeof a.buzzPosition === 'number') numeric++;
      tour.numeric = numeric; tour.qlen = {};
      if (numeric > 0 && tour.T._id) {
        const rounds = ((await getJSON('/api/tournaments/' + tour.T._id + '/rounds')) || {}).rounds || [];
        await pool(rounds, 3, async (r) => {
          const qs = ((await getJSON('/api/tournaments/' + tour.T._id + '/rounds/' + r.roundNumber + '/questions')) || {}).questions || [];
          for (const q of qs) {
            let n = wcount(q.questionText);
            if (q.choiceW || q.choiceX || q.choiceY || q.choiceZ) n += wcount(q.choiceW) + wcount(q.choiceX) + wcount(q.choiceY) + wcount(q.choiceZ) + 4;
            if (n > 0) tour.qlen[q.id] = n;
          }
        });
        say('question lengths for ' + tour.T.slug + ': ' + Object.keys(tour.qlen).length);
      }
    }

    // ------------------------------------------------------------ players
    const canon = {};
    const cfgById = {};
    for (const p of CFG.players) {
      cfgById[p.id] = p; for (const a of p.accounts) canon[a] = p.id;
      canon['cut:' + p.name] = p.id; canon['name:' + p.name] = p.id;
      for (const a of p.aliases || []) canon['name:' + a] = p.id;
    }
    const players = []; const byKey = new Map();
    const getP = (key, name) => {
      let r = byKey.get(key);
      if (!r) { r = { key, idx: players.length, name: name || key }; players.push(r); byKey.set(key, r); }
      return r;
    };
    // Collierville players first, in roster order
    for (const p of CFG.players) { const r = getP(p.id, p.name); r.cv = true; r.cfg = p; }
    const unmapped = [];
    const playerFor = (acct, displayName, onCvTeam, lvl) => {
      if (canon[acct]) return getP(canon[acct]);
      if (onCvTeam) {
        const id = 'new-' + String(acct).slice(-6);
        const cfg = { id, name: cleanName(displayName) || id, status: 'cur', level: lvl, accounts: [acct], unmapped: true };
        CFG.players.push(cfg); cfgById[id] = cfg; canon[acct] = id;
        const r = getP(id, cfg.name); r.cv = true; r.cfg = cfg;
        unmapped.push(cfg.name + ' (' + acct + ')');
        return r;
      }
      return getP('a:' + acct, displayName);
    };

    // ------------------------------------------------------------ tossups + Collierville stats
    const tossups = [];
    const tourOut = [];
    const evStats = {}; // key -> tIdx -> stats
    const evOf = (key, tIdx) => {
      const k = evStats[key] || (evStats[key] = {});
      return k[tIdx] || (k[tIdx] = { teams: new Set(), gpAll: new Set(), gpLog: new Set(), tuh: 0, c: 0, ic: 0, inc: 0, neg: 0, pts: 0, bSum: 0, bN: 0, w: 0, l: 0, subj: Array.from({ length: NS }, () => [0, 0, 0]) });
    };
    const winsWithP = []; // celerity multipliers of interrupt corrects with known position
    tours.forEach((tour, tIdx) => {
      const T = tour.T;
      const lvl = T.level === 'middle_school' ? 'MS' : 'HS';
      const tDay = toDay(T.dateRange && T.dateRange.start) || 0;
      const tEnd = toDay(T.dateRange && T.dateRange.end) || tDay;
      // isobowl's sync timestamp is only trusted when it falls inside the tournament's dates
      const gameDay = (g) => { const s = toDay(g.sourceMatchSyncedAt); return s != null && s >= tDay - 1 && s <= tEnd + 2 ? s : tDay; };
      const teamName = {}; for (const tm of T.teams || []) teamName[tm.id] = tm.name;
      const logBy = {}; for (const l of tour.logs) logBy[l.gameId] = l.scorelog;
      const pmap = T.playerMap || {};
      const cvTeams = new Set();
      const wf = T.weight || 1, cel = !T.countBased; // count-based games: no buzz order unless tagged
      let logged = 0, buzzKnown = 0;
      const first = tours.length; // placeholder to keep linter calm
      void first;
      for (const g of T.games || []) {
        if (g.forfeitSide) continue;
        const gDay = gameDay(g);
        const cvA = CFG.teamPattern.test(teamName[g.teamAId] || ''), cvB = CFG.teamPattern.test(teamName[g.teamBId] || '');
        if (cvA) cvTeams.add(teamName[g.teamAId]); if (cvB) cvTeams.add(teamName[g.teamBId]);
        const fs = g.finalScore || {};
        for (const [side, ids, onCv, tid] of [['a', g.userIdsA || [], cvA, g.teamAId], ['b', g.userIdsB || [], cvB, g.teamBId]]) {
          for (const u of ids) {
            const pl = playerFor(u, pmap[u], onCv, lvl);
            if (!pl.cv) continue;
            const ev = evOf(pl.key, tIdx);
            ev.teams.add(teamName[tid] || tid); ev.gpAll.add(g.id);
            const mine = fs[side], theirs = fs[side === 'a' ? 'b' : 'a'];
            if (typeof mine === 'number' && typeof theirs === 'number') { if (mine > theirs) ev.w++; else if (mine < theirs) ev.l++; }
          }
        }
        const sl = logBy[g.id];
        if (!sl || !sl.length) continue;
        logged++;
        for (const q of sl) {
          const r = (q.results || []).find((x) => x.playedAs === 'tossup');
          if (!r || r.skipped) continue;
          const s = subjIndex(q.subject);
          const ap = q.activePlayers || {};
          const sideOf = {};
          let accs = [];
          if ((ap.a && ap.a.length) || (ap.b && ap.b.length)) {
            for (const u of ap.a || []) { sideOf[u] = 'a'; accs.push(u); }
            for (const u of ap.b || []) { if (!(u in sideOf)) { sideOf[u] = 'b'; accs.push(u); } }
          } else {
            for (const u of g.userIdsA || []) { sideOf[u] = 'a'; accs.push(u); }
            for (const u of g.userIdsB || []) { if (!(u in sideOf)) { sideOf[u] = 'b'; accs.push(u); } }
          }
          const atts = r.attempts || [];
          for (const a of atts) if (a.userId && !(a.userId in sideOf)) { sideOf[a.userId] = a.teamId === 'b' ? 'b' : 'a'; accs.push(a.userId); }
          const room = [], seen = new Set();
          const accIdx = {};
          for (const u of accs) {
            const onCv = sideOf[u] === 'a' ? cvA : cvB;
            let pl = playerFor(u, pmap[u], onCv, lvl);
            // an alum's games after June 1 of their graduation year still rate their opponents,
            // but under a separate player, so they never move the alum's own rating
            if (pl.cv && pl.cfg.grad && gDay >= toDay(pl.cfg.grad + '-06-01')) {
              const post = getP(pl.key + '#after-graduation', pl.name + ' (after graduation)');
              post.statsOf = pl; pl = post;
            }
            accIdx[u] = pl.idx;
            if (!seen.has(pl.idx)) { seen.add(pl.idx); room.push(pl.idx); }
          }
          const slot = (q.slots || []).find((x) => x.role === 'tossup') || (q.slots || [])[0];
          const qlen = slot && slot.questionId != null ? tour.qlen[slot.questionId] : null;
          let win = -1, mult = 1, pPos = null, intr = false;
          const negs = [], incs = [];
          const ptsBy = {};
          for (const a of atts) {
            const idx = accIdx[a.userId]; if (idx == null) continue;
            const pts = typeof a.points === 'number' ? a.points : (a.outcome === 'interruptIncorrect' ? -4 : (/orrect$/.test(a.outcome) && !/ncorrect$/.test(a.outcome) ? 4 : 0));
            ptsBy[idx] = (ptsBy[idx] || 0) + pts;
            if (a.outcome === 'correct' || a.outcome === 'interruptCorrect') {
              if (win < 0) {
                win = idx; intr = a.outcome === 'interruptCorrect';
                if (typeof a.buzzFrac === 'number') pPos = clamp(a.buzzFrac, 0, 1);
                else if (typeof a.buzzPosition === 'number' && qlen) pPos = clamp(a.buzzPosition / qlen, 0, 1);
                else if (a.buzzPosition === 'end') pPos = 1;
                if (pPos != null) { mult = 1 + CFG.celerityC * (1 - pPos); buzzKnown++; if (intr) winsWithP.push(mult); }
                else mult = intr ? null : 1;
              }
            } else if (a.outcome === 'interruptIncorrect') { if (!negs.includes(idx)) negs.push(idx); }
            else if (a.outcome === 'incorrect') { if (!incs.includes(idx)) incs.push(idx); }
          }
          // count-based games only count toward celerity where the buzz point was tagged
          const celT = cel || pPos != null;
          const rec = { T: tIdx, d: gDay, s, single: false, lvl, room, win, m: celT ? mult : 1, p: pPos, intr, negs, incs, game: g.id, wf, cel: celT };
          tossups.push(rec);
          // Collierville per-event stats
          for (const j of room) {
            const pl = players[j].statsOf || players[j]; if (!pl.cv) continue;
            const ev = evOf(pl.key, tIdx);
            if (players[j].statsOf) ev.postGrad = true;
            ev.gpLog.add(g.id); ev.tuh++;
            if (s < NS) ev.subj[s][0]++;
            if (j === win) { if (intr) ev.ic++; else ev.c++; if (s < NS) ev.subj[s][1]++; if (pPos != null) { ev.bSum += pPos; ev.bN++; } }
            if (negs.includes(j)) { ev.neg++; if (s < NS) ev.subj[s][2]++; }
            if (incs.includes(j)) ev.inc++;
            ev.pts += ptsBy[j] || 0;
          }
        }
      }
      // single-subject tournaments only feed their subject's model
      const sc = new Array(NS + 1).fill(0); let tot = 0;
      for (let k = tossups.length - 1; k >= 0 && tossups[k].T === tIdx; k--) { sc[tossups[k].s]++; tot++; }
      const top = sc.indexOf(Math.max.apply(null, sc));
      const single = tot > 0 && top < NS && sc[top] / tot >= 0.9;
      if (single) for (let k = tossups.length - 1; k >= 0 && tossups[k].T === tIdx; k--) tossups[k].single = true;
      tourOut.push([T.slug, T.name || tour.meta.name, (T.dateRange && T.dateRange.start || '').slice(0, 10), lvl, logged > 0 ? 1 : 0, buzzKnown > 0 ? 1 : 0, (T.games || []).length, single ? SUBJECTS[top] : '', [...cvTeams], T.inPerson ? 1 : 0, T.practice ? 1 : 0]);
    });
    const mInt = winsWithP.length ? winsWithP.reduce((a, b) => a + b, 0) / winsWithP.length : 1.35;
    for (const t of tossups) if (t.m == null) t.m = mInt;
    say('built ' + tossups.length + ' tossups, ' + players.length + ' players');

    // sheet seasons -> reference-room chunks
    const chunks = [];
    const nameToKey = {}; for (const p of CFG.players) nameToKey[p.name] = p.id;
    for (const [season, rows] of Object.entries(CFG.sheet)) {
      for (const [name, v] of Object.entries(rows)) {
        const key = nameToKey[name]; if (!key) continue;
        const [, , tuh, , points, , negs] = v;
        if (!tuh) continue;
        chunks.push({ i: byKey.get(key).idx, n: tuh, k: Math.max(0, points / 4 + negs), negs, d: toDay(CFG.seasonDates[season]), season });
      }
    }

    // ------------------------------------------------------------ fit both pools
    const ctx = { np: players.length, nt: tours.length, tossups, chunks };
    say('fitting HS model');
    const HS = ratePool('HS', ctx);
    say('fitting MS model');
    const MS = ratePool('MS', ctx);
    say('models fitted in ' + Math.round((Date.now() - t0) / 1000) + 's');

    // ------------------------------------------------------------ scrims (+ calibration sample)
    const cvPlayers = players.filter((p) => p.cv);
    // calibration sample spread evenly across the field's tournament power, so it represents
    // weak and strong players alike
    const calibIdx = [];
    if (!CFG.calib) { const cand = []; for (let i = 0; i < players.length; i++) if (!players[i].cv && HS.active[i] && HS.rawGen[i] >= CFG.calibMinT) cand.push(i);
      cand.sort((a, b) => HS.T[a] - HS.T[b]);
      const k = Math.min(CFG.calibMax, cand.length);
      for (let q = 0; q < k; q++) calibIdx.push(cand[Math.floor((q + 0.5) * cand.length / k)]); }
    const accList = [];
    for (const p of cvPlayers) for (const a of p.cfg.accounts || []) accList.push([p.idx, a]);
    for (const i of calibIdx) accList.push([i, players[i].key.slice(2)]);
    const scrim = {}; let sdone = 0;
    await pool(accList, 6, async ([i, acct]) => {
      const c = ((await getJSON('/api/users/' + acct + '/scrim-career')) || {}).career;
      if (c && c.totals && c.totals.tossupsHeard > 0) {
        const s = scrim[i] || (scrim[i] = { mp: 0, tuh: 0, c: 0, inc: 0, neg: 0, pts: 0, modes: [0, 0, 0], subj: Array.from({ length: NS }, () => [0, 0, 0]) });
        const t = c.totals;
        s.mp += t.matchesPlayed || 0; s.tuh += t.tossupsHeard || 0; s.c += t.correct || 0; s.inc += t.incorrect || 0; s.neg += t.neg || 0; s.pts += t.totalPoints || 0;
        const bm = c.byMode || {};
        s.modes[0] += (bm.two_team && bm.two_team.matchesPlayed) || 0; s.modes[1] += (bm.ffa && bm.ffa.matchesPlayed) || 0; s.modes[2] += (bm.tournament_standard && bm.tournament_standard.matchesPlayed) || 0;
        for (const x of c.subjects || []) { const k = subjIndex(x.subject); if (k < NS) { s.subj[k][0] += x.tossupsHeard || 0; s.subj[k][1] += x.correct || 0; s.subj[k][2] += x.neg || 0; } }
      }
      if (++sdone % 20 === 0) say('scrim careers ' + sdone + '/' + accList.length);
    });
    say('scrim careers ' + sdone + '/' + accList.length);
    // isobowl stopped serving scrim careers in Dec 2026; keep the last totals it served
    let scrimAsOf = null;
    const FZ = root.__cvFrozenScrims;
    if (!cvPlayers.some((p) => scrim[p.idx]) && FZ && FZ.players) {
      for (const p of cvPlayers) { const a = FZ.players[p.key]; if (a) scrim[p.idx] = { mp: a[0], tuh: a[1], c: a[2], inc: a[3], neg: a[4], pts: a[5], modes: a[6], subj: a[7] }; }
      scrimAsOf = FZ.asOf;
      say('isobowl served no scrim careers; using the scrim totals saved on ' + FZ.asOf);
    }

    // calibration: scrim conversion -> tournament reference-room win chance, in logit space.
    // Reduced-major-axis line (matches means and spreads) so scrims sit on the tournament
    // scale without being shrunk twice; the 60/40 blend weights carry the reliability.
    const wls = (pts) => {
      if (pts.length < 5) return null;
      let sw = 0, sx = 0, sy = 0;
      for (const { x, y, w } of pts) { sw += w; sx += w * x; sy += w * y; }
      if (sw <= 0) return null;
      const mx = sx / sw, my = sy / sw;
      let vx = 0, vy = 0, cxy = 0;
      for (const { x, y, w } of pts) { vx += w * (x - mx) ** 2; vy += w * (y - my) ** 2; cxy += w * (x - mx) * (y - my); }
      vx /= sw; vy /= sw; cxy /= sw;
      if (vx < 1e-9 || vy < 1e-9) return null;
      const r = cxy / Math.sqrt(vx * vy);
      let b = Math.sqrt(vy / vx);
      if (!(r > 0.25)) b *= Math.max(0.1, r) / 0.25;
      return { a: my - b * mx, b, r, n: pts.length };
    };
    const calPts = [], negPairs = [];
    const poolConv = Array.from({ length: NS }, () => [0, 0]); let pcAll = [0, 0], pnAll = [0, 0];
    const calSubPts = Array.from({ length: NS }, () => []);
    for (const [k, s] of Object.entries(scrim)) {
      const i = +k;
      pcAll[0] += s.c; pcAll[1] += s.tuh; pnAll[0] += s.neg; pnAll[1] += s.tuh;
      for (let q = 0; q < NS; q++) { poolConv[q][0] += s.subj[q][1]; poolConv[q][1] += s.subj[q][0]; }
      if (s.tuh < CFG.calibMinS || !HS.active[i] || HS.rawGen[i] < CFG.calibMinT) continue;
      const cS = (s.c + 0.5) / (s.tuh + 1);
      const pT = HS.gen.g[i] / (HS.gen.g[i] + HS.gen.cref);
      const w = 1 / (1 / HS.hw[i] + 4 / s.tuh);
      calPts.push({ x: logit(cS), y: logit(pT), w });
      negPairs.push({ nT: HS.nu[i], nS: (s.neg + 0.5) / (s.tuh + 1), w });
      for (let q = 0; q < NS; q++) {
        if (s.subj[q][0] >= 40 && HS.rawS[q][i] >= CFG.minEligSubj) {
          const cs = (s.subj[q][1] + 0.5) / (s.subj[q][0] + 1);
          const ps = HS.subj[q].g[i] / (HS.subj[q].g[i] + HS.subj[q].cref);
          calSubPts[q].push({ x: logit(cs), y: logit(ps), w: 1 / (1 / Math.max(1, HS.nTS[q][i]) + 4 / s.subj[q][0]) });
        }
      }
    }
    let cal, calS, negRatio, convAll, negAllS, subjFactor;
    if (CFG.calib) {
      ({ cal, calS, negRatio, convAll, negAllS, subjFactor } = CFG.calib);
      say('using frozen scrim calibration (' + cal.n + ' players)');
    } else {
      cal = wls(calPts) || { a: -1, b: 1, n: 0 };
      calS = calSubPts.map((pts) => { const f = pts.length >= 25 ? wls(pts) : null; return f && f.r > 0.25 ? f : cal; });
      let rNum = 0, rDen = 0; for (const p of negPairs) { rNum += p.w * p.nT; rDen += p.w * p.nS; }
      negRatio = rDen > 0 ? clamp(rNum / rDen, 0.2, 3) : 1;
      convAll = pcAll[1] ? pcAll[0] / pcAll[1] : 0.2;
      negAllS = pnAll[1] ? pnAll[0] / pnAll[1] : 0.04;
      subjFactor = poolConv.map(([c, h]) => (h ? (c / h) / convAll : 1));
      say('calibrated on ' + cal.n + ' players');
    }
    const calibOut = {
      cal: { a: rd(cal.a, 4), b: rd(cal.b, 4), r: rd(cal.r, 3), n: cal.n },
      calS: calS.map((c) => ({ a: rd(c.a, 4), b: rd(c.b, 4), r: rd(c.r, 3), n: c.n })),
      negRatio: rd(negRatio, 4), convAll: rd(convAll, 4), negAllS: rd(negAllS, 4), subjFactor: subjFactor.map((x) => rd(x, 4))
    };

    // ------------------------------------------------------------ Collierville output
    const todayDay = Date.now() / DAY;
    const outPlayers = [];
    for (const pl of cvPlayers) {
      const i = pl.idx, cfg = pl.cfg;
      const P = cfg.level === 'MS' ? MS : HS;
      const myChunks = chunks.filter((c) => c.i === i);
      const hasT = P.active[i] === 1;
      const sc = scrim[i] || null;
      if (!hasT && !sc && !myChunks.length && !evStats[pl.key]) continue;
      // middle-school ratings use tournament games only (scrims are calibrated on the HS field)
      const blendScrim = !!sc && cfg.level !== 'MS';
      // tournament power per subject
      const sub = [];
      let T = 0, S = 0, Pw = 0, anyS = false;
      const crefS = P.subj.map((x) => x.cref);
      const cAllP = sc ? (sc.c + convAll * CFG.scrimKAll) / (sc.tuh + CFG.scrimKAll) : null;
      const nuAllP = sc ? (sc.neg + negAllS * CFG.scrimKAll) / (sc.tuh + CFG.scrimKAll) : null;
      for (let s = 0; s < NS; s++) {
        const mS = hasT ? P.mS[s][i] : P.mbar, nuS = hasT ? P.nuS[s][i] : P.nubar;
        const Ts = hasT ? P.TS[s][i] : null;
        const nT = hasT ? P.nTS[s][i] : 0;
        let Ss = null, nS = 0;
        if (blendScrim) {
          const [h, c, n] = sc.subj[s];
          const ct = clamp((c + cAllP * subjFactor[s] * CFG.scrimK) / (h + CFG.scrimK), 0.002, 0.95);
          const pS = sigmoid(calS[s].a + calS[s].b * logit(ct));
          const nut = (n + nuAllP * CFG.scrimK) / (h + CFG.scrimK);
          Ss = powerOf(mS, pS, negRatio * nut); nS = h; anyS = true;
        }
        const wT = hasT ? CFG.blendT * nT / (nT + CFG.relKT) : 0;
        const wS = blendScrim ? CFG.blendS * nS / (nS + CFG.relKS) : 0;
        let Ps;
        if (wT + wS > 0) Ps = ((Ts || 0) * wT + (Ss || 0) * wS) / (wT + wS);
        else Ps = Ts != null ? Ts : (Ss != null ? Ss : 0);
        // alumni: scrims (which may be from after graduation) can raise Power but never lower it
        if (cfg.grad && Ts != null) Ps = Math.max(Ps, Ts);
        sub.push([rd(Ps), rd(Ts), rd(Ss), rd(mS, 3), rd(nuS, 4), rd(nT, 1), nS]);
      }
      // overall: general-model tournament power blended with overall scrim power
      void crefS;
      const mAll = hasT ? P.m[i] : P.mbar;
      T = hasT ? P.T[i] : 0;
      if (blendScrim) { S = powerOf(mAll, sigmoid(cal.a + cal.b * logit(clamp(cAllP, 0.002, 0.95))), negRatio * nuAllP); anyS = true; }
      { const nT = hasT ? P.hw[i] : 0, nS = blendScrim ? sc.tuh : 0;
        const wT = hasT ? CFG.blendT * nT / (nT + CFG.relKTo) : 0, wS = blendScrim ? CFG.blendS * nS / (nS + CFG.relKSo) : 0;
        Pw = wT + wS > 0 ? (T * wT + (blendScrim ? S : 0) * wS) / (wT + wS) : T;
        if (cfg.grad && (hasT || myChunks.length)) Pw = Math.max(Pw, T); }
      // history (tournament power as of each event / season) and per-event power
      const myTos = P.tos.filter((t) => t.room.includes(i));
      const endByT = {};
      for (const t of myTos) endByT[t.T] = Math.max(endByT[t.T] || -1e9, t.d);
      const marks = [];
      for (const [tI, d] of Object.entries(endByT)) marks.push({ d, label: tourOut[+tI][1], t: +tI });
      if (cfg.level !== 'MS') for (const c of myChunks) marks.push({ d: c.d, label: c.season + ' season', season: c.season });
      marks.sort((a, b) => a.d - b.d);
      const powerAsOf = (D, onlyT) => {
        const wfn = (d, t) => halfW(D - d) * ((t && t.wf) || 1);
        const useT = (t) => (onlyT != null ? t.T === onlyT : t.d <= D + 0.5);
        const genT = myTos.filter((t) => !t.single && useT(t));
        const ch = onlyT != null ? [] : (cfg.level === 'MS' ? [] : myChunks.filter((c) => c.d <= D + 0.5));
        const wf = onlyT != null ? () => 1 : wfn;
        const prN = onlyT != null ? CFG.priorEvent : CFG.priorGen;
        const gG = solveSingle(i, genT, ch, P.gen, 1, prN, wf);
        // celerity & negs as of D
        let wmA = 0, wwA = 0, hwA = 0, nwA = 0;
        const wmB = new Float64Array(NS), wwB = new Float64Array(NS), hwB = new Float64Array(NS), nwB = new Float64Array(NS);
        const subjT = myTos.filter(useT);
        for (const t of subjT) {
          const w = wf(t.d, t); hwA += w; if (t.s < NS) hwB[t.s] += w;
          if (t.negs.includes(i)) { nwA += w; if (t.s < NS) nwB[t.s] += w; }
          if (t.win === i && t.cel !== false) { wmA += w * t.m; wwA += w; if (t.s < NS) { wmB[t.s] += w * t.m; wwB[t.s] += w; } }
        }
        for (const c of ch) { const w = wf(c.d); hwA += w * c.n; nwA += w * c.negs; }
        const mA = (wmA + P.mbar * CFG.kCel) / (wwA + CFG.kCel);
        const nuA = (nwA + P.nubar * CFG.kNeg) / (hwA + CFG.kNeg);
        const single = onlyT != null && tourOut[onlyT][7];
        if (single) {
          const s = SUBJECTS.indexOf(single);
          const gs = solveSingle(i, subjT.filter((t) => t.s === s), [], P.subj[s], 1, prN, wf);
          const ms = (wmB[s] + mA * CFG.kCelSubj) / (wwB[s] + CFG.kCelSubj);
          const ns = (nwB[s] + nuA * CFG.kNegSubj) / (hwB[s] + CFG.kNegSubj);
          return powerOf(ms, gs / (gs + P.subj[s].cref), ns);
        }
        return powerOf(mA, gG / (gG + P.gen.cref), nuA);
      };
      const hist = [];
      for (const mk of marks) hist.push([dayISO(mk.d), rd(powerAsOf(mk.d)), mk.label]);
      // trend: change since the end of the previous season (June 30)
      const now = new Date(todayDay * DAY);
      const cut = toDay((now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1) + '-06-30');
      const before = marks.filter((mk) => mk.d <= cut), after = marks.filter((mk) => mk.d > cut);
      const trend = hasT || myChunks.length ? (before.length && after.length ? powerAsOf(marks[marks.length - 1].d) - powerAsOf(cut) : null) : null;
      // per-event rows
      const ev = [];
      const es = evStats[pl.key] || {};
      for (const tI of Object.keys(es).map(Number).sort((a, b) => a - b)) {
        const e = es[tI];
        const evLvl = tourOut[tI][3];
        let evP = null;
        if (e.tuh > 0) {
          const PP = evLvl === 'MS' ? MS : HS;
          if (PP === P && endByT[tI] != null) evP = rd(powerAsOf(endByT[tI], tI));
        }
        ev.push([tI, [...e.teams].join(' / '), e.gpAll.size, e.gpLog.size, e.tuh, e.c, e.ic, e.inc, e.neg, e.pts, e.bN ? rd(e.bSum / e.bN, 3) : null, evP, e.w, e.l, e.subj, evLvl, e.postGrad ? 1 : 0]);
      }
      // season rows (from the sheet)
      const sea = [];
      for (const [season, rows] of Object.entries(CFG.sheet)) {
        const v = rows[cfg.name]; if (!v) continue;
        const [, , tuh, , points, , negs] = v;
        let sp = null;
        if (tuh > 0) {
          const k = Math.max(0, points / 4 + negs);
          const p0 = 1 / (1 + HS.gen.cref);
          const p = (k + CFG.priorEvent * p0) / (tuh + CFG.priorEvent);
          const mm = HS.active[i] && HS.hw[i] - (myChunks.reduce((a, c) => a + c.w * c.n, 0)) > 0 ? HS.m[i] : HS.mbar;
          const nn = (negs + HS.nubar * CFG.priorEvent) / (tuh + CFG.priorEvent);
          sp = rd(powerOf(mm, p, nn));
        }
        sea.push([season].concat(v, [sp]));
      }
      sea.sort((a, b) => a[0].localeCompare(b[0]));
      // tournament totals (logged isobowl games in the player's level)
      const tot = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      const sst = Array.from({ length: NS }, () => [0, 0, 0]);
      for (const row of ev) {
        // online (isobowl) totals only; in-person events stay separate on the player page
        if (row[15] !== cfg.level || tourOut[row[0]][9] || tourOut[row[0]][10]) continue;
        tot[0] += row[3]; tot[1] += row[4]; tot[2] += row[5]; tot[3] += row[6]; tot[4] += row[7]; tot[5] += row[8]; tot[6] += row[9];
        const e = es[row[0]]; if (e.bN) { tot[7] += e.bSum; tot[8] += e.bN; }
        for (let s = 0; s < NS; s++) for (let q = 0; q < 3; q++) sst[s][q] += row[14][s][q];
      }
      tot[7] = tot[8] ? rd(tot[7] / tot[8], 3) : null;
      for (const row of ev) row.splice(14, 1); // drop per-event subject arrays from rows (kept in sst)
      // last data date and status
      const lastD = Math.max(P.active[i] ? P.last[i] : -1e9, myChunks.length ? Math.max.apply(null, myChunks.map((c) => c.d)) : -1e9);
      let status = cfg.status;
      if (status !== 'alum' && (lastD < 0 || todayDay - lastD > CFG.inactiveDays) && !sc) status = 'inactive';
      if (status !== 'alum' && lastD > 0 && todayDay - lastD > CFG.inactiveDays && sc && sc.tuh < 200) status = 'inactive';
      outPlayers.push({
        id: cfg.id, name: cfg.name, status, level: cfg.level, unmapped: cfg.unmapped ? 1 : 0,
        last: lastD > 0 ? dayISO(lastD) : null,
        power: rd(Pw), T: hasT || myChunks.length ? rd(T) : null, S: anyS ? rd(S) : null, trend: rd(trend),
        mc: hasT ? rd(P.m[i], 3) : null, nu: hasT ? rd(P.nu[i], 4) : null, nT: hasT ? rd(P.hw[i], 1) : 0,
        sub, tot, sst, ev, sea, hist,
        sc: sc ? [sc.mp, sc.tuh, sc.c, sc.inc, sc.neg, sc.pts, sc.modes, sc.subj] : null
      });
    }

    // percentile of tournament power among the premier HS field
    const field = [];
    for (let i = 0; i < players.length; i++) if (HS.active[i] && HS.rawGen[i] >= CFG.minEligGen) field.push(HS.T[i]);
    field.sort((a, b) => a - b);
    for (const p of outPlayers) {
      if (p.level !== 'HS' || p.T == null) { p.pct = null; continue; }
      let lo = 0, hi = field.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (field[mid] < p.T) lo = mid + 1; else hi = mid; }
      p.pct = field.length ? rd(lo / field.length, 3) : null;
    }

    const meta = {
      v: CFG.version, updated: new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10), generated: new Date().toISOString(), // date in US Central time
      subj: SUBJECTS, share: HS.share.map((x) => rd(x, 4)), shareMS: MS.share.map((x) => rd(x, 4)),
      cref: [rd(HS.gen.cref, 3)].concat(HS.subj.map((x) => rd(x.cref, 3))),
      crefMS: [rd(MS.gen.cref, 3)].concat(MS.subj.map((x) => rd(x.cref, 3))),
      mbar: rd(HS.mbar, 3), nubar: rd(HS.nubar, 4), mInt: rd(mInt, 3),
      H: CFG.halfLifeDays, celC: CFG.celerityC, blend: [CFG.blendT, CFG.blendS], relK: [CFG.relKT, CFG.relKS],
      calib: calibOut,
      field: field.length, tossups: tossups.length, players: players.length,
      diag: {
        fits: [HS.gen].concat(HS.subj, [MS.gen]).map((f) => [f.iters, Number(f.maxRel.toExponential(1)), rd(f.med, 3)]),
        histGap: rd(outPlayers.reduce((mx, p) => (p.hist.length && p.T != null && p.level === 'HS' ? Math.max(mx, Math.abs(p.hist[p.hist.length - 1][1] - p.T)) : mx), 0), 3)
      },
      tours: tourOut, unmapped, school: CFG.schoolName, scrimAsOf
    };
    const out = { meta, players: outPlayers };
    const json = JSON.stringify(out);
    st.out = out; st.json = json; st.hash = fnv1a(json); st.len = json.length;
    say('done: ' + outPlayers.length + ' ' + CFG.schoolName + ' players, ' + json.length + ' chars, hash ' + st.hash);
    return out;
  }

  const api = { CFG, fit, solveSingle, ratePool, powerOf, fnv1a, main, subjIndex };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && typeof root === 'object' && !(typeof module !== 'undefined' && module.exports)) {
    root.__cvCache = root.__cvCache || new Map();
    root.__cv = { status: 'starting', log: [], api };
    root.__cv.promise = main().catch((e) => { root.__cv.status = 'error: ' + (e && e.stack || e); });
  }
})(typeof window !== 'undefined' ? window : globalThis);
