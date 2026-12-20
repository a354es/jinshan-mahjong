/*
 * api-handler.js - Shared request handler for the room API.
 *
 * Used by BOTH netlify/functions/room.js (Blobs) and server/local-api.js (files).
 * `store` must implement: get(code) -> room|null, set(code, room), del(code).
 * Protocol is request/response over POST /api/room, no sockets, revision-based.
 */
'use strict';

var core = require('./room-core.js');

function ok(obj) { return Object.assign({ ok: true }, obj || {}); }
function fail(msg, reason) { return { ok: false, error: msg, reason: reason || 'retry' }; }

async function handle(store, body, now) {
  now = now || core.nowMs();
  var op = body && body.op;
  if (!op) return fail('缺少操作', 'input');

  if (op === 'info') {
    return ok({ service: 'jinshan-mahjong', protocol: 'poll/1', now: now });
  }

  if (op === 'create') {
    var created = core.createRoom(body, now);
    await store.set(created.room.code, created.room);
    return ok({
      room: created.room.code,
      seat: created.seat,
      token: created.token,
      revision: created.room.revision,
      now: now,
      game: core.viewFor(created.room, created.seat, now)
    });
  }

  var code = String(body.code || '').toUpperCase();
  if (!code) return fail('缺少房号', 'input');
  var room = await store.get(code);
  if (!room) return fail('房间不存在或已过期', 'gone');
  if (core.isExpired(room, now)) { await store.del(code); return fail('房间已过期', 'gone'); }

  // Poll must refresh presence even when nothing changed.
  if (op === 'join') {
    var joined = core.joinRoom(room, body, now);
    if (!joined) return fail('房间已满', 'input');
    room.updatedAt = now;
    await store.set(code, room);
    return ok({
      room: code,
      seat: joined.seat,
      token: joined.token,
      resumed: joined.resumed,
      revision: room.revision,
      now: now,
      game: core.viewFor(room, joined.seat, now)
    });
  }

  var token = body.token;
  var seat = core.seatOfToken(room, token);
  if (seat < 0) return fail('座位已失效，请重新加入', 'gone');

  if (op === 'poll') {
    core.touch(room, seat, now);
    core.tick(room, now);
    var changed = room.revision !== Number(body.revision);
    if (changed) {
      room.updatedAt = now;
      await store.set(code, room);
    }
    return ok({
      same: !changed,
      room: code,
      seat: seat,
      revision: room.revision,
      now: now,
      game: changed ? core.viewFor(room, seat, now) : undefined,
      sound: room.lastSound || undefined
    });
  }

  if (op === 'start') {
    if (seat !== 0) return fail('只有房主能开始游戏', 'input');
    var res = core.startGame(room, body, now);
    if (!res.ok) return fail(res.msg, 'input');
    room.updatedAt = now;
    await store.set(code, room);
    return ok({ room: code, revision: room.revision, now: now, game: core.viewFor(room, seat, now) });
  }

  if (op === 'act') {
    var action = body.action || {};
    var r = core.act(room, seat, action, now);
    if (!r.ok) return fail(r.msg, 'input');
    room.updatedAt = now;
    await store.set(code, room);
    return ok({ room: code, revision: room.revision, now: now, game: core.viewFor(room, seat, now) });
  }

  if (op === 'leave') {
    room.players[seat] = null;
    core.bump(room);
    room.updatedAt = now;
    await store.set(code, room);
    return ok({ room: code, left: true });
  }

  return fail('未知操作', 'input');
}

module.exports = { handle: handle };
