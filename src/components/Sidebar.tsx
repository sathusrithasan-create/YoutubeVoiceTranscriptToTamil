import type { ComponentType } from 'react';
import {
  AudioLines,
  BookOpen,
  History,
  LayoutDashboard,
  PlusCircle,
  Radio,
  Settings,
  X,
} from 'lucide-react';
import type { PageId, UILanguage } from '../types';
import { UI_COPY } from '../i18n/translations';

interface SidebarProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  uiLanguage: UILanguage;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  activeJobsCount: number;
}

const NAV_ITEMS: Array<{
  id: PageId;
  key: keyof (typeof UI_COPY)['en']['nav'];
  icon: ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', key: 'dashboard', icon: LayoutDashboard },
  { id: 'new-translation', key: 'newTranslation', icon: PlusCircle },
  { id: 'live-translation', key: 'liveTranslation', icon: Radio },
  { id: 'history', key: 'history', icon: History },
  { id: 'settings', key: 'settings', icon: Settings },
  { id: 'help', key: 'help', icon: BookOpen },
];

export function Sidebar({
  activePage,
  onNavigate,
  uiLanguage,
  mobileOpen,
  onCloseMobile,
  activeJobsCount,
}: SidebarProps) {
  const t = UI_COPY[uiLanguage];

  const handleSelect = (page: PageId) => {
    onNavigate(page);
    onCloseMobile();
  };

  const navContent = (
    <div className="flex h-full flex-col bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
      <div className="flex items-center justify-between px-5 py-5 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          className="flex items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-indigo-600 rounded-md"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <AudioLines className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <span className="block text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              {t.brandTitle}
            </span>
            <span className="block text-[11px] leading-snug text-slate-500 dark:text-slate-400">
              {t.brandSubtitle}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden rounded-md p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Main navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive =
            activePage === item.id || (activePage === 'results' && item.id === 'history');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg ${
                uiLanguage === 'ta' ? 'text-[13px]' : 'text-sm'
              } font-medium transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-indigo-600 ${
                isActive
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t.nav[item.key]}</span>
              </span>
              {item.id === 'dashboard' && activeJobsCount > 0 && (
                <span className="font-mono-tabular text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                  {activeJobsCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
        <p className="font-medium text-slate-700 dark:text-slate-300">
          {uiLanguage === 'ta' ? 'முழுமையான தமிழ் மொழிபெயர்ப்பு' : 'Zero-Summary Tamil Engine'}
        </p>
        <p className="mt-1 leading-relaxed">
          {uiLanguage === 'ta'
            ? 'FFmpeg ஒலி சுத்திகரிப்பு · 6-நிலை AI சரிபார்ப்பு'
            : 'FFmpeg vocal DSP · 6-pass verification'}
        </p>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block lg:w-[272px] lg:shrink-0">{navContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative w-72 max-w-[85vw] h-full z-10">{navContent}</div>
        </div>
      )}
    </>
  );
}
