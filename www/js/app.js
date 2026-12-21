/* =========================================================================
 * app.js – UI state, event listeners, timeline management, live preview
 * Depends on: VideoParser, GifEncoder, GifDecoder (gifDecoder.js), ProjectStore (projectStore.js)
 * ========================================================================= */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- consts */
  var MAX_FRAMES_TOTAL = 300;     // hard cap for the timeline
  var MAX_FRAMES_EXTRACT = 200;   // hard cap for a single video extraction
  var MAX_IMAGE_DIM = 1600;       // uploaded images are downscaled to this
  var MIN_OUT = 16;
  var MAX_OUT = 1920;
  var MAX_TEXTS = 10;
  var DEFAULT_OUT_MAX_SIDE = 480; // initial output size is fitted into this box

  var MAX_GIF_PIXELS = 60e6;      // memory budget for decoded GIF frames (w*h*frames)
  var AUTOSAVE_DELAY = 1500;      // ms of quiet before the draft is written
  var DOC_VERSION = 1;
  var DEFAULT_PROJECT_NAME = 'Untitled project';
  var SESSION = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

  var IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  var VIDEO_TYPES = ['video/mp4', 'video/webm'];
  var IMAGE_EXT = /\.(png|jpe?g|webp)$/i;
  var GIF_EXT = /\.gif$/i;
  var VIDEO_EXT = /\.(mp4|webm)$/i;

  var SUPPORTS_CTX_FILTER = (function () {
    try {
      return 'filter' in document.createElement('canvas').getContext('2d');
    } catch (e) {
      return false;
    }
  })();

  /* ------------------------------------------------------------------ DOM */
  function $(id) { return document.getElementById(id); }
  var el = {};
  [
    'dropZone', 'fileInput', 'videoPanel', 'videoPreview', 'vidStart', 'vidEnd', 'vidFps', 'vidReplace',
    'btnExtract', 'vidInfo', 'extractProgressWrap', 'extractProgress', 'extractProgressText',
    'previewCanvas', 'emptyPreview', 'btnPlay', 'previewInfo', 'timeline', 'frameCount', 'btnClearFrames',
    'btnReset', 'outW', 'outH', 'btnLock', 'fitMode', 'bgColor', 'delay', 'delayLabel', 'fpsLabel',
    'loopMode', 'loopCount', 'direction', 'filterGroup', 'brightness', 'brightnessLabel', 'brightnessWrap',
    'txtContent', 'txtX', 'txtY', 'txtXLabel', 'txtYLabel',
    'btnTextStyle', 'toolText', 'textSheet', 'tsCancel', 'tsOk', 'tsText', 'tsLetter', 'tsLetterVal', 'tsLine', 'tsLineVal',
    'tsStrokeW', 'tsStrokeWVal', 'tsPad', 'tsPadVal', 'tsNoFill', 'tsSize', 'tsSizeVal', 'tsFonts', 'tsBold', 'tsColors',
    'tsSwatches', 'tsOpacity', 'tsOpacityFill', 'tsPicker', 'tsPickerCanvas', 'tsPickerDot', 'tsNative', 'tsRecent', 'tsRecentEmpty',
    'compressSummary', 'btnCompressOpen', 'toolCompress', 'compressModal', 'cmpBackdrop', 'cmpRes', 'cmpResVal',
    'cmpResSlider', 'cmpQ', 'cmpQVal', 'cmpQSlider', 'cmpRepeat', 'cmpCancel', 'cmpOk', 'btnGenerate', 'renderProgressWrap', 'renderProgress', 'renderProgressText',
    'resultPanel', 'resultImg', 'resultDims', 'resultSize', 'btnDownload', 'toast',
    'toolDuration', 'toolFps', 'toolSpeed', 'toolResizePanel', 'toolWidth', 'toolHeight', 'toolLock',
    'toolRotate', 'toolResize', 'toolReset', 'toolSpeedButton',
    'bgTransparent', 'keepTiming', 'keepTimingWrap', 'timingHint',
    'projectStatus', 'btnProjects', 'btnSave', 'projectsModal', 'projectsClose', 'projectName',
    'btnSaveProject', 'btnSaveAs', 'projectList', 'btnNewProject',
    'recoverModal', 'recoverInfo', 'btnRecover', 'btnDiscardDraft',
    'trimPanel', 'trimPlay', 'trimPlayIcon', 'trimNow', 'trimSetStart', 'trimSetEnd', 'trimStartMinus',
    'trimStartPlus', 'trimStartVal', 'trimEndMinus', 'trimEndPlus', 'trimEndVal', 'trimLen', 'trimStrip',
    'btnVideo', 'videoNote', 'imgFormat', 'btnFrame', 'btnZip', 'otherProgressWrap', 'otherProgress', 'otherProgressText',
    'txtTimed', 'txtTimeWrap', 'txtStartT', 'txtEndT', 'txtStartPlay', 'txtEndPlay', 'txtDelete', 'textLayers',
    'trimThumbs', 'trimDimL', 'trimDimR', 'trimWin', 'trimHandleL', 'trimHandleR', 'trimHead', 'trimInfo', 'trimReset'
  ].forEach(function (id) { el[id] = $(id); });

  var previewCtx = el.previewCanvas.getContext('2d');

  /* ---------------------------------------------------------------- state */
  var state = {
    frames: [],            // { id, source: HTMLCanvasElement, thumb: dataURL, label }
    nextId: 1,
    currentIdx: 0,         // frame shown in the preview when paused
    playing: false,
    playTimer: null,
    seqPos: 0,
    lock: true,
    ratio: 16 / 9,
    rotation: 0,
    initialSettings: { w: 480, h: 270, delay: 100 },
    dimsTouched: false,
    filter: 'none',
    video: null,           // { video, url, duration, width, height, name }
    previewUrl: null,
    extracting: false,
    cancelExtract: false,
    rendering: false,
    renderSignal: null,
    resultUrl: null,
    resultBlob: null,
    resultName: 'animation.gif',
    // per-frame timing (imported GIFs): frame.delay is in ms at the base speed
    usePerFrame: false,
    baseDelay: 100,
    srcCounter: 1,
    blobCache: {},         // srcId -> PNG Blob (what gets written to storage)
    importing: false,
    // projects
    projectId: null,
    projectName: DEFAULT_PROJECT_NAME,
    createdAt: null,
    savedSig: null,        // signature of the last explicitly saved state
    draftSig: null,        // signature of the last autosaved state
    lastAutosave: null,
    autosaveArmed: false,
    trim: null,            // { startId, endId } (inclusive) or null = whole animation
    exporting: false,
    cancelExport: false,
    compressQ: 70,        // Compress dialog quality 1..100 (see qualityToSampler / qualityToColorLevels)
    texts: [],             // text layers (see newLayer)
    selText: 0
  };

  /* ---------------------------------------------------------------- utils */
  var toastTimer = null;
  function toast(message, type, ms) {
    el.toast.textContent = message;
    el.toast.className = 'toast ' + (type || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.add('hidden'); }, ms || 4000);
  }

  function clampInt(value, min, max, fallback) {
    var n = parseInt(value, 10);
    if (isNaN(n)) n = fallback;
    return Math.min(max, Math.max(min, n));
  }

  function clampNum(value, min, max, fallback) {
    var n = parseFloat(value);
    if (isNaN(n)) n = fallback;
    return Math.min(max, Math.max(min, n));
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function isImageFile(f) {
    return IMAGE_TYPES.indexOf(f.type) !== -1 || (!f.type && IMAGE_EXT.test(f.name));
  }
  function isGifFile(f) {
    return f.type === 'image/gif' || (!f.type && GIF_EXT.test(f.name));
  }
  function isVideoFile(f) {
    return VIDEO_TYPES.indexOf(f.type) !== -1 || (!f.type && VIDEO_EXT.test(f.name));
  }

  /* ------------------------------------------------------------ settings */
  /** Compress-dialog quality (1..100) -> gif.js sampling factor (1 = best palette … 30 = fastest/roughest). 70 -> 10. */
  function qualityToSampler(q) {
    return clampInt(Math.round(1 + (100 - q) * 0.29), 1, 30, 10);
  }
  /** Quality below 70 also limits the colours per channel (256 = untouched), which shrinks the file a lot. */
  function qualityToColorLevels(q) {
    if (q >= 70) return 256;
    return clampInt(Math.round(6 + (q / 69) * 58), 6, 64, 64);
  }

  function getSettings() {
    return {
      w: clampInt(el.outW.value, MIN_OUT, MAX_OUT, 480),
      h: clampInt(el.outH.value, MIN_OUT, MAX_OUT, 270),
      rotation: state.rotation,
      delay: clampInt(el.delay.value, 20, 1000, 100),
      direction: el.direction.value,
      loopMode: el.loopMode.value,
      loopCount: clampInt(el.loopCount.value, 1, 100, 1),
      filter: state.filter,
      brightness: clampInt(el.brightness.value, 50, 200, 130),
      fit: el.fitMode.value,
      bg: el.bgColor.value || '#000000',
      bgTransparent: !!el.bgTransparent.checked,
      compressQ: state.compressQ,
      quality: qualityToSampler(state.compressQ),
      colorLevels: qualityToColorLevels(state.compressQ),
      textAnim: state.textAnim || 'none',
      texts: state.texts.map(function (L) { return Object.assign({}, L); })
    };
  }

  /* ------------------------------------------------------- sequence logic */
  /** Trim range as frame indices (inclusive). The whole timeline when nothing is trimmed. */
  function trimRange() {
    var n = state.frames.length;
    if (!n || !state.trim) return { s: 0, e: n - 1 };
    var s = -1, e = -1;
    state.frames.forEach(function (f, i) {
      if (f.id === state.trim.startId) s = i;
      if (f.id === state.trim.endId) e = i;
    });
    if (s < 0) s = 0;
    if (e < 0) e = n - 1;
    if (s > e) { s = 0; e = n - 1; }
    return { s: s, e: e };
  }

  /** Frame indices in playback order: trimmed range + direction. */
  function playOrder(direction) {
    var r = trimRange();
    return buildSequence(r.e - r.s + 1, direction).map(function (i) { return i + r.s; });
  }

  function buildSequence(n, direction) {
    var idx = [];
    for (var i = 0; i < n; i++) idx.push(i);
    if (direction === 'reverse') return idx.reverse();
    if (direction === 'pingpong' && n > 2) {
      // 0,1,2,3,2,1  (endpoints are not doubled, so the loop is seamless)
      return idx.concat(idx.slice(1, -1).reverse());
    }
    return idx;
  }

  /**
   * Effective delay (ms) of one frame. Uniform mode: the slider value. Per-frame mode
   * (imported GIF timing): the frame's own delay, scaled by slider / base so the
   * Speed tool still speeds the whole animation up or down.
   */
  function frameDelay(frame, s) {
    if (!state.usePerFrame) return s.delay;
    var base = state.baseDelay || s.delay;
    var d = (frame && frame.delay != null ? frame.delay : base) * s.delay / base;
    return Math.min(20000, Math.max(20, Math.round(d)));
  }

  /* ----------------------------------------------------------- compositor */
  var CSS_FILTERS = {
    none: function () { return 'none'; },
    grayscale: function () { return 'grayscale(1)'; },
    sepia: function () { return 'sepia(1)'; },
    contrast: function () { return 'contrast(1.6)'; },
    brightness: function (s) { return 'brightness(' + (s.brightness / 100) + ')'; }
  };

  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  // Pixel-level fallback for browsers whose canvas has no ctx.filter (e.g. Safari).
  function applyPixelFilter(ctx, rect, s) {
    var cw = ctx.canvas.width;
    var ch = ctx.canvas.height;
    var x0 = Math.max(0, Math.floor(rect.x));
    var y0 = Math.max(0, Math.floor(rect.y));
    var x1 = Math.min(cw, Math.ceil(rect.x + rect.w));
    var y1 = Math.min(ch, Math.ceil(rect.y + rect.h));
    var w = x1 - x0;
    var h = y1 - y0;
    if (w <= 0 || h <= 0) return;

    var img = ctx.getImageData(x0, y0, w, h);
    var d = img.data;
    var i, r, g, b, lum;
    var f = s.filter;
    var k = s.brightness / 100;

    for (i = 0; i < d.length; i += 4) {
      r = d[i]; g = d[i + 1]; b = d[i + 2];
      if (f === 'grayscale') {
        lum = 0.299 * r + 0.587 * g + 0.114 * b;
        d[i] = d[i + 1] = d[i + 2] = lum;
      } else if (f === 'sepia') {
        d[i]     = clamp255(0.393 * r + 0.769 * g + 0.189 * b);
        d[i + 1] = clamp255(0.349 * r + 0.686 * g + 0.168 * b);
        d[i + 2] = clamp255(0.272 * r + 0.534 * g + 0.131 * b);
      } else if (f === 'contrast') {
        d[i]     = clamp255((r - 128) * 1.6 + 128);
        d[i + 1] = clamp255((g - 128) * 1.6 + 128);
        d[i + 2] = clamp255((b - 128) * 1.6 + 128);
      } else if (f === 'brightness') {
        d[i]     = clamp255(r * k);
        d[i + 1] = clamp255(g * k);
        d[i + 2] = clamp255(b * k);
      }
    }
    ctx.putImageData(img, x0, y0);
  }

  /** Width of one line, including letter spacing (px between characters). */
  function lineWidth(ctx, str, ls) {
    var w = ctx.measureText(str).width;
    return ls ? w + ls * Math.max(0, Array.from(str).length - 1) : w;
  }

  function wrapLines(ctx, text, maxWidth, ls) {
    var out = [];
    text.split('\n').forEach(function (paragraph) {
      var words = paragraph.split(/\s+/).filter(Boolean);
      if (!words.length) { out.push(''); return; }
      var line = words[0];
      for (var i = 1; i < words.length; i++) {
        var test = line + ' ' + words[i];
        if (lineWidth(ctx, test, ls) <= maxWidth) {
          line = test;
        } else {
          out.push(line);
          line = words[i];
        }
      }
      out.push(line);
    });
    return out;
  }

  var TEXT_FONTS = {
    impact: { label: 'Impact', stack: 'Impact, "Arial Black", "Helvetica Neue", Arial, sans-serif' },
    sans:   { label: 'Sans',   stack: 'Roboto, "Helvetica Neue", Arial, sans-serif' },
    serif:  { label: 'Serif',  stack: 'Georgia, "Times New Roman", serif' },
    mono:   { label: 'Mono',   stack: '"Courier New", Courier, monospace' },
    hand:   { label: 'Hand',   stack: '"Comic Sans MS", "Comic Neue", cursive' }
  };

  function rgba(hex, pct) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + (pct / 100) + ')';
  }

  function newLayer(o) {
    o = o || {};
    function hex(v, d) { return /^#[0-9a-f]{6}$/i.test(v) ? v : d; }
    function ms(v) { return v == null || isNaN(parseFloat(v)) ? null : Math.max(0, Math.round(parseFloat(v))); }
    var L = {
      content: String(o.content || '').slice(0, 120),
      size: clampInt(o.size, 8, 300, 36),
      color: hex(o.color, '#ffffff'),
      stroke: hex(o.stroke, '#000000'),
      strokeW: clampInt(o.strokeW, 0, 20, 4),
      colorA: clampInt(o.colorA, 0, 100, 100),      // opacity %, text fill
      strokeA: clampInt(o.strokeA, 0, 100, 100),    // opacity %, outline
      bg: /^#[0-9a-f]{6}$/i.test(o.bg) ? o.bg : null,   // background box behind the text (null = none)
      bgA: clampInt(o.bgA, 0, 100, 100),
      bgPad: clampInt(o.bgPad, 0, 60, 25),          // background padding, % of font size
      letterSpacing: clampInt(o.letterSpacing, 0, 30, 0),   // px
      lineSpacing: clampInt(o.lineSpacing, 8, 25, 10),      // tenths of the default line height
      font: TEXT_FONTS[o.font] ? o.font : 'impact',
      bold: o.bold == null ? true : !!o.bold,
      x: clampInt(o.x, 0, 100, 50),
      y: clampInt(o.y, 0, 100, 88),
      start: ms(o.start),
      end: ms(o.end)
    };
    if (L.start == null || L.end == null) { L.start = null; L.end = null; }
    else if (L.end < L.start + 100) L.end = L.start + 100;
    return L;
  }

  /** Lay one text layer out in a w x h logical canvas. ctx font state is set as a side effect. */
  function layerBox(ctx, w, h, t) {
    ctx.font = (t.bold ? 'bold ' : '') + t.size + 'px ' + TEXT_FONTS[t.font].stack;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var ls = t.letterSpacing;
    var lines = wrapLines(ctx, t.content.trim(), w * 0.94, ls);
    var lineHeight = t.size * 1.18 * (t.lineSpacing / 10);
    var tw = 0;
    lines.forEach(function (l) { tw = Math.max(tw, lineWidth(ctx, l, ls)); });
    var cx = (t.x / 100) * w;
    var cy = (t.y / 100) * h;
    var th = (lines.length - 1) * lineHeight + t.size * 1.18;
    return {
      lines: lines, lineHeight: lineHeight, cx: cx, cy: cy,
      top: cy - ((lines.length - 1) * lineHeight) / 2,
      x0: cx - tw / 2, x1: cx + tw / 2, y0: cy - th / 2, y1: cy + th / 2
    };
  }

  function layerVisibleAt(L, timeMs) {
    if (!L.content.trim()) return false;
    return L.start == null || (timeMs >= L.start && timeMs < L.end);
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /** Stroke or fill one line; with letter spacing the characters are placed one by one. */
  function paintLine(ctx, line, cx, y, ls, stroke) {
    if (!ls) {
      if (stroke) ctx.strokeText(line, cx, y); else ctx.fillText(line, cx, y);
      return;
    }
    var chars = Array.from(line);
    var x = cx - lineWidth(ctx, line, ls) / 2;
    ctx.textAlign = 'left';
    chars.forEach(function (c) {
      if (stroke) ctx.strokeText(c, x, y); else ctx.fillText(c, x, y);
      x += ctx.measureText(c).width + ls;
    });
    ctx.textAlign = 'center';
  }

  function drawText(ctx, w, h, t) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    var box = layerBox(ctx, w, h, t);
    if (t.bg && t.bgA > 0) {
      var pad = t.size * t.bgPad / 100;
      ctx.fillStyle = rgba(t.bg, t.bgA);
      roundRect(ctx, box.x0 - pad, box.y0 - pad * 0.6, box.x1 - box.x0 + pad * 2, box.y1 - box.y0 + pad * 1.2, Math.min(pad * 1.2, t.size * 0.4));
      ctx.fill();
    }
    box.lines.forEach(function (line, i) {
      var y = box.top + i * box.lineHeight;
      if (t.strokeW > 0 && t.strokeA > 0) {
        ctx.lineWidth = t.strokeW * 2;      // half of the stroke is hidden under the fill
        ctx.strokeStyle = rgba(t.stroke, t.strokeA);
        paintLine(ctx, line, box.cx, y, t.letterSpacing, true);
      }
      if (t.colorA > 0) {
        ctx.fillStyle = rgba(t.color, t.colorA);
        paintLine(ctx, line, box.cx, y, t.letterSpacing, false);
      }
    });
    ctx.restore();
  }

  /** Whole cycles across the trimmed range, so the loop has no jump. */
  function animateText(ctx, w, h, t, s, time) {
    var st = frameStarts(s), r = trimRange(), total = st[r.e + 1] - st[r.s] || 1;
    var p = ((time - st[r.s]) / total * Math.max(1, Math.round(total / 1000))) % 1;
    if (s.textAnim === 'fade') ctx.globalAlpha = 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
    if (s.textAnim === 'bounce') ctx.translate(0, -Math.abs(Math.sin(2 * Math.PI * p)) * h * 0.08);
    if (s.textAnim === 'slide') ctx.translate(-w * Math.max(0, 1 - p * 2), 0);
    if (s.textAnim === 'pulse') {
      var b = layerBox(ctx, w, h, t), y = (b.top + h / 2) / 2, k = 1 + 0.15 * Math.sin(2 * Math.PI * p);
      ctx.translate(b.cx, y); ctx.scale(k, k); ctx.translate(-b.cx, -y);
    }
  }

  /** Start time (ms, Trim-panel clock) of every frame, for the current speed settings. */
  function frameStarts(s) {
    var cum = [0];
    state.frames.forEach(function (f, i) { cum.push(cum[i] + frameDelay(f, s)); });
    return cum;
  }

  /** Paint one finished output frame (background + image + filter + text). */
  function drawComposite(ctx, frame, w, h, s, timeMs) {
    var src = frame.source;
    var rotated = Math.abs(s.rotation % 180) === 90;
    var logicalW = rotated ? h : w;
    var logicalH = rotated ? w : h;
    var sw = src.width;
    var sh = src.height;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.translate(w / 2, h / 2);
    ctx.rotate((s.rotation || 0) * Math.PI / 180);
    ctx.translate(-logicalW / 2, -logicalH / 2);
    if (s.bgTransparent) {
      ctx.clearRect(0, 0, logicalW, logicalH);
    } else {
      ctx.fillStyle = s.bg;
      ctx.fillRect(0, 0, logicalW, logicalH);
    }

    var sx = 0, sy = 0, srcW = sw, srcH = sh;
    var dx = 0, dy = 0, dw = logicalW, dh = logicalH;

    if (s.fit === 'contain') {
      var rc = Math.min(logicalW / sw, logicalH / sh);
      dw = sw * rc; dh = sh * rc;
      dx = (logicalW - dw) / 2; dy = (logicalH - dh) / 2;
    } else if (s.fit === 'cover') {
      var rv = Math.max(logicalW / sw, logicalH / sh);
      srcW = logicalW / rv; srcH = logicalH / rv;
      sx = (sw - srcW) / 2; sy = (sh - srcH) / 2;
    } // 'stretch' keeps the defaults

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    var useCssFilter = SUPPORTS_CTX_FILTER && s.filter !== 'none';
    if (useCssFilter) ctx.filter = CSS_FILTERS[s.filter](s);
    ctx.drawImage(src, sx, sy, srcW, srcH, dx, dy, dw, dh);
    if (useCssFilter) ctx.filter = 'none';

    if (!SUPPORTS_CTX_FILTER && s.filter !== 'none') {
      applyPixelFilter(ctx, { x: dx, y: dy, w: dw, h: dh }, s);
    }

    s.texts.forEach(function (L) {
      if (!layerVisibleAt(L, timeMs || 0)) return;
      ctx.save();
      if (s.textAnim && s.textAnim !== 'none') animateText(ctx, logicalW, logicalH, L, s, timeMs || 0);
      drawText(ctx, logicalW, logicalH, L);
      ctx.restore();
    });
    ctx.restore();
  }

  /* -------------------------------------------------------------- preview */
  var previewRaf = false;
  function refreshPreview() {
    if (previewRaf) return;
    previewRaf = true;
    requestAnimationFrame(function () {
      previewRaf = false;
      drawCurrentFrame();
      updatePreviewInfo();
      updateCompressSummary();
      renderTrim();
      el.previewCanvas.style.touchAction = state.texts.some(function (L) { return L.content.trim(); }) ? 'none' : '';
    });
  }

  function sizePreviewCanvas(s) {
    if (el.previewCanvas.width !== s.w) el.previewCanvas.width = s.w;
    if (el.previewCanvas.height !== s.h) el.previewCanvas.height = s.h;
  }

  function drawFrameIndex(idx, s) {
    var frame = state.frames[idx];
    if (!frame) return;
    sizePreviewCanvas(s);
    drawComposite(previewCtx, frame, s.w, s.h, s, frameStarts(s)[idx]);
  }

  function drawCurrentFrame() {
    var s = getSettings();
    sizePreviewCanvas(s);
    if (!state.frames.length) {
      previewCtx.clearRect(0, 0, s.w, s.h);
      el.emptyPreview.classList.remove('hidden');
      return;
    }
    el.emptyPreview.classList.add('hidden');
    if (state.currentIdx >= state.frames.length) state.currentIdx = state.frames.length - 1;
    drawFrameIndex(state.currentIdx, s);
    highlightCurrent(state.currentIdx);
  }

  function updatePreviewInfo() {
    var s = getSettings();
    var n = state.frames.length;
    if (!n) { el.previewInfo.textContent = ''; return; }
    var order = playOrder(s.direction);
    var seqLen = order.length;
    var totalMs = 0;
    order.forEach(function (i) { totalMs += frameDelay(state.frames[i], s); });
    var seconds = totalMs / 1000;
    el.previewInfo.textContent = s.w + '×' + s.h + ' · ' + seqLen + ' frames · ' + seconds.toFixed(2) + 's per loop';
    if (el.toolDuration) { var totalCs = Math.round(seconds * 100); var mm = Math.floor(totalCs / 6000); var ss = Math.floor((totalCs % 6000) / 100); el.toolDuration.textContent = 'Duration ' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0'); el.toolFps.textContent = (seqLen * 1000 / totalMs).toFixed(1) + ' fps'; }
  }

  function highlightCurrent(idx) {
    if (edHead) edHead(idx);
    var cards = el.timeline.querySelectorAll('.frame-card');
    for (var i = 0; i < cards.length; i++) {
      cards[i].classList.toggle('current', i === idx);
    }
    updatePlayhead();
  }

  function tick() {
    if (!state.playing) return;
    var started = performance.now();
    var s = getSettings();
    var seq = playOrder(s.direction);
    if (!seq.length) { stop(); return; }
    if (state.seqPos >= seq.length) state.seqPos = 0;

    var idx = seq[state.seqPos];
    state.currentIdx = idx;
    drawFrameIndex(idx, s);
    highlightCurrent(idx);
    state.seqPos++;

    var spent = performance.now() - started;
    state.playTimer = setTimeout(tick, Math.max(0, frameDelay(state.frames[idx], s) - spent));
  }

  function play() {
    if (!state.frames.length) {
      toast('Add some frames first – drop images or a video above.', 'warn');
      return;
    }
    if (state.playing) return;
    state.playing = true;
    state.seqPos = 0;
    el.btnPlay.innerHTML = '&#10074;&#10074; Pause';
    el.trimPlayIcon.innerHTML = '&#10074;&#10074;';
    el.emptyPreview.classList.add('hidden');
    tick();
  }

  function stop() {
    state.playing = false;
    clearTimeout(state.playTimer);
    state.playTimer = null;
    el.btnPlay.innerHTML = '&#9654; Play';
    el.trimPlayIcon.innerHTML = '&#9654;';
  }

  function togglePlay() {
    if (state.playing) stop(); else play();
  }

  /* ---------------------------------------------------------- trim workspace
   * Time-based: the strip spans the whole animation (each frame as wide as its
   * on-screen delay). Handles / steppers / Set Start / Set End snap to frame
   * boundaries. Trimming is non-destructive and applies to preview + export. */
  function fmtClock(ms) {
    var t = Math.max(0, Math.round(ms / 100));             // tenths of a second
    var m = Math.floor(t / 600);
    var sec = Math.floor((t % 600) / 10);
    return String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0') + '.' + (t % 10);
  }

  /** cum[i] = start time of frame i in ms; cum[n] = total length. */
  function trimModel() {
    var s = getSettings();
    var cum = [0];
    state.frames.forEach(function (f, i) { cum.push(cum[i] + frameDelay(f, s)); });
    return { cum: cum, total: cum[cum.length - 1], n: state.frames.length };
  }

  function frameAtTime(m, t) {                              // frame playing at time t
    var lo = 0, hi = m.n - 1;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (m.cum[mid] <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  function nearestBoundary(m, t) {                          // frame boundary 0..n closest to t
    var b = 0, best = Infinity;
    for (var i = 0; i <= m.n; i++) {
      var d = Math.abs(m.cum[i] - t);
      if (d < best) { best = d; b = i; }
    }
    return b;
  }

  function setTrim(s, e) {
    var n = state.frames.length;
    s = Math.max(0, Math.min(s, n - 1));
    e = Math.max(s, Math.min(e, n - 1));
    var next = (s <= 0 && e >= n - 1) ? null : { startId: state.frames[s].id, endId: state.frames[e].id };
    var cur = trimRange();
    if (cur.s === s && cur.e === e) return;
    state.trim = next;
    if (state.currentIdx < s || state.currentIdx > e) state.currentIdx = s;
    state.seqPos = 0;
    renderTimeline();
    refreshPreview();
    markChanged();
  }

  var trimThumbSig = '';
  function renderTrim() {
    var n = state.frames.length;
    el.trimPanel.classList.toggle('hidden', n < 2);
    if (n < 2) return;
    var m = trimModel();
    var r = trimRange();
    var a = m.cum[r.s] / m.total * 100;
    var b = m.cum[r.e + 1] / m.total * 100;

    el.trimWin.style.left = a + '%';
    el.trimWin.style.width = (b - a) + '%';
    el.trimDimL.style.left = '0';
    el.trimDimL.style.width = a + '%';
    el.trimDimR.style.left = b + '%';
    el.trimDimR.style.right = '0';
    el.trimStartVal.textContent = fmtClock(m.cum[r.s]);
    el.trimEndVal.textContent = fmtClock(m.cum[r.e + 1]);
    el.trimLen.textContent = ((m.cum[r.e + 1] - m.cum[r.s]) / 1000).toFixed(1) + 's';
    el.trimInfo.textContent = (r.e - r.s + 1) + ' of ' + n + ' frames in range';

    // filmstrip: evenly spaced samples across the time axis
    var count = Math.max(4, Math.min(12, Math.round((el.trimStrip.clientWidth || 300) / 52)));
    var picks = [];
    for (var k = 0; k < count; k++) picks.push(frameAtTime(m, (k + 0.5) / count * m.total));
    var sig = picks.map(function (i) { return state.frames[i].id; }).join(',');
    if (sig !== trimThumbSig) {
      trimThumbSig = sig;
      el.trimThumbs.innerHTML = '';
      picks.forEach(function (i) {
        var img = document.createElement('img');
        img.src = state.frames[i].thumb;
        img.alt = '';
        el.trimThumbs.appendChild(img);
      });
    }
    updatePlayhead();
  }

  function updatePlayhead() {
    var n = state.frames.length;
    if (n < 2 || el.trimPanel.classList.contains('hidden')) return;
    var m = trimModel();
    var i = Math.min(state.currentIdx, n - 1);
    el.trimHead.style.left = (m.cum[i] / m.total * 100) + '%';
    el.trimNow.textContent = fmtClock(m.cum[i]);
  }

  function stepTrim(which, dir) {
    var n = state.frames.length;
    if (n < 2) return;
    var m = trimModel();
    var r = trimRange();
    if (which === 'start') {
      var b = nearestBoundary(m, m.cum[r.s] + dir * 100);
      if (b === r.s) b = r.s + dir;                         // always move at least one frame
      setTrim(Math.min(b, r.e), r.e);
    } else {
      var t = nearestBoundary(m, m.cum[r.e + 1] + dir * 100);
      if (t === r.e + 1) t = r.e + 1 + dir;
      setTrim(r.s, Math.max(t - 1, r.s));
    }
  }

  function trimDrag(node, onMove) {
    node.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      node.setPointerCapture(e.pointerId);
      function move(ev) {
        var rect = el.trimStrip.getBoundingClientRect();
        var frac = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
        onMove(frac);
      }
      function up() {
        node.removeEventListener('pointermove', move);
        node.removeEventListener('pointerup', up);
        node.removeEventListener('pointercancel', up);
      }
      node.addEventListener('pointermove', move);
      node.addEventListener('pointerup', up);
      node.addEventListener('pointercancel', up);
      move(e);
    });
  }

  function bindTrim() {
    trimDrag(el.trimHandleL, function (f) {
      var m = trimModel(), r = trimRange();
      setTrim(Math.min(nearestBoundary(m, f * m.total), r.e), r.e);
    });
    trimDrag(el.trimHandleR, function (f) {
      var m = trimModel(), r = trimRange();
      setTrim(r.s, Math.max(nearestBoundary(m, f * m.total) - 1, r.s));
    });
    trimDrag(el.trimStrip, function (f) {                   // drag on the strip = scrub the playhead
      var m = trimModel();
      stop();
      state.currentIdx = frameAtTime(m, Math.min(f * m.total, m.total - 1));
      state.seqPos = 0;
      drawCurrentFrame();
    });
    el.trimStartMinus.addEventListener('click', function () { stepTrim('start', -1); });
    el.trimStartPlus.addEventListener('click', function () { stepTrim('start', 1); });
    el.trimEndMinus.addEventListener('click', function () { stepTrim('end', -1); });
    el.trimEndPlus.addEventListener('click', function () { stepTrim('end', 1); });
    el.trimSetStart.addEventListener('click', function () { var r = trimRange(); setTrim(Math.min(state.currentIdx, r.e), r.e); });
    el.trimSetEnd.addEventListener('click', function () { var r = trimRange(); setTrim(r.s, Math.max(state.currentIdx, r.s)); });
    el.trimReset.addEventListener('click', function () { setTrim(0, state.frames.length - 1); });
    el.trimPlay.addEventListener('click', togglePlay);
  }

  /* ------------------------------------------------------------ text layers */
  var measureCtx = document.createElement('canvas').getContext('2d');

  function selLayer() { return state.texts[state.selText] || state.texts[0]; }

  function renderLayerChips() {
    el.textLayers.innerHTML = '';
    state.texts.forEach(function (L, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip' + (i === state.selText ? ' active' : '');
      b.textContent = L.content.trim().slice(0, 14) || ('Text ' + (i + 1));
      b.addEventListener('click', function () { selectLayer(i); });
      el.textLayers.appendChild(b);
    });
    if (state.texts.length < MAX_TEXTS) {
      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'chip add';
      add.textContent = '+ Add text';
      add.addEventListener('click', function () {
        state.texts.push(newLayer({ y: 50 }));
        selectLayer(state.texts.length - 1);
        el.txtContent.focus();
      });
      el.textLayers.appendChild(add);
    }
    el.txtDelete.textContent = state.texts.length > 1 ? 'Delete this text' : 'Clear text';
  }

  function selectLayer(i) {
    state.selText = Math.max(0, Math.min(i, state.texts.length - 1));
    loadLayerIntoInputs();
    renderLayerChips();
    refreshPreview();
  }

  function loadLayerIntoInputs() {
    var L = selLayer();
    el.txtContent.value = L.content;
    el.txtX.value = L.x;
    el.txtY.value = L.y;
    el.txtXLabel.textContent = L.x + '%';
    el.txtYLabel.textContent = L.y + '%';
    var timed = L.start != null;
    el.txtTimed.checked = timed;
    el.txtTimeWrap.classList.toggle('hidden', !timed);
    el.txtStartT.value = timed ? (L.start / 1000).toFixed(1) : '';
    el.txtEndT.value = timed ? (L.end / 1000).toFixed(1) : '';
  }

  function writeLayerFromInputs() {
    var n = newLayer(Object.assign({}, selLayer(), { content: el.txtContent.value, x: el.txtX.value, y: el.txtY.value }));
    state.texts[state.selText] = n;
    el.txtXLabel.textContent = n.x + '%';
    el.txtYLabel.textContent = n.y + '%';
  }

  function setLayerTime(start, end) {
    var L = selLayer();
    var next = newLayer(Object.assign({}, L, { start: start, end: end }));
    state.texts[state.selText] = next;
    loadLayerIntoInputs();
    refreshPreview();
    markChanged();
  }

  function currentFrameTimes() {
    var m = trimModel();
    var i = Math.min(state.currentIdx, Math.max(0, m.n - 1));
    return { start: m.cum[i] || 0, end: m.cum[i + 1] || m.total, total: m.total };
  }

  /** Pointer position on the preview canvas -> logical (un-rotated) canvas coordinates. */
  function toLogical(e, s) {
    var rect = el.previewCanvas.getBoundingClientRect();
    var px = (e.clientX - rect.left) / rect.width * s.w;
    var py = (e.clientY - rect.top) / rect.height * s.h;
    var rotated = Math.abs(s.rotation % 180) === 90;
    var lw = rotated ? s.h : s.w;
    var lh = rotated ? s.w : s.h;
    var a = -(s.rotation || 0) * Math.PI / 180;
    var dx = px - s.w / 2, dy = py - s.h / 2;
    return { x: dx * Math.cos(a) - dy * Math.sin(a) + lw / 2, y: dx * Math.sin(a) + dy * Math.cos(a) + lh / 2, lw: lw, lh: lh };
  }

  function bindText() {
    ['txtContent', 'txtX', 'txtY'].forEach(function (id) {
      el[id].addEventListener('input', function () {
        writeLayerFromInputs();
        if (id === 'txtContent') renderLayerChips();
        refreshPreview();
      });
    });

    el.txtTimed.addEventListener('change', function () {
      if (el.txtTimed.checked) {
        var t = currentFrameTimes();
        setLayerTime(t.start, Math.max(t.total, t.start + 100));
      } else {
        setLayerTime(null, null);
      }
    });
    function readTimes() {
      var a = parseFloat(el.txtStartT.value), b = parseFloat(el.txtEndT.value);
      if (isNaN(a) || isNaN(b)) return;
      setLayerTime(Math.round(a * 1000), Math.round(b * 1000));
    }
    el.txtStartT.addEventListener('change', readTimes);
    el.txtEndT.addEventListener('change', readTimes);
    el.txtStartPlay.addEventListener('click', function () {
      var L = selLayer(), t = currentFrameTimes();
      setLayerTime(t.start, L.end != null && L.end > t.start + 100 ? L.end : Math.max(t.total, t.start + 100));
    });
    el.txtEndPlay.addEventListener('click', function () {
      var L = selLayer(), t = currentFrameTimes();
      setLayerTime(L.start != null && L.start < t.end - 100 ? L.start : 0, Math.max(t.end, 100));
    });
    el.txtDelete.addEventListener('click', function () {
      if (state.texts.length > 1) state.texts.splice(state.selText, 1);
      else state.texts[0] = newLayer();
      state.selText = Math.min(state.selText, state.texts.length - 1);
      loadLayerIntoInputs();
      renderLayerChips();
      refreshPreview();
      markChanged();
    });

    // Drag a text layer directly on the preview.
    var drag = null;
    el.previewCanvas.addEventListener('pointerdown', function (e) {
      if (!state.frames.length) return;
      var s = getSettings();
      var p = toLogical(e, s);
      var t = frameStarts(s)[state.currentIdx] || 0;
      for (var i = state.texts.length - 1; i >= 0; i--) {
        var L = state.texts[i];
        if (!layerVisibleAt(L, t)) continue;
        var b = layerBox(measureCtx, p.lw, p.lh, L);
        var pad = 12;
        if (p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad) {
          e.preventDefault();
          if (i !== state.selText) selectLayer(i);
          drag = { dx: p.x - b.cx, dy: p.y - b.cy, sx: e.clientX, sy: e.clientY, moved: false };
          el.previewCanvas.setPointerCapture(e.pointerId);
          return;
        }
      }
    });
    el.previewCanvas.addEventListener('pointermove', function (e) {
      if (!drag) return;
      if (!drag.moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < 6) return;
      drag.moved = true;
      var s = getSettings();
      var p = toLogical(e, s);
      var L = selLayer();
      L.x = Math.max(0, Math.min(100, Math.round((p.x - drag.dx) / p.lw * 100)));
      L.y = Math.max(0, Math.min(100, Math.round((p.y - drag.dy) / p.lh * 100)));
      el.txtX.value = L.x;
      el.txtY.value = L.y;
      el.txtXLabel.textContent = L.x + '%';
      el.txtYLabel.textContent = L.y + '%';
      refreshPreview();
      markChanged();
    });
    function endDrag() { drag = null; }
    el.previewCanvas.addEventListener('pointerup', function () {
      var tapped = drag && !drag.moved;
      endDrag();
      if (tapped) openTextSheet('color');      // a tap (no drag) on a text opens its style editor
    });
    el.previewCanvas.addEventListener('pointercancel', endDrag);
  }

  /* ------------------------------------------------------------- timeline */
  function makeThumb(src, alpha) {
    var tw = 160, th = 90;
    var c = document.createElement('canvas');
    c.width = tw; c.height = th;
    var x = c.getContext('2d');
    x.fillStyle = '#05060a';
    x.fillRect(0, 0, tw, th);
    if (alpha) {                       // checkerboard so transparent areas are visible
      x.fillStyle = '#1a1f2b';
      for (var cy = 0; cy < th; cy += 10) {
        for (var cx = (cy / 10) % 2 ? 0 : 10; cx < tw; cx += 20) x.fillRect(cx, cy, 10, 10);
      }
    }
    var r = Math.min(tw / src.width, th / src.height);
    var dw = src.width * r, dh = src.height * r;
    x.drawImage(src, (tw - dw) / 2, (th - dh) / 2, dw, dh);
    return c.toDataURL('image/jpeg', 0.7);
  }

  function newSrcId() { return SESSION + '-' + (state.srcCounter++).toString(36); }

  /** opts: { delay: ms | undefined, alpha: bool, srcId, thumb } */
  function createFrame(canvas, label, opts) {
    opts = opts || {};
    return {
      id: state.nextId++,
      srcId: opts.srcId || newSrcId(),     // frames that share pixels share a srcId
      source: canvas,
      thumb: opts.thumb || makeThumb(canvas, opts.alpha),
      label: label || '',
      delay: opts.delay != null ? opts.delay : null,
      alpha: !!opts.alpha
    };
  }

  function actionButton(text, title, handler, opts) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.setAttribute('aria-label', title);
    if (opts && opts.danger) b.className = 'danger';
    if (opts && opts.disabled) b.disabled = true;
    b.addEventListener('click', function (e) { e.stopPropagation(); handler(); });
    return b;
  }

  function renderTimeline() {
    var n = state.frames.length;
    el.frameCount.textContent = '(' + n + ' frame' + (n === 1 ? '' : 's') + ')';
    el.timeline.innerHTML = '';

    if (!n) {
      var p = document.createElement('p');
      p.className = 'text-sm text-slate-500 p-4';
      p.textContent = 'No frames yet.';
      el.timeline.appendChild(p);
      return;
    }

    var tr = trimRange();
    state.frames.forEach(function (frame, i) {
      var card = document.createElement('div');
      card.className = 'frame-card' + (i === state.currentIdx ? ' current' : '') + (i < tr.s || i > tr.e ? ' trimmed-out' : '');

      var img = document.createElement('img');
      img.className = 'thumb';
      img.src = frame.thumb;
      img.alt = 'Frame ' + (i + 1);
      img.draggable = false;
      img.addEventListener('click', function () {
        stop();
        state.currentIdx = i;
        state.seqPos = i;
        drawCurrentFrame();
      });

      var meta = document.createElement('div');
      meta.className = 'meta';
      var idx = document.createElement('span');
      idx.textContent = '#' + (i + 1);
      var dims = document.createElement('span');
      dims.textContent = frame.source.width + '×' + frame.source.height;
      meta.appendChild(idx);
      meta.appendChild(dims);

      var actions = document.createElement('div');
      actions.className = 'actions';
      actions.appendChild(actionButton('◀', 'Move left', function () { moveFrame(i, -1); }, { disabled: i === 0 }));
      actions.appendChild(actionButton('▶', 'Move right', function () { moveFrame(i, 1); }, { disabled: i === n - 1 }));
      actions.appendChild(actionButton('⧉', 'Duplicate frame', function () { duplicateFrame(i); }));
      actions.appendChild(actionButton('✕', 'Delete frame', function () { deleteFrame(i); }, { danger: true }));

      card.appendChild(img);
      card.appendChild(meta);
      if (frame.delay != null) {
        var fd = document.createElement('div');
        fd.className = 'fdelay';
        fd.textContent = frame.delay + ' ms';
        card.appendChild(fd);
      }
      card.appendChild(actions);
      el.timeline.appendChild(card);
    });
  }

  function afterFramesChanged() {
    if (state.currentIdx >= state.frames.length) state.currentIdx = Math.max(0, state.frames.length - 1);
    if (state.seqPos >= state.frames.length * 2) state.seqPos = 0;
    renderTimeline();
    syncTimingUi();
    refreshPreview();
    if (!state.frames.length) stop();
    markChanged();
  }

  function moveFrame(i, dir) {
    var j = i + dir;
    if (j < 0 || j >= state.frames.length) return;
    var tmp = state.frames[i];
    state.frames[i] = state.frames[j];
    state.frames[j] = tmp;
    state.currentIdx = j;
    afterFramesChanged();
  }

  function duplicateFrame(i) {
    if (state.frames.length >= MAX_FRAMES_TOTAL) {
      toast('Frame limit reached (' + MAX_FRAMES_TOTAL + ').', 'warn');
      return;
    }
    var src = state.frames[i];
    // The pixel source is immutable, so duplicates can safely share it.
    var copy = { id: state.nextId++, srcId: src.srcId, source: src.source, thumb: src.thumb, label: src.label, delay: src.delay, alpha: src.alpha };
    if (state.trim && state.trim.endId === src.id) state.trim.endId = copy.id;   // duplicate of the last trimmed frame stays inside
    state.frames.splice(i + 1, 0, copy);
    state.currentIdx = i + 1;
    afterFramesChanged();
  }

  function deleteFrame(i) {
    var gone = state.frames[i];
    if (state.trim && gone) {                       // keep the trim edge on a neighbouring frame
      var nb = state.frames[i + 1] || state.frames[i - 1];
      if (gone.id === state.trim.startId) state.trim.startId = (state.frames[i + 1] || nb || {}).id;
      if (gone.id === state.trim.endId) state.trim.endId = (state.frames[i - 1] || nb || {}).id;
      if (state.frames.length <= 1 || state.trim.startId == null || state.trim.endId == null) state.trim = null;
    }
    state.frames.splice(i, 1);
    afterFramesChanged();
  }

  function clearFrames() {
    stop();
    state.frames = [];
    state.trim = null;
    state.currentIdx = 0;
    state.seqPos = 0;
    afterFramesChanged();
  }

  /** Output size defaults to the first frame, fitted into a 480px box (never upscaled). */
  function autoSizeFrom(canvas) {
    var scale = Math.min(1, DEFAULT_OUT_MAX_SIDE / Math.max(canvas.width, canvas.height));
    var w = Math.max(MIN_OUT, Math.round(canvas.width * scale));
    var h = Math.max(MIN_OUT, Math.round(canvas.height * scale));
    el.outW.value = w;
    el.outH.value = h;
    state.ratio = canvas.width / canvas.height;
    state.initialSettings = { w: w, h: h, delay: clampInt(el.delay.value, 20, 1000, 100) };
    if (el.toolWidth) { el.toolWidth.value = w; el.toolHeight.value = h; }
  }

  function addFrames(list, replace) {
    if (!list.length) return;
    var wasEmpty = replace || state.frames.length === 0;
    if (replace) { stop(); state.frames = []; state.currentIdx = 0; state.trim = null; }
    var wasFullEnd = state.trim && state.frames.length && trimRange().e === state.frames.length - 1;
    state.frames = state.frames.concat(list);
    if (wasFullEnd) state.trim.endId = list[list.length - 1].id;   // newly added frames join the trimmed range
    if (wasEmpty && !state.dimsTouched) autoSizeFrom(list[0].source);
    afterFramesChanged();
  }

  /* --------------------------------------------------------- file loading */
  function loadImageToCanvas(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) { URL.revokeObjectURL(url); reject(new Error('Empty image')); return; }
        var scale = Math.min(1, MAX_IMAGE_DIM / Math.max(w, h));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * scale));
        c.height = Math.max(1, Math.round(h * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Could not decode ' + (file.name || 'image')));
      };
      img.src = url;
    });
  }

  function nextTick() { return new Promise(function (resolve) { setTimeout(resolve, 0); }); }

  /**
   * Decode an (animated) GIF into one frame per GIF frame. Frames are fully composited
   * (disposal methods applied) and keep their alpha channel and their own delay.
   * Returns { frames, meta }.
   */
  async function importGif(file, room) {
    var buffer = await file.arrayBuffer();
    var dec = GifDecoder.open(buffer);
    var count = Math.min(dec.frameCount, Math.max(0, room));

    // Fit the whole GIF into the image size cap and a total pixel budget.
    var scale = Math.min(1, MAX_IMAGE_DIM / Math.max(dec.width, dec.height));
    var budgetScale = Math.sqrt(MAX_GIF_PIXELS / (dec.width * dec.height * Math.max(1, count)));
    var scaled = budgetScale < scale;
    if (scaled) scale = budgetScale;
    var outW = Math.max(1, Math.round(dec.width * scale));
    var outH = Math.max(1, Math.round(dec.height * scale));

    var full = document.createElement('canvas');
    full.width = dec.width;
    full.height = dec.height;
    var fctx = full.getContext('2d');

    var frames = [];
    var delays = [];
    var hasAlpha = false;
    var baseName = file.name || 'animation.gif';

    dec.reset();
    for (var i = 0; i < count; i++) {
      var f = dec.next();
      if (!f) break;
      fctx.putImageData(new ImageData(f.rgba, dec.width, dec.height), 0, 0);

      var c = document.createElement('canvas');
      c.width = outW;
      c.height = outH;
      var cx = c.getContext('2d');
      cx.imageSmoothingEnabled = true;
      cx.imageSmoothingQuality = 'high';
      cx.drawImage(full, 0, 0, outW, outH);

      if (f.hasAlpha) hasAlpha = true;
      delays.push(f.delay);
      frames.push(createFrame(c, baseName + ' #' + (i + 1), { delay: f.delay, alpha: f.hasAlpha }));

      if (i % 4 === 3) {
        toast('Decoding ' + baseName + '… ' + (i + 1) + '/' + count, '', 60000);
        await nextTick();
      }
    }

    return {
      frames: frames,
      meta: {
        delays: delays, loop: dec.loop, hasAlpha: hasAlpha,
        total: dec.frameCount, imported: frames.length, scaled: scaled,
        width: dec.width, height: dec.height, outW: outW, outH: outH
      }
    };
  }

  /** First GIF into an empty timeline: adopt its speed, loop count and transparency. */
  function adoptGifSettings(meta) {
    if (!meta.delays.length) return;
    var sum = 0, min = Infinity, max = 0;
    meta.delays.forEach(function (d) { sum += d; min = Math.min(min, d); max = Math.max(max, d); });
    var base = clampInt(Math.round(sum / meta.delays.length), 20, 1000, 100);
    var uniform = (max - min) <= 10;

    el.delay.value = base;
    el.toolSpeed.value = base;
    state.baseDelay = base;
    state.usePerFrame = !uniform;
    el.keepTiming.checked = !uniform;
    state.initialSettings.delay = base;
    syncDelayLabel();

    // GIF loop extension: absent = plays once, 0 = forever, n = n extra plays
    if (meta.loop === 0) {
      el.loopMode.value = 'infinite';
    } else {
      el.loopMode.value = 'count';
      el.loopCount.value = clampInt((meta.loop == null ? 0 : meta.loop) + 1, 1, 100, 1);
    }
    el.loopCount.disabled = el.loopMode.value !== 'count';

    if (meta.hasAlpha) {
      el.bgTransparent.checked = true;
      syncTransparentUi();
    }
  }

  async function handleImages(files) {
    files.sort(function (a, b) {
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    var room = MAX_FRAMES_TOTAL - state.frames.length;
    if (room <= 0) {
      toast('Frame limit reached (' + MAX_FRAMES_TOTAL + '). Delete some frames first.', 'warn');
      return;
    }
    if (state.importing) { toast('Another import is still running.', 'warn'); return; }
    state.importing = true;

    var wasEmpty = state.frames.length === 0;
    var loaded = [];
    var failed = 0;
    var skipped = 0;
    var notes = [];
    var firstGif = null;

    try {
      for (var i = 0; i < files.length; i++) {
        var left = room - loaded.length;
        if (left <= 0) { skipped += files.length - i; break; }
        var file = files[i];

        if (isGifFile(file)) {
          try {
            var res = await importGif(file, left);
            if (!loaded.length && !firstGif) firstGif = res.meta;
            res.frames.forEach(function (fr) { loaded.push(fr); });
            if (res.meta.imported < res.meta.total) {
              notes.push((res.meta.total - res.meta.imported) + ' GIF frame(s) dropped (limit ' + MAX_FRAMES_TOTAL + ')');
            }
            if (res.meta.scaled) notes.push('GIF reduced to ' + res.meta.outW + '×' + res.meta.outH + ' to save memory');
          } catch (gifErr) {
            // The built-in decoder could not read it – let the WebView show its first frame instead.
            try {
              var still = await loadImageToCanvas(file);
              loaded.push(createFrame(still, file.name));
              notes.push(file.name + ' could not be decoded as an animation; imported as a still image');
            } catch (e2) { failed++; }
          }
        } else {
          try {
            var canvas = await loadImageToCanvas(file);
            loaded.push(createFrame(canvas, file.name));
          } catch (e) {
            failed++;
          }
        }
      }

      // Adopt the GIF's own settings only when it starts a fresh timeline.
      if (wasEmpty && firstGif && loaded.length) {
        // Frame size first (addFrames does it), then speed/loop/transparency.
        addFrames(loaded, false);
        adoptGifSettings(firstGif);
        refreshPreview();
      } else {
        addFrames(loaded, false);
      }
    } finally {
      state.importing = false;
    }

    var msg = loaded.length + ' frame' + (loaded.length === 1 ? '' : 's') + ' added.';
    if (failed) msg += ' ' + failed + ' file(s) could not be read.';
    if (skipped) msg += ' Extra files skipped (limit ' + MAX_FRAMES_TOTAL + ' frames).';
    if (notes.length) msg += ' ' + notes.join('. ') + '.';
    toast(msg, failed || skipped || notes.length ? 'warn' : 'ok', notes.length ? 7000 : 4000);
  }

  function revokeVideo() {
    if (state.video) {
      URL.revokeObjectURL(state.video.url);
      state.video = null;
    }
    if (state.previewUrl) {
      URL.revokeObjectURL(state.previewUrl);
      state.previewUrl = null;
    }
  }

  async function handleVideo(file) {
    toast('Loading video…', '', 2000);
    var info;
    try {
      info = await VideoParser.loadVideo(file);
    } catch (e) {
      toast(e.message, 'error', 6000);
      return;
    }
    revokeVideo();
    info.name = file.name;
    state.video = info;

    // Separate element for the visible player so extraction seeks don't jump it around.
    state.previewUrl = URL.createObjectURL(file);
    el.videoPreview.src = state.previewUrl;
    el.videoPanel.classList.remove('hidden');

    el.vidStart.value = '0';
    el.vidEnd.value = Math.min(info.duration, 3).toFixed(1);
    el.vidStart.max = el.vidEnd.max = info.duration.toFixed(2);
    updateVideoInfo();

    if (info.duration > 60) {
      toast('This video is ' + info.duration.toFixed(0) + 's long. GIFs work best under ~10s – choose a short start/end range.', 'warn', 7000);
    } else {
      toast('Video loaded. Pick a range and click “Extract frames”.', 'ok');
    }
  }

  function updateVideoInfo() {
    if (!state.video) return;
    var v = state.video;
    var start = parseFloat(el.vidStart.value) || 0;
    var end = parseFloat(el.vidEnd.value) || 0;
    var fps = clampInt(el.vidFps.value, 1, 30, 10);
    var count = VideoParser.frameCount(start, end, fps);
    var text = v.name + ' · ' + v.width + '×' + v.height + ' · ' + VideoParser.formatTime(v.duration) +
      ' · will extract ≈ ' + count + ' frame' + (count === 1 ? '' : 's');
    if (count > MAX_FRAMES_EXTRACT) text += ' (max ' + MAX_FRAMES_EXTRACT + ' – shorten the range or lower the FPS)';
    el.vidInfo.textContent = text;
    el.vidInfo.className = 'text-xs mt-2 ' + (count > MAX_FRAMES_EXTRACT ? 'text-amber-400' : 'text-slate-400');
  }

  async function handleFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;

    var images = files.filter(function (f) { return isImageFile(f) || isGifFile(f); });
    var videos = files.filter(isVideoFile);
    var unsupported = files.length - images.length - videos.length;

    if (unsupported) {
      toast(unsupported + ' unsupported file' + (unsupported === 1 ? '' : 's') + ' ignored (use PNG, JPG, WebP, GIF, MP4 or WebM).', 'warn', 5000);
    }
    if (!images.length && !videos.length) return;

    if (videos.length) {
      if (videos.length > 1 || images.length) {
        toast('Use either one video or several images – loading only the first video.', 'warn', 5000);
      }
      await handleVideo(videos[0]);
    } else {
      await handleImages(images);
    }
  }

  /* ----------------------------------------------------------- extraction */
  function setExtractUi(active) {
    state.extracting = active;
    el.btnExtract.textContent = active ? 'Cancel' : 'Extract frames';
    el.extractProgressWrap.classList.toggle('hidden', !active);
    if (!active) {
      el.extractProgress.style.width = '0%';
      el.extractProgressText.textContent = '0%';
    }
  }

  async function onExtract() {
    if (state.extracting) { state.cancelExtract = true; return; }
    if (!state.video) { toast('Load a video first.', 'warn'); return; }

    var v = state.video;
    var start = clampNum(el.vidStart.value, 0, v.duration, 0);
    var end = clampNum(el.vidEnd.value, 0, v.duration, Math.min(3, v.duration));
    var fps = clampInt(el.vidFps.value, 1, 30, 10);
    el.vidStart.value = start;
    el.vidEnd.value = end;
    el.vidFps.value = fps;

    if (end - start < 1 / fps) {
      toast('End time must be later than start time (by at least one frame).', 'error');
      return;
    }

    var count = VideoParser.frameCount(start, end, fps);
    var replace = el.vidReplace.checked;
    var room = replace ? MAX_FRAMES_TOTAL : MAX_FRAMES_TOTAL - state.frames.length;

    if (count > MAX_FRAMES_EXTRACT) {
      toast('That would create ' + count + ' frames (max ' + MAX_FRAMES_EXTRACT + '). Shorten the range or lower the FPS.', 'error', 6000);
      return;
    }
    if (count > room) {
      toast('Not enough room in the timeline (limit ' + MAX_FRAMES_TOTAL + '). Clear frames or tick “Replace existing frames”.', 'error', 6000);
      return;
    }
    if ((end - start > 15 || count > 100) &&
        !confirm('This will extract ' + count + ' frames from ' + (end - start).toFixed(1) +
                 's of video. The GIF will be large and slow to build. Continue?')) {
      return;
    }

    stop();
    state.cancelExtract = false;
    setExtractUi(true);

    try {
      var results = await VideoParser.extractFrames(v.video, {
        start: start,
        end: end,
        fps: fps,
        onProgress: function (p) {
          var pct = Math.round(p * 100);
          el.extractProgress.style.width = pct + '%';
          el.extractProgressText.textContent = 'Extracting… ' + pct + '%';
        },
        shouldCancel: function () { return state.cancelExtract; }
      });

      var frames = results.map(function (r, i) {
        return createFrame(r.canvas, 'video @ ' + r.time.toFixed(2) + 's');
      });
      addFrames(frames, replace);

      // Match playback speed to the extraction rate.
      var d = Math.min(1000, Math.max(20, Math.round(1000 / fps)));
      el.delay.value = d;
      syncDelayLabel();
      refreshPreview();

      toast(frames.length + ' frames extracted.', 'ok');
    } catch (e) {
      if (e && e.cancelled) toast('Extraction cancelled.', 'warn');
      else toast('Extraction failed: ' + (e && e.message ? e.message : e), 'error', 6000);
    } finally {
      setExtractUi(false);
    }
  }

  /* ------------------------------------------------------------ generating */
  function setRenderUi(active) {
    state.rendering = active;
    el.btnGenerate.textContent = active ? 'Cancel rendering' : 'Generate GIF';
    el.renderProgressWrap.classList.toggle('hidden', !active);
    if (!active) {
      el.renderProgress.style.width = '0%';
      el.renderProgressText.textContent = '0%';
    }
  }

  async function onGenerate() {
    if (state.rendering) {
      if (state.renderSignal) {
        state.renderSignal.cancelled = true;
        if (state.renderSignal.onCancel) state.renderSignal.onCancel();
      }
      return;
    }

    if (!state.frames.length) {
      toast('There are no frames yet. Add images or extract frames from a video first.', 'error', 5000);
      el.dropZone.focus();
      return;
    }
    if (state.extracting) {
      toast('Wait for frame extraction to finish first.', 'warn');
      return;
    }

    var s = getSettings();
    // Reflect any clamping back into the inputs so what you see is what you get.
    el.outW.value = s.w;
    el.outH.value = s.h;

    var starts = frameStarts(s);
    var starts = frameStarts(s);
    var order = playOrder(s.direction);
    var sequence = order.map(function (i) { return state.frames[i]; });

    if (sequence.length === 1) {
      toast('Only one frame – the GIF will be a still image.', 'warn');
    }
    var megapixels = (s.w * s.h * sequence.length) / 1e6;
    if ((sequence.length > 150 || megapixels > 120) &&
        !confirm('This GIF has ' + sequence.length + ' frames at ' + s.w + '×' + s.h +
                 ' – rendering may take a while and the file could be very large. Continue?\n\n' +
                 'Tip: use Compress to lower the size or quality and shrink it.')) {
      return;
    }

    stop();
    var repeat = s.loopMode === 'infinite' ? 0 : (s.loopCount <= 1 ? -1 : s.loopCount - 1);

    state.renderSignal = { cancelled: false, onCancel: null };
    setRenderUi(true);
    var t0 = performance.now();

    try {
      var blob = await GifEncoder.render({
        width: s.w,
        height: s.h,
        sequence: sequence,
        drawFrame: function (ctx, frame, w, h) { drawComposite(ctx, frame, w, h, s, starts[state.frames.indexOf(frame)]); },
        delay: s.delay,
        delayFor: function (frame) { return frameDelay(frame, s); },
        transparent: s.bgTransparent,
        quality: s.quality,
        colorLevels: s.colorLevels,
        repeat: repeat,
        signal: state.renderSignal,
        onProgress: function (p) {
          var pct = Math.min(100, Math.round(p * 100));
          el.renderProgress.style.width = pct + '%';
          el.renderProgressText.textContent = pct + '%';
        }
      });

      showResult(blob, s, sequence.length);
      if (s.bgTransparent && !GifEncoder.supportsAlpha()) {
        toast('GIF ready, but transparency needs the bundled encoder – it was flattened to black.', 'warn', 7000);
      } else {
        toast('GIF ready in ' + ((performance.now() - t0) / 1000).toFixed(1) + 's.', 'ok');
      }
    } catch (e) {
      if (e && e.cancelled) toast('Rendering cancelled.', 'warn');
      else toast('Could not build the GIF: ' + (e && e.message ? e.message : e), 'error', 8000);
    } finally {
      state.renderSignal = null;
      setRenderUi(false);
    }
  }

  function showResult(blob, s, frameCount) {
    if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
    state.resultUrl = URL.createObjectURL(blob);
    state.resultBlob = blob;
    state.resultName = 'animation-' + s.w + 'x' + s.h + '.gif';

    el.resultImg.parentNode.classList.toggle('is-transparent', !!s.bgTransparent);
    el.resultImg.src = state.resultUrl;
    el.resultImg.width = s.w;
    el.resultImg.height = s.h;
    el.resultDims.textContent = s.w + ' × ' + s.h + ' px · ' + frameCount + ' frames';
    el.resultSize.textContent = formatBytes(blob.size);
    el.btnDownload.href = state.resultUrl;
    el.btnDownload.download = 'animation-' + s.w + 'x' + s.h + '.gif';
    el.resultPanel.classList.remove('hidden');
    el.resultPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ------------------------------------------------- native (Capacitor) save */
  function isNative() {
    var cap = window.Capacitor;
    return !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var res = String(reader.result);
        resolve(res.slice(res.indexOf(',') + 1));
      };
      reader.onerror = function () { reject(reader.error || new Error('Could not read the GIF data')); };
      reader.readAsDataURL(blob);
    });
  }

  // WebViews cannot download blob: links, so on Android the GIF is written to the
  // app cache and handed to the system share sheet (Save to Files, Photos, Messages…).
  async function saveNative(blob, name, kind) {
    blob = blob || state.resultBlob;
    name = name || state.resultName;
    var plugins = window.Capacitor && window.Capacitor.Plugins;
    if (!blob || !plugins || !plugins.Filesystem || !plugins.Share) {
      toast('Saving is not available in this build.', 'error');
      return;
    }
    try {
      var data = await blobToBase64(blob);
      var written = await plugins.Filesystem.writeFile({ path: name, data: data, directory: 'CACHE' });
      await plugins.Share.share({
        title: 'GIF Studio',
        dialogTitle: 'Save or share your ' + (kind || 'GIF'),
        url: written.uri
      });
    } catch (e) {
      var msg = (e && e.message) ? e.message : String(e);
      if (/cancel/i.test(msg)) return;   // user closed the share sheet
      toast('Could not save the ' + (kind || 'GIF') + ': ' + msg, 'error', 6000);
    }
  }

  /* ------------------------------------------- video / image / zip export */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /** Minimal ZIP writer (stored, no compression – PNG/JPG are already compressed). */
  async function makeZip(entries) {
    var enc = new TextEncoder();
    var parts = [];
    var central = [];
    var offset = 0;
    for (var i = 0; i < entries.length; i++) {
      var data = new Uint8Array(await entries[i].blob.arrayBuffer());
      var name = enc.encode(entries[i].name);
      var crc = crc32(data);
      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(lh.buffer, name, data);

      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(ch.buffer, name);
      offset += 30 + name.length + data.length;
    }
    var cdSize = 0;
    central.forEach(function (c) { cdSize += c.byteLength !== undefined ? c.byteLength : c.length; });
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [end.buffer]), { type: 'application/zip' });
  }

  /** Browsers download the file; the Android app hands it to the share sheet. */
  async function deliverBlob(blob, name, kind) {
    if (isNative()) { await saveNative(blob, name, kind); return; }
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
  }

  function setOtherUi(active, label) {
    state.exporting = active;
    el.otherProgressWrap.classList.toggle('hidden', !active);
    el.btnVideo.disabled = active && label !== 'video';
    el.btnFrame.disabled = active;
    el.btnZip.disabled = active;
    el.btnVideo.textContent = active && label === 'video' ? 'Cancel recording' : 'Export video';
    if (!active) { el.otherProgress.style.width = '0%'; el.otherProgressText.textContent = '0%'; }
  }
  function otherProgress(p, text) {
    var pct = Math.min(100, Math.round(p * 100));
    el.otherProgress.style.width = pct + '%';
    el.otherProgressText.textContent = (text || '') + pct + '%';
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, Math.max(0, ms)); }); }

  /** Draw frame idx exactly as the GIF export would. `flatten` forces an opaque background. */
  function paintFrame(canvas, idx, s, starts, flatten) {
    var s2 = flatten ? Object.assign({}, s, { bgTransparent: false }) : s;
    if (canvas.width !== s2.w) canvas.width = s2.w;
    if (canvas.height !== s2.h) canvas.height = s2.h;
    drawComposite(canvas.getContext('2d'), state.frames[idx], s2.w, s2.h, s2, starts[idx]);
  }

  function imageSpec(s) {
    var jpeg = el.imgFormat.value === 'jpeg';
    return { mime: jpeg ? 'image/jpeg' : 'image/png', ext: jpeg ? 'jpg' : 'png', flatten: jpeg || !s.bgTransparent };
  }
  function canvasBlob(canvas, spec) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error('Could not encode the image')); }, spec.mime, 0.92);
    });
  }

  async function exportCurrentFrame() {
    if (!state.frames.length) { toast('Add some frames first.', 'warn'); return; }
    var s = getSettings();
    var spec = imageSpec(s);
    var idx = Math.min(state.currentIdx, state.frames.length - 1);
    var canvas = document.createElement('canvas');
    paintFrame(canvas, idx, s, frameStarts(s), spec.flatten);
    try {
      var blob = await canvasBlob(canvas, spec);
      await deliverBlob(blob, 'frame-' + String(idx + 1).padStart(3, '0') + '.' + spec.ext, 'image');
    } catch (e) { toast('Could not export the frame: ' + (e && e.message ? e.message : e), 'error'); }
  }

  async function exportZip() {
    if (!state.frames.length) { toast('Add some frames first.', 'warn'); return; }
    if (state.exporting) return;
    var s = getSettings();
    var spec = imageSpec(s);
    var r = trimRange();
    var starts = frameStarts(s);
    var count = r.e - r.s + 1;
    var canvas = document.createElement('canvas');
    var entries = [];
    setOtherUi(true, 'zip');
    try {
      for (var i = r.s; i <= r.e; i++) {
        paintFrame(canvas, i, s, starts, spec.flatten);
        entries.push({ name: 'frame-' + String(i - r.s + 1).padStart(4, '0') + '.' + spec.ext, blob: await canvasBlob(canvas, spec) });
        otherProgress((i - r.s + 1) / count * 0.9, 'Rendering frames… ');
        if ((i - r.s) % 3 === 2) await nextTick();
      }
      otherProgress(0.95, 'Packing… ');
      var zip = await makeZip(entries);
      otherProgress(1, '');
      await deliverBlob(zip, 'gif-studio-frames.zip', 'frames');
      toast(count + ' frame' + (count === 1 ? '' : 's') + ' exported (' + formatBytes(zip.size) + ').', 'ok');
    } catch (e) {
      toast('Could not export frames: ' + (e && e.message ? e.message : e), 'error', 7000);
    } finally { setOtherUi(false); }
  }

  /** Prefer MP4 (best for sharing); fall back to WebM. null when the WebView cannot record video. */
  function pickVideoFormat() {
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return null;
    var list = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (var i = 0; i < list.length; i++) {
      try { if (MediaRecorder.isTypeSupported(list[i])) return { mime: list[i], ext: list[i].indexOf('mp4') !== -1 ? 'mp4' : 'webm' }; }
      catch (e) { /* try next */ }
    }
    return null;
  }

  /** Records the animation in real time (a 5 s GIF takes ~5 s) – no encoder library needed. */
  async function exportVideo() {
    if (state.exporting) { state.cancelExport = true; return; }
    if (!state.frames.length) { toast('Add some frames first.', 'warn'); return; }
    var fmt = pickVideoFormat();
    if (!fmt) { toast('This device cannot record video here.', 'error'); return; }

    var s = getSettings();
    var starts = frameStarts(s);
    var order = playOrder(s.direction);
    var reps = s.loopMode === 'count' ? s.loopCount : 1;
    var seqMs = 0;
    order.forEach(function (i) { seqMs += frameDelay(state.frames[i], s); });
    if (seqMs * reps > 60000 && !confirm('This video will be ' + Math.round(seqMs * reps / 1000) +
      ' s long and is recorded in real time. Continue?')) return;

    var s2 = Object.assign({}, s, { w: s.w - (s.w % 2), h: s.h - (s.h % 2), bgTransparent: false });   // video needs even sizes
    var canvas = document.createElement('canvas');
    canvas.width = s2.w; canvas.height = s2.h;
    var ctx = canvas.getContext('2d');
    var stream = canvas.captureStream(0);
    var track = stream.getVideoTracks()[0];
    var chunks = [];
    var rec;
    try { rec = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: 5000000 }); }
    catch (e) { toast('Could not start the recorder: ' + e.message, 'error'); return; }
    rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
    var stopped = new Promise(function (resolve) { rec.onstop = resolve; });

    stop();
    state.cancelExport = false;
    setOtherUi(true, 'video');
    try {
      drawComposite(ctx, state.frames[order[0]], s2.w, s2.h, s2, starts[order[0]]);
      rec.start();
      await sleep(150);
      var total = order.length * reps;
      var t = performance.now();
      var done = 0;
      for (var rp = 0; rp < reps && !state.cancelExport; rp++) {
        for (var k = 0; k < order.length && !state.cancelExport; k++) {
          var idx = order[k];
          drawComposite(ctx, state.frames[idx], s2.w, s2.h, s2, starts[idx]);
          if (track.requestFrame) track.requestFrame();
          t += frameDelay(state.frames[idx], s);
          await sleep(t - performance.now());          // absolute schedule: no timing drift
          done++;
          otherProgress(done / total, 'Recording… ');
        }
      }
      await sleep(80);
      if (rec.state !== 'inactive') rec.stop();
      await stopped;
      if (state.cancelExport) { toast('Recording cancelled.', 'warn'); return; }
      var blob = new Blob(chunks, { type: fmt.mime.split(';')[0] });
      if (!blob.size) throw new Error('The recorder produced no data');
      await deliverBlob(blob, 'animation-' + s2.w + 'x' + s2.h + '.' + fmt.ext, 'video');
      toast('Video ready (' + fmt.ext.toUpperCase() + ', ' + formatBytes(blob.size) + ').', 'ok');
    } catch (e) {
      try { if (rec.state !== 'inactive') rec.stop(); } catch (ignore) { /* already stopped */ }
      toast('Could not export the video: ' + (e && e.message ? e.message : e), 'error', 7000);
    } finally { setOtherUi(false); }
  }

  function bindOtherExports() {
    var fmt = pickVideoFormat();
    el.videoNote.textContent = fmt
      ? fmt.ext.toUpperCase() + ' video, recorded in real time (a 5 s animation takes about 5 s). Loop count applies; no transparency.'
      : 'Video recording is not supported on this device.';
    el.btnVideo.disabled = !fmt;
    el.btnVideo.addEventListener('click', exportVideo);
    el.btnFrame.addEventListener('click', exportCurrentFrame);
    el.btnZip.addEventListener('click', exportZip);
  }

  /* ----------------------------------------------------- control handlers */
  function syncDelayLabel() {
    var d = clampInt(el.delay.value, 20, 1000, 100);
    el.delayLabel.textContent = d + ' ms';
    el.fpsLabel.textContent = '(' + (1000 / d).toFixed(1).replace(/\.0$/, '') + ' FPS)';
    if (el.timingHint) {
      el.timingHint.textContent = state.usePerFrame
        ? 'Slider scales the original timing (×' + (d / (state.baseDelay || d)).toFixed(2) + ')'
        : '';
    }
  }

  /** The “keep original timing” row only matters when some frame carries its own delay. */
  function syncTimingUi() {
    var any = state.frames.some(function (f) { return f.delay != null; });
    if (!any) { state.usePerFrame = false; el.keepTiming.checked = false; }
    el.keepTimingWrap.classList.toggle('hidden', !any);
    syncDelayLabel();
  }

  function syncTransparentUi() {
    el.bgColor.disabled = el.bgTransparent.checked;
    el.previewCanvas.parentNode.classList.toggle('is-transparent', el.bgTransparent.checked);
  }

  function setLock(on) {
    state.lock = on;
    el.btnLock.setAttribute('aria-pressed', String(on));
    el.btnLock.innerHTML = on ? '&#128274;' : '&#128275;';
    el.btnLock.title = on ? 'Aspect ratio locked' : 'Aspect ratio unlocked';
    if (on) {
      var w = parseInt(el.outW.value, 10), h = parseInt(el.outH.value, 10);
      if (w > 0 && h > 0) state.ratio = w / h;
    }
  }

  function onDimInput(which) {
    state.dimsTouched = true;
    var v = parseInt(which === 'w' ? el.outW.value : el.outH.value, 10);
    if (!(v > 0)) return;
    if (state.lock) {
      if (which === 'w') el.outH.value = Math.max(1, Math.round(v / state.ratio));
      else el.outW.value = Math.max(1, Math.round(v * state.ratio));
    }
    refreshPreview();
  }

  function normalizeDims(which) {
    var w = clampInt(el.outW.value, MIN_OUT, MAX_OUT, 480);
    var h = clampInt(el.outH.value, MIN_OUT, MAX_OUT, 270);
    if (state.lock) {
      if (which === 'w') {
        h = Math.round(w / state.ratio);
        if (h > MAX_OUT) { h = MAX_OUT; w = Math.round(h * state.ratio); }
        if (h < MIN_OUT) { h = MIN_OUT; w = Math.round(h * state.ratio); }
      } else {
        w = Math.round(h * state.ratio);
        if (w > MAX_OUT) { w = MAX_OUT; h = Math.round(w / state.ratio); }
        if (w < MIN_OUT) { w = MIN_OUT; h = Math.round(w / state.ratio); }
      }
      w = Math.min(MAX_OUT, Math.max(MIN_OUT, w));
      h = Math.min(MAX_OUT, Math.max(MIN_OUT, h));
    }
    el.outW.value = w;
    el.outH.value = h;
    refreshPreview();
  }

  function bindControls() {
    // Dimensions + lock
    el.outW.addEventListener('input', function () { onDimInput('w'); el.toolWidth.value = el.outW.value; el.toolHeight.value = el.outH.value; });
    el.outH.addEventListener('input', function () { onDimInput('h'); el.toolWidth.value = el.outW.value; el.toolHeight.value = el.outH.value; });
    el.outW.addEventListener('change', function () { normalizeDims('w'); });
    el.outH.addEventListener('change', function () { normalizeDims('h'); });
    el.btnLock.addEventListener('click', function () { setLock(!state.lock); });
    el.fitMode.addEventListener('change', refreshPreview);
    el.bgColor.addEventListener('input', refreshPreview);
    el.bgTransparent.addEventListener('change', function () { syncTransparentUi(); refreshPreview(); });
    el.keepTiming.addEventListener('change', function () {
      state.usePerFrame = el.keepTiming.checked;
      // switching on = start from the frames' original timing (x1.0)
      if (state.usePerFrame) state.baseDelay = clampInt(el.delay.value, 20, 1000, 100);
      syncDelayLabel();
      refreshPreview();
    });

    // Timing
    el.delay.addEventListener('input', function () { syncDelayLabel(); if (el.toolSpeed) el.toolSpeed.value = el.delay.value; updatePreviewInfo(); });
    el.toolSpeed.addEventListener('input', function () { el.delay.value = el.toolSpeed.value; syncDelayLabel(); refreshPreview(); });
    el.toolSpeedButton.addEventListener('click', function () { el.toolSpeed.focus(); });
    el.toolRotate.addEventListener('click', function () { state.rotation = (state.rotation + 90) % 360; refreshPreview(); toast('Rotated ' + state.rotation + '°', 'ok', 1200); });
    el.toolResize.addEventListener('click', function () { el.toolResizePanel.classList.toggle('hidden'); el.toolResize.classList.toggle('active', !el.toolResizePanel.classList.contains('hidden')); });
    el.toolWidth.addEventListener('input', function () { el.outW.value = el.toolWidth.value; onDimInput('w'); el.toolHeight.value = el.outH.value; });
    el.toolHeight.addEventListener('input', function () { el.outH.value = el.toolHeight.value; onDimInput('h'); el.toolWidth.value = el.outW.value; });
    el.toolWidth.addEventListener('change', function () { normalizeDims('w'); el.toolWidth.value = el.outW.value; el.toolHeight.value = el.outH.value; });
    el.toolHeight.addEventListener('change', function () { normalizeDims('h'); el.toolWidth.value = el.outW.value; el.toolHeight.value = el.outH.value; });
    el.toolLock.addEventListener('click', function () { setLock(!state.lock); el.toolLock.setAttribute('aria-pressed', String(state.lock)); el.toolLock.innerHTML = state.lock ? '&#128274;' : '&#128275;'; });
    el.toolReset.addEventListener('click', function () { state.rotation = 0; el.outW.value = state.initialSettings.w; el.outH.value = state.initialSettings.h; el.delay.value = state.initialSettings.delay; el.toolWidth.value = el.outW.value; el.toolHeight.value = el.outH.value; el.toolSpeed.value = el.delay.value; state.ratio = state.initialSettings.w / state.initialSettings.h; setLock(true); syncDelayLabel(); refreshPreview(); el.toolResizePanel.classList.add('hidden'); el.toolResize.classList.remove('active'); toast('Adjustments reset', 'ok', 1400); });
    el.loopMode.addEventListener('change', function () {
      el.loopCount.disabled = el.loopMode.value !== 'count';
      updateCompressSummary();
    });
    el.loopCount.addEventListener('input', updateCompressSummary);
    el.direction.addEventListener('change', function () {
      state.seqPos = 0;
      updatePreviewInfo();
    });

    // Filters
    el.filterGroup.addEventListener('click', function (e) {
      var btn = e.target.closest('.chip');
      if (!btn) return;
      state.filter = btn.getAttribute('data-filter');
      Array.prototype.forEach.call(el.filterGroup.querySelectorAll('.chip'), function (c) {
        c.classList.toggle('active', c === btn);
      });
      el.brightnessWrap.classList.toggle('hidden', state.filter !== 'brightness');
      refreshPreview();
    });
    el.brightness.addEventListener('input', function () {
      el.brightnessLabel.textContent = el.brightness.value + '%';
      refreshPreview();
    });

    bindText();

    // Export
    bindCompress();
    bindTextSheet();
    el.btnGenerate.addEventListener('click', onGenerate);
    el.btnDownload.addEventListener('click', function (e) {
      if (!isNative()) return;           // browsers use the normal <a download>
      e.preventDefault();
      saveNative(state.resultBlob, state.resultName, 'GIF');
    });

    // Playback + timeline
    el.btnPlay.addEventListener('click', togglePlay);
    el.btnClearFrames.addEventListener('click', function () {
      if (!state.frames.length) return;
      if (confirm('Remove all ' + state.frames.length + ' frames from the timeline?')) clearFrames();
    });

    // Video panel
    el.btnExtract.addEventListener('click', onExtract);
    ['vidStart', 'vidEnd', 'vidFps'].forEach(function (id) {
      el[id].addEventListener('input', updateVideoInfo);
    });

    // Reset
    el.btnReset.addEventListener('click', async function () {
      if (state.frames.length || state.video) {
        if (!confirm('Reset the editor? Unsaved changes will be lost (saved projects are not affected).')) return;
      }
      state.autosaveArmed = false;
      clearTimeout(autosaveTimer);
      try { await clearDraft(); } catch (e) { /* storage unavailable: nothing to clear */ }
      window.location.reload();
    });

    // Space bar toggles playback (unless typing in a field)
    document.addEventListener('keydown', function (e) {
      if (e.code !== 'Space') return;
      var tag = (e.target && e.target.tagName) || '';
      if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(tag) || (e.target && e.target.isContentEditable)) return;
      if (e.target === el.dropZone) return;
      e.preventDefault();
      togglePlay();
    });
  }

  /* ------------------------------------------------------------- compress
   * Dialog with Resolution / Quality / Repeat. It edits a working copy; OK writes it into the
   * normal output controls (size, loop, quality) and renders the compressed GIF straight away.
   * ---------------------------------------------------------------------- */
  var CMP_TICKS = 41;
  var CMP_REPEATS = [0, 1, 5, 10, 15, 20];          // 0 = forever
  var cmp = null;                                    // working copy while the dialog is open

  function currentRepeat() {
    if (el.loopMode.value === 'infinite') return 0;
    var n = clampInt(el.loopCount.value, 1, 100, 1);
    return CMP_REPEATS.indexOf(n) > 0 ? n : null;    // null = a custom count the dialog has no button for
  }

  function updateCompressSummary() {
    var rep = el.loopMode.value === 'infinite' ? '\u221E' : clampInt(el.loopCount.value, 1, 100, 1) + '\u00D7';
    el.compressSummary.textContent = 'Quality ' + state.compressQ + ' \u00B7 ' +
      clampInt(el.outW.value, MIN_OUT, MAX_OUT, 480) + '\u00D7' + clampInt(el.outH.value, MIN_OUT, MAX_OUT, 270) +
      ' \u00B7 Loop ' + rep;
  }

  function lerpColor(stops, d) {
    for (var i = 1; i < stops.length; i++) {
      if (d <= stops[i][0]) {
        var a = stops[i - 1], b = stops[i];
        var t = (d - a[0]) / (b[0] - a[0]);
        return 'rgb(' + [1, 2, 3].map(function (k) { return Math.round(a[k] + (b[k] - a[k]) * t); }).join(',') + ')';
      }
    }
    var l = stops[stops.length - 1];
    return 'rgb(' + l[1] + ',' + l[2] + ',' + l[3] + ')';
  }
  var TICK_COLORS = [[0, 205, 78, 190], [4, 132, 92, 236], [10, 108, 103, 240], [22, 214, 211, 242]];

  /** Ruler look: ticks grow and turn from lavender to violet/magenta the closer they are to the thumb. */
  function paintRuler(slider, input) {
    var box = slider.querySelector('.cmp-ticks');
    if (!box.children.length) {
      for (var i = 0; i < CMP_TICKS; i++) box.appendChild(document.createElement('i'));
    }
    var min = +input.min, max = +input.max;
    var t = max > min ? (+input.value - min) / (max - min) : 1;
    for (var k = 0; k < CMP_TICKS; k++) {
      var d = Math.abs(k / (CMP_TICKS - 1) - t) * (CMP_TICKS - 1);
      var tick = box.children[k];
      tick.style.height = Math.round(11 + 19 * Math.exp(-d / 8)) + 'px';
      tick.style.background = lerpColor(TICK_COLORS, d);
    }
  }

  function cmpRes() {
    var t = +el.cmpRes.value / 100;
    var w = cmp.res.disabled ? cmp.res.curW : Math.round(cmp.res.minW + t * (cmp.res.maxW - cmp.res.minW));
    return { w: w, h: Math.min(MAX_OUT, Math.max(MIN_OUT, Math.round(w / cmp.res.ratio))) };
  }

  function cmpRender() {
    var r = cmp.resTouched ? cmpRes() : { w: cmp.res.curW, h: cmp.res.curH };
    el.cmpResVal.textContent = r.w + ' x ' + r.h;
    el.cmpQVal.textContent = el.cmpQ.value;
    paintRuler(el.cmpResSlider, el.cmpRes);
    paintRuler(el.cmpQSlider, el.cmpQ);
    Array.prototype.forEach.call(el.cmpRepeat.children, function (b) {
      b.setAttribute('aria-checked', String(cmp.repeat !== null && +b.getAttribute('data-repeat') === cmp.repeat));
    });
  }

  function openCompress() {
    if (!state.frames.length) { toast('Add some frames first, then compress.', 'warn'); return; }
    var curW = clampInt(el.outW.value, MIN_OUT, MAX_OUT, 480);
    var curH = clampInt(el.outH.value, MIN_OUT, MAX_OUT, 270);
    var ratio = curW / curH;
    var src = state.frames[0].source;
    var rotated = Math.abs(state.rotation % 180) === 90;
    var effW = rotated ? src.height : src.width;
    var effH = rotated ? src.width : src.height;
    // "full resolution" = the smallest canvas (at the current aspect ratio) that shows the source 1:1
    var maxW = Math.min(MAX_OUT, Math.floor(MAX_OUT * ratio), Math.max(curW, Math.ceil(Math.max(effW, effH * ratio))));
    var minW = Math.min(maxW, Math.max(MIN_OUT, Math.ceil(MIN_OUT * ratio)));
    cmp = {
      res: { curW: curW, curH: curH, ratio: ratio, minW: minW, maxW: Math.max(maxW, curW), disabled: maxW <= minW },
      resTouched: false,
      repeat: currentRepeat()
    };
    cmp.res.maxW = Math.max(cmp.res.maxW, minW + 1);
    el.cmpRes.disabled = cmp.res.disabled;
    el.cmpRes.value = cmp.res.disabled ? 100 : Math.round((curW - minW) / (cmp.res.maxW - minW) * 100);
    el.cmpQ.value = state.compressQ;
    Array.prototype.forEach.call(el.compressModal.querySelectorAll('.cmp-help'), function (p) { p.classList.add('hidden'); });
    Array.prototype.forEach.call(el.compressModal.querySelectorAll('.cmp-info'), function (b) { b.setAttribute('aria-expanded', 'false'); });
    stop();
    showModal(el.compressModal);
    cmpRender();
    el.cmpOk.focus();
  }

  function closeCompress() {
    hideModal(el.compressModal);
    cmp = null;
  }

  function applyCompress() {
    if (!cmp) return;
    if (cmp.resTouched) {
      var r = cmpRes();
      el.outW.value = r.w;
      el.outH.value = r.h;
      el.toolWidth.value = r.w;
      el.toolHeight.value = r.h;
      state.dimsTouched = true;
    }
    state.compressQ = clampInt(el.cmpQ.value, 1, 100, 70);
    if (cmp.repeat !== null) {
      if (cmp.repeat === 0) {
        el.loopMode.value = 'infinite';
      } else {
        el.loopMode.value = 'count';
        el.loopCount.value = cmp.repeat;
      }
      el.loopCount.disabled = el.loopMode.value !== 'count';
    }
    closeCompress();
    updateCompressSummary();
    refreshPreview();
    onGenerate();                      // show the compressed result (and its file size) right away
  }

  function bindCompress() {
    el.toolCompress.addEventListener('click', openCompress);
    el.btnCompressOpen.addEventListener('click', openCompress);
    el.cmpCancel.addEventListener('click', closeCompress);
    el.cmpBackdrop.addEventListener('click', closeCompress);
    el.cmpOk.addEventListener('click', applyCompress);
    el.cmpRes.addEventListener('input', function () { cmp.resTouched = true; cmpRender(); });
    el.cmpQ.addEventListener('input', cmpRender);
    el.cmpRepeat.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-repeat]');
      if (!b || !cmp) return;
      cmp.repeat = +b.getAttribute('data-repeat');
      cmpRender();
    });
    Array.prototype.forEach.call(el.compressModal.querySelectorAll('.cmp-info'), function (b) {
      b.addEventListener('click', function () {
        var note = $(b.getAttribute('data-help'));
        var open = note.classList.toggle('hidden') === false;
        b.setAttribute('aria-expanded', String(open));
      });
    });
    document.addEventListener('keydown', function (e) {
      if (!cmp) return;
      if (e.key === 'Escape') closeCompress();
      else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') applyCompress();
    });
  }

  /* ------------------------------------------------------------ text style sheet
   * Bottom sheet with tabs: recent styles / text colour / outline / background / font.
   * Edits apply live to the selected text layer; ✓ keeps them, ✕ puts the layer back as it was.
   * ---------------------------------------------------------------------- */
  var SWATCHES = ['#2fb5e8', '#a864c8', '#99cc00', '#ffb830', '#e91e63', '#673ab7', '#9c34c8',
                  '#5a9a00', '#ff8800', '#cc0000', '#ffffff', '#cccccc', '#000000', 'rainbow'];
  var TS_TARGET = { color: { c: 'color', a: 'colorA' }, stroke: { c: 'stroke', a: 'strokeA' }, fill: { c: 'bg', a: 'bgA' } };
  var STYLE_KEYS = ['color', 'colorA', 'stroke', 'strokeA', 'strokeW', 'bg', 'bgA', 'bgPad', 'letterSpacing', 'lineSpacing', 'font', 'bold', 'size'];
  var RECENT_KEY = 'gifstudio.recentTextStyles';
  var ts = null;                     // { idx, snap, tab, isNew } while the sheet is open

  function tsLayer() { return state.texts[ts.idx]; }

  function hsvToHex(h, s, v) {
    var f = function (n) {
      var k = (n + h / 60) % 6;
      return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
    };
    return '#' + [f(5), f(3), f(1)].map(function (c) { return ('0' + c.toString(16)).slice(-2); }).join('');
  }

  function isLight(hex) {
    var n = parseInt(hex.slice(1), 16);
    return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 190;
  }

  function loadRecent() {
    try { var a = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function saveRecent(L) {
    var style = {};
    STYLE_KEYS.forEach(function (k) { style[k] = L[k]; });
    var sig = JSON.stringify(style);
    var list = loadRecent().filter(function (x) { return JSON.stringify(x) !== sig; });
    list.unshift(style);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch (e) { /* storage unavailable: fine */ }
  }

  function setField(patch) {
    state.texts[ts.idx] = newLayer(Object.assign({}, tsLayer(), patch));
    tsSync();
    renderLayerChips();
    refreshPreview();
  }

  function tsSyncSlider(input, valEl, value, text) {
    input.value = value;
    valEl.textContent = text == null ? value : text;
    paintRuler(input.parentNode, input);
  }

  /** Push the layer's values into every control of the sheet. */
  function tsSync() {
    var L = tsLayer();
    if (document.activeElement !== el.tsText) el.tsText.value = L.content;
    tsSyncSlider(el.tsLetter, el.tsLetterVal, L.letterSpacing);
    tsSyncSlider(el.tsLine, el.tsLineVal, L.lineSpacing, String(L.lineSpacing / 10).replace(/^(\d+)$/, '$1.0'));
    tsSyncSlider(el.tsStrokeW, el.tsStrokeWVal, L.strokeW);
    tsSyncSlider(el.tsPad, el.tsPadVal, L.bgPad);
    tsSyncSlider(el.tsSize, el.tsSizeVal, L.size);
    el.tsBold.checked = L.bold;
    el.tsNoFill.classList.toggle('on', !L.bg);
    Array.prototype.forEach.call(el.tsFonts.children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-font') === L.font)); });

    var tg = TS_TARGET[ts.tab];
    el.tsColors.classList.toggle('hidden', !tg);
    if (!tg) return;
    var hex = L[tg.c];
    var alpha = L[tg.a];
    el.tsOpacity.value = alpha;
    var base = hex || '#000000';
    el.tsOpacityFill.style.background = 'linear-gradient(90deg, ' + rgba(base, 0) + ', ' + rgba(base, 100) + ')';
    Array.prototype.forEach.call(el.tsSwatches.children, function (sw) {
      var c = sw.getAttribute('data-c');
      var on = !!hex && c !== 'rainbow' && c.toLowerCase() === hex.toLowerCase();
      sw.classList.toggle('on', on);
      sw.classList.toggle('light', on && isLight(c));
    });
  }

  function tsShowTab(tab) {
    ts.tab = tab;
    Array.prototype.forEach.call(el.textSheet.querySelectorAll('.ts-tabs button'), function (b) {
      b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === tab));
    });
    Array.prototype.forEach.call(el.textSheet.querySelectorAll('.ts-pane'), function (p) {
      p.classList.toggle('on', p.getAttribute('data-pane') === tab);
    });
    if (tab === 'recent') tsRenderRecent();
    tsSync();
    Array.prototype.forEach.call(el.textSheet.querySelectorAll('.ts-pane.on .cmp-slider'), function (sl) { paintRuler(sl, sl.querySelector('input')); });
    if (TS_TARGET[tab]) tsDrawPicker();
    el.tsDotHide();
  }

  function tsRenderRecent() {
    var list = loadRecent();
    el.tsRecent.innerHTML = '';
    el.tsRecentEmpty.classList.toggle('hidden', list.length > 0);
    list.forEach(function (st) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Aa';
      var f = TEXT_FONTS[st.font] || TEXT_FONTS.impact;
      b.style.fontFamily = f.stack;
      b.style.fontWeight = st.bold ? '700' : '400';
      b.style.color = rgba(st.color || '#ffffff', st.colorA == null ? 100 : st.colorA);
      b.style.webkitTextStroke = (st.strokeW > 0 ? Math.max(0.6, Math.min(1.4, st.strokeW / 6)) : 0) + 'px ' + rgba(st.stroke || '#000000', st.strokeA == null ? 100 : st.strokeA);
      b.style.background = st.bg ? rgba(st.bg, st.bgA == null ? 100 : st.bgA) : '#7a7f98';
      b.setAttribute('aria-label', 'Apply this style');
      b.addEventListener('click', function () { setField(st); });
      el.tsRecent.appendChild(b);
    });
  }

  function tsDrawPicker() {
    var c = el.tsPickerCanvas, g = c.getContext('2d'), w = c.width, h = c.height;
    var hues = g.createLinearGradient(0, 0, w, 0);
    [0, 60, 120, 180, 240, 300, 360].forEach(function (d) { hues.addColorStop(d / 360, 'hsl(' + d + ',100%,50%)'); });
    g.fillStyle = hues; g.fillRect(0, 0, w, h);
    var top = g.createLinearGradient(0, 0, 0, h / 2);
    top.addColorStop(0, '#fff'); top.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = top; g.fillRect(0, 0, w, h / 2);
    var bot = g.createLinearGradient(0, h / 2, 0, h);
    bot.addColorStop(0, 'rgba(0,0,0,0)'); bot.addColorStop(1, '#000');
    g.fillStyle = bot; g.fillRect(0, h / 2, w, h / 2);
  }

  function tsPick(e) {
    var r = el.tsPicker.getBoundingClientRect();
    var x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    var y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    var sat = y < 0.5 ? 1 - y * 2 : 1;
    var val = y < 0.5 ? 1 : 1 - (y - 0.5) * 2;
    var t = TS_TARGET[ts.tab];
    var patch = {};
    patch[t.c] = hsvToHex(Math.min(359.9, x * 360), sat, val);
    setField(patch);
    el.tsPickerDot.style.left = (x * 100) + '%';
    el.tsPickerDot.style.top = (y * 100) + '%';
    el.tsPickerDot.classList.remove('hidden');
    markChanged();
  }

  function openTextSheet(tab, opts) {
    opts = opts || {};
    if (ts) return;
    ts = { idx: state.selText, snap: Object.assign({}, selLayer()), tab: tab || 'color', isNew: !!opts.isNew };
    stop();
    document.body.classList.add('sheet-open');
    showModal(el.textSheet);
    var panel = el.previewCanvas.closest('.panel');
    panel.classList.add('sheet-target');
    document.body.style.paddingBottom = 'calc(' + el.textSheet.offsetHeight + 'px + env(safe-area-inset-bottom))';
    tsShowTab(ts.tab);
    document.body.style.paddingBottom = 'calc(' + el.textSheet.offsetHeight + 'px + env(safe-area-inset-bottom))';
    panel.scrollIntoView({ block: 'start' });
    if (opts.focusText) setTimeout(function () { el.tsText.focus(); }, 80);
  }

  function closeTextSheet(commit) {
    if (!ts) return;
    if (commit) {
      if (tsLayer().content.trim()) saveRecent(tsLayer());
    } else if (ts.isNew) {
      if (state.texts.length > 1) state.texts.splice(ts.idx, 1); else state.texts[0] = newLayer();
      state.selText = Math.min(state.selText, state.texts.length - 1);
    } else {
      state.texts[ts.idx] = newLayer(ts.snap);
    }
    ts = null;
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    hideModal(el.textSheet);
    document.body.classList.remove('sheet-open');
    document.body.style.paddingBottom = '';
    loadLayerIntoInputs();
    renderLayerChips();
    refreshPreview();
    markChanged();
  }

  /** Dock "Text" button: edit the selected text, or start a fresh one if it already has content. */
  function addTextAndEdit() {
    var isNew = false;
    if (selLayer().content.trim()) {
      if (state.texts.length >= MAX_TEXTS) { toast('You can have up to ' + MAX_TEXTS + ' texts.', 'warn'); return; }
      state.texts.push(newLayer({ y: 50 }));
      state.selText = state.texts.length - 1;
      isNew = true;
      loadLayerIntoInputs();
      renderLayerChips();
    }
    openTextSheet('color', { isNew: isNew, focusText: true });
  }

  function bindTextSheet() {
    // static parts
    SWATCHES.forEach(function (c) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ts-sw' + (c === 'rainbow' ? ' rainbow' : '');
      b.setAttribute('data-c', c);
      b.setAttribute('aria-label', c === 'rainbow' ? 'Custom colour' : 'Colour ' + c);
      if (c !== 'rainbow') b.style.background = c;
      el.tsSwatches.appendChild(b);
    });
    Object.keys(TEXT_FONTS).forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-font', k);
      b.setAttribute('aria-pressed', 'false');
      b.textContent = TEXT_FONTS[k].label;
      b.style.fontFamily = TEXT_FONTS[k].stack;
      el.tsFonts.appendChild(b);
    });
    el.tsDotHide = function () { el.tsPickerDot.classList.add('hidden'); };

    el.toolText.addEventListener('click', addTextAndEdit);
    el.btnTextStyle.addEventListener('click', function () { openTextSheet('color'); });
    el.tsOk.addEventListener('click', function () { closeTextSheet(true); });
    el.tsCancel.addEventListener('click', function () { closeTextSheet(false); });
    document.addEventListener('keydown', function (e) { if (ts && e.key === 'Escape') closeTextSheet(false); });

    el.textSheet.querySelector('.ts-tabs').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tab]');
      if (b && ts) tsShowTab(b.getAttribute('data-tab'));
    });

    el.tsText.addEventListener('input', function () { setField({ content: el.tsText.value }); });
    el.tsText.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); el.tsText.blur(); } });

    el.tsLetter.addEventListener('input', function () { setField({ letterSpacing: +el.tsLetter.value }); });
    el.tsLine.addEventListener('input', function () { setField({ lineSpacing: +el.tsLine.value }); });
    el.tsStrokeW.addEventListener('input', function () { setField({ strokeW: +el.tsStrokeW.value }); });
    el.tsPad.addEventListener('input', function () { setField({ bgPad: +el.tsPad.value }); });
    el.tsSize.addEventListener('input', function () { setField({ size: +el.tsSize.value }); });
    el.tsBold.addEventListener('change', function () { setField({ bold: el.tsBold.checked }); });
    el.tsNoFill.addEventListener('click', function () { setField({ bg: null }); });
    el.tsFonts.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-font]');
      if (b) setField({ font: b.getAttribute('data-font') });
    });

    el.tsSwatches.addEventListener('click', function (e) {
      var b = e.target.closest('.ts-sw');
      if (!b || !ts) return;
      var c = b.getAttribute('data-c');
      if (c === 'rainbow') {
        var cur = tsLayer()[TS_TARGET[ts.tab].c];
        el.tsNative.value = cur || '#ff0000';
        el.tsNative.classList.remove('hidden');
        el.tsNative.style.cssText = 'position:absolute;opacity:0;width:1px;height:1px;pointer-events:none';
        el.tsNative.click();
        return;
      }
      var patch = {};
      patch[TS_TARGET[ts.tab].c] = c;
      setField(patch);
      el.tsDotHide();
    });
    el.tsNative.addEventListener('input', function () {
      var patch = {};
      patch[TS_TARGET[ts.tab].c] = el.tsNative.value;
      setField(patch);
    });

    el.tsOpacity.addEventListener('input', function () {
      var patch = {};
      patch[TS_TARGET[ts.tab].a] = +el.tsOpacity.value;
      setField(patch);
    });

    var picking = false;
    el.tsPicker.addEventListener('pointerdown', function (e) { picking = true; el.tsPicker.setPointerCapture(e.pointerId); tsPick(e); });
    el.tsPicker.addEventListener('pointermove', function (e) { if (picking) tsPick(e); });
    ['pointerup', 'pointercancel'].forEach(function (t) { el.tsPicker.addEventListener(t, function () { picking = false; }); });
  }

  function bindUpload() {
    var zone = el.dropZone;
    zone.addEventListener('click', function () { el.fileInput.click(); });
    zone.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.fileInput.click(); }
    });
    el.fileInput.addEventListener('change', function () {
      var files = Array.prototype.slice.call(el.fileInput.files);
      el.fileInput.value = '';   // allow re-selecting the same file
      handleFiles(files);
    });

    ['dragenter', 'dragover'].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        e.preventDefault();
        zone.classList.add('dragover');
      });
    });
    ['dragleave', 'dragend'].forEach(function (ev) {
      zone.addEventListener(ev, function () { zone.classList.remove('dragover'); });
    });
    zone.addEventListener('drop', function (e) {
      e.preventDefault();
      zone.classList.remove('dragover');
      handleFiles(e.dataTransfer ? e.dataTransfer.files : []);
    });

    // Stop the browser from navigating away if a file is dropped outside the zone.
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });
  }

  /* ================================================================ projects
   * A project = one `projects` record (settings + ordered frame list) plus one PNG
   * per UNIQUE frame source (duplicated frames share a source, so duplicating a
   * frame costs no extra storage).
   *
   *   Save / Save as new copy : explicit, named, kept until you delete it
   *   Autosave draft          : written ~1.5 s after the last edit and when the app
   *                             goes to the background; offered for recovery on the
   *                             next launch if it was never saved or discarded
   * ======================================================================== */
  var DEFAULTS = null;           // factory settings, captured in init()
  var DRAFT_ID = ProjectStore.DRAFT_ID;
  var autosaveTimer = null;
  var statusRaf = false;
  var persistChain = Promise.resolve();
  var storageErrorShown = false;

  function pad2(n) { return String(n).padStart(2, '0'); }
  function fmtTime(ts) { var d = new Date(ts); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function fmtDate(ts) {
    var d = new Date(ts);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + fmtTime(ts);
  }
  function cleanName(v) { return String(v || '').replace(/\s+/g, ' ').trim().slice(0, 60); }

  /** Serialise everything that makes up the editable project. */
  function buildDoc() {
    return {
      version: DOC_VERSION,
      settings: getSettings(),
      extra: {
        lock: state.lock,
        ratio: state.ratio,
        dimsTouched: state.dimsTouched,
        initialSettings: state.initialSettings,
        usePerFrame: state.usePerFrame,
        baseDelay: state.baseDelay,
        trim: state.trim ? { startId: state.trim.startId, endId: state.trim.endId } : null
      },
      frames: state.frames.map(function (f) {
        return { id: f.id, srcId: f.srcId, label: f.label, delay: f.delay == null ? null : f.delay, alpha: !!f.alpha };
      }),
      currentIdx: state.currentIdx,
      nextId: state.nextId
    };
  }

  // The selected frame is deliberately not part of the signature: tapping thumbnails is not an edit.
  function docSignature(doc) { return JSON.stringify([doc.settings, doc.extra, doc.frames]); }
  function currentSig() { return docSignature(buildDoc()); }
  function isDirty() { return state.frames.length > 0 && currentSig() !== state.savedSig; }

  function setSelect(sel, value, fallback) {
    var ok = Array.prototype.some.call(sel.options, function (o) { return o.value === value; });
    sel.value = ok ? value : fallback;
  }

  /** Push saved (or default) settings back into the controls. */
  function applySettings(settings, extra) {
    var d = DEFAULTS;
    var m = Object.assign({}, d.settings, settings || {});
    var ex = Object.assign({}, d.extra, extra || {});

    el.outW.value = clampInt(m.w, MIN_OUT, MAX_OUT, d.settings.w);
    el.outH.value = clampInt(m.h, MIN_OUT, MAX_OUT, d.settings.h);
    state.rotation = [0, 90, 180, 270].indexOf(m.rotation) !== -1 ? m.rotation : 0;
    el.delay.value = clampInt(m.delay, 20, 1000, 100);
    el.toolSpeed.value = el.delay.value;
    setSelect(el.direction, m.direction, 'normal');
    setSelect(el.loopMode, m.loopMode, 'infinite');
    el.loopCount.value = clampInt(m.loopCount, 1, 100, 1);
    el.loopCount.disabled = el.loopMode.value !== 'count';
    setSelect(el.fitMode, m.fit, 'contain');
    el.bgColor.value = /^#[0-9a-f]{6}$/i.test(m.bg) ? m.bg : '#000000';
    el.bgTransparent.checked = !!m.bgTransparent;
    // projects saved before the Compress tool only have the old 1..30 sampler value
    state.compressQ = settings && settings.compressQ != null
      ? clampInt(settings.compressQ, 1, 100, 70)
      : (settings && settings.quality != null ? clampInt(Math.round(101 - (settings.quality - 1) / 0.29), 1, 100, 70) : 70);

    state.filter = ['none', 'grayscale', 'sepia', 'contrast', 'brightness'].indexOf(m.filter) !== -1 ? m.filter : 'none';
    Array.prototype.forEach.call(el.filterGroup.querySelectorAll('.chip'), function (c) {
      c.classList.toggle('active', c.getAttribute('data-filter') === state.filter);
    });
    el.brightness.value = clampInt(m.brightness, 50, 200, 130);
    el.brightnessLabel.textContent = el.brightness.value + '%';
    el.brightnessWrap.classList.toggle('hidden', state.filter !== 'brightness');

    var src = settings || {};
    var arr = Array.isArray(src.texts) ? src.texts : (src.text ? [src.text] : d.settings.texts);   // src.text = projects saved before text layers
    state.texts = arr.slice(0, MAX_TEXTS).map(newLayer);
    if (!state.texts.length) state.texts = [newLayer()];
    state.selText = 0;
    loadLayerIntoInputs();
    renderLayerChips();

    // lock / ratio / reset-tool baseline / timing mode
    setLock(!!ex.lock);
    var ratio = parseFloat(ex.ratio);
    state.ratio = ratio > 0 ? ratio : (el.outW.value / el.outH.value);
    el.toolLock.setAttribute('aria-pressed', String(state.lock));
    el.toolLock.innerHTML = state.lock ? '&#128274;' : '&#128275;';
    state.dimsTouched = !!ex.dimsTouched;
    state.initialSettings = Object.assign({}, d.extra.initialSettings, ex.initialSettings || {});
    state.baseDelay = clampInt(ex.baseDelay, 20, 1000, 100);
    state.trim = ex.trim && ex.trim.startId != null && ex.trim.endId != null ? { startId: ex.trim.startId, endId: ex.trim.endId } : null;
    state.usePerFrame = !!ex.usePerFrame;
    el.keepTiming.checked = state.usePerFrame;
    el.toolWidth.value = el.outW.value;
    el.toolHeight.value = el.outH.value;

    syncDelayLabel();
    syncTransparentUi();
    updateCompressSummary();
    refreshPreview();
  }

  function hideResult() {
    el.resultPanel.classList.add('hidden');
    if (state.resultUrl) { URL.revokeObjectURL(state.resultUrl); state.resultUrl = null; }
    state.resultBlob = null;
  }

  /** Rebuild the timeline from a stored document. Returns how many frames could not be restored. */
  async function loadDoc(doc, sources) {
    stop();
    var used = {};
    doc.frames.forEach(function (f) { used[f.srcId] = true; });
    var ids = Object.keys(used);
    var canvases = {};
    var thumbs = {};
    var cache = {};

    for (var i = 0; i < ids.length; i++) {
      var src = sources[ids[i]];
      if (src && src.blob) {
        try {
          canvases[ids[i]] = await loadImageToCanvas(src.blob);
          cache[ids[i]] = src.blob;
        } catch (e) { /* counted as missing below */ }
      }
      if (i % 5 === 4) {
        toast('Opening project… ' + (i + 1) + '/' + ids.length, '', 60000);
        await nextTick();
      }
    }

    var frames = [];
    var missing = 0;
    var maxId = 0;
    doc.frames.forEach(function (f) {
      var c = canvases[f.srcId];
      if (!c) { missing++; return; }
      if (!thumbs[f.srcId]) thumbs[f.srcId] = makeThumb(c, !!f.alpha);
      maxId = Math.max(maxId, f.id || 0);
      frames.push({
        id: f.id, srcId: f.srcId, source: c, thumb: thumbs[f.srcId], label: f.label || '',
        delay: f.delay == null ? null : f.delay, alpha: !!f.alpha
      });
    });

    state.frames = frames;
    state.blobCache = cache;
    state.nextId = Math.max(doc.nextId || 1, maxId + 1);
    applySettings(doc.settings, doc.extra);
    state.currentIdx = Math.min(Math.max(0, doc.currentIdx || 0), Math.max(0, frames.length - 1));
    state.seqPos = 0;
    hideResult();
    afterFramesChanged();
    return missing;
  }

  /* ---- persistence --------------------------------------------------- */

  function enqueue(fn) {
    var p = persistChain.then(fn);
    persistChain = p.catch(function () { /* keep the chain alive */ });
    return p;
  }

  function sourceBlob(frame) {
    var cached = state.blobCache[frame.srcId];
    if (cached) return Promise.resolve(cached);
    return new Promise(function (resolve, reject) {
      frame.source.toBlob(function (blob) {
        if (!blob) { reject(new Error('Could not encode a frame')); return; }
        state.blobCache[frame.srcId] = blob;
        resolve(blob);
      }, 'image/png');
    });
  }

  /** Write the CURRENT state to `targetId` (a project id or the draft slot). */
  function writeProject(targetId, meta) {
    // snapshot everything synchronously so the write is internally consistent
    var frames = state.frames.slice();
    var doc = buildDoc();
    var sig = docSignature(doc);
    var now = Date.now();
    doc.id = targetId;
    doc.name = meta.name;
    doc.createdAt = meta.createdAt || now;
    doc.updatedAt = now;
    doc.basedOn = meta.basedOn || null;

    var unique = {};
    var order = [];
    frames.forEach(function (f) {
      if (!unique[f.srcId]) { unique[f.srcId] = f; order.push(f.srcId); }
    });

    return ProjectStore.sourceIds(targetId).then(function (existing) {
      var out = [];
      return order.filter(function (id) { return !existing[id]; })
        .reduce(function (chain, id) {
          return chain.then(function () {
            return sourceBlob(unique[id]).then(function (blob) {
              out.push({ srcId: id, blob: blob, width: unique[id].source.width, height: unique[id].source.height });
            });
          });
        }, Promise.resolve())
        .then(function () { return out; });
    }).then(function (newSources) {
      var record = {
        id: targetId,
        name: meta.name,
        thumb: frames.length ? frames[0].thumb : null,
        createdAt: doc.createdAt,
        updatedAt: now,
        frameCount: frames.length,
        width: doc.settings.w,
        height: doc.settings.h,
        doc: doc
      };
      return ProjectStore.save(record, newSources, order);
    }).then(function () { return { doc: doc, sig: sig, now: now }; });
  }

  function reportStorageError(e, what) {
    var msg = (e && e.message) ? e.message : String(e);
    if (e && (e.name === 'QuotaExceededError' || /quota|full/i.test(msg))) msg = 'device storage is full';
    if (what === 'autosave') {
      if (storageErrorShown) return;      // don't nag on every edit
      storageErrorShown = true;
    }
    toast((what === 'autosave' ? 'Autosave failed: ' : 'Could not save: ') + msg, 'error', 7000);
  }

  function saveDraft() {
    return enqueue(function () {
      if (!state.autosaveArmed) return null;
      if (!state.frames.length) {
        // Nothing worth recovering. Only remove a draft THIS session created, so an
        // unanswered/unrestorable draft from a previous run is never wiped by an idle app.
        if (state.draftSig !== null) { state.draftSig = null; return ProjectStore.remove(DRAFT_ID); }
        return null;
      }
      var sig = currentSig();
      if (sig === state.savedSig) {
        if (state.draftSig !== null) { state.draftSig = null; return ProjectStore.remove(DRAFT_ID); }
        return null;
      }
      if (sig === state.draftSig) return null;
      return writeProject(DRAFT_ID, {
        name: state.projectName, createdAt: state.createdAt, basedOn: state.projectId
      }).then(function (r) {
        state.draftSig = r.sig;
        state.lastAutosave = r.now;
        storageErrorShown = false;
        updateStatus();
      });
    }).catch(function (e) { reportStorageError(e, 'autosave'); });
  }

  function clearDraft() {
    state.draftSig = null;
    state.lastAutosave = null;
    return enqueue(function () { return ProjectStore.remove(DRAFT_ID); });
  }

  function saveProject(name, asNew) {
    return enqueue(function () {
      var fresh = asNew || !state.projectId;
      var id = fresh ? ProjectStore.newId() : state.projectId;
      var created = fresh ? Date.now() : (state.createdAt || Date.now());
      return writeProject(id, { name: name, createdAt: created }).then(function (r) {
        state.projectId = id;
        state.projectName = name;
        state.createdAt = created;
        state.savedSig = r.sig;
        state.draftSig = null;
        state.lastAutosave = null;
        return ProjectStore.remove(DRAFT_ID);        // the saved copy supersedes the draft
      });
    }).then(updateStatus);
  }

  /* ---- status + change tracking -------------------------------------- */

  function updateStatus() {
    var dirty = isDirty();
    var text, cls = '';
    if (!state.frames.length && !state.projectId) {
      text = 'New project';
    } else if (dirty) {
      text = state.projectName + ' · ' + (state.projectId ? 'unsaved changes' : 'not saved yet');
      if (state.lastAutosave) text += ' · autosaved ' + fmtTime(state.lastAutosave);
      cls = 'dirty';
    } else {
      text = state.projectName + ' · saved';
      cls = 'saved';
    }
    el.projectStatus.textContent = text;
    el.projectStatus.className = 'project-status ' + cls;
    el.btnSave.classList.toggle('has-changes', dirty);
  }

  function markChanged() {
    if (edSync) edSync();
    if (!state.autosaveArmed) return;
    if (!statusRaf) {
      statusRaf = true;
      requestAnimationFrame(function () { statusRaf = false; updateStatus(); });
    }
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(saveDraft, AUTOSAVE_DELAY);
  }

  function flushDraft() {
    if (!state.autosaveArmed) return;
    clearTimeout(autosaveTimer);
    saveDraft();
  }

  /* ---- dialogs -------------------------------------------------------- */

  function showModal(node) { node.classList.remove('hidden'); }
  function hideModal(node) { node.classList.add('hidden'); }

  function openProjectsModal() {
    el.projectName.value = state.projectId ? state.projectName : '';
    el.btnSaveAs.classList.toggle('hidden', !state.projectId);
    showModal(el.projectsModal);
    renderProjectList();
    if (!state.projectId) setTimeout(function () { el.projectName.focus(); }, 50);
  }

  function renderProjectList() {
    return ProjectStore.list().then(function (rows) {
      el.projectList.innerHTML = '';
      if (!rows.length) {
        var empty = document.createElement('p');
        empty.className = 'project-empty';
        empty.textContent = 'No saved projects yet. Name your project above and tap Save.';
        el.projectList.appendChild(empty);
        return;
      }
      rows.forEach(function (row) { el.projectList.appendChild(projectItem(row)); });
    }).catch(function (e) {
      el.projectList.innerHTML = '';
      var err = document.createElement('p');
      err.className = 'project-empty';
      err.textContent = 'Could not read saved projects: ' + (e && e.message ? e.message : e);
      el.projectList.appendChild(err);
    });
  }

  function smallButton(text, handler, danger) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-ghost btn-sm';
    if (danger) b.style.color = '#fca5a5';
    b.textContent = text;
    b.addEventListener('click', handler);
    return b;
  }

  function projectItem(row) {
    var item = document.createElement('div');
    item.className = 'project-item' + (row.id === state.projectId ? ' current' : '');

    var img = document.createElement('img');
    img.className = 'pthumb';
    img.alt = '';
    if (row.thumb) img.src = row.thumb;

    var body = document.createElement('div');
    body.style.minWidth = '0';
    var name = document.createElement('div');
    name.className = 'pname';
    name.textContent = row.name;
    var meta = document.createElement('div');
    meta.className = 'pmeta';
    meta.textContent = row.frameCount + ' frame' + (row.frameCount === 1 ? '' : 's') + ' · ' +
      row.width + '×' + row.height + ' · ' + fmtDate(row.updatedAt) + (row.id === state.projectId ? ' · open' : '');

    var actions = document.createElement('div');
    actions.className = 'pactions';
    actions.appendChild(smallButton('Open', function () { openProjectById(row.id); }));
    actions.appendChild(smallButton('Rename', function () { startRename(row, name); }));
    actions.appendChild(smallButton('Delete', function () { deleteProjectById(row); }, true));

    body.appendChild(name);
    body.appendChild(meta);
    body.appendChild(actions);
    item.appendChild(img);
    item.appendChild(body);
    return item;
  }

  function startRename(row, nameNode) {
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'input pname-input';
    input.maxLength = 60;
    input.value = row.name;
    nameNode.replaceWith(input);
    input.focus();
    input.select();
    var done = false;
    function commit(save) {
      if (done) return;
      done = true;
      var next = cleanName(input.value);
      if (!save || !next || next === row.name) { renderProjectList(); return; }
      enqueue(function () { return ProjectStore.rename(row.id, next); }).then(function () {
        if (row.id === state.projectId) { state.projectName = next; updateStatus(); }
        renderProjectList();
      }).catch(function (e) { toast('Could not rename: ' + (e && e.message ? e.message : e), 'error'); renderProjectList(); });
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); commit(true); }
      if (e.key === 'Escape') { e.stopPropagation(); commit(false); }
    });
    input.addEventListener('blur', function () { commit(true); });
  }

  /* ---- project actions ------------------------------------------------ */

  async function doSave(name, asNew) {
    if (!state.frames.length) { toast('Add some frames before saving.', 'warn'); return; }
    if (state.importing || state.extracting) { toast('Wait for the import to finish first.', 'warn'); return; }
    name = cleanName(name) || (state.projectId && !asNew ? state.projectName : DEFAULT_PROJECT_NAME);
    clearTimeout(autosaveTimer);
    toast('Saving…', '', 60000);
    try {
      await saveProject(name, asNew);
      toast('Saved “' + name + '”', 'ok');
      hideModal(el.projectsModal);
    } catch (e) {
      reportStorageError(e, 'save');
    }
  }

  async function openProjectById(id) {
    if (state.importing || state.extracting) { toast('Wait for the current task to finish first.', 'warn'); return; }
    if (id !== state.projectId || isDirty()) {
      if (isDirty() && !confirm('Open another project? Unsaved changes in the current one will be lost.')) return;
    }
    clearTimeout(autosaveTimer);
    hideModal(el.projectsModal);
    toast('Opening project…', '', 60000);
    try {
      var data = await ProjectStore.load(id);
      if (!data) { toast('That project no longer exists.', 'error'); return; }
      var missing = await loadDoc(data.record.doc, data.sources);
      state.projectId = id;
      state.projectName = data.record.name;
      state.createdAt = data.record.createdAt;
      state.savedSig = missing ? null : currentSig();   // missing frames => differs from what is stored
      await clearDraft();
      updateStatus();
      toast(missing ? 'Opened, but ' + missing + ' frame(s) could not be restored.' : 'Opened “' + data.record.name + '”',
        missing ? 'warn' : 'ok', missing ? 7000 : 2500);
    } catch (e) {
      toast('Could not open the project: ' + (e && e.message ? e.message : e), 'error', 8000);
    }
  }

  async function newProject() {
    if (isDirty() && !confirm('Start a new project? Unsaved changes in the current one will be lost.')) return;
    clearTimeout(autosaveTimer);
    stop();
    state.frames = [];
    state.blobCache = {};
    state.currentIdx = 0;
    state.seqPos = 0;
    applySettings(null, null);
    hideResult();
    state.projectId = null;
    state.projectName = DEFAULT_PROJECT_NAME;
    state.createdAt = null;
    afterFramesChanged();
    state.savedSig = currentSig();
    await clearDraft();
    updateStatus();
    hideModal(el.projectsModal);
    toast('New project', 'ok', 1500);
  }

  async function deleteProjectById(row) {
    if (!confirm('Delete “' + row.name + '”? This cannot be undone.')) return;
    try {
      await enqueue(function () { return ProjectStore.remove(row.id); });
      if (row.id === state.projectId) {
        // the open document is no longer backed by a saved copy
        state.projectId = null;
        state.createdAt = null;
        state.savedSig = null;
        markChanged();
        updateStatus();
      }
      renderProjectList();
      toast('Deleted “' + row.name + '”', 'ok', 2000);
    } catch (e) {
      toast('Could not delete: ' + (e && e.message ? e.message : e), 'error');
    }
  }

  /* ---- startup: crash / close recovery -------------------------------- */

  function askRecovery(rec) {
    var doc = rec.doc;
    el.recoverInfo.textContent = 'GIF Studio found unsaved work from ' + fmtDate(rec.updatedAt) +
      ' (“' + (doc.name || DEFAULT_PROJECT_NAME) + '”, ' + doc.frames.length + ' frame' +
      (doc.frames.length === 1 ? '' : 's') + '). Restore it?';
    showModal(el.recoverModal);
    return new Promise(function (resolve) {
      el.btnRecover.onclick = function () { hideModal(el.recoverModal); resolve('restore'); };
      el.btnDiscardDraft.onclick = function () { hideModal(el.recoverModal); resolve('discard'); };
    });
  }

  async function checkRecovery() {
    var rec = await ProjectStore.get(DRAFT_ID);
    if (!rec || !rec.doc || !rec.doc.frames || !rec.doc.frames.length) return;

    if (await askRecovery(rec) === 'discard') {
      await ProjectStore.remove(DRAFT_ID);
      return;
    }
    toast('Restoring your work…', '', 60000);
    var data = await ProjectStore.load(DRAFT_ID);
    var doc = data.record.doc;
    var missing = await loadDoc(doc, data.sources);

    state.projectName = doc.name || DEFAULT_PROJECT_NAME;
    state.createdAt = doc.createdAt || null;
    state.projectId = null;
    state.savedSig = null;
    if (doc.basedOn) {                         // the draft was an edit of a saved project
      var base = await ProjectStore.get(doc.basedOn);
      if (base) {
        state.projectId = base.id;
        state.createdAt = base.createdAt;
        state.savedSig = docSignature(base.doc);
      }
    }
    state.draftSig = currentSig();
    state.lastAutosave = rec.updatedAt;
    toast(missing ? 'Restored, but ' + missing + ' frame(s) were lost.' : 'Your work was restored.', missing ? 'warn' : 'ok', 3500);
  }

  async function initProjects() {
    var recovered = false;
    try {
      ProjectStore.requestPersistence();
      await checkRecovery();
      recovered = state.frames.length > 0;
      if (!recovered) state.savedSig = currentSig();   // empty editor = clean baseline
      state.autosaveArmed = true;
      updateStatus();
    } catch (e) {
      // Storage unavailable (private mode, blocked…): the editor still works, just without saving.
      state.autosaveArmed = false;
      el.projectStatus.textContent = 'Saving unavailable';
      toast('Project saving is unavailable here: ' + (e && e.message ? e.message : e), 'warn', 6000);
    }
  }

  function bindProjects() {
    el.btnProjects.addEventListener('click', openProjectsModal);
    el.projectsClose.addEventListener('click', function () { hideModal(el.projectsModal); });
    el.projectsModal.querySelector('.modal-backdrop').addEventListener('click', function () { hideModal(el.projectsModal); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !el.projectsModal.classList.contains('hidden')) hideModal(el.projectsModal);
    });

    el.btnSave.addEventListener('click', function () {
      if (!state.frames.length) { toast('Add some frames before saving.', 'warn'); return; }
      if (state.projectId) doSave(state.projectName, false);
      else openProjectsModal();
    });
    el.btnSaveProject.addEventListener('click', function () { doSave(el.projectName.value, false); });
    el.btnSaveAs.addEventListener('click', function () { doSave(el.projectName.value, true); });
    el.projectName.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); doSave(el.projectName.value, false); }
    });
    el.btnNewProject.addEventListener('click', newProject);

    // Anything the person does may have changed the project: re-check after the handler ran.
    ['input', 'change', 'click'].forEach(function (type) {
      document.addEventListener(type, function () { setTimeout(markChanged, 0); });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flushDraft();
    });
    window.addEventListener('pagehide', flushDraft);
  }

  /* ----------------------------------------------------------------- init */
  /* --------------------------------------------------------------- manage */
  function bindManage() {
    var $ = function (id) { return document.getElementById(id); };
    var past = [], future = [], sel = null, after = null, input = $('mgInput');
    function snap() { return { f: state.frames.slice(), t: state.trim && Object.assign({}, state.trim) }; }
    function remember(s) { past.push(s || snap()); if (past.length > 30) past.shift(); future = []; }
    function apply() {
      var has = function (id) { return state.frames.some(function (f) { return f.id === id; }); };
      if (state.trim && !(has(state.trim.startId) && has(state.trim.endId))) state.trim = null;
      sel = null; stop(); state.seqPos = 0; afterFramesChanged(); draw();
    }
    function step(from, to) {
      if (!from.length) return;
      to.push(snap()); var s = from.pop(); state.frames = s.f; state.trim = s.t; apply();
    }
    function pick(accept, capture, index) {
      after = index; input.accept = accept; input.multiple = !capture && accept.indexOf('video') < 0;
      if (capture) input.setAttribute('capture', 'environment'); else input.removeAttribute('capture');
      input.click();
    }
    input.addEventListener('change', async function () {
      var files = Array.prototype.slice.call(input.files), s = snap(), n = state.frames.length, at = after;
      input.value = '';
      if (files.some(isVideoFile)) {          // video frames are appended via the video panel
        $('mgSheet').classList.add('hidden'); el.vidReplace.checked = false;
        await handleFiles(files); el.videoPanel.scrollIntoView({ behavior: 'smooth' }); return;
      }
      await handleFiles(files);
      if (state.frames.length === n) return;
      remember(s);
      if (at != null) { var added = state.frames.splice(n); Array.prototype.splice.apply(state.frames, [at + 1, 0].concat(added)); }
      apply();
    });
    function button(cls, text, label, fn) {
      var b = actionButton(text, label, fn); b.className = cls; return b;
    }
    function selected(i) { return sel && i >= Math.min(sel[0], sel[1]) && i <= Math.max(sel[0], sel[1]); }
    function draw() {
      var grid = $('mgGrid'); grid.innerHTML = '';
      state.frames.forEach(function (frame, i) {
        var tile = document.createElement('div'); tile.className = 'mg-tile' + (selected(i) ? ' on' : '');
        var img = document.createElement('img'); img.src = frame.thumb; img.alt = 'Frame ' + (i + 1); img.loading = 'lazy';
        img.addEventListener('click', function () {
          if (sel && sel[0] === i && sel[1] === i) sel = null;
          else sel = sel && sel[0] === sel[1] ? [sel[0], i] : [i, i];
          var top = grid.scrollTop; draw(); grid.scrollTop = top;
        });
        var num = document.createElement('span'); num.textContent = i + 1;
        tile.append(img, num,
          button('mg-del', '−', 'Remove frame', function () { remember(); state.frames.splice(i, 1); keep(); }),
          button('mg-ins', '+▣', 'Insert photo after', function () { pick('image/*', false, i); }),
          button('mg-dup', '⧉', 'Duplicate', function () {
            if (state.frames.length >= MAX_FRAMES_TOTAL) return toast('Frame limit reached.', 'warn');
            remember(); state.frames.splice(i + 1, 0, Object.assign({}, frame, { id: state.nextId++ })); keep();
          }));
        grid.appendChild(tile);
      });
      $('mgCount').textContent = state.frames.length + '/' + MAX_FRAMES_TOTAL + ' frames';
      $('mgUndo').disabled = !past.length; $('mgRedo').disabled = !future.length;
      $('mgRemove').disabled = !sel;
    }
    function keep() { var top = $('mgGrid').scrollTop; apply(); $('mgGrid').scrollTop = top; }
    $('toolManage').addEventListener('click', function () {
      var hidden = $('managePanel').classList.toggle('hidden');
      this.setAttribute('aria-expanded', String(!hidden));
    });
    $('mgEdit').addEventListener('click', function () {
      if (!state.frames.length) return toast('Add a GIF, photo or video first.', 'warn');
      stop(); past = []; future = []; sel = null; draw(); $('mgSheet').classList.remove('hidden');
    });
    $('mgClose').addEventListener('click', function () { $('mgSheet').classList.add('hidden'); });
    $('mgUndo').addEventListener('click', function () { step(past, future); });
    $('mgRedo').addEventListener('click', function () { step(future, past); });
    $('mgRemove').addEventListener('click', function () {
      if (!sel) return;
      remember(); state.frames.splice(Math.min(sel[0], sel[1]), Math.abs(sel[1] - sel[0]) + 1); keep();
    });
    $('mgAdd').addEventListener('click', function () { pick('image/*', false, null); });
    $('mgGif').addEventListener('click', function () { pick('image/gif', false, null); });
    $('mgPhoto').addEventListener('click', function () { pick('image/png,image/jpeg,image/webp', false, null); });
    $('mgVideo').addEventListener('click', function () { pick('video/mp4,video/webm', false, null); });
    $('mgCamera').addEventListener('click', function () { pick('image/*', true, null); });
  }

  /* --------------------------------------------------------------- editor */
  var edSync = null, edHead = null;
  async function exportWebp(button) {
    if (!state.frames.length || state.exporting) return;
    stop(); state.exporting = true; button.disabled = true;
    try {
      var s = getSettings(), starts = frameStarts(s), order = playOrder(s.direction), canvas = document.createElement('canvas');
      var u24 = function (v) { return [v & 255, v >> 8 & 255, v >> 16 & 255]; };
      var chunk = function (id, data) {
        var out = new Uint8Array(8 + data.length + (data.length & 1));
        out.set(new TextEncoder().encode(id)); new DataView(out.buffer).setUint32(4, data.length, true); out.set(data, 8);
        return out;
      };
      var frames = [];
      for (var i = 0; i < order.length; i++) {
        button.textContent = 'Encoding WebP ' + (i + 1) + '/' + order.length;
        paintFrame(canvas, order[i], s, starts, false);
        var blob = await new Promise(function (ok) { canvas.toBlob(ok, 'image/webp', Math.max(0.01, s.compressQ / 100)); });
        if (!blob || blob.type !== 'image/webp') throw new Error('This device cannot encode WebP');
        var src = new Uint8Array(await blob.arrayBuffer()), view = new DataView(src.buffer), parts = [];
        for (var at = 12; at + 8 <= src.length;) {
          var id = String.fromCharCode.apply(null, src.subarray(at, at + 4)), len = view.getUint32(at + 4, true), end = at + 8 + len + (len & 1);
          if (id === 'ALPH' || id === 'VP8 ' || id === 'VP8L') parts.push(src.slice(at, end));
          at = end;
        }
        var head = new Uint8Array([0, 0, 0, 0, 0, 0].concat(u24(s.w - 1), u24(s.h - 1), u24(frameDelay(state.frames[order[i]], s)), [2]));
        frames.push(chunk('ANMF', new Uint8Array(await new Blob([head].concat(parts)).arrayBuffer())));
      }
      var loops = s.loopMode === 'infinite' ? 0 : Math.max(1, s.loopCount);
      var body = [new TextEncoder().encode('WEBP'), chunk('VP8X', new Uint8Array([0x12, 0, 0, 0].concat(u24(s.w - 1), u24(s.h - 1)))),
        chunk('ANIM', new Uint8Array([0, 0, 0, 0, loops & 255, loops >> 8]))].concat(frames);
      var size = new Uint8Array(4);
      new DataView(size.buffer).setUint32(0, body.reduce(function (n, p) { return n + p.length; }, 0), true);
      await deliverBlob(new Blob([new TextEncoder().encode('RIFF'), size].concat(body), { type: 'image/webp' }), 'animation-' + Date.now() + '.webp', 'WebP');
    } catch (e) { toast('WebP export failed: ' + (e.message || e), 'error', 6000); }
    state.exporting = false; button.disabled = false; button.textContent = 'Export animated WebP';
  }

  function bindEditor() {
    var $ = function (id) { return document.getElementById(id); };
    var root = document.createElement('div'); root.id = 'ed';
    root.innerHTML = '<header><button data-a="back" aria-label="More options">‹</button><b>Edit</b><button data-a="undo" aria-label="Undo">↶</button><button data-a="redo" aria-label="Redo">↷</button><button data-a="done" aria-label="Make GIF">✓</button></header>' +
      '<div class="ed-stage"><button class="ed-empty">Tap to add a GIF, photos or a video</button></div>' +
      '<button class="ed-play" aria-label="Play or pause">▶</button>' +
      '<div class="ed-scrub"><span>1</span><input type="range" min="1" value="1" aria-label="Frame"><span class="ed-n">1</span></div>' +
      '<div class="ed-ctx"><div class="ed-trim"><span></span><div class="ed-strip"><div class="ed-thumbs"></div><div class="ed-win"><i>‹</i><i>›</i></div></div><span></span></div></div><nav></nav>';
    document.body.appendChild(root);
    var back = document.createElement('button'); back.id = 'edOpen'; back.textContent = '‹ Editor'; document.body.appendChild(back);
    var q = function (s) { return root.querySelector(s); };
    var stage = q('.ed-stage'), ctx = q('.ed-ctx'), trim = q('.ed-trim'), strip = q('.ed-strip'), scrub = q('input'), nav = q('nav');
    stage.appendChild(el.previewCanvas);
    var speed = $('speedRulerWrap'), size = $('toolResizePanel'), manage = $('managePanel');
    [manage, speed, size].forEach(function (n) { ctx.appendChild(n); });

    function show(on) {
      root.classList.toggle('hidden', !on); back.classList.toggle('hidden', on);
      document.body.classList.toggle('ed-on', on);
    }
    var tab = 'Manage';
    function select(name) {
      tab = name;
      manage.classList.toggle('hidden', name !== 'Manage'); speed.classList.toggle('hidden', name !== 'Speed');
      size.classList.toggle('hidden', name !== 'Resize'); ctx.querySelector('.ed-anim').classList.toggle('hidden', name !== 'Animate'); trim.classList.toggle('hidden', name !== 'Trim');
      Array.prototype.forEach.call(nav.children, function (b) { b.classList.toggle('on', b.textContent === name); });
      edSync();
    }
    var actions = {
      Text: function () { el.toolText.click(); }, Rotate: function () { el.toolRotate.click(); },
      Compress: function () { el.toolCompress.click(); },
      Reset: function () { el.toolReset.click(); if (state.frames.length) setTrim(0, state.frames.length - 1); }
    };
    ['Manage', 'Speed', 'Text', 'Resize', 'Rotate', 'Compress', 'Trim', 'Animate', 'Reset'].forEach(function (name) {
      var b = document.createElement('button'); b.textContent = name;
      b.addEventListener('click', actions[name] || function () { select(name); });
      nav.appendChild(b);
    });

    var past = [], future = [], last = null, timer = 0, sig = '';
    bindTools();
    var anim = document.createElement('div'); anim.className = 'ed-anim hidden'; ctx.appendChild(anim);
    ['None', 'Fade', 'Bounce', 'Pulse', 'Slide'].forEach(function (name) {
      var b = document.createElement('button'); b.textContent = name; b.className = name === 'None' ? 'on' : '';
      b.addEventListener('click', function () {
        state.textAnim = name.toLowerCase();
        Array.prototype.forEach.call(anim.children, function (o) { o.classList.toggle('on', o === b); });
        if (!state.texts.some(function (t) { return (t.text || '').trim(); })) toast('Add some text first with the Text tool.', 'warn');
        refreshPreview(); markChanged();
      });
      anim.appendChild(b);
    });
    var webp = document.createElement('button');
    webp.type = 'button'; webp.className = 'btn btn-ghost w-full mt-2'; webp.textContent = 'Export animated WebP';
    webp.addEventListener('click', function () { exportWebp(webp); });
    el.btnGenerate.insertAdjacentElement('afterend', webp);
    function bindTools() {
      var fx = document.createElement('div'); fx.id = 'fxSheet'; fx.className = 'hidden';
      fx.innerHTML = '<header><button id="fxCancel" aria-label="Cancel">✕</button><b></b><button id="fxUndo" aria-label="Undo">↶</button><button id="fxRedo" aria-label="Redo">↷</button><button id="fxOk" aria-label="Apply">✓</button></header>' +
        '<div class="fx-stage"><canvas></canvas></div><div class="fx-bar"></div>' +
        '<div class="fx-pen"><div class="fx-row"><input class="fx-size" type="range" min="1" max="40" value="15" aria-label="Brush size"><span>15</span></div>' +
        '<div class="fx-row"><input class="fx-alpha" type="range" min="10" max="100" value="100" aria-label="Opacity"><button data-d="0" aria-label="Solid line">—</button><button data-d="1" aria-label="Dashed line">- -</button></div>' +
        '<input class="fx-hue" type="range" min="0" max="999" value="0" aria-label="Colour"><nav><button data-t="pen">Pen</button><button data-t="erase">Eraser</button><button data-t="reset">Reset</button></nav></div>';
      document.body.appendChild(fx);
      var view = fx.querySelector('canvas'), bar = fx.querySelector('.fx-bar'), layer = document.createElement('canvas');
      var mode, base, box, from, color, sticker, filter;
      var adj = document.createElement('div'); adj.className = 'fx-adj'; fx.insertBefore(adj, bar);
      adj.innerHTML = '<label class="a-size">Size<input type="range" min="8" max="90" value="25"></label><button class="a-size">Delete</button>' +
        '<label class="a-col">Contrast<input type="range" min="50" max="200" value="100"></label><label class="a-col">Saturation<input type="range" min="0" max="250" value="100"></label>';
      var inputs = adj.querySelectorAll('input'), sizeAdj = inputs[0], conAdj = inputs[1], satAdj = inputs[2];
      var picked = null, grab = null, preset = 'none';
      function colour() {
        filter = ((preset === 'none' ? '' : preset + ' ') + (conAdj.value != 100 ? 'contrast(' + conAdj.value / 100 + ') ' : '') +
          (satAdj.value != 100 ? 'saturate(' + satAdj.value / 100 + ')' : '')).trim() || 'none';
        paint();
      }
      conAdj.addEventListener('input', colour); satAdj.addEventListener('input', colour);
      sizeAdj.addEventListener('input', function () { if (picked && ops.indexOf(picked) >= 0) { picked.size = sizeAdj.value / 100; render(); } });
      adj.querySelector('button').addEventListener('click', function () { ops = ops.filter(function (o) { return o !== picked; }); picked = null; render(); });
      var ops = [], redo = [], current = null, tool = 'pen', dashed = false;
      var pen = fx.querySelector('.fx-pen'), sizeIn = pen.querySelector('.fx-size'), alphaIn = pen.querySelector('.fx-alpha'), hue = pen.querySelector('.fx-hue');
      var stops = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000', '#5d4037', '#ffffff', '#000000'];
      hue.style.background = 'linear-gradient(90deg,' + stops.join() + ')';
      var probe = document.createElement('canvas'); probe.width = 1000; probe.height = 1;
      var pc = probe.getContext('2d', { willReadFrequently: true }), grad = pc.createLinearGradient(0, 0, 1000, 0);
      stops.forEach(function (v, i) { grad.addColorStop(i / (stops.length - 1), v); });
      pc.fillStyle = grad; pc.fillRect(0, 0, 1000, 1);
      function render() {                    // replay every mark, so undo and opacity stay exact
        var c = layer.getContext('2d');
        c.clearRect(0, 0, layer.width, layer.height);
        ops.forEach(function (o) {
          c.save();
          if (o.ch) {
            c.font = Math.round(Math.min(layer.width, layer.height) * o.size) + 'px sans-serif';
            c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(o.ch, o.pts[0].x, o.pts[0].y);
          } else {
            c.globalCompositeOperation = o.erase ? 'destination-out' : 'source-over';
            c.globalAlpha = o.erase ? 1 : o.alpha; c.strokeStyle = o.color; c.lineWidth = o.width;
            c.lineCap = c.lineJoin = 'round';
            if (o.dash) c.setLineDash([o.width, o.width * 2]);
            c.beginPath(); c.moveTo(o.pts[0].x, o.pts[0].y);
            o.pts.forEach(function (p) { c.lineTo(p.x, p.y + 0.01); });
            c.stroke();
          }
          c.restore();
        });
        $('fxUndo').disabled = !ops.length; $('fxRedo').disabled = !redo.length;
        paint();
      }
      function penUi() {
        pen.querySelector('span').textContent = sizeIn.value;
        var d = pen.querySelectorAll('[data-d]');
        d[0].classList.toggle('on', !dashed); d[1].classList.toggle('on', dashed);
        Array.prototype.forEach.call(pen.querySelectorAll('[data-t]'), function (b) { b.classList.toggle('on', b.getAttribute('data-t') === tool); });
        alphaIn.style.setProperty('--c', color);
      }
      sizeIn.addEventListener('input', penUi);
      hue.addEventListener('input', function () {
        var d = pc.getImageData(+hue.value, 0, 1, 1).data;
        color = 'rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')'; tool = 'pen'; penUi();
      });
      pen.addEventListener('click', function (e) {
        var b = e.target.closest('button'); if (!b) return;
        var t = b.getAttribute('data-t');
        if (t === 'reset') { ops = []; redo = []; render(); }
        else if (t) tool = t;
        else dashed = b.getAttribute('data-d') === '1';
        penUi();
      });
      $('fxUndo').addEventListener('click', function () { if (ops.length) { redo.push(ops.pop()); render(); } });
      $('fxRedo').addEventListener('click', function () { if (redo.length) { ops.push(redo.pop()); render(); } });
      function paint() {
        var c = view.getContext('2d');
        c.clearRect(0, 0, view.width, view.height);
        c.filter = filter; c.drawImage(base, 0, 0); c.filter = 'none';
        c.drawImage(layer, 0, 0);
        if (mode === 'Crop' && box) {
          c.strokeStyle = '#f0518c'; c.lineWidth = Math.max(2, view.width / 150);
          c.strokeRect(box.x, box.y, box.w, box.h);
        }
      }
      function choice(label, fn) {
        var b = document.createElement('button'); b.textContent = label;
        b.addEventListener('click', function () {
          Array.prototype.forEach.call(bar.querySelectorAll('button'), function (o) { o.classList.toggle('on', o === b); });
          fn(); paint();
        });
        bar.appendChild(b); return b;
      }
      function open(name) {
        if (!state.frames.length) return toast('Add some frames first.', 'warn');
        stop(); mode = name; box = null; filter = 'none'; color = '#ffffff'; sticker = '😂';
        base = state.frames[state.currentIdx].source;
        view.width = layer.width = base.width; view.height = layer.height = base.height;
        ops = []; redo = []; bar.innerHTML = '';
        var drawing = name === 'Draw' || name === 'Eraser';
        fx.querySelector('b').textContent = drawing ? 'Drawing' : name;
        tool = name === 'Eraser' ? 'erase' : 'pen';
        if (drawing) { hue.value = 0; color = 'rgb(255,0,0)'; dashed = false; penUi(); }
        pen.classList.toggle('hidden', !drawing); bar.classList.toggle('hidden', drawing);
        $('fxUndo').classList.toggle('hidden', !(drawing || name === 'Stickers')); $('fxRedo').classList.toggle('hidden', !(drawing || name === 'Stickers'));
        if (name === 'Stickers') ['😂', '😍', '😭', '😎', '🔥', '💯', '❤️', '👍', '🚀', '💀'].forEach(function (v) { choice(v, function () { sticker = v; }); });
        if (name === 'Effects') [['None', 'none'], ['Gray', 'grayscale(1)'], ['Sepia', 'sepia(1)'], ['Invert', 'invert(1)'], ['Vivid', 'saturate(2)'], ['Contrast', 'contrast(1.6)'], ['Blur', 'blur(3px)']].forEach(function (v) { choice(v[0], function () { preset = v[1]; colour(); }); });
        if (name === 'Crop') bar.textContent = 'Drag across the picture. Crop applies to every frame.';
        picked = null; preset = 'none'; conAdj.value = satAdj.value = 100; sizeAdj.value = 25;
        adj.classList.toggle('hidden', name !== 'Stickers' && name !== 'Effects');
        Array.prototype.forEach.call(adj.children, function (n) { n.classList.toggle('hidden', !n.classList.contains(name === 'Stickers' ? 'a-size' : 'a-col')); });
        fx.classList.remove('hidden'); render();
      }
      function point(e) {
        var r = view.getBoundingClientRect();
        var clamp = function (v, max) { return Math.max(0, Math.min(max, v)); };
        return { x: clamp((e.clientX - r.left) * view.width / r.width, view.width), y: clamp((e.clientY - r.top) * view.height / r.height, view.height) };
      }
      function use(p) {
        if (mode === 'Crop') box = { x: Math.min(from.x, p.x), y: Math.min(from.y, p.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) };
        else if (mode === 'Stickers') { if (picked) picked.pts = [{ x: p.x + grab.x, y: p.y + grab.y }]; }
        else if (current) current.pts.push(p);
        if (mode === 'Crop') paint(); else render();
      }
      view.addEventListener('pointerdown', function (e) {
        e.preventDefault(); view.setPointerCapture(e.pointerId); from = point(e); current = null;
        if (mode === 'Stickers') {
          var side = Math.min(layer.width, layer.height);
          picked = ops.slice().reverse().find(function (o) { return Math.hypot(o.pts[0].x - from.x, o.pts[0].y - from.y) < o.size * side / 2; });
          if (!picked) { picked = { ch: sticker, pts: [from], size: sizeAdj.value / 100 }; ops.push(picked); redo = []; }
          sizeAdj.value = picked.size * 100; grab = { x: picked.pts[0].x - from.x, y: picked.pts[0].y - from.y };
          render(); return;
        }
        if (mode === 'Draw' || mode === 'Eraser') {
          current = { erase: tool === 'erase', color: color, alpha: alphaIn.value / 100, dash: dashed && tool === 'pen',
            width: sizeIn.value / 500 * Math.max(layer.width, layer.height), pts: [from] };
          ops.push(current); redo = [];
        } else if (mode !== 'Crop') return;
        use(from);
      });
      view.addEventListener('pointermove', function (e) { if (view.hasPointerCapture(e.pointerId)) use(point(e)); });
      $('fxCancel').addEventListener('click', function () { fx.classList.add('hidden'); });
      $('fxOk').addEventListener('click', function () {
        fx.classList.add('hidden');
        var crop = mode === 'Crop';
        if (crop && (!box || box.w < 16 || box.h < 16)) return;
        var r = trimRange(), done = new Map();
        var rel = crop && { x: box.x / view.width, y: box.y / view.height, w: box.w / view.width, h: box.h / view.height };
        clearTimeout(timer); record();
        state.frames = state.frames.map(function (f, i) {
          if (!crop && (i < r.s || i > r.e)) return f;
          var made = done.get(f.source);
          if (!made) {
            var src = f.source, out = document.createElement('canvas');
            var q = rel || { x: 0, y: 0, w: 1, h: 1 };
            out.width = Math.max(1, Math.round(q.w * src.width)); out.height = Math.max(1, Math.round(q.h * src.height));
            var c = out.getContext('2d');
            c.filter = filter;
            c.drawImage(src, q.x * src.width, q.y * src.height, q.w * src.width, q.h * src.height, 0, 0, out.width, out.height);
            c.filter = 'none';
            if (!crop) c.drawImage(layer, 0, 0, out.width, out.height);
            made = { source: out, srcId: newSrcId(), thumb: makeThumb(out, f.alpha) };
            done.set(f.source, made);
          }
          return Object.assign({}, f, made, { id: state.nextId++ });
        });
        if (crop) autoSizeFrom(state.frames[0].source);
        sig = ''; afterFramesChanged(); record();
      });
      ['Crop', 'Draw', 'Eraser', 'Stickers', 'Effects'].forEach(function (name) {
        var b = document.createElement('button'); b.textContent = name;
        b.addEventListener('click', function () { open(name); });
        setTimeout(function () { nav.insertBefore(b, nav.lastChild); });
      });
    }
    function snap() { return { f: state.frames.slice(), t: state.trim && Object.assign({}, state.trim), w: el.outW.value, h: el.outH.value }; }
    function key(s) { return s.f.map(function (f) { return f.id; }).join() + JSON.stringify(s.t); }
    function record() {
      var now = snap();
      if (last && key(now) !== key(last)) { past.push(last); if (past.length > 8) past.shift(); future = []; }
      last = now; buttons();
    }
    function buttons() { q('[data-a=undo]').disabled = !past.length; q('[data-a=redo]').disabled = !future.length; }
    function step(from, to) {
      clearTimeout(timer); record();
      if (!from.length) return;
      to.push(last); last = from.pop();
      state.frames = last.f.slice(); el.outW.value = last.w; el.outH.value = last.h; state.ratio = last.w / last.h; state.trim = last.t && Object.assign({}, last.t);
      stop(); state.seqPos = 0; afterFramesChanged(); buttons();
    }
    function drawTrim() {
      var n = state.frames.length; if (!n) return;
      var r = trimRange(), win = q('.ed-win'), labels = trim.querySelectorAll(':scope > span');
      win.style.left = r.s / n * 100 + '%'; win.style.width = (r.e - r.s + 1) / n * 100 + '%';
      labels[0].textContent = r.s + 1; labels[1].textContent = r.e + 1;
      var next = state.frames.map(function (f) { return f.id; }).join();
      var one = state.frames[0].source, c = Math.min(n, Math.max(3, Math.floor((strip.clientWidth || 260) / (72 * one.width / one.height))));
      next += ':' + c; if (next === sig) return; sig = next;
      var box = q('.ed-thumbs'); box.innerHTML = '';
      for (var i = 0; i < c; i++) {
        var img = document.createElement('img'); img.src = state.frames[Math.floor(i * n / c)].thumb; img.alt = ''; box.appendChild(img);
      }
    }
    edHead = function (i) { scrub.value = i + 1; };
    edSync = function () {
      var n = state.frames.length;
      scrub.max = Math.max(1, n); q('.ed-n').textContent = n || 1; edHead(Math.min(state.currentIdx, Math.max(0, n - 1)));
      q('.ed-empty').classList.toggle('hidden', n > 0); el.previewCanvas.classList.toggle('hidden', !n);
      drawTrim(); clearTimeout(timer); timer = setTimeout(record, 400);
    };
    Array.prototype.forEach.call(trim.querySelectorAll('i'), function (handle, side) {
      handle.addEventListener('pointerdown', function (e) { e.preventDefault(); stop(); handle.setPointerCapture(e.pointerId); });
      handle.addEventListener('pointermove', function (e) {
        if (!handle.hasPointerCapture(e.pointerId)) return;
        var box = strip.getBoundingClientRect(), n = state.frames.length, r = trimRange();
        var at = Math.round((e.clientX - box.left) / box.width * n);
        if (side === 0) setTrim(Math.min(at, r.e), r.e); else setTrim(r.s, Math.max(at - 1, r.s));
        drawCurrentFrame(); edSync();
      });
    });
    scrub.addEventListener('input', function () { stop(); state.currentIdx = scrub.value - 1; state.seqPos = 0; drawCurrentFrame(); });
    q('.ed-play').addEventListener('click', togglePlay);
    new MutationObserver(function () { q('.ed-play').textContent = /pause|stop/i.test(el.btnPlay.textContent) ? '❚❚' : '▶'; })
      .observe(el.btnPlay, { childList: true, characterData: true, subtree: true });
    q('.ed-empty').addEventListener('click', function () { el.fileInput.click(); });
    q('header').addEventListener('click', function (e) {
      var a = e.target.getAttribute('data-a');
      if (a === 'back') home.classList.remove('hidden');
      if (a === 'undo') step(past, future);
      if (a === 'redo') step(future, past);
      if (a === 'done') {
        if (!state.frames.length) return toast('Add some frames first.', 'warn');
        show(false); el.btnGenerate.click(); el.renderProgressWrap.scrollIntoView({ block: 'center' });
      }
    });
    back.addEventListener('click', function () { show(true); edSync(); });
    new MutationObserver(function () { if (!el.videoPanel.classList.contains('hidden')) show(false); })
      .observe(el.videoPanel, { attributes: true, attributeFilter: ['class'] });
    show(true); select('Manage');

    var home = document.createElement('div'); home.id = 'home';
    var input = document.createElement('input'); input.type = 'file'; var then = null;
    home.innerHTML = '<h1>GIF Studio</h1><div class="hm-cards"></div><div class="hm-rounds"></div>';
    document.body.appendChild(home);
    function enter() { home.classList.add('hidden'); show(true); select('Manage'); }

    // Android Back: returns false only on the home screen, where the app may close.
    window.edBack = function () {
      var open = function (id) { return !$(id).classList.contains('hidden'); };
      var closers = [['fxSheet', 'fxCancel'], ['compressModal', 'cmpCancel'], ['projectsModal', 'projectsClose'], ['textSheet', 'tsCancel'], ['mgSheet', 'mgClose']];
      for (var i = 0; i < closers.length; i++) {
        if (open(closers[i][0])) { $(closers[i][1]).click(); return true; }
      }
      if (open('recoverModal')) return true;          // needs an explicit Restore or Discard
      if (!home.classList.contains('hidden')) return false;
      stop(); show(true); home.classList.remove('hidden');
      return true;
    };

    var plugins = window.Capacitor && window.Capacitor.Plugins;
    if (isNative() && plugins && plugins.GallerySaver) {
      var save = document.createElement('button');
      save.type = 'button'; save.className = 'btn btn-primary w-full mt-3'; save.textContent = 'Save to gallery';
      el.btnDownload.parentNode.insertBefore(save, el.btnDownload);
      el.btnDownload.textContent = 'Share GIF';
      save.addEventListener('click', async function () {
        if (!state.resultBlob) return;
        save.disabled = true;
        try {
          await plugins.GallerySaver.save({ data: await blobToBase64(state.resultBlob), name: 'gif-' + Date.now() + '.gif' });
          toast('Saved to Pictures/GIF Studio.', 'ok');
        } catch (e) { toast('Could not save: ' + (e.message || e), 'error', 6000); }
        save.disabled = false;
      });
    }
    function pick(accept, multiple, capture, next) {
      then = next; input.accept = accept; input.multiple = multiple;
      if (capture) input.setAttribute('capture', 'environment'); else input.removeAttribute('capture');
      input.click();
    }
    input.addEventListener('change', async function () {
      var files = Array.prototype.slice.call(input.files), next = then;
      input.value = '';
      if (!files.length) return;
      if (state.frames.length && !confirm('Start a new GIF? Unsaved changes to the current one will be lost.')) return;
      if (state.frames.length) clearFrames();
      past = []; future = []; last = null;
      enter(); el.vidReplace.checked = true;
      await handleFiles(files);
      if (files.some(isVideoFile)) { show(false); el.videoPanel.scrollIntoView(); }
      else if (next && state.frames.length) next();
    });
    function go(node) { show(false); node.click(); node.scrollIntoView({ block: 'center' }); }
    function tile(box, label, icon, colour, fn) {
      var b = document.createElement('button'); b.style.setProperty('--c', colour);
      b.innerHTML = '<i>' + icon + '</i><span>' + label + '</span>';
      b.addEventListener('click', fn); home.querySelector(box).appendChild(b);
    }
    tile('.hm-cards', 'GIF Editor', '✎', '#e9b93a', enter);
    tile('.hm-cards', 'Projects', '▤', '#219653', function () { enter(); el.btnProjects.click(); });
    tile('.hm-cards', 'Images → GIF', '▲', '#f2994a', function () { pick('image/png,image/jpeg,image/webp', true); });
    tile('.hm-cards', 'Video → GIF', '▶', '#9b51e0', function () { pick('video/mp4,video/webm', false); });
    tile('.hm-cards', 'Camera → GIF', '◉', '#2d9cdb', function () { pick('image/*', false, true); });
    tile('.hm-cards', 'Open a GIF', 'GIF', '#eb5757', function () { pick('image/gif', false); });
    tile('.hm-rounds', 'GIF → Video', '▷', '#56ccf2', function () { pick('image/gif', false, false, function () { go(el.btnVideo); }); });
    tile('.hm-rounds', 'Compress GIF', '≋', '#e9b93a', function () { pick('image/gif', false, false, function () { el.toolCompress.click(); }); });
    tile('.hm-rounds', 'GIF → Images', '▦', '#f2994a', function () { pick('image/gif', false, false, function () { go(el.btnZip); }); });
    tile('.hm-rounds', 'More', '⋯', '#219653', function () { home.classList.add('hidden'); show(false); window.scrollTo(0, 0); });
    function withTool(fn) { return function () { pick('image/gif', false, false, fn); }; }
    tile('.hm-rounds', 'Add text', '', '#bb6bd9', withTool(function () { el.toolText.click(); }));
    tile('.hm-rounds', 'Crop GIF', '', '#eb5757', withTool(function () {
      Array.prototype.filter.call(nav.children, function (b) { return b.textContent === 'Crop'; })[0].click();
    }));
    home.querySelector('.hm-rounds').appendChild(home.querySelector('.hm-rounds').children[3]);   // More goes last

    var P = {
      pen: 'M4 20l1-4L16 5l3 3L8 19zM4 22h16', folder: 'M3 6h6l2 2h10v11H3z', image: 'M4 5h16v14H4zM4 17l5-5 4 4 3-3 4 4M9 9h.01',
      video: 'M3 6h12v12H3zM15 10l6-3v10l-6-3', camera: 'M3 8h4l2-3h6l2 3h4v12H3zM12 10a4 4 0 1 0 .1 0',
      gif: 'M3 5h18v14H3zM10 10H7v4h3v-2M13 10v4M18 10h-2v4M16 12h1', play: 'M7 4l13 8-13 8z', layers: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
      grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', text: 'M5 6h14M12 6v13', more: 'M5 12h.01M12 12h.01M19 12h.01',
      crop: 'M7 2v15h15M2 7h15v15', speed: 'M4 18a9 9 0 1 1 16 0M12 14l4-5', resize: 'M5 19L19 5M5 14v5h5M14 5h5v5',
      rotate: 'M20 12a8 8 0 1 1-3-6M17 2v4h-4', scissors: 'M6 4l12 12M18 4L6 16M5 17a2 2 0 1 0 .1 0M19 17a2 2 0 1 0 .1 0',
      close: 'M5 5l14 14M19 5L5 19', eraser: 'M4 15l9-10 7 6-8 9H9zM9 10l7 6M12 20h9', smile: 'M12 3a9 9 0 1 0 .1 0M8 14q4 4 8 0M9 9h.01M15 9h.01',
      spark: 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z'
    };
    function svg(name) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + P[name] + '"/></svg>'; }
    var homeIcons = { 'GIF Editor': 'pen', 'Projects': 'folder', 'Images → GIF': 'image', 'Video → GIF': 'video', 'Camera → GIF': 'camera', 'Open a GIF': 'gif',
      'GIF → Video': 'play', 'Compress GIF': 'layers', 'GIF → Images': 'grid', 'Add text': 'text', 'Crop GIF': 'crop', 'More': 'more' };
    Array.prototype.forEach.call(home.querySelectorAll('button'), function (b) { b.querySelector('i').innerHTML = svg(homeIcons[b.textContent.trim()] || homeIcons[b.querySelector('span').textContent]); });
    var tabIcons = { Manage: 'grid', Speed: 'speed', Text: 'text', Resize: 'resize', Rotate: 'rotate', Compress: 'layers', Trim: 'scissors', Reset: 'close',
      Crop: 'crop', Draw: 'pen', Eraser: 'eraser', Stickers: 'smile', Effects: 'spark', Animate: 'play' };
    setTimeout(function () {
      var drawIcons = { pen: 'pen', erase: 'eraser', reset: 'close' };
      Array.prototype.forEach.call(document.querySelectorAll('.fx-pen nav button'), function (b) { b.insertAdjacentHTML('afterbegin', svg(drawIcons[b.getAttribute('data-t')])); });
      Array.prototype.forEach.call(nav.children, function (b) { b.insertAdjacentHTML('afterbegin', svg(tabIcons[b.textContent])); });
    });

  }

  function init() {
    state.texts = [newLayer()];
    renderLayerChips();
    loadLayerIntoInputs();
    setLock(true);
    syncDelayLabel();
    updateCompressSummary();
    el.txtXLabel.textContent = el.txtX.value + '%';
    el.txtYLabel.textContent = el.txtY.value + '%';
    el.brightnessLabel.textContent = el.brightness.value + '%';
    el.loopCount.disabled = el.loopMode.value !== 'count';
    state.ratio = (parseInt(el.outW.value, 10) || 480) / (parseInt(el.outH.value, 10) || 270);
    state.initialSettings = { w: parseInt(el.outW.value, 10) || 480, h: parseInt(el.outH.value, 10) || 270, delay: parseInt(el.delay.value, 10) || 100 };
    el.toolWidth.value = el.outW.value; el.toolHeight.value = el.outH.value; el.toolSpeed.value = el.delay.value;

    bindUpload();
    bindControls();
    renderTimeline();
    drawCurrentFrame();
    updatePreviewInfo();
    syncTransparentUi();

    DEFAULTS = {
      settings: getSettings(),
      extra: {
        lock: true, ratio: state.ratio, dimsTouched: false,
        initialSettings: Object.assign({}, state.initialSettings),
        usePerFrame: false, baseDelay: 100, trim: null
      }
    };
    bindTrim();
    bindManage();
    bindOtherExports();
    bindProjects();
    initProjects();
    bindEditor();

    // Fetch gif.js + its worker in the background so "Generate" starts instantly.
    if (window.GifEncoder) GifEncoder.prewarm();
  }

  init();
})();
