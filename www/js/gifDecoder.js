/* =========================================================================
 * gifDecoder.js – animated GIF decoder (no dependencies, works offline)
 * Exposes a single global: GifDecoder
 *
 *   var dec = GifDecoder.open(arrayBuffer);
 *   dec.width, dec.height, dec.frameCount
 *   dec.loop       null = no loop extension (plays once), 0 = forever, n = n extra loops
 *   dec.delays[]   per-frame delay in ms (already normalised the way browsers do)
 *   dec.reset();
 *   var f = dec.next();   // -> { index, delay, hasAlpha, rgba }
 *
 * `rgba` is the fully composited canvas (disposal methods 0-3 and transparency
 * applied) as a Uint8ClampedArray(width*height*4). It is the decoder's internal
 * buffer: consume it (or copy it) before calling next() again.
 * ========================================================================= */
(function (global) {
  'use strict';

  function fail(message) {
    var e = new Error(message);
    e.gifError = true;
    return e;
  }

  function str(buf, start, n) {
    var s = '';
    for (var i = 0; i < n && start + i < buf.length; i++) s += String.fromCharCode(buf[start + i]);
    return s;
  }

  /** True when the bytes start with a GIF87a / GIF89a signature. */
  function isGif(input) {
    var b = input instanceof Uint8Array ? input : new Uint8Array(input, 0, Math.min(6, input.byteLength));
    return b.length >= 6 && str(b, 0, 4) === 'GIF8' && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61;
  }

  /* ------------------------------------------------------------ LZW decode */

  var prefixBuf = new Uint16Array(4096);
  var suffixBuf = new Uint8Array(4096);
  var stackBuf = new Uint8Array(4097);

  /**
   * Decode the image data sub-blocks in buf[start..end) into `out` (palette
   * indices). Tolerant of truncated / slightly corrupt streams: whatever was
   * decoded is kept and the rest stays 0.
   */
  function lzwDecode(buf, start, end, minCode, npix, out) {
    var clear = 1 << minCode;
    var eoi = clear + 1;
    var next = eoi + 1;
    var size = minCode + 1;
    var mask = (1 << size) - 1;
    var prefix = prefixBuf, suffix = suffixBuf, stack = stackBuf;
    var i, code, inCode;
    var oldCode = -1, first = 0, bits = 0, datum = 0, top = 0, op = 0;

    for (i = 0; i < clear; i++) { prefix[i] = 0; suffix[i] = i; }

    var p = start;
    while (p < end) {
      var blockLen = buf[p++];
      if (!blockLen) break;
      var blockEnd = Math.min(p + blockLen, end);
      for (; p < blockEnd; p++) {
        datum |= buf[p] << bits;
        bits += 8;
        while (bits >= size) {
          code = datum & mask;
          datum >>= size;
          bits -= size;

          if (code === clear) {
            size = minCode + 1;
            mask = (1 << size) - 1;
            next = eoi + 1;
            oldCode = -1;
            continue;
          }
          if (code === eoi) return op;

          if (oldCode === -1) {
            if (code >= clear) return op;           // corrupt: first code must be a literal
            out[op++] = suffix[code];
            oldCode = code;
            first = code;
            if (op >= npix) return op;
            continue;
          }

          inCode = code;
          top = 0;
          if (code >= next) {                        // KwKwK case
            if (code > next) return op;              // corrupt stream
            stack[top++] = first;
            code = oldCode;
          }
          while (code >= clear) {
            stack[top++] = suffix[code];
            code = prefix[code];
          }
          first = suffix[code];
          stack[top++] = first;

          if (next < 4096) {
            prefix[next] = oldCode;
            suffix[next] = first;
            next++;
            if ((next & mask) === 0 && next < 4096) {
              size++;
              mask = (1 << size) - 1;
            }
          }
          oldCode = inCode;

          while (top > 0 && op < npix) out[op++] = stack[--top];
          if (op >= npix) return op;
        }
      }
    }
    return op;
  }

  /** Row order of an interlaced image: file row -> real row. */
  function interlaceMap(h) {
    var map = new Int32Array(h);
    var starts = [0, 4, 2, 1];
    var steps = [8, 8, 4, 2];
    var n = 0;
    for (var pass = 0; pass < 4; pass++) {
      for (var y = starts[pass]; y < h; y += steps[pass]) map[n++] = y;
    }
    return map;
  }

  /* ----------------------------------------------------------------- open */

  function open(input) {
    var buf = input instanceof Uint8Array ? input : new Uint8Array(input);
    var len = buf.length;

    if (len < 13 || !isGif(buf)) throw fail('This file is not a valid GIF.');

    var width = buf[6] | (buf[7] << 8);
    var height = buf[8] | (buf[9] << 8);
    var flags = buf[10];
    var pos = 13;
    var globalPalette = null;
    if (flags & 0x80) {
      var gSize = 3 * (2 << (flags & 7));
      globalPalette = buf.subarray(pos, Math.min(len, pos + gSize));
      pos += gSize;
    }

    function skipSubBlocks(p) {
      while (p < len) {
        var n = buf[p++];
        if (n === 0) break;
        p += n;
      }
      return Math.min(p, len);
    }

    var frames = [];
    var loop = null;
    var gce = null;

    while (pos < len) {
      var b = buf[pos++];
      if (b === 0x3B) break;                         // trailer

      if (b === 0x21) {                              // extension
        var label = buf[pos++];
        if (label === 0xF9) {                        // graphic control extension
          var size = buf[pos++];
          var packed = buf[pos];
          gce = {
            disposal: (packed >> 2) & 7,
            hasTransparency: !!(packed & 1),
            delayCs: buf[pos + 1] | (buf[pos + 2] << 8),
            transparentIndex: buf[pos + 3]
          };
          pos += size;
          pos = skipSubBlocks(pos);
        } else if (label === 0xFF) {                 // application extension
          var idLen = buf[pos++];
          var id = str(buf, pos, idLen);
          pos += idLen;
          if (id.indexOf('NETSCAPE') === 0 || id.indexOf('ANIMEXTS') === 0) {
            if (buf[pos] >= 3 && buf[pos + 1] === 1) loop = buf[pos + 2] | (buf[pos + 3] << 8);
          }
          pos = skipSubBlocks(pos);
        } else {
          pos = skipSubBlocks(pos);
        }
      } else if (b === 0x2C) {                       // image descriptor
        if (pos + 9 > len) break;
        var f = {
          x: buf[pos] | (buf[pos + 1] << 8),
          y: buf[pos + 2] | (buf[pos + 3] << 8),
          w: buf[pos + 4] | (buf[pos + 5] << 8),
          h: buf[pos + 6] | (buf[pos + 7] << 8),
          interlaced: !!(buf[pos + 8] & 0x40),
          palette: null,
          gce: gce
        };
        var fl = buf[pos + 8];
        pos += 9;
        if (fl & 0x80) {
          var lSize = 3 * (2 << (fl & 7));
          f.palette = buf.subarray(pos, Math.min(len, pos + lSize));
          pos += lSize;
        }
        f.minCode = buf[pos++];
        f.dataStart = pos;
        pos = skipSubBlocks(pos);
        f.dataEnd = pos;
        frames.push(f);
        gce = null;
      }
      // any other byte is stray data – ignore it and carry on
    }

    if (!frames.length) throw fail('This GIF contains no image data.');

    // Some encoders write a 0x0 logical screen; fall back to the frame extents.
    if (!width || !height) {
      frames.forEach(function (f) {
        width = Math.max(width, f.x + f.w);
        height = Math.max(height, f.y + f.h);
      });
    }
    if (!width || !height) throw fail('This GIF has no size information.');

    var delays = frames.map(function (f) {
      var cs = f.gce ? f.gce.delayCs : 0;
      if (cs <= 1) cs = 10;                          // browsers treat 0/1 cs as 100 ms
      return cs * 10;
    });

    /* ---- sequential compositor ---- */
    var canvas = new Uint8ClampedArray(width * height * 4);
    var snapshot = null;
    var prevFrame = null;
    var nextIndex = 0;

    function reset() {
      canvas.fill(0);
      snapshot = null;
      prevFrame = null;
      nextIndex = 0;
    }

    function clearRect(f) {
      var x0 = Math.max(0, f.x), y0 = Math.max(0, f.y);
      var x1 = Math.min(width, f.x + f.w), y1 = Math.min(height, f.y + f.h);
      for (var y = y0; y < y1; y++) {
        canvas.fill(0, (y * width + x0) * 4, (y * width + x1) * 4);
      }
    }

    function next() {
      if (nextIndex >= frames.length) return null;
      var index = nextIndex++;
      var f = frames[index];

      // 1. dispose the previous frame
      if (prevFrame) {
        var pd = prevFrame.gce ? prevFrame.gce.disposal : 0;
        if (pd === 2) clearRect(prevFrame);
        else if (pd === 3 && snapshot) canvas.set(snapshot);
      }
      snapshot = null;

      // 2. remember the canvas if this frame asks to be undone later
      var disposal = f.gce ? f.gce.disposal : 0;
      if (disposal === 3) snapshot = canvas.slice();

      // 3. decode + paint
      var npix = f.w * f.h;
      if (npix > 0 && f.minCode >= 1 && f.minCode <= 11) {
        var indices = new Uint8Array(npix);
        lzwDecode(buf, f.dataStart, f.dataEnd, f.minCode, npix, indices);

        var pal = f.palette || globalPalette;
        var transIdx = f.gce && f.gce.hasTransparency ? f.gce.transparentIndex : -1;
        var rowMap = f.interlaced ? interlaceMap(f.h) : null;

        for (var ry = 0; ry < f.h; ry++) {
          var dy = f.y + (rowMap ? rowMap[ry] : ry);
          if (dy >= height) continue;
          var rowBase = ry * f.w;
          for (var rx = 0; rx < f.w; rx++) {
            var dx = f.x + rx;
            if (dx >= width) break;
            var idx = indices[rowBase + rx];
            if (idx === transIdx) continue;
            var o = (dy * width + dx) * 4;
            var pi = idx * 3;
            if (pal && pi + 2 < pal.length) {
              canvas[o] = pal[pi];
              canvas[o + 1] = pal[pi + 1];
              canvas[o + 2] = pal[pi + 2];
            } else {
              canvas[o] = canvas[o + 1] = canvas[o + 2] = 0;
            }
            canvas[o + 3] = 255;
          }
        }
      }
      prevFrame = f;

      var hasAlpha = false;
      for (var a = 3; a < canvas.length; a += 4) {
        if (canvas[a] !== 255) { hasAlpha = true; break; }
      }

      return { index: index, delay: delays[index], hasAlpha: hasAlpha, rgba: canvas };
    }

    return {
      width: width,
      height: height,
      frameCount: frames.length,
      loop: loop,
      delays: delays,
      reset: reset,
      next: next
    };
  }

  global.GifDecoder = { open: open, isGif: isGif };
})(typeof window !== 'undefined' ? window : globalThis);
