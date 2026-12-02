(() => {
  'use strict';

  const host = window.sidecar;
  const transportFetch = (url, init) => (host && typeof host.fetch === 'function' ? host.fetch(url, init) : fetch(url, init));

  const $ = id => document.getElementById(id);
  const toggleEnabled = $('toggle-enabled');
  const enabledLabel = $('enabled-label');
  const toggleHover = $('toggle-hover');
  const selectFallback = $('select-fallback');
  const fallbackRow = $('fallback-row');
  const errorBanner = $('error-banner');
  const errorTitle = $('error-title');
  const errorDetail = $('error-detail');
  const reinjectBtn = $('reinject-btn');
  const saveStatus = $('save-status');
  const modeCards = [...document.querySelectorAll('[data-mode-card]')];

  function applyTheme(theme) {
    if (theme === 'dark' || theme === 'light' || theme === 'system') {
      document.documentElement.setAttribute('data-theme', theme);
    }
  }

  function applySnapshot(snapshot) {
    if (!snapshot) return;
    if (snapshot.theme) applyTheme(snapshot.theme);

    const prefs = snapshot.preferences || {};
    const health = snapshot.health || {};

    toggleEnabled.checked = prefs.enabled !== false;
    enabledLabel.textContent = toggleEnabled.checked ? '已启用' : '已停用';
    toggleHover.checked = prefs.hoverButton !== false;
    selectFallback.value = prefs.plainFallback === 'latex' ? 'latex' : 'wrapped';
    fallbackRow.style.opacity = prefs.mode === 'mathml' ? '1' : '0.45';

    for (const card of modeCards) {
      const val = card.getAttribute('data-mode-card');
      const radio = card.querySelector('input[type="radio"]');
      const active = val === prefs.mode;
      if (radio) radio.checked = active;
      card.classList.toggle('selected', active);
    }

    const hasProblem = prefs.enabled !== false && (health.state === 'no-debug-port' || health.state === 'error');
    errorBanner.hidden = !hasProblem;
    if (hasProblem) {
      errorTitle.textContent = health.state === 'no-debug-port' ? '未检测到调试端口，公式拦截未生效' : '公式增强连接异常';
      errorDetail.textContent =
        health.state === 'no-debug-port'
          ? '请确认从已配置调试参数的快捷方式启动 Antigravity。'
          : (health.message || '请点击重试重新连接。');
    }
  }

  async function loadState() {
    try {
      const res = await transportFetch('/api/state', { cache: 'no-store' });
      if (!res.ok) return;
      applySnapshot(await res.json());
    } catch {}
  }

  async function savePatch(patch) {
    saveStatus.textContent = '正在保存并同步…';
    try {
      const res = await transportFetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      applySnapshot(await res.json());
      saveStatus.textContent = '已保存并实时生效。';
    } catch {
      saveStatus.textContent = '保存失败，请稍后重试。';
    }
  }

  for (const card of modeCards) {
    const radio = card.querySelector('input[type="radio"]');
    radio?.addEventListener('change', () => {
      if (radio.checked) void savePatch({ mode: radio.value });
    });
  }

  toggleEnabled.addEventListener('change', () => {
    void savePatch({ enabled: toggleEnabled.checked });
  });

  toggleHover.addEventListener('change', () => {
    void savePatch({ hoverButton: toggleHover.checked });
  });

  selectFallback.addEventListener('change', () => {
    void savePatch({ plainFallback: selectFallback.value });
  });

  reinjectBtn.addEventListener('click', async () => {
    reinjectBtn.disabled = true;
    try {
      const res = await transportFetch('/api/reinject', { method: 'POST' });
      if (res.ok) applySnapshot(await res.json());
    } finally {
      reinjectBtn.disabled = false;
    }
  });

  void loadState();
  const poll = setInterval(() => void loadState(), 5000);
  window.addEventListener('pagehide', () => clearInterval(poll));
})();
