/* Themed replacements for Android's native select, colour and confirm popups. */
(function () {
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function open(title, build) {
    return new Promise(function (resolve) {
      var d = el('dialog', 'pop'), result = null;
      function done(v) { result = v; d.close(); }
      if (title) d.appendChild(el('h3', '', title));
      build(d, done);
      d.addEventListener('click', function (e) { if (e.target === d) done(null); });
      d.addEventListener('close', function () { d.remove(); resolve(result); });
      document.body.appendChild(d);
      d.showModal();
    });
  }
  function button(box, text, cls, fn) {
    var b = el('button', cls, text);
    b.type = 'button';
    b.onclick = fn;
    box.appendChild(b);
    return b;
  }
  window.ask = function (message) {
    return open('', function (d, done) {
      d.appendChild(el('p', '', message));
      var row = d.appendChild(el('div', 'pop-row'));
      button(row, 'Cancel', '', function () { done(false); });
      button(row, 'OK', 'pop-on', function () { done(true); });
    }).then(Boolean);
  };
  function changed(input, value) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function nameOf(input) {
    var label = input.closest('label') || (input.id && document.querySelector('label[for="' + input.id + '"]'));
    var text = label && Array.prototype.map.call(label.childNodes, function (n) { return n.nodeType === 3 ? n.textContent : ''; }).join('').trim();
    return input.getAttribute('aria-label') || text || 'Choose';
  }
  function pickOption(select) {
    open(nameOf(select), function (d, done) {
      var list = d.appendChild(el('div', 'pop-list'));
      Array.prototype.forEach.call(select.options, function (o) {
        var b = button(list, o.text, o.selected ? 'pop-on' : '', function () { done(o.value); });
        b.disabled = o.disabled;
      });
    }).then(function (v) { if (v !== null) changed(select, v); });
  }
  var COLOURS = ['#ffffff', '#000000', '#9ca3af', '#ef4444', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#0ea5e9', '#3b82f6', '#6b63f2', '#8b5cf6', '#ec4899', '#f0518c', '#92400e'];
  function pickColour(input) {
    open(nameOf(input), function (d, done) {
      var grid = d.appendChild(el('div', 'pop-grid'));
      COLOURS.forEach(function (c) {
        var b = button(grid, '', c === input.value ? 'pop-on' : '', function () { done(c); });
        b.style.background = c;
        b.setAttribute('aria-label', c);
      });
      var hex = d.appendChild(el('input'));
      hex.value = input.value; hex.maxLength = 7; hex.setAttribute('aria-label', 'Hex colour');
      var row = d.appendChild(el('div', 'pop-row'));
      button(row, 'Cancel', '', function () { done(null); });
      button(row, 'Use hex', 'pop-on', function () {
        var v = '#' + hex.value.replace('#', '').toLowerCase();
        if (/^#[0-9a-f]{6}$/.test(v)) done(v); else hex.focus();
      });
    }).then(function (v) { if (v !== null) changed(input, v); });
  }
  function target(e) { return e.target.closest && e.target.closest('select, input[type="color"]'); }
  document.addEventListener('mousedown', function (e) { if (target(e)) e.preventDefault(); }, true);
  document.addEventListener('click', function (e) {
    var t = target(e);
    if (!t || t.disabled) return;
    e.preventDefault();
    if (t.tagName === 'SELECT') pickOption(t); else pickColour(t);
  }, true);
})();
