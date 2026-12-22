import type {
  AnswerKeyJson,
  DifficultyLevel,
  HealthResponse,
  QuestionOptionsJson,
  QuestionType,
} from '../types/cbt';
import { supabase } from './supabase';

async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || null;
}

async function apiFetch<T>(path: string, init: RequestInit = {}, requireAuth = true): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };

  if (requireAuth) {
    const token = await getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch(path, { ...init, headers });
  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!response.ok) {
    const errMsg =
      typeof payload.error === 'string'
        ? payload.error
        : `Permintaan gagal (kode ${response.status}).`;
    throw new Error(errMsg);
  }
  return payload as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>('/api/health', { method: 'GET' }, false);
}

export interface ExtractPdfResult {
  fileName: string;
  pageCount: number;
  fileSizeBytes: number;
  extractedText: string;
  summary: string | null;
  usedOcrFallback: boolean;
  warning: string | null;
}

export async function extractPdfViaServer(input: {
  fileName: string;
  base64Data: string;
  generateSummary: boolean;
  subjectName?: string;
}): Promise<ExtractPdfResult> {
  return apiFetch<ExtractPdfResult>('/api/extract-pdf', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export interface ImportMaterialUrlResult extends ExtractPdfResult {
  mimeType: string;
}

export async function importMaterialFromUrl(input: {
  url: string;
  generateSummary: boolean;
  subjectName?: string;
}): Promise<ImportMaterialUrlResult> {
  return apiFetch<ImportMaterialUrlResult>('/api/import-material-url', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export interface ImportedQuestionDraft {
  question_type: QuestionType;
  difficulty: DifficultyLevel;
  topic: string | null;
  stem: string;
  points: number;
  options_json: QuestionOptionsJson;
  answer_key_json: AnswerKeyJson;
  rubric: string | null;
  explanation: string | null;
  source_page: number | null;
  image_url: string | null;
  image_alt: string | null;
  has_illustration: boolean;
  needs_review: boolean;
}

export async function importQuestionsViaServer(input: {
  fileName: string;
  storagePath?: string;
  sourceUrl?: string;
  sourceText?: string;
  subjectName: string;
  provider: 'gemini' | 'cloudflare';
}): Promise<{
  fileName: string;
  pageCount: number;
  questionCount: number;
  extractedImageCount: number;
  skippedPageScanImages: number;
  questions: ImportedQuestionDraft[];
  warning: string | null;
}> {
  return apiFetch('/api/import-questions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export interface GeneratedQuestionDraft {
  question_type: QuestionType;
  difficulty: DifficultyLevel;
  topic: string;
  stem: string;
  points: number;
  options_json: QuestionOptionsJson;
  answer_key_json: AnswerKeyJson;
  rubric: string | null;
  explanation: string | null;
  needs_review?: boolean;
  source: 'ai_gemini';
}

export async function generateQuestionsViaServer(input: {
  subjectName: string;
  topic: string;
  materialText?: string;
  questionCount: number;
  difficulty: DifficultyLevel;
  questionTypes: QuestionType[];
  autoDetectTypes?: boolean;
}): Promise<{ questions: GeneratedQuestionDraft[]; model: string }> {
  return apiFetch('/api/generate-questions', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function suggestEssayGradeViaServer(input: {
  stem: string;
  studentAnswer: string;
  rubric?: string;
  maxPoints: number;
}): Promise<{ suggestedScore: number; feedback: string; reasoning: string; model: string }> {
  return apiFetch('/api/grade-essay', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function saveManualGradeViaServer(input: {
  attemptId: string;
  answerId: string;
  scoreAwarded: number;
  teacherFeedback: string;
}): Promise<{ scoreAwarded: number }> {
  return apiFetch('/api/grade-attempt', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function adminCreateUser(input: {
  fullName: string;
  role: 'admin' | 'guru' | 'siswa';
  email?: string;
  username?: string;
  password?: string;
  nisnNip?: string | null;
  classId?: string | null;
}) {
  return apiFetch('/api/admin-users', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function adminResetStudentPassword(userId: string): Promise<{ message: string }> {
  return apiFetch('/api/admin-users', {
    method: 'PATCH',
    body: JSON.stringify({ action: 'reset_student_password', userId }),
  });
}

export interface AdminDeleteStudentResult {
  deleted: boolean;
  deletedAttempts: number;
  auditLogged: boolean;
  message: string;
}

export async function adminDeleteStudent(userId: string): Promise<AdminDeleteStudentResult> {
  return apiFetch<AdminDeleteStudentResult>('/api/admin-users', {
    method: 'DELETE',
    body: JSON.stringify({ action: 'delete_student', userId, confirmation: 'HAPUS' }),
  });
}

export interface AdminDeleteAllStudentsResult {
  deletedCount: number;
  failedCount: number;
  deletedNames: string[];
  failures: Array<{ fullName: string; reason: string }>;
  auditLogged: boolean;
  message: string;
}

export async function adminDeleteAllStudents(): Promise<AdminDeleteAllStudentsResult> {
  return apiFetch<AdminDeleteAllStudentsResult>('/api/admin-users', {
    method: 'DELETE',
    body: JSON.stringify({ action: 'delete_all_students', confirmation: 'HAPUS SEMUA SISWA' }),
  });
}

export async function adminUpdateUser(input: {
  userId: string;
  fullName?: string;
  role?: 'admin' | 'guru' | 'siswa';
  nisnNip?: string | null;
  classId?: string | null;
  isActive?: boolean;
}) {
  return apiFetch('/api/admin-users', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}


export interface AdminPendingExamReset {
  reset_id: string;
  attempt_id: string;
  reset_at: string;
  student_name: string;
  exam_title: string;
  undo_available: boolean;
}

export async function adminListPendingExamResets(): Promise<AdminPendingExamReset[]> {
  const result = await apiFetch<{ resets: AdminPendingExamReset[] }>('/api/admin-reset-attempt', {
    method: 'GET',
  });
  return result.resets || [];
}

export async function adminResetExamAttempt(attemptId: string): Promise<{ result: { reset_id: string; attempt_id: string; reset_at: string; message: string } }> {
  return apiFetch('/api/admin-reset-attempt', {
    method: 'POST',
    body: JSON.stringify({ action: 'reset', attemptId }),
  });
}

export async function adminUndoExamAttemptReset(resetId: string): Promise<{ result: { reset_id: string; attempt_id: string; message: string } }> {
  return apiFetch('/api/admin-reset-attempt', {
    method: 'POST',
    body: JSON.stringify({ action: 'undo', resetId }),
  });
}

export async function adminDeleteExamAttemptReset(resetId: string): Promise<{ result: { reset_id: string; attempt_id: string; message: string } }> {
  return apiFetch('/api/admin-reset-attempt', {
    method: 'POST',
    body: JSON.stringify({ action: 'delete', resetId }),
  });
}
