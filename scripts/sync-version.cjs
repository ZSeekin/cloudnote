const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const { version } = require('../package.json');
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Use a stable major.minor.patch version');
for (const file of ['index.html', 'share.html']) {
  const target = path.join(root, 'public', file);
  const html = fs.readFileSync(target, 'utf8')
    .replace(/(<span data-app-version>)[^<]*(<\/span>)/g, `$1v${version}$2`)
    .replace(/((?:src|href)="\/[^"?]+\.(?:js|css)\?v=)[^"]+/g, `$1${version}`);
  fs.writeFileSync(target, html);
}
fs.writeFileSync(path.join(root, 'public/version.json'), JSON.stringify({ version, tag: `v${version}` }, null, 2) + '\n');
console.log(`Release version synchronized: v${version}`);
