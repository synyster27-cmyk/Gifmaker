/* Optimized GIF (one shared palette, only changed pixels stored) and delta-frame APNG. */
(function (g) {
  'use strict';
  function palette(frames) {                       // median cut over all frames
    var seen = new Map();
    frames.forEach(function (d) {
      for (var i = 0; i < d.length; i += 4 * 3) {
        var k = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3, e = seen.get(k);
        if (!e) seen.set(k, e = [0, 0, 0, 0]);
        e[0] += d[i]; e[1] += d[i + 1]; e[2] += d[i + 2]; e[3]++;
      }
    });
    var boxes = [Array.from(seen.values(), function (e) { return [e[0] / e[3], e[1] / e[3], e[2] / e[3], e[3]]; })];
    while (boxes.length < 255) {
      var best = null;
      boxes.forEach(function (b) {
        if (b.length < 2) return;
        for (var c = 0; c < 3; c++) {
          var lo = 255, hi = 0, n = 0;
          b.forEach(function (p) { lo = Math.min(lo, p[c]); hi = Math.max(hi, p[c]); n += p[3]; });
          var score = (hi - lo) * Math.sqrt(n);
          if (!best || score > best.score) best = { score: score, box: b, c: c, half: n / 2 };
        }
      });
      if (!best) break;
      best.box.sort(function (a, b) { return a[best.c] - b[best.c]; });
      for (var i = 0, acc = 0; i < best.box.length - 1 && acc < best.half; i++) acc += best.box[i][3];
      boxes.push(best.box.splice(Math.max(1, i)));
    }
    return boxes.map(function (b) {
      var s = [0, 0, 0], n = 0;
      b.forEach(function (p) { for (var c = 0; c < 3; c++) s[c] += p[c] * p[3]; n += p[3]; });
      return s.map(function (v) { return Math.round(v / n); });
    });
  }
  function lzw(px) {
    var out = [], bits = 0, acc = 0, size = 9, next = 258, dict = new Map();
    function emit(code) { acc |= code << bits; bits += size; while (bits >= 8) { out.push(acc & 255); acc >>>= 8; bits -= 8; } }
    emit(256);
    var cur = px[0];
    for (var i = 1; i < px.length; i++) {
      var k = cur << 8 | px[i], hit = dict.get(k);
      if (hit !== undefined) { cur = hit; continue; }
      emit(cur);
      if (next === 4096) { emit(256); dict.clear(); next = 258; size = 9; }
      else { if (next >= (1 << size)) size++; dict.set(k, next++); }
      cur = px[i];
    }
    emit(cur); emit(257);
    if (bits) out.push(acc & 255);
    return out;
  }
  /* frames: RGBA arrays; delays in ms; loops 0 = forever; tol = colour change treated as unchanged */
  function gif(frames, w, h, delays, loops, tol) {
    var pal = palette(frames), cache = new Map(), shown = new Int16Array(w * h).fill(-1);
    var bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    var out = [], u16 = function (v) { return [v & 255, v >> 8 & 255]; };
    function push(a) { for (var i = 0; i < a.length; i++) out.push(a[i]); }
    function near(r, gg, b) {
      var k = r << 16 | gg << 8 | b, hit = cache.get(k);
      if (hit !== undefined) return hit;
      var bd = 1e9, bi = 0;
      for (var i = 0; i < pal.length; i++) {
        var d = 2 * Math.pow(r - pal[i][0], 2) + 4 * Math.pow(gg - pal[i][1], 2) + 3 * Math.pow(b - pal[i][2], 2);
        if (d < bd) { bd = d; bi = i; }
      }
      cache.set(k, bi); return bi;
    }
    push([71, 73, 70, 56, 57, 97].concat(u16(w), u16(h), [0xf7, 0, 0]));
    for (var i = 0; i < 256; i++) push(pal[i] || [0, 0, 0]);
    if (loops !== 1) push([33, 255, 11].concat(Array.from('NETSCAPE2.0', function (c) { return c.charCodeAt(0); }), [3, 1], u16(loops ? loops - 1 : 0), [0]));
    frames.forEach(function (d, f) {
      var idx = new Uint8Array(w * h).fill(255), x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
        var p = y * w + x, o = p * 4, old = shown[p];
        if (old >= 0 && Math.abs(d[o] - pal[old][0]) + Math.abs(d[o + 1] - pal[old][1]) + Math.abs(d[o + 2] - pal[old][2]) <= tol) continue;
        var n = (bayer[(y & 3) * 4 + (x & 3)] - 7.5) * 0.75;    // fixed dither pattern: softens banding, no flicker
        var c = near(Math.max(0, Math.min(255, Math.round(d[o] + n))), Math.max(0, Math.min(255, Math.round(d[o + 1] + n))), Math.max(0, Math.min(255, Math.round(d[o + 2] + n))));
        if (c === old) continue;
        idx[p] = shown[p] = c;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      if (x1 < 0) x0 = y0 = x1 = y1 = 0;
      var cw = x1 - x0 + 1, ch = y1 - y0 + 1, crop = new Uint8Array(cw * ch);
      for (var r = 0; r < ch; r++) crop.set(idx.subarray((y0 + r) * w + x0, (y0 + r) * w + x0 + cw), r * cw);
      push([33, 249, 4, 5].concat(u16(Math.max(2, Math.round(delays[f] / 10))), [255, 0]));
      push([44].concat(u16(x0), u16(y0), u16(cw), u16(ch), [0, 8]));
      var data = lzw(crop);
      for (var at = 0; at < data.length; at += 255) { var part = data.slice(at, at + 255); out.push(part.length); push(part); }
      out.push(0);
    });
    out.push(59);
    return new Uint8Array(out);
  }
  function crc(a) {
    var c = -1;
    for (var i = 0; i < a.length; i++) { c ^= a[i]; for (var k = 0; k < 8; k++) c = c >>> 1 ^ (0xedb88320 & -(c & 1)); }
    return (c ^ -1) >>> 0;
  }
  function u32(v) { return [v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255]; }
  function chunk(type, data) {
    var body = new Uint8Array(4 + data.length);
    for (var i = 0; i < 4; i++) body[i] = type.charCodeAt(i);
    body.set(data, 4);
    return [new Uint8Array(u32(data.length)), body, new Uint8Array(u32(crc(body)))];
  }
  /* frames: [{png: Uint8Array of the cropped PNG, x, y, w, h, delay}], first one full size */
  function apng(frames, loops) {
    var seq = 0, parts = [frames[0].png.subarray(0, 33)];        // signature + IHDR
    function add(t, d) { parts.push.apply(parts, chunk(t, d)); }
    add('acTL', u32(frames.length).concat(u32(loops)));
    frames.forEach(function (f, i) {
      add('fcTL', u32(seq++).concat(u32(f.w), u32(f.h), u32(f.x), u32(f.y), [f.delay >> 8, f.delay & 255, 3, 232, 0, 0]));
      var v = new DataView(f.png.buffer, f.png.byteOffset);
      for (var at = 8; at < f.png.length;) {
        var len = v.getUint32(at), type = String.fromCharCode.apply(null, f.png.subarray(at + 4, at + 8));
        if (type === 'IDAT') {
          var data = f.png.subarray(at + 8, at + 8 + len);
          if (i === 0) add('IDAT', data);
          else { var fd = new Uint8Array(4 + len); fd.set(u32(seq++)); fd.set(data, 4); add('fdAT', fd); }
        }
        at += 12 + len;
      }
    });
    add('IEND', []);
    return parts;
  }
  g.Optimizer = { gif: gif, apng: apng };
})(typeof window !== 'undefined' ? window : globalThis);
