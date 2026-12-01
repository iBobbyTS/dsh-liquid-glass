import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const require = createRequire(import.meta.url);
const React = require('react');
const code = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');

function load(storage, react = React) {
  let module;
  runInNewContext(code, {window: {__ModuleLoader__: {load(value) { module = value; }}}, localStorage: storage});
  assert.equal(module.id, '@local/dsh-liquid-glass');
  return module.factory(specifier => {
    assert.equal(specifier, 'react');
    return react;
  });
}

test('Client registers standalone surfaces, sidebar refraction and settings', () => {
  const registered = new Map();
  const client = load({getItem: () => null, setItem() {}});
  client.apply({slots: {
    inject: (name, callback) => callback(),
    register: (slot, component) => registered.set(slot.name, {slot, component}),
  }});
  assert.deepEqual([...registered.keys()], ['shell.overlay', 'sidebar.footer.action', 'settings.section']);
  assert.equal(registered.get('settings.section').slot.label, 'Liquid Glass');
  assert.equal(typeof registered.get('shell.overlay').component, 'function');
});

test('Embedded plugin exposes native targets and persists a full glass off setting', () => {
  const stored = new Map([['dsh-liquid-glass-material-v1', 'regular']]);
  const storage = {getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value)};
  const react = {
    ...React, useSyncExternalStore: (_subscribe, snapshot) => snapshot(),
    useState: () => [true, () => {}], useEffect: () => {},
  };
  function mount() {
    const components = new Map();
    load(storage, react).apply({slots: {
      inject: (_name, callback) => callback(),
      register: (slot, component) => components.set(slot.name, component),
    }});
    return components;
  }
  const checkbox = settings => settings().props.children[1].props.children[0];

  let components = mount();
  const surfaces = () => components.get('shell.overlay')();
  const sidebar = () => components.get('sidebar.footer.action')();
  const settings = () => components.get('settings.section')();
  function checkEnabled() {
    assert.ok(checkbox(settings).props.checked);
    const [style, bubble] = surfaces().props.children;
    assert.equal(style.type, 'style');
    assert.equal(style.props['data-dsh-liquid-glass'], '');
    assert.deepEqual(JSON.parse(style.props['data-dsh-native-targets']), [
      {selector: 'button[class$="_newSession"][aria-label]', pane: 'sidebar', material: 'clear'},
      {selector: '[data-message-bubble]', pane: 'chat', material: 'regular'},
    ]);
    assert.ok(bubble);
    assert.ok(sidebar());
  }

  checkEnabled();
  checkbox(settings).props.onChange({target: {checked: false}});
  assert.equal(checkbox(settings).props.checked, false);
  assert.equal(surfaces(), null);
  assert.equal(sidebar(), null);
  assert.equal(stored.get('dsh-liquid-glass-enabled-v1'), 'false');

  components = mount();
  assert.equal(checkbox(settings).props.checked, false);
  assert.equal(surfaces(), null);
  assert.equal(sidebar(), null);
  checkbox(settings).props.onChange({target: {checked: true}});
  checkEnabled();
});

test('Existing native bubble material migrates once and independent settings take priority', () => {
  const stored = new Map([['cyrene-background-v1', '{"nativeBubbleGlass":"regular"}']]);
  const client = load({getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value)});
  const slots = {inject() {}};
  client.apply({slots});
  assert.equal(stored.get('dsh-liquid-glass-material-v1'), 'regular');
  stored.set('dsh-liquid-glass-material-v1', 'clear');
  client.apply({slots});
  assert.equal(stored.get('dsh-liquid-glass-material-v1'), 'clear');
});
