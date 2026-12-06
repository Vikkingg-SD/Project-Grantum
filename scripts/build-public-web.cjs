const fs = require('node:fs');
const path = require('node:path');
const { exportConnectedWeb } = require('./build-connected-web.cjs');

function prepareOutput(root) {
  const build = path.join(root, 'dist');
  const output = path.join(root, '.vercel', 'output');
  for (const candidate of [path.join(root, '.vercel'), output]) {
    if (fs.existsSync(candidate) && fs.lstatSync(candidate).isSymbolicLink()) {
      throw new Error('Release output must not be linked.');
    }
  }
  if (!fs.existsSync(path.join(build, 'index.html'))) throw new Error('Export web first.');
  // This fixed, generated directory stays under the selected project root.
  if (!output.startsWith(path.resolve(root) + path.sep)) throw new Error('Unsafe release output.');
  fs.rmSync(output, { recursive: true, force: true });
  const destination = path.join(output, 'static');
  fs.mkdirSync(destination, { recursive: true });
  const extensions = new Set([
    '.html',
    '.js',
    '.css',
    '.ico',
    '.png',
    '.jpg',
    '.jpeg',
    '.webp',
    '.svg',
    '.gif',
    '.ttf',
    '.woff',
    '.woff2',
    '.otf',
  ]);
  for (const name of ['index.html', 'favicon.ico', 'assets', '_expo']) {
    const source = path.join(build, name);
    if (!fs.existsSync(source)) continue;
    fs.cpSync(source, path.join(destination, name), {
      recursive: true,
      filter: (file) => {
        const stat = fs.lstatSync(file);
        if (stat.isSymbolicLink()) throw new Error('Release assets must not be linked.');
        return stat.isDirectory() || extensions.has(path.extname(file));
      },
    });
  }
  const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  fs.writeFileSync(
    path.join(output, 'config.json'),
    JSON.stringify({ version: 3, routes: config.routes }, null, 2) + '\n'
  );
  return output;
}

const MOCK_CATALOG_MARKERS = [
  'Climate Resilience Infrastructure',
  'Northstar Foundation',
  'Civic Futures Fund',
];

function assertNoMockMarkersInBundle(outputDir) {
  const expoJsDir = path.join(outputDir, '_expo', 'static', 'js');
  if (!fs.existsSync(expoJsDir)) return;
  const stack = [expoJsDir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.js')) {
        const text = fs.readFileSync(fullPath, 'utf8');
        for (const marker of MOCK_CATALOG_MARKERS) {
          if (text.includes(marker)) {
            throw new Error(
              `Connected web bundle contains excluded mock marker "${marker}" in ${path.basename(fullPath)}.`
            );
          }
        }
      }
    }
  }
}

function main() {
  exportConnectedWeb('dist');
  assertNoMockMarkersInBundle(path.join(process.cwd(), 'dist'));
  process.stdout.write(`Connected web release prepared: ${prepareOutput(process.cwd())}\n`);
}

module.exports = { prepareOutput, assertNoMockMarkersInBundle, MOCK_CATALOG_MARKERS };
if (require.main === module) main();
