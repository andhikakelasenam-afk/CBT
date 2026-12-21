import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { extractText } from 'unpdf';
import { z } from 'zod';
import {
  formatGeminiErrorMessage,
  GEMINI_TEXT_MODEL,
  getGeminiClient,
  isGeminiConfigured,
} from '../lib/gemini.js';
import {
  readJsonBody,
  sendJson,
  setSecurityHeaders,
  type ApiRequest,
  type ApiResponse,
} from '../lib/http.js';
import { HttpAuthError, requireAuth } from '../lib/supabase.js';

const ImportSchema = z.object({
  url: z.string().trim().url().max(2048),
  subjectName: z.string().trim().max(120).optional(),
  generateSummary: z.boolean().optional().default(true),
});

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;

type ResourceKind = 'pdf' | 'text' | 'html';

function isBlockedIpv4(address: string): boolean {
  const p = address.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a >= 224
  );
}

function isPublicIp(address: string): boolean {
  const version = isIP(address);
  if (version === 4) return !isBlockedIpv4(address);
  if (version !== 6) return false;

  const value = address.toLowerCase();
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice('::ffff:'.length);
    return isIP(mapped) === 4 && !isBlockedIpv4(mapped);
  }
  // Allow global unicast IPv6 only; block unspecified, loopback, ULA,
  // link-local, multicast and documentation ranges.
  return /^[23]/.test(value) && !value.startsWith('2001:db8:');
}

async function assertPublicHttpsUrl(url: URL): Promise<void> {
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    (url.port && url.port !== '443') ||
    url.hostname === 'localhost' ||
    url.hostname.endsWith('.localhost') ||
    url.hostname.endsWith('.local') ||
    url.hostname.endsWith('.internal')
  ) {
    throw new Error('Tautan harus berupa alamat HTTPS publik yang aman.');
  }

  const ipVersion = isIP(url.hostname);
  if (ipVersion) {
    if (!isPublicIp(url.hostname)) throw new Error('Alamat tujuan tidak diizinkan.');
    return;
  }

  const records = await lookup(url.hostname, { all: true, verbatim: true });
  if (records.length === 0 || records.some((record) => !isPublicIp(record.address))) {
    throw new Error('Alamat tujuan bukan server publik yang diizinkan.');
  }
}

function resolveSource(input: string): { url: URL; kind: ResourceKind; fileName: string } {
  const original = new URL(input);
  if (original.protocol !== 'https:' || original.username || original.password) {
    throw new Error('Gunakan tautan HTTPS yang dapat diakses publik.');
  }

  const host = original.hostname.toLowerCase();
  if (host === 'drive.google.com') {
    const fileId =
      /\/file\/d\/([a-zA-Z0-9_-]+)/.exec(original.pathname)?.[1] ||
      original.searchParams.get('id');
    if (!fileId) {
      throw new Error('Tautan Google Drive tidak dikenali. Gunakan link file, bukan link folder.');
    }
    return {
      url: new URL(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`),
      kind: 'pdf',
      fileName: 'materi-google-drive.pdf',
    };
  }

  if (host === 'docs.google.com') {
    const match = /^\/document\/d\/([a-zA-Z0-9_-]+)/.exec(original.pathname);
    if (!match) {
      throw new Error('Saat ini Google Docs dokumen teks yang didukung. Untuk file Drive lain, gunakan PDF.');
    }
    return {
      url: new URL(`https://docs.google.com/document/d/${encodeURIComponent(match[1])}/export?format=txt`),
      kind: 'text',
      fileName: 'materi-google-docs.txt',
    };
  }

  if (original.pathname.toLowerCase().endsWith('.pdf')) {
    return { url: original, kind: 'pdf', fileName: 'materi-online.pdf' };
  }

  return { url: original, kind: 'html', fileName: 'materi-online.html' };
}

async function fetchPublicResource(startUrl: URL): Promise<Response> {
  let current = startUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    await assertPublicHttpsUrl(current);
    const response = await fetch(current, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: {
        Accept: 'application/pdf, text/plain;q=0.9, application/octet-stream;q=0.8',
        'User-Agent': 'CBT-Cerdas-Kelas-6/1.0',
      },
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error('Tautan materi terlalu banyak dialihkan atau alamat pengalih tidak tersedia.');
      }
      current = new URL(location, current);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        response.status === 401 || response.status === 403
          ? 'Materi tidak dapat diakses. Atur Google Drive menjadi “Siapa saja yang memiliki link — Pelihat”.'
          : `Server materi menolak permintaan (HTTP ${response.status}).`,
      );
    }
    return response;
  }

  throw new Error('Gagal membuka tautan materi.');
}

async function readLimitedBody(response: Response): Promise<Buffer> {
  const announcedLength = Number(response.headers.get('content-length') || 0);
  if (announcedLength > MAX_BYTES) {
    await response.body?.cancel();
    throw new Error('Ukuran materi melebihi batas 8 MB.');
  }
  if (!response.body) throw new Error('Isi materi kosong.');

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) {
        await reader.cancel();
        throw new Error('Ukuran materi melebihi batas 8 MB.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, total);
}

function htmlToText(html: string): string {
  const article =
    /<article\b[^>]*>[\s\S]*?<\/article>/i.exec(html)?.[0] ||
    /<main\b[^>]*>[\s\S]*?<\/main>/i.exec(html)?.[0] ||
    html;

  return article
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|nav|footer|header|form)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_match, decimal: string) => String.fromCodePoint(Number(decimal)))
    .replace(/&#x([\da-f]+);/gi, (_match, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function getFileName(response: Response, fallback: string): string {
  const disposition = response.headers.get('content-disposition') || '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const quoted = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
  const candidate = encoded
    ? decodeURIComponent(encoded)
    : quoted || fallback;
  return candidate.replace(/[\\/\r\n]/g, '_').slice(0, 180) || fallback;
}

async function createSummary(text: string, subjectName?: string): Promise<{ summary: string | null; warning: string | null }> {
  if (!isGeminiConfigured()) {
    return { summary: null, warning: 'Materi tersimpan, tetapi ringkasan otomatis memerlukan konfigurasi GEMINI_API_KEY.' };
  }

  try {
    const subjectNote = subjectName ? `Mata pelajaran: ${subjectName}. ` : '';
    const interaction = await getGeminiClient().interactions.create({
      model: GEMINI_TEXT_MODEL,
      system_instruction:
        'Ringkas materi ajar SD Kelas 6 menjadi poin-poin inti belajar yang jelas, ramah anak, dan mudah dijadikan kisi-kisi soal. Maksimal 8 poin ringkas dalam Bahasa Indonesia.',
      input: `${subjectNote}Ringkas materi berikut untuk siswa Kelas 6 SD:\n\n${text.slice(0, 18000)}`,
      generation_config: { thinking_level: 'low' },
      store: false,
    });
    return { summary: (interaction.output_text || '').trim() || null, warning: null };
  } catch (err) {
    const mapped = formatGeminiErrorMessage(err);
    return { summary: null, warning: `Materi terbaca, tetapi ringkasan AI gagal: ${mapped.message}` };
  }
}

export async function handleImportMaterialUrl(req: ApiRequest, res: ApiResponse) {
  setSecurityHeaders(req, res);
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Metode tidak diizinkan.' });
    return;
  }

  try {
    await requireAuth(req, ['admin', 'guru']);
    const rawBody = await readJsonBody(req, 32 * 1024);
    const parsed = ImportSchema.safeParse(rawBody);
    if (!parsed.success) {
      sendJson(res, 400, {
        error: 'Tautan materi tidak valid.',
        details: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const source = resolveSource(parsed.data.url);
    const response = await fetchPublicResource(source.url);
    const body = await readLimitedBody(response);
    const fileName = getFileName(response, source.fileName);
    const mimeType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();

    let extractedText = '';
    let pageCount = 0;
    let usedOcrFallback = false;
    let warning: string | null = null;
    let actualMimeType = mimeType;

    if (source.kind === 'pdf' || body.subarray(0, 5).toString('ascii') === '%PDF-') {
      if (body.subarray(0, 5).toString('ascii') !== '%PDF-') {
        throw new Error(
          'Tautan tidak mengembalikan file PDF. Pastikan file Google Drive berupa PDF dan aksesnya “Siapa saja yang memiliki link”.',
        );
      }
      actualMimeType = 'application/pdf';
      const extracted = await extractText(new Uint8Array(body), { mergePages: true });
      extractedText = String(extracted.text || '').trim();
      pageCount = typeof extracted.totalPages === 'number' ? extracted.totalPages : 0;

      if (extractedText.length < 40 && isGeminiConfigured()) {
        try {
          const ocr = await getGeminiClient().interactions.create({
            model: GEMINI_TEXT_MODEL,
            system_instruction:
              'Anda adalah asisten ekstraksi dokumen ajar SD Kelas 6. Ekstrak seluruh teks penting dari dokumen PDF secara rapi dan akurat dalam bahasa Indonesia. Jangan mengarang fakta di luar dokumen.',
            input: [
              {
                type: 'document',
                mime_type: 'application/pdf',
                data: body.toString('base64'),
              },
              {
                type: 'text',
                text: 'Ekstrak isi teks materi pembelajaran dari dokumen PDF ini secara terstruktur.',
              },
            ],
            store: false,
          });
          const result = (ocr.output_text || '').trim();
          if (result) {
            extractedText = result;
            usedOcrFallback = true;
          }
        } catch (err) {
          const mapped = formatGeminiErrorMessage(err);
          warning = `PDF kemungkinan hasil scan dan OCR Gemini gagal: ${mapped.message}`;
        }
      }
    } else if (source.kind === 'text' && mimeType.startsWith('text/plain')) {
      actualMimeType = 'text/plain';
      extractedText = body.toString('utf8').replace(/\u0000/g, '').trim();
    } else if (
      source.kind === 'html' &&
      (mimeType.startsWith('text/html') || mimeType === 'application/xhtml+xml' || mimeType.startsWith('text/plain'))
    ) {
      actualMimeType = mimeType || 'text/html';
      extractedText = htmlToText(body.toString('utf8').replace(/\u0000/g, ''));
    } else {
      throw new Error(
        'Isi tautan bukan PDF, halaman web, atau dokumen Google Docs yang dapat dibaca. Pastikan link dapat diakses publik.',
      );
    }

    if (extractedText.length < 20) {
      throw new Error('Teks materi tidak berhasil dibaca. Pastikan dokumen berisi teks atau PDF tidak terkunci.');
    }

    let summary: string | null = null;
    if (parsed.data.generateSummary) {
      const summaryResult = await createSummary(extractedText, parsed.data.subjectName);
      summary = summaryResult.summary;
      warning = [warning, summaryResult.warning].filter(Boolean).join(' ') || null;
    }

    sendJson(res, 200, {
      fileName,
      pageCount,
      fileSizeBytes: body.byteLength,
      mimeType: actualMimeType,
      extractedText: extractedText.slice(0, 120000),
      summary,
      usedOcrFallback,
      warning,
    });
  } catch (err) {
    if (err instanceof HttpAuthError) {
      sendJson(res, err.status, { error: err.message });
      return;
    }
    if (err instanceof z.ZodError) {
      sendJson(res, 400, { error: 'Tautan materi tidak valid.' });
      return;
    }
    if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
      sendJson(res, 413, { error: 'Ukuran permintaan terlalu besar.' });
      return;
    }
    if (err instanceof Error && /timed out|abort/i.test(err.message)) {
      sendJson(res, 408, { error: 'Server materi terlalu lama merespons. Coba tautan lain.' });
      return;
    }
    sendJson(res, 400, {
      error: err instanceof Error ? err.message : 'Gagal membaca materi dari tautan.',
    });
  }
}
