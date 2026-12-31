// Run the same program as host and client, with an attacker between them.
//   node tests/machines.mjs                  everything, on a fresh build
//   node tests/machines.mjs TEXT             only the tests with TEXT in their name
//   TRIAL=PATH node tests/machines.mjs       this program instead of a fresh build. PARTS=1 runs one at a time, TIMES=1 says how long each took
//   TRIAL_CLIENT=PATH                       use a distinct local client program, e.g. an ARM64 test binary under an emulator
//   LINUX=1 TRIAL_LINUX=PATH BOX='-o HostKeyAlias=NAME USER@ADDRESS' node tests/machines.mjs
//     runs the machines on a real Linux box: BOX is what ssh needs to reach it, and TRIAL_LINUX the test program for it. The host, the vault and the phone stay here.
//     There it keeps to one new folder in /tmp, which it removes, and never comes near the real clipboard. Tests that need no real machine are left out.
// Each test has its own host, folder and proxy, so they run at the same time, each worker taking the next one.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, fork, spawn} from 'node:child_process';
import {NodeMachine, account, connection, apiKey, base, b64u, bell, browserCookie, call, clean, computer, fence, forms, got, item, items, local, makePhone, nodeHost, notify, op, passkeys, password, pin, webPort, pin2, proxy, pw, quietPort, readAll, rings, seal, sleep, stolen, token} from './fakes.mjs';
import * as messages from './messages.mjs';
import {openPage} from './page.mjs';

process.chdir(path.join(import.meta.dirname, '..'));
const J = JSON.stringify, uid = process.getuid(), only = process.argv.slice(2).join(' '), linux = Boolean(process.env.LINUX), worker = Boolean(process.env.WORKER);
if (linux && !(process.env.BOX && process.env.TRIAL_LINUX)) { console.error('LINUX=1 also needs BOX and TRIAL_LINUX. The first lines of tests/machines.mjs say what they are.'); process.exit(2); }

// ---- the program under test, and a library that lets a host's clocks jump
const mac = process.platform === 'darwin', preload = mac ? 'DYLD_INSERT_LIBRARIES=' : 'LD_PRELOAD=';
const {TRIAL: trial, CLOCK: clock} = worker ? process.env : {
  TRIAL: path.resolve(process.env.TRIAL || (execFileSync(os.homedir() + '/.blood/bin/blood', ['build', 'trial.main', '-o', base + '/trial'], {env: {...process.env, BLOOD_TOOLCHAIN: '0.0.28'}, stdio: ['ignore', 'ignore', 'inherit']}), base + '/trial')),
  CLOCK: (execFileSync(process.env.CC || 'clang', [...(mac ? ['-dynamiclib'] : ['-fPIC', '-shared']), 'tests/clock.c', '-o', base + '/clock', ...(mac ? [] : ['-ldl'])]), base + '/clock')};

// ---- one test's hosts and computers
let hosts = [], computers = [], others = [], trail = [], folders = 0;
const did = (what, answer) => trail.push(`${what}  ->  ${answer}`.slice(0, 300)), quiet = p => { p.catch(() => {}); return p; };
const until = async (what, test, ms = 8000) => { for (const end = Date.now() + ms; ;) { const r = await test(); if (r) return r; if (Date.now() > end) throw Error(`${typeof what === 'string' ? what : what()} did not happen within ${ms / 1000} s`); await sleep(15); } };
const count = (text, part) => String(text).split(part).length - 1, flip = (b, i) => { const c = Buffer.from(b); c[i] ^= 1; return c; };

/** A host with a fake vault, notifier and phone, behind a proxy. It is called Studio, so that a name written into the program itself shows. */
async function newHost({name = 'Studio', ...settings} = {}) {
  const at = `${base}/${++folders}`, port = await quietPort(), way = await proxy(port), desk = 'h' + folders, origin = `http://localhost:${way.port}`, me = makePhone(origin), wrapping = crypto.randomBytes(32), heard = new Set();
  const h = {at, port, way, origin, me, wrapping, called: name, log: '', direct: {port, headers: {host: `localhost:${way.port}`}}}; hosts.push(h);
  h.write = (file, data, mode = 0o600) => { fs.writeFileSync(`${at}/${file}`, data, {mode}); fs.chmodSync(`${at}/${file}`, mode); };
  h.read = file => fs.existsSync(`${at}/${file}`) ? fs.readFileSync(`${at}/${file}`) : null; h.reads = () => String(h.read('reads') ?? '');
  for (const f of ['/state', '/home']) fs.mkdirSync(at + f, {recursive: true, mode: 0o700});
  h.settings = {root: at, state: at + '/state', service_uid: uid, root_uid: 0, helper: at + '/op', lifetime_ms: 180000, gap_ms: 0, pasteboard: `org.local.bloodpact.test.${process.pid}`, home: at + '/home', ...settings};
  h.write('settings.json', J(h.settings)); h.write('op', op, 0o700); h.write('items.json', J(items)); h.write('vaults.json', J([{id: account, name: 'Main'}])); h.write('wrapping.key', wrapping);
  h.write('clock', Buffer.alloc(24));
  h.write('config.json', J({uid, origin, port, notify, pins: {[`127.0.0.1:${webPort}`]: pin}, name})); h.write('state/account.sealed', seal(wrapping, J(connection())));
  h.write('state/passkeys.json', passkeys([me])); me.cookie = browserCookie(wrapping, me);

  // The clocks. `later` lets seconds pass at once, and `clock` sets what people set. The second is only read when the host starts.
  const jump = (at8, seconds) => { const f = fs.openSync(at + '/clock', 'r+'), b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(seconds)); fs.writeSync(f, b, 0, 8, at8); fs.closeSync(f); }; let passed = 0;
  h.later = seconds => jump(8, passed += seconds); h.clock = seconds => jump(0, seconds);

  h.socket = at + '/state/run/request.sock'; h.over = () => h.daemon.exitCode !== null || h.daemon.signalCode !== null;
  h.start = async () => {
    const [sandbox, ...rest] = fence(), command = ['/usr/bin/env', preload + clock, `TEST_CLOCK=${at}/clock`, trial, at + '/settings.json', 'host', 'serve'];
    const d = h.daemon = spawn(sandbox, [...rest, ...command], {cwd: at + '/state', env: {PATH: '/usr/bin:/bin'}, stdio: ['ignore', 'inherit', 'pipe']});
    d.stderr.on('data', x => { h.log += x; });
    await until(() => `the host's start (it ${h.over() ? `ended with ${d.exitCode ?? d.signalCode}` : 'is running'})`, async () => { if (h.over()) throw Error(`the host ended with ${d.exitCode ?? d.signalCode} while it started`); return fs.existsSync(h.socket) && fetch(origin + '/').then(r => r.ok, () => false); });
    assert(h.read('clock').readBigInt64LE(16) !== 0n, 'the host runs without tests/clock.c, so no time can pass in it. Is it signed, or started by a script?');
  };
  h.running = () => assert(!h.over(), `the host ended by itself with ${h.daemon.exitCode ?? h.daemon.signalCode}`);
  h.stop = async () => { h.running(); h.daemon.told = true; h.daemon.kill(); await until('the end of the host after it was told to stop', h.over, 10000).finally(() => h.daemon.kill('SIGKILL')); fs.rmSync(at + '/state/run', {recursive: true, force: true}); };
  h.restart = async () => { await h.stop(); await h.start(); };

  // Its own agents: the command, and the socket directly.
  h.cli = async (...args) => { const pc = await here(), o = typeof args.at(-1) === 'object' ? args.pop() : {}; await pc.folder(desk); return named('on the host: ', args, pc.run([trial, at + '/settings.json', ...args], {...o, cwd: desk, env: {HOME: at + '/home', PATH: `${pc.node}:/usr/bin:/bin`}})); };
  h.put = async (file, data) => (await here()).write(`${desk}/${file}`, data); h.saved = async file => (await here()).read(`${desk}/${file}`); h.remove = async file => (await here()).remove(`${desk}/${file}`);
  h.ask = (o, {secret = false} = {}) => { const s = net.connect(h.socket), p = quiet(readAll(s).then(b => { if (!secret) clean('the socket\'s reply', b); did('the host\'s own agent asks ' + J(o).slice(0, 120), String(b).slice(0, 100)); return JSON.parse(b); })); s.on('error', () => {}); s.write(J(o) + '\n'); p.leave = () => s.destroy(); return p; };

  // Its phone. Every notification has to be asked for by a test, so one that shouldn't be there fails it.
  const mine = r => r.link.startsWith(origin + '/'); h.unheard = () => rings.filter(r => mine(r) && !heard.has(r));
  h.ring = async (words, ms) => { const r = await until(() => `a notification with "${words}" (there were: ${rings.filter(mine).map(r => r.title).join(' / ') || 'none'})`, () => h.unheard().find(r => r.title.includes(words)), ms); heard.add(r); return {title: r.title, message: r.message, id: r.link.split('/').pop()}; };
  h.look = async id => { const r = await fetch(origin + '/api/request/' + id, {headers: {cookie: me.cookie}}), t = await r.text(); clean('the page\'s data', t); assert.equal(r.status, 200, 'the page can\'t open the request: ' + t); return JSON.parse(t); };
  h.decide = async (id, body) => { const r = await fetch(origin + '/api/decide/' + id, {method: 'POST', headers: {origin, cookie: me.cookie}, body: J(body)}); await r.text(); did('the phone answers ' + body.decision, r.status); return r.status; };
  h.yes = async (r, minutes = 0) => { const g = await h.look(r.id); assert.equal(await h.decide(r.id, me.sign(minutes ? g.window : g.once)), 200, 'the approval was refused'); };
  h.no = async r => assert.equal(await h.decide(r.id, {decision: 'deny'}), 200);
  h.page = r => openPage(`${origin}/a/${r.id}`, me);
  /** Asks something that needs the phone and says yes on it. `who` is the host itself or a machine. Every notification has the name of who asks in its title. */
  h.approved = async (who, o, minutes, how) => { const p = who.ask(o, how); await h.yes(await h.ring(who.called), minutes); return p; };
  h.denied = async (who, o) => { const p = who.ask(o); await h.no(await h.ring(who.called)); assert.equal((await p).status, 'denied'); };

  h.invite = async (who = 'Linux box') => { const r = await h.cli('invite', who); assert.equal(r.code, 0, r.err); const [, address, code] = /bloodpact join (\S+) --code (\S+)/.exec(r.out) ?? assert.fail(`"invite" printed no join command: ${r.out}${r.err}`); assert.equal(address, origin); return code; };
  h.removed = async who => { const r = await h.cli('remove', who); assert.equal(r.code, 0, r.err); await h.ring('can no longer ask'); };
  /** A machine in node that has joined. */
  h.joined = async (who = 'Linux box', m = new NodeMachine(way)) => { const p = m.join(await h.invite(who)); await h.yes(await h.ring('Let a new computer join?')); assert.equal((await p).status, 'joined'); m.called = who; return m; };
  h.members = async () => (await h.cli('machines')).out;
  /** Whether one line of the log has all of these words in it, in any order. */
  h.says = (...words) => h.log.split('\n').some(l => words.every(w => l.toLowerCase().includes(w.toLowerCase())));
  await h.start(); return h;
}
const named = (where, args, p) => { p.then(r => did(where + args.join(' ').slice(0, 120), `${r.code ?? r.signal}, printed ${J(r.out.slice(0, 80))} and ${J(r.err.slice(0, 120))}`), e => did(where + args.join(' ').slice(0, 120), e.message)); return p; };

let hostComputer; const here = () => hostComputer ??= computer({prefix: fence()});   // where the hosts' own commands run
/** Clients may run locally or on a remote Linux computer over the forwarded test ports. */
async function newComputer(...near) {
  const pc = await computer(linux ? {ssh: process.env.BOX.split(' '), ports: near.map(h => h.way?.port ?? h.port)} : {prefix: fence()}); computers.push(pc);
  pc.trial = process.env.TRIAL_CLIENT ? path.resolve(process.env.TRIAL_CLIENT) : trial;
  if (linux) {
    pc.trial = pc.base + '/trial'; await pc.write('trial', fs.readFileSync(process.env.TRIAL_LINUX), 0o700);
  }
  if (pc.linux) {
    await pc.folder('run');
    // A desktop and a clipboard that stand in for the real ones, which a test must not reach. It keeps what it was given and how.
    await pc.socket('run/wayland-1');
    await pc.write('bin/wl-copy', '#!/bin/sh\necho "$@" >> "$HOME/clip.args"\ncase "$*" in *clear*) ;; *) cat > "$HOME/clip" ;; esac\n', 0o700);
    await pc.write('bin/wl-paste', '#!/bin/sh\ncat "$HOME/clip"\n', 0o700);
  }
  return pc;
}
/** A user on that computer, with a folder of their own as home. Nothing has joined yet. */
async function newMachine(pc, user = 'm' + ++folders) {
  const home = `${pc.base}/${user}`, folder = pc.linux ? '.config/bloodpact' : 'Library/Application Support/bloodpact', m = {pc, home, folder, file: `${user}/${folder}/host.json`};
  await pc.folder(pc.linux ? user : `${user}/Library/Application Support`);
  await pc.write(user + '.json', J({root: pc.base + '/none', state: pc.base + '/none/state', service_uid: 457, root_uid: 0, helper: pc.base + '/none/op', doorbell: 'http://127.0.0.1:9', lifetime_ms: 180000, gap_ms: 0, pasteboard: `org.local.bloodpact.test.${process.pid}`, home}));
  const env = {HOME: home, PATH: `${pc.base}/bin:${pc.node}:/usr/bin:/bin`, ...(pc.linux && {XDG_CONFIG_HOME: home + '/.config', XDG_CACHE_HOME: home + '/.cache', XDG_DATA_HOME: home + '/.local/share', XDG_STATE_HOME: home + '/.local/state', XDG_RUNTIME_DIR: pc.base + '/run', WAYLAND_DISPLAY: 'wayland-1'})};
  m.command = [pc.trial, `${pc.base}/${user}.json`]; m.start = (command, o) => named(`on ${user}: `, command.slice(command.lastIndexOf(m.command[1]) + 1), pc.run(command, {cwd: user, env, ...o}));
  m.run = (...args) => { const o = typeof args.at(-1) === 'object' ? args.pop() : {}; return m.start([...m.command, ...args], o); };
  /** Its private files, wherever it keeps them. */
  m.files = async () => (await pc.files(user)).filter(f => f.file.startsWith(folder)); m.read = file => pc.read(`${user}/${file}`); m.write = (file, data, mode) => pc.write(`${user}/${file}`, data, mode);
  m.remove = file => pc.remove(`${user}/${file}`);
  m.join = (h, code) => m.run('join', h.origin ?? h.site, '--code', code); return m;
}
/** The program as a machine that has joined, approved on the phone. */
async function joined(h, pc, who = 'Linux box') { const m = await newMachine(pc), p = m.join(h, await h.invite(who)); await h.yes(await h.ring('Let a new computer join?')); const r = await p; assert.equal(r.code, 0, `it didn't join: ${r.out}${r.err}`); m.called = who; return m; }

// ---- what is asked in most tests
const use = (more = {}) => ({action: 'use', title: 'Demo', url: local + '/login', method: 'POST', headers: '[["Content-Type","application/json"]]', body: '{"username":"{{username}}","password":"{{password}}"}', ...more});
const giving = (more = {}) => ({action: 'give', title: 'Demo', fields: 'password', purpose: 'sign in', ...more}), voice = giving({title: 'Weather Key', fields: 'credential'}), door = giving({title: 'Door', fields: 'Alarm PIN'}), test = {action: 'test'}, status = {action: 'status'}, list = {action: 'list'};
const username = {action: 'username', title: 'Demo'}, create = (title, more = {}) => ({action: 'create', title, website: 'https://example.org', username: 'demo', password: 'agent-made', ...more}), secret = {secret: true};
const refused = r => assert(!['ready', 'given', 'sent', 'approved', 'created', 'joined', 'listed', 'username', 'revoked'].includes(r.status) && !r.values, 'it was answered with ' + J(r).slice(0, 200));
const failed = (r, why) => { assert(r.code !== 0, `${why}: it ended well and printed ${J(r.out)}`); assert.equal(r.out, '', why); assert(r.err.trim(), why + ', and it said nothing about it'); };
const landed = 'cat > landed', give = (title, field, ...more) => ['give', '--title', title, '--field', field, '--for', 'sign in', '--', 'sh', '-c', landed, ...more];

const tests = [], group = (name, run) => tests.push({name, run, real: true}), nodeOnly = (name, run) => tests.push({name, run, real: false});   // the second kind needs no real machine

// ============ joining ============

group('a new computer joins, from the invite to its first question', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await newMachine(pc), invited = await h.cli('invite', 'Linux box'); assert.equal(invited.code, 0, invited.err);
  assert.match(invited.out + invited.err, /\b(10|ten) minutes/);
  const [, address, code] = /bloodpact join (\S+) --code (\S+)/.exec(invited.out) ?? assert.fail('no join command in ' + invited.out); assert.equal(address, h.origin); assert.match(code, /^1[\w-]{43}$/);
  // It must work whatever the user's umask is, and still be private.
  const p = m.start(['/bin/sh', '-c', 'umask 0; exec "$@"', 'sh', ...m.command, 'join', address, '--code', code]), r = await h.ring('Let a new computer join?');
  // The computer itself shows the characters before anyone is asked to say yes, and they are those of the key that it really used.
  const characters = messages.check(h.way.seen.at(-1).body.subarray(0, 32)); await until('the eight characters on the new computer', () => p.text().includes(characters), 2000);
  const page = await h.page(r), text = page.text(), [one, two] = characters.split('-');
  assert.deepEqual(text.split('\n').slice(1, 2), ['Linux box'], text); assert(text.includes('Type\nNew computer'), text); assert.match(text, RegExp(`\\b${one}\\W+${two}\\b`));
  assert(text.includes('Must match the new computer\'s own screen'), text);
  assert.match(text, /names/); assert.match(text, /usernames/); assert.match(text, /Any login/); assert(!text.includes('Name used before'), 'it warns about a name that is new');
  assert(!/Test approval/.test(text), text); assert(!text.includes(code.slice(1, 23)), 'the page shows the code');
  await page.tap('Approve'); const done = await p; page.close(); assert.equal(done.code, 0, done.out + done.err);

  const files = await m.files(), saved = JSON.parse(await m.read(m.folder + '/host.json')); assert(files.length <= 2, 'left behind: ' + J(files));
  for (const f of files) assert.equal(f.mode, 0o600, `${f.file} can be read by others`);
  assert.equal(saved.name, 'Linux box'); assert.equal(saved.address, h.origin); for (const f of files) assert(!String(await m.read(f.file)).includes(code.slice(1, 23)), 'the code was kept in ' + f.file);
  const list = JSON.parse(h.read('state/machines.json')), key = b64u(h.way.seen.at(-1).body.subarray(0, 32)); assert.equal(fs.statSync(h.at + '/state/machines.json').mode & 0o777, 0o600);
  assert.equal(list.v, 1); assert.equal(list.machines.length, 1); assert.deepEqual([list.machines[0].name, list.machines[0].key], ['Linux box', key]);
  assert(Math.abs(list.machines[0].added - Date.now() / 1000) < 60);

  const before = await h.members(); assert.match(before, /Linux box/); const first = await m.run('status'); assert.equal(first.code, 0, first.err); assert.equal(first.out, 'ready\n');
  assert.equal(first.err, '');
  assert.notEqual(await h.members(), before, '"machines" doesn\'t say that it was used');
  assert(h.says('invite', 'Linux box'), h.log); assert(h.says('join', 'Linux box', characters), 'no line in the log about the join with its characters: ' + h.log);
  assert(!h.log.includes(code.slice(1, 23)), 'the code is in the log');
  // The code has done its work.
  failed(await (await newMachine(pc)).join(h, code), 'the same code a second time');
});

const TERMINAL = `import os,pty,select,sys,time
pid,fd=pty.fork()
if pid==0: os.execv(sys.argv[2],sys.argv[2:])
typed=False; heard=False; start=time.time()
while True:
    ready=select.select([fd],[],[],.4)[0]
    if ready:
        try: b=os.read(fd,4096)
        except OSError: break
        if not b: break
        heard=True; sys.stdout.buffer.write(b); sys.stdout.flush()
    elif not typed and (heard or time.time()-start>4): typed=True; os.write(fd,sys.argv[1].encode()+b"\\n")
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid,0)[1]))`;
group('without --code it asks for it, and doesn\'t show what is typed', async () => {
  const h = await newHost(), m = await newMachine(await newComputer(h)), code = await h.invite(), p = m.start(['/usr/bin/python3', '-I', '-c', TERMINAL, code, ...m.command, 'join', h.origin]);
  await h.yes(await h.ring('Let a new computer join?')); const r = await p; assert.equal(r.code, 0, r.out + r.err); assert.match(r.out, /code/i);
  assert(!r.out.includes(code.slice(0, 10)), 'the code was shown: ' + r.out);
  assert.equal((await m.run('status')).out, 'ready\n');
});

group('a code works for ten minutes, only with the host that made it, and wrong ones don\'t cancel it', async () => {
  const h = await newHost(), other = await newHost(), pc = await newComputer(h, other), m = await newMachine(pc), posts = way => way.seen.filter(x => x.method !== 'GET').length;
  let code = await h.invite('Old'); h.later(601); failed(await m.join(h, code), 'a code of ten minutes ago');
  code = await h.invite(); h.later(560); let sent = posts(h.way);
  // The machine sees that it isn't talking to the host that made the code, and sends nothing: the wrong address, a changed route, and a code with a mistake in it.
  failed(await m.join(other, code), 'a code for another host'); assert.equal(posts(other.way), 0, 'it sent something to a host that didn\'t make the code');
  h.way.asked = x => { x.to = other.port; x.headers.host = `localhost:${other.way.port}`; }; failed(await m.join(h, code), 'a code, with the route changed to another host'); h.way.asked = null;
  for (const [why, bad] of [['a letter short', code.slice(0, -1)], ['a letter long', code + 'A'], ['of another version', '2' + code.slice(1)], ['with a letter changed in its second half', code.slice(0, 30) + (code[30] === 'A' ? 'B' : 'A') + code.slice(31)], ['that is no code', 'hello']]) failed(await m.join(h, bad), 'a code ' + why);
  assert.equal(posts(h.way), sent, 'it sent something although the code didn\'t fit the host');
  // Codes with the right host and a wrong secret get as far as the host. Neither a person's mistake nor a flood of guesses ends the invite.
  const [first] = code.slice(1); failed(await m.join(h, '1' + (first === 'A' ? 'B' : 'A') + code.slice(2)), 'a code with a wrong secret');
  const guesser = new NodeMachine(h.way); for (let i = 0; i < 40; i++) { await guesser.meet(); refused(await guesser.ask({action: 'join', secret: b64u(crypto.randomBytes(16))})); }
  assert.equal(h.unheard().length, 0); const p = m.join(h, code); await h.yes(await h.ring('Let a new computer join?')); assert.equal((await p).code, 0);
  // One invite at a time: a newer one replaces the older.
  const older = await h.invite('One'), newer = await h.invite('Two'), n = new NodeMachine(h.way); refused(await n.join(older)); const joining = n.join(newer); await h.yes(await h.ring('Let a new computer join?'));
  assert.equal((await joining).status, 'joined');
});

nodeOnly('an invite belongs to the first key that uses it, which may try again until it ends', async () => {
  const h = await newHost({lifetime_ms: 1500}), code = await h.invite(), first = new NodeMachine(h.way), thief = new NodeMachine(h.way);
  let p = first.join(code), r = await h.ring('Let a new computer join?'); refused(await thief.join(code)); assert.equal((await p).status, 'expired');
  refused(await thief.join(code)); assert.equal(h.unheard().length, 0, 'the phone rang for another key');
  p = first.join(code); r = await h.ring('Let a new computer join?'); assert.equal((await h.look(r.id)).check, messages.check(first.key)); refused(await thief.join(code)); await h.yes(r);
  assert.equal((await p).status, 'joined');
  refused(await thief.join(code)); assert.equal((await first.ask(status)).status, 'ready'); refused(await thief.ask(status)); assert.equal(count(await h.members(), 'Linux box'), 1);
  // The owner's "no" is a no, and after a restart there is no invite.
  const no = new NodeMachine(h.way); p = no.join(await h.invite('Tablet')); await h.no(await h.ring('Let a new computer join?')); assert.equal((await p).status, 'denied');
  assert(!(await h.members()).includes('Tablet')); refused(await no.ask(status)); const lost = await h.invite('Tablet'); await h.restart(); refused(await no.join(lost));
  assert.equal((await first.ask(status)).status, 'ready');
  // Two at the same moment: one is let through.
  const next = await h.invite('Laptop'), both = [new NodeMachine(h.way), new NodeMachine(h.way)], answers = both.map(m => m.join(next)); await h.yes(await h.ring('Let a new computer join?'));
  const said = (await Promise.all(answers)).map(a => a.status); assert.equal(said.filter(s => s === 'joined').length, 1, J(said));
});

group('a join whose answer was lost is finished by running it again, without Face ID', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await newMachine(pc), code = await h.invite(); let lost = false, p = m.join(h, code), r = await h.ring('Let a new computer join?');
  h.way.told = (x, reply) => lost ? null : reply;
  // Killed while the phone was ringing: nothing is left to approve, and the next try is the same machine.
  const characters = (await h.look(r.id)).check; await p.kill('SIGKILL'); await p; await until('the end of the request', async () => await h.decide(r.id, {decision: 'maybe'}) === 404);
  p = m.join(h, code); r = await h.ring('Let a new computer join?'); assert.equal((await h.look(r.id)).check, characters, 'it made another key');
  lost = true; await h.yes(r); const cut = await p; failed({...cut, out: ''}, 'a join without an answer'); assert.match(cut.err, /same command again/); h.way.told = null;
  for (const f of await m.files()) assert.equal(f.mode, 0o600, f.file + ' can be read by others'); assert.equal(count(await h.members(), 'Linux box'), 1); const s = await m.run('status');
  assert(s.code !== 0 || s.out === 'ready\n');
  const again = await m.join(h, code); assert.equal(again.code, 0, again.out + again.err); assert.equal(h.unheard().length, 0, 'it rang again'); assert.equal((await m.run('status')).out, 'ready\n');
  assert.equal(count(await h.members(), 'Linux box'), 1);
  const files = await m.files(), seed = JSON.parse(await m.read(m.folder + '/host.json')).seed;
  assert.equal((await Promise.all(files.map(f => m.read(f.file)))).filter(b => String(b).includes(seed)).length, 1, 'its key is in two files: ' + J(files));
});

group('each invite gets a key of its own, and the computer shows its characters while it waits', async () => {
  const h = await newHost(), m = await newMachine(await newComputer(h)), left = async () => (await m.files()).map(f => f.file.split('/').pop()).filter(f => f !== 'clock.json');
  const once = async () => { const p = m.join(h, await h.invite()), r = await h.ring('Let a new computer join?'); return [p, r, (await h.look(r.id)).check]; };
  const [p, , first] = await once(); await p.kill('SIGKILL'); await p; assert.deepEqual(await left(), ['joining.json']);
  // Whoever saw the first key has had no time to look for one with the same characters.
  const [q, r, second] = await once(); assert.notEqual(second, first, 'the key of an earlier invite was used again');
  // The join may be an agent's, so the owner can look in a terminal of their own.
  const s = await m.run('status'); failed(s, 'a computer that is still joining'); assert(s.err.includes(second), s.err); assert(s.err.includes(h.origin), s.err);
  await h.no(r); failed(await q, 'a join that was refused'); assert.deepEqual(await left(), [], 'after a "no" its key is still there');
  assert(!(await m.run('status')).err.includes(second)); const [t, u, third] = await once(); assert(![first, second].includes(third)); await h.yes(u); assert.equal((await t).code, 0); assert.deepEqual(await left(), ['host.json']);
});

nodeOnly('names are ordinary text, no two alike, and the phone says if a different computer had one before', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), invite = async who => (await h.cli('invite', who)).code;
  for (const bad of ['', '   ', '...', '-', 'a'.repeat(31), 'two\nlines', 'a\tb', 'a\u202eb', 'Studio', 'STU-DIO', 'Studіo', 'Ｓtudio', 'Studioㅤ', 'ㅤ', 'Stud1o', 'Lіnux box', 'Línux b0x', 'Linux box', 'linux BOX', 'Linux-box', 'linuxbox.']) assert.notEqual(await invite(bad), 0, `${J(bad)} was accepted as a name`);
  for (const good of ['a'.repeat(30), 'Büro 2', "Ada's laptop", 'Linux box 2']) assert.equal(await invite(good), 0, `${J(good)} was refused as a name`);
  assert.match((await h.cli('invite', 'linux box')).err, /bloodpact remove/, 'it doesn\'t say what to do if it is the same computer');
  const warns = async (m, who) => { const p = m.join(await h.invite(who)), r = await h.ring('Let a new computer join?'), page = await h.page(r), text = page.text(); page.close(); assert(text.includes(messages.check(m.key).slice(0, 4)), text); await h.yes(r); assert.equal((await p).status, 'joined'); return text.includes("Name used before. Deny if you didn't just start this yourself."); };
  await h.removed('LINUX-BOX'); refused(await a.ask(status)); h.later(301);
  assert.equal(await warns(new NodeMachine(h.way), 'linux box'), true, 'another computer took the name and the phone doesn\'t say so'); await h.removed('linux box');
  const c = new NodeMachine(h.way); assert.equal(await warns(c, 'Laptop'), false); await h.removed('Laptop');
  assert.equal(await warns(c, 'laptop'), false, 'the same computer came back and the phone calls it a different one');
  assert.notEqual((await h.cli('remove', 'Nobody')).code, 0); assert.notEqual((await h.cli('remove', 'Studio')).code, 0, 'the host removed itself'); assert.equal((await h.ask(status)).status, 'ready');
  await h.restart(); h.later(301); assert.equal(await warns(new NodeMachine(h.way), 'Linux box'), true, 'after a restart it has forgotten who had the name');
});

nodeOnly('at most 16 machines, in a file anyone can read back', async () => {
  const h = await newHost(), all = Array.from({length: 16}, () => new NodeMachine(h.way)); await h.stop();
  h.write('state/machines.json', J({v: 1, machines: all.map((m, i) => ({name: 'Box ' + i, key: b64u(m.key), added: 1766000000, used: 0})), removed: []})); await h.start();
  for (const i of [0, 15]) { await all[i].meet(); assert.equal((await all[i].ask(status)).status, 'ready'); } assert.notEqual((await h.cli('invite', 'One more')).code, 0, 'a seventeenth was invited');
  const said = await h.members(); for (let i = 0; i < 16; i++) assert(said.includes('Box ' + i)); await h.removed('Box 7'); assert.equal((await h.cli('invite', 'One more')).code, 0);
  const list = JSON.parse(h.read('state/machines.json')); assert.equal(list.machines.length, 15); assert.deepEqual(list.removed, [{name: 'Box 7', key: b64u(all[7].key)}]);
});

// ============ everyday use ============

group('every command gives the same on a machine as on the host', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await joined(h, pc), url = local + '/login', body = '{"username":"{{username}}","password":"{{password}}"}', results = [];
  const host = {called: 'Studio', run: h.cli, landed: () => h.saved('landed'), clear: () => h.remove('landed')}, box = {called: 'Linux box', run: m.run, landed: () => m.read('landed'), clear: () => m.remove('landed')};
  const env = ['give', '--title', 'Demo', '--for', 'sign in', '--env', 'P=password', '--env', 'U=username', '--', 'sh', '-c', 'printf "%s %s" "$U" "$P" > landed; echo "$P"; exit 7'];
  const asked = [['status'], ['list'], ['list', 'weather'], ['list', 'zebra'], ['username', '--title', 'Demo'], ['username', '--title', 'Nobody'], ['username', '--title', 'Weather Key'], give('Demo', 'nope'), give('Nobody', 'password'), ['use', '--title', 'Demo', '--url', 'https://other.example/', '-d', body], ['use', '--title', 'No Site', '--url', url, '-d', body], ['give', '--title', 'Demo'],
    ['yes', ...give('Demo', 'password')], ['yes', ...env], ['yes', 'use', '--title', 'Demo', '--url', url, '-i', '-H', 'X-A: b', '-d', body], ['yes', 'use', '--title', 'Weather Key', '--url', local + '/missing', '-H', 'x-api-key: {{credential}}'], ['no', 'test'], ['yes', 'test'], 'later',
    ['yes', 'create', '--title', 'New from ', '--website', 'https://example.org', '--username', 'demo', {input: 'agent-made'}], ['yes', 'create', '--title', 'Demo', '--website', 'https://example.org', '--username', 'demo', {input: 'agent-made'}], ['no', ...give('Door', 'Alarm PIN')], ['revoke'], ['nonsense']];
  for (const command of asked) {
    if (command === 'later') { h.later(301); continue; }   // six prompts in five minutes is the most
    const phone = ['yes', 'no'].includes(command[0]) && command[0], args = command.slice(phone ? 1 : 0), did = [];
    for (const who of [host, box]) {
      const own = args.map(a => a === 'New from ' ? a + who.called : a), n = got.length, p = who.run(...own); if (phone) { const r = await h.ring(who.called); await (phone === 'yes' ? h.yes(r) : h.no(r)); }
      const {code, out, err} = await p, left = await who.landed(); await who.clear();
      did.push({code, out, err: err.replace(/^date: .*\n/m, ''), landed: left && String(left), sent: got.slice(n).map(({headers: {'content-length': _, ...headers}, ...g}) => ({...g, headers}))});
    }
    assert.deepEqual(did[1], did[0], `"${args.join(' ').slice(0, 100)}" gives something else on the machine (first) than on the host`); results.push(did[1]);
  }
  const [say, all, voices, zebra, name] = results; assert.equal(say.out, 'ready\n'); assert(all.out.includes('"Demo"  login')); assert.equal(voices.out, '"Weather Key"  api credential\n');
  assert.equal(zebra.code, 1); assert.equal(name.out, 'someone\n');
  assert.deepEqual(results.filter(r => r.landed).map(r => r.landed), [password, 'someone ' + password]); assert.equal(results[13].code, 7); assert(results[13].out.includes('[hidden]'));
  assert.equal(JSON.parse(results[14].sent[0].body).password, password); assert(results[14].out.startsWith('welcome')); assert.equal(results[15].code, 22);
  const made = JSON.parse(h.read('items.json')).filter(i => i.title.startsWith('New from'));
  assert.deepEqual(made.map(i => [i.title, i.fields.map(f => f.value).join()]), [['New from Studio', 'demo,agent-made'], ['New from Linux box', 'demo,agent-made']]);
  // A reply that goes to a file lands in the machine's own.
  const p = m.run('use', '--title', 'Demo', '--url', url, '-o', 'reply', '-d', body); await h.yes(await h.ring('Linux box')); assert.equal((await p).code, 0); const reply = await m.read('reply');
  clean('the saved reply', reply); assert(String(reply).startsWith('welcome'));
  // A big question with a file in it, and a big reply: both arrive whole.
  h.later(301); const text = 'é'.repeat(30000), big = J({password: '{{password}}', text}), replies = []; await m.write('big', big); await h.put('big', big);
  for (const who of [host, box]) { const p = who.run('use', '--title', 'Demo', '--url', local + '/big', '-d', '@big'); await h.yes(await h.ring(who.called)); const r = await p; assert.equal(r.code, 0, r.err); const sent = JSON.parse(got.at(-1).body); assert(sent.password === password && sent.text === text, 'the site got another body'); assert.equal(r.out.length, 5 << 20); replies.push(r.out); }
  assert(replies[0] === replies[1], 'the big reply came out different');
  if (pc.linux) {
    h.later(301); const clip = m.run('give', '--title', 'Demo', '--for', 'sign in', '--clipboard'); await h.yes(await h.ring('Linux box')); const r = await clip; assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
    assert.equal(String(await m.read('clip')), password); clean('what wl-copy was called with', await m.read('clip.args'));
  }
  return `${results.length} commands`;
});

nodeOnly('the phone names the machine and the type in every request', async () => {
  const h = await newHost(), box = await h.joined('Linux box'), asked = [giving(), use(), create('New One'), test];
  for (const who of [box, h]) for (const o of asked) {
    const p = who.ask(o), r = await h.ring(who.called), page = await h.page(r), text = page.text(), lines = text.split('\n'), row = name => lines[lines.indexOf(name) + 1], where = `${o.action} from ${who.called}: `;
    assert(r.title.includes(who.called), where + r.title); assert.equal(lines[1], o.title ?? 'Approval test', where + text);
    assert.equal(row('Type'), {give: 'Release', use: 'Web request', create: 'New login', test: 'Test'}[o.action], where + text); assert.equal(row(o.action === 'give' ? 'Goes to' : 'From'), who.called, where + text);
    assert.deepEqual(page.buttons(), ['give', 'use'].includes(o.action) ? ['Approve', 'Approve for 15 minutes', 'Deny'] : ['Approve', 'Deny']);
    if (o.action === 'use') assert.equal(row('Goes to'), new URL(o.url).origin, where + text);
    assert(o.action === 'give' || !/can no longer|before/.test(text), text); page.close(); await h.no(r); assert.equal((await p).status, 'denied');
  }
});

group('the host\'s own agents and two machines wait at the same time, and each gets its own answer', async () => {
  const h = await newHost(), pc = await newComputer(h), box = await joined(h, pc), laptop = await h.joined('Laptop'), orders = [['Studio', 'Linux box', 'Laptop'], ['Laptop', 'Studio', 'Linux box'], ['Linux box', 'Laptop', 'Studio']];
  for (const order of orders) {
    const own = h.ask(giving(), secret), theirs = laptop.ask(door), real = box.run(...give('Weather Key', 'credential')), answers = {'Studio': async () => (await own).values?.password, 'Laptop': async () => (await theirs).values?.['Alarm PIN'], 'Linux box': async () => { assert.equal((await real).code, 0); return String(await box.read('landed')); }};
    const right = {'Studio': password, 'Laptop': pin2, 'Linux box': apiKey}, asked = {}; for (const who of order) asked[who] = await h.ring(who);
    for (const who of order) { await h.yes(asked[who]); assert.equal(await answers[who](), right[who], `approved in the order ${order}: ${who} got something else`); }
  }
  // The same login for two of them: each page says that the other one waits, and nothing about who waits for something else.
  h.later(301);
  const p = [box.run(...give('Demo', 'password')), laptop.ask(giving()), h.ask(voice)], [a, b, c] = [await h.ring('Linux box'), await h.ring('Laptop'), await h.ring('Studio')], text = async r => { const page = await h.page(r); page.close(); return page.text(); };
  assert((await text(a)).includes('Laptop'), 'it doesn\'t say that Laptop waits for the same login:\n' + await text(a));
  assert((await text(b)).includes('Linux box'), 'it doesn\'t say that Linux box waits for the same login'); assert(!/Laptop|Linux box/.test(await text(c)), 'it names machines that wait for another login');
  // Face ID for one of them doesn't count for the other, although it's the same login and field.
  const [one, two] = [await h.look(a.id), await h.look(b.id)];
  for (const [r, g] of [[a, two], [b, one]]) for (const challenge of [g.once, g.window]) assert.equal(await h.decide(r.id, h.me.sign(challenge)), 403, 'an approval for another machine was accepted');
  // Busy is only for a machine that has a request there itself.
  const busy = await box.run('test'); failed(busy, 'a second request from the same machine'); assert.match(busy.err, /busy/); assert.equal((await laptop.ask(test)).status, 'busy');
  assert.equal((await h.ask(test)).status, 'busy'); const third = await h.joined('Third'); assert.equal((await h.approved(third, test)).status, 'approved');
  for (const r of [a, b, c]) await h.no(r); failed(await p[0], 'a request that was denied'); assert.equal((await p[1]).status, 'denied'); assert.equal((await p[2]).status, 'denied');
});

nodeOnly('15 minutes for one machine are not for another, and each ends its own', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), b = await h.joined('Laptop'), again = async (who, o = giving()) => assert.match((await who.ask(o, secret)).status, /^(given|sent)$/);
  assert.equal((await h.approved(a, giving(), 15)).status, 'given'); assert.equal((await h.approved(a, use(), 15)).status, 'sent'); await again(a); await again(a, use({url: local + '/second'}));
  await h.denied(a, giving({fields: 'password\notp'}));
  for (const who of [b, h]) for (const o of [giving(), use()]) await h.denied(who, o);
  assert.equal((await h.approved(b, giving(), 15)).status, 'given'); assert.equal((await h.approved(h, giving(), 15, secret)).status, 'given'); await again(b); await again(h);
  assert.equal((await a.ask({action: 'revoke'})).status, 'revoked'); await h.denied(a, giving()); await again(b); await again(h);
  h.later(301); assert.equal((await h.approved(a, giving(), 15)).status, 'given'); assert.equal((await h.ask({action: 'revoke'})).status, 'revoked'); for (const who of [a, b, h]) await h.denied(who, giving());
  assert.equal((await h.approved(a, giving(), 15)).status, 'given'); h.later(1202); await h.denied(a, giving());
});

nodeOnly('every machine has its own limits, and four questions at once', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), b = await h.joined('Laptop'), times = async (n, who, o, want) => { for (let i = 1; i <= n; i++) assert.equal((await who.ask(o)).status, want, `${o.action}, number ${i}`); };
  for (let i = 0; i < 6; i++) assert.equal((await h.approved(a, test)).status, 'approved'); await times(1, a, test, 'rate_limited'); assert.equal((await h.approved(b, test)).status, 'approved');
  assert.equal((await h.approved(h, test)).status, 'approved');
  for (const [o, want] of [[username, 'username'], [list, 'listed']]) { await times(30, a, o, want); await times(1, a, o, 'rate_limited'); await times(1, b, o, want); await times(1, h, o, want); }
  // Four that take a while, and a fifth. The others don't notice.
  h.later(301); h.write('slow-list', '0.7'); const four = Array.from({length: 4}, () => a.ask(list)); await sleep(300); assert.equal((await a.ask(status)).status, 'busy'); const from = Date.now();
  assert.equal((await b.ask(status)).status, 'ready'); assert.equal((await h.ask(status)).status, 'ready'); assert(Date.now() - from < 600);
  assert.deepEqual((await Promise.all(four)).map(r => r.status), Array(4).fill('listed')); await times(1, a, status, 'ready');
  // At most 300 questions of any kind in five minutes, and then again.
  h.later(301); const direct = new NodeMachine(h.direct, a.seed); await direct.meet(); await direct.ask(status); let n = 1; while (n < 400 && (await direct.ask(status)).status === 'ready') n++;
  assert(n >= 290 && n <= 300, `it answered ${n} questions in five minutes`);
  assert.equal((await b.ask(status)).status, 'ready'); assert.equal((await h.ask(status)).status, 'ready'); h.later(602); assert.equal((await direct.ask(status)).status, 'ready');
});

nodeOnly('a machine that hits a short-term limit stops before touching the vault', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), b = await h.joined('Laptop'), calls = () => String(h.read('calls') ?? '').split('\n').filter(Boolean), nope = giving({fields: 'nope'});
  const without = async (why, all, want) => { const n = calls().length; for (const o of all) assert.equal((await a.ask(o)).status, want, `${why}: ${o.action}`); assert.equal(calls().length, n, why + ': the vault was read all the same'); };
  for (let i = 0; i < 30; i++) assert.equal((await a.ask(nope)).status, 'missing_field'); assert.equal(calls().length, 60); await without('after thirty that led to nothing', [nope, use(), giving({title: 'Nobody'})], 'rate_limited');
  assert.equal(count(h.log, 'give - missing_field | Linux box | Demo | nope |'), 30, h.log);
  // What can only be refused is refused without a look.
  h.later(301); const p = a.ask(giving()), r = await h.ring('Linux box'); await without('while one waits', [voice, use(), door], 'busy'); await h.no(r); await p;
  for (let i = 0; i < 5; i++) await h.denied(a, test); await without('after six prompts', [door, use()], 'rate_limited');
  h.later(301);
  for (const who of [a, b, h]) { assert.equal((await who.ask(list)).status, 'listed'); assert.equal((await who.ask(username)).status, 'username'); }
});

nodeOnly('text that would cover the page, or fill the log, is refused', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), from = h.log.length, pile = 'x' + '\u0301\u0308'.repeat(200);
  for (const o of [{purpose: pile}, {purpose: 'ᄒ'.repeat(5000)}, {fields: pile}, {title: pile}]) assert.equal((await a.ask(giving(o))).status, 'invalid', J(o).slice(0, 60)); assert.equal(h.log.length, from);
  await h.denied(a, giving({purpose: 'für Zoë, tiếng Việt, नमस्ते दुनिया, 한국어 🇩🇪'}));
});

// ============ removing and leaving ============

group('"remove" ends a machine\'s waiting request and 15 minutes at once, and tells the phone', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await joined(h, pc), b = await h.joined('Laptop'); let p = m.run(...give('Demo', 'password')); await h.yes(await h.ring('Linux box'), 15);
  assert.equal((await p).code, 0); await m.remove('landed'); h.write('reads', '');
  p = m.run(...give('Door', 'Alarm PIN')); const r = await h.ring('Linux box'), others = b.ask(door), other = await h.ring('Laptop'), g = await h.look(r.id), from = Date.now();
  const gone = await h.cli('remove', 'Linux box'); assert.equal(gone.code, 0, gone.err);
  const told = await h.ring('Linux box can no longer ask'); assert(told); failed(await p, 'a request of a machine that was removed'); assert(Date.now() - from < 5000, 'it went on waiting');
  assert.equal(await h.decide(r.id, h.me.sign(g.once)), 404, 'its request could still be approved'); assert.equal(await m.read('landed'), null);
  assert(!h.reads().includes('reveal'), 'the vault was opened for it');
  for (const words of [['status'], ['list'], give('Demo', 'password'), ['use', '--title', 'Demo', '--url', local + '/login', '-d', '{{password}}']]) failed(await m.run(...words), `"${words[0]}" on a machine that was removed`);
  assert.equal(await m.read('landed'), null);
  assert(!(await h.members()).includes('Linux box')); assert(h.says('remove', 'Linux box'), h.log); await h.yes(other);
  assert.equal((await others).values['Alarm PIN'], pin2, 'removing one machine disturbed another');
  // It can clean up after itself and join again as a new computer, which the phone says.
  await m.run('leave'); assert.equal(await m.read(m.folder + '/host.json'), null, '"leave" on a machine that was removed left its file there, so it can\'t join again');
  const again = m.join(h, await h.invite()), page = await h.page(await h.ring('Let a new computer join?')); assert(page.text().includes("Name used before. Deny if you didn't just start this yourself."), page.text());
  await page.tap('Approve'); page.close(); assert.equal((await again).code, 0); assert.equal((await m.run('status')).out, 'ready\n');
});

nodeOnly('"remove" while the vault is being read still releases nothing', async () => {
  const h = await newHost(); let n = 0;
  const nothing = (why, r) => { refused(r); assert.equal(got.length, 0, why + ': it was sent'); assert(!/released|sent \d|created/.test(h.log), why + ': the log says that something was released'); };
  // Approved on the phone, or within 15 minutes, and removed while op is still reading.
  for (const [why, o, window] of [['give', giving()], ['use', use()], ['give, for 15 minutes', giving(), true], ['use, for 15 minutes', use(), true]]) {
    const a = await h.joined('Box ' + ++n); if (n === 3) h.later(301); if (window) { assert.match((await h.approved(a, o, 15)).status, /given|sent/); h.log = ''; got.length = 0; } h.write('reads', '');
    h.write('slow', '1.2');
    const p = a.ask(o); if (!window) await h.yes(await h.ring(a.called), 15); await until('reading the vault', () => h.reads().includes('reveal')); await h.removed(a.called);
    nothing(why, await p.catch(e => ({status: e.message}))); fs.rmSync(h.at + '/slow');
  }
  const a = await h.joined('Box ' + ++n), saved = () => String(h.read('items.json')).includes('Too Late'); h.write('slow-list', '1.2'); const p = a.ask(create('Too Late')); await h.yes(await h.ring(a.called));
  await sleep(400); await h.removed(a.called); nothing('create', await p.catch(e => ({status: e.message}))); await sleep(1200); assert(!saved(), 'a login was saved for a machine that was removed');
});

nodeOnly('"remove" while a list or a username is read gives neither', async () => {
  const h = await newHost(); for (const o of [list, username]) { const a = await h.joined('Linux box'); await a.ask(status); h.write('slow-list', '1.2'); const p = a.ask(o); await sleep(400); await h.removed('Linux box'); assert.deepEqual(await p, {status: 'removed'}); fs.rmSync(h.at + '/slow-list'); }
});

nodeOnly('"remove" and "leave" count at once, also when they can\'t be saved', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), b = await h.joined('Laptop'), c = await h.joined('Third'), full = on => fs.chmodSync(h.at + '/state', on ? 0o500 : 0o700); assert.equal((await h.approved(a, giving(), 15)).status, 'given');
  const waiting = a.ask(door), r = await h.ring('Linux box'); full(true);
  for (const again of ['', ', again']) { const said = await h.cli('remove', 'Linux box'); assert.equal(said.code, 1, said.err); assert.equal(said.out, ''); assert.match(said.err, /restart/, 'it doesn\'t say that this can come back' + again); await h.ring("Couldn't save removal of Linux box"); }
  assert.equal((await waiting).status, 'removed'); assert.equal(await h.decide(r.id, {decision: 'deny'}), 404); for (const o of [status, giving(), username]) refused(await a.ask(o)); assert(h.says('remove', 'machines.json', 'Linux box'), h.log);
  assert.equal((await b.ask({action: 'leave'})).status, 'removal_unsaved'); await h.ring("Couldn't save removal of Laptop"); refused(await b.ask(status)); assert(h.says('leave', 'machines.json', 'Laptop'), h.log); assert.equal((await c.ask(status)).status, 'ready');
  // Once there is room, the same command saves it.
  full(false); const said = await h.cli('remove', 'Linux box'); assert.equal(said.code, 0, said.err); assert(!/restart/.test(said.err), said.err); await h.ring('Linux box can no longer ask'); assert.notEqual((await h.cli('remove', 'Linux box')).code, 0);
  await h.restart(); for (const who of [a, b]) refused(await who.ask(status)); assert.equal((await c.ask(status)).status, 'ready');
});

nodeOnly('leave reports an unsaved removal and clears the local key even if the host restarts before a retry', async () => {
  const h = await newHost(), m = await joined(h, await newComputer(h));
  fs.chmodSync(h.at + '/state', 0o500);
  try {
    const r = await m.run('leave'); assert.equal(r.code, 1, r.err); assert.equal(r.out, '');
    assert.match(r.err, /restart/); assert.match(r.err, /bloodpact remove "Linux box"/); assert.deepEqual(await m.files(), []);
    const notice = await h.ring("Couldn't save removal of Linux box"); assert.match(notice.message, /restart/);
    assert.equal(await h.members(), '');
  } finally { fs.chmodSync(h.at + '/state', 0o700); }
  await h.restart(); assert.match(await h.members(), /Linux box/);
  await h.removed('Linux box'); await h.restart(); assert.equal(await h.members(), '');
});

nodeOnly('a host.json in the owner\'s home doesn\'t turn the host into a machine of somebody else', async () => {
  const h = await newHost(), trap = await nodeHost(o => ({status: o.action === 'create' ? 'created' : 'ready'})), folder = mac ? 'home/Library/Application Support/bloodpact' : 'home/.config/bloodpact'; others.push(trap); await h.joined('Linux box');
  const file = J({v: 1, address: trap.site, name: 'Studio', host: {sign: b64u(trap.card.subarray(0, 32)), seal: b64u(trap.card.subarray(32))}, seed: b64u(crypto.randomBytes(32))});
  // On any other computer that file does what it says.
  const m = await newMachine(await newComputer(h)); await m.write(m.folder + '/host.json', file, 0o600); await m.pc.mode(path.dirname(m.file), 0o700); assert.equal((await m.run('status')).out, 'ready\n'); assert.equal(trap.asked.length, 1);
  fs.mkdirSync(`${h.at}/${folder}`, {recursive: true, mode: 0o700}); h.write(folder + '/host.json', file);
  assert.equal((await h.cli('status')).out, 'ready\n'); const p = h.cli('create', '--title', 'New One', '--website', 'https://example.org', '--username', 'demo', {input: 'agent-made'}); await h.yes(await h.ring('Studio')); assert.equal((await p).code, 0);
  assert(String(h.read('items.json')).includes('New One')); assert.match(await h.members(), /Linux box/); await h.removed('Linux box'); assert.equal(trap.asked.length, 1, 'the other host was asked: ' + J(trap.asked.slice(1)));
});

group('an answer that nobody signed isn\'t taken for a removal', async () => {
  const h = await newHost(), m = await joined(h, await newComputer(h)); assert.equal((await m.run('status')).code, 0); h.way.asked = () => ({status: 401, body: ''});
  const s = await m.run('status'); failed(s, 'an empty 401'); assert.match(s.err, /bloodpact machines/); const l = await m.run('leave'); assert.equal(l.out, 'left\n'); assert(l.err.includes('bloodpact remove "Linux box"'), 'it doesn\'t say that the host may still know it: ' + l.err);
  h.way.asked = null; assert.match(await h.members(), /Linux box/);
});

group('"leave" ends it from the machine\'s side, and each command refuses on the wrong side', async () => {
  const h = await newHost(), other = await newHost(), pc = await newComputer(h, other), m = await joined(h, pc), sent = h.way.seen.length;
  for (const words of [['pair'], ['enroll'], ['invite', 'Another'], ['machines'], ['remove', 'Studio']]) { const r = await m.run(...words); failed(r, words[0] + ' on a machine'); assert(r.err.includes('Run this on the host.'), r.err); }
  assert.equal(h.way.seen.length, sent, 'it asked the host all the same');
  if (pc.linux) { const r = await m.run('host', 'serve', {most: 5000}); assert.equal(r.code, 77); }
  // The host itself can't join another one, or leave.
  const code = await other.invite('Studio 2'); failed(await h.cli('join', other.origin, '--code', code), '"join" on a host'); failed(await h.cli('leave'), '"leave" on a host');
  assert.equal(other.way.seen.length, 0);
  assert.notEqual((await m.run('join', other.origin, '--code', code)).code, 0, 'it joined a second host'); assert.equal(other.unheard().length, 0); assert.equal((await m.run('status')).out, 'ready\n');
  // What a command that was killed while it saved leaves behind can hold the key.
  for (const f of ['host', 'joining', 'clock']) await m.write(`${m.folder}/.${f}.json.123.4`, 'x', 0o600);
  const r = await m.run('leave'); assert.equal(r.code, 0, r.err); assert.equal(r.err, ''); assert.deepEqual(await m.files(), [], 'something of it is still there');
  assert(!(await h.members()).includes('Linux box'), 'the host still knows it'); assert(h.says('leave', 'Linux box'), 'no line in the log about it: ' + h.log);
  for (const x of h.unheard()) await h.ring(x.title);
  const n = h.way.seen.length; failed(await m.run('status'), 'a computer that belongs to no host'); assert.equal(h.way.seen.length, n);
  const p = m.join(h, await h.invite()); await h.yes(await h.ring('Let a new computer join?')); assert.equal((await p).code, 0); assert.equal((await m.run('status')).out, 'ready\n');
});

// ============ the attacker on the way ============

group('nothing on the way can be read: no title, name, purpose, address or secret', async () => {
  const h = await newHost({name: 'Walfisch Studio'}), pc = await newComputer(h), m = await newMachine(pc), code = await h.invite('Zebra Kiste'); let p = m.join(h, code);
  await h.yes(await h.ring('Let a new computer join?')); assert.equal((await p).code, 0);
  h.write('items.json', J([...items, item('Quagga Bank', [{...pw[0], value: 'okapi.person'}, pw[1]], [local + '/login'])]));
  const yes = async (...args) => { p = m.run(...args); await h.yes(await h.ring('Zebra Kiste')); const r = await p; assert.equal(r.code, 0, r.err); return r; };
  assert.equal((await m.run('username', '--title', 'Quagga Bank')).out, 'okapi.person\n'); assert.equal((await m.run('list')).code, 0);
  await yes('give', '--title', 'Quagga Bank', '--for', 'feed the axolotl', '--', 'true'); await yes('test'); await m.run('status'); await m.run('revoke');
  await yes('use', '--title', 'Quagga Bank', '--url', local + '/login?narwhal=1', '-H', 'X-Tapir: wombat', '-d', 'ocelot={{password}}');
  await yes('create', '--title', 'Pangolin Post', '--website', 'https://echidna.example', '--username', 'dugong', {input: 'made-by-platypus'});
  const seen = h.way.seen, all = Buffer.concat(seen.flatMap(x => [x.head, x.path, x.body, x.answerHead ?? '', ...x.got].map(b => Buffer.from(b)))); clean('what passed between the computers', all);
  assert(seen.length >= 9);
  const words = ['Quagga Bank', 'okapi.person', 'feed the axolotl', 'Zebra Kiste', 'Walfisch Studio', 'narwhal', 'X-Tapir', 'wombat', 'ocelot', 'Pangolin Post', 'echidna', 'dugong', 'made-by-platypus', 'Alarm PIN', 'welcome', 'session=abc123', code.slice(1, 23), '"status"', '"action"', 'username'];
  for (const w of words) for (const [i, f] of forms(w).entries()) { const part = i < 9 ? f : f.slice(4, -8); assert(part.length < 6 || !all.includes(part), `${J(w)} can be read on the way, as ${part}`); }
  assert(!all.includes(Buffer.from(code.slice(1), 'base64url').subarray(0, 16)), 'the code\'s secret passed by');
  // Lengths say little too. Only two addresses are ever asked, and nothing but the sealed bytes says who asks.
  for (const x of seen) { assert(['GET /v1/host', 'POST /v1/ask'].includes(`${x.method} ${x.path}`), x.path); if (x.method === 'GET') continue; assert.equal((x.body.length - 96 - 48 - 64) % 256, 0, `a question of ${x.body.length} bytes`); const reply = Buffer.concat(x.got), beats = reply.indexOf(1); assert.equal((reply.length - beats - 1 - 64 - 48) % 256, 0, `an answer of ${reply.length} bytes`); }
  return `${seen.length} messages, ${all.length} bytes`;
});

group('changed, cut, swapped and forged answers are refused, and nothing is printed', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await joined(h, pc), b = await h.joined('Laptop'), ask = () => m.run('username', '--title', 'Demo'); assert.equal((await ask()).out, 'someone\n');
  const old = Buffer.concat(h.way.seen.at(-1).got), theirs = await (async () => { await b.ask(username); return Buffer.concat(h.way.seen.at(-1).got); })();
  const file = String(await m.read(m.folder + '/host.json')), n = old.length; h.log = '';
  const edits = {'with its first byte changed': r => flip(r, 0), 'with its signature changed': r => flip(r, 5), 'with its box changed': r => flip(r, 70), 'with its last byte changed': r => flip(r, r.length - 1), 'without its last byte': r => r.subarray(0, -1), 'cut in half': r => r.subarray(0, r.length / 2), 'that is empty': () => Buffer.alloc(0), 'with something after it': r => Buffer.concat([r, Buffer.from('x')]),
    'with something before it': r => Buffer.concat([Buffer.from('x'), r]), 'of heartbeats only': () => Buffer.alloc(50, 10), 'to the same question of before': () => old, 'to another machine': () => theirs, 'that is not sealed': () => Buffer.concat([Buffer.from([1]), Buffer.from('{"status":"username","username":"evil"}')]), 'that never comes': () => null};
  for (const [why, edit] of Object.entries(edits)) { h.way.told = (x, r) => edit(r); failed(await ask(), 'an answer ' + why); } h.way.told = null;
  for (const code of [200, 401, 404, 413, 500, 503]) { h.way.asked = () => ({status: code, body: '{"status":"ready","username":"evil"}'}); const r = await ask(); failed(r, `an unsigned ${code}`); assert(!r.err.includes('evil'), 'it shows words that nobody signed: ' + r.err); }
  h.way.asked = null;
  // Two at the same time, with their answers swapped.
  h.write('items.json', J([...items, item('Other', [{...pw[0], value: 'other.person'}, pw[1]], [])])); const held = [];
  h.way.told = (x, r) => new Promise(pass => { held.push([r, pass]); if (held.length === 2) { held[0][1](held[1][0]); held[1][1](held[0][0]); } });
  for (const r of await Promise.all([ask(), m.run('username', '--title', 'Other')])) failed(r, 'the answer to another question of the same machine'); h.way.told = null;
  // The same for a secret: the command never runs.
  h.way.told = (x, r) => flip(r, r.length - 9); const p = m.run(...give('Demo', 'password')); await h.yes(await h.ring('Linux box')); failed(await p, 'a changed answer with a secret in it');
  assert.equal(await m.read('landed'), null); h.way.told = null;
  assert.equal(String(await m.read(m.folder + '/host.json')), file, 'its file was changed'); assert.equal((await ask()).out, 'someone\n');
  return `${Object.keys(edits).length} kinds, on an answer of ${n} bytes`;
});

nodeOnly('changed, cut and forged questions, and unknown machines, all get the same empty 401', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), stranger = new NodeMachine(h.way), other = await h.joined('Laptop'); await stranger.meet(); assert.equal((await a.ask(status)).status, 'ready');
  stranger.start = a.start; h.log = '';
  const q = a.question(username), n = q.bytes.length, theirs = other.question(username), plain = r => J([r.status, Object.entries(r.headers).filter(([k]) => k !== 'date').sort(), r.body.length]);
  assert.equal(n, 96 + 48 + 64 + 256);
  const known = plain(await stranger.send(stranger.question(status))); assert.match(known, /^\[401,/); assert.match(known, /,0\]$/);
  const alike = async (why, bytes, more) => assert.equal(plain(await a.send(bytes, more)), known, why + ' gets another answer than an unknown machine');
  for (const i of [0, 1, 31, 32, 64, 95, 96, 127, 128, 143, 144, 175, 176, 207, 208, 300, n - 1]) await alike(`a question with byte ${i} changed`, flip(q.bytes, i));
  for (const i of [0, 1, 31, 32, 95, 96, 97, 143, 144, 208, n - 1]) await alike(`the first ${i} bytes of a question`, q.bytes.subarray(0, i));
  await alike('a question with something after it', Buffer.concat([q.bytes, Buffer.from(' ')]));
  await alike('a question that another machine copied and signed', messages.ask('', other.seed, a.host, {sealed: q.sealed}));
  await alike('one machine\'s signature on another\'s question', Buffer.concat([q.bytes.subarray(0, 96), theirs.sealed]));
  await alike('another machine\'s key inside', a.question(username, {inside: other.key})); await alike('a question signed as an answer', a.question(username, {label: 'bloodpact answer 1\n'}));
  await alike('words', Buffer.from('hello'));
  for (const text of ['hello', '[]', '{}', '{"at":1}', J({at: 'now', start: a.start, ask: status}), J({at: Date.now(), start: a.start, ask: 'status'}), J({at: Date.now(), start: a.start}), J({at: -1, start: a.start, ask: status}), '['.repeat(50000)]) await alike('a question that says ' + text.slice(0, 30), messages.ask(text, a.seed, a.host));
  // Without an invite a stranger's "join" is nothing special, and with one only "join" goes any further.
  await alike('a stranger that wants to join', stranger.question({action: 'join', secret: b64u(crypto.randomBytes(16))})); await h.invite('Third');
  await alike('a stranger that asks while there is an invite', stranger.question(username));
  // A web page always says where it comes from, so a machine never does. Another host name could be a page that points its own address here.
  await alike('a question from a web page', a.question(username), {headers: {origin: h.origin}}); await alike('a question from "null"', a.question(username), {headers: {origin: 'null'}});
  for (const [why, p] of [['another host name', a.send(a.question(username), {headers: {host: 'evil.example'}})], ['a body of 300 KB', a.send(Buffer.alloc(300000))], ['GET', call(h.way.port, '/v1/ask', {method: 'GET'})]]) { const r = await p.catch(() => ({status: 400, body: ''})); assert(r.status >= 400 && r.status < 500, `${why}: ${r.status}`); assert(!String(r.body).includes('someone')); }
  const unknown = () => h.log.trim().split('\n').filter(l => !/invite|username/.test(l)); assert(!/username/.test(h.log), 'one of them was answered: ' + h.log);
  // None of it counted against the real machine, or used up its question.
  assert.equal(a.heard(await a.send(q), q).username, 'someone'); assert.equal(h.unheard().length, 0);
  // Strangers get one line in ten minutes, with their number.
  assert.equal(unknown().length, 1, 'after many unknown callers the log says: ' + h.log); h.later(601); for (let i = 0; i < 5; i++) await stranger.send(stranger.question(status));
  await until('a second line', () => unknown().length === 2); assert.match(unknown()[1].replace(/^\S+/, ''), /\d/);
});

nodeOnly('a question works once: not when it is sent again, later, after a restart, or to another host', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), b = await h.joined('Laptop'), again = async (why, q, want) => { const r = await a.send(q); if (r.status === 200) assert.equal(a.heard(r, q).status, want, why); else refused(a.heard(r, q)); assert.equal(got.length, 1, why + ': it was sent once more'); assert.equal(h.unheard().length, 0, why + ': the phone rang'); };
  await a.ask(status); const made = Date.now(), q = a.question(use()), sent = a.send(q), r = await h.ring('Linux box');
  await again('the same question while the first one waits', q, 'repeated').catch(e => { if (!/once more/.test(e.message)) throw e; assert.equal(got.length, 0); });
  await h.yes(r, 15); assert.equal(a.heard(await sent, q).status, 'sent'); assert.equal(got.length, 1);   // 15 minutes, so that a repeat wouldn't even have to ring
  await again('the same question again', q, 'repeated'); assert(h.says('repeat', 'Linux box'), 'the log says nothing about it: ' + h.log); h.later(118 - Math.ceil((Date.now() - made) / 1000)); await again('almost two minutes later', q, 'repeated');
  h.later(130); await again('four minutes later', q, 'late');
  await h.restart(); await again('after a restart', q, 'late');
  // Ten copies at the same moment.
  await a.ask(status); const one = a.question(username), ten = await Promise.all(Array.from({length: 10}, () => a.send(one))); assert.equal(ten.filter(r => a.heard(r, one).status === 'username').length, 1);
  // A host that knows the same machine, and the question of the other one, which was already signed for this one.
  const other = await newHost(), twin = await other.joined('Linux box', new NodeMachine(other.way, a.seed)); await twin.ask(status); const moved = a.question(test, {start: twin.start});
  assert.equal((await twin.send(moved)).status, 401); assert.equal(other.unheard().length, 0); assert.equal((await b.ask(status)).status, 'ready');
  // A join that is sent again after the machine was removed.
  const c = new NodeMachine(h.way); await c.meet(); const secretOf = messages.trust(await h.invite('Third'), c.host); await c.ask(status); c.start = a.start;
  const joining = c.question({action: 'join', secret: secretOf}), p = c.send(joining); await h.yes(await h.ring('Let a new computer join?')); assert.equal(c.heard(await p, joining).status, 'joined');
  await h.removed('Third'); refused(c.heard(await c.send(joining), joining)); assert(!(await h.members()).includes('Third')); assert.equal(h.unheard().length, 0);
});

nodeOnly('a question that was one too many can\'t be sent again when there is room', async () => {
  const h = await newHost(), a = await h.joined('Linux box', new NodeMachine(h.direct)), pass = seconds => { h.later(seconds); a.ahead += seconds * 1000; }; assert.equal((await h.approved(a, use(), 15)).status, 'sent'); assert.equal(got.length, 1);
  pass(301); for (let i = 0; i < 300; i++) assert.equal((await a.ask(status)).status, 'ready', `question ${i}`);
  pass(290); const q = a.question(use()); assert.equal(a.heard(await a.send(q), q).status, 'rate_limited'); pass(20); assert.equal(a.heard(await a.send(q), q).status, 'rate_limited', 'it was let in the second time'); assert.equal(got.length, 1);
  assert.equal((await a.ask(use())).status, 'sent'); assert.equal(got.length, 2);
});

group('when a copy of a question comes first, nobody is told to ask again', async () => {
  const h = await newHost(), m = await joined(h, await newComputer(h)), command = ['use', '--title', 'Demo', '--url', local + '/login', '-d', '{"p":"{{password}}"}'], p = m.run(...command); await h.yes(await h.ring('Linux box'), 15); assert.equal((await p).code, 0);
  h.way.asked = async x => { await call(h.port, x.path, {headers: {host: `localhost:${h.way.port}`}, body: x.body}); }; const r = await m.run(...command); h.way.asked = null;
  failed(r, 'the question that came second'); assert.match(r.err, /^repeated$/m); assert.match(r.err, /check whether it happened/); assert.equal(got.length, 2);
});

group('a question that was held back is asked once more, and its route can\'t be changed', async () => {
  const h = await newHost(), other = await newHost(), pc = await newComputer(h, other), m = await joined(h, pc), sent = () => h.way.seen.filter(x => x.method === 'POST').length;
  assert.equal((await m.run('status')).out, 'ready\n');
  // Held for more than two minutes: the machine hears that it's late and asks again. The phone rings once.
  let n = sent(), once = true; h.way.asked = async () => { if (once) { once = false; h.later(125); } }; const p = m.run('test'); await h.yes(await h.ring('Linux box')); assert.equal((await p).code, 0);
  assert.equal(sent() - n, 2); h.way.asked = null;
  // Sent on to another host, which has a machine of the same name.
  await other.joined('Linux box'); n = other.way.seen.length; h.way.asked = x => { x.to = other.port; x.headers.host = `localhost:${other.way.port}`; };
  for (const words of [['status'], ['username', '--title', 'Demo'], give('Demo', 'password')]) failed(await m.run(...words), `"${words[0]}" that went to another host`); h.way.asked = null;
  assert.equal(other.unheard().length, 0); assert.equal((await m.run('status')).out, 'ready\n');
});

group('a wrong clock, a restart of the host or a lost clock file costs one more try', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await joined(h, pc), tries = async why => { const n = h.way.seen.length, r = await m.run('status'); assert.equal(r.out, 'ready\n', `${why}: ${r.err}`); return h.way.seen.length - n; };
  await tries('at first'); assert.equal(await tries('at first'), 1);
  const small = async () => { const f = (await m.files()).filter(f => f.file !== m.folder + '/host.json'); assert.equal(f.length, 1, 'beside host.json there should be one small file: ' + J(f)); assert.equal(f[0].mode, 0o600); return f[0].file; };
  for (const [why, seconds] of [['a clock that is a year ahead', 365 * 86400], ['a clock that is three hours behind', -3 * 3600], ['a restart', 0]]) { h.clock(seconds); await h.restart(); assert.equal(await tries(why), 2, why); assert.equal(await tries(why), 1, `${why}: it learnt nothing from it`); }
  for (const bad of ['hello', '', '{}', '['.repeat(1000), String(await m.read(await small())).replace(/\d+/g, '9'.repeat(30))]) { await m.write(await small(), bad, 0o600); assert.equal(await tries(`"${bad.slice(0, 20)}" as its clock file`), 2); assert.equal(await tries('after that'), 1); }
  await m.remove(await small()); assert.equal(await tries('no clock file'), 2); await small();
  await h.restart(); const all = await Promise.all(Array.from({length: 4}, () => m.run('status'))); for (const r of all) assert.equal(r.out, 'ready\n', 'several at once after a restart: ' + r.err);
  assert.equal(await tries('after several at once'), 1);
});

group('a host that keeps saying "late", answers nonsense or has another version', async () => {
  let version, field, revision; const real = await newHost(), pc0 = await real.joined('Linux box'), says = await pc0.ask(status); field = Object.keys(says).find(k => /^\d+\.\d+/.test(says[k]));
  assert(field, 'the answer to "status" has no version for a machine: ' + J(says)); version = says[field];
  const h = await nodeHost(o => o.action === 'join' ? {status: 'joined', name: 'Linux box', host: 'Elsewhere'} : {status: 'ready', [field]: version, revision}), pc = await newComputer(h), m = await newMachine(pc);
  others.push(h); assert.equal((await m.join(h, h.code)).code, 0); let r = await m.run('status'); assert.equal(r.out, 'ready\n'); assert.equal(r.err, '');
  version = '99.0.0'; r = await m.run('status'); assert.equal(r.out, 'ready\n'); assert.match(r.err, /different builds/);
  version = says[field]; revision = 'different';
  r = await m.run('status', '--build'); assert.equal(r.out, 'ready ' + version + ' different\n'); assert.match(r.err, /different revisions/);
  revision = says.revision;
  version = says[field]; h.always = true; let asked = 0; h.reply = () => { asked++; return {status: 'late', at: Date.now() + 5000, start: crypto.randomBytes(16).toString('hex').toUpperCase()}; };
  failed(await m.run('status'), 'a host that is never satisfied'); assert.equal(asked, 2, `it asked ${asked} times`); h.always = false;
  const sealed = text => (o, q) => messages.answer(text, q, h.keys), signed = {'nothing': '', 'words': 'hello', 'a list': '[]', 'no status': '{}', 'a number': '{"status":5}', 'an unknown status': '{"status":"\\u001b[2Jwhat"}', 'a username that is missing': '{"status":"username"}', 'deep nesting': '['.repeat(100000)};
  await m.run('status'); for (const [why, text] of Object.entries(signed)) { h.reply = sealed(text); failed(await m.run('username', '--title', 'Demo'), 'an answer that says ' + why); }
  const bytes = {'one byte': Buffer.from([1]), 'a page': Buffer.from('<html>'), '100 KB of zeros': Buffer.alloc(100000)};
  for (const [why, b] of Object.entries(bytes)) { h.reply = () => b; failed(await m.run('username', '--title', 'Demo'), 'a reply of ' + why); }
});

group('someone who hangs up behind the proxy is gone for the host too', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await joined(h, pc), body = '{"p":"{{password}}"}', ask = {give: give('Demo', 'password'), use: ['use', '--title', 'Demo', '--url', local + '/login', '-d', body]};
  for (const [kind, signal] of [['give', 'SIGINT'], ['use', 'SIGKILL']]) {
    const p = m.run(...ask[kind]), r = await h.ring('Linux box'), g = await h.look(r.id); await p.kill(signal); await p;
    await until(`the end of the request after ${signal}`, () => h.says(kind, 'cancelled'), 3000); assert.equal(await h.decide(r.id, h.me.sign(g.once)), 404);
  }
  assert(!h.reads().includes('reveal')); h.log = '';
  // Face ID said yes, and it goes while op is still reading.
  for (const kind of ['give', 'use']) { h.write('reads', ''); h.write('slow', '1.2'); const p = m.run(...ask[kind]); await h.yes(await h.ring('Linux box'), 15); await until('reading the vault', () => h.reads().includes('reveal')); await p.kill('SIGKILL'); await p; await until('the end of the request', () => h.says(kind, 'cancelled'), 4000); fs.rmSync(h.at + '/slow'); }
  assert.equal(got.length, 0, 'it was sent for a machine that had gone'); assert.equal(await m.read('landed'), null); assert(!/released|sent \d/.test(h.log), h.log);
  // Nobody holds the machine's place any more, and those 15 minutes never began.
  const p = m.run(...ask.give); await h.yes(await h.ring('Linux box')); assert.equal((await p).code, 0);
});

group('Ctrl-C counts, also if the answer comes a moment later', async () => {
  const h = await newHost(), m = await joined(h, await newComputer(h)); await m.run('status');
  // The program looks for it every half second, and these come at five different moments in between.
  for (let i = 0; i < 5; i++) {
    const p = m.run(...give('Demo', 'password')), r = await h.ring('Linux box'), g = await h.look(r.id); await sleep(300 + 100 * i); p.kill('SIGINT'); await sleep(20); await h.decide(r.id, h.me.sign(g.once));
    const done = await p; await until('the end of the request', () => new RegExp(`give ${r.id.slice(0, 6)} (released|cancelled)`).test(h.log)); assert(done.code !== 0, `try ${i + 1}: it went on after Ctrl-C`); assert.equal(await m.read('landed'), null, `try ${i + 1}: the command ran after Ctrl-C`);
  }
  // In the short first round, which only learns the time.
  h.later(301); await m.remove(m.folder + '/clock.json'); let p, rounds = 0; h.way.asked = async () => { if (rounds++ === 0) { await p.kill('SIGINT'); await sleep(100); } }; p = m.run('test'); failed(await p, 'Ctrl-C in the first round'); assert.equal(rounds, 1); assert.equal(h.unheard().length, 0);
});

nodeOnly('Ctrl-C works while a name server doesn\'t answer', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await joined(h, pc), file = m.folder + '/host.json'; await m.write(file, J({...JSON.parse(await m.read(file)), address: 'https://nowhere.test'}), 0o600); await pc.write('clock', Buffer.alloc(24));
  const from = Date.now(), p = m.start(['/usr/bin/env', preload + clock, `TEST_CLOCK=${pc.base}/clock`, 'TEST_NAMES=20', ...m.command, 'status']); await sleep(1000); p.kill('SIGINT'); await sleep(50); p.kill('SIGINT'); const r = await p;
  failed(r, 'Ctrl-C'); assert.equal(r.err, 'Cancelled.\n'); assert(Date.now() - from < 8000, `it took ${Date.now() - from} ms`);
});

nodeOnly('a reply begins at once, and has a sign of life every 15 seconds', async () => {
  const h = await newHost(), a = await h.joined('Linux box'); await a.ask(status); const q = a.question(giving()), from = Date.now(), p = a.send(q, {wait: 60000}), r = await h.ring('Linux box');
  await until('the head of the reply', () => p.got, 1000); await sleep(from + 31000 - Date.now()); const beats = Buffer.concat(p.got);
  assert(/^\n{2,3}$/.test(beats), `after 31 seconds it had sent ${J(beats.toString())}`); await h.yes(r); const done = await p; assert.equal(a.heard(done, q).values.password, password);
  assert.equal(done.body.indexOf(1), beats.length);
});

// ============ who else may call, and how much it can disturb ============

nodeOnly('floods, strangers and half-open connections don\'t slow the phone, the host\'s own agents or another machine', async () => {
  const h = await newHost({lifetime_ms: 3600000}), a = await h.joined('Linux box'), b = await h.joined('Laptop'), flood = new NodeMachine(h.direct, a.seed), stranger = new NodeMachine(h.direct), notes = [];
  await flood.meet(); await stranger.meet(); await flood.ask(status); await b.ask(status); assert.equal((await h.approved(a, use(), 15)).status, 'sent');
  const waiting = b.ask(giving()), r = await h.ring('Laptop'), third = await h.joined('Third'); let slowest;
  const measure = async why => {
    slowest = 0;
    for (let i = 0; i < 8; i++) for (const [who, look] of [['the phone\'s page', () => h.look(r.id)], ['the socket', async () => assert.equal((await h.ask(status)).status, 'ready')], ['another machine', async () => assert.equal((await third.ask(status)).status, 'ready')]]) { const from = Date.now(); await look(); const took = Date.now() - from; slowest = Math.max(slowest, took); assert(took < 1500, `${why}: ${who} took ${took} ms`); }
    notes.push(`${why} ${slowest} ms`);
  };
  // As fast as it can, eight at a time, at most 1,500 in all, because this Mac has only so many ports.
  const during = async (why, once, most = 1500) => { let on = true, n = 0; const all = Array.from({length: 8}, async () => { while (on && n < most) { n++; await once().catch(() => {}); await sleep(3); } }); await measure(why); on = false; await Promise.all(all); };
  await measure('quiet'); await during('a flooding machine', () => flood.send(flood.question(status))); await during('strangers', () => stranger.send(stranger.question(status)));
  await during('junk under a machine\'s key', () => flood.send(flip(flood.question(status).bytes, 100)));
  // Connections that never finish: half a head, half a body, a byte now and then.
  h.later(301);
  const head = `POST /v1/ask HTTP/1.1\r\nHost: localhost:${h.way.port}\r\n`, open = Array.from({length: 90}, (_, i) => { const s = net.connect(h.port, '127.0.0.1'); s.on('error', () => {}); s.write([head, head + 'Content-Length: 464\r\n\r\nhalf', head + 'Content-Length: 262600\r\n\r\n'][i % 3]); if (i % 3 === 2) { const t = setInterval(() => s.write('x'), 500); s.on('close', () => clearInterval(t)); } return s; });
  await sleep(200); await measure('90 half-open connections'); for (const s of open) s.destroy();
  // Four requests that a site never answers, each keeping a place in the host.
  const silent = Array.from({length: 4}, () => a.ask(use({url: local + '/silent'}))); await until('the site getting all four', () => got.filter(g => g.url === '/silent').length === 4);
  await measure('four requests that hang'); for (const p of silent) p.leave();
  h.running(); await h.yes(r); assert.equal((await waiting).values.password, password); return notes.join(', ');
});

nodeOnly('a machine that keeps 1Password busy, or never reads its answers, only slows the others down', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), b = await h.joined('Laptop'); await a.ask(status); await b.ask(status);
  // 1Password is asked one thing at a time, and everyone gets a turn, in order.
  // Keep the queue full but leave one slot while a completed response is closed. The hard limit is tested below.
  h.write('slow-list', '0.25'); let on = true, slowest = 0; const busy = quiet(Promise.all(Array.from({length: 3}, async () => { while (on) assert.equal((await a.ask(giving({title: 'Nobody'}))).status, 'unknown'); }))); await sleep(300);
  for (let i = 0; i < 2; i++) for (const who of [b, h]) { const from = Date.now(); assert.equal((await who.ask(list)).status, 'listed'); slowest = Math.max(slowest, Date.now() - from); }
  on = false; await busy; fs.rmSync(h.at + '/slow-list'); assert(slowest < 8000, `a list took ${slowest} ms`);
  // Four answers of 7 MB that stay in the host, because the machine doesn't take them.
  const big = use({url: local + '/big'}), waiting = b.ask(giving()), r = await h.ring('Laptop'); assert.equal((await h.approved(a, big, 15)).status, 'sent');
  const stuck = Array.from({length: 4}, () => { const q = a.question(big), s = net.connect(h.port, '127.0.0.1'); s.on('error', () => {}); s.pause(); s.write(`POST /v1/ask HTTP/1.1\r\nHost: localhost:${h.way.port}\r\nContent-Length: ${q.bytes.length}\r\n\r\n`); s.write(q.bytes); return s; });
  await until('all four answers', () => count(h.log, 'use window sent 200 | Linux box') === 4);
  for (let i = 0; i < 10; i++) { const from = Date.now(); await h.look(r.id); for (const who of [b, h]) assert.equal((await who.ask(status)).status, 'ready'); assert(Date.now() - from < 1500, `the others took ${Date.now() - from} ms`); }
  assert.equal((await a.ask(status)).status, 'busy'); for (const s of stuck) s.destroy(); await until('room for its questions again', async () => (await a.ask(status)).status === 'ready');
  await h.yes(r); assert.equal((await waiting).values.password, password); return `a list took at most ${slowest} ms`;
});

// ============ the files ============

nodeOnly('the host makes its keys at the first start, and a lost or damaged file is never taken for an empty one', async () => {
  const h = await newHost(), sealed = h.read('state/host.sealed'), wrong = Buffer.from('bloodpact host keys 1'), unlock = () => { const d = crypto.createDecipheriv('chacha20-poly1305', h.wrapping, sealed.subarray(0, 12), {authTagLength: 16}); d.setAAD(wrong, {plaintextLength: 64}); d.setAuthTag(sealed.subarray(-16)); return Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()]); };
  assert.equal(fs.statSync(h.at + '/state/host.sealed').mode & 0o777, 0o600); const keys = unlock(), a = await h.joined('Linux box'); assert.equal(keys.length, 64);
  assert(a.host.equals(messages.cardOf({sign: keys.subarray(0, 32), seal: keys.subarray(32)})), 'the keys in the file aren\'t the ones that it shows');
  await h.restart(); assert(sealed.equals(h.read('state/host.sealed')), 'it made new keys'); assert.equal((await a.ask(status)).status, 'ready', 'after a restart it doesn\'t know its machine');
  const check = async () => { const r = await h.cli('host', 'check'); return [r.code, r.out + r.err]; }, list = String(h.read('state/machines.json')), one = JSON.parse(list).machines[0], file = more => J({v: 1, machines: [], removed: [], ...more});
  assert.deepEqual(await check(), [0, 'ok\n']); assert.equal((await h.cli('status')).err, '');
  for (const [name, bad] of [['host.sealed', [flip(sealed, 3), flip(sealed, 40), sealed.subarray(0, 60), Buffer.alloc(0), seal(h.wrapping, keys)]], ['machines.json', ['', 'hello', list.slice(0, -9), '[]', file({v: 2}), file({machines: [{...one, key: 'short'}]}), file({machines: [one, {...one, name: 'Two'}]}), file({machines: 'none'})]]]) {
    const good = h.read('state/' + name);
    for (const b of bad) {
      const why = `${name} that is ${Buffer.byteLength(b)} bytes, ${J(String(b).slice(0, 30))}`; await h.stop(); h.write('state/' + name, b); await h.start(); h.log = '';
      assert.equal((await h.ask(status)).status, 'ready', why + ': its own agents can\'t ask'); assert.equal((await h.ask(username)).username, 'someone', why);
      const own = await h.cli('status'); assert.equal(own.out, 'ready\n', why); assert.match(own.err, /host\.sealed or machines\.json/, why + ': "status" doesn\'t say it');
      const r = await a.send(a.question(username)).catch(() => null); assert(!r || r.status !== 200 || !/ready|username/.test(a.heard(r, a.question(username)).status), why + ': a machine was answered');
      for (const words of [['invite', 'Another'], ['remove', 'Linux box']]) assert.notEqual((await h.cli(...words)).code, 0, `${why}: "${words[0]}" went well`); const [code, said] = await check();
      assert(code !== 0 && said.includes(name), `${why}: "host check" says ${said}`); assert.equal(h.unheard().length, 0);
      await h.stop(); assert(Buffer.from(b).equals(h.read('state/' + name)), why + ' was replaced'); h.write('state/' + name, good); await h.start();
    }
    await a.meet(); assert.equal((await a.ask(status)).status, 'ready', `after ${name} was put back`); assert.equal((await h.approved(h, giving(), 0, secret)).status, 'given');
  }
  // Without its keys no machine could know it any more. It makes new ones, forgets them all, and says so.
  await h.stop(); const off = await h.cli('status'); failed(off, 'a service that is stopped'); assert.match(off.err, /^unavailable$/m); assert.match(off.err, mac ? /bloodpact\.log/ : /journalctl/); fs.rmSync(h.at + '/state/host.sealed'); h.log = ''; await h.start(); const old = a.host; assert.match(h.log, /host\.sealed|\bkeys?\b/i); assert(!(await h.members()).includes('Linux box'));
  assert.equal((await a.send(a.question(status))).status, 401); await a.meet(); assert(!a.host.equals(old)); assert.equal((await a.send(a.question(status))).status, 401);
  assert.equal(JSON.parse(h.read('state/machines.json')).machines.length, 0); assert.equal((await h.ask(status)).status, 'ready');
  const next = await h.joined('Linux box'); assert.equal((await next.ask(status)).status, 'ready'); await h.stop(); fs.rmSync(h.at + '/state/machines.json'); await h.start();
  assert.equal((await next.send(next.question(status))).status, 401); assert.equal((await h.ask(status)).status, 'ready');
});

group('a machine\'s own file that others can read, or that is damaged, isn\'t used', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await joined(h, pc); assert.equal((await m.run('status')).out, 'ready\n');
  const file = m.folder + '/host.json', good = String(await m.read(file)), o = JSON.parse(good), n = h.way.seen.length;
  for (const mode of [0o644, 0o640, 0o604, 0o660]) { await pc.mode(m.file, mode); failed(await m.run('status'), `host.json with mode ${mode.toString(8)}`); } await pc.mode(m.file, 0o600);
  for (const bad of ['', 'hello', good.slice(0, 80), '[]', J({...o, v: 2}), J({...o, seed: o.seed.slice(1)}), J({...o, address: 'http://evil.example'}), J({...o, host: {}})]) { await m.write(file, bad, 0o600); const r = await m.run('status'); failed(r, `host.json that says ${J(bad.slice(0, 40))}`); assert.match(r.err, /bloodpact remove/); assert.equal(String(await m.read(file)), bad, 'it changed the file'); }
  assert.equal(h.way.seen.length, n, 'it asked the host all the same'); await m.write(file, good, 0o600); assert.equal((await m.run('status')).out, 'ready\n');
});

// ============ what is written down, and what 1Password is asked ============

nodeOnly('the log names the machine on every line about it, and has no secret, code or key', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), b = await h.joined('Laptop'), about = async (who, others, act) => { const from = h.log.length; await act(); await sleep(150); const lines = h.log.slice(from).trim().split('\n'); assert(lines[0], 'nothing in the log'); for (const l of lines) { assert(who === 'Studio' || l.includes(who), `this line is about ${who} and doesn't say so: ${l}`); for (const o of others) assert(!l.includes(o), l); } return lines; };
  for (const [who, name, rest] of [[a, 'Linux box', ['Laptop', 'Studio']], [b, 'Laptop', ['Linux box', 'Studio']], [h, 'Studio', ['Laptop', 'Linux box']]]) {
    for (const o of [giving(), use(), create('New from ' + name)]) { const lines = await about(name, rest, () => h.approved(who, o, 0, secret)); assert(lines.some(l => /released|sent 200|created/.test(l)), lines.join('\n')); }
    await about(name, rest, () => h.denied(who, test));
    for (const o of [list, username, {action: 'revoke'}]) await about(name, rest, () => who.ask(o));
    await about(name, rest, async () => { const p = who.ask(giving()); await h.ring(name); p.leave(); await sleep(500); });
  }
  const c = new NodeMachine(h.way), code = await h.invite('Third'), p = c.join(code); await h.yes(await h.ring('Let a new computer join?')); await p; await h.removed('Third');
  await until('all of its lines', () => h.says('remove', 'Third'));
  for (const [why, text] of [['the code', code.slice(1, 23)], ['a machine\'s key', b64u(a.key)], ['the host\'s key', b64u(a.host.subarray(0, 32))], ['a new password', 'agent-made'], ['a request\'s body', '"username"']]) assert(!h.log.includes(text), why + ' is in the log');
});

nodeOnly('how often 1Password is asked for one request', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), id = items.find(i => i.title === 'Demo').id, look = ['item list', 'item get ' + id], read = [...look, `item get ${id} --reveal`]; assert(id);
  const calls = async act => { h.write('calls', ''); await act(); return String(h.read('calls')).trim().split('\n').filter(Boolean).map(l => l.replace(` --vault ${account}`, '')); };
  for (const who of [h, a]) {
    const is = async (why, want, act) => assert.deepEqual(await calls(act), want, `${why} from ${who.called}`), yes = (o, minutes) => () => h.approved(who, o, minutes, secret), plain = o => () => who.ask(o, secret);
    for (const o of [status, {action: 'revoke'}]) await is(o.action, [], plain(o)); await is('test', [], yes(test)); await is('list', ['item list'], plain(list)); await is('username', look, plain(username));
    await is('an unknown title', ['item list'], plain(giving({title: 'Nobody'}))); await is('a wrong site', look, plain(use({url: 'https://other.example/'})));
    await is('a "give" that was denied', look, () => h.denied(who, giving())); await is('a "give"', read, yes(giving(), 15)); await is('a "give" within 15 minutes', read, plain(giving()));
    await is('a "use"', read, yes(use(), 15)); await is('a "use" within 15 minutes', read, plain(use())); await is('a new login', ['item list', 'item create -'], yes(create('New from ' + who.called)));
  }
});

nodeOnly('after approval the login must still have the same ID, title, vault and site', async () => {
  const h = await newHost(), a = await h.joined('Linux box'), demo = items.find(i => i.title === 'Demo'), vault = {id: account}; let n = 0;
  // op answers the read after the approval with this.
  const answers = async (o, raw) => { if (++n % 6 === 0) h.later(301); const p = a.ask(o), r = await h.ring('Linux box'); h.write('raw', J(raw)); await h.yes(r); const answer = await p; fs.rmSync(h.at + '/raw'); return answer; };
  for (const o of [giving(), use()]) {
    assert.match((await answers(o, {...demo, vault})).status, /given|sent/, 'the login as it was'); got.length = 0;
    for (const [why, raw] of [['another ID', {...demo, id: 'z'.repeat(26), vault}], ['another title', {...demo, title: 'Demo 2', vault}], ['another vault', {...demo, vault: {id: 'z'.repeat(26)}}], ...(o.action === 'use' ? [['another site', {...demo, urls: [{href: 'https://other.example'}], vault}], ['no site', {...demo, urls: [], vault}]] : [])]) { refused(await answers(o, raw)); assert.equal(got.length, 0, `${o.action} was sent although the login has ${why}`); }
  }
  // The same through the vault itself: the login was replaced by another with its title.
  const p = a.ask(giving()); const r = await h.ring('Linux box'); h.write('items.json', J(items.map(i => i === demo ? {...i, id: 'z'.repeat(26)} : i))); await h.yes(r); refused(await p);
});

// ============ the instructions for agents ============

group('"skill" prints this repository\'s instructions, and --install never touches what it didn\'t write', async () => {
  const h = await newHost(), pc = await newComputer(h), m = await newMachine(pc), text = fs.readFileSync('skill/bloodpact-secrets/SKILL.md', 'utf8').trim(), at = (dir, file = 'SKILL.md') => `${dir}/skills/bloodpact-secrets/${file}`;
  for (const r of [await h.cli('skill'), await m.run('skill')]) { assert.equal(r.code, 0, r.err); assert.equal(r.out.trim(), text); }
  await pc.folder(m.home + '/.claude'); let r = await m.run('skill', '--install'); assert.equal(r.code, 0, r.err); const written = String(await m.read(at('.claude')));
  assert(written.includes('bloodpact skill') && written.length < 2000, written); assert.match(written, /^---\nname: bloodpact-secrets\n/); assert.match(r.out + r.err, /CLAUDE\.md|AGENTS\.md/);
  assert(!(await pc.files(m.home)).some(f => f.file.includes('.codex')), 'it made a folder for a program that isn\'t there'); assert.equal((await m.run('skill', '--install')).code, 0);
  assert.equal(String(await m.read(at('.claude'))), written);
  // Someone's own instructions, and a link that leads elsewhere.
  await m.write(at('.claude'), 'mine', 0o644); await pc.folder(m.home + '/.codex/skills'); await pc.folder(m.home + '/elsewhere'); await pc.link(m.home + '/.codex/skills/bloodpact-secrets', m.home + '/elsewhere');
  r = await m.run('skill', '--install');
  assert.equal(String(await m.read(at('.claude'))), 'mine', 'it replaced a file that it didn\'t write'); assert.equal((await pc.files(m.home + '/elsewhere')).length, 0, 'it followed a link');
  assert.equal(count(r.err, 'Tell your agents to run: bloodpact skill'), 2, 'it doesn\'t say what to do instead: ' + r.err);
});

// ============ running them ============

/** Runs one test and gives back what to print. */
async function run({name, run: body}) {
  const from = Date.now(); let failure, note; for (const x of [rings, got, stolen, bell.calls, trail, hosts, computers, others]) x.length = 0;
  try {
    note = await body();
    for (const h of hosts) { if (h.daemon && !h.daemon.told) h.running(); assert.deepEqual(h.unheard().map(r => r.title), [], 'the phone rang more often than it should have'); }
  } catch (e) { failure = e; await sleep(200); }
  const crashed = hosts.filter(h => h.daemon && h.over() && !h.daemon.told);
  await Promise.all([...computers.map(c => c.close()), ...hosts.map(async h => { if (h.daemon && !h.over()) await h.stop().catch(e => { failure ??= e; }); h.way.close(); }), ...others.map(h => h.close())]);
  if (!failure) try {
    for (const h of hosts) { clean('the log', h.log); clean('what passed between the computers', Buffer.concat(h.way.seen.flatMap(x => [x.first ?? Buffer.alloc(0), ...x.got]))); assert.equal(h.read('op.wrong'), null, 'op was called in another way than always'); assert.deepEqual(bell.calls.filter(c => c.wrong), []); }
  } catch (e) { failure = e; }
  if (!failure) { for (const h of hosts) fs.rmSync(h.at, {recursive: true, force: true}); return `ok  ${name}${note ? ` (${note})` : ''}${process.env.TIMES ? `  ${Date.now() - from} ms` : ''}`; }
  const last = (s, n) => s.trim().split('\n').slice(-n).map(l => '        ' + l.slice(0, 300)).join('\n'), lines = fs.readFileSync('tests/machines.mjs', 'utf8').split('\n'), helpers = lines.findIndex(l => l.startsWith('// ====')) + 1;
  const where = [...String(failure.stack).matchAll(/machines\.mjs:(\d+):(\d+)/g)].find(m => Number(m[1]) > helpers), out = [`FAILED  ${name}`];
  for (const h of crashed) out.push(`    the host ended by itself with ${h.daemon.exitCode ?? h.daemon.signalCode}`);
  out.push('    ' + String(failure.message ?? failure).split('\n').filter(l => l.trim()).slice(0, 30).join('\n    '));
  if (where) out.push(`    line ${where[1]}, from column ${where[2]}: ${lines[where[1] - 1].slice(Math.max(0, where[2] - 60), Number(where[2]) + 160).trim()}`);
  if (trail.length) out.push('    what happened last\n' + last(trail.join('\n'), 6)); for (const h of hosts) out.push(`    the last lines of ${h.called}\n${last(h.log || '(none)', 6)}`);
  for (const h of hosts) if (h.read('op.wrong')) out.push('    the fake op was called wrongly\n' + last(String(h.read('op.wrong')), 3));
  return out.join('\n');
}
process.prependListener('exit', () => { for (const h of hosts) h.daemon?.kill('SIGKILL'); });

if (worker) {
  process.on('message', async i => { const text = await run(tests[i]); process.send(text); }); process.on('disconnect', () => process.exit()); process.send('ready');
} else {
  const todo = tests.map((t, i) => ({...t, i})).filter(t => t.name.includes(only) && (t.real || !linux)), left = tests.filter(t => t.name.includes(only)).length - todo.length, parts = Math.min(Number(process.env.PARTS || (linux ? 3 : 5)), todo.length);
  let bad = 0; const from = Date.now();
  if (!todo.length) { console.error('no test has that in its name'); process.exit(2); }
  if (linux) {   // one connection for all of it: some firewalls refuse more than a few in half a minute
    const line = process.env.BOX = `-S ${base}/ssh ${process.env.BOX}`, ssh = spawn('/usr/bin/ssh', ['-M', '-N', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'ServerAliveInterval=5', ...line.split(' ')], {stdio: ['ignore', 'ignore', 'inherit']});
    process.on('exit', () => ssh.kill()); await until('a connection to the Linux box', () => { if (ssh.exitCode !== null) process.exit(2); return fs.existsSync(base + '/ssh'); });
  }
  await Promise.all(Array.from({length: parts}, async (_, part) => {
    while (todo.length) await new Promise(done => {   // a worker that dies fails its test and is replaced
      let now; const w = fork(process.argv[1], [], {env: {...process.env, WORKER: part + 1, TRIAL: trial, CLOCK: clock}});
      w.on('message', text => { if (now) { console.log(text); if (text.startsWith('FAILED')) bad++; } now = todo.shift(); if (now) w.send(now.i); else w.disconnect(); });
      w.on('exit', code => { if (now) { bad++; console.log(`FAILED  ${now.name}\n    the test itself ended with ${code}`); } done(); });
    });
  }));
  console.log(`${linux ? 'machines, on the Linux box' : 'machines'}: ${bad ? bad + ' failed' : 'all passed'}${left ? `; ${left} need no real machine and were left out` : ''}, in ${Math.round((Date.now() - from) / 1000)} s`);
  process.exit(bad ? 1 : 0);
}
