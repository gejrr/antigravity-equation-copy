import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EquationCopyInjector } from './lib/cdp.mjs';
import { defaultDataDir, PreferencesStore } from './lib/preferences.mjs';
import { loadSidecarSdk } from './sdk.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(HERE, '..', '..');
try {
  process.chdir(defaultDataDir());
} catch {}

let pluginMeta = { name: 'antigravity-equation-copy', version: '1.0.0' };
try {
  pluginMeta = JSON.parse(readFileSync(join(PLUGIN_ROOT, 'plugin.json'), 'utf8').replace(/^\uFEFF/, ''));
} catch {}

function readHostThemeMode() {
  try {
    const cfgPath = join(homedir(), '.gemini', 'config', 'config.json');
    const parsed = JSON.parse(readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
    const raw = parsed?.userSettings?.themeMode;
    if (raw === 'THEME_MODE_DARK' || raw === 'dark') return 'dark';
    if (raw === 'THEME_MODE_LIGHT' || raw === 'light') return 'light';
    return 'system';
  } catch {
    return 'dark';
  }
}

const prefsStore = new PreferencesStore();
const getPayloadSource = () => readFileSync(join(HERE, 'payload', 'equation-copy.js'), 'utf8');

const injector = new EquationCopyInjector({
  getPayloadSource,
  getPreferences: () => prefsStore.get(),
  interval: 3000,
});

async function getStateSnapshot() {
  const preferences = await prefsStore.get();
  return {
    plugin: {
      name: pluginMeta.name || 'antigravity-equation-copy',
      displayName: pluginMeta.display_name || 'Equation Copy',
      version: pluginMeta.version || '1.0.0',
    },
    theme: readHostThemeMode(),
    preferences,
    health: injector.health,
  };
}

async function updatePreferences(patch) {
  const saved = await prefsStore.set(patch);
  if (saved.enabled === false) {
    await injector.tick();
  } else if (injector.sessions.size > 0) {
    await injector.pushPreferences(saved);
    await injector.tick();
  } else {
    await injector.tick();
  }
  return getStateSnapshot();
}

function renderIndexHtml() {
  const raw = readFileSync(join(HERE, 'index.html'), 'utf8');
  const css = readFileSync(join(HERE, 'styles.css'), 'utf8');
  const appJs = readFileSync(join(HERE, 'app.js'), 'utf8');
  const assetVer = createHash('sha256').update(raw).update(css).update(appJs).digest('hex').slice(0, 12);
  const theme = readHostThemeMode();
  return raw
    .replace('__PLUGIN_VERSION__', `v${pluginMeta.version || '1.0.0'}`)
    .replace('data-theme="dark"', `data-theme="${theme}"`)
    .replace('href="/styles.css"', `href="/styles.css?v=${assetVer}"`)
    .replace('src="/app.js"', `src="/app.js?v=${assetVer}"`);
}

if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
  const { SidecarApp, Response } = await loadSidecarSdk();
  const app = new SidecarApp();

  app.api(
    '/',
    () => new Response(renderIndexHtml(), { contentType: 'text/html', headers: { 'Cache-Control': 'no-store' } }),
    'GET',
  );
  app.api(
    '/styles.css',
    () =>
      new Response(readFileSync(join(HERE, 'styles.css'), 'utf8'), {
        contentType: 'text/css',
        headers: { 'Cache-Control': 'no-store' },
      }),
    'GET',
  );
  app.page('/app.js', () =>
    new Response(readFileSync(join(HERE, 'app.js'), 'utf8'), {
      contentType: 'application/javascript',
      headers: { 'Cache-Control': 'no-store' },
    }),
  );

  app.api('/api/state', async () => getStateSnapshot(), 'GET');
  app.api('/api/preferences', async () => prefsStore.get(), 'GET');
  app.api(
    '/api/preferences',
    async data => {
      try {
        return await updatePreferences(data);
      } catch (err) {
        return new Response(JSON.stringify({ error: err?.message || 'Failed to save preferences' }), {
          status: 400,
          contentType: 'application/json',
        });
      }
    },
    'POST',
  );
  app.api(
    '/api/reinject',
    async () => {
      await injector.tick({ forceReinject: true });
      return getStateSnapshot();
    },
    'POST',
  );

  app.run();
  injector.start();

  const shutdown = async () => {
    const timer = setTimeout(() => process.exit(0), 2000);
    timer.unref?.();
    await injector.stop();
    process.exit(0);
  };
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, () => void shutdown());
  }
} else {
  const port = Number(process.env.AG_EQ_COPY_PORT || 17895);
  const server = createServer(async (req, res) => {
    const host = req.headers.host || `127.0.0.1:${port}`;
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
      res.writeHead(403);
      res.end();
      return;
    }
    const url = new URL(req.url || '/', `http://${host}`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderIndexHtml());
      return;
    }
    if (req.method === 'GET' && url.pathname === '/styles.css') {
      res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      res.end(readFileSync(join(HERE, 'styles.css'), 'utf8'));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(readFileSync(join(HERE, 'app.js'), 'utf8'));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end('// Standalone mode: fetch fallback active.');
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(await getStateSnapshot()));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/preferences') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(await prefsStore.get()));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/preferences') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 4096) {
          res.writeHead(413);
          res.end();
          return;
        }
      }
      try {
        const snapshot = await updatePreferences(JSON.parse(body || '{}'));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(snapshot));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err?.message || 'Invalid JSON' }));
      }
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/reinject') {
      await injector.tick({ forceReinject: true });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(await getStateSnapshot()));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.listen(port, '127.0.0.1', () => {
    console.log(`Equation Copy settings UI: http://127.0.0.1:${port}`);
  });
  injector.start();
}
