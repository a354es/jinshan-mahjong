/*
 * api.test.js - Protocol integration tests for the serverless room layer.
 * Uses an in-memory store so tests run identically against the Netlify handler
 * and the local API server (both delegate to src/api-handler.js).
 */
'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var handler = require('../src/api-handler.js');

function memStore() {
  var m = new Map();
  return {
    get: function (k) { return m.get(k) || null; },
    set: function (k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    del: function (k) { m.delete(k); }
  };
}

function call(store, body, now) { return handler.handle(store, body, now); } // returns a Promise

test('create returns room code, seat 0, token and lobby view', async function () {
  var s = memStore();
  var r = await call(s, { op: 'create', nick: '甲', wildMode: 3, cap: 200 });
  assert.equal(r.ok, true);
  assert.match(r.room, /^[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(r.seat, 0);
  assert.ok(r.token);
  assert.equal(r.game.status, 'lobby');
  assert.equal(r.game.players[0].name, '甲');
  assert.equal(r.game.players[0].connected, true);
});

test('join seats players, rejects 5th, resume by token restores seat', async function () {
  var s = memStore();
  var a = await call(s, { op: 'create', nick: 'A' });
  var b = await call(s, { op: 'join', code: a.room, nick: 'B', token: 'tokB' });
  var c = await call(s, { op: 'join', code: a.room, nick: 'C', token: 'tokC' });
  var d = await call(s, { op: 'join', code: a.room, nick: 'D', token: 'tokD' });
  assert.deepEqual([b.seat, c.seat, d.seat], [1, 2, 3]);
  var e = await call(s, { op: 'join', code: a.room, nick: 'E', token: 'tokE' });
  assert.equal(e.ok, false);
  var resumed = await call(s, { op: 'join', code: a.room, nick: 'B2', token: 'rand', resumeToken: 'tokB' });
  assert.equal(resumed.seat, 1);
  assert.equal(resumed.resumed, true);
});

test('start requires host and deals 13/14, privacy hides opponent hands', async function () {
  var s = memStore();
  var a = await call(s, { op: 'create', nick: 'A' });
  await call(s, { op: 'join', code: a.room, nick: 'B', token: 'tokB' });
  var guestStart = await call(s, { op: 'start', code: a.room, token: 'tokB' });
  assert.equal(guestStart.ok, false);
  // seed 1 => dealer is seat 0 (host A), so A holds 14 and phase is discard.
  var st = await call(s, { op: 'start', code: a.room, token: a.token, seed: 1 });
  assert.equal(st.ok, true);
  assert.equal(st.game.status, 'playing');
  assert.equal(st.game.dealer, 0);
  assert.equal(st.game.me.hand.length, 14);
  assert.equal(st.game.players.length, 4);
  for (var i = 0; i < 4; i++) {
    assert.equal(Array.isArray(st.game.players[i].hand), false, 'no opponent hand array leaked');
  }
  var bView = await call(s, { op: 'poll', code: a.room, token: 'tokB', revision: -1 });
  assert.equal(bView.game.me.hand.length, 13);
  assert.equal(Array.isArray(bView.game.players[0].hand), false);
});

test('poll is incremental via revision; same returns no game', async function () {
  var s = memStore();
  var a = await call(s, { op: 'create', nick: 'A' });
  await call(s, { op: 'join', code: a.room, nick: 'B', token: 'tokB' });
  await call(s, { op: 'start', code: a.room, token: a.token });
  var p1 = await call(s, { op: 'poll', code: a.room, token: a.token, revision: -1 });
  assert.equal(p1.same, false);
  var p2 = await call(s, { op: 'poll', code: a.room, token: a.token, revision: p1.revision });
  assert.equal(p2.same, true);
  assert.equal(p2.game, undefined);
});

test('bot seats auto-play so an abandoned seat never stalls the game', async function () {
  var s = memStore();
  var t0 = 1000000;
  var a = await call(s, { op: 'create', nick: 'A' }, t0);
  var b = await call(s, { op: 'join', code: a.room, nick: 'B', token: 'tokB' }, t0);
  var started = await call(s, { op: 'start', code: a.room, token: a.token, seed: 777 }, t0);
  // Dealer was seat 3 (a bot) and had the first turn; botStep must auto-advance
  // through bot seats so the opening turn lands on a human, not a bot.
  assert.equal(started.ok, true);
  assert.notEqual(started.game.turn, 3, 'bot dealer auto-advanced off its turn');
  assert.ok([0, 1].indexOf(started.game.turn) >= 0, 'opening turn is a human seat');
  assert.ok(started.revision > 2, 'bot actions bumped revision during start');
});

test('invalid token gets gone reason; expired room is removed', async function () {
  var s = memStore();
  var a = await call(s, { op: 'create', nick: 'A' }, 1000000);
  var bad = await call(s, { op: 'poll', code: a.room, token: 'wrong' }, 1001000);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'gone');
  var expired = await call(s, { op: 'poll', code: a.room, token: a.token, revision: -1 }, 1000000 + 7 * 3600 * 1000);
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, 'gone');
});

test('act protocol: only the turn player acts; invalid actions rejected', async function () {
  var s = memStore();
  var t = 2000000;
  var a = await call(s, { op: 'create', nick: 'A' }, t);
  var b = await call(s, { op: 'join', code: a.room, nick: 'B', token: 'tokB' }, t);
  // seed 1 => dealer/turn = seat 0 (host A), phase discard with 14 tiles.
  var st = await call(s, { op: 'start', code: a.room, token: a.token, seed: 1 }, t);
  assert.equal(st.game.turn, 0);
  assert.equal(st.game.phase, 'discard');
  var turnToken = a.token;
  var otherToken = b.token;

  // Wrong player cannot act.
  var wrong = await call(s, { op: 'act', code: a.room, token: otherToken, action: { type: 'draw' } }, t);
  assert.equal(wrong.ok, false);
  assert.equal(wrong.error, '还没轮到你');

  // In discard phase a draw action is rejected.
  var badAction = await call(s, { op: 'act', code: a.room, token: turnToken, action: { type: 'draw' } }, t);
  assert.equal(badAction.ok, false);

  // Discard a real tile; game leaves discard phase and revision bumps.
  var tile = st.game.me.hand.find(function (x) { return x !== st.game.wildType; });
  assert.ok(tile, 'has a discardable tile');
  var discarded = await call(s, { op: 'act', code: a.room, token: turnToken, action: { type: 'discard', tile: tile } }, t);
  assert.equal(discarded.ok, true);
  assert.notEqual(discarded.game.phase, 'discard', 'left the discard phase');
  assert.ok(discarded.revision > st.revision);
});
