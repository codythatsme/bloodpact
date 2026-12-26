// Writes unseen.blood from the Unicode data in this Node: node pkg/core/unseen.mjs
// Blood's std can't say which category a character is in.
import fs from 'node:fs';
import path from 'node:path';

// Where a run of matching characters starts, then where the next other one is, and so on.
function edges(wanted) {
  const out = []; let inside = false;
  for (let c = 0; c < 0x110000; c++) if (wanted.test(String.fromCodePoint(c)) !== inside) { out.push(c); inside = !inside; }
  return inside ? [...out, 0x110000] : out;
}
function table(note, name, wanted) {
  const all = edges(wanted).map(c => '0x' + c.toString(16)), lines = [];
  for (let i = 0; i < all.length; i += 16) lines.push('    ' + all.slice(i, i + 16).join(', '));
  return `/// ${note}\npriv const ${name}: [u32; ${all.length}] = [\n${lines.join(',\n')}\n]\n`;
}
fs.writeFileSync(path.join(import.meta.dirname, 'unseen.blood'), `/// Characters a person can't see or that change how others are shown, from Unicode ${process.versions.unicode}. Made by unseen.mjs.
/// Each table holds the start of a range, then its end (one past), then the next start.
namespace core

${table('Control, format, private-use, surrogate, unassigned, line and paragraph separator characters.', 'UNSEEN', /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Cn}\p{Zl}\p{Zp}]/u)}
${table('Control and format characters only.', 'CONTROL', /[\p{Cc}\p{Cf}]/u)}`);
