import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ApiRequest } from './http.js';

export type ServerUserRole = 'admin' | 'guru' | 'siswa';

export interface AuthenticatedContext {
  userId: string;
  email: string;
  role: ServerUserRole;
  fullName: string;
  accessToken: string;
  userClient: SupabaseClient;
}

export function getSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
}

export function getSupabaseAnonKey(): string {
  return (process.env.VITE_SUPABASE_ANON_KEY || '').trim();
}

export function getSupabaseServiceKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

export function createUserSupabaseClient(accessToken: string): SupabaseClient {
  const url = getSupabaseUrl();
  const anonKey = getSupabaseAnonKey();
  if (!url || !anonKey) {
    throw new Error('SUPABASE_NOT_CONFIGURED');
  }
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

export function createAdminSupabaseClient(): SupabaseClient {
  const url = getSupabaseUrl();
  const serviceKey = getSupabaseServiceKey();
  if (!url || !serviceKey) {
    throw new Error('SUPABASE_ADMIN_NOT_CONFIGURED');
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function extractBearerToken(req: ApiRequest): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match ? match[1].trim() : null;
}

export class HttpAuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function requireAuth(
  req: ApiRequest,
  allowedRoles?: ServerUserRole[],
): Promise<AuthenticatedContext> {
  const url = getSupabaseUrl();
  const anonKey = getSupabaseAnonKey();
  if (!url || !anonKey) {
    throw new HttpAuthError(
      503,
      'Supabase belum dikonfigurasi pada server (SUPABASE_URL / VITE_SUPABASE_ANON_KEY kosong).',
    );
  }

  const token = extractBearerToken(req);
  if (!token) {
    throw new HttpAuthError(401, 'Sesi login diperlukan. Silakan masuk terlebih dahulu.');
  }

  const userClient = createUserSupabaseClient(token);
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData?.user) {
    throw new HttpAuthError(401, 'Token sesi tidak valid atau telah kedaluwarsa.');
  }

  const { data: profile, error: profileError } = await userClient
    .from('profiles')
    .select('id, role, full_name, is_active')
    .eq('id', userData.user.id)
    .single();

  if (profileError || !profile) {
    throw new HttpAuthError(403, 'Profil pengguna belum tersedia di tabel profiles Supabase.');
  }

  if (!profile.is_active) {
    throw new HttpAuthError(403, 'Akun Anda sedang dinonaktifkan oleh administrator.');
  }

  const role = profile.role as ServerUserRole;
  if (allowedRoles && !allowedRoles.includes(role)) {
    throw new HttpAuthError(403, 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk aksi ini.');
  }

  return {
    userId: userData.user.id,
    email: userData.user.email || '',
    role,
    fullName: profile.full_name || 'Pengguna',
    accessToken: token,
    userClient,
  };
}
