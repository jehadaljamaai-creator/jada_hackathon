// هوية البرنامج: تطبيق ألوان الهاكاثون على المنصة، واستخراج الألوان من الشعار أو ملف الهوية.
(() => {
  'use strict';
  const HEX = /^#[0-9a-f]{6}$/i;
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v * (1 - t) + y[i] * t)); }; // t = share of b
  const lum = (h) => { const c = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
  // Nudge a colour toward black/white until it reads on the background (keeps the hue).
  const fit = (c, bg, min, toward) => { let x = c; for (let i = 0; i < 40 && contrast(x, bg) < min; i++) x = mix(x, toward, 0.06); return x; };
  const ink = (c) => (contrast(c, '#FFFFFF') >= contrast(c, '#101010') ? '#FFFFFF' : '#101010');

  function themeCss(b) {
    const p = b.primary, s = HEX.test(b.secondary || '') ? b.secondary : p;
    const L = { panel: '#FFFFFF', bg: '#F4F6F4', sunk: '#EAEFEC' }, D = { panel: '#15201D', bg: '#0D1513', sunk: '#1B2824' };
    const a = fit(p, L.panel, 4.5, '#000000'), a2 = fit(s, L.panel, 3, '#000000');
    const stage = fit(mix(p, '#06090A', 0.72), '#EEF5F2', 9, '#000000');
    const ad = fit(p, D.panel, 4.5, '#FFFFFF'), a2d = fit(s, D.panel, 3, '#FFFFFF');
    const light = { '--accent': a, '--accent-ink': ink(a), '--accent-soft': mix(p, L.panel, 0.86), '--accent-2': a2, '--bg': mix(p, L.bg, 0.965), '--sunk': mix(p, L.sunk, 0.93), '--stage': stage };
    const dark = { '--accent': ad, '--accent-ink': ink(ad), '--accent-soft': mix(p, D.panel, 0.74), '--accent-2': a2d, '--bg': mix(p, D.bg, 0.94), '--sunk': mix(p, D.sunk, 0.9), '--stage': fit(mix(p, '#030505', 0.8), '#EEF5F2', 10, '#000000') };
    const decl = (o) => Object.entries(o).map(([k, v]) => k + ':' + v).join(';');
    return { css: ':root{' + decl(light) + '}@media (prefers-color-scheme: dark){:root{' + decl(dark) + '}}', adjusted: a.toUpperCase() !== p.toUpperCase() };
  }

  let lastKey = null;
  function apply(b) {
    const ok = b && HEX.test(b.primary || '');
    const key = ok ? b.primary + '|' + (b.secondary || '') : '';
    document.documentElement.classList.toggle('branded', !!ok);
    if (key === lastKey) return;
    lastKey = key;
    let st = document.getElementById('brandTheme');
    if (!ok) { if (st) st.remove(); return; }
    if (!st) { st = document.createElement('style'); st.id = 'brandTheme'; document.head.append(st); }
    st.textContent = themeCss(b).css;
  }
  // Remember the last identity so the next visit opens in the right colours without a flash.
  function remember(b) { try { if (b && HEX.test(b.primary || '')) localStorage.setItem('jada_brand', JSON.stringify({ primary: b.primary, secondary: b.secondary || '' })); else localStorage.removeItem('jada_brand'); } catch {} }
  try { const c = JSON.parse(localStorage.getItem('jada_brand') || 'null'); if (c) apply(c); } catch {}

  // ---------- palette extraction ----------
  function paletteFromCanvas(cv, out) {
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const { data } = ctx.getImageData(0, 0, cv.width, cv.height);
    const step = Math.max(1, Math.floor((cv.width * cv.height) / 60000)) * 4;
    for (let i = 0; i < data.length; i += step) {
      if (data[i + 3] < 200) continue;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 510, sat = mx === mn ? 0 : (mx - mn) / (255 - Math.abs(mx + mn - 255));
      if (l > 0.93 || l < 0.06) continue;          // paper white and pure black are not brand colours
      const k = (r >> 4) + ',' + (g >> 4) + ',' + (b >> 4);
      const e = out.get(k) || { n: 0, r: 0, g: 0, b: 0, s: 0 };
      e.n++; e.r += r; e.g += g; e.b += b; e.s += sat; out.set(k, e);
    }
  }
  function rank(buckets) {
    const list = [...buckets.values()].map((e) => ({ c: hex([e.r / e.n, e.g / e.n, e.b / e.n]), n: e.n, s: e.s / e.n }))
      .map((x) => ({ ...x, w: x.n * (0.35 + x.s) })).sort((a, b) => b.w - a.w);
    const picked = [];
    for (const x of list) {
      const cx = rgb(x.c);
      if (picked.some((p) => { const q = rgb(p); return Math.hypot(cx[0] - q[0], cx[1] - q[1], cx[2] - q[2]) < 60; })) continue;
      picked.push(x.c);
      if (picked.length >= 6) break;
    }
    return picked;
  }
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.append(s); });
  }
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  async function paletteFromFile(file) {
    const buckets = new Map();
    if (file.type === 'application/pdf') {
      if (!window.pdfjsLib) { await loadScript(PDFJS + 'pdf.min.js'); window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; }
      const doc = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const pages = Math.min(doc.numPages, 6);
      for (let n = 1; n <= pages; n++) {
        const pg = await doc.getPage(n);
        const vp0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: Math.min(2, 700 / vp0.width) });
        const cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
        await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
        paletteFromCanvas(cv, buckets);
      }
    } else {
      const url = URL.createObjectURL(file);
      try {
        const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
        const k = Math.min(1, 500 / Math.max(img.naturalWidth || 500, img.naturalHeight || 500));
        const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round((img.naturalWidth || 500) * k)); cv.height = Math.max(1, Math.round((img.naturalHeight || 500) * k));
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        paletteFromCanvas(cv, buckets);
      } finally { URL.revokeObjectURL(url); }
    }
    return rank(buckets);
  }

  window.JADA_BRAND = { apply, remember, paletteFromFile, isHex: (h) => HEX.test(h || ''), adjusted: (b) => !!(b && HEX.test(b.primary || '') && themeCss(b).adjusted) };
})();
