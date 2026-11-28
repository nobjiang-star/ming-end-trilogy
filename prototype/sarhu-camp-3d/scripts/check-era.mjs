// Scan shipped copy and metadata; the source comments also document prohibited terms.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const prohibited = /红夷(?:大)?炮|关宁铁骑|乌真超哈|三大营|神机营|戚家军|三叠阵|楔形阵|马铠|长辫|补服|棱堡|后金炮队/g;
let violations = 0;
function check(text, file) {
  for (const match of text.replaceAll('无马铠', '无护甲战马').matchAll(prohibited)) {
    console.error(`${file}: ${match[0]}`);
    violations++;
  }
}
function scan(file) {
  if (fs.statSync(file).isDirectory()) {
    for (const name of fs.readdirSync(file)) scan(path.join(file, name));
    return;
  }
  if (/\.(?:html|json)$/.test(file)) return check(fs.readFileSync(file, 'utf8'), file);
  if (!file.endsWith('.ts')) return;
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isStringLiteralLike(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isTemplateHead(node)) check(node.text, file);
    ts.forEachChild(node, visit);
  }
  visit(source);
}
for (const file of ['src', 'public', 'index.html']) scan(file);
console.log(`1619 文本扫描 · ${violations} 处违规`);
process.exitCode = violations ? 1 : 0;
