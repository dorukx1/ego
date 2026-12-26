// =========================================================================
// 6. EGO OTOBÜS ENGINE
// =========================================================================
function getCurrentEgoStop() {
  return state.egoStopCode ? (EGO_STOPS.find(s => s.code === state.egoStopCode) || null) : null;
}

function clearEgoStopToList() {
  state.egoStopCode = '';
  state.openBusMenuKey = null;
  state.liveBuses = [];
  state.liveError = null;
  state.egoInlineQuery = '';
  state.egoFilter = 'all';
  state.egoFilterOpen = false;
  state.egoRouteChip = '';
  const inp = document.getElementById('egoStopInput');
  if (inp) inp.value = '';
  const qIn = document.getElementById('egoInlineSearch');
  if (qIn) qIn.value = '';
  egoMapUserLocked = false;
  lastEgoFitKey = '';
  while (_navBackStack.length) {
    const top = _navBackStack[_navBackStack.length - 1];
    if (top.mode === 'ego' && top.egoTab === 'stop' && top.egoStopCode) _navBackStack.pop();
    else break;
  }
  switchEgoTab('stop', true);
  renderEgoView();
}

function getEffectiveBusSec(bus) {
  if (!bus) return null;
  if (state.proxyUrl) {
    if (!bus.isLive || bus.rawSecLeft === null || bus.rawSecLeft === undefined) return null;
    return Math.max(0, bus.rawSecLeft - Math.max(0, Math.floor((Date.now() - state.liveFetchedAtMs) / 1000)));
  }
  return bus.secLeft;
}

function getSimulatedEgoBuses(stop, nowSec) {
  if (!stop || !stop.routes || !stop.routes.length) return [];
  const seed = stop.code.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7);
  return stop.routes.map((routeNo, i) => {
    const autoOho = /-(5|6|7)$/.test(routeNo);
    const r = ROUTES_DB[routeNo] || { name: autoOho ? `(ÖHO/ÖTA) Hat ${routeNo}` : `EGO Hattı ${routeNo}`, busType: autoOho ? 'oho' : 'solo', headway: 14, stopsBefore: ['Yaklaşıyor'] };
    const btKey = BUS_TYPES[r.busType] ? r.busType : 'solo';
    const hwSec = r.headway * 60;
    const secLeft = hwSec - ((nowSec + ((seed * 17 + i * 193) % hwSec)) % hwSec);
    return {
      key: `sim-${stop.code}-${routeNo}-${i}`, routeNo, routeName: r.name, busTypeKey: btKey, busType: BUS_TYPES[btKey],
      ageLabel: '', rawSecLeft: secLeft, secLeft, isLive: false, sureText: `${Math.ceil(secLeft / 60)} dk`,
      stopsAway: Math.max(1, Math.ceil(secLeft / 120)),
      currentLabel: secLeft <= 25 ? `${stop.name} durağında` : `${r.stopsBefore[r.stopsBefore.length - 1]} civarında`,
      fleetNo: '', plate: btKey === 'oho' ? `06 HO ${1100 + ((seed + i * 37) % 800)}` : 'EGO Filo',
      lat: null, lng: null, progress: Math.max(0.08, Math.min(1, 1 - secLeft / Math.min(hwSec, 900)))
    };
  }).sort((a, b) => a.secLeft - b.secLeft);
}

function getActiveEgoBuses() {
  const stop = getCurrentEgoStop();
  if (!stop) return [];
  if (state.proxyUrl) return state.liveBuses;
  const t = getAnkaraTimeParts();
  return getSimulatedEgoBuses(stop, t.h * 3600 + t.m * 60 + t.s);
}

function parseBusFleetMeta(fleetNo, plate, rawTypeKey) {
  const m = /(?:^|\s)(\d{2})-\d{2,4}/.exec(`${fleetNo || ''} ${plate || ''}`.trim());
  const yy = m ? Number(m[1]) : null;
  const nowYear = new Date().getFullYear();
  let busTypeKey = BUS_TYPES[rawTypeKey] ? rawTypeKey : 'solo';
  let ageLabel = '';
  if (yy !== null && busTypeKey !== 'oho') {
    const year = 2000 + yy;
    if (year >= 2006 && year <= nowYear) {
      const age = nowYear - year;
      ageLabel = age === 0 ? `Yeni (${year})` : `Araç ${age} yaşında`;
      if (busTypeKey === 'solo' && yy >= 7 && yy <= 11) busTypeKey = 'man_solo';
      else if (busTypeKey === 'koruklu' && (yy === 12 || yy === 13)) busTypeKey = 'man_mavi';
    }
  }
  return { busTypeKey, ageLabel };
}

async function fetchStopGeoRemote(code) {
  if (!state.proxyUrl || !code) return null;
  try {
    const r = await fetch(`${state.proxyUrl}/api/stop-info?code=${encodeURIComponent(code)}`);
    if (!r.ok) return null;
    const d = await r.json();
    if (d && d.ok && Number.isFinite(Number(d.lat)) && Number.isFinite(Number(d.lng))) {
      return {
        lat: Number(d.lat),
        lng: Number(d.lng),
        name: d.name ? cleanStopName(d.name, code) : '',
        address: d.address ? decodeEntitiesClient(d.address).trim() : ''
      };
    }
  } catch {}
  return null;
}

async function fetchLiveEgoStop(code, silent = false) {
  if (!state.proxyUrl || !code) return;
  state.liveLoading = !silent;
  state.liveError = null;
  if (!silent && state.mode === 'ego') renderEgoView();
  try {
    const resp = await fetch(`${state.proxyUrl}/api/stop?code=${encodeURIComponent(code)}`);
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    state.liveFetchedAtMs = Date.now();
    state.liveBuses = (data.buses || []).map((item, idx) => {
      const meta = parseBusFleetMeta(item.fleetNo, item.plate, item.busTypeKey);
      const isLive = Boolean(item.isLive && item.secLeft !== null);
      const rawSecLeft = isLive ? Number(item.secLeft) : null;
      const plateLabel = item.rawPlate && item.fleetNo && item.fleetNo !== '-' ? `Kapı ${item.fleetNo} • ${item.rawPlate}` : (item.plate || item.fleetNo || 'EGO');
      return {
        key: `live-${item.routeNo}-${item.fleetNo || idx}-${isLive ? 'L' : 'P'}-${idx}`,
        routeNo: item.routeNo, routeName: decodeEntitiesClient(item.routeName || ''), busTypeKey: meta.busTypeKey, busType: BUS_TYPES[meta.busTypeKey],
        ageLabel: meta.ageLabel, rawSecLeft, secLeft: rawSecLeft !== null ? rawSecLeft : 9999,
        isLive, sureText: decodeEntitiesClient(item.sureText || ''),
        stopsAway: isLive ? Math.max(0, Math.ceil(rawSecLeft / 120)) : null,
        currentLabel: isLive ? `Canlı GPS • ${item.sureText || Math.ceil(rawSecLeft / 60) + ' dk'}` : `Planlı: ${item.sureText || 'Tarife'}`,
        fleetNo: item.fleetNo || '', plate: plateLabel,
        lat: (item.lat && Math.abs(Number(item.lat)) > 1) ? Number(item.lat) : null,
        lng: (item.lng && Math.abs(Number(item.lng)) > 1) ? Number(item.lng) : null,
        progress: isLive ? Math.max(0.08, Math.min(1, 1 - rawSecLeft / 900)) : 0.05
      };
    });
    const cur = EGO_STOPS.find(s => s.code === code);
    if (cur) {
      let dirty = false;
      const needsName = !cur.name || cur.name.startsWith('DURAK ') || cur.name === code || /&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i.test(cur.name);
      if (data.stopName && needsName) {
        const cleaned = cleanStopName(data.stopName, code);
        if (cleaned && cleaned !== cur.name) { cur.name = cleaned; dirty = true; }
      }
      if (data.stopAddress && (!cur.address || cur.address === 'Ankara')) {
        const cleanedAddr = decodeEntitiesClient(data.stopAddress).trim();
        if (cleanedAddr) { cur.address = cleanedAddr; dirty = true; }
      }
      if (Number.isFinite(Number(data.stopLat)) && Number.isFinite(Number(data.stopLng)) && Math.abs(Number(data.stopLat)) > 35) {
        const newLat = Number(data.stopLat), newLng = Number(data.stopLng);
        const coordsChanged = !cur.hasExactCoords || Math.abs(cur.lat - newLat) > 0.0002 || Math.abs(cur.lng - newLng) > 0.0002;
        cur.lat = newLat; cur.lng = newLng; cur.hasExactCoords = true; dirty = true;
        if (coordsChanged && !egoMapUserLocked) lastEgoFitKey = '';
      } else if (!cur.hasExactCoords) {
        const g = resolveKnownStopCoords(code);
        if (g) { cur.lat = g.lat; cur.lng = g.lng; cur.hasExactCoords = true; dirty = true; if (!egoMapUserLocked) lastEgoFitKey = ''; }
      }
      const stillNeedsName = !cur.name || cur.name.startsWith('DURAK ') || cur.name === code;
      if (!cur.hasExactCoords || stillNeedsName) {
        fetchStopGeoRemote(code).then(rg => {
          if (!rg) return;
          let remoteDirty = false;
          if (!cur.hasExactCoords && Number.isFinite(rg.lat) && Number.isFinite(rg.lng)) {
            cur.lat = rg.lat; cur.lng = rg.lng; cur.hasExactCoords = true; remoteDirty = true;
            if (!egoMapUserLocked) lastEgoFitKey = '';
          }
          if (rg.name && (!cur.name || cur.name.startsWith('DURAK ') || cur.name === code)) {
            cur.name = rg.name; remoteDirty = true;
          }
          if (rg.address && (!cur.address || cur.address === 'Ankara')) {
            cur.address = rg.address; remoteDirty = true;
          }
          if (remoteDirty) { saveStops(); if (state.mode === 'ego') renderEgoView(); }
        });
      }
      if (state.liveBuses.length) {
        const found = [...new Set(state.liveBuses.map(b => b.routeNo).filter(Boolean))];
        if (found.length && found.join(',') !== (cur.routes || []).join(',')) { cur.routes = found; dirty = true; }
        if (!state.egoRouteNo || (!found.includes(state.egoRouteNo) && !state.egoRouteCache[state.egoRouteNo])) {
          state.egoRouteNo = found[0];
        }
      }
      if (dirty) saveStops();
    }
    state.liveFromCache = false;
    saveStopLiveCache(code, state.liveBuses);
    state.liveLoading = false;
    if (state.mode === 'ego') renderEgoView();
  } catch (err) {
    state.liveLoading = false;
    const cachedSnap = loadStopLiveCache(code);
    if (cachedSnap && Array.isArray(cachedSnap.buses) && cachedSnap.buses.length) {
      state.liveFromCache = true;
      state.liveError = null;
      state.liveFetchedAtMs = cachedSnap.fetchedAt || Date.now();
      state.liveBuses = cachedSnap.buses.map(it => ({ ...it, busType: BUS_TYPES[it.busTypeKey] || BUS_TYPES.solo }));
      showToast('📶 Çevrimdışı: son önbelleğe alınan durak verisi gösteriliyor.');
    } else {
      state.liveFromCache = false;
      state.liveError = !navigator.onLine ? 'İnternet bağlantısı yok (çevrimdışı mod).' : (err.message || 'Canlı EGO verisine ulaşılamadı.');
    }
    if (state.mode === 'ego') renderEgoView();
  }
}

function getPrimaryHomeFavoriteStop() {
  const favs = EGO_STOPS.filter(s => s.fav);
  if (!favs.length) return null;
  if (typeof getSortedFavoritesList === 'function') {
    const sorted = getSortedFavoritesList(favs);
    if (sorted.length) return sorted[0];
  }
  return favs[0];
}

function getHomeFavEffectiveSec(bus) {
  if (!bus || !bus.isLive || bus.rawSecLeft === null || bus.rawSecLeft === undefined) return null;
  const elapsed = Math.max(0, Math.floor((Date.now() - (state.homeFav.fetchedAtMs || Date.now())) / 1000));
  return Math.max(0, bus.rawSecLeft - elapsed);
}

function renderHomeFavCard() {
  const card = document.getElementById('homeFavStopCard');
  if (!card) return;
  const fav = getPrimaryHomeFavoriteStop();
  if (!fav) {
    card.innerHTML = `
      <div class="flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="text-xs font-extrabold text-muted">Favori Durak</div>
          <div class="text-sm font-bold text-main mt-0.5">Henüz favori durak yok</div>
          <div class="text-xs text-muted mt-0.5">Bir durağı yıldızlayın, ilk 3 otobüs burada görünsün.</div>
        </div>
        <button id="homeFavAddBtn" type="button" class="px-3.5 min-h-[44px] rounded-xl btn-accent text-xs font-extrabold shrink-0 transition">Durak Ekle</button>
      </div>`;
    document.getElementById('homeFavAddBtn')?.addEventListener('click', () => {
      switchAppMode('ego');
      switchEgoTab('stop', true);
    });
    return;
  }

  const hf = state.homeFav;
  const isSame = hf.code === fav.code;
  const timeStr = isSame && hf.fetchedAtMs ? formatDataTimeHHMM(hf.fetchedAtMs) : '';
  const metaText = !state.proxyUrl
    ? 'Canlı servis kapalı'
    : (isSame && hf.loading && !hf.buses.length
        ? 'Yükleniyor...'
        : (timeStr ? `${hf.fromCache ? 'Son veri' : 'Veri saati'}: ${timeStr}` : `Durak ${fav.code}`));

  let bodyHtml = '';
  if (!state.proxyUrl) {
    bodyHtml = `<div class="text-xs font-semibold text-muted py-2">Canlı otobüs verisi için Ayarlar → API Bağlantısı'nı açın.</div>`;
  } else if (isSame && hf.loading && !hf.buses.length) {
    bodyHtml = `
      <div class="space-y-2 py-1">
        <div class="h-11 rounded-xl surface-sub animate-pulse"></div>
        <div class="h-11 rounded-xl surface-sub animate-pulse"></div>
        <div class="h-11 rounded-xl surface-sub animate-pulse"></div>
      </div>`;
  } else if (isSame && hf.error && !hf.buses.length) {
    bodyHtml = `
      <div class="rounded-xl surface-sub p-3 flex items-center justify-between gap-2">
        <div class="text-xs font-semibold text-rose-600 dark:text-rose-400 min-w-0">${escHtml(hf.error)}</div>
        <button id="homeFavRetryBtn" type="button" class="px-3 min-h-[44px] rounded-xl btn-accent text-xs font-extrabold shrink-0">Tekrar dene</button>
      </div>`;
  } else if (!isSame || !hf.buses.length) {
    bodyHtml = `<div class="text-xs font-semibold text-muted py-2">Şu an yaklaşan otobüs görünmüyor.</div>`;
  } else {
    const pins = typeof getPinnedRoutesForStop === 'function' ? getPinnedRoutesForStop(fav.code) : [];
    const sorted = [...hf.buses].sort((a, b) => {
      const ap = pins.includes(a.routeNo) ? 0 : 1;
      const bp = pins.includes(b.routeNo) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      const al = a.isLive ? 0 : 1;
      const bl = b.isLive ? 0 : 1;
      if (al !== bl) return al - bl;
      return (a.secLeft ?? 9999) - (b.secLeft ?? 9999);
    });
    const top3 = sorted.slice(0, 3);
    bodyHtml = `
      <div class="divide-y" style="border-color:var(--border)">
        ${top3.map((b, i) => {
          const effSec = getHomeFavEffectiveSec(b);
          const etaTxt = b.isLive && effSec !== null ? formatMinuteEta(effSec) : (b.sureText || 'Tarife');
          const etaCls = b.isLive && effSec !== null && effSec < 60
            ? 'text-rose-600 dark:text-rose-400'
            : (b.isLive ? 'text-main' : 'text-muted');
          return `
            <button type="button" data-home-fav-open="${escHtml(fav.code)}" class="w-full min-h-[44px] py-2 flex items-center justify-between gap-2.5 text-left transition">
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="px-2.5 py-1 rounded-lg btn-accent text-xs font-black tabular-nums shrink-0">${escHtml(b.routeNo)}</span>
                <span class="text-xs font-semibold text-sub truncate">${escHtml(b.routeName || 'EGO Hattı')}</span>
              </div>
              <span class="text-sm font-black tabular-nums shrink-0 ${etaCls}" data-hf-eta="${i}">${escHtml(etaTxt)}</span>
            </button>`;
        }).join('')}
      </div>
      ${hf.fromCache ? `<div class="text-xs font-semibold text-amber-600 dark:text-amber-400">Bağlantı yok — son kaydedilen veri gösteriliyor (${escHtml(timeStr)}).</div>` : ''}`;
  }

  card.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <button type="button" data-home-fav-open="${escHtml(fav.code)}" class="min-w-0 flex-1 text-left min-h-[44px] flex flex-col justify-center">
        <div class="flex items-center gap-1.5 min-w-0">
          <span class="text-xs font-black" style="color:var(--accent-text)">★</span>
          <span class="text-sm font-extrabold text-main truncate">${escHtml(fav.name || fav.code)}</span>
        </div>
        <div class="text-xs font-semibold text-muted tabular-nums truncate">${escHtml(metaText)}</div>
      </button>
      <button id="homeFavRefreshBtn" type="button" aria-label="Favori durağı yenile" class="w-11 h-11 rounded-xl surface-sub text-main flex items-center justify-center shrink-0 transition">
        <span class="${isSame && hf.loading ? 'animate-spin inline-block' : ''}">↻</span>
      </button>
    </div>
    ${bodyHtml}`;

  card.querySelectorAll('[data-home-fav-open]').forEach(el => {
    el.addEventListener('click', () => {
      selectEgoStop(el.dataset.homeFavOpen);
      switchAppMode('ego');
      switchEgoTab('stop', true);
    });
  });
  document.getElementById('homeFavRefreshBtn')?.addEventListener('click', () => refreshHomeFavStop(true));
  document.getElementById('homeFavRetryBtn')?.addEventListener('click', () => refreshHomeFavStop(true));
}

const _leaveAlertedKeys = new Map();
function checkLeaveNowAlerts(stop, buses, getSecFn) {
  if (!stop || !stop.leaveAlert || !(stop.walkMin > 0) || !Array.isArray(buses) || !buses.length) return;
  const now = Date.now();
  const walkSec = Number(stop.walkMin) * 60;
  for (let i = 0; i < buses.length; i++) {
    const b = buses[i];
    if (!b || !b.isLive) continue;
    const eff = getSecFn(b);
    if (eff === null || eff === undefined) continue;
    const leaveSec = eff - walkSec;
    if (leaveSec <= 60 && leaveSec >= -20) {
      const k = `${stop.code}:${b.routeNo}:${b.fleetNo || i}`;
      const lastTs = _leaveAlertedKeys.get(k) || 0;
      if (now - lastTs > 10 * 60 * 1000) {
        _leaveAlertedKeys.set(k, now);
        const msg = `${b.routeNo} hattı için şimdi çık (${formatMinuteEta(eff)}, yürüyüş ${stop.walkMin} dk)`;
        if (typeof isNotifPermissionGranted === 'function' && isNotifPermissionGranted() && typeof sendLiveNotification === 'function') {
          sendLiveNotification('Şimdi çık! • ' + (stop.name || stop.code), msg, true);
        } else {
          showToast('🏃 ' + msg);
        }
      }
      break;
    }
  }
}

function tickHomeFavCardInPlace() {
  if (state.mode !== 'home' || document.hidden) return;
  const fav = getPrimaryHomeFavoriteStop();
  if (!fav || state.homeFav.code !== fav.code || !state.homeFav.buses.length) return;
  checkLeaveNowAlerts(fav, state.homeFav.buses, getHomeFavEffectiveSec);
  const card = document.getElementById('homeFavStopCard');
  if (!card) return;
  const pins = typeof getPinnedRoutesForStop === 'function' ? getPinnedRoutesForStop(fav.code) : [];
  const top3 = [...state.homeFav.buses].sort((a, b) => {
    const ap = pins.includes(a.routeNo) ? 0 : 1;
    const bp = pins.includes(b.routeNo) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    const al = a.isLive ? 0 : 1;
    const bl = b.isLive ? 0 : 1;
    if (al !== bl) return al - bl;
    return (a.secLeft ?? 9999) - (b.secLeft ?? 9999);
  }).slice(0, 3);
  top3.forEach((b, i) => {
    const el = card.querySelector(`[data-hf-eta="${i}"]`);
    if (!el) return;
    if (b.isLive && b.rawSecLeft !== null) {
      const eff = getHomeFavEffectiveSec(b);
      const txt = formatMinuteEta(eff);
      if (el.textContent !== txt) el.textContent = txt;
    }
  });
}

async function refreshHomeFavStop(force = false) {
  const fav = getPrimaryHomeFavoriteStop();
  if (!fav) {
    state.homeFav = { code: '', loading: false, error: null, fromCache: false, fetchedAtMs: 0, buses: [], inFlight: false };
    renderHomeFavCard();
    return;
  }
  if (!state.proxyUrl) {
    state.homeFav = { code: fav.code, loading: false, error: null, fromCache: false, fetchedAtMs: 0, buses: [], inFlight: false };
    renderHomeFavCard();
    return;
  }
  if (document.hidden || state.mode !== 'home') return;
  const now = Date.now();
  const sameStop = state.homeFav.code === fav.code;
  if (!force && sameStop && state.homeFav.fetchedAtMs && (now - state.homeFav.fetchedAtMs) < 15000) {
    renderHomeFavCard();
    return;
  }
  if (state.homeFav.inFlight && sameStop) return;

  const isFirstLoadForStop = !sameStop || !state.homeFav.buses.length;
  state.homeFav = {
    ...(sameStop ? state.homeFav : { buses: [], fetchedAtMs: 0, fromCache: false }),
    code: fav.code,
    loading: true,
    error: null,
    inFlight: true
  };
  if (isFirstLoadForStop) renderHomeFavCard();

  try {
    const resp = await fetch(`${state.proxyUrl}/api/stop?code=${encodeURIComponent(fav.code)}`);
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
    const buses = (data.buses || []).map((item, idx) => {
      const meta = parseBusFleetMeta(item.fleetNo, item.plate, item.busTypeKey);
      const isLive = Boolean(item.isLive && item.secLeft !== null);
      const rawSecLeft = isLive ? Number(item.secLeft) : null;
      return {
        key: `hf-${item.routeNo}-${item.fleetNo || idx}-${idx}`,
        routeNo: item.routeNo,
        routeName: decodeEntitiesClient(item.routeName || ''),
        busTypeKey: meta.busTypeKey,
        ageLabel: meta.ageLabel,
        rawSecLeft,
        secLeft: rawSecLeft !== null ? rawSecLeft : 9999,
        isLive,
        sureText: decodeEntitiesClient(item.sureText || ''),
        fleetNo: item.fleetNo || '',
        plate: item.plate || ''
      };
    });
    const fetchedAtMs = Date.now();
    state.homeFav = { code: fav.code, loading: false, error: null, fromCache: false, fetchedAtMs, buses, inFlight: false };
    saveStopLiveCache(fav.code, buses);
    if (state.mode === 'home') renderHomeFavCard();
  } catch (err) {
    const cachedSnap = loadStopLiveCache(fav.code);
    if (cachedSnap && Array.isArray(cachedSnap.buses) && cachedSnap.buses.length) {
      state.homeFav = {
        code: fav.code,
        loading: false,
        error: null,
        fromCache: true,
        fetchedAtMs: cachedSnap.fetchedAt || Date.now(),
        buses: cachedSnap.buses,
        inFlight: false
      };
    } else {
      state.homeFav = {
        code: fav.code,
        loading: false,
        error: !navigator.onLine ? 'İnternet bağlantısı yok.' : (err.message || 'Veri alınamadı.'),
        fromCache: false,
        fetchedAtMs: 0,
        buses: [],
        inFlight: false
      };
    }
    if (state.mode === 'home') renderHomeFavCard();
  }
}

function selectEgoStop(rawCode, knownName = '', knownAddr = '', knownLat = null, knownLng = null, skipHistory = false) {
  const code = String(rawCode).replace(/\D/g, '').slice(0, 5);
  if (code.length < 4) { showToast('Lütfen 5 haneli durak numarası girin.'); return; }
  const _prevSnap = getNavSnapshot();
  const _prevCode = state.egoStopCode;
  const landmark = ANKARA_LANDMARKS.find(l => l.code === code);
  const officialGeo = resolveKnownStopCoords(code);
  const resolvedLat = officialGeo ? officialGeo.lat : knownLat;
  const resolvedLng = officialGeo ? officialGeo.lng : knownLng;
  const cleanedKnown = knownName ? cleanStopName(knownName, code) : '';
  const cleanedAddr = knownAddr ? decodeEntitiesClient(knownAddr).trim() : '';
  let st = EGO_STOPS.find(s => s.code === code);
  if (!st) {
    st = {
      code,
      name: cleanedKnown || (landmark ? cleanStopName(landmark.name, code) : `DURAK ${code}`),
      address: cleanedAddr || (landmark ? landmark.address : 'Ankara'),
      lat: resolvedLat ?? 39.9208,
      lng: resolvedLng ?? 32.8541,
      hasExactCoords: Boolean(resolvedLat !== null && resolvedLng !== null),
      fav: false, routes: []
    };
    EGO_STOPS.unshift(st);
    saveStops();
  } else {
    let dirty = false;
    const fixedCur = st.name ? cleanStopName(st.name, code) : '';
    if (fixedCur && fixedCur !== st.name) { st.name = fixedCur; dirty = true; }
    if (cleanedKnown && (!st.name || st.name.startsWith('DURAK '))) { st.name = cleanedKnown; dirty = true; }
    if (cleanedAddr && (!st.address || st.address === 'Ankara')) { st.address = cleanedAddr; dirty = true; }
    if (resolvedLat !== null && resolvedLng !== null && (!st.hasExactCoords || (code !== '11618' && Math.abs(st.lat - 39.9208) < 0.0003))) {
      st.lat = resolvedLat; st.lng = resolvedLng; st.hasExactCoords = true; dirty = true;
    }
    if (dirty) saveStops();
  }
  if (!skipHistory && state.mode === 'ego' && _prevCode !== code) {
    pushAppBackSnapshot(_prevSnap);
  }
  state.egoStopCode = code;
  state.openBusMenuKey = null;
  state.favReorderMode = false;
  state.egoInlineQuery = '';
  state.egoFilter = 'all';
  state.egoFilterOpen = false;
  state.egoRouteChip = '';
  const qIn = document.getElementById('egoInlineSearch'); if (qIn) qIn.value = '';
  document.getElementById('egoStopInput').value = code;
  egoMapUserLocked = false;
  lastEgoFitKey = '';
  if (!skipHistory && state.mode === 'ego' && _prevCode !== code) {
    pushNavHistory();
  }
  if (state.proxyUrl) { state.liveBuses = []; fetchLiveEgoStop(code, false); }
  else renderEgoView();
}

async function fetchEgoRouteData(hat) {
  if (!state.proxyUrl || !hat) return;
  state.egoRouteLoading = true;
  state.egoRouteSelectedNote = '';
  lastRouteMapKey = '';
  renderEgoView();
  const stCode = state.egoStopCode || '11618';
  try {
    const [lR, sR] = await Promise.all([
      fetch(`${state.proxyUrl}/api/line?hat=${encodeURIComponent(hat)}&code=${encodeURIComponent(stCode)}`).then(r => r.ok ? r.json() : null).catch(() => null),
      fetch(`${state.proxyUrl}/api/schedule?hat=${encodeURIComponent(hat)}`).then(r => r.ok ? r.json() : null).catch(() => null)
    ]);
    if (lR && lR.ok) state.egoRouteLiveBuses = lR.buses || [];
    if (sR && sR.ok) {
      if (sR.meta) {
        for (const k of Object.keys(sR.meta)) sR.meta[k] = decodeEntitiesClient(sR.meta[k] || '');
      }
      if (Array.isArray(sR.stops)) {
        sR.stops.forEach(st => { st.name = decodeEntitiesClient(st.name || ''); st.address = decodeEntitiesClient(st.address || ''); });
      }
      state.egoRouteCache[hat] = sR;
    }
  } finally {
    state.egoRouteLoading = false;
    lastRouteMapKey = '';
    if (state.egoMapOverlayRoute === hat && !egoMapUserLocked) lastEgoFitKey = '';
    renderEgoView();
  }
}

function switchEgoTab(tab, skipHistory = false) {
  const prevSnap = getNavSnapshot();
  const changed = state.egoTab !== tab;
  state.egoTab = tab;
  if (tab !== 'stop') state.favReorderMode = false;
  ['stop', 'map', 'go', 'routes'].forEach(t => document.getElementById(`ego-tab-${t}`)?.classList.toggle('hidden', t !== tab));
  document.querySelectorAll('.ego-nav-btn').forEach(b => {
    const act = b.dataset.egoTab === tab;
    b.classList.toggle('nav-active', act); b.classList.toggle('nav-idle', !act);
  });
  if (changed) {
    hapticTap('light');
    window.scrollTo(0, 0);
    replayAnim(document.getElementById(`ego-tab-${tab}`), 'tab-enter', 160);
  }
  if (tab === 'routes' && state.proxyUrl && state.egoRouteNo && !state.egoRouteCache[state.egoRouteNo] && !state.egoRouteLoading) {
    document.getElementById('egoLineInput').value = state.egoRouteNo;
    fetchEgoRouteData(state.egoRouteNo);
  } else {
    renderEgoView();
    if (tab === 'map' && state.proxyUrl) {
      const curSt = getCurrentEgoStop();
      const hasSt = Boolean(curSt && (curSt.hasExactCoords || Math.abs(curSt.lat - 39.9208) > 0.0003));
      const cLat = hasSt ? curSt.lat : (state.mapUserCoords ? state.mapUserCoords.lat : 39.92077);
      const cLng = hasSt ? curSt.lng : (state.mapUserCoords ? state.mapUserCoords.lng : 32.85411);
      fetchNearbyLiveBuses(cLat, cLng, false, false);
    }
  }
  syncActiveSceneVideos();
  if (changed && !skipHistory) {
    pushAppBackSnapshot(prevSnap);
    pushNavHistory();
  }
}

// Resolve ordered GPS coordinates for an EGO route's stops
function getResolvedRouteStops(hat) {
  const cached = state.egoRouteCache[hat];
  if (!cached || !Array.isArray(cached.stops) || !cached.stops.length) return [];
  const out = [];
  for (const st of cached.stops) {
    let lat = Number(st.lat), lng = Number(st.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) < 35) {
      const g = resolveKnownStopCoords(st.code);
      if (g) { lat = g.lat; lng = g.lng; }
    }
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) > 35) {
      out.push({ seq: st.seq, code: st.code, name: st.name, address: st.address || '', lat, lng });
    }
  }
  // Tek noktalık bozuk koordinat sıçramalarını ayıkla
  return out.filter((p, i) => {
    if (i === 0 || i === out.length - 1) return true;
    const a = out[i - 1], b = out[i + 1];
    const dA = metersBetween(a.lat, a.lng, p.lat, p.lng).distM, dB = metersBetween(p.lat, p.lng, b.lat, b.lng).distM;
    return !(dA > 2500 && dB > 2500 && metersBetween(a.lat, a.lng, b.lat, b.lng).distM < 1200);
  });
}

// Gerçek cadde geometrisi (OSRM, resmî EGO durak koordinatları üzerinden)
const _osrmRoadCache = new Map();
async function fetchOsrmRoadGeometry(pts) {
  if (!pts || pts.length < 2) return null;
  const key = pts.map(p => p[0].toFixed(5) + ',' + p[1].toFixed(5)).join(';');
  if (_osrmRoadCache.has(key)) return _osrmRoadCache.get(key);
  const out = [];
  try {
    for (let i = 0; i < pts.length - 1; i += 24) {
      const ch = pts.slice(i, i + 25);
      const r = await fetch('https://router.project-osrm.org/route/v1/driving/' + ch.map(p => p[1] + ',' + p[0]).join(';') + '?overview=full&geometries=geojson');
      if (!r.ok) throw 0;
      const d = await r.json();
      const c = d.routes && d.routes[0] && d.routes[0].geometry && d.routes[0].geometry.coordinates;
      if (!c) throw 0;
      c.forEach(q => out.push([q[1], q[0]]));
    }
  } catch { return null; }
  _osrmRoadCache.set(key, out);
  return out;
}
function upgradeToRoadGeometry(pts, lines, group) {
  fetchOsrmRoadGeometry(pts).then(g => {
    if (g && g.length > 1 && (!group || group.hasLayer(lines[0]))) lines.forEach(l => l.setLatLngs(g));
  });
}

// Persistent Leaflet Maps (Main Stop Map + Route Güzergâh Map + Nasıl Giderim Map)
let egoMap = null, egoTileGroup = null, egoStopMarker = null, egoStopCircle = null, egoUserMarker = null, egoOverlayGroup = null, egoNearbyContextGroup = null;
const egoBusMarkers = new Map();
let lastEgoFitKey = '';
let egoMapUserLocked = false, _egoMapProgMove = false;

let egoRouteMap = null, egoRouteTileGroup = null, egoRouteLayerGroup = null, lastRouteMapKey = '';
let lastRouteFitHat = '', egoRouteMapUserLocked = false, _egoRouteProgMove = false;
let egoGoMap = null, egoGoTileGroup = null, egoGoLayerGroup = null;

function runEgoMapMove(fn) {
  if (!egoMap) return;
  _egoMapProgMove = true;
  try { fn(); } finally { setTimeout(() => { _egoMapProgMove = false; }, 150); }
}
function runRouteMapMove(fn) {
  if (!egoRouteMap) return;
  _egoRouteProgMove = true;
  try { fn(); } finally { setTimeout(() => { _egoRouteProgMove = false; }, 150); }
}

function makeEsriLayerGroup() {
  if (isDarkTheme(state.theme)) {
    return L.layerGroup([
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles &copy; Esri', maxZoom: 16 }),
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16 })
    ]);
  }
  return L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', { attribution: 'Tiles &copy; Esri', maxZoom: 18 });
}

function updateLeafletTileLayer() {
  if (typeof L === 'undefined') return;
  if (egoMap) {
    if (egoTileGroup) egoMap.removeLayer(egoTileGroup);
    egoTileGroup = makeEsriLayerGroup().addTo(egoMap);
  }
  if (egoRouteMap) {
    if (egoRouteTileGroup) egoRouteMap.removeLayer(egoRouteTileGroup);
    egoRouteTileGroup = makeEsriLayerGroup().addTo(egoRouteMap);
  }
  if (egoGoMap) {
    if (egoGoTileGroup) egoGoMap.removeLayer(egoGoTileGroup);
    egoGoTileGroup = makeEsriLayerGroup().addTo(egoGoMap);
  }
  const tag = document.getElementById('egoMapThemeTag');
  if (tag) tag.textContent = isDarkTheme(state.theme) ? 'Esri Dark Gray' : 'Esri Sokak Haritası';
}

function makePinpointStopIcon(labelHtml) {
  return L.divIcon({
    className: '',
    html: `<div class="stop-exact-wrap"><div class="stop-exact-ring"></div><div class="stop-exact-dot"></div><div class="stop-exact-label">${labelHtml}</div></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    popupAnchor: [0, -18]
  });
}

function drawRoutePolylineOnMap(targetMap, group, hat, activeStopCode) {
  group.clearLayers();
  const rStops = getResolvedRouteStops(hat);
  if (rStops.length < 2) return [];
  const latlngs = rStops.map(s => [s.lat, s.lng]);
  const rl1 = L.polyline(latlngs, { color: isDarkTheme(state.theme) ? '#0F172A' : '#FFFFFF', weight: 8, opacity: 0.88, lineCap: 'round', lineJoin: 'round' }).addTo(group);
  const rl2 = L.polyline(latlngs, { color: '#E11D48', weight: 4.5, opacity: 0.96, lineCap: 'round', lineJoin: 'round' }).addTo(group);
  upgradeToRoadGeometry(latlngs, [rl1, rl2], group);

  rStops.forEach((s, idx) => {
    const isFirst = idx === 0, isLast = idx === rStops.length - 1, isCur = s.code === activeStopCode;
    const popupHtml = `<div style="min-width:145px"><div style="font-weight:900;font-size:12px;">${s.seq}. ${escHtml(s.name)}</div><div style="font-size:10.5px;opacity:0.8;margin:2px 0 6px;">Durak No: <strong>${escHtml(s.code)}</strong>${s.address ? ' • ' + escHtml(s.address) : ''}</div><button type="button" onclick="window.__auJumpStop('${escHtml(s.code)}','${escHtml(s.name.replace(/'/g, ''))}')" style="background:#C8102E;color:#fff;border:0;padding:4px 9px;border-radius:7px;font-size:10.5px;font-weight:800;cursor:pointer;width:100%;">Bu Durağı Sorgula</button></div>`;
    if (isFirst || isLast) {
      const badgeCol = isFirst ? '#059669' : '#BE123C';
      const lbl = isFirst ? `▶ Kalkış: ${s.code}` : `🏁 Varış: ${s.code}`;
      const ic = L.divIcon({
        className: '',
        html: `<div style="background:${badgeCol};color:#fff;padding:2px 7px;border-radius:8px;font-size:9.5px;font-weight:900;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4);white-space:nowrap;">${escHtml(lbl)}</div>`,
        iconSize: [86, 20], iconAnchor: [43, 10]
      });
      L.marker([s.lat, s.lng], { icon: ic, zIndexOffset: 360 }).bindPopup(popupHtml).addTo(group);
    } else {
      L.circleMarker([s.lat, s.lng], {
        radius: isCur ? 6.5 : 4,
        fillColor: isCur ? '#FACC15' : '#FFFFFF',
        color: isCur ? '#0F172A' : '#E11D48',
        weight: isCur ? 2.5 : 2,
        fillOpacity: 1
      }).bindPopup(popupHtml).addTo(group);
    }
  });
  return latlngs;
}

window.__auJumpStop = function(code, name) {
  selectEgoStop(code, name || '');
  switchEgoTab('stop');
};
window.__auToggleMapRoute = function(hat, shouldFit = false) {
  const next = (state.egoMapOverlayRoute === hat) ? '' : hat;
  state.egoMapOverlayRoute = next;
  if (shouldFit) {
    state.egoMapFocusMode = next ? 'all' : 'stop';
    egoMapUserLocked = false;
    lastEgoFitKey = '';
  } else {
    // Keep current map zoom/center so tapping a bus never zooms out unexpectedly
    egoMapUserLocked = true;
  }
  if (next && state.proxyUrl && !state.egoRouteCache[next] && !state.egoRouteLoading) fetchEgoRouteData(next);
  renderEgoView();
};
window.__auFitMapRoute = function() {
  if (!state.egoMapOverlayRoute) return;
  state.egoMapFocusMode = 'all';
  egoMapUserLocked = false;
  lastEgoFitKey = '';
  renderEgoView();
};

function renderEgoMapRouteOverlayBar(stop, buses) {
  const bar = document.getElementById('egoMapRouteOverlayBar');
  if (!bar) return;
  const fromLive = (buses || []).map(b => b.routeNo).filter(Boolean);
  const fromStop = (stop && stop.routes) ? stop.routes : [];
  const lines = [...new Set([...fromLive, ...fromStop, state.egoRouteNo].filter(Boolean))].slice(0, 10);
  const key = `${state.egoMapOverlayRoute}|${state.egoRouteLoading ? 1 : 0}|${lines.join(',')}`;
  if (bar.dataset.key === key) return;
  bar.dataset.key = key;
  if (!lines.length) { bar.innerHTML = ''; return; }
  bar.innerHTML = `<span class="text-[10px] font-extrabold text-muted shrink-0 mr-0.5">Hat Çiz:</span>` +
    `<button type="button" data-map-route="" class="px-2.5 py-1 rounded-full text-[10.5px] font-bold shrink-0 transition ${!state.egoMapOverlayRoute ? 'btn-accent' : 'surface-sub text-sub'}">Gizle</button>` +
    lines.map(r => `<button type="button" data-map-route="${escHtml(r)}" class="px-2.5 py-1 rounded-full text-[10.5px] font-bold shrink-0 transition ${state.egoMapOverlayRoute === r ? 'btn-accent' : 'surface-sub text-sub'}">🗺️ ${escHtml(r)}</button>`).join('');
}

const STOP_META_CACHE_KEY = 'au_stop_meta_cache_v1';
const _stopMetaCache = (() => {
  try {
    const parsed = JSON.parse(localStorage.getItem(STOP_META_CACHE_KEY) || '{}');
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch {
    return {};
  }
})();
function cacheStopMeta(code, name, address = '', lines = null) {
  const c = String(code || '').trim();
  const n = String(name || '').trim();
  if (!c || !n || /^DURAK\s+\d+$/i.test(n)) return;
  const prev = _stopMetaCache[c] || {};
  _stopMetaCache[c] = {
    name: n,
    address: String(address || prev.address || '').trim(),
    lines: (Array.isArray(lines) && lines.length) ? lines.slice(0, 12) : (prev.lines || [])
  };
  try {
    const keys = Object.keys(_stopMetaCache);
    if (keys.length > 600) {
      for (let i = 0; i < keys.length - 600; i++) delete _stopMetaCache[keys[i]];
    }
    localStorage.setItem(STOP_META_CACHE_KEY, JSON.stringify(_stopMetaCache));
  } catch {}
}

// Fast in-memory scan of 8,557 official EGO stops around (lat, lng)
function findNearbyEgoStopsLocal(lat, lng, maxRadiusM = 550, limit = 14) {
  const cosLat = Math.cos(lat * Math.PI / 180);
  const maxDLa = maxRadiusM / 111132 + 0.001;
  const maxDLo = maxRadiusM / (111320 * cosLat) + 0.001;
  const hits = [];
  for (const [code, pair] of EGO_STOP_GEO.entries()) {
    const dLa = pair[0] - lat, dLo = pair[1] - lng;
    if (Math.abs(dLa) > maxDLa || Math.abs(dLo) > maxDLo) continue;
    const dy = dLa * 111132, dx = dLo * 111320 * cosLat;
    const distM = Math.hypot(dx, dy);
    if (distM <= maxRadiusM) {
      const saved = EGO_STOPS.find(s => s.code === code) || ANKARA_LANDMARKS.find(l => l.code === code);
      const cached = _stopMetaCache[code];
      const realName = (saved && saved.name && !/^DURAK\s+\d+$/i.test(saved.name))
        ? saved.name
        : (cached?.name || `DURAK ${code}`);
      hits.push({
        code,
        name: realName,
        address: (saved?.address && saved.address !== 'Ankara') ? saved.address : (cached?.address || ''),
        lines: (saved && Array.isArray(saved.routes) && saved.routes.length) ? saved.routes : (cached?.lines || []),
        lat: pair[0],
        lng: pair[1],
        dx, dy, distM
      });
    }
  }
  hits.sort((a, b) => a.distM - b.distM);
  return hits.slice(0, limit);
}

async function fetchNearbyStopsWithNames(lat, lng, maxRadiusM = 650, limit = 10) {
  const cosLat = Math.cos(lat * Math.PI / 180);
  if (state.proxyUrl) {
    try {
      const res = await fetch(`${state.proxyUrl}/api/nearby?lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}&msf=${maxRadiusM}`);
      if (res.ok) {
        const j = await res.json();
        const rawStops = Array.isArray(j.stops) ? j.stops : [];
        const busStops = [];
        rawStops.forEach(s => {
          const code = String(s.code || '').trim();
          if (!/^\d{4,5}$/.test(code)) return;
          const sLat = Number(s.lat), sLng = Number(s.lng);
          if (!Number.isFinite(sLat) || !Number.isFinite(sLng)) return;
          const name = cleanStopName(decodeEntitiesClient(s.name || ''), code) || `DURAK ${code}`;
          const address = decodeEntitiesClient(s.address || '').trim();
          const lines = Array.isArray(s.lines)
            ? s.lines.map(x => String(x || '').trim()).filter(Boolean)
            : [];
          const dy = (sLat - lat) * 111132;
          const dx = (sLng - lng) * 111320 * cosLat;
          const distM = Number(s.distM) > 0 ? Number(s.distM) : Math.hypot(dx, dy);
          cacheStopMeta(code, name, address, lines);
          busStops.push({ code, name, address, lines, lat: sLat, lng: sLng, dx, dy, distM });
        });
        if (busStops.length) {
          busStops.sort((a, b) => a.distM - b.distM);
          return busStops.slice(0, limit);
        }
      }
    } catch {}
  }
  const local = findNearbyEgoStopsLocal(lat, lng, maxRadiusM, limit);
  if (state.proxyUrl && local.length) {
    const missing = local.filter(s => !s.name || /^DURAK\s+\d+$/i.test(s.name)).slice(0, 6);
    await Promise.all(missing.map(async s => {
      try {
        const r = await fetch(`${state.proxyUrl}/api/stop-info?code=${encodeURIComponent(s.code)}`);
        if (!r.ok) return;
        const info = await r.json();
        if (info && info.ok && info.name) {
          const clean = cleanStopName(decodeEntitiesClient(info.name), s.code);
          const addr = decodeEntitiesClient(info.address || '').trim();
          if (clean) {
            s.name = clean;
            if (addr) s.address = addr;
            cacheStopMeta(s.code, clean, addr, s.lines);
          }
        }
      } catch {}
    }));
  }
  return local;
}

function renderNearbyStopContextPins(stop) {
  if (!egoMap || !egoNearbyContextGroup) return;
  egoNearbyContextGroup.clearLayers();
  if (state.egoMapOverlayRoute || egoMap.getZoom() < 16) return;
  const c = egoMap.getCenter();
  const refLat = stop ? stop.lat : c.lat, refLng = stop ? stop.lng : c.lng;
  const nearby = findNearbyEgoStopsLocal(refLat, refLng, 260, 12).filter(s => !stop || s.code !== stop.code);
  nearby.forEach(ns => {
    L.circleMarker([ns.lat, ns.lng], {
      radius: 4, fillColor: '#475569', color: '#FFFFFF', weight: 1.5, fillOpacity: 0.85
    })
      .bindPopup(`<div style="min-width:140px"><div style="font-weight:900;font-size:11.5px;">Durak ${escHtml(ns.code)}</div><div style="font-size:10px;opacity:0.8;margin:2px 0 6px;">${escHtml(ns.name)}</div><button type="button" onclick="window.__auJumpStop('${escHtml(ns.code)}','')" style="background:#2563EB;color:#fff;border:0;padding:4px 8px;border-radius:7px;font-size:10px;font-weight:800;cursor:pointer;width:100%;">Bu Durağa Geç</button></div>`)
      .addTo(egoNearbyContextGroup);
  });
}

function updateMapStatusPill(liveCount) {
  const txt = document.getElementById('egoMapStatusTxt');
  const dot = document.getElementById('egoMapStatusDot');
  if (!txt || !dot) return;
  if (state.nearbyMapLoading) {
    txt.textContent = 'Taranıyor...';
    dot.className = 'w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0';
  } else if (state.egoMapOverlayRoute) {
    txt.textContent = `Hat ${state.egoMapOverlayRoute} açık`;
    dot.className = 'w-2 h-2 rounded-full bg-rose-500 shrink-0';
  } else {
    txt.textContent = liveCount > 0 ? `${liveCount} canlı otobüs` : 'Otobüs aranıyor';
    dot.className = liveCount > 0
      ? 'w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0'
      : 'w-2 h-2 rounded-full bg-slate-400 shrink-0';
  }
}

async function fetchNearbyLiveBuses(centerLat, centerLng, force = false, autoFit = false) {
  if (!state.proxyUrl || !Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return;
  if (state.nearbyMapLoading) return;
  if (!force && state.nearbyMapCenter && Date.now() - state.nearbyMapFetchedAt < 12000) {
    if (metersBetween(centerLat, centerLng, state.nearbyMapCenter.lat, state.nearbyMapCenter.lng).distM < 250) return;
  }
  state.nearbyMapLoading = true;
  updateMapStatusPill(0);
  try {
    const stops = pickDiverseStops(findNearbyEgoStopsLocal(centerLat, centerLng, 650, 16), 5);
    if (!stops.length) {
      state.nearbyMapBuses = [];
      return;
    }
    const responses = await Promise.all(
      stops.map(s => fetch(`${state.proxyUrl}/api/stop?code=${encodeURIComponent(s.code)}`).then(r => r.ok ? r.json() : null).catch(() => null))
    );
    const dedup = new Map();
    const nowMs = Date.now();
    responses.forEach((data, sIdx) => {
      if (!data || !data.ok || !Array.isArray(data.buses)) return;
      const stCode = stops[sIdx].code;
      data.buses.forEach((item, idx) => {
        const la = Number(item.lat), lo = Number(item.lng);
        if (!Number.isFinite(la) || !Number.isFinite(lo) || Math.abs(la) < 1) return;
        const dKey = (item.fleetNo && item.fleetNo !== '-')
          ? `F:${item.fleetNo}`
          : `R:${item.routeNo}:${la.toFixed(4)},${lo.toFixed(4)}`;
        const rawSec = (item.isLive && item.secLeft !== null) ? Number(item.secLeft) : null;
        const prev = dedup.get(dKey);
        if (prev && rawSec !== null && prev.rawSecLeft !== null && rawSec >= prev.rawSecLeft) return;
        const meta = parseBusFleetMeta(item.fleetNo, item.plate, item.busTypeKey);
        const plateLbl = item.rawPlate && item.fleetNo && item.fleetNo !== '-'
          ? `Kapı ${item.fleetNo} • ${item.rawPlate}`
          : (item.plate || item.fleetNo || 'EGO');
        dedup.set(dKey, {
          key: `nb-${dKey}`,
          routeNo: item.routeNo,
          routeName: item.routeName,
          busTypeKey: meta.busTypeKey,
          busType: BUS_TYPES[meta.busTypeKey] || BUS_TYPES.solo,
          ageLabel: meta.ageLabel,
          rawSecLeft: rawSec,
          fetchedAtMs: nowMs,
          secLeft: rawSec !== null ? rawSec : 9999,
          isLive: Boolean(item.isLive && rawSec !== null),
          sureText: item.sureText || '',
          plate: plateLbl,
          fleetNo: item.fleetNo || '',
          lat: la, lng: lo,
          stopCode: stCode
        });
      });
    });
    state.nearbyMapBuses = [...dedup.values()];
    state.nearbyMapCenter = { lat: centerLat, lng: centerLng };
    state.nearbyMapFetchedAt = nowMs;
    document.getElementById('egoMapScanHereBtn')?.classList.add('hidden');
  } finally {
    state.nearbyMapLoading = false;
    if (state.mode === 'ego' && state.egoTab === 'map' && state.egoMapSub === 'live') {
      if (autoFit && !egoMapUserLocked) lastEgoFitKey = '';
      renderEgoLeaflet(getCurrentEgoStop(), getActiveEgoBuses());
    }
  }
}

function getLiveEtaForLine(routeNo, buses) {
  const matching = (buses || []).filter(b => b.routeNo === routeNo);
  const liveBus = matching.find(b => b.isLive && getEffectiveBusSec(b) !== null);
  if (liveBus) {
    const sec = getEffectiveBusSec(liveBus);
    return { isLive: true, sec, text: sec <= 20 ? 'Durakta' : `${formatCountdown(sec)} kaldı` };
  }
  if (matching.length && matching[0].sureText) {
    return { isLive: false, sec: null, text: matching[0].sureText };
  }
  const cached = state.egoRouteCache[routeNo];
  if (cached) {
    const t = getAnkaraTimeParts(), nowM = t.h * 60 + t.m;
    const dayK = getTodayEgoDayKey();
    const entries = parseEgoScheduleEntries(cached[dayK] || cached.weekday || []);
    const nxt = entries.find(e => e.min >= nowM);
    if (nxt) return { isLive: false, sec: (nxt.min - nowM) * 60, text: `Kalkış ${nxt.time} (${nxt.min - nowM} dk)` };
  }
  return { isLive: false, sec: null, text: state.egoRouteLoading ? 'Yükleniyor...' : 'Tarifeli' };
}

function renderMapRouteMiniWin(stop, buses) {
  const win = document.getElementById('mapRouteMiniWin');
  if (!win) return;
  const hat = state.egoMapOverlayRoute;
  if (!hat) { win.classList.add('hidden'); win.dataset.key = ''; return; }
  win.classList.remove('hidden');

  const eta = getLiveEtaForLine(hat, buses);
  const cached = state.egoRouteCache[hat];
  const stops = cached?.stops || [];
  const meta = cached?.meta || {};
  const matchedBus = (buses || []).find(b => b.routeNo === hat) || (state.nearbyMapBuses || []).find(b => b.routeNo === hat);
  const busSubMeta = matchedBus ? `${matchedBus.busType?.shortLabel || ''}${matchedBus.plate ? ' • ' + matchedBus.plate : ''}` : '';
  const routeTitle = meta.hatAdi || matchedBus?.routeName || `EGO Hat ${hat}`;
  const key = `${hat}|${state.mapSummaryOpen ? 1 : 0}|${stops.length}|${stop ? stop.code : ''}|${state.egoRouteLoading ? 1 : 0}`;

  if (win.dataset.key !== key) {
    win.dataset.key = key;
    // Build concise stop chain highlighting start, middle, active stop, end
    let chainHtml = '';
    if (stops.length >= 2) {
      const curIdx = stop ? stops.findIndex(s => s.code === stop.code) : -1;
      const picks = new Set([0, Math.floor(stops.length * 0.25), Math.floor(stops.length * 0.5), Math.floor(stops.length * 0.75), stops.length - 1]);
      if (curIdx >= 0) { picks.add(curIdx); if (curIdx + 1 < stops.length) picks.add(curIdx + 1); }
      const ordered = [...picks].filter(i => i >= 0 && i < stops.length).sort((a, b) => a - b);
      chainHtml = ordered.map((idx, k) => {
        const s = stops[idx];
        const isCur = stop && s.code === stop.code;
        const pillCls = isCur ? 'btn-accent' : 'surface-card text-main border';
        return `${k > 0 ? '<span class="text-muted text-[9px] shrink-0">▸</span>' : ''}<button type="button" onclick="window.__auJumpStop('${escHtml(s.code)}','${escHtml(s.name.replace(/'/g, ''))}')" class="px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${pillCls}" style="${isCur ? '' : 'border-color:var(--border-strong)'}">${isCur ? '★ ' : ''}${escHtml(s.name.slice(0, 18))}</button>`;
      }).join('');
    } else {
      chainHtml = `<span class="text-[10.5px] text-muted">${state.egoRouteLoading ? 'Güzergâh durakları çekiliyor...' : 'Güzergâh bilgisi yükleniyor'}</span>`;
    }

    win.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <button type="button" data-toggle-map-win="1" class="flex items-center gap-1.5 min-w-0 flex-1 text-left">
          <span class="px-2 py-0.5 rounded-lg btn-accent text-[11px] font-black shrink-0">🚌 ${escHtml(hat)}</span>
          <span id="mapWinLiveEta" class="px-2 py-0.5 rounded-lg text-[10.5px] font-black tabular-nums shrink-0 ${eta.isLive ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'surface-card text-main'}">${escHtml(eta.text)}</span>
          <span class="text-[10.5px] font-bold text-muted truncate">${state.mapSummaryOpen ? '' : escHtml(routeTitle)}</span>
        </button>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" onclick="window.__auFitMapRoute()" title="Tüm güzergâhı sığdır" aria-label="Tüm güzergâhı sığdır" class="w-6 h-6 rounded-lg surface-card text-main text-[12px] font-black flex items-center justify-center border" style="border-color:var(--border-strong)">⤢</button>
          <button type="button" data-toggle-map-win="1" class="px-2 py-1 rounded-lg surface-card text-[10px] font-extrabold text-main border" style="border-color:var(--border-strong)">${state.mapSummaryOpen ? '▾ Küçült' : '▴ Özeti Aç'}</button>
          <button type="button" onclick="window.__auToggleMapRoute('${escHtml(hat)}', false)" title="Güzergâhı kapat" class="w-6 h-6 rounded-lg surface-card text-muted text-xs font-black flex items-center justify-center">✕</button>
        </div>
      </div>
      ${state.mapSummaryOpen ? `
        <div class="pt-1.5 border-t space-y-1.5" style="border-color:var(--border)">
          <div class="flex items-center justify-between gap-2 text-[10.5px]">
            <span class="font-extrabold text-main truncate">${escHtml(routeTitle)}</span>
            <span class="font-bold text-muted shrink-0">${stops.length ? stops.length + ' durak' : ''}</span>
          </div>
          ${busSubMeta ? `<div class="text-[10px] font-semibold text-muted truncate">${escHtml(busSubMeta)}</div>` : ''}
          <div class="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">${chainHtml}</div>
        </div>
      ` : ''}`;
  } else {
    const etaEl = document.getElementById('mapWinLiveEta');
    if (etaEl && etaEl.textContent !== eta.text) etaEl.textContent = eta.text;
  }
}

function tickEgoMapEtaOnly(buses) {
  const hat = state.egoMapOverlayRoute;
  if (!hat) return;
  const etaEl = document.getElementById('mapWinLiveEta');
  if (!etaEl) return;
  const eta = getLiveEtaForLine(hat, buses);
  if (etaEl.textContent !== eta.text) etaEl.textContent = eta.text;
}

function renderEgoLeaflet(stop, buses) {
  if (typeof L === 'undefined') return;
  const el = document.getElementById('egoLeafletMap');
  if (!el) return;
  renderMapRouteMiniWin(stop, buses);

  if (stop && !stop.hasExactCoords) {
    const g = resolveKnownStopCoords(stop.code);
    if (g) { stop.lat = g.lat; stop.lng = g.lng; stop.hasExactCoords = true; saveStops(); }
  }
  const hasExactStop = Boolean(stop && (stop.hasExactCoords || Math.abs(stop.lat - 39.9208) > 0.0003));
  const fallbackCenter = state.mapUserCoords || state.nearbyMapCenter || { lat: 39.92077, lng: 32.85411 };
  const mapLat = hasExactStop ? stop.lat : fallbackCenter.lat;
  const mapLng = hasExactStop ? stop.lng : fallbackCenter.lng;

  if (!egoMap) {
    egoMap = L.map(el, { zoomControl: true }).setView([mapLat, mapLng], hasExactStop ? 15 : 14);
    updateLeafletTileLayer();
    egoOverlayGroup = L.layerGroup().addTo(egoMap);
    egoNearbyContextGroup = L.layerGroup().addTo(egoMap);
    egoMap.on('zoomstart dragstart', () => { if (!_egoMapProgMove) egoMapUserLocked = true; });
    egoMap.on('zoomend', () => renderNearbyStopContextPins(getCurrentEgoStop()));
    egoMap.on('moveend', () => {
      const btn = document.getElementById('egoMapScanHereBtn');
      if (!btn || !state.proxyUrl || state.egoMapOverlayRoute) { if (btn) btn.classList.add('hidden'); return; }
      if (!state.nearbyMapCenter) { btn.classList.remove('hidden'); return; }
      const c = egoMap.getCenter();
      const moved = metersBetween(c.lat, c.lng, state.nearbyMapCenter.lat, state.nearbyMapCenter.lng).distM;
      btn.classList.toggle('hidden', moved <= 350);
    });
    setTimeout(() => { if (egoMap) egoMap.invalidateSize(); }, 90);
    setTimeout(() => { if (egoMap) egoMap.invalidateSize(); }, 280);
  }

  // Update slim 1-line stop bar (only shown when a stop is active & no route overlay is open)
  const cBar = document.getElementById('egoStopCompactBar');
  const cName = document.getElementById('egoStopCompactName');
  const walkLink = document.getElementById('egoStopWalkLink');
  const transitLink = document.getElementById('egoStopTransitLink');
  if (cBar) {
    const showStopBar = Boolean(stop && hasExactStop && !state.egoMapOverlayRoute);
    cBar.classList.toggle('hidden', !showStopBar);
    if (showStopBar && cName) cName.textContent = `${stop.code} — ${stop.name}`;
    if (showStopBar && walkLink) walkLink.href = buildGoogleMapsDirUrl({ destLat: stop.lat, destLng: stop.lng, mode: 'walking' });
    if (showStopBar && transitLink) transitLink.href = buildGoogleMapsDirUrl({ destLat: stop.lat, destLng: stop.lng, mode: 'transit' });
  }

  if (stop && hasExactStop) {
    const shortNm = stop.name.replace(/^DURAK\s+/, '').slice(0, 16);
    const stopIcon = makePinpointStopIcon(`★ ${escHtml(stop.code)} ${escHtml(shortNm)}`);
    if (!egoStopMarker) egoStopMarker = L.marker([stop.lat, stop.lng], { icon: stopIcon, zIndexOffset: 600 }).addTo(egoMap);
    else egoStopMarker.setLatLng([stop.lat, stop.lng]).setIcon(stopIcon);
    egoStopMarker.bindPopup(`<div style="min-width:160px"><div style="font-weight:900;font-size:12px;">★ ${escHtml(stop.code)} — ${escHtml(stop.name)}</div><div style="font-size:10.5px;opacity:0.85;margin-top:2px;">${escHtml(stop.address)}</div><div style="font-size:10px;opacity:0.7;margin:2px 0 6px;">Tam Konum: ${stop.lat.toFixed(5)}, ${stop.lng.toFixed(5)}</div><a href="https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lng}&travelmode=walking" target="_blank" rel="noopener noreferrer" style="display:block;text-align:center;background:#059669;color:#fff;text-decoration:none;padding:4px 8px;border-radius:7px;font-size:10.5px;font-weight:800;">🚶 Durağa Yürüyüş Tarifi</a></div>`);

    if (!egoStopCircle) {
      egoStopCircle = L.circle([stop.lat, stop.lng], { radius: 20, color: '#E11D48', weight: 1.5, fillColor: '#FACC15', fillOpacity: 0.16 }).addTo(egoMap);
    } else {
      egoStopCircle.setLatLng([stop.lat, stop.lng]);
    }
  } else {
    if (egoStopMarker) { egoMap.removeLayer(egoStopMarker); egoStopMarker = null; }
    if (egoStopCircle) { egoMap.removeLayer(egoStopCircle); egoStopCircle = null; }
  }

  let overlayPts = [];
  if (egoOverlayGroup) {
    if (state.egoMapOverlayRoute && state.egoRouteCache[state.egoMapOverlayRoute]) {
      overlayPts = drawRoutePolylineOnMap(egoMap, egoOverlayGroup, state.egoMapOverlayRoute, stop ? stop.code : '');
    } else {
      egoOverlayGroup.clearLayers();
    }
  }

  // Merge active stop live buses + nearby radar live buses (deduplicated)
  const mergedMap = new Map();
  const pushBus = (b) => {
    const hasGps = Boolean(b.lat && b.lng && Math.abs(b.lat) > 1);
    if (state.proxyUrl && !hasGps) return;
    const dKey = (b.fleetNo && b.fleetNo !== '-')
      ? `F:${b.fleetNo}`
      : (hasGps ? `R:${b.routeNo}:${b.lat.toFixed(4)},${b.lng.toFixed(4)}` : b.key);
    if (!mergedMap.has(dKey)) mergedMap.set(dKey, { ...b, _mKey: dKey });
  };
  (buses || []).forEach(pushBus);
  (state.nearbyMapBuses || []).forEach(pushBus);
  const displayBuses = [...mergedMap.values()]
    .filter(b => !state.egoMapOverlayRoute || b.routeNo === state.egoMapOverlayRoute)
    .slice(0, 45);

  const seenKeys = new Set(), busPts = [];
  displayBuses.forEach((b, idx) => {
    const hasGps = Boolean(b.lat && b.lng && Math.abs(b.lat) > 1);
    const ang = (idx * 55 + 25) * Math.PI / 180;
    const d = Math.max(0.0012, (1 - (b.progress || 0.3)) * 0.014);
    const lat = hasGps ? b.lat : (mapLat + Math.sin(ang) * d * 0.65);
    const lng = hasGps ? b.lng : (mapLng - Math.cos(ang) * d);
    if (hasGps) busPts.push([lat, lng]);
    seenKeys.add(b._mKey);
    const isSelectedRoute = state.egoMapOverlayRoute === b.routeNo;
    const dimmed = Boolean(state.egoMapOverlayRoute && !isSelectedRoute);
    const col = b.busType.accentHex || '#C8102E';
    const effSec = b.fetchedAtMs
      ? (b.rawSecLeft !== null ? Math.max(0, b.rawSecLeft - Math.floor((Date.now() - b.fetchedAtMs) / 1000)) : null)
      : getEffectiveBusSec(b);
    const etaStr = (state.proxyUrl && !b.isLive) ? (b.sureText || 'Tarife') : formatCountdown(effSec);
    const popupHtml = `<div style="min-width:155px"><strong>🚌 Hat ${escHtml(b.routeNo)}</strong><br/><span style="font-size:10.5px">${escHtml(b.busType.shortLabel)}</span><br/><span style="font-size:10.5px">${escHtml(b.plate)} • <strong>${escHtml(etaStr)}</strong></span><div style="margin-top:6px;"><button type="button" onclick="window.__auToggleMapRoute('${escHtml(b.routeNo)}')" style="background:${isSelectedRoute ? '#475569' : '#C8102E'};color:#fff;border:0;padding:4px 8px;border-radius:7px;font-size:10.5px;font-weight:800;cursor:pointer;width:100%;">${isSelectedRoute ? '✕ Güzergâhı Gizle' : '🗺️ Hattın Güzergâhını Çiz'}</button></div></div>`;
    const borderCss = isSelectedRoute ? '2.5px solid #FACC15' : '2px solid #FFFFFF';
    const opCss = dimmed ? 'opacity:0.45;' : '';
    const icon = L.divIcon({
      className: '',
      html: `<div style="${opCss}background:${col};color:#fff;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:900;border:${borderCss};box-shadow:0 3px 8px rgba(0,0,0,0.40);white-space:nowrap;cursor:pointer;">🚌 ${escHtml(b.routeNo)}</div>`,
      iconSize: [58, 22], iconAnchor: [29, 11]
    });

    if (egoBusMarkers.has(b._mKey)) {
      const mk = egoBusMarkers.get(b._mKey);
      mk.setLatLng([lat, lng]).setIcon(icon);
      mk._auRouteNo = b.routeNo;
      if (mk.getPopup()) mk.setPopupContent(popupHtml);
    } else {
      const mk = L.marker([lat, lng], { icon, zIndexOffset: isSelectedRoute ? 520 : 420 }).addTo(egoMap);
      mk._auRouteNo = b.routeNo;
      mk.bindPopup(popupHtml, { offset: [0, -8], autoPan: false });
      mk.on('click', () => {
        // Preserve current zoom/center instead of zooming out to the whole route
        egoMapUserLocked = true;
        mk.openPopup();
      });
      egoBusMarkers.set(b._mKey, mk);
    }
  });
  for (const [k, mk] of egoBusMarkers.entries()) if (!seenKeys.has(k)) { egoMap.removeLayer(mk); egoBusMarkers.delete(k); }

  const fitKey = `${stop ? `${stop.code}:${stop.lat.toFixed(4)},${stop.lng.toFixed(4)}` : 'none'}_${state.egoMapFocusMode}_${state.egoMapOverlayRoute}_${overlayPts.length}`;
  if (fitKey !== lastEgoFitKey) {
    lastEgoFitKey = fitKey;
    if (!egoMapUserLocked) {
      runEgoMapMove(() => {
        if (state.egoMapOverlayRoute && overlayPts.length >= 2) {
          const allPts = [...overlayPts];
          if (stop && hasExactStop) allPts.push([stop.lat, stop.lng]);
          egoMap.fitBounds(L.latLngBounds(allPts), { paddingTopLeft: [28, 56], paddingBottomRight: [48, 28], maxZoom: 16 });
        } else if (state.egoMapFocusMode === 'stop' && stop && hasExactStop) {
          egoMap.setView([stop.lat, stop.lng], 16);
        } else if (busPts.length >= 1) {
          const allPts = [...busPts];
          if (stop && hasExactStop) allPts.push([stop.lat, stop.lng]);
          else if (state.mapUserCoords) allPts.push([state.mapUserCoords.lat, state.mapUserCoords.lng]);
          if (allPts.length >= 2) egoMap.fitBounds(L.latLngBounds(allPts), { padding: [34, 34], maxZoom: 15 });
          else egoMap.setView(allPts[0], 15);
        } else {
          egoMap.setView([mapLat, mapLng], hasExactStop ? 16 : 14);
        }
      });
    }
  }

  renderNearbyStopContextPins(stop);
  updateMapStatusPill(busPts.length);
}

function renderEgoRouteSubMap(hat, activeStopCode) {
  if (typeof L === 'undefined') return;
  const el = document.getElementById('egoRouteLeafletMap');
  if (!el) return;
  if (egoRouteMap && egoRouteMap.getContainer() !== el) {
    try { egoRouteMap.remove(); } catch {}
    egoRouteMap = null; egoRouteTileGroup = null; egoRouteLayerGroup = null; lastRouteMapKey = ''; lastRouteFitHat = ''; egoRouteMapUserLocked = false;
  }
  if (!egoRouteMap) {
    egoRouteMap = L.map(el, { zoomControl: true }).setView([39.925, 32.845], 12);
    egoRouteTileGroup = makeEsriLayerGroup().addTo(egoRouteMap);
    egoRouteLayerGroup = L.layerGroup().addTo(egoRouteMap);
    egoRouteMap.on('zoomstart dragstart', () => { if (!_egoRouteProgMove) egoRouteMapUserLocked = true; });
  }
  setTimeout(() => { if (egoRouteMap) egoRouteMap.invalidateSize(); }, 90);
  setTimeout(() => { if (egoRouteMap) egoRouteMap.invalidateSize(); }, 280);

  if (hat !== lastRouteFitHat) {
    egoRouteMapUserLocked = false;
  }
  const rStops = getResolvedRouteStops(hat);
  const liveBuses = (state.egoRouteLiveBuses || []).filter(b => b.lat && b.lng && Math.abs(Number(b.lat)) > 1);
  const rKey = `${hat}|${rStops.length}|${activeStopCode}|${state.theme}|${liveBuses.map(b => `${b.fleetNo}:${b.lat}:${b.lng}`).join(',')}`;
  if (rKey === lastRouteMapKey) return;
  lastRouteMapKey = rKey;

  const pts = drawRoutePolylineOnMap(egoRouteMap, egoRouteLayerGroup, hat, activeStopCode);
  liveBuses.forEach(lb => {
    const la = Number(lb.lat), lo = Number(lb.lng);
    pts.push([la, lo]);
    const ic = L.divIcon({
      className: '',
      html: `<div style="background:#059669;color:#fff;padding:2px 7px;border-radius:999px;font-size:10px;font-weight:900;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.45);white-space:nowrap;">🚌 ${escHtml(hat)}</div>`,
      iconSize: [58, 22], iconAnchor: [29, 11]
    });
    L.marker([la, lo], { icon: ic, zIndexOffset: 450 })
      .bindPopup(`<strong>Hat ${escHtml(hat)} Canlı Araç</strong><br/>${escHtml(lb.plate || lb.fleetNo || '')} • ${escHtml(lb.sureText || '')}`)
      .addTo(egoRouteLayerGroup);
  });
  if (pts.length && hat !== lastRouteFitHat && !egoRouteMapUserLocked) {
    lastRouteFitHat = hat;
    runRouteMapMove(() => {
      if (pts.length >= 2) egoRouteMap.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: 15 });
      else if (pts.length === 1) egoRouteMap.setView(pts[0], 14);
    });
  }
}

function getPinnedRoutesForStop(code) {
  if (!code || !state.pinnedRoutes) return [];
  return Array.isArray(state.pinnedRoutes[code]) ? state.pinnedRoutes[code] : [];
}
function togglePinRoute(stopCode, routeNo) {
  if (!stopCode || !routeNo) return false;
  if (!state.pinnedRoutes) state.pinnedRoutes = {};
  const list = Array.isArray(state.pinnedRoutes[stopCode]) ? state.pinnedRoutes[stopCode] : (state.pinnedRoutes[stopCode] = []);
  const idx = list.indexOf(routeNo);
  if (idx >= 0) list.splice(idx, 1); else list.unshift(routeNo);
  savePinnedRoutes();
  return idx < 0;
}

function getFilteredEgoBuses(buses) {
  let list = state.egoFilter === 'all' ? buses : buses.filter(b => b.busTypeKey === state.egoFilter);
  if (state.egoRouteChip) list = list.filter(b => String(b.routeNo || '') === state.egoRouteChip);
  const q = state.egoInlineQuery.trim().toLocaleLowerCase('tr-TR');
  if (q) list = list.filter(b => b.routeNo.toLocaleLowerCase('tr-TR').includes(q) || b.routeName.toLocaleLowerCase('tr-TR').includes(q) || b.plate.toLocaleLowerCase('tr-TR').includes(q));
  const pins = getPinnedRoutesForStop(state.egoStopCode);
  if (pins.length) {
    const pinned = list.filter(b => pins.includes(b.routeNo));
    const rest = list.filter(b => !pins.includes(b.routeNo));
    return [...pinned, ...rest];
  }
  return list;
}


function getBusEtaBadgeSpec(b, effSec, isLiveNow, isLongEta) {
  const isDark = isDarkTheme(state.theme);
  if (isLongEta) {
    return {
      cls: 'px-2.5 py-1.5 rounded-xl text-[12px] font-bold leading-snug surface-sub text-main',
      style: ''
    };
  }
  if (isLiveNow && effSec !== null) {
    const col = effSec <= 60
      ? (isDark ? '#FB7185' : '#E11D48')
      : (effSec <= 300 ? (isDark ? '#34D399' : '#059669') : 'var(--text-main)');
    return {
      cls: 'text-[20px] font-black tabular-nums leading-none tracking-tight whitespace-nowrap',
      style: `color:${col};`
    };
  }
  return {
    cls: 'text-[19px] font-black tabular-nums leading-none tracking-tight whitespace-nowrap text-main',
    style: ''
  };
}

function syncOpenBusMenusInDom() {
  const box = document.getElementById('egoBusesList');
  if (!box) return;
  const dock = document.querySelector('#view-ego .nav-dock');
  const dockRect = dock ? dock.getBoundingClientRect() : null;
  const safeBottom = (dockRect && dockRect.height > 0) ? (dockRect.top - 8) : (window.innerHeight - 92);
  box.querySelectorAll('.bus-card[data-bus-key]').forEach(card => {
    const isOpen = Boolean(state.openBusMenuKey && card.dataset.busKey === state.openBusMenuKey);
    card.classList.toggle('bus-menu-open', isOpen);
    const menu = card.querySelector('[data-bus-menu]');
    const tog = card.querySelector('[data-bus-menu-toggle]');
    if (menu) {
      menu.classList.toggle('hidden', !isOpen);
      if (isOpen && tog) {
        const tr = tog.getBoundingClientRect();
        const openUp = (tr.bottom + 216 > safeBottom) && (tr.top - 216 > 56);
        menu.classList.toggle('top-11', !openUp);
        menu.classList.toggle('bottom-[calc(100%-8px)]', openUp);
      } else {
        menu.classList.add('top-11');
        menu.classList.remove('bottom-[calc(100%-8px)]');
      }
    }
    if (tog) {
      tog.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      tog.classList.toggle('btn-accent', isOpen);
      tog.classList.toggle('surface-sub', !isOpen);
      tog.classList.toggle('text-sub', !isOpen);
    }
  });
}

function buildBusCardHtml(b, stop) {
  const col = b.busType.accentHex || '#E11D48';
  const isDark = isDarkTheme(state.theme);
  const effSec = getEffectiveBusSec(b);
  const etaTxt = (state.proxyUrl && !b.isLive) ? (b.sureText || 'Tarife') : formatMinuteEta(effSec);
  const isLiveNow = state.proxyUrl && b.isLive;
  const isNow = isLiveNow && effSec !== null && effSec < 60;
  const statusLbl = state.proxyUrl ? (b.isLive ? 'Canlı' : 'Planlı') : `${b.stopsAway} durak`;
  const dotColor = isLiveNow ? (isDark ? '#34D399' : '#059669') : 'var(--text-muted)';
  const prog = isLiveNow ? Math.max(0.14, Math.min(1, 1 - effSec / 900)) : (b.progress || 0.35);
  const progPct = Math.round(prog * 100);
  const isPinned = stop && getPinnedRoutesForStop(stop.code).includes(b.routeNo);
  const isMenuOpen = Boolean(state.openBusMenuKey && state.openBusMenuKey === b.key);
  const isExpanded = Boolean(state.openBusDetailKey && state.openBusDetailKey === b.key);
  const metaParts = [];
  if (isLiveNow) {
    metaParts.push(b.busType.label || b.busType.shortLabel);
    if (b.ageLabel) metaParts.push(b.ageLabel);
    if (b.plate) metaParts.push(b.plate);
    if (b.busType.capacity) metaParts.push(b.busType.capacity);
  } else {
    metaParts.push(b.busType.shortLabel || 'EGO');
    if (b.sureText) metaParts.push(`Tarife: ${b.sureText}`);
  }
  const walkMin = (stop && stop.walkMin > 0) ? Number(stop.walkMin) : 0;
  let walkPillHtml = '';
  if (walkMin > 0 && isLiveNow && effSec !== null) {
    const leaveSec = effSec - walkMin * 60;
    if (leaveSec >= 120) {
      const lm = Math.floor(leaveSec / 60);
      walkPillHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-xs font-bold tabular-nums">🚶 ${lm} dk sonra çık</span>`;
    } else if (leaveSec >= -20) {
      walkPillHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/18 text-amber-800 dark:text-amber-300 text-xs font-extrabold">🏃 Hemen çık!</span>`;
    } else {
      walkPillHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md surface-sub text-muted text-xs font-bold">Yetişmez</span>`;
    }
  }
  const etaCls = isNow
    ? 'text-lg font-black tabular-nums text-rose-600 dark:text-rose-400 leading-none'
    : (isLiveNow ? 'text-lg font-black tabular-nums text-main leading-none' : 'text-sm font-extrabold tabular-nums text-muted leading-none');

  return `
    <div class="bus-card rounded-2xl p-2.5${isMenuOpen ? ' bus-menu-open' : ''}" data-bus-key="${escHtml(b.key)}"${isPinned ? ' style="border-color:var(--accent-border); box-shadow:0 0 0 1px var(--accent-border), var(--shadow-sm);"' : ''}>
      <div class="flex items-center gap-2 min-h-[52px]">
        <button type="button" data-toggle-bus-detail="${escHtml(b.key)}" aria-expanded="${isExpanded ? 'true' : 'false'}" class="flex items-center gap-2.5 min-w-0 flex-1 min-h-[44px] text-left transition">
          <span class="min-w-[50px] text-center px-2.5 py-1.5 rounded-xl text-white text-xs font-black tabular-nums shrink-0" style="background:${isPinned ? '#E11D48' : col}">${escHtml(b.routeNo)}</span>
          <div class="min-w-0 flex-1">
            <div class="text-[13px] font-bold text-main truncate leading-tight">${escHtml(b.routeName)}</div>
            <div class="flex items-center gap-2 mt-1 flex-wrap">
              <span data-bus-status class="inline-flex items-center gap-1 text-xs font-semibold" style="color:${dotColor}">
                <span class="w-1.5 h-1.5 rounded-full shrink-0" style="background:${dotColor}"></span>
                <span>${escHtml(statusLbl)}</span>
              </span>
              ${walkPillHtml}
            </div>
          </div>
          <div class="text-right shrink-0 pl-1">
            <div data-bus-eta class="${etaCls}">${escHtml(etaTxt)}</div>
          </div>
        </button>
        <button type="button" data-bus-menu-toggle="${escHtml(b.key)}" aria-label="İşlemler menüsü" aria-expanded="${isMenuOpen ? 'true' : 'false'}" title="İşlemler" class="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition ${isMenuOpen ? 'btn-accent' : 'surface-sub text-sub'}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>
        </button>
      </div>
      <div data-bus-detail="${escHtml(b.key)}" class="${isExpanded ? '' : 'hidden '}mt-2 pt-2.5 border-t space-y-2.5" style="border-color:var(--border)">
        <div class="text-xs font-medium text-sub leading-snug">${escHtml(metaParts.join(' • '))}</div>
        ${isLiveNow ? `<div class="h-1.5 w-full rounded-full overflow-hidden surface-sub"><div data-bus-prog class="h-full rounded-full" style="width:${progPct}%; background:${col};"></div></div>` : ''}
        <div class="grid grid-cols-2 gap-1.5">
          <button type="button" data-pin-route="${escHtml(b.routeNo)}" class="min-h-[44px] px-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${isPinned ? 'btn-accent' : 'surface-sub text-main'}">${isPinned ? '📌 Sabitlendi' : '📌 Üste Sabitle'}</button>
          <button type="button" data-open-route-map="${escHtml(b.routeNo)}" class="min-h-[44px] px-2.5 rounded-xl surface-sub text-xs font-bold text-main flex items-center justify-center gap-1.5 transition">🗺️ Güzergâh</button>
          <button type="button" data-open-route="${escHtml(b.routeNo)}" class="min-h-[44px] px-2.5 rounded-xl surface-sub text-xs font-bold text-main flex items-center justify-center gap-1.5 transition">🕒 Saatler</button>
          <button type="button" data-follow-bus="${escHtml(b.routeNo)}" data-follow-bus-key="${escHtml(b.key)}" class="min-h-[44px] px-2.5 rounded-xl surface-sub text-xs font-bold text-main flex items-center justify-center gap-1.5 transition">📡 Takip Et</button>
          <button type="button" data-quick-bus-alarm="${escHtml(b.routeNo)}" data-quick-bus-key="${escHtml(b.key)}" class="min-h-[44px] px-2.5 rounded-xl surface-sub text-xs font-bold text-main flex items-center justify-center gap-1.5 transition">🔔 Alarm Kur</button>
        </div>
      </div>
      <div data-bus-menu="${escHtml(b.key)}" class="${isMenuOpen ? '' : 'hidden '}bus-menu-popover absolute right-3 top-14 z-30 w-48 rounded-2xl p-1.5 space-y-1">
        <div class="flex items-center justify-between px-2 py-1 border-b" style="border-color:var(--border)">
          <span class="text-xs font-extrabold text-muted">Hat ${escHtml(b.routeNo)}</span>
          <button type="button" data-bus-menu-close aria-label="Menüyü kapat" class="w-9 h-9 rounded-lg surface-sub text-muted flex items-center justify-center text-xs font-bold">✕</button>
        </div>
        <button type="button" data-open-route="${escHtml(b.routeNo)}" class="w-full min-h-[44px] px-2.5 py-2 rounded-xl hover:bg-slate-500/10 text-left text-xs font-bold text-main flex items-center gap-2 transition"><span>🕒</span><span>Saatler</span></button>
        <button type="button" data-open-route-map="${escHtml(b.routeNo)}" class="w-full min-h-[44px] px-2.5 py-2 rounded-xl hover:bg-slate-500/10 text-left text-xs font-bold text-main flex items-center gap-2 transition"><span>🗺️</span><span>Güzergâh</span></button>
        <button type="button" data-follow-bus="${escHtml(b.routeNo)}" data-follow-bus-key="${escHtml(b.key)}" class="w-full min-h-[44px] px-2.5 py-2 rounded-xl hover:bg-slate-500/10 text-left text-xs font-bold text-main flex items-center gap-2 transition"><span>📡</span><span>Takip Et (Bildirim)</span></button>
        <button type="button" data-quick-bus-alarm="${escHtml(b.routeNo)}" data-quick-bus-key="${escHtml(b.key)}" class="w-full min-h-[44px] px-2.5 py-2 rounded-xl hover:bg-slate-500/10 text-left text-xs font-bold text-main flex items-center gap-2 transition"><span>🔔</span><span>Alarm Kur</span></button>
      </div>
    </div>`;
}

function updateEgoStopMeta(stop, buses) {
  const metaEl = document.getElementById('egoStopMeta');
  const badgeEl = document.getElementById('egoFreshnessBadge');
  if (metaEl) {
    if (!stop) { metaEl.textContent = 'Aşağıdan hazır duraklara dokunun'; }
    else if (!state.proxyUrl) { metaEl.textContent = `${stop.address} • Simülasyon`; }
    else if (state.liveLoading) { metaEl.textContent = 'Canlı veriler alınıyor...'; }
    else {
      const ago = state.liveFetchedAtMs ? Math.max(0, Math.floor((Date.now() - state.liveFetchedAtMs) / 1000)) : null;
      const fresh = ago === null ? '' : (ago < 3 ? 'Az önce' : `${ago} sn önce`);
      const liveCnt = buses.filter(b => b.isLive).length;
      metaEl.textContent = state.liveFromCache
        ? `📶 Çevrimdışı önbellek • ${buses.length} hat`
        : `${buses.length} araç (${liveCnt} canlı)${fresh ? ' • ' + fresh : ''}`;
    }
  }
  if (!badgeEl) return;
  if (!stop) { badgeEl.classList.add('hidden'); return; }
  badgeEl.classList.remove('hidden');
  let html = '';
  let cls = 'h-6 px-2 rounded-full text-[10.5px] font-bold inline-flex items-center gap-1 shrink-0 active:scale-95 transition tabular-nums ';
  if (!state.proxyUrl) {
    cls += 'bg-amber-500/12 text-amber-700 dark:text-amber-300';
    html = '<span class="w-1.5 h-1.5 rounded-full bg-amber-500"></span><span>Sim</span>';
  } else if (state.liveLoading) {
    cls += 'surface-sub text-muted animate-pulse';
    html = '<span>↻</span><span>Alınıyor</span>';
  } else if (state.liveFromCache) {
    cls += 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
    html = '<span>⚠</span><span>Önbellek</span>';
  } else {
    const ago = state.liveFetchedAtMs ? Math.max(0, Math.floor((Date.now() - state.liveFetchedAtMs) / 1000)) : null;
    const stale = ago !== null && ago > 90;
    const label = ago === null ? 'Canlı' : (ago < 4 ? 'Az önce' : (ago < 60 ? `${ago}s` : `${Math.floor(ago / 60)}dk`));
    cls += stale
      ? 'bg-amber-500/12 text-amber-700 dark:text-amber-300'
      : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    html = `<span class="w-1.5 h-1.5 rounded-full ${stale ? 'bg-amber-500' : 'bg-emerald-500'}"></span><span>${label}</span>`;
  }
  if (badgeEl.className !== cls) badgeEl.className = cls;
  if (badgeEl.innerHTML !== html) badgeEl.innerHTML = html;
}

function renderEgoRouteChipsBar(stop, buses) {
  const bar = document.getElementById('egoRouteChipsBar');
  if (!bar) return;
  if (!stop || !buses || !buses.length || (state.proxyUrl && (state.liveLoading || state.liveError))) {
    bar.classList.add('hidden');
    bar.dataset.key = '';
    return;
  }
  const pins = getPinnedRoutesForStop(stop.code);
  const uniqueSet = new Set();
  buses.forEach(b => { if (b.routeNo) uniqueSet.add(String(b.routeNo)); });
  const routes = [...uniqueSet].sort((a, b) => {
    const ap = pins.includes(a) ? 0 : 1, bp = pins.includes(b) ? 0 : 1;
    if (ap !== bp) return ap - bp;
    return a.localeCompare(b, 'tr', { numeric: true });
  });
  if (state.egoRouteChip && !uniqueSet.has(state.egoRouteChip)) state.egoRouteChip = '';
  if (routes.length < 2) {
    bar.classList.add('hidden');
    bar.dataset.key = '';
    return;
  }
  bar.classList.remove('hidden');
  const key = `${stop.code}|${state.egoRouteChip}|${pins.join(',')}|${routes.join(',')}`;
  if (bar.dataset.key === key) return;
  bar.dataset.key = key;
  const chipCls = (act) => act
    ? 'px-3.5 min-h-[44px] rounded-full btn-accent text-xs font-extrabold shrink-0 transition'
    : 'px-3.5 min-h-[44px] rounded-full surface-card border text-main text-xs font-bold shrink-0 transition';
  bar.innerHTML = `<button type="button" data-route-chip="" class="${chipCls(!state.egoRouteChip)}"${!state.egoRouteChip ? '' : ' style="border-color:var(--border-strong)"'}>Tümü (${buses.length})</button>` +
    routes.map(rn => {
      const act = state.egoRouteChip === rn;
      const isPin = pins.includes(rn);
      return `<button type="button" data-route-chip="${escHtml(rn)}" class="${chipCls(act)}"${act ? '' : ' style="border-color:var(--border-strong)"'}>${isPin ? '📌 ' : ''}${escHtml(rn)}</button>`;
    }).join('');
}

function renderEgoView() {
  const stop = getCurrentEgoStop();
  const buses = getActiveEgoBuses();
  document.getElementById('egoStopCodePill').textContent = stop ? stop.code : 'DURAK';
  document.getElementById('egoStopName').textContent = stop ? stop.name : 'Durak seçin';
  updateEgoStopMeta(stop, buses);
  document.getElementById('egoToggleFavBtn').classList.toggle('fav-star-active', Boolean(stop && stop.fav));

  const activeRow = document.getElementById('egoActiveStopRow');
  if (activeRow) activeRow.classList.toggle('hidden', !stop);

  const noteBanner = document.getElementById('egoStopNoteBanner');
  if (noteBanner) {
    const noteTxt = (stop && stop.note) ? String(stop.note).trim() : '';
    noteBanner.classList.toggle('hidden', !noteTxt);
    noteBanner.textContent = noteTxt ? `📝 ${noteTxt}` : '';
  }

  document.getElementById('egoFavRibbon')?.classList.add('hidden');

  if (state.egoTab === 'stop') {
    tickEgoStopStage(stop, buses);
    renderEgoRouteChipsBar(stop, buses);
    const box = document.getElementById('egoBusesList');
    if (!stop) {
      const favList = EGO_STOPS.filter(s => s.fav);
      if (favList.length < 2 && state.favReorderMode) state.favReorderMode = false;
      const recentList = EGO_STOPS.filter(s => !s.fav).slice(0, 6);
      const nbKey = state.nearbyLoading ? 'L' : state.nearbyStopsList.map(s => s.code + ':' + s.name).join(',');
      const listStateKey = `empty|RM:${state.favReorderMode ? 1 : 0}|N:${nbKey}|F:${favList.map(s => s.code + ':' + s.name + ':' + (s.note || '') + ':' + getPinnedRoutesForStop(s.code).join('.') + ':' + (Array.isArray(s.routes) ? s.routes.slice(0, 5).join('.') : '')).join(',')}|R:${recentList.map(s => s.code + ':' + s.name).join(',')}`;
      if (box.dataset.renderKey !== listStateKey) {
        box.dataset.renderKey = listStateKey;
        const favHtml = `
          <div class="fav-section-card rounded-3xl p-4 space-y-3">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2.5 min-w-0">
                <span class="w-9 h-9 rounded-xl flex items-center justify-center text-white text-base leading-none shrink-0 shadow-sm" style="background:linear-gradient(135deg,#F59E0B 0%,#D97706 100%)">★</span>
                <div class="min-w-0">
                  <div class="text-[15px] font-extrabold text-main leading-tight truncate">Favori Duraklarım</div>
                  <div class="text-[11px] font-medium text-muted truncate mt-0.5">Hızlı erişim duraklarınız</div>
                </div>
              </div>
              ${favList.length > 1
                ? `<div class="flex items-center gap-1.5 shrink-0">
                     <button type="button" data-toggle-fav-reorder="1" class="px-2.5 py-1 rounded-full text-[11px] font-extrabold shrink-0 transition whitespace-nowrap ${state.favReorderMode ? 'btn-accent' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}">${state.favReorderMode ? '✓ Bitti' : '⇅ Sırala'}</button>
                     <span class="px-2 py-1 rounded-full surface-sub text-muted text-[11px] font-extrabold tabular-nums shrink-0">${favList.length}</span>
                   </div>`
                : `<span class="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-extrabold tabular-nums shrink-0">${favList.length} durak</span>`}
            </div>
            ${state.favReorderMode && favList.length > 1
              ? `<div class="text-[11px] font-semibold text-amber-700 dark:text-amber-300 px-0.5">Sürükleyin (⋮⋮) veya ↑ ↓ butonlarıyla sırayı değiştirin</div>`
              : ''}
            ${favList.length ? `<div class="fav-list-wrap space-y-2.5">
              ${favList.map((s, idx) => {
                const pins = getPinnedRoutesForStop(s.code);
                const routes = [...new Set([...pins, ...(Array.isArray(s.routes) ? s.routes : [])])];
                const shownRoutes = routes.slice(0, 4);
                const extraCount = Math.max(0, routes.length - shownRoutes.length);
                const noteTxt = s.note ? String(s.note).trim() : '';
                const addrTxt = (s.address && s.address !== 'Ankara') ? String(s.address).trim() : '';
                const bodyInner = `
                    <div class="min-w-0 flex-1 space-y-1.5">
                      <div class="text-[16px] font-extrabold text-main leading-snug break-words">${escHtml(s.name)}</div>
                      ${noteTxt
                        ? `<div class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/12 text-amber-800 dark:text-amber-300 text-[11.5px] font-semibold max-w-full truncate">📝 ${escHtml(noteTxt)}</div>`
                        : (addrTxt ? `<div class="text-[11.5px] font-medium text-muted truncate">📍 ${escHtml(addrTxt)}</div>` : '')}
                      ${shownRoutes.length ? `<div class="flex flex-wrap items-center gap-1 pt-0.5">
                        ${shownRoutes.map(r => pins.includes(r)
                          ? `<span class="px-2 py-0.5 rounded-lg badge-accent-soft text-[10.5px] font-extrabold tabular-nums">📌 ${escHtml(r)}</span>`
                          : `<span class="px-2 py-0.5 rounded-lg surface-sub text-sub text-[10.5px] font-bold tabular-nums">${escHtml(r)}</span>`
                        ).join('')}
                        ${extraCount > 0 ? `<span class="px-1.5 py-0.5 rounded-lg surface-sub text-muted text-[10px] font-bold tabular-nums">+${extraCount}</span>` : ''}
                      </div>` : ''}
                    </div>`;
                return `
                <div class="fav-stop-tile rounded-2xl p-3.5 space-y-2" data-fav-code="${escHtml(s.code)}">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-1.5 min-w-0">
                      <span class="px-2.5 py-1 rounded-xl btn-accent text-[12px] font-black tracking-wide tabular-nums shadow-sm shrink-0">${escHtml(s.code)}</span>
                      ${pins.length
                        ? `<span class="px-2 py-0.5 rounded-lg badge-accent-soft text-[10.5px] font-bold whitespace-nowrap">📌 ${pins.length} sabit hat</span>`
                        : `<span class="px-2 py-0.5 rounded-lg bg-amber-500/12 text-amber-700 dark:text-amber-300 text-[10.5px] font-bold whitespace-nowrap">★ Favori</span>`}
                    </div>
                    ${state.favReorderMode
                      ? `<div class="flex items-center gap-1 shrink-0">
                           <button type="button" data-fav-drag="${escHtml(s.code)}" aria-label="Sürükleyerek taşı" title="Sürükleyerek taşı" class="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0" style="touch-action:none; cursor:grab;">
                             <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/></svg>
                           </button>
                           <button type="button" data-fav-move-up="${escHtml(s.code)}" ${idx === 0 ? 'disabled' : ''} aria-label="Yukarı taşı" title="Yukarı taşı" class="w-8 h-8 rounded-lg surface-sub text-main text-xs font-black flex items-center justify-center shrink-0 transition ${idx === 0 ? 'opacity-30' : ''}">↑</button>
                           <button type="button" data-fav-move-down="${escHtml(s.code)}" ${idx === favList.length - 1 ? 'disabled' : ''} aria-label="Aşağı taşı" title="Aşağı taşı" class="w-8 h-8 rounded-lg surface-sub text-main text-xs font-black flex items-center justify-center shrink-0 transition ${idx === favList.length - 1 ? 'opacity-30' : ''}">↓</button>
                         </div>`
                      : `<div class="flex items-center gap-1 shrink-0">
                           <button type="button" data-edit-fav-inline="${escHtml(s.code)}" title="Ad ve notu düzenle" aria-label="Ad ve notu düzenle" class="w-7 h-7 rounded-lg surface-sub text-muted flex items-center justify-center transition">
                             <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>
                           </button>
                           <button type="button" data-unfav-inline="${escHtml(s.code)}" title="Favoriden çıkar" aria-label="Favoriden çıkar" class="w-7 h-7 rounded-lg surface-sub text-muted text-[11px] font-bold flex items-center justify-center transition">✕</button>
                         </div>`}
                  </div>
                  ${state.favReorderMode
                    ? `<div class="w-full text-left flex items-center justify-between gap-2.5 min-w-0">${bodyInner}</div>`
                    : `<button type="button" data-pick-saved="${escHtml(s.code)}" class="w-full text-left flex items-center justify-between gap-2.5 min-w-0">${bodyInner}<span class="w-8 h-8 rounded-full badge-accent-soft flex items-center justify-center shrink-0"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></span></button>`}
                </div>`;
              }).join('')}
            </div>` : `<div class="rounded-2xl p-4 text-center space-y-1.5 surface-sub" style="border:1px dashed rgba(245,158,11,0.42);">
              <div class="w-10 h-10 rounded-full mx-auto flex items-center justify-center text-white text-lg shadow-sm" style="background:linear-gradient(135deg,#F59E0B 0%,#D97706 100%)">★</div>
              <div class="text-[13px] font-extrabold text-main">Henüz favori durak yok</div>
              <div class="text-[11.5px] font-medium text-muted leading-snug">Bir durak açıp üstteki <strong class="text-amber-600 dark:text-amber-400">★</strong> simgesine dokunarak en çok kullandığınız durakları buraya sabitleyebilirsiniz.</div>
            </div>`}
          </div>`;

        const nearbyHtml = `
          <div class="surface-card rounded-2xl p-3 space-y-2 shadow-card">
            <div class="flex items-center justify-between gap-2 px-0.5">
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-muted">📍 Yakınımdaki Duraklar</span>
              <button type="button" data-find-nearby-stops="1" class="px-2.5 py-1 rounded-lg badge-accent-soft text-[11px] font-extrabold shrink-0">${state.nearbyLoading ? 'Konum alınıyor...' : (state.nearbyStopsList.length ? '↻ Yenile' : 'Konumumu Bul')}</button>
            </div>
            ${state.nearbyStopsList.length ? `<div class="space-y-1.5">${state.nearbyStopsList.map(ns => {
              const compass = getCompassTr(ns.dx, ns.dy);
              const shownLines = Array.isArray(ns.lines) ? ns.lines.slice(0, 4) : [];
              const extraL = Array.isArray(ns.lines) ? Math.max(0, ns.lines.length - shownLines.length) : 0;
              return `<button type="button" data-pick-saved="${escHtml(ns.code)}" data-pick-name="${escHtml(ns.name)}" data-pick-addr="${escHtml(ns.address || '')}" data-pick-lat="${escHtml(ns.lat)}" data-pick-lng="${escHtml(ns.lng)}" class="w-full px-3 py-2.5 rounded-xl surface-sub text-left space-y-1 transition">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <div class="text-[12.5px] font-extrabold text-main leading-snug break-words">${escHtml(ns.name)}</div>
                    ${ns.address ? `<div class="text-[10px] text-muted truncate mt-0.5">${escHtml(ns.address)}</div>` : ''}
                  </div>
                  <div class="text-right shrink-0 space-y-0.5">
                    <span class="inline-block px-1.5 py-0.5 rounded-md surface-card text-main border text-[10px] font-black tabular-nums" style="border-color:var(--border-strong)">${escHtml(ns.code)}</span>
                    <div class="text-[10px] font-extrabold tabular-nums" style="color:var(--accent-text)">${Math.round(ns.distM)} m • ${escHtml(compass)}</div>
                  </div>
                </div>
                ${shownLines.length ? `<div class="flex flex-wrap gap-1 pt-0.5">${shownLines.map(ln => `<span class="px-1.5 py-0.5 rounded-md surface-card text-[9.5px] font-extrabold text-sub border" style="border-color:var(--border)">${escHtml(ln)}</span>`).join('')}${extraL > 0 ? `<span class="px-1.5 py-0.5 rounded-md surface-card text-[9.5px] font-bold text-muted">+${extraL}</span>` : ''}</div>` : ''}
              </button>`;
            }).join('')}</div>` : `<div class="text-[11px] text-muted px-0.5">Durak no bilmeden etrafınızdaki en yakın durakları isim ve hatlarıyla listeleyin.</div>`}
          </div>`;

        const recentHtml = recentList.length ? `
          <div class="surface-card rounded-2xl p-3 space-y-2 shadow-card">
            <div class="flex items-center justify-between px-0.5">
              <span class="text-[11px] font-extrabold uppercase tracking-wider text-muted">🕒 Son Sorgulananlar</span>
              <button type="button" data-clear-recent="1" class="text-[11px] font-bold text-rose-500 px-1.5 py-0.5 rounded-lg">Temizle</button>
            </div>
            <div class="space-y-1.5">
              ${recentList.map(s => `
                <div class="px-3 py-2 rounded-xl surface-sub flex items-center justify-between gap-2">
                  <button type="button" data-pick-saved="${escHtml(s.code)}" class="flex items-center gap-2 min-w-0 flex-1 text-left">
                    <span class="px-2 py-0.5 rounded-lg surface-card text-main border text-[11px] font-black shrink-0 tabular-nums" style="border-color:var(--border-strong)">${escHtml(s.code)}</span>
                    <span class="text-[12.5px] font-bold text-main leading-snug break-words">${escHtml(s.name)}</span>
                  </button>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" data-fav-saved="${escHtml(s.code)}" title="Favorilere ekle" class="w-7 h-7 rounded-lg badge-accent-soft text-[11px] font-black flex items-center justify-center">★</button>
                    <button type="button" data-del-saved="${escHtml(s.code)}" title="Sil" class="w-7 h-7 rounded-lg surface-card text-rose-500 text-[11px] font-bold flex items-center justify-center">✕</button>
                  </div>
                </div>`).join('')}
            </div>
          </div>` : '';

        const landmarkHtml = `
          <details class="surface-card rounded-2xl p-3 shadow-card">
            <summary class="px-0.5 text-[11px] font-extrabold uppercase tracking-wider text-muted cursor-pointer select-none flex items-center justify-between">
              <span>📍 Merkezi Ankara Durakları</span>
              <span class="text-xs opacity-70">▾</span>
            </summary>
            <div class="grid grid-cols-2 gap-1.5 pt-2.5">
              ${ANKARA_LANDMARKS.map(l => `
                <button type="button" data-pick-landmark="${l.code}" class="px-2.5 py-2 rounded-xl surface-sub text-left transition">
                  <div class="text-[10.5px] font-black tabular-nums leading-tight" style="color:var(--accent-text)">${l.code}</div>
                  <div class="text-[12px] font-extrabold text-main truncate leading-tight mt-0.5">${escHtml(l.name)}</div>
                </button>`).join('')}
            </div>
          </details>`;

        box.innerHTML = favHtml + nearbyHtml + recentHtml + landmarkHtml;
      }
    } else if (state.proxyUrl && state.liveLoading) {
      box.dataset.renderKey = 'loading';
      box.innerHTML = `<div class="surface-card rounded-3xl p-6 text-center text-xs font-bold text-emerald-600 dark:text-emerald-400">EGO canlı verisi çekiliyor...</div>`;
    } else if (state.proxyUrl && state.liveError) {
      box.dataset.renderKey = 'error';
      box.innerHTML = `<div class="surface-card rounded-3xl p-5 text-center space-y-2.5"><div class="text-xs text-rose-500 font-bold">${escHtml(state.liveError)}</div><button type="button" id="egoRetryBtn" class="px-4 py-2 rounded-xl btn-accent text-xs font-bold">Tekrar Dene</button></div>`;
      document.getElementById('egoRetryBtn')?.addEventListener('click', () => fetchLiveEgoStop(stop.code, false));
    } else if (!buses.length) {
      box.dataset.renderKey = 'nobus';
      box.innerHTML = `<div class="surface-card rounded-3xl p-5 text-center text-xs font-bold text-muted">Bu durakta şu an aktif araç görünmüyor.</div>`;
    } else {
      const filtered = getFilteredEgoBuses(buses);
      const listKey = `${stop.code}|${state.egoFilter}|${state.egoRouteChip}|${state.egoInlineQuery}|P:${getPinnedRoutesForStop(stop.code).join(',')}|` + filtered.map(b => b.key).join(',');
      if (box.dataset.renderKey !== listKey) {
        box.dataset.renderKey = listKey;
        box.innerHTML = filtered.length ? filtered.map(b => buildBusCardHtml(b, stop)).join('') : `<div class="surface-card rounded-3xl p-5 text-center text-xs text-muted">Bu filtrede araç bulunamadı.</div>`;
        if (state.openBusMenuKey) syncOpenBusMenusInDom();
      } else {
        tickEgoBusCardsInPlace(filtered);
      }
    }
  } else if (state.egoTab === 'map') {
    if (state.egoMapSub === 'live') renderEgoLeaflet(stop, buses);
    else tickEgoRoadStage(stop, buses);
  } else if (state.egoTab === 'go') {
    renderEgoGoTab(stop);
  } else if (state.egoTab === 'routes') {
    renderEgoRoutesTab(stop);
  }
}

function renderStopsDrawer() {
  const lg = document.getElementById('landmarkStopsGrid');
  if (lg && !lg.dataset.ready) {
    lg.dataset.ready = '1';
    lg.innerHTML = ANKARA_LANDMARKS.map(l => `
      <button type="button" data-pick-landmark="${l.code}" class="p-2.5 rounded-2xl surface-sub text-left transition">
        <div class="text-[10px] font-black" style="color:var(--accent-text)">${l.code}</div>
        <div class="text-[11.5px] font-extrabold text-main truncate">${escHtml(l.name)}</div>
      </button>`).join('');
  }
  const sorted = [...EGO_STOPS].sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0));
  document.getElementById('savedStopsCnt').textContent = String(sorted.length);
  document.getElementById('clearStopsBtn').classList.toggle('hidden', sorted.length === 0);
  const sl = document.getElementById('savedStopsList');
  sl.innerHTML = sorted.length ? sorted.map(s => {
    const dSub = (s.note && String(s.note).trim()) ? `📝 ${String(s.note).trim()}` : `${s.fav ? 'Favori Durak' : 'Son Sorgulanan'} • ${s.address || 'Ankara'}`;
    return `
    <div class="p-2.5 rounded-2xl surface-sub flex items-center justify-between gap-2${s.fav ? ' border-l-[3px] border-l-amber-500' : ''}">
      <button type="button" data-pick-saved="${escHtml(s.code)}" class="flex items-center gap-2 min-w-0 flex-1 text-left">
        <span class="px-2 py-1 rounded-lg ${s.fav ? 'btn-accent' : 'surface-card text-main border'} text-[11px] font-black shrink-0 tabular-nums" style="${s.fav ? '' : 'border-color:var(--border-strong)'}">${s.fav ? '★ ' : ''}${escHtml(s.code)}</span>
        <div class="min-w-0"><div class="text-[13px] font-extrabold text-main truncate">${escHtml(s.name)}</div><div class="text-[10.5px] text-muted truncate">${escHtml(dSub)}</div></div>
      </button>
      <div class="flex items-center gap-1 shrink-0">
        ${!s.fav ? `<button type="button" data-fav-saved="${escHtml(s.code)}" class="px-2 py-1.5 rounded-xl badge-accent-soft text-[10.5px] font-extrabold">★ Ekle</button>` : ''}
        <button type="button" data-del-saved="${escHtml(s.code)}" class="px-2.5 py-1.5 rounded-xl surface-card text-rose-500 text-[11px] font-bold">Sil</button>
      </div>
    </div>`;
  }).join('') : `<div class="text-xs text-muted text-center py-3">Henüz sorgulanan veya favori durağınız yok.</div>`;
}


const _CONCISE_BUS_LABELS = {
  koruklu: 'Körüklü',
  man_mavi: 'Mavi Körüklü',
  solo: 'Solo 12m',
  man_solo: 'Mavi Solo',
  midibus: 'Karsan Midibüs',
  oho: 'Mavi ÖHO',
  elektrikli: 'Elektrikli'
};

function tickEgoRoadStage(stop, buses) {
  const badgeEl = document.getElementById('egoRoadBadgeTxt');
  if (!stop || !buses.length) {
    document.getElementById('egoRoadLine').textContent = '--';
    document.getElementById('egoRoadType').textContent = stop ? 'Araç bekleniyor' : 'Durak seçiniz';
    document.getElementById('egoRoadEta').textContent = '--';
    document.getElementById('egoShelterCode').textContent = stop ? stop.code : 'DURAK';
    if (badgeEl) {
      badgeEl.classList.remove('hidden');
      badgeEl.textContent = stop ? `${stop.name} — araç bekleniyor` : 'Durak seçiniz...';
    }
    return;
  }
  const b = buses[0], effSec = getEffectiveBusSec(b), isLiveNow = state.proxyUrl && b.isLive;
  const etaTxt = (state.proxyUrl && !b.isLive) ? (b.sureText || 'Tarife') : formatCountdown(effSec);
  const prog = isLiveNow ? Math.max(0.08, Math.min(1, 1 - effSec / 900)) : (b.progress || 0.35);
  document.getElementById('egoRoadLine').textContent = b.routeNo;
  document.getElementById('egoRoadType').textContent = _CONCISE_BUS_LABELS[b.busTypeKey] || b.busType.shortLabel;
  document.getElementById('egoRoadEta').textContent = etaTxt;
  document.getElementById('egoShelterCode').textContent = stop.code;
  if (badgeEl) {
    badgeEl.classList.toggle('hidden', Boolean(isLiveNow));
    if (!isLiveNow) badgeEl.textContent = b.currentLabel || '';
  }
  const img = document.getElementById('egoRoadSpriteImg');
  if (img.dataset.srcKey !== b.busTypeKey) { img.dataset.srcKey = b.busTypeKey; img.src = b.busType.img; }
  document.getElementById('egoRoadSpriteWrap').style.left = `${(18 + prog * 60).toFixed(1)}%`;
  document.getElementById('egoRoadStrip').innerHTML = `<span>Yaklaşıyor</span><span class="text-rose-300 font-bold">★ ${escHtml(stop.name.slice(0, 26))}</span>`;
}

function tickEgoStopStage() {
  const card = document.getElementById('egoStopStageCard');
  if (card && !card.classList.contains('hidden')) card.classList.add('hidden');
}

function tickEgoBusCardsInPlace(filtered) {
  const activeStop = state.egoStopCode ? EGO_STOPS.find(s => s.code === state.egoStopCode) : null;
  if (activeStop && Array.isArray(filtered)) checkLeaveNowAlerts(activeStop, filtered, getEffectiveBusSec);
  filtered.forEach(b => {
    const card = document.querySelector(`[data-bus-key="${CSS.escape(b.key)}"]`);
    if (!card) return;
    const effSec = getEffectiveBusSec(b), isLiveNow = state.proxyUrl && b.isLive;
    const isNow = isLiveNow && effSec !== null && effSec < 60;
    const etaTxt = (state.proxyUrl && !b.isLive) ? (b.sureText || 'Tarife') : formatMinuteEta(effSec);
    const etaEl = card.querySelector('[data-bus-eta]');
    const progEl = card.querySelector('[data-bus-prog]');
    if (etaEl) {
      if (etaEl.textContent !== etaTxt) etaEl.textContent = etaTxt;
      const etaCls = isNow
        ? 'text-lg font-black tabular-nums text-rose-600 dark:text-rose-400 leading-none'
        : (isLiveNow ? 'text-lg font-black tabular-nums text-main leading-none' : 'text-sm font-extrabold tabular-nums text-muted leading-none');
      if (etaEl.className !== etaCls) etaEl.className = etaCls;
    }
    if (progEl) {
      const prog = isLiveNow ? Math.max(0.14, Math.min(1, 1 - effSec / 900)) : (b.progress || 0.35);
      progEl.style.width = `${Math.round(prog * 100)}%`;
    }
  });
}

function renderEgoRoutesTab(stop) {
  const qBar = document.getElementById('egoQuickRoutes');
  const rList = (stop && stop.routes && stop.routes.length) ? stop.routes : ['266', '530', '567', '413', '442'];
  const qKey = `${state.egoRouteNo}|${rList.join(',')}`;
  if (qBar.dataset.key !== qKey) {
    qBar.dataset.key = qKey;
    qBar.innerHTML = rList.map(r =>
      `<button type="button" data-pick-line="${escHtml(r)}" class="px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 transition ${r === state.egoRouteNo ? 'btn-accent' : 'surface-sub text-sub'}">${escHtml(r)}</button>`
    ).join('');
  }

  const body = document.getElementById('egoRouteBody');
  const cached = state.egoRouteCache[state.egoRouteNo];
  const t = getAnkaraTimeParts();
  const nowMin = t.h * 60 + t.m;
  const bodyKey = [
    state.egoRouteNo, state.egoRouteSub, state.egoRouteDay, state.egoRouteStopFilter,
    state.egoRouteSelectedNote, state.egoRouteLoading ? 1 : 0,
    cached ? `${(cached.stops || []).length}:${(cached.weekday || []).length}:${(cached.saturday || []).length}:${(cached.sunday || []).length}` : 'none',
    (state.egoRouteSub === 'buses' || state.egoRouteSub === 'map') ? state.egoRouteLiveBuses.map(x => `${x.fleetNo}:${x.secLeft}:${x.lat}`).join(',') : '',
    state.theme,
    nowMin
  ].join('|');
  if (body.dataset.key === bodyKey) return;
  body.dataset.key = bodyKey;

  if (state.egoRouteLoading) {
    body.innerHTML = `<div class="text-xs font-bold text-emerald-600 dark:text-emerald-400 text-center py-5">Hat ${escHtml(state.egoRouteNo)} saatleri ve durakları yükleniyor...</div>`;
    return;
  }

  if (state.egoRouteSub === 'times') {
    if (!cached) {
      body.innerHTML = `<div class="text-center py-4 space-y-2.5"><div class="text-xs text-muted">Hat <strong>${escHtml(state.egoRouteNo)}</strong> saatlerini görmek için <strong>Göster</strong> butonuna dokunun.</div><a href="https://www.ego.gov.tr/hareketsaatleri?hat_no=${encodeURIComponent(state.egoRouteNo)}" target="_blank" rel="noopener noreferrer" class="inline-block px-4 py-2 rounded-xl surface-sub text-main text-xs font-bold">EGO Sitesinde Aç</a></div>`;
      return;
    }
    const wdList = parseEgoScheduleEntries(cached.weekday);
    const satList = parseEgoScheduleEntries(cached.saturday);
    const sunList = parseEgoScheduleEntries(cached.sunday);
    const mapByDay = { weekday: wdList, saturday: satList, sunday: sunList };
    const entries = mapByDay[state.egoRouteDay] || wdList;
    const dayTitle = state.egoRouteDay === 'saturday' ? 'Cumartesi' : (state.egoRouteDay === 'sunday' ? 'Pazar' : 'Hafta İçi');
    const nextEntry = entries.find(e => e.min >= nowMin) || null;
    const nextDiffMin = nextEntry ? (nextEntry.min - nowMin) : null;
    const lastEntry = entries.length ? entries[entries.length - 1] : null;
    const lastBannerTxt = (lastEntry && state.egoRouteDay === getTodayEgoDayKey())
      ? getLastDepartureBanner(lastEntry.min, nowMin, entries[0].time)
      : '';
    const meta = cached.meta || {};
    const metaLine = [meta.mesafe, meta.sure].filter(Boolean).join(' • ');

    let nextMarked = false;
    const gridHtml = entries.length ? `
      <div class="grid grid-cols-4 gap-1.5 max-h-80 overflow-y-auto pr-0.5">
        ${entries.map(e => {
          const past = e.min < nowMin;
          const isNext = !past && !nextMarked;
          if (isNext) nextMarked = true;
          const hasNote = Boolean(e.note);
          return `<button type="button" ${hasNote ? `data-sched-note="${escHtml(e.time + ' — ' + e.note)}"` : ''} class="sched-cell py-2 rounded-xl text-center text-[11.5px] font-bold tabular-nums transition ${isNext ? 'sched-next-pill' : (past ? 'surface-sub text-muted opacity-45' : 'surface-sub text-main')}">${escHtml(e.time)}${hasNote ? '<span class="sched-note-dot" title="Sefer notu var"></span>' : ''}</button>`;
        }).join('')}
      </div>` : `<div class="text-xs text-muted text-center py-4">Bu gün tipi için sefer kaydı bulunamadı.</div>`;

    body.innerHTML = `
      <div class="space-y-3">
        ${meta.hatAdi ? `<div class="text-xs font-extrabold text-main leading-snug">${escHtml(state.egoRouteNo)} — ${escHtml(meta.hatAdi)}${metaLine ? `<div class="text-[10.5px] font-semibold text-muted mt-0.5">${escHtml(metaLine)}</div>` : ''}</div>` : ''}
        <div class="grid grid-cols-3 gap-1 p-1 seg-track rounded-xl">
          <button type="button" data-ego-rday="weekday" class="py-1.5 rounded-lg text-[10.5px] font-bold ${state.egoRouteDay === 'weekday' ? 'seg-active' : 'seg-idle'}">H. İçi (${wdList.length})</button>
          <button type="button" data-ego-rday="saturday" class="py-1.5 rounded-lg text-[10.5px] font-bold ${state.egoRouteDay === 'saturday' ? 'seg-active' : 'seg-idle'}">Cmt (${satList.length})</button>
          <button type="button" data-ego-rday="sunday" class="py-1.5 rounded-lg text-[10.5px] font-bold ${state.egoRouteDay === 'sunday' ? 'seg-active' : 'seg-idle'}">Pazar (${sunList.length})</button>
        </div>
        <div class="surface-sub rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
          <span class="font-bold text-sub">${nextEntry ? `${dayTitle} sıradaki kalkış` : (entries.length ? 'Bugünkü seferler bitti' : `${dayTitle} seferi yok`)}</span>
          <span class="font-black tabular-nums" style="color:var(--accent-text)">${nextEntry ? `${escHtml(nextEntry.time)} (${nextDiffMin === 0 ? 'şimdi' : nextDiffMin + ' dk'})` : (entries.length ? `İlk: ${escHtml(entries[0].time)}` : '--')}</span>
        </div>
        ${lastBannerTxt ? `<div class="rounded-2xl px-3 py-2 text-[11px] font-extrabold bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 border border-indigo-500/30">${escHtml(lastBannerTxt)}</div>` : ''}
        ${state.egoRouteSelectedNote ? `<div class="sched-note-banner p-2.5 rounded-xl text-[11px] font-bold flex items-start justify-between gap-2"><span>ℹ️ ${escHtml(state.egoRouteSelectedNote)}</span><button type="button" data-clear-note="1" class="font-black shrink-0 px-1">✕</button></div>` : ''}
        ${gridHtml}
        ${entries.some(e => e.note) ? `<div class="text-[10px] text-muted text-center">● Sarı noktalı saatlere dokunarak resmi EGO sefer notunu okuyabilirsiniz.</div>` : ''}
      </div>`;
  } else if (state.egoRouteSub === 'map') {
    if (!cached || !cached.stops || !cached.stops.length) {
      body.innerHTML = `<div class="text-center py-5 space-y-2.5"><div class="text-xs text-muted">Hat <strong>${escHtml(state.egoRouteNo)}</strong> güzergâh haritasını çizmek için yukarıdan <strong>Göster</strong> butonuna dokunun.</div></div>`;
      return;
    }
    const rStops = getResolvedRouteStops(state.egoRouteNo);
    const meta = cached.meta || {};
    const firstSt = cached.stops[0], lastSt = cached.stops[cached.stops.length - 1];
    body.innerHTML = `
      <div class="space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="text-xs font-extrabold text-main leading-snug">${escHtml(state.egoRouteNo)} ${meta.hatAdi ? '— ' + escHtml(meta.hatAdi) : 'Hat Güzergâhı'}</div>
            <div class="text-[10.5px] text-muted mt-0.5">${rStops.length}/${cached.stops.length} durak haritada • ${escHtml(firstSt.name)} → ${escHtml(lastSt.name)}</div>
          </div>
          <button type="button" data-pin-route-main="${escHtml(state.egoRouteNo)}" class="px-2.5 py-1.5 rounded-xl badge-accent-soft text-[10.5px] font-extrabold shrink-0">Ana Haritada Aç</button>
        </div>
        <div id="egoRouteLeafletMap" class="w-full rounded-2xl overflow-hidden border" style="height: 360px; border-color:var(--border-strong);"></div>
        <div class="flex items-center justify-between text-[10px] text-muted px-0.5">
          <span>▶ Yeşil: Kalkış • ● Beyaz/Kırmızı: Duraklar • 🏁 Varış</span>
          <span>Durağa dokunup seçebilirsiniz</span>
        </div>
      </div>`;
    setTimeout(() => renderEgoRouteSubMap(state.egoRouteNo, stop ? stop.code : ''), 20);
  } else if (state.egoRouteSub === 'stops') {
    if (cached && cached.stops && cached.stops.length) {
      const liveByStop = new Map();
      if (Array.isArray(state.egoRouteLiveBuses) && state.egoRouteLiveBuses.length) {
        state.egoRouteLiveBuses.forEach(lb => {
          const bla = Number(lb.lat), blo = Number(lb.lng);
          if (!bla || !blo || Math.abs(bla) < 1) return;
          let best = null, bestKm = 1.2;
          cached.stops.forEach(st => {
            const sla = Number(st.lat), slo = Number(st.lng);
            if (!sla || !slo || Math.abs(sla) < 1) return;
            const d = haversineKm(bla, blo, sla, slo);
            if (d < bestKm) { bestKm = d; best = st; }
          });
          if (best) {
            const arr = liveByStop.get(best.code) || [];
            arr.push(lb.plate || lb.fleetNo || 'Canlı');
            liveByStop.set(best.code, arr);
          }
        });
      }
      const fq = state.egoRouteStopFilter.trim().toLocaleLowerCase('tr-TR');
      const shown = fq ? cached.stops.filter(st => st.name.toLocaleLowerCase('tr-TR').includes(fq) || st.code.includes(fq)) : cached.stops;
      body.innerHTML = `
        <div class="flex items-center justify-between gap-2 mb-2">
          <div class="text-xs font-extrabold text-main">${escHtml(state.egoRouteNo)} Durak Sırası (${cached.stops.length})</div>
          ${liveByStop.size ? `<span class="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold">🚌 ${liveByStop.size} canlı konum</span>` : ''}
        </div>
        <input id="egoRouteStopFilterInput" type="search" value="${escHtml(state.egoRouteStopFilter)}" placeholder="Durak adı veya no ara..." class="w-full px-3 py-2 rounded-xl surface-input text-xs font-semibold mb-2" />
        <div class="space-y-1.5 max-h-80 overflow-y-auto pr-0.5">
          ${shown.length ? shown.map(st => {
            const busesHere = liveByStop.get(st.code) || [];
            const liveBadge = busesHere.length
              ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/18 text-emerald-700 dark:text-emerald-300 text-[9.5px] font-extrabold shrink-0">🚌 ${escHtml(busesHere[0])}${busesHere.length > 1 ? ' +' + (busesHere.length - 1) : ''}</span>`
              : '';
            return `
            <div class="p-2 rounded-xl surface-sub flex items-center justify-between gap-1.5 text-xs${busesHere.length ? ' border-l-[3px] border-l-emerald-500' : ''}">
              <button type="button" data-jump-stop="${escHtml(st.code)}" data-jump-name="${escHtml(st.name)}" data-jump-addr="${escHtml(st.address || '')}" class="min-w-0 flex-1 text-left flex items-center justify-between gap-1.5">
                <span class="truncate text-main font-semibold">${escHtml(st.seq)}. ${escHtml(st.name)}</span>
                <span class="flex items-center gap-1 shrink-0">${liveBadge}<span class="font-bold text-muted tabular-nums">${escHtml(st.code)}</span></span>
              </button>
              <button type="button" data-gps-alight-code="${escHtml(st.code)}" data-gps-alight-name="${escHtml(st.name)}" title="Bu durağa yaklaşınca alarm çal (GPS)" class="w-7 h-7 rounded-lg badge-accent-soft text-[11px] font-black shrink-0 flex items-center justify-center">🔔</button>
            </div>`;
          }).join('') : '<div class="text-xs text-muted text-center py-3">Eşleşen durak bulunamadı.</div>'}
        </div>`;
    } else {
      body.innerHTML = `<div class="text-xs text-muted text-center py-4">Hat <strong>${escHtml(state.egoRouteNo)}</strong> durak sırası için <strong>Göster</strong> butonuna dokunun.</div>`;
    }
  } else {
    body.innerHTML = state.egoRouteLiveBuses.length
      ? `<div class="text-xs font-extrabold text-main mb-2">${escHtml(state.egoRouteNo)} Canlı Araçlar (${state.egoRouteLiveBuses.length})</div>
         <div class="space-y-2">${state.egoRouteLiveBuses.map(lb => {
           const meta = parseBusFleetMeta(lb.fleetNo, lb.plate, lb.busTypeKey);
           const bt = BUS_TYPES[meta.busTypeKey] || BUS_TYPES.solo;
           return `<div class="p-2.5 rounded-2xl surface-sub flex items-center justify-between gap-2 text-xs">
             <div class="min-w-0"><div class="font-extrabold text-main truncate">${escHtml(lb.plate || lb.fleetNo)}</div><div class="text-[10px] text-muted truncate">${escHtml(bt.shortLabel)}${meta.ageLabel ? ' • ' + escHtml(meta.ageLabel) : ''}</div></div>
             <span class="font-black tabular-nums shrink-0" style="color:var(--accent-text)">${escHtml(lb.sureText)}</span>
           </div>`;
         }).join('')}</div>`
      : `<div class="text-xs text-muted text-center py-4">Hat ${escHtml(state.egoRouteNo)} için şu an yaklaşan canlı araç görünmüyor.</div>`;
  }
}

// =========================================================================
// 6B. NASIL GİDERİM — MULTI-MODAL ROUTER & STREET-SIDE CROSSING GUIDANCE
// =========================================================================
const ANKARA_PLACES = [
  { label: 'Kızılay Meydanı (15 Temmuz Milli İrade)', sub: 'Çankaya Merkez • M1/M4/A1', lat: 39.92077, lng: 32.85411 },
  { label: 'Anıtkabir (Tandoğan Girişi)', sub: 'Anadolu / Anıtkabir • Çankaya', lat: 39.92553, lng: 32.83694 },
  { label: 'Tunalı Hilmi Cd. / Kuğulu Park', sub: 'Kavaklıdere • Çankaya', lat: 39.90195, lng: 32.85975 },
  { label: 'AŞTİ (Ankara Şehirlerarası Otogar)', sub: 'Söğütözü • Ankaray A1', lat: 39.91835, lng: 32.81410 },
  { label: 'Ankara YHT Garı', sub: 'Celal Bayar Blv. • Başkentray & M4', lat: 39.93585, lng: 32.84330 },
  { label: 'ODTÜ Kampüs (A1 Kapısı)', sub: 'Üniversiteler Mh. • M2 Metro', lat: 39.90878, lng: 32.78364 },
  { label: 'Bilkent Şehir Hastanesi', sub: 'Üniversiteler Mh. • Çankaya', lat: 39.90165, lng: 32.75580 },
  { label: 'Ulus Atatürk Heykeli', sub: 'Altındağ Tarihi Merkez • M1 Metro', lat: 39.94155, lng: 32.85441 },
  { label: 'Hacettepe / Sıhhiye Hastanesi', sub: 'Sıhhiye • M1 & Başkentray', lat: 39.92920, lng: 32.85680 },
  { label: 'Bahçelievler 7. Cadde', sub: 'Bahçelievler • Ankaray A1', lat: 39.92840, lng: 32.82260 },
  { label: 'Atakule / Botanik Parkı', sub: 'Çankaya Cd.', lat: 39.88635, lng: 32.85595 },
  { label: 'ANKAmall AVM / Akköprü', sub: 'Konya Yolu • M1 Metro', lat: 39.95150, lng: 32.83250 },
  { label: 'Armada AVM / Söğütözü', sub: 'Eskişehir Yolu • M2 Metro', lat: 39.91255, lng: 32.80950 },
  { label: 'Kentpark & Cepa AVM', sub: 'Mustafa Kemal Mh. • Eskişehir Yolu', lat: 39.90965, lng: 32.77790 },
  { label: 'Panora AVM / Oran', sub: 'Turan Güneş Blv. • Çankaya', lat: 39.84910, lng: 32.83280 },
  { label: 'Keçiören Şelale / Belediye', sub: 'Keçiören • M4 Metro', lat: 39.97810, lng: 32.86820 },
  { label: 'Batıkent Meydan (Gimsa)', sub: 'Yenimahalle • M1/M3 Metro', lat: 39.96820, lng: 32.72680 },
  { label: 'Koru / Arcadium AVM (Çayyolu)', sub: 'Çayyolu • M2 Son Durak', lat: 39.88730, lng: 32.68835 },
  { label: 'Eryaman Göksu Parkı', sub: 'Eryaman • Etimesgut', lat: 39.98250, lng: 32.63450 },
  { label: 'Dikimevi / Cebeci Kampüsü', sub: 'Cebeci • Ankaray A1', lat: 39.93261, lng: 32.87804 }
];

function getCompassTr(dxEast, dyNorth) {
  const deg = (Math.atan2(dxEast, dyNorth) * 180 / Math.PI + 360) % 360;
  const dirs = ['Kuzey', 'Kuzeydoğu', 'Doğu', 'Güneydoğu', 'Güney', 'Güneybatı', 'Batı', 'Kuzeybatı'];
  return dirs[Math.round(deg / 45) % 8];
}

function metersBetween(lat1, lng1, lat2, lng2) {
  const cosLat = Math.cos(((lat1 + lat2) * 0.5) * Math.PI / 180);
  const dy = (lat2 - lat1) * 111132;
  const dx = (lng2 - lng1) * 111320 * cosLat;
  return { dx, dy, distM: Math.hypot(dx, dy) };
}

function getAllRailStationsFlat() {
  const out = [];
  ['M1', 'M4', 'A1', 'B1'].forEach(lk => {
    const sp = getRailSystemSpec(lk);
    sp.canonical.forEach(s => {
      out.push({ lineKey: lk, lineName: sp.name, code: s.c, name: s.n, lat: s.la, lng: s.lo, tr: s.tr || [] });
    });
  });
  return out;
}

// True Road-Tangent & Boulevard-Centerline Sidewalk Crossing Geometry!
function computeCrossingGuidance(origin, boardStop, prevVehicleStop, nextVehicleStop, nearbyPool, sameRouteCodes = null) {
  const vOrigToBoard = metersBetween(origin.lat, origin.lng, boardStop.lat, boardStop.lng);
  const distM = Math.round(vOrigToBoard.distM);
  const walkMin = Math.max(1, Math.round(distM / 76));
  const compass = getCompassTr(vOrigToBoard.dx, vOrigToBoard.dy);

  // Vector from boardStop TO user: U = (ux, uy)
  const ux = -vOrigToBoard.dx, uy = -vOrigToBoard.dy;

  // Compute incoming tangent (prev -> board) and outgoing tangent (board -> next)
  let tIn = null, tOut = null;
  if (prevVehicleStop && Number.isFinite(prevVehicleStop.lat) && Number.isFinite(prevVehicleStop.lng)) {
    const rvIn = metersBetween(prevVehicleStop.lat, prevVehicleStop.lng, boardStop.lat, boardStop.lng);
    if (rvIn.distM > 18) tIn = { x: rvIn.dx / rvIn.distM, y: rvIn.dy / rvIn.distM };
  }
  if (nextVehicleStop && Number.isFinite(nextVehicleStop.lat) && Number.isFinite(nextVehicleStop.lng)) {
    const rvOut = metersBetween(boardStop.lat, boardStop.lng, nextVehicleStop.lat, nextVehicleStop.lng);
    if (rvOut.distM > 18) tOut = { x: rvOut.dx / rvOut.distM, y: rvOut.dy / rvOut.distM };
  }

  // Pick the exact street segment between the user and boardStop so downstream boulevard curves NEVER distort sidewalk side!
  let segT = tOut || tIn;
  if (tIn && tOut) {
    // If user is upstream of boardStop (dot(U, -tIn) > 0), use incoming street tangent tIn!
    const upstreamProj = ux * (-tIn.x) + uy * (-tIn.y);
    segT = upstreamProj > 8 ? tIn : tOut;
  }

  // Average tangent at boardStop for identifying a genuine opposite-side stop directly across the roadway
  let stopT = segT;
  if (tIn && tOut) {
    const sx = tIn.x + tOut.x, sy = tIn.y + tOut.y, sm = Math.hypot(sx, sy);
    if (sm > 0.2) stopT = { x: sx / sm, y: sy / sm };
  }

  // Identify TRUE opposite-side stop across the roadway (NEVER adjacent bays on the same sidewalk like 12206 & 12210!)
  // In right-hand traffic (Turkey), opposite-direction traffic & opposite sidewalk lie to the LEFT of travel:
  // leftNormal = (-stopT.y, stopT.x)
  let oppStop = null, bestPairDist = Infinity;
  if (stopT && nearbyPool && nearbyPool.length) {
    for (const cand of nearbyPool) {
      if (cand.code === boardStop.code) continue;
      if (sameRouteCodes && sameRouteCodes.has(cand.code)) continue; // Same route direction = NOT opposite stop!
      const d = metersBetween(boardStop.lat, boardStop.lng, cand.lat, cand.lng);
      if (d.distM < 14 || d.distM > 95) continue;
      const alongM = d.dx * stopT.x + d.dy * stopT.y;
      const acrossLeftM = -stopT.y * d.dx + stopT.x * d.dy;
      // Must sit genuinely across the roadway to the LEFT (+14m..+68m) and >=30 deg across the street, not down the same sidewalk!
      if (acrossLeftM >= 14 && acrossLeftM <= 68 && Math.abs(alongM) <= 60 && acrossLeftM >= 0.52 * d.distM) {
        if (d.distM < bestPairDist) {
          bestPairDist = d.distM;
          oppStop = { ...cand, pairDistM: Math.round(d.distM) };
        }
      }
    }
  }

  if (distM <= 24) {
    return {
      status: 'here',
      shortTip: `🎯 Duraktasınız (${distM} m)`,
      badge: '🎯 TAM DURAK NOKTASINDASINIZ',
      badgeCls: 'bg-emerald-500/16 text-emerald-800 dark:text-emerald-300 border border-emerald-500/35',
      text: `Doğrudan ${boardStop.code} — ${boardStop.name} durağının yanındasınız (${distM} m). Yolun karşısına geçmeden bu durakta bekleyin.`,
      distM, walkMin, compass, oppStop: null
    };
  }

  if (segT) {
    const userAlongM = ux * segT.x + uy * segT.y;
    const userLeftM = -segT.y * ux + segT.x * uy; // >0 means across roadway to the left of right-hand boarding sidewalk

    // Check boulevard centerline if true opposite-side stop was verified
    let pastCenterlineM = null;
    if (oppStop) {
      const midLat = (boardStop.lat + oppStop.lat) * 0.5, midLng = (boardStop.lng + oppStop.lng) * 0.5;
      const bToOpp = metersBetween(boardStop.lat, boardStop.lng, oppStop.lat, oppStop.lng);
      const mToOrig = metersBetween(midLat, midLng, origin.lat, origin.lng);
      if (bToOpp.distM > 1) {
        pastCenterlineM = (mToOrig.dx * bToOpp.dx + mToOrig.dy * bToOpp.dy) / bToOpp.distM;
      }
    }

    // User is along the street corridor (within ~150m along the avenue)
    if (Math.abs(userAlongM) <= 155 && distM <= 185) {
      const mustCrossWithOpp = oppStop && pastCenterlineM !== null && pastCenterlineM > 6 && userLeftM > 13;
      const mustCrossNoOpp = !oppStop && userLeftM > 23 && Math.abs(userAlongM) <= 90;

      if (mustCrossWithOpp || mustCrossNoOpp) {
        return {
          status: 'cross',
          shortTip: `⚠️ Yolun karşısına geçin • ${distM} m ${compass}`,
          badge: '⚠️ YOLUN KARŞISINA GEÇİN',
          badgeCls: 'bg-amber-500/18 text-amber-800 dark:text-amber-300 border border-amber-500/40',
          text: oppStop
            ? `Bulunduğunuz kaldırımdaki ${oppStop.code} durağı ters yöne gider. Yaya geçidinden yolun karşısına geçerek ${distM} m (${compass}) uzaklıktaki ${boardStop.code} — ${boardStop.name} durağına gidin.`
            : `Araç ${nextVehicleStop ? nextVehicleStop.name + ' yönüne' : 'bu yöne'} ilerlediği için biniş durağı caddenin karşı kaldırımındadır. Yolun karşısına geçip ${compass} yönünde ${distM} m yürüyün.`,
          distM, walkMin, compass, oppStop
        };
      }

      if (userLeftM <= 13 && (pastCenterlineM === null || pastCenterlineM <= 4)) {
        return {
          status: 'same',
          shortTip: `✅ Karşıya geçmeyin (kendi kaldırımınız) • ${distM} m`,
          badge: '✅ KENDİ KALDIRIMINIZDA (KARŞIYA GEÇMEYİN)',
          badgeCls: 'bg-emerald-500/16 text-emerald-800 dark:text-emerald-300 border border-emerald-500/35',
          text: `Yolun karşısına geçmenize gerek yok! Bulunduğunuz kaldırım boyunca ${compass} yönünde ${distM} m (~${walkMin} dk) düz yürüyerek ${boardStop.code} — ${boardStop.name} durağına ilerleyin.${oppStop ? ' (Caddenin karşısındaki ' + oppStop.code + ' durağı ters yöndür.)' : ''}`,
          distM, walkMin, compass, oppStop
        };
      }
    }
  }

  // User is >180m away or approaching from a side street/square: give clear compass walk + arrival-side guidance!
  return {
    status: 'walk',
    shortTip: `🚶 ${distM} m ${compass} yönünde (~${walkMin} dk)`,
    badge: `🚶 ${distM} M ${compass.toUpperCase()} YÖNÜNDE (~${walkMin} DK)`,
    badgeCls: 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border border-sky-500/30',
    text: `${compass} yönünde ${distM} m (~${walkMin} dk) yürüyerek ${boardStop.code} — ${boardStop.name} durağına ulaşın.${nextVehicleStop ? ' Durağa vardığınızda araç ' + nextVehicleStop.name + ' yönüne gider (gidiş yönüne göre sağ kaldırımda bekleyin).' : ''}`,
    distM, walkMin, compass, oppStop
  };
}

function ensureDefaultGoOrigin() {
  if (state.goFrom) return;
  const cur = getCurrentEgoStop();
  if (cur && (cur.hasExactCoords || cur.code === '11618')) {
    state.goFrom = { label: `${cur.code} ${cur.name}`, lat: cur.lat, lng: cur.lng, isGps: false };
  } else {
    state.goFrom = { label: 'Kızılay Güvenpark (12206)', lat: 39.91977, lng: 32.85389, isGps: false };
  }
  const fin = document.getElementById('goFromInput');
  if (fin && !fin.value) fin.value = state.goFrom.label;
}

async function searchAnkaraPlaces(query) {
  const q = String(query || '').trim();
  if (!q) return ANKARA_PLACES.slice(0, 6);
  const ql = q.toLocaleLowerCase('tr-TR');
  const results = [];

  // 1. Exact 5-digit stop code
  const digits = q.replace(/\D/g, '');
  if (digits.length >= 4 && digits.length <= 5 && EGO_STOP_GEO.has(digits)) {
    const g = EGO_STOP_GEO.get(digits);
    const saved = EGO_STOPS.find(s => s.code === digits) || ANKARA_LANDMARKS.find(l => l.code === digits);
    results.push({ label: `${digits} — ${saved ? saved.name : 'EGO Durağı'}`, sub: saved?.address || 'Resmî EGO Durağı', lat: g[0], lng: g[1] });
  }

  // 2. Curated Ankara landmarks & places
  ANKARA_PLACES.forEach(p => {
    if (p.label.toLocaleLowerCase('tr-TR').includes(ql) || p.sub.toLocaleLowerCase('tr-TR').includes(ql)) {
      results.push(p);
    }
  });

  // 3. All 81 Rail Stations (Metro M1-M3, M4, Ankaray A1, Başkentray B1)
  const seenRail = new Set();
  getAllRailStationsFlat().forEach(rs => {
    const key = `${rs.lineKey}:${rs.name}`;
    if (seenRail.has(key)) return;
    if (rs.name.toLocaleLowerCase('tr-TR').includes(ql)) {
      seenRail.add(key);
      results.push({ label: `${rs.name} İstasyonu`, sub: `${rs.lineName} (${rs.lineKey})`, lat: rs.lat, lng: rs.lng });
    }
  });

  // 4. Saved EGO stops
  EGO_STOPS.forEach(s => {
    if (s.name.toLocaleLowerCase('tr-TR').includes(ql) || s.code.includes(ql)) {
      results.push({ label: `${s.code} — ${s.name}`, sub: s.address || 'Kayıtlı Durak', lat: s.lat, lng: s.lng });
    }
  });

  // 5. Live Esri ArcGIS Ankara Geocoder for any street, venue, neighborhood, hospital, school!
  if (q.length >= 3 && results.length < 7) {
    try {
      const u = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&SingleLine=${encodeURIComponent(q + ' Ankara')}&location=32.8541,39.9208&searchExtent=32.40,39.70,33.15,40.20&maxLocations=5&outFields=PlaceName,Place_addr`;
      const r = await fetch(u);
      if (r.ok) {
        const d = await r.json();
        (d.candidates || []).forEach(c => {
          if (c.location && Number.isFinite(c.location.y) && Number.isFinite(c.location.x)) {
            const nm = c.attributes?.PlaceName || c.address?.split(',')[0] || q;
            const addr = c.attributes?.Place_addr || c.address || 'Ankara';
            if (!results.some(x => metersBetween(x.lat, x.lng, c.location.y, c.location.x).distM < 80)) {
              results.push({ label: nm, sub: addr, lat: Number(c.location.y), lng: Number(c.location.x) });
            }
          }
        });
      }
    } catch {}
  }
  return results.slice(0, 8);
}

const _stopLinesMemCache = new Map();
async function fetchStopLinesQuick(code) {
  if (_stopLinesMemCache.has(code)) return _stopLinesMemCache.get(code);
  if (!state.proxyUrl) return [];
  try {
    const r = await fetch(`${state.proxyUrl}/api/stop?code=${encodeURIComponent(code)}`);
    if (!r.ok) return [];
    const d = await r.json();
    const buses = (d && d.ok && Array.isArray(d.buses)) ? d.buses : [];
    const res = { stopName: d.stopName || '', buses };
    _stopLinesMemCache.set(code, res);
    return res;
  } catch {
    return { stopName: '', buses: [] };
  }
}

async function ensureScheduleCached(hat) {
  if (state.egoRouteCache[hat]) return state.egoRouteCache[hat];
  if (!state.proxyUrl) return null;
  try {
    const r = await fetch(`${state.proxyUrl}/api/schedule?hat=${encodeURIComponent(hat)}`);
    if (!r.ok) return null;
    const d = await r.json();
    if (d && d.ok) {
      if (d.meta) { for (const k of Object.keys(d.meta)) d.meta[k] = decodeEntitiesClient(d.meta[k] || ''); }
      if (Array.isArray(d.stops)) { d.stops.forEach(st => { st.name = decodeEntitiesClient(st.name || ''); st.address = decodeEntitiesClient(st.address || ''); }); }
      state.egoRouteCache[hat] = d;
      return d;
    }
  } catch {}
  return null;
}

// Pick diverse nearby stops covering BOTH sides of nearby streets!
function pickDiverseStops(nearbyList, maxCount = 6) {
  const picked = [];
  for (const s of nearbyList) {
    if (picked.length >= maxCount) break;
    // Avoid picking 4 stops clumped within 18m on the exact same pole, while ALWAYS keeping stops >= 20m apart (e.g. opposite side of boulevard!)
    if (!picked.some(p => metersBetween(p.lat, p.lng, s.lat, s.lng).distM < 18)) {
      picked.push(s);
    }
  }
  return picked;
}

function computeAnkaraFare(plan) {
  const isTransfer = ['rail_transfer', 'bus_rail', 'bus_bus'].includes(plan?.kind);
  return isTransfer
    ? '75 dk Aktarma: Tam 38,5 ₺ • Öğr. 19,5 ₺'
    : 'Tam 26 ₺ • Öğrenci 13 ₺';
}

function getLastDepartureBanner(lastMin, nowMin, firstStr) {
  if (lastMin === null || lastMin === undefined || Number.isNaN(lastMin)) return '';
  const diff = lastMin - nowMin;
  if (diff >= 0 && diff <= 90) {
    return `🌙 Son sefere ${Math.max(1, Math.ceil(diff))} dk kaldı (Son: ${formatMinHHMM(lastMin)})`;
  }
  if (diff < 0 && nowMin >= 18 * 60) {
    return `🌙 Bugünkü son sefer geçti • İlk sefer ${firstStr || '06:00'}`;
  }
  return '';
}

async function planAnkaraJourney() {
  ensureDefaultGoOrigin();
  if (!state.goFrom || !state.goTo) {
    showToast('Lütfen nereye gideceğinizi seçin.');
    return;
  }
  const orig = state.goFrom, dest = state.goTo;
  const directAir = metersBetween(orig.lat, orig.lng, dest.lat, dest.lng).distM;
  if (directAir < 75) {
    showToast('Başlangıç ve varış noktası birbirine çok yakın.');
    return;
  }

  state.goLoading = true;
  state.goPlans = [];
  state.goSelectedIdx = 0;
  renderEgoGoTab();

  const t = getAnkaraTimeParts(), nowMin = t.h * 60 + t.m + t.s / 60;
  const dayKey = t.wd === 'Sat' ? 'sat' : (t.wd === 'Sun' ? 'sun' : 'wd');
  const originNearbyAll = findNearbyEgoStopsLocal(orig.lat, orig.lng, 750, 24);
  const destNearbyAll = findNearbyEgoStopsLocal(dest.lat, dest.lng, 850, 24);
  state.goNearbyStops = originNearbyAll.slice(0, 8);

  const plans = [];

  // A. CHECK RAIL NETWORK (Direct Metro / Ankaray / Başkentray & 1-Transfer Rail)
  const allRail = getAllRailStationsFlat();
  const origRail = allRail.map(r => ({ ...r, dOrig: metersBetween(orig.lat, orig.lng, r.lat, r.lng).distM })).filter(r => r.dOrig <= 1100).sort((a, b) => a.dOrig - b.dOrig);
  const destRail = allRail.map(r => ({ ...r, dDest: metersBetween(dest.lat, dest.lng, r.lat, r.lng).distM })).filter(r => r.dDest <= 1100).sort((a, b) => a.dDest - b.dDest);

  // A1. Direct Rail
  for (const lk of ['M1', 'M4', 'A1', 'B1']) {
    const oSt = origRail.find(r => r.lineKey === lk);
    const dSt = destRail.find(r => r.lineKey === lk);
    if (oSt && dSt && oSt.code !== dSt.code) {
      const sp = getRailSystemSpec(lk);
      let dirIdx = 0;
      for (let d = 0; d < sp.dirs.length; d++) {
        const i1 = sp.dirs[d].st.findIndex(x => x.c === oSt.code);
        const i2 = sp.dirs[d].st.findIndex(x => x.c === dSt.code);
        if (i1 >= 0 && i2 > i1) { dirIdx = d; break; }
      }
      const dirObj = sp.dirs[dirIdx];
      const i1 = dirObj.st.findIndex(x => x.c === oSt.code), i2 = dirObj.st.findIndex(x => x.c === dSt.code);
      if (i1 >= 0 && i2 > i1) {
        const rideMin = Math.max(2, dirObj.st[i2].o - dirObj.st[i1].o);
        const nextTr = getNextRailForStation(lk, oSt.code, dirIdx, nowMin, dayKey)[0];
        const waitMin = nextTr && !nextTr.isTomorrow ? Math.round(nextTr.diffSec / 60) : 5;
        const walk1Min = Math.max(1, Math.round(oSt.dOrig / 76));
        const walk2Min = Math.max(1, Math.round(dSt.dDest / 76));
        const boardObj = { code: oSt.code, name: `${oSt.name} (${sp.name})`, lat: oSt.lat, lng: oSt.lng };
        const prevStObj = i1 > 0 ? { name: dirObj.st[i1 - 1].n, lat: dirObj.st[i1 - 1].la, lng: dirObj.st[i1 - 1].lo } : null;
        const nextStObj = dirObj.st[i1 + 1] ? { name: dirObj.st[i1 + 1].n, lat: dirObj.st[i1 + 1].la, lng: dirObj.st[i1 + 1].lo } : null;
        const crossing = computeCrossingGuidance(orig, boardObj, prevStObj, nextStObj, []);
        const segStations = dirObj.st.slice(i1, i2 + 1);
        const poly = segStations.map(x => [x.la, x.lo]);
        plans.push({
          kind: 'rail',
          badge: `${sp.name} (${lk})`,
          accent: RAIL_THEMES[lk].lineCol,
          title: `${sp.name} • ${dirObj.to} Yönü`,
          fullRouteLabel: `${dirObj.from} → ${dirObj.to}`,
          routeStopsNames: segStations.map(x => x.n),
          liveSecBase: nextTr && !nextTr.isTomorrow ? nextTr.diffSec : null,
          liveFetchedMs: Date.now(),
          totalMin: walk1Min + Math.min(waitMin, 12) + rideMin + walk2Min,
          rideMin,
          stopsCount: i2 - i1,
          etaBanner: nextTr ? (nextTr.isTomorrow ? `İlk tren ${nextTr.arrStr}` : `Sıradaki tren: ${formatCountdownCompact(nextTr.diffSec)} (${nextTr.arrStr})`) : 'Resmî tarife',
          boardStop: boardObj,
          alightStop: { code: dSt.code, name: `${dSt.name} İstasyonu`, lat: dSt.lat, lng: dSt.lng },
          walkDestM: Math.round(dSt.dDest),
          crossing,
          poly,
          railJump: { lineKey: lk, stCode: oSt.code, dirIdx }
        });
      }
    }
  }

  // A2. 1-Transfer Rail (via Kızılay, AKM, Gar, Kurtuluş, Sıhhiye)
  if (!plans.length && origRail.length && destRail.length) {
    const HUBS = [
      { name: 'Kızılay', map: { M1: 'M1', M4: 'M412', A1: 'M1' } },
      { name: 'AKM', map: { M1: 'M4', M4: 'M49' } },
      { name: 'Ankara Gar', map: { B1: '13', M4: 'M410' } },
      { name: 'Kurtuluş', map: { B1: '15', A1: 'A5' } },
      { name: 'Sıhhiye / Yenişehir', map: { M1: 'M2', B1: '14' } }
    ];
    const oR = origRail[0], dR = destRail[0];
    if (oR.lineKey !== dR.lineKey) {
      const hub = HUBS.find(h => h.map[oR.lineKey] && h.map[dR.lineKey]);
      if (hub) {
        const sp1 = getRailSystemSpec(oR.lineKey), sp2 = getRailSystemSpec(dR.lineKey);
        const hCode1 = hub.map[oR.lineKey], hCode2 = hub.map[dR.lineKey];
        const c1a = sp1.canonical.findIndex(x => x.c === oR.code), c1b = sp1.canonical.findIndex(x => x.c === hCode1);
        const c2a = sp2.canonical.findIndex(x => x.c === hCode2), c2b = sp2.canonical.findIndex(x => x.c === dR.code);
        if (c1a >= 0 && c1b >= 0 && c1a !== c1b && c2a >= 0 && c2b >= 0 && c2a !== c2b) {
          const s1List = c1b > c1a ? sp1.canonical.slice(c1a, c1b + 1) : sp1.canonical.slice(c1b, c1a + 1).reverse();
          const s2List = c2b > c2a ? sp2.canonical.slice(c2a, c2b + 1) : sp2.canonical.slice(c2b, c2a + 1).reverse();
          const rideMin = (s1List.length + s2List.length) * 2 + 4;
          const boardObj = { code: oR.code, name: `${oR.name} (${sp1.name})`, lat: oR.lat, lng: oR.lng };
          const crossing = computeCrossingGuidance(orig, boardObj, null, s1List[1] ? { name: s1List[1].n, lat: s1List[1].la, lng: s1List[1].lo } : null, []);
          plans.push({
            kind: 'rail_transfer',
            badge: `${oR.lineKey} ⇄ ${dR.lineKey}`,
            accent: RAIL_THEMES[oR.lineKey].lineCol,
            title: `${sp1.name} → ${hub.name} Aktarma → ${sp2.name}`,
            fullRouteLabel: `${oR.name} → ${hub.name} (Aktarma) → ${dR.name}`,
            routeStopsNames: [...s1List.map(x => x.n), ...s2List.slice(1).map(x => x.n)],
            liveSecBase: null,
            liveFetchedMs: Date.now(),
            totalMin: Math.round(oR.dOrig / 76) + rideMin + Math.round(dR.dDest / 76),
            rideMin,
            stopsCount: (s1List.length - 1) + (s2List.length - 1),
            etaBanner: `${hub.name} istasyonunda ${sp2.name} hattına aktarma`,
            boardStop: boardObj,
            alightStop: { code: dR.code, name: `${dR.name} (${sp2.name})`, lat: dR.lat, lng: dR.lng },
            walkDestM: Math.round(dR.dDest),
            crossing,
            poly: [...s1List.map(x => [x.la, x.lo]), ...s2List.map(x => [x.la, x.lo])],
            railJump: { lineKey: oR.lineKey, stCode: oR.code, dirIdx: c1b > c1a ? 1 : 0 }
          });
        }
      }
    }
  }

  // B. CHECK LIVE DIRECT EGO BUS LINES (covering stops on BOTH sides of the street!)
  if (state.proxyUrl && originNearbyAll.length && destNearbyAll.length) {
    const origCands = pickDiverseStops(originNearbyAll, 6);
    const destCands = pickDiverseStops(destNearbyAll, 6);
    const uniqueCodes = [...new Set([...origCands.map(s => s.code), ...destCands.map(s => s.code)])];
    await Promise.all(uniqueCodes.map(c => fetchStopLinesQuick(c)));

    // Enrich stop names from live responses
    originNearbyAll.forEach(s => {
      const mem = _stopLinesMemCache.get(s.code);
      if (mem && mem.stopName && s.name.startsWith('DURAK ')) s.name = mem.stopName.toLocaleUpperCase('tr-TR');
    });
    destNearbyAll.forEach(s => {
      const mem = _stopLinesMemCache.get(s.code);
      if (mem && mem.stopName && s.name.startsWith('DURAK ')) s.name = mem.stopName.toLocaleUpperCase('tr-TR');
    });

    // Map routeNo -> best origin stop & best dest stop
    const destByLine = new Map();
    for (const ds of destCands) {
      const info = _stopLinesMemCache.get(ds.code);
      if (!info || !info.buses) continue;
      for (const b of info.buses) {
        if (!b.routeNo) continue;
        if (!destByLine.has(b.routeNo)) destByLine.set(b.routeNo, ds);
      }
    }

    const candidateMatches = [];
    const seenLine = new Set();
    for (const os of origCands) {
      const info = _stopLinesMemCache.get(os.code);
      if (!info || !info.buses) continue;
      for (const b of info.buses) {
        if (!b.routeNo || seenLine.has(`${b.routeNo}:${os.code}`)) continue;
        if (destByLine.has(b.routeNo)) {
          seenLine.add(`${b.routeNo}:${os.code}`);
          candidateMatches.push({ line: b.routeNo, busSample: b, origStop: os, destStop: destByLine.get(b.routeNo) });
        }
      }
    }

    // Verify direction order (`seq_origin < seq_dest`) via `/api/schedule` on top candidate lines!
    const uniqueLinesToVerify = [...new Set(candidateMatches.map(m => m.line))].slice(0, 5);
    await Promise.all(uniqueLinesToVerify.map(l => ensureScheduleCached(l)));

    const addedLines = new Set();
    for (const m of candidateMatches) {
      if (addedLines.has(m.line)) continue;
      const sched = state.egoRouteCache[m.line];
      let rStops = getResolvedRouteStops(m.line);
      let iOrig = -1, iDest = -1;
      if (rStops.length >= 2) {
        // Match exact stop code or nearest route stop within 140m on the SAME side
        iOrig = rStops.findIndex(x => x.code === m.origStop.code);
        iDest = rStops.findIndex(x => x.code === m.destStop.code);
        if (iDest < 0) {
          let bestI = -1, bestD = 180;
          rStops.forEach((x, idx) => { const d = metersBetween(m.destStop.lat, m.destStop.lng, x.lat, x.lng).distM; if (d < bestD) { bestD = d; bestI = idx; } });
          iDest = bestI;
        }
        let best = null; const oIdx = [], dIdx = [];
        rStops.forEach((x, i) => {
          const dO = metersBetween(orig.lat, orig.lng, x.lat, x.lng).distM; if (dO <= 850) oIdx.push([i, dO]);
          const dD = metersBetween(dest.lat, dest.lng, x.lat, x.lng).distM; if (dD <= 900) dIdx.push([i, dD]);
        });
        for (const [io, dO] of oIdx) for (const [id, dD] of dIdx) {
          if (id <= io) continue;
          const c = dO / 76 + (id - io) * 1.55 + dD / 76;
          if (!best || c < best.c) best = { io, id, c };
        }
        if (best) { iOrig = best.io; iDest = best.id; }
        if (iOrig >= 0 && iDest > iOrig) {
          let km = 0; for (let k = iOrig; k < iDest; k++) km += metersBetween(rStops[k].lat, rStops[k].lng, rStops[k + 1].lat, rStops[k + 1].lng).distM / 1000;
          if (km > Math.max(4.5, directAir / 1000 * 3.2)) continue;
        }
        if (iOrig >= 0 && iDest >= 0 && iOrig >= iDest) {
          // Wrong direction on this side of the street! Skip so the opposite-side stop wins!
          continue;
        }
      }

      addedLines.add(m.line);
      const validSegment = (iOrig >= 0 && iDest > iOrig) ? rStops.slice(iOrig, iDest + 1) : null;
      const boardStop = validSegment ? { ...m.origStop, code: validSegment[0].code, lat: validSegment[0].lat, lng: validSegment[0].lng, name: validSegment[0].name || m.origStop.name, address: validSegment[0].address || m.origStop.address } : m.origStop;
      const alightStop = validSegment ? { ...m.destStop, code: validSegment[validSegment.length - 1].code, name: validSegment[validSegment.length - 1].name, lat: validSegment[validSegment.length - 1].lat, lng: validSegment[validSegment.length - 1].lng } : m.destStop;
      const prevRouteStop = (iOrig > 0 && rStops[iOrig - 1]) ? rStops[iOrig - 1] : null;
      const nextRouteStop = (validSegment && validSegment[1]) ? validSegment[1] : alightStop;
      const sameRouteSet = new Set(rStops.slice(Math.max(0, iOrig - 3), (iOrig >= 0 ? iOrig : 0) + 6).map(x => x.code));

      const crossing = computeCrossingGuidance(orig, boardStop, prevRouteStop, nextRouteStop, originNearbyAll, sameRouteSet);
      const stopsCount = validSegment ? (validSegment.length - 1) : Math.max(2, Math.round(directAir / 420));
      const rideMin = Math.max(3, Math.round(stopsCount * 1.65));
      const isLive = Boolean(m.busSample.isLive && m.busSample.secLeft !== null);
      const waitMin = isLive ? Math.round(m.busSample.secLeft / 60) : 8;
      const walkDestM = Math.round(metersBetween(alightStop.lat, alightStop.lng, dest.lat, dest.lng).distM);
      const etaBanner = isLive
        ? `🟢 Canlı GPS araç geliyor: ${formatCountdown(m.busSample.secLeft)}`
        : `Tarifeli: ${m.busSample.sureText || 'Sefer saatlerine bakın'}`;
      const fullHatName = sched?.meta?.hatAdi || (rStops.length >= 2 ? `${rStops[0].name} → ${rStops[rStops.length - 1].name}` : m.busSample.routeName || `Hat ${m.line}`);

      plans.push({
        kind: 'bus',
        line: m.line,
        badge: `EGO Hat ${m.line}`,
        accent: '#E11D48',
        title: `Hat ${m.line} — ${fullHatName.slice(0, 42)}`,
        fullRouteLabel: fullHatName,
        routeStopsNames: validSegment ? validSegment.map(x => x.name) : [boardStop.name, alightStop.name],
        liveSecBase: isLive ? Number(m.busSample.secLeft) : null,
        liveFetchedMs: Date.now(),
        fallbackEtaText: m.busSample.sureText || 'Tarifeli',
        totalMin: crossing.walkMin + Math.min(waitMin, 15) + rideMin + Math.max(1, Math.round(walkDestM / 76)),
        rideMin,
        stopsCount,
        etaBanner,
        boardStop,
        alightStop,
        walkDestM,
        crossing,
        poly: validSegment ? validSegment.map(x => [x.lat, x.lng]) : [[boardStop.lat, boardStop.lng], [alightStop.lat, alightStop.lng]]
      });
    }

    // C. BUS -> RAIL COMBO (if no direct route found yet, connect Origin Bus -> Nearest Rail Station on Destination's Rail Line!)
    if (!plans.length && destRail.length) {
      const targetRail = destRail[0];
      const sp = getRailSystemSpec(targetRail.lineKey);
      for (const os of origCands.slice(0, 3)) {
        const info = _stopLinesMemCache.get(os.code);
        if (!info || !info.buses) continue;
        for (const b of info.buses.slice(0, 6)) {
          const sched = await ensureScheduleCached(b.routeNo);
          const rStops = getResolvedRouteStops(b.routeNo);
          if (rStops.length < 3) continue;
          const iO = rStops.findIndex(x => x.code === os.code);
          if (iO < 0) continue;
          // Find if any subsequent stop of this bus passes within 320m of ANY station of `targetRail.lineKey`!
          let hitBusIdx = -1, hitRailSt = null;
          for (let j = iO + 1; j < rStops.length; j++) {
            for (const st of sp.canonical) {
              if (metersBetween(rStops[j].lat, rStops[j].lng, st.la, st.lo).distM <= 320) {
                hitBusIdx = j; hitRailSt = st; break;
              }
            }
            if (hitRailSt) break;
          }
          if (hitRailSt && hitRailSt.c !== targetRail.code) {
            const segBus = rStops.slice(iO, hitBusIdx + 1);
            const cA = sp.canonical.findIndex(x => x.c === hitRailSt.c), cB = sp.canonical.findIndex(x => x.c === targetRail.code);
            const segRail = cB > cA ? sp.canonical.slice(cA, cB + 1) : sp.canonical.slice(cB, cA + 1).reverse();
            const boardStop = { ...os, name: segBus[0].name || os.name };
            const prevBusSt = iO > 0 ? rStops[iO - 1] : null;
            const sameSet = new Set(rStops.slice(Math.max(0, iO - 3), iO + 6).map(x => x.code));
            const crossing = computeCrossingGuidance(orig, boardStop, prevBusSt, segBus[1], originNearbyAll, sameSet);
            const rideMin = Math.round((segBus.length - 1) * 1.6 + (segRail.length - 1) * 2 + 4);
            const isLiveB = Boolean(b.isLive && b.secLeft !== null);
            plans.push({
              kind: 'bus_rail',
              line: b.routeNo,
              badge: `Hat ${b.routeNo} + ${targetRail.lineKey}`,
              accent: '#C8102E',
              title: `Hat ${b.routeNo} → ${hitRailSt.n} Aktarma → ${sp.name}`,
              fullRouteLabel: `${boardStop.name} → ${hitRailSt.n} (${sp.name}) → ${targetRail.name}`,
              routeStopsNames: [...segBus.map(x => x.name), ...segRail.map(x => x.n)],
              liveSecBase: isLiveB ? Number(b.secLeft) : null,
              liveFetchedMs: Date.now(),
              fallbackEtaText: b.sureText || 'Aktarmalı',
              totalMin: crossing.walkMin + rideMin + Math.max(1, Math.round(targetRail.dDest / 76)),
              rideMin,
              stopsCount: (segBus.length - 1) + (segRail.length - 1),
              etaBanner: `${segBus[segBus.length - 1].name} durağında inip ${hitRailSt.n} istasyonundan ${sp.name}'a geçin`,
              boardStop,
              alightStop: { code: targetRail.code, name: `${targetRail.name} (${sp.name})`, lat: targetRail.lat, lng: targetRail.lng },
              walkDestM: Math.round(targetRail.dDest),
              crossing,
              poly: [...segBus.map(x => [x.lat, x.lng]), ...segRail.map(x => [x.la, x.lo])]
            });
            break;
          }
        }
        if (plans.length) break;
      }
    }
  }

    // D. BUS -> BUS 1-TRANSFER via central hubs (when fewer than 2 options found)
    if (plans.length < 2 && originNearbyAll.length && destNearbyAll.length) {
      const BUS_HUBS = [
        { name: 'Kızılay', lat: 39.92077, lng: 32.85411 },
        { name: 'Sıhhiye', lat: 39.92876, lng: 32.85521 },
        { name: 'Ulus', lat: 39.94135, lng: 32.85449 },
        { name: 'AŞTİ', lat: 39.91855, lng: 32.81427 },
        { name: 'Tandoğan', lat: 39.93485, lng: 32.83737 }
      ];
      const origBusLines = [];
      const seenOB = new Set();
      for (const os of origCands.slice(0, 3)) {
        const info = _stopLinesMemCache.get(os.code);
        if (!info || !info.buses) continue;
        for (const b of info.buses.slice(0, 4)) {
          if (!b.routeNo || seenOB.has(b.routeNo)) continue;
          seenOB.add(b.routeNo);
          origBusLines.push({ line: b.routeNo, bus: b, stop: os });
        }
      }
      const destBusLines = [];
      const seenDB = new Set();
      for (const ds of destCands.slice(0, 3)) {
        const info = _stopLinesMemCache.get(ds.code);
        if (!info || !info.buses) continue;
        for (const b of info.buses.slice(0, 4)) {
          if (!b.routeNo || seenDB.has(b.routeNo) || seenOB.has(b.routeNo)) continue;
          seenDB.add(b.routeNo);
          destBusLines.push({ line: b.routeNo, bus: b, stop: ds });
        }
      }
      const fetchSet = [...new Set([...origBusLines.slice(0, 4).map(x => x.line), ...destBusLines.slice(0, 4).map(x => x.line)])];
      await Promise.all(fetchSet.map(l => ensureScheduleCached(l)));

      let bestBB = null;
      for (const ob of origBusLines.slice(0, 4)) {
        const r1 = getResolvedRouteStops(ob.line);
        if (r1.length < 3) continue;
        const iO = r1.findIndex(x => x.code === ob.stop.code);
        if (iO < 0) continue;
        for (const hub of BUS_HUBS) {
          let h1 = -1;
          for (let j = iO + 1; j < r1.length; j++) {
            if (metersBetween(r1[j].lat, r1[j].lng, hub.lat, hub.lng).distM <= 280) { h1 = j; break; }
          }
          if (h1 < 0) continue;
          for (const db of destBusLines.slice(0, 4)) {
            const r2 = getResolvedRouteStops(db.line);
            if (r2.length < 3) continue;
            const iD = r2.findIndex(x => x.code === db.stop.code);
            if (iD < 1) continue;
            let h2 = -1;
            for (let j = 0; j < iD; j++) {
              if (metersBetween(r2[j].lat, r2[j].lng, hub.lat, hub.lng).distM <= 280) { h2 = j; break; }
            }
            if (h2 < 0) continue;
            const stops1 = h1 - iO, stops2 = iD - h2;
            const rideMin = Math.round((stops1 + stops2) * 1.6 + 6);
            const walk1 = Math.max(1, Math.round(metersBetween(orig.lat, orig.lng, r1[iO].lat, r1[iO].lng).distM / 76));
            const walk2 = Math.max(1, Math.round(metersBetween(r2[iD].lat, r2[iD].lng, dest.lat, dest.lng).distM / 76));
            const totalMin = walk1 + rideMin + walk2;
            if (!bestBB || totalMin < bestBB.totalMin) {
              const seg1 = r1.slice(iO, h1 + 1), seg2 = r2.slice(h2, iD + 1);
              const boardStop = { ...ob.stop, code: seg1[0].code, name: seg1[0].name || ob.stop.name, lat: seg1[0].lat, lng: seg1[0].lng };
              const sameSet = new Set(r1.slice(Math.max(0, iO - 3), iO + 6).map(x => x.code));
              const crossing = computeCrossingGuidance(orig, boardStop, iO > 0 ? r1[iO - 1] : null, seg1[1], originNearbyAll, sameSet);
              const isLiveOB = Boolean(ob.bus.isLive && ob.bus.secLeft !== null);
              bestBB = {
                kind: 'bus_bus',
                line: ob.line,
                badge: `Hat ${ob.line} + ${db.line}`,
                accent: '#7C3AED',
                title: `Hat ${ob.line} → ${hub.name} Aktarma → Hat ${db.line}`,
                fullRouteLabel: `${boardStop.name} → ${hub.name} (${db.line}) → ${seg2[seg2.length - 1].name}`,
                routeStopsNames: [...seg1.map(x => x.name), ...seg2.map(x => x.name)],
                liveSecBase: isLiveOB ? Number(ob.bus.secLeft) : null,
                liveFetchedMs: Date.now(),
                fallbackEtaText: ob.bus.sureText || 'Aktarmalı',
                totalMin,
                rideMin,
                stopsCount: stops1 + stops2,
                etaBanner: `${seg1[seg1.length - 1].name} durağında inip ${db.line} hattına aktarma yapın`,
                boardStop,
                alightStop: { code: seg2[seg2.length - 1].code, name: seg2[seg2.length - 1].name, lat: seg2[seg2.length - 1].lat, lng: seg2[seg2.length - 1].lng },
                walkDestM: Math.round(metersBetween(seg2[seg2.length - 1].lat, seg2[seg2.length - 1].lng, dest.lat, dest.lng).distM),
                crossing,
                poly: [...seg1.map(x => [x.lat, x.lng]), ...seg2.map(x => [x.lat, x.lng])]
              };
            }
          }
        }
      }
      if (bestBB) plans.push(bestBB);
    }

  plans.sort((a, b) => a.totalMin - b.totalMin);
  state.goPlans = plans.slice(0, 5);
  state.goSelectedIdx = 0;
  state.goLoading = false;
  renderEgoGoTab();
}

function renderGoLeafletMap(focusBoardOnly = false) {
  if (typeof L === 'undefined') return;
  const el = document.getElementById('egoGoLeafletMap');
  if (!el) return;
  ensureDefaultGoOrigin();
  const orig = state.goFrom;
  if (egoGoMap && egoGoMap.getContainer() !== el) {
    try { egoGoMap.remove(); } catch {}
    egoGoMap = null; egoGoTileGroup = null; egoGoLayerGroup = null;
  }
  if (!egoGoMap) {
    egoGoMap = L.map(el, { zoomControl: true }).setView([orig.lat, orig.lng], 16);
    egoGoTileGroup = makeEsriLayerGroup().addTo(egoGoMap);
    egoGoLayerGroup = L.layerGroup().addTo(egoGoMap);
  }
  setTimeout(() => { if (egoGoMap) egoGoMap.invalidateSize(); }, 80);
  setTimeout(() => { if (egoGoMap) egoGoMap.invalidateSize(); }, 250);

  egoGoLayerGroup.clearLayers();

  // 1. Origin ("Siz / Başlangıç") blue marker
  const origIcon = L.divIcon({
    className: '',
    html: `<div style="background:#2563EB;color:#fff;padding:2.5px 8px;border-radius:999px;font-size:10px;font-weight:900;border:2.5px solid #fff;box-shadow:0 3px 8px rgba(37,99,235,0.5);white-space:nowrap;">🔵 Başlangıç</div>`,
    iconSize: [84, 22], iconAnchor: [42, 11]
  });
  L.marker([orig.lat, orig.lng], { icon: origIcon, zIndexOffset: 550 }).bindPopup(`<strong>Başlangıç:</strong> ${escHtml(orig.label)}`).addTo(egoGoLayerGroup);

  const plan = state.goPlans[state.goSelectedIdx] || null;
  const walkWrap = document.getElementById('goWalkExtWrap');

  if (!plan) {
    // Show nearby stops around origin clearly so user sees their exact street positions
    const nearby = state.goNearbyStops.length ? state.goNearbyStops : findNearbyEgoStopsLocal(orig.lat, orig.lng, 500, 8);
    state.goNearbyStops = nearby;
    const pts = [[orig.lat, orig.lng]];
    nearby.slice(0, 6).forEach((ns, i) => {
      pts.push([ns.lat, ns.lng]);
      const ic = i === 0
        ? makePinpointStopIcon(`★ ${escHtml(ns.code)} (${Math.round(ns.distM)}m)`)
        : L.divIcon({
            className: '',
            html: `<div style="background:#1E293B;color:#fff;padding:2px 7px;border-radius:999px;font-size:9.5px;font-weight:800;border:1.5px solid #FACC15;white-space:nowrap;">• ${escHtml(ns.code)}</div>`,
            iconSize: [56, 20], iconAnchor: [28, 10]
          });
      L.marker([ns.lat, ns.lng], { icon: ic, zIndexOffset: i === 0 ? 500 : 300 })
        .bindPopup(`<strong>${escHtml(ns.code)} — ${escHtml(ns.name)}</strong><br/>${Math.round(ns.distM)} m uzaklıkta`)
        .addTo(egoGoLayerGroup);
    });
    if (walkWrap) walkWrap.innerHTML = '';
    if (pts.length >= 2) egoGoMap.fitBounds(L.latLngBounds(pts), { padding: [32, 32], maxZoom: 17 });
    else egoGoMap.setView([orig.lat, orig.lng], 17);
    return;
  }

  // 2. Draw Selected Plan: Walking line -> Pinpoint Boarding Stop (+ Opposite Stop warning!) -> Vehicle Route Polyline -> Alighting Stop -> Destination!
  const bSt = plan.boardStop, aSt = plan.alightStop, dest = state.goTo;
  if (walkWrap) {
    const walkUrl = buildGoogleMapsDirUrl({ originLat: orig.lat, originLng: orig.lng, destLat: bSt.lat, destLng: bSt.lng, mode: 'walking' });
    const transitUrl = dest
      ? buildGoogleMapsDirUrl({ originLat: orig.isGps ? null : orig.lat, originLng: orig.isGps ? null : orig.lng, destLat: dest.lat, destLng: dest.lng, mode: 'transit' })
      : buildGoogleMapsDirUrl({ originLat: orig.isGps ? null : orig.lat, originLng: orig.isGps ? null : orig.lng, destLat: bSt.lat, destLng: bSt.lng, mode: 'transit' });
    walkWrap.innerHTML = `<div class="flex items-center justify-end gap-3 flex-wrap"><a href="${escHtml(walkUrl)}" target="_blank" rel="noopener noreferrer" class="font-extrabold underline" style="color:var(--accent-text)">🚶 Durağa Yaya Tarifi</a><a href="${escHtml(transitUrl)}" target="_blank" rel="noopener noreferrer" class="font-extrabold underline text-emerald-700 dark:text-emerald-400">🗺️ Google Haritalar (Toplu Taşıma)</a></div>`;
  }

  // Dashed walking path Origin -> Boarding Stop
  L.polyline([[orig.lat, orig.lng], [bSt.lat, bSt.lng]], {
    color: plan.crossing.status === 'cross' ? '#F59E0B' : '#2563EB',
    weight: 4, dashArray: '6, 8', opacity: 0.95
  }).addTo(egoGoLayerGroup);

  // Opposite-side warning marker ("Karşı Durak — Binmeyin") if detected!
  if (plan.crossing.oppStop) {
    const opp = plan.crossing.oppStop;
    const oppIc = L.divIcon({
      className: '',
      html: `<div style="background:rgba(71,85,105,0.92);color:#E2E8F0;padding:2px 7px;border-radius:8px;font-size:9.5px;font-weight:800;border:1.5px dashed #F87171;white-space:nowrap;">⛔ Ters Yön: ${escHtml(opp.code)}</div>`,
      iconSize: [96, 20], iconAnchor: [48, 10]
    });
    L.marker([opp.lat, opp.lng], { icon: oppIc, zIndexOffset: 380 })
      .bindPopup(`<strong>⛔ ${escHtml(opp.code)} — Ters Yön Durağı</strong><br/>Bu durak aksi istikamete gider; karşı kaldırımdaki <strong>${escHtml(bSt.code)}</strong> durağına geçin.`)
      .addTo(egoGoLayerGroup);
  }

  // Exact Pinpoint Boarding Stop Bullseye!
  const boardIc = makePinpointStopIcon(`★ BİNİŞ: ${escHtml(bSt.code)}`);
  L.marker([bSt.lat, bSt.lng], { icon: boardIc, zIndexOffset: 620 })
    .bindPopup(`<strong>★ Biniş Durağı: ${escHtml(bSt.code)} — ${escHtml(bSt.name)}</strong><br/>${escHtml(plan.crossing.text)}`)
    .addTo(egoGoLayerGroup);
  L.circle([bSt.lat, bSt.lng], { radius: 18, color: '#E11D48', weight: 1.5, fillColor: '#FACC15', fillOpacity: 0.20 }).addTo(egoGoLayerGroup);

  // Vehicle Route Polyline
  if (plan.poly && plan.poly.length >= 2) {
    const gl1 = L.polyline(plan.poly, { color: isDarkTheme(state.theme) ? '#0F172A' : '#FFFFFF', weight: 8, opacity: 0.85 }).addTo(egoGoLayerGroup);
    const gl2 = L.polyline(plan.poly, { color: plan.accent || '#E11D48', weight: 4.5, opacity: 0.96 }).addTo(egoGoLayerGroup);
    if (plan.kind === 'bus') upgradeToRoadGeometry(plan.poly, [gl1, gl2], egoGoLayerGroup);
  }

  // Alighting Stop + Dashed walk to Destination
  const alightIc = L.divIcon({
    className: '',
    html: `<div style="background:#059669;color:#fff;padding:2.5px 8px;border-radius:8px;font-size:10px;font-weight:900;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4);white-space:nowrap;">🏁 İniş: ${escHtml(aSt.code)}</div>`,
    iconSize: [86, 22], iconAnchor: [43, 11]
  });
  L.marker([aSt.lat, aSt.lng], { icon: alightIc, zIndexOffset: 520 })
    .bindPopup(`<strong>🏁 İniş Durağı:</strong> ${escHtml(aSt.name)}`)
    .addTo(egoGoLayerGroup);

  if (dest) {
    L.polyline([[aSt.lat, aSt.lng], [dest.lat, dest.lng]], { color: '#059669', weight: 3.5, dashArray: '5, 7', opacity: 0.9 }).addTo(egoGoLayerGroup);
    const destIc = L.divIcon({
      className: '',
      html: `<div style="background:#0F172A;color:#fff;padding:2.5px 8px;border-radius:999px;font-size:10px;font-weight:900;border:2px solid #34D399;box-shadow:0 3px 8px rgba(0,0,0,0.45);white-space:nowrap;">🎯 Varış</div>`,
      iconSize: [68, 22], iconAnchor: [34, 11]
    });
    L.marker([dest.lat, dest.lng], { icon: destIc, zIndexOffset: 540 }).bindPopup(`<strong>Hedef:</strong> ${escHtml(dest.label)}`).addTo(egoGoLayerGroup);
  }

  if (focusBoardOnly) {
    const focusPts = [[orig.lat, orig.lng], [bSt.lat, bSt.lng]];
    if (plan.crossing.oppStop) focusPts.push([plan.crossing.oppStop.lat, plan.crossing.oppStop.lng]);
    egoGoMap.fitBounds(L.latLngBounds(focusPts), { padding: [42, 42], maxZoom: 18 });
  } else {
    const allPts = [[orig.lat, orig.lng], [bSt.lat, bSt.lng], ...(plan.poly || []), [aSt.lat, aSt.lng]];
    if (dest) allPts.push([dest.lat, dest.lng]);
    egoGoMap.fitBounds(L.latLngBounds(allPts), { padding: [28, 28], maxZoom: 16 });
  }
}

function renderEgoGoTab() {
  ensureDefaultGoOrigin();
  const qChips = document.getElementById('goQuickDestChips');
  if (qChips && !qChips.dataset.ready) {
    qChips.dataset.ready = '1';
    qChips.innerHTML = `<span class="text-[10px] font-extrabold text-muted shrink-0">Hızlı Hedef:</span>` +
      ANKARA_PLACES.slice(1, 9).map((p, idx) =>
        `<button type="button" data-go-quick="${idx + 1}" class="px-2.5 py-1 rounded-full surface-sub text-[10.5px] font-bold text-sub shrink-0 transition">${escHtml(p.label.split('(')[0].trim())}</button>`
      ).join('');
  }

  // Render Nearby Stops & Opposite-Side Boulevard Analysis
  const orig = state.goFrom;
  const nearby = findNearbyEgoStopsLocal(orig.lat, orig.lng, 550, 8);
  state.goNearbyStops = nearby;
  const tagEl = document.getElementById('goNearbyOriginTag');
  if (tagEl) tagEl.textContent = orig.label.slice(0, 24);

  const activePlan = state.goPlans[state.goSelectedIdx] || null;
  const nearBox = document.getElementById('goNearbyStopsList');
  if (nearBox) {
    nearBox.innerHTML = nearby.length ? nearby.slice(0, 5).map(ns => {
      const compass = getCompassTr(ns.dx, ns.dy);
      const walkMin = Math.max(1, Math.round(ns.distM / 76));
      const isBoard = activePlan && activePlan.boardStop.code === ns.code;
      const isOpp = activePlan && activePlan.crossing.oppStop && activePlan.crossing.oppStop.code === ns.code;
      const roleTag = isBoard
        ? `<span class="text-emerald-600 dark:text-emerald-400 font-extrabold">★ Seçili Biniş Durağınız</span>`
        : (isOpp
          ? `<span class="text-rose-600 dark:text-rose-400 font-extrabold">⛔ Ters Yön Durağı</span>`
          : `${compass} yönünde • ~${walkMin} dk yürüyüş`);
      return `
        <div class="p-2.5 rounded-2xl surface-sub flex items-center justify-between gap-2 text-xs">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5">
              <span class="px-2 py-0.5 rounded-lg ${isBoard ? 'btn-accent' : 'surface-card text-main border'} text-[10.5px] font-black shrink-0" style="${isBoard ? '' : 'border-color:var(--border-strong)'}">${escHtml(ns.code)}</span>
              <span class="font-extrabold text-main truncate">${escHtml(ns.name)}</span>
            </div>
            <div class="text-[10.5px] text-muted mt-0.5">${Math.round(ns.distM)} m • ${roleTag}</div>
          </div>
          <button type="button" data-go-open-stop="${escHtml(ns.code)}" class="px-2.5 py-1.5 rounded-xl surface-card text-[10.5px] font-extrabold text-main shrink-0 border" style="border-color:var(--border-strong)">Durağı Aç</button>
        </div>`;
    }).join('') : `<div class="text-xs text-muted text-center py-2">550 m çevrede kayıtlı EGO durağı bulunamadı.</div>`;
  }

  // Render Collapsible Mini Summary Window (#goMiniSummaryWin)
  const miniWin = document.getElementById('goMiniSummaryWin');
  if (miniWin) {
    if (!activePlan || state.goLoading) {
      miniWin.classList.add('hidden');
    } else {
      miniWin.classList.remove('hidden');
      miniWin.style.borderColor = activePlan.accent + '66';
      const remSec = activePlan.liveSecBase !== null
        ? Math.max(0, activePlan.liveSecBase - Math.floor((Date.now() - (activePlan.liveFetchedMs || Date.now())) / 1000))
        : null;
      const liveEtaStr = remSec !== null
        ? (remSec <= 20 ? '🟢 Durakta' : `🟢 ${formatCountdown(remSec)} kaldı`)
        : (activePlan.fallbackEtaText || activePlan.etaBanner);
      const stopsArr = activePlan.routeStopsNames || [activePlan.boardStop.name, activePlan.alightStop.name];
      let chainPills = '';
      if (stopsArr.length <= 7) {
        chainPills = stopsArr.map((nm, i) => {
          const isEnd = i === 0 || i === stopsArr.length - 1;
          return `${i > 0 ? '<span class="text-muted text-[9px] shrink-0">▸</span>' : ''}<span class="px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${i === 0 ? 'btn-accent' : (i === stopsArr.length - 1 ? 'bg-emerald-600 text-white' : 'surface-sub text-main')}">${i === 0 ? '★ ' : (i === stopsArr.length - 1 ? '🏁 ' : '')}${escHtml(nm.slice(0, 18))}</span>`;
        }).join('');
      } else {
        const idxs = [0, 1, Math.floor(stopsArr.length / 2), stopsArr.length - 2, stopsArr.length - 1];
        chainPills = idxs.map((ix, k) => {
          const nm = stopsArr[ix];
          return `${k > 0 ? '<span class="text-muted text-[9px] shrink-0">▸</span>' : ''}<span class="px-2 py-0.5 rounded-lg text-[10px] font-bold shrink-0 ${ix === 0 ? 'btn-accent' : (ix === stopsArr.length - 1 ? 'bg-emerald-600 text-white' : 'surface-sub text-main')}">${ix === 0 ? '★ ' : (ix === stopsArr.length - 1 ? '🏁 ' : '')}${escHtml(nm.slice(0, 17))}</span>`;
        }).join('');
      }

      miniWin.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <button type="button" data-toggle-go-win="1" class="flex items-center gap-1.5 min-w-0 flex-1 text-left">
            <span class="px-2.5 py-1 rounded-xl text-white text-[11px] font-black shrink-0" style="background:${activePlan.accent}">${escHtml(activePlan.badge)}</span>
            <span id="goMiniLiveEta" class="px-2 py-0.5 rounded-lg surface-sub text-[11px] font-black tabular-nums text-main shrink-0">${escHtml(liveEtaStr)}</span>
          </button>
          <button type="button" data-toggle-go-win="1" class="px-2.5 py-1 rounded-xl surface-sub text-[10.5px] font-extrabold text-main shrink-0">${state.goSummaryOpen ? '▾ Özeti Kapat' : '▴ Özeti Aç'}</button>
        </div>
        ${state.goSummaryOpen ? `
          <div class="mt-2 pt-2 border-t space-y-1.5 text-[11px]" style="border-color:var(--border)">
            <div class="flex items-center justify-between gap-2">
              <span class="font-extrabold text-main truncate">Hat Rotası: ${escHtml(activePlan.fullRouteLabel || activePlan.title)}</span>
              <span class="font-black shrink-0" style="color:${activePlan.accent}">~${activePlan.totalMin} dk</span>
            </div>
            <div class="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">${chainPills}</div>
            <div class="flex items-center justify-between gap-2 pt-0.5 text-[10.5px]">
              <span class="font-bold text-sub truncate">${escHtml(activePlan.crossing.shortTip)}</span>
              ${activePlan.line ? `<button type="button" data-go-open-line="${escHtml(activePlan.line)}" class="font-extrabold underline shrink-0" style="color:var(--accent-text)">Saatler →</button>` : ''}
            </div>
          </div>
        ` : ''}`;
    }
  }

  // Render Route Options & Street-Crossing Cards
  const resBox = document.getElementById('goResultsBox');
  if (state.goLoading) {
    resBox.innerHTML = `<div class="surface-card rounded-3xl p-5 text-center text-xs font-extrabold text-emerald-600 dark:text-emerald-400 shadow-card">🧭 Yakındaki duraklar, kaldırım yönü ve canlı hatlar hesaplanıyor...</div>`;
    return;
  }

  if (!state.goTo) {
    resBox.innerHTML = `<div class="surface-card rounded-3xl p-4 text-xs text-muted text-center shadow-card">Gitmek istediğiniz yeri seçin.</div>`;
    renderGoLeafletMap(true);
    return;
  }

  if (!state.goPlans.length) {
    resBox.innerHTML = `<div class="surface-card rounded-3xl p-4 text-center shadow-card space-y-2.5"><div class="text-xs text-rose-600 dark:text-rose-400 font-bold">Bu iki nokta arasında doğrudan tek araç/aktarma eşleşmesi bulunamadı.</div><button type="button" data-go-open-gmaps="1" class="px-3.5 py-2 rounded-xl badge-accent-soft text-[11.5px] font-extrabold">🗺️ Google Haritalar ile Rota Aç</button></div>`;
    renderGoLeafletMap(true);
    return;
  }

  resBox.innerHTML = state.goPlans.map((p, idx) => {
    const sel = idx === state.goSelectedIdx;
    return `
      <div data-go-pick-plan="${idx}" class="surface-card rounded-3xl p-3.5 space-y-2.5 shadow-card cursor-pointer transition border-2" style="border-color:${sel ? p.accent : 'var(--border)'}">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <span class="px-2.5 py-1 rounded-xl text-white text-[11px] font-black shrink-0" style="background:${p.accent}">${escHtml(p.badge)}</span>
            <div class="min-w-0">
              <div class="text-xs font-extrabold text-main truncate">${escHtml(p.title)}</div>
              <div class="text-[10.5px] font-bold text-muted">${escHtml(p.etaBanner)}</div>
            </div>
          </div>
          <div class="text-right shrink-0">
            <div class="text-sm font-black tabular-nums" style="color:${p.accent}">~${p.totalMin} dk</div>
            <div class="text-[10px] font-bold text-muted">${p.stopsCount} durak</div>
          </div>
        </div>

        <!-- Street-Side / Crossing Guidance Banner -->
        <div class="rounded-2xl p-2.5 space-y-1 ${p.crossing.badgeCls}">
          <div class="text-[10.5px] font-black tracking-wide">${escHtml(p.crossing.badge)}</div>
          <div class="text-[11px] font-semibold leading-snug">${escHtml(p.crossing.text)}</div>
        </div>

        <!-- 3-Step Visual Journey Breakdown -->
        <div class="surface-sub rounded-2xl p-2.5 space-y-1.5 text-[11px]">
          <div class="flex items-center justify-between gap-2">
            <span class="font-bold text-main truncate">1. 🚶 Biniş: <strong>${escHtml(p.boardStop.code)} — ${escHtml(p.boardStop.name)}</strong></span>
            <span class="text-[10px] font-extrabold text-muted shrink-0">${p.crossing.distM} m</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="font-bold text-main truncate">2. 🚍 Yolculuk: <strong>${p.stopsCount} durak (~${p.rideMin} dk)</strong></span>
            <span class="text-[10px] font-extrabold shrink-0" style="color:${p.accent}">${escHtml(p.badge)}</span>
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="font-bold text-main truncate">3. 🏁 İniş: <strong>${escHtml(p.alightStop.name)}</strong> → Hedefe yürüyüş</span>
            <span class="text-[10px] font-extrabold text-muted shrink-0">${p.walkDestM} m</span>
          </div>
        </div>

        <div class="rounded-xl surface-sub px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10.5px]">
          <span class="font-extrabold text-main">💸 AnkaraKart: ${escHtml(computeAnkaraFare(p))}</span>
        </div>

        <div class="grid grid-cols-3 gap-1.5">
          <button type="button" data-go-focus-board="${idx}" class="py-2 rounded-xl surface-sub text-[10.5px] font-extrabold text-main transition">🎯 Haritada</button>
          <button type="button" data-go-gps-alight="${idx}" class="py-2 rounded-xl badge-accent-soft text-[10.5px] font-extrabold transition">🔔 İniş Alarmı</button>
          ${p.railJump
            ? `<button type="button" data-go-open-rail="${escHtml(p.railJump.lineKey)}" data-go-rail-st="${escHtml(p.railJump.stCode)}" data-go-rail-dir="${p.railJump.dirIdx}" class="py-2 rounded-xl btn-accent text-[10.5px] font-extrabold transition">🚇 Raylı Takip</button>`
            : `<button type="button" data-go-open-stop="${escHtml(p.boardStop.code)}" class="py-2 rounded-xl btn-accent text-[10.5px] font-extrabold transition">🚌 Durağı Aç</button>`
          }
        </div>
      </div>`;
  }).join('');

  renderGoLeafletMap(false);
}

