(function () {
  'use strict';

  var MJ = window.MJ;
  var Sound = window.Sound;
  var $ = function (id) { return document.getElementById(id); };

  var WIND_LABEL = {
    feng_dong: '东', feng_nan: '南', feng_xi: '西', feng_bei: '北'
  };
  var FLOWER_LABEL = {
    hua_chun: '春', hua_xia: '夏', hua_qiu: '秋', hua_dong: '冬',
    hua_mei: '梅', hua_lan: '兰', hua_zhu: '竹', hua_ju: '菊'
  };
  var FAN_LABEL = {
    menqing: '门清',
    no_wild: '无百搭',
    gangkai: '杠开',
    four_zhong: '4红中',
    four_fa: '4发财',
    four_bai: '4白板',
    own_flower: '本门花',
    own_wind: '本门风',
    dealer_streak: '连庄'
  };

  var game = null;
  var selectedTile = null;
  var uiMode = 'discard';
  var uiData = {};
  var resolveAction = null;
  var needHandoff = true;
  var river = [[], [], [], []]; // collected discards per seat, rebuilt from log

  function sfx(name) { if (Sound) Sound.play(name); }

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

  // Rich tile markup for the "upright tile" look.
  function tileMarkup(tile, extraClass) {
    var cls = ['tile'];
    if (extraClass) cls.push(extraClass);
    if (game && tile === game.state.wildType) cls.push('wild');

    var m = /^(wan|tiao|tong)(\d)$/.exec(tile);
    var body;
    if (m) {
      var suitName = { wan: '万', tiao: '条', tong: '筒' }[m[1]];
      body = '<div class="tile-rank">' + m[2] + '</div>' +
        '<div class="tile-suit">' + suitName + '</div>';
      cls.push('suit-' + m[1]);
    } else if (tile === 'zhong' || tile === 'fa' || tile === 'bai') {
      cls.push('honor-' + tile);
      body = '<div class="tile-honor">' + tileLabel(tile) + '</div>';
    } else if (WIND_LABEL[tile]) {
      cls.push('honor-wind');
      body = '<div class="tile-honor">' + WIND_LABEL[tile] + '</div>';
    } else {
      cls.push('flower-t');
      body = '<div class="tile-honor">' + (FLOWER_LABEL[tile] || tileLabel(tile)) + '</div>';
    }
    return '<div class="' + cls.join(' ') + '" data-tile="' + tile + '">' + body + '</div>';
  }

  function miniTile(tile) {
    var cls = 'mini-tile';
    if (game && tile === game.state.wildType) cls += ' wild';
    if (FLOWER_LABEL[tile] || tile === 'zhong' || tile === 'fa' || tile === 'bai') cls += ' flower-t';
    return '<span class="' + cls + '">' + tileLabel(tile) + '</span>';
  }

  function backRow(count) {
    var html = '';
    for (var i = 0; i < count; i++) html += '<div class="tile-back"></div>';
    return html;
  }

  function sortTiles(tiles) {
    return tiles.slice().sort(function (a, b) {
      return MJ.ALL_TILES.indexOf(a) - MJ.ALL_TILES.indexOf(b);
    });
  }

  function handoff(seat, action) {
    return new Promise(function (resolve) {
      var p = game.state.players[seat];
      $('overlaySeat').textContent = WIND_LABEL[p.wind];
      $('overlayTitle').textContent = '交接设备';
      $('overlayText').innerHTML = '请把设备交给玩家 <b>' + seat + '</b>（' +
        WIND_LABEL[p.wind] + '门' + (seat === game.state.dealer ? ' · 庄家' : '') +
        '），由该玩家执行：<b>' + action + '</b>';
      $('overlay').classList.remove('hidden');
      $('overlayBtn').onclick = function () {
        sfx('click');
        $('overlay').classList.add('hidden');
        resolve();
      };
    });
  }

  function waitAction() {
    return new Promise(function (resolve) { resolveAction = resolve; });
  }

  function emitAction(action) {
    if (!resolveAction) return;
    var resolve = resolveAction;
    resolveAction = null;
    resolve(action);
  }

  // Rebuild per-seat discard river from engine log lines.
  function rebuildRiver() {
    river = [[], [], [], []];
    game.state.log.forEach(function (line) {
      var m = /^玩家(\d)打出 (.+)$/.exec(line);
      if (m) river[Number(m[1])].push(m[2]);
    });
  }

  function renderSeats(viewSeat, activeSeat) {
    var st = game.state;
    var positions = {
      bottom: viewSeat,
      right: (viewSeat + 1) % 4,
      top: (viewSeat + 2) % 4,
      left: (viewSeat + 3) % 4
    };
    var elIds = { bottom: 'seatBottom', right: 'seatRight', top: 'seatTop', left: 'seatLeft' };

    Object.keys(positions).forEach(function (pos) {
      var seat = positions[pos];
      var p = st.players[seat];
      var isDealer = seat === st.dealer;
      var isActive = seat === activeSeat;

      var meldHtml = p.melds.map(function (m) {
        var typeName = { chi: '吃', peng: '碰', minggang: '明杠', angang: '暗杠' }[m.type] || m.type;
        return '<span class="meld-tag">' + typeName + '</span>' +
          m.tiles.map(miniTile).join('');
      }).join(' ');

      var flowerHtml = p.flowers.map(miniTile).join('');
      var turnDot = isActive ? '<span class="turn-dot">●</span>' : '';
      var dealerBadge = isDealer ? '<span class="dealer">庄</span>' : '';

      var html = '<div class="seat-card">' +
        '<div class="seat-name">' + turnDot + '玩家' + seat + ' · ' + WIND_LABEL[p.wind] +
        dealerBadge + '</div>' +
        '<div class="seat-line">手牌 ' + p.hand.length + ' 张 · 花 ' + p.flowers.length +
        ' · ' + (p.hasDiscarded ? '已出牌' : '未出牌') + '</div>' +
        (meldHtml ? '<div class="seat-melds">' + meldHtml + '</div>' : '') +
        (flowerHtml ? '<div class="seat-flowers">花：' + flowerHtml + '</div>' : '') +
        '<div class="back-row">' + backRow(p.hand.length) + '</div>' +
        '</div>';

      $(elIds[pos]).innerHTML = html;
      $(elIds[pos]).classList.toggle('active', isActive);
    });
  }

  function renderBoardInfo() {
    var st = game.state;
    $('boardInfo').innerHTML =
      '<div class="board-chip">牌墙<b>' + st.wall.length + '</b></div>' +
      '<div class="board-chip wild">百搭<b>' + tileLabel(st.wildType) + '</b></div>' +
      '<div class="board-chip">指示<b>' + tileLabel(st.indicator) + '</b></div>' +
      '<div class="board-chip">骰子<b>' + st.dice[0] + '+' + st.dice[1] + '</b></div>' +
      '<div class="board-chip">封顶<b>' + game.config.cap + '</b></div>';
  }

  function renderRiver(viewSeat) {
    rebuildRiver();
    var quads = { top: 2, right: 1, bottom: 0, left: 3 };
    Object.keys(quads).forEach(function (quad) {
      var seat = (viewSeat + quads[quad]) % 4;
      var el = document.querySelector('.river-quad[data-quad="' + quad + '"]');
      el.innerHTML = river[seat].map(function (t) { return tileMarkup(t); }).join('');
    });
  }

  function renderHand(seat) {
    var hand = sortTiles(game.state.players[seat].hand);
    $('handTitle').textContent = '玩家 ' + seat + ' 的手牌';
    var html = hand.map(function (tile) {
      var cls = tile === selectedTile ? 'selected' : null;
      return tileMarkup(tile, cls);
    }).join('');
    $('hand').innerHTML = html || '<span style="color:#8fb7a3">无手牌</span>';

    Array.prototype.forEach.call($('hand').querySelectorAll('.tile'), function (node) {
      node.onclick = function () {
        selectedTile = node.getAttribute('data-tile');
        sfx('click');
        render();
      };
    });
  }

  function renderActions() {
    var html = '';
    var buttons = [];

    if (uiMode === 'draw') {
      html = '<button id="drawBtn" class="primary-mini">摸 牌</button>';
    } else if (uiMode === 'discard') {
      if (game.canWinCurrent()) {
        buttons.push('<button id="winBtn" class="hu-btn">胡 牌</button>');
      }
      var counts = {};
      game.currentPlayer().hand.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
      Object.keys(counts).forEach(function (t) {
        if (counts[t] === 4 && t !== game.state.wildType) {
          buttons.push('<button class="gang-btn" data-gang="' + t + '">暗杠 ' + tileLabel(t) + '</button>');
        }
      });
      buttons.push('<button id="discardBtn" class="primary-mini">打 出</button>');
      html = buttons.join('');
    } else if (uiMode === 'claim') {
      var claims = uiData.claims;
      if (claims.gang) html += '<button class="gang-btn" id="claimGang">明杠</button>';
      if (claims.peng) html += '<button id="claimPeng">碰</button>';
      claims.chi.forEach(function (combo, i) {
        html += '<button data-chi="' + i + '">吃 ' + combo.map(tileLabel).join('') + '</button>';
      });
      html += '<button id="claimPass">过</button>';
    }

    $('actions').innerHTML = html;
    var bind = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };
    bind('drawBtn', function () { sfx('draw'); emitAction({ type: 'draw' }); });
    bind('winBtn', function () { emitAction({ type: 'win' }); });
    bind('discardBtn', function () {
      if (!selectedTile) { alert('请先选择一张牌'); return; }
      emitAction({ type: 'discard', tile: selectedTile });
    });
    bind('claimGang', function () { emitAction({ type: 'gang', gangType: 'minggang' }); });
    bind('claimPeng', function () { emitAction({ type: 'peng' }); });
    bind('claimPass', function () { emitAction({ type: 'pass' }); });

    Array.prototype.forEach.call($('actions').querySelectorAll('[data-gang]'), function (btn) {
      btn.onclick = function () {
        emitAction({ type: 'gang', gangType: 'angang', tile: btn.getAttribute('data-gang') });
      };
    });
    Array.prototype.forEach.call($('actions').querySelectorAll('[data-chi]'), function (btn) {
      btn.onclick = function () {
        var combo = uiData.claims.chi[Number(btn.getAttribute('data-chi'))];
        emitAction({ type: 'chi', combo: combo });
      };
    });
  }

  function render() {
    if (!game) return;
    var st = game.state;
    var viewSeat = uiMode === 'claim' ? uiData.seat : st.turn;
    var activeSeat = st.phase === 'over' ? st.turn : viewSeat;

    var phaseText = { draw: '待摸牌', discard: '出牌中', claim: '要牌中', over: '本局结束' }[st.phase] || st.phase;
    $('status').innerHTML = st.phase === 'over'
      ? '本局结束'
      : '当前 <b>玩家 ' + st.turn + '（' + WIND_LABEL[st.players[st.turn].wind] + '门' +
        (st.turn === st.dealer ? ' · 庄' : '') + '）</b> · ' + phaseText;

    renderBoardInfo();
    renderSeats(viewSeat, activeSeat);
    renderRiver(viewSeat);
    renderHand(activeSeat);
    renderActions();

    $('log').innerHTML = st.log.slice(-40).map(function (line) {
      var hi = /百搭|胡|杠|庄家/.test(line) ? ' class="hi"' : '';
      return '<div' + hi + '>' + line + '</div>';
    }).join('');
    var logEl = $('log');
    logEl.scrollTop = logEl.scrollHeight;
  }

  function renderResult() {
    var result = game.state.result;
    if (!result) return;

    if (result.draw) {
      $('resultBanner').textContent = '荒 庄';
      $('resultBody').innerHTML =
        '<div class="result-grid"><div class="result-item" style="grid-column:1/-1">' +
        '<div class="k">结果</div><div class="v">牌墙摸完，无人胡牌</div></div></div>';
    } else {
      var fanChips = result.fans.map(function (f) {
        return '<span class="result-chip">' + (FAN_LABEL[f] || f) + '</span>';
      }).join('') || '<span class="result-chip">无番</span>';

      var notes = [];
      if (result.special) notes.push('0花0百搭特例');
      if (result.tianhu) notes.push('天胡 · 封顶');
      if (result.dihu) notes.push('地胡 · 半封顶');
      if (result.fourWild) notes.push('4百搭胡 · 封顶');

      $('resultBanner').textContent = '玩家 ' + result.player + ' 胡牌';
      $('resultBody').innerHTML =
        '<div class="result-grid">' +
        '<div class="result-item"><div class="k">花数</div><div class="v">' + result.flowers + '</div></div>' +
        '<div class="result-item score"><div class="k">结果分数</div><div class="v">' + result.score + '</div></div>' +
        '<div class="result-fans"><div class="k">番种</div><div class="result-chips">' + fanChips + '</div></div>' +
        '<div class="result-item" style="grid-column:1/-1"><div class="k">结算</div>' +
        '<div class="v" style="font-size:14px">其他三家各付 ' + result.score + ' 分 · 三家之间不互结</div></div>' +
        (notes.length ? '<div class="result-note">' + notes.join(' · ') + '</div>' : '') +
        '</div>';
    }
    $('resultModal').classList.remove('hidden');
  }

  async function handleClaims() {
    var st = game.state;
    var from = st.lastDiscard.from;
    for (var i = 1; i <= 3; i++) {
      var seat = (from + i) % 4;
      var claims = game.availableClaims(seat);
      if (!claims) continue;
      var hasClaim = claims.peng || claims.gang || claims.chi.length > 0;
      if (!hasClaim) continue;

      await handoff(seat, '选择是否碰 / 吃 / 杠');
      uiMode = 'claim';
      uiData = { seat: seat, claims: claims };
      selectedTile = null;
      sfx('ting');
      render();

      var action = await waitAction();
      if (action.type === 'peng') {
        sfx('peng');
        game.applyPeng(seat);
        needHandoff = false;
        return;
      }
      if (action.type === 'gang') {
        sfx('gang');
        game.applyGang(seat, 'minggang');
        needHandoff = false;
        return;
      }
      if (action.type === 'chi') {
        sfx('chi');
        game.applyChi(seat, action.combo);
        needHandoff = false;
        return;
      }
      sfx('click');
    }
    game.afterClaims();
    needHandoff = true;
  }

  async function loop() {
    while (game.state.phase !== 'over') {
      if (game.state.phase === 'draw') {
        if (needHandoff) {
          await handoff(game.state.turn, '摸牌');
          needHandoff = false;
        }
        var drawn = game.drawForTurn();
        if (!drawn) {
          game.state.phase = 'over';
          game.state.result = { player: -1, score: 0, fans: [], flowers: 0, draw: true };
          break;
        }
        sfx('draw');
      }

      if (game.state.phase === 'discard') {
        if (needHandoff) {
          await handoff(game.state.turn, '查看手牌并出牌');
          needHandoff = false;
        }
        uiMode = 'discard';
        uiData = {};
        selectedTile = null;
        render();
        var action = await waitAction();
        if (action.type === 'win') {
          sfx('win');
          game.win({});
          break;
        } else if (action.type === 'gang') {
          sfx('gang');
          game.applyGang(game.state.turn, action.gangType, action.tile);
        } else {
          sfx('discard');
          game.discard(action.tile);
          needHandoff = true;
        }
      } else if (game.state.phase === 'claim') {
        await handleClaims();
      }
    }
    render();
    renderResult();
  }

  function startGame() {
    if (Sound) {
      Sound.unlock();
      Sound.setEnabled($('soundToggle').checked);
      sfx('shuffle');
    }
    var wildMode = Number($('wildMode').value);
    var cap = Number($('cap').value) || 200;
    var seed = $('seed').value ? Number($('seed').value) : undefined;
    game = new MJ.Game({ wildMode: wildMode, cap: cap });
    game.start(seed);
    needHandoff = true;
    $('setup').classList.add('hidden');
    $('game').classList.remove('hidden');
    loop();
  }

  $('startBtn').onclick = startGame;
  $('restartBtn').onclick = function () {
    game = null;
    $('resultModal').classList.add('hidden');
    $('game').classList.add('hidden');
    $('setup').classList.remove('hidden');
  };
  $('resultClose').onclick = function () {
    $('resultModal').classList.add('hidden');
  };
  $('soundToggle').onchange = function () {
    if (Sound) { Sound.setEnabled(this.checked); if (this.checked) sfx('click'); }
  };
})();
