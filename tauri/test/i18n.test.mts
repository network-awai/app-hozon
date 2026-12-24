import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  applyTranslations,
  createAppTranslator,
  messages,
  normalizeLanguagePreference,
  readLanguagePreference,
  resolveAppLanguage,
  translator,
  writeLanguagePreference,
} from '../src/i18n.js';
import { mountWnfsSharing } from '../src/share-controls.js';

const appDir = fileURLToPath(new URL('../', import.meta.url));
const JAPANESE_RE = /[\u3040-\u30ff\u3400-\u9fff]/;

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

function throwingStorage() {
  return {
    getItem: () => {
      throw new Error('storage-blocked');
    },
    setItem: () => {
      throw new Error('storage-blocked');
    },
    removeItem: () => {
      throw new Error('storage-blocked');
    },
  };
}

type FakeNode = {
  tagName: string;
  id: string;
  dataset: Record<string, string>;
  attributes: Map<string, string>;
  textContent: string;
  placeholder: string;
  type: string;
  maxLength: number;
  readOnly: boolean;
  hidden: boolean;
  open: boolean;
  htmlFor: string;
  value: string;
  children: FakeNode[];
  onchange: (() => void) | null;
  onclick: (() => void) | null;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  append(...nodes: FakeNode[]): void;
  replaceChildren(...nodes: FakeNode[]): void;
  after(node: FakeNode): void;
};

function makeFakeNode(tag: string, id = '', onAfter?: (node: FakeNode) => void): FakeNode {
  const node: FakeNode = {
    tagName: tag.toUpperCase(),
    id,
    dataset: {},
    attributes: new Map<string, string>(),
    textContent: '',
    placeholder: '',
    type: '',
    maxLength: 0,
    readOnly: false,
    hidden: false,
    open: false,
    htmlFor: '',
    value: '',
    children: [],
    onchange: null,
    onclick: null,
    setAttribute(name, value) {
      const text = String(value);
      this.attributes.set(name, text);
      if (name === 'placeholder') this.placeholder = text;
    },
    getAttribute(name) {
      if (this.attributes.has(name)) return this.attributes.get(name)!;
      if (name === 'placeholder') return this.placeholder || null;
      return null;
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      this.children = [...nodes];
    },
    after(sibling) {
      onAfter?.(sibling);
    },
  };
  return node;
}

function collectNodes(root: FakeNode): FakeNode[] {
  const out: FakeNode[] = [root];
  for (const child of root.children) out.push(...collectNodes(child));
  return out;
}

function parseStringResources(xml: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const re = /<string\s+name="([^"]+)">([\s\S]*?)<\/string>/g;
  for (let m: RegExpExecArray | null; (m = re.exec(xml)) !== null;) {
    entries[m[1]] = m[2];
  }
  return entries;
}

test('persisted en overrides navigator.language="ja-JP"', () => {
  for (const value of ['en', 'EN', 'en-US', '  en-GB  ']) {
    const storage = memoryStorage({ [LANGUAGE_STORAGE_KEY]: value });
    assert.equal(resolveAppLanguage({ storage, deviceLocale: 'ja-JP' }), 'en');
    const tr = createAppTranslator({ storage, deviceLocale: 'ja-JP' });
    assert.equal(tr.lang, 'en');
    assert.equal(tr.t('language.title'), 'Language');
    assert.equal(tr.t('sync.action'), 'Encrypt and sync');
  }
});

test('persisted ja overrides navigator.language="en-US"', () => {
  for (const value of ['ja', 'JA', 'ja-JP', '  ja-JP  ']) {
    const storage = memoryStorage({ [LANGUAGE_STORAGE_KEY]: value });
    assert.equal(resolveAppLanguage({ storage, deviceLocale: 'en-US' }), 'ja');
    const tr = createAppTranslator({ storage, deviceLocale: 'en-US' });
    assert.equal(tr.lang, 'ja');
    assert.equal(tr.t('language.title'), '表示言語');
    assert.equal(tr.t('sync.action'), '暗号化して同期');
  }
});

test('unset preference falls back to navigator.language', () => {
  const empty = memoryStorage();
  assert.equal(readLanguagePreference(empty), null);
  assert.equal(resolveAppLanguage({ storage: empty, deviceLocale: 'ja-JP' }), 'ja');
  assert.equal(resolveAppLanguage({ storage: empty, deviceLocale: 'ja' }), 'ja');
  assert.equal(resolveAppLanguage({ storage: empty, deviceLocale: 'en-US' }), 'en');
  assert.equal(resolveAppLanguage({ storage: empty, deviceLocale: 'fr-FR' }), 'en');
  assert.equal(resolveAppLanguage({ storage: empty, deviceLocale: '' }), 'en');
  assert.equal(resolveAppLanguage({ storage: empty, deviceLocale: undefined }), 'en');
  assert.equal(translator().lang, 'ja');
  assert.equal(translator(null as unknown as string).lang, 'en');
});

test('invalid persisted values and storage errors fall back safely to device locale', () => {
  assert.deepEqual(SUPPORTED_LANGUAGES, ['ja', 'en']);
  for (const bad of ['fr', 'de-DE', '', '   ', 'invalid', 'ja_JP', 'en-', 'null', 'en--us']) {
    assert.equal(normalizeLanguagePreference(bad), null, `expected null for ${JSON.stringify(bad)}`);
    const storage = memoryStorage({ [LANGUAGE_STORAGE_KEY]: bad });
    assert.equal(readLanguagePreference(storage), null);
    // Must fall back to deviceLocale ("ja"), not silently coerce invalid values to "en".
    assert.equal(resolveAppLanguage({ storage, deviceLocale: 'ja-JP' }), 'ja', `bad=${JSON.stringify(bad)}`);
    assert.equal(resolveAppLanguage({ storage, deviceLocale: 'en-US' }), 'en', `bad=${JSON.stringify(bad)}`);
  }

  const blocked = throwingStorage();
  assert.equal(readLanguagePreference(blocked), null);
  assert.equal(resolveAppLanguage({ storage: blocked, deviceLocale: 'ja-JP' }), 'ja');
  assert.equal(writeLanguagePreference('en', blocked), 'en');
  assert.equal(writeLanguagePreference(null, blocked), null);

  const storage = memoryStorage();
  assert.equal(writeLanguagePreference('ja-JP', storage), 'ja');
  assert.equal(storage.getItem(LANGUAGE_STORAGE_KEY), 'ja');
  assert.throws(() => writeLanguagePreference('fr', storage), /invalid-language/);
  assert.equal(storage.getItem(LANGUAGE_STORAGE_KEY), 'ja');
  assert.equal(writeLanguagePreference(null, storage), null);
  assert.equal(storage.getItem(LANGUAGE_STORAGE_KEY), null);
  assert.equal(writeLanguagePreference('en', storage), 'en');
  assert.equal(writeLanguagePreference('auto', storage), null);
  assert.equal(storage.getItem(LANGUAGE_STORAGE_KEY), null);
});

test('ja and en messages have exact key parity and cover all index.html data-i18n attributes', async () => {
  const jaKeys = Object.keys(messages.ja).sort();
  const enKeys = Object.keys(messages.en).sort();
  assert.deepEqual(jaKeys, enKeys);
  for (const key of jaKeys) {
    assert.equal(typeof messages.ja[key], 'string');
    assert.ok(messages.ja[key].length > 0, `empty ja message for ${key}`);
    assert.equal(typeof messages.en[key], 'string');
    assert.ok(messages.en[key].length > 0, `empty en message for ${key}`);
  }

  const html = await readFile(resolve(appDir, 'src/index.html'), 'utf8');
  for (const attr of ['data-i18n', 'data-i18n-aria', 'data-i18n-placeholder']) {
    const re = new RegExp(`${attr}="([^"]+)"`, 'g');
    const seen: string[] = [];
    for (let m: RegExpExecArray | null; (m = re.exec(html)) !== null;) seen.push(m[1]);
    if (attr !== 'data-i18n-placeholder') assert.ok(seen.length > 0, `expected ${attr} attributes in index.html`);
    for (const key of seen) {
      assert.ok(Object.hasOwn(messages.ja, key), `missing ja key for ${attr}="${key}"`);
      assert.ok(Object.hasOwn(messages.en, key), `missing en key for ${attr}="${key}"`);
    }
  }
  assert.match(html, /id="drive-language"/);
  assert.match(html, /id="app-language"/);
  for (const vaultKey of ['language.title', 'language.label', 'account.title', 'sync.action', 'sync.restore', 'sync.restoreLegacy', 'sync.evict', 'storage.about', 'storage.warning']) {
    assert.ok(html.includes(`data-i18n="${vaultKey}"`), `index.html missing vault key ${vaultKey}`);
  }
});

test('counts and sizes read naturally in both languages', () => {
  const en = translator('en'), ja = translator('ja');
  assert.equal(en.t('search.count', { count: '1' }), '1 result');
  assert.equal(en.t('search.count', { count: '2' }), '2 results');
  assert.equal(en.t('search.count', { count: '0' }), '0 results');
  assert.match(en.t('search.limited', { count: '1' }), /^Showing 1 result\. /);
  assert.match(en.t('search.limited', { count: '100' }), /^Showing 100 results\. /);
  assert.equal(en.t('search.verified', { count: '1' }), 'Signature verified · 1 device');
  assert.equal(en.t('search.verified', { count: '3' }), 'Signature verified · 3 devices');
  assert.equal(ja.t('search.count', { count: '1' }), '1 件');
  for (const [size, expected] of [[0, '0 bytes'], [1, '1 byte'], [35, '35 bytes'], [999, '999 bytes'],
    [1000, '1 kB'], [999_949, '999.9 kB'], [999_950, '1 MB'], [5_242_880, '5.2 MB'], [1_073_741_824, '1.1 GB']] as const) {
    assert.equal(en.bytes(size), expected);
  }
  assert.equal(ja.bytes(35), '35 バイト');
  assert.equal(ja.bytes(5_242_880), '5.2 MB');
});

test('the settings button is named Settings and does not repeat the Devices link', async () => {
  const html = await readFile(resolve(appDir, 'src/index.html'), 'utf8');
  const gear = /<a class="drive-settings" href="#([^"]+)" data-i18n-aria="([^"]+)"/.exec(html)!;
  assert.equal(gear[2], 'nav.settings');
  assert.equal(messages.en['nav.settings'], 'Settings');
  assert.match(html, new RegExp(`id="${gear[1]}"`));
  assert.equal(html.split(`href="#${gear[1]}"`).length, 2);
});

test('applyTranslations updates html.lang, static nodes, and WNFS sharing vault panel nodes live', async () => {
  const prevDoc = globalThis.document;
  let mounted: FakeNode | null = null;
  const docEl = makeFakeNode('html');
  const controls = makeFakeNode('section', 'vault-controls', node => {
    mounted = node;
  });
  const staticTitle = makeFakeNode('h2', 'language-title');
  staticTitle.dataset.i18n = 'language.title';
  const staticSync = makeFakeNode('button', 'sync');
  staticSync.dataset.i18n = 'sync.action';
  const staticActions = makeFakeNode('section', 'actions');
  staticActions.dataset.i18nAria = 'actions.label';

  const allNodes = () => [
    staticTitle,
    staticSync,
    staticActions,
    ...(mounted ? collectNodes(mounted) : []),
  ];

  const fakeDoc = {
    documentElement: docEl,
    createElement: (tag: string) => makeFakeNode(tag),
    querySelectorAll: (selector: string) => {
      if (selector === '[data-i18n]') return allNodes().filter(n => Boolean(n.dataset.i18n));
      if (selector === '[data-i18n-aria]') return allNodes().filter(n => Boolean(n.dataset.i18nAria));
      if (selector === '[data-i18n-placeholder]') return allNodes().filter(n => Boolean(n.dataset.i18nPlaceholder));
      return [];
    },
  };

  Object.defineProperty(globalThis, 'document', { value: fakeDoc, configurable: true });
  try {
    applyTranslations(fakeDoc, translator('en'));
    const showGrants = mountWnfsSharing(
      controls,
      {
        publicSnapshotRecipient: async () => ({ id: 'kv1:test' }),
        grantSnapshotRecipient: async () => {},
        revokeSnapshotRecipient: async () => {},
        restoreSharedSnapshot: async () => ({ folder: 'Shared 1' }),
      },
      async fn => fn(),
      true,
      async () => {},
    );
    assert.ok(mounted, 'mountWnfsSharing must insert sharing details');
    const nodes = () => collectNodes(mounted!);
    const findByKey = (key: string) => nodes().find(n => n.dataset.i18n === key)!;
    const findByAria = (key: string) => nodes().find(n => n.dataset.i18nAria === key)!;
    const findByPlaceholder = (key: string) => nodes().find(n => n.dataset.i18nPlaceholder === key)!;

    assert.equal(docEl.lang, 'en');
    assert.equal(staticTitle.textContent, 'Language');
    assert.equal(staticSync.textContent, 'Encrypt and sync');
    assert.equal(staticActions.getAttribute('aria-label'), 'File actions');
    assert.equal(findByKey('share.heading').textContent, 'Snapshot sharing');
    assert.equal(findByAria('share.input').getAttribute('aria-label'), 'Recipient or snapshot grant');
    assert.equal(findByPlaceholder('share.senderPlaceholder').getAttribute('placeholder'), 'Expected sender account DID');

    await findByKey('share.showKey').onclick?.();
    const statusNode = nodes().find(n => n.getAttribute('role') === 'status')!;
    assert.equal(statusNode.textContent, 'Recipient information is ready.');

    applyTranslations(fakeDoc, translator('ja'));
    assert.equal(docEl.lang, 'ja');
    assert.equal(staticTitle.textContent, '表示言語');
    assert.equal(staticSync.textContent, '暗号化して同期');
    assert.equal(staticActions.getAttribute('aria-label'), 'ファイル操作');
    assert.equal(findByKey('share.heading').textContent, 'スナップショットの共有');
    assert.equal(findByAria('share.input').getAttribute('aria-label'), '受信者情報または共有情報');
    assert.equal(findByPlaceholder('share.senderPlaceholder').getAttribute('placeholder'), '共有元から確認したアカウント DID');

    await findByKey('share.showKey').onclick?.();
    assert.equal(statusNode.textContent, '受信者情報を表示しました。');
    showGrants({ grants: [], unverifiedRecipients: ['did:key:z1'], unpublishedRecipients: ['did:key:z2'] });
    assert.equal(
      statusNode.textContent,
      '受信者情報の更新が必要です did:key:z1 / 共有の承認を完了できませんでした did:key:z2',
    );
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
  }
});

test('built app.js honors persisted en over navigator.language="ja-JP", switches live, and forwards lang on open', async () => {
  const tauriConfPath = resolve(appDir, 'src-tauri/tauri.conf.json');
  const priorTauriConf = await readFile(tauriConfPath, 'utf8');
  const tmpDist = await mkdtemp(join(tmpdir(), 'awai-drive-i18n-dist-'));
  try {
    execFileSync(process.execPath, [resolve(appDir, 'scripts/build.mjs')], {
      cwd: appDir,
      env: { ...process.env, AWAI_DRIVE_DIST_DIR: tmpDist },
      stdio: 'pipe',
      encoding: 'utf8',
    });
    const entryPath = resolve(tmpDist, 'app.js');
    assert.equal((await stat(entryPath)).isFile(), true);
    const appUrl = pathToFileURL(entryPath).href;

    const loaderScript = `
const noop = () => {};
class StubClassList {
  constructor() { this._set = new Set(); }
  add(...xs) { for (const x of xs) this._set.add(x); }
  remove(...xs) { for (const x of xs) this._set.delete(x); }
  toggle(x, force) {
    if (force === undefined) {
      if (this._set.has(x)) { this._set.delete(x); return false; }
      this._set.add(x); return true;
    }
    if (force) this._set.add(x); else this._set.delete(x);
    return !!force;
  }
  contains(x) { return this._set.has(x); }
}
class StubElement extends EventTarget {
  constructor(tag = 'div', id = '') {
    super();
    this.tagName = String(tag).toUpperCase();
    this.id = id;
    this.dataset = {};
    this.classList = new StubClassList();
    this.style = {};
    this.attributes = new Map();
    this.children = [];
    this.hidden = false;
    this.disabled = false;
    this.readOnly = false;
    this.open = false;
    this.value = '';
    this.textContent = '';
    this.className = '';
    this.hash = '';
    this.lang = 'ja';
    this.onchange = null;
    this.onclick = null;
    this.elements = { kind: { value: 'all' }, scope: { value: 'local' } };
  }
  setAttribute(k, v) { this.attributes.set(k, String(v)); }
  getAttribute(k) { return this.attributes.get(k) ?? null; }
  removeAttribute(k) { this.attributes.delete(k); }
  querySelectorAll(sel) {
    const all = [...elements.values()];
    if (sel === '[data-i18n]') return all.filter(n => Boolean(n.dataset.i18n));
    if (sel === '[data-i18n-aria]') return all.filter(n => Boolean(n.dataset.i18nAria));
    if (sel === '[data-i18n-placeholder]') return all.filter(n => Boolean(n.dataset.i18nPlaceholder));
    return [];
  }
  querySelector() { return null; }
  closest() { return new StubElement('section'); }
  matches() { return false; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
  after() {}
  focus() {}
  reset() {}
  requestSubmit() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  get parentElement() { return new StubElement('section'); }
}
const elements = new Map();
const getEl = id => {
  if (!elements.has(id)) elements.set(id, new StubElement('div', id));
  return elements.get(id);
};
const docEl = new StubElement('html');
getEl('search-heading').hidden = true;
const registerI18n = (id, key, tag = 'span') => {
  const el = new StubElement(tag, id);
  el.dataset.i18n = key;
  elements.set(id, el);
  return el;
};
const registerAria = (id, key, tag = 'section') => {
  const el = new StubElement(tag, id);
  el.dataset.i18nAria = key;
  elements.set(id, el);
  return el;
};
registerI18n('language-title', 'language.title', 'h2');
registerI18n('language-label', 'language.label', 'label');
registerI18n('account-title', 'account.title', 'h2');
registerI18n('sync', 'sync.action', 'button');
registerI18n('restore', 'sync.restore', 'button');
registerI18n('evict', 'sync.evict', 'button');
registerI18n('storage-about', 'storage.about', 'summary');
registerI18n('storage-warning', 'storage.warning', 'p');
registerAria('app-language', 'language.label', 'select');

const storageMap = new Map([[${JSON.stringify(LANGUAGE_STORAGE_KEY)}, 'en']]);
const localStorageStub = {
  getItem: k => storageMap.has(k) ? storageMap.get(k) : null,
  setItem: (k, v) => { storageMap.set(k, String(v)); },
  removeItem: k => { storageMap.delete(k); },
  clear: () => { storageMap.clear(); }
};
const openCalls = [];
const tauriStub = {
  core: {
    invoke: async (cmd, args) => {
      if (cmd === 'awai_host_info') return { schema: 'awai.shell.host.v1', agendaProjection: false };
      if (cmd === 'drive_call') {
        const req = args?.request;
        if (req?.op === 'list') {
          return { entries: [{ name: 'note.txt', path: 'note.txt', directory: false, bytes: 12 }] };
        }
        if (req?.op === 'open') {
          openCalls.push(req);
          return {};
        }
        if (req?.op === 'vaultStatus') {
          return { synced: false, evicted: false, wnfs: false, legacy: false, origin: '' };
        }
        return {};
      }
      return {};
    }
  }
};
const listeners = new Map();
const win = Object.assign(globalThis, {
  HTMLElement: StubElement,
  CustomEvent: globalThis.CustomEvent || class CustomEvent extends Event { constructor(t, o) { super(t, o); this.detail = o?.detail; } },
  MutationObserver: class MutationObserver { observe() {} disconnect() {} },
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  location: { origin: 'http://tauri.localhost', href: 'http://tauri.localhost/index.html', hash: '' },
  localStorage: localStorageStub,
  __TAURI__: tauriStub,
  document: {
    documentElement: docEl,
    body: new StubElement('body'),
    getElementById: getEl,
    querySelectorAll: sel => docEl.querySelectorAll(sel),
    querySelector: () => null,
    createElement: tag => new StubElement(tag),
    createDocumentFragment: () => new StubElement('#fragment'),
    addEventListener: noop,
    removeEventListener: noop
  },
  addEventListener: (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  },
  removeEventListener: noop
});
Object.defineProperty(globalThis, 'navigator', { value: { language: 'ja-JP', userAgent: 'NodeTest' }, configurable: true });
globalThis.window = win;

const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r));
};
const clickFirstFile = async () => {
  const row = getEl('files').children[0]?.children[0]?.children[0];
  if (!row?.onclick) throw Error('missing rendered file button');
  row.onclick();
  await flush();
};

await import(${JSON.stringify(appUrl)});
await flush();
const initial = {
  lang: docEl.lang,
  selectValue: getEl('app-language').value,
  languageTitle: getEl('language-title').textContent,
  syncText: getEl('sync').textContent,
  accountTitle: getEl('account-title').textContent,
  selectAria: getEl('app-language').getAttribute('aria-label'),
  storagePath: getEl('path').textContent,
};
await clickFirstFile();

getEl('app-language').value = 'ja';
getEl('app-language').onchange();
await flush();
const afterSelectJa = {
  lang: docEl.lang,
  persisted: storageMap.get(${JSON.stringify(LANGUAGE_STORAGE_KEY)}),
  languageTitle: getEl('language-title').textContent,
  syncText: getEl('sync').textContent,
  storagePath: getEl('path').textContent,
};
await clickFirstFile();

globalThis.window.AwaiDriveLanguage.set('en');
await flush();
const afterApiEn = {
  lang: docEl.lang,
  persisted: storageMap.get(${JSON.stringify(LANGUAGE_STORAGE_KEY)}),
  selectValue: getEl('app-language').value,
  syncText: getEl('sync').textContent,
};
await clickFirstFile();

globalThis.window.AwaiDriveLanguage.clear();
await flush();
const afterClear = {
  lang: docEl.lang,
  persisted: storageMap.has(${JSON.stringify(LANGUAGE_STORAGE_KEY)}),
  languageTitle: getEl('language-title').textContent,
};

storageMap.set(${JSON.stringify(LANGUAGE_STORAGE_KEY)}, 'en');
for (const fn of listeners.get('storage') ?? []) fn({ key: ${JSON.stringify(LANGUAGE_STORAGE_KEY)} });
await flush();
const afterStorageEvent = {
  lang: docEl.lang,
  selectValue: getEl('app-language').value,
  syncText: getEl('sync').textContent,
};

console.log(JSON.stringify({ initial, afterSelectJa, afterApiEn, afterClear, afterStorageEvent, openCalls }));
`;
    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', loaderScript], {
      cwd: appDir,
      encoding: 'utf8',
      stdio: 'pipe',
    });
    const parsed = JSON.parse(stdout.trim().split('\n').pop()!);
    assert.deepEqual(parsed.initial, {
      lang: 'en',
      selectValue: 'en',
      languageTitle: 'Language',
      syncText: 'Encrypt and sync',
      accountTitle: 'Awai account',
      selectAria: 'App language',
      storagePath: 'This device',
    });
    assert.deepEqual(parsed.afterSelectJa, {
      lang: 'ja',
      persisted: 'ja',
      languageTitle: '表示言語',
      syncText: '暗号化して同期',
      storagePath: 'この端末',
    });
    assert.deepEqual(parsed.afterApiEn, {
      lang: 'en',
      persisted: 'en',
      selectValue: 'en',
      syncText: 'Encrypt and sync',
    });
    assert.deepEqual(parsed.afterClear, {
      lang: 'ja',
      persisted: false,
      languageTitle: '表示言語',
    });
    assert.deepEqual(parsed.afterStorageEvent, {
      lang: 'en',
      selectValue: 'en',
      syncText: 'Encrypt and sync',
    });
    assert.deepEqual(
      parsed.openCalls.map((c: { path: string; lang: string }) => ({ path: c.path, lang: c.lang })),
      [
        { path: 'note.txt', lang: 'en' },
        { path: 'note.txt', lang: 'ja' },
        { path: 'note.txt', lang: 'en' },
      ],
    );

    assert.equal(await readFile(tauriConfPath, 'utf8'), priorTauriConf);
  } finally {
    await rm(tmpDist, { recursive: true, force: true });
  }
});

test('Android string resources have en default, ja parity, and zero hardcoded Japanese in native sources', async () => {
  const androidMain = resolve(appDir, 'src-tauri/gen/android/app/src/main');
  const enXml = await readFile(resolve(androidMain, 'res/values/strings.xml'), 'utf8');
  const jaXml = await readFile(resolve(androidMain, 'res/values-ja/strings.xml'), 'utf8');
  const enStrings = parseStringResources(enXml);
  const jaStrings = parseStringResources(jaXml);

  const requiredKeys = [
    'app_name',
    'documents_root_title',
    'handover_moved',
    'main_activity_title',
    'open_file_chooser_title',
  ];
  assert.deepEqual(Object.keys(enStrings).sort(), requiredKeys);
  assert.deepEqual(Object.keys(jaStrings).sort(), requiredKeys);
  assert.doesNotMatch(enXml, JAPANESE_RE, 'default res/values/strings.xml must be English with zero Japanese');
  assert.match(jaStrings.handover_moved, JAPANESE_RE);
  assert.match(jaStrings.open_file_chooser_title, JAPANESE_RE);
  assert.match(jaStrings.documents_root_title, JAPANESE_RE);

  const drivePlugin = await readFile(resolve(androidMain, 'java/network/awai/hozon/DrivePlugin.kt'), 'utf8');
  const mainActivity = await readFile(resolve(androidMain, 'java/network/awai/hozon/MainActivity.kt'), 'utf8');
  const driveDocs = await readFile(resolve(androidMain, 'java/network/awai/hozon/DriveDocuments.java'), 'utf8');

  for (const [name, src] of [
    ['DrivePlugin.kt', drivePlugin],
    ['MainActivity.kt', mainActivity],
    ['DriveDocuments.java', driveDocs],
  ] as const) {
    assert.doesNotMatch(src, JAPANESE_RE, `${name} must not hardcode Japanese strings`);
  }
  assert.match(drivePlugin, /R\.string\.open_file_chooser_title/);
  assert.match(drivePlugin, /q\.has\("lang"\)\s*&&\s*!q\.isNull\("lang"\)/);
  assert.match(mainActivity, /R\.string\.handover_moved/);
  assert.match(driveDocs, /R\.string\.documents_root_title/);
  assert.match(driveDocs, /"mime_types","icon"\}:projection/);
  assert.match(driveDocs, /col\.equals\("icon"\)\?R\.mipmap\.ic_launcher:/);
});
