// Rules the compiler doesn't enforce, checked by reading the source in pkg/. build.sh runs this first.
// Every run also breaks each rule on purpose, to prove that it would be noticed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const C = ['sodium', 'p256', 'native']; // the only packages that may call C

// What the compiler sees: no lines that are only a comment, no gaps around dots and brackets, and no `r#` before a name.
// Comments after code stay in, so that nothing can hide behind a `//` inside a string.
const squeeze = text => text.replace(/^\s*\/\/.*$/gm, '').replace(/\br#(?=\w)/g, '').replace(/\s*([.{}[\]:])\s*/g, '$1');

// Each rule: what it forbids, and where it doesn't apply.
const rules = [
  ["Blood's own cryptography", /\bstd\.crypto\b/],
  ["Blood's own TLS", /(?<![\w.])tls\.\w|\bhttp\.tls\b|Dep\{name:"tls\b/],
  ['unsafe memory access', /\bstd\.Unsafe\b/, pkg => C.includes(pkg)],
  ['C code', /\bextern\b|@(export|c_fn|objc)|\bFfi\{(?!\})/, pkg => C.includes(pkg)],
  ['a decision that reaches the system itself', /\bstd\.(sys|os|tasks)\b/, (pkg, file) => pkg !== 'core' || file.endsWith('_tests.blood')],
];

// The rules that `text` breaks, as if it were pkg/PKG/FILE.
function broken(pkg, file, text) {
  if (/\.(c|h|S|s|o|a|dylib|so)$/.test(file)) return C.includes(pkg) ? [] : ['C code'];
  if (!file.endsWith('.blood')) return [];
  const seen = squeeze(text);
  return rules.filter(([, bad, fine]) => bad.test(seen) && !fine?.(pkg, file)).map(([name]) => name);
}

// ---- the proof
const TLS = "Blood's own TLS", CRYPTO = "Blood's own cryptography", REACH = 'a decision that reaches the system itself';
for (const [pkg, file, text, want] of [
  ['host', 'a.blood', 'let h = std.crypto.sha256(d)', CRYPTO],
  ['core', 'a_tests.blood', 'test "x" { std.crypto.random.bytes() }', CRYPTO],
  ['sodium', 'a.blood', 'let h = std\n    . crypto\n    .sha256(d)', CRYPTO],
  ['host', 'a.blood', 'let h = std.r#crypto.sha256(d)', CRYPTO],
  ['host', 'a.blood', 'log("http://x ${std.crypto.sha256(d)}")', CRYPTO],
  ['host', 'a.blood', 'let c = tls.io.connect()', TLS],
  ['host', 'a.blood', 'fn f(c: tls.Config) {}', TLS],
  ['app', 'a.blood', 'provide { http.tls.Live } {}', TLS],
  ['app', 'package.blood', 'deps: [\n Dep { name: "tls", source: .Blood }]', TLS],
  ['app', 'package.blood', 'deps: [Dep { name: "tls.io", source: .Blood }]', TLS],
  ['app', 'package.blood', 'deps: [Dep {\n name: "http.tls" }]', TLS],
  ['host', 'a.blood', 'provide { std.Unsafe } {}', 'unsafe memory access'],
  ['core', 'a_tests.blood', 'provide { std.Unsafe } {}', 'unsafe memory access'],
  ['host', 'a.blood', 'pub extern service Sys { fn kill(p: i32) -> i32 = "kill" }', 'C code'],
  ['app', 'package.blood', 'ffi: Ffi { symbols: ["kill"] }', 'C code'],
  ['app', 'package.blood', 'ffi: Ffi {\n macos: Link { c_sources: ["x.c"] } }', 'C code'],
  ['app', 'a.blood', '@export("f") pub fn f() {}', 'C code'],
  ['host', 'x.c', 'int x;', 'C code'],
  ['core', 'a.blood', 'fn f() needs { std.sys.Fs } {}', REACH],
  ['core', 'a.blood', 'let a = std.os.args()', REACH],
  ['core', 'deep/a.blood', 'std.tasks.sleep(1)', REACH],
]) assert.deepEqual(broken(pkg, file, text), [want], `the guard missed or misread this in pkg/${pkg}/${file}: ${text}`);
for (const [pkg, file, text] of [
  ['core', 'a.blood', '/// Never uses std.crypto or std.sys.\nfn f() -> str { "tls" }'],
  ['core', 'a_tests.blood', 'provide { std.sys.Host } {}'],
  ['host', 'a.blood', 'std.sys.Fs.read(p)?; http.Response.text(200, "x"); let title = titles.first()'],
  ['app', 'package.blood', 'ffi: Ffi {}\n deps: [Dep { name: "http", source: .Blood }]'],
  ['native', 'a.blood', 'pub extern service Raw {}'],
  ['native', 'x.c', 'int x;'],
]) assert.deepEqual(broken(pkg, file, text), [], `the guard refused something fine: ${text}`);

// ---- the real source
const root = path.join(import.meta.dirname, '..', 'pkg'), found = [];
let files = 0;
for (const pkg of fs.readdirSync(root)) {
  if (!fs.statSync(path.join(root, pkg)).isDirectory()) continue;
  for (const file of fs.readdirSync(path.join(root, pkg), {recursive: true}).map(String)) {
    const full = path.join(root, pkg, file); if (!fs.statSync(full).isFile()) continue;
    if (file.endsWith('.blood')) files++;
    for (const name of broken(pkg, file, fs.readFileSync(full, 'utf8'))) found.push(`pkg/${pkg}/${file}: ${name}`);
  }
}
// Moved or empty source must not look like clean source.
for (const pkg of C) assert(fs.existsSync(path.join(root, pkg, 'package.blood')), `pkg/${pkg} is missing`);
if (found.length) { console.log('Not allowed here:\n  ' + found.join('\n  ')); process.exit(1); }
console.log(`guard: ${files} files keep the rules`);
