import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { app, restartSyncScheduler, runGlobalSync } from './server/app.js';

const PORT = Number(process.env.PORT) || 3000;

async function startServer(): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vitePromise = createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });

    app.use((req, res, next) => {
      vitePromise
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VaultDesk server running on http://0.0.0.0:${PORT}`);
    restartSyncScheduler();
    // Run an initial sync check on boot if clients already exist in SQLite
    setTimeout(() => {
      void runGlobalSync('boot');
    }, 1500);
  });
}

void startServer();
