/* Two cell tweaks he asked for, on every link. Loaded after main.js in
   index.html and owner.html. The app builds each cell's dropdown from the row's
   own cycle inside its bundle, so this adjusts the option list of those two rows
   in the page after it renders. Stored values are never touched: whatever is
   saved today stays selected, and the app's own «Write your own…» keeps working.
   If a row is not on screen (view mode, another page) nothing happens. */
(function () {
'use strict';

var CUSTOM = '__custom__';   /* the app's own "write your own" value */

var MATERIAL = 'Material Receipt';
var MATERIAL_OPTIONS = ['Material received', 'In Contractor WH', 'In Site'];

var INSTALL = 'Installation';
var DROP = ['na'];           /* N/A goes away on this row only */

function same(sel, want) {
  var have = [];
  for (var i = 0; i < sel.options.length; i++) have.push(sel.options[i].value);
  if (have.length !== want.length + 1) return false;
  for (var j = 0; j < want.length; j++) if (have[j] !== want[j]) return false;
  return have[have.length - 1] === CUSTOM;
}

function rebuild(sel, want) {
  var current = sel.value;
  sel.innerHTML = '';
  want.forEach(function (value) {
    var o = document.createElement('option');
    o.value = value;
    o.textContent = value;
    sel.appendChild(o);
  });
  var other = document.createElement('option');
  other.value = CUSTOM;
  other.textContent = 'Write your own\u2026';
  sel.appendChild(other);
  sel.value = current || want[0];
}

function patchMaterial(sel) {
  var current = sel.value;
  var want = MATERIAL_OPTIONS.slice();
  if (current && current !== CUSTOM && want.indexOf(current) < 0) want.push(current);
  if (same(sel, want)) return;
  rebuild(sel, want);
}

function patchInstall(sel) {
  var current = sel.value;
  var want = [], seen = {};
  for (var i = 0; i < sel.options.length; i++) {
    var v = sel.options[i].value;
    if (v === CUSTOM || v === '') continue;
    if (DROP.indexOf(v) >= 0) continue;      /* N/A removed */
    if (seen[v]) continue;
    seen[v] = 1;
    want.push(v);
  }
  if (!want.length) return;                  /* not the row we expect: leave it */
  /* a cell already saved as N/A keeps showing N/A, so nothing looks lost */
  if (current && current !== CUSTOM && want.indexOf(current) < 0) want.push(current);
  if (same(sel, want)) return;
  rebuild(sel, want);
}

function scan() {
  var list = document.querySelectorAll('select.lt-cell-select');
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    var label = s.getAttribute('aria-label') || '';
    try {
      if (label.indexOf(MATERIAL) === 0) patchMaterial(s);
      else if (label.indexOf(INSTALL) === 0) patchInstall(s);
    } catch (e) { /* leave the app's own list in place */ }
  }
}

var queued = false;
function queue() {
  if (queued) return;
  queued = true;
  setTimeout(function () { queued = false; scan(); }, 60);
}

function start() {
  scan();
  try {
    new MutationObserver(queue).observe(document.body, { childList: true, subtree: true });
  } catch (e) { /* no observer: the timer below still keeps it right */ }
  setInterval(scan, 2000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
})();
