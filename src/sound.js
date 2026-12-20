/*
 * sound.js - Web Audio synthesized sound effects for Jinshan Mahjong.
 *
 * No external audio assets required. All effects are generated at runtime
 * with the Web Audio API, so the page works offline from file:// as well.
 *
 * Chrome/Edge/Safari require a user gesture before AudioContext can start.
 * Call Sound.unlock() from the first click handler (app.js does this).
 */
(function (root) {
  'use strict';

  var ctx = null;
  var master = null;
  var enabled = true;
  var noiseBuffer = null;

  function ensureContext() {
    if (ctx) return ctx;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(ctx.destination);
      noiseBuffer = buildNoiseBuffer(ctx);
    } catch (e) {
      ctx = null;
    }
    return ctx;
  }

  function buildNoiseBuffer(context) {
    var length = Math.floor(context.sampleRate * 0.5);
    var buffer = context.createBuffer(1, length, context.sampleRate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  // A pitched, enveloped tone (sine/triangle) - used for chimes and win jingle.
  function tone(freq, when, duration, volume, wave, glideTo) {
    var osc = ctx.createOscillator();
    var gain = ctx.createGain();
    osc.type = wave || 'sine';
    osc.frequency.setValueAtTime(freq, when);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, when + duration);
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(volume, when + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    osc.connect(gain);
    gain.connect(master);
    osc.start(when);
    osc.stop(when + duration + 0.02);
  }

  // A burst of filtered noise with a wooden "knock" envelope - the tile sound.
  function knock(when, opts) {
    opts = opts || {};
    var duration = opts.duration || 0.12;
    var src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    var filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = opts.freq || 1800;
    filter.Q.value = opts.q || 1.2;
    var gain = ctx.createGain();
    var vol = opts.volume || 0.5;
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(vol, when + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    src.start(when);
    src.stop(when + duration + 0.02);

    // Low "body" gives the tile a solid, table-thump feel.
    if (opts.body !== false) {
      tone(opts.bodyFreq || 190, when, duration * 0.9, (opts.bodyVol || 0.32), 'sine',
        (opts.bodyFreq || 190) * 0.6);
    }
  }

  var RECIPES = {
    click: function (t) { tone(760, t, 0.05, 0.12, 'triangle'); },

    draw: function (t) {
      knock(t, { duration: 0.07, freq: 2600, q: 0.8, volume: 0.14, body: false });
    },

    discard: function (t) {
      knock(t, { duration: 0.13, freq: 1750, q: 1.3, volume: 0.55, bodyFreq: 200, bodyVol: 0.38 });
    },

    chi: function (t) {
      knock(t, { duration: 0.10, freq: 2100, q: 1.4, volume: 0.42, bodyFreq: 230, bodyVol: 0.28 });
    },

    peng: function (t) {
      knock(t, { duration: 0.14, freq: 1500, q: 1.5, volume: 0.6, bodyFreq: 175, bodyVol: 0.42 });
      knock(t + 0.05, { duration: 0.10, freq: 2000, q: 1.4, volume: 0.3, body: false });
    },

    gang: function (t) {
      knock(t, { duration: 0.18, freq: 1200, q: 1.6, volume: 0.7, bodyFreq: 150, bodyVol: 0.5 });
      knock(t + 0.06, { duration: 0.12, freq: 1700, q: 1.5, volume: 0.38, body: false });
    },

    ting: function (t) {
      tone(1046, t, 0.18, 0.18, 'sine');
      tone(1568, t + 0.06, 0.22, 0.12, 'sine');
    },

    // Rising pentatonic flourish for a win (do re mi sol la do').
    win: function (t) {
      var notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
      notes.forEach(function (f, i) {
        tone(f, t + i * 0.09, 0.28, 0.2, 'triangle');
      });
      // Bright shimmer on top.
      tone(1200, t + 0.5, 0.5, 0.1, 'sine');
      tone(1600, t + 0.55, 0.5, 0.07, 'sine');
    },

    // Rapid clicks for shuffling the wall at game start.
    shuffle: function (t) {
      for (var i = 0; i < 8; i++) {
        knock(t + i * 0.035, { duration: 0.05, freq: 2200 + i * 120, q: 1, volume: 0.18, body: false });
      }
    }
  };

  function play(name) {
    if (!enabled) return;
    var context = ensureContext();
    if (!context) return;
    if (context.state === 'suspended') context.resume();
    var recipe = RECIPES[name];
    if (!recipe) return;
    try {
      recipe(context.currentTime + 0.005);
    } catch (e) {
      // Never let an audio glitch interrupt gameplay.
    }
  }

  function unlock() {
    var context = ensureContext();
    if (context && context.state === 'suspended') context.resume();
  }

  root.Sound = {
    play: play,
    unlock: unlock,
    isEnabled: function () { return enabled; },
    setEnabled: function (value) { enabled = !!value; }
  };
})(typeof window !== 'undefined' ? window : this);
