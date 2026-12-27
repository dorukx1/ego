// =========================================================================
// 9. INIT & EVENT LISTENERS
// =========================================================================
let _lineSuggestTimer = null, _deferredInstallPrompt = null;

document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide) lucide.createIcons();
  document.getElementById('egoRoadSpriteImg').src = BUS_TYPES.solo.img;
  document.getElementById('trainRoadSpriteImg').src = TRAIN_SPRITE_URI;
  syncSkyByAnkaraTime(); applyTheme(state.themeMode, state.accent); try { const nativeIcon = window.AndroidBridge?.getAppIcon?.(); if (nativeIcon === 'dark' || nativeIcon === 'white') state.appIcon = nativeIcon; } catch {} applyAppIcon(state.appIcon, false); updateNotifUI();

  window.__auHandleAndroidBack = function() {
    try {
      if (state.openBusMenuKey) {
        state.openBusMenuKey = null;
        syncOpenBusMenusInDom();
        return 'handled';
      }
      const hSug = document.getElementById('homeSearchSuggestBox');
      if (hSug && !hSug.classList.contains('hidden')) { hSug.classList.add('hidden'); return 'handled'; }
      const lSug = document.getElementById('egoLineSuggestBox');
      if (lSug && !lSug.classList.contains('hidden')) { lSug.classList.add('hidden'); return 'handled'; }
      if (state.favReorderMode) {
        state.favReorderMode = false;
        renderEgoView();
        return 'handled';
      }

      if (isSettingsSubViewOpen()) {
        resetSettingsSubView();
        hapticTap('light');
        return 'handled';
      }
      for (const id of MODAL_IDS) {
        if (closeModal(id, true)) return 'handled';
      }

      const curKey = _navSnapKey(getNavSnapshot());
      while (_navBackStack.length) {
        const snap = _navBackStack.pop();
        if (snap && _navSnapKey(snap) !== curKey) {
          restoreNavSnapshot(snap);
          return 'handled';
        }
      }

      if (state.mode === 'ego') {
        if (state.egoTab === 'map' && state.egoMapSub === 'road') { setEgoMapSubMode('live'); return 'handled'; }
        if (state.egoTab !== 'stop') { switchEgoTab('stop', true); return 'handled'; }
        if (state.egoStopCode) { clearEgoStopToList(); return 'handled'; }
        switchAppMode('home', true);
        return 'handled';
      }
      if (state.mode === 'train') {
        if (state.trainTab !== 'station') { switchTrainTab('station', true); return 'handled'; }
        switchAppMode('home', true);
        return 'handled';
      }
      if (state.alarm) return 'background';
      return 'exit';
    } catch {
      return 'handled';
    }
  };

  if (!isAndroidApp() && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    navigator.serviceWorker.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'AU_SILENCE_ALARM') { stopContinuousLoudAlarm(); if (state.alarm) state.alarm.ringing = false; updateGlobalAlarmLoop(); }
    });
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.alarm) acquireWakeLock(); syncActiveSceneVideos(); });

  // PWA Install Banner
  const isStandalone = isAndroidApp() || window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const installCard = document.getElementById('pwaInstallCard');
  const dismissed = (() => { try { return localStorage.getItem('au_install_dismissed') === '1'; } catch { return false; } })();
  if (!isStandalone && !dismissed) installCard.classList.remove('hidden');
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); _deferredInstallPrompt = e; if (!isStandalone) installCard.classList.remove('hidden'); });
  document.getElementById('pwaInstallBtn').addEventListener('click', async () => {
    if (_deferredInstallPrompt) { _deferredInstallPrompt.prompt(); const r = await _deferredInstallPrompt.userChoice.catch(() => null); _deferredInstallPrompt = null; if (r?.outcome === 'accepted') installCard.classList.add('hidden'); }
    else openModal('installModal');
  });
  document.getElementById('pwaInstallDismissBtn').addEventListener('click', () => { installCard.classList.add('hidden'); try { localStorage.setItem('au_install_dismissed', '1'); } catch {} });

  // Populate rail selects
  populateRailSelects();

  // Offline / Tunnel mode indicator
  function syncOnlineStatus() {
    const badge = document.getElementById('offlineBadge');
    if (badge) badge.classList.toggle('hidden', navigator.onLine !== false);
  }
  window.addEventListener('online', () => { syncOnlineStatus(); showToast('İnternet bağlantısı geldi ✓'); if (state.proxyUrl && state.egoStopCode) fetchLiveEgoStop(state.egoStopCode, true); });
  window.addEventListener('offline', () => { syncOnlineStatus(); showToast('📶 Çevrimdışı mod — önbellek/tarife kullanılıyor'); });
  syncOnlineStatus();

  // Shared favorite stops import link (#import=...)
  if (location.hash && location.hash.startsWith('#import=')) {
    try {
      const b64 = decodeURIComponent(location.hash.slice(8));
      const txt = decodeURIComponent(escape(atob(b64)));
      const pairs = txt.split('|').filter(Boolean);
      let added = 0;
      pairs.forEach(p => {
        const idx = p.indexOf(':');
        const code = (idx >= 0 ? p.slice(0, idx) : p).replace(/\D/g, '').slice(0, 5);
        const name = (idx >= 0 ? p.slice(idx + 1) : `DURAK ${code}`).trim();
        if (code.length < 4) return;
        const existing = EGO_STOPS.find(s => s.code === code);
        if (existing) { existing.fav = true; if (name) existing.name = name.toLocaleUpperCase('tr-TR'); }
        else {
          const g = resolveKnownStopCoords(code);
          EGO_STOPS.push({ code, name: name.toLocaleUpperCase('tr-TR'), address: 'Ankara', lat: g ? g.lat : 39.9208, lng: g ? g.lng : 32.8541, hasExactCoords: Boolean(g), fav: true, routes: [] });
          added++;
        }
      });
      saveStops();
      history.replaceState(null, '', location.pathname + location.search);
      if (pairs.length) showToast(`★ ${added || pairs.length} favori durak içe aktarıldı!`);
    } catch {}
  }

  // Deep links (#ego / #train / #metro / #m4 / #ankaray)
  const h = (location.hash || '').replace('#', '').toLowerCase();
  if (h === 'ego') switchAppMode('ego', true);
  else if (h === 'train' || h === 'b1') { state.railLine = 'B1'; populateRailSelects(); switchAppMode('train', true); }
  else if (h === 'metro' || h === 'm1') { state.railLine = 'M1'; populateRailSelects(); switchAppMode('train', true); }
  else if (h === 'm4') { state.railLine = 'M4'; populateRailSelects(); switchAppMode('train', true); }
  else if (h === 'ankaray' || h === 'a1') { state.railLine = 'A1'; populateRailSelects(); switchAppMode('train', true); }

  // Home controls (EGO + Metro M1-M3 / M4 + Ankaray A1 + Başkentray B1)
  document.getElementById('openEgoModeBtn').addEventListener('click', () => {
    state.egoStopCode = '';
    state.liveBuses = [];
    state.liveError = null;
    state.egoTab = 'stop';
    const inp = document.getElementById('egoStopInput');
    if (inp) inp.value = '';
    switchAppMode('ego');
    switchEgoTab('stop', true);
  });
  document.getElementById('view-home').addEventListener('click', e => {
    const rb = e.target.closest('[data-open-rail]');
    if (!rb) return;
    selectRailSystem(rb.dataset.openRail);
    switchAppMode('train');
  });
  document.getElementById('backHomeBtn').addEventListener('click', () => switchAppMode('home'));
  document.getElementById('homeQuickStopForm').addEventListener('submit', e => {
    e.preventDefault();
    handleHomeUnifiedSearch(document.getElementById('homeQuickStopInput').value);
  });
  document.getElementById('homeQuickStopInput')?.addEventListener('input', e => {
    renderHomeSmartSuggest(e.target.value);
  });
  document.getElementById('homeSearchSuggestBox')?.addEventListener('click', e => {
    const stopBtn = e.target.closest('[data-hs-stop]');
    if (stopBtn) {
      document.getElementById('homeSearchSuggestBox').classList.add('hidden');
      selectEgoStop(stopBtn.dataset.hsStop, stopBtn.dataset.hsName || '', stopBtn.dataset.hsAddr || '');
      switchAppMode('ego'); switchEgoTab('stop', true);
      return;
    }
    const lineBtn = e.target.closest('[data-hs-line]');
    if (lineBtn) {
      document.getElementById('homeSearchSuggestBox').classList.add('hidden');
      switchAppMode('ego');
      if (typeof openEgoLineDirectly === 'function') openEgoLineDirectly(lineBtn.dataset.hsLine, 'times', true);
      return;
    }
    const railBtn = e.target.closest('[data-hs-rail]');
    if (railBtn) {
      document.getElementById('homeSearchSuggestBox').classList.add('hidden');
      selectRailSystem(railBtn.dataset.hsRail);
      if (railBtn.dataset.hsSt) setActiveRailStationCode(railBtn.dataset.hsSt);
      switchAppMode('train');
      return;
    }
  });
  document.getElementById('homeNearbyStopsBtn')?.addEventListener('click', () => {
    state.egoStopCode = ''; state.liveBuses = []; state.liveError = null;
    state.nearbyLoading = true;
    switchAppMode('ego'); switchEgoTab('stop', true);
    if (!('geolocation' in navigator)) { state.nearbyLoading = false; renderEgoView(); showToast('Cihaz konumu desteklemiyor.'); return; }
    showToast('📍 Yakındaki duraklar aranıyor...');
    navigator.geolocation.getCurrentPosition(async pos => {
      state.mapUserCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      state.nearbyStopsList = await fetchNearbyStopsWithNames(pos.coords.latitude, pos.coords.longitude, 700, 8);
      state.nearbyLoading = false;
      renderEgoView();
      showToast(state.nearbyStopsList.length ? `${state.nearbyStopsList.length} yakın durak bulundu 📍` : '700 m içinde durak bulunamadı.');
    }, () => { state.nearbyLoading = false; renderEgoView(); showToast('Konum alınamadı; izinleri kontrol edin.'); }, { timeout: 10000 });
  });
  document.getElementById('openFareCalcBtn')?.addEventListener('click', openFareCalcModal);
  document.getElementById('openNightGuideBtn')?.addEventListener('click', openNightGuideModal);
  document.querySelectorAll('.fare-type-btn').forEach(b => b.addEventListener('click', () => { _fareState.type = b.dataset.fareType; renderFareCalc(); }));
  document.querySelectorAll('.fare-tr-btn').forEach(b => b.addEventListener('click', () => { _fareState.transfers = Number(b.dataset.fareTr) || 0; renderFareCalc(); }));
  ['fareRidesInput', 'fareDaysInput', 'fareEditFull', 'fareEditStudent', 'fareEditDiscount', 'fareEditCard', 'fareEditSub'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', () => { readFareInputsAndSave(); renderFareCalc(); });
    document.getElementById(id)?.addEventListener('change', () => { readFareInputsAndSave(); renderFareCalc(); });
  });
  document.getElementById('nightBusesList')?.addEventListener('click', e => {
    const b = e.target.closest('[data-night-line]'); if (!b) return;
    closeModal('nightGuideModal');
    switchAppMode('ego');
    if (typeof openEgoLineDirectly === 'function') openEgoLineDirectly(b.dataset.nightLine, 'times');
  });

  document.getElementById('homeEgoQuickChips').addEventListener('click', e => {
    const b = e.target.closest('[data-home-stop]'); if (!b) return;
    selectEgoStop(b.dataset.homeStop); switchAppMode('ego'); switchEgoTab('stop', true);
  });

  // Top Refresh (snappy 450ms feedback)
  let _refreshBusy = false;
  const refBtn = document.getElementById('globalRefreshBtn'), refIcon = document.getElementById('globalRefreshIcon');
  refBtn.addEventListener('click', () => {
    if (_refreshBusy) return;
    _refreshBusy = true; refBtn.disabled = true; refBtn.classList.add('opacity-70'); refIcon.classList.add('animate-spin');
    hapticTap('light');
    const startAt = Date.now();
    let done = Promise.resolve();
    if (state.proxyUrl && state.mode === 'ego' && state.egoTab === 'routes' && state.egoRouteNo) {
      done = Promise.resolve(fetchEgoRouteData(state.egoRouteNo)).catch(() => {});
    } else if (state.proxyUrl && state.mode === 'ego' && state.egoTab === 'map' && state.egoMapSub === 'live' && !state.egoMapOverlayRoute) {
      const c = egoMap ? egoMap.getCenter() : (state.nearbyMapCenter || { lat: 39.92077, lng: 32.85411 });
      done = Promise.resolve(fetchNearbyLiveBuses(c.lat, c.lng, true, false)).catch(() => {});
    } else if (state.proxyUrl && state.egoStopCode && (state.mode === 'ego' || state.mode === 'home')) {
      done = Promise.resolve(fetchLiveEgoStop(state.egoStopCode, true)).catch(() => {});
    }
    done.finally(() => {
      setTimeout(() => {
        if (state.mode === 'ego') renderEgoView(); else if (state.mode === 'train') renderTrainView(); else updateHomeChips();
        refIcon.classList.remove('animate-spin'); refBtn.classList.remove('opacity-70'); refBtn.disabled = false; _refreshBusy = false;
        showToast('Güncellendi ✓');
      }, Math.max(0, 450 - (Date.now() - startAt)));
    });
  });

  // History back button (web only; Android WebView uses __auHandleAndroidBack exclusively)
  if (!isAndroidApp()) {
    try { history.replaceState(getNavSnapshot(), ''); } catch {}
  }
  window.addEventListener('popstate', (ev) => {
    if (isAndroidApp()) return;
    if (state.openBusMenuKey) {
      state.openBusMenuKey = null;
      syncOpenBusMenusInDom();
      return;
    }
    if (isSettingsSubViewOpen()) {
      resetSettingsSubView();
      return;
    }
    for (const id of MODAL_IDS) if (closeModal(id, true)) return;
    restoreNavSnapshot(ev.state);
  });

  // Unified modal close bindings
  MODAL_IDS.forEach(id => {
    document.getElementById(id)?.addEventListener('click', e => { if (e.target.id === id) closeModal(id); });
  });
  document.getElementById('openSettingsBtn').addEventListener('click', () => {
    document.getElementById('workerUrlInput').value = state.proxyUrl || '';
    renderSettingsStats();
    openModal('settingsModal');
  });
  document.getElementById('settingsModal').addEventListener('click', e => {
    const o = e.target.closest('[data-set-open]');
    if (o) { document.getElementById('settingsMenu').classList.add('hidden'); document.querySelectorAll('[data-set-sec]').forEach(s => s.classList.toggle('hidden', s.dataset.setSec !== o.dataset.setOpen)); return; }
    if (e.target.closest('[data-set-back]')) resetSettingsSubView();
  });
  document.getElementById('openSettingsBtn')?.addEventListener('click', resetSettingsSubView);
  document.getElementById('closeSettingsBtn').addEventListener('click', () => closeModal('settingsModal'));
  document.getElementById('closeStopsDrawerBtn').addEventListener('click', () => closeModal('stopsDrawerModal'));
  document.getElementById('closeQuickAlarmBtn').addEventListener('click', () => closeModal('quickAlarmModal'));
  const BUS_FLEET_META = {
    koruklu:    { length: '18 m Körüklü', fuel: 'Euro 6 Dizel / CNG', note: 'Yüksek yoğunluklu ana arter hatları (4 kapılı, alçak taban)' },
    man_mavi:   { length: '18 m Körüklü', fuel: 'Doğalgaz (CNG)', note: 'Çevreci tavan tüplü mavi-beyaz MAN körüklü EGO filosu' },
    solo:       { length: '12 m Solo', fuel: 'Euro 6 Dizel / CNG', note: 'Ankara standart kırmızı-beyaz alçak taban şehir içi otobüsü' },
    man_solo:   { length: '12 m Solo', fuel: 'Doğalgaz (CNG)', note: 'Klasik mavi-beyaz MAN solo CNG şehir içi otobüsü' },
    midibus:    { length: '8.3 m Midibüs', fuel: 'Euro 6 Dizel', note: 'Dar cadde, mahalle ringi ve besleme hatları için kompakt gövde' },
    oho:        { length: '12 m Solo', fuel: 'Euro 6 Dizel', note: '06 HO plakalı mavi Özel Halk Otobüsü / ÖTA filosu' },
    elektrikli: { length: '10–12 m Eko', fuel: '%100 Elektrikli', note: 'BELKA / Bozankaya sessiz sıfır emisyonlu elektrikli otobüs' }
  };
  const RAIL_FLEET_SPECS = [
    { id: 'M1', name: 'Ankara Metrosu (M1–M2–M3)', badge: 'Ağır Metro', model: 'CRRC / Bombardier 6 Vagonlu Set', capacity: '1.250+ yolcu', power: '750V DC Üçüncü Ray', accentHex: '#E11D48', img: METRO_SPRITE_URI, note: 'Koru – Kızılay – Batıkent – OSB Törekent hattında çalışan kırmızı-gümüş metro setleri.' },
    { id: 'M4', name: 'Keçiören Metrosu (M4)', badge: 'Ağır Metro', model: 'CRRC / Bombardier M4 Seti', capacity: '1.250+ yolcu', power: '750V DC Üçüncü Ray', accentHex: '#E11D48', img: METRO_M4_SPRITE_URI, note: 'Kızılay – Gar – AKM – Şehitler (Keçiören) hattında çalışan kırmızı-gümüş metro trenleri.' },
    { id: 'A1', name: 'Ankaray Hafif Raylı (A1)', badge: 'Hafif Raylı (LRT)', model: 'AnsaldoBreda / Siemens A1', capacity: '600+ yolcu (3 vagon)', power: '750V DC Katener', accentHex: '#059669', img: ANKARAY_SPRITE_URI, note: 'AŞTİ – Kızılay – Dikimevi arasında çalışan turkuaz-beyaz pantograflı hafif raylı araçlar.' },
    { id: 'B1', name: 'Başkentray Banliyö (B1)', badge: 'Banliyö (EMU)', model: 'TCDD E32000 (Hyundai Rotem)', capacity: '1.000+ yolcu (3–6 vagon)', power: '25kV AC Katener', accentHex: '#2563EB', img: TRAIN_SPRITE_URI, note: 'Sincan – Ankara Gar – Kayaş arasında yüksek tabanlı hızlı banliyö elektrikli tren seti.' }
  ];
  let _activeFleetTab = 'all';
  function renderFleetModal(tab) {
    _activeFleetTab = tab || _activeFleetTab || 'all';
    document.querySelectorAll('[data-fleet-tab]').forEach(btn => {
      const active = btn.dataset.fleetTab === _activeFleetTab;
      btn.className = `py-1.5 rounded-xl text-[11.5px] font-extrabold transition ${active ? 'seg-active' : 'seg-idle'}`;
    });
    const guide = document.getElementById('egoFleetGuide');
    if (!guide) return;
    const cards = [];
    if (_activeFleetTab === 'all' || _activeFleetTab === 'bus') {
      if (_activeFleetTab === 'all') {
        cards.push(`<div class="text-[11px] font-extrabold uppercase tracking-wider text-muted px-1 pt-0.5">EGO &amp; ÖHO Otobüs Filosu (7 Çeşit)</div>`);
      }
      Object.values(BUS_TYPES).forEach(bt => {
        const meta = BUS_FLEET_META[bt.id] || {};
        cards.push(`
          <div class="surface-sub rounded-2xl p-3 space-y-2 border" style="border-color:var(--border-strong)">
            <div class="relative rounded-xl overflow-hidden flex items-end justify-center px-3 pt-2 pb-2.5" style="height:92px;background:linear-gradient(180deg, rgba(148,163,184,0.14) 0%, rgba(148,163,184,0.04) 76%, rgba(15,23,42,0.22) 77%, rgba(15,23,42,0.34) 100%);">
              <img src="${bt.img}" alt="${escHtml(bt.label)}" decoding="async" style="max-height:74px;width:100%;object-fit:contain;" />
            </div>
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="text-[13px] font-extrabold text-main leading-tight">${escHtml(bt.label)}</div>
                <div class="text-[11px] font-semibold text-sub mt-0.5">${escHtml(bt.model)}</div>
              </div>
              <span class="px-2 py-0.5 rounded-lg text-[10px] font-black text-white shrink-0" style="background:${bt.accentHex}">${escHtml(meta.length || bt.shortLabel)}</span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold">
              <span class="px-2 py-0.5 rounded-md surface-card text-main border" style="border-color:var(--border)">👥 ${escHtml(bt.capacity)}</span>
              <span class="px-2 py-0.5 rounded-md surface-card text-sub border" style="border-color:var(--border)">⛽ ${escHtml(meta.fuel || '')}</span>
            </div>
            ${meta.note ? `<p class="text-[11px] text-muted leading-snug">${escHtml(meta.note)}</p>` : ''}
          </div>`);
      });
    }
    if (_activeFleetTab === 'all' || _activeFleetTab === 'rail') {
      if (_activeFleetTab === 'all') {
        cards.push(`<div class="text-[11px] font-extrabold uppercase tracking-wider text-muted px-1 pt-2">Raylı Sistem Araçları (4 Hat)</div>`);
      }
      RAIL_FLEET_SPECS.forEach(rv => {
        cards.push(`
          <div class="surface-sub rounded-2xl p-3 space-y-2 border" style="border-color:var(--border-strong)">
            <div class="relative rounded-xl overflow-hidden flex items-end justify-center px-3 pt-2 pb-2.5" style="height:92px;background:linear-gradient(180deg, rgba(148,163,184,0.14) 0%, rgba(148,163,184,0.04) 76%, rgba(30,41,59,0.28) 77%, rgba(15,23,42,0.40) 100%);">
              <img src="${rv.img}" alt="${escHtml(rv.name)}" decoding="async" style="max-height:74px;width:100%;object-fit:contain;" />
            </div>
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="text-[13px] font-extrabold text-main leading-tight">${escHtml(rv.name)}</div>
                <div class="text-[11px] font-semibold text-sub mt-0.5">${escHtml(rv.model)}</div>
              </div>
              <span class="px-2 py-0.5 rounded-lg text-[10px] font-black text-white shrink-0" style="background:${rv.accentHex}">${escHtml(rv.badge)}</span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 text-[10.5px] font-bold">
              <span class="px-2 py-0.5 rounded-md surface-card text-main border" style="border-color:var(--border)">👥 ${escHtml(rv.capacity)}</span>
              <span class="px-2 py-0.5 rounded-md surface-card text-sub border" style="border-color:var(--border)">⚡ ${escHtml(rv.power)}</span>
            </div>
            <p class="text-[11px] text-muted leading-snug">${escHtml(rv.note)}</p>
          </div>`);
      });
    }
    guide.innerHTML = cards.join('');
  }
  function openFleetModal(tab = 'all') {
    renderFleetModal(tab);
    openModal('fleetModal');
  }
  document.querySelectorAll('[data-fleet-tab]').forEach(btn => {
    btn.addEventListener('click', () => renderFleetModal(btn.dataset.fleetTab));
  });
  document.getElementById('openFleetGuideBtn')?.addEventListener('click', () => openFleetModal('all'));
  document.getElementById('egoStopStageFleetBtn')?.addEventListener('click', () => openFleetModal('bus'));
  document.getElementById('egoStopStageSpriteWrap')?.addEventListener('click', () => openFleetModal('bus'));
  document.getElementById('trainFleetBtn')?.addEventListener('click', () => openFleetModal('rail'));
  document.getElementById('closeFleetBtn').addEventListener('click', () => closeModal('fleetModal'));
  document.getElementById('closeInstallBtn').addEventListener('click', () => closeModal('installModal'));

  // Settings controls
  document.querySelectorAll('[data-set-theme]').forEach(b => b.addEventListener('click', () => applyTheme(b.dataset.setTheme, state.accent)));
  document.querySelectorAll('[data-set-accent]').forEach(b => b.addEventListener('click', () => applyTheme(state.themeMode, b.dataset.setAccent)));
  document.querySelectorAll('[data-set-font]').forEach(b => b.addEventListener('click', () => applyFontScale(b.dataset.setFont)));
  document.querySelectorAll('[data-set-video-anim]').forEach(b => b.addEventListener('click', () => applyVideoAnims(b.dataset.setVideoAnim === '1')));
  document.querySelectorAll('[data-set-icon]').forEach(b => b.addEventListener('click', () => applyAppIcon(b.dataset.setIcon, true)));

  document.getElementById('settingsNotifBtn').addEventListener('click', requestNotifPermission);
  let testSoundActive = false;
  document.getElementById('settingsTestSoundBtn').addEventListener('click', e => {
    testSoundActive = !testSoundActive;
    if (testSoundActive) { startContinuousLoudAlarm(); e.currentTarget.textContent = '🔇 Sesi Sustur'; showToast('🔊 Alarm testi çalıyor...'); }
    else { stopContinuousLoudAlarm(); e.currentTarget.textContent = '🔊 Sesi Test Et'; }
  });
  document.getElementById('saveWorkerBtn').addEventListener('click', () => {
    const url = document.getElementById('workerUrlInput').value.trim().replace(/\/+$/, '');
    if (!url.startsWith('https://')) { showToast('https:// ile başlayan adres girin.'); return; }
    state.proxyUrl = url; try { localStorage.setItem('ego_live_proxy_url', url); } catch {}
    closeModal('settingsModal'); if (state.egoStopCode) fetchLiveEgoStop(state.egoStopCode, false); showToast('API bağlandı!');
  });
  document.getElementById('resetWorkerBtn').addEventListener('click', () => {
    state.proxyUrl = DEFAULT_WORKER_URL; try { localStorage.removeItem('ego_live_proxy_url'); } catch {}
    document.getElementById('workerUrlInput').value = DEFAULT_WORKER_URL; closeModal('settingsModal');
    if (state.egoStopCode) fetchLiveEgoStop(state.egoStopCode, false); showToast('Varsayılan API yüklendi.');
  });
  document.getElementById('disconnectWorkerBtn').addEventListener('click', () => {
    state.proxyUrl = ''; state.liveBuses = []; try { localStorage.setItem('ego_live_proxy_url', '__OFF__'); } catch {}
    closeModal('settingsModal'); renderEgoView(); showToast('Simülasyon moduna geçildi.');
  });

  // Global Alarm Bar
  document.getElementById('globalSilenceBtn').addEventListener('click', () => { stopContinuousLoudAlarm(); if (state.alarm) state.alarm.ringing = false; window.AndroidBridge?.cancelNotification?.(); updateGlobalAlarmLoop(); showToast('Ses susturuldu.'); });
  document.getElementById('globalCancelAlarmBtn').addEventListener('click', () => { clearGpsAlarmWatch(); stopContinuousLoudAlarm(); releaseWakeLock(); window.AndroidBridge?.cancelNotification?.(); state.alarm = null; updateGlobalAlarmLoop(); showToast('Alarm kapatıldı.'); });

  // Quick Alarm Modal
  document.querySelectorAll('.qa-mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      _qaMode = btn.dataset.qaMode === 'after' ? 'after' : 'before';
      refreshQuickAlarmUI();
    });
  });
  document.querySelectorAll('.qa-min-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      _qaSelectedMin = Number(btn.dataset.alarmMin) || 3;
      refreshQuickAlarmUI();
    });
  });
  document.getElementById('quickAlarmStartBtn').addEventListener('click', () => {
    const ctx = state.qaContext; if (!ctx) return;
    if (ctx.type === 'ego') {
      if (_qaMode === 'after') {
        armAlarm({ type: 'train', targetEpochMs: Date.now() + _qaSelectedMin * 60000, label: `Hat ${ctx.line} (${_qaSelectedMin} dk sonra)` });
      } else {
        const bus = findQuickAlarmBus(ctx);
        const etaMin = parseEgoBusEtaMinutes(bus);
        const etaRound = etaMin !== null ? Math.round(etaMin) : null;
        if (etaRound === null || etaRound - _qaSelectedMin < 1) {
          showToast('Otobüs seçilen süreden daha yakın — "Sabit Süre Sonra" modunu seçin.');
          return;
        }
        armAlarm({ type: 'ego', targetLine: ctx.line, targetKey: ctx.busKey || '', thresholdMin: _qaSelectedMin, label: `Hat ${ctx.line} (${_qaSelectedMin} dk kala)` });
      }
    } else {
      armAlarm({ type: 'train', targetEpochMs: Date.now() + ctx.waitSec * 1000, label: ctx.label });
    }
    closeModal('quickAlarmModal');
  });
  document.getElementById('quickAlarmNativeBtn').addEventListener('click', () => {
    const ctx = state.qaContext; if (!ctx) return;
    let waitMin = null;
    if (ctx.type === 'ego') {
      if (_qaMode === 'after') {
        waitMin = _qaSelectedMin;
      } else {
        const etaMin = parseEgoBusEtaMinutes(findQuickAlarmBus(ctx));
        const etaRound = etaMin !== null ? Math.round(etaMin) : null;
        if (etaRound === null || etaRound - _qaSelectedMin < 1) {
          showToast('Otobüs seçilen süreden daha yakın — "Sabit Süre Sonra" modunu seçin.');
          return;
        }
        waitMin = etaRound - _qaSelectedMin;
      }
    } else {
      waitMin = Math.max(1, Math.round(ctx.waitSec / 60));
    }
    closeModal('quickAlarmModal');
    triggerAndroidNativeAlarm(waitMin, ctx.type === 'ego' ? `EGO Hat ${ctx.line} yaklaşıyor` : ctx.label);
  });
  document.getElementById('quickAlarmIcsBtn').addEventListener('click', () => {
    const ctx = state.qaContext; if (!ctx) return;
    let waitMin = null;
    if (ctx.type === 'ego') {
      if (_qaMode === 'after') {
        waitMin = _qaSelectedMin;
      } else {
        const etaMin = parseEgoBusEtaMinutes(findQuickAlarmBus(ctx));
        const etaRound = etaMin !== null ? Math.round(etaMin) : null;
        if (etaRound === null || etaRound - _qaSelectedMin < 1) {
          showToast('Otobüs seçilen süreden daha yakın — "Sabit Süre Sonra" modunu seçin.');
          return;
        }
        waitMin = etaRound - _qaSelectedMin;
      }
    } else {
      waitMin = Math.max(1, Math.round(ctx.waitSec / 60));
    }
    closeModal('quickAlarmModal');
    downloadIcsAlarm(waitMin, ctx.type === 'ego' ? `EGO Hat ${ctx.line} Alarmı` : ctx.label);
    if (!isAndroidApp()) showToast(`${waitMin} dk sonrası için .ics indirildi.`);
  });

  // Backup / Restore / Share Favorites
  document.getElementById('exportFavsBtn')?.addEventListener('click', () => {
    const payload = {
      version: '5.9.8', exportedAt: new Date().toISOString(),
      stops: EGO_STOPS, pinnedRoutes: state.pinnedRoutes || {},
      railFavsByLine: state.railFavsByLine || {},
      themeMode: state.themeMode, accent: state.accent
    };
    const jsonStr = JSON.stringify(payload, null, 2);
    if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
      try {
        window.AndroidBridge.saveFile('ankara_ulasim_yedek.json', 'application/json', jsonStr);
        showToast('📥 Yedek dosyası için kayıt konumu seçin...');
        return;
      } catch {}
    }
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'ankara_ulasim_yedek.json';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('📥 Yedek indirildi: ankara_ulasim_yedek.json');
  });
  document.getElementById('importFavsBtn')?.addEventListener('click', () => document.getElementById('importFavsFile')?.click());
  document.getElementById('importFavsFile')?.addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      let count = 0;
      if (Array.isArray(data.stops)) {
        data.stops.forEach(s => {
          if (!s || !s.code) return;
          const ex = EGO_STOPS.find(x => x.code === s.code);
          if (ex) { if (s.fav) ex.fav = true; if (s.name && ex.name.startsWith('DURAK ')) ex.name = s.name; }
          else { EGO_STOPS.push(s); count++; }
        });
        saveStops();
      }
      if (data.pinnedRoutes && typeof data.pinnedRoutes === 'object') {
        state.pinnedRoutes = { ...(state.pinnedRoutes || {}), ...data.pinnedRoutes };
        savePinnedRoutes();
      }
      if (data.railFavsByLine && typeof data.railFavsByLine === 'object') {
        Object.keys(data.railFavsByLine).forEach(k => {
          const cur = Array.isArray(state.railFavsByLine[k]) ? state.railFavsByLine[k] : [];
          state.railFavsByLine[k] = [...new Set([...cur, ...(data.railFavsByLine[k] || [])])];
        });
        try { localStorage.setItem('au_rail_favs', JSON.stringify(state.railFavsByLine)); } catch {}
      }
      if (data.themeMode) applyTheme(data.themeMode, data.accent || state.accent);
      renderEgoView(); updateHomeChips();
      showToast(`📤 Yedek yüklendi (${count} yeni durak eklendi).`);
    } catch { showToast('Geçersiz yedek dosyası.'); }
    e.target.value = '';
  });
  document.getElementById('shareFavsLinkBtn')?.addEventListener('click', async () => {
    const favs = EGO_STOPS.filter(s => s.fav);
    if (!favs.length) { showToast('Önce en az 1 favori durak ekleyin.'); return; }
    if (isAndroidApp() && typeof window.AndroidBridge.shareText === 'function') {
      const text = `Kours Favori Duraklarım:\n${favs.map(s => `• ${s.code} — ${s.name}`).join('\n')}`;
      try { window.AndroidBridge.shareText('Kours Favori Duraklarım', text); return; } catch {}
    }
    const packed = favs.map(s => `${s.code}:${s.name.replace(/\|/g, ' ')}`).join('|');
    const b64 = btoa(unescape(encodeURIComponent(packed)));
    const shareUrl = `${location.origin}${location.pathname}#import=${encodeURIComponent(b64)}`;
    try {
      if (navigator.share) { await navigator.share({ title: 'Kours Favori Duraklarım', url: shareUrl }); showToast('Favori linki paylaşıldı!'); return; }
    } catch {}
    try { await navigator.clipboard.writeText(shareUrl); showToast(`🔗 Link kopyalandı (${favs.length} favori durak).`); }
    catch {
      if (window.AndroidBridge && typeof window.AndroidBridge.copyToClipboard === 'function') {
        try { window.AndroidBridge.copyToClipboard(shareUrl); showToast(`🔗 Link kopyalandı (${favs.length} favori durak).`); return; } catch {}
      }
      showToast('Bağlantı hazırlandı; panoya kopyalanamadı.');
    }
  });

  // EGO Controls
  document.querySelectorAll('.ego-nav-btn').forEach(b => b.addEventListener('click', () => switchEgoTab(b.dataset.egoTab)));
  document.getElementById('egoStopSearchForm').addEventListener('submit', e => { e.preventDefault(); selectEgoStop(document.getElementById('egoStopInput').value); switchEgoTab('stop'); });

  // Open Hat & Saatler screen directly on a specific line
  function openEgoLineDirectly(rawLine, subTab = 'times', skipHistory = false) {
    const v = String(rawLine || '').trim().toUpperCase();
    if (!v) { showToast('Lütfen hat numarası girin (örn. 413).'); return; }
    document.getElementById('egoLineSuggestBox')?.classList.add('hidden');
    state.egoRouteNo = v;
    state.egoRouteSub = subTab;
    state.egoRouteDay = getTodayEgoDayKey();
    state.egoRouteSelectedNote = '';
    state.egoRouteStopFilter = '';
    const mainLineIn = document.getElementById('egoLineInput'); if (mainLineIn) mainLineIn.value = v;
    document.querySelectorAll('.ego-rsub-btn').forEach(b => {
      b.className = b.dataset.routeSub === subTab ? 'ego-rsub-btn py-2 rounded-lg text-[11px] font-bold seg-active' : 'ego-rsub-btn py-2 rounded-lg text-[11px] font-bold seg-idle';
    });
    const alreadyCached = Boolean(state.egoRouteCache[v]);
    switchEgoTab('routes', skipHistory);
    if (alreadyCached && state.proxyUrl) fetchEgoRouteData(v);
  }
  let _favModalTargetCode = '', _favModalMode = 'fav'; // 'fav' | 'rename'
  function openFavStopPrompt(stopObj, mode = 'fav') {
    if (!stopObj) { showToast('Önce bir durak sorgulayın.'); return; }
    _favModalTargetCode = stopObj.code;
    _favModalMode = mode;
    document.getElementById('favModalCodeBadge').textContent = stopObj.code;
    document.getElementById('favModalTitle').textContent = mode === 'fav' ? 'Favorilere Ekle' : 'Durak & Not Düzenle';
    document.getElementById('favModalPromptLbl').textContent = mode === 'fav'
      ? `"${stopObj.code}" durağını favorilere ne diye kaydedelim?`
      : `"${stopObj.code}" durağının adını düzenleyin:`;
    document.getElementById('saveFavStopBtn').textContent = mode === 'fav' ? '★ Favoriye Kaydet' : 'Kaydet';
    const inp = document.getElementById('favStopNameInput');
    const noteInp = document.getElementById('favStopNoteInput');
    const walkInp = document.getElementById('favStopWalkMinInput');
    const isGeneric = /^DURAK\s+\d+$/i.test(stopObj.name.trim());
    inp.value = isGeneric ? '' : stopObj.name;
    inp.placeholder = isGeneric ? `İsim yazın (örn. Ev, İş, ${stopObj.code})...` : 'Örn: Ev Durağı, İş, Kızılay...';
    if (noteInp) noteInp.value = stopObj.note || '';
    if (walkInp) walkInp.value = stopObj.walkMin > 0 ? String(stopObj.walkMin) : ''; const colorInp = document.getElementById('favStopColorInput'); const curCol = stopObj.color || 'default'; if (colorInp) colorInp.value = curCol; document.querySelectorAll('.fav-color-chip').forEach(c => { const on = (c.dataset.favColorPick || 'default') === curCol; c.classList.toggle('ring-2', on); c.classList.toggle('ring-offset-2', on); c.classList.toggle('ring-slate-900', on); c.classList.toggle('dark:ring-white', on); c.classList.toggle('scale-110', on); });
    openModal('favStopModal');
    setTimeout(() => { inp.focus(); if (inp.value) inp.select(); }, 60);
  }

  document.getElementById('closeFavStopModalBtn').addEventListener('click', () => closeModal('favStopModal')); document.getElementById('closeFavRoutesModalBtn')?.addEventListener('click', () => closeModal('favRoutesModal')); document.addEventListener('click', e => { const btn = e.target.closest('[data-fav-routes-popup]'); if (!btn) return; e.stopPropagation(); const code = btn.dataset.favRoutesPopup; const st = EGO_STOPS.find(s => s.code === code); const body = document.getElementById('favRoutesModalBody'); if (!st || !body) return; const codeEl = document.getElementById('favRoutesModalCode'); if (codeEl) codeEl.textContent = st.code; const titleEl = document.getElementById('favRoutesModalTitle'); if (titleEl) titleEl.textContent = `${st.name} — Geçen Hatlar`; const pins = getPinnedRoutesForStop(st.code); const routes = [...new Set([...pins, ...(Array.isArray(st.routes) ? st.routes : [])])]; body.innerHTML = routes.length ? routes.map(r => `<button type="button" data-pick-fav-route="${r}" class="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-semibold text-sm text-slate-900 dark:text-white transition">${r}</button>`).join('') : '<p class="text-sm text-slate-500">Kayıtlı hat bulunamadı.</p>'; body.onclick = ev => { const rb = ev.target.closest('[data-pick-fav-route]'); if (!rb) return; const line = rb.dataset.pickFavRoute; closeModal('favRoutesModal'); switchEgoTab('routes'); const form = document.getElementById('egoLineSearchForm'); const inp = document.getElementById('egoLineInput') || form?.querySelector('input'); if (inp) inp.value = line; if (form) form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); }; openModal('favRoutesModal'); });
  document.getElementById('cancelFavStopBtn').addEventListener('click', () => closeModal('favStopModal'));
  document.getElementById('favPresetChips').addEventListener('click', e => {
    const b = e.target.closest('[data-fav-preset]'); if (!b) return;
    const inp = document.getElementById('favStopNameInput');
    inp.value = b.dataset.favPreset;
    inp.focus();
  });
  document.getElementById('favColorChips')?.addEventListener('click', e => { const b = e.target.closest('[data-fav-color-pick]'); if (!b) return; const col = b.dataset.favColorPick || 'default'; const inp = document.getElementById('favStopColorInput'); if (inp) inp.value = col; document.querySelectorAll('.fav-color-chip').forEach(c => { const on = (c.dataset.favColorPick || 'default') === col; c.classList.toggle('ring-2', on); c.classList.toggle('ring-offset-2', on); c.classList.toggle('ring-slate-900', on); c.classList.toggle('dark:ring-white', on); c.classList.toggle('scale-110', on); }); }); document.getElementById('favStopForm').addEventListener('submit', e => {
    e.preventDefault();
    const target = EGO_STOPS.find(s => s.code === _favModalTargetCode) || getCurrentEgoStop();
    if (!target) { closeModal('favStopModal'); return; }
    const rawVal = document.getElementById('favStopNameInput').value.trim();
    const finalName = (rawVal || target.name || `DURAK ${target.code}`).toLocaleUpperCase('tr-TR');
    target.name = finalName;
    const noteInp = document.getElementById('favStopNoteInput');
    if (noteInp) target.note = noteInp.value.trim().slice(0, 60);
    const walkInp = document.getElementById('favStopWalkMinInput');
    if (walkInp) {
      const wm = Math.max(0, Math.min(45, Math.round(Number(walkInp.value) || 0)));
      target.walkMin = wm;
    }
    const colorInp = document.getElementById('favStopColorInput'); if (colorInp) target.color = colorInp.value || 'default'; if (_favModalMode === 'fav') target.fav = true;
    saveStops();
    closeModal('favStopModal');
    if (!document.getElementById('stopsDrawerModal').classList.contains('hidden')) renderStopsDrawer();
    renderEgoView();
    showToast(_favModalMode === 'fav' ? `★ "${finalName}" favorilere eklendi!` : `Durak "${finalName}" güncellendi.`);
  });

  document.getElementById('egoShareStopBtn')?.addEventListener('click', shareCurrentEgoStop);
  document.getElementById('egoGoogleMapsStopBtn')?.addEventListener('click', () => {
    const stop = getCurrentEgoStop();
    if (!stop) { showToast('Önce bir durak seçin.'); return; }
    const hasExact = stop.hasExactCoords || Math.abs((stop.lat || 0) - 39.9208) > 0.0003;
    const url = hasExact
      ? buildGoogleMapsDirUrl({ destLat: stop.lat, destLng: stop.lng, mode: 'transit' })
      : buildGoogleMapsDirUrl({ destText: `${stop.name} ${stop.code}, Ankara`, mode: 'transit' });
    hapticTap('light');
    openExternalMapUrl(url);
  });
  document.getElementById('egoStopNoteBanner')?.addEventListener('click', () => {
    const st = getCurrentEgoStop();
    if (st) openFavStopPrompt(st, 'rename');
  });
  document.getElementById('egoRenameStopBtn').addEventListener('click', () => {
    const st = getCurrentEgoStop(); if (!st) { showToast('Önce bir durak seçin.'); return; }
    openFavStopPrompt(st, 'rename');
  });
  document.getElementById('egoToggleFavBtn').addEventListener('click', () => {
    const st = getCurrentEgoStop(); if (!st) { renderStopsDrawer(); openModal('stopsDrawerModal'); return; }
    hapticTap('light');
    if (st.fav) {
      st.fav = false;
      saveStops();
      renderEgoView();
      showToast('Favorilerden çıkarıldı.');
    } else {
      openFavStopPrompt(st, 'fav');
    }
  });
  document.getElementById('egoBackToListBtn').addEventListener('click', clearEgoStopToList);
  document.getElementById('egoStopName')?.addEventListener('click', () => {
    const stop = getCurrentEgoStop();
    if (!stop) return;
    const txt = `${stop.code} ${stop.name}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(() => showToast(`${txt} kopyalandı`)).catch(() => showToast(txt));
    } else {
      try {
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
        showToast(`${txt} kopyalandı`);
      } catch { showToast(txt); }
    }
    hapticTap('light');
  });
  document.getElementById('egoInlineSearch')?.addEventListener('input', e => { state.egoInlineQuery = e.target.value; renderEgoView(); });
  document.getElementById('stopLiveTrackBannerBtn')?.addEventListener('click', () => stopLiveBusTrack(false));
  const pinWBtn = document.getElementById('settingsPinWidgetBtn');
  if (pinWBtn && window.AndroidBridge && typeof window.AndroidBridge.requestPinBusWidget === 'function') {
    pinWBtn.classList.remove('hidden');
    pinWBtn.addEventListener('click', () => {
      closeModal('settingsModal');
      window.AndroidBridge.requestPinBusWidget();
    });
  }
  document.getElementById('egoFreshnessBadge')?.addEventListener('click', () => {
    const st = getCurrentEgoStop();
    if (!st || !state.proxyUrl) return;
    hapticTap('light');
    fetchLiveEgoStop(st.code, false);
  });
  document.getElementById('egoRouteChipsBar')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-route-chip]');
    if (!btn) return;
    state.egoRouteChip = btn.dataset.routeChip || '';
    hapticTap('light');
    renderEgoView();
  });

  // Landmark & saved stops clicks
  document.getElementById('egoBusesList').addEventListener('click', e => {
    const fn = e.target.closest('[data-find-nearby-stops]');
    if (fn) {
      if (!('geolocation' in navigator)) { showToast('Cihaz konum (GPS) desteklemiyor.'); return; }
      state.nearbyLoading = true; renderEgoView();
      navigator.geolocation.getCurrentPosition(async pos => {
        state.nearbyStopsList = await fetchNearbyStopsWithNames(pos.coords.latitude, pos.coords.longitude, 700, 8);
        state.nearbyLoading = false;
        renderEgoView();
        showToast(state.nearbyStopsList.length ? `${state.nearbyStopsList.length} yakın durak bulundu 📍` : '700 m içinde durak bulunamadı.');
      }, () => {
        state.nearbyLoading = false; renderEgoView();
        showToast('Konum izni alınamadı.');
      }, { enableHighAccuracy: true, timeout: 10000 });
      return;
    }
    const pinB = e.target.closest('[data-pin-route]');
    if (pinB) {
      const added = togglePinRoute(state.egoStopCode, pinB.dataset.pinRoute);
      renderEgoView();
      showToast(added ? `📌 Hat ${pinB.dataset.pinRoute} en üste sabitlendi!` : `Hat ${pinB.dataset.pinRoute} sabitlemesi kaldırıldı.`);
      return;
    }
    const lm = e.target.closest('[data-pick-landmark]');
    if (lm) { const f = ANKARA_LANDMARKS.find(x => x.code === lm.dataset.pickLandmark); if (f) selectEgoStop(f.code, f.name, f.address, f.lat, f.lng); return; }
    const ps = e.target.closest('[data-pick-saved]');
    if (ps) {
      selectEgoStop(
        ps.dataset.pickSaved,
        ps.dataset.pickName || '',
        ps.dataset.pickAddr || '',
        ps.dataset.pickLat ? Number(ps.dataset.pickLat) : null,
        ps.dataset.pickLng ? Number(ps.dataset.pickLng) : null
      );
      return;
    }
    const fsb = e.target.closest('[data-fav-saved]');
    if (fsb) {
      const st = EGO_STOPS.find(s => s.code === fsb.dataset.favSaved);
      if (st) openFavStopPrompt(st, 'fav');
      return;
    }
    if (e.target.closest('[data-toggle-fav-reorder]')) {
      state.favReorderMode = !state.favReorderMode;
      hapticTap('light');
      renderEgoView();
      return;
    }
    const fup = e.target.closest('[data-fav-move-up]');
    if (fup) { moveFavoriteStop(fup.dataset.favMoveUp, -1); return; }
    const fdn = e.target.closest('[data-fav-move-down]');
    if (fdn) { moveFavoriteStop(fdn.dataset.favMoveDown, 1); return; }
    const efi = e.target.closest('[data-edit-fav-inline]');
    if (efi) {
      const st = EGO_STOPS.find(s => s.code === efi.dataset.editFavInline);
      if (st) openFavStopPrompt(st, 'rename');
      return;
    }
    const ufi = e.target.closest('[data-unfav-inline]');
    if (ufi) {
      const st = EGO_STOPS.find(s => s.code === ufi.dataset.unfavInline);
      if (st) { if (!window.confirm(`"${st.name}" durağını favorilerden çıkarmak istediğinize emin misiniz?`)) return; st.fav = false; saveStops(); renderEgoView(); showToast('Favorilerden çıkarıldı.'); }
      return;
    }
    const ds = e.target.closest('[data-del-saved]');
    if (ds) {
      const i = EGO_STOPS.findIndex(s => s.code === ds.dataset.delSaved);
      if (i >= 0) { const st = EGO_STOPS[i]; if (st && st.fav && !window.confirm(`"${st.name}" favori durağını silmek istediğinize emin misiniz?`)) return; EGO_STOPS.splice(i, 1); saveStops(); renderEgoView(); }
      return;
    }
    const cr = e.target.closest('[data-clear-recent]');
    if (cr) {
      for (let i = EGO_STOPS.length - 1; i >= 0; i--) {
        if (!EGO_STOPS[i].fav) EGO_STOPS.splice(i, 1);
      }
      saveStops(); renderEgoView(); showToast('Son sorgulanan duraklar temizlendi.');
      return;
    }
    const mt = e.target.closest('[data-bus-menu-toggle]');
    if (mt) {
      const mk = mt.dataset.busMenuToggle;
      state.openBusMenuKey = (state.openBusMenuKey === mk) ? null : mk;
      syncOpenBusMenusInDom();
      hapticTap('light');
      return;
    }
    if (e.target.closest('[data-bus-menu-close]')) {
      state.openBusMenuKey = null;
      syncOpenBusMenusInDom();
      return;
    }
    const rmb = e.target.closest('[data-open-route-map]');
    if (rmb) { state.openBusMenuKey = null; syncOpenBusMenusInDom(); openEgoLineDirectly(rmb.dataset.openRouteMap, 'map'); return; }
    const rb = e.target.closest('[data-open-route]');
    if (rb) { state.openBusMenuKey = null; syncOpenBusMenusInDom(); openEgoLineDirectly(rb.dataset.openRoute, 'times'); return; }
    const fb = e.target.closest('[data-follow-bus]');
    if (fb) {
      state.openBusMenuKey = null; syncOpenBusMenusInDom();
      startLiveBusTrack(fb.dataset.followBus, fb.dataset.followBusKey || '');
      return;
    }
    const ab = e.target.closest('[data-quick-bus-alarm]');
    if (ab) { state.openBusMenuKey = null; syncOpenBusMenusInDom(); openQuickAlarm({ type: 'ego', line: ab.dataset.quickBusAlarm, busKey: ab.dataset.quickBusKey || '' }); return; }
  });
  // Touch & mouse pointer drag-and-drop reordering for Favori Duraklarım
  document.getElementById('egoBusesList').addEventListener('pointerdown', e => {
    const handle = e.target.closest('[data-fav-drag]');
    if (!handle || !state.favReorderMode) return;
    const tile = handle.closest('.fav-stop-tile[data-fav-code]');
    const wrap = tile ? tile.closest('.fav-list-wrap') : null;
    if (!tile || !wrap) return;
    e.preventDefault();
    tile.classList.add('fav-dragging');
    hapticTap('light');
    const onMove = ev => {
      const y = ev.clientY;
      const siblings = [...wrap.querySelectorAll('.fav-stop-tile[data-fav-code]')];
      const curIdx = siblings.indexOf(tile);
      for (let i = 0; i < siblings.length; i++) {
        if (i === curIdx) continue;
        const sib = siblings[i];
        const rect = sib.getBoundingClientRect();
        const mid = rect.top + rect.height / 2;
        if (i < curIdx && y < mid) {
          wrap.insertBefore(tile, sib);
          hapticTap('light');
          break;
        }
        if (i > curIdx && y > mid) {
          wrap.insertBefore(tile, sib.nextSibling);
          hapticTap('light');
          break;
        }
      }
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      tile.classList.remove('fav-dragging');
      const orderedCodes = [...wrap.querySelectorAll('.fav-stop-tile[data-fav-code]')].map(el => el.dataset.favCode);
      applyFavoriteCodeOrder(orderedCodes);
      renderEgoView();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  });
  document.getElementById('stopsDrawerModal').addEventListener('click', e => {
    const lm = e.target.closest('[data-pick-landmark]');
    if (lm) { const f = ANKARA_LANDMARKS.find(x => x.code === lm.dataset.pickLandmark); if (f) { selectEgoStop(f.code, f.name, f.address, f.lat, f.lng); closeModal('stopsDrawerModal'); switchEgoTab('stop'); } return; }
    const fsb = e.target.closest('[data-fav-saved]');
    if (fsb) {
      const st = EGO_STOPS.find(s => s.code === fsb.dataset.favSaved);
      if (st) { closeModal('stopsDrawerModal'); openFavStopPrompt(st, 'fav'); }
      return;
    }
    const pb = e.target.closest('[data-pick-saved]');
    if (pb) { selectEgoStop(pb.dataset.pickSaved); closeModal('stopsDrawerModal'); switchEgoTab('stop'); return; }
    const db = e.target.closest('[data-del-saved]');
    if (db) { const i = EGO_STOPS.findIndex(s => s.code === db.dataset.delSaved); if (i >= 0) { const st = EGO_STOPS[i]; if (st && st.fav && !window.confirm(`"${st.name}" favori durağını silmek istediğinize emin misiniz?`)) return; EGO_STOPS.splice(i, 1); } if (state.egoStopCode === db.dataset.delSaved) state.egoStopCode = EGO_STOPS[0]?.code || ''; saveStops(); renderStopsDrawer(); renderEgoView(); }
  });
  document.getElementById('clearStopsBtn').addEventListener('click', () => { EGO_STOPS.length = 0; state.egoStopCode = ''; state.liveBuses = []; saveStops(); renderStopsDrawer(); renderEgoView(); showToast('Tüm duraklar silindi.'); });

  // EGO Map floating controls & road view toggle
  document.getElementById('egoMapLiveBtn').addEventListener('click', () => {
    if (state.egoMapSub !== 'live') setEgoMapSubMode('live');
  });
  document.getElementById('egoMapRoadBtn').addEventListener('click', () => {
    if (state.egoMapSub !== 'road') {
      pushAppBackSnapshot(getNavSnapshot());
      pushNavHistory();
      setEgoMapSubMode('road');
    }
  });
  document.getElementById('egoFocusStopBtn').addEventListener('click', () => {
    const cur = getCurrentEgoStop();
    state.egoMapOverlayRoute = '';
    hapticTap('light');
    if (cur) {
      state.egoMapFocusMode = 'stop';
      egoMapUserLocked = false;
      lastEgoFitKey = '';
      renderEgoView();
      if (egoStopMarker) egoStopMarker.openPopup();
    } else {
      state.egoMapFocusMode = 'all';
      egoMapUserLocked = false;
      lastEgoFitKey = '';
      if (egoMap) runEgoMapMove(() => egoMap.setView([39.92077, 32.85411], 14));
      fetchNearbyLiveBuses(39.92077, 32.85411, true, false);
    }
  });
  document.getElementById('egoCenterMapBtn').addEventListener('click', () => {
    state.egoMapFocusMode = 'all';
    egoMapUserLocked = false;
    lastEgoFitKey = '';
    hapticTap('light');
    renderEgoView();
  });
  document.getElementById('egoMapScanHereBtn')?.addEventListener('click', () => {
    if (!egoMap) return;
    const c = egoMap.getCenter();
    state.egoMapFocusMode = 'all';
    hapticTap('light');
    fetchNearbyLiveBuses(c.lat, c.lng, true, false);
  });
  document.getElementById('egoMapRefreshBusesBtn')?.addEventListener('click', () => {
    const c = egoMap ? egoMap.getCenter() : (state.nearbyMapCenter || { lat: 39.92077, lng: 32.85411 });
    hapticTap('light');
    fetchNearbyLiveBuses(c.lat, c.lng, true, false);
  });
  document.getElementById('homeOpenGoBtn')?.addEventListener('click', () => {
    switchAppMode('ego');
    switchEgoTab('go');
  });

  // NASIL GİDERİM Controls
  let _goActiveField = 'to', _goSuggestTimer = null, _goLastCandidates = [];
  const goFromIn = document.getElementById('goFromInput'), goToIn = document.getElementById('goToInput'), goSugBox = document.getElementById('goPlaceSuggestBox');

  function showGoSuggestions(field, q) {
    _goActiveField = field;
    clearTimeout(_goSuggestTimer);
    _goSuggestTimer = setTimeout(async () => {
      const list = await searchAnkaraPlaces(q);
      _goLastCandidates = list;
      if (!list.length) { goSugBox.classList.add('hidden'); return; }
      goSugBox.innerHTML = list.map((item, i) => `
        <button type="button" data-go-sug="${i}" class="w-full text-left px-2.5 py-2 rounded-xl hover:opacity-90 surface-sub flex items-center justify-between gap-2 transition">
          <div class="min-w-0">
            <div class="text-xs font-extrabold text-main truncate">${escHtml(item.label)}</div>
            <div class="text-[10px] text-muted truncate">${escHtml(item.sub || 'Ankara')}</div>
          </div>
          <span class="text-[10px] font-black shrink-0" style="color:var(--accent-text)">Seç</span>
        </button>`).join('');
      goSugBox.classList.remove('hidden');
    }, 180);
  }

  goFromIn.addEventListener('focus', () => showGoSuggestions('from', goFromIn.value));
  goFromIn.addEventListener('input', () => showGoSuggestions('from', goFromIn.value));
  goToIn.addEventListener('focus', () => showGoSuggestions('to', goToIn.value));
  goToIn.addEventListener('input', () => showGoSuggestions('to', goToIn.value));

  goSugBox.addEventListener('click', e => {
    const b = e.target.closest('[data-go-sug]'); if (!b) return;
    const picked = _goLastCandidates[Number(b.dataset.goSug)];
    if (!picked) return;
    goSugBox.classList.add('hidden');
    if (_goActiveField === 'from') {
      state.goFrom = { label: picked.label, lat: picked.lat, lng: picked.lng, isGps: false };
      goFromIn.value = picked.label;
      if (state.goTo) planAnkaraJourney(); else renderEgoGoTab();
    } else {
      state.goTo = { label: picked.label, lat: picked.lat, lng: picked.lng };
      goToIn.value = picked.label;
      planAnkaraJourney();
    }
  });

  document.getElementById('goMyLocBtn').addEventListener('click', () => {
    if (!('geolocation' in navigator)) { showToast('Cihaz konumu desteklemiyor.'); return; }
    showToast('Konum alınıyor...');
    navigator.geolocation.getCurrentPosition(pos => {
      state.goFrom = { label: '📍 Mevcut Konumum', lat: pos.coords.latitude, lng: pos.coords.longitude, isGps: true };
      goFromIn.value = '📍 Mevcut Konumum';
      goSugBox.classList.add('hidden');
      if (state.goTo) planAnkaraJourney(); else renderEgoGoTab();
      showToast('Konumunuz ve yakın duraklar güncellendi ✓');
    }, () => showToast('Konum izni alınamadı; başlangıç yerini yazabilirsiniz.'));
  });

  document.getElementById('goSwapBtn').addEventListener('click', () => {
    ensureDefaultGoOrigin();
    if (!state.goTo) return;
    const tmp = state.goFrom;
    state.goFrom = state.goTo;
    state.goTo = tmp;
    goFromIn.value = state.goFrom.label;
    goToIn.value = state.goTo.label;
    planAnkaraJourney();
  });

  document.getElementById('goPlanBtn').addEventListener('click', async () => {
    clearTimeout(_goSuggestTimer);
    goSugBox.classList.add('hidden');
    if (!state.goTo || goToIn.value.trim() !== state.goTo.label) {
      const hits = await searchAnkaraPlaces(goToIn.value.trim());
      if (hits.length) {
        state.goTo = { label: hits[0].label, lat: hits[0].lat, lng: hits[0].lng };
        goToIn.value = hits[0].label;
      }
    }
    if (goFromIn.value.trim() && (!state.goFrom || goFromIn.value.trim() !== state.goFrom.label)) {
      const hitsF = await searchAnkaraPlaces(goFromIn.value.trim());
      if (hitsF.length) {
        state.goFrom = { label: hitsF[0].label, lat: hitsF[0].lat, lng: hitsF[0].lng, isGps: false };
        goFromIn.value = hitsF[0].label;
      }
    }
    planAnkaraJourney();
  });
  document.getElementById('goGoogleMapsBtn')?.addEventListener('click', async () => {
    clearTimeout(_goSuggestTimer);
    goSugBox.classList.add('hidden');
    const toVal = goToIn.value.trim();
    if (!toVal && !state.goTo) {
      goToIn.focus();
      showToast('Önce gidilecek yeri yazın veya seçin.');
      return;
    }
    let destLat = null, destLng = null, destText = '';
    if (state.goTo && (!toVal || toVal === state.goTo.label)) {
      destLat = state.goTo.lat; destLng = state.goTo.lng; destText = state.goTo.label;
    } else {
      const hits = await searchAnkaraPlaces(toVal);
      if (hits.length) {
        state.goTo = { label: hits[0].label, lat: hits[0].lat, lng: hits[0].lng };
        goToIn.value = hits[0].label;
        destLat = hits[0].lat; destLng = hits[0].lng; destText = hits[0].label;
      } else {
        destText = `${toVal}, Ankara`;
      }
    }
    let originLat = null, originLng = null, originText = '';
    const fromVal = goFromIn.value.trim();
    if (fromVal && !/konumum/i.test(fromVal)) {
      if (state.goFrom && !state.goFrom.isGps && fromVal === state.goFrom.label) {
        originLat = state.goFrom.lat; originLng = state.goFrom.lng; originText = state.goFrom.label;
      } else {
        const hitsF = await searchAnkaraPlaces(fromVal);
        if (hitsF.length) {
          originLat = hitsF[0].lat; originLng = hitsF[0].lng; originText = hitsF[0].label;
        } else {
          originText = `${fromVal}, Ankara`;
        }
      }
    }
    const url = buildGoogleMapsDirUrl({ originLat, originLng, originText, destLat, destLng, destText, mode: 'transit' });
    hapticTap('light');
    openExternalMapUrl(url);
  });
  goToIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); document.getElementById('goPlanBtn').click(); } });

  document.getElementById('goQuickDestChips').addEventListener('click', e => {
    const b = e.target.closest('[data-go-quick]'); if (!b) return;
    const p = ANKARA_PLACES[Number(b.dataset.goQuick)];
    if (!p) return;
    goSugBox.classList.add('hidden');
    state.goTo = { label: p.label, lat: p.lat, lng: p.lng };
    goToIn.value = p.label;
    planAnkaraJourney();
  });

  document.getElementById('goZoomBoardBtn').addEventListener('click', () => renderGoLeafletMap(true));
  document.getElementById('goZoomFullBtn').addEventListener('click', () => renderGoLeafletMap(false));

  document.getElementById('mapRouteMiniWin')?.addEventListener('click', e => {
    if (e.target.closest('[data-toggle-map-win]')) {
      state.mapSummaryOpen = !state.mapSummaryOpen;
      renderMapRouteMiniWin(getCurrentEgoStop(), getActiveEgoBuses());
    }
  });
  document.getElementById('ego-tab-go').addEventListener('click', e => {
    if (e.target.closest('[data-go-open-gmaps]')) {
      document.getElementById('goGoogleMapsBtn')?.click();
      return;
    }
    if (e.target.closest('[data-toggle-go-win]')) {
      state.goSummaryOpen = !state.goSummaryOpen;
      renderEgoGoTab();
      return;
    }
    const ol = e.target.closest('[data-go-open-line]');
    if (ol) { openEgoLineDirectly(ol.dataset.goOpenLine, 'times'); return; }
    const gga = e.target.closest('[data-go-gps-alight]');
    if (gga) {
      const p = state.goPlans[Number(gga.dataset.goGpsAlight)];
      if (p && p.alightStop) armGpsAlightAlarm({ stopCode: p.alightStop.code, stopName: p.alightStop.name, lat: p.alightStop.lat, lng: p.alightStop.lng, radiusM: 350 });
      return;
    }
    const os = e.target.closest('[data-go-open-stop]');
    if (os) { selectEgoStop(os.dataset.goOpenStop); switchEgoTab('stop'); return; }
    const orl = e.target.closest('[data-go-open-rail]');
    if (orl) {
      const lk = orl.dataset.goOpenRail;
      state.railDirByLine[lk] = Number(orl.dataset.goRailDir || 0);
      selectRailSystem(lk, orl.dataset.goRailSt);
      switchAppMode('train');
      return;
    }
    const fb = e.target.closest('[data-go-focus-board]');
    if (fb) {
      state.goSelectedIdx = Number(fb.dataset.goFocusBoard) || 0;
      renderGoLeafletMap(true);
      document.getElementById('goMapCard')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    const pp = e.target.closest('[data-go-pick-plan]');
    if (pp && !e.target.closest('button')) {
      const nextIdx = Number(pp.dataset.goPickPlan) || 0;
      if (state.goSelectedIdx !== nextIdx) { state.goSelectedIdx = nextIdx; renderEgoGoTab(); }
    }
  });
  document.getElementById('egoUserLocBtn').addEventListener('click', () => {
    if (!('geolocation' in navigator)) { showToast('Konum desteklenmiyor.'); return; }
    navigator.geolocation.getCurrentPosition(pos => {
      const { latitude: lat, longitude: lng } = pos.coords;
      state.mapUserCoords = { lat, lng };
      if (!egoMap) renderEgoView();
      if (egoMap && typeof L !== 'undefined') {
        if (!egoUserMarker) egoUserMarker = L.circleMarker([lat, lng], { radius: 8, fillColor: '#2563EB', color: '#FFFFFF', weight: 3, fillOpacity: 1 }).bindPopup('<strong>Konumunuz</strong>').addTo(egoMap);
        else egoUserMarker.setLatLng([lat, lng]);
        runEgoMapMove(() => egoMap.setView([lat, lng], 15));
        egoMapUserLocked = true;
        state.egoMapFocusMode = 'all';
        fetchNearbyLiveBuses(lat, lng, true, false);
        hapticTap('light');
        showToast('Konumunuz ve yakındaki otobüsler güncelleniyor 📍');
      }
    }, () => showToast('Konum izni alınamadı.'));
  });

  // EGO Route Autocomplete (dedicated Hat Ara screen)
  const lineInputEl = document.getElementById('egoLineInput'), lineSuggestEl = document.getElementById('egoLineSuggestBox');
  lineInputEl.addEventListener('input', () => {
    const q = lineInputEl.value.trim(); clearTimeout(_lineSuggestTimer);
    if (!q) { lineSuggestEl.classList.add('hidden'); return; }
    const ql = q.toLocaleLowerCase('tr-TR');
    const curSt = getCurrentEgoStop();
    const localPool = [...new Set([...(curSt?.routes || []), ...Object.keys(ROUTES_DB)])]
      .filter(code => code.toLocaleLowerCase('tr-TR').includes(ql) || (ROUTES_DB[code]?.name || '').toLocaleLowerCase('tr-TR').includes(ql))
      .slice(0, 8)
      .map(code => ({ code, label: ROUTES_DB[code] ? `${code} - ${ROUTES_DB[code].name}` : code }));
    if (localPool.length) {
      lineSuggestEl.innerHTML = localPool.map(l => `<button type="button" data-suggest-line="${escHtml(l.code)}" class="px-2.5 py-1.5 rounded-xl surface-sub text-[11px] font-bold text-main">${escHtml(l.label)}</button>`).join('');
      lineSuggestEl.classList.remove('hidden');
    } else if (!state.proxyUrl) {
      lineSuggestEl.classList.add('hidden');
    }
    if (!state.proxyUrl) return;
    _lineSuggestTimer = setTimeout(async () => {
      try {
        const res = await fetch(`${state.proxyUrl}/api/lines?q=${encodeURIComponent(q)}`);
        if (!res.ok) return;
        const d = await res.json();
        if (!d.ok || !d.lines?.length) return;
        lineSuggestEl.innerHTML = d.lines.slice(0, 12).map(l => `<button type="button" data-suggest-line="${escHtml(l.code)}" class="px-2.5 py-1.5 rounded-xl surface-sub text-[11px] font-bold text-main">${escHtml(l.label || l.code)}</button>`).join('');
        lineSuggestEl.classList.remove('hidden');
      } catch {}
    }, 280);
  });
  lineSuggestEl.addEventListener('click', e => {
    const b = e.target.closest('[data-suggest-line]'); if (!b) return;
    lineInputEl.value = b.dataset.suggestLine; lineSuggestEl.classList.add('hidden');
    state.egoRouteNo = b.dataset.suggestLine; state.egoRouteStopFilter = ''; state.egoRouteSelectedNote = '';
    if (state.proxyUrl) fetchEgoRouteData(state.egoRouteNo); renderEgoView();
  });
  document.getElementById('egoLineSearchForm').addEventListener('submit', e => {
    e.preventDefault(); const v = lineInputEl.value.trim().toUpperCase(); if (!v) return;
    lineSuggestEl.classList.add('hidden'); state.egoRouteNo = v; state.egoRouteStopFilter = ''; state.egoRouteSelectedNote = '';
    if (state.proxyUrl) fetchEgoRouteData(v); renderEgoView();
  });
  document.getElementById('egoQuickRoutes').addEventListener('click', e => {
    const b = e.target.closest('[data-pick-line]'); if (!b) return;
    state.egoRouteNo = b.dataset.pickLine; lineInputEl.value = state.egoRouteNo; lineSuggestEl.classList.add('hidden');
    state.egoRouteStopFilter = ''; state.egoRouteSelectedNote = '';
    if (state.proxyUrl) fetchEgoRouteData(state.egoRouteNo); renderEgoView();
  });
  document.querySelectorAll('.ego-rsub-btn').forEach(btn => btn.addEventListener('click', () => {
    state.egoRouteSub = btn.dataset.routeSub;
    document.querySelectorAll('.ego-rsub-btn').forEach(b => { b.className = b.dataset.routeSub === state.egoRouteSub ? 'ego-rsub-btn py-2 rounded-lg text-[11px] font-bold seg-active' : 'ego-rsub-btn py-2 rounded-lg text-[11px] font-bold seg-idle'; });
    renderEgoView();
  }));

  document.getElementById('egoRouteBody').addEventListener('click', e => {
    const pm = e.target.closest('[data-pin-route-main]');
    if (pm) { state.egoMapOverlayRoute = pm.dataset.pinRouteMain; state.egoMapSub = 'live'; egoMapUserLocked = false; lastEgoFitKey = ''; switchEgoTab('map'); return; }
    const nb = e.target.closest('[data-sched-note]'); if (nb) { state.egoRouteSelectedNote = nb.dataset.schedNote; renderEgoView(); return; }
    if (e.target.closest('[data-clear-note]')) { state.egoRouteSelectedNote = ''; renderEgoView(); return; }
    const ga = e.target.closest('[data-gps-alight-code]');
    if (ga) { armGpsAlightAlarm({ stopCode: ga.dataset.gpsAlightCode, stopName: ga.dataset.gpsAlightName || ga.dataset.gpsAlightCode, radiusM: 350 }); return; }
    const jb = e.target.closest('[data-jump-stop]'); if (jb) { selectEgoStop(jb.dataset.jumpStop, jb.dataset.jumpName || '', jb.dataset.jumpAddr || ''); switchEgoTab('stop'); return; }
    const db = e.target.closest('[data-ego-rday]'); if (db) { state.egoRouteDay = db.dataset.egoRday; state.egoRouteSelectedNote = ''; renderEgoView(); }
  });
  document.getElementById('egoRouteBody').addEventListener('input', e => {
    if (e.target.id === 'egoRouteStopFilterInput') {
      state.egoRouteStopFilter = e.target.value; const pos = e.target.selectionStart; renderEgoView();
      const nf = document.getElementById('egoRouteStopFilterInput'); if (nf) { nf.focus(); try { nf.setSelectionRange(pos, pos); } catch {} }
    }
  });

  // UNIFIED RAIL Controls (Başkentray B1, Metro M1-M2-M3, Metro M4, Ankaray A1)
  document.getElementById('railSystemBar').addEventListener('click', e => {
    const b = e.target.closest('[data-rail-sys]'); if (!b) return;
    selectRailSystem(b.dataset.railSys);
  });
  document.getElementById('trainTransferBadges').addEventListener('click', e => {
    const b = e.target.closest('[data-rail-transfer]'); if (!b) return;
    const targetSys = b.dataset.railTransfer, targetSt = b.dataset.railTrSt || null;
    selectRailSystem(targetSys, targetSt);
    showToast(`${getRailSystemSpec(targetSys).name} hattına geçildi`);
  });
  document.querySelectorAll('.train-nav-btn').forEach(b => b.addEventListener('click', () => switchTrainTab(b.dataset.trainTab)));
  document.getElementById('trainStationSelect').addEventListener('change', e => {
    setActiveRailStationCode(e.target.value);
    updateHomeTrainPreview();
    renderTrainView();
  });
  document.getElementById('trainFavBtn').addEventListener('click', () => {
    const lk = state.railLine, code = getActiveRailStationCode(lk);
    const list = state.railFavsByLine[lk] || (state.railFavsByLine[lk] = []);
    const i = list.indexOf(code);
    if (i >= 0) list.splice(i, 1); else list.unshift(code);
    saveRailFavs(); renderTrainView();
    showToast(i >= 0 ? 'Favoriden çıkarıldı.' : 'Favorilere eklendi ★');
  });
  document.getElementById('trainFavRibbon').addEventListener('click', e => {
    const b = e.target.closest('[data-tfav]'); if (!b) return;
    setActiveRailStationCode(b.dataset.tfav); renderTrainView();
  });
  document.getElementById('trainGpsBtn').addEventListener('click', () => {
    if (!('geolocation' in navigator)) { showToast('Konum desteklenmiyor.'); return; }
    navigator.geolocation.getCurrentPosition(pos => {
      const spec = getRailSystemSpec(state.railLine);
      let best = spec.canonical[0], bestD = Infinity;
      spec.canonical.forEach(s => { const d = haversineKm(pos.coords.latitude, pos.coords.longitude, s.la, s.lo); if (d < bestD) { bestD = d; best = s; } });
      setActiveRailStationCode(best.c); renderTrainView(); showToast(`En yakın: ${best.n} (${bestD.toFixed(1)} km)`);
    }, () => showToast('Konum izni alınamadı.'));
  });
  function triggerRailDirectionTurn(targetDir) {
    const lk = state.railLine;
    const curDir = state.railDirByLine[lk] ?? 1;
    const nextDir = (typeof targetDir === 'number') ? targetDir : (curDir === 1 ? 0 : 1);
    if (nextDir === curDir || _railPano.animating) return;
    hapticTap('medium');
    const applyDir = () => {
      state.railDirByLine[lk] = nextDir;
      if (lk === 'B1') {
        const name = nextDir === 1 ? 'kayas' : 'sincan';
        state.trainFocusDir = name;
        try { localStorage.setItem('au_train_focus_dir', name); } catch {}
      }
      renderTrainView();
    };
    startRailPanoramaPan(nextDir, applyDir);
  }
  document.getElementById('trainTurnDirBtn')?.addEventListener('click', () => triggerRailDirectionTurn());
  document.getElementById('trainOppDirStrip')?.addEventListener('click', () => triggerRailDirectionTurn());
  document.getElementById('focusDirSincanBtn').addEventListener('click', () => triggerRailDirectionTurn(0));
  document.getElementById('focusDirKayasBtn').addEventListener('click', () => triggerRailDirectionTurn(1));

  // Interactive horizontal swipe on the panoramic platform canvas
  const _panoStage = document.getElementById('trainStageCard');
  if (_panoStage) {
    let pStartX = 0, pStartY = 0, pStartYaw = 0, pMoved = false, pLockedAxis = '';
    _panoStage.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      if (_railPano.animating) return;
      pStartX = e.clientX;
      pStartY = e.clientY;
      pStartYaw = _railPano.yaw;
      pMoved = false;
      pLockedAxis = '';
    });
    _panoStage.addEventListener('pointermove', e => {
      if (!pStartX && !pStartY) return;
      const dx = e.clientX - pStartX;
      const dy = e.clientY - pStartY;
      if (!pLockedAxis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
        pLockedAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
      }
      if (pLockedAxis !== 'x') return;
      pMoved = true;
      _railPano.dragging = true;
      const w = Math.max(200, _panoStage.getBoundingClientRect().width);
      const next = pStartYaw - dx / (w * 0.95);
      _railPano.yaw = Math.max(-0.06, Math.min(1.06, next));
      ensureRailPanoLoop();
    });
    const finishDrag = (e) => {
      if (!pStartX && !pStartY) return;
      const dx = e.clientX - pStartX;
      const wasDrag = pMoved && pLockedAxis === 'x';
      pStartX = 0; pStartY = 0; pMoved = false; pLockedAxis = '';
      _railPano.dragging = false;
      if (!wasDrag) return;
      const curDir = state.railDirByLine[state.railLine] ?? 1;
      const threshold = 0.22;
      let targetDir = curDir;
      if (curDir === 1 && (_railPano.yaw > threshold || dx < -55)) targetDir = 0;
      else if (curDir === 0 && (_railPano.yaw < 1 - threshold || dx > 55)) targetDir = 1;
      if (targetDir !== curDir) {
        triggerRailDirectionTurn(targetDir);
      } else {
        startRailPanoramaPan(curDir, null);
      }
    };
    _panoStage.addEventListener('pointerup', finishDrag);
    _panoStage.addEventListener('pointercancel', finishDrag);
  }

  document.getElementById('closeRailExitModalBtn')?.addEventListener('click', () => closeModal('railExitStopsModal'));
  document.getElementById('railExitStopsList')?.addEventListener('click', e => {
    const b = e.target.closest('[data-exit-stop-code]');
    if (!b) return;
    const code = b.dataset.exitStopCode;
    const name = b.dataset.exitStopName || '';
    const addr = b.dataset.exitStopAddr || '';
    const lat = b.dataset.exitStopLat ? Number(b.dataset.exitStopLat) : null;
    const lng = b.dataset.exitStopLng ? Number(b.dataset.exitStopLng) : null;
    const linesRaw = b.dataset.exitStopLines || '';
    closeModal('railExitStopsModal');
    selectEgoStop(code, name, addr, lat, lng);
    if (linesRaw) {
      const stObj = EGO_STOPS.find(s => s.code === code);
      if (stObj && (!stObj.routes || !stObj.routes.length)) {
        stObj.routes = linesRaw.split(',').filter(Boolean).slice(0, 12);
        saveStops();
      }
    }
    switchAppMode('ego');
    switchEgoTab('stop');
  });
  document.getElementById('trainExitStopsBtn')?.addEventListener('click', async () => {
    const spec = getRailSystemSpec(state.railLine);
    const stCode = getActiveRailStationCode(state.railLine);
    const st = spec.canonical.find(s => s.c === stCode);
    if (!st) return;
    const titleEl = document.getElementById('railExitModalTitle');
    const subEl = document.getElementById('railExitModalSub');
    const listEl = document.getElementById('railExitStopsList');
    if (titleEl) titleEl.textContent = `🚌 ${st.n} Çıkışındaki Duraklar`;
    if (subEl) subEl.textContent = `${spec.name} istasyonu çevresindeki EGO durakları`;
    if (listEl) listEl.innerHTML = `<div class="surface-sub rounded-2xl p-5 text-center text-xs font-bold text-muted">Durak isimleri ve hatlar yükleniyor...</div>`;
    openModal('railExitStopsModal');
    const stops = await fetchNearbyStopsWithNames(st.la, st.lo, 650, 12);
    if (!listEl) return;
    if (!stops.length) {
      listEl.innerHTML = `<div class="surface-sub rounded-2xl p-5 text-center text-xs font-bold text-muted">650 m çevrede EGO otobüs durağı bulunamadı.</div>`;
      return;
    }
    listEl.innerHTML = stops.map(ns => {
      const compass = getCompassTr(ns.dx, ns.dy);
      const shownLines = Array.isArray(ns.lines) ? ns.lines.slice(0, 6) : [];
      const extra = Array.isArray(ns.lines) ? Math.max(0, ns.lines.length - shownLines.length) : 0;
      return `<button type="button" data-exit-stop-code="${escHtml(ns.code)}" data-exit-stop-name="${escHtml(ns.name)}" data-exit-stop-addr="${escHtml(ns.address || '')}" data-exit-stop-lat="${escHtml(ns.lat)}" data-exit-stop-lng="${escHtml(ns.lng)}" data-exit-stop-lines="${escHtml((ns.lines || []).slice(0, 12).join(','))}" class="w-full p-3 rounded-2xl surface-sub text-left space-y-1.5 transition active:scale-[0.985]">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="text-[13.5px] font-extrabold text-main leading-snug break-words">${escHtml(ns.name)}</div>
            ${ns.address ? `<div class="text-[10.5px] text-muted truncate mt-0.5">${escHtml(ns.address)}</div>` : ''}
          </div>
          <div class="text-right shrink-0 space-y-0.5">
            <span class="inline-block px-2 py-0.5 rounded-lg btn-accent text-[10.5px] font-black tabular-nums">${escHtml(ns.code)}</span>
            <div class="text-[10px] font-extrabold tabular-nums" style="color:var(--accent-text)">${Math.round(ns.distM)} m • ${escHtml(compass)}</div>
          </div>
        </div>
        ${shownLines.length ? `<div class="flex flex-wrap gap-1 pt-0.5">${shownLines.map(ln => `<span class="px-2 py-0.5 rounded-md surface-card border text-[10px] font-extrabold text-sub" style="border-color:var(--border)">${escHtml(ln)}</span>`).join('')}${extra > 0 ? `<span class="px-1.5 py-0.5 rounded-md surface-card text-[10px] font-bold text-muted">+${extra}</span>` : ''}</div>` : ''}
      </button>`;
    }).join('');
  });
  document.getElementById('trainDayToggleBtn').addEventListener('click', () => { cycleRailDay(); updateHomeChips(); renderTrainView(); });
  document.getElementById('trainQuickBoardAlarmBtn').addEventListener('click', () => {
    const t = getAnkaraTimeParts(), lk = state.railLine, spec = getRailSystemSpec(lk), stCode = getActiveRailStationCode(lk);
    const st = spec.canonical.find(s => s.c === stCode) || spec.canonical[0];
    const dirIdx = state.railDirByLine[lk] ?? 1, dirObj = spec.dirs[dirIdx];
    const nextTr = getNextRailForStation(lk, stCode, dirIdx, t.h * 60 + t.m + t.s / 60)[0];
    if (!nextTr) { showToast('Sefer bulunamadı.'); return; }
    openQuickAlarm({ type: 'train', waitSec: Math.max(10, nextTr.diffSec - 120), label: `${spec.name} ${st.n} (${dirObj.to} ${nextTr.arrStr})` });
  });

  document.getElementById('trainMapGlobalBtn').addEventListener('click', () => {
    state.trainMapSub = 'global'; document.getElementById('trainMapGlobalBox').classList.remove('hidden'); document.getElementById('trainMapCloseBox').classList.add('hidden');
    document.getElementById('trainMapGlobalBtn').className = 'py-1.5 rounded-lg text-xs font-bold seg-active'; document.getElementById('trainMapCloseBtn').className = 'py-1.5 rounded-lg text-xs font-bold seg-idle'; renderTrainView(); syncActiveSceneVideos();
  });
  document.getElementById('trainMapCloseBtn').addEventListener('click', () => {
    state.trainMapSub = 'close'; document.getElementById('trainMapCloseBox').classList.remove('hidden'); document.getElementById('trainMapGlobalBox').classList.add('hidden');
    document.getElementById('trainMapCloseBtn').className = 'py-1.5 rounded-lg text-xs font-bold seg-active'; document.getElementById('trainMapGlobalBtn').className = 'py-1.5 rounded-lg text-xs font-bold seg-idle'; renderTrainView(); syncActiveSceneVideos();
  });
  document.getElementById('trainZoomInBtn').addEventListener('click', () => setGlobalMapZoom(globalMapView.zoom + 0.6));
  document.getElementById('trainZoomOutBtn').addEventListener('click', () => setGlobalMapZoom(globalMapView.zoom - 0.6));
  document.getElementById('trainZoomResetBtn').addEventListener('click', () => setGlobalMapZoom(1));

  const gCanvas = document.getElementById('trainGlobalCanvas');
  if (gCanvas) {
    let dragging = false, movedDist = 0, lastX = 0, lastY = 0, pinchDist = 0;
    gCanvas.addEventListener('wheel', e => { e.preventDefault(); setGlobalMapZoom(globalMapView.zoom + (e.deltaY < 0 ? 0.35 : -0.35)); }, { passive: false });
    gCanvas.addEventListener('pointerdown', e => { dragging = true; movedDist = 0; lastX = e.clientX; lastY = e.clientY; try { gCanvas.setPointerCapture(e.pointerId); } catch {} });
    gCanvas.addEventListener('pointermove', e => {
      if (!dragging) return; const dx = e.clientX - lastX, dy = e.clientY - lastY; movedDist += Math.hypot(dx, dy);
      if (globalMapView.zoom > 1) { globalMapView.panX += dx; globalMapView.panY += dy; const t = getAnkaraTimeParts(); drawTrainGlobalCanvas(t.h * 60 + t.m + t.s / 60); }
      lastX = e.clientX; lastY = e.clientY;
    });
    gCanvas.addEventListener('pointerup', e => {
      if (dragging && movedDist < 8) {
        const rect = gCanvas.getBoundingClientRect(), tx = e.clientX - rect.left, ty = e.clientY - rect.top;
        let best = null, bestD = 22; globalMapView.stationPoints.forEach(pt => { const d = Math.hypot(pt.x - tx, pt.y - ty); if (d < bestD) { bestD = d; best = pt; } });
        if (best) { setActiveRailStationCode(best.code); renderTrainView(); showToast(`Seçildi: ${best.name}`); }
      }
      dragging = false;
    });
    gCanvas.addEventListener('pointercancel', () => { dragging = false; });
    gCanvas.addEventListener('touchstart', e => { if (e.touches.length === 2) { dragging = false; pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); } }, { passive: true });
    gCanvas.addEventListener('touchmove', e => { if (e.touches.length === 2 && pinchDist > 0) { const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); setGlobalMapZoom(globalMapView.zoom * (d / pinchDist)); pinchDist = d; } }, { passive: true });
  }

  // Trip & Schedule controls
  const tTimeEl = document.getElementById('tripTimeInput');
  tTimeEl.value = `${String(initT.h).padStart(2, '0')}:${String(initT.m).padStart(2, '0')}`;
  tTimeEl.addEventListener('input', () => { state.tripSelectedDepIdx = 0; renderTrainView(); });
  document.getElementById('tripNowBtn').addEventListener('click', () => { const now = getAnkaraTimeParts(); tTimeEl.value = `${String(now.h).padStart(2, '0')}:${String(now.m).padStart(2, '0')}`; state.tripSelectedDepIdx = 0; renderTrainView(); });
  const tDayEl = document.getElementById('tripDaySel'); tDayEl.value = state.railDay;
  tDayEl.addEventListener('change', () => { state.tripSelectedDepIdx = 0; renderTrainView(); });
  document.getElementById('tripFromSel').addEventListener('change', e => { state.railTripByLine[state.railLine][0] = e.target.value; state.tripSelectedDepIdx = 0; renderTrainView(); });
  document.getElementById('tripToSel').addEventListener('change', e => { state.railTripByLine[state.railLine][1] = e.target.value; state.tripSelectedDepIdx = 0; renderTrainView(); });
  document.getElementById('tripSwapBtn').addEventListener('click', () => {
    const pair = state.railTripByLine[state.railLine];
    const tmp = pair[0]; pair[0] = pair[1]; pair[1] = tmp; state.tripSelectedDepIdx = 0;
    document.getElementById('tripFromSel').value = String(pair[0]); document.getElementById('tripToSel').value = String(pair[1]); renderTrainView();
  });
  document.getElementById('tripSummaryBox').addEventListener('click', e => { const b = e.target.closest('[data-pick-dep]'); if (!b) return; state.tripSelectedDepIdx = Number(b.dataset.pickDep) || 0; renderTrainView(); });
  const depBtn = document.getElementById('tripAlarmModeDepBtn'), nowBtn = document.getElementById('tripAlarmModeNowBtn');
  depBtn.addEventListener('click', () => { state.tripAlarmMode = 'dep'; depBtn.className = 'py-1.5 rounded-lg text-[10.5px] font-bold seg-active transition'; nowBtn.className = 'py-1.5 rounded-lg text-[10.5px] font-bold seg-idle transition'; });
  nowBtn.addEventListener('click', () => { state.tripAlarmMode = 'now'; nowBtn.className = 'py-1.5 rounded-lg text-[10.5px] font-bold seg-active transition'; depBtn.className = 'py-1.5 rounded-lg text-[10.5px] font-bold seg-idle transition'; });
  document.getElementById('trainStartAlarmBtn').addEventListener('click', () => { const info = getTripAlertMinutes(); if (!info) { showToast('İki farklı istasyon seçin.'); return; } openQuickAlarm({ type: 'train', waitSec: info.dur * 60, label: info.label }); });
  document.getElementById('schedDirKBtn').addEventListener('click', () => { state.railSchedDirByLine[state.railLine] = 1; renderTrainView(); });
  document.getElementById('schedDirSBtn').addEventListener('click', () => { state.railSchedDirByLine[state.railLine] = 0; renderTrainView(); });
  document.getElementById('tripTimeModeToggleBtn')?.addEventListener('click', () => {
    state.tripTimeMode = state.tripTimeMode === 'arr' ? 'dep' : 'arr';
    const lbl = document.getElementById('tripTimeModeLbl');
    const btn = document.getElementById('tripTimeModeToggleBtn');
    if (lbl) lbl.textContent = state.tripTimeMode === 'arr' ? 'Varış Saati' : 'Kalkış Saati';
    if (btn) btn.textContent = state.tripTimeMode === 'arr' ? 'Kalkış?' : 'Varış?';
    state.tripSelectedDepIdx = 0;
    renderTrainView();
  });
  document.getElementById('trainSchedGrid')?.addEventListener('click', e => {
    const b = e.target.closest('[data-sched-alarm-min]');
    if (!b) return;
    const depM = Number(b.dataset.schedAlarmMin);
    const hhmm = b.dataset.schedAlarmStr || formatMinHHMM(depM);
    const t = getAnkaraTimeParts(), nowM = t.h * 60 + t.m + t.s / 60;
    let diffM = depM - nowM;
    if (diffM < -60) diffM += 1440;
    if (diffM <= 0) { showToast('Bu sefer kalkmak üzere veya geçti.'); return; }
    const lk = state.railLine, spec = getRailSystemSpec(lk), stCode = getActiveRailStationCode(lk);
    const st = spec.canonical.find(s => s.c === stCode) || spec.canonical[0];
    const dirIdx = state.railSchedDirByLine[lk] ?? (state.railDirByLine[lk] ?? 1);
    const dirObj = spec.dirs[dirIdx];
    openQuickAlarm({ type: 'train', waitSec: Math.max(10, Math.round(diffM * 60) - 120), label: `${spec.name} ${st.n} (${dirObj.to} ${hhmm})` });
  });

  // Master 1-second zero-flicker ticker (optimized: zero Leaflet rebuilds per tick!)
  let _lastClockStr = '';
  function tickSecond() {
    if (document.hidden && !state.alarm) return;
    const t = getAnkaraTimeParts(), secOfDay = t.h * 3600 + t.m * 60 + t.s, nowMin = t.h * 60 + t.m + t.s / 60;
    const clk = formatClock(secOfDay);
    if (clk !== _lastClockStr) {
      _lastClockStr = clk;
      const clkEl = document.getElementById('clockDisplay');
      if (clkEl) clkEl.textContent = clk;
    }
    syncSkyByAnkaraTime(); updateGlobalAlarmLoop(); tickLiveBusTrack(false);
    if (document.hidden) return;
    ensureActiveSceneVideoPlaying();
    if (state.mode === 'home') updateHomeTrainPreview();
    else if (state.mode === 'ego') {
      const stop = getCurrentEgoStop(), buses = getActiveEgoBuses();
      updateEgoStopMeta(stop, buses);
      if (state.egoTab === 'stop') {
        if (stop && buses.length && !(state.proxyUrl && (state.liveLoading || state.liveError))) tickEgoBusCardsInPlace(getFilteredEgoBuses(buses));
      } else if (state.egoTab === 'map') {
        if (state.egoMapSub === 'road') tickEgoRoadStage(stop, buses);
        else tickEgoMapEtaOnly(buses);
      } else if (state.egoTab === 'go') {
        const p = state.goPlans[state.goSelectedIdx];
        const el = document.getElementById('goMiniLiveEta');
        if (p && el && p.liveSecBase !== null) {
          const rem = Math.max(0, p.liveSecBase - Math.floor((Date.now() - (p.liveFetchedMs || Date.now())) / 1000));
          const txt = rem <= 20 ? '🟢 Durakta' : `🟢 ${formatCountdown(rem)} kaldı`;
          if (el.textContent !== txt) el.textContent = txt;
        }
      }
    } else if (state.mode === 'train') {
      if (state.trainTab === 'station') tickTrainStationTab(nowMin, false);
      else if (state.trainTab === 'map') { if (state.trainMapSub === 'close') tickTrainCloseMap(nowMin); else if (t.s % 3 === 0) drawTrainGlobalCanvas(nowMin); }
      else if (state.trainTab === 'schedule' && t.s === 0) renderTrainScheduleGrid(nowMin);
    }
  }
  try { applyFontScale(localStorage.getItem('au_font_scale') || 'normal'); } catch { applyFontScale('normal'); }
  applyVideoAnims(state.videoAnims);
  fetchAnkaraWeather();
  setInterval(fetchAnkaraWeather, 15 * 60 * 1000);
  updateHomeChips(); tickSecond();
  if (window._auTick) clearInterval(window._auTick); window._auTick = setInterval(tickSecond, 1000);
  if (window._auEgoPoll) clearInterval(window._auEgoPoll);
  window._auEgoPoll = setInterval(() => {
    if (document.hidden && !state.alarm) return;
    if (!state.proxyUrl) return;
    if (state.egoStopCode && (state.mode === 'ego' || (state.alarm && state.alarm.type === 'ego'))) fetchLiveEgoStop(state.egoStopCode, true);
    if (state.mode === 'ego' && state.egoTab === 'map' && state.egoMapSub === 'live' && !state.egoMapOverlayRoute) {
      const c = egoMap ? egoMap.getCenter() : (state.nearbyMapCenter || state.mapUserCoords || { lat: 39.92077, lng: 32.85411 });
      fetchNearbyLiveBuses(c.lat, c.lng, true, false);
    }
  }, 15000);
  initPullToRefresh();
  initAppUpdater();
});
// =========================================================================
// 10. CUSTOMIZABLE HOME TRANSPORT WIDGETS (REORDER + RESIZE)
// =========================================================================
(function initHomeWidgetLayout() {
  const STORAGE_KEY = 'au_home_layout_v1';
  const DEFAULT_LAYOUT = [
    { id: 'ego', size: 'large' },
    { id: 'M1', size: 'small' },
    { id: 'M4', size: 'small' },
    { id: 'A1', size: 'small' },
    { id: 'B1', size: 'small' }
  ];

  function loadLayout() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (Array.isArray(raw) && raw.length) {
        const validIds = new Set(DEFAULT_LAYOUT.map(x => x.id));
        const seen = new Set();
        const cleaned = [];
        for (const item of raw) {
          if (item && validIds.has(item.id) && !seen.has(item.id)) {
            seen.add(item.id);
            cleaned.push({ id: item.id, size: item.size === 'large' ? 'large' : 'small' });
          }
        }
        for (const def of DEFAULT_LAYOUT) {
          if (!seen.has(def.id)) cleaned.push({ ...def });
        }
        return cleaned;
      }
    } catch {}
    return DEFAULT_LAYOUT.map(x => ({ ...x }));
  }

  function saveLayout(layout) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layout)); } catch {}
  }

  function applyLayout(layout) {
    const grid = document.getElementById('homeWidgetsGrid');
    if (!grid) return;
    layout.forEach(item => {
      const card = grid.querySelector(`.hw-card[data-hw-id="${item.id}"]`);
      if (!card) return;
      card.dataset.hwSize = item.size;
      const szBtn = card.querySelector('[data-hw-resize]');
      if (szBtn) szBtn.textContent = item.size === 'large' ? 'Küçült' : 'Büyüt';
      grid.appendChild(card);
    });
    const egoDetail = document.getElementById('hwEgoDetail');
    if (egoDetail && typeof state !== 'undefined' && Array.isArray(state.favStops) && state.favStops.length > 0) {
      egoDetail.textContent = `${state.favStops.length} favori durak • Canlı harita & otobüs takibi`;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const grid = document.getElementById('homeWidgetsGrid');
    const editBtn = document.getElementById('homeEditLayoutBtn');
    const editLabel = document.getElementById('homeEditLayoutLabel');
    const resetBtn = document.getElementById('homeResetLayoutBtn');
    if (!grid || !editBtn) return;

    let layout = loadLayout();
    applyLayout(layout);

    function setEditing(on) {
      grid.classList.toggle('home-editing', on);
      if (editLabel) editLabel.textContent = on ? 'Bitti' : 'Düzenle';
      editBtn.classList.toggle('btn-accent', on);
      editBtn.classList.toggle('surface-sub', !on);
      if (resetBtn) resetBtn.classList.toggle('hidden', !on);
    }

    editBtn.addEventListener('click', () => {
      const next = !grid.classList.contains('home-editing');
      setEditing(next);
      if (next && typeof showToast === 'function') {
        showToast('Kartları ← → ile taşıyabilir, Büyüt/Küçült ile boyutlandırabilirsiniz.');
      }
    });

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        layout = DEFAULT_LAYOUT.map(x => ({ ...x }));
        saveLayout(layout);
        applyLayout(layout);
        if (typeof showToast === 'function') showToast('Ana ekran düzeni sıfırlandı.');
      });
    }

    grid.addEventListener('click', (e) => {
      if (!grid.classList.contains('home-editing')) return;
      if (e.target.closest('.hw-edit-bar')) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);

    grid.addEventListener('click', (e) => {
      const moveBtn = e.target.closest('[data-hw-move]');
      const resizeBtn = e.target.closest('[data-hw-resize]');
      if (!moveBtn && !resizeBtn) return;
      e.preventDefault();
      e.stopPropagation();
      const card = e.target.closest('.hw-card');
      if (!card) return;
      const id = card.dataset.hwId;
      const idx = layout.findIndex(x => x.id === id);
      if (idx < 0) return;

      if (moveBtn) {
        const delta = parseInt(moveBtn.dataset.hwMove, 10) || 0;
        const target = idx + delta;
        if (target >= 0 && target < layout.length) {
          const [moved] = layout.splice(idx, 1);
          layout.splice(target, 0, moved);
          saveLayout(layout);
          applyLayout(layout);
        }
      } else if (resizeBtn) {
        layout[idx].size = layout[idx].size === 'large' ? 'small' : 'large';
        saveLayout(layout);
        applyLayout(layout);
      }
    });
  });
})();
