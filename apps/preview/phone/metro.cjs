// Metro settings for the browser copies of the two phone apps (see scripts/phones.mjs).
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const DEVICE = ['expo-secure-store', 'expo-local-authentication', 'expo-intent-launcher', 'expo-task-manager', 'expo-background-task', 'expo-battery', 'expo-location'];
const OWN = { 'expo-camera': 'camera', 'expo-notifications': 'push', 'expo-file-system': 'files', 'expo-image-manipulator': 'files', 'expo-file-system/legacy': 'files', ...Object.fromEntries(DEVICE.map((n) => [n, 'device'])) };

module.exports = (projectRoot) => {
  const root = path.resolve(projectRoot, '../..');
  const config = getDefaultConfig(projectRoot);
  const own = (name) => ({ type: 'sourceFile', filePath: path.join(root, 'phone', `${name}.js`) });
  config.watchFolders = [root];
  config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules'), path.resolve(root, 'node_modules')];
  config.resolver.resolveRequest = (ctx, name, platform) => {
    if (OWN[name]) return own(OWN[name]);
    const native = /(?:^|\/)exports\/(Alert|Linking|Share)$/.exec(name) ?? (ctx.originModulePath.includes('react-native-web') ? /^\.\.?\/(Alert|Linking|Share)$/.exec(name) : null);
    if (native) return own(native[1]);
    // The same Supabase client, wired to the copy inside the page.
    if (name === './supabase' && ctx.originModulePath.includes(path.join('packages', 'mobile', 'src'))) return own('client');
    return ctx.resolveRequest(ctx, name, platform);
  };
  return config;
};
