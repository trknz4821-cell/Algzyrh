/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from './api';
import { AdminPortal } from './components/AdminPortal';
import { CompleteNameView } from './components/CompleteNameView';
import { LandingView } from './components/LandingView';
import { LoginView } from './components/LoginView';
import { MaintenanceView } from './components/MaintenanceView';
import { StudentPortal } from './components/StudentPortal';
import { SysAdminPortal } from './components/SysAdminPortal';
import { TeacherClassPicker } from './components/TeacherClassPicker';
import { TeacherPortal } from './components/TeacherPortal';
import { ThemeProvider } from './components/ThemeContext';
import type { AuthUser, ClassItem } from './types';

type PortalRole = 'teacher' | 'student' | 'admin' | 'sysadmin';

function readPortalFromHash(): PortalRole | null {
  if (typeof window === 'undefined') return null;
  const h = window.location.hash.replace(/^#/, '').toLowerCase();
  if (h === 'sysadmin') return 'sysadmin';
  if (h === 'admin' || h === 'school-admin' || h === 'codes') return 'admin';
  if (h === 'teacher' || h === 'student') return h;
  return null;
}

function setPortalHash(role: PortalRole | null) {
  if (typeof window === 'undefined') return;
  const next = role ? `#${role}` : window.location.pathname + window.location.search;
  window.history.replaceState(null, '', next);
}

function AppInner() {
  const [initializing, setInitializing] = useState(true);
  const [schoolName, setSchoolName] = useState('متوسطة الجزيرة');
  const [schoolSubtitle, setSchoolSubtitle] = useState('منصة التعليم والاختبارات الإلكترونية');
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [sysAdminConfigured, setSysAdminConfigured] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState(
    'نعمل حالياً على بعض التحسينات والتحديثات لتقديم تجربة أفضل لكم. انتظرونا قريباً بإذن الله!'
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loginRole, setLoginRole] = useState<PortalRole | null>(() => readPortalFromHash());
  const [requestedAdminTab, setRequestedAdminTab] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.location.hash.replace(/^#/, '').toLowerCase() === 'codes' ? 'codes' : null;
  });
  const [activeTeacherClass, setActiveTeacherClass] = useState<ClassItem | null>(null);
  const [showClassPicker, setShowClassPicker] = useState(false);

  const selectPortal = useCallback((role: PortalRole | null) => {
    setLoginRole(role);
    setPortalHash(role);
    if (role !== 'admin') setRequestedAdminTab(null);
  }, []);

  const loadSession = useCallback(async (fromFreshLogin = false) => {
    try {
      const [status, me] = await Promise.all([
        apiRequest<{
          schoolName: string;
          schoolSubtitle: string;
          adminConfigured: boolean;
          schoolAdminConfigured?: boolean;
          sysAdminConfigured?: boolean;
          maintenanceMode?: boolean;
          maintenanceMessage?: string;
        }>('/api/auth/status'),
        apiRequest<{ authenticated: boolean; user: AuthUser | null }>('/api/auth/me'),
      ]);
      setSchoolName(status.schoolName);
      setSchoolSubtitle(status.schoolSubtitle);
      setAdminConfigured(status.schoolAdminConfigured ?? status.adminConfigured);
      setSysAdminConfigured(status.sysAdminConfigured ?? true);
      setMaintenanceMode(Boolean(status.maintenanceMode));
      if (status.maintenanceMessage) setMaintenanceMessage(status.maintenanceMessage);

      if (me.authenticated && me.user) {
        setUser(me.user);
        setLoginRole(null);
        setPortalHash(null);
        if (me.user.role === 'teacher') {
          const classes = me.user.classes ?? [];
          if (classes.length === 1) {
            setActiveTeacherClass(classes[0]);
            setShowClassPicker(false);
          } else if (fromFreshLogin) {
            // Always show class picker right after fresh teacher login when >1 class is assigned
            setActiveTeacherClass(null);
            setShowClassPicker(true);
          } else {
            // Returning persistent session: restore last selected class if available
            const lastClass = classes.find((c) => c.id === me.user!.active_class_id) ?? null;
            if (lastClass) {
              setActiveTeacherClass(lastClass);
              setShowClassPicker(false);
            } else {
              setActiveTeacherClass(null);
              setShowClassPicker(true);
            }
          }
        } else if (me.user.role === 'student' && me.user.is_all_classes) {
          setShowClassPicker(fromFreshLogin || !me.user.student_class);
        }
      } else {
        setUser(null);
        setActiveTeacherClass(null);
        setShowClassPicker(false);
      }
    } catch {
      setUser(null);
    } finally {
      setInitializing(false);
    }
  }, []);

  useEffect(() => {
    loadSession(false);
  }, [loadSession]);

  useEffect(() => {
    const onHashChange = () => {
      if (user) return;
      const h = window.location.hash.replace(/^#/, '').toLowerCase();
      setLoginRole(readPortalFromHash());
      setRequestedAdminTab(h === 'codes' ? 'codes' : null);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [user]);

  async function handleLogout() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local state regardless
    }
    setUser(null);
    setActiveTeacherClass(null);
    setShowClassPicker(false);
    setRequestedAdminTab(null);
    selectPortal(null);
  }

  async function handleLogoutAll() {
    try {
      await apiRequest('/api/auth/logout-all', { method: 'POST' });
    } catch {
      // Clear local state regardless
    }
    setUser(null);
    setActiveTeacherClass(null);
    setShowClassPicker(false);
    setRequestedAdminTab(null);
    selectPortal(null);
  }

  async function handleSelectTeacherClass(classId: string) {
    if (!user) return;
    const found = user.classes.find((c) => c.id === classId);
    if (!found) return;
    try {
      await apiRequest('/api/teacher/select-class', {
        method: 'POST',
        body: JSON.stringify({ class_id: classId }),
      });
      setUser({ ...user, active_class_id: classId });
      setActiveTeacherClass(found);
      setShowClassPicker(false);
    } catch {
      // Let picker stay open on error
    }
  }

  async function handleSelectStudentClass(classId: string) {
    if (!user) return;
    try {
      const res = await apiRequest<{ ok: boolean; student_class: ClassItem }>('/api/student/select-class', {
        method: 'POST',
        body: JSON.stringify({ class_id: classId }),
      });
      setUser({ ...user, class_id: classId, active_class_id: classId, student_class: res.student_class });
      setShowClassPicker(false);
    } catch {
      // Let picker stay open on error
    }
  }

  if (initializing) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#F6F7F9] dark:bg-[#0B1117] text-[#52606D] dark:text-[#93A1B1] text-sm">
        جارٍ تحميل منصة {schoolName}...
      </div>
    );
  }

  if (user) {
    if (user.principal_type === 'sysadmin') {
      return (
        <SysAdminPortal
          user={user}
          schoolName={schoolName}
          maintenanceMode={maintenanceMode}
          onMaintenanceChange={(enabled, msg) => {
            setMaintenanceMode(enabled);
            if (msg) setMaintenanceMessage(msg);
          }}
          onSchoolNameChange={setSchoolName}
          onLogout={handleLogout}
        />
      );
    }
    if (user.role === 'admin' || user.principal_type === 'school_admin') {
      return (
        <AdminPortal
          user={user}
          schoolName={schoolName}
          maintenanceMode={maintenanceMode}
          initialTab={requestedAdminTab ?? undefined}
          onLogout={handleLogout}
        />
      );
    }
    if (maintenanceMode) {
      return (
        <MaintenanceView
          schoolName={schoolName}
          schoolSubtitle={schoolSubtitle}
          message={maintenanceMessage}
          onRetry={() => {
            loadSession(false);
          }}
        />
      );
    }
    if ((user.role === 'teacher' || user.role === 'student') && user.needs_name_setup) {
      return (
        <CompleteNameView
          user={user}
          schoolName={schoolName}
          onCompleted={(fullName) => {
            setUser((prev) => (prev ? { ...prev, full_name: fullName, needs_name_setup: false } : prev));
          }}
          onLogout={handleLogout}
        />
      );
    }
    if (user.role === 'student') {
      if (user.is_all_classes && (showClassPicker || !user.student_class)) {
        return (
          <TeacherClassPicker
            user={user}
            schoolName={schoolName}
            onSelectClass={handleSelectStudentClass}
            onLogout={handleLogout}
          />
        );
      }
      return (
        <StudentPortal
          key={user.is_all_classes ? user.class_id ?? 'all' : user.id}
          user={user}
          schoolName={schoolName}
          onSwitchClass={user.is_all_classes ? () => setShowClassPicker(true) : undefined}
          onLogout={handleLogout}
        />
      );
    }
    if (user.role === 'teacher') {
      if (showClassPicker || !activeTeacherClass) {
        return (
          <TeacherClassPicker
            user={user}
            schoolName={schoolName}
            onSelectClass={handleSelectTeacherClass}
            onLogout={handleLogout}
          />
        );
      }
      return (
        <TeacherPortal
          user={user}
          schoolName={schoolName}
          activeClass={activeTeacherClass}
          onSwitchClass={() => setShowClassPicker(true)}
          onLogout={handleLogout}
          onLogoutAll={handleLogoutAll}
        />
      );
    }
  }

  if (maintenanceMode && loginRole !== 'admin' && loginRole !== 'sysadmin') {
    return (
      <MaintenanceView
        schoolName={schoolName}
        schoolSubtitle={schoolSubtitle}
        message={maintenanceMessage}
        onRetry={() => {
          loadSession(false);
        }}
      />
    );
  }

  if (loginRole) {
    return (
      <LoginView
        key={loginRole}
        role={loginRole}
        schoolName={schoolName}
        adminConfigured={adminConfigured}
        sysAdminConfigured={sysAdminConfigured}
        onBack={() => selectPortal(null)}
        onAuthenticated={async () => {
          await loadSession(true);
        }}
      />
    );
  }

  return (
    <LandingView
      schoolName={schoolName}
      schoolSubtitle={schoolSubtitle}
      onSelectPortal={(role) => selectPortal(role)}
    />
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AppInner />
    </ThemeProvider>
  );
}

