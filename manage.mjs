import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultDataDir } from './sidecars/panel/lib/preferences.mjs';
import { discoverDebugTargets } from './sidecars/panel/lib/cdp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ID = 'antigravity-equation-copy';
const GEMINI_CONFIG_DIR = join(homedir(), '.gemini', 'config');
const TARGET_PLUGIN_DIR = join(GEMINI_CONFIG_DIR, 'plugins', PLUGIN_ID);
const CONFIG_JSON = join(GEMINI_CONFIG_DIR, 'config.json');

function readJson(file, fallback = {}) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, obj) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  renameSync(tmp, file);
}

function copyRuntimeFiles() {
  mkdirSync(TARGET_PLUGIN_DIR, { recursive: true });
  cpSync(join(HERE, 'plugin.json'), join(TARGET_PLUGIN_DIR, 'plugin.json'), { force: true });
  cpSync(join(HERE, 'assets'), join(TARGET_PLUGIN_DIR, 'assets'), { recursive: true, force: true });
  cpSync(join(HERE, 'sidecars'), join(TARGET_PLUGIN_DIR, 'sidecars'), { recursive: true, force: true });
}

function enableInConfig(enabled) {
  const cfg = readJson(CONFIG_JSON, {});
  if (!cfg.plugins || typeof cfg.plugins !== 'object' || Array.isArray(cfg.plugins)) {
    cfg.plugins = {};
  }
  if (enabled === null) {
    delete cfg.plugins[PLUGIN_ID];
  } else {
    cfg.plugins[PLUGIN_ID] = { ...(cfg.plugins[PLUGIN_ID] || {}), enabled };
  }
  writeJsonAtomic(CONFIG_JSON, cfg);
}

async function cmdInstall() {
  copyRuntimeFiles();
  enableInConfig(true);
  console.log(`Installed ${PLUGIN_ID} -> ${TARGET_PLUGIN_DIR}`);
  console.log(`Enabled ${PLUGIN_ID} in ${CONFIG_JSON}`);
  try {
    const { port, targets } = await discoverDebugTargets();
    console.log(`CDP debug port active: ${port} (${targets.length} page target(s) visible)`);
  } catch (err) {
    console.log(`Note: CDP debug port not currently reachable (${err.message}).`);
  }
  console.log('Restart Antigravity (or toggle the plugin in Extensions) for the host to start its sidecar.');
}

async function cmdStatus() {
  const installed = existsSync(join(TARGET_PLUGIN_DIR, 'plugin.json'));
  const cfg = readJson(CONFIG_JSON, {});
  const entry = cfg?.plugins?.[PLUGIN_ID] || null;
  const prefs = readJson(join(defaultDataDir(), 'preferences.json'), null);
  let cdp = null;
  try {
    const res = await discoverDebugTargets();
    cdp = { port: res.port, pages: res.targets.length };
  } catch (err) {
    cdp = { error: err.message };
  }
  console.log(
    JSON.stringify(
      {
        pluginId: PLUGIN_ID,
        installed,
        targetDir: TARGET_PLUGIN_DIR,
        configEntry: entry,
        preferences: prefs,
        cdp,
      },
      null,
      2,
    ),
  );
}

function cmdUninstall() {
  rmSync(TARGET_PLUGIN_DIR, { recursive: true, force: true });
  enableInConfig(null);
  console.log(`Uninstalled ${PLUGIN_ID} from ${TARGET_PLUGIN_DIR} and ${CONFIG_JSON}`);
}

const action = process.argv[2] || 'status';
if (action === 'install') {
  await cmdInstall();
} else if (action === 'uninstall') {
  cmdUninstall();
} else if (action === 'status') {
  await cmdStatus();
} else {
  console.error('Usage: node manage.mjs <install|status|uninstall>');
  process.exit(1);
}
