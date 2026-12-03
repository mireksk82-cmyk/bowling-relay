import http from 'node:http';
import { randomBytes, randomInt } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

const rooms = new Map();
const clients = new Set();
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const send = (ws, data) => {
  if (ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 256_000) ws.send(JSON.stringify(data));
};
const broadcast = (room, data) => room.players.forEach(p => send(p?.ws, data));
const profile = p => ({ name: String(p?.name ?? 'Hráč').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 20) || 'Hráč', avatar: Number.isInteger(p?.avatar) && p.avatar >= 0 && p.avatar < 17 ? p.avatar : 0 });
const roster = room => ({ type: 'room', code: room.code, epoch: room.epoch, players: room.players.map(p => p ? { ...p.profile, connected: p.ws?.readyState === WebSocket.OPEN } : null) });
function disconnect(ws) {
  clients.delete(ws);
  if (!ws.room) return;
  const room = rooms.get(ws.room);
  const p = room?.players[ws.slot];
  if (!p || p.ws !== ws) return;
  p.ws = null; p.expires = Date.now() + 60_000;
  broadcast(room, { type: 'paused', reason: 'Protihráč ztratil spojení. Čekám na návrat.' });
  broadcast(room, roster(room));
}
function receive(ws, data, binary) {
  if (binary) return ws.close(1003, 'Text only');
  const now = Date.now();
  if (now - ws.rateAt > 1000) { ws.rateAt = now; ws.rate = 0; }
  if (++ws.rate > 80) return ws.close(1008, 'Rate limit');
  let m; try { m = JSON.parse(data.toString('utf8')); } catch { return ws.close(1007, 'Invalid JSON'); }
  if (!m || typeof m !== 'object' || Array.isArray(m)) return;
  if (m.type === 'ping') return send(ws, { type: 'pong' });
  if (m.type === 'create' || m.type === 'join' || m.type === 'resume') {
    if (ws.room) return;
    let room, slot;
    if (m.type === 'create') {
      if (rooms.size >= 300) return send(ws, { type: 'error', message: 'Server je právě plný.' });
      let code; do { code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join(''); } while (rooms.has(code));
      room = { code, players: [null, null], epoch: 1, started: false, state: null, votes: new Set(), touched: now };
      rooms.set(code, room); slot = 0;
    } else {
      room = rooms.get(String(m.code ?? '').toUpperCase());
      if (!room) return send(ws, { type: 'error', message: 'Tato místnost neexistuje.' });
      if (m.type === 'resume') {
        slot = room.players.findIndex(p => p?.token === m.token && !p.ws && p.expires > now);
        if (slot < 0) return send(ws, { type: 'error', message: 'Návrat do zápasu už není možný.' });
      } else {
        if (room.players[1] || !room.players[0]?.ws) return send(ws, { type: 'error', message: 'Místnost je obsazená nebo nedostupná.' });
        slot = 1;
      }
    }
    const p = m.type === 'resume' ? room.players[slot] : { profile: profile(m.profile), token: randomBytes(24).toString('hex') };
    p.ws = ws; p.expires = 0; room.players[slot] = p; room.touched = now;
    ws.room = room.code; ws.slot = slot;
    send(ws, { ...roster(room), type: 'welcome', slot, token: p.token });
    broadcast(room, roster(room));
    if (room.players.every(p => p?.ws?.readyState === WebSocket.OPEN)) {
      const resumed = room.started; room.started = true;
      broadcast(room, { type: resumed ? 'resumed' : 'start', epoch: room.epoch });
      if (room.state) send(ws, { type: 'state', epoch: room.epoch, state: room.state });
    }
    return;
  }
  const room = rooms.get(ws.room); if (!room) return;
  room.touched = now;
  if (m.type === 'chat') {
    if (now - (ws.lastChat ?? 0) < 400) return;
    ws.lastChat = now;
    const text = String(m.text ?? '').replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 280);
    if (text) broadcast(room, { type: 'chat', slot: ws.slot, text });
  } else if (m.type === 'state' && ws.slot === 0 && m.epoch === room.epoch && m.state && typeof m.state === 'object') {
    room.state = m.state; send(room.players[1]?.ws, { type: 'state', epoch: room.epoch, state: m.state });
  } else if (['shot', 'preview'].includes(m.type) && ws.slot === 1 && m.epoch === room.epoch && room.players.every(p => p?.ws)) {
    send(room.players[0].ws, { type: m.type, epoch: room.epoch, slot: 1, data: m.data });
  } else if (m.type === 'place_sound' && m.epoch === room.epoch && room.players.every(p => p?.ws)) {
    if (!Number.isInteger(m.choice) || m.choice < 0 || m.choice > 4 || now - (ws.lastPlace ?? 0) < 120) return;
    ws.lastPlace = now;
    send(room.players[1 - ws.slot].ws, { type: 'place_sound', epoch: room.epoch, slot: ws.slot, choice: m.choice });
  } else if (m.type === 'rematch' && room.state?.phase === 'over') {
    room.votes.add(ws.slot); broadcast(room, { type: 'rematch_wait', slot: ws.slot });
    if (room.votes.size === 2 && room.players.every(p => p?.ws)) {
      room.epoch++; room.state = null; room.votes.clear();
      broadcast(room, { type: 'start', epoch: room.epoch });
    }
  } else if (m.type === 'leave') {
    broadcast(room, { type: 'ended', reason: 'Protihráč opustil zápas.' });
    rooms.delete(room.code); room.players.forEach(p => { if (p?.ws) { p.ws.room = null; p.ws.close(1000, 'Match ended'); } });
  }
}
export function createRelay() {
  const server = http.createServer((req, res) => {
    res.writeHead(req.url === '/health' ? 200 : 404, { 'content-type': 'application/json' });
    res.end(req.url === '/health' ? JSON.stringify({ ok: true, protocol: 1 }) : '{}');
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024, perMessageDeflate: false });
  wss.on('connection', ws => {
    if (clients.size >= 600) return ws.close(1013, 'Server busy');
    clients.add(ws); ws.rateAt = Date.now(); ws.rate = 0; ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('message', (data, binary) => receive(ws, data, binary));
    ws.on('error', () => {}); ws.on('close', () => disconnect(ws));
  });
  const interval = setInterval(() => {
    const now = Date.now();
    for (const ws of clients) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } }
    for (const [code, room] of rooms) {
      if (room.players.some(p => p && !p.ws && p.expires < now) || now - room.touched > 2 * 60 * 60 * 1000) {
        broadcast(room, { type: 'ended', reason: 'Zápas vypršel.' });
        room.players.forEach(p => p?.ws?.close(1000, 'Expired')); rooms.delete(code);
      }
    }
  }, 20_000); interval.unref();
  server.on('close', () => clearInterval(interval));
  return { server, wss, close: () => { for (const ws of clients) ws.terminate(); wss.close(); server.close(); clearInterval(interval); } };
}
if (process.argv[1]?.endsWith('server.mjs')) {
  const relay = createRelay(); const port = Number(process.env.PORT ?? 8765);
  relay.server.listen(port, '0.0.0.0', () => console.log(`BOWLING_RELAY_READY ${port}`));
  process.on('SIGTERM', () => relay.close());
}


