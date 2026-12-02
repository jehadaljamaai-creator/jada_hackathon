(() => {
  'use strict';
  const API = window.JADA_API || { configured: false };
  const I18N = window.JADA_I18N || { T: (x) => x, lang: () => 'ar', locale: () => 'ar-u-ca-gregory-nu-latn', applyStatic() {} };
  const T = I18N.T;
  const isEN = () => I18N.lang() === 'en';

  // Built on demand so new hackathons get the criteria in the language in use at that moment.
  const DEFAULT_CRITERIA = () => [
    { key: 'innovation', label: T('الابتكار'), desc: T('مستوى الإبداع والابتكار في الحل المقترح، ويشمل التفكير الإبداعي وتقديم حلول غير تقليدية للتحديات المطروحة.'), weight: 20 },
    { key: 'impact', label: T('التأثير'), desc: T('الأثر المتوقع للحل على المجتمع أو السوق أو الفئة المستهدفة.'), weight: 20 },
    { key: 'execution', label: T('التنفيذ والتقنية'), desc: T('جودة تنفيذ الحل تقنياً ومدى قابلية تطبيقه في الواقع.'), weight: 20 },
    { key: 'market', label: T('ملاءمة السوق'), desc: T('مدى توافق الحل مع احتياجات السوق والفئة المستهدفة.'), weight: 20 },
    { key: 'presentation', label: T('العرض التقديمي'), desc: T('وضوح عرض الفكرة أمام لجنة التحكيم وقوة الإقناع.'), weight: 20 }
  ];
  const STATUS_AR = { draft: 'مسودة', open: 'التقييم مفتوح', closed: 'التقييم مغلق' };
  const STATUS = new Proxy(STATUS_AR, { get: (o, k) => (typeof k === 'string' && k in o ? T(o[k]) : o[k]) });
  const ORD = ['', 'الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس', 'السابع'];
  const ORD_EN = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th'];
  const PLACE = new Proxy([], { get: (o, k) => { const i = Number(k); if (!Number.isInteger(i) || i < 1 || i > 7) return ''; return isEN() ? ORD_EN[i] + ' place' : 'المركز ' + ORD[i]; } });
  const winnersOf = (e) => ([3, 5, 7].includes(Number(e && e.winners_count)) ? Number(e.winners_count) : 3);
  const LEVELS5 = ['ضعيف', 'مقبول', 'جيد', 'جيد جداً', 'ممتاز'];
  const levelOf = (v, scale) => v == null ? T('لم يُحدَّد بعد') : T(LEVELS5[Math.min(4, Math.max(0, Math.ceil(v / scale * 5) - 1))]);

  const INITIAL_HASH = location.hash || '';
  const S = {
    recovery: /type=recovery/.test(INITIAL_HASH), setPwd: /type=(magiclink|signup|invite|email)\b/.test(INITIAL_HASH), recoveryErr: /error_code=|error=access_denied/.test(INITIAL_HASH),
    route: 'judge', code: null,
    pub: null, pubErr: false,          // public_state
    js: null, jsErr: null,             // judge_session
    selTeam: null, drafts: {}, dragging: false, deferred: false,
    user: null, isAdmin: false, isSuper: false, myEvents: [], admin: { events: [], current: null, viewId: null, judges: {}, results: {}, requests: {} },
    adminDraft: null, adminDirty: false, lastReveal: null, loaded: false, eventId: null, dash: { q: '', f: 'all' }
  };

  // ---------- helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(String(k)));
    return n;
  };
  const fmt = (n, d = 1) => (n == null || isNaN(n)) ? '—' : (Math.round(Number(n) * 10 ** d) / 10 ** d).toLocaleString('en-US', { maximumFractionDigits: d });
  const fmtDate = (iso) => {
    if (!iso) return '';
    try { return new Intl.DateTimeFormat(I18N.locale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso + 'T00:00:00Z')); }
    catch { return iso; }
  };
  // Team identity: number + logo (falls back to the number on a tinted tile)
  const teamNo = (t, i) => (t && t.number != null && t.number !== '' ? t.number : i + 1);
  function teamLogo(t, cls) {
    const box = el('span', { class: 'tlogo ' + (cls || ''), 'aria-hidden': 'true' });
    if (t && t.logo && /^https:\/\//.test(t.logo)) {
      const img = el('img', { src: t.logo, alt: '', loading: 'lazy', decoding: 'async' });
      img.addEventListener('error', () => { img.remove(); box.classList.add('ph'); box.textContent = (t.name || T('؟')).trim().charAt(0); });
      box.append(img);
    } else { box.classList.add('ph'); box.textContent = ((t && t.name) || T('؟')).trim().charAt(0); }
    return box;
  }
  const judgeAvatar = (j, cls) => { const b = teamLogo({ logo: j && j.photo, name: j && j.name }, 'avatar ' + (cls || '')); return b; };
  const BR = window.JADA_BRAND || { apply() {}, remember() {}, isHex: () => false, adjusted: () => false };
  const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);
  function currentBrand() {
    if (S.route === 'admin' && S.isAdmin && S.adminDraft && (S.adminDraft.id || 'new') === S.eventId) return S.adminDraft.branding || {};
    if (S.route === 'admin' && !S.eventId) return {};
    const { event: e } = viewed();
    return (e && e.branding) || {};
  }
  function logoStrip(b, cls) {
    const ls = ((b && b.partners) || []).map(safeUrl).filter(Boolean);
    if (!ls.length) return null;
    return el('div', { class: 'partner-strip ' + (cls || '') }, ls.map((u) => el('span', { class: 'partner' }, el('img', { src: u, alt: '', loading: 'lazy', decoding: 'async' }))));
  }
  // 'super' | 'admin' (secondary admin) | 'viewer' (view only) | null
  const roleFor = (id) => (S.isSuper ? 'super' : ((S.myEvents || []).find((x) => x.id === id) || {}).role || null);
  const canManage = (id) => ['super', 'admin'].includes(roleFor(id));
  const ROLE_LABEL = { admin: 'أدمن ثانوي', viewer: 'مطّلع' };
  const roleSelect = (val, onChange, id) => { const sel = el('select', { class: 'role-sel', id, 'aria-label': T('الصلاحية') }, ['admin', 'viewer'].map((r) => el('option', { value: r, text: T(ROLE_LABEL[r]), selected: val === r }))); if (onChange) sel.addEventListener('change', () => onChange(sel.value)); return sel; };
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isUuid = (x) => UUID.test(x || '');
  const teamsById = (e) => new Map((e && e.teams ? e.teams : []).map((t, i) => [t.id, { ...t, no: teamNo(t, i) }]));
  async function shrinkImage(file, maxSide) {
    if (!/^image\/(png|jpe?g|webp|gif|svg\+xml)$/i.test(file.type)) throw new Error('type');
    if (file.size > 8 * 1024 * 1024) throw new Error('size');
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
      const max = maxSide || 320, w0 = img.naturalWidth || max, h0 = img.naturalHeight || max;
      const k = Math.min(1, max / Math.max(w0, h0));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let blob = await new Promise((res) => c.toBlob(res, 'image/webp', 0.88));
      if (!blob || blob.type !== 'image/webp') blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      return blob;
    } finally { URL.revokeObjectURL(url); }
  }
  let toastT;
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 2800); };
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const siteBase = () => location.origin + location.pathname;
  const judgeLink = (code) => siteBase() + '#j-' + code;
  const errCode = (err) => String((err && (err.message || err.error_description)) || err || '');
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast(T('نُسخ')); }
    catch {
      const box = el('textarea', { style: 'position:fixed;opacity:0' }); box.value = text; document.body.append(box); box.select();
      try { document.execCommand('copy'); toast(T('نُسخ')); } catch { toast(T('تعذّر النسخ')); }
      box.remove();
    }
  }
  function downloadFile(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    const a = el('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ---------- data views ----------
  // The event + results shown on live/winners pages and in the header.
  function viewed() {
    if (S.route === 'judge' && S.code) return { event: S.js ? S.js.event : null, results: null };
    if (S.route === 'admin' && !isUuid(S.eventId)) return { event: null, results: null };
    if (S.isAdmin && S.admin.viewId) {
      const e = S.admin.events.find((x) => x.id === S.admin.viewId);
      if (e) return { event: { ...e, judges: (S.admin.judges[e.id] || []).map((j) => j.name) }, results: S.admin.results[e.id] || null };
    }
    if (S.isAdmin && S.route === 'admin') return { event: null, results: null };
    return S.pub && S.pub.event ? { event: S.pub.event, results: S.pub.results } : { event: null, results: null };
  }
  function tieNotes(rows) {
    const notes = {};
    rows.forEach((r, i) => {
      const o = [rows[i - 1], rows[i + 1]].find((x) => x && x.score === r.score);
      if (!o) return;
      notes[r.id] = o.yes !== r.yes ? T('تعادل في الدرجة، حُسم بأصوات الجدارة')
        : o.spread !== r.spread ? T('تعادل في الدرجة والأصوات، حُسم بتوافق المحكّمين') : T('تعادل تام، القرار للجنة');
    });
    return notes;
  }

  // ---------- loading ----------
  async function loadPublic() {
    try { S.pub = await API.publicState(isUuid(S.eventId) ? S.eventId : null); S.pubErr = false; if (!S.code) BR.remember(S.pub && S.pub.event && S.pub.event.branding); } catch { S.pubErr = true; }
  }
  async function loadJudge() {
    if (!S.code) { S.js = null; return; }
    try { S.js = await API.judgeSession(S.code); S.jsErr = S.js ? null : 'invalid'; if (S.js) BR.remember(S.js.event && S.js.event.branding); }
    catch { S.jsErr = 'network'; }
  }
  async function loadAdmin(full) {
    if (!S.isAdmin) return;
    const a = S.admin;
    try {
      const [events, current, overview] = await Promise.all([API.listEvents(), API.getCurrent(), API.adminOverview ? API.adminOverview().catch(() => null) : null]);
      a.events = events || []; a.current = current;
      if (overview) a.overview = new Map(overview.map((o) => [o.id, o]));
      if (S.route === 'admin' && S.eventId === 'access' && S.isSuper) await loadAccess();
      // The hackathon in focus: the one being edited, or the one whose public screen is open.
      const focus = S.route === 'admin' ? (isUuid(S.eventId) ? S.eventId : null) : (isUuid(S.eventId) ? S.eventId : a.current || (a.events[0] && a.events[0].id) || null);
      a.viewId = focus && a.events.some((e) => e.id === focus) ? focus : null;
      if (a.viewId) {
        const vid = a.viewId;
        const tasks = [API.eventResults(vid).then((r) => { a.results[vid] = r; }),
          API.listEditRequests(vid).then((r) => { a.requests[vid] = r || []; }).catch(() => { a.requests[vid] = []; })];
        if (full || !a.judges[a.viewId]) tasks.push((canManage(a.viewId) ? API.listJudges(a.viewId) : API.eventJudges(a.viewId)).then((j) => { a.judges[a.viewId] = j || []; }));
        if (S.route === 'admin' && S.eventId === 'access') tasks.push(loadAccess());
        await Promise.all(tasks);
      }
    } catch (err) { console.warn(err); }
  }
  async function loadAccess() {
    try { const [p, e, sup] = await Promise.all([API.listProgramAccess(), API.listAllEventAdmins(), API.listSuperAdmins()]); S.access = { programs: p || [], events: e || [], supers: sup || [] }; }
    catch (err) { console.warn(err); S.access = S.access || { programs: [], events: [], err: errCode(err) }; }
  }
  async function refreshAuth() {
    try { S.user = await API.getUser(); } catch { S.user = null; }
    // isSuper: the main organizer (all programs + dashboard). isAdmin: may manage at least one hackathon.
    try {
      const acc = S.user ? (API.myAccess ? await API.myAccess() : { super: await API.isAdmin(), events: [] }) : null;
      S.myEmail = (acc && acc.email) || (S.user && S.user.email) || ''; S.isSuper = !!(acc && acc.super); S.myEvents = ((acc && acc.events) || []).map((x) => (typeof x === 'string' ? { id: x, role: 'admin' } : x)); S.isAdmin = S.isSuper || S.myEvents.length > 0;
    } catch { S.isAdmin = false; S.isSuper = false; S.myEvents = []; }
  }

  let pollT = null, lastSig = '';
  async function poll() {
    clearTimeout(pollT);
    if (!document.hidden) {
      if (S.route === 'judge' && S.code) await loadJudge();
      else if (S.isAdmin) await loadAdmin(false);
      if (!(S.route === 'judge' && S.code)) await loadPublic();
      const sig = JSON.stringify([S.pub, S.js && { e: S.js.event, s: S.js.scores }, S.admin.events, S.admin.current, S.admin.results[S.admin.viewId], S.admin.judges[S.admin.viewId], S.admin.overview && [...S.admin.overview.values()]]);
      if (sig !== lastSig) { lastSig = sig; render(true); }
    }
    const fast = S.route === 'live' || S.route === 'winners';
    pollT = setTimeout(poll, fast ? 4000 : 12000);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

  // ---------- header ----------
  function renderHeader() {
    const chip = $('#eventChip'); chip.replaceChildren();
    const { event: e } = viewed();
    if (!API.configured) chip.append(el('span', { text: T('لم تُضبط قاعدة البيانات بعد') }));
    else if (!S.loaded) chip.append(el('span', { text: T('جارٍ التحميل…') }));
    else if (!e && S.route === 'admin' && S.isAdmin) chip.append(el('span', { text: S.isSuper ? T('لوحة البرامج والهاكاثونات') : T('هاكاثوناتك') }));
    else if (!e) chip.append(el('span', { text: T('لا يوجد هاكاثون نشط') }));
    else {
      chip.append(el('b', { text: e.name }));
      if (e.city) chip.append(el('span', { text: '· ' + e.city }));
      chip.append(el('span', { class: 'pill ' + (e.status || 'draft'), text: STATUS[e.status] || STATUS.draft }));
    }
    const fid = isUuid(S.eventId) ? S.eventId : (S.isAdmin && S.admin.viewId) || null;
    document.querySelectorAll('.tab[data-route="live"], .tab[data-route="winners"]').forEach((t) => t.setAttribute('href', '#' + t.dataset.route + (fid ? '/' + fid : '')));
    const at = $('#adminTab'); if (at) at.setAttribute('href', S.route === 'admin' || !fid ? '#admin' : '#admin/' + fid);
    $('#adminTab').hidden = !S.isAdmin;
    // Main organizer only: a shortcut to the programs dashboard in the top bar.
    const ap = $('#allProgramsLink');
    if (ap) { ap.hidden = !S.isSuper; if (S.route === 'admin' && !S.eventId) ap.setAttribute('aria-current', 'page'); else ap.removeAttribute('aria-current'); }
    // Judges (and anyone on the judge pages) see no navigation to results; organizers keep the tabs.
    const tabs = document.querySelector('.tabs'); if (tabs) tabs.hidden = S.route === 'judge' && !S.isAdmin;
    const brand = document.querySelector('.brand'); if (brand) brand.setAttribute('href', S.code ? '#j-' + S.code : '#judge');
    const b = currentBrand();
    BR.apply(b);
    const mk = document.querySelector('.mark'), bn = document.querySelector('.brand-name');
    const logo = safeUrl(b.logo);
    if (mk) {
      const curSrc = mk.querySelector('img') && mk.querySelector('img').getAttribute('src');
      if (logo && curSrc !== logo) { mk.replaceChildren(el('img', { src: logo, alt: '' })); mk.classList.add('has-logo'); }
      else if (!logo && curSrc) { mk.replaceChildren(T('ج')); mk.classList.remove('has-logo'); }
    }
    const title = (b.title || '').trim();
    if (bn) bn.textContent = title || T('منصة تحكيم جادة ثون');
    document.title = title ? title + ' · ' + T('منصة التحكيم') : T('منصة تحكيم جادة ثون');
    const nReq = S.isAdmin ? (S.admin.overview ? [...S.admin.overview.values()].reduce((n, o) => n + (Number(o.requests) || 0), 0) : (S.admin.requests[S.admin.viewId] || []).length) : 0;
    $('#adminTab').textContent = nReq ? T('الإدارة (') + nReq + ')' : T('الإدارة');
    document.querySelectorAll('.tab').forEach((t) => {
      if (t.dataset.route === S.route) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    });
  }

  // ---------- judge: code entry ----------
  function renderCodeEntry(page) {
    page.append(el('div', { class: 'page-head' }, el('div', {},
      el('h1', { text: T('صفحة المحكّم') }),
      el('p', { class: 'lead', text: T('لكل محكّم رابط خاص باسمه يرسله المنظّم. افتح رابطك مباشرة، أو الصق الرابط أو الرمز هنا.') }))));
    const inp = el('input', { type: 'text', id: 'codeInput', placeholder: T('الصق رابطك أو رمزك هنا'), autocomplete: 'off', 'aria-label': T('رابط المحكّم أو رمزه') });
    const go = () => {
      const m = /([0-9a-f]{32})/i.exec(inp.value.trim());
      if (!m) { toast(T('الرمز غير صحيح، تأكد من نسخه كاملاً')); return; }
      location.hash = 'j-' + m[1].toLowerCase();
    };
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
    page.append(el('div', { class: 'card' }, el('div', { class: 'code-form' }, inp, el('button', { class: 'btn primary', type: 'button', onclick: go }, T('فتح صفحتي')))));
  }

  // ---------- judge: personal page ----------
  function renderJudge(root) {
    const page = el('section', { class: 'page', id: 'judge' });
    root.append(page);
    if (!S.code) return renderCodeEntry(page);
    if (!S.js) {
      page.append(el('div', { class: 'card empty' },
        el('h2', { text: S.jsErr === 'invalid' ? T('هذا الرابط غير صالح') : S.jsErr === 'network' ? T('تعذّر الاتصال') : T('جارٍ تحميل صفحتك…') }),
        S.jsErr === 'invalid' ? el('p', { text: T('ربما حُذف اسمك من قائمة المحكّمين أو نُسخ الرابط ناقصاً. اطلب رابطك من المنظّم.') }) : null,
        S.jsErr === 'network' ? el('p', { text: T('تحقق من اتصالك بالإنترنت؛ ستُعاد المحاولة تلقائياً.') }) : null));
      return;
    }
    const { judge: me, event: e } = S.js;
    const myScores = S.js.scores || {};
    const open = e.status === 'open';
    const done = e.teams.filter((t) => myScores[t.id]).length;
    const total = e.teams.length;

    page.append(el('div', { class: 'judge-hero card' },
      el('div', { class: 'jh-main' }, judgeAvatar(me, 'hero'), el('div', { class: 'jh-text' },
        el('span', { class: 'muted small', text: T('صفحة المحكّم · ') + e.name }),
        el('h1', { text: T('أهلاً ') + me.name }),
        el('p', { class: 'lead', text: total && done === total ? T('أكملت تقييم جميع المشاريع، شكراً لك. تقييماتك معتمدة؛ لتعديل أي منها أرسل طلباً للمنظّم.') : T('حرّك الشريط أو اضغط على الرقم لكل معيار، ثم اعتمد التقييم. بعد الاعتماد لا يُعدَّل التقييم إلا بموافقة المنظّم.') }))),
      progressRing(done, total),
      logoStrip(e.branding, 'in-hero')));

    if (!open) page.append(el('div', { class: 'notice' }, el('p', { text: e.status === 'closed' ? T('أُغلق باب التقييم. يمكنك مراجعة تقييماتك فقط.') : T('لم يُفتح باب التقييم بعد. ستتمكن من التقييم فور فتحه، والصفحة تتحدّث تلقائياً.') })));
    if (!total) { page.append(el('div', { class: 'card empty' }, el('h2', { text: T('لم تُضف المشاريع بعد') }))); return; }

    if (!S.selTeam || !e.teams.some((t) => t.id === S.selTeam)) {
      const first = e.teams.find((t) => !myScores[t.id]);
      S.selTeam = (first || e.teams[0]).id;
    }
    const layout = el('div', { class: 'judge-layout' });
    const list = el('div', { class: 'team-list', role: 'list', 'aria-label': T('المشاريع') });
    e.teams.forEach((t, i) => {
      const sv = myScores[t.id];
      const fin = !!sv;
      const dr = S.drafts[e.id + ':' + t.id];
      const state = !fin ? (dr && dr.dirty ? T('مسودة') : T('لم يُقيّم بعد'))
        : sv.unlocked ? (dr && dr.dirty ? T('تعديل غير محفوظ') : T('✎ مفتوح للتعديل'))
        : sv.requested ? T('⏳ طلب تعديل مُرسل') : T('🔒 معتمد');
      list.append(el('button', {
        type: 'button', class: 'team-btn' + (fin ? ' done' : ''), role: 'listitem', 'aria-pressed': String(S.selTeam === t.id),
        onclick: () => { S.selTeam = t.id; render(); scrollToForm(); }
      },
        teamLogo(t),
        el('span', { class: 'tb-text' },
          el('span', { class: 'num tnum', text: T('فريق ') + teamNo(t, i) }),
          el('span', { class: 'nm', text: t.name }),
          el('span', { class: 'st' + (fin ? ' done' : ''), text: state }))));
    });
    layout.append(el('div', { class: 'team-col' }, el('h2', { class: 'col-title', text: T('المشاريع') }), list));
    layout.append(scoreForm(e, myScores, open));
    page.append(layout);
  }
  const scrollToForm = () => { if (window.innerWidth < 860) setTimeout(() => { const f = $('#scoreForm'); if (f) f.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }); }, 30); };

  function progressRing(done, total) {
    const r = 30, c = 2 * Math.PI * r, p = total ? done / total : 0, NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 76 76'); svg.setAttribute('class', 'ring'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', T('قيّمت ') + done + T(' من ') + total);
    for (const cls of ['ring-bg', 'ring-fg']) {
      const ci = document.createElementNS(NS, 'circle');
      ci.setAttribute('cx', '38'); ci.setAttribute('cy', '38'); ci.setAttribute('r', String(r)); ci.setAttribute('class', cls);
      if (cls === 'ring-fg') { ci.setAttribute('stroke-dasharray', c.toFixed(1)); ci.setAttribute('stroke-dashoffset', (c * (1 - p)).toFixed(1)); }
      svg.append(ci);
    }
    return el('div', { class: 'ring-wrap' }, svg, el('div', { class: 'ring-label' }, el('b', { class: 'tnum', text: done + '/' + total }), el('span', { text: T('مشروعاً') })));
  }

  function scoreForm(e, myScores, open) {
    const box = el('div', { class: 'card score-form', id: 'scoreForm' });
    const idx = e.teams.findIndex((t) => t.id === S.selTeam);
    const team = e.teams[idx];
    const saved = myScores[team.id];
    const key = e.id + ':' + team.id;
    const locked = !!(saved && !saved.unlocked);
    if (locked || !S.drafts[key]) S.drafts[key] = { v: { ...((saved && saved.v) || {}) }, worthy: saved ? saved.worthy : null, note: (saved && saved.note) || '', dirty: false };
    const d = S.drafts[key];
    const scale = Number(e.scale) || 5;
    const editable = open && !locked;
    const wSum = e.criteria.reduce((s, c) => s + Number(c.weight || 0), 0) || 1;
    const prevT = e.teams[(idx - 1 + e.teams.length) % e.teams.length];
    const nextT = e.teams[(idx + 1) % e.teams.length];

    box.append(el('div', { class: 'sf-head' },
      el('div', { class: 'sf-team' }, teamLogo(team, 'lg'), el('div', { style: 'min-width:0' }, el('span', { class: 'muted small tnum', text: T('فريق ') + teamNo(team, idx) + T(' · المشروع ') + (idx + 1) + T(' من ') + e.teams.length }), el('h2', { text: team.name }))),
      el('div', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' },
        el('button', { class: 'btn ghost', type: 'button', 'aria-label': T('المشروع السابق'), onclick: () => { S.selTeam = prevT.id; render(); } }, isEN() ? '←' : '→'),
        el('button', { class: 'btn ghost', type: 'button', 'aria-label': T('المشروع التالي'), onclick: () => { S.selTeam = nextT.id; render(); } }, isEN() ? '→' : '←'))));

    if (saved && open) {
      if (locked && !saved.requested) {
        const reason = el('textarea', { id: 'editReason-' + team.id, rows: '2', placeholder: T('سبب طلب التعديل (اختياري)') });
        const reqBtn = el('button', { class: 'btn small', type: 'button', id: 'requestEdit' }, T('طلب تعديل التقييم'));
        reqBtn.addEventListener('click', async () => {
          reqBtn.disabled = true;
          try {
            await API.requestEdit(S.code, team.id, reason.value.trim());
            S.js.scores = { ...S.js.scores, [team.id]: { ...saved, requested: true } };
            toast(T('أُرسل طلب التعديل إلى المنظّم')); render();
          } catch (err) { toast(T('تعذّر إرسال الطلب: ') + errCode(err)); reqBtn.disabled = false; }
        });
        box.append(el('div', { class: 'lock-note' },
          el('p', { text: T('🔒 اعتُمد تقييمك لهذا الفريق ولا يمكن تعديله إلا بموافقة المنظّم.') }), reason, reqBtn));
      } else if (locked && saved.requested) {
        box.append(el('div', { class: 'lock-note pending' }, el('p', { text: T('⏳ أُرسل طلب تعديل هذا التقييم، بانتظار موافقة المنظّم. ستُفتح الخانات تلقائياً عند الموافقة.') })));
      } else if (saved.unlocked) {
        box.append(el('div', { class: 'lock-note open' }, el('p', { text: T('✎ وافق المنظّم على تعديل هذا التقييم. عدّل ثم اعتمد، وسيُقفل مجدداً بعد الحفظ.') })));
      }
    }

    const totalB = el('b', { class: 'tnum' });
    const saveBtn = el('button', { class: 'btn primary', type: 'button', id: 'saveScore' });
    let confirmT = null, confirming = false;
    const hint = el('p', { class: 'small muted', style: 'margin:0' });
    const isReady = () => e.criteria.every((c) => Number.isFinite(Number(d.v[c.key]))) && (d.worthy === true || d.worthy === false);
    const refresh = () => {
      const filled = e.criteria.filter((c) => Number.isFinite(Number(d.v[c.key])));
      totalB.textContent = filled.length ? fmt(filled.reduce((s, c) => s + Number(d.v[c.key]) / scale * c.weight, 0) / wSum * 100) : '—';
      const missing = e.criteria.length - filled.length;
      const noW = !(d.worthy === true || d.worthy === false);
      saveBtn.disabled = !editable || !isReady() || (saved && !d.dirty);
      saveBtn.classList.toggle('confirm', confirming);
      saveBtn.textContent = locked ? T('🔒 معتمد') : confirming ? T('تأكيد: لا يمكن التعديل بعد الاعتماد') : saved ? (d.dirty ? T('اعتماد التعديل') : T('معتمد ✓')) : T('اعتماد التقييم');
      hint.textContent = locked ? '' : !editable ? (e.status === 'closed' ? T('🔒 أُغلق باب التقييم؛ التقييمات للعرض فقط.') : T('🔒 الشريط مقفل لأن التقييم لم يُفتح بعد. سيعمل تلقائياً فور فتح المنظّم للتقييم.')) : isReady() ? '' : T('أكمل ') + [missing ? missing + T(' من المعايير') : '', noW ? T('سؤال الجدارة') : ''].filter(Boolean).join(T(' و')) + T(' لتفعيل الحفظ.');
      hint.hidden = !hint.textContent;
    };
    const markDraft = () => {
      const btn = document.querySelector('.team-btn[aria-pressed="true"] .st');
      if (btn) btn.textContent = saved ? T('تعديل غير محفوظ') : T('مسودة');
    };

    for (const c of e.criteria) {
      const v = d.v[c.key];
      const has = Number.isFinite(Number(v));
      const range = el('input', { type: 'range', id: 'rng-' + c.key, min: '1', max: String(scale), step: '1', value: String(has ? v : Math.ceil(scale / 2)), disabled: !editable, 'aria-label': c.label });
      const bubble = el('output', { class: 'bubble tnum', for: 'rng-' + c.key, text: has ? String(v) : '—' });
      const level = el('span', { class: 'level', text: !editable && !has ? T('مقفل') : levelOf(has ? Number(v) : null, scale) });
      const wrap = el('div', { class: 'slider' + (has ? ' set' : '') + (editable ? '' : ' locked') });
      const paint = () => wrap.style.setProperty('--p', (scale > 1 ? (Number(range.value) - 1) / (scale - 1) * 100 : 100) + '%');
      const apply = () => {
        const cur = Number(range.value);
        if (d.v[c.key] !== cur || !wrap.classList.contains('set')) { d.v[c.key] = cur; d.dirty = true; markDraft(); }
        wrap.classList.add('set'); bubble.textContent = String(cur); level.textContent = levelOf(cur, scale);
        range.setAttribute('aria-valuetext', cur + T(' من ') + scale + T('، ') + levelOf(cur, scale));
        paint(); refresh();
      };
      range.addEventListener('input', apply);
      let undo = null;
      range.addEventListener('change', () => { if (!undo) apply(); });
      // Touch & mouse: tap anywhere on the track to jump, or slide horizontally (works the same on iPhone, Android and desktop; RTL: 1 on the right).
      const fromX = (x) => {
        const b = range.getBoundingClientRect(), pad = 15, span = Math.max(1, b.width - pad * 2);
        const f = Math.min(1, Math.max(0, (isEN() ? x - b.left - pad : b.right - pad - x) / span));
        return Math.round(f * (scale - 1)) + 1;
      };
      let ptr = null;
      const setX = (x) => { const nv = String(fromX(x)); if (range.value !== nv || !wrap.classList.contains('set')) { range.value = nv; apply(); } };
      const onMove = (ev) => {
        if (!ptr || ev.pointerId !== ptr.id) return;
        if (!ptr.h && Math.abs(ev.clientX - ptr.x) > 4 && Math.abs(ev.clientX - ptr.x) >= Math.abs(ev.clientY - ptr.y)) ptr.h = true;
        if (ptr.h) setX(ev.clientX);
      };
      const onUp = (ev) => {
        if (!ptr || ev.pointerId !== ptr.id) return;
        setX(ev.clientX); end();
      };
      const unbind = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
      const end = () => { ptr = null; unbind(); S.dragging = false; flushDeferred(); };
      range.addEventListener('pointerdown', (ev) => {
        if (!editable || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
        ptr = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, h: false, prev: { r: range.value, v: d.v[c.key], set: wrap.classList.contains('set'), dirty: d.dirty } }; S.dragging = true;
        window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
      });
      // A vertical swipe that started on the slider is a page scroll: put the previous value back.
      range.addEventListener('pointercancel', (ev) => {
        if (ptr && ev.pointerId === ptr.id && !ptr.h) {
          const pv = ptr.prev;
          undo = () => {
            range.value = pv.r; d.dirty = pv.dirty;
            if (pv.v == null) delete d.v[c.key]; else d.v[c.key] = pv.v;
            wrap.classList.toggle('set', pv.set); bubble.textContent = pv.set ? String(pv.v) : '—';
            level.textContent = levelOf(pv.set ? Number(pv.v) : null, scale); paint(); refresh();
          };
          setTimeout(() => { if (undo) { undo(); undo = null; } }, 0);
        }
        end();
      });
      const ticks = el('div', { class: 'ticks', style: '--n:' + scale });
      for (let i = 1; i <= scale; i++) ticks.append(el('button', { type: 'button', class: 'tick tnum', tabindex: '-1', disabled: !editable, 'aria-hidden': 'true', onclick: () => { range.value = String(i); apply(); } }, String(i)));
      wrap.append(el('div', { class: 'track-row' }, range, bubble), ticks);
      paint();
      if (has) range.setAttribute('aria-valuetext', v + T(' من ') + scale + T('، ') + levelOf(Number(v), scale));
      box.append(el('div', { class: 'crit' },
        el('div', { class: 'crit-head' }, el('b', { text: c.label }), el('span', { class: 'tnum', text: T('الوزن ') + c.weight + '%' })),
        c.desc ? el('p', { text: c.desc }) : null,
        wrap,
        el('div', { class: 'scale-ends' }, el('span', { text: T('ضعيف') }), level, el('span', { text: T('ممتاز') }))));
    }

    const yes = el('button', { type: 'button', 'data-v': 'yes', 'aria-pressed': String(d.worthy === true), disabled: !editable }, T('نعم، جدير بالفوز'));
    const no = el('button', { type: 'button', 'data-v': 'no', 'aria-pressed': String(d.worthy === false), disabled: !editable }, T('لا'));
    const setW = (val) => { d.worthy = val; d.dirty = true; yes.setAttribute('aria-pressed', String(val === true)); no.setAttribute('aria-pressed', String(val === false)); markDraft(); refresh(); };
    yes.addEventListener('click', () => setW(true)); no.addEventListener('click', () => setW(false));
    box.append(el('div', { class: 'crit' }, el('div', { class: 'crit-head' }, el('b', { text: T('هل ترى أن المشروع جدير بالفوز؟') })), el('div', { class: 'worthy', role: 'group', 'aria-label': T('جدير بالفوز') }, yes, no)));
    const note = el('textarea', { id: 'note-' + team.id, rows: '2', placeholder: T('ملاحظة للفريق أو للجنة (اختياري)'), disabled: !editable });
    note.value = d.note;
    note.addEventListener('input', () => { d.note = note.value; d.dirty = true; markDraft(); refresh(); });
    box.append(note);

    saveBtn.addEventListener('click', async () => {
      if (!confirming) {
        confirming = true; refresh();
        clearTimeout(confirmT); confirmT = setTimeout(() => { confirming = false; refresh(); }, 5000);
        return;
      }
      clearTimeout(confirmT); confirming = false;
      saveBtn.disabled = true; saveBtn.textContent = T('جارٍ الحفظ…');
      const vals = {}; e.criteria.forEach((c) => { vals[c.key] = Number(d.v[c.key]); });
      try {
        const res = await API.submitScore(S.code, team.id, vals, d.worthy, d.note.trim());
        S.js.scores = { ...S.js.scores, [team.id]: { v: vals, worthy: d.worthy, note: d.note.trim(), at: res && res.at, unlocked: false, requested: false } };
        delete S.drafts[key];
        toast(T('اعتُمد تقييم ') + team.name);
        const nxt = e.teams.slice(idx + 1).concat(e.teams.slice(0, idx)).find((t) => !S.js.scores[t.id]);
        if (nxt) S.selTeam = nxt.id;
        render();
        if (nxt) scrollToForm();
      } catch (err) {
        const m = errCode(err);
        toast(m.includes('locked') ? T('هذا التقييم معتمد ومقفل؛ أرسل طلب تعديل للمنظّم') : m.includes('not_open') ? T('أُغلق باب التقييم، لم يُحفظ التقييم') : m.includes('invalid_code') ? T('رابطك لم يعد صالحاً، تواصل مع المنظّم') : T('تعذّر الحفظ، تحقق من الاتصال وحاول مرة أخرى'));
        if (m.includes('not_open') || m.includes('locked')) { await loadJudge(); render(); } else refresh();
      }
    });
    box.append(el('div', { class: 'form-foot' }, el('span', { class: 'total-preview' }, T('درجة المشروع عندك: '), totalB, T(' من 100')), saveBtn), hint);
    refresh();
    return box;
  }
  function flushDeferred() { if (S.deferred) { S.deferred = false; render(true); } }

  // ---------- live ----------
  let lastPositions = new Map();
  const stat = (k, v) => el('div', { class: 'stat' }, el('span', { text: k }), el('b', { text: v }));
  function renderLive(root) {
    const page = el('section', { class: 'page', id: 'live' });
    root.append(page);
    const { event: e, results: R } = viewed();
    if (!e) return page.append(noEvent());
    page.append(el('div', { class: 'page-head' },
      el('div', {}, el('h1', { text: T('النتائج المباشرة') }), el('p', { class: 'lead', text: e.name + (e.city ? ' — ' + e.city : '') })),
      el('span', { class: 'live-dot', text: e.status === 'open' ? T('تحديث مباشر') : T('آخر نتيجة') })));
    if (!R) { page.append(el('div', { class: 'card empty' }, el('h2', { text: T('جارٍ تحميل النتائج…') }))); return; }
    const pct = R.expected ? R.received / R.expected * 100 : 0;
    const top = R.rows && R.rows[0];
    page.append(el('div', { class: 'stats' },
      stat(T('التقييمات المستلمة'), R.received + T(' من ') + R.expected),
      stat(T('المشاريع'), String(e.teams.length)),
      stat(T('المحكّمون النشطون'), String(R.judges.filter((j) => j.count > 0).length)),
      stat(T('متصدّر الترتيب'), top && e.live_visible !== false ? top.name : '—')));
    page.append(el('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': String(Math.round(pct)), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': T('نسبة اكتمال التقييم') }, el('i', { style: 'width:' + pct + '%' })));

    const jp = el('div', { class: 'judges-prog' });
    for (const j of R.judges) {
      jp.append(el('div', { class: 'jp' },
        el('div', { class: 'jp-top' }, el('span', { class: 'jp-who' }, judgeAvatar(j, 'sm'), el('b', { text: j.name })), el('span', { class: 'tnum muted', text: j.count + T(' من ') + e.teams.length })),
        el('div', { class: 'bar' }, el('i', { style: 'width:' + (e.teams.length ? Math.min(100, j.count / e.teams.length * 100) : 0) + '%' }))));
    }
    if (R.judges.length) page.append(el('div', {}, el('h2', { class: 'sec-h', text: T('تقدّم لجنة التحكيم') }), jp));

    if (!R.rows) {
      page.append(el('div', { class: 'card empty' }, el('h2', { text: T('الترتيب مخفي حتى الإعلان') }), el('p', { text: T('تابع اكتمال التقييمات أعلاه، وتُعلن النتائج في صفحة الفائزين.') })));
      return;
    }
    if (e.live_visible === false) page.append(el('div', { class: 'notice' }, el('p', { text: T('الترتيب مخفي عن الجمهور ويظهر لك لأنك من المنظّمين. يمكنك إظهاره من الإدارة.') })));
    if (!R.rows.length) {
      page.append(el('div', { class: 'card empty' }, el('h2', { text: T('بانتظار أول تقييم') }), el('p', { text: T('سيظهر ترتيب المشاريع هنا فور حفظ أول تقييم.') })));
      return;
    }
    const notes = tieNotes(R.rows);
    const N = winnersOf(e);
    const tmap = teamsById(e);
    const wtop = el('div', { class: 'win-grid top' }), wrest = el('div', { class: 'win-grid rest', style: '--n:' + Math.max(1, N - 3) });
    R.rows.slice(0, N).forEach((r, i) => {
      const wgrid = i < 3 ? wtop : wrest;
      const tm = tmap.get(r.id) || { name: r.name };
      wgrid.append(el('div', { class: 'win-card' + (i < 3 ? ' m' + (i + 1) : ' mw') },
        el('span', { class: 'win-place', text: PLACE[i + 1] }),
        teamLogo(tm, 'lg'),
        el('b', { text: r.name }),
        el('span', { class: 'small muted tnum', text: (tm.no != null ? T('فريق ') + tm.no + ' · ' : '') + fmt(r.score) + T(' من 100') })));
    });
    page.append(el('div', { id: 'liveWinners', class: 'win-wrap' }, el('h2', { class: 'sec-h', text: T('الفائزون (أعلى ') + N + T(' فرق)') }), wtop, N > 3 && R.rows.length > 3 ? wrest : null));
    const board = el('div', { class: 'board', id: 'board' });
    for (const r of R.rows) {
      const tm = tmap.get(r.id) || { name: r.name };
      const crit = el('div', { class: 'crit-mini' });
      for (const c of e.criteria) crit.append(el('span', {}, c.label + ' ', el('b', { text: fmt(r.per && r.per[c.key], 1) })));
      const pos = R.rows.indexOf(r);
      board.append(el('div', { class: 'brow' + (pos < 3 ? ' m' + (pos + 1) : pos < N ? ' mw' : ''), 'data-id': r.id },
        el('div', { class: 'rank', text: String(r.rank) }),
        el('div', { class: 'bname' }, teamLogo(tm), el('div', { class: 'bn-text' }, el('b', { text: r.name }),
          el('span', { text: (tm.no != null ? T('فريق ') + tm.no + ' · ' : '') + T('جدير بالفوز: ') + r.yes + T(' من ') + r.n + ' · ' + r.n + ' ' + (r.n === 1 ? T('تقييم') : T('تقييمات')) + (notes[r.id] ? ' · ' + notes[r.id] : '') }))),
        el('div', { class: 'bscore' }, el('div', { class: 'bar' }, el('i', { style: 'width:' + r.score + '%' })), crit),
        el('div', { class: 'bnum', text: fmt(r.score) })));
    }
    for (const r of (R.unscored || [])) {
      board.append(el('div', { class: 'brow pending', 'data-id': r.id },
        el('div', { class: 'rank', text: '–' }), el('div', { class: 'bname' }, el('b', { text: r.name }), el('span', { text: T('لم يُقيّم بعد') })),
        el('div', { class: 'bscore' }), el('div', { class: 'bnum', text: '—' })));
    }
    page.append(el('div', {}, el('h2', { class: 'sec-h', text: T('ترتيب جميع الفرق') }), board));
    page.append(el('p', { class: 'small muted', style: 'margin:0', text: T('الدرجة من 100 = مجموع (متوسط المحكّمين للمعيار ÷ ') + e.scale + T(' × وزنه). كسر التعادل: أصوات الجدارة ثم توافق المحكّمين. الأرقام بجانب المعايير متوسطات من ') + e.scale + '.' }));
    const judgesActive = R.judges.filter((j) => j.count > 0).length;
    const normTop = [...R.rows].sort((a, b) => a.z_rank - b.z_rank).slice(0, 3);
    if (R.rows.length >= 3 && judgesActive >= 2 && normTop.map((r) => r.id).join() !== R.rows.slice(0, 3).map((r) => r.id).join()) {
      page.append(el('div', { class: 'notice warn' }, el('p', { text: T('للجنة: بعد توحيد مقاييس المحكّمين (لأن بعضهم أكثر تشدداً من غيره) يصبح ترتيب الثلاثة الأوائل: ') + normTop.map((r) => r.name).join(T('، ثم ')) + T('. الترتيب الرسمي يبقى وفق الدرجة الموزونة.') })));
    }
    flip(board);
  }
  function flip(board) {
    const now = new Map();
    board.querySelectorAll('.brow').forEach((n) => now.set(n.dataset.id, n));
    requestAnimationFrame(() => {
      const pos = new Map();
      now.forEach((n, id) => pos.set(id, n.getBoundingClientRect().top + window.scrollY));
      if (!reduced() && typeof Element.prototype.animate === 'function') {
        now.forEach((n, id) => {
          const old = lastPositions.get(id), cur = pos.get(id);
          if (old != null && Math.abs(old - cur) > 2) n.animate([{ transform: 'translateY(' + (old - cur) + 'px)' }, { transform: 'none' }], { duration: 500, easing: 'cubic-bezier(.2,.8,.2,1)' });
        });
      }
      lastPositions = pos;
    });
  }

  // ---------- winners ----------
  function renderWinners(root) {
    const page = el('section', { class: 'page', id: 'winners' });
    root.append(page);
    const { event: e, results: R } = viewed();
    if (!e) return page.append(noEvent());
    const N = winnersOf(e);
    const reveal = Math.min(Number(e.reveal || 0), N);
    const tmap = teamsById(e);
    const winnerAt = (p) => {
      const w = R && R.winners.find((x) => x.place === p);
      const shown = reveal >= N + 1 - p && w && !w.hidden;
      return shown ? { w, t: tmap.get(w.id) || { name: w.name } } : null;
    };
    const stage = el('div', { class: 'stage' });
    stage.append(el('div', { class: 'stage-head' },
      safeUrl((e.branding || {}).logo) ? el('img', { class: 'stage-logo', src: e.branding.logo, alt: '' }) : null,
      el('span', { class: 'eyebrow', text: [e.city, fmtDate(e.event_date)].filter(Boolean).join(' · ') || T('إعلان النتائج') }),
      el('h1', { text: T('الفائزون في ') + e.name })));
    const pod = el('div', { class: 'podium' });
    for (const p of [1, 2, 3]) {
      const x = winnerAt(p);
      const who = el('div', { class: 'who' });
      if (x) who.append(teamLogo(x.t, 'xl'), el('b', { text: x.w.name }), el('span', { text: (x.t.no != null ? T('فريق ') + x.t.no + ' · ' : '') + fmt(x.w.score) + T(' من 100 · جدير بالفوز ') + x.w.yes + '/' + x.w.n }));
      else who.append(el('span', { class: 'q', text: T('؟') }));
      pod.append(el('div', { class: 'slot ' + (x ? 'revealed' : 'hidden-slot'), 'data-p': String(p) }, who, el('div', { class: 'plinth', 'aria-label': PLACE[p] }, String(p))));
    }
    stage.append(pod);
    if (N > 3) {
      const runners = el('div', { class: 'runners' });
      for (let p = 4; p <= N; p++) {
        const x = winnerAt(p);
        runners.append(el('div', { class: 'runner ' + (x ? 'revealed' : 'hidden-slot') },
          el('span', { class: 'runner-place tnum', text: String(p) }),
          x ? teamLogo(x.t) : el('span', { class: 'q', text: T('؟') }),
          el('div', { class: 'runner-text' },
            el('b', { text: x ? x.w.name : PLACE[p] }),
            x ? el('span', { class: 'tnum', text: (x.t.no != null ? T('فريق ') + x.t.no + ' · ' : '') + fmt(x.w.score) + T(' من 100') }) : null)));
      }
      stage.append(runners);
    }
    const ps = logoStrip(e.branding, 'on-stage'); if (ps) stage.append(ps);
    stage.append(el('p', { class: 'stage-foot', text: reveal >= N ? T('مبارك للفائزين، وشكراً لجميع الفرق المشاركة') : T('يُكشف عن الفائزين تباعاً من ') + PLACE[N] + T(' إلى المركز الأول') }));
    page.append(stage);

    // After the full reveal: every team ranked under the winners
    if (reveal >= N && R && Array.isArray(R.rows) && R.rows.length) {
      const list = el('div', { class: 'board compact' });
      R.rows.forEach((r, i) => {
        const tm = tmap.get(r.id) || { name: r.name };
        list.append(el('div', { class: 'brow' + (i < 3 ? ' m' + (i + 1) : i < N ? ' mw' : '') },
          el('div', { class: 'rank', text: String(r.rank) }),
          el('div', { class: 'bname' }, teamLogo(tm), el('div', { class: 'bn-text' }, el('b', { text: r.name }), el('span', { text: tm.no != null ? T('فريق ') + tm.no : '' }))),
          el('div', { class: 'bscore' }, el('div', { class: 'bar' }, el('i', { style: 'width:' + r.score + '%' }))),
          el('div', { class: 'bnum', text: fmt(r.score) })));
      });
      page.append(el('div', { id: 'allTeams' }, el('h2', { class: 'sec-h', text: T('ترتيب جميع الفرق') }), list));
    }

    if (S.isAdmin && R && canManage(e.id) && S.admin.events.some((x) => x.id === e.id)) {
      const rows = R.rows || [];
      const notes = tieNotes(rows);
      const fullTie = rows.slice(0, N).filter((r) => (notes[r.id] || '').startsWith(T('تعادل تام'))).map((r) => r.name);
      const ctl = el('div', { class: 'card', style: 'display:flex;flex-direction:column;gap:12px' });
      ctl.append(el('div', { class: 'sec-title' }, el('h2', { text: T('التحكم في الإعلان') }), el('span', { class: 'small muted', text: T('يظهر للمنظّمين فقط · عدد الفائزين ') + N + T(' (يُغيَّر من الإدارة)') })));
      if (e.status === 'open') ctl.append(el('div', { class: 'notice warn' }, el('p', { text: T('التقييم ما زال مفتوحاً. يُفضّل إغلاقه من الإدارة قبل الإعلان حتى لا تتغيّر النتائج.') })));
      if (R.scored_count < N) ctl.append(el('p', { class: 'muted', style: 'margin:0', text: T('يلزم تقييم ') + N + T(' فرق على الأقل قبل الإعلان.') }));
      if (fullTie.length) ctl.append(el('div', { class: 'notice warn' }, el('p', { text: T('يوجد تعادل تام ضمن الفائزين: ') + fullTie.join(T(' و')) + T('. يُرجى حسمه قبل الإعلان.') })));
      const nextPlace = N - reveal;
      ctl.append(el('div', { class: 'reveal-ctl' },
        reveal < N ? el('button', { class: 'btn primary', type: 'button', id: 'revealNext', disabled: R.scored_count < N, onclick: () => patchEvent(e.id, { reveal: reveal + 1 }) }, T('اكشف ') + PLACE[nextPlace]) : null,
        reveal > 0 ? el('button', { class: 'btn', type: 'button', onclick: () => patchEvent(e.id, { reveal: 0 }) }, T('إخفاء الفائزين')) : null));
      ctl.append(el('p', { class: 'small muted', style: 'margin:0', text: T('افتح صفحة الفائزين على شاشة القاعة؛ كل كشف هنا يظهر عليها خلال ثوانٍ. بعد كشف المركز الأول يظهر ترتيب جميع الفرق أسفل الفائزين.') }));
      page.append(ctl);
    }
    if (S.lastReveal != null && reveal > S.lastReveal && !reduced()) confetti(stage, reveal === N ? 260 : 120);
    S.lastReveal = reveal;
  }
  function confetti(host, count) {
    const c = el('canvas', { class: 'confetti', 'aria-hidden': 'true' });
    host.append(c);
    const dpr = window.devicePixelRatio || 1;
    const w = c.width = host.clientWidth * dpr, h = c.height = host.clientHeight * dpr;
    const ctx = c.getContext('2d');
    const cs = getComputedStyle(document.documentElement);
    const cols = ['--gold', '--accent', '--silver', '--bronze', '--stage-fg'].map((v) => cs.getPropertyValue(v).trim() || '#fff');
    const ps = Array.from({ length: count }, () => ({ x: w / 2 + (Math.random() - .5) * w * .3, y: h * .65, vx: (Math.random() - .5) * 14 * dpr, vy: -(8 + Math.random() * 12) * dpr, s: (4 + Math.random() * 5) * dpr, r: Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
    let t = 0;
    const tick = () => {
      ctx.clearRect(0, 0, w, h); t++;
      for (const p of ps) { p.vy += .35 * dpr; p.x += p.vx; p.y += p.vy; p.vx *= .99; p.r += .15; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore(); }
      if (t < 160) requestAnimationFrame(tick); else c.remove();
    };
    requestAnimationFrame(tick);
  }

  // ---------- admin ----------
  function renderLogin(page) {
    page.append(el('div', { class: 'page-head' }, el('div', {}, el('h1', { text: T('دخول المنظّمين') }),
      el('p', { class: 'lead', text: T('هذه الصفحة لإدارة الهاكاثونات. يستخدم المحكّمون روابطهم الخاصة ولا يحتاجون إلى تسجيل الدخول.') }))));
    const email = el('input', { type: 'email', id: 'loginEmail', autocomplete: 'username', placeholder: 'name@example.com', dir: 'ltr' });
    const pass = el('input', { type: 'password', id: 'loginPass', autocomplete: 'current-password', dir: 'ltr' });
    const err = el('p', { class: 'err', hidden: S.recoveryErr || S.linkErr ? null : true, text: S.linkErr ? S.linkErr : S.recoveryErr ? T('انتهت صلاحية الرابط أو استُخدم من قبل؛ بعض تطبيقات البريد تفتح الروابط تلقائياً لفحصها. اكتب بريدك واضغط «أرسل لي رابط الدخول»، ثم ادخل بالرمز الذي يصلك في الرسالة.') : '' });
    const info = el('p', { class: 'small', style: 'margin:0;color:var(--ok)', hidden: true });
    const btn = el('button', { class: 'btn primary', type: 'submit' }, T('دخول'));
    // Sign in with the numeric code from the email: works even when the mail app has already opened (used up) the link
    const code = el('input', { type: 'text', id: 'loginCode', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '10', dir: 'ltr', placeholder: '123456', 'aria-label': T('رمز الدخول') });
    const codeBtn = el('button', { class: 'btn', type: 'button', id: 'codeBtn', onclick: async () => {
      err.hidden = true;
      const em = email.value.trim(), tk = code.value.replace(/\D/g, '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { err.textContent = T('اكتب بريدك الإلكتروني أولاً.'); err.hidden = false; email.focus(); return; }
      if (tk.length < 6) { err.textContent = T('اكتب الرمز المكوّن من 6 أرقام كما وصلك في الرسالة.'); err.hidden = false; code.focus(); return; }
      codeBtn.disabled = true;
      try {
        await API.verifyCode(em, tk);
        await refreshAuth();
        if (S.isAdmin) { await loadAdmin(true); toast(T('أهلاً بك')); }
        render();
      } catch (e2) { err.textContent = /expired|invalid/i.test(errCode(e2)) ? T('الرمز غير صحيح أو انتهت صلاحيته. اطلب رمزاً جديداً من «أرسل لي رابط الدخول».') : T('تعذّر الدخول: ') + errCode(e2); err.hidden = false; }
      codeBtn.disabled = false;
    } }, T('دخول بالرمز'));
    code.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); codeBtn.click(); } });
    const codeBox = el('div', { class: 'f code-box', hidden: S.recoveryErr ? null : true },
      el('span', { text: T('رمز الدخول من الرسالة') }), el('div', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, code, codeBtn));
    const forgot = el('button', { class: 'btn ghost small', type: 'button', id: 'forgotBtn', onclick: async () => {
      err.hidden = true; info.hidden = true;
      const em = email.value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { err.textContent = T('اكتب بريدك الإلكتروني أولاً ثم اضغط «نسيت كلمة المرور».'); err.hidden = false; email.focus(); return; }
      forgot.disabled = true;
      try {
        await API.resetPassword(em, siteBase());
        info.textContent = T('أرسلنا رابط تعيين كلمة مرور جديدة إلى ') + em + T(' (إن كان مسجلاً). افتح الرابط من هذا الجهاز خلال ساعة، وتحقق من مجلد الرسائل غير المرغوبة.');
        info.hidden = false;
      } catch (e2) {
        err.textContent = /rate|seconds|limit/i.test(errCode(e2)) ? T('طلبت رابطاً قبل قليل؛ انتظر دقيقة ثم حاول مرة أخرى.') : T('تعذّر إرسال الرابط: ') + errCode(e2);
        err.hidden = false;
      }
      forgot.disabled = false;
    } }, T('نسيت كلمة المرور؟'));
    const magic = el('button', { class: 'btn ghost small', type: 'button', id: 'magicBtn', onclick: async () => {
      err.hidden = true; info.hidden = true;
      const em = email.value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { err.textContent = T('اكتب بريدك الإلكتروني أولاً.'); err.hidden = false; email.focus(); return; }
      magic.disabled = true;
      try {
        await API.magicLink(em, siteBase());
        info.textContent = T('أرسلنا رسالة دخول إلى ') + em + T('. اضغط الرابط فيها، أو اكتب الرمز الذي فيها هنا. تحقق من مجلد الرسائل غير المرغوبة.');
        info.hidden = false; codeBox.hidden = false; code.focus();
      } catch (e2) { err.textContent = /signups? not allowed/i.test(errCode(e2)) ? T('هذا البريد غير مسجّل بعد، ولا يمكن إنشاء حسابات جديدة حالياً. تواصل مع المنظّم الرئيسي.') : /rate|seconds|limit/i.test(errCode(e2)) ? T('طلبت رابطاً قبل قليل؛ انتظر دقيقة ثم حاول مرة أخرى.') : T('تعذّر إرسال الرابط: ') + errCode(e2); err.hidden = false; }
      magic.disabled = false;
    } }, T('أرسل لي رابط الدخول'));
    const form = el('form', { class: 'card login' },
      el('label', { class: 'f' }, T('البريد الإلكتروني'), email),
      el('label', { class: 'f' }, T('كلمة المرور'), pass), err, info, codeBox,
      el('div', { class: 'row', style: 'justify-content:space-between' }, btn, el('div', { class: 'row', style: 'gap:4px' }, magic, forgot)),
      el('button', { class: 'btn ghost small', type: 'button', id: 'haveCode', style: 'align-self:flex-start', onclick: () => { codeBox.hidden = false; code.focus(); } }, T('لديّ رمز دخول')),
      el('p', { class: 'small muted', style: 'margin:0', text: T('مسؤولو الهاكاثونات: بلا كلمة مرور؟ اكتب بريدك واضغط «أرسل لي رابط الدخول»، ثم اضغط الرابط أو اكتب الرمز.') }));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); err.hidden = true; btn.disabled = true;
      try {
        await API.signIn(email.value.trim(), pass.value);
        await refreshAuth();
        if (S.isAdmin) { await loadAdmin(true); toast(T('أهلاً بك')); }
        render();
      } catch { err.textContent = T('البريد أو كلمة المرور غير صحيحة.'); err.hidden = false; }
      btn.disabled = false;
    });
    page.append(form);
  }
  const pwdBtn = () => (S.user && S.user.email && !S.user.is_anonymous ? el('button', { class: 'btn ghost', type: 'button', id: 'pwdBtn', onclick: () => { S.setPwd = 'change'; render(); window.scrollTo(0, 0); } }, T('كلمة المرور')) : null);
  // welcome: first sign-in by an emailed (one-time) link → pick a password so later sign-ins need no email at all
  function renderNewPassword(page, welcome) {
    page.append(el('div', { class: 'page-head' }, el('div', {}, el('h1', { text: welcome ? T('أهلاً بك، اختر كلمة مرور') : T('تعيين كلمة مرور جديدة') }),
      el('p', { class: 'lead', text: (welcome ? T('رابط البريد يعمل مرة واحدة فقط. اختر كلمة مرور لحسابك') : T('اختر كلمة مرور جديدة لحسابك')) + (S.user && S.user.email ? ' (' + S.user.email + ')' : '') + (welcome ? T('، وبعدها ادخل ببريدك وكلمة المرور من أي جهاز وفي أي وقت.') : '.') }))));
    const p1 = el('input', { type: 'password', id: 'newPass1', autocomplete: 'new-password', dir: 'ltr', minlength: '8' });
    const p2 = el('input', { type: 'password', id: 'newPass2', autocomplete: 'new-password', dir: 'ltr', minlength: '8' });
    const err = el('p', { class: 'err', hidden: true });
    const btn = el('button', { class: 'btn primary', type: 'submit' }, T('حفظ كلمة المرور'));
    const form = el('form', { class: 'card login' },
      el('label', { class: 'f' }, T('كلمة المرور الجديدة (8 أحرف على الأقل)'), p1),
      el('label', { class: 'f' }, T('أعد كتابتها للتأكيد'), p2), err,
      el('div', { class: 'row', style: 'justify-content:space-between' }, btn,
        el('button', { class: 'btn ghost small', type: 'button', id: 'skipPwd', onclick: () => { S.setPwd = false; render(); } }, welcome ? T('لاحقاً') : T('إلغاء'))));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault(); err.hidden = true;
      if (p1.value.length < 8) { err.textContent = T('كلمة المرور قصيرة؛ استخدم 8 أحرف على الأقل.'); err.hidden = false; return; }
      if (p1.value !== p2.value) { err.textContent = T('كلمتا المرور غير متطابقتين.'); err.hidden = false; return; }
      btn.disabled = true;
      try {
        await API.updatePassword(p1.value);
        S.recovery = false; S.setPwd = false;
        await refreshAuth();
        if (S.isAdmin) await loadAdmin(true);
        toast(T('تم تغيير كلمة المرور'));
        render();
      } catch (e2) { err.textContent = T('تعذّر الحفظ: ') + errCode(e2); err.hidden = false; btn.disabled = false; }
    });
    page.append(form);
  }
  function blankEvent() {
    return { id: null, name: '', city: '', event_date: new Date().toISOString().slice(0, 10), scale: 5, status: 'draft', live_visible: true, winners_count: 3, criteria: DEFAULT_CRITERIA(), teams: [], judges: [], branding: {}, program: '', active: true };
  }
  function brandCard(d, mark) {
    const b = d.branding;
    const upKey = (d.id || 'new');
    const fail = (err) => {
      const m = errCode(err);
      toast(m === 'type' ? T('نوع الملف غير مدعوم') : m === 'size' ? T('الملف كبير جداً') : /bucket|not found/i.test(m) ? T('مجلد الشعارات غير مُعدّ في قاعدة البيانات بعد') : /mime|type/i.test(m) ? T('نوع الملف غير مسموح في التخزين بعد؛ حدّث قاعدة البيانات') : T('تعذّر رفع الملف: ') + m);
    };
    const usePalette = (pal, auto) => {
      if (!pal || !pal.length) { toast(T('لم أجد ألواناً واضحة في الملف؛ اختر الألوان يدوياً')); return; }
      b.palette = pal;
      if (auto || !BR.isHex(b.primary)) { b.primary = pal[0]; b.secondary = pal[1] || pal[0]; }
      mark(); render(); toast(T('استُخرجت ألوان الهوية؛ يمكنك تغييرها من الخانات'));
    };
    const picker = (accept, onFile) => { const f = el('input', { type: 'file', accept, hidden: true }); f.addEventListener('change', () => { const x = f.files && f.files[0]; f.value = ''; if (x) onFile(x); }); return f; };

    // Main logo
    const logoFile = picker('image/png,image/jpeg,image/webp,image/svg+xml', async (f) => {
      S.brandBusy = 'logo'; render();
      try {
        let pal = []; try { pal = await BR.paletteFromFile(f); } catch {}
        const blob = await shrinkImage(f, 600);
        b.logo = await API.uploadLogo('brand/' + upKey + '/logo-' + Date.now() + '.' + (blob.type === 'image/webp' ? 'webp' : 'png'), blob);
        S.brandBusy = null; mark();
        if (pal.length && !BR.isHex(b.primary)) usePalette(pal, true); else { if (pal.length) b.palette = [...new Set([...(b.palette || []), ...pal])].slice(0, 8); render(); toast(T('أُضيف الشعار، اضغط حفظ لاعتماده')); }
      } catch (err) { S.brandBusy = null; render(); fail(err); }
    });
    const logoBox = el('div', { class: 'brand-logo' + (b.logo ? '' : ' empty') }, safeUrl(b.logo) ? el('img', { src: b.logo, alt: T('الشعار الرئيسي') }) : el('span', { text: T('لا يوجد شعار') }));
    const logoRow = el('div', { class: 'brand-row' }, logoBox, el('div', { class: 'row', style: 'gap:6px' },
      el('button', { class: 'btn small' + (S.brandBusy === 'logo' ? ' busy' : ''), type: 'button', id: 'brandLogoBtn', disabled: !!S.brandBusy, onclick: () => logoFile.click() }, S.brandBusy === 'logo' ? T('جارٍ الرفع…') : b.logo ? T('تغيير الشعار') : T('رفع الشعار الرئيسي')),
      b.logo ? el('button', { class: 'btn ghost small', type: 'button', onclick: () => { b.logo = null; mark(); render(); } }, T('إزالة')) : null), logoFile);

    // Partner logos
    const partners = b.partners || (b.partners = []);
    const pFile = picker('image/png,image/jpeg,image/webp,image/svg+xml', async (f) => {
      S.brandBusy = 'partner'; render();
      try { const blob = await shrinkImage(f, 400); partners.push(await API.uploadLogo('brand/' + upKey + '/partner-' + Date.now() + '.' + (blob.type === 'image/webp' ? 'webp' : 'png'), blob)); S.brandBusy = null; mark(); render(); }
      catch (err) { S.brandBusy = null; render(); fail(err); }
    });
    const pList = el('div', { class: 'partner-edit' }, partners.map((u, i) => el('span', { class: 'partner' }, el('img', { src: u, alt: '' }),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': T('حذف الشعار'), onclick: () => { partners.splice(i, 1); mark(); render(); } }, '✕'))),
      partners.length < 8 ? el('button', { class: 'btn ghost small', type: 'button', id: 'partnerBtn', disabled: !!S.brandBusy, onclick: () => pFile.click() }, S.brandBusy === 'partner' ? T('جارٍ الرفع…') : T('+ شعار جهة')) : null, pFile);

    // Brand guide file
    const gFile = picker('application/pdf,image/png,image/jpeg,image/webp', async (f) => {
      if (f.size > 10 * 1024 * 1024) { toast(T('الملف كبير جداً (الحد 10 ميجابايت)')); return; }
      S.brandBusy = 'guide'; render();
      try {
        let pal = []; try { pal = await BR.paletteFromFile(f); } catch (e2) { console.warn(e2); }
        let blob = f, ext = 'pdf';
        if (f.type !== 'application/pdf') { blob = await shrinkImage(f, 1800); ext = blob.type === 'image/webp' ? 'webp' : 'png'; }
        b.guide = await API.uploadLogo('brand/' + upKey + '/guide-' + Date.now() + '.' + ext, blob);
        b.guide_name = f.name;
        S.brandBusy = null; mark();
        usePalette(pal, true);
      } catch (err) { S.brandBusy = null; render(); fail(err); }
    });
    const guideRow = el('div', { class: 'brand-row' },
      el('div', { class: 'guide-file' }, el('span', { class: 'gf-ico', 'aria-hidden': 'true', text: '📄' }),
        safeUrl(b.guide) ? el('a', { href: b.guide, target: '_blank', rel: 'noopener', text: b.guide_name || T('ملف الهوية') }) : el('span', { class: 'muted', text: T('لم يُرفع ملف الهوية') })),
      el('div', { class: 'row', style: 'gap:6px' },
        el('button', { class: 'btn small' + (S.brandBusy === 'guide' ? ' busy' : ''), type: 'button', id: 'guideBtn', disabled: !!S.brandBusy, onclick: () => gFile.click() }, S.brandBusy === 'guide' ? T('جارٍ القراءة والرفع…') : b.guide ? T('استبدال الملف') : T('رفع ملف الهوية (PDF أو صورة)')),
        b.guide ? el('button', { class: 'btn ghost small', type: 'button', onclick: () => { b.guide = null; b.guide_name = ''; mark(); render(); } }, T('إزالة')) : null), gFile);

    // Colours
    const colorField = (key, label) => {
      const val = BR.isHex(b[key]) ? b[key] : '';
      const sw = el('input', { type: 'color', id: 'brand-' + key, value: val || '#0E6A53', 'aria-label': label });
      const tx = el('input', { type: 'text', id: 'brand-' + key + '-hex', value: val, placeholder: '#0E6A53', dir: 'ltr', maxlength: '7', class: 'hex', 'aria-label': label + ' (HEX)' });
      const set = (v) => { b[key] = v; mark(); BR.apply(b); warn.hidden = !BR.adjusted(b); };
      sw.addEventListener('input', () => { tx.value = sw.value.toUpperCase(); set(sw.value.toUpperCase()); });
      tx.addEventListener('input', () => { let v = tx.value.trim(); if (v && v[0] !== '#') v = '#' + v; if (BR.isHex(v)) { sw.value = v; set(v.toUpperCase()); } else if (!v) set(''); });
      return el('label', { class: 'f' }, label, el('div', { class: 'color-field' }, sw, tx));
    };
    const warn = el('p', { class: 'small muted', style: 'margin:0', hidden: !BR.adjusted(b), text: T('اللون الرئيسي فاتح، لذلك تستخدم المنصة درجة أغمق منه للنصوص والأزرار حتى تبقى مقروءة.') });
    const pal = (b.palette || []).filter((c) => BR.isHex(c));
    const palRow = pal.length ? el('div', { class: 'palette' }, el('span', { class: 'small muted', text: T('ألوان مستخرجة — اضغط لاختيار الرئيسي، وShift لاختيار الثانوي:') }),
      pal.map((c) => el('button', { type: 'button', class: 'swatch', style: 'background:' + c, title: c, 'aria-label': c, onclick: (ev) => { b[ev.shiftKey ? 'secondary' : 'primary'] = c; mark(); render(); } }))) : null;

    const title = el('input', { type: 'text', id: 'brandTitle', placeholder: T('مثال: جادة ثون'), maxlength: '80' }); title.value = b.title || '';
    title.addEventListener('input', () => { b.title = title.value; mark(); const bn = document.querySelector('.brand-name'); if (bn) bn.textContent = title.value.trim() || T('منصة تحكيم جادة ثون'); });

    return el('div', { class: 'card brand-card', id: 'brandCard' },
      el('div', { class: 'sec-title' }, el('h2', { text: T('هوية البرنامج') }), el('span', { class: 'small muted', text: T('تنعكس على شاشات المحكّمين والإدارة والنتائج') })),
      el('div', { class: 'brand-sec' }, el('label', { class: 'f' }, T('اسم البرنامج في أعلى الشاشات (اختياري)'), title)),
      el('div', { class: 'brand-sec' }, el('b', { class: 'bs-h', text: T('الشعار الرئيسي') }), logoRow),
      el('div', { class: 'brand-sec' }, el('b', { class: 'bs-h', text: T('شعارات الجهات والشركاء') }), pList),
      el('div', { class: 'brand-sec' }, el('b', { class: 'bs-h', text: T('ملف الهوية') }), guideRow,
        el('p', { class: 'small muted', style: 'margin:0', text: T('عند رفع ملف الهوية أو الشعار تُستخرج ألوانه تلقائياً وتُطبَّق على المنصة.') })),
      el('div', { class: 'brand-sec' }, el('b', { class: 'bs-h', text: T('ألوان الهوية') }),
        el('div', { class: 'fields' }, colorField('primary', T('اللون الرئيسي')), colorField('secondary', T('اللون الثانوي'))),
        palRow, warn,
        el('div', { class: 'row' }, BR.isHex(b.primary) ? el('button', { class: 'btn ghost small', type: 'button', onclick: () => { b.primary = ''; b.secondary = ''; mark(); render(); } }, T('العودة للألوان الافتراضية')) : null)));
  }
  function dupEvent(src) {
    const d = blankEvent();
    Object.assign(d, JSON.parse(JSON.stringify({ program: src.program || '', city: src.city || '', scale: src.scale, winners_count: src.winners_count, criteria: src.criteria, branding: src.branding || {} })));
    d.name = (src.name || '') + T(' (نسخة)');
    return d;
  }
  function renderDashboard(page) {
    const a = S.admin, ov = a.overview || new Map(), q = (S.dash.q || '').trim().toLowerCase(), f = S.dash.f;
    const evs = a.events;
    const sum = (k) => evs.reduce((n, x) => n + (Number((ov.get(x.id) || {})[k]) || 0), 0);
    const programs = new Set(evs.map((x) => (x.program || '').trim()).filter(Boolean));
    page.append(el('div', { class: 'page-head' },
      el('div', {}, el('h1', { text: T('لوحة البرامج والهاكاثونات') }), el('p', { class: 'lead', text: T('كل البرامج والهاكاثونات في مكان واحد. لكل هاكاثون محكّموه وروابطه وشاشاته، ويمكن تشغيل أكثر من هاكاثون في الوقت نفسه.') })),
      el('div', { class: 'row' },
        el('a', { class: 'btn primary', href: '#admin/new', id: 'newEventBtn' }, T('+ هاكاثون جديد')),
        el('a', { class: 'btn', href: '#admin/access', id: 'accessBtn' }, T('الصلاحيات')),
        pwdBtn(), el('button', { class: 'btn ghost', type: 'button', onclick: async () => { await API.signOut(); S.adminDraft = null; S.adminDirty = false; await refreshAuth(); render(); } }, T('خروج')))));
    page.append(el('div', { class: 'stats' },
      stat(T('البرامج'), String(programs.size)),
      stat(T('الهاكاثونات'), String(evs.length)),
      stat(T('التقييم مفتوح الآن'), String(evs.filter((x) => x.status === 'open').length)),
      stat(T('طلبات تعديل معلّقة'), String(sum('requests')))));
    const withReq = evs.filter((x) => Number((ov.get(x.id) || {}).requests) > 0);
    if (withReq.length) page.append(el('div', { class: 'notice warn' }, el('p', {}, T('طلبات تعديل بانتظار موافقتك في: '),
      ...withReq.flatMap((x, i) => [i ? '، ' : '', el('a', { href: '#admin/' + x.id, text: x.name + ' (' + ov.get(x.id).requests + ')' })]))));
    if (!evs.length) {
      page.append(el('div', { class: 'card empty' }, el('h2', { text: T('لا توجد هاكاثونات بعد') }), el('p', { text: T('ابدأ بإنشاء أول هاكاثون، ثم أضف معاييره وفرقه ومحكّميه.') }), el('a', { class: 'btn primary', href: '#admin/new' }, T('+ هاكاثون جديد'))));
      return;
    }
    const search = el('input', { type: 'search', id: 'dashSearch', placeholder: T('ابحث باسم الهاكاثون أو البرنامج أو المدينة'), 'aria-label': T('بحث') }); search.value = S.dash.q || '';
    search.addEventListener('input', () => { S.dash.q = search.value; render(); });
    const FILTERS = [['all', T('الكل')], ['open', T('التقييم مفتوح')], ['draft', T('مسودة')], ['closed', T('مغلق')], ['hidden', T('غير منشور')]];
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': T('تصفية') }, FILTERS.map(([k, label]) => el('button', { type: 'button', 'aria-pressed': String(f === k), onclick: () => { S.dash.f = k; render(); } }, label)));
    page.append(el('div', { class: 'dash-tools' }, search, seg));
    const list = evs.filter((x) => (f === 'all' || (f === 'hidden' ? x.active === false : x.status === f)) &&
      (!q || [x.name, x.program, x.city].some((v) => String(v || '').toLowerCase().includes(q))));
    if (!list.length) { page.append(el('p', { class: 'muted', text: T('لا توجد نتائج مطابقة.') })); return; }
    const groups = new Map();
    for (const x of list) { const k = (x.program || '').trim(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
    const keys = [...groups.keys()].sort((x, y) => (x ? 0 : 1) - (y ? 0 : 1) || x.localeCompare(y, 'ar'));
    for (const k of keys) {
      const grid = el('div', { class: 'ev-grid' });
      for (const x of groups.get(k)) grid.append(eventCard(x, ov.get(x.id) || {}));
      page.append(el('section', { class: 'prog-group' }, el('h2', { class: 'sec-h' }, k || T('بدون برنامج'), el('span', { class: 'muted small tnum', text: ' · ' + groups.get(k).length })), grid));
    }
  }
  function renderMyEvents(page) {
    const a = S.admin, ov = a.overview || new Map();
    page.append(el('div', { class: 'page-head' },
      el('div', {}, el('h1', { text: T('هاكاثوناتك') }), el('p', { class: 'lead', text: T('هذه الهاكاثونات التي مُنحت صلاحية إدارتها.') })),
      pwdBtn(), el('button', { class: 'btn ghost', type: 'button', onclick: async () => { await API.signOut(); S.adminDraft = null; S.adminDirty = false; await refreshAuth(); render(); } }, T('خروج'))));
    if (!a.events.length) { page.append(el('div', { class: 'card empty' }, el('h2', { text: S.loaded ? T('لا توجد هاكاثونات مسندة إليك') : T('جارٍ التحميل…') }))); return; }
    const grid = el('div', { class: 'ev-grid' });
    for (const x of a.events) grid.append(eventCard(x, ov.get(x.id) || {}));
    page.append(grid);
  }
  function eventAccessCard(eventId, program) {
    const box = el('div', { class: 'card', id: 'eventAdmins' });
    const list = el('div', { class: 'list-edit' }, el('p', { class: 'small muted', style: 'margin:0', text: T('جارٍ التحميل…') }));
    const inp = el('input', { type: 'email', id: 'eventAdminEmail', placeholder: 'name@example.com', dir: 'ltr', autocomplete: 'off', 'aria-label': T('البريد الإلكتروني') });
    const role = roleSelect('admin', null, 'eventAdminRole');
    const load = async () => {
      let rows = [], prog = [];
      try { [rows, prog] = await Promise.all([API.listEventAdmins(eventId), program ? API.listProgramAccess() : []]); }
      catch (err) { list.replaceChildren(el('p', { class: 'err', text: T('تعذّر التحميل: ') + errCode(err) })); return; }
      prog = (prog || []).filter((p) => p.program.trim().toLowerCase() === program.trim().toLowerCase());
      list.replaceChildren();
      if (!rows.length && !prog.length) list.append(el('p', { class: 'small muted', style: 'margin:0', text: T('لا أحد غيرك يصل إلى هذا الهاكاثون.') }));
      for (const r of rows) list.append(grantRow(r.email, r.role, null,
        (v) => API.updateEventAdminRole(eventId, r.email, v), () => API.removeEventAdmin(eventId, r.email), load));
      for (const p of prog) list.append(grantRow(p.email, p.role, T('من البرنامج: ') + p.program, null, null, load));
    };
    const add = async () => {
      const em = inp.value.trim().toLowerCase();
      if (!EMAIL_RE.test(em)) { toast(T('اكتب بريداً إلكترونياً صحيحاً')); inp.focus(); return; }
      try { await API.addEventAdmin(eventId, em, role.value); inp.value = ''; load(); showAccessLink(em, true); }
      catch (err) { toast(/duplicate|unique/i.test(errCode(err)) ? T('هذا البريد مضاف من قبل') : T('تعذّر الإضافة: ') + errCode(err)); }
    };
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } });
    box.append(
      el('div', { class: 'sec-title' }, el('h2', { text: T('صلاحيات هذا الهاكاثون') }), el('a', { class: 'small', href: '#admin/access' }, T('كل الصلاحيات ←'))),
      list,
      el('div', { class: 'ea-form' }, inp, role, el('button', { class: 'btn', type: 'button', id: 'addEventAdmin', onclick: add }, T('+ منح'))),
      el('p', { class: 'small muted', style: 'margin:12px 0 0', text: T('أدمن ثانوي: يدير هذا الهاكاثون. مطّلع: يرى بياناته ونتائجه دون تعديل. يحصل صاحب الصلاحية على رابط دخول شخصي يعمل في كل مرة، ترسله له بالبريد أو واتساب من زر 🔗. تُطبَّق فوراً دون الحاجة إلى زر الحفظ.') }));
    load();
    return box;
  }
  // Email the person a sign-in link so they can join with one click; returns the message to show
  async function sendInvite(mail) {
    try { await API.invite(mail, siteBase()); return { ok: true, msg: T('أُرسل رابط الدعوة إلى ') + mail }; }
    catch (err) {
      const c = errCode(err);
      return { ok: false, msg: /rate|seconds|limit/i.test(c) ? T('تعذّر إرسال الدعوة الآن لتجاوز حد الرسائل؛ أعد الإرسال بعد قليل من زر ✉ بجانب البريد.')
        : /signups? not allowed/i.test(c) ? T('تعذّر إرسال الدعوة: إنشاء الحسابات الجديدة مقفل في إعدادات Supabase.') : T('تعذّر إرسال الدعوة: ') + c };
    }
  }
  const grantAndInvite = async (mail) => { const r = await sendInvite(mail); toast(T('مُنحت الصلاحية') + ' — ' + r.msg); };
  // Starting password set by the main organizer; the member can change it later from «كلمة المرور»
  function genPassword() {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789', a = new Uint32Array(10);
    crypto.getRandomValues(a); return [...a].map((x) => abc[x % abc.length]).join('');
  }
  function showPasswordDialog(mail, fresh) {
    const old = document.getElementById('pwdDlg'); if (old) old.remove();
    const pw = el('input', { type: 'text', id: 'staffPass', dir: 'ltr', autocomplete: 'new-password', spellcheck: 'false', minlength: '8', class: 'link-url', 'aria-label': T('كلمة المرور المبدئية') });
    pw.value = genPassword();
    const err = el('p', { class: 'err', hidden: true });
    const done = el('div', { hidden: true });
    const msg = () => T('السلام عليكم،\n\nأُنشئ لك حساب على منصة تحكيم جادة ثون:\n') + siteBase() + '#admin' + T('\nالبريد: ') + mail + T('\nكلمة المرور: ') + pw.value + T('\n\nيمكنك تغيير كلمة المرور بعد الدخول من زر «كلمة المرور».');
    const save = el('button', { class: 'btn primary', type: 'button', id: 'staffPassSave', onclick: async () => {
      err.hidden = true;
      if (pw.value.length < 8) { err.textContent = T('كلمة المرور قصيرة؛ استخدم 8 أحرف على الأقل.'); err.hidden = false; return; }
      save.disabled = true;
      try {
        await API.setStaffPassword(mail, pw.value);
        pw.readOnly = true; gen.hidden = true; save.hidden = true; done.hidden = false;
        toast(T('حُفظت بيانات الدخول'));
      } catch (e2) { err.textContent = T('تعذّر الحفظ: ') + errCode(e2); err.hidden = false; save.disabled = false; }
    } }, T('حفظ كلمة المرور'));
    const gen = el('button', { class: 'btn', type: 'button', onclick: () => { pw.value = genPassword(); } }, T('توليد'));
    done.append(el('p', { class: 'small', style: 'margin:0 0 8px;color:var(--ok)', text: T('جاهز. أرسل له البريد وكلمة المرور:') }),
      el('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        el('a', { class: 'btn primary', href: '#', onclick: (ev) => { ev.preventDefault(); location.href = 'mailto:' + encodeURIComponent(mail) + '?subject=' + encodeURIComponent(T('بيانات دخولك إلى منصة تحكيم جادة ثون')) + '&body=' + encodeURIComponent(msg()); } }, '✉ ' + T('إرسال بالبريد')),
        el('a', { class: 'btn', href: '#', onclick: (ev) => { ev.preventDefault(); window.open('https://wa.me/?text=' + encodeURIComponent(msg()), '_blank', 'noopener'); } }, T('واتساب')),
        el('button', { class: 'btn', type: 'button', onclick: () => copyText(msg()) }, T('نسخ'))));
    const dlg = el('dialog', { id: 'pwdDlg', class: 'link-dlg', 'aria-labelledby': 'pwdDlgH' },
      el('h2', { id: 'pwdDlgH', text: fresh ? T('أُضيف — حدّد له كلمة مرور مبدئية') : T('كلمة المرور المبدئية') }),
      el('p', { class: 'small muted', style: 'margin:0' }, T('يدخل '), el('b', { dir: 'ltr', text: mail }), T(' ببريده وهذه الكلمة من صفحة الإدارة، ويستطيع تغييرها بعد الدخول. إن كان له حساب فستُستبدل كلمة مروره.')),
      el('div', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, pw, gen), err, done,
      el('div', { class: 'row', style: 'justify-content:space-between;margin-top:4px' }, save, el('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, T('إغلاق'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); pw.select();
  }
  // Personal access link: reusable on any device until renewed; the organizer sends it by email or WhatsApp
  const accessUrl = (token) => siteBase() + '#a-' + token;
  async function showAccessLink(mail, fresh) {
    let token;
    try { token = await API.accessLink(mail, false); } catch (err) { toast(T('تعذّر إنشاء الرابط: ') + errCode(err)); return; }
    const old = document.getElementById('linkDlg'); if (old) old.remove();
    const url = el('input', { type: 'text', readonly: true, dir: 'ltr', class: 'link-url', 'aria-label': T('رابط الدخول') });
    const set = (t) => { token = t; url.value = accessUrl(t); };
    set(token);
    const body = () => T('السلام عليكم،\n\nأُضيفت لك صلاحية على منصة تحكيم جادة ثون. ادخل من رابطك الخاص (يعمل على أي جهاز وفي كل مرة):\n') + accessUrl(token) + T('\n\nالرابط شخصي، فلا تشاركه مع أحد.');
    const close = () => { dlg.close(); dlg.remove(); };
    const dlg = el('dialog', { id: 'linkDlg', class: 'link-dlg', 'aria-labelledby': 'linkDlgH' },
      el('h2', { id: 'linkDlgH', text: fresh ? T('مُنحت الصلاحية — أرسل له رابط الدخول') : T('رابط الدخول') }),
      el('p', { class: 'small muted', style: 'margin:0' }, T('رابط شخصي لـ '), el('b', { dir: 'ltr', text: mail }), T('. يعمل على أي جهاز وفي كل مرة، دون كلمة مرور، ويمنحه صلاحياته الحالية فقط.')),
      url,
      el('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        el('a', { class: 'btn primary', id: 'linkMail', href: '#', onclick: (ev) => { ev.preventDefault(); location.href = 'mailto:' + encodeURIComponent(mail) + '?subject=' + encodeURIComponent(T('رابط دخولك إلى منصة تحكيم جادة ثون')) + '&body=' + encodeURIComponent(body()); } }, '✉ ' + T('إرسال بالبريد')),
        el('a', { class: 'btn', id: 'linkWa', href: '#', onclick: (ev) => { ev.preventDefault(); window.open('https://wa.me/?text=' + encodeURIComponent(body()), '_blank', 'noopener'); } }, T('واتساب')),
        el('button', { class: 'btn', type: 'button', id: 'linkCopy', onclick: () => copyText(url.value) }, T('نسخ الرابط')),
        el('button', { class: 'btn ghost', type: 'button', id: 'linkToPwd', onclick: () => { close(); showPasswordDialog(mail, false); } }, '🔑 ' + T('أو بريد وكلمة مرور'))),
      el('div', { class: 'row', style: 'justify-content:space-between;margin-top:4px' },
        el('button', { class: 'btn ghost small', type: 'button', id: 'linkRenew', onclick: async () => {
          if (!confirm(T('تجديد الرابط يوقف الرابط الحالي ويُخرج ') + mail + T(' من كل أجهزته. متابعة؟'))) return;
          try { set(await API.accessLink(mail, true)); toast(T('جُدّد الرابط؛ أرسل الرابط الجديد')); } catch (err) { toast(T('تعذّر التحديث: ') + errCode(err)); }
        } }, T('تجديد الرابط')),
        el('button', { class: 'btn', type: 'button', onclick: close }, T('إغلاق'))));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); url.select();
  }
  // One permission line: email, role (editable when allowed), scope note, invite, remove
  function grantRow(email, role, note, onRole, onRemove, reload) {
    return el('div', { class: 'grant-row' },
      el('span', { class: 'g-who' }, el('span', { dir: 'ltr', class: 'ea-email', text: email }), note ? el('span', { class: 'small muted', text: note }) : null),
      onRole ? roleSelect(role, async (v) => { try { await onRole(v); toast(T('حُدّثت الصلاحية')); reload(); } catch (err) { toast(T('تعذّر التحديث: ') + errCode(err)); } })
        : el('span', { class: 'pill ' + role, text: T(ROLE_LABEL[role] || role) }),
      S.isSuper ? el('span', { class: 'g-acts' },
        el('button', { class: 'btn ghost small g-invite', type: 'button', 'aria-label': T('رابط الدخول لـ ') + email, onclick: () => showAccessLink(email) }, '🔗 ' + T('رابط الدخول')),
        el('button', { class: 'btn ghost small g-invite', type: 'button', 'aria-label': T('كلمة المرور المبدئية لـ ') + email, onclick: () => showPasswordDialog(email) }, '🔑')) : el('span'),
      onRemove ? el('button', { class: 'icon-btn', type: 'button', 'aria-label': T('إزالة الصلاحية عن ') + email, onclick: async () => {
        try { await onRemove(); toast(T('أُزيلت الصلاحية')); reload(); } catch (err) { toast(T('تعذّر التحديث: ') + errCode(err)); }
      } }, '✕') : el('span'));
  }
  // Main organizers: full access to every program, can create hackathons and grant permissions
  function superCard(rows, reload) {
    const me = String(S.myEmail || (S.user && S.user.email) || '').toLowerCase();
    const inp = el('input', { type: 'email', id: 'superEmail', placeholder: 'name@example.com', dir: 'ltr', autocomplete: 'off', 'aria-label': T('بريد المنظّم الرئيسي') });
    const add = async () => {
      const mail = inp.value.trim().toLowerCase();
      if (!EMAIL_RE.test(mail)) { toast(T('اكتب بريداً إلكترونياً صحيحاً')); inp.focus(); return; }
      if (!confirm(T('سيحصل ') + mail + T(' على صلاحية كاملة: كل البرامج والهاكاثونات، وإنشاء هاكاثونات، ومنح الصلاحيات وإزالتها. متابعة؟'))) return;
      try { await API.addSuperAdmin(mail); inp.value = ''; await reload(); showPasswordDialog(mail, true); }
      catch (err) { toast(/duplicate/i.test(errCode(err)) ? T('هذا البريد منظّم رئيسي من قبل') : T('تعذّر الإضافة: ') + errCode(err)); }
    };
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } });
    const list = el('div', { class: 'ea-list' });
    for (const r of rows) {
      const self = r.email.toLowerCase() === me;
      list.append(el('div', { class: 'grant-row' },
        el('span', { class: 'g-who' }, el('span', { dir: 'ltr', class: 'ea-email', text: r.email }), self ? el('span', { class: 'small muted', text: T('أنت') }) : null),
        el('span', { class: 'pill super', text: T('منظّم رئيسي') }),
        self ? el('span') : el('span', { class: 'g-acts' },
          el('button', { class: 'btn ghost small g-invite', type: 'button', 'aria-label': T('كلمة المرور المبدئية لـ ') + r.email, onclick: () => showPasswordDialog(r.email) }, '🔑 ' + T('كلمة المرور')),
          el('button', { class: 'btn ghost small g-invite', type: 'button', 'aria-label': T('إعادة إرسال رابط الدعوة إلى ') + r.email, onclick: async (ev) => { const b = ev.currentTarget; b.disabled = true; toast((await sendInvite(r.email)).msg); setTimeout(() => { b.disabled = false; }, 4000); } }, '✉')),
        self ? el('span') : el('button', { class: 'icon-btn', type: 'button', 'aria-label': T('إزالة الصلاحية عن ') + r.email, onclick: async () => {
          if (!confirm(T('إزالة ') + r.email + T(' من المنظّمين الرئيسيين؟'))) return;
          try { await API.removeSuperAdmin(r.email); toast(T('أُزيلت الصلاحية')); reload(); } catch (err) { toast(T('تعذّر التحديث: ') + errCode(err)); }
        } }, '✕')));
    }
    return el('div', { class: 'card', id: 'superCard' },
      el('div', { class: 'sec-title' }, el('h2', { text: T('المنظّمون الرئيسيون') }), el('span', { class: 'small muted tnum', text: rows.length + ' ' + T('شخص') })),
      el('p', { class: 'small muted', style: 'margin:0 0 10px', text: T('صلاحية كاملة مثلك: كل البرامج والهاكاثونات، ولوحة البرامج، وإنشاء الهاكاثونات، وهذه الصفحة. تحدّد له كلمة مرور مبدئية من زر 🔑، ويستطيع تغييرها بعد الدخول. لا يستطيع أحد إزالة نفسه.') }),
      list,
      el('div', { class: 'ea-form', style: 'margin-top:10px' }, inp, el('button', { class: 'btn', type: 'button', id: 'addSuper', onclick: add }, T('+ إضافة منظّم رئيسي'))));
  }
  function renderAccess(page) {
    const a = S.admin, acc = S.access || { programs: [], events: [] };
    const reload = async () => { await loadAccess(); render(); };
    const programs = [...new Set([...a.events.map((x) => (x.program || '').trim()), ...acc.programs.map((p) => p.program.trim())].filter(Boolean))].sort((x, y) => x.localeCompare(y, 'ar'));
    page.append(el('div', { class: 'page-head' }, el('div', {},
      el('h1', { text: T('الصلاحيات') }),
      el('p', { class: 'lead', text: T('امنح فريق العمل صلاحية على برنامج كامل أو على هاكاثون محدد. صاحب الصلاحية يرى نطاقه فقط، ولا يصل إلى لوحة البرامج ولا إلى هذه الصفحة.') }))));
    // Grant form
    const em = el('input', { type: 'email', id: 'grantEmail', placeholder: 'name@example.com', dir: 'ltr', autocomplete: 'off' });
    const scope = el('select', { id: 'grantScope' },
      el('option', { value: '', text: T('اختر النطاق…') }),
      programs.length ? el('optgroup', { label: T('برنامج كامل (يشمل هاكاثوناته الحالية والقادمة)') }, programs.map((p) => el('option', { value: 'p:' + p, text: T('برنامج: ') + p }))) : null,
      el('optgroup', { label: T('هاكاثون محدد') }, a.events.map((x) => el('option', { value: 'e:' + x.id, text: x.name + (x.program ? ' — ' + x.program : '') }))));
    const role = roleSelect('viewer', null, 'grantRole');
    const add = async () => {
      const mail = em.value.trim().toLowerCase();
      if (!EMAIL_RE.test(mail)) { toast(T('اكتب بريداً إلكترونياً صحيحاً')); em.focus(); return; }
      if (!scope.value) { toast(T('اختر البرنامج أو الهاكاثون')); scope.focus(); return; }
      try {
        if (scope.value.startsWith('p:')) await API.addProgramAccess(scope.value.slice(2), mail, role.value);
        else await API.addEventAdmin(scope.value.slice(2), mail, role.value);
        em.value = ''; await reload(); showAccessLink(mail, true);
      } catch (err) { toast(/duplicate|unique/i.test(errCode(err)) ? T('لهذا البريد صلاحية على النطاق نفسه؛ غيّرها من القائمة') : T('تعذّر الإضافة: ') + errCode(err)); }
    };
    em.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); add(); } });
    page.append(el('div', { class: 'admin-grid' },
      el('div', { class: 'card', id: 'grantCard' },
        el('div', { class: 'sec-title' }, el('h2', { text: T('منح صلاحية') })),
        el('div', { class: 'fields' },
          el('label', { class: 'f', style: 'grid-column:1/-1' }, T('البريد الإلكتروني'), em),
          el('label', { class: 'f', style: 'grid-column:1/-1' }, T('النطاق'), scope),
          el('label', { class: 'f' }, T('الصلاحية'), role)),
        el('div', { class: 'row', style: 'margin-top:12px' }, el('button', { class: 'btn primary', type: 'button', id: 'grantBtn', onclick: add }, T('منح الصلاحية')))),
      el('div', { class: 'card role-help' },
        el('div', { class: 'sec-title' }, el('h2', { text: T('أنواع الصلاحيات') })),
        el('div', { class: 'rh' }, el('span', { class: 'pill admin', text: T('أدمن ثانوي') }), el('p', { text: T('يدير الهاكاثونات ضمن نطاقه: الفرق والمحكّمين والمعايير والهوية وحالة التقييم وطلبات التعديل وإعلان الفائزين. لا يُنشئ هاكاثونات ولا يمنح صلاحيات ولا ينقل هاكاثوناً إلى برنامج آخر.') })),
        el('div', { class: 'rh' }, el('span', { class: 'pill viewer', text: T('مطّلع') }), el('p', { text: T('يرى الهاكاثونات ضمن نطاقه ونتائجها كاملة ويصدّر تقاريرها، دون أي تعديل، ولا تظهر له روابط المحكّمين الخاصة.') })),
        el('div', { class: 'rh' }, el('span', { class: 'pill super', text: T('منظّم رئيسي') }), el('p', { text: T('صلاحية كاملة على كل البرامج: ينشئ الهاكاثونات ويمنح الصلاحيات. يُضاف من بطاقة «المنظّمون الرئيسيون».') })),
        el('p', { class: 'small muted', style: 'margin:0', text: T('الدخول: لكل صاحب صلاحية رابط دخول شخصي يعمل على أي جهاز وفي كل مرة، ترسله له من زر 🔗 بجانب بريده. المنظّمون الرئيسيون يدخلون ببريدهم.') }))));
    if (acc.err) page.append(el('div', { class: 'notice warn' }, el('p', { text: T('تعذّر تحميل الصلاحيات: ') + acc.err })));
    page.append(superCard(acc.supers || [], reload));
    // Current grants, by program
    const q = (S.accessQ || '').trim().toLowerCase();
    const search = el('input', { type: 'search', id: 'accessSearch', placeholder: T('ابحث بالبريد أو البرنامج أو الهاكاثون'), 'aria-label': T('بحث') }); search.value = S.accessQ || '';
    search.addEventListener('input', () => { S.accessQ = search.value; render(); });
    const people = new Set([...acc.programs.map((p) => p.email), ...acc.events.map((x) => x.email)]);
    page.append(el('div', { class: 'dash-tools' }, el('h2', { class: 'sec-h', style: 'margin:0' }, T('الصلاحيات الحالية'), el('span', { class: 'muted small tnum', text: ' · ' + people.size + ' ' + T('شخص') })), search));
    const evById = new Map(a.events.map((x) => [x.id, x]));
    const match = (...xs) => !q || xs.some((v) => String(v || '').toLowerCase().includes(q));
    let shown = 0;
    const groups = [...programs, ''];
    for (const p of groups) {
      const pRows = acc.programs.filter((g) => g.program.trim().toLowerCase() === p.toLowerCase() && p && match(g.email, p));
      const evs = a.events.filter((x) => (x.program || '').trim().toLowerCase() === p.toLowerCase());
      const evBlocks = evs.map((x) => ({ x, rows: acc.events.filter((g) => g.event_id === x.id && match(g.email, x.name, p)) })).filter((b) => b.rows.length);
      if (!pRows.length && !evBlocks.length) continue;
      const card = el('div', { class: 'card access-group' }, el('div', { class: 'sec-title' }, el('h2', { text: p || T('بدون برنامج') }), p ? el('span', { class: 'small muted', text: evs.length + ' ' + T('هاكاثون') }) : null));
      if (pRows.length) {
        card.append(el('b', { class: 'bs-h', text: T('على البرنامج كاملاً') }));
        for (const g of pRows) { shown++; card.append(grantRow(g.email, g.role, null, (v) => API.updateProgramAccessRole(g.program, g.email, v), () => API.removeProgramAccess(g.program, g.email), reload)); }
      }
      for (const b of evBlocks) {
        card.append(el('b', { class: 'bs-h' }, T('هاكاثون: '), el('a', { href: '#admin/' + b.x.id, text: b.x.name })));
        for (const g of b.rows) { shown++; card.append(grantRow(g.email, g.role, null, (v) => API.updateEventAdminRole(g.event_id, g.email, v), () => API.removeEventAdmin(g.event_id, g.email), reload)); }
      }
      page.append(card);
    }
    const orphan = acc.events.filter((g) => !evById.has(g.event_id));
    if (!shown && !orphan.length) page.append(el('div', { class: 'card empty' }, el('h2', { text: q ? T('لا توجد نتائج مطابقة.') : T('لم تُمنح أي صلاحية بعد') }), q ? null : el('p', { text: T('استخدم نموذج «منح صلاحية» أعلاه.') })));
  }
  function eventCard(x, o) {
    const b = x.branding || {}, teams = Number(o.teams) || (x.teams || []).length, judges = Number(o.judges) || 0;
    const expected = teams * judges, got = Number(o.scores) || 0, pct = expected ? Math.min(100, got / expected * 100) : 0;
    const dirty = S.adminDirty && S.adminDraft && S.adminDraft.id === x.id;
    const logo = safeUrl(b.logo);
    const card = el('article', { class: 'ev-card', style: BR.isHex(b.primary) ? '--ev:' + b.primary : null },
      el('div', { class: 'ev-band', 'aria-hidden': 'true' }),
      el('div', { class: 'ev-top' },
        logo ? el('span', { class: 'ev-logo' }, el('img', { src: logo, alt: '' })) : el('span', { class: 'ev-logo ph', text: (x.name || '؟').trim().charAt(0) }),
        el('div', { class: 'ev-title' }, el('a', { href: '#admin/' + x.id }, el('b', { text: x.name })), el('span', { class: 'small muted', text: [x.city, fmtDate(x.event_date)].filter(Boolean).join(' · ') }))),
      el('div', { class: 'ev-pills' },
        el('span', { class: 'pill ' + (x.status || 'draft'), text: STATUS[x.status] || STATUS.draft }),
        el('span', { class: 'pill ' + (x.active === false ? '' : 'pub'), text: x.active === false ? T('غير منشور') : T('منشور') }),
        x.id === S.admin.current ? el('span', { class: 'pill', text: '★ ' + T('الافتراضي') }) : null,
        !S.isSuper && roleFor(x.id) ? el('span', { class: 'pill ' + roleFor(x.id), text: T(ROLE_LABEL[roleFor(x.id)]) }) : null,
        Number(o.requests) ? el('span', { class: 'pill req', text: T('طلبات تعديل: ') + o.requests }) : null,
        dirty ? el('span', { class: 'pill req', text: T('تعديلات غير محفوظة') }) : null),
      el('div', { class: 'ev-metrics' },
        el('span', {}, el('b', { class: 'tnum', text: String(teams) }), ' ', T('فريق')),
        el('span', {}, el('b', { class: 'tnum', text: String(judges) }), ' ', T('محكّم')),
        el('span', {}, el('b', { class: 'tnum', text: got + '/' + expected }), ' ', T('تقييمات'))),
      el('div', { class: 'bar', role: 'progressbar', 'aria-label': T('نسبة اكتمال التقييم'), 'aria-valuenow': String(Math.round(pct)), 'aria-valuemin': '0', 'aria-valuemax': '100' }, el('i', { style: 'width:' + pct + '%' })),
      el('div', { class: 'ev-actions' },
        el('a', { class: 'btn primary small', href: '#admin/' + x.id }, T('إدارة')),
        el('a', { class: 'btn small', href: '#live/' + x.id }, T('النتائج')),
        el('a', { class: 'btn small', href: '#winners/' + x.id }, T('الفائزون')),
        el('button', { class: 'btn ghost small', type: 'button', title: T('نسخ رابطي النتائج والفائزين'), onclick: () => copyText(T('النتائج المباشرة') + ': ' + siteBase() + '#live/' + x.id + '\n' + T('الفائزون') + ': ' + siteBase() + '#winners/' + x.id) }, T('نسخ الروابط')),
        S.isSuper ? el('button', { class: 'btn ghost small', type: 'button', onclick: () => { S.dupFrom = x; S.adminDraft = null; location.hash = 'admin/new'; } }, T('نسخ الإعدادات لهاكاثون جديد')) : null));
    return card;
  }
  function draftFrom(e) {
    const d = JSON.parse(JSON.stringify(e));
    d.judges = (S.admin.judges[e.id] || []).map((j) => ({ id: j.id, name: j.name, code: j.code, photo: j.photo || null }));
    d.removedJudges = [];
    return d;
  }
  function renderAdmin(root) {
    const page = el('section', { class: 'page', id: 'admin' });
    root.append(page);
    if (S.recovery) {
      if (S.user) return renderNewPassword(page);
      page.append(el('div', { class: 'card empty' }, el('h2', { text: T('جارٍ التحقق من رابط الاستعادة…') })));
      return;
    }
    if (!S.user) return renderLogin(page);
    if (S.setPwd && S.user.email && !S.user.is_anonymous) return renderNewPassword(page, S.setPwd !== 'change');
    // A device signed in by a personal link that no longer grants anything: show the reason and the normal sign-in
    if (!S.isAdmin && (S.user.is_anonymous || !S.user.email)) {
      if (!S.linkErr) S.linkErr = S.myEmail ? T('لم تعد لديك صلاحية على أي هاكاثون. تواصل مع المنظّم الرئيسي.') : T('هذا الرابط غير صالح أو جُدّد. اطلب رابطك الجديد من المنظّم الرئيسي.');
      return renderLogin(page);
    }
    if (!S.isAdmin) {
      page.append(el('div', { class: 'card empty' }, el('h2', { text: T('حسابك ليس ضمن المنظّمين') }),
        el('p', { text: T('سجّلت الدخول بالبريد ') + (S.myEmail || S.user.email || '') + T('. اطلب من المنظّم الرئيسي إضافة بريدك مسؤولاً عن الهاكاثون الخاص بك.') }),
        el('button', { class: 'btn', type: 'button', onclick: async () => { await API.signOut(); await refreshAuth(); render(); } }, T('تسجيل الخروج'))));
      return;
    }
    const a = S.admin;
    if (!S.eventId) {
      if (S.isSuper) return renderDashboard(page);
      if (a.events.length === 1) { location.replace('#admin/' + a.events[0].id); return; }
      return renderMyEvents(page);
    }
    if (S.eventId === 'access') {
      if (S.isSuper) return renderAccess(page);
      page.append(el('div', { class: 'card empty' }, el('h2', { text: T('صفحة الصلاحيات للمنظّم الرئيسي فقط') }), el('a', { class: 'btn', href: '#admin' }, T('→ هاكاثوناتك'))));
      return;
    }
    if (S.eventId === 'new' && !S.isSuper) {
      page.append(el('div', { class: 'card empty' }, el('h2', { text: T('إنشاء الهاكاثونات للمنظّم الرئيسي فقط') }), el('a', { class: 'btn', href: '#admin' }, T('→ هاكاثوناتك'))));
      return;
    }
    const e = isUuid(S.eventId) ? a.events.find((x) => x.id === S.eventId) || null : null;
    if (isUuid(S.eventId) && !e) {
      page.append(el('div', { class: 'card empty' }, el('h2', { text: S.loaded ? T('لم يُعثر على هذا الهاكاثون أو ليست لديك صلاحية إدارته') : T('جارٍ التحميل…') }), el('a', { class: 'btn', href: '#admin' }, S.isSuper ? T('→ كل البرامج') : T('→ هاكاثوناتك'))));
      return;
    }
    if (!S.adminDraft || (S.adminDraft.id || 'new') !== S.eventId) { S.adminDraft = e ? draftFrom(e) : (S.dupFrom ? dupEvent(S.dupFrom) : blankEvent()); S.adminDirty = !e; S.dupFrom = null; }
    const d = S.adminDraft;
    if (!d.branding || typeof d.branding !== 'object') d.branding = {};
    const mark = () => { S.adminDirty = true; updateSaveBar(); };

    page.append(el('div', { class: 'page-head' },
      el('div', {}, S.isSuper ? null : el('span', { class: 'back-link role-tag ' + (roleFor(d.id) || ''), text: roleFor(d.id) === 'viewer' ? T('صلاحيتك: اطلاع فقط') : T('صلاحيتك: إدارة هذا الهاكاثون') }), el('h1', { text: d.id ? d.name || T('إدارة الهاكاثون') : T('هاكاثون جديد') }), el('p', { class: 'lead', text: T('حدّد المعايير والأوزان والمشاريع والمحكّمين وهوية البرنامج، ثم افتح باب التقييم.') })),
      el('div', { class: 'row' },
        d.id ? el('a', { class: 'btn', href: '#live/' + d.id }, T('شاشة النتائج')) : null,
        d.id ? el('a', { class: 'btn', href: '#winners/' + d.id }, T('شاشة الفائزين')) : null,
        pwdBtn(), el('button', { class: 'btn ghost', type: 'button', onclick: async () => { await API.signOut(); S.adminDraft = null; S.adminDirty = false; await refreshAuth(); render(); } }, T('خروج')))));

    const reqs = (e && a.requests[e.id]) || [];
    if (reqs.length) {
      const tmap = teamsById(e);
      const list = el('div', { class: 'req-list' });
      for (const r of reqs) {
        const tm = tmap.get(r.team_id) || { name: r.team_id };
        list.append(el('div', { class: 'req-row' },
          teamLogo(tm),
          el('div', { class: 'req-text' },
            el('b', { text: r.judge_name + T(' يطلب تعديل تقييم ') + tm.name }),
            el('span', { class: 'small muted', text: [tm.no != null ? T('فريق ') + tm.no : '', r.request_note ? T('السبب: ') + r.request_note : ''].filter(Boolean).join(' · ') || T('بدون سبب مذكور') })),
          el('div', { class: 'row', style: 'gap:6px' },
            el('button', { class: 'btn primary small', type: 'button', onclick: () => resolveEdit(r.id, true) }, T('موافقة')),
            el('button', { class: 'btn small', type: 'button', onclick: () => resolveEdit(r.id, false) }, T('رفض')))));
      }
      page.append(el('div', { class: 'card req-card', id: 'editRequests' },
        el('div', { class: 'sec-title' }, el('h2', { text: T('طلبات تعديل التقييم (') + reqs.length + ')' }),
          el('span', { class: 'small muted', text: T('الموافقة تفتح تقييم الفريق لهذا المحكّم مرة واحدة، ويُقفل بعد حفظه') })),
        list));
    }

    const grid = el('div', { class: 'admin-grid' });
    const left = el('div', { class: 'stack' }), right = el('div', { class: 'stack' });
    grid.append(left, right); page.append(grid);

    // Basic info
    const fName = el('input', { type: 'text', id: 'evName', placeholder: T('مثال: جادة ثون مكة المكرمة') }); fName.value = d.name;
    const progs = [...new Set(a.events.map((x) => (x.program || '').trim()).filter(Boolean))];
    const fProg = el('input', { type: 'text', id: 'evProgram', list: 'programList', disabled: !S.isSuper, title: S.isSuper ? null : T('تغيير البرنامج للمنظّم الرئيسي فقط'), placeholder: T('مثال: جادة ثون، برنامج الريادة…') }); fProg.value = d.program || '';
    fProg.addEventListener('input', () => { d.program = fProg.value; mark(); });
    const progList = el('datalist', { id: 'programList' }, progs.map((p) => el('option', { value: p })));
    fName.addEventListener('input', () => { d.name = fName.value; mark(); });
    const fCity = el('input', { type: 'text', id: 'evCity', placeholder: T('المدينة أو الفرع') }); fCity.value = d.city || '';
    fCity.addEventListener('input', () => { d.city = fCity.value; mark(); });
    const fDate = el('input', { type: 'date', id: 'evDate' }); fDate.value = d.event_date || '';
    fDate.addEventListener('change', () => { d.event_date = fDate.value || null; mark(); });
    const fScale = el('select', { id: 'evScale' }, ...[5, 10].map((n) => el('option', { value: String(n), text: T('من 1 إلى ') + n, selected: Number(d.scale) === n })));
    fScale.addEventListener('change', () => { d.scale = Number(fScale.value); mark(); });
    left.append(el('div', { class: 'card' },
      el('div', { class: 'sec-title' }, el('h2', { text: d.id ? T('بيانات الهاكاثون') : T('هاكاثون جديد') })),
      el('div', { class: 'fields' },
        el('label', { class: 'f', style: 'grid-column:1/-1' }, T('اسم الهاكاثون'), fName),
        el('label', { class: 'f', style: 'grid-column:1/-1' }, T('البرنامج (لتجميع الهاكاثونات في اللوحة)'), fProg, progList),
        el('label', { class: 'f' }, T('المدينة'), fCity),
        el('label', { class: 'f' }, T('التاريخ'), fDate),
        el('label', { class: 'f' }, T('مقياس التقييم'), fScale))));

    // Program identity: logos, guide file and colours (applied to every screen of this hackathon)
    left.append(brandCard(d, mark));

    // Criteria
    const sumEl = el('span', { class: 'weight-sum' });
    const updSum = () => { const s = d.criteria.reduce((x, c) => x + Number(c.weight || 0), 0); sumEl.textContent = T('مجموع الأوزان: ') + s + '%'; sumEl.classList.toggle('bad', s !== 100); };
    const cl = el('div', { class: 'list-edit' });
    d.criteria.forEach((c, i) => {
      const lab = el('input', { type: 'text', id: 'crit-l-' + i, 'aria-label': T('اسم المعيار'), placeholder: T('اسم المعيار') }); lab.value = c.label;
      lab.addEventListener('input', () => { c.label = lab.value; mark(); });
      const wt = el('input', { type: 'number', id: 'crit-w-' + i, min: '0', max: '100', 'aria-label': T('الوزن %') }); wt.value = c.weight;
      wt.addEventListener('input', () => { c.weight = Number(wt.value) || 0; updSum(); mark(); });
      const ds = el('textarea', { id: 'crit-d-' + i, 'aria-label': T('وصف المعيار'), placeholder: T('وصف يساعد المحكّم على فهم المعيار') }); ds.value = c.desc || '';
      ds.addEventListener('input', () => { c.desc = ds.value; mark(); });
      cl.append(el('div', { class: 'crit-row' }, lab, wt,
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': T('حذف المعيار'), disabled: d.criteria.length <= 1, onclick: () => { d.criteria.splice(i, 1); mark(); render(); } }, '✕'), ds));
    });
    left.append(el('div', { class: 'card' },
      el('div', { class: 'sec-title' }, el('h2', { text: T('معايير التقييم وأوزانها') }), sumEl), cl,
      el('div', { class: 'row', style: 'margin-top:10px' },
        el('button', { class: 'btn ghost', type: 'button', onclick: () => { d.criteria.push({ key: 'c' + Date.now().toString(36), label: '', desc: '', weight: 0 }); mark(); render(); } }, T('+ إضافة معيار')),
        el('button', { class: 'btn ghost', type: 'button', onclick: () => { const n = d.criteria.length, base = Math.floor(100 / n); d.criteria.forEach((c, i) => { c.weight = base + (i < 100 - base * n ? 1 : 0); }); mark(); render(); } }, T('توزيع الأوزان بالتساوي'))),
      d.id ? el('p', { class: 'small muted', style: 'margin:10px 0 0', text: T('تغيير المعايير بعد بدء التقييم يجعل التقييمات السابقة غير مكتملة حتى يعيدها المحكّمون.') }) : null));
    updSum();

    // Teams: number, logo and name
    const tl = el('div', { class: 'list-edit' });
    const nextNo = () => d.teams.reduce((m, t, i) => Math.max(m, Number(teamNo(t, i)) || 0), 0) + 1;
    d.teams.forEach((t, i) => {
      if (t.number == null) t.number = i + 1;
      const num = el('input', { type: 'number', id: 'teamno-' + t.id, min: '0', class: 'tnum', 'aria-label': T('رقم الفريق') }); num.value = t.number;
      num.addEventListener('input', () => { t.number = num.value === '' ? '' : Number(num.value); mark(); });
      const inp = el('input', { type: 'text', id: 'team-' + t.id, 'aria-label': T('اسم الفريق ') + (i + 1), placeholder: T('اسم الفريق') }); inp.value = t.name;
      inp.addEventListener('input', () => { t.name = inp.value; mark(); });
      const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', hidden: true, id: 'logo-' + t.id });
      const logoBtn = el('button', { class: 'logo-btn', type: 'button', title: t.logo ? T('تغيير الشعار') : T('إضافة شعار'), 'aria-label': t.logo ? T('تغيير شعار ') + t.name : T('إضافة شعار ') + t.name, onclick: () => file.click() }, teamLogo(t), el('span', { class: 'logo-plus', text: t.logo ? '✎' : '+' }));
      file.addEventListener('change', async () => {
        const f = file.files && file.files[0]; if (!f) return;
        logoBtn.disabled = true; logoBtn.classList.add('busy');
        try {
          const blob = await shrinkImage(f);
          const ext = blob.type === 'image/webp' ? 'webp' : 'png';
          t.logo = await API.uploadLogo((d.id || 'new') + '/' + t.id + '-' + Date.now() + '.' + ext, blob);
          mark(); render(); toast(T('أُضيف الشعار، اضغط حفظ لاعتماده'));
        } catch (err) {
          const m = errCode(err);
          toast(m === 'type' ? T('اختر صورة PNG أو JPG أو WebP أو SVG') : m === 'size' ? T('الصورة كبيرة جداً (الحد 8 ميجابايت)') : /bucket|not found/i.test(m) ? T('مجلد الشعارات غير مُعدّ في قاعدة البيانات بعد') : T('تعذّر رفع الشعار: ') + m);
          logoBtn.disabled = false; logoBtn.classList.remove('busy');
        }
      });
      tl.append(el('div', { class: 'le-row team' }, num, logoBtn, file, inp,
        t.logo ? el('button', { class: 'icon-btn', type: 'button', title: T('إزالة الشعار'), 'aria-label': T('إزالة الشعار'), onclick: () => { t.logo = null; mark(); render(); } }, '⌫') : el('span'),
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': T('حذف الفريق'), onclick: () => { d.teams.splice(i, 1); S.newTeam = null; mark(); render(); } }, '✕')));
    });
    // Add-project form: team number, team name, logo
    if (!S.newTeam || S.newTeam.for !== (d.id || 'new')) S.newTeam = { for: d.id || 'new', number: '', name: '', logo: null, busy: false };
    const nt = S.newTeam;
    if (nt.number === '' || nt.number == null) nt.number = nextNo();
    const ntNum = el('input', { type: 'number', id: 'newTeamNo', min: '0', class: 'tnum', 'aria-label': T('رقم الفريق') }); ntNum.value = nt.number;
    ntNum.addEventListener('input', () => { nt.number = ntNum.value === '' ? '' : Number(ntNum.value); });
    const ntName = el('input', { type: 'text', id: 'newTeamName', placeholder: T('مثال: فريق أثر'), 'aria-label': T('اسم الفريق') }); ntName.value = nt.name;
    ntName.addEventListener('input', () => { nt.name = ntName.value; });
    const ntFile = el('input', { type: 'file', id: 'newTeamLogo', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', hidden: true });
    const ntLogoBtn = el('button', { class: 'btn upload-btn' + (nt.busy ? ' busy' : ''), type: 'button', disabled: nt.busy, onclick: () => ntFile.click() },
      nt.logo ? teamLogo({ logo: nt.logo, name: nt.name }) : null,
      nt.busy ? T('جارٍ الرفع…') : nt.logo ? T('تغيير الشعار') : T('رفع الشعار'));
    ntFile.addEventListener('change', async () => {
      const f = ntFile.files && ntFile.files[0]; if (!f) return;
      nt.busy = true; render();
      try {
        const blob = await shrinkImage(f);
        nt.logo = await API.uploadLogo((d.id || 'new') + '/new-' + Date.now() + '.' + (blob.type === 'image/webp' ? 'webp' : 'png'), blob);
      } catch (err) {
        const m = errCode(err);
        toast(m === 'type' ? T('اختر صورة PNG أو JPG أو WebP أو SVG') : m === 'size' ? T('الصورة كبيرة جداً (الحد 8 ميجابايت)') : T('تعذّر رفع الشعار: ') + m);
      }
      nt.busy = false; render();
      const n = document.getElementById('newTeamName'); if (n && !n.value) n.focus();
    });
    const addTeam = () => {
      const name = (nt.name || '').trim();
      if (!name) { toast(T('اكتب اسم الفريق')); ntName.focus(); return; }
      if (nt.busy) { toast(T('انتظر حتى يكتمل رفع الشعار')); return; }
      const number = nt.number === '' ? nextNo() : Number(nt.number);
      if (d.teams.some((t, i) => Number(teamNo(t, i)) === number)) { toast(T('رقم الفريق ') + number + T(' مستخدم لفريق آخر')); ntNum.focus(); return; }
      d.teams.push({ id: 't' + Date.now().toString(36), name, number, logo: nt.logo || null });
      S.newTeam = { for: d.id || 'new', number: '', name: '', logo: null, busy: false };
      mark(); render();
      const n = document.getElementById('newTeamName'); if (n) n.focus();
    };
    ntName.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); addTeam(); } });
    const addBox = el('div', { class: 'add-team', id: 'addTeamBox' },
      el('div', { class: 'add-team-grid' },
        el('label', { class: 'f' }, T('رقم الفريق'), ntNum),
        el('label', { class: 'f' }, T('اسم الفريق'), ntName),
        el('div', { class: 'f' }, el('span', { text: T('الشعار') }), ntLogoBtn, ntFile)),
      el('button', { class: 'btn primary', type: 'button', id: 'addTeamBtn', onclick: addTeam }, T('+ إضافة الفريق')));

    const bulk = el('textarea', { id: 'teamsBulk', rows: '3', placeholder: T('اسم في كل سطر') });
    right.append(el('div', { class: 'card' },
      el('div', { class: 'sec-title' }, el('h2', { text: T('الفرق المشاركة') }), el('span', { class: 'small muted tnum', text: d.teams.length + T(' فريقاً') })),
      addBox,
      d.teams.length ? el('div', { class: 'le-head team small muted' }, el('span', { text: T('رقم الفريق') }), el('span', { text: T('الشعار') }), el('span', { text: T('اسم الفريق') })) : el('p', { class: 'small muted', style: 'margin:12px 0 0', text: T('لم تُضف فرق بعد. املأ الخانات أعلاه واضغط «إضافة الفريق».') }),
      tl,
      el('details', { class: 'bulk-add' }, el('summary', { text: T('إضافة عدة فرق دفعة واحدة (بالأسماء فقط)') }),
        el('div', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:10px' }, bulk,
          el('div', { class: 'row' }, el('button', { class: 'btn', type: 'button', onclick: () => {
            const names = bulk.value.split('\n').map((x) => x.trim()).filter(Boolean);
            let n = nextNo();
            names.forEach((nm, k) => d.teams.push({ id: 't' + Date.now().toString(36) + k, name: nm, number: n++, logo: null }));
            if (names.length) { S.newTeam = null; mark(); render(); }
          } }, T('إضافة الأسماء'))))),
      el('p', { class: 'small muted', style: 'margin:12px 0 0', text: T('يمكنك تعديل أي رقم أو اسم أو شعار في القائمة. تعديل الفريق لا يمس درجاته؛ حذفه يخفي درجاته من النتائج. لا تنس الضغط على حفظ.') })));

    // Judges
    const progress = new Map(((e && a.results[e.id] && a.results[e.id].judges) || []).map((j) => [j.name, j.count]));
    const countIn = el('input', { type: 'number', id: 'judgeCount', min: '0', max: '60', style: 'width:84px', 'aria-label': T('عدد المحكّمين') });
    countIn.value = d.judges.length;
    countIn.addEventListener('change', () => {
      const n = Math.max(0, Math.min(60, Math.round(Number(countIn.value) || 0)));
      while (d.judges.length < n) d.judges.push({ id: null, name: '' });
      while (d.judges.length > n) { const r = d.judges.pop(); if (r.id) d.removedJudges.push(r.id); }
      mark(); render();
    });
    const jl = el('div', { class: 'list-edit' });
    d.judges.forEach((j, i) => {
      const inp = el('input', { type: 'text', id: 'judge-' + i, placeholder: T('اسم المحكّم ') + (i + 1), 'aria-label': T('اسم المحكّم ') + (i + 1) }); inp.value = j.name;
      inp.addEventListener('input', () => { j.name = inp.value; mark(); });
      const c = j.id ? (progress.get(j.name) || 0) : null;
      const pFile = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, id: 'jphoto-' + i });
      const pBtn = el('button', { class: 'logo-btn round', type: 'button', id: 'jphotoBtn-' + i, title: j.photo ? T('تغيير الصورة') : T('إضافة صورة المحكّم'), 'aria-label': (j.photo ? T('تغيير صورة ') : T('إضافة صورة ')) + (j.name || ''), onclick: () => pFile.click() }, judgeAvatar(j), el('span', { class: 'logo-plus', text: j.photo ? '✎' : '+' }));
      pFile.addEventListener('change', async () => {
        const f = pFile.files && pFile.files[0]; if (!f) return;
        pBtn.disabled = true; pBtn.classList.add('busy');
        try {
          const blob = await shrinkImage(f);
          j.photo = await API.uploadLogo('judges/' + (d.id || 'new') + '/' + (j.id || 'n' + i) + '-' + Date.now() + '.' + (blob.type === 'image/webp' ? 'webp' : 'png'), blob);
          mark(); render(); toast(T('أُضيفت الصورة، اضغط حفظ لاعتمادها'));
        } catch (err) {
          const m = errCode(err);
          toast(m === 'type' ? T('اختر صورة PNG أو JPG أو WebP أو SVG') : m === 'size' ? T('الصورة كبيرة جداً (الحد 8 ميجابايت)') : T('تعذّر رفع الصورة: ') + m);
          pBtn.disabled = false; pBtn.classList.remove('busy');
        }
      });
      jl.append(el('div', { class: 'le-row judge' },
        el('span', { class: 'idx', text: String(i + 1) }), pBtn, pFile, inp,
        el('span', { class: 'small muted tnum jstat', style: 'white-space:nowrap', text: c == null ? T('جديد') : T('قيّم ') + c + '/' + ((e && e.teams.length) || 0) }),
        j.code ? el('button', { class: 'btn ghost small', type: 'button', onclick: () => copyText(judgeLink(j.code)) }, T('نسخ رابطه')) : el('span', { class: 'small muted', text: j.id ? '' : T('احفظ لإنشاء رابطه') }),
        el('button', { class: 'icon-btn', type: 'button', 'aria-label': T('حذف المحكّم'), onclick: () => { const r = d.judges.splice(i, 1)[0]; if (r.id) d.removedJudges.push(r.id); mark(); render(); } }, '✕')));
    });
    if (!d.judges.length) jl.append(el('p', { class: 'muted small', style: 'margin:0', text: T('لا يوجد محكّمون بعد. حدّد العدد أو أضف الأسماء.') }));
    const jBulk = el('textarea', { id: 'judgesBulk', rows: '2', placeholder: T('أضف عدة أسماء دفعة واحدة: اسم في كل سطر') });
    const jCard = el('div', { class: 'card', id: 'judgesCard' },
      el('div', { class: 'sec-title' }, el('h2', { text: T('لجنة التحكيم') }), el('label', { class: 'row small muted', style: 'gap:8px' }, T('عدد المحكّمين'), countIn)),
      jl,
      el('div', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:12px' },
        el('div', { class: 'row' }, el('button', { class: 'btn ghost', type: 'button', onclick: () => { d.judges.push({ id: null, name: '' }); mark(); render(); const ins = document.querySelectorAll('#judgesCard .le-row input'); if (ins.length) ins[ins.length - 1].focus(); } }, T('+ إضافة محكّم'))),
        jBulk,
        el('div', { class: 'row' }, el('button', { class: 'btn', type: 'button', onclick: () => {
          const names = jBulk.value.split('\n').map((x) => x.trim()).filter(Boolean);
          const empties = d.judges.filter((j) => !j.name.trim());
          names.forEach((n) => { if (empties.length) empties.shift().name = n; else d.judges.push({ id: null, name: n }); });
          if (names.length) { mark(); render(); }
        } }, T('إضافة الأسماء')))));
    const saved = (S.admin.judges[d.id] || []).filter((j) => j.code);
    if (d.id && saved.length) jCard.append(el('div', { class: 'row', style: 'margin-top:12px' },
      el('button', { class: 'btn', type: 'button', onclick: () => copyText(saved.map((j) => j.name + ': ' + judgeLink(j.code)).join('\n')) }, T('نسخ روابط جميع المحكّمين'))));
    if (e && a.results[e.id]) {
      const listed = new Set((S.admin.judges[e.id] || []).map((j) => j.name));
      const extra = a.results[e.id].judges.filter((j) => !listed.has(j.name) && j.count > 0);
      if (extra.length) jCard.append(el('div', { class: 'notice warn', style: 'margin-top:12px' }, el('p', { text: T('تقييمات محفوظة لمحكّمين حُذفوا من القائمة وما زالت تُحتسب: ') + extra.map((j) => j.name + ' (' + j.count + ')').join(T('، ')) + '.' })));
    }
    jCard.append(el('p', { class: 'small muted', style: 'margin:12px 0 0', text: T('لكل محكّم رابط خاص باسمه؛ أرسله له ليقيّم مباشرة دون تسجيل دخول. أضف صورته بالضغط على الدائرة بجانب اسمه لتظهر في صفحة الترحيب به. تصحيح اسم المحكّم يبقي رابطه وتقييماته، وحذفه يلغي رابطه مع بقاء تقييماته محسوبة.') }));
    right.append(jCard);

    // Access for this hackathon (main organizer only)
    if (S.isSuper && d.id) right.append(eventAccessCard(d.id, (e && e.program) || ''));

    // Status
    const stSel = el('select', { id: 'evStatus' }, ...Object.entries(STATUS).map(([k, v]) => el('option', { value: k, text: v, selected: d.status === k })));
    stSel.addEventListener('change', () => { d.status = stSel.value; mark(); });
    const wcSel = el('select', { id: 'winnersCount' }, ...[3, 5, 7].map((n) => el('option', { value: String(n), text: T('أعلى ') + n + T(' فرق'), selected: winnersOf(d) === n })));
    wcSel.addEventListener('change', () => { d.winners_count = Number(wcSel.value); mark(); });
    const lv = el('input', { type: 'checkbox', id: 'liveVisible' }); lv.checked = d.live_visible !== false;
    lv.addEventListener('change', () => { d.live_visible = lv.checked; mark(); });
    const av = el('input', { type: 'checkbox', id: 'evActive' }); av.checked = d.active !== false;
    av.addEventListener('change', () => { d.active = av.checked; mark(); });
    right.append(el('div', { class: 'card', style: 'display:flex;flex-direction:column;gap:12px' },
      el('div', { class: 'sec-title' }, el('h2', { text: T('حالة التقييم والعرض') })),
      el('label', { class: 'f' }, T('حالة التقييم'), stSel),
      el('label', { class: 'f' }, T('عدد الفائزين'), wcSel),
      el('label', { class: 'switch' }, av, T('منشور: شاشتا النتائج والفائزين متاحتان عبر روابطهما')),
      el('label', { class: 'switch' }, lv, T('إظهار الترتيب للجمهور في صفحة النتائج المباشرة'))));

    // Save bar
    const note = el('span', { class: 'small muted', id: 'dirtyNote' });
    const discard = el('button', { class: 'btn ghost', type: 'button', id: 'discardEvent', onclick: () => { S.adminDraft = null; S.adminDirty = false; render(); } }, T('تجاهل التعديلات'));
    page.append(el('div', { class: 'card row', id: 'saveBar', style: 'justify-content:space-between' }, note,
      el('div', { class: 'row' }, discard,
        S.isSuper && d.id && a.current !== d.id ? el('button', { class: 'btn', type: 'button', onclick: () => setCurrent(d.id) }, T('جعله الافتراضي للروابط العامة')) : null,
        el('button', { class: 'btn primary', type: 'button', id: 'saveEvent', onclick: () => saveEvent(d) }, d.id ? T('حفظ التعديلات') : T('إنشاء الهاكاثون')))));
    function updateSaveBar() {
      note.textContent = S.adminDirty ? T('لديك تعديلات غير محفوظة') : (d.id ? T('كل التعديلات محفوظة') : '');
      discard.hidden = !S.adminDirty;
    }
    updateSaveBar();

    // Export + links
    const ex = el('div', { class: 'card', style: 'display:flex;flex-direction:column;gap:12px' }, el('div', { class: 'sec-title' }, el('h2', { text: T('التصدير والروابط') })));
    if (e && d.id) ex.append(el('div', { class: 'row' },
      el('button', { class: 'btn ro-ok', type: 'button', onclick: () => exportCsv(e, 'ranking') }, T('تنزيل الترتيب (CSV)')),
      el('button', { class: 'btn ro-ok', type: 'button', onclick: () => exportCsv(e, 'raw') }, T('تنزيل كل التقييمات (CSV)'))));
    ex.append(el('div', { class: 'link-box' },
      el('span', { text: T('شاشة القاعة (النتائج المباشرة):') }), el('code', { text: d.id ? siteBase() + '#live/' + d.id : T('تظهر بعد الحفظ') }),
      el('span', { text: T('شاشة إعلان الفائزين:') }), el('code', { text: d.id ? siteBase() + '#winners/' + d.id : T('تظهر بعد الحفظ') }),
      el('span', { class: 'muted', text: T('لكل هاكاثون روابطه الخاصة، فيمكن تشغيل أكثر من هاكاثون في الوقت نفسه. روابط المحكّمين في قسم لجنة التحكيم أعلاه.') })));
    page.append(ex);

    // View-only members: everything visible, nothing editable (the database refuses edits as well).
    if (d.id && roleFor(d.id) === 'viewer') {
      page.querySelectorAll('input, select, textarea, button:not(.ro-ok)').forEach((n) => { n.disabled = true; });
      page.querySelectorAll('.icon-btn, #saveBar, details.bulk-add, #addTeamBox, .logo-plus').forEach((n) => { n.hidden = true; });
      const head = page.querySelector('.page-head');
      if (head) head.after(el('div', { class: 'notice' }, el('p', { text: T('لديك صلاحية اطلاع على هذا الهاكاثون: ترى بياناته ونتائجه وتصدّر تقاريره، دون تعديل. روابط المحكّمين الخاصة لا تظهر لك.') })));
    }
  }

  function cleanBrand(b) {
    b = b || {};
    const o = {};
    if ((b.title || '').trim()) o.title = b.title.trim().slice(0, 80);
    if (safeUrl(b.logo)) o.logo = b.logo;
    const ps = (b.partners || []).map(safeUrl).filter(Boolean).slice(0, 8); if (ps.length) o.partners = ps;
    if (safeUrl(b.guide)) { o.guide = b.guide; o.guide_name = String(b.guide_name || '').slice(0, 120); }
    if (BR.isHex(b.primary)) o.primary = b.primary.toUpperCase();
    if (BR.isHex(b.secondary)) o.secondary = b.secondary.toUpperCase();
    const pal = (b.palette || []).filter((c) => BR.isHex(c)).slice(0, 8); if (pal.length) o.palette = pal;
    return o;
  }
  async function saveEvent(d) {
    if (!d.name.trim()) { toast(T('اكتب اسم الهاكاثون أولاً')); return; }
    if (d.criteria.some((c) => !c.label.trim())) { toast(T('اكتب اسم كل معيار')); return; }
    if (d.criteria.reduce((a, c) => a + Number(c.weight || 0), 0) !== 100) { toast(T('مجموع الأوزان يجب أن يكون 100%')); return; }
    const btn = $('#saveEvent'); if (btn) btn.disabled = true;
    const row = {
      name: d.name.trim(), city: (d.city || '').trim(), event_date: d.event_date || null, scale: Number(d.scale) || 5,
      status: d.status, live_visible: d.live_visible !== false, winners_count: winnersOf(d),
      branding: cleanBrand(d.branding), program: (d.program || '').trim().slice(0, 80), active: d.active !== false,
      criteria: d.criteria.map((c) => ({ key: c.key, label: c.label.trim(), desc: (c.desc || '').trim(), weight: Number(c.weight) || 0 })),
      teams: d.teams.filter((t) => t.name.trim()).map((t, i) => ({ id: t.id, name: t.name.trim(), number: (t.number === '' || t.number == null) ? i + 1 : Number(t.number), logo: t.logo || null }))
    };
    try {
      let id = d.id;
      if (id) { const cur = S.admin.events.find((x) => x.id === id); await API.updateEvent(id, cur && Number(cur.reveal) > row.winners_count ? { ...row, reveal: row.winners_count } : row); }
      else { const created = await API.createEvent(row); id = created.id; }
      const judges = d.judges.filter((j) => j.name.trim()).map((j, i) => ({ id: j.id, name: j.name.trim(), position: i, photo: j.photo || null }));
      const removed = (d.removedJudges || []).concat(d.judges.filter((j) => j.id && !j.name.trim()).map((j) => j.id));
      await API.syncJudges(id, judges, removed);
      if (!d.id && !S.admin.current) await API.setCurrent(id);
      S.admin.viewId = id; S.adminDraft = null; S.adminDirty = false;
      if (!d.id) { S.eventId = id; try { history.replaceState(null, '', '#admin/' + id); } catch {} }
      await loadAdmin(true); await loadPublic();
      toast(d.id ? T('حُفظت التعديلات') : T('أُنشئ الهاكاثون'));
      render();
    } catch (err) { console.warn(err); toast(T('تعذّر الحفظ: ') + errCode(err)); if (btn) btn.disabled = false; }
  }
  async function resolveEdit(scoreId, approve) {
    try {
      await API.resolveEdit(scoreId, approve);
      toast(approve ? T('تمت الموافقة؛ يستطيع المحكّم التعديل الآن') : T('رُفض الطلب'));
      await loadAdmin(false); render();
    } catch (err) { toast(T('تعذّر التحديث: ') + errCode(err)); }
  }
  async function patchEvent(id, patch) {
    try { await API.updateEvent(id, patch); await loadAdmin(false); await loadPublic(); render(); }
    catch (err) { toast(T('تعذّر التحديث: ') + errCode(err)); }
  }
  async function setCurrent(id) {
    try { await API.setCurrent(id); await loadAdmin(false); await loadPublic(); toast(T('أصبح الافتراضي للروابط العامة')); render(); }
    catch (err) { toast(T('تعذّر التحديث: ') + errCode(err)); }
  }
  async function exportCsv(e, kind) {
    const q = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    let rows;
    try {
      if (kind === 'ranking') {
        const R = S.admin.results[e.id] || await API.eventResults(e.id);
        const notes = tieNotes(R.rows || []);
        const tmx = teamsById(e);
        rows = [[T('المركز'), T('رقم الفريق'), T('المشروع'), T('الدرجة من 100'), ...e.criteria.map((c) => c.label + T(' (متوسط)')), T('جدير بالفوز'), T('عدد التقييمات'), T('ملاحظة')]];
        for (const r of R.rows || []) rows.push([r.rank, (tmx.get(r.id) || {}).no ?? '', r.name, r.score, ...e.criteria.map((c) => fmt(r.per && r.per[c.key], 2)), r.yes, r.n, notes[r.id] || '']);
      } else {
        const raw = await API.rawScores(e.id);
        const tname = new Map(e.teams.map((t) => [t.id, t.name]));
        rows = [[T('المحكّم'), T('المشروع'), ...e.criteria.map((c) => c.label), T('جدير بالفوز'), T('ملاحظة'), T('وقت الحفظ')]];
        for (const s of raw || []) rows.push([s.judge_name, tname.get(s.team_id) || s.team_id, ...e.criteria.map((c) => (s.vals || {})[c.key] ?? ''), s.worthy ? T('نعم') : T('لا'), s.note || '', s.updated_at || '']);
      }
      downloadFile((e.name || 'hackathon') + (kind === 'ranking' ? T(' - الترتيب') : T(' - التقييمات')) + '.csv', '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'));
    } catch (err) { toast(T('تعذّر التصدير: ') + errCode(err)); }
  }

  function noEvent() {
    return el('div', { class: 'card empty' },
      el('h2', { text: !S.loaded ? T('جارٍ التحميل…') : S.pubErr ? T('تعذّر الاتصال بقاعدة البيانات') : T('لا يوجد هاكاثون نشط حالياً') }),
      S.loaded && !S.pubErr ? el('p', { text: S.isAdmin ? T('أنشئ أول هاكاثون من صفحة الإدارة.') : T('سيظهر هنا عندما يفعّله المنظّم.') }) : null,
      S.loaded && S.isAdmin ? el('a', { class: 'btn primary', href: '#admin' }, T('الانتقال إلى الإدارة')) : null);
  }
  function notConfigured(root) {
    root.append(el('section', { class: 'page' }, el('div', { class: 'card empty' },
      el('h2', { text: T('المنصة غير مرتبطة بقاعدة البيانات بعد') }),
      el('p', { text: T('افتح الملف config.js وضع فيه رابط مشروع Supabase ومفتاح anon، كما في دليل الإعداد (README).') }))));
  }

  // ---------- render & routing ----------
  function render(fromData) {
    const main = $('#main');
    if (fromData === true) {
      if (S.route === 'admin' && S.adminDirty && main.querySelector('#admin')) { renderHeader(); return; }
      const ae = document.activeElement;
      if (S.route === 'judge' && (S.dragging || (ae && ae.tagName === 'TEXTAREA' && ae.closest('#scoreForm')))) { S.deferred = true; return; }
      if (S.route === 'admin' && ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) && main.contains(ae)) { renderHeader(); return; }
    }
    const keepY = window.scrollY;
    const active = document.activeElement && document.activeElement.id;
    renderHeader();
    main.replaceChildren();
    if (!API.configured) notConfigured(main);
    else if (S.route === 'live') renderLive(main);
    else if (S.route === 'winners') renderWinners(main);
    else if (S.route === 'admin') renderAdmin(main);
    else renderJudge(main);
    if (active) { const n = document.getElementById(active); if (n) n.focus({ preventScroll: true }); }
    window.scrollTo(0, keepY);
  }
  // A team member opens their personal link: sign this device in and bind it to their email
  async function openAccessLink(token) {
    try { history.replaceState(null, '', location.pathname + location.search + '#admin'); } catch {}
    S.route = 'admin'; S.eventId = null; S.linkErr = null;
    const main = document.getElementById('main'); if (main) main.replaceChildren(el('section', { class: 'page' }, el('div', { class: 'card empty' }, el('h2', { text: T('جارٍ تسجيل الدخول…') }))));
    try {
      let u = await API.getUser();
      if (u && u.email && !u.is_anonymous) { toast(T('أنت مسجّل الدخول ببريدك بالفعل')); }
      else {
        if (!u) await API.signInAnon();
        const em = await API.claimAccess(token);
        if (!em) S.linkErr = T('هذا الرابط غير صالح أو جُدّد. اطلب رابطك الجديد من المنظّم الرئيسي.');
      }
    } catch (err) { S.linkErr = /anonymous|disabled/i.test(errCode(err)) ? T('الدخول بالروابط غير مفعّل بعد. تواصل مع المنظّم الرئيسي.') : T('تعذّر تسجيل الدخول: ') + errCode(err); }
    await refreshAuth();
    if (S.isAdmin) { await loadAdmin(true); if (!S.linkErr) toast(T('أهلاً بك')); }
    render();
  }
  async function route() {
    const h = decodeURIComponent((location.hash || '').replace(/^#/, ''));
    const am = /^a-([0-9a-f]{64})$/i.exec(h);
    if (am) return openAccessLink(am[1].toLowerCase());
    const jm = /^j-([0-9a-f]{32})$/i.exec(h);
    const prevCode = S.code;
    S.code = jm ? jm[1].toLowerCase() : null;
    const pm = /^(live|winners|admin)\/([0-9a-f-]{36}|new|access)$/i.exec(h);
    const prevKey = S.route + '/' + S.eventId;
    S.route = jm ? 'judge' : /access_token=|error_code=|type=recovery/.test(h) ? 'admin' : pm ? pm[1] : (['judge', 'live', 'winners', 'admin'].includes(h) ? h : 'judge');
    S.eventId = pm && !(/^(new|access)$/i.test(pm[2]) && pm[1] !== 'admin') ? pm[2].toLowerCase() : null;
    if (S.code !== prevCode) { S.js = null; S.jsErr = null; S.selTeam = null; }
    if (prevKey !== S.route + '/' + S.eventId) { lastPositions = new Map(); if (S.route !== 'admin') S.pub = null; if (S.isAdmin && S.loaded) await loadAdmin(true); }
    S.lastReveal = null;
    render();
    window.scrollTo(0, 0);
    if (API.configured && S.loaded) { lastSig = ''; await poll(); }
  }
  window.addEventListener('hashchange', route);
  document.addEventListener('focusout', () => setTimeout(flushDeferred, 0));
  window.addEventListener('beforeunload', (ev) => {
    if (S.adminDirty || (S.js && S.js.event && S.js.event.status === 'open' && Object.values(S.drafts).some((x) => x.dirty))) { ev.preventDefault(); ev.returnValue = ''; }
  });

  window.addEventListener('jada:lang', () => { lastPositions = new Map(); render(); });
  async function boot() {
    I18N.applyStatic();
    // Returning from an emailed sign-in link: Supabase reads the tokens and clears the address; land on the admin page.
    if (/access_token=|error_code=|type=recovery/.test(INITIAL_HASH)) {
      if (API.configured) { try { await API.getUser(); } catch {} }   // let Supabase read the tokens first
      if (/access_token=|error_code=|type=recovery/.test(location.hash) || !location.hash.replace('#', '')) { try { history.replaceState(null, '', location.pathname + location.search + '#admin'); } catch {} }
    }
    await route();
    if (!API.configured) return;
    await refreshAuth();
    if (API.onAuth) API.onAuth(async (u, event) => {
      if (event === 'PASSWORD_RECOVERY') {
        S.recovery = true; S.route = 'admin';
        try { history.replaceState(null, '', location.pathname + '#admin'); } catch {}
        await refreshAuth(); render(); return;
      }
      const changed = (u && u.id) !== (S.user && S.user.id);
      if (!changed) return;
      await refreshAuth(); if (S.isAdmin) await loadAdmin(true); render();
    });
    const tasks = [loadPublic()];
    if (S.isAdmin) tasks.push(loadAdmin(true));
    if (S.code) tasks.push(loadJudge());
    await Promise.all(tasks);
    S.loaded = true;
    render();
    lastSig = '';
    pollT = setTimeout(poll, 4000);
  }
  boot();
})();
