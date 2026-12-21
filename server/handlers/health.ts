import { getEnvConfigStatus, sendJson, setSecurityHeaders, type ApiRequest, type ApiResponse } from '../lib/http.js';

export async function handleHealth(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(req, res);
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
    return;
  }

  const config = getEnvConfigStatus();
  sendJson(res, 200, {
    status: 'ok',
    timestamp: new Date().toISOString(),
    config,
    runtime: process.env.VERCEL ? 'vercel-serverless' : 'node-express',
  });
}
