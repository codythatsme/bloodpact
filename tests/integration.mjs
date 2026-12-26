// The whole service and the whole command, end to end, against a fake vault, notifier, phone and website. Nothing leaves this Mac.
//   node tests/integration.mjs             everything, on a fresh build
//   node tests/integration.mjs TEXT        only the groups with TEXT in their name
//   TRIAL=PATH REAL=PATH node tests/...    these programs instead of a fresh build. TIMES=1 also says how long each group took
// Each group has a folder and a service of its own, so one failure doesn't cause the next.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, spawn} from 'node:child_process';
import {account, apiKey, badPinPort, base, b64u, bell, bellPort, clean, elsewherePort, evilPort, expiredPort, fence, goodPort, got, item, items, local, makePhone, noPinPort, notify, op, passkeys, password, pin, pin2, pw, quietPort, readAll, rings, seal, sha, sleep, stolen, tlsPort, token, unseal, webPort} from './fakes.mjs';
import {openPage} from './page.mjs';

process.chdir(path.join(import.meta.dirname, '..'));
const only = process.argv.slice(2).join(' '), J = JSON.stringify, uid = process.getuid();
const port = await quietPort();
const origin = `http://localhost:${port}`, phone = aaguid => makePhone(origin, aaguid), me = phone(), other = phone();

// ---- the programs under test
const build = entry => { const out = `${base}/${entry}`; execFileSync(os.homedir() + '/.blood/bin/blood', ['build', entry, '-o', out], {env: {...process.env, BLOOD_TOOLCHAIN: '0.0.22'}, stdio: ['ignore', 'ignore', 'inherit']}); return out; };
const trial = path.resolve(process.env.TRIAL || build('trial.main'));
const fenced = (...command) => [...fence(), ...command];

// ---- one group's folder and service
let at, set, daemon, log = '', everything = '', trail = [], n = 0, folders = 0, failed = 0;
const socket = () => at + '/state/run/request.sock', write = (name, data, mode = 0o600) => fs.writeFileSync(`${at}/${name}`, data, {mode}), read = name => fs.existsSync(`${at}/${name}`) ? fs.readFileSync(`${at}/${name}`) : null;
const reads = () => String(read('reads') ?? ''), did = (what, answer) => trail.push(`${what}  ->  ${answer}`.slice(0, 300));
const settle = more => { set = {...set, ...more}; write('settings.json', J(set)); };
const wrapping = () => read('wrapping.key'), pairing = (c = {id: account, token}) => write('state/account.sealed', seal(wrapping(), J(c)));
const config = more => write('config.json', J({uid, origin, port, name: 'Mac mini', notify, pins: {[`127.0.0.1:${tlsPort}`]: pin, [`127.0.0.1:${badPinPort}`]: '0'.repeat(64)}, ...more}));
function folder({paired = true, phones = [me], start, ...settings}) {
  at = `${base}/${++folders}`; fs.mkdirSync(at + '/state', {recursive: true, mode: 0o700});
  set = {root: at, state: at + '/state', service_uid: uid, root_uid: 0, op: at + '/op', lifetime_ms: 180000, gap_ms: 0, pasteboard: `org.local.vault-approval.test.${process.pid}`}; settle(settings);
  write('op', op, 0o700); write('items.json', J(items)); write('vaults.json', J([{id: account, name: 'Main'}])); write('wrapping.key', crypto.randomBytes(32));
  config({});
  if (paired) pairing();
  if (phones.length) write('state/passkeys.json', passkeys(phones));
  for (const list of [rings, got, stolen, bell.calls, trail]) list.length = 0;
  log = ''; n = 0; bell.answer = 200; bell.instead = null;
}
const over = d => d.exitCode !== null || d.signalCode !== null, serve = () => fenced(trial, at + '/settings.json', 'host', 'serve');
async function start(command = serve(), door = origin) {
  const d = daemon = spawn(command[0], command.slice(1), {cwd: at + '/state', env: {PATH: '/usr/bin:/bin', NOT_FOR_OP: '1'}, stdio: ['ignore', 'inherit', 'pipe']}); d.stderr.on('data', x => { log += x; everything += x; });
  for (let i = 0; i < 160 && !over(d); i++) { if (fs.existsSync(socket()) && await fetch(door + '/').then(r => r.ok, () => false)) return; await sleep(50); }
  throw Error(`the service did not start: ${over(d) ? `it ended with ${d.exitCode ?? d.signalCode}` : 'it is running'}, the socket is ${fs.existsSync(socket()) ? '' : 'not '}there, and ${door} doesn't answer`);
}
const running = () => assert(!over(daemon), `the service ended by itself with ${daemon.exitCode ?? daemon.signalCode}`);
async function stop() {
  const d = daemon; running(); d.told = true; d.kill(); for (let i = 0; i < 200 && !over(d); i++) await sleep(50);
  if (!over(d)) { d.kill('SIGKILL'); throw Error('the service was still running 10 seconds after being told to stop'); }
  fs.rmSync(at + '/state/run', {recursive: true, force: true});
}
const restart = async (more = {}, command) => { await stop(); settle(more); await start(command); };
process.prependListener('exit', () => daemon?.kill('SIGKILL'));

async function explain(name, e) {
  await sleep(200);   // time for a service that has just crashed to be gone
  const crashed = daemon && over(daemon) && !daemon.told, last = (s, n) => s.trim().split('\n').slice(-n).map(l => '        ' + l.slice(0, 300)).join('\n');
  // A line of the group itself says more than a line of the helpers above it.
  const lines = fs.readFileSync('tests/integration.mjs', 'utf8').split('\n'), helpers = lines.findIndex(l => l.startsWith('// ====')) + 1;
  const where = [...String(e.stack).matchAll(/integration\.mjs:(\d+)/g)].map(m => Number(m[1])).find(l => l > helpers);
  console.log(`FAILED  ${name}`);
  if (crashed) console.log(`    the service ended by itself with ${daemon.exitCode ?? daemon.signalCode}`);
  console.log('    ' + String(e.message ?? e).split('\n').filter(l => l.trim()).slice(0, 24).join('\n    '));
  if (where) console.log(`    line ${where}: ${lines[where - 1].trim().slice(0, 240)}`);
  if (trail.length) console.log(`    what happened last\n${last(trail.join('\n'), 6)}`);
  if (daemon) console.log(`    the service's last lines\n${last(log || '(none)', 6)}`);
  if (read('op.wrong')) console.log(`    the fake op was called wrongly\n${last(String(read('op.wrong')), 3)}`);
}
async function group(name, setup, run) {
  if (!name.includes(only)) return;
  const from = Date.now(); daemon = null;
  try {
    folder(setup); if (setup.start !== false) await start();
    const note = await run(); if (daemon && !daemon.told) await stop();
    clean('the service log', log); assert.equal(read('op.wrong'), null, 'op was called in another way than always');
    console.log(`ok  ${name}${note ? ` (${note})` : ''}${process.env.TIMES ? `  ${Date.now() - from} ms` : ''}`);
  } catch (e) { failed++; process.exitCode = 1; await explain(name, e); }
  finally { daemon?.kill('SIGKILL'); }
}

// ---- talking to it: the socket, the command, the phone's pages
const quiet = p => { p.catch(() => {}); return p; };   // a request that is still open when its group fails isn't a second failure
const say = (bytes, {drip = 0, wait = 30000} = {}) => quiet(new Promise((res, rej) => {
  const s = net.connect(socket()), c = []; let wrong;
  const t = setTimeout(() => { s.destroy(); wrong = Error(`no answer on the socket within ${wait / 1000} s to ${String(bytes).slice(0, 120)}; the phone has rung ${rings.length} times`); rej(wrong); }, wait);
  s.on('data', d => c.push(d)); s.on('error', e => { if (!c.length && !['EPIPE', 'ECONNRESET'].includes(e.code)) wrong = e; });
  s.on('close', () => { clearTimeout(t); wrong ? rej(wrong) : res(Buffer.concat(c)); });
  if (!drip) s.write(bytes); else (async () => { for (const b of Buffer.from(bytes)) { if (s.destroyed) return; s.write(Buffer.from([b])); await sleep(drip); } })();
}));
const ask = (o, {secret = false} = {}) => quiet((async () => {
  const raw = await say(J(o) + '\n'); if (!secret) clean('the socket reply', raw); did('ask ' + J(o).slice(0, 140), String(raw).slice(0, 140).trim() || '(closed without a word)');
  const r = JSON.parse(raw); if (r.body) { const b = Buffer.from(r.body, 'base64'); clean('the decoded reply', b); r.text = b.toString(); } return r;
})());
const open = o => { const s = net.connect(socket()); s.on('error', () => {}); s.write(J(o) + '\n'); return s; };
const run = (input, command, {secret = false} = {}) => {
  const child = spawn(command[0], command.slice(1)), o = [], e = [], name = command.slice(command.indexOf(at + '/settings.json') + 1).join(' ').slice(0, 120);
  child.stdin.on('error', () => {}); child.stdin.end(input); child.stdout.on('data', d => o.push(d)); child.stderr.on('data', d => e.push(d));
  const done = quiet(new Promise((res, rej) => {
    const t = setTimeout(() => { child.kill('SIGKILL'); rej(Error(`the command took longer than 30 s: ${name}`)); }, 30000);
    child.on('close', (code, signal) => {
      clearTimeout(t); const out = Buffer.concat(o), err = Buffer.concat(e); did('command ' + name, `${code ?? signal}, printed ${J(out.toString().slice(0, 80))} and ${J(err.toString().slice(0, 120))}`);
      try { if (!secret) clean('client output', out); clean('client errors', err); res({code, signal, out: out.toString(), err: err.toString()}); } catch (x) { rej(x); }
    });
  }));
  done.child = child; return done;
};
const clientWith = (input, ...args) => run(input, fenced(trial, at + '/settings.json', ...args)), client = (...args) => clientWith('', ...args);
const post = async (p, body, o = origin) => { const r = await fetch(origin + p, {method: 'POST', headers: {origin: o}, body: typeof body === 'string' || Buffer.isBuffer(body) ? body : J(body), signal: AbortSignal.timeout(20000)}); const t = await r.text(); let a; try { a = JSON.parse(t); } catch { a = t; } did('POST ' + p.slice(0, 28), `${r.status} ${J(a)}`); return [r.status, a]; };
const ring = async n => { for (let i = 0; i < 80 && rings.length < n; i++) await sleep(50); assert.equal(rings.length, n, `the phone should have rung ${n} times by now; it rang ${rings.length} times${bell.calls.at(-1)?.wrong ? ', and the last call was wrong: ' + bell.calls.at(-1).wrong : ''}`); return rings.at(-1).link.split('/').pop(); };
const look = async id => { const r = await fetch(origin + '/api/request/' + id); const t = await r.text(); clean('the approval page data', t); return JSON.parse(t); };
const use = (more = {}) => ({action: 'use', title: 'Demo', url: local + '/login', method: 'POST', headers: '[["Content-Type","application/json"]]', body: '{"username":"{{username}}","password":"{{password}}"}', ...more});
const giving = (more = {}) => ({action: 'give', title: 'Demo', fields: 'password', purpose: 'test', ...more}), test = {action: 'test'};
const sent = () => got.length, status = async () => (await ask({action: 'status'})).status;
const approve = async (o, pickWindow = false, how = {}) => { const p = ask(o, how), i = await ring(++n), g = await look(i); await post('/api/decide/' + i, me.sign(pickWindow ? g.window : g.once)); return p; };
const deny = async p => { await post('/api/decide/' + await ring(++n), {decision: 'deny'}); assert.equal((await p).status, 'denied'); };
const given = async (args, answer) => { const run = client('give', ...args), i = await ring(++n), g = await look(i); await post('/api/decide/' + i, answer ? answer(g) : me.sign(g.once)); const done = await run; if (process.env.SHOW) console.error(args.join(' ').slice(0, 90), done); return [done, g]; };
const until = async (what, test, ms = 5000) => { for (const end = Date.now() + ms; !test();) { if (Date.now() > end) throw Error(`${what} did not happen within ${ms / 1000} s`); await sleep(20); } };

/** Opens phone setup and answers its code, which only root's terminal shows. `register` is what the page then does with it. */
const setup = async (more = {}) => { const r = await ask({action: 'enroll', ...more}); assert.equal(r.status, 'open', J(r)); assert.equal(r.address, origin + '/enroll'); assert.match(r.setup, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/); return r.setup; };
const register = async (code, p, ...how) => { const {challenge} = await (await fetch(`${origin}/api/enroll/${code}`)).json(); return post('/api/enroll/' + code, p.enroll(challenge, ...how)); };

// ============ what a request may do, and who sees what ============

await group('160 consecutive connections served by one approval listener', {paired: false, phones: []}, async () => {
  // Always use a fresh TCP connection. A lifetime listener quota used to stall at 64.
  for (let i = 1; i <= 160; i++) {
    const response = await new Promise((resolve, reject) => {
      http.get(origin + '/app.css', {agent: false, family: 4, signal: AbortSignal.timeout(3000)}, resolve)
        .on('error', e => reject(new Error(`CSS request ${i}: ${e.message}`)));
    });
    assert.equal(response.statusCode, 200);
    assert.match(response.headers['content-type'], /^text\/css/);
    assert((await readAll(response)).length > 0);
  }
});

await group('pairing is sealed, and only root can pair or open phone setup', {paired: false, phones: []}, async () => {
  assert.equal((await ask({action: 'status'})).status, 'unpaired');
  assert.equal((await ask({action: 'list'})).status, 'unpaired');
  assert.equal((await ask({action: 'pair', token})).status, 'needs_root');
  assert.equal((await ask({action: 'pair', token, id: account})).status, 'needs_root');
  let r = await clientWith(token + '\n', 'pair'); assert.notEqual(r.code, 0, 'the command paired without root');
  assert(!read('state/account.sealed')); assert.equal(read('op.pid'), null, 'the vault was asked for someone who is not root');
  await restart({root_uid: uid});
  r = await clientWith(token + '\n', 'pair'); assert.equal(r.code, 0, r.err);
  await restart({root_uid: 0});
  assert.equal((await ask({action: 'status'})).status, 'no_passkey');
  assert(!fs.readFileSync(at + '/state/account.sealed').includes(token));
  assert.equal((await ask({action: 'enroll'})).status, 'needs_root');
  assert.equal((await ask({action: 'pair', token})).status, 'needs_root');
  r = await client('enroll'); assert.equal(r.code, 1); assert(r.err.includes('needs_root'), r.err);
  assert.equal((await ask(use())).status, 'no_passkey');
  assert.equal(rings.length, 0);
});

await group('phone setup needs Face ID, works once, and refuses a passkey kept in 1Password', {phones: [], root_uid: uid}, async () => {
  const me = phone(), other = phone(), code = await setup(), {challenge} = await (await fetch(origin + '/api/enroll/' + code)).json();
  assert.equal(rings.length, 0, 'the setup code left the terminal it was asked in');
  for (const wrong of ['0000-0000', code.toLowerCase(), code.replace('-', ''), '']) assert.equal((await post('/api/enroll/' + wrong, me.enroll(challenge)))[0], 404, wrong);
  assert.deepEqual(await post('/api/enroll/' + code, phone('bada5566a7aa401fbd9645619a55120d').enroll(challenge)), [409, {error: 'manager'}]);
  assert.equal((await post('/api/enroll/' + code, me.enroll(challenge, 0x41)))[0], 403); assert.equal(await status(), 'no_passkey');
  assert.equal((await post('/api/enroll/' + code, me.enroll(challenge)))[0], 200);
  assert.equal((await post('/api/enroll/' + code, other.enroll(challenge)))[0], 404);
  assert.equal(await status(), 'ready'); await ring(++n);
  assert.deepEqual(rings.at(-1), {v: 1, event: 'phone', title: 'A phone was added on Mac mini', message: 'It can approve from now on. If you didn\'t add it, run this on Mac mini: sudo vault-approval enroll --replace', link: origin + '/'});
});

await group('three phones is the most, a new code ends the one before it, and --replace leaves only the new phone', {phones: [], root_uid: uid}, async () => {
  const third = phone(), fourth = phone(), kept = () => JSON.parse(read('state/passkeys.json')).map(k => k.id), used = code => ask({action: 'enroll', code});
  const old = await setup(), waiting = used(old), code = await setup(); assert.equal((await waiting).status, 'expired'); assert.equal((await fetch(`${origin}/api/enroll/${old}`)).status, 404);
  const told = used(code); assert.equal((await register(code, me))[0], 200); assert.deepEqual(await told, {status: 'enrolled', phones: '1'}); await ring(++n);
  for (const how of [true, false]) assert.equal((await (how ? approve(giving(), true, {secret: true}) : ask(giving(), {secret: true}))).status, 'given');   // 15 minutes, for the second one too
  assert.equal(fs.statSync(at + '/state/passkeys.json').mode & 0o777, 0o600);
  for (const p of [other, other, third]) { assert.equal((await register(await setup(), p))[0], 200); await ring(++n); }   // the same phone again takes its own place
  assert.deepEqual(kept(), [me, other, third].map(p => p.id)); assert.equal((await ask({action: 'enroll'})).status, 'too_many_phones');
  assert.equal((await register(await setup({replace: 'yes'}), fourth))[0], 200); await ring(++n); assert.deepEqual(kept(), [fourth.id]);
  await deny(ask(giving()));   // the 15 minutes that a phone allowed ended with it
  // Someone who gives up closes it. A damaged file stops a new phone, but not one that replaces it.
  const left = await setup(), s = open({action: 'enroll', code: left}); await sleep(100); s.destroy(); await sleep(600); assert.equal((await fetch(`${origin}/api/enroll/${left}`)).status, 404);
  write('state/passkeys.json', '[{}]'); assert.equal((await ask({action: 'enroll'})).status, 'unavailable'); assert.equal(await status(), 'unavailable');
  assert.equal((await register(await setup({replace: 'yes'}), me))[0], 200); await ring(++n); assert.deepEqual(kept(), [me.id]); assert.equal(await status(), 'ready');
});

await group('the site received the exact password; the agent got the reply and session with every echo hidden', {}, async () => {
  // The main one: the site gets the password, the agent never does.
  const running = client('use', '--title', 'Demo', '--url', local + '/login', '-i', '-H', 'X-Both: Basic {{basic}}', '-d', '{"username":"{{username}}","password":"{{password}}","code":"{{otp}}"}');
  const id = await ring(++n), page = await look(id);
  assert.equal(got.length, 0); assert(!reads().includes('reveal'));
  assert.equal(page.site, local); assert.deepEqual(page.fills, ['basic', 'otp', 'password', 'username']);
  assert.deepEqual(await post('/api/decide/' + id, me.sign(page.once)), [200, {status: 'approved'}]);
  const r = await running; assert.equal(r.code, 0, r.err);
  assert.deepEqual(JSON.parse(got[0].body), {username: 'someone', password, code: '123456'});
  assert.equal(got[0].headers['x-both'], 'Basic ' + Buffer.from('someone:' + password).toString('base64'));
  assert(r.out.startsWith('welcome') && r.out.trim().endsWith('end') && r.out.includes('[hidden by vault-approval]'));
  assert(r.err.includes('set-cookie: session=abc123'));
});

// The one group that keeps the real eight seconds between prompts.
await group('nine kinds of forged or replayed approval were refused; the real one worked once', {gap_ms: 8000}, async () => {
  const began = Date.now(); let running = ask(use()), id = await ring(++n), page = await look(id), r; const firstAnswer = me.sign(page.once), rang = Date.now();
  await post('/api/decide/' + id, firstAnswer); assert.equal((await running).status, 'sent'); assert.equal(got.length, 1);
  const second = use({url: local + '/second', headers: '[]', body: 'user={{username}}&pass={{password}}'});
  running = ask(second);
  await sleep(50); r = await running; assert.equal(r.status, 'rate_limited');
  // Too soon is too soon until the eighth second, and asking too soon doesn't start the wait again. The vault is read before that is looked at, which on a busy Mac can last beyond it. Then it rings.
  await sleep(rang + 6500 - Date.now()); running = ask(second);
  if (await Promise.race([running, quiet(until('the second ring', () => rings.length > n, 30000))])) { assert.equal((await running).status, 'rate_limited'); await sleep(rang + 8200 - Date.now()); running = ask(second); }
  else assert(Date.now() >= began + 8000, 'it rang again too soon');
  id = await ring(++n); page = await look(id);
  for (const [why, body, from] of [['no signature', {decision: 'allow'}], ['another phone', other.sign(page.once)], ['another phone using my key id', {...other.sign(page.once), id: me.id}], ['no Face ID', me.sign(page.once, {flags: 1})],
    ['a page on another site', me.sign(page.once, {from: 'https://evil.example'})], ['another site key', me.sign(page.once, {rp: 'evil.example'})], ['the previous approval', firstAnswer], ['a made-up challenge', me.sign(b64u(crypto.randomBytes(32)))], ['a request from another site', me.sign(page.once), 'https://evil.example'], ['"deny" from another site', {decision: 'deny'}, 'https://evil.example']]) {
    const [status] = await post('/api/decide/' + id, body, from); assert(status === 403 || status === 400, why + ' was accepted');
  }
  assert.equal(got.length, 1); assert.equal((await ask({action: 'test'})).status, 'busy');
  assert.equal((await post('/api/decide/' + id, me.sign(page.once)))[0], 200); r = await running; assert.equal(r.status, 'sent');
  assert.equal(new URLSearchParams(got[1].body).get('pass'), password);
  assert.equal((await post('/api/decide/' + id, me.sign(page.once)))[0], 404);
});

await group('wrong sites, lookalikes and the old "read" command are refused without ringing the phone', {}, async () => {
  for (const [o, want] of [[{url: `http://127.0.0.1:${evilPort}/login`}, 'wrong_site'], [{url: `http://localhost:${webPort}/login`}, 'wrong_site'], [{url: `https://127.0.0.1:${webPort}/login`}, 'wrong_site'], [{title: 'No Site'}, 'no_saved_website'], [{title: 'demo'}, 'unknown'],
    [{body: '{"p":"{{pasword}}"}'}, 'invalid'], [{body: 'nothing secret'}, 'invalid'], [{url: local + '/?p={{password}}'}, 'invalid'], [{url: `http://a@127.0.0.1:${webPort}/`}, 'invalid'], [{headers: '[["Host","evil.example"]]'}, 'invalid'], [{headers: '[["X-A","b\\r\\nHost: evil"]]'}, 'invalid'], [{vault: 'Private'}, 'invalid']])
    assert.equal((await ask(use(o))).status, want, J(o));
  assert.equal((await ask({action: 'read', title: 'Demo'})).status, 'invalid');
  assert.equal(rings.length, 0); assert.equal(sent(), 0); assert.equal(stolen.length, 0);
});

await group('a redirect to another site is not followed', {}, async () => {
  const r = await approve(use({url: local + '/away'})); assert.equal(r.code, 302); assert.equal(got.length, 1); assert.equal(stolen.length, 0);
});

await group('"15 minutes" covers one login on one site, ends on revoke, and prompts are limited', {}, async () => {
  for (let i = 0; i < 3; i++) assert.equal((await approve(test)).status, 'approved');
  await approve({action: 'use', title: 'Weather Key', url: local + '/v1/items', method: 'GET', headers: '[["x-api-key","{{credential}}"]]'}, true);
  assert.equal(got.at(-1).headers['x-api-key'], apiKey); assert.equal(got.at(-1).method, 'GET');
  const again = {action: 'use', title: 'Weather Key', url: local + '/v1/report', method: 'GET', headers: '[["x-api-key","{{credential}}"]]'};
  assert.equal((await ask(again)).status, 'sent'); assert.equal((await ask(again)).status, 'sent'); assert.equal(rings.length, n);
  assert.equal((await ask({action: 'revoke'})).status, 'revoked');
  assert.equal((await approve(again)).status, 'sent'); assert.equal((await approve({action: 'test'})).status, 'approved');
  // Six prompts in five minutes is the most; the next is refused rather than sent.
  await sleep(50); assert.equal((await ask(again)).status, 'rate_limited'); assert.equal(rings.length, 6);
});

await group('deny sends nothing, and a request dies with the program that made it', {}, async () => {
  const before = sent(); let p = ask(use()), id = await ring(++n); await post('/api/decide/' + id, {decision: 'deny'}); assert.equal((await p).status, 'denied'); assert.equal(sent(), before);
  const s = net.connect(at + '/state/run/request.sock'); s.write(J(use()) + '\n'); id = await ring(++n); const page = await look(id); s.destroy(); await sleep(500);
  assert.equal((await post('/api/decide/' + id, me.sign(page.once)))[0], 404); assert.equal(sent(), before);
});

await group('the pinned certificate is accepted; a different or unknown one gets nothing', {}, async () => {
  const r = await approve(use({url: `https://127.0.0.1:${tlsPort}/login`})); assert.equal(r.status, 'sent'); const before = sent(); assert.equal(before, 1);
  assert.equal((await approve(use({url: `https://127.0.0.1:${badPinPort}/login`}))).status, 'certificate_not_trusted');
  assert.equal((await approve(use({url: `https://127.0.0.1:${noPinPort}/login`}))).status, 'certificate_not_trusted'); assert.equal(sent(), before);
});

await group('an unanswered request expires', {lifetime_ms: 2000}, async () => {
  const p = ask(use()), id = await ring(++n), page = await look(id), from = Date.now();
  assert.equal((await p).status, 'expired'); assert(Date.now() - from < 4000, 'it took too long to expire');
  assert.equal((await post('/api/decide/' + id, me.sign(page.once)))[0], 404); assert.equal(sent(), 0);
  // Too late is too late even when Face ID was in time and the vault was slow.
  write('slow', '3'); assert.equal((await approve(use())).status, 'expired'); assert.equal(sent(), 0);
  const r = await client('test'); n++; assert.equal(r.code, 1); assert(r.err.includes('expired'), r.err);
});

await group('saving a new login still works', {}, async () => {
  const p = clientWith('agent-made', 'create', '--title', 'New One', '--website', 'https://example.org', '--username', 'demo');
  const id = await ring(++n), page = await look(id); assert(!J(page).includes('agent-made')); await post('/api/decide/' + id, me.sign(page.once)); const r = await p; assert.equal(r.code, 0, r.err);
  const made = JSON.parse(read('items.json')).at(-1); assert.equal(made.title, 'New One'); assert.deepEqual(made.urls.map(u => u.href), ['https://example.org']);
  assert.deepEqual(made.fields.map(f => [f.id, f.type, f.value]), [['username', 'STRING', 'demo'], ['password', 'CONCEALED', 'agent-made']]);
  // The same name again, in any case, is refused after approval.
  assert.equal((await approve({action: 'create', title: 'NEW ONE', website: 'https://example.org', username: 'demo', password: 'agent-made'})).status, 'duplicate');
});

await group('list: titles, types and sites only, without opening an item or ringing the phone', {}, async () => {
  // Names without approval, and nothing else.
  write('items.json', J([...items, item('New One', [], ['https://example.org']), item('Twin', pw, []), item('Twin', pw, []), item('Passport scan', [], [], 'DOCUMENT'), item('Fake\nline', pw, []),
    item('Reset', pw, ['https://example.org/reset?token=' + apiKey])]));
  let r = await ask({action: 'list'});
  assert.equal(r.status, 'listed'); assert.equal(r.hidden, 2); assert(r.items.every(i => Object.keys(i).sort().join() === 'sites,title,type')); assert(!J(r).includes('someone'));
  assert.deepEqual(r.items.find(i => i.title === 'Reset').sites, ['https://example.org']);
  assert.equal((await ask({action: 'list', title: 'Demo'})).status, 'invalid');
  r = await client('list'); assert.equal(r.code, 0); assert(r.out.includes('"Weather Key"  api credential\n') && r.out.split('DUPLICATE').length === 3 && !r.out.includes('Passport') && r.err.includes('can\'t be used here: 2'), r.out + r.err);
  r = await client('list', 'weather'); assert.equal(r.out, '"Weather Key"  api credential\n');
  r = await client('list', '127.0.0.1', 'DEMO'); assert(r.out.startsWith('"Demo"  login  http://127.0.0.1:') && r.out.trim().split('\n').length === 1, r.out);
  r = await client('list', 'zebra'); assert.equal(r.code, 1); assert(r.err.includes('Nothing matches'));
  assert.equal(rings.length, 0); assert.equal(reads(), '');
});

const odd = (title, ...fields) => item(title, [...fields, pw[1]], []), hiddenName = {type: 'CONCEALED', value: apiKey};
await group('username: shown without ringing the phone or revealing the item; concealed and lookalike fields are refused', {}, async () => {
  // The one value that needs no approval, and no way to get another through it.
  write('items.json', J([...items, item('Twin', pw, []), item('Twin', pw, []), odd('No Name'), odd('Blank', {id: 'username', type: 'STRING', value: ''}),
    odd('Concealed', {id: 'username', label: 'username', ...hiddenName}), odd('Labelled', {id: 'x1', label: 'username', ...hiddenName}), odd('Plain Label', {id: 'x1', label: 'username', type: 'STRING', value: 'not this'}), odd('Two Lines', {id: 'username', type: 'STRING', value: 'a\nb'})]));
  assert.deepEqual(await ask({action: 'username', title: 'Demo'}), {status: 'username', username: 'someone'});
  let r = await client('username', '--title', 'Demo'); assert.equal(r.code, 0); assert.equal(r.out, 'someone\n');
  r = await client('give', '--title', 'Demo', '--for', 'test', '--field', 'username', '--', 'cat'); assert.equal(r.code, 0); assert.equal(r.out, 'someone'); assert(!r.err.includes('Face ID'));
  for (const [title, want] of [['No Name', 'missing_field'], ['Blank', 'missing_field'], ['Concealed', 'missing_field'], ['Labelled', 'missing_field'], ['Plain Label', 'missing_field'], ['Two Lines', 'missing_field'], ['Weather Key', 'missing_field'], ['Twin', 'unknown'], ['demo', 'unknown'], ['', 'invalid'], ['Demo\nx', 'invalid']])
    assert.deepEqual(await ask({action: 'username', title}), {status: want}, title);
  for (const more of [{field: 'password'}, {fields: 'password'}, {username: 'password'}]) assert.deepEqual(await ask({action: 'username', title: 'Demo', ...more}), {status: 'invalid'});
  assert.equal(rings.length, 0); assert(!reads().includes('reveal'));
});

// "give": the owner decides whether it is released; the tool decides how it travels.
const landed = base + '/landed', receiver = base + '/receiver.mjs', arrived = () => JSON.parse(fs.readFileSync(landed)), none = () => assert(!fs.existsSync(landed), 'the command ran');
fs.writeFileSync(receiver, `import fs from 'node:fs'; let v=process.env.DEMO_PASS; if(!v){const c=[];for await(const d of process.stdin)c.push(d);v=Buffer.concat(c).toString()}
fs.writeFileSync(${J(landed)}, JSON.stringify({v, user: process.env.DEMO_USER}));
const b=Buffer.from(v), say=s=>new Promise(r=>process.stdout.write(s,r)), wait=ms=>new Promise(r=>setTimeout(r,ms));
await say('start '); for(const part of [v.slice(0,4),v.slice(4,9),v.slice(9)]){await say(part);await wait(40)} await say('\\n'+[JSON.stringify(v),encodeURIComponent(v),b.toString('base64'),b.toString('hex')].join('\\n')+'\\nfinish'); process.stderr.write('err '+v); process.exit(7);`);
await group('give: the command gets the exact value, anything it prints is hidden, and on deny it never runs', {}, async () => {
  let r = await client('give', '--title', 'Demo', '--for', 'test'); assert.equal(r.code, 2);
  r = await client('give', '--title', 'Demo', '--for', 'test', '--field', 'nope', '--', 'cat'); assert.equal(r.code, 1); assert(r.err.includes('missing_field') && r.err.includes('otp'), r.err);
  r = await client('give', '--title', 'Nothing', '--for', 'test', '--', 'cat'); assert(r.err.includes('unknown')); assert.equal(rings.length, 0);
  let page; [r, page] = await given(['--title', 'Demo', '--for', 'sign in to the demo', '--', 'node', receiver]);
  assert.equal(r.code, 7); assert.equal(arrived().v, password); assert(page.purpose.startsWith('sign in to the demo (node ')); assert.deepEqual(page.fields, ['password']);
  assert(r.out.startsWith('start [hidden]') && r.out.endsWith('finish') && r.err.includes('err [hidden]'), r.out + r.err); fs.rmSync(landed);
  [r] = await given(['--title', 'Demo', '--for', 'test', '--env', 'DEMO_USER=username', '--env', 'DEMO_PASS=password', '--', 'node', receiver], g => me.sign(g.window));
  assert.deepEqual(arrived(), {v: password, user: 'someone'}); fs.rmSync(landed);
  r = await client('give', '--title', 'Demo', '--for', 'again', '--env', 'DEMO_USER=username', '--env', 'DEMO_PASS=password', '--', 'node', receiver); assert.equal(r.code, 7); assert.equal(rings.length, n); fs.rmSync(landed);
  [r] = await given(['--title', 'Demo', '--for', 'another field', '--field', 'otp', '--', 'node', receiver], () => ({decision: 'deny'}));
  assert.equal(r.code, 1); none();
});

await group('give: a concealed field labelled "username" still needs Face ID', {}, async () => {
  write('items.json', J([...items, odd('Labelled', {id: 'x1', label: 'username', ...hiddenName})]));
  const [r] = await given(['--title', 'Labelled', '--for', 'test', '--field', 'username', '--', 'node', receiver], () => ({decision: 'deny'}));
  assert.equal(r.code, 1); none();
});

await group('give: named fields on any kind of item work, and a window covers only the fields it was given for', {}, async () => {
  const [r] = await given(['--title', 'Door', '--for', 'open up', '--field', 'alarm pin', '--', 'node', receiver]); assert.equal(arrived().v, pin2); fs.rmSync(landed);
  assert.equal((await approve(giving(), true, {secret: true})).status, 'given'); assert.equal((await ask(giving(), {secret: true})).status, 'given'); assert.equal(rings.length, n);
  await deny(ask(giving({fields: 'password\notp'}))); assert.equal(r.code, 7);
});

// ============ new: the clipboard. It starts here, and the last groups see it cleared ============

const board = `$.NSPasteboard.pasteboardWithName("org.local.vault-approval.test.${process.pid}")`;
const peek = x => execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import("AppKit");const p=${board};${x}`]).toString().trim();
let copied = 0;
await group('the clipboard gets the exact value, marked as concealed', {}, async () => {
  const [r] = await given(['--title', 'Demo', '--for', 'test', '--clipboard']); copied = Date.now();
  assert.equal(r.code, 0, r.err); assert.equal(r.out, ''); assert(r.err.includes('60 seconds'), r.err);
  assert.equal(peek('ObjC.unwrap(p.stringForType("public.utf8-plain-text"))'), password);
  assert(peek('ObjC.deepUnwrap(p.types).join()').includes('org.nspasteboard.ConcealedType'), 'it isn\'t marked as concealed');
});

// ============ new: lookups while waiting, hanging up, the phone page ============

await group('lookups are answered while a request waits for the phone, and a second approval is still busy', {}, async () => {
  const waiting = ask(use()), id = await ring(++n), page = await look(id), from = Date.now();
  assert.equal(await status(), 'ready');
  assert.equal((await ask({action: 'list'})).status, 'listed');
  assert.deepEqual(await ask({action: 'username', title: 'Demo'}), {status: 'username', username: 'someone'});
  assert.equal((await ask({action: 'revoke'})).status, 'revoked');
  let r = await client('status'); assert.equal(r.code, 0); assert.equal(r.out, 'ready\n');
  const took = Date.now() - from;
  for (const o of [test, use(), giving(), test, test, test, test]) assert.equal((await ask(o)).status, 'busy', J(o));
  r = await client('test'); assert.equal(r.code, 1); assert(r.err.includes('busy'), r.err); assert.equal(rings.length, 1);
  assert.equal((await post('/api/decide/' + id, me.sign(page.once)))[0], 200); assert.equal((await waiting).status, 'sent');
  // Eight at the same moment: one rings the phone, the others are told at once.
  const eight = Array.from({length: 8}, () => ask(test)), next = await ring(++n);
  await until('seven answers of "busy"', () => trail.filter(t => t.endsWith('{"status":"busy"}')).length === 7 + 7);
  await post('/api/decide/' + next, {decision: 'deny'});
  assert.deepEqual((await Promise.all(eight)).map(r => r.status).sort(), [...Array(7).fill('busy'), 'denied']);
  // Being told "busy" doesn't use up the six prompts.
  for (let i = 0; i < 4; i++) assert.equal((await approve(test)).status, 'approved');
  assert.equal((await ask(test)).status, 'rate_limited');
  return `five lookups took ${took} ms`;
});

await group('a caller that hangs up while waiting, or while the vault is being read, gets nothing released', {}, async () => {
  const command = client('give', '--title', 'Demo', '--for', 'test', '--', 'node', receiver);
  let id = await ring(++n), page = await look(id); command.child.kill('SIGINT'); await command; await sleep(500);
  assert.equal((await post('/api/decide/' + id, me.sign(page.once)))[0], 404);
  none(); assert(!reads().includes('reveal'), 'the vault was opened for a program that had gone'); assert.match(log, /give \S+ cancelled \| Demo/);
  // Face ID says yes for 15 minutes, and the program goes while op is still reading.
  const leave = async s => { await until('reading the vault', () => reads().includes('reveal')); s.destroy(); await sleep(2200); };
  for (const o of [use(), giving()]) {
    write('reads', ''); write('slow', '1.5'); const s = open(o); id = await ring(++n); page = await look(id);
    assert.equal((await post('/api/decide/' + id, me.sign(page.window)))[0], 200); await leave(s);
    assert.equal(sent(), 0, 'it was sent for a program that had gone'); assert(!/released|sent \d/.test(log), 'the log says something was released');
    fs.rmSync(at + '/slow'); await deny(ask(o));   // it rang again, so those 15 minutes never started
  }
  // The same within 15 minutes that did start.
  assert.equal((await approve(use(), true)).status, 'sent');
  write('reads', ''); write('slow', '1.5'); await leave(open(use())); assert.equal(sent(), 1); assert.equal(rings.length, n);
});

await group('what is released is still what was approved, however the vault changed meanwhile', {}, async () => {
  // Face ID says yes, but by then the login called Demo is a different one, or the site was taken off it.
  const changed = async (o, edit) => { write('items.json', J(items)); const p = ask(o), id = await ring(++n), page = await look(id); write('items.json', J(items.map(i => i.title === 'Demo' ? edit(i) : i))); await post('/api/decide/' + id, me.sign(page.once)); return (await p).status; };
  const another = i => ({...i, id: 'z'.repeat(26)});
  assert.equal(await changed(use(), i => ({...i, urls: [{href: 'https://other.example'}]})), 'wrong_site'); assert.equal(await changed(use(), another), 'vault_error'); assert.equal(await changed(giving(), another), 'vault_error');
  assert.equal(sent(), 0); write('items.json', J(items));
  // A new login isn't saved for a program that left while the vault was being read, nor after the three minutes.
  const make = {action: 'create', title: 'Too Late', website: 'https://example.org', username: 'demo', password: 'agent-made'}, saved = () => JSON.parse(read('items.json')).some(i => i.title === 'Too Late');
  write('slow-list', '1.5'); let s = open(make), id = await ring(++n), page = await look(id); await post('/api/decide/' + id, me.sign(page.once)); await sleep(500); s.destroy();
  await until('noticing that the program left', () => /create \S+ cancelled \| Too Late/.test(log)); await sleep(500); assert(!saved(), 'it was saved for a program that had gone');
  write('slow-list', '2.5'); await restart({lifetime_ms: 2000}); assert.equal((await approve(make)).status, 'expired'); await sleep(500); assert(!saved(), 'it was saved too late');
});

await group('"revoke" also stops what is under way', {}, async () => {
  // The first is stopped while the vault is being read, the second while the site has the request and hasn't answered.
  write('slow', '1');
  for (const o of [use(), giving()]) {
    assert.match((await approve(o, true, {secret: true})).status, /sent|given/); const before = sent(); write('reads', ''); const p = ask(o, {secret: true});
    await until('reading the vault', () => reads().includes('reveal')); assert.equal((await ask({action: 'revoke'})).status, 'revoked');
    assert.equal((await p).status, 'cancelled', o.action); assert.equal(sent(), before, 'it was sent after "revoked"'); assert.match(log, RegExp(o.action + ' window cancelled \\| Demo'));
  }
  fs.rmSync(at + '/slow'); assert.equal((await approve(use(), true)).status, 'sent'); const before = sent(), p = ask(use({url: local + '/silent'})); await until('the site getting it', () => sent() > before);
  const from = Date.now(); assert.equal((await ask({action: 'revoke'})).status, 'revoked'); assert.equal((await p).status, 'delivery_failed'); assert(Date.now() - from < 4000, 'it went on after "revoked"');
  assert.equal(rings.length, n);
});

await group('programs that give up don\'t keep the others waiting', {}, async () => {
  const quick = async (what, o, want, most) => { const from = Date.now(), {status} = await ask(o), took = Date.now() - from; assert.equal(status, want, what); assert(took < most, `${what} took ${took} ms`); return took; };
  // Each asks a site that never answers, and leaves as soon as the site has the request. There are more of them than places in the service.
  assert.equal((await approve(use(), true)).status, 'sent');
  for (let i = 1; i <= 20; i++) { const before = sent(), s = open(use({url: local + '/silent'})); await until(`number ${i} reaching the site`, () => sent() > before); s.destroy(); }
  const took = await quick('status', {action: 'status'}, 'ready', 2500); await quick('revoke', {action: 'revoke'}, 'revoked', 1000);
  // The log says that the site may have it.
  await until('twenty lines in the log', () => log.split('use window delivery_failed | Demo').length === 21);
  // The same with an approval of its own. The phone is free again soon.
  const before = sent(), s = open(use({url: local + '/silent'})), id = await ring(++n), page = await look(id); await post('/api/decide/' + id, me.sign(page.once)); await until('the site getting it', () => sent() > before); s.destroy();
  await sleep(2500); assert.equal((await approve(test)).status, 'approved'); assert.match(log, /use [A-F0-9]{6} delivery_failed \| Demo/);
  // Ten that ask for the vault and leave. It isn't read for them.
  write('reads', ''); write('slow-list', '1'); const many = Array.from({length: 10}, () => open({action: 'username', title: 'Demo'})); await sleep(300); for (const s of many) s.destroy();
  await quick('a list behind them', {action: 'list'}, 'listed', 3500); assert.equal(reads(), '', 'an item was opened for a program that had gone');
  return `status took ${took} ms`;
});

await group('a covered request that fails is in the log, and the reply is never one that can\'t be unpacked', {}, async () => {
  assert.equal((await approve(use(), true)).status, 'sent'); assert.equal((await ask(use({url: local + '/hangup'}))).status, 'delivery_failed'); assert.equal(got.at(-1).url, '/hangup');
  assert(log.includes(`use window delivery_failed | Demo | POST ${local}/hangup`), 'the login went out and the log doesn\'t say so');
  // Browsers send this header, and agents copy it. What macOS's libcurl can't unpack can't be searched for secrets.
  const p = ask(use({url: local + '/packed', title: 'Demo', headers: '[["Accept-Encoding","gzip, deflate, br"],["X-A","b"]]'})); assert.equal((await p).status, 'sent'); assert.doesNotMatch(got.at(-1).headers['accept-encoding'], /br/); assert.equal(got.at(-1).headers['x-a'], 'b');
});

const words = n => Array.from({length: n}, (_, i) => 'part ' + i).join(' '), squash = s => s.replace(/\s+/g, '');
// An invisible character may be written out, as in [U+200D], so that the owner can see it's there.
const seen = s => s.replace(/\[U\+([0-9A-F]{4,6})\]/g, (_, code) => String.fromCodePoint(parseInt(code, 16)));
// Whether `text` has the length of `missing` in it, counted in any sensible way and written with or without a comma.
const tells = (text, missing) => {
  const counts = [missing.length, [...missing].length, Buffer.byteLength(missing), [...new Intl.Segmenter().segment(missing)].length].map(String);
  return (text.replace(/(\d)[,.\u202f\u00a0 ](?=\d{3}\b)/g, '$1').match(/\d+/g) ?? []).some(d => counts.includes(d));
};
await group('the phone page says when something isn\'t shown, and how much', {}, async () => {
  const notes = [], headers = [['Content-Type', 'application/json'], ['X-One', 'first'], ['X-Two', 'second {{basic}}']];
  for (const [what, text] of [['a short body', words(20)], ['a long body', words(600)], ['the longest body', words(9000).slice(0, 65000)], ['accents', 'é'.repeat(3000)], ['emoji', '🔑'.repeat(1500)], ['joined emoji', '👩‍👩‍👧 '.repeat(500)]]) {
    const body = J({username: '{{username}}', password: '{{password}}', text}), p = ask(use({url: local + '/login?x=1', headers: J(headers), body})), id = await ring(++n);
    const {body: given, ...rest} = await look(id), shown = seen(given), page = await openPage(`${origin}/a/${id}`, me), front = page.text(), whole = squash(page.text(true));
    assert(shown.length > 0 && body.startsWith(shown), `${what}: the page data has a body that isn't the start of the request's`);
    assert(whole.includes(squash(given)), `${what}: the page doesn't show the body it was given`);
    const missing = body.slice(shown.length), below = front.slice(front.indexOf('POST /login?x=1'));
    if (missing) {
      assert(tells(J(rest), missing), `${what}: the page data doesn't say that ${missing.length} characters are missing: ${J(rest)}`);
      assert(tells(below, missing), `${what}: the page doesn't say near the buttons that ${missing.length} characters are missing. It shows:\n${front}`);
    } else assert(what !== 'a short body' || !/\b(cut|not shown|isn't shown|missing|more characters?)\b/i.test(front), `the page says something is missing from a short body:\n${front}`);
    // Everything it showed before is still there.
    for (const x of ['Demo', local, 'POST /login?x=1', 'password', 'isn\'t encrypted', 'Allow Mac mini on this site for 15 minutes']) assert(front.includes(x), `the page doesn't show ${J(x)} up front:\n${front}`);
    for (const [k, v] of headers) assert(whole.includes(squash(`${k}: ${v}`)), `the page doesn't show the header ${k}`);
    await page.tap('Deny'); assert.equal((await p).status, 'denied'); page.close();
    notes.push(`${what}: ${missing.length} of ${body.length} not shown`);
  }
  await restart();   // six prompts were used
  const p = ask(use({url: `https://127.0.0.1:${tlsPort}/login`})), page = await openPage(`${origin}/a/${await ring(++n)}`, me);
  assert(!page.text().includes('isn\'t encrypted'), 'it warns about a site that is encrypted'); await page.tap('Deny'); await p; page.close();
  return notes.join('; ');
});

await group('the phone page itself: setup, Face ID, 15 minutes and deny all work by tapping', {phones: [], root_uid: uid}, async () => {
  const visit = async (url, who = me) => openPage(url, who), next = async () => `${origin}/a/${await ring(++n)}`, shows = (page, ...all) => { for (const x of all) assert(page.text().includes(x), `the page doesn't show ${J(x)}:\n${page.text()}`); };
  const command = client('enroll'); let said = '', r; command.child.stderr.on('data', d => said += d); await until('the code', () => said.includes('Waiting for the phone')); assert.equal(rings.length, 0);
  const [, link, code] = /^ {4}(http\S+)\n {4}(\S+)$/m.exec(said); let page = await visit(link, phone('bada5566a7aa401fbd9645619a55120d'));
  page.type('AAAA-AAAA'); await page.tap('Continue'); await page.until('That code is wrong'); page.type(code); await page.tap('Continue'); await page.until('passkey'); await page.tap('Set up with Face ID'); await page.until('1Password'); page.close(); assert.equal(await status(), 'no_passkey');
  page = await visit(link); page.type(` ${code.toLowerCase().replace('-', ' ')} `); await page.tap('Continue'); await page.until('Set up approvals'); await page.tap('Set up with Face ID'); await page.until('You\'re set up'); assert.equal(await status(), 'ready');
  await page.tap('See what is waiting'); page.close(); assert.equal(page.went, origin + '/'); r = await command; assert.equal(r.code, 0); assert.equal(r.out, 'enrolled\n'); assert(r.err.includes('The phone that typed the code can approve now, and no other.'), r.err); await ring(++n);
  for (let i = 0; i < 2; i++) { page = await visit(origin + '/'); shows(page, 'Nothing is waiting', 'A phone was added that can approve. If you don\'t know it, run this on Mac mini: sudo vault-approval enroll --replace'); page.close(); await restart(); }   // a restart doesn't hide it
  page = await visit(link); page.type(code); await page.enter(); await page.until('or a phone has used it. If that wasn\'t yours, run on the host: sudo vault-approval enroll --replace'); page.close();
  page = await openPage(`${link}#${await setup()}`, phone(), 'Mozilla/5.0 (Linux; Android 16)'); await page.until('Google Password Manager'); assert.deepEqual(page.buttons(), ['Set up with your screen lock']); page.close();

  let p = client('test'); page = await visit(await next()); assert.deepEqual(page.buttons(), ['Approve test from Mac mini with Face ID', 'Deny']);
  await page.tap('with Face ID'); await page.until('Approving works.'); page.close(); r = await p; assert.equal(r.out, 'approved\n'); assert.equal(r.code, 0);

  p = client('give', '--title', 'Demo', '--for', 'the reason', '--', 'cat'); page = await visit(await next()); shows(page, 'Demo', 'password', 'the reason (cat)');
  await page.tap('15 minutes'); await page.until('Approved'); page.close(); assert.equal((await p).out, '[hidden]');
  assert.equal((await client('give', '--title', 'Demo', '--for', 'more', '--', 'cat')).out, '[hidden]'); assert.equal(rings.length, n);

  p = clientWith('agent-made\n', 'create', '--title', 'New One', '--website', 'https://example.org/in', '--username', 'demo'); const url = await next(); page = await visit(url); shows(page, 'New One', 'https://example.org/in', 'demo');
  await page.tap('Deny'); await page.until('Denied'); page.close(); r = await p; assert.equal(r.code, 1); assert(r.err.includes('denied'), r.err); assert.equal(JSON.parse(read('items.json')).length, items.length);
  page = await visit(url); shows(page, 'This request has ended'); assert.deepEqual(page.buttons(), ['See what is waiting']); page.close();
  // A no that comes too late says so. One that can't be sent can be tried again.
  p = ask(test); let id = await ring(++n); page = await visit(`${origin}/a/${id}`); await post('/api/decide/' + id, me.sign((await look(id)).once)); assert.equal((await p).status, 'approved'); await page.tap('Deny'); await page.until('Too late to deny'); shows(page, 'it went through'); page.close();
  p = ask(test); id = await ring(++n); page = await visit(`${origin}/a/${id}`); await stop(); await page.tap('Deny'); await page.until('Your no didn\'t reach Mac mini'); assert.deepEqual(page.buttons(), ['Approve test from Mac mini with Face ID', 'Deny']); page.close(); await p.catch(() => {}); await start();
});

await group('the page lists what is waiting, for a phone that has approved something, and never asks for Face ID by itself', {phones: [me, other]}, async () => {
  const stranger = phone(), home = origin + '/', list = async (cookie = me.cookie) => (await fetch(origin + '/api/waiting', {headers: cookie ? {cookie} : {}})).status; delete me.cookie;
  // Without the cookie it shows nothing at all. It comes with the first approval.
  let page = await openPage(home, me); const early = page; assert(page.text().includes('once you have approved a request in it'), page.text()); assert.deepEqual(page.buttons(), ['Set up a new phone']); assert.equal(await list(), 403);
  let p = ask(test); page = await openPage(`${origin}/a/${await ring(++n)}`, me); await page.tap('with Face ID'); page.close(); assert.equal((await p).status, 'approved'); assert(me.cookie); assert.equal(await list(), 200); await early.until('Nothing is waiting'); early.close();   // the page that was left open notices
  p = ask(test); await ring(++n); await post('/api/decide/' + rings.at(-1).link.split('/').pop(), {decision: 'deny'}); assert.equal((await p).status, 'denied');   // a "no" that anyone could send brings none
  page = await openPage(home, me); assert(page.text().includes('Nothing is waiting'), page.text()); assert.deepEqual(page.buttons(), []);
  p = ask(giving({purpose: 'the reason'})); const id = await ring(++n); await page.until('Waiting for you'); assert.deepEqual(page.buttons(), ['Release Demo to Mac mini']); assert(!page.text().includes('the reason'));
  await page.tap('Release Demo'); assert.equal(page.went, `${origin}/a/${id}`); assert.equal(await status(), 'ready', 'looking at the list answered something'); page.close();
  // With the list open, the owner sees a request that the notifier lost. tests in pkg/core have the eight seconds that a look counts for.
  await post('/api/decide/' + id, {decision: 'deny'}); await p; bell.answer = 500; await list(); p = ask(test); await until('the notifier refusing', () => log.includes('answered 500')); await sleep(300);
  const [row] = (await (await fetch(origin + '/api/waiting', {headers: {cookie: me.cookie}})).json()).waiting; assert.equal(row.title, 'Approval test from Mac mini'); await post('/api/decide/' + row.id, me.sign((await look(row.id)).once)); assert.equal((await p).status, 'approved');
  // The list asks only while it can be seen, and finds the host again after a restart.
  bell.answer = 200; page = await openPage(home, me); page.hide(true); p = ask(test); await ring(++n + 1); n++; await sleep(3500); assert(page.text().includes('Nothing is waiting'), page.text()); page.hide(false); await page.until('Waiting for you');
  await post('/api/decide/' + rings.at(-1).link.split('/').pop(), {decision: 'deny'}); await p; await stop(); await page.until('The host doesn\'t answer. Trying again'); await start(); await page.until('Nothing is waiting'); assert(!page.text().includes('Trying again'), page.text()); page.close();
  // Someone else's cookie, a changed one, and that of a phone that is gone.
  assert.equal(await list(me.cookie.slice(0, -1) + (me.cookie.endsWith('A') ? 'B' : 'A')), 403); assert.equal(await list('__Host-vault-list='), 403); assert.equal(await list('x=1; ' + me.cookie + '; y=2'), 200);
  write('state/passkeys.json', passkeys([other])); assert.equal(await list(), 403); write('state/passkeys.json', passkeys([other, stranger])); assert.equal(await list(), 403); write('state/passkeys.json', '[{}]'); assert.equal(await list(), 500);
});

await group('the notification is one small event that never has an agent\'s own words', {root_uid: uid}, async () => {
  for (const [o, title, message] of [[use(), 'Use Demo for Mac mini', 'An agent on Mac mini wants to sign in to 127.0.0.1. It won\'t see the password. Tap to review.'], [giving({purpose: 'the reason'}), 'Release Demo to Mac mini', 'An agent on Mac mini wants to use this. Tap to see what for.'],
    [{action: 'create', title: 'New One', website: 'https://example.org/in', username: 'demo', password: 'agent-made'}, 'Save a new login from Mac mini', 'An agent on Mac mini wants to save a login. Tap to see which.'], [test, 'Approval test from Mac mini', 'Nothing will be released. Tap to review.']]) {
    const p = ask(o); await ring(n + 1); const id = rings.at(-1).link.split('/').pop(); assert.match(id, /^[A-F0-9]{32}$/);
    assert.deepEqual(rings.at(-1), {v: 1, event: 'request', title, message, link: `${origin}/a/${id}`}); await deny(p);
  }
  for (const c of bell.calls) assert.deepEqual(c, {to: 'POST /ring', type: 'application/json', wrong: undefined});
});

await group('a notification that fails ends the request, the owner can shape it, and without one the page is enough', {}, async () => {
  for (bell.answer of [500, 302, 404]) { await sleep(20); assert.equal((await ask(test)).status, 'notify_failed', `the notifier answered ${bell.answer}`); }
  bell.answer = 204; n = rings.length; let p = ask(test), page = await openPage(`${origin}/a/${await ring(++n)}`, me); await page.tap('with Face ID'); page.close(); assert.equal((await p).status, 'approved');
  // It's enough that the notifier took it, whatever else it says. Someone who answers first doesn't wait for it.
  await restart(); bell.instead = r => { r.writeHead(200); r.end('x'.repeat(200000)); }; await deny(ask(test));
  bell.instead = () => {}; const from = Date.now(); assert.equal((await approve(test)).status, 'approved'); p = open(test); await ring(++n); p.destroy(); await until('the end of a request that nobody waits for', () => /test [A-F0-9]{6} cancelled/.test(log)); assert(Date.now() - from < 8000, 'it waited for the notifier'); bell.instead = null;
  assert.equal(stolen.length, 0, 'the notification followed a redirect'); assert(!log.includes('/ring') && !log.includes('t'.repeat(20)), 'the log has the address or the key of the notifier');
  // The owner's own body, as Home Assistant and others want it.
  await stop(); config({notify: {...notify, body: {title: '{{title}}', message: '{{message}}', data: {url: '{{link}}', push: {'interruption-level': 'time-sensitive'}}}}}); await start();
  p = ask(test); await until('the ring', () => rings.length > n); const {data, ...rest} = rings.at(-1); assert.deepEqual(rest, {title: 'Approval test from Mac mini', message: 'Nothing will be released. Tap to review.'}); assert.deepEqual(data.push, {'interruption-level': 'time-sensitive'});
  await post('/api/decide/' + data.url.split('/').pop(), {decision: 'deny'}); assert.equal((await p).status, 'denied');
  // Without one, nothing rings, the command says so, and a request is answered from the page.
  await stop(); config({notify: undefined}); await start(); const before = bell.calls.length, r = await client('status'); assert.equal(r.code, 0); assert.equal(r.out, 'ready\n'); assert(r.err.includes('Nothing rings'), r.err);
  p = ask(test); page = await openPage(origin + '/', me); await page.until('Waiting for you'); await page.tap('Approval test'); page.close(); page = await openPage(page.went, me); await page.tap('with Face ID'); page.close(); assert.equal((await p).status, 'approved'); assert.equal(bell.calls.length, before);
});

// ============ new: pairing, the files, damage ============

// Types TEXT at the program's first prompt, in a terminal of its own, and prints all that the terminal showed.
const TYPED = `import os,pty,select,signal,sys,time
pid,fd=pty.fork()
if pid==0: os.execv(sys.argv[2],sys.argv[2:])
out=b""; typed=False
while select.select([fd],[],[],20)[0]:
    try: data=os.read(fd,4096)
    except OSError: break
    if not data: break
    out+=data
    if not typed: time.sleep(.3); os.write(fd,sys.argv[1].encode()+b"\\r"); typed=True
else: os.kill(pid,signal.SIGKILL)
sys.stdout.buffer.write(out); sys.stdout.flush(); sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid,0)[1])&255)`;
await group('pairing takes a token from standard input or a hidden prompt, checks it opens one vault, and says which', {paired: false, phones: [], root_uid: uid}, async () => {
  const id = '0189abcdefghijklmnopqrstuv', vaults = (...all) => write('vaults.json', J(all.map(([id, name]) => ({id, name})))), sealed = () => read('state/account.sealed');
  const refused = async (why, input = token + '\n') => { const r = await clientWith(input, 'pair'); assert.notEqual(r.code, 0, why + ' was accepted'); assert(r.err.trim(), why + ' was refused without a word'); assert.equal(sealed(), null, why + ' was stored'); assert.equal(await status(), 'unpaired', why); };
  for (const [why, input] of [['nothing', ''], ['an empty line', '\n'], ['a password', 'hunter2\n'], ['a short token', 'ops_abc\n'], ['a token with a space', `ops_${'x'.repeat(70)} y\n`], ['two lines', `${token}\n${token}\n`], ['a token 1Password refuses', `ops_${'x'.repeat(100)}\n`]]) await refused(why, input);
  for (const [why, ...all] of [['a token for no vault'], ['a token for two vaults', [account, 'Main'], [id, 'Agents']], ['a vault ID that is too short', [id.slice(1), 'Agents']], ['a vault ID in capitals', [id.toUpperCase(), 'Agents']], ['a vault ID that is a path', ['../../../../../../../../ab', 'Agents']]]) { vaults(...all); await refused(why); }
  vaults([id, 'Agents']);   // any name will do
  const accepted = r => { assert.equal(r.code, 0, r.out + r.err); assert((r.out + r.err).includes('Agents'), `it doesn't say which vault: ${r.out}${r.err}`); assert.deepEqual(JSON.parse(unseal(wrapping(), sealed())), {id, token}); };
  accepted(await clientWith(token + '\n', 'pair')); assert.equal(await status(), 'no_passkey'); assert.equal((await ask({action: 'list'})).status, 'listed');
  assert.equal(fs.statSync(at + '/state/account.sealed').mode & 0o777, 0o600); assert(!sealed().includes(token));
  // Another token takes the place of this one, but only once it is known to open one vault.
  const before = sealed(), wrong = await clientWith(`ops_${'x'.repeat(100)}\n`, 'pair'); assert.equal(wrong.code, 1); assert(before.equals(sealed()), 'a wrong token changed the stored one');
  const again = await clientWith(token + '\n', 'pair'); accepted(again); assert(!before.equals(sealed())); assert(again.err.includes('Now revoke the service account that was here before'), again.err);
  fs.rmSync(at + '/state/account.sealed'); accepted(await clientWith(token, 'pair'));
  fs.rmSync(at + '/state/account.sealed'); accepted(await run('', ['/usr/bin/python3', '-I', '-c', TYPED, token, ...fenced(trial, at + '/settings.json', 'pair')]));
  assert.equal(rings.length, 0);
});

const flip = (b, i) => { const c = Buffer.from(b); c[i] ^= 1; return c; };
// Puts each kind of damage in FILE and expects "unavailable" for `requests` and for the status, without the phone ringing.
const damaged = async (file, requests, cases) => {
  const good = read(file);
  for (const [why, data] of cases) {
    await stop(); write(file, data); fs.rmSync(at + '/op.pid', {force: true}); await start();
    for (const o of requests) assert.equal((await ask(o, {secret: true})).status, 'unavailable', `${J(o)} with ${why}`);
    assert.equal(await status(), 'unavailable', `status with ${why}`);
    if (!file.includes('passkeys')) assert.equal(read('op.pid'), null, 'the vault was asked with ' + why);
  }
  const r = await client('status'); assert.equal(r.code, 1); assert(r.err.includes('unavailable') && !r.out, r.out + r.err); assert.equal(rings.length, 0);
  await stop(); write(file, good); await start(); assert.equal(await status(), 'ready', `after ${file} was put back`);
};
await group('a damaged passkeys.json is reported as unavailable, never as no phone', {}, async () => {
  const keys = String(read('state/passkeys.json'));
  await damaged('state/passkeys.json', [test, use(), giving()], [['cut-off passkeys', keys.slice(0, -20)], ['empty passkeys', ''], ['passkeys that aren\'t JSON', 'hello'], ['passkeys that aren\'t a list', '{}'], ['a list of numbers for passkeys', '[1]'],
    ['a passkey without a key', J([{id: me.id, added: 1}])], ['a passkey whose key isn\'t base64', J([{id: me.id, key: '***', added: 1}])]]);
  assert.equal((await approve(test)).status, 'approved');
  // An empty or absent list still means that there is no phone.
  for (const data of ['[]', null]) { await stop(); data ? write('state/passkeys.json', data) : fs.rmSync(at + '/state/passkeys.json'); await start(); assert.equal(await status(), 'no_passkey'); assert.equal((await ask(test)).status, 'no_passkey'); }
});
await group('a damaged account.sealed or wrapping.key is reported as unavailable, never as unpaired or ready', {}, async () => {
  const sealed = read('state/account.sealed'), key = wrapping(), requests = [{action: 'list'}, {action: 'username', title: 'Demo'}, use(), giving()];
  await damaged('state/account.sealed', requests, [['a changed nonce', flip(sealed, 3)], ['a changed token', flip(sealed, 40)], ['a changed tag', flip(sealed, sealed.length - 1)], ['a cut-off account file', sealed.subarray(0, 60)], ['a very short account file', sealed.subarray(0, 20)],
    ['an empty account file', ''], ['a longer account file', Buffer.concat([sealed, Buffer.from([0])])], ['an account file that isn\'t JSON inside', seal(key, 'hello')], ['an account file without a token', seal(key, J({id: account}))]]);
  await damaged('wrapping.key', requests, [['another wrapping key', crypto.randomBytes(32)], ['a short wrapping key', key.subarray(1)]]);
  assert.equal((await approve(test)).status, 'approved');
});

await group('"host check" says ok, or which file is wrong, and nothing else', {start: false}, async () => {
  const check = async () => { const r = await client('host', 'check'); return [r.code, (r.out + r.err).trim()]; }, key = wrapping().toString('hex');
  assert.deepEqual(await check(), [0, 'ok']);
  for (const [name, file, also] of [['wrapping.key', 'wrapping.key', 'account.sealed'], ['account.sealed', 'state/account.sealed'], ['passkeys.json', 'state/passkeys.json'], ['config.json', 'config.json']]) {
    const good = read(file); write(file, good.subarray(0, 20)); const [code, said] = await check(); write(file, good);
    assert(code !== 0 && !/\bok\b/.test(said) && (said.includes(name) || (also && said.includes(also))), `${name} was damaged; exit ${code}, and it said: ${said}`);
    assert(!said.includes(key) && !said.includes('t'.repeat(20)), 'it printed what is in a file: ' + said);
  }
  for (const url of ['http://router.home/ring', 'router.home', '']) { config({notify: {...notify, url}}); const [code, said] = await check(); assert(code !== 0 && said.includes('notify in config.json') && !said.includes('t'.repeat(20)), said); } config({});
  assert.deepEqual(await check(), [0, 'ok']); assert(!fs.existsSync(at + '/state/run'), 'it changed something'); assert.equal(rings.length, 0); assert.equal(read('op.pid'), null);
});

await group('every recipe in docs/notifications.md is one that the host takes, and its event is the one that is sent', {start: false}, async () => {
  const recipes = [...fs.readFileSync('docs/notifications.md', 'utf8').matchAll(/```json\n([^]*?)```/g)].map(m => JSON.parse(m[1])), shaped = recipes.filter(r => r.notify), event = recipes.find(r => r.event); assert.equal(shaped.length, 5);
  for (const {notify} of shaped) { config({notify}); const r = await client('host', 'check'); assert.equal(r.out, 'ok\n', `${notify.url}: ${r.err}`); assert(J(notify.body).includes('{{link}}'), notify.url); }
  config({}); await start(); await deny(ask(giving())); const {link, ...said} = JSON.parse(J(rings.at(-1)).replaceAll('Mac mini', 'Linux box')), {link: shown, ...told} = event; assert.deepEqual(said, told); assert.equal(new URL(link).pathname.length, new URL(shown).pathname.length);
});

await group('only root can pair or set up a phone, and only the right users are answered', {}, async () => {
  for (const o of [{action: 'enroll'}, {action: 'pair', token}]) assert.equal((await ask(o)).status, 'needs_root', J(o));   // paired already, and still the same answer
  assert.equal(rings.length, 0); assert.equal(await status(), 'ready');
  // The command talks only to a socket that belongs to the service's user.
  settle({service_uid: uid + 1}); let r = await client('revoke'); assert.equal(r.code, 1); assert(!log.includes('revoke'), 'the command talked to a socket of the wrong user');
  settle({service_uid: uid}); r = await client('revoke'); assert.equal(r.code, 0); assert.equal(r.out, 'revoked\n'); assert(log.includes('revoke'));
  // The service answers only the owner and root. Now this program is neither.
  await stop(); write('config.json', J({...JSON.parse(read('config.json')), uid: uid + 1})); await start();
  assert.equal(String(await say(J({action: 'status'}) + '\n')), '', 'another user was answered'); r = await client('status'); assert.equal(r.code, 1); assert.equal(r.out, ''); await stop();
  // It runs only as its own user, and only with a complete config.json. The exit codes are the ones it always had.
  const serves = async (why, code) => { r = await run('', serve()); assert.equal(r.code, code, `host serve ${why}`); assert(!fs.existsSync(socket()), 'it opened a socket ' + why); };
  settle({service_uid: uid + 1}); await serves('as another user', 77); settle({service_uid: uid});
  write('config.json', read('config.json').subarray(0, 40)); await serves('with a cut-off config.json', 78);
  fs.rmSync(at + '/config.json'); await serves('without config.json', 78);
});

// ============ new: what the command asks, hides and refuses ============

// A service that writes down what it is asked and always gives the same answer.
// `answer` can also be a function of how many questions there were.
const pretend = async answer => { const asked = [], s = net.createServer(c => { c.on('error', () => {}); c.on('data', d => { asked.push(String(d)); c.end(typeof answer === 'function' ? answer(asked.length) : answer); }); }); fs.mkdirSync(at + '/state/run'); await new Promise(r => s.listen(socket(), r)); return {asked, last: () => JSON.parse(asked.at(-1)), close: () => { s.close(); fs.rmSync(at + '/state/run', {recursive: true}); }}; };
await group('phone setup asks again every minute, until a phone has used the code or its time is over', {start: false}, async () => {
  for (const [last, code, out, err] of [[{status: 'enrolled', phones: '2'}, 0, 'enrolled\n', 'and with it 2 can.'], [{status: 'expired'}, 1, '', 'No phone used the code in time.']]) {
    const s = await pretend(n => J([{status: 'open', address: 'https://a.example/enroll', setup: 'AAAA-BBBB'}, {status: 'open'}, {status: 'open'}, last][n - 1]) + '\n'); const r = await client('enroll'); assert.equal(r.code, code); assert.equal(r.out, out); assert(r.err.includes(err) && r.err.includes('https://a.example/enroll\n    AAAA-BBBB\n'), r.err);
    assert.deepEqual(s.asked.map(x => JSON.parse(x)), [{action: 'enroll'}, ...Array(3).fill({action: 'enroll', code: 'AAAA-BBBB'})]); s.close();
  }
});
await group('the command asks the same questions as before, and survives a strange answer', {start: false}, async () => {
  let s = await pretend('{"status":"denied"}\n'); const long = 'why '.repeat(100).trim();
  for (const [args, want, input] of [[['status'], {action: 'status'}], [['list', 'word'], {action: 'list'}], [['test'], test], [['revoke'], {action: 'revoke'}], [['enroll'], {action: 'enroll'}], [['enroll', '--replace'], {action: 'enroll', replace: 'yes'}], [['username', '--title', 'A B'], {action: 'username', title: 'A B'}],
    [['create', '--title', 'New', '--website', 'https://a.example', '--username', 'me'], {action: 'create', title: 'New', website: 'https://a.example', username: 'me', password: 'pass é'}, 'pass é\n'],
    [['give', '--title', 'T', '--for', 'why  not', '--', 'cat', '-u'], giving({title: 'T', purpose: 'why not (cat -u)'})], [['give', '--title', 'T', '--for', 'why', '--field', 'otp', '--clipboard'], giving({title: 'T', fields: 'otp', purpose: 'why (clipboard)'})],
    [['give', '--title', 'T', '--for', long, '--env', 'A=username', '--env', 'B=otp', '--env', 'C=otp', '--', 'cat'], giving({title: 'T', fields: 'username\notp', purpose: long.slice(0, 299) + '…'})]]) {
    const r = await clientWith(input ?? '', ...args); assert.equal(r.code, 1, args.join(' ')); assert(r.err.includes('denied'), r.err); assert.deepEqual(s.last(), want, args.join(' '));
  }
  for (const [args, want] of [[['--url', 'https://a.example/x'], {method: 'GET', body: '', headers: []}], [['--url', 'https://a.example/x', '-d', 'a={{password}}', '-H', 'X-A:  b: c ', '-H', 'X-A: d'], {method: 'POST', body: 'a={{password}}', headers: [['X-A', 'b: c'], ['X-A', 'd']]}], [['--url', 'https://a.example/x', '-X', 'put', '-d', '@' + at + '/body'], {method: 'PUT', body: 'from é file\n', headers: []}]]) {
    write('body', 'from é file\n'); await client('use', '--title', 'T', ...args); const o = s.last(); assert.deepEqual({...o, headers: JSON.parse(o.headers)}, {action: 'use', title: 'T', url: 'https://a.example/x', ...want});
  }
  s.close();
  for (const answer of ['', 'hello\n', '{"status":"ready"}', '{}\n', '[]\n', '{"status":5}\n', '{"status":"given"}\n', '{"status":"given","values":{"password":7}}\n', '{"status":"listed","items":[{}]}\n', Buffer.from([0xff, 0x0a]), '['.repeat(100000) + '\n']) {
    s = await pretend(answer); for (const args of [['status'], ['give', '--title', 'T', '--for', 'why', '--', 'cat']]) { const r = await client(...args); assert.equal(r.code, 1, `${args[0]}, when the service says ${String(answer).slice(0, 60)}: ${r.out}${r.err}`); assert.equal(r.out, ''); } s.close();
  }
});

// Runs a command whose NAME (stdout or stderr) is a pipe that nobody reads, and sends it SIGNAL once the pipe is full. Prints how it
// ended, and how many of the programs it started are left.
const UNREAD = `import os,signal,subprocess,sys,time
name,sig=sys.argv[1],getattr(signal,sys.argv[2]); other="stderr" if name=="stdout" else "stdout"
p=subprocess.Popen(sys.argv[3:],stdin=subprocess.DEVNULL,**{name:subprocess.PIPE,other:subprocess.DEVNULL}); time.sleep(1.5)
kids=[int(k) for k in subprocess.run(["/usr/bin/pgrep","-P",str(p.pid)],capture_output=True,text=True).stdout.split()]; p.send_signal(sig)
try: code=p.wait(8)
except subprocess.TimeoutExpired: code="still running, 8 s"; p.kill()
time.sleep(.2); left=0
for k in kids:
    try: os.kill(k,9); left+=1
    except ProcessLookupError: pass
print(f"{code}, {len(kids)} started, {left} left")`;
await group('give: it ends when told to, also while nobody reads what it prints, and says which variables the command gets changed', {start: false}, async () => {
  const s = await pretend('{"status":"given","values":{"password":"made-up"}}\n'), give = (...words) => fenced(trial, at + '/settings.json', 'give', '--title', 'T', '--for', 'why', ...words);
  for (const [name, signal, script, code] of [['stdout', 'SIGTERM', 'exec yes', 143], ['stderr', 'SIGINT', 'exec yes >&2', 130], ['stdout', 'SIGHUP', 'trap "" HUP; exec yes', 143]]) {
    const r = await run('', ['/usr/bin/python3', '-I', '-c', UNREAD, name, signal, ...give('--', '/bin/sh', '-c', script)]); assert.equal(r.out, `${code}, 1 started, 0 left\n`, `${name}, ${signal}: ${r.err}`);
  }
  // Much output still arrives whole.
  const r = await run('', give('--', '/bin/sh', '-c', 'yes 0123456789 | head -c 3000000; yes abcdefghi | head -c 3000000 >&2')); assert.equal(r.code, 0); assert.equal(r.out, '0123456789\n'.repeat(272728).slice(0, 3000000)); assert(r.err.endsWith('abcdefghi\n'.repeat(300000)));
  for (const words of [['--'], ['--env', 'P=password', '--']]) for (const [odd, want] of [["$(printf 'a\\377')", true], ['é', false]]) {
    const r = await run('', ['/bin/sh', '-c', `ODD="${odd}" exec "$@"`, 'sh', ...give(...words, 'true')]); assert.equal(r.code, 0, r.err); assert.equal(r.err.includes('"ODD" isn\'t ordinary text'), want, r.err);
  }
  s.close();
});

const printer = base + '/printer.mjs';
// Prints its input in 14 forms, SIZE bytes at a time. Each is on a line that starts with how many characters may stay: those that also hold
// something else, such as the user name in front of a password.
fs.writeFileSync(printer, `const c = []; for await (const d of process.stdin) c.push(d);
const v = Buffer.concat(c), s = v.toString(), size = Number(process.argv[2]);
const js = encodeURIComponent(s), full = js.replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase()), small = s => s.replace(/%[0-9A-F]{2}/g, x => x.toLowerCase());
const wrapped = (before, after, form) => { const all = Buffer.concat([Buffer.from(before), v, Buffer.from(after)]).toString(form), p = before.length; return [all.length - Math.floor((p + v.length) * 4 / 3) + Math.ceil(p * 4 / 3), all]; };
const forms = [...[s, JSON.stringify(s).slice(1, -1), js, full, small(js), small(full), full.replaceAll('%20', '+'), v.toString('hex')].map(f => [0, f]),
  wrapped('', '', 'base64'), wrapped('', '', 'base64url'), wrapped('someone:', '', 'base64'), wrapped('a', '', 'base64'), wrapped('ab', 'tail', 'base64'), wrapped('xy', '!', 'base64url')];
const text = Buffer.from(forms.map(([n, f]) => '<' + n + ' ' + f + '>').join('\\n') + '\\nfinish');
for (let i = 0; i < text.length; i += size) { await new Promise(r => process.stdout.write(text.subarray(i, i + size), r)); await new Promise(r => setTimeout(r, 1)); }`);
await group('the command also hides a key\'s last line, URL forms with small letters, and Basic headers', {}, async () => {
  const one = (title, value) => item(title, [{id: 'password', type: 'CONCEALED', value}], []), seen = new Set();
  write('items.json', J([...items, one('Mixed', 'Ab/Cd!' + b64u(crypto.randomBytes(6)) + '+Ef=G h'), one('Key File', `-----BEGIN KEY-----\n${'A1b2'.repeat(4)}\n${'C3d4'.repeat(4)}\nZZZZ`), one('Basic', 'correct horse')]));
  for (const [title, sizes] of [['Key File', [1, 7, 40, 4096]], ['Mixed', [7, 4096]], ['Basic', [7, 4096]], ['Demo', [7, 40, 4096]]]) for (const size of sizes) {
    const args = ['--title', title, '--for', 'test', '--', 'node', printer, String(size)], r = seen.has(title) ? await client('give', ...args) : (await given(args, g => me.sign(g.window)))[0]; seen.add(title);
    const lines = [...r.out.matchAll(/<(\d+) ([^>]*)>/g)]; assert.equal(r.code, 0, r.err); assert(r.out.endsWith('\nfinish') && lines.length === 14, `${title}, ${size} bytes at a time: ${r.out}`);
    for (const [i, [, spare, text]] of lines.entries()) assert(text.includes('[hidden]') && text.replaceAll('[hidden]', '').trim().length <= Number(spare), `${title}, ${size} bytes at a time: form ${i + 1} of 14 came out as ${text}`);
  }
  assert.equal(rings.length, 4);
});

await group('a new password with a control character is refused before anyone is asked', {start: false}, async () => {
  const create = (input, title = 'New One') => clientWith(input, 'create', '--title', title, '--website', 'https://example.org', '--username', 'demo');
  // The command refuses it by itself, so it does so even with a service that would take anything.
  const s = await pretend('{"status":"created"}\n');
  for (const bad of ['a\tb', 'a\nb', 'a\r\nb', 'agent-made\n\n', 'a\x1b[Ab', 'a\x15b', 'a\x7fb', 'a\u0085b', 'a\0b']) { const r = await create(bad); assert.notEqual(r.code, 0, J(bad) + ' was accepted'); assert(r.err.trim(), 'it said nothing about ' + J(bad)); assert.equal(s.asked.length, 0, `the service was asked to save ${J(bad)}`); }
  assert.equal((await create('good')).code, 0); assert.equal(s.asked.length, 1); s.close();
  await start(); for (const bad of ['a\tb', 'a\nb', '']) assert.equal((await ask({action: 'create', title: 'New One', website: 'https://example.org', username: 'demo', password: bad})).status, 'invalid', J(bad));
  assert.notEqual((await create('')).code, 0); assert.equal(rings.length, 0);
  for (const [title, input, want] of [['One', 'pass word é"\\ 1\n', 'pass word é"\\ 1'], ['Two', 'made two\r\n', 'made two'], ['Three', 'made three', 'made three']]) {
    const p = create(input, title), id = await ring(++n), page = await look(id); assert.equal((await post('/api/decide/' + id, me.sign(page.once)))[0], 200);
    const r = await p; assert.equal(r.code, 0, r.err); assert.equal(JSON.parse(read('items.json')).at(-1).fields[1].value, want);
  }
});

// ============ new: hostile input, limits, certificates, the real program ============

const refusals = ['invalid', 'error', '(closed)'], first = raw => { const s = String(raw).trim(); return s ? JSON.parse(s).status : '(closed)'; };
await group('hostile input on the socket leaves the service running and answering', {}, async () => {
  const line = s => Buffer.from(s + '\n'), many = 100000, username = title => line(`{"action":"username","title":${title}}`);
  const bytes = (...b) => Buffer.concat([Buffer.from('{"action":"username","title":"De'), Buffer.from(b), line('mo"}')]);
  const junk = {
    'only a line end': line(''), 'spaces': line('   '), 'words': line('hello'), 'half an object': line('{"action":"status"'), 'more after the object': line('{"action":"status"} x'), 'two questions at once': line('{"action":"status"}\n{"action":"revoke"}'),
    'a list': line('["status"]'), 'text': line('"status"'), 'a number': line('1'), 'null': line('null'), 'an empty object': line('{}'), 'no action': line('{"title":"Demo"}'), 'an unknown action': line('{"action":"everything"}'),
    'a number for the action': line('{"action":1}'), 'null for the action': line('{"action":null}'), 'true for the action': line('{"action":true}'), 'a list for the title': username('["Demo"]'), 'an object for the title': username('{"a":"b"}'), 'a number for the body': line(J(use({body: 5}))),
    'bytes that are not UTF-8': bytes(0xff, 0xfe), 'a cut-off character': bytes(0xe2, 0x82), 'an overlong character': bytes(0xc0, 0x80), 'half a pair in UTF-8': bytes(0xed, 0xa0, 0x80), 'a NUL': bytes(0), 'half a pair as an escape': username('"\\ud800"'), 'an escaped NUL': username('"Demo\\u0000"'), 'an escaped line end': username('"Demo\\u000a"'),
    'lists 100,000 deep': line('['.repeat(many)), 'closed lists 100,000 deep': line('['.repeat(many) + ']'.repeat(many)), 'objects 40,000 deep': line('{"a":'.repeat(40000)), 'a deep list for the title': username('['.repeat(many) + ']'.repeat(many)),
    '10,000 keys': line('{' + Array.from({length: 10000}, (_, i) => `"k${i}":"v"`).join() + ',"action":"username"}'), 'a title of 250 KB': username(J('x'.repeat(250000))), 'over 256 KB': username(J('x'.repeat(300000))), '3 MB without a line end': Buffer.alloc(3 << 20, 'x'), 'random bytes': Buffer.concat([crypto.randomBytes(5000), line('')]),
    'headers that are not a list': line(J(use({headers: '{"a":"b"}'}))), 'headers of numbers': line(J(use({headers: '[[1,2]]'}))), 'a header with three parts': line(J(use({headers: '[["a","b","c"]]'}))), 'headers nested deeply': line(J(use({headers: '['.repeat(60000)}))),
    'a hundred fields': line(J(giving({fields: Array.from({length: 100}, (_, i) => 'f' + i).join('\n')}))), 'the same field twice': line(J(giving({fields: 'password\npassword'}))), 'no fields': line(J(giving({fields: ''}))),
    // These may be refused as another site than the saved one, too.
    'port 99999': line(J(use({url: 'http://127.0.0.1:99999/'}))), 'port 0': line(J(use({url: 'http://127.0.0.1:0/'}))), 'the address ..': line(J(use({url: 'http://../'})))};
  const still = async why => { running(); assert.equal(await status(), 'ready', 'after ' + why); };
  for (const [why, b] of Object.entries(junk)) { const answer = first(await say(b, {wait: 12000})); did('sent ' + why, answer); assert(refusals.includes(answer) || (/port|address/.test(why) && answer === 'wrong_site'), `${why}: it answered ${answer}`); await still(why); }
  // Either reading of a repeated key is fine, as long as it's one of them.
  assert([...refusals, 'ready', 'revoked'].includes(first(await say(line('{"action":"status","action":"revoke"}'))))); await still('a repeated key');
  for (const b of [' ', '{"action":"sta', J(use()), '\n'.repeat(5000)]) for (const how of ['end', 'destroy']) { const s = net.connect(socket()); s.on('error', () => {}); s.write(b, () => s[how]()); await sleep(5); }
  await still('callers that hang up halfway'); assert.equal(rings.length, 0); assert.equal(sent(), 0);

  // A byte now and then, too slowly to ever get to the end, or nothing more at all: it gives up on them after about three seconds, and answers others soon enough.
  const from = Date.now(), slow = Array.from({length: 8}, (_, i) => (i % 2 ? say(line('{"action":"status"}'), {drip: 1000}) : say('{')).then(raw => [first(raw), Date.now() - from])); await sleep(100);
  await still('eight slow callers'); const waited = Date.now() - from - 100; assert(waited < 10000, `with eight slow callers, status took ${waited} ms`);
  for (const [answer, ms] of await Promise.all(slow)) { assert(refusals.includes(answer), 'a slow caller was answered ' + answer); assert(ms > 2000 && ms < 10000, `a slow caller was dropped after ${ms} ms`); }
  return `${Object.keys(junk).length} kinds; with eight slow callers, status took ${waited} ms`;
});

// Sends raw bytes to the phone's door. Answers the HTTP status, or null when it was closed without one.
const knock = bytes => new Promise((res, rej) => {
  const s = net.connect(port, '127.0.0.1'), c = [], t = setTimeout(() => { rej(Error(`the phone's door kept ${String(bytes).slice(0, 60)} open for 15 s`)); s.destroy(); }, 15000);
  s.on('data', d => c.push(d)); s.on('error', () => {}); s.on('close', () => { clearTimeout(t); const text = Buffer.concat(c).toString('latin1'); res(text ? Number(/^HTTP\/1\.\d (\d{3})/.exec(text)?.[1] ?? 0) : null); }); s.end(bytes);
});
await group('hostile input on the phone\'s door leaves the service running and answering', {root_uid: uid}, async () => {
  const waiting = ask(use()), id = await ring(++n), page = await look(id), nowhere = `GET /api/request/${'0'.repeat(32)} HTTP/1.1`;
  const request = (line, more = [], body = '') => Buffer.concat([Buffer.from([line, `Host: localhost:${port}`, ...more, '', ''].join('\r\n'), 'latin1'), Buffer.from(body)]), decide = (header, body) => request(`POST /api/decide/${id} HTTP/1.1`, ['Origin: ' + origin, header], body);
  const still = async why => { running(); assert.equal((await fetch(origin + '/', {signal: AbortSignal.timeout(15000)})).status, 200, 'after ' + why); };
  const knocks = {
    'nothing': '', 'words': 'hello\r\n\r\n', 'random bytes': crypto.randomBytes(5000), 'the start of TLS': Buffer.from('16030100c8010000c40303' + '00'.repeat(190), 'hex'), 'half a first line': 'GET /', 'four words': request('GET / / HTTP/1.1'), 'an unknown method': request('BREW / HTTP/1.1'),
    'no host': 'GET / HTTP/1.1\r\n\r\n', 'another host': 'GET / HTTP/1.1\r\nHost: evil.example\r\n\r\n',
    'a NUL in the path': request('GET /\0 HTTP/1.1'), 'a path that is not UTF-8': request('GET /\xff\xfe HTTP/1.1'), 'a path with %00': request('GET /api/request/%00%ff HTTP/1.1'), 'a path upwards': request('GET /../../../../etc/passwd HTTP/1.1'), 'a path of 70 KB': request(`GET /${'a'.repeat(70000)} HTTP/1.1`),
    'a header of 70 KB': request(nowhere, ['X-A: ' + 'a'.repeat(70000)]), '4,000 headers': request(nowhere, Array(4000).fill('X-A: b')), 'a header that is not UTF-8': request(nowhere, ['X-A: \xff']),
    'a body of 100 KB': decide('Content-Length: 100000', 'x'.repeat(100000)), 'half a body': decide('Content-Length: 100', '{"decision":'), 'a length below zero': decide('Content-Length: -1', '{}'), 'a length of 40 digits': decide('Content-Length: ' + '9'.repeat(40), '{}'), 'a length of 2^64': decide('Content-Length: 18446744073709551616', '{}'),
    'a word for a length': decide('Content-Length: ten', '{}'), 'two lengths': decide('Content-Length: 2\r\nContent-Length: 3', '{}x'), 'broken chunks': decide('Transfer-Encoding: chunked', 'zz\r\n{}\r\n'), 'a chunk that is too long': decide('Transfer-Encoding: chunked', 'ffffffffffffffff\r\n{}\r\n0\r\n\r\n')};
  for (const [why, bytes] of Object.entries(knocks)) { const s = await knock(bytes); did('knock with ' + why, s ?? '(closed)'); assert(s === null || s >= 400, `${why}: it answered ${s}`); await still(why); }

  // From here on the door is used correctly, and only the JSON is wrong. Closing the connection on a big one is fine.
  const bad = async (why, body, path = '/api/decide/' + id, from) => { const [s, a] = await post(path, body, from).catch(async () => { await still(why); return [400]; }); assert(s >= 400 && s < 500, `${why}: ${s} ${J(a)}`); running(); };
  const good = me.sign(page.once), sign = how => me.sign(page.once, how), nested = '['.repeat(20000);
  for (const [why, body] of [['no JSON', 'hello'], ['nothing', ''], ['a list', []], ['a number', 1], ['a number for the decision', {decision: 1}], ['an object for the decision', {decision: {}}], ['an unknown decision', {decision: 'maybe'}], ['nested lists', nested], ['a nested id', `{"decision":"allow","id":${nested}${nested.replaceAll('[', ']')}}`],
    ['bytes that are not UTF-8', Buffer.from('7b22ff223a22227d', 'hex')], ['a number for the id', {...good, id: 5}], ['no signature', {...good, signature: ''}], ['a signature that is not base64', {...good, signature: '***'}], ['a long signature', {...good, signature: 'A'.repeat(40000)}]]) await bad(why, body);
  // Signatures and passkey data cut, stretched and changed. The right phone signs the changed data, so only the checks on the data can refuse it.
  const sig = Buffer.from(good.signature, 'base64url'), hex = s => Buffer.from(s, 'hex');
  for (const s of [sig.subarray(0, 1), sig.subarray(0, 2), sig.subarray(0, 5), sig.subarray(0, -1), Buffer.concat([sig, hex('00')]), hex('3006020100020100'), hex('3000'), hex('30ff'), hex('3084ffffffff'), hex('300602ff01020101'), Buffer.alloc(64, 1), Buffer.alloc(72, 0xff)]) await bad('the signature ' + s.toString('hex'), {...good, signature: b64u(s)});
  for (const cut of [0, 1, 31, 32, 33, 36]) await bad(`authenticator data of ${cut} bytes`, sign({edit: b => b.subarray(0, cut)}));
  for (const [why, f] of [['nothing', () => ''], ['words', () => 'hello'], ['a list', () => '[]'], ['numbers', c => J({...c, type: 1, challenge: 2, origin: 3})], ['no challenge', c => J({...c, challenge: undefined})], ['another type', c => J({...c, type: 'webauthn.create'})], ['another site inside', c => J({...c, crossOrigin: true})],
    ['a challenge that is not base64', c => J({...c, challenge: '***'})], ['deep nesting', () => nested]]) await bad('client data with ' + why, sign({editClient: b => Buffer.from(f(JSON.parse(b)))}));
  await still('forged answers');

  // The passkey sent at phone setup is read byte by byte, so it is cut at every length.
  const code = await setup(), door = '/api/enroll/' + code, {challenge} = await (await fetch(origin + door)).json(), fresh = phone();
  const passkey = edit => fresh.enroll(challenge, 0x45, edit), length = Buffer.from(passkey().auth, 'base64url').length, set = (at, ...bytes) => b => { const c = Buffer.from(b); Buffer.from(bytes).copy(c, at); return c; };
  for (let cut = 0; cut < length; cut++) { await bad(`a passkey cut to ${cut} bytes`, passkey(b => b.subarray(0, cut)), door); await sleep(2); }
  for (const [why, edit] of [['an id length of 65,535', set(53, 0xff, 0xff)], ['an id length of 1,023', set(53, 3, 0xff)], ['an id length of 0', set(53, 0, 0)], ['another key type', set(77, 3)], ['a point that is not on the curve', b => flip(b, b.length - 1)], ['a point of zeros', b => Buffer.concat([b.subarray(0, 85), Buffer.alloc(32), b.subarray(117, 120), Buffer.alloc(32)])]]) await bad(why, passkey(edit), door);
  await bad('no passkey in it', fresh.enroll(challenge, 0x05), door); await bad('setup from another site', passkey(), door, 'https://evil.example'); assert.equal((await post(door, passkey()))[0], 200);

  // A hundred that never finish their question.
  const from = Date.now(), slow = Array.from({length: 100}, () => { const s = net.connect(port, '127.0.0.1'); s.on('error', () => {}); s.write('GET / HTTP/1.1\r\nHo'); return s; }); await sleep(200);
  while (!await fetch(origin + '/', {signal: AbortSignal.timeout(20000)}).then(r => r.ok, () => false)) { assert(Date.now() - from < 20000, 'a hundred unfinished questions kept the page away for 20 seconds'); await sleep(200); }
  const waited = Date.now() - from - 200; for (const s of slow) s.destroy();
  // After all that, the one real answer still works.
  assert.equal(got.length, 0); assert.equal((await post('/api/decide/' + id, good))[0], 200); assert.equal((await waiting).status, 'sent'); assert.equal(got.length, 1);
  return `${Object.keys(knocks).length} kinds; with 100 unfinished questions, the page took ${waited} ms`;
});

await group('answers from op that make no sense are refused', {}, async () => {
  const sorry = ['vault_error', 'unavailable', 'unexpected', 'error'];
  for (const [why, raw] of [['nothing', ''], ['words', 'hello'], ['null', 'null'], ['an object', '{}'], ['half a list', '[{"id":"'], ['bytes that are not UTF-8', Buffer.from('5b22ff225d', 'hex')], ['deep nesting', '['.repeat(200000)], ['a list of numbers', '[1]']]) {
    write('raw', raw); for (const o of [{action: 'list'}, {action: 'username', title: 'Demo'}, use()]) { const {status} = await ask(o); running(); assert(sorry.includes(status), `${o.action}, when op says ${why}: ${status}`); }
  }
  fs.rmSync(at + '/raw'); assert.equal((await ask({action: 'list'})).status, 'listed');
});
await group('an op that hangs is stopped after 15 seconds', {}, async () => {
  write('slow', '60'); const from = Date.now(); assert.equal((await approve(use())).status, 'vault_error');
  const took = Date.now() - from; assert(took > 14000 && took < 21000, `it waited ${took} ms for op`); await sleep(200); assert.throws(() => process.kill(Number(read('op.pid')), 0), 'op was left running');
  assert.equal(sent(), 0); fs.rmSync(at + '/slow'); assert.equal((await ask({action: 'list'})).status, 'listed'); return `after ${took} ms`;
});

await group('at most 30 lists and 30 usernames in five minutes, counted apart', {}, async () => {
  for (const [o, want] of [[{action: 'list'}, 'listed'], [{action: 'username', title: 'Demo'}, 'username']]) {
    for (let i = 1; i <= 30; i++) assert.equal((await ask(o)).status, want, `number ${i}`);
    assert.equal((await ask(o)).status, 'rate_limited', `the 31st ${o.action}`);
  }
  assert.equal(await status(), 'ready'); assert.equal((await approve(test)).status, 'approved');
});

await group('a revoked, expired, misnamed or unknown certificate gets nothing', {}, async () => {
  const library = base + '/testroot.dylib', sites = {good: goodPort, expired: expiredPort, misnamed: elsewherePort}, to = name => use({url: `https://127.0.0.1:${sites[name]}/login`});
  execFileSync('/usr/bin/clang', ['-dynamiclib', 'tests/testroot.c', '-o', library, '-framework', 'Security', '-framework', 'CoreFoundation', '-lcurl']);
  write('items.json', J([item('Demo', pw, Object.values(sites).map(p => `https://127.0.0.1:${p}`))]));
  const refused = async (name, why) => { const before = sent(); assert.equal((await approve(to(name))).status, 'certificate_not_trusted', why); assert.equal(sent(), before, why + ' got something'); };
  await refused('good', 'an unknown authority');
  // The library makes our own authority trusted in this one process, so what is refused after this is refused for the reason we mean.
  const trusting = (...more) => fenced('/usr/bin/env', 'DYLD_INSERT_LIBRARIES=' + library, `TEST_ROOT=${base}/root.pem`, ...more, trial, at + '/settings.json', 'host', 'serve');
  await restart({}, trusting()); assert.equal((await approve(to('good'))).status, 'sent', 'our own authority is not trusted, so the rest would prove nothing'); assert.equal(sent(), 1);
  await refused('expired', 'an expired certificate'); await refused('misnamed', 'a certificate for another name');
  await restart({}, trusting('TEST_REVOKED=1')); await refused('good', 'a revoked certificate');
  const p = client('use', '--title', 'Demo', '--url', `https://127.0.0.1:${goodPort}/`, '-d', '{"p":"{{password}}"}'), id = await ring(++n), page = await look(id); await post('/api/decide/' + id, me.sign(page.once));
  const r = await p; assert.equal(r.code, 1); assert(r.err.includes('certificate_not_trusted'), r.err); assert.equal(r.out, ''); assert.equal(sent(), 1);
});

await group('the real program knows nothing of the test settings, and won\'t serve as an ordinary user', {start: false}, async () => {
  const real = path.resolve(process.env.REAL || build('app.main')), found = program => ['service_uid', 'root_uid', 'lifetime_ms', 'gap_ms'].filter(k => fs.readFileSync(program).includes(k));
  assert(found(trial).length > 0, 'the trial program doesn\'t contain the names of its settings, so looking for them in the real one proves nothing');
  assert.deepEqual(found(real), [], 'the real program contains names of test settings');
  let r = await run('', fenced(real, 'host', 'serve')); assert.equal(r.code, 77, `host serve as an ordinary user: exit ${r.code} ${r.err}`);
  r = await run('', fenced(real, at + '/settings.json', 'status')); assert.equal(r.code, 2, `it took a settings file: exit ${r.code} ${r.out}${r.err}`); assert.equal(bell.calls.length, 0);
  // Its own settings can't be tried here, so at least they can't change by accident.
  const fixed = Object.fromEntries([...fs.readFileSync('pkg/app/main.blood', 'utf8').matchAll(/^    (\w+): (.+)$/gm)].map(([, k, v]) => [k, v])), folder = 'org.local.vault-approval', [root, state] = [`/Library/PrivilegedHelperTools/${folder}`, `/private/var/db/${folder}`];
  assert.deepEqual(fixed, {root: J(root), state: J(state), service_uid: '457', root_uid: '0', op: J(root + '/op'), lifetime_ms: '180_000', gap_ms: '8_000', pasteboard: '.General',
    plist: J(`/Library/LaunchDaemons/${folder}.plist`), client: J('/usr/local/bin/vault-approval'), lock: J('/private/var/root'), path: J('/usr/bin:/bin:/usr/sbin:/sbin'), program: J(''), port: '7790', outside: '17790'});
  // Two numbers that make no difference that a test could see here: the clipboard stays on this Mac only with 1, and only this clock counts sleep.
  assert(fs.readFileSync('pkg/app/clip.blood', 'utf8').includes('p.prepareForNewContentsWithOptions(1);'), 'a copied password could go to other devices');
  const clock = execFileSync('/usr/bin/python3', ['-I', '-c', 'import time; print(time.CLOCK_MONOTONIC_RAW)']).toString().trim();
  assert(fs.readFileSync('pkg/native/native.blood', 'utf8').includes(`if std.os.target() is .Linux { 7 } else { ${clock} }`), 'the service uses another clock than CLOCK_MONOTONIC_RAW');
});

if (copied) await group('the clipboard clears itself after 60 seconds', {start: false}, async () => { await sleep(copied + 63000 - Date.now()); assert.equal(peek('String(ObjC.deepUnwrap(p.types).length)'), '0'); });

// Every line that every service has logged, in all the groups.
await group('no secret in the service log, notifications, page data, socket or client output, and the log reads as it always did', {start: false}, async () => {
  clean('the service log', everything); const lines = everything.split('\n').filter(Boolean), note = `${lines.length} lines`;
  for (const l of lines) assert.match(l, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ [a-z]+ (-|window|[A-F0-9]{6}) \S.*$/, 'a line of the log looks different from before');
  if (only) return note;
  const site = `http://127.0.0.1:${webPort}`, demo = `Demo | POST ${site}/login`, node = '(node ';   // TAG is the start of the request's id
  for (const want of ['list - names only', 'username - shown | Demo', 'revoke - all windows ended', 'enroll - opened', 'test TAG waiting', 'test TAG approved', 'enroll - a phone was added, and 1 can approve now', 'test TAG notify_failed', `notify - 127.0.0.1:${bellPort} answered 500`,
    `use TAG waiting | ${demo}`, `use TAG sent 200 | ${demo}`, `use TAG denied | ${demo}`, `use TAG expired | ${demo}`, `use TAG cancelled | ${demo}`, `use TAG sent 302 | Demo | POST ${site}/away`, `use TAG certificate_not_trusted | Demo | POST https://127.0.0.1:${noPinPort}/login`,
    `window TAG 15 minutes | Weather Key | GET ${site}/v1/items`, `use window sent 200 | Weather Key | GET ${site}/v1/report`, `give TAG waiting | Demo | password | sign in to the demo ${node}`, `give TAG released | Demo | username, password | test ${node}`, `give window released | Demo | username, password | again ${node}`,
    `give TAG denied | Demo | otp | another field ${node}`, 'create TAG waiting | New One | https://example.org', 'create TAG created | New One | https://example.org', 'create TAG duplicate | NEW ONE | https://example.org'])
    assert(lines.some(l => { const s = l.slice(21).replace(/^([a-z]+) [A-F0-9]{6} /, '$1 TAG '); return want.endsWith(node) ? s.startsWith(want) : s === want; }), `no line of the log reads like "${want}"`);
  return note;
});

console.log(failed ? `integration: ${failed} FAILED` : 'integration: all passed'); process.exit();
