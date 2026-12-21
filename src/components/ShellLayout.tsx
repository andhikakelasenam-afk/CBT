import React, { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ClipboardCheck,
  FileCheck2,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { NavSectionId, Profile } from '../types/cbt';
import { ROLE_LABELS } from '../lib/utils';

const SIDEBAR_STUDY_IMG = '/src/assets/images/sidebar_study_card_1797811402377.jpg';

interface NavItem {
  id: NavSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: Array<'admin' | 'guru' | 'siswa' | 'guest'>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Beranda', icon: LayoutDashboard, roles: ['admin', 'guru', 'siswa', 'guest'] },
  { id: 'materials', label: 'Materi PDF', icon: FileText, roles: ['admin', 'guru'] },
  { id: 'questions', label: 'Bank Soal', icon: BookOpen, roles: ['admin', 'guru'] },
  { id: 'exams', label: 'Paket Ujian', icon: ClipboardCheck, roles: ['admin', 'guru'] },
  { id: 'student-exams', label: 'Ujian Saya', icon: ClipboardCheck, roles: ['siswa'] },
  { id: 'grading', label: 'Koreksi', icon: FileCheck2, roles: ['admin', 'guru'] },
  { id: 'reports', label: 'Laporan', icon: BarChart3, roles: ['admin', 'guru'] },
  { id: 'users', label: 'Pengguna', icon: Users, roles: ['admin'] },
  { id: 'audit', label: 'Status Audit', icon: ShieldCheck, roles: ['admin', 'guru', 'siswa', 'guest'] },
];

interface ShellLayoutProps {
  activeSection: NavSectionId;
  onSelectSection: (id: NavSectionId) => void;
  profile: Profile | null;
  searchQuery: string;
  onSearchChange: (val: string) => void;
  onSignOut: () => void;
  onOpenLogin: () => void;
  supabaseReady: boolean;
  children: React.ReactNode;
}

export function ShellLayout({
  activeSection,
  onSelectSection,
  profile,
  searchQuery,
  onSearchChange,
  onSignOut,
  onOpenLogin,
  supabaseReady,
  children,
}: ShellLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [imgError, setImgError] = useState(false);

  const effectiveRole: 'admin' | 'guru' | 'siswa' | 'guest' = profile?.role || 'guest';
  const visibleItems = NAV_ITEMS.filter((item) => item.roles.includes(effectiveRole));

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white px-5 py-6">
      <div className="space-y-7">
        {/* Brand mark matching reference overlapping teal/coral dots */}
        <div className="flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => onSelectSection('dashboard')}
            className="flex items-center gap-2.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2] rounded-lg"
          >
            <span className="relative flex h-8 w-8 shrink-0 items-center justify-center" aria-hidden="true">
              <span className="absolute left-0 h-5 w-5 rounded-full bg-[#4FB3A2]" />
              <span className="absolute right-0.5 bottom-1 h-4 w-4 rounded-full bg-[#FA6D56]/90" />
            </span>
            <span className="text-[17px] font-bold tracking-tight text-[#1D2939] whitespace-nowrap">
              CBT Cerdas
            </span>
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden rounded-lg p-1.5 text-[#5B6778] hover:bg-[#F2F5F7]"
            aria-label="Tutup navigasi"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation links */}
        <nav className="space-y-1.5" aria-label="Navigasi utama">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectSection(item.id);
                  setMobileOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-white text-[#1D2939] shadow-[0_8px_24px_rgba(29,41,57,0.08)]'
                    : 'text-[#5B6778] hover:bg-[#F4F7F9] hover:text-[#1D2939]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? 'text-[#2E7D71]' : 'text-[#7A8797]'}`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom coral study card mirroring reference illustration */}
      <div className="mt-8 overflow-hidden rounded-2xl bg-[#FA6D56] text-white">
        <div className="relative h-36 w-full overflow-hidden bg-[#FA6D56]">
          {!imgError ? (
            <img
              src={SIDEBAR_STUDY_IMG}
              alt="Ilustrasi siswa belajar mengerjakan ujian CBT"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover object-top"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-[#FA6D56]">
              <BookOpen className="h-10 w-10 text-white/80" />
            </div>
          )}
        </div>
        <div className="px-4 pb-4 pt-2 text-center">
          <p className="text-xs font-medium text-white/95">
            {profile?.role === 'siswa' ? 'Siap ujian hari ini?' : 'Kelas 6 SD · CBT'}
          </p>
          <button
            type="button"
            onClick={() => {
              if (!profile) {
                onOpenLogin();
              } else if (profile.role === 'siswa') {
                onSelectSection('student-exams');
              } else {
                onSelectSection('audit');
              }
              setMobileOpen(false);
            }}
            className="mt-2.5 w-full rounded-xl bg-white px-4 py-2 text-xs font-semibold text-[#1D2939] transition-transform hover:scale-[1.01] cursor-pointer whitespace-nowrap"
          >
            {!profile ? 'Masuk Akun' : profile.role === 'siswa' ? 'Mulai Ujian' : 'Cek Kesiapan'}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F2F5F7] flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 border-r border-[#E5EBF0] bg-white sticky top-0 h-screen overflow-y-auto cbt-scroll">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 max-w-[82vw] h-full shadow-2xl overflow-y-auto bg-white">
            {sidebarContent}
          </div>
          <button
            type="button"
            aria-label="Tutup menu"
            className="flex-1 bg-[#1D2939]/40"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-[#E5EBF0] bg-white/95 backdrop-blur px-4 sm:px-6 lg:px-8 py-3.5">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-xl p-2 text-[#5B6778] hover:bg-[#F2F5F7] shrink-0"
              aria-label="Buka navigasi"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="relative flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#7A8797]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Cari mata pelajaran, soal, atau ujian..."
                aria-label="Cari di aplikasi"
                className="w-full rounded-full bg-[#F2F5F7] pl-10 pr-4 py-2 text-sm text-[#1D2939] placeholder:text-[#7A8797] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#4FB3A2]"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onSelectSection('audit')}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-[#5B6778] hover:bg-[#F2F5F7] hover:text-[#1D2939] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4 text-[#2E7D71]" />
              <span>{supabaseReady ? 'Supabase Terpasang' : 'Perlu Konfigurasi'}</span>
            </button>

            {profile ? (
              <div className="flex items-center gap-2.5 rounded-2xl bg-white border border-[#E5EBF0] pl-2 pr-3 py-1.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#EAF6F4] text-xs font-bold text-[#2E7D71] shrink-0">
                  {profile.full_name.slice(0, 2).toUpperCase()}
                </div>
                <div className="hidden md:block leading-tight min-w-0">
                  <p className="text-xs font-semibold text-[#1D2939] truncate max-w-[130px]">
                    {profile.full_name}
                  </p>
                  <p className="text-[11px] text-[#5B6778]">
                    {ROLE_LABELS[profile.role]}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="ml-1 rounded-lg p-1.5 text-[#5B6778] hover:bg-[#FFF0ED] hover:text-[#DC4D36] cursor-pointer"
                  title="Keluar"
                  aria-label="Keluar dari akun"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenLogin}
                className="rounded-xl bg-[#FA6D56] px-4 py-2 text-xs font-semibold text-white hover:bg-[#E5553E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Masuk
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1360px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
