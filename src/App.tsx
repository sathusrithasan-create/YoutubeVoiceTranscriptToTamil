import { Component, lazy, Suspense, useCallback, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { LogIn, LogOut, Menu, Moon, PlusCircle, ShieldCheck, Sun } from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type {
  DashboardStats,
  PageId,
  SystemCapabilities,
  TranslationRecord,
  UILanguage,
  UserSettings,
} from './types';
import { UI_COPY } from './i18n/translations';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase';
import { cacheTranslationInIdb, getCachedTranslationFromIdb } from './utils/indexedDbCache';
import { Sidebar } from './components/Sidebar';
import { DashboardPage } from './pages/DashboardPage';
import { NewTranslationPage } from './pages/NewTranslationPage';
import { ResultsPage } from './pages/ResultsPage';
import type { HistoryListItem } from './pages/HistoryPage';

function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  retries = 3,
) {
  return lazy(async () => {
    let lastErr: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        return await factory();
      } catch (err) {
        lastErr = err;
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
        }
      }
    }
    throw lastErr;
  });
}

class PageErrorBoundary extends Component<
  { children: ReactNode; onRetry: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            This view could not be loaded after a brief connection interruption.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            இணைப்புத் தடையால் இந்தப் பக்கம் ஏற்றப்படவில்லை. மீண்டும் முயற்சிக்கவும்.
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onRetry();
              }}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700"
            >
              Retry View
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const LiveTranslationPage = lazyWithRetry(() =>
  import('./pages/LiveTranslationPage').then((m) => ({ default: m.LiveTranslationPage })),
);
const HistoryPage = lazyWithRetry(() =>
  import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage })),
);
const SettingsPage = lazyWithRetry(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const HelpPage = lazyWithRetry(() =>
  import('./pages/HelpPage').then((m) => ({ default: m.HelpPage })),
);

const DEFAULT_CLIENT_SETTINGS: UserSettings = {
  stt_model: 'gemini-3.5-transcribe',
  translation_model: 'gemini-helium',
  default_processing_mode: 'smart',
  tamil_style: 'standard',
  audio_quality: 'balanced',
  theme: 'light',
  ui_language: 'en',
  retention_hours: 24,
  chunk_duration_seconds: 60,
  chunk_overlap_seconds: 5,
  enable_indexeddb_cache: true,
  python_worker_url: '',
};

export default function App() {
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [settings, setSettings] = useState<UserSettings>(DEFAULT_CLIENT_SETTINGS);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [dashboardStats, setDashboardStats] = useState<DashboardStats | null>(null);
  const [historyItems, setHistoryItems] = useState<HistoryListItem[]>([]);
  const [selectedRecord, setSelectedRecord] = useState<TranslationRecord | null>(null);

  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [loadingRecord, setLoadingRecord] = useState(false);
  const [livePreset, setLivePreset] = useState<{ sourceMode: 'mic' | 'tab'; title: string } | null>(
    null,
  );

  // Observe Firebase Auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setAuthReady(true);
      if (!user) {
        setDashboardStats(null);
        setHistoryItems([]);
        setSelectedRecord(null);
      }
    });
    return () => unsubscribe();
  }, []);

  const authFetchWithRetry = useCallback(
    async (url: string, init?: RequestInit, retries = 1): Promise<Response | null> => {
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          return await authFetch(url, init);
        } catch {
          if (attempt < retries) {
            await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
          }
        }
      }
      return null;
    },
    [],
  );

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [settings.theme]);

  // Public capabilities load
  useEffect(() => {
    void (async () => {
      try {
        const capRes = await fetch('/api/system/capabilities');
        if (capRes.ok) {
          setCapabilities((await capRes.json()) as SystemCapabilities);
        }
      } catch {
        // offline fallback
      }
    })();
  }, []);

  const fetchDashboard = useCallback(async () => {
    if (!currentUser) return;
    setLoadingDashboard(true);
    try {
      const res = await authFetchWithRetry('/api/dashboard/stats');
      if (res?.ok) {
        setDashboardStats((await res.json()) as DashboardStats);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoadingDashboard(false);
    }
  }, [authFetchWithRetry, currentUser]);

  const fetchHistory = useCallback(async () => {
    if (!currentUser) return;
    setLoadingHistory(true);
    try {
      const res = await authFetchWithRetry('/api/history');
      if (res?.ok) {
        const data = (await res.json()) as { items: HistoryListItem[] };
        setHistoryItems(data.items);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setLoadingHistory(false);
    }
  }, [authFetchWithRetry, currentUser]);

  // Authenticated workspace hydration
  useEffect(() => {
    if (!currentUser) return;
    void (async () => {
      try {
        const setRes = await authFetchWithRetry('/api/settings');
        if (setRes?.ok) {
          setSettings((await setRes.json()) as UserSettings);
        }
      } catch {
        // keep defaults if unavailable
      }
    })();
    void fetchDashboard();
    void fetchHistory();
  }, [currentUser, authFetchWithRetry, fetchDashboard, fetchHistory]);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg =
        err instanceof Error && err.message.includes('popup-closed-by-user')
          ? 'Sign-in popup was closed before completion.'
          : 'Google sign-in could not be completed. Please allow popups and try again.';
      setAuthError(msg);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    try {
      await logOut();
    } finally {
      setAuthBusy(false);
    }
  };

  const openTranslation = useCallback(
    async (id: string) => {
      if (!currentUser) return;
      setActivePage('results');
      window.scrollTo({ top: 0, behavior: 'instant' });
      setLoadingRecord(true);
      try {
        const res = await authFetchWithRetry(`/api/history/${id}`, undefined, 1);
        if (res?.ok) {
          const rec = (await res.json()) as TranslationRecord;
          setSelectedRecord(rec);
          if (settings.enable_indexeddb_cache) {
            void cacheTranslationInIdb(rec);
          }
          return;
        }
        if (settings.enable_indexeddb_cache) {
          const cached = await getCachedTranslationFromIdb(id);
          if (cached) {
            setSelectedRecord(cached);
          }
        }
      } catch {
        if (settings.enable_indexeddb_cache) {
          const cached = await getCachedTranslationFromIdb(id);
          if (cached) {
            setSelectedRecord(cached);
          }
        }
      } finally {
        setLoadingRecord(false);
      }
    },
    [authFetchWithRetry, currentUser, settings.enable_indexeddb_cache],
  );

  const handleSaveSettings = useCallback(
    async (patch: Partial<UserSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      if (!currentUser) return;
      try {
        const res = await authFetchWithRetry('/api/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (res?.ok) {
          setSettings((await res.json()) as UserSettings);
          const capRes = await fetch('/api/system/capabilities');
          if (capRes.ok) {
            setCapabilities((await capRes.json()) as SystemCapabilities);
          }
        }
      } catch {
        // keep optimistic settings locally
      }
    },
    [authFetchWithRetry, currentUser],
  );

  const handleUpdateSegment = useCallback(
    async (translationId: string, segmentId: number, tamilText: string) => {
      if (!currentUser) return;
      try {
        const res = await authFetchWithRetry(`/api/history/${translationId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ segment_id: segmentId, tamil_text: tamilText }),
        });
        if (res?.ok) {
          const updated = (await res.json()) as TranslationRecord;
          setSelectedRecord(updated);
          if (settings.enable_indexeddb_cache) {
            void cacheTranslationInIdb(updated);
          }
          void fetchDashboard();
        }
      } catch {
        // ignore transient network failure
      }
    },
    [authFetchWithRetry, currentUser, settings.enable_indexeddb_cache, fetchDashboard],
  );

  const handleRetrySegment = useCallback(
    async (translationId: string, segmentId: number) => {
      if (!currentUser) return;
      try {
        const res = await authFetchWithRetry(
          `/api/history/${translationId}/segments/${segmentId}/retry`,
          { method: 'POST' },
          0,
        );
        if (res?.ok) {
          const updated = (await res.json()) as TranslationRecord;
          setSelectedRecord(updated);
          if (settings.enable_indexeddb_cache) {
            void cacheTranslationInIdb(updated);
          }
          void fetchDashboard();
        }
      } catch {
        // ignore transient network failure
      }
    },
    [authFetchWithRetry, currentUser, settings.enable_indexeddb_cache, fetchDashboard],
  );

  const handleRenameHistory = useCallback(
    async (id: string, title: string) => {
      if (!currentUser) return;
      try {
        const res = await authFetchWithRetry(`/api/history/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title }),
        });
        if (res?.ok) {
          if (selectedRecord?.id === id) {
            setSelectedRecord((await res.json()) as TranslationRecord);
          }
          await Promise.all([fetchHistory(), fetchDashboard()]);
        }
      } catch {
        // ignore transient network failure
      }
    },
    [authFetchWithRetry, currentUser, selectedRecord?.id, fetchHistory, fetchDashboard],
  );

  const handleDeleteHistory = useCallback(
    async (id: string) => {
      if (!currentUser) return;
      try {
        const res = await authFetchWithRetry(`/api/history/${id}`, { method: 'DELETE' });
        if (res?.ok) {
          if (selectedRecord?.id === id) {
            setSelectedRecord(null);
          }
          await Promise.all([fetchHistory(), fetchDashboard()]);
        }
      } catch {
        // ignore transient network failure
      }
    },
    [authFetchWithRetry, currentUser, selectedRecord?.id, fetchHistory, fetchDashboard],
  );

  const handleNavigate = useCallback(
    (page: PageId) => {
      setActivePage(page);
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (page === 'dashboard' && currentUser) void fetchDashboard();
      if (page === 'history' && currentUser) void fetchHistory();
    },
    [currentUser, fetchDashboard, fetchHistory],
  );

  const handleJobCompleted = useCallback(
    (id: string) => {
      void fetchDashboard();
      void fetchHistory();
      void openTranslation(id);
    },
    [fetchDashboard, fetchHistory, openTranslation],
  );

  const handleRefreshData = useCallback(() => {
    void fetchDashboard();
    void fetchHistory();
  }, [fetchDashboard, fetchHistory]);

  const handleStartLiveFromYoutube = useCallback(
    (videoTitle: string) => {
      setLivePreset({ sourceMode: 'tab', title: videoTitle });
      handleNavigate('live-translation');
    },
    [handleNavigate],
  );

  const handleResultsBack = useCallback(() => {
    handleNavigate('history');
  }, [handleNavigate]);

  const uiLanguage: UILanguage = settings.ui_language;
  const t = UI_COPY[uiLanguage];

  const pageLabelMap: Record<PageId, string> = {
    dashboard: t.nav.dashboard,
    'new-translation': t.nav.newTranslation,
    'live-translation': t.nav.liveTranslation,
    results: t.resultsPage.title,
    history: t.nav.history,
    settings: t.nav.settings,
    help: t.nav.help,
  };

  const requiresSignIn = activePage !== 'help' && authReady && !currentUser;

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        activePage={activePage}
        onNavigate={handleNavigate}
        uiLanguage={uiLanguage}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        activeJobsCount={dashboardStats?.active_jobs_count ?? 0}
      />

      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean Contextual SaaS Top Header */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-900 dark:text-slate-100 lg:hidden whitespace-nowrap">
                {t.brandTitle}
              </span>
              <span className="hidden lg:inline text-slate-400">{t.brandTitle}</span>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                {pageLabelMap[activePage]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                void handleSaveSettings({ ui_language: uiLanguage === 'en' ? 'ta' : 'en' })
              }
              aria-label="Switch interface language between English and Tamil"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {uiLanguage === 'en' ? 'தமிழ்' : 'EN'}
            </button>

            <button
              type="button"
              onClick={() =>
                void handleSaveSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
              }
              aria-label={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} mode`}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {settings.theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {currentUser ? (
              <div className="flex items-center gap-2">
                {activePage !== 'new-translation' && activePage !== 'dashboard' && (
                  <button
                    type="button"
                    onClick={() => handleNavigate('new-translation')}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors whitespace-nowrap"
                  >
                    <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t.actions.newTranslation}</span>
                  </button>
                )}
                <span className="hidden md:inline text-xs text-slate-500 dark:text-slate-400 max-w-[160px] truncate">
                  {currentUser.email || currentUser.displayName}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={authBusy}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{uiLanguage === 'ta' ? 'வெளியேறு' : 'Sign out'}</span>
                </button>
              </div>
            ) : (
              authReady && (
                <button
                  type="button"
                  onClick={() => void handleSignIn()}
                  disabled={authBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{uiLanguage === 'ta' ? 'Google உள்நுழைவு' : 'Sign in with Google'}</span>
                </button>
              )
            )}
          </div>
        </header>

        {/* Main Viewport Canvas */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          <PageErrorBoundary key={activePage} onRetry={() => handleNavigate(activePage)}>
            {!authReady ? (
              <div className="space-y-4">
                <div className="h-8 w-56 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
                <div className="h-40 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
              </div>
            ) : requiresSignIn ? (
              <section className="max-w-xl mx-auto mt-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-5">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
                  <ShieldCheck className="h-6 w-6" aria-hidden="true" />
                </div>
                <div className="space-y-2">
                  <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                    {uiLanguage === 'ta'
                      ? 'தமிழ் வாய்ஸ் AI கணக்கில் உள்நுழையவும்'
                      : 'Sign in to Tamil Voice AI'}
                  </h1>
                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {uiLanguage === 'ta'
                      ? 'உங்கள் YouTube மற்றும் ஆடியோ தமிழ் மொழிபெயர்ப்புகள், சரிபார்ப்பு அறிக்கைகள் மற்றும் அமைப்புகளை பாதுகாப்பாகச் சேமித்து அணுக Google கணக்கில் உள்நுழையவும்.'
                      : 'Sign in with your Google account to save, verify, edit, and export your complete Tamil transcripts securely across sessions.'}
                  </p>
                </div>
                {authError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                  >
                    {authError}
                  </p>
                )}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => void handleSignIn()}
                    disabled={authBusy}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 transition-colors disabled:opacity-60"
                  >
                    <LogIn className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {authBusy
                        ? uiLanguage === 'ta'
                          ? 'உள்நுழைகிறது...'
                          : 'Signing in...'
                        : uiLanguage === 'ta'
                          ? 'Google கணக்கில் உள்நுழைக'
                          : 'Continue with Google'}
                    </span>
                  </button>
                </div>
              </section>
            ) : (
              <Suspense
                fallback={
                  <div className="space-y-4">
                    <div className="h-8 w-56 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
                    <div className="h-40 rounded-xl bg-slate-200 dark:bg-slate-800 animate-pulse" />
                  </div>
                }
              >
                {activePage === 'dashboard' && (
                  <DashboardPage
                    stats={dashboardStats}
                    capabilities={capabilities}
                    loading={loadingDashboard}
                    uiLanguage={uiLanguage}
                    onNavigate={handleNavigate}
                    onOpenTranslation={openTranslation}
                  />
                )}

                {activePage === 'new-translation' && (
                  <NewTranslationPage
                    settings={settings}
                    capabilities={capabilities}
                    uiLanguage={uiLanguage}
                    onJobCompleted={handleJobCompleted}
                    onRefreshData={handleRefreshData}
                    onOpenTranslation={openTranslation}
                    onStartLiveFromYoutube={handleStartLiveFromYoutube}
                  />
                )}

                {activePage === 'live-translation' && (
                  <LiveTranslationPage
                    settings={settings}
                    uiLanguage={uiLanguage}
                    initialSourceMode={livePreset?.sourceMode}
                    initialTitle={livePreset?.title}
                    onSavedToHistory={handleJobCompleted}
                  />
                )}

                {activePage === 'results' && (
                  <ResultsPage
                    record={selectedRecord}
                    loading={loadingRecord}
                    uiLanguage={uiLanguage}
                    onBack={handleResultsBack}
                    onUpdateSegment={handleUpdateSegment}
                    onRetrySegment={handleRetrySegment}
                  />
                )}

                {activePage === 'history' && (
                  <HistoryPage
                    items={historyItems}
                    loading={loadingHistory}
                    uiLanguage={uiLanguage}
                    onOpen={openTranslation}
                    onRename={handleRenameHistory}
                    onDelete={handleDeleteHistory}
                  />
                )}

                {activePage === 'settings' && (
                  <SettingsPage
                    settings={settings}
                    capabilities={capabilities}
                    uiLanguage={uiLanguage}
                    onSaveSettings={handleSaveSettings}
                  />
                )}

                {activePage === 'help' && (
                  <HelpPage capabilities={capabilities} uiLanguage={uiLanguage} />
                )}
              </Suspense>
            )}
          </PageErrorBoundary>
        </main>
      </div>
    </div>
  );
}
