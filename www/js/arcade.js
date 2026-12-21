/* Extras that only run in the 90s Arcade theme: blips, a win screen and a GIF counter. */
(function () {
  var audio, muted = false, made = 0;
  try { muted = localStorage.getItem('gifstudio.mute') === '1'; made = +localStorage.getItem('gifstudio.made') || 0; } catch (e) {}
  function on() { return document.documentElement.getAttribute('data-theme') === 'arcade'; }
  function play(notes, step) {
    if (muted || !on()) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      audio.resume();
      notes.forEach(function (f, i) {
        var o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * step;
        o.type = 'square'; o.frequency.value = f;
        g.gain.setValueAtTime(.05, t); g.gain.exponentialRampToValueAtTime(.001, t + step);
        o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + step);
      });
    } catch (e) {}
  }
  function score() {
    var h = document.querySelector('#home h1');
    if (h) h.setAttribute('data-score', ('000' + made).slice(-Math.max(4, String(made).length)));
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button');
    if (!b) return;
    if (b.closest('#home')) play([988, 1319], .09);       // coin
    else play([440], .05);
  }, true);
  var img = document.getElementById('resultImg');
  if (img) img.addEventListener('load', function () {
    made++; score();
    try { localStorage.setItem('gifstudio.made', made); } catch (e) {}
    if (!on()) return;
    play([523, 659, 784, 1047, 784, 1047], .11);
    var win = document.createElement('div'); win.className = 'ar-win'; win.textContent = 'LEVEL CLEAR!';
    document.body.appendChild(win);
    setTimeout(function () { win.remove(); }, 1600);
    for (var i = 0; i < 50; i++) (function (p) {
      p.className = 'ar-px';
      p.style.cssText = 'left:' + Math.random() * 100 + 'vw;background:' + ['#ff2e97', '#ffe600', '#00c2ff', '#39ff14'][i % 4] + ';animation-delay:' + Math.random() * .6 + 's';
      document.body.appendChild(p);
      setTimeout(function () { p.remove(); }, 2400);
    })(document.createElement('i'));
  });
  var card = document.querySelector('#settingsPop .st-card');
  if (card) {
    var t = document.createElement('button'); t.type = 'button'; t.className = 'btn';
    var label = function () { t.textContent = 'Arcade sounds: ' + (muted ? 'Off' : 'On'); };
    t.onclick = function () {
      muted = !muted; label();
      try { localStorage.setItem('gifstudio.mute', muted ? '1' : '0'); } catch (e) {}
    };
    label(); card.appendChild(t);
  }
  setTimeout(score, 0);
})();
