/*
 * server.js - Authoritative room server for Jinshan Mahjong (mobile).
 *
 * The game engine (src/mj.js) runs HERE. Clients only send actions and receive
 * a filtered view, so no player can see another player's concealed hand.
 *
 * Run:  node server/server.js
 * Env:  PORT (default 8787), PUBLIC_URL (optional, e.g. https://mj.example.com)
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const MJ = require('../src/mj.js');

const PORT = Number(process.env.PORT || 8787);
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const ROOT = path.join(__dirname, '..');
const CLAIM_TIMEOUT_MS = 12000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

function lanUrls() {
  const out = [];
  const ifs = os.networkInterfaces();
  Object.keys(ifs).forEach(function (name) {
    ifs[name].forEach(function (addr) {
      if (addr.family === 'IPv4' && !addr.internal) out.push('http://' + addr.address + ':' + PORT);
    });
  });
  return out;
}

function roomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function token() {
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
}

// ---------------- Room ----------------
class Room {
  constructor(code, config) {
    this.code = code;
    this.config = Object.assign({ wildMode: 3, cap: 200, seed: undefined }, config || {});
    this.players = [null, null, null, null]; // {ws, name, token, connected}
    this.game = null;
    this.claim = null;
    this.claimTimer = null;
  }

  seatOf(ws) {
    for (let i = 0; i < 4; i++) if (this.players[i] && this.players[i].ws === ws) return i;
    return -1;
  }

  addPlayer(ws, name, resumeToken) {
    // Resume by token first.
    if (resumeToken) {
      for (let i = 0; i < 4; i++) {
        if (this.players[i] && this.players[i].token === resumeToken) {
          this.players[i].ws = ws;
          this.players[i].connected = true;
          this.players[i].name = name || this.players[i].name;
          return { seat: i, resumed: true };
        }
      }
    }
    for (let i = 0; i < 4; i++) {
      if (!this.players[i]) {
        this.players[i] = { ws: ws, name: name || ('玩家' + i), token: token(), connected: true };
        return { seat: i, resumed: false };
      }
    }
    return null;
  }

  removePlayer(ws) {
    const seat = this.seatOf(ws);
    if (seat >= 0 && this.players[seat]) this.players[seat].connected = false;
    return seat;
  }

  occupied() { return this.players.filter(Boolean).length; }

  start() {
    this.claim = null;
    this.game = new MJ.Game({ wildMode: this.config.wildMode, cap: this.config.cap });
    this.game.start(this.config.seed);
  }

  // Authoritative state machine: process one action from one seat.
  act(seat, action) {
    const g = this.game;
    if (!g) return { ok: false, msg: '游戏未开始' };
    const st = g.state;
    if (st.phase === 'over') return { ok: false, msg: '本局已结束' };

    // Claim phase: collect answers from eligible seats.
    if (st.phase === 'claim') {
      if (!this.claim || this.claim.answers[seat] !== undefined) return { ok: false, msg: '当前无需你响应' };
      const cand = this.claim.candidates.find(function (c) { return c.seat === seat; });
      if (!cand) return { ok: false, msg: '当前无需你响应' };
      let ans = action.type;
      if (ans === 'gang' && !cand.claim.gang) ans = 'pass';
      if (ans === 'peng' && !cand.claim.peng) ans = 'pass';
      if (ans === 'chi') {
        if (!cand.claim.chi.length) ans = 'pass';
        else if (!action.combo || !cand.claim.chi.some(function (c) { return c.join() === action.combo.join(); })) ans = 'pass';
      }
      this.claim.answers[seat] = { type: ans, combo: action.combo };
      if (Object.keys(this.claim.answers).length >= this.claim.candidates.length) this.resolveClaims();
      return { ok: true };
    }

    // Normal turn: only the player whose turn it is may act.
    if (seat !== st.turn) return { ok: false, msg: '还没轮到你' };

    if (st.phase === 'draw') {
      if (action.type !== 'draw') return { ok: false, msg: '请先摸牌' };
      g.drawForTurn();
      return { ok: true, sound: 'draw' };
    }

    if (st.phase === 'discard') {
      const p = st.players[seat];
      if (action.type === 'win') {
        if (!g.canWinCurrent()) return { ok: false, msg: '牌型还不能胡' };
        g.win({});
        return { ok: true, sound: 'win' };
      }
      if (action.type === 'gang') {
        if (action.gangType !== 'angang') return { ok: false, msg: '只能在自己回合暗杠' };
        const counts = {};
        p.hand.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
        if (counts[action.tile] !== 4 || action.tile === st.wildType) return { ok: false, msg: '不能杠这张牌' };
        g.applyGang(seat, 'angang', action.tile);
        return { ok: true, sound: 'gang' };
      }
      if (action.type === 'discard') {
        if (!p.hand.includes(action.tile)) return { ok: false, msg: '手里没有这张牌' };
        if (action.tile === st.wildType) return { ok: false, msg: '百搭不能打出' };
        g.discard(action.tile);
        this.openClaims();
        return { ok: true, sound: 'discard' };
      }
      return { ok: false, msg: '未知动作' };
    }

    return { ok: false, msg: '当前不能操作' };
  }

  openClaims() {
    const g = this.game;
    const st = g.state;
    const from = st.lastDiscard.from;
    const candidates = [];
    for (let i = 1; i <= 3; i++) {
      const seat = (from + i) % 4;
      const player = this.players[seat];
      if (!player || !player.connected) continue;
      const claim = g.availableClaims(seat);
      if (claim && (claim.peng || claim.gang || claim.chi.length)) {
        candidates.push({ seat: seat, order: i, claim: claim });
      }
    }
    if (!candidates.length) {
      g.afterClaims();
      return;
    }
    this.claim = { from: from, candidates: candidates, answers: {} };
    clearTimeout(this.claimTimer);
    const self = this;
    this.claimTimer = setTimeout(function () { self.resolveClaims(); }, CLAIM_TIMEOUT_MS);
  }

  resolveClaims() {
    if (!this.claim) return;
    clearTimeout(this.claimTimer);
    const claim = this.claim;
    this.claim = null;
    const g = this.game;
    const answers = claim.answers;

    let best = null;
    const rank = { gang: 3, peng: 2, chi: 1 };
    claim.candidates.forEach(function (c) {
      const ans = answers[c.seat];
      if (!ans || ans.type === 'pass') return;
      const r = rank[ans.type] || 0;
      if (!best || r > best.r || (r === best.r && c.order < best.order)) {
        best = { seat: c.seat, order: c.order, type: ans.type, combo: ans.combo, r: r };
      }
    });

    if (!best) {
      g.afterClaims();
      return;
    }
    if (best.type === 'peng') g.applyPeng(best.seat);
    else if (best.type === 'gang') g.applyGang(best.seat, 'minggang');
    else g.applyChi(best.seat, best.combo);
  }

  viewFor(seat) {
    const g = this.game;
    if (!g) {
      return {
        room: this.code,
        seat: seat,
        phase: 'waiting',
        turn: -1,
        dealer: -1,
        wall: 0,
        wildType: null,
        indicator: null,
        dice: [0, 0],
        cap: this.config.cap,
        wildMode: this.config.wildMode,
        lastDiscard: null,
        players: this.players.map(function (p, i) {
          return {
            seat: i,
            name: p ? p.name : '空位',
            connected: !!(p && p.connected),
            wind: ['feng_dong', 'feng_nan', 'feng_xi', 'feng_bei'][i]
          };
        }),
        me: { hand: [], flowers: [] },
        canWin: false,
        canGang: [],
        myClaims: null,
        claimAnswered: false,
        result: null,
        log: []
      };
    }
    const st = g.state;
    const me = st.players[seat];
    const players = st.players.map(function (p, i) {
      return {
        seat: i,
        name: this.players[i] ? this.players[i].name : '空位',
        connected: !!(this.players[i] && this.players[i].connected),
        wind: p.wind,
        handCount: p.hand.length,
        flowerCount: p.flowers.length,
        flowers: p.flowers,
        melds: p.melds,
        hasDiscarded: p.hasDiscarded,
        isDealer: i === st.dealer
      };
    }, this);

    let myClaims = null;
    if (st.phase === 'claim' && this.claim) {
      const cand = this.claim.candidates.find(function (c) { return c.seat === seat; });
      if (cand && this.claim.answers[seat] === undefined) myClaims = cand.claim;
    }

    return {
      room: this.code,
      seat: seat,
      phase: st.phase,
      turn: st.turn,
      dealer: st.dealer,
      dealerStreak: st.dealerStreak,
      wall: st.wall.length,
      wildType: st.wildType,
      indicator: st.indicator,
      dice: st.dice,
      cap: this.config.cap,
      wildMode: this.config.wildMode,
      lastDiscard: st.lastDiscard,
      players: players,
      me: { hand: me.hand.slice(), flowers: me.flowers.slice() },
      canWin: st.phase === 'discard' && st.turn === seat && g.canWinCurrent(),
      canGang: st.phase === 'discard' && st.turn === seat ? (function () {
        const counts = {};
        me.hand.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
        return Object.keys(counts).filter(function (t) { return counts[t] === 4 && t !== st.wildType; });
      })() : [],
      myClaims: myClaims,
      claimAnswered: !!(this.claim && this.claim.answers[seat] !== undefined),
      result: st.result,
      log: st.log.slice(-40)
    };
  }

  broadcast() {
    const self = this;
    this.players.forEach(function (p, i) {
      if (!p || !p.connected || !p.ws) return;
      self.send(p.ws, { t: 'state', state: self.viewFor(i) });
    });
  }

  send(ws, obj) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
  }

  systemLog(text) {
    if (this.game) this.game.log(text);
  }
}

// ---------------- Rooms registry ----------------
const rooms = new Map();

function getRoom(code) {
  return rooms.get(String(code || '').toUpperCase());
}

// ---------------- HTTP static server ----------------
const server = http.createServer(function (req, res) {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); return res.end(); }

  if (url.pathname === '/api/info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      port: PORT,
      publicUrl: PUBLIC_URL || null,
      lanUrls: lanUrls(),
      rooms: rooms.size
    }));
  }

  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/m') rel = '/m.html';
  const filePath = path.join(ROOT, path.normalize(rel).replace(/^([\\/])/, ''));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }

  fs.readFile(filePath, function (err, data) {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found: ' + rel); }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---------------- WebSocket ----------------
const wss = new WebSocketServer({ server: server, path: '/ws' });

wss.on('connection', function (ws) {
  let room = null;
  let seat = -1;

  ws.on('message', function (raw) {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (e) { return; }

    if (msg.t === 'create') {
      if (room) return;
      const code = roomCode();
      room = new Room(code, { wildMode: Number(msg.wildMode) === 4 ? 4 : 3, cap: Number(msg.cap) || 200 });
      rooms.set(code, room);
      const joined = room.addPlayer(ws, msg.name, msg.resumeToken);
      seat = joined.seat;
      ws.send(JSON.stringify({ t: 'welcome', room: code, seat: seat, token: room.players[seat].token }));
      room.broadcast();
      return;
    }

    if (msg.t === 'join') {
      if (room) return;
      room = getRoom(msg.room);
      if (!room) { ws.send(JSON.stringify({ t: 'error', msg: '房间不存在' })); return; }
      if (room.occupied() >= 4 && !msg.resumeToken) { ws.send(JSON.stringify({ t: 'error', msg: '房间已满' })); return; }
      const joined = room.addPlayer(ws, msg.name, msg.resumeToken);
      if (!joined) { ws.send(JSON.stringify({ t: 'error', msg: '房间已满' })); return; }
      seat = joined.seat;
      ws.send(JSON.stringify({ t: 'welcome', room: codeOf(room), seat: seat, token: room.players[seat].token, resumed: joined.resumed }));
      room.broadcast();
      return;
    }

    if (!room || seat < 0) {
      ws.send(JSON.stringify({ t: 'error', msg: '请先创建或加入房间' }));
      return;
    }

    if (msg.t === 'start') {
      if (seat !== 0) { ws.send(JSON.stringify({ t: 'error', msg: '只有房主能开始游戏' })); return; }
      if (room.occupied() < 2) { ws.send(JSON.stringify({ t: 'error', msg: '至少需要两名玩家' })); return; }
      room.config.seed = msg.seed ? Number(msg.seed) : undefined;
      room.start();
      room.systemLog('房间 ' + room.code + ' 开局；庄家：玩家' + room.game.state.dealer);
      room.broadcast();
      return;
    }

    if (msg.t === 'act') {
      const result = room.act(seat, msg.action || {});
      if (!result.ok) { ws.send(JSON.stringify({ t: 'error', msg: result.msg })); return; }
      if (result.sound) room.broadcastSound(result.sound, seat);
      room.broadcast();
      return;
    }

    if (msg.t === 'chat') {
      room.players.forEach(function (p) {
        if (p && p.connected) room.send(p.ws, { t: 'chat', from: seat, text: String(msg.text || '').slice(0, 80) });
      });
    }
  });

  ws.on('close', function () {
    if (room) {
      room.removePlayer(ws);
      room.broadcast();
    }
  });
});

function codeOf(room) { return room.code; }

Room.prototype.broadcastSound = function (name, seat) {
  this.players.forEach(function (p, i) {
    if (p && p.connected) p.ws && p.ws.readyState === 1 &&
      p.ws.send(JSON.stringify({ t: 'sound', sound: name, from: seat }));
  });
};

server.listen(PORT, '0.0.0.0', function () {
  console.log('Jinshan Mahjong server listening on port ' + PORT);
  if (PUBLIC_URL) console.log('Public URL: ' + PUBLIC_URL);
  lanUrls().forEach(function (u) { console.log('LAN: ' + u + '/m'); });
});
