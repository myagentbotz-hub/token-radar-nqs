// Minimal DOM stub to smoke-test dashboard/app.js in Node: builds the page
// from out/data.js and opens a detail view, catching runtime errors.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this._text = '';
    this.open = false;
    this.isConnected = false;
    this.value = '';
    this.checked = false;
  }
  set textContent(v) { this.children = []; this._text = String(v); }
  get textContent() { return this._text + this.children.map((c) => c.textContent ?? '').join(''); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  appendChild(c) { this.children.push(c); c.isConnected = true; return c; }
  addEventListener(t, f) { (this.listeners[t] ??= []).push(f); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  querySelectorAll() { return []; }
}
const board = new El('main');
board.id = 'board';
const documentStub = {
  getElementById: (id) => (id === 'board' ? board : null),
  createElement: (tag) => new El(tag),
  createTextNode: (t) => ({ textContent: String(t), nodeType: 3 }),
};
const windowStub = {
  location: { hash: '#p=sentora-curator', pathname: '/dashboard/', search: '' },
  history: { replaceState: () => {} },
  addEventListener: () => {},
};
const sandbox = {
  window: windowStub, document: documentStub, URLSearchParams, Intl,
  console, setTimeout, clearTimeout,
};
sandbox.window.RADAR = undefined;
vm.createContext(sandbox);
vm.runInContext(readFileSync('out/data.js', 'utf8'), sandbox);
vm.runInContext(readFileSync('dashboard/app.js', 'utf8'), sandbox);
const text = board.textContent;
const checks = {
  'board renders title': text.includes('40 watchlist protocols'),
  'top row present': text.includes('Sentora Curator'),
  'model panel present': text.includes('How implied value is computed'),
  'validation numbers present': text.includes('Leave-one-out'),
  'audit panel present': text.includes('Every protocol accounted for'),
  'detail dialog opened from hash': text.includes('Farm plan'),
  'farm steps present': text.includes('fresh wallet'),
  'recompute check text': text.includes('the same number board.json carries'),
};
let fail = 0;
for (const [k, v] of Object.entries(checks)) {
  console.log((v ? 'PASS' : 'FAIL') + ' ' + k);
  if (!v) fail++;
}
// count table rows rendered
let trs = 0;
const walk = (el) => { if (el.tagName === 'TR') trs++; for (const c of el.children || []) walk(c); };
walk(board);
console.log('rendered TR elements:', trs);
if (fail) process.exit(1);
console.log('DOM smoke test OK');
