const test = require('node:test');
const assert = require('node:assert/strict');
const MJ = require('../src/mj.js');

function player(overrides) {
  return Object.assign({
    seat: 0,
    wind: 'feng_dong',
    hand: [],
    melds: [],
    flowers: [],
    hasDiscarded: false
  }, overrides || {});
}

test('ceil10 rounds up to the next ten', () => {
  assert.equal(MJ.ceil10(1), 10);
  assert.equal(MJ.ceil10(24), 30);
  assert.equal(MJ.ceil10(40), 40);
  assert.equal(MJ.ceil10(41), 50);
});

test('nextTileType cycles winds and suited numbers', () => {
  assert.equal(MJ.nextTileType('feng_bei'), 'feng_dong');
  assert.equal(MJ.nextTileType('wan9'), 'wan1');
  assert.equal(MJ.nextTileType('tiao5'), 'tiao6');
  assert.equal(MJ.nextTileType('zhong'), null);
});

test('canWinWithHand accepts a standard 33332 hand', () => {
  const hand = [
    'wan1', 'wan2', 'wan3', 'wan4', 'wan5', 'wan6',
    'wan7', 'wan8', 'wan9', 'tiao1', 'tiao1', 'tiao1',
    'tong5', 'tong5'
  ];
  assert.equal(MJ.canWinWithHand(hand, 'fa', 0), true);
});

test('canWinWithHand uses a wildcard to complete a set', () => {
  const hand = [
    'wan1', 'wan2', 'tiao1', 'tiao1', 'tiao1',
    'tong5', 'tong6', 'tong7',
    'feng_dong', 'feng_dong', 'feng_dong',
    'feng_nan', 'feng_nan', 'fa'
  ];
  assert.equal(MJ.canWinWithHand(hand, 'fa', 0), true);
});

test('canWinWithHand rejects a broken hand', () => {
  const hand = [
    'wan1', 'wan2', 'wan4', 'wan5', 'wan7', 'wan8',
    'tiao1', 'tiao3', 'tiao5', 'tong2', 'tong4', 'tong6',
    'feng_dong', 'feng_nan'
  ];
  assert.equal(MJ.canWinWithHand(hand, 'fa', 0), false);
});

test('countFlowers adds flower tiles, wildcards, wind pungs and number kongs', () => {
  const p = player({
    flowers: ['hua_mei', 'hua_chun', 'zhong'],
    hand: ['fa', 'feng_nan', 'feng_nan', 'feng_nan', 'wan1'],
    melds: [
      { type: 'peng', tiles: ['feng_dong', 'feng_dong', 'feng_dong'] },
      { type: 'minggang', tiles: ['tiao2', 'tiao2', 'tiao2', 'tiao2'] }
    ]
  });
  assert.equal(MJ.countFlowers(p, 'fa'), 3 + 1 + 1 + 1 + 1);
});

test('settle applies the confirmed formula with天生 x2', () => {
  const p = player({ flowers: ['hua_xia', 'hua_lan', 'hua_zhu', 'hua_ju', 'zhong'] });
  const result = MJ.settle({ player: p }, 'fa', 0, { cap: 200, wildMode: 3 });
  assert.deepEqual(result.fans.sort(), ['menqing', 'no_wild']);
  assert.equal(result.score, 50);
});

test('settle uses 50 points for zero flower zero wildcard without menqing', () => {
  const p = player({
    hand: ['wan1', 'wan2', 'wan3'],
    melds: [{ type: 'chi', tiles: ['tiao1', 'tiao2', 'tiao3'] }]
  });
  const result = MJ.settle({ player: p }, 'fa', 1, { cap: 200, wildMode: 3 });
  assert.equal(result.special, true);
  assert.equal(result.score, 50);
});

test('settle uses 100 points for zero flower zero wildcard with menqing', () => {
  const p = player({ hand: ['wan1', 'wan2', 'wan3'] });
  const result = MJ.settle({ player: p }, 'fa', 0, { cap: 200, wildMode: 3 });
  assert.equal(result.special, true);
  assert.equal(result.score, 100);
});

test('settle caps a win with all four wildcards', () => {
  const p = player({ hand: ['tiao6', 'tiao6', 'tiao6', 'tiao6'] });
  const result = MJ.settle({ player: p }, 'tiao6', 0, { cap: 200, wildMode: 4 });
  assert.equal(result.fourWild, true);
  assert.equal(result.score, 200);
});

test('settle caps tianhu and halves dihu', () => {
  const p = player({ flowers: ['hua_mei'] });
  const tian = MJ.settle({ player: p }, 'fa', 0, { cap: 200, tianhu: true });
  const di = MJ.settle({ player: p }, 'fa', 0, { cap: 200, dihu: true });
  assert.equal(tian.score, 200);
  assert.equal(di.score, 100);
});

test('settle counts own flowers and own wind fans separately', () => {
  const p = player({
    flowers: ['hua_mei', 'hua_chun'],
    melds: [],
    hand: ['feng_dong', 'feng_dong', 'feng_dong']
  });
  const result = MJ.settle({ player: p }, 'fa', 0, { cap: 200 });
  const ownFlower = result.fans.filter(f => f === 'own_flower').length;
  const ownWind = result.fans.filter(f => f === 'own_wind').length;
  assert.equal(ownFlower, 2);
  assert.equal(ownWind, 1);
});

test('Game start creates a playable state', () => {
  const game = new MJ.Game({ wildMode: 4, cap: 200 });
  const state = game.start(12345);
  assert.equal(state.players.length, 4);
  assert.equal(state.players[0].hand.length + state.players[0].flowers.length >= 13, true);
  assert.ok(state.wildType);
  assert.ok(state.wall.length > 0);
  assert.equal(state.phase, 'discard');
});
