(function (root) {
  'use strict';

  var NUMBER_TILES = [];
  ['wan', 'tiao', 'tong'].forEach(function (suit) {
    for (var n = 1; n <= 9; n++) NUMBER_TILES.push(suit + n);
  });

  var WIND_TILES = ['feng_dong', 'feng_nan', 'feng_xi', 'feng_bei'];
  var DRAGON_TILES = ['zhong', 'fa', 'bai'];
  var FLOWER_TILES = [
    'hua_chun', 'hua_xia', 'hua_qiu', 'hua_dong',
    'hua_mei', 'hua_lan', 'hua_zhu', 'hua_ju'
  ];
  var ALL_TILES = NUMBER_TILES.concat(WIND_TILES, DRAGON_TILES)
    .reduce(function (arr, tile) {
      for (var i = 0; i < 4; i++) arr.push(tile);
      return arr;
    }, [])
    .concat(FLOWER_TILES);

  var WIND_ORDER = ['feng_dong', 'feng_nan', 'feng_xi', 'feng_bei'];
  var OWN_FLOWERS = {
    feng_dong: ['hua_chun', 'hua_mei'],
    feng_nan: ['hua_xia', 'hua_lan'],
    feng_xi: ['hua_qiu', 'hua_zhu'],
    feng_bei: ['hua_dong', 'hua_ju']
  };

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(array, rng) {
    for (var i = array.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var tmp = array[i];
      array[i] = array[j];
      array[j] = tmp;
    }
    return array;
  }

  function isSuited(tile) {
    return /^(wan|tiao|tong)\d$/.test(tile);
  }

  function isWind(tile) {
    return WIND_TILES.indexOf(tile) >= 0;
  }

  function isDragon(tile) {
    return DRAGON_TILES.indexOf(tile) >= 0;
  }

  function isFlower(tile) {
    return FLOWER_TILES.indexOf(tile) >= 0;
  }

  function isFlowerLike(tile) {
    return isFlower(tile) || isDragon(tile);
  }

  function tileSuitNumber(tile) {
    var m = /^(wan|tiao|tong)(\d)$/.exec(tile);
    if (!m) return null;
    return { suit: m[1], num: parseInt(m[2], 10) };
  }

  function nextTileType(tile) {
    if (isWind(tile)) {
      var i = WIND_ORDER.indexOf(tile);
      return WIND_ORDER[(i + 1) % WIND_ORDER.length];
    }
    var sn = tileSuitNumber(tile);
    if (sn) {
      var next = sn.num === 9 ? 1 : sn.num + 1;
      return sn.suit + next;
    }
    return null;
  }

  function ceil10(value) {
    return Math.ceil(value / 10) * 10;
  }

  function countBy(tiles) {
    var map = {};
    tiles.forEach(function (t) { map[t] = (map[t] || 0) + 1; });
    return map;
  }

  function cloneCounts(map) {
    var out = {};
    Object.keys(map).forEach(function (k) { out[k] = map[k]; });
    return out;
  }

  function countsKey(map, wilds, need) {
    return need + '|' + wilds + '|' + Object.keys(map).sort().map(function (k) {
      return k + ':' + map[k];
    }).join(',');
  }

  function canFormMelds(counts, wilds, need, memo) {
    var key = countsKey(counts, wilds, need);
    if (memo.has(key)) return memo.get(key);
    var result = false;

    if (need === 0) {
      result = wilds === 0;
      memo.set(key, result);
      return result;
    }

    if (wilds >= 3) {
      var c0 = cloneCounts(counts);
      if (canFormMelds(c0, wilds - 3, need - 1, memo)) {
        result = true;
        memo.set(key, result);
        return result;
      }
    }

    var keys = Object.keys(counts).filter(function (k) { return counts[k] > 0; }).sort();
    if (keys.length === 0) {
      result = wilds >= need * 3;
      memo.set(key, result);
      return result;
    }

    var first = keys[0];

    if (counts[first] >= 3) {
      var c1 = cloneCounts(counts);
      c1[first] -= 3;
      if (canFormMelds(c1, wilds, need - 1, memo)) {
        result = true;
        memo.set(key, result);
        return result;
      }
    }
    if (counts[first] >= 2 && wilds >= 1) {
      var c2 = cloneCounts(counts);
      c2[first] -= 2;
      if (canFormMelds(c2, wilds - 1, need - 1, memo)) {
        result = true;
        memo.set(key, result);
        return result;
      }
    }
    if (counts[first] >= 1 && wilds >= 2) {
      var c3 = cloneCounts(counts);
      c3[first] -= 1;
      if (canFormMelds(c3, wilds - 2, need - 1, memo)) {
        result = true;
        memo.set(key, result);
        return result;
      }
    }

    var sn = tileSuitNumber(first);
    if (sn && sn.num <= 7) {
      var t2 = sn.suit + (sn.num + 1);
      var t3 = sn.suit + (sn.num + 2);
      var needWild = (counts[t2] > 0 ? 0 : 1) + (counts[t3] > 0 ? 0 : 1);
      if (needWild <= wilds) {
        var c4 = cloneCounts(counts);
        c4[first] -= 1;
        if (c4[t2] > 0) c4[t2] -= 1;
        if (c4[t3] > 0) c4[t3] -= 1;
        if (canFormMelds(c4, wilds - needWild, need - 1, memo)) {
          result = true;
          memo.set(key, result);
          return result;
        }
      }
    }

    memo.set(key, result);
    return result;
  }

  function canWinWithHand(hand, wildType, meldCount) {
    var wilds = 0;
    var counts = {};
    hand.forEach(function (t) {
      if (t === wildType) wilds += 1;
      else counts[t] = (counts[t] || 0) + 1;
    });

    var needSets = 4 - meldCount;
    if (needSets < 1) return false;

    var keys = Object.keys(counts).sort();
    for (var i = 0; i < keys.length; i++) {
      var t = keys[i];
      if (counts[t] >= 2) {
        var c1 = cloneCounts(counts);
        c1[t] -= 2;
        if (canFormMelds(c1, wilds, needSets, new Map())) return true;
      }
      if (counts[t] >= 1 && wilds >= 1) {
        var c2 = cloneCounts(counts);
        c2[t] -= 1;
        if (canFormMelds(c2, wilds - 1, needSets, new Map())) return true;
      }
    }
    if (wilds >= 2) {
      var c3 = cloneCounts(counts);
      if (canFormMelds(c3, wilds - 2, needSets, new Map())) return true;
    }
    return false;
  }

  function isMenqing(player) {
    return !player.melds.some(function (m) {
      return m.type === 'chi' || m.type === 'peng' || m.type === 'minggang';
    });
  }

  function hasWild(player, wildType) {
    var all = player.hand.concat(player.melds.reduce(function (acc, m) {
      return acc.concat(m.tiles);
    }, []));
    return all.indexOf(wildType) >= 0;
  }

  function countFlowers(player, wildType) {
    var flowers = player.flowers.length;
    player.hand.forEach(function (t) { if (t === wildType) flowers += 1; });

    player.melds.forEach(function (m) {
      var tile = m.tiles[0];
      if (m.type === 'peng' && isWind(tile)) flowers += 1;
      if (m.type === 'minggang') {
        if (isWind(tile)) flowers += 2;
        else if (isSuited(tile)) flowers += 1;
      }
      if (m.type === 'angang') {
        if (isWind(tile)) flowers += 3;
        else if (isSuited(tile)) flowers += 2;
      }
    });

    var handCounts = countBy(player.hand);
    var declared = {};
    player.melds.forEach(function (m) { declared[m.tiles[0]] = true; });
    WIND_TILES.forEach(function (wind) {
      if (!declared[wind] && handCounts[wind] >= 3) flowers += 1;
    });

    return flowers;
  }

  function detectFans(player, wildType, ctx, dealerStreak) {
    var fans = [];

    if (isMenqing(player)) fans.push('menqing');
    if (!hasWild(player, wildType)) fans.push('no_wild');
    if (ctx && ctx.afterGang) fans.push('gangkai');

    DRAGON_TILES.forEach(function (dragon) {
      var got = player.flowers.filter(function (f) { return f === dragon; }).length;
      if (got === 4) fans.push('four_' + dragon);
    });

    OWN_FLOWERS[player.wind].forEach(function (flower) {
      if (player.flowers.indexOf(flower) >= 0) fans.push('own_flower');
    });

    var handCounts = countBy(player.hand);
    player.melds.forEach(function (m) {
      if (m.tiles[0] === player.wind &&
          (m.type === 'peng' || m.type === 'minggang' || m.type === 'angang')) {
        fans.push('own_wind');
      }
    });
    if (handCounts[player.wind] >= 3) fans.push('own_wind');

    if (player.seat === ctx.dealer && dealerStreak >= 3) fans.push('dealer_streak');

    return fans;
  }

  function settle(hand, wildType, meldCount, ctx) {
    var player = hand.player;
    var flowers = countFlowers(player, wildType);
    var fans = detectFans(player, wildType, ctx, ctx.dealerStreak || 0);
    var cap = ctx.cap || 200;
    var score;
    var special = false;

    var wildInHand = player.hand.filter(function (t) { return t === wildType; }).length;
    var hasDragonFan = fans.some(function (f) { return f.indexOf('four_') === 0; });

    if (flowers === 0 && wildInHand === 0 && !hasDragonFan && !(ctx.afterGang)) {
      special = true;
      score = fans.indexOf('menqing') >= 0 ? 100 : 50;
    } else {
      score = ceil10((1 + flowers) * Math.pow(2, 1 + fans.length));
    }

    if (wildInHand === 4 && ctx.wildMode === 4) score = cap;
    if (ctx.tianhu) score = cap;
    if (ctx.dihu) score = Math.floor(cap / 2);

    score = Math.min(score, cap);

    return {
      player: player.seat,
      flowers: flowers,
      fans: fans,
      score: score,
      special: special,
      tianhu: !!ctx.tianhu,
      dihu: !!ctx.dihu,
      fourWild: wildInHand === 4 && ctx.wildMode === 4
    };
  }

  function Game(config) {
    config = config || {};
    this.config = {
      wildMode: config.wildMode === 4 ? 4 : 3,
      cap: config.cap || 200
    };
    this.state = null;
  }

  Game.prototype.log = function (text) {
    this.state.log.push(text);
  };

  Game.prototype.start = function (seed) {
    var rng = mulberry32(seed || (Date.now() & 0xffffffff));
    var wall = shuffle(ALL_TILES.slice(), rng);
    var dealer = Math.floor(rng() * 4);
    var d1 = 1 + Math.floor(rng() * 6);
    var d2 = 1 + Math.floor(rng() * 6);
    var sum = d1 + d2;
    var small = Math.min(d1, d2);
    var startSeat = (dealer + sum - 1) % 4;
    var upperSeat = (startSeat + 3) % 4;

    var segmentSize = Math.floor(wall.length / 4);
    var upperSeg = (upperSeat - dealer + 4) % 4;
    var segStart = upperSeg * segmentSize;
    var stackIndex = 18 - small;
    var indicatorIndex = segStart + stackIndex * 2;
    if (indicatorIndex + 1 >= wall.length) indicatorIndex = wall.length - 2;

    while (isFlowerLike(wall[indicatorIndex])) {
      indicatorIndex += 2;
      if (indicatorIndex + 1 >= wall.length) indicatorIndex = 0;
    }
    var indicator = wall[indicatorIndex];

    wall.splice(indicatorIndex, 1);

    var wildType = this.config.wildMode === 3 ? indicator : nextTileType(indicator);

    var players = [];
    for (var i = 0; i < 4; i++) {
      players.push({
        seat: i,
        wind: WIND_TILES[(i - dealer + 4) % 4],
        hand: [],
        melds: [],
        flowers: [],
        hasDiscarded: false
      });
    }

    this.state = {
      rng: rng,
      wall: wall,
      dealer: dealer,
      dealerStreak: 1,
      dice: [d1, d2],
      startSeat: startSeat,
      indicator: indicator,
      wildType: wildType,
      players: players,
      turn: dealer,
      phase: 'draw',
      lastDiscard: null,
      pendingClaims: [],
      afterGang: false,
      result: null,
      log: []
    };

    for (var r = 0; r < 13; r++) {
      for (var s = 0; s < 4; s++) {
        var seat = (startSeat + s) % 4;
        players[seat].hand.push(wall.shift());
      }
    }

    for (var p = 0; p < 4; p++) this.replaceFlowers(p);

    this.state.afterGang = false;
    this.drawOne(dealer, false);
    this.state.phase = 'discard';
    this.log('庄家：' + dealer + '，骰子：' + d1 + '+' + d2 + '=' + sum);
    this.log('百搭：' + wildType);
    return this.state;
  };

  Game.prototype.replaceFlowers = function (seat) {
    var player = this.state.players[seat];
    var found = [];
    player.hand = player.hand.filter(function (tile) {
      if (isFlowerLike(tile)) {
        found.push(tile);
        return false;
      }
      return true;
    });
    found.forEach(function (tile) { player.flowers.push(tile); });
    for (var i = 0; i < found.length; i++) this.drawOne(seat, true);
    return found;
  };

  Game.prototype.drawOne = function (seat, fromTail) {
    var tile = fromTail ? this.state.wall.pop() : this.state.wall.shift();
    if (tile === undefined) return null;
    this.state.players[seat].hand.push(tile);
    if (isFlowerLike(tile)) {
      this.state.afterGang = true;
      this.state.players[seat].hand.pop();
      this.state.players[seat].flowers.push(tile);
      return this.drawOne(seat, true);
    }
    return tile;
  };

  Game.prototype.currentPlayer = function () {
    return this.state.players[this.state.turn];
  };

  Game.prototype.canWinCurrent = function () {
    var p = this.currentPlayer();
    return canWinWithHand(p.hand, this.state.wildType, p.melds.length);
  };

  Game.prototype.discard = function (tileId) {
    var p = this.currentPlayer();
    var idx = p.hand.indexOf(tileId);
    if (idx < 0) throw new Error('Tile not in hand');
    if (tileId === this.state.wildType) throw new Error('Wild tile cannot be discarded');
    p.hand.splice(idx, 1);
    p.hasDiscarded = true;
    this.state.lastDiscard = { tile: tileId, from: p.seat };
    this.state.phase = 'claim';
    this.state.pendingClaims = [];
    this.log('玩家' + p.seat + '打出 ' + tileId);
    return true;
  };

  Game.prototype.availableClaims = function (seat) {
    var st = this.state;
    if (!st.lastDiscard || st.phase !== 'claim') return null;
    var tile = st.lastDiscard.tile;
    var from = st.lastDiscard.from;
    if (seat === from) return null;
    var p = st.players[seat];
    if (tile === st.wildType || isFlowerLike(tile)) return null;

    var result = { peng: false, chi: [], gang: false };
    var counts = countBy(p.hand);
    if ((counts[tile] || 0) >= 2) result.peng = true;
    if ((counts[tile] || 0) >= 3) result.gang = true;

    if (seat === (from + 1) % 4) {
      var sn = tileSuitNumber(tile);
      if (sn) {
        [[-2, -1], [-1, 1], [1, 2]].forEach(function (offsets) {
          var a = sn.num + offsets[0];
          var b = sn.num + offsets[1];
          if (a >= 1 && a <= 9 && b >= 1 && b <= 9) {
            var t1 = sn.suit + a;
            var t2 = sn.suit + b;
            if (counts[t1] > 0 && counts[t2] > 0) {
              result.chi.push([t1, tile, t2]);
            }
          }
        });
      }
    }
    return result;
  };

  Game.prototype.removeTiles = function (seat, tiles) {
    var hand = this.state.players[seat].hand;
    var self = this;
    tiles.forEach(function (tile) {
      var i = hand.indexOf(tile);
      if (i < 0) throw new Error('Claim tile missing');
      hand.splice(i, 1);
    });
  };

  Game.prototype.applyPeng = function (seat) {
    var tile = this.state.lastDiscard.tile;
    this.removeTiles(seat, [tile, tile]);
    this.state.players[seat].melds.push({ type: 'peng', tiles: [tile, tile, tile] });
    this.state.turn = seat;
    this.state.phase = 'discard';
    this.state.afterGang = false;
    this.state.lastDiscard = null;
    this.log('玩家' + seat + '碰 ' + tile);
  };

  Game.prototype.applyChi = function (seat, combo) {
    this.removeTiles(seat, [combo[0], combo[2]]);
    this.state.players[seat].melds.push({ type: 'chi', tiles: combo.slice() });
    this.state.turn = seat;
    this.state.phase = 'discard';
    this.state.afterGang = false;
    this.state.lastDiscard = null;
    this.log('玩家' + seat + '吃 ' + combo.join(','));
  };

  Game.prototype.applyGang = function (seat, type) {
    var st = this.state;
    var p = st.players[seat];
    var tile;
    if (type === 'minggang') {
      tile = st.lastDiscard.tile;
      this.removeTiles(seat, [tile, tile, tile]);
      p.melds.push({ type: 'minggang', tiles: [tile, tile, tile, tile] });
    } else {
      tile = arguments[2];
      this.removeTiles(seat, [tile, tile, tile, tile]);
      p.melds.push({ type: 'angang', tiles: [tile, tile, tile, tile] });
    }
    st.turn = seat;
    st.phase = 'discard';
    st.afterGang = true;
    st.lastDiscard = null;
    this.drawOne(seat, true);
    this.log('玩家' + seat + '杠 ' + tile);
  };

  Game.prototype.afterClaims = function () {
    var st = this.state;
    var from = st.lastDiscard ? st.lastDiscard.from : st.turn;
    st.phase = 'draw';
    st.lastDiscard = null;
    st.pendingClaims = [];
    st.afterGang = false;
    st.turn = (from + 1) % 4;
  };

  Game.prototype.nextTurn = function () {
    var st = this.state;
    st.turn = (st.turn + 1) % 4;
    st.phase = 'draw';
    st.afterGang = false;
  };

  Game.prototype.drawForTurn = function () {
    var st = this.state;
    if (st.phase !== 'draw') return null;
    st.afterGang = false;
    var tile = this.drawOne(st.turn, false);
    st.phase = 'discard';
    return tile;
  };

  Game.prototype.win = function (ctx) {
    ctx = ctx || {};
    var st = this.state;
    var p = this.currentPlayer();
    ctx.cap = this.config.cap;
    ctx.wildMode = this.config.wildMode;
    ctx.dealer = st.dealer;
    ctx.dealerStreak = st.dealerStreak;
    ctx.afterGang = !!st.afterGang;
    ctx.tianhu = !p.hasDiscarded && p.seat === st.dealer && !ctx.dihu;
    ctx.dihu = !p.hasDiscarded && p.seat !== st.dealer;
    var result = settle({ player: p }, st.wildType, p.melds.length, ctx);
    st.result = result;
    st.phase = 'over';
    st.dealerStreak = p.seat === st.dealer ? st.dealerStreak + 1 : 1;
    return result;
  };

  var API = {
    NUMBER_TILES: NUMBER_TILES,
    WIND_TILES: WIND_TILES,
    DRAGON_TILES: DRAGON_TILES,
    FLOWER_TILES: FLOWER_TILES,
    ALL_TILES: ALL_TILES,
    OWN_FLOWERS: OWN_FLOWERS,
    mulberry32: mulberry32,
    shuffle: shuffle,
    isSuited: isSuited,
    isWind: isWind,
    isDragon: isDragon,
    isFlower: isFlower,
    isFlowerLike: isFlowerLike,
    nextTileType: nextTileType,
    ceil10: ceil10,
    canWinWithHand: canWinWithHand,
    countFlowers: countFlowers,
    detectFans: detectFans,
    settle: settle,
    Game: Game
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  root.MJ = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
