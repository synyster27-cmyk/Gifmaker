/* Original tiled backgrounds, drawn in code so they stay sharp and need no image files. */
(function () {
  var S = 48, cache = {};
  function fill(x, c) { x.fillStyle = c; x.fillRect(0, 0, S, S); }
  function rect(x, c, a, b, w, h) { x.fillStyle = c; x.fillRect(a, b, w, h); }
  function poly(x, c, pts) { x.fillStyle = c; x.beginPath(); pts.forEach(function (p) { x.lineTo(p[0], p[1]); }); x.fill(); }
  function dot(x, c, a, b, r, r2) { x.fillStyle = c; x.beginPath(); x.ellipse(a, b, r, r2 || r, r2 ? 0.7 : 0, 0, 7); x.fill(); }
  function star(x, c, a, b, r) {
    var p = [];
    for (var i = 0; i < 10; i++) { var q = i % 2 ? r / 2 : r, t = i * Math.PI / 5 - Math.PI / 2; p.push([a + q * Math.cos(t), b + q * Math.sin(t)]); }
    poly(x, c, p);
  }
  var P = {
    Stars: function (x) { fill(x, '#fffdf2'); star(x, '#f7d716', 12, 12, 10); star(x, '#f7d716', 36, 34, 8); star(x, '#ffe96b', 38, 10, 5); star(x, '#ffe96b', 11, 38, 5); },
    Blocks: function (x) { fill(x, '#fff'); for (var i = 0; i < 16; i++) { var a = i % 4 * 12, b = (i >> 2) * 12; rect(x, (i + (i >> 2)) % 2 ? '#c93aa8' : '#3d8bd9', a + 2, b + 2, 8, 8); rect(x, '#fff', a + 5, b + 5, 2, 2); } },
    Pixels: function (x) { var c = ['#4fd1c5', '#a7f3d0', '#38bdf8', '#fde047']; for (var i = 0; i < 64; i++) rect(x, c[(i % 8 + 3 * (i >> 3)) % 4], i % 8 * 6, (i >> 3) * 6, 6, 6); },
    Gingham: function (x) { fill(x, '#fff3e0'); x.globalAlpha = .45; for (var i = 0; i < S; i += 16) { rect(x, '#f08a24', i, 0, 8, S); rect(x, '#f08a24', 0, i, S, 8); } x.globalAlpha = 1; },
    Crimson: function (x) { var g = x.createLinearGradient(0, 0, 0, S); g.addColorStop(0, '#e8401f'); g.addColorStop(.5, '#c8140c'); g.addColorStop(1, '#e8401f'); fill(x, g); },
    Confetti: function (x) { fill(x, '#ffd6d6'); rect(x, '#b30000', 26, 4, 13, 13); rect(x, '#ff4d4d', 4, 30, 11, 11); rect(x, '#fff', 10, 8, 9, 9); rect(x, '#ff9e9e', 30, 28, 8, 8); rect(x, '#e31b1b', 0, 0, 6, 6); },
    Quilt: function (x) { fill(x, '#23415a'); poly(x, '#f2a81d', [[24, 0], [48, 24], [24, 48], [0, 24]]); poly(x, '#c73b2b', [[24, 8], [40, 24], [24, 40], [8, 24]]); poly(x, '#ffe27a', [[24, 15], [33, 24], [24, 33], [15, 24]]); [[0, 0], [48, 0], [0, 48], [48, 48]].forEach(function (p) { dot(x, '#3f9b6b', p[0], p[1], 11); }); },
    Neon: function (x) { fill(x, '#2ee6c8'); for (var i = 0; i < 9; i++) { var a = i % 3 * 16, b = (i / 3 | 0) * 16; rect(x, '#8cf22b', a + 2, b + 2, 12, 12); rect(x, '#2ee6c8', a + 6, b + 6, 4, 4); } },
    Fruit: function (x) { fill(x, '#3b2250'); dot(x, '#e8435a', 11, 11, 7); dot(x, '#58b368', 15, 4, 4, 2); dot(x, '#f59e32', 35, 27, 8); dot(x, '#ffd166', 35, 27, 3); [[9, 33], [16, 34], [12, 40]].forEach(function (p) { dot(x, '#a66bd6', p[0], p[1], 4); }); dot(x, '#58b368', 36, 7, 7, 3); dot(x, '#ff7aa2', 24, 45, 3); },
    Leaves: function (x) { fill(x, '#f6efd2'); dot(x, '#7aa83c', 10, 11, 9, 4); dot(x, '#c96a2b', 34, 16, 8, 4); dot(x, '#a8c95a', 20, 34, 9, 4); star(x, '#b5452f', 39, 39, 6); dot(x, '#e0a83a', 41, 4, 3); },
    Polka: function (x) { fill(x, '#8b5cf6'); dot(x, '#fff', 12, 12, 6); dot(x, '#fff', 36, 36, 6); },
    Stripes: function (x) { fill(x, '#fde2ef'); [-48, 0, 48].forEach(function (o) { poly(x, '#f0518c', [[o, 48], [o + 24, 48], [o + 72, 0], [o + 48, 0]]); }); },
    Checker: function (x) { fill(x, '#fff'); rect(x, '#1f2937', 0, 0, 24, 24); rect(x, '#1f2937', 24, 24, 24, 24); }
  };
  // Smooth gradients, drawn across the whole canvas (never tiled), top-left to bottom-right.
  var G = {
    Sunset: ['#ff512f', '#f09819', '#ffd86f'], Ocean: ['#0f2027', '#2c5364', '#38b6ff'], Aurora: ['#0b1d3a', '#1fd1a5', '#8e5cff'],
    Candy: ['#ff9a9e', '#fad0c4', '#a18cd1'], Fire: ['#42090b', '#d7261e', '#ffb000'], Mint: ['#e0fff4', '#7ee8c0', '#27a9a0'],
    Midnight: ['#0f0c29', '#302b63', '#24243e'], Rainbow: ['#ff4d4d', '#ffd23f', '#3bceac', '#4d96ff', '#b967ff'], Peach: ['#ffecd2', '#fcb69f'], Neon: ['#12002f', '#ff2e97', '#00e5ff']
  };
  function grad(c, name, w, h) {
    var g = c.createLinearGradient(0, 0, w, h), st = G[name];
    st.forEach(function (col, i) { g.addColorStop(i / (st.length - 1), col); });
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  }
  function tile(name) {
    if (!cache[name]) { var c = document.createElement('canvas'); c.width = c.height = S; if (G[name]) grad(c.getContext('2d'), name, S, S); else P[name](c.getContext('2d')); cache[name] = c; }
    return cache[name];
  }
  window.Backgrounds = {
    names: Object.keys(G).concat(Object.keys(P)),
    thumb: function (name) { return tile(name).toDataURL(); },
    paint: function (ctx, name, w, h) {
      if (G[name]) { grad(ctx, name, w, h); return; }
      if (!P[name]) return;
      var k = Math.max(.5, Math.max(w, h) / 480);
      ctx.save(); ctx.scale(k, k);
      ctx.fillStyle = ctx.createPattern(tile(name), 'repeat');
      ctx.fillRect(0, 0, w / k, h / k);
      ctx.restore();
    }
  };
})();
