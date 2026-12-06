const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { isIP } = require('node:net');
const { loadPolicy, childEnvironment } = require('./runtime-policy.cjs');

function releaseEnvironment(environment) {
  const apiUrlRaw = String(environment.EXPO_PUBLIC_API_BASE_URL || '').trim();
  const dataSource = String(environment.EXPO_PUBLIC_DATA_SOURCE || '').trim();
  const firebaseProjectId = String(environment.EXPO_PUBLIC_FIREBASE_PROJECT_ID || '').trim();
  const firebaseAuthDomain = String(environment.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || '').trim();
  const firebaseApiKey = String(environment.EXPO_PUBLIC_FIREBASE_API_KEY || '').trim();
  const firebaseEmulatorOrigin = String(
    environment.EXPO_PUBLIC_FIREBASE_EMULATOR_ORIGIN || ''
  ).trim();

  const api = URL.canParse(apiUrlRaw) ? new URL(apiUrlRaw) : null;
  const hostname = api?.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '') || '';
  const badPath = api && api.pathname !== '/' && api.pathname !== '';
  if (
    !api ||
    api.protocol !== 'https:' ||
    !hostname.includes('.') ||
    isIP(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    badPath ||
    api.username ||
    api.password ||
    api.search ||
    api.hash ||
    (dataSource && dataSource !== 'api') ||
    !firebaseProjectId ||
    firebaseProjectId.toLowerCase().startsWith('demo-') ||
    !firebaseAuthDomain ||
    !firebaseApiKey ||
    firebaseEmulatorOrigin
  ) {
    throw new Error(
      'A connected web release requires an HTTPS backend and a real Firebase project.'
    );
  }
  return {
    ...environment,
    EXPO_NO_DOTENV: '1',
    EXPO_PUBLIC_DATA_SOURCE: 'api',
    EXPO_PUBLIC_API_BASE_URL: api.origin,
    EXPO_PUBLIC_FIREBASE_PROJECT_ID: firebaseProjectId,
    EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN: firebaseAuthDomain,
    EXPO_PUBLIC_FIREBASE_API_KEY: firebaseApiKey,
  };
}

function exportConnectedWeb(outputDirectory) {
  const runtime = loadPolicy();
  const env = releaseEnvironment(childEnvironment(runtime));
  fs.rmSync(outputDirectory, { recursive: true, force: true });
  const result = spawnSync(
    process.execPath,
    [
      require.resolve('expo/bin/cli'),
      'export',
      '--platform',
      'web',
      '--max-workers',
      String(runtime.workers),
      '--output-dir',
      outputDirectory,
    ],
    { env, stdio: 'inherit', windowsHide: true, timeout: runtime.exportMs }
  );
  if (result.error || result.status !== 0) {
    throw result.error || new Error('Connected web export failed.');
  }
}

module.exports = { releaseEnvironment, exportConnectedWeb };
if (require.main === module) exportConnectedWeb('dist-connected');
