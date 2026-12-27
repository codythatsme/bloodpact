// One request and one reply per line on the test pipe. Only this peer knows the Node
// implementation. Both programs keep their own state between a question and its answer.
import crypto from 'node:crypto';
import readline from 'node:readline';
import {answer, ask, boxPublic, cardOf, check, codeOf, open, read, receive, seal, signPublic, trust} from '../messages.mjs';

const random = n => crypto.randomBytes(n), hex = b => Buffer.from(b).toString('hex'), from = h => Buffer.from(h, 'hex');
const ABOUT = {authTagLength: 16}, purpose = Buffer.from('vault-approval host keys 1');
const lock = (key, text, about = purpose) => { const nonce = random(12), c = crypto.createCipheriv('chacha20-poly1305', key, nonce, ABOUT); c.setAAD(about, {plaintextLength: text.length}); return Buffer.concat([nonce, c.update(text), c.final(), c.getAuthTag()]); };
const unlock = (key, file) => { const d = crypto.createDecipheriv('chacha20-poly1305', key, file.subarray(0, 12), ABOUT); d.setAAD(purpose, {plaintextLength: 64}); d.setAuthTag(file.subarray(-16)); return Buffer.concat([d.update(file.subarray(12, -16)), d.final()]); };

const other = {sign: random(32), seal: random(32)}, thief = random(32);
let host, card, seed, q, heard;

function reply([command, a, b, c]) {
  switch (command) {
    case 'public': return hex(boxPublic(from(a)));
    case 'seal': return hex(seal(from(a), from(b)));
    case 'open':
      try { return hex(open(from(a), from(b))); } catch { return 'refused'; }
    case 'start': {
      const key = from(a), secret = unlock(key, from(b));
      host = {sign: secret.subarray(0, 32), seal: secret.subarray(32)};
      card = cardOf(host); seed = from(c);
      return [card, signPublic(seed), cardOf(other), lock(key, Buffer.concat([other.sign, other.seal])), lock(key, secret, Buffer.alloc(0))].map(hex).join(' ');
    }
    case 'ask':
      q = ask(from(a), b === 'stranger' ? thief : seed, card);
      return hex(q.bytes) + ' ' + hex(q.id);
    case 'receive': return hex(receive(from(a), q, card).trimEnd());
    case 'read':
      heard = read(from(a), host);
      return [heard.machine, heard.text.trimEnd(), answer(heard.text.trimEnd(), heard, host)].map(hex).join(' ');
    case 'questions': {
      const swapped = ask('{}', seed, card);
      return [
        ask('', thief, card, {sealed: q.sealed}).bytes,
        Buffer.concat([q.bytes.subarray(0, 96), swapped.sealed]),
        Buffer.concat([signPublic(thief), q.bytes.subarray(32)]),
        ask('{}', seed, card, {to: cardOf(other).subarray(0, 32)}).bytes,
        ask('{}', seed, card, {label: 'vault-approval answer 1\n'}).bytes,
        ask('{}', seed, card, {inside: signPublic(thief)}).bytes,
        ask('{}', seed, card, {sealed: seal(Buffer.from('{}'), card.subarray(32))}).bytes,
        Buffer.concat([signPublic(seed), Buffer.alloc(64), q.sealed]),
        Buffer.concat([Buffer.alloc(96), q.sealed]),
      ].map(hex).join(' ');
    }
    case 'answers': {
      const another = read(ask('{}', random(32), card).bytes, host);
      return [answer('{}', another, host), answer('{}', {...heard, id: another.id}, host),
        answer('{}', heard, other), answer('{}', heard, host, {label: 'vault-approval question 1\n'})].map(hex).join(' ');
    }
    case 'trust':
      try { return trust(a, from(b)); } catch { return 'refused'; }
    case 'code': return codeOf(from(a), from(b));
    case 'check': return check(from(a));
    default: throw Error('unknown command ' + command);
  }
}
for await (const line of readline.createInterface({input: process.stdin})) console.log(reply(line.split(' ')));
