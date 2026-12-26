// The messages between a machine and its host, written a second time from docs/design.md, so that two mistakes would have to agree.
// Nothing here comes from the program's own code. tests/wire.mjs checks it against boxes made by noble, and the program against it.
import crypto from 'node:crypto';

const cat = (...parts) => Buffer.concat(parts.map(p => typeof p === 'string' ? Buffer.from(p) : p)), sha = (...parts) => crypto.createHash('sha256').update(cat(...parts)).digest();
const b64u = b => b.toString('base64url');

// ---- libsodium's sealed box: X25519, then HSalsa20 for the key, BLAKE2b for the nonce, and XSalsa20 with Poly1305
const x25519 = secret => crypto.createPrivateKey({key: cat(Buffer.from('302e020100300506032b656e04220420', 'hex'), secret), format: 'der', type: 'pkcs8'});
export const boxPublic = secret => Buffer.from(crypto.createPublicKey(x25519(secret)).export({format: 'jwk'}).x, 'base64url');
const shared = (secret, to) => crypto.diffieHellman({privateKey: x25519(secret), publicKey: crypto.createPublicKey({key: {kty: 'OKP', crv: 'X25519', x: b64u(to)}, format: 'jwk'})});

const words = b => Array.from({length: b.length / 4}, (_, i) => b.readUInt32LE(4 * i)), bytes = w => { const b = Buffer.alloc(4 * w.length); w.forEach((x, i) => b.writeUInt32LE(x >>> 0, 4 * i)); return b; };
function rounds(x) {   // the twenty rounds of Salsa20
  x = Uint32Array.from(x); const r = (a, b, c, n) => { const s = x[b] + x[c] | 0; x[a] ^= s << n | s >>> 32 - n; };
  const quarter = (a, b, c, d) => { r(b, a, d, 7); r(c, b, a, 9); r(d, c, b, 13); r(a, d, c, 18); };
  for (let i = 0; i < 10; i++) {
    quarter(0, 4, 8, 12); quarter(5, 9, 13, 1); quarter(10, 14, 2, 6); quarter(15, 3, 7, 11);
    quarter(0, 1, 2, 3); quarter(5, 6, 7, 4); quarter(10, 11, 8, 9); quarter(15, 12, 13, 14);
  }
  return x;
}
const SIGMA = words(Buffer.from('expand 32-byte k'));
const state = (k, n) => [SIGMA[0], ...k.slice(0, 4), SIGMA[1], ...n, SIGMA[2], ...k.slice(4), SIGMA[3]];
const hsalsa = (key, nonce) => { const x = rounds(state(words(key), words(nonce))); return bytes([0, 5, 10, 15, 6, 7, 8, 9].map(i => x[i])); };
function xsalsa(key, nonce, length) {
  const k = words(hsalsa(key, nonce.subarray(0, 16))), n = words(nonce.subarray(16)), out = [];
  for (let i = 0; i * 64 < length; i++) { const s = state(k, [...n, i, 0]), x = rounds(s); out.push(bytes(s.map((w, j) => w + x[j]))); }
  return Buffer.concat(out).subarray(0, length);
}
const little = b => b.length ? BigInt('0x' + Buffer.from(b).reverse().toString('hex')) : 0n;
function poly1305(key, text) {
  const r = little(key.subarray(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn, p = (1n << 130n) - 5n; let a = 0n;
  for (let i = 0; i < text.length; i += 16) { const block = text.subarray(i, i + 16); a = (a + little(block) + (1n << BigInt(8 * block.length))) * r % p; }
  return Buffer.from((a + little(key.subarray(16)) & (1n << 128n) - 1n).toString(16).padStart(32, '0'), 'hex').reverse();
}
const IV = ['6a09e667f3bcc908', 'bb67ae8584caa73b', '3c6ef372fe94f82b', 'a54ff53a5f1d36f1', '510e527fade682d1', '9b05688c2b3e6c1f', '1f83d9abfb41bd6b', '5be0cd19137e2179'].map(h => BigInt('0x' + h));
const ORDER = ['0123456789abcdef', 'ea489fd61c02b753', 'b8c052fdae367194', '7931dcbe265a40f8', '905724afe1bc683d', '2c6a0b834d75fe19', 'c51fed4a0763928b', 'db7ec13950f4862a', '6fe9b308c2d714a5', 'a2847615fb9e3cd0'];
function blake2b(text, size) {   // for at most 128 bytes, which is one block
  const M = (1n << 64n) - 1n, m = Buffer.alloc(128); text.copy(m); const w = Array.from({length: 16}, (_, i) => m.readBigUInt64LE(8 * i));
  const h = [...IV]; h[0] ^= 0x01010000n ^ BigInt(size); const v = [...h, ...IV]; v[12] ^= BigInt(text.length); v[14] ^= M;
  const turn = (x, n) => (x >> n | x << 64n - n) & M;
  const mix = (a, b, c, d, x, y) => { v[a] = v[a] + v[b] + x & M; v[d] = turn(v[d] ^ v[a], 32n); v[c] = v[c] + v[d] & M; v[b] = turn(v[b] ^ v[c], 24n); v[a] = v[a] + v[b] + y & M; v[d] = turn(v[d] ^ v[a], 16n); v[c] = v[c] + v[d] & M; v[b] = turn(v[b] ^ v[c], 63n); };
  for (let i = 0; i < 12; i++) { const s = [...ORDER[i % 10]].map(c => w[parseInt(c, 16)]); [[0, 4, 8, 12], [1, 5, 9, 13], [2, 6, 10, 14], [3, 7, 11, 15], [0, 5, 10, 15], [1, 6, 11, 12], [2, 7, 8, 13], [3, 4, 9, 14]].forEach((q, j) => mix(...q, s[2 * j], s[2 * j + 1])); }
  const out = Buffer.alloc(64); h.forEach((x, i) => out.writeBigUInt64LE(x ^ v[i] ^ v[i + 8], 8 * i)); return out.subarray(0, size);
}
const boxKey = (secret, to) => hsalsa(shared(secret, to), Buffer.alloc(16)), xor = (a, b) => a.map((x, i) => x ^ b[i]);
export function seal(text, to, once = crypto.randomBytes(32)) {
  const from = boxPublic(once), stream = xsalsa(boxKey(once, to), blake2b(cat(from, to), 24), 32 + text.length), hidden = xor(text, stream.subarray(32));
  return cat(from, poly1305(stream.subarray(0, 32), hidden), hidden);
}
export function open(box, secret) {
  const from = box.subarray(0, 32), hidden = box.subarray(48), stream = xsalsa(boxKey(secret, from), blake2b(cat(from, boxPublic(secret)), 24), 32 + hidden.length);
  if (!poly1305(stream.subarray(0, 32), hidden).equals(box.subarray(32, 48))) throw Error('not sealed for this key, or changed');
  return Buffer.from(xor(hidden, stream.subarray(32)));
}

// ---- signatures
const ed25519 = seed => crypto.createPrivateKey({key: cat(Buffer.from('302e020100300506032b657004220420', 'hex'), seed), format: 'der', type: 'pkcs8'});
export const signPublic = seed => Buffer.from(crypto.createPublicKey(ed25519(seed)).export({format: 'jwk'}).x, 'base64url');
const sign = (seed, ...parts) => crypto.sign(null, cat(...parts), ed25519(seed));
const signed = (key, signature, ...parts) => crypto.verify(null, cat(...parts), crypto.createPublicKey({key: {kty: 'OKP', crv: 'Ed25519', x: b64u(key)}, format: 'jwk'}), signature);

// ---- the messages. A host is {sign, seal}, its two secrets; a card is their two public keys, 64 bytes
const QUESTION = 'vault-approval question 1\n', ANSWER = 'vault-approval answer 1\n', padded = t => { const b = Buffer.from(t); return cat(b, Buffer.alloc((256 - b.length % 256) % 256, ' ')); };
export const cardOf = host => cat(signPublic(host.sign), boxPublic(host.seal));

/** A question from the machine with this seed. `inside`, `claimed` and `label` are only for making wrong ones. */
export function ask(text, seed, card, {inside = signPublic(seed), claimed = signPublic(seed), label = QUESTION, to = card.subarray(0, 32), reply = crypto.randomBytes(32), sealed = seal(cat(inside, boxPublic(reply), padded(text)), card.subarray(32))} = {}) {
  return {bytes: cat(claimed, sign(seed, label, to, claimed, sealed), sealed), sealed, reply, id: sha(sealed)};
}
export function read(question, host) {
  const machine = question.subarray(0, 32), sealed = question.subarray(96);
  if (!signed(machine, question.subarray(32, 96), QUESTION, signPublic(host.sign), machine, sealed)) throw Error('not signed by this machine for this host');
  const inside = open(sealed, host.seal); if (!inside.subarray(0, 32).equals(machine)) throw Error('sealed by another machine');
  return {machine, id: sha(sealed), reply: inside.subarray(32, 64), text: inside.subarray(64).toString()};
}
export function answer(text, {id, reply}, host, {label = ANSWER} = {}) { const sealed = seal(padded(text), reply); return cat('\x01', sign(host.sign, label, id, sealed), sealed); }
export function receive(stream, {id, reply}, card) {
  let from = 0; while (stream[from] === 10) from++;
  if (stream[from] !== 1) throw Error('something else than heartbeats before the answer');
  const signature = stream.subarray(from + 1, from + 65), sealed = stream.subarray(from + 65);
  if (!signed(card.subarray(0, 32), signature, ANSWER, id, sealed)) throw Error('not signed by this host for this question');
  return open(sealed, reply).toString();
}

// ---- joining
const fingerprint = card => sha('vault-approval host 1\n', card).subarray(0, 16);
export const codeOf = (secret, card) => '1' + b64u(cat(secret, fingerprint(card)));
export function trust(code, card) { const b = Buffer.from(code.slice(1), 'base64url'); if (code.length !== 44 || code[0] !== '1' || !b.subarray(16).equals(fingerprint(card))) throw Error('not the host that made this code'); return b64u(b.subarray(0, 16)); }
/** The eight characters: the first 40 bits of the hash, five at a time. */
export const check = key => { const bits = BigInt('0x' + sha('vault-approval machine 1\n', key).subarray(0, 5).toString('hex')).toString(2).padStart(40, '0'); return bits.match(/.{5}/g).map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[parseInt(b, 2)]).join('').replace(/^..../, '$&-'); };
