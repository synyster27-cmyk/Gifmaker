/* =========================================================================
 * gifEncoder.js – gif.js wrapper, Blob-based worker setup, render pipeline
 * Exposes a single global: GifEncoder
 *
 * Why the Blob worker?
 *   `new Worker(url)` must be same-origin. gif.js' worker lives on a CDN, so
 *   we fetch its source text (CDNs send CORS headers for fetch) and spawn the
 *   worker from a local blob: URL instead. That avoids cross-origin worker
 *   errors on localhost / Live Server / python http.server.
 * ========================================================================= */
(function (global) {
  'use strict';

  var VERSION = '0.2.0';

  // Android build: the bundled local copies come first so the app works fully
  // offline; CDNs are only a last-resort fallback.
  var LIB_URLS = [
    'js/vendor/gif.js',
    'https://cdn.jsdelivr.net/npm/gif.js@' + VERSION + '/dist/gif.js',
    'https://unpkg.com/gif.js@' + VERSION + '/dist/gif.js'
  ];
  var WORKER_URLS = [
    'js/vendor/gif.worker.js',
    'https://cdn.jsdelivr.net/npm/gif.js@' + VERSION + '/dist/gif.worker.js',
    'https://unpkg.com/gif.js@' + VERSION + '/dist/gif.worker.js'
  ];

  var COMPOSE_WEIGHT = 0.15;      // share of the progress bar used for frame compositing
  var STALL_TIMEOUT_MS = 90000;   // abort if the workers report nothing for this long

  var libPromise = null;
  var workerPromise = null;
  var alphaSupported = false;     // true once both gif.js and its worker carry the alpha patch

  function cancelError() {
    var e = new Error('Rendering cancelled');
    e.cancelled = true;
    return e;
  }

  function nextTick() {
    return new Promise(function (resolve) { setTimeout(resolve, 0); });
  }

  /* ---------- gif.js library loading ---------- */

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { s.remove(); reject(new Error('Failed to load ' + src)); };
      document.head.appendChild(s);
    });
  }

  function ensureLibrary() {
    if (typeof global.GIF === 'function') return Promise.resolve();
    if (libPromise) return libPromise;
    libPromise = (async function () {
      for (var i = 0; i < LIB_URLS.length; i++) {
        try {
          await loadScript(LIB_URLS[i]);
          if (typeof global.GIF === 'function') return;
        } catch (e) { /* try next source */ }
      }
      throw new Error('Could not load the gif.js encoder library. Check your internet connection and reload.');
    })();
    libPromise.catch(function () { libPromise = null; });
    return libPromise;
  }

  /* ---------- worker script → Blob URL ---------- */

  function getWorkerUrl() {
    if (workerPromise) return workerPromise;
    workerPromise = (async function () {
      var lastError = null;
      for (var i = 0; i < WORKER_URLS.length; i++) {
        try {
          var res = await fetch(WORKER_URLS[i], { cache: 'force-cache' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var code = await res.text();
          if (code.length < 1000 || code.indexOf('GIFEncoder') === -1) {
            throw new Error('Unexpected worker script contents');
          }
          alphaSupported = code.indexOf('alphaMode') !== -1 &&
            typeof global.GIF === 'function' && String(global.GIF.prototype.getTask).indexOf('alphaMode') !== -1;
          var blob = new Blob([code], { type: 'application/javascript' });
          return URL.createObjectURL(blob);
        } catch (e) {
          lastError = e;
        }
      }
      throw new Error('Could not load the gif.js worker script (' + (lastError && lastError.message) + '). ' +
        'The bundled copy should have loaded – please reinstall the app.');
    })();
    workerPromise.catch(function () { workerPromise = null; });
    return workerPromise;
  }

  /** Warm everything up in the background so the first render starts instantly. */
  function prewarm() {
    ensureLibrary().then(getWorkerUrl).catch(function () { /* surfaced on render */ });
  }

  function terminateWorkers(gif) {
    ['activeWorkers', 'freeWorkers'].forEach(function (key) {
      (gif[key] || []).forEach(function (w) {
        try { w.terminate(); } catch (e) { /* ignore */ }
      });
      gif[key] = [];
    });
  }

  /**
   * Snap every colour channel to `levels` evenly spaced values (black and white are kept exact).
   * Fewer distinct colours = longer runs for the GIF's LZW compression = a smaller file.
   */
  function reduceColors(ctx, w, h, levels) {
    var lut = new Uint8Array(256);
    for (var v = 0; v < 256; v++) {
      lut[v] = Math.round(Math.round(v * (levels - 1) / 255) * 255 / (levels - 1));
    }
    var img = ctx.getImageData(0, 0, w, h);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      d[i] = lut[d[i]];
      d[i + 1] = lut[d[i + 1]];
      d[i + 2] = lut[d[i + 2]];
    }
    ctx.putImageData(img, 0, 0);
  }

  /**
   * Render a GIF.
   *
   * opts = {
   *   width, height,                 output size in px
   *   sequence: [frameRef, ...],     frames in playback order (repeats allowed)
   *   drawFrame(ctx, frameRef, w, h) paints one finished frame onto ctx
   *   delay,                         ms per frame (default for every frame)
   delayFor(frameRef),            optional: per-frame delay in ms (overrides `delay`)
   transparent,                   true = keep real transparency (needs the bundled, patched
                                  gif.js + worker; silently falls back to opaque otherwise)
   *   quality,                       gif.js sampling (1 = best … 30 = smallest)
   *   colorLevels,                   optional: 2..255 = limit each colour channel to this many
   *                                  values before encoding (smaller files); omit for full colour
   *   repeat,                        0 = forever, -1 = once, n = n extra loops
   *   onProgress(0..1),
   *   signal: { cancelled, onCancel }  optional cancellation handle
   * }
   * Resolves with a Blob (image/gif).
   */
  async function render(opts) {
    var width = opts.width;
    var height = opts.height;
    var sequence = opts.sequence;
    var total = sequence.length;
    var signal = opts.signal || {};
    var onProgress = opts.onProgress || function () {};

    if (!total) throw new Error('There are no frames to encode.');

    await ensureLibrary();
    var workerScript = await getWorkerUrl();
    if (signal.cancelled) throw cancelError();

    // Real alpha needs the patched local worker (see js/vendor). A stock copy from a
    // CDN would flatten transparent pixels to black, so only enable it when supported.
    var alpha = !!opts.transparent && alphaSupported;

    var canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });

    var cores = (navigator.hardwareConcurrency || 2);
    var gif = new global.GIF({
      workers: Math.max(1, Math.min(4, cores)),
      quality: opts.quality,
      width: width,
      height: height,
      workerScript: workerScript,
      repeat: opts.repeat,
      background: '#000000',
      dither: false,
      alphaMode: alpha
    });

    // Phase 1: composite every frame and hand its pixels to gif.js.
    for (var i = 0; i < total; i++) {
      if (signal.cancelled) { terminateWorkers(gif); throw cancelError(); }
      opts.drawFrame(ctx, sequence[i], width, height);
      if (opts.colorLevels >= 2 && opts.colorLevels < 256) reduceColors(ctx, width, height, opts.colorLevels);
      var frameDelay = typeof opts.delayFor === 'function' ? opts.delayFor(sequence[i]) : opts.delay;
      gif.addFrame(ctx, { copy: true, delay: Math.max(20, Math.round(frameDelay)) });
      onProgress(COMPOSE_WEIGHT * ((i + 1) / total));
      if (i % 3 === 2) await nextTick();   // keep the UI responsive
    }

    // Phase 2: encode in web workers.
    return new Promise(function (resolve, reject) {
      var finished = false;
      var stallTimer = null;

      function settle(fn, value) {
        if (finished) return;
        finished = true;
        clearTimeout(stallTimer);
        signal.onCancel = null;
        terminateWorkers(gif);
        fn(value);
      }
      function armStallTimer() {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(function () {
          settle(reject, new Error('Encoding stalled – the browser did not respond. Try fewer frames or a smaller size.'));
        }, STALL_TIMEOUT_MS);
      }

      gif.on('progress', function (p) {
        armStallTimer();
        onProgress(COMPOSE_WEIGHT + (1 - COMPOSE_WEIGHT) * p);
      });
      gif.on('finished', function (blob) {
        onProgress(1);
        settle(resolve, blob);
      });
      gif.on('abort', function () {
        settle(reject, cancelError());
      });

      signal.onCancel = function () { gif.abort(); };

      armStallTimer();
      try {
        gif.render();
      } catch (err) {
        settle(reject, err);
      }
    });
  }

  global.GifEncoder = {
    render: render,
    prewarm: prewarm,
    ensureLibrary: ensureLibrary,
    getWorkerUrl: getWorkerUrl,
    supportsAlpha: function () { return alphaSupported; }
  };
})(window);
