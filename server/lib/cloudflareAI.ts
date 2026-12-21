const DEFAULT_CLOUDFLARE_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

interface CloudflareErrorPayload {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  messages?: Array<{ code?: number; message?: string }>;
  result?: unknown;
}

function getCloudflareConfig() {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();

  if (!accountId || !apiToken) {
    throw new Error('CLOUDFLARE_AI_NOT_CONFIGURED');
  }

  return {
    accountId,
    apiToken,
    model: (process.env.CLOUDFLARE_AI_MODEL || DEFAULT_CLOUDFLARE_MODEL).trim(),
  };
}

export function isCloudflareAIConfigured(): boolean {
  return Boolean(
    (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim() &&
    (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
  );
}

async function getErrorMessage(response: Response): Promise<string> {
  const raw = await response.text().catch(() => '');
  if (!raw) return 'Cloudflare mengembalikan respons kosong.';
  try {
    const payload = JSON.parse(raw) as CloudflareErrorPayload;
    const messages = [...(payload.errors || []), ...(payload.messages || [])]
      .map((item) => item.message)
      .filter(Boolean);
    return messages.join(' ') || raw.slice(0, 500);
  } catch {
    return raw.slice(0, 500);
  }
}

/**
 * Converts a PDF to Markdown using Cloudflare Workers AI's document conversion API.
 * The conversion output may include descriptions of embedded images, but it does
 * not provide separately-uploadable image assets for question drafts.
 */
export async function convertPdfToMarkdown(
  pdfBytes: Buffer,
  fileName: string,
): Promise<string> {
  const { accountId, apiToken } = getCloudflareConfig();
  const form = new FormData();
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_') || 'questions.pdf';
  form.append(
    'files',
    new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }),
    safeName.toLowerCase().endsWith('.pdf') ? safeName : safeName + '.pdf',
  );

  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/tomarkdown`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}` },
      body: form,
      signal: AbortSignal.timeout(60000),
    },
  );

  if (!response.ok) {
    const detail = await getErrorMessage(response);
    if (response.status === 401 || response.status === 403) {
      throw new Error('CLOUDFLARE_AUTH_ERROR: Token Cloudflare ditolak atau belum memiliki izin Workers AI. ' + detail);
    }
    if (response.status === 429 || /quota|neuron|limit.*exceed/i.test(detail)) {
      throw new Error('CLOUDFLARE_QUOTA: Kuota Cloudflare Workers AI sedang habis atau batas permintaan tercapai. ' + detail);
    }
    throw new Error('CLOUDFLARE_CONVERSION_FAILED: Cloudflare gagal mengonversi PDF. ' + detail);
  }

  const payload = (await response.json()) as {
    success?: boolean;
    errors?: Array<{ message?: string }>;
    result?: Array<{ format?: string; data?: string; error?: string; name?: string }>;
  };
  const converted = Array.isArray(payload.result)
    ? payload.result.find((item) => item.format === 'markdown' && typeof item.data === 'string')
    : undefined;

  if (!payload.success || !converted?.data?.trim()) {
    const failed = Array.isArray(payload.result)
      ? payload.result.find((item) => item.format === 'error')
      : undefined;
    throw new Error(
      'CLOUDFLARE_CONVERSION_FAILED: ' +
        (failed?.error || payload.errors?.map((item) => item.message).filter(Boolean).join(' ') ||
          'Dokumen tidak dapat dikonversi menjadi teks.'),
    );
  }

  return converted.data.trim();
}

/** Generates a JSON response with a Workers AI model through the OpenAI-compatible API. */
export async function generateCloudflareJson(prompt: string): Promise<string> {
  const { accountId, apiToken, model } = getCloudflareConfig();
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content:
              'Anda adalah spesialis digitalisasi naskah ujian sekolah dasar Indonesia. Pertahankan isi sumber, jangan mengarang soal atau kunci, dan keluarkan JSON valid saja.',
          },
          { role: 'user', content: prompt },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: {
            type: 'object',
            properties: {
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    question_type: { type: 'string', enum: ['pg', 'pg_kompleks', 'benar_salah', 'menjodohkan', 'isian_singkat', 'uraian'] },
                    difficulty: { type: 'string', enum: ['mudah', 'sedang', 'sulit'] },
                    topic: { type: 'string' },
                    stem: { type: 'string' },
                    points: { type: 'number' },
                    options: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] } },
                    correct_choice: { type: 'string' },
                    correct_choices: { type: 'array', items: { type: 'string' } },
                    match_left: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] } },
                    match_right: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'] } },
                    match_pairs: { type: 'array', items: { type: 'object', properties: { left_id: { type: 'string' }, right_id: { type: 'string' } }, required: ['left_id', 'right_id'] } },
                    accepted_answers: { type: 'array', items: { type: 'string' } },
                    keywords: { type: 'array', items: { type: 'string' } },
                    rubric: { type: 'string' },
                    explanation: { type: 'string' },
                    source_page: { type: 'integer' },
                    image_ref: { type: 'string' },
                    image_alt: { type: 'string' },
                    has_illustration: { type: 'boolean' },
                    needs_review: { type: 'boolean' },
                  },
                  required: ['question_type', 'stem'],
                },
              },
            },
            required: ['questions'],
          },
        },
        temperature: 0.1,
        max_tokens: 8192,
      }),
      signal: AbortSignal.timeout(90000),
    },
  );

  if (!response.ok) {
    const detail = await getErrorMessage(response);
    if (response.status === 401 || response.status === 403) {
      throw new Error('CLOUDFLARE_AUTH_ERROR: Token Cloudflare ditolak atau belum memiliki izin Workers AI. ' + detail);
    }
    if (response.status === 429 || /quota|neuron|limit.*exceed/i.test(detail)) {
      throw new Error('CLOUDFLARE_QUOTA: Kuota Cloudflare Workers AI sedang habis atau batas permintaan tercapai. ' + detail);
    }
    throw new Error('CLOUDFLARE_MODEL_FAILED: Model Cloudflare gagal memproses soal. ' + detail);
  }

  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    result?: { response?: string };
  };
  const messageContent = payload.choices?.[0]?.message?.content;
  const output =
    typeof messageContent === 'string'
      ? messageContent
      : Array.isArray(messageContent)
        ? messageContent.map((part) => part.text || '').join('')
        : payload.result?.response || '';

  const cleaned = output.trim().replace(/^\`\`\`(?:json)?\s*/i, '').replace(/\s*\`\`\`$/, '');
  if (!cleaned) throw new Error('CLOUDFLARE_MODEL_FAILED: Cloudflare tidak mengembalikan JSON soal.');
  return cleaned;
}

export function formatCloudflareErrorMessage(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw === 'CLOUDFLARE_AI_NOT_CONFIGURED') {
    return {
      status: 503,
      message: 'Cloudflare Workers AI belum dikonfigurasi. Tambahkan CLOUDFLARE_ACCOUNT_ID dan CLOUDFLARE_API_TOKEN pada Vercel Environment Variables.',
    };
  }
  if (/CLOUDFLARE_AUTH_ERROR/.test(raw)) {
    return { status: 403, message: 'Token Cloudflare tidak memiliki izin yang diperlukan. Periksa kembali token Workers AI.' };
  }
  if (/CLOUDFLARE_QUOTA/.test(raw)) {
    return { status: 429, message: 'Kuota gratis Cloudflare Workers AI sedang habis. Tunggu reset kuota harian atau gunakan Gemini.' };
  }
  if (/CLOUDFLARE_CONVERSION_FAILED/.test(raw)) {
    return { status: 422, message: 'Cloudflare tidak berhasil membaca isi PDF ini. Coba PDF lain atau pilih Gemini, terutama untuk PDF hasil scan.' };
  }
  if (/CLOUDFLARE_MODEL_FAILED/.test(raw)) {
    return { status: 502, message: 'Model Cloudflare gagal menyusun draf soal. Coba kembali atau gunakan Gemini.' };
  }
  if (/timed out|abort/i.test(raw)) {
    return { status: 408, message: 'Cloudflare AI memerlukan waktu terlalu lama. Coba PDF yang lebih kecil atau gunakan Gemini.' };
  }
  return { status: 502, message: 'Gagal menghubungi Cloudflare Workers AI.' };
}
