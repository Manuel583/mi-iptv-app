// Sincronización con el Google Drive del usuario (igual que en el móvil y
// el PC). Se entra con un código que se escribe en google.com/device desde
// el móvil, así no hace falta teclear contraseñas con el mando.
(function (root) {
  'use strict';

  // Se rellenan al compilar con los secretos del repositorio de GitHub.
  var BUILT_IN_ID = '__GOOGLE_CLIENT_ID__';
  var BUILT_IN_SECRET = '__GOOGLE_CLIENT_SECRET__';
  var SCOPE = 'https://www.googleapis.com/auth/drive.file openid email';
  var FILE_NAME = 'mi-iptv.json';
  var KEY = 'mi-iptv-google';

  // Ajustes que la tele conoce y comparte.
  var TV_SETTINGS = ['userAgent', 'showHidden', 'autoRefreshHours', 'audioLanguage'];
  var LOCAL_SOURCE_FIELDS = ['lastUpdated', 'lastError', 'channelCount', 'detectedEpgUrl'];

  function request(method, url, opts) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
      xhr.timeout = 30000;
      var h = opts.headers || {};
      for (var k in h) if (Object.prototype.hasOwnProperty.call(h, k)) xhr.setRequestHeader(k, h[k]);
      xhr.onload = function () {
        var json = null;
        try { json = JSON.parse(xhr.responseText); } catch (e) { json = null; }
        resolve({ status: xhr.status, json: json, text: xhr.responseText });
      };
      xhr.onerror = function () { reject(new Error('No hay conexión con Google.')); };
      xhr.ontimeout = function () { reject(new Error('Google tarda demasiado en responder.')); };
      xhr.send(opts.body == null ? null : opts.body);
    });
  }

  function form(obj) {
    var parts = [];
    for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k)) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(obj[k]));
    return parts.join('&');
  }

  var FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

  function googleError(j) {
    var e = (j && j.error) || '';
    if (e === 'access_denied') return 'Has rechazado el permiso en la página de Google.';
    if (e === 'expired_token') return 'El código ha caducado. Vuelve a intentarlo.';
    if (e === 'invalid_client') return 'El permiso de Google de la app no es correcto.';
    if (e === 'invalid_grant') return 'Google ha retirado el permiso. Vuelve a conectar la cuenta.';
    return (j && j.error_description) || e || 'Error de Google.';
  }

  /**
   * Prepara lo que sube la tele: parte de lo último que había en Drive
   * (para no perder datos que la tele no maneja, como las guías) y pone
   * encima los cambios hechos en la tele.
   */
  function mergeForUpload(remote, tv) {
    remote = remote || { app: 'mi-iptv', version: 1, settings: {}, custom: {}, sources: [], files: {} };
    var out = JSON.parse(JSON.stringify(remote));
    out.app = 'mi-iptv';
    out.settings = out.settings || {};
    for (var i = 0; i < TV_SETTINGS.length; i++) {
      var k = TV_SETTINGS[i];
      if (tv.settings && tv.settings[k] !== undefined) out.settings[k] = tv.settings[k];
    }
    out.custom = JSON.parse(JSON.stringify(tv.custom || {}));
    var byId = {};
    (out.sources || []).forEach(function (s) { byId[s.id] = s; });
    out.sources = (tv.sources || []).map(function (s) {
      var merged = JSON.parse(JSON.stringify(byId[s.id] || {}));
      for (var f in s) {
        if (Object.prototype.hasOwnProperty.call(s, f) && LOCAL_SOURCE_FIELDS.indexOf(f) < 0) merged[f] = s[f];
      }
      for (var j = 0; j < LOCAL_SOURCE_FIELDS.length; j++) delete merged[LOCAL_SOURCE_FIELDS[j]];
      return merged;
    });
    var files = {};
    var keep = {};
    out.sources.forEach(function (s) { keep[s.id] = true; });
    var rf = out.files || {};
    for (var id in rf) if (Object.prototype.hasOwnProperty.call(rf, id) && keep[id]) files[id] = rf[id];
    out.files = files;
    return out;
  }

  function Sync(store) {
    this.store = store;
    this.state = {};
    try { this.state = JSON.parse(root.localStorage.getItem(KEY) || '{}') || {}; } catch (e) { this.state = {}; }
    this.token = null;
    this.tokenExpires = 0;
  }

  Sync.mergeForUpload = mergeForUpload;

  Sync.prototype._save = function () {
    try { root.localStorage.setItem(KEY, JSON.stringify(this.state)); } catch (e) { /* nada */ }
  };

  Sync.prototype.clientId = function () {
    var id = this.state.clientId || BUILT_IN_ID;
    return id.indexOf('__') === 0 ? '' : id;
  };
  Sync.prototype.clientSecret = function () {
    var s = this.state.clientSecret || BUILT_IN_SECRET;
    return s.indexOf('__') === 0 ? '' : s;
  };
  Sync.prototype.hasClient = function () { return !!(this.clientId() && this.clientSecret()); };
  Sync.prototype.connected = function () { return !!this.state.refreshToken; };
  Sync.prototype.account = function () { return this.state.account || ''; };

  Sync.prototype.setClient = function (id, secret) {
    this.state.clientId = String(id || '').trim();
    this.state.clientSecret = String(secret || '').trim();
    this._save();
  };

  /** Pide el código. Devuelve {userCode, url, deviceCode, interval, expires}. */
  Sync.prototype.startSignIn = function () {
    var self = this;
    return request('POST', 'https://oauth2.googleapis.com/device/code', {
      headers: FORM,
      body: form({ client_id: self.clientId(), scope: SCOPE })
    }).then(function (r) {
      if (r.status !== 200) throw new Error(googleError(r.json));
      return {
        userCode: r.json.user_code,
        url: r.json.verification_url || r.json.verification_uri || 'https://www.google.com/device',
        deviceCode: r.json.device_code,
        interval: r.json.interval || 5,
        expires: Date.now() + (r.json.expires_in || 1800) * 1000
      };
    });
  };

  /** Espera a que se acepte el permiso. isCancelled() permite abandonar. */
  Sync.prototype.waitForSignIn = function (code, isCancelled) {
    var self = this;
    var interval = code.interval;
    return new Promise(function (resolve, reject) {
      function poll() {
        if (isCancelled && isCancelled()) return resolve(false);
        if (Date.now() > code.expires) return resolve(false);
        request('POST', 'https://oauth2.googleapis.com/token', {
          headers: FORM,
          body: form({
            client_id: self.clientId(),
            client_secret: self.clientSecret(),
            device_code: code.deviceCode,
            grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
          })
        }).then(function (r) {
          if (r.status === 200) {
            self.state.refreshToken = r.json.refresh_token || '';
            self.token = r.json.access_token;
            self.tokenExpires = Date.now() + ((r.json.expires_in || 3600) - 60) * 1000;
            self.state.account = emailFromIdToken(r.json.id_token) || 'tu cuenta de Google';
            self.state.lastSync = 0;
            self.state.remoteId = '';
            self.state.remoteModified = '';
            self.state.lastRemote = null;
            self._save();
            return resolve(true);
          }
          var e = r.json && r.json.error;
          if (e === 'authorization_pending') return setTimeout(poll, interval * 1000);
          if (e === 'slow_down') { interval += 5; return setTimeout(poll, interval * 1000); }
          reject(new Error(googleError(r.json)));
        }, function () { setTimeout(poll, interval * 1000); });
      }
      setTimeout(poll, interval * 1000);
    });
  };

  function emailFromIdToken(t) {
    if (!t) return '';
    try {
      var p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (p.length % 4) p += '=';
      return JSON.parse(decodeURIComponent(escape(root.atob(p)))).email || '';
    } catch (e) {
      return '';
    }
  }

  Sync.prototype.signOut = function () {
    var t = this.state.refreshToken;
    this.state = { clientId: this.state.clientId, clientSecret: this.state.clientSecret };
    this.token = null;
    this._save();
    if (t) request('POST', 'https://oauth2.googleapis.com/revoke', { headers: FORM, body: form({ token: t }) }).catch(function () {});
  };

  Sync.prototype._accessToken = function () {
    var self = this;
    if (this.token && Date.now() < this.tokenExpires) return Promise.resolve(this.token);
    return request('POST', 'https://oauth2.googleapis.com/token', {
      headers: FORM,
      body: form({
        client_id: self.clientId(),
        client_secret: self.clientSecret(),
        refresh_token: self.state.refreshToken,
        grant_type: 'refresh_token'
      })
    }).then(function (r) {
      if (r.status !== 200) {
        if (r.json && r.json.error === 'invalid_grant') { self.state.refreshToken = ''; self._save(); }
        throw new Error(googleError(r.json));
      }
      self.token = r.json.access_token;
      self.tokenExpires = Date.now() + ((r.json.expires_in || 3600) - 60) * 1000;
      return self.token;
    });
  };

  Sync.prototype._drive = function (method, url, body, contentType) {
    return this._accessToken().then(function (tok) {
      var h = { Authorization: 'Bearer ' + tok };
      if (contentType) h['Content-Type'] = contentType;
      return request(method, url, { headers: h, body: body });
    }).then(function (r) {
      if (r.status < 200 || r.status >= 300) throw new Error('Google Drive respondió ' + r.status + '.');
      return r;
    });
  };

  Sync.prototype._remoteInfo = function () {
    var q = encodeURIComponent("name = '" + FILE_NAME + "' and trashed = false");
    return this._drive('GET', 'https://www.googleapis.com/drive/v3/files?spaces=drive&orderBy=modifiedTime%20desc&fields=files(id,modifiedTime)&q=' + q)
      .then(function (r) {
        var f = (r.json && r.json.files) || [];
        return f.length ? { id: f[0].id, modified: String(f[0].modifiedTime) } : null;
      });
  };

  Sync.prototype._download = function (id) {
    return this._drive('GET', 'https://www.googleapis.com/drive/v3/files/' + id + '?alt=media').then(function (r) { return r.text; });
  };

  Sync.prototype._upload = function (data) {
    var self = this;
    var body = JSON.stringify(data);
    if (this.state.remoteId) {
      return this._drive('PATCH', 'https://www.googleapis.com/upload/drive/v3/files/' + this.state.remoteId + '?uploadType=media', body, 'application/json');
    }
    var b = 'mi-iptv-limite';
    var multi = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify({ name: FILE_NAME }) + '\r\n--' + b +
      '\r\nContent-Type: application/json\r\n\r\n' + body + '\r\n--' + b + '--';
    return this._drive('POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', multi, 'multipart/related; boundary=' + b)
      .then(function (r) { self.state.remoteId = r.json.id; self._save(); });
  };

  function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }

  function sorted(v) {
    if (Array.isArray(v)) return v.map(sorted);
    if (v && typeof v === 'object') {
      var out = {};
      Object.keys(v).sort().forEach(function (k) { out[k] = sorted(v[k]); });
      return out;
    }
    return v;
  }
  function same(a, b) { return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b)); }
  function byId(list) {
    var out = {};
    var order = [];
    (list || []).forEach(function (s) {
      if (s && s.id != null) { out[String(s.id)] = s; order.push(String(s.id)); }
    });
    return { map: out, order: order };
  }
  function has(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }

  /**
   * Mezcla lista a lista y ajuste a ajuste (igual que lib/sync_merge.dart):
   * gana el aparato que cambió cada cosa desde la última vez que se
   * sincronizó. Si no hay base (primera vez), gana Drive pero no se pierden
   * las listas que solo tenga este aparato.
   */
  function mergePayloads(base, local, remote) {
    var first = !base;
    var b = base || {};
    var out = clone(remote);
    out.app = 'mi-iptv';
    out.version = remote.version || local.version || 1;
    ['settings', 'custom'].forEach(function (part) {
      var bm = b[part] || {};
      var lm = local[part] || {};
      var merged = clone(remote[part] || {});
      for (var k in lm) {
        if (has(lm, k) && !first && !same(lm[k], bm[k])) merged[k] = clone(lm[k]);
      }
      out[part] = merged;
    });
    var bs = byId(b.sources).map;
    var ls = byId(local.sources);
    var rs = byId(remote.sources);
    var bf = b.files || {};
    var lf = local.files || {};
    var rf = remote.files || {};
    var sources = [];
    var files = {};
    function take(id, fromLocal) {
      sources.push(clone(fromLocal ? ls.map[id] : rs.map[id]));
      var f = fromLocal ? lf[id] : rf[id];
      if (f == null) f = fromLocal ? rf[id] : lf[id];
      if (f != null) files[id] = f;
    }
    var order = rs.order.concat(ls.order.filter(function (id) { return !has(rs.map, id); }));
    order.forEach(function (id) {
      var inB = has(bs, id);
      var inL = has(ls.map, id);
      var inR = has(rs.map, id);
      var localChanged = inL && (!inB || !same(ls.map[id], bs[id]) || !same(lf[id], bf[id]));
      var remoteChanged = inR && (!inB || !same(rs.map[id], bs[id]));
      if (inL && inR) take(id, localChanged && !first);
      else if (inR) { if (first || !inB || remoteChanged) take(id, false); }
      else if (inL) { if (first || !inB || localChanged) take(id, true); }
    });
    out.sources = sources;
    out.files = files;
    return out;
  }

  Sync.mergePayloads = mergePayloads;

  function strip(p) {
    var c = clone(p) || {};
    delete c.updatedAt;
    delete c.device;
    return c;
  }

  function sourcesKey(p) {
    return JSON.stringify(sorted({ s: (p && p.sources) || [], f: (p && p.files) || {} }));
  }

  /** Lo que la tele tiene ahora, en el mismo formato que el archivo de Drive. */
  Sync.prototype._localPayload = function () {
    var base = this.state.lastRemote ? strip(this.state.lastRemote) : null;
    var out = mergeForUpload(base, this.store.configJson());
    var st = this.store.storage;
    (out.sources || []).forEach(function (s) {
      if (out.files[s.id] == null && st) {
        var f = null;
        try { f = st.getItem('mi-iptv-file-' + s.id); } catch (e) { f = null; }
        if (f != null) out.files[s.id] = f;
      }
    });
    return out;
  };

  /**
   * Sincroniza en los dos sentidos. Devuelve 'lists' si cambiaron las listas
   * de la tele (hay que volver a descargar canales), 'other' si solo cambió
   * algo más (favoritos, nombres…) o '' si no cambió nada aquí.
   */
  Sync.prototype.sync = function (force) {
    var self = this;
    if (!this.connected()) return Promise.resolve('');
    if (this._running) { this._again = true; return this._running; }
    var result = '';
    this._running = this._remoteInfo().then(function (info) {
      var base = self.state.lastRemote ? strip(self.state.lastRemote) : null;
      var needDownload = info && (force || !base || info.modified !== self.state.remoteModified);
      return (needDownload ? self._download(info.id).then(function (t) {
        var j = null;
        try { j = JSON.parse(t); } catch (e) { j = null; }
        return j && j.app === 'mi-iptv' ? strip(j) : null;
      }) : Promise.resolve(null)).then(function (remote) {
        if (info) self.state.remoteId = info.id;
        var local = self._localPayload();
        var remoteData = remote || base;
        var merged = remoteData ? mergePayloads(force ? null : base, local, remoteData) : local;
        if (!same(merged, local)) {
          var listsChanged = sourcesKey(merged) !== sourcesKey(local);
          var keep = clone(self.store.settings) || {};
          if (listsChanged) {
            self.store.importConfig(merged);
          } else {
            var cur = self.store.configJson();
            self.store._applyConfig({ settings: merged.settings, custom: merged.custom, sources: cur.sources });
            self.store.rebuild();
          }
          // Lo que es solo de la tele (último canal, etc.) se queda como estaba.
          for (var k in keep) {
            if (has(keep, k) && !has(merged.settings, k) && (k !== 'lastRefresh' || !listsChanged)) self.store.settings[k] = keep[k];
          }
          self._applying = true;
          try { self.store.save(); } finally { self._applying = false; }
          result = listsChanged ? 'lists' : 'other';
        }
        var upload = !info || !remoteData || !same(merged, remoteData);
        var done = function () {
          self.state.lastRemote = merged;
          self.state.lastSync = Date.now();
          self._save();
        };
        if (!upload) {
          if (info) self.state.remoteModified = info.modified;
          done();
          return;
        }
        var data = clone(merged);
        data.updatedAt = new Date().toISOString();
        data.device = 'tele';
        return self._upload(data).then(function () { return self._remoteInfo(); }).then(function (after) {
          if (after) self.state.remoteModified = after.modified;
          done();
        });
      });
    }).then(function () {
      self._running = null;
      if (self._again) { self._again = false; return self.sync(false).then(function (r) { return result || r; }); }
      return result;
    }, function (err) {
      self._running = null;
      self._again = false;
      throw err;
    });
    return this._running;
  };

  /** Trae los cambios de Drive. Devuelve true si cambiaron las listas. */
  Sync.prototype.pull = function (force) {
    return this.sync(force).then(function (r) { return r === 'lists'; });
  };

  /** Sube los cambios hechos en la tele (favoritos, ocultos, listas…). */
  Sync.prototype.push = function () {
    return this.sync(false).then(function () {});
  };

  /** true mientras la tele aplica lo que llega de Drive (no volver a subir). */
  Sync.prototype.applying = function () { return !!this._applying; };

  if (typeof module !== 'undefined' && module.exports) module.exports = Sync;
  else root.MiSync = Sync;
})(this);
