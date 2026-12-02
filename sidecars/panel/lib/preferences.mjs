import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const MODES = new Set(['mathml', 'latex', 'wrapped']);
export const PLAIN_FALLBACKS = new Set(['wrapped', 'latex']);

export const DEFAULT_PREFERENCES = Object.freeze({
  enabled: true,
  mode: 'mathml',
  plainFallback: 'wrapped',
  hoverButton: true,
});

export function defaultDataDir({ home = homedir(), env = process.env } = {}) {
  return (
    env.ANTIGRAVITY_EXECUTABLE_DATA_DIR ||
    join(home, '.gemini', 'antigravity', 'sidecar_data', 'antigravity-equation-copy', 'panel', 'data')
  );
}

export function sanitizePreferences(input, base = DEFAULT_PREFERENCES) {
  const current = { ...DEFAULT_PREFERENCES, ...(base && typeof base === 'object' ? base : {}) };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return current;
  if (typeof input.enabled === 'boolean') current.enabled = input.enabled;
  if (typeof input.mode === 'string' && MODES.has(input.mode)) current.mode = input.mode;
  if (typeof input.plainFallback === 'string' && PLAIN_FALLBACKS.has(input.plainFallback)) {
    current.plainFallback = input.plainFallback;
  }
  if (typeof input.hoverButton === 'boolean') current.hoverButton = input.hoverButton;
  return current;
}

export class PreferencesStore {
  constructor(file = join(defaultDataDir(), 'preferences.json')) {
    this.file = file;
    this._queue = Promise.resolve();
  }

  async get() {
    try {
      const raw = await readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
      return sanitizePreferences(parsed, DEFAULT_PREFERENCES);
    } catch {
      return { ...DEFAULT_PREFERENCES };
    }
  }

  async set(patch) {
    const task = this._queue.then(async () => {
      const current = await this.get();
      const next = sanitizePreferences(patch, current);
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
        await rename(tmp, this.file);
      } finally {
        await rm(tmp, { force: true }).catch(() => {});
      }
      return next;
    });
    this._queue = task.catch(() => {});
    return task;
  }
}
