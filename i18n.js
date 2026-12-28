// Languages: English, Marathi and Hindi.
//
// The site is written in English. This file swaps visible English text for the
// chosen language as the page draws it, using the dictionaries in i18n-data.js
// (one place to review and correct every translation). Text not in the
// dictionary stays in English. Names people type (roads, reviewers, notes) are
// never in the dictionary, so they are left as written.
//
// A dictionary key is the English text with spaces tidied. Numbers in a key are
// written {0}, {1}… so one entry covers "3 of 9 scored" and "7 of 9 scored".
(function () {
  const LANGS = [
    { id: 'en', short: 'EN', name: 'English' },
    { id: 'mr', short: 'मरा', name: 'मराठी' },
    { id: 'hi', short: 'हिं', name: 'हिन्दी' }
  ];
  const DATA = (window.SOW_I18N = window.SOW_I18N || {});
  const VERSION = (document.currentScript && (document.currentScript.src.match(/[?&]v=([^&]+)/) || [])[1]) || '1';
  // Each language's dictionary is its own file, loaded only when someone picks that language.
  const loading = {};
  function ensureDict(id) {
    if (id === 'en' || DATA[id]) return Promise.resolve();
    if (!loading[id]) loading[id] = new Promise((resolve) => {
      const sc = document.createElement('script');
      sc.src = `i18n-${id}.js?v=${VERSION}`;
      sc.onload = () => resolve();
      sc.onerror = () => { delete loading[id]; resolve(); };
      document.head.appendChild(sc);
    });
    return loading[id];
  }
  const ATTRS = ['placeholder', 'aria-label', 'title', 'data-hint', 'data-zhint', 'aria-description'];
  // Admin screens stay in English; so do the map's attribution and anything marked data-no-i18n.
  const SKIP = 'script,style,code,pre,svg,[data-no-i18n],.manage-keep,#manage-panel,#admin-panel-slot,#admin-flags-slot,#admin-overlaps-slot,.leaflet-control-attribution';

  let lang = 'en';
  try { lang = localStorage.getItem('sow_lang') || 'en'; } catch (_) {}
  if (!LANGS.some(l => l.id === lang)) lang = 'en';

  const NAMES = { mr: {}, hi: {} };   // road and place names, added by the site after it loads
  const missed = new Map();         // English text shown without a translation (for checking)
  const origText = new WeakMap();   // text node -> its English
  const origAttr = new WeakMap();   // element -> { attribute: English }
  // Numbers and month names are "slots": a key holds {0}, {1}… in their place.
  const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MONTH_RE = '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)';
  const SLOT = new RegExp('\\d+(?:[.,]\\d+)*|\\b' + MONTH_RE + '\\b', 'g');
  const MONTHS = {
    mr: ['जानेवारी', 'फेब्रुवारी', 'मार्च', 'एप्रिल', 'मे', 'जून', 'जुलै', 'ऑगस्ट', 'सप्टेंबर', 'ऑक्टोबर', 'नोव्हेंबर', 'डिसेंबर'],
    hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर']
  };
  const tidy = s => String(s).replace(/\s+/g, ' ').trim();
  const has = (d, k) => Object.prototype.hasOwnProperty.call(d, k);
  function slotValue(v) {
    if (/^\d/.test(v)) return v;
    const i = MONTHS_EN.findIndex(m => m.slice(0, 3) === v.slice(0, 3));
    return i >= 0 && MONTHS[lang] ? MONTHS[lang][i] : v;
  }

  function exact(key) {
    const dict = DATA[lang];
    if (!dict || !key) return null;
    if (has(dict, key)) return dict[key];
    if (NAMES[lang] && has(NAMES[lang], key)) return NAMES[lang][key];
    const slots = key.match(SLOT);
    if (slots) {
      let i = 0;
      const tpl = key.replace(SLOT, () => `{${i++}}`);
      if (has(dict, tpl)) return dict[tpl].replace(/\{(\d+)\}/g, (m, n) => slots[Number(n)] !== undefined ? slotValue(slots[Number(n)]) : m);
    }
    // ALL-CAPS labels such as "EVENING"
    if (/^[A-Z][A-Z\s&'-]+$/.test(key)) {
      const tc = key.charAt(0) + key.slice(1).toLowerCase();
      if (has(dict, tc)) return dict[tc];
    }
    return null;
  }

  // Keys with {0}… where the slot holds a name rather than a number, e.g. "Signed in as {0}."
  const wildCache = {};
  function wildList() {
    if (wildCache[lang]) return wildCache[lang];
    const list = [];
    Object.keys(DATA[lang] || {}).forEach(k => {
      if (!/\{\d+\}/.test(k)) return;
      const lit = k.replace(/\{\d+\}/g, '');
      if (lit.replace(/[^A-Za-z]/g, '').length < 6) return; // too little fixed text to be sure
      const order = [];
      const re = new RegExp('^' + k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{(\d+)\\?\}/g, (m, n) => { order.push(Number(n)); return '(.+?)'; }) + '$');
      list.push({ k, re, order, len: lit.length });
    });
    list.sort((a, b) => b.len - a.len);
    return (wildCache[lang] = list);
  }
  function wildcard(key) {
    if (!/[A-Za-z]{4}/.test(key)) return null;
    for (const w of wildList()) {
      const m = key.match(w.re);
      if (!m) continue;
      // A name in a slot never spans pieces joined by " · " or " | ": leave those to the piece-by-piece pass
      if (m.slice(1).some(v => / · | \| /.test(v))) continue;
      const vals = {};
      w.order.forEach((n, i) => { const v = m[i + 1]; vals[n] = exact(v.trim()) ?? (v.includes(', ') ? v.split(', ').map(x => exact(x.trim()) ?? x).join(', ') : slotValue(v)); });
      return DATA[lang][w.k].replace(/\{(\d+)\}/g, (x, n) => vals[n] !== undefined ? vals[n] : x);
    }
    return null;
  }

  // Exact text first; then a few patterns; then pieces joined by " · ", " | " or ": ".
  function lookup(en) {
    if (lang === 'en' || !DATA[lang]) return null;
    const key = tidy(en);
    if (!key || !/[A-Za-z]/.test(key)) return null;
    const hit = exact(key);
    if (hit !== null) return hit;
    let m = key.match(/^(.+) Notes$/);
    if (m && exact(m[1]) !== null) return `${exact(m[1])} ${lang === 'mr' ? 'टीप' : 'नोट'}`;
    m = key.match(/^(.+) \((Low|Medium|High) Density\)$/);
    if (m && exact(m[1]) !== null) return `${exact(m[1])} (${exact(m[2] + ' Density') ?? m[2]})`;
    const wild = wildcard(key);
    if (wild !== null) return wild;
    const parts = key.split(/( · | \| |: )/);
    if (parts.length > 1) {
      let changed = false;
      const out = parts.map(p => {
        if (/^( · | \| |: )$/.test(p)) return p;
        const tr = exact(p.trim());
        if (tr !== null) { changed = true; return tr; }
        return p;
      }).join('');
      if (changed) return out;
    }
    return null;
  }

  function t(en) { return lang === 'en' ? en : (lookup(en) ?? en); }

  function skipped(el) { return !el || (el.closest && el.closest(SKIP)); }

  function doText(node) {
    if (skipped(node.parentElement) || node.parentElement.tagName === 'TEXTAREA') return;   // a text box's hint is translated, what people type is not
    let en = origText.get(node);
    const cur = node.nodeValue;
    // The page changed this text since we translated it: the new value is English again.
    if (en === undefined || (cur !== en && cur !== node.__sowShown)) { en = cur; origText.set(node, en); }
    let out = en;
    if (lang !== 'en') {
      const tr = lookup(en);
      if (tr !== null) {
        const lead = en.match(/^\s*/)[0], trail = en.match(/\s*$/)[0];
        out = lead + tr + trail;
      } else if (/[A-Za-z]{3}/.test(en)) {
        const k = tidy(en);
        if (!missed.has(k)) missed.set(k, node.parentElement ? node.parentElement.closest('[id]')?.id || node.parentElement.tagName.toLowerCase() : '');
      }
    }
    node.__sowShown = out;
    if (cur !== out) node.nodeValue = out;
  }

  function doAttrs(el) {
    if (skipped(el)) return;
    let saved = origAttr.get(el);
    for (const a of ATTRS) {
      if (!el.hasAttribute(a)) continue;
      const cur = el.getAttribute(a);
      if (!saved) { saved = {}; origAttr.set(el, saved); }
      const shownKey = '__sow_' + a;
      if (saved[a] === undefined || (cur !== saved[a] && cur !== el[shownKey])) saved[a] = cur;
      const out = lang === 'en' ? saved[a] : (lookup(saved[a]) ?? saved[a]);
      el[shownKey] = out;
      if (cur !== out) el.setAttribute(a, out);
    }
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    if (root.nodeType === 1) { if (skipped(root)) return; doAttrs(root); }
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: n => (n.nodeType === 1 && n.matches(SKIP)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    let n;
    while ((n = tw.nextNode())) { if (n.nodeType === 3) doText(n); else doAttrs(n); }
  }

  // Translate whatever the page draws, as it draws it.
  let busy = false;
  const queue = new Set();
  const flush = () => {
    busy = true;
    try { queue.forEach(n => { if (n.isConnected) walk(n); }); } finally { queue.clear(); busy = false; }
  };
  const mo = new MutationObserver(muts => {
    if (busy) return;
    for (const m of muts) {
      if (m.type === 'characterData') queue.add(m.target);
      else if (m.type === 'attributes') queue.add(m.target);
      else m.addedNodes.forEach(n => queue.add(n));
    }
    flush();
  });

  // Under a translated road or junction name, the English name it was given (for signboards)
  function refreshEnglishNames() {
    document.querySelectorAll('[data-en-name]').forEach(el => {
      const n = el.dataset.enName || '';
      el.textContent = n;
      el.classList.toggle('hidden', !n || lang === 'en' || lookup(n) === null);
    });
  }
  function addNames(map) {
    ['mr', 'hi'].forEach(l => Object.assign(NAMES[l], (map && map[l]) || {}));
    if (lang !== 'en') { busy = true; try { walk(document.body); } finally { busy = false; } }
    refreshEnglishNames();
  }

  async function setLang(id) {
    if (!LANGS.some(l => l.id === id)) return;
    await ensureDict(id);
    lang = id;
    try { localStorage.setItem('sow_lang', id); } catch (_) {}
    document.documentElement.lang = id;
    document.documentElement.dataset.lang = id;
    missed.clear();
    busy = true;
    try { walk(document.body); } finally { busy = false; }
    refreshEnglishNames();
    renderSwitcher();
    try { window.dispatchEvent(new CustomEvent('sow:lang', { detail: id })); } catch (_) {}
  }

  // ---- the language choices in the header menu ----
  // Language buttons: in the header, in the ☰ menu and in the welcome popup (any [data-lang-options])
  const SHORT = { en: 'EN', mr: 'मरा', hi: 'हिं' };
  // Marathi and Hindi translations are in beta: say so, in the reader's language (or all three where none is chosen yet)
  const BETA = {
    en: 'Marathi and Hindi are in beta, so there could be mistakes.',
    mr: 'मराठी आणि हिंदी बीटा आवृत्तीत आहेत, त्यामुळे चुका असू शकतात.',
    hi: 'मराठी और हिंदी बीटा में हैं, इसलिए गलतियाँ हो सकती हैं.'
  };
  function renderBetaNotes() {
    document.querySelectorAll('[data-lang-beta]').forEach(el => {
      const ids = el.dataset.langBeta === 'all' ? ['en', 'mr', 'hi'] : [lang];
      el.innerHTML = ids.map(id => `<span class="block" lang="${id}">${BETA[id]}</span>`).join('');
    });
  }
  function renderSwitcher() {
    renderBetaNotes();
    // In the header: one circle showing the current language; tapping it opens the three choices.
    const quick = document.getElementById('lang-quick');
    if (quick) {
      const cur = LANGS.find(l => l.id === lang);
      quick.innerHTML = `<button type="button" class="lang-circle" aria-haspopup="true" aria-expanded="false" aria-label="Language / भाषा: ${cur.name}" title="${cur.name}" lang="${lang}">${SHORT[lang]}</button>
        <div class="lang-pop" role="radiogroup" aria-label="Language / भाषा" hidden>${LANGS.map(l => `<button type="button" role="radio" aria-checked="${l.id === lang}" data-lang="${l.id}" lang="${l.id}" class="lang-pick${l.id === lang ? ' is-on' : ''}"><span class="lang-pick-short">${SHORT[l.id]}</span><span>${l.name}</span></button>`).join('')}</div>`;
    }
    document.querySelectorAll('[data-lang-options]:not(#lang-quick), #lang-menu').forEach(box => {
      box.innerHTML = LANGS.map(l => `<button type="button" role="radio" aria-checked="${l.id === lang}" data-lang="${l.id}" lang="${l.id}" title="${l.name}"
        class="lang-opt${l.id === lang ? ' is-on' : ''}"><span class="lang-long">${l.name}</span><span class="lang-short" aria-hidden="true">${SHORT[l.id]}</span></button>`).join('');
    });
  }
  function closeQuick() {
    const q = document.getElementById('lang-quick'); if (!q) return;
    const pop = q.querySelector('.lang-pop'), b = q.querySelector('.lang-circle');
    if (pop) pop.hidden = true; if (b) b.setAttribute('aria-expanded', 'false');
  }
  document.addEventListener('click', e => {
    const circle = e.target.closest && e.target.closest('#lang-quick .lang-circle');
    if (circle) {
      const pop = circle.parentNode.querySelector('.lang-pop');
      const open = pop.hidden;
      pop.hidden = !open; circle.setAttribute('aria-expanded', String(open));
      if (open) (pop.querySelector('.is-on') || pop.querySelector('button'))?.focus();
      return;
    }
    if (!(e.target.closest && e.target.closest('#lang-quick'))) closeQuick();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeQuick(); });
  document.addEventListener('click', e => {
    const opt = e.target.closest && e.target.closest('[data-lang-options] [data-lang], #lang-menu [data-lang]');
    if (opt) setLang(opt.dataset.lang);
  });

  function start() {
    document.documentElement.lang = lang;
    document.documentElement.dataset.lang = lang;
    renderSwitcher();
    mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  if (lang !== 'en') {
    const want = lang;
    lang = 'en';
    ensureDict(want).then(() => { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setLang(want)); else setLang(want); });
  }

  // In the browser console: sowI18n.missing() lists English text shown without a translation
  const missing = () => [...missed].map(([text, where]) => ({ text, where }));
  window.sowI18n = { t, setLang, get lang() { return lang; }, LANGS, lookup, addNames, refreshEnglishNames, missing };
  window.t = t;
})();
