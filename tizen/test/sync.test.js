// Pruebas de la sincronización de la tele: node --test tizen/test/sync.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Sync = require('../js/sync.js');

test('al subir desde la tele no se pierde lo que la tele no maneja', () => {
  const remote = {
    app: 'mi-iptv',
    settings: { themeMode: 'dark', epgUrls: ['http://guia.xml'], showHidden: false, audioLanguage: '' },
    custom: { favorites: ['a'] },
    sources: [
      { id: '1', name: 'Lista', type: 'xtream', server: 'http://s', username: 'u', password: 'p', epgUrl: 'http://extra.xml' },
      { id: '2', name: 'Borrada', type: 'm3uFile' }
    ],
    files: { '2': '#EXTM3U' },
    updatedAt: 'x'
  };
  const tv = {
    settings: { showHidden: true, audioLanguage: 'es', lastChannelKey: 'k' },
    custom: { favorites: ['a', 'b'] },
    sources: [{ id: '1', name: 'Mi lista', type: 'xtream', server: 'http://s', username: 'u', password: 'p', lastUpdated: 'hoy', channelCount: 9 }]
  };
  const out = Sync.mergeForUpload(remote, tv);
  assert.strictEqual(out.settings.themeMode, 'dark');
  assert.deepStrictEqual(out.settings.epgUrls, ['http://guia.xml']);
  assert.strictEqual(out.settings.showHidden, true);
  assert.strictEqual(out.settings.audioLanguage, 'es');
  assert.strictEqual(out.settings.lastChannelKey, undefined);
  assert.deepStrictEqual(out.custom.favorites, ['a', 'b']);
  assert.strictEqual(out.sources.length, 1);
  assert.strictEqual(out.sources[0].name, 'Mi lista');
  assert.strictEqual(out.sources[0].epgUrl, 'http://extra.xml');
  assert.strictEqual(out.sources[0].lastUpdated, undefined);
  assert.strictEqual(out.sources[0].channelCount, undefined);
  assert.deepStrictEqual(out.files, {});
  // No modifica el original.
  assert.strictEqual(remote.sources.length, 2);
});

test('mezcla: lista añadida en el PC y favorito cambiado en la tele se conservan', () => {
  const base = {
    app: 'mi-iptv', settings: { showHidden: false }, custom: { favorites: ['a'] },
    sources: [{ id: '1', name: 'Uno', type: 'm3uUrl', url: 'http://1' }], files: {}
  };
  const remote = JSON.parse(JSON.stringify(base));
  remote.sources.push({ id: '2', name: 'Nueva del PC', type: 'm3uUrl', url: 'http://2' });
  const local = JSON.parse(JSON.stringify(base));
  local.custom.favorites = ['a', 'b'];
  const out = Sync.mergePayloads(base, local, remote);
  assert.deepStrictEqual(out.sources.map((s) => s.id), ['1', '2']);
  assert.deepStrictEqual(out.custom.favorites, ['a', 'b']);
});

test('mezcla: lista borrada en otro aparato desaparece aquí; borrada aquí no vuelve', () => {
  const base = {
    app: 'mi-iptv', settings: {}, custom: {},
    sources: [{ id: '1', name: 'Uno' }, { id: '2', name: 'Dos' }], files: {}
  };
  const remote = { ...base, sources: [{ id: '1', name: 'Uno' }] };
  const local = { ...base, sources: [{ id: '2', name: 'Dos' }] };
  const out = Sync.mergePayloads(base, local, remote);
  assert.deepStrictEqual(out.sources, []);
});

test('mezcla: la primera vez gana Drive pero no se pierden las listas propias', () => {
  const remote = { app: 'mi-iptv', settings: { a: 1 }, custom: {}, sources: [{ id: '1', name: 'Drive' }], files: {} };
  const local = { app: 'mi-iptv', settings: { a: 2 }, custom: {}, sources: [{ id: '1', name: 'Vieja' }, { id: '9', name: 'Solo aquí' }], files: { '9': '#EXTM3U' } };
  const out = Sync.mergePayloads(null, local, remote);
  assert.strictEqual(out.settings.a, 1);
  assert.deepStrictEqual(out.sources.map((s) => s.name), ['Drive', 'Solo aquí']);
  assert.strictEqual(out.files['9'], '#EXTM3U');
});

test('sincronizar: una lista añadida en el PC llega a la tele y lo de la tele sube', async () => {
  const Store = require('../js/store.js');
  const store = new Store({ storage: Store.memoryStorage() });
  store.load && store.load();
  const sync = new Sync(store);
  sync.state.refreshToken = 'x';
  let drive = {
    app: 'mi-iptv', settings: {}, custom: { favorites: [] },
    sources: [{ id: '1', name: 'Del PC', type: 'm3uUrl', url: 'http://pc' }], files: {}
  };
  let modified = 't1';
  sync._remoteInfo = async () => ({ id: 'f', modified });
  sync._download = async () => JSON.stringify(drive);
  sync._upload = async (d) => { drive = d; modified = 't' + Date.now(); };
  assert.strictEqual(await sync.sync(false), 'lists');
  assert.deepStrictEqual(store.sources.map((s) => s.name), ['Del PC']);
  // Cambio en la tele: se sube sin perder la lista.
  store.custom.favorites = ['k'];
  assert.strictEqual(await sync.sync(false), '');
  assert.deepStrictEqual(drive.custom.favorites, ['k']);
  assert.strictEqual(drive.sources.length, 1);
  // Otro cambio en el PC: segunda lista.
  drive = JSON.parse(JSON.stringify(drive));
  drive.sources.push({ id: '2', name: 'Otra', type: 'm3uUrl', url: 'http://o' });
  modified = 't-nuevo';
  assert.strictEqual(await sync.sync(false), 'lists');
  assert.deepStrictEqual(store.sources.map((s) => s.name), ['Del PC', 'Otra']);
  assert.deepStrictEqual(store.custom.favorites, ['k']);
});
