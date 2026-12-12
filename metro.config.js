const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('wasm');
// Keep API/admin build output and archived dependencies out of the Expo file map.
const excluded = ['.local', 'platform', 'server', 'admin', 'prisma'].map((directory) => {
  const absolute = path.resolve(__dirname, directory).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${absolute}(?:[\\\\/].*)?$`);
});
config.resolver.blockList = [config.resolver.blockList, ...excluded].flat().filter(Boolean);
config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  return middleware(req, res, next);
};

module.exports = config;
