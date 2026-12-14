"use strict";
// Сервер «Больница 13»: раздаёт игру (public/) и пересылает сообщения между игроками одной комнаты.
const http = require("http"), fs = require("fs"), path = require("path");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, "public");
const MAX_PLAYERS = 4, MAX_ROOMS = 200, MAX_MSG_PER_SEC = 80;
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".ico": "image/x-icon" };

const server = http.createServer((req, res) => {
  let u;
  try { u = decodeURIComponent((req.url || "/").split("?")[0]); } catch (e) { res.writeHead(400); return res.end(); }
  if (u === "/health") { res.writeHead(200); return res.end("ok"); }
  if (u === "/" || u === "") u = "/index.html";
  const f = path.normalize(path.join(PUB, u));
  if (!f.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(d);
  });
});

const wss = new WebSocketServer({ server, maxPayload: 8192 });
const rooms = new Map();
let nextId = 1;
const send = (ws, o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };

wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  let me = null, cnt = 0, tick = Date.now();

  ws.on("message", (raw) => {
    const now = Date.now();
    if (now - tick > 1000) { tick = now; cnt = 0; }
    if (++cnt > MAX_MSG_PER_SEC) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== "object") return;

    if (!me) {
      if (m.t !== "join") return;
      const code = String(m.room || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 12);
      if (!code) return send(ws, { t: "error", msg: "Нужен код комнаты" });
      let r = rooms.get(code);
      if (!r) {
        if (rooms.size >= MAX_ROOMS) return send(ws, { t: "error", msg: "Сервер занят, попробуй позже" });
        r = { code, players: new Map(), host: 0, diff: m.diff === "normal" ? "normal" : "easy" };
        rooms.set(code, r);
      }
      if (r.players.size >= MAX_PLAYERS) return send(ws, { t: "error", msg: "Комната заполнена (максимум 4)" });
      const used = new Set([...r.players.values()].map((p) => p.slot));
      let slot = 0; while (used.has(slot)) slot++;
      me = { id: nextId++, name: String(m.name || "Игрок").slice(0, 16), slot, room: r, ws };
      r.players.set(me.id, me);
      if (!r.host) r.host = me.id;
      send(ws, { t: "welcome", id: me.id, host: r.host === me.id, slot, room: code, diff: r.diff,
        players: [...r.players.values()].filter((p) => p !== me).map((p) => ({ id: p.id, name: p.name, slot: p.slot })) });
      for (const p of r.players.values()) if (p !== me) send(p.ws, { t: "join", id: me.id, name: me.name, slot });
      return;
    }

    const r = me.room;
    if (!["s", "mon", "e", "sync"].includes(m.t)) return;
    if ((m.t === "mon" || m.t === "sync") && r.host !== me.id) return; // монстра и состояние ведёт только хост
    m.from = me.id;
    if (m.to) { const p = r.players.get(m.to); if (p) send(p.ws, m); return; }
    for (const p of r.players.values()) if (p !== me) send(p.ws, m);
  });

  ws.on("close", () => {
    if (!me) return;
    const r = me.room;
    r.players.delete(me.id);
    for (const p of r.players.values()) send(p.ws, { t: "leave", id: me.id });
    if (!r.players.size) { rooms.delete(r.code); return; }
    if (r.host === me.id) {
      r.host = r.players.keys().next().value;
      for (const p of r.players.values()) send(p.ws, { t: "host", id: r.host });
    }
  });
});

setInterval(() => wss.clients.forEach((ws) => { if (!ws.isAlive) return ws.terminate(); ws.isAlive = false; ws.ping(); }), 25000);
server.listen(PORT, () => console.log("Больница 13: http://localhost:" + PORT));
