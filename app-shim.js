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

  function writeOpNow(op) {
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
        return fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seq: seq, doc: doc, at: new Date().toISOString() })
        }).then(function (r2) {
          if (!r2.ok) throw new Error('OWNER_WRITE_' + r2.status);
          return { status: 'ok', seq: seq };
        });
      });
    });
  }

  function setCatalogNow(items) {
    return ensureToken().then(function (token) {
      return fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), { cache: 'no-store' }).then(function (r) {
        return r.json();
      }).then(function (j) {
        var doc = (j && j.doc) || {};
        doc.catalog = items || [];
        var seq = ((j && typeof j.seq === 'number') ? j.seq : 0) + 1;
        return fetch(ownerUrl() + '?auth=' + encodeURIComponent(token), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seq: seq, doc: doc, at: new Date().toISOString() })
        }).then(function (r2) {
          if (!r2.ok) throw new Error('OWNER_WRITE_' + r2.status);
          return { status: 'ok', seq: seq };
        });
      });
    });
  }

  function setCatalog(items) {
    var run = writeQueue.then(function () { return setCatalogNow(items); });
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
      return setCatalog(params.items);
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
