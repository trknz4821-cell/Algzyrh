import { useState, type ComponentType, type ReactNode } from 'react';
import { LogOut, Menu, X } from 'lucide-react';
import { BrandMark, ThemeToggleButton } from './Ui';

export interface NavItem {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badge?: number;
}

interface PortalShellProps {
  schoolName: string;
  roleLabel: string;
  userName: string;
  contextSubtitle?: string;
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  headerActions?: ReactNode;
  onLogout: () => void;
  children: ReactNode;
}

export function PortalShell({
  schoolName,
  roleLabel,
  userName,
  contextSubtitle,
  navItems,
  activeTab,
  onSelectTab,
  headerActions,
  onLogout,
  children,
}: PortalShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-5 h-16 flex items-center gap-2.5 border-b border-[#DCE2E8] dark:border-[#23303F] shrink-0">
        <BrandMark size={30} />
        <div className="min-w-0">
          <p className="font-display font-extrabold text-sm text-[#111820] dark:text-[#EDF1F5] truncate">
            {schoolName}
          </p>
          <p className="text-[11px] text-[#616E7C] dark:text-[#8899A8] truncate">{roleLabel}</p>
        </div>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="أقسام اللوحة">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                setDrawerOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3.5 min-h-[42px] rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[#E6F2EE] dark:bg-[#112A23] text-[#0B6B53] dark:text-[#34D399]'
                  : 'text-[#485665] dark:text-[#A3B1BF] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] hover:text-[#111820] dark:hover:text-[#EDF1F5]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && item.badge > 0 && (
                <span className="text-xs font-mono-code font-semibold tabular-nums text-[#B45309] dark:text-[#FBBF24]">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-[#DCE2E8] dark:border-[#23303F] shrink-0 space-y-2 safe-pb">
        <div className="px-3 py-1.5">
          <p className="text-sm font-bold text-[#111820] dark:text-[#EDF1F5] truncate">{userName}</p>
          {contextSubtitle && (
            <p className="text-xs text-[#616E7C] dark:text-[#8899A8] truncate mt-0.5">{contextSubtitle}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-2.5 px-3.5 min-h-[42px] rounded-lg text-sm font-medium text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FDF2F2] dark:hover:bg-[#2A1416] transition-colors cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh flex bg-[#F6F7F9] dark:bg-[#0B1117] text-[#111820] dark:text-[#EDF1F5]">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-dvh bg-white dark:bg-[#121A23] border-l border-[#DCE2E8] dark:border-[#23303F]">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full bg-white dark:bg-[#121A23] border-l border-[#DCE2E8] dark:border-[#23303F] flex flex-col">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="إغلاق القائمة"
              className="absolute left-3 top-3 w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#52606D] dark:text-[#93A1B1] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-20 h-16 px-4 sm:px-6 bg-white/95 dark:bg-[#121A23]/95 backdrop-blur border-b border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between gap-4 safe-pt">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="فتح قائمة الأقسام"
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#121A23] cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-base font-display font-bold text-[#111820] dark:text-[#EDF1F5] truncate">
                {navItems.find((i) => i.id === activeTab)?.label ?? schoolName}
              </p>
              {contextSubtitle && (
                <p className="hidden sm:block text-xs text-[#616E7C] dark:text-[#8899A8] truncate">
                  {contextSubtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerActions}
            <ThemeToggleButton />
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 safe-pb">
          {children}
        </main>
      </div>
    </div>
  );
}
