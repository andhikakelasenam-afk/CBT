export type UserRole = 'admin' | 'guru' | 'siswa';

export type QuestionType =
  | 'pg'
  | 'pg_kompleks'
  | 'benar_salah'
  | 'menjodohkan'
  | 'isian_singkat'
  | 'uraian';

export type DifficultyLevel = 'mudah' | 'sedang' | 'sulit';
export type ExamStatus = 'draft' | 'aktif' | 'selesai' | 'arsip';
export type AttemptStatus = 'berlangsung' | 'dikumpulkan' | 'dinilai';

export interface Profile {
  id: string;
  email: string | null;
  username: string | null;
  full_name: string;
  role: UserRole;
  nisn_nip: string | null;
  class_id: string | null;
  avatar_url: string | null;
  is_active: boolean;
  must_change_password: boolean;
  created_at: string;
}

export interface ClassItem {
  id: string;
  name: string;
  grade_level: number;
  academic_year: string;
  homeroom_teacher: string | null;
}

export interface SubjectItem {
  id: string;
  code: string;
  name: string;
  short_label: string;
  accent_color: string;
  description: string | null;
}

export interface MaterialItem {
  id: string;
  title: string;
  subject_id: string;
  class_id: string | null;
  file_name: string;
  storage_path: string;
  file_size_bytes: number;
  mime_type: string;
  source_type: 'upload' | 'link';
  source_url: string | null;
  page_count: number;
  extracted_text: string;
  summary: string | null;
  uploaded_by: string;
  created_at: string;
  subject?: { name: string; code: string };
}

export interface ChoiceOption {
  id: string;
  text: string;
  image_url?: string | null;
}

export interface MatchingOptions {
  left: ChoiceOption[];
  right: ChoiceOption[];
}

export type QuestionOptionsJson = ChoiceOption[] | MatchingOptions | null;

export interface AnswerKeyJson {
  correct?: string | string[];
  pairs?: Record<string, string>;
  accepted?: string[];
  case_sensitive?: boolean;
  keywords?: string[];
}

export interface QuestionItem {
  id: string;
  subject_id: string;
  material_id: string | null;
  question_type: QuestionType;
  difficulty: DifficultyLevel;
  topic: string | null;
  stem: string;
  image_url: string | null;
  image_alt: string | null;
  options_json: QuestionOptionsJson;
  points: number;
  source: 'manual' | 'ai_gemini' | 'imported';
  created_by: string;
  created_at: string;
  subject?: { name: string; code: string; accent_color?: string };
  answer_key?: {
    answer_key_json: AnswerKeyJson;
    rubric: string | null;
    explanation: string | null;
  } | null;
}

export interface ExamItem {
  id: string;
  title: string;
  description: string | null;
  subject_id: string;
  class_id: string | null;
  duration_minutes: number;
  question_count: number;
  randomize_questions: boolean;
  randomize_options: boolean;
  kkm: number;
  status: ExamStatus;
  token_code: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  show_result_to_student: boolean;
  created_by: string;
  created_at: string;
  subject?: { name: string; code: string; short_label: string; accent_color: string };
  school_class?: { name: string };
  exam_questions_count?: number;
}

export interface ExamAttemptGrade {
  attempt_id: string;
  student_id: string;
  exam_id: string;
  auto_score: number;
  manual_score: number;
  max_possible_score: number;
  final_score: number | null;
  is_passed: boolean | null;
  calculated_at: string;
  published_at: string | null;
}

export interface ExamAttemptItem {
  id: string;
  exam_id: string;
  student_id: string;
  started_at: string;
  server_deadline_at: string;
  submitted_at: string | null;
  status: AttemptStatus;
  question_order_json: string[];
  auto_score: number;
  manual_score: number;
  max_possible_score: number;
  final_score: number | null;
  is_passed: boolean | null;
  auto_submitted: boolean;
  tab_switch_count: number;
  grade?: ExamAttemptGrade | null;
  student?: { full_name: string; email: string | null; nisn_nip: string | null; username?: string | null; class_id: string | null };
  exam?: { title: string; kkm: number; duration_minutes: number; subject?: { id?: string; name: string; accent_color: string } };
}

export interface StudentAnswerPayload {
  value?: string;
  values?: string[];
  pairs?: Record<string, string>;
  text?: string;
}

export interface ExamAnswerItem {
  id: string;
  attempt_id: string;
  question_id: string;
  answer_json: StudentAnswerPayload | null;
  is_flagged: boolean;
  is_correct: boolean | null;
  score_awarded: number | null;
  max_points: number;
  teacher_feedback: string | null;
  graded_at: string | null;
  saved_at: string;
  question?: QuestionItem;
}

export interface HealthConfigStatus {
  supabaseConfigured: boolean;
  supabaseAdminConfigured: boolean;
  geminiConfigured: boolean;
  supabaseUrlSet: boolean;
  supabaseAnonKeySet: boolean;
  supabaseServiceKeySet: boolean;
  appUrlSet: boolean;
}

export interface HealthResponse {
  status: string;
  timestamp: string;
  runtime: string;
  config: HealthConfigStatus;
}

export type AuditStatusLabel = 'Berfungsi' | 'Perlu Konfigurasi' | 'Belum Selesai';

export type NavSectionId =
  | 'dashboard'
  | 'materials'
  | 'questions'
  | 'exams'
  | 'student-exams'
  | 'grading'
  | 'reports'
  | 'users'
  | 'audit';
