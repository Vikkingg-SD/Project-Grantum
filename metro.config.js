const { getDefaultConfig } = require('expo/metro-config');
const { totalmem } = require('node:os');

const path = require('node:path');

const config = getDefaultConfig(__dirname);
const backendPath = path
  .resolve(__dirname, 'backend')
  .split(path.sep)
  .map((part) => part.replace(/[.*+?^\u0024{}()|[\]\\]/g, '\\$&'))
  .join('[/\\\\]');
config.resolver.blockList = [
  ...[config.resolver.blockList].flat().filter(Boolean),
  new RegExp('^' + backendPath + '(?:[/\\\\]|$)'),
];

if (process.env.EXPO_PUBLIC_DATA_SOURCE === 'api') {
  const mockDir = path.resolve(__dirname, 'src', 'mock') + path.sep;
  const mockStubPath = path.resolve(__dirname, 'src', 'api', 'mockStub.ts');
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (moduleName.startsWith('@/mock/')) {
      return { type: 'sourceFile', filePath: mockStubPath };
    }
    const resolved = context.resolveRequest(context, moduleName, platform);
    if (resolved && resolved.type === 'sourceFile' && resolved.filePath.startsWith(mockDir)) {
      return { type: 'sourceFile', filePath: mockStubPath };
    }
    return resolved;
  };
}

// Partition Metro transformer cache across mock vs api and emulator vs prod builds.
config.cacheVersion = `${config.cacheVersion ?? '1'}:${process.env.EXPO_PUBLIC_DATA_SOURCE || 'mock'}:${
  process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_ORIGIN ? 'emu' : 'prod'
}`;

// Keep Metro's file-map and transform pools within this host's memory budget.
if (process.env.HW_PROFILE === 'LAPTOP_4GB_HDD' || totalmem() <= 6 * 1024 ** 3)
  config.maxWorkers = 1;

module.exports = config;
