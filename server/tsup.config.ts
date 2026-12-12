import { defineConfig } from 'tsup';
export default defineConfig({ entry: ['server/src/server.ts'], tsconfig: 'server/tsconfig.json', outDir: 'server/dist', format: ['esm'], outExtension: () => ({ js: '.js' }), platform: 'node', target: 'node24', noExternal: ['@safar/shared'], clean: true, sourcemap: false });
