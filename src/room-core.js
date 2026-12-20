/*
 * room-core.js - Stateless, storage-agnostic authoritative room engine.
 *
 * One pure state machine shared by BOTH the Netlify Function (Blobs storage)
 * and the local API server (file storage). No timers, no sockets, no I/O.
 * Claim timeouts are logical deadlines evaluated on every tick(); bots fill
 * empty seats so 1-4 humans can play.
 *
 * The game engine (mj.js) runs HERE. Clients only send actions and receive a
 * filtered view, so no player can see another player's concealed hand.
 */
'use strict';

var MJ = require('./mj.js');

var CLAIM_TIMEOUT_MS = 12000;
var SEEN_TIMEOUT_MS = 20000;
var ROOM_TTL_MS = 6 * 60 * 60 * 1000;

function roomCode() {
  var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var s = '';
  for (var i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function newToken() {
  var a = Math.random().toString(36).slice(2);
  var b = Date.now().toString(36);
  var c = Math.random().toString(36).slice(2);
  return a + b + c;
}

function nowMs() { return Date.now(); }

// ---------- Engine <-> plain state ----------
function gameInstance(room) {
  var g = new MJ.Game({ wildMode: room.config.wildMode, cap: room.config.cap });
  if (room.game) g.state = room.game;
  return g;
}

function persistGame(g, room) {
  // rng is a closure;开局后不再使用，剔除以便 JSON 序列化
  if (g.state && g.state.rng) delete g.state.rng;
  room.game = g.state;
}

function isBotSeat(room, seat) {
  var p = room.players[seat];
  return !p || !p.token;
}

function seatOnline(room, seat, now) {
  var p = room.players[seat];
  return !!(p && p.token && (now - (p.lastSeen || 0)) < SEEN_TIMEOUT_MS);
}

function touch(room, seat, now) {
  if (room.players[seat]) room.players[seat].lastSeen = now;
}

function bump(room) { room.revision = (room.revision || 0) + 1; }

function emitSound(room, name, from) {
  room.seq = (room.seq || 0) + 1;
  room.lastSound = { name: name, from: from, seq: room.seq };
}

// ---------- Bots ----------
function botStep(room, now) {
  // Advance all bot seats until a human turn / claim answer is required or game ends.
  var guard = 0;
  while (guard++ < 60) {
    var st = room.game;
    if (!st || st.phase === 'over') return;

    if (st.phase === 'claim') {
      if (!room.claim) {
        var cg = gameInstance(room);
        cg.afterClaims();
        persistGame(cg, room);
        bump(room);
        continue;
      }
      // Resolve immediately if every candidate is a bot or has answered, or deadline passed.
      var pending = room.claim.candidates.some(function (c) {
        return room.claim.answers[c.seat] === undefined && !isBotSeat(room, c.seat);
      });
      if (!pending || now >= room.claim.expiresAt) {
        resolveClaims(room, now);
        continue;
      }
      return; // waiting on a human claim
    }

    var seat = st.turn;
    if (!isBotSeat(room, seat)) return; // human turn

    var g = gameInstance(room);
    if (st.phase === 'draw') {
      g.drawForTurn();
      persistGame(g, room);
      bump(room);
      continue;
    }
    if (st.phase === 'discard') {
      if (g.canWinCurrent()) {
        g.win({})
        persistGame(g, room);
        bump(room);
        emitSound(room, 'win', seat);
        continue;
      }
      var hand = st.players[seat].hand;
      var tile = null;
      for (var i = 0; i < hand.length; i++) {
        if (hand[i] !== st.wildType) { tile = hand[i]; break; }
      }
      if (!tile) tile = hand[0];
      if (tile) {
        g.discard(tile);
        persistGame(g, room);
        bump(room);
        emitSound(room, 'discard', seat);
        openClaims(room, now);
      }
      continue;
    }
    return;
  }
}

// ---------- Claims ----------
function openClaims(room, now) {
  var g = gameInstance(room);
  var st = g.state;
  if (!st.lastDiscard) return;
  var from = st.lastDiscard.from;
  var candidates = [];
  for (var i = 1; i <= 3; i++) {
    var seat = (from + i) % 4;
    if (isBotSeat(room, seat)) {
      // Bots auto-pass by simply not being added; engine needs no answer from them.
      continue;
    }
    var claim = g.availableClaims(seat);
    if (claim && (claim.peng || claim.gang || claim.chi.length)) {
      candidates.push({ seat: seat, order: i, claim: claim });
    }
  }
  if (!candidates.length) {
    g.afterClaims();
    persistGame(g, room);
    bump(room);
    return;
  }
  room.claim = {
    from: from,
    candidates: candidates,
    answers: {},
    expiresAt: now + CLAIM_TIMEOUT_MS
  };
  bump(room);
}

function resolveClaims(room, now) {
  if (!room.claim) return;
  var claim = room.claim;
  room.claim = null;
  var g = gameInstance(room);
  var answers = claim.answers;
  var best = null;
  var rank = { gang: 3, peng: 2, chi: 1 };
  claim.candidates.forEach(function (c) {
    var ans = answers[c.seat];
    if (!ans || ans.type === 'pass') return;
    var r = rank[ans.type] || 0;
    if (!best || r > best.r || (r === best.r && c.order < best.order)) {
      best = { seat: c.seat, order: c.order, type: ans.type, combo: ans.combo, r: r };
    }
  });
  if (!best) {
    g.afterClaims();
    persistGame(g, room);
    bump(room);
    return;
  }
  if (best.type === 'peng') g.applyPeng(best.seat);
  else if (best.type === 'gang') g.applyGang(best.seat, 'minggang');
  else g.applyChi(best.seat, best.combo);
  persistGame(g, room);
  bump(room);
  emitSound(room, best.type === 'chi' ? 'chi' : (best.type === 'gang' ? 'gang' : 'peng'), best.seat);
}

// Called on every request so logical timeouts and bots advance without a timer.
function tick(room, now) {
  if (room.status !== 'playing' || !room.game) return;
  botStep(room, now);
  if (room.game && room.game.phase === 'over') room.status = 'end';
}

// ---------- Public operations ----------
function createRoom(body, now) {
  var code = roomCode();
  var room = {
    code: code,
    config: {
      wildMode: Number(body.wildMode) === 4 ? 4 : 3,
      cap: Number(body.cap) || 200,
      seed: body.seed ? Number(body.seed) : undefined
    },
    players: [null, null, null, null],
    status: 'lobby',
    game: null,
    claim: null,
    revision: 0,
    seq: 0,
    lastSound: null,
    createdAt: now,
    updatedAt: now
  };
  var token = body.token || newToken();
  room.players[0] = { name: String(body.nick || '房主').slice(0, 12), token: token, lastSeen: now };
  bump(room);
  return { room: room, seat: 0, token: token };
}

function joinRoom(room, body, now) {
  var code = String(body.code || '').toUpperCase();
  var resumeToken = body.resumeToken;
  // Resume by token first.
  if (resumeToken) {
    for (var i = 0; i < 4; i++) {
      if (room.players[i] && room.players[i].token === resumeToken) {
        room.players[i].lastSeen = now;
        if (body.nick) room.players[i].name = String(body.nick).slice(0, 12);
        bump(room);
        return { seat: i, token: resumeToken, resumed: true };
      }
    }
  }
  for (var j = 0; j < 4; j++) {
    var token = body.token || newToken();
    if (!room.players[j]) {
      room.players[j] = { name: String(body.nick || ('玩家' + j)).slice(0, 12), token: token, lastSeen: now };
      bump(room);
      return { seat: j, token: token, resumed: false };
    }
  }
  return null; // full
}

function startGame(room, body, now) {
  if (room.status === 'playing') return { ok: false, msg: '牌局进行中' };
  if (body.seed) room.config.seed = Number(body.seed);
  var g = new MJ.Game({ wildMode: room.config.wildMode, cap: room.config.cap });
  g.start(room.config.seed);
  persistGame(g, room);
  room.claim = null;
  room.status = 'playing';
  room.lastSound = null;
  bump(room);
  emitSound(room, 'shuffle', -1);
  tick(room, now);
  return { ok: true };
}

function act(room, seat, action, now) {
  if (room.status !== 'playing' || !room.game) return { ok: false, msg: '游戏未开始' };
  var st = room.game;
  if (st.phase === 'over') return { ok: false, msg: '本局已结束' };

  if (st.phase === 'claim') {
    if (!room.claim || room.claim.answers[seat] !== undefined) return { ok: false, msg: '当前无需你响应' };
    var cand = room.claim.candidates.find(function (c) { return c.seat === seat; });
    if (!cand) return { ok: false, msg: '当前无需你响应' };
    var ans = action.type;
    if (ans === 'gang' && !cand.claim.gang) ans = 'pass';
    if (ans === 'peng' && !cand.claim.peng) ans = 'pass';
    if (ans === 'chi') {
      if (!cand.claim.chi.length) ans = 'pass';
      else if (!action.combo || !cand.claim.chi.some(function (c) { return c.join() === action.combo.join(); })) ans = 'pass';
    }
    room.claim.answers[seat] = { type: ans, combo: action.combo };
    bump(room);
    var allAnswered = room.claim.candidates.every(function (c) {
      return room.claim.answers[c.seat] !== undefined;
    });
    if (allAnswered) resolveClaims(room, now);
    else tick(room, now);
    return { ok: true };
  }

  if (seat !== st.turn) return { ok: false, msg: '还没轮到你' };
  var g = gameInstance(room);

  if (st.phase === 'draw') {
    if (action.type !== 'draw') return { ok: false, msg: '请先摸牌' };
    g.drawForTurn();
    persistGame(g, room);
    bump(room);
    emitSound(room, 'draw', seat);
    return { ok: true };
  }

  if (st.phase === 'discard') {
    var p = st.players[seat];
    if (action.type === 'win') {
      if (!g.canWinCurrent()) return { ok: false, msg: '牌型还不能胡' };
      g.win({});
      persistGame(g, room);
      bump(room);
      emitSound(room, 'win', seat);
      room.status = 'end';
      return { ok: true };
    }
    if (action.type === 'gang') {
      if (action.gangType !== 'angang') return { ok: false, msg: '只能在自己回合暗杠' };
      var counts = {};
      p.hand.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
      if (counts[action.tile] !== 4 || action.tile === st.wildType) return { ok: false, msg: '不能杠这张牌' };
      g.applyGang(seat, 'angang', action.tile);
      persistGame(g, room);
      bump(room);
      emitSound(room, 'gang', seat);
      return { ok: true };
    }
    if (action.type === 'discard') {
      if (!p.hand.includes(action.tile)) return { ok: false, msg: '手里没有这张牌' };
      if (action.tile === st.wildType) return { ok: false, msg: '百搭不能打出' };
      g.discard(action.tile);
      persistGame(g, room);
      bump(room);
      emitSound(room, 'discard', seat);
      openClaims(room, now);
      tick(room, now);
      return { ok: true };
    }
    return { ok: false, msg: '未知动作' };
  }
  return { ok: false, msg: '当前不能操作' };
}

// ---------- View ----------
function viewFor(room, seat, now) {
  var st = room.game;
  var players = room.players.map(function (p, i) {
    return {
      seat: i,
      name: p ? p.name : '电脑',
      connected: p ? seatOnline(room, i, now) : false,
      isBot: !p || !p.token,
      wind: ['feng_dong', 'feng_nan', 'feng_xi', 'feng_bei'][i]
    };
  });

  var base = {
    room: room.code,
    seat: seat,
    revision: room.revision,
    now: now,
    status: room.status,
    cap: room.config.cap,
    wildMode: room.config.wildMode,
    players: players,
    me: { hand: [], flowers: [] },
    canWin: false,
    canGang: [],
    myClaims: null,
    claimAnswered: false,
    result: null,
    phase: 'waiting',
    turn: -1,
    dealer: -1,
    dealerStreak: 0,
    wall: 0,
    wildType: null,
    indicator: null,
    dice: [0, 0],
    lastDiscard: null,
    log: []
  };

  if (!st) return base;

  var me = st.players[seat];
  var g = gameInstance(room);
  players.forEach(function (p, i) {
    var gp = st.players[i];
    p.wind = gp.wind;
    p.handCount = gp.hand.length;
    p.flowerCount = gp.flowers.length;
    p.flowers = gp.flowers;
    p.melds = gp.melds;
    p.hasDiscarded = gp.hasDiscarded;
    p.isDealer = i === st.dealer;
  });

  base.phase = st.phase;
  base.turn = st.turn;
  base.dealer = st.dealer;
  base.dealerStreak = st.dealerStreak;
  base.wall = st.wall.length;
  base.wildType = st.wildType;
  base.indicator = st.indicator;
  base.dice = st.dice;
  base.lastDiscard = st.lastDiscard;
  base.me = { hand: me.hand.slice(), flowers: me.flowers.slice() };
  base.canWin = st.phase === 'discard' && st.turn === seat && g.canWinCurrent();
  base.canGang = st.phase === 'discard' && st.turn === seat ? (function () {
    var counts = {};
    me.hand.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
    return Object.keys(counts).filter(function (t) { return counts[t] === 4 && t !== st.wildType; });
  })() : [];
  if (st.phase === 'claim' && room.claim) {
    var cand = room.claim.candidates.find(function (c) { return c.seat === seat; });
    if (cand && room.claim.answers[seat] === undefined) base.myClaims = cand.claim;
    base.claimAnswered = room.claim.answers[seat] !== undefined;
  }
  base.result = st.result;
  base.log = st.log.slice(-40);
  return base;
}

function seatOfToken(room, token) {
  if (!token) return -1;
  for (var i = 0; i < 4; i++) {
    if (room.players[i] && room.players[i].token === token) return i;
  }
  return -1;
}

function isExpired(room, now) {
  return !!room.updatedAt && (now - room.updatedAt) > ROOM_TTL_MS;
}

module.exports = {
  roomCode: roomCode,
  newToken: newToken,
  createRoom: createRoom,
  joinRoom: joinRoom,
  startGame: startGame,
  act: act,
  tick: tick,
  viewFor: viewFor,
  seatOfToken: seatOfToken,
  touch: touch,
  bump: bump,
  isExpired: isExpired,
  nowMs: nowMs,
  SEEN_TIMEOUT_MS: SEEN_TIMEOUT_MS
};
