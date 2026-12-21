import { GoogleGenAI } from '@google/genai';

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

export function isGeminiConfigured(): boolean {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_NOT_CONFIGURED');
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

export const GEMINI_TEXT_MODEL = 'gemini-helium';

export function formatGeminiErrorMessage(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw === 'GEMINI_NOT_CONFIGURED') {
    return {
      status: 503,
      message: 'GEMINI_API_KEY belum dikonfigurasi pada server (Settings > Secrets atau Vercel Env Vars).',
    };
  }
  if (/API_KEY_INVALID|INVALID_ARGUMENT.*key|PERMISSION_DENIED/i.test(raw)) {
    return {
      status: 403,
      message: 'Kunci API Gemini tidak valid atau ditolak. Periksa GEMINI_API_KEY di panel Secrets/Vercel.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(raw)) {
    return {
      status: 429,
      message: 'Kuota Gemini API sedang penuh (rate limit). Coba beberapa saat lagi.',
    };
  }
  if (/NOT_FOUND|404/i.test(raw)) {
    return {
      status: 404,
      message: 'Model Gemini tidak ditemukan atau tidak tersedia untuk kunci API saat ini.',
    };
  }
  return {
    status: 502,
    message: 'Gagal menghubungi layanan Gemini AI. Silakan coba kembali.',
  };
}
