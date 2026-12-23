import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { ChevronDown, LogOut, Menu, Search, X } from 'lucide-react';
import { BrandMark, ThemeToggleButton } from './Ui';

export interface NavItem {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badge?: number;
  keywords?: string;
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavItem[];
  collapsible?: boolean;
  defaultOpen?: boolean;
}

interface PortalShellProps {
  schoolName: string;
  roleLabel: string;
  userName: string;
  contextSubtitle?: string;
  navItems?: NavItem[];
  navGroups?: NavGroup[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  sidebarTopSlot?: ReactNode;
  headerActions?: ReactNode;
  searchPlaceholder?: string;
  onLogout: () => void;
  children: ReactNode;
}

export function PortalShell({
  schoolName,
  roleLabel,
  userName,
  contextSubtitle,
  navItems,
  navGroups,
  activeTab,
  onSelectTab,
  sidebarTopSlot,
  headerActions,
  searchPlaceholder = 'ابحث عن قسم أو وظيفة...',
  onLogout,
  children,
}: PortalShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [navQuery, setNavQuery] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    if (navGroups) {
      for (const g of navGroups) {
        if (g.collapsible && g.defaultOpen === false) {
          init[g.id] = true;
        }
      }
    }
    return init;
  });
  const searchInputRef = useRef<HTMLInputElement>(null);

  const normalizedGroups: NavGroup[] = useMemo(() => {
    if (navGroups && navGroups.length > 0) return navGroups;
    return [{ id: 'main', label: '', items: navItems ?? [], collapsible: false, defaultOpen: true }];
  }, [navGroups, navItems]);

  const allItems = useMemo(() => {
    const out: Array<{ item: NavItem; groupLabel: string }> = [];
    for (const g of normalizedGroups) {
      for (const item of g.items) {
        out.push({ item, groupLabel: g.label });
      }
    }
    return out;
  }, [normalizedGroups]);

  const activeEntry = allItems.find((e) => e.item.id === activeTab);
  const trimmedQuery = navQuery.trim().toLowerCase();

  const filteredGroups = useMemo(() => {
    if (!trimmedQuery) return normalizedGroups;
    return normalizedGroups
      .map((g) => ({
        ...g,
        items: g.items.filter(
          (item) =>
            item.label.toLowerCase().includes(trimmedQuery) ||
            (item.keywords && item.keywords.toLowerCase().includes(trimmedQuery)) ||
            g.label.toLowerCase().includes(trimmedQuery)
        ),
      }))
      .filter((g) => g.items.length > 0);
  }, [normalizedGroups, trimmedQuery]);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  // Cmd/Ctrl + K focuses quick nav search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleSelect = (id: string) => {
    onSelectTab(id);
    setDrawerOpen(false);
    setNavQuery('');
  };

  const toggleGroup = (gid: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [gid]: !prev[gid] }));
  };

  const sidebarContent = (isMobile: boolean) => (
    <div className="flex flex-col h-full">
      <div className="px-4 h-16 flex items-center gap-2.5 border-b border-[#DCE2E8] dark:border-[#23303F] shrink-0">
        <BrandMark size={30} />
        <div className="min-w-0 flex-1">
          <p className="font-display font-extrabold text-sm text-[#111820] dark:text-[#EDF1F5] truncate">
            {schoolName}
          </p>
          <p className="text-[11px] text-[#616E7C] dark:text-[#8899A8] truncate">{roleLabel}</p>
        </div>
        {isMobile && (
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            aria-label="إغلاق القائمة"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#52606D] dark:text-[#93A1B1] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Optional context switcher (e.g. Teacher class switcher) */}
      {sidebarTopSlot && (
        <div className="px-3 pt-3 pb-1 border-b border-[#EDF1F5] dark:border-[#1D2835] shrink-0">
          {sidebarTopSlot}
        </div>
      )}

      {/* Quick navigation search */}
      {allItems.length >= 5 && (
        <div className="px-3 pt-3 pb-1 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#7A8794] dark:text-[#667788] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={isMobile ? undefined : searchInputRef}
              type="search"
              value={navQuery}
              onChange={(e) => setNavQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setNavQuery('');
                  (e.currentTarget as HTMLInputElement).blur();
                } else if (e.key === 'Enter' && trimmedQuery) {
                  const first = filteredGroups[0]?.items[0];
                  if (first) handleSelect(first.id);
                }
              }}
              placeholder={searchPlaceholder}
              aria-label="البحث السريع في أقسام اللوحة"
              className="w-full h-9 pr-9 pl-7 text-xs rounded-lg bg-[#F4F6F8] dark:bg-[#0E151D] text-[#111820] dark:text-[#EDF1F5] placeholder:text-[#7A8794] dark:placeholder:text-[#667788] border border-transparent focus:border-[#0B6B53] dark:focus:border-[#22A07E] focus:bg-white dark:focus:bg-[#0E151D] focus:outline-none transition-colors"
            />
            {navQuery && (
              <button
                type="button"
                onClick={() => setNavQuery('')}
                aria-label="مسح البحث"
                className="absolute left-2 top-1/2 -translate-y-1/2 text-[#7A8794] hover:text-[#111820] dark:hover:text-[#EDF1F5] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-4" aria-label="أقسام اللوحة">
        {filteredGroups.length === 0 ? (
          <p className="px-3 py-4 text-xs text-center text-[#616E7C] dark:text-[#8899A8]">
            لا توجد أقسام مطابقة لـ «{navQuery}»
          </p>
        ) : (
          filteredGroups.map((group) => {
            const hasActive = group.items.some((i) => i.id === activeTab);
            const isCollapsed =
              Boolean(group.collapsible) && !trimmedQuery && !hasActive && Boolean(collapsedGroups[group.id]);

            return (
              <div key={group.id} className="space-y-1">
                {group.label &&
                  (group.collapsible ? (
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.id)}
                      className="w-full flex items-center justify-between gap-2 px-3 py-1 text-[11px] font-bold text-[#616E7C] dark:text-[#7E8FA1] hover:text-[#111820] dark:hover:text-[#EDF1F5] transition-colors cursor-pointer"
                    >
                      <span className="truncate">{group.label}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 shrink-0 transition-transform ${isCollapsed ? 'rotate-90' : ''}`}
                      />
                    </button>
                  ) : (
                    <p className="px-3 py-1 text-[11px] font-bold text-[#616E7C] dark:text-[#7E8FA1] truncate">
                      {group.label}
                    </p>
                  ))}

                {!isCollapsed && (
                  <div className="space-y-0.5">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelect(item.id)}
                          aria-current={active ? 'page' : undefined}
                          className={`w-full flex items-center justify-between gap-2.5 px-3 min-h-[40px] rounded-lg text-[13px] font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#E6F2EE] dark:bg-[#112A23] text-[#0B6B53] dark:text-[#34D399] font-bold'
                              : 'text-[#485665] dark:text-[#A3B1BF] hover:bg-[#EFF2F5] dark:hover:bg-[#18222E] hover:text-[#111820] dark:hover:text-[#EDF1F5]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.badge !== undefined && item.badge > 0 && (
                            <span className="text-xs font-mono-code font-semibold tabular-nums text-[#B45309] dark:text-[#FBBF24] shrink-0">
                              {item.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </nav>

      <div className="p-3 border-t border-[#DCE2E8] dark:border-[#23303F] shrink-0 space-y-1.5 safe-pb">
        <div className="px-3 py-1">
          <p className="text-sm font-bold text-[#111820] dark:text-[#EDF1F5] truncate">{userName}</p>
          {contextSubtitle && (
            <p className="text-xs text-[#616E7C] dark:text-[#8899A8] truncate mt-0.5">{contextSubtitle}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-2.5 px-3 min-h-[40px] rounded-lg text-sm font-medium text-[#B91C1C] dark:text-[#F87171] hover:bg-[#FDF2F2] dark:hover:bg-[#2A1416] transition-colors cursor-pointer"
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
        {sidebarContent(false)}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[290px] max-w-[86vw] h-full bg-white dark:bg-[#121A23] border-l border-[#DCE2E8] dark:border-[#23303F] flex flex-col shadow-2xl">
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-20 min-h-[56px] sm:h-16 px-3.5 sm:px-6 bg-white/95 dark:bg-[#121A23]/95 backdrop-blur border-b border-[#DCE2E8] dark:border-[#23303F] flex items-center justify-between gap-3 safe-pt">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="فتح قائمة الأقسام"
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-[#DCE2E8] dark:border-[#23303F] bg-white dark:bg-[#121A23] cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                {activeEntry?.groupLabel && (
                  <>
                    <span className="hidden sm:inline text-xs text-[#616E7C] dark:text-[#8899A8] whitespace-nowrap shrink-0">
                      {activeEntry.groupLabel}
                    </span>
                    <span className="hidden sm:inline text-xs text-[#CBD4DE] dark:text-[#334155]">/</span>
                  </>
                )}
                <p className="text-sm sm:text-base font-display font-bold text-[#111820] dark:text-[#EDF1F5] truncate">
                  {activeEntry?.item.label ?? schoolName}
                </p>
              </div>
              {contextSubtitle && (
                <p className="hidden sm:block text-[11px] text-[#616E7C] dark:text-[#8899A8] truncate">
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

        <main className="flex-1 max-w-6xl w-full mx-auto px-3.5 sm:px-6 py-5 sm:py-6 safe-pb">
          {children}
        </main>
      </div>
    </div>
  );
}
