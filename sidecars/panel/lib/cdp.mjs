import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function resolveAntigravityProfile({ platform = process.platform, home = homedir(), env = process.env } = {}) {
  if (env.AG_EQ_COPY_PROFILE) return env.AG_EQ_COPY_PROFILE;
  if (platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Antigravity');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Antigravity');
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Antigravity');
}

export function isValidTarget(target, port) {
  try {
    if (!target || target.type !== 'page') return false;
    const page = new URL(target.url);
    const ws = new URL(target.webSocketDebuggerUrl);
    if (!['http:', 'https:'].includes(page.protocol)) return false;
    if (!LOOPBACK.has(page.hostname)) return false;
    if (ws.protocol !== 'ws:' || !LOOPBACK.has(ws.hostname)) return false;
    if (Number(ws.port) !== port) return false;
    return true;
  } catch {
    return false;
  }
}

function httpGetJson(port, path) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path, method: 'GET' }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        body += chunk;
        if (body.length > 1048576) req.destroy(new Error('CDP discovery response too large'));
      });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          reject(new Error(`CDP discovery HTTP ${res.statusCode}`));
          return;
        }
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(2000, () => req.destroy(new Error('CDP discovery timeout')));
    req.end();
  });
}

export async function discoverDebugTargets(profile = resolveAntigravityProfile()) {
  const portFile = join(profile, 'DevToolsActivePort');
  const raw = await readFile(portFile, 'utf8');
  const port = Number(raw.split(/\r?\n/)[0]?.trim());
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid DevToolsActivePort');
  }
  const targets = await httpGetJson(port, '/json/list');
  if (!Array.isArray(targets)) throw new Error('Invalid /json/list payload');
  return { port, targets: targets.filter(t => isValidTarget(t, port)) };
}

export class CdpClient {
  constructor(url, { WebSocketImpl = globalThis.WebSocket, timeout = 5000, onClose = () => {}, onEvent = () => {} } = {}) {
    this.url = url;
    this.WebSocketImpl = WebSocketImpl;
    this.timeout = timeout;
    this.onClose = onClose;
    this.onEvent = onEvent;
    this.pending = new Map();
    this.nextId = 0;
    this.closed = false;
    this.scriptId = null;
    this.origin = null;
    this.mounted = false;
  }

  async open() {
    if (!this.WebSocketImpl) throw new Error('Node WebSocket unavailable');
    this.ws = new this.WebSocketImpl(this.url);
    this.ws.addEventListener('message', event => {
      try {
        if (typeof event.data !== 'string' || event.data.length > 2097152) return;
        const msg = JSON.parse(event.data);
        if (msg.id) {
          const item = this.pending.get(msg.id);
          if (!item) return;
          this.pending.delete(msg.id);
          clearTimeout(item.timer);
          if (msg.error) item.reject(new Error(msg.error.message || `CDP error ${msg.error.code}`));
          else item.resolve(msg.result || {});
        } else if (msg.method) {
          this.onEvent(msg);
        }
      } catch {}
    });
    this.ws.addEventListener('close', () => this.disconnect());
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.close();
        reject(new Error('CDP connect timeout'));
      }, this.timeout);
      this.ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      this.ws.addEventListener('error', () => {
        clearTimeout(timer);
        this.close();
        reject(new Error('CDP connect failed'));
      }, { once: true });
    });
    return this;
  }

  command(method, params = {}) {
    if (this.closed || this.ws?.readyState !== 1) return Promise.reject(new Error('CDP closed'));
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, this.timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  disconnect() {
    if (this.closed) return;
    this.closed = true;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('CDP disconnected'));
    }
    this.pending.clear();
    this.onClose();
  }

  close() {
    this.disconnect();
    try {
      this.ws?.close();
    } catch {}
  }
}

export class EquationCopyInjector {
  constructor({
    profile = resolveAntigravityProfile(),
    getPayloadSource,
    getPreferences,
    interval = 3000,
  }) {
    this.profile = profile;
    this.getPayloadSource = getPayloadSource;
    this.getPreferences = getPreferences;
    this.interval = interval;
    this.sessions = new Map();
    this.busy = false;
    this.stopping = false;
    this.timer = null;
    this.health = {
      state: 'waiting',
      port: null,
      windows: 0,
      message: 'Waiting for Antigravity debug port',
      checkedAt: new Date().toISOString(),
    };
  }

  buildScript(payloadSource, prefs, origin) {
    const version = createHash('sha256').update(payloadSource).digest('hex').slice(0, 16);
    return (
      `if (location.origin === ${JSON.stringify(origin)}) {` +
      `window.__agEqCopyBoot = { version: ${JSON.stringify(version)}, prefs: ${JSON.stringify(prefs)} };\n` +
      payloadSource +
      `\n}`
    );
  }

  async attach(target, payloadSource, prefs) {
    const client = new CdpClient(target.webSocketDebuggerUrl);
    client.origin = new URL(target.url).origin;
    try {
      await client.open();
      await client.command('Page.enable');
      await client.command('Runtime.enable');
      // Verify host is genuinely an Antigravity renderer window, not a random localhost dev preview.
      const probe = await client.command('Runtime.evaluate', {
        returnByValue: true,
        expression: 'Boolean(document.querySelector(".monaco-workbench, [data-testid=\\"send-button\\"], #root"))',
      });
      if (!probe?.result?.value) {
        client.close();
        return null;
      }
      const script = this.buildScript(payloadSource, prefs, client.origin);
      const added = await client.command('Page.addScriptToEvaluateOnNewDocument', { source: script });
      client.scriptId = added?.identifier || null;
      const evalRes = await client.command('Runtime.evaluate', { expression: script, returnByValue: true });
      if (evalRes?.exceptionDetails) {
        throw new Error('Payload initialization threw an exception');
      }
      client.mounted = true;
      return client;
    } catch (err) {
      if (client.scriptId) {
        try {
          await client.command('Page.removeScriptToEvaluateOnNewDocument', { identifier: client.scriptId });
        } catch {}
      }
      client.close();
      throw err;
    }
  }

  async detach(client) {
    if (!client) return;
    if (client.scriptId && !client.closed) {
      try {
        await client.command('Page.removeScriptToEvaluateOnNewDocument', { identifier: client.scriptId });
      } catch {}
    }
    if (!client.closed) {
      try {
        await client.command('Runtime.evaluate', {
          expression: 'try { window.__agEqCopyDispose?.(); } catch {}',
        });
      } catch {}
    }
    client.close();
  }

  async pushPreferences(prefs) {
    const expr = `if (typeof window.__agEqCopyUpdatePrefs === 'function') { window.__agEqCopyUpdatePrefs(${JSON.stringify(prefs)}); }`;
    for (const client of this.sessions.values()) {
      if (client.closed) continue;
      try {
        await client.command('Runtime.evaluate', { expression: expr });
      } catch {}
    }
  }

  async tick({ forceReinject = false } = {}) {
    if (this.busy || this.stopping) return this.health;
    this.busy = true;
    try {
      const [prefs, payloadSource] = await Promise.all([
        this.getPreferences(),
        Promise.resolve(this.getPayloadSource()),
      ]);
      const version = createHash('sha256').update(payloadSource).digest('hex').slice(0, 16);

      if (prefs.enabled === false) {
        for (const [url, client] of this.sessions) {
          await this.detach(client);
          this.sessions.delete(url);
        }
        this.health = {
          state: 'disabled',
          port: this.health.port,
          windows: 0,
          message: 'Disabled in Equation Copy settings',
          checkedAt: new Date().toISOString(),
        };
        return this.health;
      }

      let discovered;
      try {
        discovered = await discoverDebugTargets(this.profile);
      } catch (err) {
        for (const [url, client] of this.sessions) {
          await this.detach(client);
          this.sessions.delete(url);
        }
        this.health = {
          state: 'no-debug-port',
          port: null,
          windows: 0,
          message: `DevToolsActivePort unavailable (${err.message}). Ensure Antigravity starts with --remote-debugging-port=0 --remote-debugging-address=127.0.0.1.`,
          checkedAt: new Date().toISOString(),
        };
        return this.health;
      }

      const activeUrls = new Set(discovered.targets.map(t => t.webSocketDebuggerUrl));
      for (const [url, client] of this.sessions) {
        if (!activeUrls.has(url) || client.closed || forceReinject) {
          await this.detach(client);
          this.sessions.delete(url);
        }
      }

      for (const target of discovered.targets) {
        if (!this.sessions.has(target.webSocketDebuggerUrl)) {
          try {
            const client = await this.attach(target, payloadSource, prefs);
            if (client) this.sessions.set(target.webSocketDebuggerUrl, client);
          } catch (err) {
            this.health = {
              state: 'error',
              port: discovered.port,
              windows: this.sessions.size,
              message: `Attach failed: ${err.message}`,
              checkedAt: new Date().toISOString(),
            };
          }
        }
      }

      for (const [url, client] of this.sessions) {
        if (client.closed) {
          this.sessions.delete(url);
          continue;
        }
        try {
          const check = await client.command('Runtime.evaluate', {
            returnByValue: true,
            expression: '({ version: window.__agEqCopyVersion || null, installed: Boolean(window.__agEqCopyInstalled) })',
          });
          const val = check?.result?.value;
          if (!val?.installed || val.version !== version) {
            const script = this.buildScript(payloadSource, prefs, client.origin);
            await client.command('Runtime.evaluate', { expression: script });
          } else {
            await client.command('Runtime.evaluate', {
              expression: `window.__agEqCopyUpdatePrefs?.(${JSON.stringify(prefs)})`,
            });
          }
        } catch {
          await this.detach(client);
          this.sessions.delete(url);
        }
      }

      this.health = {
        state: this.sessions.size > 0 ? 'mounted' : 'waiting',
        port: discovered.port,
        windows: this.sessions.size,
        message:
          this.sessions.size > 0
            ? `Mounted on ${this.sessions.size} Antigravity window(s)`
            : 'Debug port active, waiting for Antigravity page target',
        checkedAt: new Date().toISOString(),
      };
      return this.health;
    } finally {
      this.busy = false;
    }
  }

  start() {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.interval);
    this.timer.unref?.();
  }

  async stop() {
    this.stopping = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const [url, client] of this.sessions) {
      await this.detach(client);
      this.sessions.delete(url);
    }
  }
}
