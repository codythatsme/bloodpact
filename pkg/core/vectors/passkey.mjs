// Writes passkey.json: a phone's answers, made with Node's OpenSSL instead of our own code. node pkg/core/vectors/passkey.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sha = b => crypto.createHash('sha256').update(b).digest(), b64u = b => Buffer.from(b).toString('base64url');
const origin = 'https://approve.example.org:8443', site = 'approve.example.org';
const {privateKey, publicKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'}), jwk = publicKey.export({format: 'jwk'});
const x = Buffer.from(jwk.x, 'base64url'), y = Buffer.from(jwk.y, 'base64url'), raw = Buffer.from('made-up passkey id 1');
const client = (type, challenge, o = origin, more = {}) => Buffer.from(JSON.stringify({type, challenge, origin: o, crossOrigin: false, ...more}));

// What the challenge in passkey_tests.blood must come to, worked out here a second time.
const covered = minutes => JSON.stringify({v: 3, id: 'A'.repeat(32), nonce: 'B'.repeat(64), machine: 'Linux box', key: b64u(Buffer.alloc(32, 9)), kind: 'use', item: 'vault/key|login', mapping: 'password/field-a', title: 'Démo', url: 'https://example.org/login?x=1', method: 'POST',
  body: '{"p":"{{password}}"}', website: '', username: '', purpose: '', headers: ['Content-Type', 'application/json'], fields: [], minutes});
const once = b64u(sha(covered(0))), window = b64u(sha(covered(15)));

const maker = Buffer.from('fbfc3007154e4ecc8c0b6e020557d7bd', 'hex'), onePassword = Buffer.from('bada5566a7aa401fbd9645619a55120d', 'hex');
const setup = b64u(Buffer.alloc(32, 7));
function register({flags = 0x45, by = maker, type = 'webauthn.create', from = origin, at = site, point = [x, y], challenge = setup, alg = 'a5010203262001215820'} = {}) {
  const len = Buffer.alloc(2); len.writeUInt16BE(raw.length);
  const auth = Buffer.concat([sha(at), Buffer.from([flags]), Buffer.alloc(4), by, len, raw, Buffer.from(alg, 'hex'), point[0], Buffer.from('225820', 'hex'), point[1]]);
  return {client: b64u(client(type, challenge, from)), auth: b64u(auth)};
}
function sign(challenge, {flags = 5, from = origin, at = site, type = 'webauthn.get', key = privateKey, more = {}, id = b64u(raw)} = {}) {
  const c = client(type, challenge, from, more), auth = Buffer.concat([sha(at), Buffer.from([flags]), Buffer.alloc(4)]);
  return {id, client: b64u(c), auth: b64u(auth), signature: b64u(crypto.sign('sha256', Buffer.concat([auth, sha(c)]), key))};
}
const other = crypto.generateKeyPairSync('ec', {namedCurve: 'P-256'}).privateKey, good = sign(once);
const flipped = b64u(Buffer.from(good.signature, 'base64url').map((b, i, all) => i === all.length - 1 ? b ^ 1 : b));
fs.writeFileSync(path.join(import.meta.dirname, 'passkey.json'), JSON.stringify({
  once, window, id: b64u(raw), key: Buffer.concat([x, y]).toString('hex'),
  approvals: {once: good, window: sign(window)},
  forged: {
    'no Face ID': sign(once, {flags: 1}), 'nobody there': sign(once, {flags: 4}), 'another site': sign(once, {from: 'https://evil.example'}), 'another site key': sign(once, {at: 'evil.example'}),
    'another phone': sign(once, {key: other}), 'an unknown key': sign(once, {id: 'bm9wZQ'}), 'another request': sign(b64u(crypto.randomBytes(32))), 'a setup answer': sign(once, {type: 'webauthn.create'}),
    'inside another page': sign(once, {more: {crossOrigin: true}}), 'a changed signature': {...good, signature: flipped}, 'no signature': {...good, signature: ''}, 'not base64': {...good, auth: '!!'},
    'no client data': {...good, client: ''}, 'client data changed after signing': {...good, client: b64u(client('webauthn.get', once, origin, {extra: 1}))},
  },
  registration: register(),
  unregistered: {
    'no Face ID': register({flags: 0x41}), 'no key': register({flags: 5}), 'another challenge': register({challenge: once}), 'an approval': register({type: 'webauthn.get'}), 'another site': register({from: 'https://evil.example'}),
    'another site key': register({at: 'evil.example'}), 'not on the curve': register({point: [x, x]}), 'another kind of key': register({alg: 'a5010203272001215820'}),
    'cut short': {...register(), auth: register().auth.slice(0, 180)}, 'nothing': {client: '', auth: ''},
  },
  in_1password: register({by: onePassword}),
}, null, 1) + '\n');
