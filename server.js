/* ============================================================
   KARIERA MENEDŻERA – SERWER ONLINE
   Trzyma pokoje, kody dołączania, graczy, kluby, gotowość,
   przebieg kolejek i transfery między graczami.
   Uruchomienie: node server.js
   Hosting: port bierze się ze zmiennej środowiskowej PORT.
   ============================================================ */

const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const LEAGUE_DATA = require("./leagues");
const ENGINE = require("./engine");
const SQUADS = require("./squads");
const META = require("./formations");

const PORT = process.env.PORT || 8080;
const MAX_PLAYERS = 8;

/* ---------- stan serwera ---------- */
const rooms = new Map();          // kod -> pokój
const clients = new Map();        // ws -> { id, code }

let seq = 0;
const newId = () => "p" + (++seq) + "_" + Math.random().toString(36).slice(2, 7);

/* kod dołączania: bez 0/O/1/I, żeby się nie myliły przy przepisywaniu */
function makeCode() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let c;
  do {
    c = Array.from({ length: 5 }, () => A[Math.floor(Math.random() * A.length)]).join("");
  } while (rooms.has(c));
  return c;
}

/* ---------- serwowanie plików gry ---------- */
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const httpServer = http.createServer((req, res) => {
  let url = decodeURIComponent(req.url.split("?")[0]);
  if (url === "/") url = "/index.html";
  if (url === "/gra") url = "/menedzer.html";

  const file = path.join(__dirname, "public", url);
  // blokada wyjścia poza folder public
  if (!file.startsWith(path.join(__dirname, "public"))) {
    res.writeHead(403); return res.end("Zabronione");
  }

  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Nie ma takiego pliku"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

/* ---------- WebSocket ---------- */
const wss = new WebSocketServer({ server: httpServer });

function send(ws, obj) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}
function broadcast(room, obj) {
  for (const p of room.players.values()) send(p.ws, obj);
}
/* lista krajow, lig i klubow do wyboru w lobby */
function leaguesForClient() {
  return LEAGUE_DATA.map(k => ({
    id: k.id,
    country: k.country,
    leagues: k.leagues.map(l => ({
      id: l.id,
      name: l.name,
      clubs: l.clubs.map(c => ({ name: c.n, short: c.s, str: c.str, budget: c.b })),
    })),
  }));
}
function findLeague(id) {
  for (const k of LEAGUE_DATA)
    for (const l of k.leagues)
      if (l.id === id) return { countryId: k.id, country: k.country, league: l };
  return null;
}
function lobbyOf(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    started: room.started,
    round: room.round || 1,
    league: room.league,
    leagueName: room.leagueName,
    leagueCountry: room.countryName || null,
    totalRounds: room.rounds ? room.rounds.length : 0,
    settings: room.settings || null,
    players: [...room.players.values()].map(p => ({
      id: p.id, nick: p.nick, club: p.club, clubShort: p.clubShort || null,
      budget: p.budget, formation: p.formation || null, mentality: p.mentality || null,
      matchMode: p.matchMode || null, defLine: p.defLine || null, style: p.style || null,
      ready: p.ready, host: p.id === room.hostId, connected: p.ws.readyState === p.ws.OPEN,
    })),
  };
}
function pushLobby(room) { broadcast(room, { type: "lobby", lobby: lobbyOf(room) }); }

/* nazwiska dla dopełnienia kadr klubów bez pełnych składów w grze */
const FILL_FIRST = ["Kamil","Mateusz","Michał","Piotr","Bartosz","Szymon","Adam","Filip","Damian","Przemysław","Krzysztof","Łukasz","Tomasz","Wojciech","Rafał","Marcin","Jakub","Patryk","Sebastian","Norbert","Igor","Alan","Oskar","Wiktor","Kacper","Antoni","Gabriel","Marcel","Fabian","Emil","Dawid","Miłosz"];
const FILL_LAST = ["Kowalski","Nowak","Wiśniewski","Zieliński","Kamiński","Szymański","Wójcik","Kozłowski","Jankowski","Mazur","Kwiatkowski","Krawczyk","Piotrowski","Grabowski","Pawlak","Michalski","Adamczyk","Dudek","Zając","Wieczorek","Jabłoński","Król","Majewski","Olszewski","Jaworski","Wróbel","Malinowski","Pawłowski","Witkowski","Górski","Sikora","Baran"];

/* ---------- budowa druzyny dla klubu wybranego w lobby ---------- */
let pid = 0;
function buildTeam(clubName, clubShort, strength, formation, mentality) {
  const real = SQUADS[clubName] || [];
  const players = real.map(r => ({
    id: "s" + (++pid), name: r[0], pos: r[1], age: r[2], ovr: r[3], pot: r[4], nat: r[5],
    goals: 0, assists: 0, apps: 0, yc: 0, rc: 0
  }));
  // dopełnienie kadry do grywalnej liczby: 3 BR, 9 OB, 8 PO, 6 NA
  const need = { GK: 3, DEF: 9, MID: 8, FWD: 6 };
  const have = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  players.forEach(p => { if (have[p.pos] != null) have[p.pos]++; });
  Object.keys(need).forEach(pos => {
    for (let i = have[pos]; i < need[pos]; i++) {
      players.push({
        id: "g" + (++pid), name: FILL_FIRST[pid % FILL_FIRST.length] + " " + FILL_LAST[Math.floor(pid / FILL_FIRST.length) % FILL_LAST.length],
        pos, age: 22 + (pid % 9), ovr: Math.max(50, (strength || 70) - 6), pot: Math.max(52, (strength || 70) - 4),
        nat: "", goals: 0, assists: 0, apps: 0, yc: 0, rc: 0
      });
    }
  });
  return { name: clubName, short: clubShort, str: strength, players, formation: formation || "4-3-3", mentality: mentality || "balanced" };
}

/* ---------- terminarz wspolny dla calego pokoju ---------- */
function buildSchedule(room) {
  const list = [...room.players.values()].filter(p => p.club);
  const teams = list.map(p => buildTeam(p.club, p.clubShort, p.str, p.formation, p.mentality));
  const idx = {};
  list.forEach((p, i) => { idx[p.id] = i; });
  const rounds = ENGINE.schedule(teams.length).map(r =>
    r.map(([h, a]) => ({ h, a, hg: null, ag: null, sc: [], cards: [] }))
  );
  room.leagueTable = teams.map(t => ({ team: t, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 }));
  room.teams = teams;
  room.idx = idx;
  room.rounds = rounds;
  room.round = 0;
  return rounds;
}

/* ---------- rozegranie kolejki na serwerze ---------- */
function playRound(room) {
  const row = room.rounds[room.round];
  if (!row) return null;
  const errors = [];
  row.forEach(m => {
    if (m.hg != null) return;
    const H = room.teams[m.h], A = room.teams[m.a];
    if (!H || !A) { errors.push("brak druzyny dla meczu " + m.h + "-" + m.a); return; }
    const res = ENGINE.playMatch(H, A);
    m.hg = res.hg; m.ag = res.ag; m.sc = res.sc;
    // strzelcy i asysty trafiaja do statystyk zawodnikow
    res.sc.forEach(s => {
      const team = s.t === "h" ? H : A;
      const who = (team.players || []).find(p => p.name === s.n);
      if (who) who.goals = (who.goals || 0) + 1;
      if (s.a) {
        const ass = (team.players || []).find(p => p.name === s.a);
        if (ass) ass.assists = (ass.assists || 0) + 1;
      }
    });
    const h = room.leagueTable[m.h], a = room.leagueTable[m.a];
    h.p++; a.p++; h.gf += m.hg; h.ga += m.ag; a.gf += m.ag; a.ga += m.hg;
    if (m.hg > m.ag) { h.w++; a.l++; h.pts += 3; }
    else if (m.hg < m.ag) { a.w++; h.l++; a.pts += 3; }
    else { h.d++; a.d++; h.pts++; a.pts++; }
  });
  const played = room.round;
  room.round++;
  if (errors.length) console.log("[playRound] bledy:", errors.join("; "));
  return { round: played + 1, matches: row.map(m => ({
    home: room.teams[m.h].name, away: room.teams[m.a].name,
    hg: m.hg, ag: m.ag, sc: m.sc
  })) };
}

/* statystyki: krol strzelcow, asyst i klasyfikacja G+A */
function statsOf(room) {
  const all = [];
  (room.teams || []).forEach(t => (t.players || []).forEach(p => all.push({ p, team: t.name })));
  const by = (f) => [...all].sort(f).slice(0, 10).map(x => ({
    name: x.p.name, club: x.team, goals: x.p.goals || 0, assists: x.p.assists || 0
  }));
  return {
    scorers: by((a, b) => (b.p.goals || 0) - (a.p.goals || 0) || (b.p.assists || 0) - (a.p.assists || 0)),
    assists: by((a, b) => (b.p.assists || 0) - (a.p.assists || 0) || (b.p.goals || 0) - (a.p.goals || 0)),
    ga: by((a, b) => ((b.p.goals || 0) + (b.p.assists || 0)) - ((a.p.goals || 0) + (a.p.assists || 0)))
  };
}

/* tabela posortowana */
function tableOf(room) {
  if (!room.leagueTable) return [];
  return room.leagueTable
    .map(r => ({ name: r.team.name, short: r.team.short, p: r.p, w: r.w, d: r.d, l: r.l, gf: r.gf, ga: r.ga, pts: r.pts }))
    .sort((x, y) => y.pts - x.pts || (y.gf - y.ga) - (x.gf - x.ga) || y.gf - x.gf);
}

/* sprawdzenie, czy kolejka może ruszyć: wszyscy mają klub i gotowość */
function tryStart(room) {
  if (room.started) return;
  const all = [...room.players.values()];
  if (all.length < 2) return;
  if (!room.league) return;
  if (all.every(p => p.ai || (p.club && p.ready && p.formation && p.mentality))) {
    room.started = true;
    buildSchedule(room);
    broadcast(room, { type: "start", round: room.round + 1, total: room.rounds.length,
      league: room.leagueName, teams: room.teams.map(t => t.name) });
    pushLobby(room);
  }
}

/* wspólna wysyłka stanu gry do przeglądarki */
function sendState(room, playerId, ws) {
  const myIdx = room.idx ? room.idx[playerId] : -1;
  const myTeam = (room.teams && myIdx >= 0) ? room.teams[myIdx] : null;
  const me = room.players.get(playerId);
  return send(ws, {
    type: "state",
    league: room.leagueName,
    country: room.countryName,
    started: room.started,
    round: room.round,
    total: room.rounds ? room.rounds.length : 0,
    myClub: myTeam ? myTeam.name : (me && me.club) || null,
    myShort: myTeam ? myTeam.short : (me && me.clubShort) || null,
    mySquad: myTeam ? myTeam.players.map(p => ({
      name: p.name, pos: p.pos, age: p.age, ovr: p.ovr, pot: p.pot,
      goals: p.goals || 0, assists: p.assists || 0
    })) : [],
    fixtures: room.rounds ? room.rounds.map((row, r) => ({
      round: r + 1,
      matches: row.map(m => ({
        home: room.teams[m.h].name, away: room.teams[m.a].name,
        hg: m.hg, ag: m.ag, sc: m.sc || []
      }))
    })) : [],
    table: tableOf(room),
    stats: statsOf(room)
  });
}

wss.on("connection", (ws) => {
  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    /* -------- utworzenie pokoju -------- */
    if (msg.type === "create") {
      const code = makeCode();
      const room = { code, hostId: null, started: false, round: 1, players: new Map(),
      league: null, leagueName: null };   // wspolna liga dla calego pokoju
      const id = newId();
      room.hostId = id;
      room.players.set(id, { id, ws, nick: (msg.nick || "Host").slice(0, 20), club: null, clubShort: null, budget: null,
        formation: null, mentality: null, matchMode: null, defLine: null, style: null, ready: false });
      rooms.set(code, room);
      clients.set(ws, { id, code });
      send(ws, { type: "joined", code, you: id, host: true });
      pushLobby(room);
      console.log("Pokój " + code + " utworzony");
      return;
    }

    /* -------- dołączenie -------- */
    if (msg.type === "join") {
      const code = String(msg.code || "").toUpperCase().replace(/\s/g, "");
      const room = rooms.get(code);
      if (!room) return send(ws, { type: "error", message: "Nie ma pokoju o kodzie " + code + "." });
      if (room.started) return send(ws, { type: "error", message: "W tym pokoju gra już trwa." });
      if (room.players.size >= MAX_PLAYERS) return send(ws, { type: "error", message: "Pokój jest pełny – maksymalnie 8 osób." });
      const id = newId();
      room.players.set(id, { id, ws, nick: (msg.nick || "Gracz").slice(0, 20), club: null, clubShort: null, budget: null,
        formation: null, mentality: null, matchMode: null, defLine: null, style: null, ready: false });
      clients.set(ws, { id, code });
      send(ws, { type: "joined", code, you: id, host: false });
      pushLobby(room);
      console.log(msg.nick + " dołączył do " + code);
      return;
    }

    const ctx = clients.get(ws);
    const room = ctx && rooms.get(ctx.code);
    const me = room && room.players.get(ctx.id);
    if (!room || !me) return send(ws, { type: "error", message: "Nie jesteś w żadnym pokoju." });

    /* -------- lista krajów, lig i klubów -------- */
    if (msg.type === "leagues") {
      return send(ws, { type: "leagues", data: leaguesForClient(), meta: META });
    }

    /* -------- host wybiera wspólną ligę dla pokoju -------- */
    if (msg.type === "league") {
      if (me.id !== room.hostId) return send(ws, { type: "error", message: "Ligę wybiera host." });
      if (room.started) return send(ws, { type: "error", message: "Gra już trwa." });
      const found = findLeague(msg.id);
      if (!found) return send(ws, { type: "error", message: "Nie ma takiej ligi." });
      room.league = found.league.id;
      room.leagueName = found.league.name;
      room.countryName = found.country;
      // zmiana ligi czyści kluby graczy – lista klubów jest inna
      for (const p of room.players.values()) { p.club = null; p.clubShort = null; p.ready = false; }
      pushLobby(room);
      return;
    }

    /* -------- wybór klubu z listy wspólnej ligi -------- */
    if (msg.type === "pickClub") {
      if (room.started) return send(ws, { type: "error", message: "Gra już trwa." });
      if (!room.league) return send(ws, { type: "error", message: "Najpierw host wybiera ligę." });
      const lg = findLeague(room.league);
      const club = lg && lg.league.clubs.find(c => c.n === msg.club);
      if (!club) return send(ws, { type: "error", message: "Nie ma takiego klubu w tej lidze." });
      const taken = [...room.players.values()].find(p => p.id !== me.id && p.club === club.n);
      if (taken) return send(ws, { type: "error", message: "Klub " + club.n + " prowadzi już " + taken.nick + "." });
      me.club = club.n;
      me.clubShort = club.s;
      if (msg.budget != null) me.budget = Number(msg.budget); else me.budget = club.b;
      me.ready = false;
      pushLobby(room);
      return;
    }

    /* -------- ustawienia taktyczne gracza -------- */
    if (msg.type === "settings") {
      if (room.started) return send(ws, { type: "error", message: "Gra już trwa." });
      if (msg.formation) me.formation = String(msg.formation).slice(0, 10);
      if (msg.mentality) me.mentality = String(msg.mentality).slice(0, 12);
      if (msg.matchMode) me.matchMode = String(msg.matchMode).slice(0, 8);
      if (msg.defLine) me.defLine = String(msg.defLine).slice(0, 6);
      if (msg.style) me.style = String(msg.style).slice(0, 12);
      me.ready = false;
      pushLobby(room);
      return;
    }

    /* -------- wybór klubu (klub nie może się powtarzać) -------- */
    if (msg.type === "club") {
      if (room.started) return send(ws, { type: "error", message: "Gra już trwa." });
      const club = String(msg.club || "").trim().slice(0, 40);
      if (!club) return send(ws, { type: "error", message: "Podaj nazwę klubu." });
      const taken = [...room.players.values()].find(p => p.id !== me.id && p.club === club);
      if (taken) return send(ws, { type: "error", message: "Klub " + club + " należy już do " + taken.nick + "." });
      me.club = club;
      if (msg.budget != null) me.budget = Number(msg.budget);
      me.ready = false;                       // zmiana klubu zdejmuje gotowość
      pushLobby(room);
      return;
    }

    /* -------- gotowość -------- */
    if (msg.type === "ready") {
      if (!me.club) return send(ws, { type: "error", message: "Najpierw wybierz klub." });
      me.ready = !!msg.value;
      pushLobby(room);
      tryStart(room);
      return;
    }

    /* -------- host zdejmuje gotowość wszystkim / resetuje -------- */
    if (msg.type === "resetReady") {
      if (me.id !== room.hostId) return;
      for (const p of room.players.values()) p.ready = false;
      pushLobby(room);
      return;
    }

    /* -------- GRACZ Z PRZEGLĄDARKI ZGŁASZA GOTOWOŚĆ -------- */
    if (msg.type === "readyRemote") {
      me.ready = true;
      // gdy wszyscy gotowi, host nie musi nic klikać: kolejka rusza sama
      const all = [...room.players.values()].filter(p => !p.spectator);
      if (all.length && all.every(p => p.ai || p.ready)) {
        const waiting = [...room.players.values()].filter(p => !p.ready && !p.ai && !p.spectator);
        if (!waiting.length) {
          const res = playRound(room);
          if (res) {
            for (const p of room.players.values()) p.ready = false;
            broadcast(room, { type: "results", round: res.round, matches: res.matches,
              table: tableOf(room), stats: statsOf(room) });
            sendState(room, me.id, ws);
            pushLobby(room);
          }
        }
      }
      return;
    }

    /* -------- SZYBKI START: host sam, reszta to rywale AI -------- */
    if (msg.type === "quickStart") {
      if (me.id !== room.hostId) return send(ws, { type: "error", message: "Startuje host." });
      if (!room.league) return send(ws, { type: "error", message: "Najpierw wybierz ligę." });
      if (!me.club) return send(ws, { type: "error", message: "Najpierw wybierz swój klub." });
      if (!me.formation) me.formation = "4-3-3";
      if (!me.mentality) me.mentality = "balanced";
      const lg = findLeague(room.league);
      const zajete = [...room.players.values()].map(p => p.club);
      const wolne = lg.league.clubs.filter(c => !zajete.includes(c.n));
      const ile = Math.max(0, Math.min(7, 8 - room.players.size));
      for (let i = 0; i < ile && i < wolne.length; i++) {
        const c = wolne[i];
        const id = newId();
        room.players.set(id, {
          id, ws: { readyState: 3, OPEN: 1, send() {} }, nick: "AI " + c.s,
          club: c.n, clubShort: c.s, budget: c.b,
          formation: "4-3-3", mentality: "balanced", ready: true, ai: true
        });
      }
      me.ready = true;
      room.started = true;
      buildSchedule(room);
      broadcast(room, { type: "start", round: 1, total: room.rounds.length, league: room.leagueName });
      send(ws, { type: "chat", from: "system", text: "Szybki start: w lidze sa rywale AI. Ty uruchamiasz kolejki.", t: Date.now() });
      pushLobby(room);
      return;
    }

    /* -------- HOST ROZGRYWA KOLEJKĘ NA SERWERZE -------- */
    if (msg.type === "startRound") {
      if (me.id !== room.hostId) return send(ws, { type: "error", message: "Kolejkę uruchamia host." });
      if (!room.started) return send(ws, { type: "error", message: "Gra jeszcze nie wystartowała." });
      if (room.round >= room.rounds.length) return send(ws, { type: "error", message: "Sezon rozegrany – zostały tylko play-offy." });
      const waiting = [...room.players.values()].filter(p => !p.ready && !p.ai);
      if (waiting.length) return send(ws, { type: "error", message: "Czekamy na gotowość: " + waiting.map(p => p.nick).join(", ") });
      const res = playRound(room);
      if (!res) return;
      for (const p of room.players.values()) p.ready = false;
      broadcast(room, { type: "results", round: res.round, matches: res.matches,
        table: tableOf(room), stats: statsOf(room) });
      pushLobby(room);
      console.log("Pokój " + room.code + " – kolejka " + res.round + " rozegrana na serwerze");
      return;
    }

    /* -------- GRACZ Z PRZEGLĄDARKI: dołącz do gry bez pokoju -------- */
    if (msg.type === "onlineJoin") {
      // wybierz pierwszy pokój, w którym gra już trwa
      let room = null;
      for (const [code, r] of rooms) { if (r.started && r.teams) { room = r; break; } }
      if (!room) return send(ws, { type: "error", message: "Żaden pokój nie ma rozpoczętej gry. Zacznij w lobby." });
      const id = newId();
      room.players.set(id, { id, ws, nick: "Widz", club: null, ready: true, spectator: true });
      clients.set(ws, { id, code: room.code });
      const res = sendState(room, id, ws);
      console.log("Widz dołączył do gry w pokoju " + room.code);
      return;
    }

    /* -------- STAN GRY DLA PRZEGLĄDARKI (terminarz, tabela, statystyki) -------- */
    if (msg.type === "getState") {
      return sendState(room, me.id, ws);
    }
    /* -------- tabela i wyniki na żądanie -------- */
    if (msg.type === "getTable") {
      return send(ws, { type: "table", table: tableOf(room), stats: statsOf(room), round: room.round,
        total: room.rounds ? room.rounds.length : 0 });
    }

    /* -------- host rozsyła wynik kolejki -------- */
    if (msg.type === "result") {
      if (me.id !== room.hostId) return send(ws, { type: "error", message: "Wynik kolejki wysyła tylko host." });
      broadcast(room, { type: "result", round: room.round, payload: msg.payload });
      room.round++;
      for (const p of room.players.values()) p.ready = false;
      pushLobby(room);
      console.log("Pokój " + room.code + " – kolejka " + (room.round - 1) + " rozegrana");
      return;
    }

    /* -------- czat w pokoju -------- */
    if (msg.type === "chat") {
      const text = String(msg.text || "").slice(0, 200);
      if (text) broadcast(room, { type: "chat", from: me.nick, text, t: Date.now() });
      return;
    }

    /* -------- transfer między graczami -------- */
    if (msg.type === "offer") {
      const to = room.players.get(msg.to);
      if (!to) return send(ws, { type: "error", message: "Nie ma takiego gracza w pokoju." });
      send(to.ws, { type: "offer", from: me.id, fromNick: me.nick, player: msg.player, fee: msg.fee, id: msg.id });
      return;
    }
    if (msg.type === "offerAnswer") {
      const to = room.players.get(msg.to);
      if (!to) return;
      send(to.ws, { type: "offerAnswer", from: me.id, fromNick: me.nick, accepted: !!msg.accepted, player: msg.player, id: msg.id });
      return;
    }

    /* -------- wyjście z pokoju -------- */
    if (msg.type === "leave") { ws.close(); return; }
  });

  ws.on("close", () => {
    const ctx = clients.get(ws);
    clients.delete(ws);
    if (!ctx) return;
    const room = rooms.get(ctx.code);
    if (!room) return;
    room.players.delete(ctx.id);
    if (room.players.size === 0) {
      rooms.delete(room.code);
      console.log("Pokój " + room.code + " zamknięty");
      return;
    }
    if (room.hostId === ctx.id) {
      room.hostId = [...room.players.keys()][0];
      broadcast(room, { type: "chat", from: "system", text: "Host wyszedł – nowym hostem jest " + room.players.get(room.hostId).nick + ".", t: Date.now() });
    }
    if (room.started) {                       // ktoś wypadł w trakcie – zdejmij gotowość
      for (const p of room.players.values()) p.ready = false;
    }
    pushLobby(room);
  });
});

/* ---------- sprzątanie pustych pokoi ---------- */
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.players.size === 0) rooms.delete(code);
  }
}, 60000);

httpServer.listen(PORT, () => {
  console.log("Serwer działa na porcie " + PORT);
  console.log("Otwórz: http://localhost:" + PORT);
});
