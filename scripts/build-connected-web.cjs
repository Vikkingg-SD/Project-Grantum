const { spawnSync } = require('node:child_process');
const { isIP } = require('node:net');
const { loadPolicy, childEnvironment } = require('./runtime-policy.cjs');

function releaseEnvironment(environment) {
  const api = URL.canParse(environment.EXPO_PUBLIC_API_BASE_URL || '')
    ? new URL(environment.EXPO_PUBLIC_API_BASE_URL)
    : null;
  const hostname = api?.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '') || '';
  if (
    api?.protocol !== 'https:' ||
    !hostname.includes('.') ||
    isIP(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    api.username ||
    api.password ||
    api.search ||
    api.hash ||
    (environment.EXPO_PUBLIC_DATA_SOURCE && environment.EXPO_PUBLIC_DATA_SOURCE !== 'api') ||
    !environment.EXPO_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    environment.EXPO_PUBLIC_FIREBASE_PROJECT_ID.startsWith('demo-') ||
    !environment.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() ||
    !environment.EXPO_PUBLIC_FIREBASE_API_KEY?.trim() ||
    environment.EXPO_PUBLIC_FIREBASE_EMULATOR_ORIGIN
  ) {
    throw new Error(
      'A connected web release requires an HTTPS backend and a real Firebase project.'
    );
  }
  return {
    ...environment,
    EXPO_NO_DOTENV: '1',
    EXPO_PUBLIC_DATA_SOURCE: 'api',
  };
}

function exportConnectedWeb(outputDirectory) {
  const runtime = loadPolicy();
  const env = releaseEnvironment(childEnvironment(runtime));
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
