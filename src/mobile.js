(function () {
  'use strict';

  var MJ = window.MJ;
  var Sound = window.Sound;
  var $ = function (id) { return document.getElementById(id); };

  var WIND_LABEL = { feng_dong: '东', feng_nan: '南', feng_xi: '西', feng_bei: '北' };
  var FLOWER_LABEL = {
    hua_chun: '春', hua_xia: '夏', hua_qiu: '秋', hua_dong: '冬',
    hua_mei: '梅', hua_lan: '兰', hua_zhu: '竹', hua_ju: '菊'
  };
  var FAN_LABEL = {
    menqing: '门清', no_wild: '无百搭', gangkai: '杠开',
    four_zhong: '4红中', four_fa: '4发财', four_bai: '4白板',
    own_flower: '本门花', own_wind: '本门风', dealer_streak: '连庄'
  };

  // Identity persisted in localStorage so a scan-to-join link resumes the same seat.
  var LS = {
    get: function (k) { try { return localStorage.getItem('mj.' + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('mj.' + k, v); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem('mj.' + k); } catch (e) {} }
  };

  var mySeat = -1;
  var myToken = null;
  var currentRoom = null;
  var state = null;
  var selectedTile = null;
  var lobbyTab = 'create';
  var revision = -1;
  var clockOffset = 0;
  var pollTimer = 0;
  var polling = false;
  var lastSoundSeq = 0;
  var retryCount = 0;
  var requestId = 0;
  var controller = null;
  var inGame = false;

  function sfx(name) { if (Sound && Sound.isEnabled()) Sound.play(name); }
  function toast(text, ms) {
    var el = $('toast');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.add('hidden'); }, ms || 1800);
  }
  function showScreen(id) {
    ['lobby', 'waiting', 'game', 'result'].forEach(function (s) {
      $(s).classList.toggle('hidden', s !== id);
    });
  }

  // ---------- Network: HTTP polling ----------
  function api(obj, opts) {
    opts = opts || {};
    var id = ++requestId;
    if (controller) { try { controller.abort(); } catch (e) {} }
    controller = new XMLHttpRequest();
    var xhr = controller;
    xhr.open('POST', '/api/room', true);
    xhr.setRequestHeader('Content-Type', 'application/json');
    var timer = setTimeout(function () { try { xhr.abort(); } catch (e) {} }, 15000);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      clearTimeout(timer);
      if (id !== requestId) return;
      var data;
      try { data = JSON.parse(xhr.responseText); }
      catch (e) { data = { ok: false, error: '网络错误', reason: 'retry' }; }
      if (data.now) clockOffset = data.now - Date.now();
      if (data.ok) {
        retryCount = 0;
        if (opts.onOk) opts.onOk(data);
      } else {
        if (opts.onError) opts.onError(data);
      }
    };
    xhr.onerror = function () {
      clearTimeout(timer);
      if (id !== requestId) return;
      if (opts.onError) opts.onError({ ok: false, error: '连接失败', reason: 'retry' });
    };
    xhr.send(JSON.stringify(obj));
  }

  function handleGame(data) {
    if (data.game) {
      var wasResult = !$('result').classList.contains('hidden');
      state = data.game;
      if (typeof data.revision === 'number') revision = data.revision;
      if (state.sound && state.sound.seq > lastSoundSeq) lastSoundSeq = state.sound.seq;
      if (state.phase === 'waiting' || state.status === 'lobby') {
        renderWaitSeats();
        return;
      }
      if (state.phase === 'over') {
        if (!wasResult) { showScreen('result'); renderResult(); sfx('win'); }
        renderWaitSeats();
        return;
      }
      if (inGame || !$('game').classList.contains('hidden')) {
        inGame = true;
        showScreen('game');
        renderGame();
      } else {
        // First transition from waiting to playing.
        inGame = true;
        showScreen('game');
        renderGame();
      }
    }
    if (data.sound && data.sound.seq > lastSoundSeq) {
      lastSoundSeq = data.sound.seq;
      if (data.sound.from !== mySeat || data.sound.name === 'shuffle') sfx(data.sound.name);
    }
    renderWaitSeats();
  }

  function handleApiError(data) {
    toast(data.error || '出错了', 2600);
    if (data.reason === 'gone') {
      stopPolling();
      resetSession();
      showScreen('lobby');
    }
  }

  function poll() {
    if (!currentRoom || !myToken || polling || document.hidden) return;
    polling = true;
    api({ op: 'poll', code: currentRoom, token: myToken, revision: revision }, {
      onOk: function (data) {
        polling = false;
        if (!data.same) handleGame(data);
        else if (data.revision !== undefined) revision = data.revision;
      },
      onError: function (data) {
        polling = false;
        retryCount++;
        if (retryCount <= 1) toast(data.error || '重连中');
        if (data.reason === 'gone') handleApiError(data);
      }
    });
  }

  function schedulePoll() {
    clearTimeout(pollTimer);
    if (!currentRoom || !myToken) return;
    var delay = 1200;
    if (state && state.status === 'playing') {
      if (state.phase === 'claim') delay = 700;
      else if (state.phase === 'draw') delay = 900;
      else if (state.phase === 'discard') delay = state.turn === mySeat ? 1500 : 900;
    }
    pollTimer = setTimeout(function () { poll(); schedulePoll(); }, delay);
  }

  function startPolling() {
    stopPolling();
    poll();
    schedulePoll();
  }
  function stopPolling() { clearTimeout(pollTimer); pollTimer = 0; }

  function resetSession() {
    mySeat = -1;
    myToken = null;
    currentRoom = null;
    state = null;
    revision = -1;
    inGame = false;
    LS.del('token'); LS.del('room'); LS.del('seat');
  }

  function nickname() {
    var n = $('nickname').value.trim();
    return n || ('玩家' + Math.floor(Math.random() * 90 + 10));
  }

  function renderInvite() {
    if (!currentRoom) return;
    var base = location.origin + location.pathname;
    var url = base + '?room=' + currentRoom;
    $('joinLink').textContent = url;
    try {
      var qr = qrcode(0, 'L');
      qr.addData(url);
      qr.make();
      $('qrcode').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2 });
    } catch (e) {
      $('qrcode').textContent = '二维码生成失败，请用房间号加入';
    }
  }

  function saveIdentity() { LS.set('name', $('nickname').value.trim()); }
  function restoreIdentity() { var n = LS.get('name'); if (n) $('nickname').value = n; }

  function renderWaitSeats() {
    if (!state || !state.players) return;
    var html = '';
    state.players.forEach(function (p, i) {
      var label = p.connected ? p.name : (p.isBot ? '电脑' : '空位');
      html += '<div class="wait-seat' + (p.connected ? ' filled' : '') + (i === 0 ? ' host' : '') + '">' +
        '<span>' + label + '</span>' +
        '<span>' + WIND_LABEL[p.wind] + '</span></div>';
    });
    $('waitSeats').innerHTML = html;
    var count = state.players.filter(function (p) { return p.connected; }).length;
    $('startBtn').disabled = mySeat !== 0 || count < 2 || state.status === 'playing';
  }

  // ---------- Tile markup ----------
  function tileMarkup(tile, extra) {
    var cls = ['tile'];
    if (extra) cls.push(extra);
    if (state && tile === state.wildType) cls.push('wild');
    var m = /^(wan|tiao|tong)(\d)$/.exec(tile);
    var body;
    if (m) {
      var suitName = { wan: '万', tiao: '条', tong: '筒' }[m[1]];
      body = '<div class="tile-rank">' + m[2] + '</div><div class="tile-suit">' + suitName + '</div>';
      cls.push('suit-' + m[1]);
    } else if (tile === 'zhong' || tile === 'fa' || tile === 'bai') {
      cls.push('honor-' + tile);
      body = '<div class="tile-honor">' + tileLabel(tile) + '</div>';
    } else if (WIND_LABEL[tile]) {
      cls.push('honor-wind');
      body = '<div class="tile-honor">' + WIND_LABEL[tile] + '</div>';
    } else {
      body = '<div class="tile-honor">' + (FLOWER_LABEL[tile] || tileLabel(tile)) + '</div>';
    }
    return '<div class="' + cls.join(' ') + '" data-tile="' + tile + '">' + body + '</div>';
  }
  function miniTile(tile) {
    var cls = 'mini';
    if (state && tile === state.wildType) cls += ' wild';
    return '<span class="' + cls + '">' + tileLabel(tile) + '</span>';
  }
  function tileLabel(tile) {
    if (WIND_LABEL[tile]) return WIND_LABEL[tile];
    if (FLOWER_LABEL[tile]) return FLOWER_LABEL[tile];
    if (tile === 'zhong') return '中';
    if (tile === 'fa') return '发';
    if (tile === 'bai') return '白';
    var m = /^(wan|tiao|tong)(\d)$/.exec(tile);
    if (m) return m[2] + { wan: '万', tiao: '条', tong: '筒' }[m[1]];
    return tile;
  }
  function sortTiles(tiles) {
    return tiles.slice().sort(function (a, b) {
      return MJ.ALL_TILES.indexOf(a) - MJ.ALL_TILES.indexOf(b);
    });
  }

  // ---------- Game render ----------
  function renderGame() {
    var st = state;
    $('tbWall').textContent = st.wall;
    $('tbWild').textContent = tileLabel(st.wildType);
    var turnPlayer = st.players[st.turn];
    $('tbTurn').textContent = (st.turn === mySeat ? '你出牌' : (turnPlayer ? turnPlayer.name : '电脑') + '出牌');

    var oppHtml = '';
    [1, 2, 3].forEach(function (off) {
      var seat = (mySeat + off) % 4;
      var p = st.players[seat];
      var posName = off === 1 ? '下家' : (off === 2 ? '对家' : '上家');
      var meldHtml = p.melds.map(function (m) {
        var t = { chi: '吃', peng: '碰', minggang: '杠', angang: '暗杠' }[m.type] || m.type;
        return '<span class="meld-tag">' + t + '</span>' + m.tiles.map(miniTile).join('');
      }).join('');
      oppHtml += '<div class="opp-card' + (seat === st.turn ? ' active' : '') + '">' +
        '<div class="opp-name">' + p.name + ' · ' + WIND_LABEL[p.wind] +
        (p.isDealer ? ' <span class="dler">庄</span>' : '') +
        (p.isBot ? ' <span class="off">托管</span>' : (p.connected ? '' : ' <span class="off">离线</span>')) + '</div>' +
        '<div class="opp-line">' + posName + ' · 手牌' + p.handCount + ' · 花' + p.flowerCount +
        ' · ' + (p.hasDiscarded ? '已出' : '未出') + '</div>' +
        (meldHtml ? '<div class="opp-melds">' + meldHtml + '</div>' : '') +
        '<div class="backs">' + backRow(p.handCount) + '</div>' +
        '</div>';
    });
    $('oppRow').innerHTML = oppHtml;

    var quadMap = { top: (mySeat + 2) % 4, right: (mySeat + 1) % 4, bottom: mySeat, left: (mySeat + 3) % 4 };
    rebuildRiver();
    Object.keys(quadMap).forEach(function (q) {
      var el = document.querySelector('.quad[data-q="' + q + '"]');
      if (!el) return;
      el.innerHTML = river[quadMap[q]].map(function (t) { return tileMarkup(t); }).join('');
    });

    var me = st.players[mySeat];
    $('meHead').innerHTML = '<div class="me-name">你 · ' + WIND_LABEL[me.wind] +
      (me.isDealer ? ' <span class="dler">庄</span>' : '') +
      ' · 花' + me.flowerCount + ' · ' + (mySeat === st.turn ? '你的回合' : '') + '</div>' +
      (me.flowers.length ? '<div class="me-flowers">' + me.flowers.map(miniTile).join('') + '</div>' : '');
    var myMelds = me.melds.map(function (m) {
      var t = { chi: '吃', peng: '碰', minggang: '杠', angang: '暗杠' }[m.type] || m.type;
      return '<span class="meld-tag">' + t + '</span>' + m.tiles.map(miniTile).join('');
    }).join('');
    $('selfMelds').innerHTML = myMelds;

    var hand = sortTiles(st.me.hand);
    $('hand').innerHTML = hand.map(function (t) {
      return tileMarkup(t, t === selectedTile ? 'selected' : null);
    }).join('');
    Array.prototype.forEach.call($('hand').querySelectorAll('.tile'), function (node) {
      node.onclick = function () {
        selectedTile = node.getAttribute('data-tile');
        sfx('click');
        renderHandSelection();
      };
    });

    var phaseText = { draw: '摸牌', discard: '出牌', claim: '要牌', over: '结束' }[st.phase] || st.phase;
    $('status').innerHTML = (mySeat === st.turn ? '<b>你的回合</b>' : (turnPlayer ? turnPlayer.name : '电脑') + ' 的回合') + ' · ' + phaseText +
      ' · 封顶' + st.cap;

    renderActions();

    var logLines = st.log.slice(-3).map(function (line) {
      return '<div class="' + (/百搭|胡|杠|庄家/.test(line) ? 'hi' : '') + '">' + line + '</div>';
    }).join('');
    $('log').innerHTML = logLines;
  }

  function renderHandSelection() {
    Array.prototype.forEach.call($('hand').querySelectorAll('.tile'), function (node) {
      node.classList.toggle('selected', node.getAttribute('data-tile') === selectedTile);
    });
  }
  function backRow(count) {
    var html = '';
    for (var i = 0; i < count; i++) html += '<div class="tile-back"></div>';
    return html;
  }
  var river = [[], [], [], []];
  function rebuildRiver() {
    river = [[], [], [], []];
    state.log.forEach(function (line) {
      var m = /^玩家(\d)打出 (.+)$/.exec(line);
      if (m) river[Number(m[1])].push(m[2]);
    });
  }

  function renderActions() {
    var st = state;
    var html = '';
    if (st.phase === 'draw' && st.turn === mySeat) {
      html = '<button class="go" data-a="draw">摸 牌</button>';
    } else if (st.phase === 'discard' && st.turn === mySeat) {
      if (st.canWin) html += '<button class="hu" data-a="win">胡 牌</button>';
      st.canGang.forEach(function (t) {
        html += '<button class="gang" data-a="gang" data-tile="' + t + '">暗杠 ' + tileLabel(t) + '</button>';
      });
      html += '<button class="go" data-a="discard">打 出</button>';
    } else if (st.phase === 'claim' && st.myClaims && !st.claimAnswered) {
      if (st.myClaims.gang) html += '<button class="gang" data-a="claimGang">明杠</button>';
      if (st.myClaims.peng) html += '<button data-a="claimPeng">碰</button>';
      st.myClaims.chi.forEach(function (combo, i) {
        html += '<button data-a="claimChi" data-i="' + i + '">吃 ' + combo.map(tileLabel).join('') + '</button>';
      });
      html += '<button data-a="pass">过</button>';
    } else if (st.phase === 'claim') {
      html = '<button data-a="pass" disabled>等待他人...</button>';
    }
    $('actions').innerHTML = html;
    Array.prototype.forEach.call($('actions').querySelectorAll('button'), function (btn) {
      btn.onclick = function () { handleAction(btn.getAttribute('data-a'), btn); };
    });
  }

  function sendAction(action, localSound) {
    if (localSound) sfx(localSound);
    api({ op: 'act', code: currentRoom, token: myToken, action: action, revision: revision }, {
      onOk: function (data) { handleGame(data); poll(); },
      onError: function (data) { handleApiError(data); }
    });
  }

  function handleAction(act, btn) {
    if (act === 'draw') { sendAction({ type: 'draw' }, 'draw'); return; }
    if (act === 'win') { sendAction({ type: 'win' }, 'win'); return; }
    if (act === 'discard') {
      if (!selectedTile) { toast('请先选牌'); return; }
      sendAction({ type: 'discard', tile: selectedTile }, 'discard');
      selectedTile = null;
      return;
    }
    if (act === 'gang') { sendAction({ type: 'gang', gangType: 'angang', tile: btn.getAttribute('data-tile') }, 'gang'); return; }
    if (act === 'claimGang') { sendAction({ type: 'gang' }, 'gang'); return; }
    if (act === 'claimPeng') { sendAction({ type: 'peng' }, 'peng'); return; }
    if (act === 'claimChi') {
      var combo = state.myClaims.chi[Number(btn.getAttribute('data-i'))];
      sendAction({ type: 'chi', combo: combo }, 'chi');
      return;
    }
    if (act === 'pass') { sendAction({ type: 'pass' }); return; }
  }

  function renderResult() {
    var r = state.result;
    if (!r) return;
    if (r.draw) {
      $('resultBanner').textContent = '荒 庄';
      $('resultBody').innerHTML = '<div class="result-grid"><div class="ri full"><div class="k">结果</div><div class="v">牌墙摸完，无人胡牌</div></div></div>';
      return;
    }
    var fanChips = r.fans.map(function (f) { return '<span class="chip">' + (FAN_LABEL[f] || f) + '</span>'; }).join('') || '<span class="chip">无番</span>';
    var notes = [];
    if (r.special) notes.push('0花0百搭特例');
    if (r.tianhu) notes.push('天胡·封顶');
    if (r.dihu) notes.push('地胡·半封顶');
    if (r.fourWild) notes.push('4百搭胡·封顶');
    $('resultBanner').textContent = '玩家' + r.player + (r.player === mySeat ? '（你）' : '') + ' 胡牌';
    $('resultBody').innerHTML =
      '<div class="result-grid">' +
      '<div class="ri"><div class="k">花数</div><div class="v">' + r.flowers + '</div></div>' +
      '<div class="ri score"><div class="k">结果分数</div><div class="v">' + r.score + '</div></div>' +
      '<div class="ri full"><div class="k">番种</div><div class="chips">' + fanChips + '</div></div>' +
      '<div class="ri full"><div class="k">结算</div><div class="v" style="font-size:13px">其他三家各付 ' + r.score + ' 分</div></div>' +
      (notes.length ? '<div class="ri full" style="background:#fff5e0;color:#8a6a1a">' + notes.join(' · ') + '</div>' : '') +
      '</div>';
  }

  // ---------- Events ----------
  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.onclick = function () {
      lobbyTab = tab.getAttribute('data-tab');
      document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t === tab); });
      $('createPane').classList.toggle('hidden', lobbyTab !== 'create');
      $('joinPane').classList.toggle('hidden', lobbyTab !== 'join');
    };
  });

  $('createBtn').onclick = function () {
    if (Sound) { Sound.unlock(); Sound.setEnabled($('soundToggle').checked); sfx('shuffle'); }
    saveIdentity();
    api({ op: 'create', nick: nickname(), wildMode: Number($('wildMode').value), cap: Number($('cap').value) || 200 }, {
      onOk: function (data) {
        mySeat = data.seat; myToken = data.token; currentRoom = data.room;
        revision = data.revision; lastSoundSeq = 0;
        LS.set('token', myToken); LS.set('room', currentRoom); LS.set('seat', String(mySeat));
        showScreen('waiting');
        $('waitRoom').textContent = currentRoom;
        $('tbRoom').textContent = currentRoom;
        renderInvite();
        handleGame(data);
        startPolling();
      },
      onError: handleApiError
    });
  };

  $('joinBtn').onclick = function () {
    if (Sound) { Sound.unlock(); Sound.setEnabled($('soundToggle').checked); }
    var room = $('roomInput').value.trim().toUpperCase();
    if (room.length !== 4) { toast('请输入 4 位房间号'); return; }
    saveIdentity();
    var resumeToken = LS.get('room') === room ? LS.get('token') : null;
    api({ op: 'join', code: room, nick: nickname(), token: newTokenLocal(), resumeToken: resumeToken }, {
      onOk: function (data) {
        mySeat = data.seat; myToken = data.token; currentRoom = data.room;
        revision = data.revision; lastSoundSeq = 0;
        LS.set('token', myToken); LS.set('room', currentRoom); LS.set('seat', String(mySeat));
        showScreen('waiting');
        $('waitRoom').textContent = currentRoom;
        $('tbRoom').textContent = currentRoom;
        renderInvite();
        handleGame(data);
        startPolling();
      },
      onError: handleApiError
    });
  };

  function newTokenLocal() {
    return Math.random().toString(36).slice(2) + Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  $('startBtn').onclick = function () {
    api({ op: 'start', code: currentRoom, token: myToken, seed: $('seed') ? Number($('seed').value) || undefined : undefined, revision: revision }, {
      onOk: function (data) { sfx('shuffle'); handleGame(data); poll(); },
      onError: handleApiError
    });
  };

  $('leaveBtn').onclick = function () {
    if (currentRoom && myToken) api({ op: 'leave', code: currentRoom, token: myToken }, { onOk: function () {}, onError: function () {} });
    stopPolling(); resetSession(); location.reload();
  };
  $('resultLeave').onclick = function () {
    if (currentRoom && myToken) api({ op: 'leave', code: currentRoom, token: myToken }, { onOk: function () {}, onError: function () {} });
    stopPolling(); resetSession(); location.reload();
  };
  $('againBtn').onclick = function () {
    showScreen('waiting');
    state = null; inGame = false;
    if (mySeat === 0) {
      api({ op: 'start', code: currentRoom, token: myToken, revision: revision }, {
        onOk: function (data) { sfx('shuffle'); handleGame(data); poll(); },
        onError: handleApiError
      });
    }
  };
  $('copyLink').onclick = function () {
    var url = $('joinLink').textContent;
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { toast('链接已复制'); });
    else toast('请长按链接复制');
  };
  $('soundToggle').onchange = function () {
    if (Sound) { Sound.setEnabled(this.checked); if (this.checked) sfx('click'); }
  };

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { poll(); schedulePoll(); }
    else clearTimeout(pollTimer);
  });
  window.addEventListener('online', function () { poll(); schedulePoll(); });

  // Auto-join from QR link ?room=XXXX, or resume a stored session.
  (function boot() {
    restoreIdentity();
    var m = /[?&]room=([A-Za-z0-9]{4})/.exec(location.search);
    if (m) {
      $('roomInput').value = m[1].toUpperCase();
      $('createPane').classList.add('hidden');
      $('joinPane').classList.remove('hidden');
      document.querySelectorAll('.tab').forEach(function (t) {
        t.classList.toggle('active', t.getAttribute('data-tab') === 'join');
      });
      lobbyTab = 'join';
    }
    var savedRoom = LS.get('room');
    var savedToken = LS.get('token');
    if (savedRoom && savedToken) {
      api({ op: 'poll', code: savedRoom, token: savedToken, revision: -1 }, {
        onOk: function (data) {
          mySeat = data.seat; myToken = savedToken; currentRoom = savedRoom;
          revision = data.revision; lastSoundSeq = 0;
          showScreen('waiting');
          $('waitRoom').textContent = currentRoom;
          $('tbRoom').textContent = currentRoom;
          renderInvite();
          handleGame(data);
          startPolling();
        },
        onError: function () { LS.del('token'); LS.del('room'); LS.del('seat'); }
      });
    }
  })();
})();
