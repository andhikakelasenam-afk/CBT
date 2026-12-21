import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleHealth } from './server/handlers/health.js';
import { handleExtractPdf } from './server/handlers/extractPdf.js';
import { handleImportMaterialUrl } from './server/handlers/importMaterialUrl.js';
import { handleImportQuestions } from './server/handlers/importQuestions.js';
import { handleGenerateQuestions } from './server/handlers/generateQuestions.js';
import { handleGradeEssay } from './server/handlers/gradeEssay.js';
import { handleAdminUsers } from './server/handlers/adminUsers.js';
import { handleGradeAttempt } from './server/handlers/gradeAttempt.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '12mb' }));

  // Unified API routes (shared with Vercel /api/* handlers)
  app.all('/api/health', (req, res) => void handleHealth(req, res));
  app.all('/api/extract-pdf', (req, res) => void handleExtractPdf(req, res));
  app.all('/api/import-material-url', (req, res) => void handleImportMaterialUrl(req, res));
  app.all('/api/import-questions', (req, res) => void handleImportQuestions(req, res));
  app.all('/api/generate-questions', (req, res) => void handleGenerateQuestions(req, res));
  app.all('/api/grade-essay', (req, res) => void handleGradeEssay(req, res));
  app.all('/api/admin-users', (req, res) => void handleAdminUsers(req, res));
  app.all('/api/grade-attempt', (req, res) => void handleGradeAttempt(req, res));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexPath = path.resolve(distDir, 'index.html');
    app.use(express.static(distDir));
    app.use((req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
        return;
      }
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(503).send('Build dist/index.html belum tersedia. Jalankan npm run build.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`CBT Cerdas Kelas 6 SD server berjalan di port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal memulai server:', err);
  process.exit(1);
});
