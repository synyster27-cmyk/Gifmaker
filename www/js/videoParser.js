/* =========================================================================
 * videoParser.js – HTML5 <video> → canvas frame extraction
 * Exposes a single global: VideoParser
 * ========================================================================= */
(function (global) {
  'use strict';

  var DEFAULT_MAX_DIM = 720;      // longest side of extracted frames (keeps memory sane)
  var SEEK_TIMEOUT_MS = 5000;     // safety net if a 'seeked' event never arrives
  var LOAD_TIMEOUT_MS = 20000;

  /**
   * Load a video File into a detached <video> element and wait for metadata.
   * Resolves with { video, url, duration, width, height }.
   * The caller owns `url` and must URL.revokeObjectURL() it when done.
   */
  function loadVideo(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');

      var settled = false;
      var timer = setTimeout(function () {
        fail('Timed out while loading the video.');
      }, LOAD_TIMEOUT_MS);

      function cleanup() {
        clearTimeout(timer);
        video.removeEventListener('loadedmetadata', onMeta);
        video.removeEventListener('error', onError);
      }
      function fail(message) {
        if (settled) return;
        settled = true;
        cleanup();
        URL.revokeObjectURL(url);
        reject(new Error(message));
      }
      function onMeta() {
        if (settled) return;
        if (!isFinite(video.duration) || video.duration <= 0) {
          return fail('Could not read the video duration (streams and some recorded WebM files are not supported).');
        }
        if (!video.videoWidth || !video.videoHeight) {
          return fail('This file has no decodable video track.');
        }
        settled = true;
        cleanup();
        resolve({
          video: video,
          url: url,
          duration: video.duration,
          width: video.videoWidth,
          height: video.videoHeight
        });
      }
      function onError() {
        fail("Your browser can't decode this video. Try an H.264 MP4 or a WebM file.");
      }

      video.addEventListener('loadedmetadata', onMeta);
      video.addEventListener('error', onError);
      video.src = url;
    });
  }

  /** Number of frames a (start, end, fps) range will produce. */
  function frameCount(start, end, fps) {
    var span = end - start;
    if (!(span > 0) || !(fps > 0)) return 0;
    return Math.max(1, Math.floor(span * fps));
  }

  /** Seek and resolve once the frame is ready (or after a timeout). */
  function seekTo(video, time) {
    return new Promise(function (resolve) {
      if (Math.abs(video.currentTime - time) < 0.0005 && video.readyState >= 2) {
        resolve();
        return;
      }
      var done = false;
      var timer = setTimeout(finish, SEEK_TIMEOUT_MS);
      function finish() {
        if (done) return;
        done = true;
        clearTimeout(timer);
        video.removeEventListener('seeked', finish);
        video.removeEventListener('error', finish);
        resolve();
      }
      video.addEventListener('seeked', finish);
      video.addEventListener('error', finish);
      video.currentTime = time;
    });
  }

  /**
   * Extract frames into canvases.
   * opts: { start, end, fps, maxDim?, onProgress?(0..1), shouldCancel?() }
   * Resolves with an array of { canvas, time }.
   * Rejects with an Error whose `.cancelled === true` if cancelled.
   */
  async function extractFrames(video, opts) {
    var start = opts.start;
    var end = opts.end;
    var fps = opts.fps;
    var maxDim = opts.maxDim || DEFAULT_MAX_DIM;
    var count = frameCount(start, end, fps);

    var vw = video.videoWidth;
    var vh = video.videoHeight;
    var scale = Math.min(1, maxDim / Math.max(vw, vh));
    var w = Math.max(1, Math.round(vw * scale));
    var h = Math.max(1, Math.round(vh * scale));
    var lastSafeTime = Math.max(0, video.duration - 0.05);

    var frames = [];
    video.pause();

    for (var i = 0; i < count; i++) {
      if (opts.shouldCancel && opts.shouldCancel()) {
        var err = new Error('Extraction cancelled');
        err.cancelled = true;
        throw err;
      }
      var t = Math.min(start + i / fps, lastSafeTime);
      await seekTo(video, t);

      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, w, h);
      frames.push({ canvas: canvas, time: t });

      if (opts.onProgress) opts.onProgress((i + 1) / count);
    }
    return frames;
  }

  function formatTime(seconds) {
    if (!isFinite(seconds)) return '0:00.0';
    var m = Math.floor(seconds / 60);
    var s = seconds - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }

  global.VideoParser = {
    DEFAULT_MAX_DIM: DEFAULT_MAX_DIM,
    loadVideo: loadVideo,
    frameCount: frameCount,
    extractFrames: extractFrames,
    formatTime: formatTime
  };
})(window);
