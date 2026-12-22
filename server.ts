import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { app } from './server/app.ts';
import { attachLiveTranslationWebSocket } from './server/liveBridge.ts';

const PORT = Number(process.env['PORT'] || 3000);

async function startStandaloneServer() {
  const isProd =
    process.env['NODE_ENV'] === 'production' && fs.existsSync(path.resolve('dist/index.html'));

  if (isProd) {
    app.use(express.static(path.resolve('dist')));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const httpServer = http.createServer(app);
  attachLiveTranslationWebSocket(httpServer);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Tamil Voice AI server running on http://0.0.0.0:${PORT}`);
  });
}

startStandaloneServer().catch((err) => {
  console.error('Failed to start Tamil Voice AI server:', err);
  process.exit(1);
});
