import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { prepareOutput, assertNoMockMarkersInBundle } = require('./build-public-web.cjs');
const { releaseEnvironment } = require('./build-connected-web.cjs');

const config = {
  EXPO_PUBLIC_API_BASE_URL: 'https://api.grantum.example',
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'grantum-verification',
  EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: 'grantum-verification.firebaseapp.com',
  EXPO_PUBLIC_FIREBASE_API_KEY: 'verification-key',
  EXPO_NO_DOTENV: '0',
};
assert.throws(() => releaseEnvironment({}));
for (const overrides of [
  { EXPO_PUBLIC_API_BASE_URL: 'http://api.grantum.example' },
  { EXPO_PUBLIC_API_BASE_URL: 'https://api.grantum.example/api/v1' },
  { EXPO_PUBLIC_API_BASE_URL: 'https://127.0.0.1:5050' },
  { EXPO_PUBLIC_API_BASE_URL: 'https://[::1]' },
  { EXPO_PUBLIC_API_BASE_URL: 'https://localhost.' },
  { EXPO_PUBLIC_DATA_SOURCE: 'mock' },
  { EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'demo-grantum-local' },
  { EXPO_PUBLIC_FIREBASE_PROJECT_ID: 'DEMO-grantum-local' },
  { EXPO_PUBLIC_FIREBASE_EMULATOR_ORIGIN: 'http://127.0.0.1:59099' },
]) {
  assert.throws(() => releaseEnvironment({ ...config, ...overrides }));
}
const environment = releaseEnvironment({
  ...config,
  EXPO_PUBLIC_API_BASE_URL: '  https://api.grantum.example/  ',
  EXPO_PUBLIC_FIREBASE_PROJECT_ID: ' grantum-verification ',
});
assert.equal(environment.EXPO_PUBLIC_DATA_SOURCE, 'api');
assert.equal(environment.EXPO_PUBLIC_API_BASE_URL, config.EXPO_PUBLIC_API_BASE_URL);
assert.equal(environment.EXPO_NO_DOTENV, '1');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'grantum-public-release-'));
try {
  fs.mkdirSync(path.join(root, 'dist', '_expo', 'static', 'js', 'web'), { recursive: true });
  for (const [name, text] of Object.entries({
    'index.html': '<html>public</html>',
    '.env': 'private',
    'README.md': 'source only',
    '_expo/entry.js': 'public',
    '_expo/entry.js.map': 'private sources',
    '_expo/static/js/web/app.js': 'console.log("connected");',
  })) {
    fs.writeFileSync(path.join(root, 'dist', name), text);
  }
  assertNoMockMarkersInBundle(path.join(root, 'dist'));
  fs.writeFileSync(
    path.join(root, 'dist', '_expo', 'static', 'js', 'web', 'leaked.js'),
    'const x = "Northstar Foundation";'
  );
  assert.throws(() => assertNoMockMarkersInBundle(path.join(root, 'dist')));
  fs.rmSync(path.join(root, 'dist', '_expo', 'static', 'js', 'web', 'leaked.js'));
  fs.copyFileSync('vercel.json', path.join(root, 'vercel.json'));
  const output = prepareOutput(root);
  assert.ok(fs.existsSync(path.join(output, 'static/index.html')));
  assert.ok(fs.existsSync(path.join(output, 'static/_expo/entry.js')));
  for (const name of ['.env', 'README.md', '_expo/entry.js.map'])
    assert.ok(!fs.existsSync(path.join(output, 'static', name)));
  const config = JSON.parse(fs.readFileSync(path.join(output, 'config.json'), 'utf8'));
  assert.equal(config.version, 3);
  assert.ok(config.routes.some((r) => r.handle === 'filesystem'));
  assert.equal(config.routes.at(-1).dest, '/index.html');
  process.stdout.write(
    'PASS Given a public release When built and packaged Then connected settings are required, private files are excluded and deep links retain SPA routing\n'
  );
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
