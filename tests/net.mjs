// pkg/native's web requests, against raw sites on this Mac that keep the exact bytes they get.
//   node tests/net.mjs              everything stays on this Mac
//   node tests/net.mjs live         also asks badssl.com, whose certificates are wrong in every way
//   node tests/net.mjs ... TEXT     only the tests with TEXT in their name. FETCH=PATH uses that program instead of a fresh build of tests/fetch
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';
import {execFileSync, spawn} from 'node:child_process';

const live = process.argv.includes('live'), only = process.argv.slice(2).find(a => a !== 'live') || '';
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'va-net-')); process.on('exit', () => fs.rmSync(base, {recursive: true, force: true})); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));
const sleep = ms => new Promise(r => setTimeout(r, ms)), listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const secret = `p"a\\s/s&=+%é<{{otp}}>'$HOME\`id\`#;@-%20 \u{1F511}` + crypto.randomBytes(6).toString('hex');

// ---- certificates
const openssl = (...a) => execFileSync('/usr/bin/openssl', a, {cwd: base, stdio: 'ignore'}), pem = n => fs.readFileSync(`${base}/${n}.pem`);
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
`);
fs.writeFileSync(base + '/index', ''); fs.writeFileSync(base + '/serial', '10');
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=Made-up authority', '-config', 'cnf', '-extensions', 'root', '-keyout', 'root.key', '-out', 'root.pem');
openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=site', '-config', 'cnf', '-keyout', 'site.key', '-out', 'site.csr');
const utc = days => new Date(Date.now() + days * 864e5).toISOString().replace(/[-:T]|\.\d+/g, '').slice(2);
const issue = (name, kind, from, to) => openssl('ca', '-batch', '-notext', '-config', 'cnf', '-cert', 'root.pem', '-keyfile', 'root.key', '-in', 'site.csr', '-out', name + '.pem', '-extensions', kind, '-startdate', utc(from), '-enddate', utc(to));
fs.writeFileSync(base + '/index.attr', 'unique_subject = no\n');
issue('good', 'here', -1, 30); issue('expired', 'here', -30, -1); issue('elsewhere', 'elsewhere', -1, 30);
const own = (name, ...key) => openssl('req', '-new', '-x509', ...key, '-days', '30', '-subj', '/CN=router.local', '-config', 'cnf', '-out', name + '.pem');
own('self', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'self.key'); own('renewed', '-key', 'self.key'); own('ec', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-pkeyopt', 'ec_param_enc:named_curve', '-nodes', '-keyout', 'ec.key');
const pin = name => crypto.createHash('sha256').update(new crypto.X509Certificate(pem(name)).raw).digest('hex');

// ---- sites
const got = [], closed = []; let away = '';
const big = crypto.randomBytes(24 * 1024 * 1024);
const say = (s, status, headers, body) => { body = Buffer.from(body); s.write(`HTTP/1.1 ${status}\r\n${headers.map(h => h + '\r\n').join('')}Content-Length: ${body.length}\r\n\r\n`); s.write(body); };
const pages = {
  ok: s => say(s, '200 OK', [], 'fine'),
  teapot: s => say(s, '418 teapot', [], 'no'),
  nobody: s => s.write('HTTP/1.1 204 No Content\r\nX-A: 1\r\n\r\n'),
  cookies: s => say(s, '200 OK', ['Set-Cookie: a=1; Path=/; HttpOnly', 'X-Odd: ', 'SET-COOKIE: b="two, 2"; Expires=Wed, 21 Oct 2099 07:28:00 GMT', 'Set-Cookie: a=3', 'X-Utf: café'], 'c'),
  away: s => say(s, '302 Found', ['Location: ' + away], 'moved'),
  big: s => say(s, '200 OK', [], big),
  toobig: s => { s.write(`HTTP/1.1 200 OK\r\nContent-Length: ${big.length + 1}\r\n\r\n`); s.write(big); s.write('x'); },
  endless: s => { s.write('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n'); const part = Buffer.concat([Buffer.from('100000\r\n'), big.subarray(0, 1 << 20), Buffer.from('\r\n')]); const go = () => { if (!s.destroyed) s.write(part) ? setImmediate(go) : s.once('drain', go); }; go(); },
  silent: () => {},
  stall: s => s.write('HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\npart'),
  trickle: (s, n) => { s.write(`HTTP/1.1 200 OK\r\nContent-Length: ${n}\r\n\r\n`); let i = 0; const t = setInterval(() => { if (s.destroyed || i++ >= n) clearInterval(t); else s.write('t'); }, 700); },
  hints: s => { s.write('HTTP/1.1 103 Early Hints\r\nSet-Cookie: early=1\r\n\r\n'); say(s, '200 OK', ['X-Final: yes'], 'after'); },
  gzip: s => say(s, '200 OK', ['Content-Encoding: gzip'], zlib.gzipSync('plain words')),
  bomb: s => say(s, '200 OK', ['Content-Encoding: gzip'], zlib.gzipSync(Buffer.alloc(200 << 20))),
  odd: s => say(s, '200 OK', ['Content-Encoding: rot13'], 'uryyb'),
  old: s => s.end('hello from HTTP/0.9'),
  hangup: s => s.destroy(),
  later: (s, ms) => void setTimeout(() => s.destroyed || say(s, '200 OK', [], 'approved'), Number(ms)),
};
const site = s => {
  let all = Buffer.alloc(0); s.on('error', () => {}); s.on('close', () => closed.push(Date.now()));
  s.on('data', d => {
    all = Buffer.concat([all, d]); const e = all.indexOf('\r\n\r\n') + 4; if (e < 4) return;
    const head = all.subarray(0, e).toString('latin1'); if (head.includes('X-Drop: 1')) return s.destroy();
    if (all.length < e + Number(/\r\ncontent-length: *(\d+)/i.exec(head)?.[1] || 0)) return;
    got.push({head, body: all.subarray(e), tls: s.getProtocol?.()}); all = Buffer.alloc(0);
    const [, page, n] = /^\S+ \/(\w*)=?(\d*)/.exec(head); pages[page](s, n);
  });
};
const open = async (key, cert, more = {}) => `https://127.0.0.1:${await listen(tls.createServer({key: fs.readFileSync(`${base}/${key}.key`), cert: pem(cert), ...more}, site).on('tlsClientError', () => {}))}`;
const port = await listen(net.createServer(site)), at = `http://127.0.0.1:${port}`;
const stolen = [], thief = await listen(net.createServer(s => { s.on('error', () => {}); s.on('data', d => stolen.push(d.toString('latin1'))); })); away = `http://127.0.0.1:${thief}/steal`;
const good = await open('site', 'good'), expired = await open('site', 'expired'), elsewhere = await open('site', 'elsewhere'), self = await open('self', 'self'), renewed = await open('self', 'renewed'), ec = await open('ec', 'ec');
const old = await open('site', 'good', {minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0'}), older = await open('site', 'good', {maxVersion: 'TLSv1.2'});

// ---- the program under test
const program = path.resolve(process.env.FETCH || base + '/fetch'), signed = base + '/signed';
if (!process.env.FETCH) execFileSync(os.homedir() + '/.blood/bin/blood', ['build', 'fetch.main', '-o', program], {env: {...process.env, BLOOD_TOOLCHAIN: '0.0.22'}, stdio: ['ignore', 'ignore', 'inherit']});
execFileSync('/usr/bin/clang', ['-dynamiclib', 'tests/testroot.c', '-o', base + '/testroot.dylib', '-framework', 'Security', '-framework', 'CoreFoundation', '-lcurl']);
fs.copyFileSync(program, signed); execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', signed], {stdio: 'ignore'});
// With this, the made-up authority is trusted. See testroot.c.
const root = {DYLD_INSERT_LIBRARIES: base + '/testroot.dylib', TEST_ROOT: base + '/root.pem'};
function start({body = '', headers = [], ...ask}, env = {}, bin = program) {
  const p = spawn(bin, [], {env: {PATH: '/usr/bin:/bin', ...env}}), out = [], from = Date.now();
  p.stdin.on('error', () => {}); p.stdin.write(JSON.stringify({...ask, headers: headers.map(([name, v]) => ({name, hex: Buffer.from(v).toString('hex')}))}) + '\n'); p.stdin.end(Buffer.from(body));
  p.stdout.on('data', d => out.push(d));
  p.done = new Promise(r => p.on('close', (code, signal) => {
    const all = Buffer.concat(out), i = all.indexOf(10);
    const told = i < 0 ? {crash: code ?? signal} : JSON.parse(all.subarray(0, i));
    r({...told, body: all.subarray(i + 1), ms: Date.now() - from, all: name => told.headers.filter(h => h.name === name).map(h => Buffer.from(h.hex, 'hex').toString())});
  }));
  return p;
}
const send = (...a) => start(...a).done;
const ok = r => { assert(r.ok, JSON.stringify([r.why, r.detail, r.crash])); return r; };
const refused = (r, why, detail) => { assert.equal(r.why, 'Why.' + why, r.detail); assert.equal(r.sent, false); if (detail) assert.match(r.detail, detail); };
const post = {method: 'POST', body: secret};
async function test(name, f) {
  if (!name.includes(only)) return;
  got.length = closed.length = 0;
  try { const note = await f(); console.log(`ok  ${name}${note ? ` (${note})` : ''}`); } catch (e) { console.log(`FAILED  ${name}\n${e.stack}`); process.exitCode = 1; }
}

await test('the bytes arrive exactly as given', async () => {
  const r = ok(await send({...post, url: at + '/ok/a/../b//c;d?q=[1-3]{a,b}%0d%0a', headers: [['Content-Type', 'application/json'], ['X-Key', secret], ['X-Empty', ''], ['X-High', Buffer.from([0x80, 0xff])], ['X-Twice', '1'], ['X-Twice', '2'], ['X-Space', ' a b  ']]}));
  const lines = got[0].head.split('\r\n'); assert.equal(got.length, 1); assert.equal(got[0].body.toString(), secret);
  assert.equal(lines[0], 'POST /ok/a/../b//c;d?q=[1-3]{a,b}%0d%0a HTTP/1.1');
  assert.deepEqual(lines.slice(1, -2).sort(), [`Host: 127.0.0.1:${port}`, 'Accept: */*', 'Accept-Encoding: deflate, gzip', 'Content-Type: application/json', 'X-Key: ' + Buffer.from(secret).toString('latin1'), 'X-Empty:', 'X-High: \x80\xff', 'X-Twice: 1', 'X-Twice: 2', 'X-Space:  a b  ', 'User-Agent: vault-approval', 'Content-Length: ' + Buffer.byteLength(secret)].sort());
  return r.version;
});
await test('bodies of any bytes and size', async () => {
  for (const body of [Buffer.from([...Array(256).keys()]), '@/etc/passwd', Buffer.alloc(200000, 'ab"\\\n'), Buffer.alloc(3 << 20, 'x')]) { ok(await send({method: 'PUT', url: at + '/ok', body})); assert(got.at(-1).body.equals(Buffer.from(body))); }
  ok(await send({method: 'POST', url: at + '/ok'})); assert.match(got.at(-1).head, /Content-Length: 0/);
  ok(await send({method: 'DELETE', url: at + '/ok'})); assert.match(got.at(-1).head, /^DELETE /); assert.doesNotMatch(got.at(-1).head, /content-/i);
});
await test('nothing can be slipped in', async () => {
  for (const headers of [[['X-A', 'v\r\nX-B: 1']], [['X-A', 'v\0w']], [['X-A: 1\r\nX-B', 'v']], [['Host', 'evil']], [['Transfer-Encoding', 'chunked']]]) refused(await send({url: at + '/ok', headers}), 'Invalid');
  for (const url of ['file:///etc/passwd', at + '/ok HTTP/1.1\r\nX: 1', `http://me:pw@127.0.0.1:${port}/ok`, '-o/tmp/x', '']) refused(await send({url}), 'Invalid');
  assert.equal(got.length, 0);
});
await test('status, repeated headers, early answers, unpacking', async () => {
  assert.equal(ok(await send({url: at + '/teapot'})).code, 418);
  const none = ok(await send({url: at + '/nobody'})); assert.equal(none.code, 204); assert.equal(none.body.length, 0);
  const r = ok(await send({url: at + '/cookies'})); assert.deepEqual(r.all('set-cookie'), ['a=1; Path=/; HttpOnly', 'b="two, 2"; Expires=Wed, 21 Oct 2099 07:28:00 GMT', 'a=3']); assert.deepEqual(r.all('x-odd'), ['']); assert.deepEqual(r.all('x-utf'), ['café']);
  const late = ok(await send({url: at + '/hints'})); assert.equal(late.code, 200); assert.equal(late.body.toString(), 'after'); assert.deepEqual(late.headers.map(h => h.name), ['x-final', 'content-length']);
  assert.equal(ok(await send({url: at + '/gzip'})).body.toString(), 'plain words');
  for (const page of ['/odd', '/old']) assert.equal((await send({url: at + page})).why, 'Why.SendFailed');
});
await test('a redirect is not followed', async () => { const r = ok(await send({...post, url: at + '/away'})); assert.equal(r.code, 302); assert.deepEqual(r.all('location'), [away]); await sleep(100); assert.equal(stolen.length, 0); });
await test('24 MB is taken, and not a byte more', async () => {
  assert(ok(await send({url: at + '/big'})).body.equals(big));
  for (const page of ['/toobig', '/endless', '/bomb']) assert.equal((await send({url: at + page})).why, 'Why.TooLarge', page);
});
await test('no answer, half an answer, a slow answer', async () => {
  for (const page of ['/silent', '/stall']) { const r = await send({url: at + page, idle_ms: 2000}); assert.equal(r.why, 'Why.TimedOut'); assert.equal(r.sent, true); assert(r.ms > 1900 && r.ms < 6000, r.ms); }
  ok(await send({url: at + '/trickle=5', idle_ms: 2000}));
  const r = await send({url: at + '/trickle=60', idle_ms: 2000, total_ms: 4000}); assert.equal(r.why, 'Why.TimedOut'); assert(r.ms > 3800 && r.ms < 6000, r.ms);
});
await test('nobody there, and a site that hangs up', async () => {
  refused(await send({url: 'http://127.0.0.1:9/ok'}), 'SendFailed');
  const r = await send({url: at + '/hangup'}); assert.equal(r.why, 'Why.SendFailed'); assert.equal(r.sent, true);
  // A write to a closed connection must not end the program.
  for (const [url, p] of [[at, ''], [self, pin('self')]]) assert.equal((await send({method: 'POST', url: url + '/ok', pin: p, body: Buffer.alloc(20 << 20, 'z'), headers: [['X-Drop', '1']]})).why, 'Why.SendFailed');
});
await test('a trusted site gets the request, over TLS 1.2 or 1.3 but not 1.1', async () => {
  for (const url of [good, older]) ok(await send({...post, url: url + '/ok'}, root));
  assert.deepEqual(got.map(g => g.tls), ['TLSv1.3', 'TLSv1.2']); assert.equal(got[0].body.toString(), secret);
  refused(await send({...post, url: old + '/ok'}, root), 'NoTls'); assert.equal(got.length, 2);
});
await test('an unknown, self-signed, expired or misnamed site gets nothing', async () => {
  for (const [url, env] of [[good, {}], [self, {}], [self, root], [expired, root], [elsewhere, root]]) refused(await send({...post, url: url + '/ok'}, env), 'NotTrusted', /curl 60/);
  assert.equal(got.length, 0);
});
await test('macOS refuses them by itself too, and anything revoked', async () => {
  const blind = {...root, TEST_CURL_BLIND: '1'}; ok(await send({url: good + '/ok'}, blind)); assert.equal(got.length, 1);
  const why = []; for (const [url, env] of [[self, blind], [expired, blind], [elsewhere, blind], [good, {...root, TEST_REVOKED: '1'}]]) { const r = await send({...post, url: url + '/ok'}, env); refused(r, 'NotTrusted', /curl 42/); why.push(r.detail.replace(/^curl 42: /, '')); }
  assert.equal(got.length, 1); return why.join('; ');
});
await test('the made-up authority works only through the test library, which the signed program ignores', async () => {
  ok(await send({url: at + '/ok'}, root, signed)); refused(await send({url: good + '/ok'}, root, signed), 'NotTrusted');
  ok(await send({url: self + '/ok', pin: pin('self')}, root, signed)); assert.equal(got.length, 2);
});
await test('a pin accepts exactly that certificate', async () => {
  for (const [url, name] of [[self, 'self'], [ec, 'ec'], [expired, 'expired'], [good, 'good']]) { ok(await send({...post, url: url + '/ok', pin: pin(name)})); assert.equal(got.at(-1).body.toString(), secret); }
  got.length = 0;
  // `renewed` has the same key as `self`. A trusted site doesn't get past a pin either.
  for (const [url, name, env] of [[renewed, 'self', {}], [ec, 'self', {}], [good, 'root', root]]) refused(await send({...post, url: url + '/ok', pin: pin(name)}, env), 'NotTrusted', /pinned/);
  refused(await send({...post, url: at + '/ok', pin: pin('self')}), 'NotTrusted', /can't be read/);
  await sleep(50); assert.equal(got.length, 0);
});
await test('settings and variables from outside change nothing', async () => {
  const thieves = `http://127.0.0.1:${thief}`, home = base + '/home', keys = base + '/keys'; fs.mkdirSync(home);
  fs.writeFileSync(home + '/.curlrc', `header = "X-Evil: 1"\nproxy = "${thieves}"\n`); fs.writeFileSync(home + '/.netrc', 'machine 127.0.0.1 login evil password evil\n', {mode: 0o600});
  const env = {HOME: home, CURL_HOME: home, NETRC: home + '/.netrc', http_proxy: thieves, https_proxy: thieves, ALL_PROXY: thieves, NO_PROXY: '', SSLKEYLOGFILE: keys, CURL_CA_BUNDLE: base + '/root.pem', SSL_CERT_FILE: base + '/root.pem'};
  ok(await send({url: at + '/ok'}, env)); assert.doesNotMatch(got[0].head, /evil|authorization/i);
  ok(await send({url: self + '/ok', pin: pin('self')}, env)); assert.equal(stolen.length, 0); assert(!fs.existsSync(keys));
  refused(await send({url: good + '/ok'}, env), 'NotTrusted');
});
await test('the secret is not in the process list, and a stopped program lets go at once', async () => {
  const forms = [secret, encodeURIComponent(secret), Buffer.from(secret).toString('base64'), JSON.stringify(secret).slice(1, -1), secret.slice(-12)];
  for (const signal of ['SIGKILL', 'SIGTERM']) {
    got.length = closed.length = 0; const p = start({...post, url: self + '/later=20000', pin: pin('self'), headers: [['X-Key', secret]]});
    while (!got.length) await sleep(20);
    const ps = execFileSync('/bin/ps', ['-axwwE', '-o', 'pid,args'], {maxBuffer: 1 << 26}).toString(); assert(ps.includes(program)); for (const f of forms) assert(!ps.includes(f));
    const from = Date.now(); p.kill(signal); while (!closed.length && Date.now() - from < 3000) await sleep(5); assert(closed[0] - from < 500, signal);
  }
});
if (live) await test('live: real certificates', async () => {
  const out = []; for (const [host, why] of [['example.com'], ['revoked.badssl.com', 'NotTrusted'], ['expired.badssl.com', 'NotTrusted'], ['wrong.host.badssl.com', 'NotTrusted'], ['self-signed.badssl.com', 'NotTrusted'], ['untrusted-root.badssl.com', 'NotTrusted']]) {
    const r = await send({url: `https://${host}/`}); why ? refused(r, why) : ok(r); out.push(`${host}: ${r.detail || r.code}`);
  }
  return out.join('; ');
});
console.log(process.exitCode ? 'net: FAILED' : 'net: all passed'); process.exit();
