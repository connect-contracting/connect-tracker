/* Small page fixes he asked for, on the RO (rollout) tracker only.
   Loaded after main.js in index.html and owner.html. The app draws its rows
   inside its own bundle, so this adjusts what is on the page after it draws.
   Nothing stored is ever touched: whatever is saved today stays selected. */
(function () {
'use strict';

var CUSTOM = '__custom__';   /* our own "write your own" value */
var LABELS = { pending: 'Pending', done: 'Done', progress: 'In progress', na: 'N/A' };

/* 1. Rollout «Stages»: «Link audit» sits right after «Link adding with 2nd
      line», i.e. position 6 in the numbered list. */
var AUDIT = 'Link audit';
var AFTER = 'Link adding with 2nd line';

/* 2. Stage choices he asked for. Anything not listed here is left alone. */
var STAGE_CHOICES = {
  'Material received': ['Material received', 'In Contractor WH', 'In Site'],
  'Site status': ['Not RFA', 'RFA']
};
var DROP = {
  'Installation': ['na'],
  'Link alignment & XPD': ['na'],
  'Link mgmt': ['na'],
  'Link adding with 2nd line': ['na'],
  'AC source': ['na'],
  'Integration': ['na'],
  'PKG': ['na'],
  'Link audit': ['na']
};   /* N/A goes away on every stage from 3 down; Material received and Site status keep their own lists */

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

/* A written value is kept by the app and shown back on the next visit; the
   question is asked here because the app has no box of its own for it. */
function armWritten(sel) {
  if (sel.__cfArmed) return;
  sel.__cfArmed = true;
  sel.addEventListener('change', function () {
    if (sel.value !== CUSTOM) { sel.__cfPrev = sel.value; return; }
    var typed = '';
    try { typed = window.prompt('Write the value', '') || ''; } catch (e) { typed = ''; }
    typed = typed.trim();
    sel.value = typed || sel.__cfPrev || '';
    sel.__cfPrev = sel.value;
  }, true);
}

function patchStage(sel, label) {
  var current = sel.value;
  var want = [], seen = {};
  var drop = DROP[label] || [];
  if (STAGE_CHOICES[label]) {
    want = STAGE_CHOICES[label].slice();
  } else {
    for (var i = 0; i < sel.options.length; i++) {
      var v = sel.options[i].value;
      if (v === CUSTOM || v === '') continue;
      if (drop.indexOf(v) >= 0) continue;
      if (seen[v]) continue;
      seen[v] = 1;
      want.push(v);
    }
  }
  if (!want.length) return;
  /* a row already holding a value keeps showing it */
  if (current && current !== CUSTOM && want.indexOf(current) < 0) want.push(current);
  armWritten(sel);
  if (same(sel, want)) return;
  rebuild(sel, want);
  sel.__cfPrev = sel.value === CUSTOM ? (sel.__cfPrev || '') : sel.value;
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

function scanStageChoices() {
  var rows = document.querySelectorAll('.lt-owner-row');
  for (var i = 0; i < rows.length; i++) {
    var label = rowLabel(rows[i]);
    if (!STAGE_CHOICES[label] && !DROP[label]) continue;
    var sel = rows[i].querySelector('select');
    if (sel) patchStage(sel, label);
  }
}

function scan() {
  try { fixStages(); } catch (e) { /* ignore */ }
  try { scanStageChoices(); } catch (e) { /* ignore */ }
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
