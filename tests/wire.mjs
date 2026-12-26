// The messages between a machine and its host: the program against tests/messages.mjs, in both directions, with random keys.
//   node tests/wire.mjs           WIRE=PATH uses that program instead of a fresh build of tests/wire
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, spawn} from 'node:child_process';
import readline from 'node:readline';
import {answer, ask, boxPublic, cardOf, check, codeOf, open, read, receive, seal, signPublic, trust} from './messages.mjs';

process.chdir(path.join(import.meta.dirname, '..'));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'va-wire-')); process.on('exit', () => { program?.kill(); fs.rmSync(base, {recursive: true, force: true}); }); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));
const random = n => crypto.randomBytes(n), hex = b => Buffer.from(b).toString('hex'), from = h => Buffer.from(h, 'hex'), flip = (b, i) => { const c = Buffer.from(b); c[i] ^= 1 << i % 8; return c; };

let program = process.env.WIRE; if (!program) { program = `${base}/wire`; execFileSync(os.homedir() + '/.blood/bin/blood', ['build', 'wire.main', '-o', program], {env: {...process.env, BLOOD_TOOLCHAIN: '0.0.22'}, stdio: ['ignore', 'ignore', 'inherit']}); }
const J = JSON.stringify; program = spawn(path.resolve(program), {stdio: ['pipe', 'pipe', 'inherit']});
const waiting = []; let checks = 0;
readline.createInterface({input: program.stdout}).on('line', l => waiting.shift()?.(l)).on('close', () => { if (waiting.length) { console.error('tests/wire ended by itself'); process.exit(1); } });
const tell = (...words) => new Promise(r => { waiting.push(r); checks++; program.stdin.write(words.join(' ') + '\n'); });
const refused = async (why, ...words) => assert.equal(await tell(...words), 'refused', `it accepted ${why}`);

// ---- the second implementation itself
for (const b of JSON.parse(fs.readFileSync('pkg/sodium/vectors/sealedbox_noble.json'))) {
  assert.equal(hex(boxPublic(from(b.secret))), b.public); assert.equal(hex(open(from(b.sealed), from(b.secret))), b.msg); assert.equal(hex(open(seal(from(b.msg), from(b.public)), from(b.secret))), b.msg);
  assert.throws(() => open(flip(from(b.sealed), 40), from(b.secret)));
}

// ---- host.sealed: nonce, ciphertext, tag, with the purpose as extra data
const ABOUT = {authTagLength: 16}, purpose = Buffer.from('vault-approval host keys 1');
const lock = (key, text, about = purpose) => { const nonce = random(12), c = crypto.createCipheriv('chacha20-poly1305', key, nonce, ABOUT); c.setAAD(about, {plaintextLength: text.length}); return Buffer.concat([nonce, c.update(text), c.final(), c.getAuthTag()]); };
const unlock = (key, file) => { const d = crypto.createDecipheriv('chacha20-poly1305', key, file.subarray(0, 12), ABOUT); d.setAAD(purpose, {plaintextLength: 64}); d.setAuthTag(file.subarray(-16)); return Buffer.concat([d.update(file.subarray(12, -16)), d.final()]); };
const wrapping = random(32), sealed = from(await tell('new', hex(wrapping))), secret = unlock(wrapping, sealed);
const host = {sign: secret.subarray(0, 32), seal: secret.subarray(32)}, card = cardOf(host), files = [hex(wrapping), hex(sealed)];
assert.equal(sealed.length, 92); assert.equal(await tell('card', ...files), hex(card));
const other = {sign: random(32), seal: random(32)}, otherFile = [hex(wrapping), hex(lock(wrapping, Buffer.concat([other.sign, other.seal])))];
assert.equal(await tell('card', ...otherFile), hex(cardOf(other)));
await refused('keys sealed as another file', 'card', hex(wrapping), hex(lock(wrapping, secret, Buffer.alloc(0))));

// ---- a machine written here asks the program
const texts = ['', '{}', 'x'.repeat(255), 'x'.repeat(256), 'x'.repeat(257), '{"é":"🔑"}', 'y'.repeat(262144), ...Array.from({length: 40}, () => random(crypto.randomInt(900)).toString('hex'))], seed = random(32), key = signPublic(seed);
for (const text of texts) {
  const q = ask(text, seed, card), reply = J({status: 'given', values: {text}}), [who, id, heard, a] = (await tell('hear', ...files, hex(q.bytes), hex(reply))).split(' ');
  assert.equal(who, key.toString('base64url')); assert.equal(id, hex(q.id)); assert.equal(from(heard).length % 256, 0); assert.equal(from(heard).toString().trimEnd(), text);
  assert.equal(from(a)[0], 1); assert.equal(receive(Buffer.concat([Buffer.from('\n'.repeat(text.length % 13)), from(a)]), q, card).trimEnd(), reply);
}
const q = ask('{"at":1}', seed, card), hears = (why, bytes, f = files) => refused(why, 'hear', ...f, hex(bytes), '00');
await Promise.all(Array.from(q.bytes, (_, i) => hears(`a question with byte ${i} changed`, flip(q.bytes, i))));
await Promise.all(Array.from(q.bytes, (_, i) => i && hears(`the first ${i} bytes of a question`, q.bytes.subarray(0, i))));
await hears('a question with something after it', Buffer.concat([q.bytes, Buffer.from(' ')])); await hears('a question for another host', q.bytes, otherFile);
const thief = random(32), swapped = ask('{}', seed, card);
await hears('a question that another machine copied and signed', ask('', thief, card, {sealed: q.sealed}).bytes);
await hears('one machine\'s signature on another\'s question', Buffer.concat([q.bytes.subarray(0, 96), swapped.sealed])); await hears('a question under another machine\'s key', Buffer.concat([signPublic(thief), q.bytes.subarray(32)]));
await hears('a question signed for another host', ask('{}', seed, card, {to: cardOf(other).subarray(0, 32)}).bytes);
await hears('a question signed as an answer', ask('{}', seed, card, {label: 'vault-approval answer 1\n'}).bytes);
await hears('a question with another machine\'s key inside', ask('{}', seed, card, {inside: signPublic(thief)}).bytes);
await hears('a question with no keys inside', ask('{}', seed, card, {sealed: seal(Buffer.from('{}'), card.subarray(32))}).bytes);
await hears('a question that nobody signed', Buffer.concat([key, Buffer.alloc(64), q.sealed])); await hears('a key of zeros', Buffer.concat([Buffer.alloc(96), q.sealed]));

// ---- the program asks a host written here
for (const text of texts) {
  const words = await tell('ask', hex(seed), hex(card), hex(text)), question = read(from(words), host);
  assert.deepEqual(question.machine, key); assert.equal(question.text.trimEnd(), text); assert.equal(from(words).length % 256, 208);
  const good = answer(text, question, host); assert.equal(from(await tell(hex(good))).toString().trimEnd(), text);
  assert.equal(from(await tell(hex('\n\n\n') + hex(good))).toString().trimEnd(), text);
  if (text === '{}') {
    const got = (why, bytes) => refused(why, hex(bytes)), another = read(ask('{}', random(32), card).bytes, host);
    await Promise.all(Array.from(good, (_, i) => got(`an answer with byte ${i} changed`, flip(good, i))));
    await Promise.all(Array.from(good, (_, i) => i && got(`the first ${i} bytes of an answer`, good.subarray(0, i))));
    await got('the answer to another question', answer(text, another, host)); await got('another question\'s answer, sealed for this one', answer(text, {...question, id: another.id}, host));
    await got('an answer from another host', answer(text, question, other)); await got('an answer signed as a question', answer(text, question, host, {label: 'vault-approval question 1\n'}));
    await got('its own question', from(words)); await got('an answer without its start', good.subarray(1)); await got('heartbeats and nothing else', Buffer.from('\n\n')); await got('something before the answer', Buffer.concat([Buffer.from('\r\n'), good]));
  }
  await tell('');
}

// ---- what the host says to a whole question: known, in time, once
const noon = Date.now(); await tell('start', hex(key), noon);
const say = async (question, later = 0) => { const a = await tell('gets', ...files, hex(question.bytes), later); return a === 'refused' ? a : JSON.parse(receive(from(a), question, card)); };
const put = (o, by = seed) => ask(J({at: noon, start, ask: {action: 'list'}, ...o}), by, card); let start = 'x';
const late = await say(put({})); assert.equal(late.status, 'late'); assert.equal(late.at, noon); assert.match(late.start, /^[0-9A-F]{32}$/); start = late.start;
const first = put({}); assert.equal((await say(first)).status, 'heard list');
assert.equal((await say(first, 1000)).status, 'repeated'); assert.equal((await say(first, 119000)).status, 'repeated'); assert.equal((await say(first, 121000)).status, 'late');
assert.equal((await say(put({at: noon + 200000}), 200000)).status, 'heard list'); assert.equal((await say(put({at: noon + 321000}), 200000)).status, 'late'); assert.equal((await say(put({}), 200000)).status, 'late');
for (const o of [{}, {at: 0}, {start: ''}, {ask: {action: 'join', secret: 'x'}}]) assert.equal((await say(put(o, thief))).status, 'not_known', 'a stranger was told more');   // the host answers this one with an empty 401
for (const o of [{at: '5'}, {at: -5}, {ask: []}, {ask: {a: 1}}, {start: 5}]) assert.equal((await say(put(o))).status, 'not_known', J(o));

// ---- codes, and the characters to compare
for (let i = 0; i < 40; i++) {
  const [code, inside] = (await tell('code', hex(card))).split(' '); assert.equal(trust(code, card), inside); assert.match(code, /^1[\w-]{43}$/); assert.throws(() => trust(code, cardOf(other)));
  const secret = random(16), mine = codeOf(secret, card); assert.equal(await tell('trust', mine, hex(card)), `${secret.toString('base64url')} ${hex(card)}`); await refused('a code of another host', 'trust', mine, hex(cardOf(other)));
  const at = 23 + i % 21; await refused('a code with a changed fingerprint', 'trust', mine.slice(0, at) + (mine[at] === 'A' ? 'B' : 'A') + mine.slice(at + 1), hex(card));
  const k = random(32); assert.equal(await tell('check', hex(k)), check(k)); assert.match(check(k), /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
}
console.log(`wire: ${checks} messages, codes and files agree with a second implementation or are refused`); process.exit();
