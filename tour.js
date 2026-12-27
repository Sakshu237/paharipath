/* PahariPath — first-visit tour
 * ---------------------------------------------------------------------------
 * A new visitor landing on the home page is asked once: "Show me around" or
 * "Skip". The tour points at the real buttons, moving between tabs.
 * Never shown to people who already used the site, or who arrive on a deep
 * link (a destination, host pages, admin). Replay: menu > How PahariPath works.
 *
 * To change it, edit STEPS: tab to open, on = what to point at (first visible
 * match wins, so phone and desktop can differ), en/hi = [title, text].
 * Remembered in localStorage pp_tour ('1' = already offered).
 * ------------------------------------------------------------------------- */
(function () {
  'use strict';
  var STEPS = [
    { tab: 'home', on: ['#spHome [data-act="help-open"]'], en: ['Not sure where to go?', 'Start here. Answer 2 quick questions and we suggest quiet places that fit you.'], hi: ['पता नहीं कहाँ जाएँ?', 'यहाँ से शुरू करें। 2 आसान सवाल, और हम आपके लिए शांत जगहें बताएँगे।'] },
    { tab: 'home', on: ['#spHome .sp-when'], en: ['Pick your dates', 'A place can be empty on Tuesday and packed on Saturday. Everything you see changes with the date you choose.'], hi: ['तारीख़ चुनें', 'जो जगह मंगलवार को खाली है, शनिवार को भरी हो सकती है। तारीख़ बदलते ही सब कुछ बदल जाता है।'] },
    { tab: 'explore', on: ['#spExplore .sp-search'], en: ['Search any place', 'Type a name, or try “near Nadaun” to see everything around a town with drive times.'], hi: ['कोई भी जगह खोजें', 'नाम लिखें, या “near Nadaun” लिखकर किसी शहर के आसपास की सारी जगहें देखें।'] },
    { tab: 'explore', on: ['#spExplore [data-chip="near"]'], en: ['Already in Himachal?', 'Tap Near me to see what is close to you right now.'], hi: ['हिमाचल में ही हैं?', '“मेरे पास” दबाएँ और देखें अभी आपके पास क्या है।'] },
    { tab: 'crowd', on: ['#spCrowd .sp-sortrow'], en: ['Check the crowd first', 'See how busy each place is expected to be on your dates, quietest first.'], hi: ['पहले भीड़ देखें', 'आपकी तारीख़ पर कहाँ कितनी भीड़ होने का अनुमान है, सबसे शांत जगह सबसे ऊपर।'] },
    { tab: 'home', on: ['#spTabs [data-tab="plan"]', 'nav .nl [data-tab="plan"]'], en: ['Get a day-by-day plan', 'Choose a place and your nights. Plan writes the trip for you, and you can save it or share it on WhatsApp.'], hi: ['दिन-दर-दिन का प्लान', 'जगह और रातें चुनें। पूरा प्लान बन जाएगा, जिसे सेव करें या WhatsApp पर भेजें।'] },
    { tab: 'home', on: ['#spTabs [data-tab="stays"]', 'nav .nl [data-tab="stays"]'], en: ['Need a place to stay?', 'Look for homestays here, or tell us your dates and budget and we will help you find one.'], hi: ['ठहरने की जगह चाहिए?', 'यहाँ होमस्टे देखें, या अपनी तारीख़ और बजट बताएँ, हम ढूँढने में मदद करेंगे।'] }
  ];
  var TX = {
    en: { hi: 'Welcome to PahariPath', sub: 'We help you find Himachal’s quiet places, away from the crowd. Want a quick look around?', go: 'Show me around', time: '30 seconds', skip: 'Skip', next: 'Next', back: 'Back', done: 'Find my quiet place', end: 'Close', of: function (a, b) { return a + ' of ' + b; }, menu: 'How PahariPath works' },
    hi: { hi: 'PahariPath में स्वागत है', sub: 'हम हिमाचल की शांत जगहें ढूँढने में मदद करते हैं, भीड़ से दूर। एक नज़र में सब देखना चाहेंगे?', go: 'मुझे दिखाएँ', time: '30 सेकंड', skip: 'अभी नहीं', next: 'आगे', back: 'पीछे', done: 'मेरी शांत जगह ढूँढें', end: 'बंद करें', of: function (a, b) { return a + ' / ' + b; }, menu: 'PahariPath कैसे काम करता है' }
  };
  var root = null, at = -1, lastFocus = null, timer = 0;

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function lang() { try { return PPSimple.state.lang === 'hi' ? 'hi' : 'en'; } catch (e) { return 'en'; } }
  function T() { return TX[lang()]; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function log(n, p) { try { if (window.plausible) plausible(n, p ? { props: p } : undefined); } catch (e) { /* optional */ } }
  function visible(sel) { return Array.prototype.find.call(document.querySelectorAll(sel), function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }); }
  function target(st) { for (var i = 0; i < st.on.length; i++) { var e = visible(st.on[i]); if (e) return e; } return null; }

  function styles() {
    if (document.getElementById('ppTourCss')) return;
    var s = document.createElement('style'); s.id = 'ppTourCss';
    s.textContent = '#ppTour{position:fixed;inset:0;z-index:100000;font-family:var(--fb)}' +
      '#ppTour .ring{position:fixed;border-radius:16px;box-shadow:0 0 0 3px #f0b35a,0 0 0 9999px rgba(16,30,22,.68);transition:all .25s ease;pointer-events:none}' +
      '#ppTour.w{background:rgba(16,30,22,.68);display:flex;align-items:flex-end;justify-content:center}' +
      '#ppTour .card{box-sizing:border-box;background:#fff;color:var(--ink);border-radius:18px;padding:18px;box-shadow:0 14px 40px rgba(0,0,0,.28);outline:none}' +
      '#ppTour:not(.w) .card{position:fixed;width:min(340px,calc(100vw - 24px))}' +
      '#ppTour.w .card{width:min(440px,100%);border-radius:22px 22px 0 0;padding:26px 20px calc(20px + env(safe-area-inset-bottom))}' +
      '@media(min-width:700px){#ppTour.w{align-items:center}#ppTour.w .card{border-radius:22px;padding:28px}}' +
      '#ppTour h2{font:600 25px/1.2 var(--fd);margin:0 0 6px;color:var(--pine)}#ppTour.w h2{font-size:30px}' +
      '#ppTour p{font-size:15.5px;line-height:1.5;margin:0 0 16px}' +
      '#ppTour .r{display:flex;align-items:center;gap:8px}#ppTour .n{flex:1;font-size:13px;color:#56655b}' +
      '#ppTour button{min-height:44px;border-radius:12px;font:600 15px var(--fb);padding:0 16px;cursor:pointer;border:0;background:transparent;color:var(--pine)}' +
      '#ppTour button.p{background:var(--pine);color:#fff}#ppTour button.f{width:100%;min-height:52px;margin-bottom:6px;font-size:16px}#ppTour button.x{margin:-8px -10px 0 0;color:#56655b;padding:0 10px}' +
      '#ppTour .lg{display:flex;gap:6px;margin-bottom:14px}#ppTour .lg button{min-height:40px;border:1px solid #cfd9d1;border-radius:20px;font-size:14px}#ppTour .lg button.on{background:#dcefe2;border-color:var(--pine)}' +
      '#ppTour button:focus-visible{outline:3px solid #f0b35a;outline-offset:2px}' +
      'body.pp-touring #cookieBanner{visibility:hidden}@media(prefers-reduced-motion:reduce){#ppTour .ring{transition:none}}';
    document.head.appendChild(s);
  }
  function mount() {
    styles(); if (root) return;
    lastFocus = document.activeElement;
    root = document.createElement('div'); root.id = 'ppTour'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'ppTourT');
    document.body.appendChild(root); document.body.classList.add('pp-touring');
    root.addEventListener('click', click);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
  }
  function close(why) {
    if (!root) return;
    if (why) log(why, { step: at < 0 ? 'welcome' : String(at + 1) });
    clearTimeout(timer); root.remove(); root = null; at = -1;
    document.body.classList.remove('pp-touring');
    document.removeEventListener('keydown', key, true); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
    try { if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }
  function welcome() {
    mount(); at = -1; root.className = 'w';
    var t = T(), l = lang();
    root.innerHTML = '<div class="card" tabindex="-1"><div class="lg"><button data-t="en" class="' + (l === 'en' ? 'on' : '') + '" aria-pressed="' + (l === 'en') + '">English</button><button data-t="hi" class="' + (l === 'hi' ? 'on' : '') + '" aria-pressed="' + (l === 'hi') + '">हिंदी</button></div>' +
      '<h2 id="ppTourT">' + esc(t.hi) + '</h2><p>' + esc(t.sub) + '</p><button class="p f" data-t="go">' + esc(t.go) + ' · ' + esc(t.time) + '</button><button class="f" data-t="skip" style="margin:0">' + esc(t.skip) + '</button></div>';
    root.querySelector('.card').focus({ preventScroll: true });
  }
  function step(i, dir) {
    if (i < 0) i = 0;
    if (i >= STEPS.length) return finish();
    at = i;
    var st = STEPS[i];
    // fromHash: don't fill the Back button's history with tour screens
    if (PPSimple.state.tab !== st.tab) PPSimple.show(st.tab, { fromHash: true }); else window.scrollTo(0, 0);
    clearTimeout(timer);
    timer = setTimeout(function () {
      var e = target(st); if (!e) return step(i + (dir || 1), dir);   // not on this screen: skip it
      try { e.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (x) { /* old browsers */ }
      draw();
    }, 60);
  }
  function draw() {
    if (!root) return;
    var t = T(), s = STEPS[at][lang()], last = at === STEPS.length - 1;
    root.className = '';
    root.innerHTML = '<div class="ring"></div><div class="card" tabindex="-1"><div class="r" style="align-items:flex-start"><h2 id="ppTourT" style="flex:1">' + esc(s[0]) + '</h2><button class="x" data-t="skip">' + esc(last ? t.end : t.skip) + '</button></div><p aria-live="polite">' + esc(s[1]) + '</p>' +
      '<div class="r"><span class="n">' + esc(t.of(at + 1, STEPS.length)) + '</span>' + (at ? '<button data-t="back">' + esc(t.back) + '</button>' : '') + '<button class="p" data-t="next">' + esc(last ? t.done : t.next) + '</button></div></div>';
    place();
    root.querySelector('.card').focus({ preventScroll: true });
  }
  function place() {
    if (!root || at < 0) return;
    var e = target(STEPS[at]), ring = root.querySelector('.ring'), card = root.querySelector('.card'); if (!e || !ring) return;
    var r = e.getBoundingClientRect(), W = document.documentElement.clientWidth, H = window.innerHeight, P = 6;
    var L = Math.max(4, r.left - P), R = Math.min(W - 4, r.right + P);
    ring.style.cssText = 'left:' + L + 'px;top:' + (r.top - P) + 'px;width:' + (R - L) + 'px;height:' + (r.height + P * 2) + 'px';
    var ch = card.offsetHeight, cw = card.offsetWidth, below = r.bottom + 18, top = below + ch < H - 8 ? below : Math.max(8, r.top - ch - 18);
    card.style.top = top + 'px'; card.style.left = Math.min(W - cw - 12, Math.max(12, r.left + r.width / 2 - cw / 2)) + 'px';
  }
  function finish() {
    try { PPSimple.state.seenHow = true; } catch (e) { /* ignore */ } set('pp_seen_how', '1');
    close('Tour finished');
    PPSimple.show('home', { fromHash: true });
    var b = visible('#spHome [data-act="help-open"]'); if (b) b.click();
  }
  function skip() { var home = at >= 0; close('Tour skipped'); if (home) PPSimple.show('home', { fromHash: true }); }
  function click(ev) {
    var b = ev.target.closest('[data-t]'); if (!b) return;
    ev.stopPropagation();
    var a = b.dataset.t;
    if (a === 'go') { log('Tour started'); step(0); }
    else if (a === 'next') step(at + 1, 1);
    else if (a === 'back') step(at - 1, -1);
    else if (a === 'skip') skip();
    else { var l = document.querySelector('#spLang [data-lang="' + a + '"]'); if (l) l.click(); welcome(); }
  }
  function key(ev) {
    if (!root) return;
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); skip(); }
    else if (ev.key === 'ArrowRight' && at >= 0) step(at + 1, 1);
    else if (ev.key === 'ArrowLeft' && at > 0) step(at - 1, -1);
    else if (ev.key === 'Tab') {
      var f = root.querySelectorAll('button'), a = document.activeElement, i = Array.prototype.indexOf.call(f, a);
      ev.preventDefault(); f[(i + (ev.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  }

  // New = never offered the tour and no sign of earlier use.
  function isNew() {
    if (get('pp_tour') || get('pp_seen_how') || get('pp_origin') || get('pp_plans') || get('pp_name')) return false;
    try { if (getSaved().length) return false; } catch (e) { /* ignore */ }
    return location.pathname.replace(/index\.html$/, '') === '/' && !location.hash;
  }
  function menuItem() {
    var links = document.querySelector('#mobDrawer .mob-links'), faq = links && links.querySelector('a[href="/faq.html"]'); if (!faq || document.getElementById('ppTourMenu')) return;
    var d = document.createElement('div'); d.className = 'mob-link'; d.id = 'ppTourMenu'; d.innerHTML = '<span class="ml-icon">👋</span><span></span>';
    d.addEventListener('click', function () { try { closeMobMenu(); } catch (e) { /* ignore */ } start(); });
    links.insertBefore(d, faq);
    var label = function () { d.lastChild.textContent = T().menu; }; label();
    document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('[data-lang]')) setTimeout(label, 0); });
  }
  function start() { mount(); log('Tour started'); step(0); }
  function boot() {
    menuItem();
    if (!isNew()) return;
    var tries = 0, wait = setInterval(function () {
      if (++tries > 40) { clearInterval(wait); return; }
      var pd = document.getElementById('pd'), busy = (pd && getComputedStyle(pd).display !== 'none') || document.querySelector('#spSheet.on');
      if (location.hash || PPSimple.state.tab !== 'home' || PPSimple.state.help.step) { clearInterval(wait); return; }   // already exploring: leave them alone
      if (busy || !visible('#spHome [data-act="help-open"]')) return;
      clearInterval(wait); set('pp_tour', '1'); welcome(); log('Tour offered');
    }, 500);
  }
  window.PPTour = { start: start };
  if (!window.PPSimple) return;
  if (document.readyState === 'complete') setTimeout(boot, 600); else window.addEventListener('load', function () { setTimeout(boot, 600); });
})();
