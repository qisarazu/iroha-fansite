// Node.js 26 exposes its own localStorage; browser tests must use jsdom's storage.
const { jsdom } = globalThis as typeof globalThis & {
  jsdom: { window: { localStorage: Storage } };
};

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  writable: true,
  value: jsdom.window.localStorage,
});
