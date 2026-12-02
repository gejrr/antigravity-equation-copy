(() => {
  'use strict';

  const boot = window.__agEqCopyBoot || {};
  const nextVersion = boot.version || '1.0.0';
  if (window.__agEqCopyInstalled && window.__agEqCopyVersion === nextVersion) {
    if (boot.prefs) window.__agEqCopyUpdatePrefs?.(boot.prefs);
    return;
  }

  if (typeof window.__agEqCopyDispose === 'function') {
    try { window.__agEqCopyDispose(); } catch {}
  }

  const STATE = {
    prefs: {
      enabled: true,
      mode: 'mathml',
      plainFallback: 'wrapped',
      hoverButton: true,
      ...(boot.prefs || {}),
    },
  };

  const STYLE_ID = 'agy-eq-copy-style';
  const BLOCK_TAGS = new Set([
    'P', 'DIV', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'SECTION', 'ARTICLE',
  ]);
  const MODE_SHORT = {
    mathml: 'Word MathML',
    latex: '纯 LaTeX',
    wrapped: '$$ LaTeX $$',
  };

  let hoverBtn = null;
  let toastEl = null;
  let activeKatex = null;
  let hideTimer = null;
  let toastTimer = null;

  function ensureStyle() {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement('style');
      style.id = STYLE_ID;
      (document.head || document.documentElement).appendChild(style);
    }
    style.textContent = `
      [data-agy-eq-ui="button"] {
        position: fixed;
        z-index: 2147483000;
        display: none;
        align-items: center;
        gap: 4px;
        height: 22px;
        padding: 0 7px;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(24, 24, 27, 0.9);
        color: #f4f4f5;
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
        font-size: 11px;
        font-weight: 500;
        line-height: 1;
        cursor: pointer;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.28);
        user-select: none;
        backdrop-filter: blur(6px);
      }
      [data-agy-eq-ui="button"]:hover {
        background: rgba(245, 158, 11, 0.92);
        color: #111827;
        border-color: rgba(245, 158, 11, 0.95);
      }
      [data-agy-eq-ui="toast"] {
        position: fixed;
        z-index: 2147483001;
        display: none;
        padding: 5px 10px;
        border-radius: 6px;
        background: rgba(24, 24, 27, 0.94);
        color: #fbbf24;
        border: 1px solid rgba(251, 191, 36, 0.35);
        font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
        font-size: 12px;
        font-weight: 500;
        pointer-events: none;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
      }
    `;
  }

  function createIconSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '12');
    svg.setAttribute('height', '12');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const r1 = document.createElementNS(ns, 'rect');
    r1.setAttribute('x', '5');
    r1.setAttribute('y', '5');
    r1.setAttribute('width', '8');
    r1.setAttribute('height', '9');
    r1.setAttribute('rx', '1.5');
    r1.setAttribute('stroke', 'currentColor');
    r1.setAttribute('stroke-width', '1.4');
    const p1 = document.createElementNS(ns, 'path');
    p1.setAttribute('d', 'M3.5 11H3a1.5 1.5 0 0 1-1.5-1.5v-6A1.5 1.5 0 0 1 3 2h5.5A1.5 1.5 0 0 1 10 3.5V4');
    p1.setAttribute('stroke', 'currentColor');
    p1.setAttribute('stroke-width', '1.4');
    p1.setAttribute('stroke-linecap', 'round');
    svg.appendChild(r1);
    svg.appendChild(p1);
    return svg;
  }

  function ensureHoverUi() {
    if (!document.body) return null;
    if (!hoverBtn || !hoverBtn.isConnected) {
      hoverBtn = document.createElement('button');
      hoverBtn.type = 'button';
      hoverBtn.setAttribute('data-agy-eq-ui', 'button');
      const label = document.createElement('span');
      label.setAttribute('data-agy-eq-label', '1');
      label.textContent = MODE_SHORT[STATE.prefs.mode] || 'Word MathML';
      hoverBtn.replaceChildren(createIconSvg(), label);
      hoverBtn.addEventListener('mouseenter', () => {
        if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
      });
      hoverBtn.addEventListener('mouseleave', () => {
        scheduleHideButton();
      });
      hoverBtn.addEventListener('mousedown', e => {
        // Keep current selection undisturbed if possible.
        e.preventDefault();
      });
      hoverBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        if (!activeKatex || !activeKatex.isConnected) return;
        const overrideMode = e.altKey
          ? (STATE.prefs.mode === 'mathml' ? 'wrapped' : 'mathml')
          : STATE.prefs.mode;
        void copySingleKatex(activeKatex, overrideMode, hoverBtn.getBoundingClientRect());
      });
      document.body.appendChild(hoverBtn);
    }
    if (!toastEl || !toastEl.isConnected) {
      toastEl = document.createElement('div');
      toastEl.setAttribute('data-agy-eq-ui', 'toast');
      document.body.appendChild(toastEl);
    }
    updateHoverButtonLabel();
    return hoverBtn;
  }

  function updateHoverButtonLabel() {
    if (!hoverBtn) return;
    const span = hoverBtn.querySelector('[data-agy-eq-label]');
    const short = MODE_SHORT[STATE.prefs.mode] || 'Word MathML';
    if (span) span.textContent = short;
    const altHint = STATE.prefs.mode === 'mathml' ? 'Alt+点击复制 $$ LaTeX $$' : 'Alt+点击复制 Word MathML';
    hoverBtn.title = `复制公式 (${short}) · ${altHint}`;
  }

  function showToast(message, anchorRect) {
    ensureHoverUi();
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.style.display = 'block';
    const x = anchorRect ? Math.min(window.innerWidth - 220, Math.max(8, anchorRect.left)) : window.innerWidth - 220;
    const y = anchorRect ? Math.max(8, anchorRect.top - 32) : 20;
    toastEl.style.left = `${Math.round(x)}px`;
    toastEl.style.top = `${Math.round(y)}px`;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.style.display = 'none';
    }, 1600);
  }

  function scheduleHideButton() {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (hoverBtn) hoverBtn.style.display = 'none';
      activeKatex = null;
    }, 180);
  }

  function positionHoverButton(katexEl) {
    const btn = ensureHoverUi();
    if (!btn) return;
    const targetBox = katexEl.closest('.katex-display') || katexEl;
    const rect = targetBox.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;
    btn.style.display = 'inline-flex';
    const btnWidth = btn.offsetWidth || 88;
    const top = Math.max(6, rect.top - 24);
    const left = Math.min(window.innerWidth - btnWidth - 8, Math.max(8, rect.right - btnWidth));
    btn.style.top = `${Math.round(top)}px`;
    btn.style.left = `${Math.round(left)}px`;
  }

  function extractTex(katexEl) {
    const ann =
      katexEl.querySelector('.katex-mathml annotation[encoding="application/x-tex"]') ||
      katexEl.querySelector('annotation');
    return (ann?.textContent || '').trim();
  }

  function formatTex(tex, isDisplay, mode) {
    if (!tex) return '';
    if (mode === 'latex') return tex;
    return isDisplay ? `$$\n${tex}\n$$` : `$${tex}$`;
  }

  function buildCleanMathNode(katexEl) {
    const mathEl = katexEl.querySelector('.katex-mathml math') || katexEl.querySelector('math');
    if (!mathEl) return null;
    const mathNs = 'http://www.w3.org/1998/Math/MathML';
    const clone = mathEl.cloneNode(true);
    for (const ann of clone.querySelectorAll('annotation, annotation-xml')) {
      ann.remove();
    }
    for (const sem of clone.querySelectorAll('semantics')) {
      const parent = sem.parentNode;
      if (!parent) continue;
      while (sem.firstChild) {
        parent.insertBefore(sem.firstChild, sem);
      }
      sem.remove();
    }
    // Strip invisible MathML operators (e.g. U+2061 function application shown as [f()] in Word)
    // and attributes that interfere with Word's MML2OMML importer.
    clone.removeAttribute('display');
    for (const el of clone.querySelectorAll('*')) {
      if (el.getAttribute('stretchy') === 'false') el.removeAttribute('stretchy');
      if (el.getAttribute('separator') === 'true') el.removeAttribute('separator');
      const tag = el.localName?.toLowerCase();
      if (tag === 'mo' || tag === 'mtext') {
        const cleaned = (el.textContent || '').replace(/[\u2061-\u2064]/g, '');
        if (!cleaned && el.childElementCount === 0) {
          el.remove();
          continue;
        }
        if (cleaned !== el.textContent && el.childElementCount === 0) {
          el.textContent = cleaned;
        }
      } else if (tag === 'mspace') {
        const w = el.getAttribute('width') || '';
        if (/^\s*-/.test(w)) el.remove();
      }
    }
    if (clone.namespaceURI !== mathNs) {
      const cleanRoot = document.createElementNS(mathNs, 'math');
      while (clone.firstChild) cleanRoot.appendChild(clone.firstChild);
      cleanRoot.setAttribute('xmlns', mathNs);
      return cleanRoot;
    }
    clone.setAttribute('xmlns', mathNs);
    return clone;
  }

  function serializeMathXml(mathNode) {
    const raw = new XMLSerializer()
      .serializeToString(mathNode)
      .replace(/[\u2061-\u2064]/g, '');
    // Encode all non-ASCII characters as ASCII XML numeric entities so legacy
    // ANSI/CP936 (GBK) clipboard readers such as MathType's Word add-in never turn
    // symbols like U+22C5 (·), U+2207 (∇), or U+2202 (∂) into '?'.
    let out = '';
    for (const ch of raw) {
      const cp = ch.codePointAt(0);
      out += cp > 0x7f ? `&#x${cp.toString(16).toUpperCase()};` : ch;
    }
    return out;
  }

  function collectKatexTargets(container) {
    const out = [];
    const seen = new Set();
    for (const el of container.querySelectorAll('.katex-display, .katex')) {
      if (el.closest('[data-agy-eq-ui]')) continue;
      if (el.classList.contains('katex-display')) {
        seen.add(el);
        out.push({ el, katexEl: el.querySelector('.katex') || el, isDisplay: true });
      } else {
        const disp = el.closest('.katex-display');
        if (disp && seen.has(disp)) continue;
        out.push({ el, katexEl: el, isDisplay: Boolean(disp) });
      }
    }
    return out;
  }

  function transformContainer(root, mode, plainFallback) {
    if (collectKatexTargets(root).length === 0) return null;

    const textProbe = root.cloneNode(true);
    for (const k of textProbe.querySelectorAll('.katex-display, .katex')) k.remove();
    const hasSurroundingText = Boolean((textProbe.textContent || '').trim());

    const htmlRoot = root.cloneNode(true);
    const plainRoot = root.cloneNode(true);
    const htmlTargets = collectKatexTargets(htmlRoot);
    const plainTargets = collectKatexTargets(plainRoot);

    let singleMathXml = null;
    if (mode === 'mathml' && !hasSurroundingText && htmlTargets.length === 1) {
      const cleanSingle = buildCleanMathNode(htmlTargets[0].katexEl);
      if (cleanSingle) singleMathXml = serializeMathXml(cleanSingle);
    }

    for (let i = 0; i < htmlTargets.length; i++) {
      const item = htmlTargets[i];
      const tex = extractTex(item.katexEl);
      if (mode === 'mathml') {
        const cleanMath = buildCleanMathNode(item.katexEl);
        if (cleanMath) {
          if (item.isDisplay) {
            const p = document.createElement('p');
            p.appendChild(cleanMath);
            item.el.replaceWith(p);
          } else {
            item.el.replaceWith(cleanMath);
          }
          continue;
        }
      }
      const fallbackText = formatTex(tex, item.isDisplay, mode === 'mathml' ? plainFallback : mode);
      item.el.replaceWith(document.createTextNode(fallbackText || item.katexEl.textContent || ''));
    }

    const textMode = mode === 'mathml' ? plainFallback : mode;
    for (let i = 0; i < plainTargets.length; i++) {
      const item = plainTargets[i];
      const tex = extractTex(item.katexEl);
      const formatted = formatTex(tex, item.isDisplay, textMode);
      item.el.replaceWith(document.createTextNode(formatted || item.katexEl.textContent || ''));
    }

    const html = serializeCleanHtml(htmlRoot);
    const plain = serializePlainText(plainRoot).replace(/\n{3,}/g, '\n\n').trim();
    return { html, plain, hasSurroundingText, singleMathXml };
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function serializeCleanHtml(container) {
    const parts = [];
    const ser = new XMLSerializer();
    for (const node of container.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(escapeHtml(node.nodeValue || ''));
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.namespaceURI === 'http://www.w3.org/1998/Math/MathML') {
          parts.push(ser.serializeToString(node));
        } else {
          // XMLSerializer/outerHTML preserves embedded <math xmlns="..."> nodes cleanly for Word CF_HTML.
          parts.push(node.outerHTML);
        }
      }
    }
    return `<!doctype html><html><body><!--StartFragment-->${parts.join('')}<!--EndFragment--></body></html>`;
  }

  function serializePlainText(node) {
    const out = [];
    const walk = cur => {
      if (!cur) return;
      if (cur.nodeType === Node.TEXT_NODE) {
        out.push(cur.nodeValue || '');
        return;
      }
      if (cur.nodeType !== Node.ELEMENT_NODE) return;
      const tag = cur.tagName?.toUpperCase() || '';
      if (cur.getAttribute?.('data-agy-eq-ui')) return;
      if (tag === 'BR') {
        out.push('\n');
        return;
      }
      const isBlock = BLOCK_TAGS.has(tag);
      if (isBlock && out.length > 0 && !out[out.length - 1].endsWith('\n')) {
        out.push('\n');
      }
      for (const child of cur.childNodes) walk(child);
      if (tag === 'TD' || tag === 'TH') {
        out.push('\t');
      } else if (isBlock && !out[out.length - 1]?.endsWith('\n')) {
        out.push('\n');
      }
    };
    walk(node);
    return out.join('').replace(/[ \t]+\n/g, '\n');
  }

  function findEnclosingKatex(node) {
    const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    if (!el || typeof el.closest !== 'function') return null;
    return el.closest('.katex-display') || el.closest('.katex');
  }

  function expandRangeToWholeKatex(range) {
    const r = range.cloneRange();
    const startK = findEnclosingKatex(r.startContainer);
    if (startK) r.setStartBefore(startK);
    const endK = findEnclosingKatex(r.endContainer);
    if (endK) r.setEndAfter(endK);
    return r;
  }

  function getSelectionForEvent(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    for (const item of path) {
      if (item && typeof item.getSelection === 'function') {
        const s = item.getSelection();
        if (s && s.rangeCount > 0 && !s.isCollapsed) return s;
      }
    }
    const s = window.getSelection?.();
    if (s && s.rangeCount > 0 && !s.isCollapsed) return s;
    return null;
  }

  function handleCopy(event) {
    if (!STATE.prefs.enabled) return;
    if (!event.clipboardData) return;
    const sel = getSelectionForEvent(event);
    if (!sel) return;

    const wrapper = document.createElement('div');
    let hasFormula = false;
    for (let i = 0; i < sel.rangeCount; i++) {
      const range = expandRangeToWholeKatex(sel.getRangeAt(i));
      const frag = range.cloneContents();
      if (frag.querySelector?.('.katex, .katex-display')) {
        hasFormula = true;
      }
      wrapper.appendChild(frag);
    }
    if (!hasFormula) return;

    const transformed = transformContainer(wrapper, STATE.prefs.mode, STATE.prefs.plainFallback);
    if (!transformed) return;

    event.preventDefault();
    event.stopPropagation();
    if (STATE.prefs.mode === 'mathml' && transformed.singleMathXml) {
      // Windows Word converts MathML into native OMML only when pasted as plain <math> without CF_HTML.
      event.clipboardData.setData('text/plain', transformed.singleMathXml);
      return;
    }
    event.clipboardData.setData('text/plain', transformed.plain);
    if (transformed.hasSurroundingText) {
      event.clipboardData.setData('text/html', transformed.html);
    }
  }

  async function copySingleKatex(katexEl, mode, anchorRect) {
    const isDisplay = Boolean(katexEl.closest('.katex-display'));
    const tex = extractTex(katexEl);
    const plainFallbackText = formatTex(tex, isDisplay, STATE.prefs.plainFallback);

    let plainText = '';
    if (mode === 'mathml') {
      const mathNode = buildCleanMathNode(katexEl);
      plainText = mathNode ? serializeMathXml(mathNode) : (plainFallbackText || tex);
    } else {
      plainText = formatTex(tex, isDisplay, mode);
    }

    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(plainText);
      } else {
        throw new Error('Clipboard API unavailable');
      }
      showToast(`已复制 (${MODE_SHORT[mode] || mode})`, anchorRect);
    } catch {
      showToast('复制失败，请选中后 Ctrl+C', anchorRect);
    }
  }

  function handleMouseMove(event) {
    if (!STATE.prefs.enabled || !STATE.prefs.hoverButton) {
      if (hoverBtn) hoverBtn.style.display = 'none';
      return;
    }
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    if (path.some(n => n?.getAttribute?.('data-agy-eq-ui'))) return;
    let found = null;
    for (const node of path) {
      if (node?.nodeType === Node.ELEMENT_NODE && node.classList?.contains('katex')) {
        found = node;
        break;
      }
    }
    if (!found) {
      if (activeKatex) scheduleHideButton();
      return;
    }
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    activeKatex = found;
    positionHoverButton(found);
  }

  function handleScroll() {
    if (activeKatex && hoverBtn && hoverBtn.style.display !== 'none') {
      positionHoverButton(activeKatex);
    }
  }

  ensureStyle();
  if (STATE.prefs.hoverButton && document.body) ensureHoverUi();

  document.addEventListener('copy', handleCopy, true);
  document.addEventListener('mousemove', handleMouseMove, { passive: true, capture: true });
  window.addEventListener('scroll', handleScroll, { passive: true, capture: true });

  window.__agEqCopyUpdatePrefs = prefs => {
    if (!prefs || typeof prefs !== 'object') return;
    STATE.prefs = { ...STATE.prefs, ...prefs };
    if (!STATE.prefs.enabled || !STATE.prefs.hoverButton) {
      if (hoverBtn) hoverBtn.style.display = 'none';
      activeKatex = null;
    } else {
      updateHoverButtonLabel();
    }
  };

  window.__agEqCopyDispose = () => {
    document.removeEventListener('copy', handleCopy, true);
    document.removeEventListener('mousemove', handleMouseMove, true);
    window.removeEventListener('scroll', handleScroll, true);
    if (hideTimer) clearTimeout(hideTimer);
    if (toastTimer) clearTimeout(toastTimer);
    document.getElementById(STYLE_ID)?.remove();
    hoverBtn?.remove();
    toastEl?.remove();
    hoverBtn = null;
    toastEl = null;
    activeKatex = null;
    delete window.__agEqCopyInstalled;
    delete window.__agEqCopyVersion;
    delete window.__agEqCopyUpdatePrefs;
    delete window.__agEqCopyDispose;
  };

  window.__agEqCopyInstalled = true;
  window.__agEqCopyVersion = nextVersion;
})();
