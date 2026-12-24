import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApiApp, registerApiRoutes } from './server/app.ts';
import { initDatabase } from './server/db.ts';
import { ensureUploadDirectories } from './server/imageStorage.ts';

export { createApiApp, registerApiRoutes };

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  await ensureUploadDirectories();
  const dbReady = await initDatabase();
  if (!dbReady) {
    console.warn(
      'SolarInspect MySQL initialization deferred (check .env MYSQL_PASSWORD and MySQL service).'
    );
  }

  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const distAssetsPath = path.resolve(distPath, 'src/assets');
    if (fs.existsSync(distAssetsPath)) {
      app.use('/src/assets', express.static(distAssetsPath));
    }
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SolarInspect server listening on http://0.0.0.0:${PORT}`);
  });
}

const isEntryScript =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isEntryScript) {
  startServer().catch((err) => {
    console.error('Failed to start SolarInspect server:', err);
    process.exit(1);
  });
}
