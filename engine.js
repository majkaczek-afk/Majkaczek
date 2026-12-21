/* ============================================================
   SILNIK MECZOWY – wspólny dla całego pokoju
   Napisany samodzielnie dla serwera. Liczy terminarz, siłę drużyny
   i wynik meczu. Wynik powstaje RAZ na serwerze i idzie do wszystkich.
   ============================================================ */

const R = Math.random;
const ri = (a, b) => Math.floor(R() * (b - a + 1)) + a;
const pick = a => a[Math.floor(R() * a.length)];
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

/* ---------- terminarz: kazdy z kazdym, mecz i rewanz ---------- */
function schedule(n) {
  const ids = [...Array(n).keys()], rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const m = [];
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i], b = ids[n - 1 - i];
      m.push(r % 2 ? [b, a] : [a, b]);
    }
    rounds.push(m);
    ids.splice(1, 0, ids.pop());
  }
  return rounds.concat(rounds.map(r => r.map(([a, b]) => [b, a])));
}

/* ---------- rozkład Poissona ---------- */
function poisson(l) {
  if (l <= 0) return 0;
  const L = Math.exp(-l);
  let k = 0, p = 1;
  do { k++; p *= R(); } while (p > L);
  return k - 1;
}

/* ---------- formacje: tylko wspolczynniki, bez wspolrzednych boiska ---------- */
const FORMATIONS = {
  "4-3-3":   { atk: 1.00, def: 1.00 },
  "4-4-2":   { atk: 1.00, def: 1.00 },
  "4-2-3-1": { atk: 1.05, def: 0.98 },
  "4-1-4-1": { atk: 0.98, def: 1.02 },
  "4-3-2-1": { atk: 1.03, def: 0.99 },
  "4-4-1-1": { atk: 0.98, def: 1.02 },
  "3-4-2-1": { atk: 1.02, def: 1.00 },
  "3-5-2":   { atk: 1.02, def: 1.02 },
  "5-3-2":   { atk: 0.90, def: 1.14 },
  "5-4-1":   { atk: 0.84, def: 1.20 },
};
function formationOf(t) {
  return FORMATIONS[(t && t.formation) || "4-3-3"] || FORMATIONS["4-3-3"];
}

/* ---------- sila druzyny: srednia z jedenastu najlepszych ---------- */
function teamRating(t, bonus) {
  const players = (t.players || []).slice();
  if (!players.length) return num(t.str) || 70;
  const used = new Set(), lineup = [];
  const need = { GK: 1, DEF: 4, MID: 3, FWD: 3 };
  const byPos = p => players.filter(x => x.pos === p).sort((a, b) => num(b.ovr) - num(a.ovr));
  Object.keys(need).forEach(pos => {
    byPos(pos).forEach(p => {
      if (lineup.length < 11 && !used.has(p.id)) { used.add(p.id); lineup.push(p); }
    });
    // dopełnienie brakujących pozycji
    while (lineup.filter(p => p.pos === pos).length < need[pos] && lineup.length < 11) {
      const spare = players.find(p => !used.has(p.id));
      if (!spare) break;
      used.add(spare.id); lineup.push(spare);
    }
  });
  if (!lineup.length) return num(t.str) || 70;
  const avg = lineup.reduce((a, p) => a + num(p.ovr), 0) / lineup.length;
  let s = avg + (11 - lineup.length) * -2;
  if (bonus && t.mentality) s += { defensive: -1.6, balanced: 0, offensive: 1.6 }[t.mentality] || 0;
  return s;
}

/* ---------- oczekiwane bramki ---------- */
function xgFor(H, A) {
  const sh = teamRating(H, true), sa = teamRating(A, true);
  const diff = (sh - sa) / 12;
  const base = 1.30;
  let xh = base * Math.exp(diff * 0.75), xa = base * Math.exp(-diff * 0.75);
  const fh = formationOf(H), fa = formationOf(A);
  xh *= fh.atk; xa *= fa.atk;
  xh *= 1.11;                                    // atut wlasnego boiska
  if ((H.mentality || "") === "offensive")  { xh *= 1.12; xa *= 1.12; }
  if ((H.mentality || "") === "defensive")  { xh *= 0.90; xa *= 0.85; }
  if ((A.mentality || "") === "offensive")  { xh *= 1.12; xa *= 1.12; }
  if ((A.mentality || "") === "defensive")  { xh *= 0.85; xa *= 0.90; }
  xh = Math.min(xh, 3.4); xa = Math.min(xa, 3.2);
  return [xh, xa];
}

/* ---------- dobor strzelcow i asystentow ---------- */
function pickScorer(t) {
  const ps = (t.players || []).filter(p => p.pos !== "GK");
  if (!ps.length) return null;
  const w = { DEF: 1, MID: 2.2, FWD: 5 };
  const tot = ps.reduce((a, p) => a + w[p.pos] * (num(p.ovr) / 70), 0);
  let x = R() * tot;
  for (const p of ps) { x -= w[p.pos] * (num(p.ovr) / 70); if (x <= 0) return p; }
  return ps[0];
}
function pickAssist(t, scorer) {
  const ps = (t.players || []).filter(p => p.pos !== "GK" && p !== scorer);
  if (!ps.length) return null;
  const w = { DEF: 1, MID: 3, FWD: 2.5 };
  const tot = ps.reduce((a, p) => a + w[p.pos], 0);
  let x = R() * tot;
  for (const p of ps) { x -= w[p.pos]; if (x <= 0) return p; }
  return ps[0];
}

/* ---------- rozegranie jednego meczu ---------- */
function playMatch(H, A) {
  const [xh, xa] = xgFor(H, A);
  const m = { hg: Math.min(6, poisson(xh)), ag: Math.min(6, poisson(xa)), sc: [] };
  for (let i = 0; i < m.hg; i++) {
    const p = pickScorer(H);
    if (!p) break;
    const rec = { t: "h", n: p.name, min: ri(1, 90) };
    if (R() < 0.65) { const a = pickAssist(H, p); if (a) rec.a = a.name; }
    m.sc.push(rec);
  }
  for (let i = 0; i < m.ag; i++) {
    const p = pickScorer(A);
    if (!p) break;
    const rec = { t: "a", n: p.name, min: ri(1, 90) };
    if (R() < 0.65) { const a = pickAssist(A, p); if (a) rec.a = a.name; }
    m.sc.push(rec);
  }
  m.sc.sort((a, b) => a.min - b.min);
  m.hg = Math.max(0, m.hg); m.ag = Math.max(0, m.ag);
  return m;
}

module.exports = { R, ri, pick, num, schedule, poisson, formationOf, teamRating, xgFor, pickScorer, pickAssist, playMatch, FORMATIONS };
