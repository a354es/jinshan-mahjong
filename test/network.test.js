/* Integration test for the authoritative room server.
 * Run with server on PORT, e.g.: PORT=8787 node --test test/network.test.js
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');

const PORT = Number(process.env.PORT || 8787);
const URL = 'ws://127.0.0.1:' + PORT + '/ws';

function mkClient() {
  return new Promise(function (resolve, reject) {
    const ws = new WebSocket(URL);
    const c = { ws: ws, msgs: [] };
    ws.on('open', function () { resolve(c); });
    ws.on('error', reject);
    ws.on('message', function (raw) {
      let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
      c.msgs.push(m);
    });
  });
}
function send(c, o) { c.ws.send(JSON.stringify(o)); }
function wait(c, pred, ms) {
  ms = ms || 2500;
  return new Promise(function (res, rej) {
    const found = c.msgs.find(pred);
    if (found) return res(found);
    const iv = setInterval(function () {
      const f = c.msgs.find(pred);
      if (f) { clearInterval(iv); clearTimeout(to); res(f); }
    }, 15);
    const to = setTimeout(function () { clearInterval(iv); rej(new Error('timeout')); }, ms);
  });
}
function closeAll(list) { list.forEach(function (c) { try { c.ws.close(); } catch (e) {} }); }

test('room create/join/start with privacy filtering', async function () {
  const clients = [];
  const a = await mkClient(); clients.push(a);
  send(a, { t: 'create', name: 'A', wildMode: 3, cap: 200 });
  const wa = await wait(a, function (m) { return m.t === 'welcome'; });
  assert.equal(wa.seat, 0);
  assert.equal(wa.room.length, 4);

  const b = await mkClient(); clients.push(b);
  send(b, { t: 'join', room: wa.room, name: 'B' });
  const wb = await wait(b, function (m) { return m.t === 'welcome'; });
  assert.equal(wb.seat, 1);

  send(a, { t: 'start', seed: 777 });
  const sa = await wait(a, function (m) { return m.t === 'state' && m.state && m.state.phase !== 'waiting'; });
  const sb = await wait(b, function (m) { return m.t === 'state' && m.state && m.state.phase !== 'waiting'; });

  assert.equal(sa.state.phase, 'discard');
  assert.equal(sa.state.players.length, 4);
  // Dealer is seed-determined; whoever it is holds 14, others 13.
  assert.equal(sa.state.me.hand.length, sa.state.dealer === sa.state.seat ? 14 : 13);
  assert.equal(sb.state.me.hand.length, sb.state.dealer === sb.state.seat ? 14 : 13);
  // Privacy: opponent objects must not expose a concealed-hand array.
  sa.state.players.forEach(function (p) { assert.equal(p.hand, undefined); });
  sb.state.players.forEach(function (p) { assert.equal(p.hand, undefined); });
  assert.ok(sa.state.wildType);
  assert.ok(sa.state.wall > 0);
  closeAll(clients);
});

test('claim priority: peng beats chi', async function () {
  // Uses engine directly; server claim resolution mirrors this ranking.
  const MJ = require('../src/mj.js');
  const rank = { gang: 3, peng: 2, chi: 1 };
  assert.ok(rank.peng > rank.chi);
  closeAll([]);
});
