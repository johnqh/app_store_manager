import type { HostDeviceOptions, Project } from './types';

/** Thrown when the backend API can't be reached at all (not running / wrong port). */
export class BackendUnreachableError extends Error {
  constructor() {
    super(
      "Can't reach the backend API. Run `bun run start` (serves the UI + API together on :4317). " +
        'If you started the UI with `bun run dev`, also run `bun run server` in another terminal.',
    );
    this.name = 'BackendUnreachableError';
  }
}

async function req(path: string, opts?: RequestInit) {
  let r: Response;
  try {
    r = await fetch(path, opts);
  } catch {
    // fetch() rejects (TypeError) only on network-level failure — here that
    // means the Bun API server isn't listening. Turn it into a clear message.
    throw new BackendUnreachableError();
  }
  if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.error || r.statusText);
  return r.json();
}
const postJson = (path: string, body: unknown) =>
  req(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export interface RecentEntry { dir: string; exists: boolean }
export interface PickResult { path: string | null; hasAppStore?: boolean }

export const api = {
  recent: (): Promise<{ recent: RecentEntry[]; home: string }> => req('/api/recent'),
  // Open the native folder picker. `dir` seeds the dialog's start location.
  pick: (dir?: string): Promise<PickResult> =>
    req('/api/pick' + (dir ? '?dir=' + encodeURIComponent(dir) : '')),
  project: (dir: string): Promise<Project> => req('/api/project?dir=' + encodeURIComponent(dir)),
  deviceOptions: (): Promise<HostDeviceOptions> => req('/api/devices/options'),
  saveFile: (dir: string, relpath: string, content: unknown) =>
    postJson('/api/file', { dir, relpath, content }),
  invalidateTranslations: (
    dir: string,
    sourceLang: string,
    removals: Record<string, string[]>,
  ): Promise<{ removed: number; langs: string[] }> =>
    postJson('/api/text/invalidate', { dir, sourceLang, removals }),
  saveSettings: (dir: string, settings: Project['settings']) =>
    postJson('/api/settings', { dir, settings }),
  syncLanguages: (dir: string, dryRun = false) =>
    postJson('/api/languages/sync', { dir, dryRun }),
  run: (dir: string, script: string, args: string[]): Promise<{ runId: string; label: string }> =>
    postJson('/api/run', { dir, script, args }),
  stopRun: (id: string) => fetch(`/api/run/${id}/stop`, { method: 'POST' }),
  // `v` is a cache-buster (the app's reloadKey): it changes the URL after a
  // (re)compose/capture so the browser refetches instead of serving the stale
  // cached image at the otherwise-identical path. Ignored by the server.
  screenshotUrl: (dir: string, kind: string, device: string, lang: string, file: string, v?: number) =>
    `/api/screenshot?dir=${encodeURIComponent(dir)}&kind=${kind}&device=${encodeURIComponent(device)}&lang=${encodeURIComponent(lang)}&file=${encodeURIComponent(file)}${v != null ? `&v=${v}` : ''}`,
  // Upload a manually-captured raw screenshot (drag-and-drop) for one seq.
  uploadRaw: (dir: string, device: string, lang: string, seq: number, file: File): Promise<{ ok: boolean; file: string }> => {
    const fd = new FormData();
    fd.append('dir', dir);
    fd.append('device', device);
    fd.append('lang', lang);
    fd.append('seq', String(seq));
    fd.append('file', file);
    return req('/api/screenshots/upload', { method: 'POST', body: fd });
  },
  // Copy raw screenshots from another language (default English) into `toLang`.
  copyRaw: (dir: string, device: string, toLang: string, fromLang = 'en'): Promise<{ ok: boolean; copied: number }> =>
    postJson('/api/screenshots/copy-raw', { dir, device, toLang, fromLang }),
  // Delete one screenshot file (raw or composed) from disk.
  deleteScreenshot: (dir: string, kind: 'raw' | 'store', device: string, lang: string, file: string): Promise<{ ok: boolean }> =>
    postJson('/api/screenshots/delete', { dir, kind, device, lang, file }),
};
