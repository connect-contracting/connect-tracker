/* Small page fixes he asked for, on every link and every rollout.
   Loaded after main.js in index.html and owner.html. The app builds its rows
   inside its own bundle, so this adjusts what is on the page after it draws.
   Nothing stored is touched: whatever is saved today stays selected, and the
   app's own «Write your own…» keeps working. If the part we want is not on
   screen (another page, view mode) nothing happens. */
(function () {
'use strict';

var CUSTOM = '__custom__';   /* the app's own "write your own" value */
var LABELS = { pending: 'Pending', done: 'Done', progress: 'In progress', na: 'N/A' };

/* 1. Material Receipt: three choices, in his order. */
var MATERIAL = 'Material Receipt';
var MATERIAL_OPTIONS = ['Material received', 'In Contractor WH', 'In Site'];

/* 2. Installation: N/A goes away, «Write your own…» stays as the alternative. */
var INSTALL = 'Installation';
var DROP = ['na'];

/* 3. Rollout «Stages»: «Link audit» sits right after «Link adding with 2nd
      line», i.e. position 6 in the numbered list. */
var AUDIT = 'Link audit';
var AFTER = 'Link adding with 2nd line';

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
    o.textContent = LABELS[value] || value;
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

function scanCells() {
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

function rowLabel(row) {
  var p = row.querySelector('p.hub-config-name');
  if (!p) return '';
  return (p.textContent || '').replace(/^\s*\d+\.\s*/, '').trim();
}

function stageRows(table) {
  var out = [];
  for (var i = 0; i < table.children.length; i++) {
    var c = table.children[i];
    if ((' ' + (c.className || '') + ' ').indexOf(' lt-owner-row ') >= 0) out.push(c);
  }
  return out;
}

function fixStages() {
  var tables = document.querySelectorAll('.lt-owner-table');
  for (var t = 0; t < tables.length; t++) {
    var table = tables[t];
    var rows = stageRows(table);
    if (rows.length < 4) continue;
    var labels = rows.map(rowLabel);
    var at = labels.indexOf(AUDIT);
    if (at < 0) continue;                    /* not the Stages list */
    var after = labels.indexOf(AFTER);
    if (after >= 0 && at !== after + 1) {
      table.insertBefore(rows[at], rows[after].nextSibling);
      rows = stageRows(table);
    }
    for (var k = 0; k < rows.length; k++) {
      var p = rows[k].querySelector('p.hub-config-name');
      if (!p) continue;
      var want = (k + 1) + '. ' + rowLabel(rows[k]);
      if (p.textContent !== want) p.textContent = want;
    }
  }
}

function scan() {
  try { scanCells(); } catch (e) { /* ignore */ }
  try { fixStages(); } catch (e) { /* ignore */ }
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
    new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, characterData: true });
  } catch (e) { /* no observer: the timer below still keeps it right */ }
  setInterval(scan, 2000);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
})();
