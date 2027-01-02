/* Connect Tracker Live — host adapter.
 * The application bundle (main.js) was written against the Files runtime
 * (window.instinctFile). This file provides that runtime on ordinary static
 * hosting, backed by Firebase (Auth for the owner, Realtime Database for the
 * tracker document).
 */
(function () {
  'use strict';

  window.addEventListener('error', function (e) {
    window.__ctLastError = (e.message || '') + ' @' + (e.lineno || '') + ' :: ' + String((e.error && e.error.stack) || '').slice(0, 900);
  });

  var CFG = {
    apiKey: 'AIzaSyC2vz2u5OYEAJgJQ4dLaPA7Ii0UAOuw7Bo',
    authDomain: 'connect-tracker-1e26e.firebaseapp.com',
    databaseURL: 'https://connect-tracker-1e26e-default-rtdb.europe-west1.firebasedatabase.app',
    projectId: 'connect-tracker-1e26e',
    appId: '1:566176753075:web:0b96bd202631afcf3197c6'
  };

  var MODE = window.__TRACKER_MODE === 'owner' ? 'owner' : 'view';
  var DOC_PATH = '/t/fe124ebdd55b5d215a0eb732b4a83f2f/doc';
  /* Owner-only record: rules allow it only for the signed-in owner, so names,
   * stock movements and money never sit in the document a visitor reads. */
  var OWNER_PATH = '/t/fe124ebdd55b5d215a0eb732b4a83f2f/owner';
  var AUTH_KEY = 'ct_auth_v1';
  var LOCAL_PREFIX = 'ct_local_';
  var POLL_MS = 25000;

  /* ---------------------------------------------------------------- auth -- */

  var auth = { idToken: null, refreshToken: null, expiresAt: 0, email: null };
  try {
    var stored = localStorage.getItem(AUTH_KEY);
    if (stored) auth = JSON.parse(stored);
  } catch (e) { /* private mode */ }

  function saveAuth() {
    try { localStorage.setItem(AUTH_KEY, JSON.stringify(auth)); } catch (e) { /* ignore */ }
  }

  function clearAuth() {
    auth = { idToken: null, refreshToken: null, expiresAt: 0, email: null };
    try { localStorage.removeItem(AUTH_KEY); } catch (e) { /* ignore */ }
  }

  function signInPassword(email, password) {
    return fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + CFG.apiKey, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password, returnSecureToken: true })
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) {
          var code = (j && j.error && j.error.message) || 'SIGN_IN_FAILED';
          var err = new Error(code);
          err.code = code;
          throw err;
        }
        auth = {
          idToken: j.idToken,
          refreshToken: j.refreshToken,
          expiresAt: Date.now() + (parseInt(j.expiresIn, 10) || 3600) * 1000,
          email: j.email
        };
        saveAuth();
        return auth;
      });
    });
  }

  function refreshToken() {
    if (!auth.refreshToken) return Promise.reject(new Error('NO_SESSION'));
    return fetch('https://securetoken.googleapis.com/v1/token?key=' + CFG.apiKey, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(auth.refreshToken)
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok) { clearAuth(); throw new Error('REFRESH_FAILED'); }
        auth.idToken = j.id_token;
        auth.refreshToken = j.refresh_token || auth.refreshToken;
        auth.expiresAt = Date.now() + (parseInt(j.expires_in, 10) || 3600) * 1000;
        saveAuth();
        return auth;
      });
    });
  }

  function ensureToken() {
    if (auth.idToken && Date.now() < auth.expiresAt - 60000) return Promise.resolve(auth.idToken);
    return refreshToken().then(function (a) { return a.idToken; });
  }

  /* ------------------------------------------------------- document ops -- */
  /* Same node model the application bundle uses: a document of
   * { values, nodes } where every node is { type, props, children }. */

  function parentOf(doc, id) {
    return Object.keys(doc.nodes).filter(function (k) {
      return (doc.nodes[k].children || []).indexOf(id) >= 0;
    })[0];
  }

  function removeDeep(nodes, id) {
    var node = nodes[id];
    if (!node) return;
    delete nodes[id];
    (node.children || []).forEach(function (child) { removeDeep(nodes, child); });
  }

  function validOp(doc, op) {
    if (op.op === 'update') return doc.nodes[op.id] !== undefined;
    if (op.op === 'add') return true;
    return true;
  }

  function applyOp(doc, op) {
    if (op.op === 'set') {
      var values = Object.assign({}, doc.values);
      values[op.key] = op.value;
      return { values: values, nodes: doc.nodes };
    }
    if (op.op === 'add') {
      if (doc.nodes[op.id]) return doc;
      var nodes = Object.assign({}, doc.nodes);
      nodes[op.id] = { type: op.type, props: op.props || {}, children: [] };
      if (!op.parent) return { values: doc.values, nodes: nodes };
      var parent = doc.nodes[op.parent];
      if (!parent) {
        /* A list added before its collection node exists: create it here. */
        parent = { type: 'Collection', props: {}, children: [] };
        nodes[op.parent] = parent;
      }
      var kids = parent.children || [];
      var at = op.after ? kids.indexOf(op.after) + 1 : kids.length;
      if (at < 0) at = kids.length;
      nodes[op.parent] = {
        type: parent.type,
        props: parent.props,
        children: kids.slice(0, at).concat([op.id], kids.slice(at))
      };
      return { values: doc.values, nodes: nodes };
    }
    if (op.op === 'update') {
      var node = doc.nodes[op.id];
      if (!node) return doc;
      var props = Object.assign({}, node.props);
      Object.keys(op.props || {}).forEach(function (k) {
        if (op.props[k] === null) delete props[k];
        else props[k] = op.props[k];
      });
      var updated = Object.assign({}, doc.nodes);
      updated[op.id] = { type: node.type, props: props, children: node.children || [] };
      return { values: doc.values, nodes: updated };
    }
    /* remove */
    if (!doc.nodes[op.id]) return doc;
    var pruned = Object.assign({}, doc.nodes);
    var holder = parentOf(doc, op.id);
    if (holder) {
      var h = pruned[holder];
      pruned[holder] = {
        type: h.type,
        props: h.props,
        children: h.children.filter(function (c) { return c !== op.id; })
      };
    }
    removeDeep(pruned, op.id);
    return { values: doc.values, nodes: pruned };
  }

  /* --------------------------------------------------------------- store -- */

  var state = { seq: null, doc: null };
  var listeners = [];
  var writing = false;

  function docUrl() { return CFG.databaseURL + DOC_PATH + '.json'; }

  function snapshot() {
    return { status: 'ok', seq: state.seq, data: JSON.stringify(state.doc) };
  }

  function fetchDoc(attempt) {
    attempt = attempt || 1;
    return fetch(docUrl(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('READ_FAILED_' + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || !j.doc) throw new Error('EMPTY_DOCUMENT');
      state.seq = typeof j.seq === 'number' ? j.seq : 0;
      state.doc = j.doc;
      return snapshot();
    }).catch(function (e) {
      if (attempt >= 3) throw e;
      return new Promise(function (resolve) { setTimeout(resolve, 400 * attempt); }).then(function () {
        return fetchDoc(attempt + 1);
      });
    });
  }

  var inflight = null;

  function readLive() {
    if (state.doc) return Promise.resolve(snapshot());
    if (!inflight) {
      inflight = fetchDoc(1).then(function (result) {
        inflight = null;
        return result;
      }, function (err) {
        inflight = null;
        throw err;
      });
    }
    return inflight;
  }

  /* Warm the document before the app mounts so the first paint already has it. */
  fetchDoc(1).catch(function () { /* the app's own read retries */ });

  /* One write at a time: every op replaces the whole document, so two ops
   * racing on the same base would drop each other's nodes. */
  var writeQueue = Promise.resolve();

  function writeOp(op) {
    var run = writeQueue.then(function () { return writeOpNow(op); });
    writeQueue = run.then(function () { return null; }, function () { return null; });
    return run;
  }

  var WRITE_OPS = { add: 1, update: 1, remove: 1, set: 1 };

  function writeOpNow(op) {
    if (!op || typeof op !== 'object' || !WRITE_OPS[op.op]) {
      console.warn('[tracker] write refused: not a known write op', op && op.op);
      return Promise.resolve({ status: 'error', message: 'UNKNOWN_WRITE_OP' });
    }
    console.log('[tracker] WRITE live.write ' + op.op + ' ' + (op.id || op.key || ''));
    return ensureToken().then(function (token) {
      if (!state.doc) return readLive().then(function () { return writeOp(op); });
      if (!validOp(state.doc, op)) return { status: 'ok', seq: state.seq, applied: false };
      var next = applyOp(state.doc, op);
      var seq = (state.seq || 0) + 1;
      writing = true;
      return fetch(docUrl() + '?auth=' + encodeURIComponent(token), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ seq: seq, doc: next, at: new Date().toISOString() })
      }).then(function (r) {
        writing = false;
        if (!r.ok) throw new Error('WRITE_FAILED_' + r.status);
        state.doc = next;
        state.seq = seq;
        return { status: 'ok', seq: seq, applied: true };
      }, function (e) {
        writing = false;
        throw e;
      });
    }).catch(function (e) {
      console.error('[tracker] write failed', e && e.message);
      return { status: 'error', message: String((e && e.message) || e) };
    });
  }

  function ownerUrl() { return CFG.databaseURL + OWNER_PATH + '.json'; }

  /* ------------------------------------------------------------ backups -- */
  /* "How does it work without a backup" - two layers live here:
   *   1. a daily snapshot of the whole tracker (public document + owner
   *      record) kept inside the owner node as backups.<YYYY-MM-DD>; the
   *      newest 7 days are kept and older ones are dropped automatically;
   *   2. a read-then-write guard in front of every catalog write: the
   *      outgoing catalog is saved to backups._catalog-before-write first,
   *      and a write that would empty the catalog or cut it by more than
   *      half is refused instead of applied. */
  var BACKUP_KEEP = 7;

  function todayKey() {
    try {
      return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function catalogCount(cat) {
    if (!cat || typeof cat !== 'object') return 0;
    var n = 0;
    ['items', 'hardware', 'radio', 'link', 'material'].forEach(function (k) {
      if (Array.isArray(cat[k])) n += cat[k].length;
    });
    return n;
  }

  /* The owner node holds { seq, doc, backups }. Every writer has to carry
   * backups through, otherwise a plain PUT would drop the snapshots. */
  function ownerWrite(token, seq, doc, backups) {
    return fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        seq: seq,
        doc: doc,
        backups: backups || null,
        at: new Date().toISOString()
      })
    });
  }

  var backupState = { keys: [] };

  function runBackup(reason) {
    if (MODE !== 'owner') return Promise.resolve({ status: 'forbidden' });
    return ensureToken().then(function (token) {
      return Promise.all([
        fetch(docUrl(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }),
        fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      ]).then(function (pair) {
        var live = pair[0] || {};
        var own = pair[1] || {};
        if (!own.doc) throw new Error('OWNER_DOC_MISSING');
        var backups = Object.assign({}, own.backups || {});
        var key = todayKey();
        var skipped = !!backups[key];
        if (!skipped) {
          backups[key] = {
            at: new Date().toISOString(),
            reason: reason || 'daily',
            doc: live.doc || null,
            owner: own.doc
          };
        }
        var days = Object.keys(backups).filter(function (k) { return k.charAt(0) !== '_'; }).sort();
        var drop = days.slice(0, Math.max(0, days.length - BACKUP_KEEP));
        drop.forEach(function (k) { delete backups[k]; });
        var kept = days.slice(-BACKUP_KEEP);
        if (skipped && !drop.length) {
          backupState.keys = kept;
          showBackupLine({ status: 'ok', key: key, skipped: true, kept: kept });
          return { status: 'ok', key: key, skipped: true, kept: kept };
        }
        var seq = ((typeof own.seq === 'number') ? own.seq : 0) + 1;
        return ownerWrite(token, seq, own.doc, backups).then(function (r) {
          if (!r.ok) throw new Error('BACKUP_WRITE_' + r.status);
          backupState.keys = kept;
          console.log('[tracker] backup ' + (skipped ? 'kept ' : 'wrote ') + key + ' · ' + kept.length + ' days kept');
          showBackupLine({ status: 'ok', key: key, skipped: skipped, kept: kept });
          return { status: 'ok', key: key, skipped: skipped, kept: kept };
        });
      });
    }).catch(function (e) {
      console.error('[tracker] backup failed', e && e.message);
      return { status: 'error', message: String((e && e.message) || e) };
    });
  }

  /* The line sits in the page flow at the end of the page, never floating over
   * the content (a fixed line covered the STAGES header on a phone). */
  function backupHost() {
    var root = document.getElementById('root') || document.body;
    var nodes = root.querySelectorAll('*');
    for (var i = 0; i < nodes.length; i++) {
      var c = nodes[i];
      var st = window.getComputedStyle(c);
      if (/(auto|scroll)/.test(st.overflowY) && c.scrollHeight > c.clientHeight + 40) return c;
    }
    return root;
  }

  function showBackupLine(res) {
    if (!res || res.status !== 'ok' || MODE !== 'owner' || !document.body) return;
    var el = document.getElementById('ct-backup-line');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ct-backup-line';
      el.dir = 'rtl';
      el.style.cssText = 'display:block;margin:18px 0 30px;padding:0 14px;font:11px/1.6 -apple-system,system-ui,sans-serif;color:rgba(77,53,51,.45);text-align:center;pointer-events:none';
      backupHost().appendChild(el);
    }
    el.textContent = 'نسخة احتياطية يومية · ' + res.key + ' · ' + res.kept.length + '/7 محفوظة';
  }

  function startBackups() {
    if (MODE !== 'owner') return;
    runBackup('daily');
    setInterval(function () {
      if (document.visibilityState === 'visible') runBackup('daily');
    }, 6 * 3600 * 1000);
  }

  function readOwner() {
    return ensureToken().then(function (token) {
      return fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), { cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('OWNER_READ_' + r.status);
        return r.json();
      }).then(function (j) {
        return { status: 'ok', seq: (j && typeof j.seq === 'number') ? j.seq : 0, data: JSON.stringify((j && j.doc) || { links: {} }) };
      });
    });
  }

  function patchOwnerNow(linkId, patch) {
    return ensureToken().then(function (token) {
      return fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), { cache: 'no-store' }).then(function (r) {
        return r.json();
      }).then(function (j) {
        var doc = (j && j.doc) || {};
        if (!doc.links) doc.links = {};
        var record = Object.assign({}, doc.links[linkId] || {});
        Object.keys(patch || {}).forEach(function (k) {
          if (patch[k] === null || patch[k] === '') delete record[k];
          else record[k] = patch[k];
        });
        doc.links[linkId] = record;
        var seq = ((j && typeof j.seq === 'number') ? j.seq : 0) + 1;
        return ownerWrite(token, seq, doc, (j && j.backups) || null).then(function (r2) {
          if (!r2.ok) throw new Error('OWNER_WRITE_' + r2.status);
          return { status: 'ok', seq: seq };
        });
      });
    });
  }

  function setCatalogNow(data) {
    return ensureToken().then(function (token) {
      return fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), { cache: 'no-store' }).then(function (r) {
        return r.json();
      }).then(function (j) {
        var doc = (j && j.doc) || {};
        var before = doc.catalog || {};
        var beforeCount = catalogCount(before);
        var afterCount = catalogCount(data);
        /* Read-then-write: the outgoing catalog is kept before it is replaced. */
        var backups = Object.assign({}, (j && j.backups) || {});
        if (beforeCount > 0) {
          backups['_catalog-before-write'] = { at: new Date().toISOString(), count: beforeCount, catalog: before };
        }
        if (afterCount === 0 && beforeCount > 0) {
          console.warn('[tracker] catalog write refused: empty payload would erase ' + beforeCount + ' entries');
          return { status: 'error', message: 'BLOCKED_EMPTY_CATALOG', kept: beforeCount };
        }
        if (beforeCount >= 8 && afterCount < Math.ceil(beforeCount / 2)) {
          console.warn('[tracker] catalog write refused: ' + beforeCount + ' -> ' + afterCount + ' entries');
          return { status: 'error', message: 'BLOCKED_CATALOG_SHRANK', kept: beforeCount, sent: afterCount };
        }
        console.log('[tracker] WRITE owner.catalog ' + beforeCount + ' -> ' + afterCount);
        doc.catalog = data || {};
        var seq = ((j && typeof j.seq === 'number') ? j.seq : 0) + 1;
        return ownerWrite(token, seq, doc, backups).then(function (r2) {
          if (!r2.ok) throw new Error('OWNER_WRITE_' + r2.status);
          return { status: 'ok', seq: seq };
        });
      });
    });
  }

  function setCatalog(data) {
    var run = writeQueue.then(function () { return setCatalogNow(data); });
    writeQueue = run.then(function () { return null; }, function () { return null; });
    return run.catch(function (e) {
      return { status: 'error', message: String((e && e.message) || e) };
    });
  }

  function patchOwner(linkId, patch) {
    var run = writeQueue.then(function () { return patchOwnerNow(linkId, patch); });
    writeQueue = run.then(function () { return null; }, function () { return null; });
    return run.catch(function (e) {
      console.error('[tracker] owner write failed', e && e.message);
      return { status: 'error', message: String((e && e.message) || e) };
    });
  }

  function request(method, params) {
    params = params || {};
    if (method === 'context') {
      var owner = MODE === 'owner' && !!auth.refreshToken;
      return Promise.resolve({ isOwnerUser: owner });
    }
    if (method === 'live.read') return readLive();
    if (method === 'owner.read') {
      if (MODE !== 'owner') return Promise.resolve({ status: 'forbidden' });
      return readOwner().catch(function (e) { return { status: 'error', message: String((e && e.message) || e) }; });
    }
    if (method === 'owner.catalog') {
      if (MODE !== 'owner') return Promise.resolve({ status: 'forbidden' });
      return setCatalog(params.data);
    }
    if (method === 'owner.backup') {
      if (MODE !== 'owner') return Promise.resolve({ status: 'forbidden' });
      return runBackup(params.reason || 'manual');
    }
    if (method === 'owner.backups') {
      if (MODE !== 'owner') return Promise.resolve({ status: 'forbidden' });
      return ensureToken().then(function (token) {
        return fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), { cache: 'no-store' });
      }).then(function (r) {
        return r.json();
      }).then(function (j) {
        var b = (j && j.backups) || {};
        var out = {};
        Object.keys(b).forEach(function (k) {
          var v = b[k] || {};
          out[k] = { at: v.at || null, reason: v.reason || null, bytes: JSON.stringify(v).length };
        });
        return { status: 'ok', data: JSON.stringify(out) };
      }).catch(function (e) {
        return { status: 'error', message: String((e && e.message) || e) };
      });
    }
    if (method === 'owner.patch') {
      if (MODE !== 'owner') return Promise.resolve({ status: 'forbidden' });
      return patchOwner(params.linkId, params.patch);
    }
    if (method === 'live.refresh') {
      state.doc = null;
      return readLive();
    }
    if (method === 'live.write') {
      if (MODE !== 'owner') return Promise.resolve({ status: 'forbidden' });
      return writeOp(params.op);
    }
    if (method === 'local.read') {
      var raw = null;
      try { raw = localStorage.getItem(LOCAL_PREFIX + params.key); } catch (e) { raw = null; }
      return Promise.resolve(raw === null ? { status: 'memory' } : { status: 'saved', value: raw });
    }
    if (method === 'local.write') {
      try {
        localStorage.setItem(LOCAL_PREFIX + params.key, String(params.value));
        return Promise.resolve({ status: 'saved' });
      } catch (e) {
        return Promise.resolve({ status: 'memory' });
      }
    }
    return Promise.resolve({ status: 'unsupported' });
  }

  var live = {
    subscribe: function (listener) {
      listeners.push(listener);
      return function () {
        listeners = listeners.filter(function (l) { return l !== listener; });
      };
    },
    hold: function (read) {
      if (read && typeof read.then === 'function') read.catch(function () {});
    },
    reveal: function (request_, element) {
      if (element && typeof element.scrollIntoView === 'function') {
        try { element.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* ignore */ }
      }
    }
  };

  window.instinctFile = Object.freeze({
    initialRoute: decodeURIComponent(location.hash.slice(1) || '/'),
    route: function (path) {
      if (typeof path === 'string' && path.charAt(0) === '/' && path.slice(0, 2) !== '//') {
        history.replaceState(null, '', '#' + path);
      }
    },
    asset: function (value) { return new URL(value, location.href).href; },
    request: request,
    live: live
  });

  /* Keep other devices in step: a light poll, only while the tab is visible. */
  if (POLL_MS > 0) {
    setInterval(function () {
      if (document.visibilityState !== 'visible' || writing || !state.doc) return;
      var before = state.seq;
      fetchDoc(1).then(function () {
        if (state.seq === before) return;
        listeners.slice().forEach(function (l) { try { l({ kind: 'resync' }); } catch (e) { /* ignore */ } });
      }).catch(function () { /* offline: keep what is on screen */ });
    }, POLL_MS);
  }

  /* --------------------------------------------------------- owner gate -- */

  window.__trackerSignIn = signInPassword;
  window.__trackerSignOut = function () {
    clearAuth();
    location.reload();
  };

  function gate() {
    if (MODE !== 'owner') return;
    var root = document.getElementById('root');
    var box = document.getElementById('ct-gate');
    if (!box) return;

    var ready = auth.refreshToken
      ? refreshToken().then(function () { return true; }, function () { return false; })
      : Promise.resolve(false);

    ready.then(function (ok) {
      if (ok) {
        box.remove();
        if (root) root.style.display = '';
        startBackups();
        return;
      }
      box.style.display = 'flex';
      if (root) root.style.display = 'none';
      var form = box.querySelector('form');
      var err = box.querySelector('.ct-gate-error');
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        err.textContent = '';
        var email = form.querySelector('input[type=email]').value.trim();
        var pass = form.querySelector('input[type=password]').value;
        var button = form.querySelector('button');
        button.disabled = true;
        signInPassword(email, pass).then(function () {
          location.reload();
        }).catch(function (e2) {
          button.disabled = false;
          var code = (e2 && e2.code) || '';
          err.textContent = /INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND/.test(code)
            ? 'Wrong email or password.'
            : 'Could not sign in. Check the connection and try again.';
        });
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', gate);
  } else {
    gate();
  }
})();
