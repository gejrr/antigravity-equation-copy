import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

/**
 * Load Antigravity's host-provided `sidecar_sdk` via ESM or NODE_PATH CJS fallback.
 */
export async function loadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    const resolved = createRequire(import.meta.url).resolve('sidecar_sdk');
    return import(pathToFileURL(resolved).href);
  }
}
