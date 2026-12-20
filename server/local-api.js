/*
 * local-api.js - Local API server for offline testing / LAN play.
 * Mirrors the Netlify deployment: static files + POST /api/room with file-based
 * room storage. Same protocol, same room-core rules as production.
 *
 * Run: node server/local-api.js      (PORT env, default 8787)
 */
'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var os = require('os');
var handler = require('../src/api-handler.js');

var PORT = Number(process.env.PORT || 8787);
var ROOT = path.join(__dirname, '..');
var DATA_DIR = path.join(__dirname, '.rooms');
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}

var MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff': 'font/woff'
};

var fileStore = {
  get: function (code) {
    try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, code + '.json'), 'utf8')); }
    catch (e) { return null; }
  },
  set: function (code, room) {
    try { fs.writeFileSync(path.join(DATA_DIR, code + '.json'), JSON.stringify(room)); } catch (e) {}
  },
  del: function (code) {
    try { fs.unlinkSync(path.join(DATA_DIR, code + '.json')); } catch (e) {}
  }
};

function lanUrls() {
  var out = [];
  var ifs = os.networkInterfaces();
  Object.keys(ifs).forEach(function (name) {
    ifs[name].forEach(function (addr) {
      if (addr.family === 'IPv4' && !addr.internal) out.push('http://' + addr.address + ':' + PORT);
    });
  });
  return out;
}

function sendJson(res, obj, status) {
  var body = JSON.stringify(obj);
  res.writeHead(status || 200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  });
  res.end(body);
}

var server = http.createServer(function (req, res) {
  var url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); return res.end(); }

  if (url.pathname === '/api/room' || url.pathname === '/.netlify/functions/room') {
    if (req.method === 'OPTIONS') { sendJson(res, {}); return; }
    if (req.method !== 'POST') { sendJson(res, { ok: false, error: 'Method not allowed' }, 405); return; }
    var chunks = '';
    req.on('data', function (c) { chunks += c; });
    req.on('end', async function () {
      try {
        var body = JSON.parse(chunks || '{}');
        sendJson(res, await handler.handle(fileStore, body, Date.now()));
      } catch (e) {
        sendJson(res, { ok: false, error: '请求错误：' + (e && e.message || e), reason: 'input' });
      }
    });
    return;
  }

  if (url.pathname === '/api/info') {
    return sendJson(res, { port: PORT, lanUrls: lanUrls(), rooms: fs.readdirSync(DATA_DIR).filter(function (f) { return /\.json$/.test(f); }).length });
  }

  var rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  if (rel === '/m') rel = '/m.html';
  var filePath = path.join(ROOT, path.normalize(rel).replace(/^([\/\\])/, ''));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, function (err, data) {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found: ' + rel); }
    var ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
});

server.listen(PORT, '0.0.0.0', function () {
  console.log('Jinshan Mahjong LOCAL API server on port ' + PORT);
  lanUrls().forEach(function (u) { console.log('LAN: ' + u + '/m'); });
});
