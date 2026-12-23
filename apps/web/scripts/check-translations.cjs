/** Lists the texts of the site that have no French translation in src/lib/fr.ts. */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const src = path.join(__dirname, '../src');
const dictionary = { exports: {} };
new Function('exports', ts.transpile(fs.readFileSync(path.join(src, 'lib/fr.ts'), 'utf8'), { module: ts.ModuleKind.CommonJS }))(dictionary.exports);
const { fr } = dictionary.exports;
const used = new Map();

function readFile(file) {
  const add = (text) => { if (!used.has(text)) used.set(text, path.relative(src, file)); };
  /** t('…'), t(condition ? '…' : '…') */
  const addText = (node) => {
    if (ts.isStringLiteral(node)) add(node.text);
    else if (ts.isConditionalExpression(node)) { addText(node.whenTrue); addText(node.whenFalse); }
    else if (ts.isParenthesizedExpression(node)) addText(node.expression);
  };
  /** Every text of lazyText({ … }), except codes such as 'all'. */
  const addAll = (node) => {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) return;
    if (ts.isStringLiteral(node) && /^[A-Z]|\s/.test(node.text) && /[a-z]{2}/i.test(node.text)) add(node.text);
    ts.forEachChild(node, addAll);
  };
  (function visit(node) {
    if (ts.isCallExpression(node) && node.arguments[0]) {
      if (node.expression.getText() === 't') addText(node.arguments[0]);
      if (node.expression.getText() === 'lazyText') addAll(node.arguments[0]);
    }
    // <ListSummary noun="lesson" />: singular and plural.
    if (ts.isJsxAttribute(node) && /^(noun|plural)$/.test(node.name.getText()) && node.initializer && ts.isStringLiteral(node.initializer)) {
      add(node.initializer.text);
      if (node.name.getText() === 'noun' && !node.parent.properties.some((item) => item.name?.getText() === 'plural')) add(`${node.initializer.text}s`);
    }
    ts.forEachChild(node, visit);
  })(ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));
}

for (const file of fs.readdirSync(src, { recursive: true })) {
  if (/\.tsx?$/.test(file) && !/^lib[\\/](fr|i18n)\.tsx?$/.test(file)) readFile(path.join(src, file));
}

const missing = [...used].filter(([text]) => !Object.hasOwn(fr, text));
for (const [text, file] of missing) console.log(`${file}: ${text}`);
console.log(`${used.size - missing.length}/${used.size} texts translated`);
// LoadingState shows the animated logo when the text starts with the word "Loading", translated.
const loading = Object.keys(fr).filter((text) => text.startsWith('Loading') && !fr[text].startsWith(fr.Loading));
for (const text of loading) console.log(`Must start with "${fr.Loading}": ${text}`);
process.exitCode = missing.length || loading.length ? 1 : 0;
