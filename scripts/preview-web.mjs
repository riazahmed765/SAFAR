import express from 'express';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
const directory = resolve(process.argv[2] || '.expo/web-preview');
await access(resolve(directory, 'index.html'));
const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.static(directory));
app.get('/{*path}', (req, res) => {
  if (req.path.includes('.')) return res.sendStatus(404);
  res.sendFile(resolve(directory, 'index.html'), { dotfiles: 'allow' });
});
app.listen(8081, '127.0.0.1', () => console.log(`SAFAR web preview: http://127.0.0.1:8081\nServing: ${directory}`));
