/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useEffect, useState } from 'react';
import type { NavSectionId } from './types/cbt';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ShellLayout } from './components/ShellLayout';
import { AuthView } from './components/AuthView';
import { PasswordRecoveryView } from './components/PasswordRecoveryView';
import { DashboardOverview } from './components/DashboardOverview';
import { MaterialsModule } from './components/MaterialsModule';
import { QuestionBankModule } from './components/QuestionBankModule';
import { ExamManagementModule } from './components/ExamManagementModule';
import { StudentExamPortal } from './components/StudentExamPortal';
import { GradingModule } from './components/GradingModule';
import { ReportsModule } from './components/ReportsModule';
import { UsersAndClassesModule } from './components/UsersAndClassesModule';
import { AuditStatusModule } from './components/AuditStatusModule';

const NAV_SECTION_IDS: NavSectionId[] = [
  'dashboard',
  'materials',
  'questions',
  'exams',
  'student-exams',
  'grading',
  'reports',
  'users',
  'audit',
];

function getInitialActiveSection(): NavSectionId {
  if (typeof window === 'undefined') return 'dashboard';

  try {
    const savedSection = window.sessionStorage.getItem('cbt-active-section');
    return NAV_SECTION_IDS.includes(savedSection as NavSectionId)
      ? (savedSection as NavSectionId)
      : 'dashboard';
  } catch {
    return 'dashboard';
  }
}

function CbtWorkspace() {
  const { profile, authLoading, supabaseReady, signOut, passwordRecovery } = useAuth();
  const [activeSection, setActiveSection] = useState<NavSectionId>(getInitialActiveSection);
  const [showLogin, setShowLogin] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Keep the selected module when the user reloads the current browser tab.
  useEffect(() => {
    try {
      window.sessionStorage.setItem('cbt-active-section', activeSection);
    } catch {
      // The app remains usable when browser storage is unavailable.
    }
  }, [activeSection]);

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F2F5F7] flex items-center justify-center p-6">
        <div className="rounded-3xl bg-white border border-[#E5EBF0] px-8 py-6 text-sm font-medium text-[#5B6778]">
          Memeriksa sesi Supabase...
        </div>
      </div>
    );
  }

  if (showLogin && !profile) {
    return (
      <AuthView
        onBack={() => setShowLogin(false)}
        onSuccess={() => {
          setShowLogin(false);
          setActiveSection('dashboard');
        }}
        onOpenAudit={() => {
          setShowLogin(false);
          setActiveSection('audit');
        }}
      />
    );
  }

  if (passwordRecovery) return <PasswordRecoveryView />;
  if (profile?.role === 'siswa' && profile.must_change_password) {
    return <PasswordRecoveryView requiredChange />;
  }

  const isStaff = profile?.role === 'admin' || profile?.role === 'guru';
  const isAdmin = profile?.role === 'admin';
  const isStudent = profile?.role === 'siswa';

  const renderSection = () => {
    switch (activeSection) {
      case 'materials':
        return isStaff && profile ? (
          <MaterialsModule profile={profile} />
        ) : (
          <DashboardOverview
            profile={profile}
            supabaseReady={supabaseReady}
            searchQuery={searchQuery}
            onNavigate={setActiveSection}
            onOpenLogin={() => setShowLogin(true)}
          />
        );
      case 'questions':
        return isStaff && profile ? (
          <QuestionBankModule profile={profile} searchQuery={searchQuery} />
        ) : (
          <DashboardOverview
            profile={profile}
            supabaseReady={supabaseReady}
            searchQuery={searchQuery}
            onNavigate={setActiveSection}
            onOpenLogin={() => setShowLogin(true)}
          />
        );
      case 'exams':
        return isStaff && profile ? (
          <ExamManagementModule profile={profile} />
        ) : (
          <DashboardOverview
            profile={profile}
            supabaseReady={supabaseReady}
            searchQuery={searchQuery}
            onNavigate={setActiveSection}
            onOpenLogin={() => setShowLogin(true)}
          />
        );
      case 'student-exams':
        return isStudent && profile ? (
          <StudentExamPortal profile={profile} />
        ) : (
          <DashboardOverview
            profile={profile}
            supabaseReady={supabaseReady}
            searchQuery={searchQuery}
            onNavigate={setActiveSection}
            onOpenLogin={() => setShowLogin(true)}
          />
        );
      case 'grading':
        return isStaff && profile ? <GradingModule profile={profile} /> : <AuditStatusModule />;
      case 'reports':
        return isStaff ? <ReportsModule /> : <AuditStatusModule />;
      case 'users':
        return isAdmin ? <UsersAndClassesModule /> : <AuditStatusModule />;
      case 'audit':
        return isStudent ? (
          <DashboardOverview
            profile={profile}
            supabaseReady={supabaseReady}
            searchQuery={searchQuery}
            onNavigate={setActiveSection}
            onOpenLogin={() => setShowLogin(true)}
          />
        ) : <AuditStatusModule />;
      case 'dashboard':
      default:
        return (
          <DashboardOverview
            profile={profile}
            supabaseReady={supabaseReady}
            searchQuery={searchQuery}
            onNavigate={setActiveSection}
            onOpenLogin={() => setShowLogin(true)}
          />
        );
    }
  };

  return (
    <ShellLayout
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      profile={profile}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      onSignOut={() => {
        void signOut();
        setActiveSection('dashboard');
      }}
      onOpenLogin={() => setShowLogin(true)}
      supabaseReady={supabaseReady}
    >
      {renderSection()}
    </ShellLayout>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <CbtWorkspace />
    </AuthProvider>
  );
}
