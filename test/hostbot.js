/* Self-contained host bot for UI screenshots:
 * creates a room, fills 2 other seats with bots, starts the game, stays alive.
 */
'use strict';
const WebSocket = require('ws');
const PORT = Number(process.env.PORT || 8787);
const URL = 'ws://127.0.0.1:' + PORT + '/ws';
let host = null;
let code = null;

function open(name, onWelcome) {
  const ws = new WebSocket(URL);
  ws.on('open', function () { ws.send(JSON.stringify({ t: 'create', name: name, wildMode: 3, cap: 200 })); });
  ws.on('message', function (raw) {
    const m = JSON.parse(raw.toString());
    if (m.t === 'welcome') onWelcome(ws, m);
  });
  return ws;
}

// Host creates the room.
host = open('房主', function (ws, welcome) {
  code = welcome.room;
  console.log('ROOM=' + code);
  // Two bots join; page will be the 4th player.
  ['牌友乙', '牌友丙'].forEach(function (name) {
    const b = new WebSocket(URL);
    b.on('open', function () { b.send(JSON.stringify({ t: 'join', room: code, name: name })); });
    b.on('message', function () {});
  });
  setTimeout(function () {
    ws.send(JSON.stringify({ t: 'start', seed: 20261219 }));
    console.log('STARTED');
  }, 700);
});

setTimeout(function () { process.exit(0); }, Number(process.env.BOT_MS || 120000));
