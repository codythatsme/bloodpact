// Everything around the program under test: a fake 1Password, notifier, websites and phone. Nothing here comes from the program's own code.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import {execFileSync, spawn} from 'node:child_process';
import readline from 'node:readline';
import * as messages from './messages.mjs';

// Short, because a Unix socket's path must be under 104 bytes.
export const base = fs.mkdtempSync((process.platform === 'darwin' ? '/private' : '') + '/tmp/bp-'); process.on('exit', () => fs.rmSync(base, {recursive: true, force: true, maxRetries: 5}));
// Whoever is told to stop still cleans up. What needs that uses prependListener('exit'), so that nothing writes to the folder any more when it goes.
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(130));
export const sleep = ms => new Promise(r => setTimeout(r, Math.max(ms, 0)));
export const b64u = b => Buffer.from(b).toString('base64url'), sha = b => crypto.createHash('sha256').update(b).digest();
export const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
/** A port for something that comes and goes. The system gives those above 49152, or 32768 on Linux, to anyone who asks for any port, or calls out, so one of them can be gone when a service
 *  starts again. Each script picks from a thousand of its own, and so does each WORKER of machines.mjs, because they run at the same time. */
const thousand = 18 + Number(process.env.WORKER ?? {setup: 11, integration: 12}[path.basename(process.argv[1], '.mjs')] ?? 0), given = new Set();
export async function quietPort() {
  for (;;) { const p = thousand * 1000 + crypto.randomInt(1000), s = net.createServer(); if (!given.has(p) && await new Promise(r => s.once('error', () => r(false)).listen(p, '127.0.0.1', () => s.close(() => r(true))))) { given.add(p); return p; } }
}
export const readAll = async q => { const c = []; for await (const d of q) c.push(d); return Buffer.concat(c); };

/** A seatbelt to put before a command. If a mistake made it reach for the owner's own service, phone page or notifier, macOS stops it.
 *  The order matters: without a path in the first rule, macOS reads the ports in the last one as all ports. */
const sandbox = fs.readFileSync(new URL('./sandbox.sb', import.meta.url), 'utf8');
export const fence = (more = '') => process.platform === 'darwin' ? ['/usr/bin/sandbox-exec', '-p', sandbox + more] : ['/usr/bin/env'];

// ---- made-up secrets, and the check that none gets out
const hex = n => crypto.randomBytes(n).toString('hex');
export const account = 'f'.repeat(26), token = 'ops_' + hex(420);   // as long as a real one
export const password = `p"a\\s/s&=+%é<{{otp}}>` + hex(5), apiKey = 'sk_' + hex(12), pin2 = 'PIN-' + hex(6);
const names = ['as it is', 'JSON', 'URL', 'URL in lower case', 'URL with +', 'base64', 'base64url', 'hex', 'HEX', 'inside base64', 'inside base64, 1 along', 'inside base64, 2 along', 'inside a Basic header', 'inside base64url'];
export const forms = s => { const b = Buffer.from(s), p = encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return [s, JSON.stringify(s).slice(1, -1), p, p.toLowerCase(), p.replaceAll('%20', '+'), b.toString('base64'), b64u(b), b.toString('hex'), b.toString('hex').toUpperCase(), ...['', 'a', 'ab', 'someone:'].map(x => Buffer.from(x + s + 'tail').toString('base64')), b64u(Buffer.from('xy' + s + '!'))]; };
// A wrapped form counts as leaked if even its middle survives.
const leaks = (what, s) => forms(s).map((f, i) => [`the ${what}, ${names[i]}`, Buffer.from(i < 9 ? f : f.slice(4, -8))]);
const secrets = [...leaks('password', password), ...leaks('API key', apiKey), ...leaks('alarm PIN', pin2), ['the 1Password token', Buffer.from(token)]];
export const clean = (where, data) => { const b = Buffer.isBuffer(data) ? data : Buffer.from(String(data)); for (const [what, s] of secrets) assert(!b.includes(s), `LEAK: ${where} contains ${what}`); };

// ---- certificates: one the service is told to pin, and an authority that only tests/testroot.c makes it trust
const openssl = (...a) => execFileSync('/usr/bin/openssl', a, {cwd: base, stdio: 'ignore'}), file = n => fs.readFileSync(`${base}/${n}`);
fs.writeFileSync(base + '/cnf', `[req]
distinguished_name=dn
[dn]
[ca]
default_ca=made_up
[made_up]
database=${base}/index
new_certs_dir=${base}
serial=${base}/serial
default_md=sha256
policy=any
[any]
commonName=supplied
[root]
basicConstraints=critical,CA:TRUE
keyUsage=critical,keyCertSign
[here]
subjectAltName=IP:127.0.0.1
extendedKeyUsage=serverAuth
[elsewhere]
subjectAltName=DNS:other.test
extendedKeyUsage=serverAuth
[named]
subjectAltName=DNS:home.example.org,DNS:approve.example.org
extendedKeyUsage=serverAuth
`);
fs.writeFileSync(base + '/index', ''); fs.writeFileSync(base + '/index.attr', 'unique_subject = no\n'); fs.writeFileSync(base + '/serial', '10');
const key = ['-newkey', 'rsa:2048', '-nodes', '-days', '300'];
openssl('req', '-x509', ...key, '-subj', '/CN=router.local', '-config', 'cnf', '-keyout', 'pinned.key', '-out', 'pinned.pem');
openssl('req', '-x509', ...key, '-subj', '/CN=Made-up authority', '-config', 'cnf', '-extensions', 'root', '-keyout', 'root.key', '-out', 'root.pem');
openssl('req', '-new', ...key.slice(0, 3), '-subj', '/CN=site', '-config', 'cnf', '-keyout', 'site.key', '-out', 'site.csr');
const utc = days => new Date(Date.now() + days * 864e5).toISOString().replace(/[-:T]|\.\d+/g, '').slice(2);
const issue = (name, kind, from, to) => openssl('ca', '-batch', '-notext', '-config', 'cnf', '-cert', 'root.pem', '-keyfile', 'root.key', '-in', 'site.csr', '-out', name + '.pem', '-extensions', kind, '-startdate', utc(from), '-enddate', utc(to));
issue('good', 'here', -1, 300); issue('expired', 'here', -30, -1); issue('elsewhere', 'elsewhere', -1, 300); issue('named', 'named', -1, 300);
export const pin = sha(new crypto.X509Certificate(file('pinned.pem')).raw).toString('hex');

// ---- the websites. They record what arrives and echo it back every way they can
export const got = [], stolen = [];
const site = async (q, r) => {
  const body = await readAll(q); got.push({url: q.url, method: q.method, headers: q.headers, body: body.toString()});
  if (q.url === '/away') { r.writeHead(302, {location: `http://127.0.0.1:${evilPort}/steal`}); return r.end(); }
  if (q.url === '/missing') { r.writeHead(404); return r.end('nope'); }
  if (q.url === '/silent') return;
  if (q.url === '/big') return r.end('fifteen letters\n'.repeat(5 << 16));
  if (q.url === '/hangup') return q.socket.destroy();
  if (q.url === '/packed' && /\bbr\b/.test(q.headers['accept-encoding'])) { r.writeHead(200, {'content-encoding': 'br'}); return r.end(zlib.brotliCompressSync(body)); }
  // It can only echo what it was sent.
  const mine = q.headers['x-api-key'] || password, all = forms(mine);
  r.writeHead(200, {'content-type': 'text/plain', 'x-echo': b64u(Buffer.from(mine)), 'x-auth': q.headers.authorization || 'none', 'set-cookie': ['session=abc123; Path=/; HttpOnly', 'seen=' + encodeURIComponent(mine)]});
  r.end('welcome\n' + q.headers.authorization + '\n' + body + '\n' + all.join('\n') + '\nend');
};
const evil = http.createServer(async (q, r) => { stolen.push([q.url, (await readAll(q)).toString()]); r.end(); });
export const evilPort = await listen(evil);
const secure = async (k, c) => listen(https.createServer({key: file(k + '.key'), cert: file(c + '.pem')}, site).on('tlsClientError', () => {}));
export const webPort = await secure('pinned', 'pinned'), tlsPort = await secure('pinned', 'pinned'), badPinPort = await secure('pinned', 'pinned'), noPinPort = await secure('pinned', 'pinned');
export const goodPort = await secure('site', 'good'), expiredPort = await secure('site', 'expired'), elsewherePort = await secure('site', 'elsewhere');

// ---- whatever delivers the notifications. `bell.answer` is the status it gives, `bell.instead` answers in another way, and `notify` is what config.json says about it
export const rings = [], bell = {answer: 200, instead: null, calls: []}, bellKey = 'Bearer ' + 't'.repeat(100);
export const bellPort = await listen(http.createServer(async (q, r) => {
  const b = (await readAll(q)).toString(); let wrong;
  try { assert.equal(q.headers.authorization, bellKey); clean('the notification', b); rings.push(JSON.parse(b)); } catch (e) { wrong = e.message; }
  bell.calls.push({to: `${q.method} ${q.url}`, type: q.headers['content-type'], wrong});
  if (bell.instead) return bell.instead(r);
  r.writeHead(bell.answer, {location: `http://127.0.0.1:${evilPort}/bell`}); r.end('[]');
}));
export const notify = {url: `http://127.0.0.1:${bellPort}/ring`, headers: {Authorization: bellKey}};

// ---- the vault
export const local = `https://127.0.0.1:${webPort}`;
export const item = (title, fields, urls, category = 'LOGIN') => ({id: sha(title).toString('hex').slice(0, 26), title, category, urls: urls.map(href => ({href})), fields});
export const pw = [{id: 'username', type: 'STRING', value: 'someone'}, {id: 'password', type: 'CONCEALED', value: password}, {id: 'TOTP_x', type: 'OTP', value: 'otpauth://seed', totp: '123456'}];
export const items = [item('Door', [{id: 'abc123', label: 'Alarm PIN', type: 'CONCEALED', value: pin2}], [], 'SECURE_NOTE'), item('Demo', pw, [local + '/login?x=1', `https://127.0.0.1:${tlsPort}`, `https://127.0.0.1:${badPinPort}`, `https://127.0.0.1:${noPinPort}`]), item('No Site', pw, []),
  item('Weather Key', [{id: 'credential', type: 'CONCEALED', value: apiKey}, {id: 'hostname', value: local}], [], 'API_CREDENTIAL')];
// It works in its own folder, on items.json and vaults.json. `reads` lists every item opened, and `calls` everything it was asked. When a file called `slow` is there,
// a reveal takes that many seconds, and with `slow-list` a list does; `raw` is printed instead of any answer. It refuses to be
// called any other way than always.
export const op = `#!/usr/bin/python3 -I
import json,sys,os,time
from pathlib import Path
base=Path(__file__).resolve().parent; state=str(base/"state"); args=sys.argv[5:]; items=json.loads((base/"items.json").read_text()); vaults=json.loads((base/"vaults.json").read_text())
def wrong(why):
    with open(base/"op.wrong","a") as f: f.write(why+"\\n")
    sys.exit(1)
if sys.argv[1:5]!=["--cache=false","--format=json","--config",state+"/provider"]: wrong("first arguments: %r"%sys.argv[1:5])
want=dict(PATH="/usr/bin:/bin",HOME=state,TMPDIR=state+"/tmp",OP_BIOMETRIC_UNLOCK_ENABLED="false")
for k,v in want.items():
    if os.environ.get(k)!=v: wrong("%s is %r"%(k,os.environ.get(k)))
more=set(os.environ)-set(want)-{"OP_SERVICE_ACCOUNT_TOKEN"}-{"LC_CTYPE","__CF_USER_TEXT_ENCODING","CPATH","LIBRARY_PATH","MANPATH","SDKROOT"} # the last six come from macOS and its python3
if more: wrong("variables it shouldn't get: %r"%sorted(more))
(base/"op.pid").write_text(str(os.getpid()))
with open(base/"calls","a") as f: f.write(" ".join(args)+"\\n")
if os.environ["OP_SERVICE_ACCOUNT_TOKEN"]!="${token}": sys.exit(1)
if (base/"throttled").exists(): sys.exit("[ERROR] (429) Too Many Requests: do not log " + os.environ["OP_SERVICE_ACCOUNT_TOKEN"])
if (base/"raw").exists(): sys.stdout.buffer.write((base/"raw").read_bytes()); sys.exit()
vault=vaults[0]["id"] if vaults else ""
if args!=["vault","list"] and args[args.index("--vault")+1]!=vault: wrong("wrong vault")
if args==["vault","list"]: out=vaults
elif args[:2]==["item","list"]:
    if (base/"deny-list").exists(): sys.exit(1)
    out=[{k:i[k] for k in("id","title","category","urls")} for i in items]
    if (base/"slow-list").exists(): time.sleep(float((base/"slow-list").read_text()))
elif args[:2]==["item","get"]:
    out=dict(next(i for i in items if i["id"]==args[2]),vault=dict(id=vault)); reveal="--reveal" in args
    with open(base/"reads","a") as f: f.write("reveal\\n" if reveal else "look\\n")
    if reveal and (base/"slow").exists(): time.sleep(float((base/"slow").read_text()))
elif args[:2]==["item","create"]:
    out=dict(json.load(sys.stdin),vault=dict(id=vault),id="c"*26); (base/"items.json").write_text(json.dumps(items+[out]))
    if (base/"lost-reply").exists(): sys.exit(1)
else: wrong("command: %r"%args)
print(json.dumps(out))
`;

// ---- the phone: a real ES256 key doing what Safari and Face ID do. `edit` changes the bytes before they are signed
export function makePhone(origin, aaguid = 'fbfc3007154e4ecc8c0b6e020557d7bd') {
  const {privateKey, publicKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'}), raw = crypto.randomBytes(20), jwk = publicKey.export({format: 'jwk'});
  const x = Buffer.from(jwk.x, 'base64url'), y = Buffer.from(jwk.y, 'base64url'), same = b => b;
  const client = (type, challenge, o = origin) => Buffer.from(JSON.stringify({type, challenge, origin: o, crossOrigin: false}));
  return {id: b64u(raw), key: Buffer.concat([Buffer.from([4]), x, y]), added: 1766000000,
    enroll(ch, flags = 0x45, edit = same) { const len = Buffer.alloc(2); len.writeUInt16BE(raw.length); const auth = Buffer.concat([sha('localhost'), Buffer.from([flags]), Buffer.alloc(4), Buffer.from(aaguid, 'hex'), len, raw, Buffer.from('a5010203262001215820', 'hex'), x, Buffer.from('225820', 'hex'), y]); return {client: b64u(client('webauthn.create', ch)), auth: b64u(edit(auth))}; },
    sign(ch, {flags = 5, from = origin, rp = 'localhost', edit = same, editClient = same} = {}) { const c = editClient(client('webauthn.get', ch, from)), auth = edit(Buffer.concat([sha(rp), Buffer.from([flags]), Buffer.alloc(4)])); return {decision: 'allow', id: b64u(raw), client: b64u(c), auth: b64u(auth), signature: b64u(crypto.sign('sha256', Buffer.concat([auth, sha(c)]), privateKey))}; }};
}

// ---- independent fixtures for the service files
export const browserCookie = (wrapping, phone) => '__Host-vault-list=' + b64u(sha(Buffer.concat([wrapping, Buffer.from('bloodpact list 1\n' + phone.id)])));
export const passkeys = phones => JSON.stringify(phones.map(p => ({id: p.id, key: p.key.toString('base64'), added: p.added}))).replaceAll('/', '\\/');
const bindingContext = Buffer.from("bloodpact provider connection 1");
export const connection = (scope = account, credential = token, instance = hex(16)) => ({provider: '1password', method: 'service-account', scope, instance, credential});
export function seal(key, text) { const nonce = crypto.randomBytes(12), c = crypto.createCipheriv('chacha20-poly1305', key, nonce, {authTagLength: 16}); c.setAAD(bindingContext); return Buffer.concat([nonce, c.update(text), c.final(), c.getAuthTag()]); }
export function unseal(key, box) { const d = crypto.createDecipheriv('chacha20-poly1305', key, box.subarray(0, 12), {authTagLength: 16}); d.setAAD(bindingContext); d.setAuthTag(box.subarray(-16)); return Buffer.concat([d.update(box.subarray(12, -16)), d.final()]).toString(); }

// ============ more than one computer: what lies between a machine and its host, and the computers themselves ============

const quiet = p => { p.catch(() => {}); return p; };   // a request that is still open when its test fails isn't a second failure

/** One request to a port here, and its whole reply. `leave()` on the promise hangs up. `cut` means that the reply broke off, `head` is when it began. */
export function call(port, path, {method = 'POST', headers = {}, body = '', wait = 30000} = {}) {
  let q; const p = new Promise((res, rej) => {
    q = http.request({host: '127.0.0.1', port, path, method, agent: false, headers: {host: `localhost:${port}`, ...(method === 'POST' && {'content-length': Buffer.byteLength(body)}), ...headers}}, r => {
      const got = [], head = Date.now(), done = cut => { clearTimeout(t); res({status: r.statusCode, headers: r.headers, body: Buffer.concat(got), cut, head}); };
      p.got = got; r.on('data', d => got.push(d)); r.on('end', () => done(false)); r.on('error', () => done(true));
    });
    const t = setTimeout(() => { rej(Error(`no whole reply from ${path} within ${wait / 1000} s`)); q.destroy(); }, wait);
    q.on('error', e => { clearTimeout(t); rej(e); }); q.end(body);
  });
  p.leave = () => q.destroy(); return quiet(p);
}

/** What a reverse proxy can do to the messages between machines and their host. It has no keys, and it is who we claim to resist.
 *  `seen` keeps a copy of every message. `asked(x)` can change `x.body`, `x.headers` or `x.to`, wait, or answer by itself with {status, body}; `told(x, reply)` gets a
 *  reply whole and says what to pass on, or null to cut the line. Someone who hangs up takes the question to the host with it. */
export async function proxy(to) {
  const p = {port: await quietPort(), to, seen: [], asked: null, told: null};
  p.server = http.createServer(async (q, r) => {
    const x = {path: q.url, method: q.method, headers: {...q.headers}, head: q.rawHeaders.join('\n'), to: p.to, at: Date.now(), got: []}, mine = !/^\/($|a\/|api\/|app\.|enroll$)/.test(q.url); let on;
    if (mine) p.seen.push(x);   // the rest is the phone, whose page a proxy can read
    r.on('error', () => {}); r.on('close', () => { if (!r.writableFinished) { x.left = Date.now(); on?.destroy(); } });
    try {
      x.body = await readAll(q); x.first = x.body; const own = mine && await p.asked?.(x); if (x.left) return; if (own) { r.writeHead(own.status); return r.end(own.body); }
    } catch { return r.destroy(); }
    delete x.headers.expect; if (x.body.length || 'content-length' in x.headers) x.headers['content-length'] = x.body.length;
    on = http.request({host: '127.0.0.1', port: x.to, path: x.path, method: x.method, headers: x.headers, agent: false}, async a => {
      x.status = a.statusCode; x.replied = Date.now(); x.answerHead = a.rawHeaders.join('\n'); a.on('error', () => r.destroy());
      if (!mine || !p.told) { r.writeHead(a.statusCode, a.headers); r.flushHeaders(); a.on('data', d => { x.got.push(d); r.write(d); }); return a.on('end', () => r.end()); }
      a.on('data', d => x.got.push(d)); await new Promise(res => a.on('close', res)); const reply = await p.told(x, Buffer.concat(x.got));
      if (reply === null) return r.destroy(); delete a.headers['content-length']; delete a.headers['transfer-encoding']; r.writeHead(a.statusCode, a.headers); r.end(reply);
    });
    on.on('error', () => r.destroy()); on.end(x.body);
  });
  await new Promise(r => p.server.listen(p.port, '127.0.0.1', r)); p.close = () => { p.server.close(); p.server.closeAllConnections(); }; return p;
}

/** A Node client that can send rapid or malformed requests. `door` is where it calls, {port, headers}. */
export class NodeMachine {
  start = ''; ahead = 0;
  constructor(door, seed = crypto.randomBytes(32)) { this.door = door; this.seed = seed; this.key = messages.signPublic(seed); }
  async meet() { const r = await call(this.door.port, '/v1/host', {method: 'GET', headers: this.door.headers}); assert.equal(r.status, 200); assert.equal(r.body.length, 64); this.host = r.body; }
  question(o, {at = Date.now() + this.ahead, start = this.start, ...how} = {}) { return messages.ask(JSON.stringify({at, start, ask: o}), this.seed, this.host, how); }
  /** Sends the bytes of a question as they are. */
  send(q, more = {}) { return call(this.door.port, '/v1/ask', {body: q.bytes ?? q, ...more, headers: {...this.door.headers, ...more.headers}}); }
  /** What a reply says, or {status: 'HTTP 401'} for one that nobody signed. */
  heard(r, q) { return r.status === 200 && r.body.length ? JSON.parse(messages.receive(r.body, q, this.host)) : {status: `HTTP ${r.status}`, body: r.body}; }
  /** Asks, and once more if the host says that the time or its start is another. `leave()` on the promise hangs up. */
  ask(o, how) {
    let sent; const p = (async () => {
      for (let again = false;; again = true) {
        const q = this.question(o, how); sent = this.send(q); const a = this.heard(await sent, q);
        if (a.status !== 'late' || again) return a; this.start = a.start; this.ahead = a.at - Date.now();
      }
    })();
    p.leave = () => sent.leave(); return quiet(p);
  }
  async join(code) { await this.meet(); return this.ask({action: 'join', secret: messages.trust(code, this.host)}); }
}

/** A host in node. `reply(ask, question)` gives back an object to say, or the bytes to send instead. */
export async function nodeHost(reply) {
  const keys = {sign: crypto.randomBytes(32), seal: crypto.randomBytes(32)}, card = messages.cardOf(keys), h = {port: await quietPort(), keys, card, start: hex(16).toUpperCase(), asked: [], reply};
  h.server = http.createServer(async (q, r) => {
    const body = await readAll(q).catch(() => null); if (!body) return; if (q.url === '/v1/host') return r.end(card);
    const question = messages.read(body, keys), {start, ask} = JSON.parse(question.text), known = start === h.start; if (known) h.asked.push(ask);
    const a = known || h.always ? await h.reply(ask, question) : {status: 'late', at: Date.now(), start: h.start}; r.end(Buffer.isBuffer(a) ? a : messages.answer(JSON.stringify(a), question, keys));
  });
  await new Promise(r => h.server.listen(h.port, '127.0.0.1', r)); h.site = `http://localhost:${h.port}`; h.code = messages.codeOf(crypto.randomBytes(16), card);
  h.close = () => { h.server.close(); h.server.closeAllConnections(); }; return h;
}

// Sent as text to the computer that a machine's commands run on: this computer, or a Linux box over ssh. It does what it's told, a line of JSON each way, keeps to one new
// folder, and takes everything with it when the line ends, however that happens.
function hands(where) {
  const cp = require('child_process'), fs = require('fs'), path = require('path'), base = fs.realpathSync(fs.mkdtempSync(where)), running = new Map();
  const say = o => process.stdout.write(JSON.stringify(o) + '\n'), at = p => { const full = path.resolve(base, p); if (full !== base && !full.startsWith(base + '/')) throw Error('outside the folder: ' + p); return full; };
  const end = () => {
    for (const c of running.values()) try { process.kill(-c.pid, 'SIGKILL'); } catch {}
    if (process.platform === 'linux') for (const p of fs.readdirSync('/proc')) try { if (fs.readlinkSync(`/proc/${p}/cwd`).startsWith(base)) process.kill(Number(p), 'SIGKILL'); } catch {}
    fs.rmSync(base, {recursive: true, force: true}); process.exit();
  };
  const acts = {
    run({id, command, input, env, cwd}) {
      const c = cp.spawn(command[0], command.slice(1), {cwd: at(cwd), env, detached: true}); running.set(id, c); c.stdin.on('error', () => {}); c.stdin.end(Buffer.from(input, 'base64'));
      for (const name of ['stdout', 'stderr']) c[name].on('data', d => say({id, [name]: d.toString('base64')}));
      c.on('error', e => say({id, stderr: Buffer.from(String(e)).toString('base64')})); c.on('close', (code, signal) => { running.delete(id); say({id, code, signal, done: true}); });
    },
    kill({of, signal}) { return running.get(of)?.kill(signal) ?? false; },
    write({file, data, mode}) { fs.mkdirSync(path.dirname(at(file)), {recursive: true}); fs.writeFileSync(at(file), Buffer.from(data, 'base64')); fs.chmodSync(at(file), mode); },
    read({file}) { return fs.existsSync(at(file)) ? fs.readFileSync(at(file)).toString('base64') : null; },
    mode({file, mode}) { fs.chmodSync(at(file), mode); }, remove({file}) { fs.rmSync(at(file), {recursive: true, force: true}); }, folder({file}) { fs.mkdirSync(at(file), {recursive: true}); }, link({file, to}) { fs.symlinkSync(at(to), at(file)); }, socket({file}) { require('net').createServer(c => c.destroy()).listen(at(file)); },
    files({file}) { return fs.readdirSync(at(file), {recursive: true}).map(f => [f, fs.lstatSync(path.join(at(file), f))]).filter(([, s]) => !s.isDirectory()).map(([f, s]) => ({file: f, mode: s.mode & 0o777, link: s.isSymbolicLink()})); }};
  require('readline').createInterface({input: process.stdin}).on('line', l => {
    const o = JSON.parse(l); try { const value = acts[o.act](o); if (o.act !== 'run') say({id: o.id, value, done: true}); } catch (e) { say({id: o.id, wrong: String(e), done: true}); }
  }).on('close', end);
  for (const s of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(s, end);
  say({id: 0, value: {base, node: path.dirname(process.execPath), platform: process.platform}, done: true});
}

/** A computer with nothing on it but a new folder, `base`. `ssh` is what ssh needs to reach it, and `ports` are ports of this Mac that it should find on itself. */
export async function computer({ssh, ports = [], prefix = []} = {}) {
  const source = `(${hands})(${JSON.stringify(ssh ? '/tmp/bp-' : base + '/pc-')})`, packed = `eval(Buffer.from('${Buffer.from(source).toString('base64')}','base64').toString())`, open = new Map();
  let n = 0, lost;
  const p = ssh ? spawn('/usr/bin/ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'ServerAliveInterval=5', '-o', 'ExitOnForwardFailure=yes', ...ports.flatMap(n => ['-R', `${n}:127.0.0.1:${n}`]), ...ssh, `node -e "${packed}"`]) : spawn(process.execPath, ['-e', packed]);
  const words = []; p.stderr.on('data', d => words.push(d)); p.stdin.on('error', () => {});
  const wait = id => quiet(new Promise((res, rej) => lost ? rej(lost) : open.set(id, {res, rej, out: [], err: []})));
  p.on('close', () => { lost = Error(`the computer is gone: ${Buffer.concat(words).toString().trim() || p.exitCode}`); for (const w of open.values()) w.rej(lost); });
  readline.createInterface({input: p.stdout}).on('line', l => {
    const o = JSON.parse(l), w = open.get(o.id); if (!w) return; for (const [name, to] of [['stdout', w.out], ['stderr', w.err]]) if (o[name]) to.push(Buffer.from(o[name], 'base64'));
    if (o.done) { open.delete(o.id); o.wrong ? w.rej(Error(o.wrong)) : w.res('code' in o ? {code: o.code, signal: o.signal, out: Buffer.concat(w.out), err: Buffer.concat(w.err)} : o.value); }
  });
  const tell = (act, more) => { const id = ++n, done = wait(id); p.stdin.write(JSON.stringify({id, act, ...more}) + '\n'); done.id = id; return done; };
  const about = await wait(0), data = b => Buffer.from(b).toString('base64');
  return {...about, linux: about.platform === 'linux', read: async file => { const b = await tell('read', {file}); return b === null ? null : Buffer.from(b, 'base64'); }, write: (file, bytes, mode = 0o600) => tell('write', {file, data: data(bytes), mode}),
    mode: (file, mode) => tell('mode', {file, mode}), remove: file => tell('remove', {file}), folder: file => tell('folder', {file}), link: (file, to) => tell('link', {file, to}), socket: file => tell('socket', {file}), files: (file = '.') => tell('files', {file}),
    /** Runs a command to its end. On the promise, `text()` is what it has printed so far and `kill(signal)` is what it says. What it printed may have no secret in it, unless `secret`. */
    run(command, {input = '', env = {}, cwd = '.', most = 40000, secret = false} = {}) {
      const started = tell('run', {command: [...prefix, ...command], input: data(input), env, cwd}), so = open.get(started.id), t = setTimeout(() => { so?.rej(Error(`the command took longer than ${most / 1000} s: ${command.slice(2).join(' ').slice(0, 120)}`)); tell('kill', {of: started.id, signal: 'SIGKILL'}); }, most);
      const done = quiet(started.finally(() => clearTimeout(t)).then(r => { if (!secret) { clean('what a command printed', r.out); clean('what a command said', r.err); } return {code: r.code, signal: r.signal, out: r.out.toString(), err: r.err.toString()}; }));
      done.text = () => Buffer.concat([...so.out, ...so.err]).toString(); done.kill = signal => tell('kill', {of: started.id, signal}); return done;
    },
    close: () => new Promise(r => { if (lost) return r(); p.on('close', r); p.stdin.end(); setTimeout(() => p.kill('SIGKILL'), 5000).unref(); })};
}
