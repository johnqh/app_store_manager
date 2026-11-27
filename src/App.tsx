import * as React from 'react';
import { MasterDetailLayout, MasterListItem } from '@sudobility/components';
import { Squares2X2Icon, DevicePhoneMobileIcon, PhotoIcon, DocumentTextIcon, LanguageIcon, CommandLineIcon } from '@heroicons/react/24/outline';
import { api, type RecentEntry } from './api';
import { cn, recomputePlatforms, withStandardDevices } from './lib';
import type { Project, RunState } from './types';
import { Button, ToastProvider, useToast } from './ui';
import { Overview } from './tabs/Overview';
import { Devices } from './tabs/Devices';
import { StoreText } from './tabs/StoreText';
import { Screenshots } from './tabs/Screenshots';
import { Languages } from './tabs/Languages';
import { Run } from './tabs/Run';

/* ── shared app context ─────────────────────────────────────────── */
interface AppCtxValue {
  project: Project;
  reload: () => Promise<void>;
  patch: (updater: (p: Project) => void) => void;
  lang: string;
  setLang: (l: string) => void;
  storeTab: 'apple' | 'google' | 'microsoft';
  setStoreTab: (s: 'apple' | 'google' | 'microsoft') => void;
  runScript: (script: string, args: string[], onStart?: (runId: string) => void) => Promise<number>;
  // Bumped on every project (re)load, so screenshot <img> URLs change and the
  // browser refetches freshly-composed/captured images instead of serving the
  // byte-identical (stale) cached copy. See api.screenshotUrl's `v` param.
  reloadKey: number;
}
const AppCtx = React.createContext<AppCtxValue | null>(null);
export const useApp = () => {
  const v = React.useContext(AppCtx);
  if (!v) throw new Error('AppCtx missing');
  return v;
};

type IconType = React.ComponentType<{ className?: string }>;
const TABS: { id: string; label: string; icon: IconType }[] = [
  { id: 'overview', label: 'Overview', icon: Squares2X2Icon },
  { id: 'devices', label: 'Devices', icon: DevicePhoneMobileIcon },
  { id: 'languages', label: 'Languages', icon: LanguageIcon },
  { id: 'screenshots', label: 'Screenshots', icon: PhotoIcon },
  { id: 'text', label: 'Store Text', icon: DocumentTextIcon },
  { id: 'run', label: 'Run Scripts', icon: CommandLineIcon },
];

export default function App() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  );
}

function Root() {
  const toast = useToast();
  const [project, setProject] = React.useState<Project | null>(null);
  const [tab, setTab] = React.useState('overview');
  // Mobile master-detail state: show the nav list or the selected tab's content.
  const [mobileView, setMobileView] = React.useState<'navigation' | 'content'>('navigation');
  const [lang, setLang] = React.useState('en');
  const [storeTab, setStoreTab] = React.useState<'apple' | 'google' | 'microsoft'>('apple');
  const [picking, setPicking] = React.useState(false);
  const [runs, setRuns] = React.useState<RunState[]>([]);
  // Cache-buster for screenshot image URLs; bumped whenever a project loads or
  // reloads so recomposed/recaptured images refetch instead of showing stale.
  const [reloadKey, setReloadKey] = React.useState(0);

  // Persist the standard devices (e.g. iPhone always has iphone_6_9 + iphone_duo)
  // into screens.json the moment a project loads, so there is never an
  // unsaved-but-shown state where the Devices tab scaffolds a device the
  // Screenshots/Overview/Run tabs can't see. Idempotent: once written, later
  // loads find nothing missing and don't touch the file. A write failure still
  // returns the scaffolded project so the tabs stay consistent in-session.
  const ensureStandardDevices = React.useCallback(async (p: Project): Promise<Project> => {
    const { screens, changed } = withStandardDevices(p.config.screens);
    if (!changed) return p;
    try {
      await api.saveFile(p.dir, 'screens.json', screens);
    } catch {
      /* keep going — show the scaffold even if it couldn't be persisted */
    }
    const next = structuredClone(p);
    next.config.screens = screens;
    next.platforms = recomputePlatforms(next);
    return next;
  }, []);

  const openProject = React.useCallback(
    async (dir: string): Promise<boolean> => {
      try {
        const p = await ensureStandardDevices(await api.project(dir));
        setProject(p);
        setReloadKey(k => k + 1);
        setLang(p.storeLanguages.includes('en') ? 'en' : p.storeLanguages[0] || 'en');
        setTab('overview');
        setPicking(false); // close the picker modal once a project loads
        return true;
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Failed to open project');
        return false;
      }
    },
    [toast, ensureStandardDevices],
  );

  const reload = React.useCallback(async () => {
    if (!project) return;
    setProject(await ensureStandardDevices(await api.project(project.dir)));
    setReloadKey(k => k + 1);
  }, [project, ensureStandardDevices]);

  const patch = React.useCallback((updater: (p: Project) => void) => {
    setProject(prev => {
      if (!prev) return prev;
      const next = structuredClone(prev);
      updater(next);
      return next;
    });
  }, []);

  React.useEffect(() => {
    api
      .recent()
      .then(r => {
        if (r.recent[0]?.exists) openProject(r.recent[0].dir);
        else setPicking(true);
      })
      .catch(() => setPicking(true));
  }, [openProject]);

  /* run management (kept here so output survives tab switches) */
  const startRun = React.useCallback(
    (script: string, args: string[], onStart?: (runId: string) => void): Promise<number> =>
      new Promise(async resolve => {
        if (!project) return resolve(-1);
        let runId: string;
        let label: string;
        try {
          ({ runId, label } = await api.run(project.dir, script, args));
        } catch (e: any) {
          // Never leave the caller awaiting forever — surface the failure and resolve.
          setRuns(rs => [{ id: `${script}-${Date.now()}`, script, label: `${script} ${args.join(' ')}`, output: `Failed to start ${script}: ${e?.message || e}\n`, status: 'error', code: -1 }, ...rs]);
          return resolve(-1);
        }
        // Hand the run id to the caller so it can offer a cancel affordance.
        onStart?.(runId);
        setRuns(rs => [{ id: runId, script, label, output: `$ app_store/scripts/${script}.sh ${args.join(' ')}\n`, status: 'running', code: null }, ...rs]);
        const es = new EventSource(`/api/run/${runId}/stream`);
        es.onmessage = e => {
          // The exit marker can arrive anywhere in an event's data: on its own
          // (framed with surrounding newlines, so a leading "\n") or bundled at
          // the end of the replayed buffer for a run that finished before we
          // connected. Match it anywhere, and strip it from the shown output.
          const m = e.data.match(/__EXIT__ (-?\d+)/);
          if (m) {
            const code = Number(m[1]);
            es.close();
            const shown = e.data.replace(/\n*__EXIT__ -?\d+\n*/, '');
            setRuns(rs => rs.map(r => (r.id === runId ? { ...r, status: code === 0 ? 'done' : 'error', code, output: r.output + (shown ? shown + '\n' : '') + `[exit ${code}]\n` } : r)));
            resolve(code);
            return;
          }
          setRuns(rs => rs.map(r => (r.id === runId ? { ...r, output: r.output + e.data + '\n' } : r)));
        };
        es.onerror = () => {
          es.close();
          setRuns(rs => rs.map(r => (r.id === runId && r.status === 'running' ? { ...r, status: 'error' } : r)));
          resolve(-1);
        };
      }),
    [project],
  );
  const runSequence = React.useCallback(
    async (steps: [string, string[]][]) => {
      for (const [script, args] of steps) {
        const code = await startRun(script, args);
        if (code !== 0) break;
      }
    },
    [startRun],
  );

  if (!project) {
    return (
      <div className="min-h-full bg-background text-foreground">
        <Topbar onChange={() => setPicking(true)} />
        <div className="text-center text-muted-foreground py-24 px-5">
          <h1 className="text-xl font-semibold text-foreground mb-2">Select a project</h1>
          <p className="mb-5">Pick a project that contains an app_store/ folder.</p>
          <Button variant="primary" onClick={() => setPicking(true)}>Select Project…</Button>
        </div>
        {picking && <ProjectModal onPick={openProject} onClose={() => setPicking(false)} />}
      </div>
    );
  }

  const ctx: AppCtxValue = { project, reload, patch, lang, setLang, storeTab, setStoreTab, runScript: startRun, reloadKey };
  const goto = (id: string) => {
    setTab(id);
    setMobileView('content');
  };

  return (
    <AppCtx.Provider value={ctx}>
      {/* Fixed-height shell: the window never scrolls. MasterDetailLayout fills
          the space under the top bar and gives the master and detail panels
          their own independent scroll (it is flex-1/min-h-0 internally, so it
          needs a bounded-height parent — hence h-full + overflow-hidden here). */}
      <div className="h-full bg-background text-foreground flex flex-col overflow-hidden">
        <Topbar projectDir={project.dir} onChange={() => setPicking(true)} />
        <MasterDetailLayout
          masterTitle="App Store Manager"
          masterWidth={208}
          detailMaxWidth={1100}
          contentKey={tab}
          mobileView={mobileView}
          onBackToNavigation={() => setMobileView('navigation')}
          masterContent={
            <nav className="flex flex-col gap-0.5 p-2">
              {TABS.map(t => (
                <MasterListItem key={t.id} isSelected={tab === t.id} onClick={() => goto(t.id)} icon={t.icon} label={t.label} />
              ))}
            </nav>
          }
          detailContent={
            <div className="p-4 sm:p-6">
              {tab === 'overview' && <Overview goto={goto} />}
              {tab === 'devices' && <Devices />}
              {tab === 'screenshots' && <Screenshots />}
              {tab === 'text' && <StoreText />}
              {tab === 'languages' && <Languages />}
              {tab === 'run' && <Run runs={runs} startRun={startRun} runSequence={runSequence} clear={() => setRuns([])} />}
            </div>
          }
        />
      </div>
      {picking && <ProjectModal onPick={openProject} onClose={() => setPicking(false)} />}
    </AppCtx.Provider>
  );
}

function Topbar({ projectDir, onChange }: { projectDir?: string; onChange: () => void }) {
  return (
    <header className="flex items-center gap-3.5 px-5 py-2.5 border-b border-border bg-card shrink-0 z-20">
      <span className="font-bold tracking-wide">📦 App Store Manager</span>
      {projectDir && <span className="text-xs text-muted-foreground font-mono">{projectDir}</span>}
      <span className="flex-1" />
      {projectDir && <Button variant="ghost" size="sm" onClick={onChange}>Change project</Button>}
    </header>
  );
}

/* ── project picker modal ───────────────────────────────────────── */
function ProjectModal({ onPick, onClose }: { onPick: (dir: string) => void; onClose: () => void }) {
  const [recent, setRecent] = React.useState<RecentEntry[]>([]);
  const [picking, setPicking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Load recents; a failure here means the backend isn't reachable — say so
  // instead of showing an empty list that looks like "no recent projects".
  React.useEffect(() => {
    api
      .recent()
      .then(r => setRecent(r.recent))
      .catch(e => setError(e instanceof Error ? e.message : 'Could not load recent projects'));
  }, []);

  const browse = React.useCallback(async () => {
    setError(null);
    setPicking(true);
    try {
      // Seed the dialog near the most recent project, if any.
      const res = await api.pick(recent[0]?.dir);
      if (!res.path) return; // user cancelled
      if (!res.hasAppStore) {
        setError(`${res.path} has no app_store/ folder.`);
        return;
      }
      onPick(res.path);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the file picker');
    } finally {
      setPicking(false);
    }
  }, [onPick, recent]);

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="bg-card text-card-foreground border border-border rounded-xl w-[640px] max-w-[92vw] max-h-[82vh] flex flex-col">
        <div className="px-5 py-4 border-b border-border font-semibold">Select Project</div>
        <div className="px-5 py-3.5 overflow-auto">
          {recent.length > 0 && (
            <>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Recent</div>
              {recent.map(r => (
                <div
                  key={r.dir}
                  className={cn(
                    'flex items-center px-2.5 py-2 rounded-md',
                    r.exists ? 'hover:bg-muted cursor-pointer' : 'cursor-not-allowed',
                  )}
                  onClick={() => r.exists && onPick(r.dir)}
                >
                  <span className={cn('font-mono text-sm', !r.exists && 'text-muted-foreground')}>{(r.exists ? '📦 ' : '⚠️ ') + r.dir}</span>
                </div>
              ))}
            </>
          )}
          {recent.length === 0 && !error && (
            <div className="text-sm text-muted-foreground py-1">No recent projects yet — use Browse… to pick one.</div>
          )}
          {error && (
            <div className="mt-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}
        </div>
        <div className="px-5 py-3.5 border-t border-border flex gap-2.5 justify-end">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={picking} onClick={browse}>
            {picking ? 'Choosing…' : 'Browse…'}
          </Button>
        </div>
      </div>
    </div>
  );
}

