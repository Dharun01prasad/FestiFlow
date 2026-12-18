// Metro: resolve the shared TypeScript workspace packages without pulling root node_modules
// Shared packages import only each other (no React), so a single React copy stays in apps/mobile.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const root = path.resolve(__dirname, '../..');
const config = getDefaultConfig(__dirname);
config.watchFolders = [path.join(root, 'packages/contracts'), path.join(root, 'packages/client')];
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')];
config.resolver.extraNodeModules = {
  '@festiflow/contracts': path.join(root, 'packages/contracts'),
  '@festiflow/client': path.join(root, 'packages/client'),
};
module.exports = config;
