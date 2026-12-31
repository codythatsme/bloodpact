// `host setup` and `host uninstall` on made-up Macs: the test build with its real installer inside, in a real terminal, with a real service.
//   node tests/setup.mjs             everything
//   node tests/setup.mjs TEXT        only the groups with TEXT in their name. TRIAL=PATH uses that test build instead of a fresh one,
//                                    and SCREEN=1 shows what a person sees
// Every folder is a temporary one, and the commands that only root may use are stand-ins. So are 1Password, the reverse proxy and the phone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, spawn} from 'node:child_process';
import {NodeMachine, account, base, bellKey, call, fence, item, makePhone, notify, op, password, pw, quietPort, rings, sha, sleep, token} from './fakes.mjs';

process.chdir(path.join(import.meta.dirname, '..')); process.umask(0o022); // as on any Mac. build.sh has a stricter one
const only = process.argv.slice(2).join(' '), J = JSON.stringify, uid = process.getuid(), mac = process.platform === 'darwin', label = 'org.local.bloodpact';
const [ROOT, STATE, PLIST, CLIENT] = [`/Library/PrivilegedHelperTools/${label}`, `/private/var/db/${label}`, `/Library/LaunchDaemons/${label}.plist`, '/usr/local/bin/bloodpact'];
const NAME = 'home.example.org', OWN = 'approve.example.org', PROMPT = 'Paste the token here. It stays hidden: ';

// ---- the program, and an authority that only this test trusts. On Linux, whoever starts this says where one is that the whole computer trusts
const trial = process.env.TRIAL ? path.resolve(process.env.TRIAL) : base + '/trial';
if (!process.env.TRIAL) execFileSync(os.homedir() + '/.blood/bin/blood', ['build', 'trial.main', '-o', trial], {env: {...process.env, BLOOD_TOOLCHAIN: '0.0.28'}, stdio: ['ignore', 'ignore', 'inherit']});
const ca = process.env.TEST_CA || base, library = base + '/testroot.dylib';
if (mac) execFileSync('/usr/bin/clang', ['-dynamiclib', 'tests/testroot.c', '-o', library, '-framework', 'Security', '-framework', 'CoreFoundation', '-lcurl']);

// ---- stand-ins for privileged utilities. Every call is recorded.
const standin = at => `#!/usr/bin/python3 -I
import filecmp,os,pathlib,plistlib,signal,subprocess,sys,time
at=pathlib.Path(${J(at)}); me=os.path.basename(sys.argv[0]); a=sys.argv[1:]; service=at/"launchd"
if a[:1]!=["print"]:
    with open(at/"calls","a") as f: f.write(" ".join([me,*a])+"\\n")
def users(): return [f.name for f in (at/"users").iterdir()]
if me=="dscl":
    if a[1]=="-list": print("root 0"); print("\\n".join(n.split(":")[1]+" ${uid}" for n in users() if n.startswith(a[2][1:]+":")))
    elif a[1]=="-create": (at/"users"/(a[2][1:].replace("/",":"))).touch()
    elif a[1]=="-read": sys.exit(0 if a[2][1:].replace("/",":") in users() else 56)
    elif a[1]=="-delete":
        if (at/"remote").exists(): sys.exit("<main> delete status: eDSPermissionError\\n<dscl_cmd> DS Error: -14120 (eDSPermissionError)")
        (at/"users"/(a[2][1:].replace("/",":"))).unlink()
elif me=="id":
    if a[0]=="-un": print("ann")
    elif {"-u":"Users","-g":"Groups"}[a[0]]+":"+a[1] in users(): print(${uid})
    else: sys.exit(1)
elif me=="install":
    if (at/"full").exists() and a[-1]==(at/"full").read_text(): sys.exit("install: "+a[-1]+": No space left on device")
    for k in "-o","-g": i=a.index(k); del a[i:i+2]
    failed=subprocess.run(["/usr/bin/install",*a]).returncode
    # Someone changes the file just before root copies it.
    if (at/"swapped").exists() and a[-1]==(at/"swapped").read_text(): open(a[-1],"ab").write(b"#")
    sys.exit(failed)
elif me=="sudo":
    if a==["-K"]: sys.exit()
    if a[0]=="-H":
        assert os.environ["PATH"]==str(at/"bin")+":/usr/bin:/bin"
        a=a[1:]
    # The service's user can't look into the owner's folders.
    elif os.getcwd()!="/": sys.exit("sudo: the service user can't be here")
    os.execvp(a[2],a[2:])
elif me=="codesign":
    if not a[2].startswith("-R="): ${mac ? 'os.execv("/usr/bin/codesign",["codesign",*a])' : 'sys.exit("invalid signature" if b"damaged" in open(a[2],"rb").read() or not open(a[2],"rb").read().endswith(b"\\n") else 0)'}
    assert a[:3]==["--verify","--strict",'-R=anchor apple generic and identifier "com.1password.op" and certificate leaf[subject.OU] = "2BUA8C4S2C"'],a
    sys.exit(not filecmp.cmp(a[3],at/"genuine",False))
elif me=="pbcopy": assert not sys.stdin.read(); (at/"clipboard").write_text("")
elif me=="scutil": print((at/"titled").read_text())
elif me=="xattr": assert a[:2]==["-d","com.apple.quarantine"] and os.path.exists(a[2]),a
elif me=="launchctl":
    # Like launchd: it starts the service again when it ends, takes a moment to stop it, and refuses a new one just after that.
    if a[0]=="print": sys.exit(0 if service.exists() else 113)
    if a[0]=="bootout": os.kill(int(service.read_text()),signal.SIGTERM); (at/"again").touch(); sys.exit(36)
    assert a[:2]==["bootstrap","system"],a
    if service.exists() or (at/"again").exists(): (at/"again").unlink(missing_ok=True); sys.exit("Bootstrap failed: 5: Input/output error")
    p=plistlib.loads(pathlib.Path(a[2]).read_bytes()); assert p["Label"]=="${label}" and p["UserName"]==p["GroupName"]=="_bloodpact" and p["KeepAlive"] and p["HardResourceLimits"]=={"Core":0},p
    if os.fork():
        while not service.exists(): time.sleep(.01)
        sys.exit()
    os.setsid(); null=os.open("/dev/null",os.O_RDWR); [os.dup2(null,n) for n in (0,1,2)]; child=None
    def stop(*_):
        try: os.kill(child.pid,signal.SIGTERM); os.waitpid(child.pid,0)
        except (AttributeError,OSError): pass
        time.sleep(float((at/"stopping").read_text())); service.unlink(); os._exit(0)
    signal.signal(signal.SIGTERM,stop); service.write_text(str(os.getpid()))
    while True:
        child=subprocess.Popen(p["ProgramArguments"],cwd=p["WorkingDirectory"],env={"PATH":"/usr/bin:/bin"},stderr=open(p["StandardErrorPath"],"ab")); (at/"pid").write_text(str(child.pid)); child.wait()
        time.sleep(p["ThrottleInterval"]/5)
`;
// A terminal: what is typed comes in on standard input. The first word is the file for the number of the process in it.
const TERMINAL = `import os,pty,select,sys
pid,fd=pty.fork()
if pid==0: os.execv(sys.argv[2],sys.argv[2:])
open(sys.argv[1],"w").write(str(pid)); ins=[fd,0]
while True:
    ready=select.select(ins,[],[])[0]
    if 0 in ready:
        typed=os.read(0,4096)
        if typed: os.write(fd,typed)
        else: ins.remove(0)
    if fd in ready:
        try: said=os.read(fd,4096)
        except OSError: break
        if not said: break
        try: os.write(1,said)
        except OSError: pass
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid,0)[1])&255)`;

/** The text of the square on the screen. It undoes only what this program's squares have: 37 a side, the first mask, one block. */
function scan(screen) {
  const rows = [...screen.matchAll(/\x1b\[38;5;16;48;5;231m(.{45})\x1b\[0m/g)].flatMap(([, l]) => [l.replace(/./g, c => '█▀'.includes(c) ? 1 : 0), l.replace(/./g, c => '█▄'.includes(c) ? 1 : 0)]).slice(2, 39).map(r => r.slice(4, 41)), bits = []; assert.equal(rows.length, 37);
  const corner = (i, j) => (i < 9 && (j < 9 || j > 28)) || (i > 28 && j < 9), fixed = (i, j) => corner(i, j) || i === 6 || j === 6 || (Math.abs(i - 30) < 3 && Math.abs(j - 30) < 3);
  for (let right = 36, up = true; right > 0; right -= right === 8 ? 3 : 2, up = !up) for (let k = 0; k < 37; k++) for (const j of [right, right - 1]) { const i = up ? 36 - k : k; if (!fixed(i, j)) bits.push(Number(rows[i][j]) ^ ((i + j) % 2 === 0 ? 1 : 0)); }
  const number = (from, n) => parseInt(bits.slice(from, from + n).join(''), 2); assert.equal(number(0, 4), 4); return Buffer.from(Array.from({length: number(4, 8)}, (_, i) => number(12 + 8 * i, 8))).toString();
}

// ---- a made-up Mac
const macs = []; process.prependListener('exit', () => macs.forEach(m => m.off()));
async function newMac() {
  const at = fs.mkdtempSync('/private/tmp/testmac-'), to = p => at + p, write = (p, data, mode = 0o600) => { fs.mkdirSync(path.dirname(to(p)), {recursive: true}); fs.writeFileSync(to(p), data, {mode}); fs.chmodSync(to(p), mode); };
  const read = p => fs.existsSync(to(p)) ? fs.readFileSync(to(p)) : null, port = await quietPort(), outside = await quietPort(), running = new Set(), HOME = `https://${NAME}:${outside}`;
  const m = {at, to, read, write, port, outside, address: HOME, calls: () => String(read('/calls') ?? '').trim().split('\n'), config: () => JSON.parse(read(ROOT + '/config.json')), launched: () => fs.existsSync(to('/launchd')), pid: () => String(read('/pid'))}; macs.push(m);
  // A new Mac has no /usr/local/bin, and may not have the folder for helper tools either.
  for (const d of ['/Library/LaunchDaemons', '/private/var/db', '/usr/local', '/users', '/home', '/vault']) fs.mkdirSync(to(d), {recursive: true});
  for (const c of ['dscl', 'id', 'install', 'sudo', 'codesign', 'launchctl', 'chown', 'scutil', 'xattr', 'pbcopy']) write('/bin/' + c, standin(at), 0o755);
  const genuine = op.replace('base=Path(__file__).resolve().parent; state=str(base/"state")', `base=Path(${J(to('/vault'))}); state=${J(to(STATE))}`); assert.notEqual(genuine, op); write('/apps/op', genuine, 0o755); write('/genuine', genuine);
  m.vaults = (...names) => write('/vault/vaults.json', J(names.map((name, i) => ({id: i ? String(i).repeat(26) : account, name})))); m.vaults('Agents'); write('/vault/items.json', J([item('Demo', pw, ['https://demo.example'])])); write('/titled', '  Zoë\u2019s \u202eBox \u0406\u3164 工 🎉 '); write('/stopping', '.7');

  /** The Nth version of the program. The same number is the same program. `serve` is what it runs as the service instead. */
  m.version = (n, {serve} = {}) => {
    const file = `/release-${n}/bloodpact`, set = `/set-${n}.json`, env = mac ? {DYLD_INSERT_LIBRARIES: library, TEST_ROOT: ca + '/root.pem', TEST_HERE: `${NAME}:${outside}:127.0.0.1,${OWN}:${outside}:127.0.0.1`} : {};
    write(set, J({root: to(ROOT), state: to(STATE), service_uid: uid, root_uid: uid, helper: to(ROOT) + '/provider', lifetime_ms: 180000, gap_ms: 0, pasteboard: `${label}.test.${process.pid}`, home: to('/home'),
      platform: {linux: false, unit: to(PLIST), client: to(CLIENT), lock: to('/private/var'), path: `${to('/bin')}:/usr/bin:/bin`, program: to(file), port}})); fs.mkdirSync(path.dirname(to(file)), {recursive: true});
    if (!mac) return write(file, `#!/bin/bash\n# ${n}\n${serve ? `[ "$2" = serve ] && exec ${serve.map(x => `'${x}'`).join(' ')}\n` : ''}exec ${trial} ${to(set)} "$@"\n`, 0o755), file;
    // Signed as the real one is, so this also shows that it runs that way.
    const list = a => `{${a.map(x => J(x) + ', ').join('')}NULL}`;
    fs.writeFileSync(to(file) + '.c', `#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include <unistd.h>
int main(int n, char **a) {
  char *all[99], *command[] = ${list([trial, to(set)])}, *serve[] = ${list(serve ?? [trial, to(set)])}, **from = n > 2 && !strcmp(a[2], "serve") ? serve : command; int k = 0;
  ${Object.entries({...env, VERSION: String(n)}).map(([k, v]) => `setenv(${J(k)}, ${J(v)}, 1);`).join(' ')}
  while (from[k]) { all[k] = from[k]; k++; }
  for (int i = 1; i <= n; i++) all[k++] = a[i];
  execv(all[0], all); return 126;
}`);
    execFileSync('/usr/bin/clang', [to(file) + '.c', '-o', to(file)]); fs.rmSync(to(file) + '.c'); execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime,library', to(file)], {stdio: 'ignore'}); return file;
  };

  // The owner operates the HTTPS proxy. It has no connection to the service installer.
  let front; m.passes = {host: h => h, instead: null};
  m.serve = () => new Promise(r => { front = https.createServer({key: fs.readFileSync(ca + '/site.key'), cert: fs.readFileSync(ca + '/named.pem')}, (q, s) => {
    if (m.passes.instead) return s.end(m.passes.instead);
    const on = http.request({host: '127.0.0.1', port, path: q.url, method: q.method, headers: {...q.headers, host: m.passes.host(q.headers.host)}}, a => { s.writeHead(a.statusCode, a.headers); a.pipe(s); }); on.on('error', () => { s.writeHead(502); s.end(); }); q.pipe(on);
  }).listen(outside, '127.0.0.1', r); }); m.unserve = () => { front?.close(); front?.closeAllConnections(); front = null; };
  m.forward = async () => { if (!front) await m.serve(); };

  /** Runs `bloodpact host ARGS` in a terminal, as `sudo` would. `meet` is a list of what it says, and what to type or do then. */
  m.run = (program, args, meet = [], {owner = uid, during} = {}) => new Promise((res, rej) => {
    const [box, ...inside] = [...fence('(deny file-write* (subpath "/Library")(subpath "/private/var/db")(subpath "/usr/local"))(deny process-exec (literal "/bin/launchctl")(literal "/usr/bin/dscl")(literal "/usr/bin/sudo"))'), '/usr/bin/python3', '-I', '-c', TERMINAL, to('/terminal'), to(program), 'host', ...args];
    fs.rmSync(to('/terminal'), {force: true}); const p = spawn(box, inside, {cwd: to('/home'), env: {PATH: `${to('/apps')}:/usr/bin:/bin`, HOME: to('/home'), TERM: 'xterm', SUDO_UID: String(owner)}}); let out = '', from = 0, busy = false; running.add(p); p.stdin.on('error', () => {});
    const end = () => { clearTimeout(t); running.delete(p); }, fail = e => { end(); m.kill(); p.kill('SIGKILL'); rej(Error(`${e.stack ?? e}\nIt said:\n${out}`)); }, t = setTimeout(() => fail(`${args} took longer than 4 minutes`), 240000), type = s => p.stdin.write(s);
    const look = async () => { if (busy) return; busy = true; try { while (meet.length && out.slice(from).includes(meet[0][0])) { const [what, act] = meet.shift(); from = out.indexOf(what, from) + what.length; typeof act === 'string' ? type(act) : await act(out, type); } } catch (e) { fail(e); } busy = false; };
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', d => { out += d.replaceAll('\r', ''); look(); }); // a piece can end inside a character
    p.on('close', code => { end(); m.said = `host ${args.join(' ')} ended with ${code}:\n${out}`; if (process.env.SCREEN) console.log(`\n######## ${m.said.replaceAll(at, '')}`); if (/ops_\w{20}/.test(out)) return fail('a token is on the screen'); if (meet.length) return fail(`it never said "${meet[0][0]}"`); res({code, out}); });
    Promise.resolve(during?.(type, p)).catch(fail);
  });
  const terminal = () => Number(read('/terminal') ?? 0);
  /** Ends it the hard way: with everything it started, as a power cut would, or only the program itself. */
  m.kill = (all = true) => { const pid = terminal(); if (pid > 1) try { process.kill(all ? -pid : pid, 'SIGKILL'); } catch { } };
  m.command = (args, input = '') => new Promise(res => { const p = spawn(to(CLIENT), args, {cwd: to('/home'), env: {PATH: '/usr/bin:/bin'}}), all = []; p.stdin.on('error', () => {}); p.stdin.end(input); for (const s of [p.stdout, p.stderr]) s.on('data', d => all.push(d)); p.on('close', () => res(String(Buffer.concat(all)).trim())); });
  m.works = async () => { assert.equal((await m.command(['status'])).split('\n')[0], 'ready'); assert.match(await m.command(['list']), /^"Demo"  login/, 'it can\'t read the vault'); };
  /** Every installed file with its permissions, without the socket and the log. */
  m.files = () => Object.fromEntries(['/Library', '/private', '/usr'].flatMap(d => fs.readdirSync(to(d), {recursive: true}).map(f => `${d}/${f}`)).filter(f => !/\/run\b|\.log$|\/provider\//.test(f))
    .sort().map(f => { const s = fs.statSync(to(f)); return [f, (s.mode & 0o777).toString(8) + ' ' + (s.isFile() ? sha(read(f)).toString('hex').slice(0, 16) : 'folder')]; }));

  /** A phone at `address`. It scans the square, or types the code, and says yes to what is waiting. */
  m.phone = address => {
    const {host, hostname} = new URL(address), me = makePhone(address), headers = {host, origin: address}, right = b => { const c = Buffer.from(b); sha(hostname).copy(c, 0); return c; }, get = async (p, more) => JSON.parse((await call(port, p, {method: 'GET', headers: {...headers, ...more}})).body); let cookie = '';
    return {me, headers, async enroll(screen) {
      const [, typed] = /\n {4}([0-9A-Z]{4}-[0-9A-Z]{4})\n/.exec(screen); assert.equal(scan(screen), `${address}/enroll#${typed}`); assert(screen.includes(`\n    ${address}/enroll\n`));
      const start = await call(port, '/api/enroll/start', {headers, body: J({code: typed})}); assert.equal(start.status, 200);
      const r = await call(port, '/api/enroll/finish', {headers, body: J({code: typed, ...me.enroll(JSON.parse(start.body).challenge, 0x45, right)})}); assert.equal(r.status, 200, String(r.body)); cookie = r.headers['set-cookie'][0].split(';')[0];
    }, async answer(no) { let id; const end = Date.now() + 15000; while (!id) { if (Date.now() >= end) throw Error("No pending approval visible to this phone"); await sleep(100); id = (await get('/api/waiting', {cookie})).waiting?.[0]?.id; } const {once} = await get('/api/request/' + id, {cookie}); assert.equal((await call(port, '/api/decide/' + id, {headers: {...headers, cookie}, body: J(no ? {decision: 'deny'} : me.sign(once, {rp: hostname}))})).status, 200); },
    yes() { return this.answer(false); }, no() { return this.answer(true); }};
  };
  /** What `enroll --replace` with another phone leaves. */
  m.otherPhone = async () => { const file = JSON.parse(m.read(STATE + '/passkeys.json')); file[0].added++; m.write(STATE + '/passkeys.json', J(file)); };
  /** Everything a first setup asks for, answered. */
  m.setUp = async program => { await m.forward(); const me = m.phone(HOME), r = await m.run(program, ['setup'], [['Your address: ', HOME + '\n'], ['Waiting for the phone', x => me.enroll(x)], ['Waiting for approval', () => me.yes()], [PROMPT, token + '\n']]); done(r, 'Ready.'); await m.works(); return {me, ...r}; };
  m.off = () => { m.unserve(); m.kill(); for (const p of running) p.kill('SIGKILL'); const d = Number(read('/launchd')); if (d > 1) try { process.kill(-d, 'SIGKILL'); } catch { } fs.rmSync(at, {recursive: true, force: true, maxRetries: 5}); };
  return m;
}
const done = (r, ...said) => { assert.equal(r.code, 0, r.out); for (const s of said) assert(r.out.includes(s), `it didn't say "${s}":\n${r.out}`); };
const refused = (r, ...said) => { assert.equal(r.code, 1, `it ended with ${r.code}:\n${r.out}`); for (const s of said) assert(r.out.toLowerCase().includes(s.toLowerCase()), `it didn't say "${s}":\n${r.out}`); };
const when = async test => { for (const end = Date.now() + 150000; !test(); await sleep(10)) if (Date.now() > end) throw Error('it never got that far: ' + test); };
const count = (m, what) => m.calls().filter(c => c.startsWith(what)).length, next = (m, what) => { const n = count(m, what); return when(() => count(m, what) > n); };
/** Runs it, and expects that the running service never noticed and that no file is different. */
async function untouched(m, program, args, ...said) {
  const files = m.files(), pid = m.pid(), n = count(m, 'launchctl'); refused(await m.run(program, args), ...said); assert.deepEqual(m.files(), files); assert.equal(m.pid(), pid); assert.equal(count(m, 'launchctl'), n, 'it touched the service');
}
/** Runs it so that it doesn't work, and expects everything as it was. */
async function undone(m, program, args, {during, unheard} = {}) {
  const files = m.files(), r = await m.run(program, args, [], {during}); if (!unheard) { assert.notEqual(r.code, 0, r.out); assert(r.out.includes('Restored the service. Its status is ready.'), r.out); }
  assert.deepEqual(m.files(), files); await m.works(); return r;
}
/** Ctrl-C until it ends. */
const ctrlC = async (type, p) => { while (p.exitCode === null && p.signalCode === null) { type('\x03'); await sleep(500); } };
/** Does `run` with a Ctrl-C at each `sleep` of the installer. The `sleep` still ends well, and bash forgets such a Ctrl-C unless it was told not to. */
const ctrlCs = async (m, run) => { m.write('/bin/sleep', '#!/bin/sh\nkill -INT $PPID\nexec /bin/sleep "$@"\n', 0o755); await run(); fs.rmSync(m.to('/bin/sleep')); };
let failed = 0;
// Each scenario runs its own service, shell, proxy and clients. Keep their process counts bounded.
function group(name, run) { return () => runScenario(name, run); }
async function runScenario(name, run) {
  if (!name.includes(only)) return; const m = await newMac(), from = Date.now();
  try { await run(m); console.log(`ok  ${name} (${Math.round((Date.now() - from) / 1000)} s)`); }
  catch (e) { failed++; console.log(`FAILED  ${name}\n    ${String(e.stack).replaceAll('\n', '\n    ')}\n    the last run: ${m.said?.replaceAll('\n', '\n    ')}\n    its last calls:\n    ${m.calls().slice(-12).join('\n    ')}\n    the log: ${String(m.read(STATE + '/bloodpact.log')).trim().split('\n').slice(-4).join('\n    ')}`); }
  finally { m.off(); }
}

const installed = [ROOT, ...['bloodpact', 'config.json', 'installed', 'provider', 'service.uid', 'wrapping.key'].map(f => `${ROOT}/${f}`)], wrong = 'ops_' + 'x'.repeat(300), groups = [
  group('a first setup, from nothing to the first yes, again, and removing it', async m => {
    const a = m.version(1), me = m.phone(m.address); refused(await m.run(a, ['setup'], [], {owner: 0}), 'Use sudo from your own account'); assert.deepEqual(m.files(), {'/Library/LaunchDaemons': '755 folder', '/private/var': '755 folder', '/private/var/db': '755 folder', '/usr/local': '755 folder'});
    await m.forward(); m.vaults('Agents', 'Work'); m.write('/clipboard', token); const first = await m.run(a, ['setup'], [['Quit your agents', ''], ['Your address: ', m.address + '\n'], ['Waiting for the phone', x => me.enroll(x)], ['Waiting for approval', () => me.yes()], ['approved\n', ''],
      [PROMPT, '\n'], ['Nothing was typed', ''], [PROMPT, 'hunter2\n'], ['Check the complete service account', ''], [PROMPT, wrong + '\n'], ['Check the complete service account', ''], [PROMPT, token + '\n'], ['Visible vaults were "Agents", "Work"', () => m.vaults('Agents')], [PROMPT, token + '\n'], ['Connected to "Agents"', ''], ['Your clipboard is empty again', ''], ['Notifications are off', '']]);
    assert.equal(String(m.read('/clipboard')), '');
    assert(m.calls().includes(`sudo -H -u #${uid} ${m.to('/bin/pbcopy')}`));
    done(first, m.address + ' leads to this host.', 'Ready.'); await m.works(); const files = m.files(); assert.deepEqual(Object.keys(files).filter(f => f.startsWith(ROOT)), installed); assert.equal(files[ROOT + '/bloodpact'].split(' ')[1], files[CLIENT].split(' ')[1]);
    assert.deepEqual([ROOT, path.dirname(ROOT), path.dirname(CLIENT), CLIENT, PLIST, STATE, ...['bloodpact', 'provider', 'config.json', 'wrapping.key'].map(f => `${ROOT}/${f}`), ...['account.sealed', 'passkeys.json'].map(f => `${STATE}/${f}`)].map(f => files[f].split(' ')[0]), ['755', '755', '755', '755', '644', '711', '750', '750', '640', '640', '600', '600']);
    // Root owns everything that decides, and the service can only read it. In the service's own folder, root changes nothing: it would follow a link there.
    const calls = m.calls(), of = (owner, group, mode, file) => assert(calls.some(c => c.startsWith('install ') && c.includes(`-o ${owner} -g ${group}`) && c.includes(`-m ${mode}`) && c.split(' ').includes(m.to(file))), `${file} isn't ${owner}:${group} ${mode}`);
    of('root', 'wheel', 755, ROOT + '.new'); of('_bloodpact', '_bloodpact', 711, STATE); of('root', '_bloodpact', 750, ROOT + '/bloodpact.new'); of('root', '_bloodpact', 750, ROOT + '/provider.new'); of('root', 'wheel', 755, CLIENT); of('root', 'wheel', 644, PLIST);
    for (const f of ['config.json', 'wrapping.key']) of('root', '_bloodpact', 640, `${ROOT}/${f}.new`);
    assert.deepEqual(calls.filter(c => /^(chown|install) /.test(c) && c.includes(m.to(STATE) + '/')), []); assert(calls.some(c => c.startsWith('sudo -u _bloodpact /bin/sh -c umask 077; cd "$1" && mkdir')), 'root made something in the folder of the service'); for (const f of ['bloodpact', 'provider']) assert(calls.includes(`xattr -d com.apple.quarantine ${m.to(ROOT)}/${f}.new`), f);
    assert.deepEqual(m.config(), {uid, origin: m.address, port: m.port, pins: {}, name: 'Zoë\u2019s Box'});
    assert(calls.includes("sudo -K"));

    // Again: nothing to do, and nothing is done.
    const pid = m.pid(); m.write(PLIST, m.read(PLIST), 0o644); done(await m.run(CLIENT, ['setup']), 'Installed already', 'Ready.'); assert.equal(m.pid(), pid); assert.deepEqual(m.files(), files);
    fs.chmodSync(m.to(STATE + '/bloodpact.log'), 0o644); done(await m.run(CLIENT, ['setup'])); assert.equal(fs.statSync(m.to(STATE + '/bloodpact.log')).mode & 0o777, 0o600);
    for (const what of ['setup', 'uninstall']) refused(await m.run(CLIENT, [what], [], {owner: uid + 1}), 'Another account on this computer set this up. Run this as ann.'); assert(m.launched());
    done(await m.run(CLIENT, ['uninstall']), 'removed', 'Revoke the vault credential'); assert(!m.launched()); assert.deepEqual(Object.keys(m.files()).filter(f => f.includes('bloodpact')), []); assert.deepEqual(fs.readdirSync(m.to('/users')), []);
    refused(await m.run(a, ['uninstall']), 'nothing to remove'); await m.setUp(m.version(2));
    // Over SSH macOS may refuse to remove a user. Everything else is gone, and the person hears what is left, also when setting up again.
    const remove = 'sudo dscl . -delete /Users/_bloodpact'; m.write('/remote', ''); done(await m.run(CLIENT, ['uninstall']), 'removed', 'hidden user is left', remove, 'Revoke the vault credential'); assert.deepEqual(Object.keys(m.files()).filter(f => f.includes('bloodpact')), []);
    refused(await m.run(a, ['setup'], [['Your address: ', m.address + '\n']]), 'in use already', 'Directory Utility'); for (const f of fs.readdirSync(m.to('/users'))) fs.rmSync(m.to('/users/' + f)); fs.rmSync(m.to('/remote')); await m.setUp(a);
    // Cut off just after the user was removed, or while the user was made: it can be run again.
    fs.rmSync(m.to('/users/Users:_bloodpact')); done(await m.run(CLIENT, ['uninstall']), 'removed'); assert.deepEqual(fs.readdirSync(m.to('/users')), []); await m.setUp(a);
  }),

  group('what a person can run into: each says what to do, and the same command carries on', async m => {
    const a = m.version(1), at = m.address, me = m.phone(at), good = m.read('/apps/op'), empty = m.files(); fs.rmSync(m.to('/apps/op'));
    const setup = ['setup', '--origin', at, '--port', String(m.port)];
    const absent = await m.run(a, setup); refused(absent, '1Password'); assert.deepEqual(m.files(), empty);
    m.write('/apps/op', '#!/bin/sh\n', 0o755); refused(await m.run(a, setup), 'isn\'t signed by 1Password'); assert.deepEqual(m.files(), empty);
    for (const f of ['.config', 'Library/Application Support']) m.write(`/home/${f}/bloodpact/host.json`, '{}'); refused(await m.run(a, ['setup']), 'has joined a host', 'bloodpact leave'); for (const f of ['.config', 'Library']) fs.rmSync(m.to('/home/' + f), {recursive: true}); assert.deepEqual(m.files(), empty);
    for (const bad of ['', 'http://approve.example.org', 'https://10.0.0.5', 'https://approve.example.org/path', 'approve']) refused(await m.run(a, ['setup'], [['Your address: ', bad + '\n']]), 'stable HTTPS');
    for (const p of ['1', '65536']) refused(await m.run(a, ['setup', '--origin', at, '--port', p]), 'port');
    // The installer accepts the first verified copy from the provider's search locations.
    m.write('/home/.local/bin/op', good, 0o755);
    // Somebody put a program there. If it is this one, as on a Mac that had joined a host, that's fine.
    m.write(CLIENT, 'something else', 0o755); refused(await m.run(a, setup), 'already at', m.to(CLIENT)); assert.equal(String(m.read(CLIENT)), 'something else'); fs.rmSync(m.to(CLIENT));
    refused(await m.run(a, setup), "doesn't lead to this host", 'sudo bloodpact host setup', 'http://127.0.0.1:' + m.port);
    assert.equal((await m.command(['status'])).split('\n')[0], 'unpaired'); assert(!m.read(STATE + '/account.sealed'));
    const same = [`will open ${at}`, 'Return to use it'].map((x, i) => [x, i ? '\n' : '']); await m.serve(); m.passes.instead = 'hello'; refused(await m.run(a, ['setup'], [...same]), 'something else answers there'); m.passes.instead = null; m.passes.host = () => 'localhost'; refused(await m.run(a, ['setup'], [...same]), 'changes the Host header'); m.passes.host = h => h;
    assert.notEqual((await m.run(a, ['setup'], [...same, ['docs/address.md', ''], ['Waiting for the phone', '\x03']])).code, 0);
    // A failed phone test must stop before prompting for the credential. A retry must test again.
    const denied = await m.run(a, ['setup'], [...same, ['Waiting for the phone', x => me.enroll(x)], ['Waiting for approval', () => me.no()]]);
    refused(denied, 'denied', "phone test didn't pass", 'Wait at least 8 seconds'); assert(!denied.out.includes('Ready.') && !denied.out.includes(PROMPT)); assert(!m.read(STATE + '/account.sealed'));
    const paused = await m.run(a, ['setup'], [['Waiting for approval', () => me.yes()], [PROMPT, '\x03']]); assert.notEqual(paused.code, 0); assert(!paused.out.includes('3 of 4'));
    done(await m.run(a, ['setup'], [['Waiting for approval', () => me.yes()], [PROMPT, token + '\n']]), 'Ready.'); await m.works();
    const checks = await m.command(['doctor', '--provider']); assert.match(checks, /OK  Service file ownership/); assert.match(checks, /OK  HTTPS address and host identity/); assert.match(checks, /OK  Provider accepted/); assert(!checks.includes('Demo'));
    // The host keeps a verified helper. A broken proxy must remain visible after the service restarts.
    fs.rmSync(m.to('/apps/op')); fs.rmSync(m.to('/home/.local'), {recursive: true}); m.passes.instead = 'hello'; refused(await m.run(m.version(2), ['setup']), 'Installed, and answers: ready', 'something else answers'); assert.match(await m.command(['doctor']), /Failed  HTTPS/); m.passes.instead = null; await m.works();
    // Somebody swaps the program while a person reads.
    const b = m.version(3), swap = m.version(4), files = m.files(); m.write('/home/c.json', '{"name": "Studio"}'); refused(await m.run(b, ['setup', '--change', 'c.json'], [['Return goes on', (_, type) => { m.write(b, m.read(swap), 0o755); type('\n'); }]]), 'was changed while setup ran'); assert.deepEqual(m.files(), files);
  }),

  group('settings can be changed with a file, a bad one changes nothing, and another address needs the phone again', async m => {
    const {me} = await m.setUp(m.version(1)), before = m.config(), change = (what, meet = []) => { m.write('/home/c.json', typeof what === 'string' ? what : J(what)); return m.run(CLIENT, ['setup', '--change', 'c.json'], meet.length ? [['Return goes on', '\n'], ...meet] : []); };
    const files = m.files(), pid = m.pid(); for (const [what, said] of [[{token: 'x'}, '"token" in it'], [{uid: 501}, '"uid"'], ['{“notify”: null}', 'JSON object'], ['[]', 'JSON object'], [{notify: {url: 'http://10.0.0.5/x'}}, 'webhook'], [{notify: 'https://a.example/x'}, 'webhook'], [{notify: {url: 'https://a.example', header: {}}}, 'webhook'], [{notify: {url: 'https://a.example', body: {a: '{{titel}}'}}}, 'webhook'], [{origin: 'http://a.example'}, 'HTTPS'], [{origin: 'https://10.0.0.5'}, 'HTTPS'], [{port: 80}, 'port'], [{name: '...'}, 'name'], [{pins: {'a.example': 'x'}}, 'pins']]) refused(await change(what), said);
    refused(await m.run(CLIENT, ['setup', '--change', 'nowhere.json']), 'nowhere.json'); assert.deepEqual(m.files(), files); assert.equal(m.pid(), pid);
    // The file may not say what a person thinks it does, so they see it first. It never shows a key.
    m.write('/home/c.json', J({notify, pins: {'a.example:443': 'cd'.repeat(32)}}));
    const looked = await m.run(CLIENT, ['setup', '--change', 'c.json'], [['notify: configured (hidden)', ''], ['Return goes on', '\x03']]);
    assert.notEqual(looked.code, 0); assert(!looked.out.includes(bellKey) && !looked.out.includes(notify.url)); assert.deepEqual(m.files(), files);
    // A notifier rings at once, and a wrong one says why. The key is in no list of programs.
    let looking = true, leaked = false; (async () => { while (looking) { try { leaked ||= execFileSync('/bin/ps', ['-axww', '-o', 'command=']).includes(bellKey); } catch { } await sleep(20); } })();
    done(await change({notify, pins: {'router.home:443': 'ab'.repeat(32)}}, [['Waiting for approval', () => me.yes()]]), 'approved'); looking = false; assert(!leaked, 'the key was in the list of programs'); assert(rings.some(r => r.link.startsWith(m.address + '/a/')));
    assert.deepEqual(m.config(), {...before, pins: {'router.home:443': 'ab'.repeat(32)}, notify}); assert(!m.said.includes(notify.url));
    const failed = await change({notify: {...notify, headers: {}, url: notify.url.replace(/:\d+/, ':9')}}, [['notify_failed', '']]);
    refused(failed, 'notify_failed'); assert(!failed.out.includes('Ready.'));
    done(await change({notify: null, pins: null, name: 'Studio'}, [['Waiting for approval', () => me.yes()], ['Notifications are off', '']])); const {name, pins, ...rest} = before; assert.deepEqual(m.config(), {...rest, pins: {}, name: 'Studio'});
    m.write('/home/c.json', '{"port": null}'); done(await m.run(CLIENT, ['setup', '--change', 'c.json']), 'Installed already'); assert.equal(m.config().port, m.port);
    // A passkey belongs to one address. The vault stays.
    const at = `https://${OWN}:${m.outside}`, there = m.phone(at); done(await change({origin: at + '/'}, [['The address changed', ''], ['Waiting for the phone', x => there.enroll(x)], ['Waiting for approval', () => there.yes()]]), `origin: "${at}"\n`, 'Ready.'); assert.equal(m.config().origin, at); await m.works(); assert.equal(JSON.parse(m.read(STATE + '/passkeys.json')).length, 1); assert(!fs.existsSync(m.to(STATE + '/passkeys.json.moved'))); assert(m.calls().some(c => c.startsWith('sudo -u _bloodpact /bin/mv ')), 'root moved a file in the folder of the service');
  }),

  group('an update, with a computer that joined before it', async m => {
    const {me} = await m.setUp(m.version(1)), old = m.files(), was = m.config(), kept = ['wrapping.key', 'installed', 'provider'].map(f => `${ROOT}/${f}`).concat(`${STATE}/account.sealed`, `${STATE}/passkeys.json`), same = () => { const now = m.files(); for (const f of kept) assert.equal(now[f], old[f], f + ' changed'); assert.deepEqual(m.config(), was); };
    const box = new NodeMachine({port: m.port, headers: {host: new URL(m.address).host}}), code = /--code (\S+)/.exec(await m.command(['invite', 'Linux box']))[1], p = box.join(code); await me.yes(); assert.equal((await p).status, 'joined');
    const given = async () => { const p = box.ask({action: 'give', title: 'Demo', fields: 'password', purpose: 'x'}); await me.yes(); assert.equal((await p).values.password, password); }; await given();
    const b = m.version(2); done(await m.run(b, ['setup']), 'Installed, and answers: ready', 'Ready.'); same(); await m.works(); await given(); assert.notEqual(m.files()[CLIENT], old[CLIENT]); assert.deepEqual(Object.keys(m.files()).filter(f => f.startsWith(ROOT)), installed, 'something is left of the one before');
    const all = m.calls(), last = s => all.findLastIndex(c => c.includes(s)); assert(last('bloodpact.new host check') > 0 && last('bloodpact.new host check') < last('launchctl bootout'), 'the files were not checked before the old service was stopped');
    done(await m.run(b, ['setup']), 'Installed already');
    // A service may be slow to stop.
    m.write('/stopping', '8'); done(await m.run(m.version(1), ['setup']), 'Installed, and answers: ready'); m.write('/stopping', '.7'); same(); await m.works(); await given(); for (const f of [CLIENT, PLIST, ROOT + '/bloodpact']) assert.equal(m.files()[f], old[f], f);
    // A second one has to wait, and the first one never notices.
    let second; done(await m.run(b, ['setup'], [], {during: async () => { await next(m, 'launchctl bootout'); const first = m.read('/terminal'); second = await m.run(b, ['setup']); m.write('/terminal', first); }})); refused(second, 'in another window'); same(); await given(); done(await m.run(CLIENT, ['uninstall']), 'bloodpact leave');
  }),

  group('a version that doesn\'t start or never answers, a full disk and Ctrl-C all end with the old one running', async m => {
    await m.setUp(m.version(1)); await undone(m, m.version(2, {serve: ['/usr/bin/false']}), ['setup']);
    const c = m.version(3); m.write('/full', m.to(PLIST)); await undone(m, c, ['setup']); fs.rmSync(m.to('/full'));
    m.write('/bin/cp', '#!/bin/sh\ncase "$*" in */before.new/*) echo "cp: No space left on device" >&2; exit 1;; esac\nexec /bin/cp "$@"\n', 0o755); await untouched(m, c, ['setup'], 'No space left'); fs.rmSync(m.to('/bin/cp'));
    await undone(m, c, ['setup'], {during: async (type, p) => { await next(m, 'launchctl bootout'); await sleep(300); await ctrlC(type, p); }});
    // Ctrl-C can't stop the putting back.
    await ctrlCs(m, () => undone(m, c, ['setup']));
    // A healthy reply from a different build must also restore the previous installation.
    const mismatch = `import os,socket
p=${J(m.to(STATE) + '/run/request.sock')}
if os.path.exists(p): os.unlink(p)
s=socket.socket(socket.AF_UNIX)
s.bind(p)
s.listen(9)
while True:
    with s.accept()[0] as c:
        c.recv(1024)
        c.sendall(b'{"status":"ready","version":"0.0.0","revision":"wrong"}\\n')`;
    await undone(m, m.version(5, {serve: ['/usr/bin/python3', '-I', '-c', mismatch]}), ['setup']);
    // This one takes the question and never answers.
    await undone(m, m.version(4, {serve: ['/usr/bin/python3', '-I', '-c', `import os,socket,time;p=${J(m.to(STATE) + '/run/request.sock')};os.path.exists(p) and os.unlink(p);s=socket.socket(socket.AF_UNIX);s.bind(p);s.listen(9);time.sleep(999)`]}), ['setup']);
    await undone(m, m.version(2, {serve: ['/usr/bin/false']}), ['setup'], {during: async (type, p) => { await next(m, 'launchctl bootstrap'); await sleep(2500); await ctrlC(type, p); }});
    // Also when nobody reads what it says any more, as with "| head".
    await undone(m, m.version(2, {serve: ['/usr/bin/false']}), ['setup'], {unheard: true, during: async (_, p) => { await next(m, 'launchctl bootout'); p.stdout.destroy(); p.stderr.destroy(); }});
  }),

  group('after a run that was cut off, the next one starts by putting back what was there', async m => {
    const a = m.version(1), b = m.version(2); await m.setUp(a); const files = m.files(), cut = (program, test, all) => m.run(program, ['setup'], [], {during: async () => { await next(m, 'launchctl bootout'); await when(test); m.kill(all); }}), half = () => m.read(ROOT + '/before/client') && !fs.existsSync(m.to(ROOT + '/bloodpact.new'));
    await cut(b, half); assert(m.read(ROOT + '/before/client')); done(await m.run(b, ['setup']), 'The last run was cut off', 'Restored the service. Its status is ready.', 'Installed, and answers: ready'); assert(!m.read(ROOT + '/before/client')); done(await m.run(a, ['setup'])); assert.deepEqual(m.files(), files); await m.works();
    // Somebody shuts out a lost phone before the next run. It stays shut out.
    await cut(b, half); await m.otherPhone(); const newer = m.read(STATE + '/passkeys.json'); done(await m.run(b, ['setup']), 'The last run was cut off'); assert(newer.equals(m.read(STATE + '/passkeys.json'))); done(await m.run(a, ['setup']));
    // A move to another address that was cut off is undone as a whole, with the phone that belongs to the old one.
    const phones = m.read(STATE + '/passkeys.json'), all = m.files(); m.write('/home/c.json', J({origin: `https://${OWN}:${m.outside}`})); await m.run(CLIENT, ['setup', '--change', 'c.json'], [['Return goes on', '\n']], {during: async () => { await when(() => fs.existsSync(m.to(STATE + '/passkeys.json.moved')) && m.read(PLIST)); m.kill(); }});
    done(await m.run(CLIENT, ['setup']), 'The last run was cut off', 'do that again', 'Ready.'); assert.equal(m.config().origin, m.address); assert(phones.equals(m.read(STATE + '/passkeys.json'))); assert.deepEqual(m.files(), all); await m.works();
    // A phone that was set up since is never replaced by the older one.
    await m.run(CLIENT, ['setup', '--change', 'c.json'], [['Return goes on', '\n']], {during: async () => { await when(() => fs.existsSync(m.to(STATE + '/passkeys.json.moved')) && m.read(PLIST)); m.kill(); }}); m.write(STATE + '/passkeys.json', phones); await m.otherPhone(); const later = m.read(STATE + '/passkeys.json'); done(await m.run(CLIENT, ['setup']), 'The last run was cut off'); assert(later.equals(m.read(STATE + '/passkeys.json'))); assert(!fs.existsSync(m.to(STATE + '/passkeys.json.moved'))); m.write(STATE + '/passkeys.json', phones);
    // Only the program is gone, not root's part of it, which hears that its terminal closed and puts everything back by itself.
    await cut(b, half, false); await when(() => m.launched() && !fs.existsSync(m.to(ROOT + '/before')) && !fs.existsSync(m.to(ROOT + '/before.new'))); await m.works(); assert.deepEqual(m.files(), all);
  }),

  group('a very first run that is cut off, or that doesn\'t start, leaves nothing running and can be repeated', async m => {
    const a = m.version(1), start = async test => { const r = await m.run(a, ['setup'], [['Your address: ', m.address + '\n']], {during: async (type, p) => { await when(test); await ctrlC(type, p); }}); assert.notEqual(r.code, 0); assert(!m.launched()); return r; };
    await start(() => m.calls().some(c => c.includes('RealName'))); assert(!m.read(ROOT + '/config.json')); const n = count(m, 'launchctl bootstrap');
    const r = await start(() => count(m, 'launchctl bootstrap') > n || m.read(PLIST)); assert(r.out.includes('Nothing was installed before, so nothing runs now.'), r.out); for (const f of [CLIENT, PLIST, ROOT + '/bloodpact', ROOT + '/config.json']) assert.equal(m.read(f), null, f);
    refused(await m.run(m.version(2, {serve: ['/usr/bin/false']}), ['setup'], [['Your address: ', m.address + '\n']]), 'nothing runs now'); await m.setUp(a);
  }),

  group('files that are damaged, lost or somebody else\'s', async m => {
    const {me} = await m.setUp(m.version(1)), b = m.version(2); await when(() => m.read(STATE + '/host.sealed'));
    for (const f of [`${ROOT}/wrapping.key`, `${STATE}/account.sealed`, `${STATE}/passkeys.json`, `${STATE}/host.sealed`]) { const good = m.read(f), mode = f.startsWith(ROOT) ? 0o640 : 0o600; m.write(f, good.subarray(0, 20), mode); await untouched(m, b, ['setup'], path.basename(f), 'it wasn\'t installed, and the one that is here runs on'); m.write(f, good, mode); }
    const f = ROOT + '/config.json', good = m.read(f); m.write(f, good.subarray(0, 20), 0o640); await untouched(m, b, ['setup'], 'config.json', 'nothing was changed'); m.write(f, good, 0o640);
    // Without its settings it needs the address again. The phone that is set up still counts, which the test shows.
    fs.rmSync(m.to(ROOT + '/config.json')); const phones = m.read(STATE + '/passkeys.json'), found = await m.run(CLIENT, ['setup'], [['The settings are missing', ''], ['Your address: ', m.address + '\n'], ['Waiting for approval', () => me.yes()]]); done(found, 'approved', 'Ready.'); assert(!found.out.includes('3 of 4')); assert.equal(m.config().origin, m.address); assert(phones.equals(m.read(STATE + '/passkeys.json')));
    // A program that is damaged, or changed between the first look and root's copy. macOS doesn't start a damaged one, not even once it was mended in place, so a good copy installs it.
    const p = m.read(b), hurt = Buffer.from(p); if (mac) hurt[p.length >> 1] ^= 1; m.write('/copy', p, 0o755); m.write(b, mac ? hurt : p + '# damaged\n', 0o755); await untouched(m, '/copy', ['setup'], 'invalid signature'); fs.rmSync(m.to(b)); m.write(b, p, 0o755);
    for (const f of ['provider', 'bloodpact']) { m.write('/swapped', m.to(`${ROOT}/${f}.new`)); await untouched(m, b, ['setup']); } fs.rmSync(m.to('/swapped'));
    // Without the wrapping key, neither a saved credential nor the phone's list cookie can be used.
    const recover = () => {
      const fresh = m.phone(m.address);
      return [['wrapping key is missing', ''], ['Return goes on', '\n'], ['Waiting for the phone', x => fresh.enroll(x)], ['Waiting for approval', () => fresh.yes()], [PROMPT, token + '\n']];
    };
    fs.rmSync(m.to(ROOT + '/wrapping.key')); done(await m.run(b, ['setup'], recover()), 'Ready.'); await m.works(); const aside = fs.readdirSync(m.to(STATE)).filter(f => f.includes('.before-')).map(f => f.split('.before-')[0]).sort(); assert.deepEqual(aside, ['account.sealed', 'host.sealed']);
    // Verify that the running service picks up the repaired files.
    const again = async (n = m.pid()) => { process.kill(Number(n), 'SIGKILL'); await when(() => m.pid() !== n && m.read(PLIST)); for (;;) { if ((await m.command(['status'])).startsWith('ready')) return; await sleep(200); } }, whole = async () => assert(!/Other computers/.test(await m.command(['status'])));
    for (const f of ['host.sealed', 'machines.json']) { m.write(`${STATE}/${f}`, 'xx'); await again(); assert.match(await m.command(['status']), /Other computers get no answer/); refused(await m.run(CLIENT, ['setup']), f); fs.rmSync(m.to(`${STATE}/${f}`)); done(await m.run(CLIENT, ['setup']), 'Ready.'); await whole(); assert.match(await m.command(['invite', 'Box']), /--code/); }
    fs.rmSync(m.to(ROOT + '/wrapping.key')); done(await m.run(CLIENT, ['setup'], recover()), 'Ready.'); await m.works(); assert(m.read(STATE + '/host.sealed'), 'the host still has its old keys in memory only');
    // A new token takes the place of the old one only once it works.
    const sealed = m.read(STATE + '/account.sealed'); assert.match(await m.command(['pair'], wrong), /Nothing was saved/); assert(sealed.equals(m.read(STATE + '/account.sealed'))); assert.match(await m.command(['pair'], token), /Revoke the previous service account/); assert(!sealed.equals(m.read(STATE + '/account.sealed'))); await m.works();
  }),
];
async function worker() { while (groups.length) await groups.shift()(); }
await Promise.all([worker(), worker()]);
console.log(failed ? `setup: ${failed} FAILED` : 'setup: all passed'); process.exit(failed ? 1 : 0);
