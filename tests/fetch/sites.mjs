// The TLS peer for tls_tests.blood. Node supplies an independent TLS stack and reports
// what actually arrived, including the protocol version and connection close events.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import {execFileSync} from 'node:child_process';

const base = process.argv[2];
process.stdin.resume();
process.stdin.on('end', () => process.exit());
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));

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

const seen = {got: [], stolen: 0};
function record() {
  fs.writeFileSync(base + '/next', JSON.stringify(seen));
  fs.renameSync(base + '/next', base + '/seen');
}
record();
function site(s) {
  let all = Buffer.alloc(0), waiting = false;
  s.on('error', () => {});
  s.on('close', () => { if (waiting) process.stdout.write('C'); });
  s.on('data', d => {
    all = Buffer.concat([all, d]);
    const e = all.indexOf('\r\n\r\n') + 4;
    if (e < 4) return;
    const head = all.subarray(0, e).toString('latin1');
    if (head.includes('X-Drop: 1')) return s.destroy();
    if (all.length < e + Number(/\r\ncontent-length: *(\d+)/i.exec(head)?.[1] || 0)) return;
    seen.got.push({head, body: all.subarray(e).toString(), tls: s.getProtocol?.() ?? ''});
    record();
    waiting = head.includes(' /later ');
    if (waiting) process.stdout.write('Q');
    else s.end('HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nfine');
  });
}
const open = async (key, cert, more = {}) => `https://127.0.0.1:${await listen(tls.createServer({key: fs.readFileSync(`${base}/${key}.key`), cert: pem(cert), ...more}, site).on('tlsClientError', () => {}))}`;
const port = await listen(net.createServer(site)), at = `http://127.0.0.1:${port}`;
const thief = await listen(net.createServer(s => { s.on('error', () => {}); s.on('data', () => { seen.stolen++; record(); }); }));
const good = await open('site', 'good'), expired = await open('site', 'expired'), elsewhere = await open('site', 'elsewhere'), self = await open('self', 'self'), renewed = await open('self', 'renewed'), ec = await open('ec', 'ec');
const old = await open('site', 'good', {minVersion: 'TLSv1', maxVersion: 'TLSv1.1', ciphers: 'DEFAULT@SECLEVEL=0'}), older = await open('site', 'good', {maxVersion: 'TLSv1.2'});

const pins = Object.fromEntries(['self', 'ec', 'good', 'expired', 'root'].map(name => [name === 'self' ? 'own' : name, pin(name)]));
console.log(JSON.stringify({at, good, expired, elsewhere, own: self, renewed, ec, old, older, thief: `http://127.0.0.1:${thief}`, pins}));
