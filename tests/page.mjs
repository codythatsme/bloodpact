// Runs the phone page's own script in a small imitation of Safari, so a test can read what the owner sees and tap the buttons.
// It knows only what the page needs. Anything else the script asks for is listed in the failure.
import vm from 'node:vm';
import {b64u} from './fakes.mjs';

const lacking = new Set();
const watched = o => new Proxy(o, {get(t, k) { if (typeof k === 'string' && !(k in t) && k !== 'then' && k !== 'toJSON') lacking.add(k); const v = Reflect.get(t, k); return typeof v === 'function' ? v.bind(t) : v; }});
class Element {
  constructor(tag, id = '') { Object.assign(this, {tag, id, kids: [], hidden: false, open: false, disabled: false, value: '', className: '', onclick: null, onkeydown: null, style: {}, dataset: {}, attributes: {}}); this.me = watched(this); return this.me; }
  get textContent() { return this.kids.map(k => typeof k === 'string' ? k : k.textContent).join(''); }
  set textContent(v) { this.kids = [String(v)]; }
  get firstChild() { return this.kids[0] ?? null; }
  click() { return this.onclick?.(); }
  get children() { return this.kids.filter(k => typeof k !== 'string'); }
  append(...k) { for (const x of k) { if (typeof x !== 'string') x.parent = this; this.kids.push(x); } }
  appendChild(k) { this.append(k); return k; }
  prepend(...k) { this.kids.unshift(...k); }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  setAttribute(k, v) { this.attributes[k] = v; if (k === 'hidden') this.hidden = true; if (k === 'class') this.className = v; }
  removeAttribute(k) { delete this.attributes[k]; if (k === 'hidden') this.hidden = false; }
  addEventListener(type, f) { this['on' + type] = f; }
}

function parse(html) {
  const ids = {}, body = new Element('body'), stack = [body];
  for (const [, close, tag, attributes = '', text] of html.slice(html.indexOf('<body>') + 6).matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/gi)) {
    if (text !== undefined) { stack.at(-1).append(text); continue; }
    if (close) { if (stack.length > 1) stack.pop(); continue; }
    const e = new Element(tag, /\bid="([^"]*)"/.exec(attributes)?.[1]);
    e.hidden = /\bhidden\b/.test(attributes); ids[e.id] = e; stack.at(-1).append(e);
    if (!['br', 'hr', 'input', 'img'].includes(tag)) stack.push(e);
  }
  return [body, ids];
}
// What is on screen, a line for each piece. A closed "Full request" shows only its heading, unless `opened`.
function lines(e, opened) {
  if (typeof e === 'string') return e.trim() ? [e.trim()] : [];
  if (e.hidden || e.tag === 'script') return [];
  return e.kids.filter(k => opened || e.tag !== 'details' || e.open || k.tag === 'summary').flatMap(k => lines(k, opened));
}

/** Opens a page as `phone` would, with the cookie it has. `agent` is what its browser calls itself. `text()` is what shows, `text(true)` with "Full request" opened, and `went` where a button led. */
export async function openPage(url, phone, agent = 'Mozilla/5.0 (iPhone)') {
  const {origin, pathname, hash} = new URL(url), page = {went: null, requests: []}; let closed = false;
  const get = async (p, o = {}) => {
    page.requests.push([o.method || 'GET', p]);
    const r = await fetch(new URL(p, origin), {...o, headers: {origin, ...(phone.cookie && {cookie: phone.cookie}), ...o.headers}, signal: AbortSignal.timeout(10000)}), [set, ...more] = r.headers.getSetCookie();
    // A phone keeps a cookie with this name only if all of these are there and nothing else is.
    if (set) { const [kept, ...rest] = set.split('; '); if (more.length || !/^__Host-[a-z-]+=[\w-]+$/.test(kept) || rest.join() !== 'Path=/,Max-Age=34560000,Secure,HttpOnly,SameSite=Strict') throw Error('the phone would not keep this cookie: ' + set); phone.cookie = kept; }
    return r;
  };
  const html = await (await get(pathname)).text(), script = await (await get(/<script src="([^"]+)"/.exec(html)[1])).text(), [body, ids] = parse(html);
  const timers = [], b = x => b64u(Buffer.from(Array.from(x))), raw = s => Buffer.from(s, 'base64url');
  const strict = k => { if (k.userVerification !== 'required' && k.authenticatorSelection?.userVerification !== 'required') throw Error('the page did not ask for Face ID'); };
  const credentials = {
    async get({publicKey: k}) { strict(k); if (k.allowCredentials.length && !k.allowCredentials.some(c => b(c.id) === phone.id)) throw Error('the page did not ask for this phone'); const a = phone.sign(b(k.challenge), {rp: k.rpId, from: origin}); return {rawId: raw(a.id), response: {clientDataJSON: raw(a.client), authenticatorData: raw(a.auth), signature: raw(a.signature)}}; },
    async create({publicKey: k}) { strict(k); const a = phone.enroll(b(k.challenge)); return {response: {clientDataJSON: raw(a.client), getAuthenticatorData: () => raw(a.auth)}}; }};
  const location = {pathname, origin, hash, get href() { return url; }, set href(to) { page.went = new URL(to, url).href; }}, later = f => (...a) => { if (closed) return 0; const t = f(...a).unref(); timers.push(t); return t; };
  const document = watched({title: '', hidden: false, body, getElementById: i => ids[i] ?? null, createElement: t => new Element(t), createTextNode: String});
  vm.runInNewContext(script, {document, location, history: {replaceState(_state, _title, to) { location.hash = new URL(to, url).hash; }}, navigator: {credentials, userAgent: agent}, fetch: get, atob, btoa, console, clearInterval, clearTimeout, setInterval: later(setInterval), setTimeout: later(setTimeout)});
  const text = (opened = false) => lines(body, opened).join('\n').replaceAll('’', "'"), buttons = () => ids.actions.children;
  const until = async (what, test) => { for (let i = 0; i < 250; i++) { if (test()) return; await new Promise(r => setTimeout(r, 30)); } throw Error(`the page never showed ${what}. It shows:\n${text(true)}${lacking.size ? `\n(its script used ${[...lacking].join(', ')}, which tests/page.mjs may need to imitate)` : ''}`); };
  await until('a title', () => ids.title.textContent !== 'Checking…');
  return Object.assign(page, {text, close: () => { closed = true; timers.forEach(clearInterval); }, hide: yes => { document.hidden = yes; }, type: words => { if (ids.ask.hidden) throw Error('there is nowhere to type a code'); ids.code.value = words; }, enter: () => ids.code.onkeydown({key: 'Enter'}), buttons: () => buttons().map(x => x.textContent), until: words => until(`"${words}"`, () => text().includes(words)),
    async tap(label) { const e = buttons().find(x => x.textContent.includes(label)); if (!e || e.disabled) throw Error(`no "${label}" button. The page shows:\n${text(true)}`); await e.onclick(); }});
}
