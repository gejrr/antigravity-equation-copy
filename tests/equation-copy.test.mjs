import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_PREFERENCES, PreferencesStore, sanitizePreferences } from '../sidecars/panel/lib/preferences.mjs';
import { isValidTarget } from '../sidecars/panel/lib/cdp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

test('sanitizePreferences validates modes and preserves fallback defaults', () => {
  assert.deepEqual(sanitizePreferences(null), DEFAULT_PREFERENCES);
  assert.deepEqual(sanitizePreferences({ mode: 'latex', hoverButton: false }), {
    enabled: true,
    mode: 'latex',
    plainFallback: 'wrapped',
    hoverButton: false,
  });
  assert.deepEqual(sanitizePreferences({ mode: 'invalid', plainFallback: 'bogus', enabled: 'yes' }), DEFAULT_PREFERENCES);
});

test('PreferencesStore persists patches atomically', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-eq-copy-'));
  try {
    const store = new PreferencesStore(join(dir, 'preferences.json'));
    assert.deepEqual(await store.get(), DEFAULT_PREFERENCES);
    const saved = await store.set({ mode: 'wrapped', plainFallback: 'latex' });
    assert.equal(saved.mode, 'wrapped');
    assert.equal(saved.plainFallback, 'latex');
    assert.deepEqual(await store.get(), saved);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isValidTarget accepts only matching loopback page targets', () => {
  assert.equal(
    isValidTarget(
      {
        type: 'page',
        url: 'https://127.0.0.1:2716/c/123',
        webSocketDebuggerUrl: 'ws://127.0.0.1:2714/devtools/page/ABC',
      },
      2714,
    ),
    true,
  );
  assert.equal(
    isValidTarget(
      {
        type: 'page',
        url: 'https://evil.example/c/123',
        webSocketDebuggerUrl: 'ws://127.0.0.1:2714/devtools/page/ABC',
      },
      2714,
    ),
    false,
  );
  assert.equal(
    isValidTarget(
      {
        type: 'iframe',
        url: 'https://127.0.0.1:2716/',
        webSocketDebuggerUrl: 'ws://127.0.0.1:2714/devtools/page/ABC',
      },
      2714,
    ),
    false,
  );
});

test('payload avoids innerHTML assignment for Trusted Types compatibility', () => {
  const payload = readFileSync(join(ROOT, 'sidecars', 'panel', 'payload', 'equation-copy.js'), 'utf8');
  assert.equal(/\.innerHTML\s*=/.test(payload), false);
  assert.match(payload, /window\.__agEqCopyDispose\s*=/);
  assert.match(payload, /window\.__agEqCopyUpdatePrefs\s*=/);
  assert.match(payload, /&#x\$\{cp\.toString\(16\)\.toUpperCase\(\)\};/);
});
