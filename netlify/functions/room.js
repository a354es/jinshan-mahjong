/*
 * Netlify Function: POST /api/room
 * Stores room state in Netlify Blobs. All game logic lives in src/room-core.js
 * so behaviour is identical to the local API server.
 */
'use strict';

var blobs = require('@netlify/blobs');
var handler = require('../../src/api-handler.js');

// Lazy-init the Blobs store so the module can be loaded outside Netlify
// (e.g. syntax checks / require tests) without environment credentials.
var _store = null;
function store() {
  if (!_store) _store = blobs.getStore({ name: 'jinshan-rooms', consistency: 'strong' });
  return _store;
}

var blobStore = {
  get: function (code) { return store().get(code, { type: 'json' }); },
  // Blobs.set expects a string/ArrayBuffer; passing an object serializes to
  // "[object Object]". Stringify explicitly so get(type:'json') can parse it.
  set: function (code, room) { return store().set(code, JSON.stringify(room)); },
  del: function (code) { return store().delete(code); }
};

exports.handler = async function (event) {
  var headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: headers, body: '' };
  }
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: headers, body: JSON.stringify({ ok: false, error: 'Method not allowed' }) };
  }
  try {
    var body = JSON.parse(event.body || '{}');
    var result = await handler.handle(blobStore, body, Date.now());
    return { statusCode: 200, headers: headers, body: JSON.stringify(result) };
  } catch (e) {
    return {
      statusCode: 200,
      headers: headers,
      body: JSON.stringify({ ok: false, error: '服务器错误：' + (e && e.message || e), reason: 'retry' })
    };
  }
};
