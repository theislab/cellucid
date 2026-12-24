/**
 * History settings (`assets/js/app/history/history-settings.js`):
 * every switch on by default but Panels and theme, the name unset; a browser's choices
 * kept in localStorage and told to every listener, in every tab; the detail
 * switches name the domains the history leaves out.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HISTORY_SETTINGS, historySettings, offDomainsOf, onHistorySettingsChange, setHistorySetting,
} from '../assets/js/app/history/history-settings.js';

function storage() {
  const map = new Map();
  return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value) };
}

test('every switch is on by default but Panels and theme, which the history leaves out, and nobody is named', () => {
  const settings = historySettings(storage());
  for (const [key, setting] of Object.entries(HISTORY_SETTINGS)) {
    assert.equal(settings[key], setting.kind === 'boolean' ? key !== 'recordLayout' : null, key);
  }
  assert.deepEqual(offDomainsOf(settings), ['layout']);
  assert.deepEqual(historySettings(null), settings, 'no localStorage keeps every default');
});

test('choices are kept and told; the detail switches leave camera and layout out', () => {
  const kept = storage();
  const told = [];
  const stop = onHistorySettingsChange(settings => told.push(settings));
  setHistorySetting('recordCamera', false, kept);
  setHistorySetting('recordLayout', true, kept);
  setHistorySetting('personName', '  Ada   Lovelace ', kept);
  stop();
  const settings = historySettings(kept);
  assert.deepEqual(offDomainsOf(settings), ['camera']);
  assert.equal(settings.personName, 'Ada Lovelace');
  assert.equal(told.length, 3);
  setHistorySetting('recordLayout', false, kept);
  assert.deepEqual(offDomainsOf(historySettings(kept)), ['camera', 'layout']);
  setHistorySetting('personName', '   ', kept);
  assert.equal(historySettings(kept).personName, null);
  assert.throws(() => setHistorySetting('recordCamera', 'no', kept), { code: 'history-setting-on-off' });
  assert.throws(() => setHistorySetting('personName', 3, kept), { code: 'history-setting-name' });
  assert.throws(() => setHistorySetting('pictures', true, kept), { code: 'history-setting-unknown' });
});

test('a choice made in another tab is told here too, as this browser keeps it now', async t => {
  const kept = storage();
  const handlers = new Set();
  const realm = {
    localStorage: { ...kept, removeItem() {} },
    window: { addEventListener: (name, handler) => { if (name === 'storage') handlers.add(handler); }, removeEventListener: (name, handler) => handlers.delete(handler) },
  };
  for (const [name, value] of Object.entries(realm)) {
    const was = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => { if (was === undefined) delete globalThis[name]; else Object.defineProperty(globalThis, name, was); });
  }
  const page = await import('../assets/js/app/history/history-settings.js?another-tab');
  const told = [];
  const stop = page.onHistorySettingsChange(settings => told.push(settings.autosave));
  assert.equal(page.historySettings().autosave, true);
  // The other tab writes; the browser tells this one.
  setHistorySetting('autosave', false, kept);
  for (const handler of handlers) handler({ key: 'another-key' });
  assert.deepEqual(told, []);
  for (const handler of handlers) handler({ key: 'cellucid:history-settings' });
  assert.deepEqual(told, [false]);
  // Everything the site keeps is cleared there: every switch is as it comes.
  kept.setItem('cellucid:history-settings', 'null');
  for (const handler of handlers) handler({ key: null });
  assert.deepEqual(told, [false, true]);
  stop();
});
