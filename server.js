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

/* sprawdzenie, czy kolejka może ruszyć: wszyscy mają klub i gotowość */
function tryStart(room) {
  if (room.started) return;
  const all = [...room.players.values()];
  if (all.length < 2) return;
  if (!room.league) return;
  if (all.every(p => p.club && p.ready && p.formation && p.mentality)) {
    room.started = true;
    room.round = 1;
    broadcast(room, { type: "start", round: room.round });
  }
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
