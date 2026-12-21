import type { IncomingMessage, ServerResponse } from 'node:http';

export interface ApiRequest extends IncomingMessage {
  body?: unknown;
  method?: string;
  headers: IncomingMessage['headers'];
  query?: Record<string, unknown>;
}

export interface ApiResponse extends ServerResponse {
  status?: (code: number) => ApiResponse;
  json?: (payload: unknown) => void;
}

export function getEnvConfigStatus() {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const supabaseAnonKey = (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  const supabaseServiceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();

  return {
    supabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey && supabaseUrl.startsWith('http')),
    supabaseAdminConfigured: Boolean(supabaseUrl && supabaseServiceKey && supabaseUrl.startsWith('http')),
    geminiConfigured: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
    supabaseUrlSet: Boolean(supabaseUrl),
    supabaseAnonKeySet: Boolean(supabaseAnonKey),
    supabaseServiceKeySet: Boolean(supabaseServiceKey),
    appUrlSet: Boolean((process.env.APP_URL || '').trim()),
  };
}

export function setSecurityHeaders(req: ApiRequest, res: ApiResponse) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '') as string;

  if (origin) {
    try {
      const originUrl = new URL(origin);
      const isSameHost = host && originUrl.host === host.split(',')[0].trim();
      const isAllowedAppUrl = appUrl && origin.replace(/\/+$/, '') === appUrl;
      const isLocalDev =
        originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1';

      if (isSameHost || isAllowedAppUrl || (process.env.NODE_ENV !== 'production' && isLocalDev)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      }
    } catch {
      // Abaikan header Origin tidak valid
    }
  }
}

export function sendJson(res: ApiResponse, statusCode: number, data: unknown) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    const nextRes = res.status(statusCode);
    if (typeof nextRes.json === 'function') {
      nextRes.json(data);
      return;
    }
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export async function readJsonBody(req: ApiRequest, maxBytes = 12 * 1024 * 1024): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return req.body.length > 0 ? JSON.parse(req.body) : {};
    }
    return req.body;
  }

  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw.trim().length > 0 ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', () => reject(new Error('READ_ERROR')));
  });
}

export function isSafeHttpUrl(urlString: string | null | undefined): boolean {
  if (!urlString) return true;
  try {
    const parsed = new URL(urlString);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
