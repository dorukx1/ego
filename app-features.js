// =========================================================================
// 8. UNIFIED ALARM + 1-TAP QUICK ALARM SHEET
// =========================================================================
function updateGlobalAlarmLoop() {
  const bar = document.getElementById('globalAlarmBar');
  if (!state.alarm) { bar.classList.add('hidden'); return; }
  bar.classList.remove('hidden');
  let remSec = null, statusLine = '';
  if (state.alarm.type === 'ego') {
    const activeBuses = getActiveEgoBuses();
    const match = (state.alarm.targetKey && activeBuses.find(b => b.key === state.alarm.targetKey))
      || activeBuses.find(b => b.routeNo === state.alarm.targetLine);
    if (match) {
      const effSec = getEffectiveBusSec(match);
      if (effSec !== null) { remSec = effSec; statusLine = `Hat ${match.routeNo} • ${formatCountdown(remSec)} (${state.alarm.thresholdMin} dk kala çalacak)`; }
      else statusLine = `Hat ${match.routeNo} planlı: ${match.sureText || 'bekleniyor'}`;
    } else statusLine = `Hat ${state.alarm.targetLine} bekleniyor...`;
  } else if (state.alarm.type === 'train') {
    remSec = Math.max(0, Math.round((state.alarm.targetEpochMs - Date.now()) / 1000));
    statusLine = `${state.alarm.label} • ${formatCountdown(remSec)}`;
  } else if (state.alarm.type === 'gps') {
    const dm = state.alarm.distM;
    const dTxt = dm === null || dm === undefined ? 'Konum hesaplanıyor...' : (dm >= 1000 ? `${(dm / 1000).toFixed(2)} km` : `${Math.round(dm)} m`);
    statusLine = `📍 ${state.alarm.stopName} • ${dTxt} kaldı (${state.alarm.radiusM} m kala çalacak)`;
    if (dm !== null && dm !== undefined && !state.alarm.fired && dm <= state.alarm.radiusM) {
      state.alarm.fired = true; state.alarm.ringing = true; startContinuousLoudAlarm();
      sendLiveNotification('🔔 İNİŞ DURAĞINA YAKLAŞTINIZ!', `${state.alarm.stopName} (${Math.round(dm)} m) — İnmeye hazırlanın!`, true);
    }
  }
  if (state.alarm.type !== 'gps' && remSec !== null && !state.alarm.fired && remSec <= (state.alarm.type === 'ego' ? state.alarm.thresholdMin * 60 : 5)) {
    state.alarm.fired = true; state.alarm.ringing = true; startContinuousLoudAlarm();
    sendLiveNotification('🔔 ANKARA ULAŞIM ALARMI!', `${state.alarm.label} — Hemen hazırlanın!`, true);
  } else if (state.alarm.type !== 'gps' && remSec !== null && !state.alarm.fired) {
    sendLiveNotification(`Canlı Takip: ${state.alarm.label}`, statusLine, false);
  }
  document.getElementById('globalAlarmTitle').textContent = state.alarm.ringing ? `🚨 ÇALIYOR: ${state.alarm.label}` : `🔔 Aktif Alarm: ${state.alarm.label}`;
  document.getElementById('globalAlarmSub').textContent = statusLine;
  document.getElementById('globalAlarmCard').classList.toggle('alarm-ringing', state.alarm.ringing);
  document.getElementById('globalSilenceBtn').classList.toggle('hidden', !state.alarm.ringing);
}

let gpsWatchId = null;
function clearGpsAlarmWatch() {
  if (gpsWatchId !== null && 'geolocation' in navigator) {
    try { navigator.geolocation.clearWatch(gpsWatchId); } catch {}
  }
  gpsWatchId = null;
}

function armAlarm(alarmObj) {
  clearGpsAlarmWatch();
  state.alarm = { ...alarmObj, fired: false, ringing: false };
  incrementAlarmStat();
  acquireWakeLock(); requestNotifPermission(); updateGlobalAlarmLoop();
  showToast(`🔔 ${alarmObj.label} alarmı kuruldu!`);
}

function armGpsAlightAlarm({ stopCode, stopName, lat, lng, radiusM = 350 }) {
  if (!('geolocation' in navigator)) { showToast('Cihaz konum (GPS) desteklemiyor.'); return; }
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    const g = resolveKnownStopCoords(stopCode);
    if (!g) { showToast('Bu durağın koordinatı bulunamadı.'); return; }
    lat = g.lat; lng = g.lng;
  }
  clearGpsAlarmWatch();
  state.alarm = {
    type: 'gps', stopCode, stopName, lat, lng, radiusM, distM: null,
    label: `${stopName} İniş Alarmı`, fired: false, ringing: false
  };
  acquireWakeLock(); requestNotifPermission(); updateGlobalAlarmLoop();
  gpsWatchId = navigator.geolocation.watchPosition(pos => {
    if (!state.alarm || state.alarm.type !== 'gps') return;
    state.alarm.distM = metersBetween(pos.coords.latitude, pos.coords.longitude, lat, lng).distM;
    updateGlobalAlarmLoop();
  }, () => {
    showToast('GPS konumu alınamadı; konum iznini kontrol edin.');
  }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
  showToast(`📍 ${stopName} için ${radiusM} m iniş alarmı kuruldu!`);
}

let _qaSelectedMin = 3;
let _qaMode = 'before';

function findQuickAlarmBus(ctx) {
  if (!ctx || ctx.type !== 'ego') return null;
  const list = getActiveEgoBuses();
  if (ctx.busKey) {
    const exact = list.find(b => b.key === ctx.busKey);
    if (exact) return exact;
  }
  return list.find(b => b.routeNo === ctx.line) || null;
}

function parseEgoBusEtaMinutes(bus) {
  if (!bus) return null;
  const effSec = getEffectiveBusSec(bus);
  if (effSec !== null && effSec !== undefined && Number.isFinite(effSec)) {
    return Math.max(0, effSec / 60);
  }
  const txt = String(bus.sureText || '').trim();
  if (!txt || /önbellek|onbellek/i.test(txt)) return null;
  if (/durakta|yaklaşıyor|yaklasiyor|geldi/i.test(txt)) return 0;
  const hm = /(\d+)\s*(?:saat|sa)\b/i.exec(txt);
  const mm = /(\d+)\s*(?:dakika|dak|dk)\b/i.exec(txt);
  if (hm || mm) {
    const total = (hm ? Number(hm[1]) * 60 : 0) + (mm ? Number(mm[1]) : 0);
    if (Number.isFinite(total)) return total;
  }
  const tm = /\b(\d{1,2}):(\d{2})\b/.exec(txt);
  if (tm) {
    const sh = Number(tm[1]), sm = Number(tm[2]);
    if (sh >= 0 && sh <= 23 && sm >= 0 && sm <= 59) {
      const t = getAnkaraTimeParts();
      const nowMin = t.h * 60 + t.m + t.s / 60;
      let diff = (sh * 60 + sm) - nowMin;
      if (diff < -10) diff += 1440;
      if (diff >= 0 && diff <= 720) return diff;
    }
  }
  return null;
}

function refreshQuickAlarmUI() {
  const ctx = state.qaContext;
  if (!ctx) return;
  const modeRow = document.getElementById('quickAlarmModeRow');
  const minsRow = document.getElementById('quickAlarmMinsRow');
  const beforeBtn = document.getElementById('qaModeBeforeBtn');
  const afterBtn = document.getElementById('qaModeAfterBtn');
  const hintEl = document.getElementById('quickAlarmHint');
  const nativeBtn = document.getElementById('quickAlarmNativeBtn');

  if (ctx.type !== 'ego') {
    modeRow?.classList.add('hidden');
    minsRow?.classList.add('hidden');
    const waitMin = Math.max(1, Math.round(ctx.waitSec / 60));
    const clk = computeNativeAlarmClock(waitMin);
    if (hintEl) hintEl.textContent = `Yaklaşık ${waitMin} dk sonra (saat ${clk.hhmm}, varıştan 2 dk önce) yüksek sesli alarm çalar.`;
    if (nativeBtn) nativeBtn.textContent = `⏰ Saate Kur (${clk.hhmm})`;
    return;
  }

  modeRow?.classList.remove('hidden');
  minsRow?.classList.remove('hidden');
  const etaMin = parseEgoBusEtaMinutes(findQuickAlarmBus(ctx));
  const etaRound = etaMin !== null ? Math.round(etaMin) : null;
  const canBefore = etaRound !== null && etaRound > 2;
  if (!canBefore) _qaMode = 'after';

  if (beforeBtn) {
    beforeBtn.disabled = !canBefore;
    beforeBtn.className = `qa-mode-btn py-1.5 rounded-lg text-[11px] font-bold transition ${_qaMode === 'before' ? 'seg-active' : 'seg-idle'}${!canBefore ? ' opacity-40 cursor-not-allowed' : ''}`;
  }
  if (afterBtn) {
    afterBtn.disabled = false;
    afterBtn.className = `qa-mode-btn py-1.5 rounded-lg text-[11px] font-bold transition ${_qaMode === 'after' ? 'seg-active' : 'seg-idle'}`;
  }

  const validPills = [2, 3, 5, 10, 15];
  if (_qaMode === 'before' && canBefore) {
    if (etaRound - _qaSelectedMin < 1) {
      _qaSelectedMin = [15, 10, 5, 3, 2].find(m => etaRound - m >= 1) || 2;
    }
  } else if (!validPills.includes(_qaSelectedMin)) {
    _qaSelectedMin = 10;
  }

  document.querySelectorAll('.qa-min-btn').forEach(b => {
    const m = Number(b.dataset.alarmMin);
    const disabled = (_qaMode === 'before' && canBefore) ? (etaRound - m < 1) : false;
    const selected = !disabled && m === _qaSelectedMin;
    b.disabled = disabled;
    b.textContent = _qaMode === 'before' ? `${m} dk kala` : `${m} dk`;
    b.className = `qa-min-btn py-2 rounded-xl text-[10.5px] transition ${selected ? 'btn-accent font-extrabold' : 'surface-sub font-bold text-main'}${disabled ? ' opacity-40 cursor-not-allowed' : ''}`;
  });

  if (_qaMode === 'before' && canBefore) {
    const waitMin = Math.max(1, etaRound - _qaSelectedMin);
    const clk = computeNativeAlarmClock(waitMin);
    if (hintEl) hintEl.textContent = `Otobüs ~${etaRound} dk içinde • ${_qaSelectedMin} dk kala (${waitMin} dk sonra, saat ${clk.hhmm}) çalacak.`;
    if (nativeBtn) nativeBtn.textContent = `⏰ Saate Kur (${clk.hhmm})`;
  } else {
    const waitMin = _qaSelectedMin;
    const clk = computeNativeAlarmClock(waitMin);
    const etaNote = etaRound !== null ? ` (Otobüs tahmini ~${etaRound} dk)` : '';
    if (hintEl) hintEl.textContent = `Tam ${_qaSelectedMin} dk sonra (saat ${clk.hhmm}) alarm çalacak.${etaNote}`;
    if (nativeBtn) nativeBtn.textContent = `⏰ Saate Kur (${clk.hhmm})`;
  }
}

function openQuickAlarm(ctx) {
  state.qaContext = ctx;
  document.getElementById('quickAlarmTitle').textContent = ctx.type === 'ego' ? `EGO Hat ${ctx.line} Alarmı` : ctx.label;
  if (ctx.type === 'ego') {
    const etaMin = parseEgoBusEtaMinutes(findQuickAlarmBus(ctx));
    const etaRound = etaMin !== null ? Math.round(etaMin) : null;
    if (etaRound !== null && etaRound > 2) {
      _qaMode = 'before';
      _qaSelectedMin = (etaRound - 3 >= 1) ? 3 : 2;
    } else {
      _qaMode = 'after';
      _qaSelectedMin = 10;
    }
  } else {
    _qaMode = 'after';
  }
  refreshQuickAlarmUI();
  openModal('quickAlarmModal');
}

function computeEgoWaitMinutes(line, thresholdMins, busKey = '') {
  const bus = findQuickAlarmBus({ type: 'ego', line, busKey });
  const etaMin = parseEgoBusEtaMinutes(bus);
  if (etaMin !== null) return Math.max(1, Math.round(etaMin) - thresholdMins);
  return Math.max(1, thresholdMins);
}

function getTripAlertMinutes() {
  const t = getAnkaraTimeParts(), nowMin = t.h * 60 + t.m + t.s / 60, calc = getTripCalculations(nowMin);
  if (!calc) return null;
  if (state.tripAlarmMode === 'dep' && calc.nextDeps.length) {
    const picked = calc.nextDeps[Math.min(state.tripSelectedDepIdx, calc.nextDeps.length - 1)];
    const rawDiff = picked.arrMin < nowMin - 5 ? (picked.arrMin + 1440 - nowMin) : (picked.arrMin - nowMin);
    const waitMin = Math.max(1, Math.round(rawDiff) - 2);
    return { dur: Math.min(waitMin, 1440), label: `${calc.spec.name}: ${calc.s1.n} → ${calc.s2.n} (${picked.arrStr})`, toName: calc.s2.n };
  }
  return { dur: Math.max(1, calc.dur - 2), label: `${calc.spec.name} → ${calc.s2.n} İniş`, toName: calc.s2.n };
}

// =========================================================================
// 8C. v5.5 FEATURES (SMART SEARCH, FARE CALC, NIGHT GUIDE, COMMUTE, SHARE, STATS)
// =========================================================================
const FARE_CUSTOM_KEY = 'au_fare_custom_v1';
const STATS_KEY = 'au_stats_v1';

const ANKARA_NIGHT_BUSES = [
  { line: '185-7', corridor: 'Kızılay ↔ Etlik • Keçiören Gece' },
  { line: '220-7', corridor: 'Kızılay ↔ Batıkent • Ostim Gece' },
  { line: '263-7', corridor: 'Kızılay ↔ Demetevler • Şentepe Gece' },
  { line: '297-7', corridor: 'Kızılay ↔ Yenimahalle • İvedik Gece' },
  { line: '339-7', corridor: 'Kızılay ↔ Mamak • Kayaş Gece' },
  { line: '413-7', corridor: 'Kızılay ↔ Çankaya • Yıldız • Birlik Gece' },
  { line: '440-5', corridor: 'Kızılay ↔ Aydınlıkevler • Hasköy Gece' },
  { line: '481', corridor: 'Kızılay ↔ Uyanış • Pursaklar Hattı' },
  { line: '504', corridor: 'Kızılay ↔ Eryaman • Etimesgut Hattı' },
  { line: '511-3', corridor: 'Kızılay ↔ Sincan • Fatih Hattı' }
];

function incrementAlarmStat() {
  try {
    const s = JSON.parse(localStorage.getItem(STATS_KEY) || '{}');
    s.alarmsSet = (Number(s.alarmsSet) || 0) + 1;
    localStorage.setItem(STATS_KEY, JSON.stringify(s));
  } catch {}
}

function renderSettingsStats() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(STATS_KEY) || '{}'); } catch {}
  const sc = document.getElementById('statsStopsCount'); if (sc) sc.textContent = String(EGO_STOPS.length);
  const fc = document.getElementById('statsFavsCount'); if (fc) fc.textContent = String(EGO_STOPS.filter(x => x.fav).length);
  const ac = document.getElementById('statsAlarmsCount'); if (ac) ac.textContent = String(Number(s.alarmsSet) || 0);
}


const _fareDefaults = { full: 26, student: 13, discount: 19, card: 31, sub: 350 };
let _fareState = { type: 'full', transfers: 0, rides: 2, days: 22, prices: { ..._fareDefaults } };
try {
  const fc = JSON.parse(localStorage.getItem(FARE_CUSTOM_KEY) || 'null');
  if (fc && typeof fc === 'object') Object.assign(_fareState.prices, fc);
} catch {}

function fmtTry(val) {
  return '₺' + Number(val || 0).toLocaleString('tr-TR', { minimumFractionDigits: val % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

function readFareInputsAndSave() {
  _fareState.rides = Number(document.getElementById('fareRidesInput')?.value) || 2;
  _fareState.days = Number(document.getElementById('fareDaysInput')?.value) || 22;
  const g = (id, key) => {
    const v = Number(document.getElementById(id)?.value);
    if (Number.isFinite(v) && v > 0) _fareState.prices[key] = v;
  };
  g('fareEditFull', 'full');
  g('fareEditStudent', 'student');
  g('fareEditDiscount', 'discount');
  g('fareEditCard', 'card');
  g('fareEditSub', 'sub');
  try { localStorage.setItem(FARE_CUSTOM_KEY, JSON.stringify(_fareState.prices)); } catch {}
}

function renderFareCalc() {
  document.querySelectorAll('.fare-type-btn').forEach(b => {
    b.className = `fare-type-btn py-2 rounded-lg text-[11px] font-bold transition ${b.dataset.fareType === _fareState.type ? 'seg-active' : 'seg-idle'}`;
  });
  document.querySelectorAll('.fare-tr-btn').forEach(b => {
    const act = Number(b.dataset.fareTr) === _fareState.transfers;
    b.className = `fare-tr-btn py-2 rounded-xl text-xs transition ${act ? 'btn-accent font-extrabold' : 'surface-sub text-main font-bold'}`;
  });
  const base = Number(_fareState.prices[_fareState.type]) || 26;
  const trUnit = _fareState.type === 'card' ? base : Math.round(base * 0.5 * 100) / 100;
  const single = base + _fareState.transfers * trUnit;
  const daily = single * _fareState.rides;
  const monthly = daily * _fareState.days;
  const sEl = document.getElementById('fareSingleOut'); if (sEl) sEl.textContent = fmtTry(single);
  const dEl = document.getElementById('fareDailyOut'); if (dEl) dEl.textContent = fmtTry(daily);
  const mEl = document.getElementById('fareMonthlyOut'); if (mEl) mEl.textContent = fmtTry(monthly);
  const tip = document.getElementById('fareSubTip');
  if (tip) {
    if (_fareState.type === 'student') {
      const diff = monthly - _fareState.prices.sub;
      tip.textContent = diff > 0
        ? `💡 Aylık Öğrenci Abonman (${fmtTry(_fareState.prices.sub)}) ile yaklaşık ${fmtTry(diff)} tasarruf edebilirsiniz.`
        : `💡 Bu kullanım sıklığında tekli öğrenci binişi (${fmtTry(monthly)}) abonmandan daha avantajlı.`;
    } else if (_fareState.type === 'card') {
      tip.textContent = 'ℹ️ Kredi kartı ile binişte 75 dk aktarma indirimi uygulanmaz; AnkaraKart kullanmak daha ekonomiktir.';
    } else {
      tip.textContent = `ℹ️ 75 dk içi aktarmada tahmini ~${fmtTry(trUnit)}/aktarma baz alınmıştır. Birim ücretleri aşağıdan güncelleyebilirsiniz.`;
    }
  }
}

function openFareCalcModal() {
  const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
  setV('fareEditFull', _fareState.prices.full);
  setV('fareEditStudent', _fareState.prices.student);
  setV('fareEditDiscount', _fareState.prices.discount);
  setV('fareEditCard', _fareState.prices.card);
  setV('fareEditSub', _fareState.prices.sub);
  setV('fareRidesInput', _fareState.rides);
  setV('fareDaysInput', _fareState.days);
  renderFareCalc();
  openModal('fareCalcModal');
}

function openNightGuideModal() {
  const t = getAnkaraTimeParts();
  const nowMin = t.h * 60 + t.m + t.s / 60;
  const dayKey = t.wd === 'Sat' ? 'sat' : (t.wd === 'Sun' ? 'sun' : 'wd');
  const ltBox = document.getElementById('nightLastTrainsList');
  if (ltBox) {
    const lines = [
      { key: 'M1', color: '#E11D48' },
      { key: 'M4', color: '#E11D48' },
      { key: 'A1', color: '#EA580C' },
      { key: 'B1', color: '#2563EB' }
    ];
    ltBox.innerHTML = lines.map(({ key, color }) => {
      const spec = getRailSystemSpec(key);
      const stCode = getActiveRailStationCode(key);
      const st = spec.canonical.find(s => s.c === stCode) || spec.canonical[0];
      const dirsHtml = spec.dirs.map((dir, di) => {
        const arr = getStationArrivalsForDir(key, di, stCode, dayKey);
        const lastM = arr.length ? arr[arr.length - 1] : null;
        let status = '--';
        if (lastM !== null) {
          const effLast = (nowMin < 130 && lastM >= 1440) ? lastM - 1440 : lastM;
          const diffM = effLast - nowMin;
          const hhmm = formatMinHHMM(lastM);
          status = diffM < 0 ? `${hhmm} (Bitti)` : `${hhmm} · ${formatCountdownCompact(diffM * 60)}`;
        }
        return `<div class="flex items-center justify-between text-[11px] gap-2"><span class="text-muted truncate">${escHtml(dir.to)} yönü</span><span class="font-extrabold tabular-nums text-main shrink-0">${escHtml(status)}</span></div>`;
      }).join('');
      return `<div class="surface-sub rounded-2xl p-3 space-y-1.5">
        <div class="flex items-center gap-2"><span class="px-2 py-0.5 rounded-lg text-white text-[10.5px] font-black" style="background:${color}">${escHtml(key)}</span><span class="text-xs font-bold text-main truncate">${escHtml(spec.name)} — ${escHtml(st.n)}</span></div>
        ${dirsHtml}
      </div>`;
    }).join('');
  }
  const nbBox = document.getElementById('nightBusesList');
  if (nbBox) {
    nbBox.innerHTML = ANKARA_NIGHT_BUSES.map(nb =>
      `<button type="button" data-night-line="${escHtml(nb.line)}" class="surface-sub rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 text-left transition active:scale-[0.98]">
        <span class="px-2 py-0.5 rounded-lg btn-accent text-[11px] font-black shrink-0">${escHtml(nb.line)}</span>
        <span class="text-[11.5px] font-semibold text-main truncate flex-1">${escHtml(nb.corridor)}</span>
        <span class="text-[11px] font-bold text-muted shrink-0">Saatler →</span>
      </button>`
    ).join('');
  }
  openModal('nightGuideModal');
}

function shareCurrentEgoStop() {
  const stop = getCurrentEgoStop();
  if (!stop) { showToast('Önce bir durak seçin.'); return; }
  const buses = getActiveEgoBuses().slice(0, 5);
  const linesTxt = buses.map(b => {
    const eff = getEffectiveBusSec(b);
    const eta = (state.proxyUrl && !b.isLive) ? (b.sureText || 'Tarife') : formatCountdown(eff);
    return `• Hat ${b.routeNo}: ${eta}`;
  }).join('\n');
  const mapUrl = stop.lat && stop.lng ? `https://maps.google.com/?q=${stop.lat},${stop.lng}` : '';
  const msg = [`📍 ${stop.code} — ${stop.name}`, stop.note ? `📝 ${stop.note}` : '', linesTxt ? `\nYaklaşan Otobüsler:\n${linesTxt}` : '', mapUrl ? `\nHarita: ${mapUrl}` : ''].filter(Boolean).join('\n');
  if (window.AndroidBridge?.shareText) {
    try { window.AndroidBridge.shareText(`Durak ${stop.code} — ${stop.name}`, msg); return; } catch {}
  }
  if (navigator.share) {
    navigator.share({ title: `Durak ${stop.code} — ${stop.name}`, text: msg }).catch(() => {});
    return;
  }
  navigator.clipboard?.writeText(msg).then(() => showToast('Durak bilgileri panoya kopyalandı ✓')).catch(() => showToast('Paylaşılamadı.'));
}

function buildGoogleMapsDirUrl({ originLat = null, originLng = null, originText = '', destLat = null, destLng = null, destText = '', mode = 'transit' } = {}) {
  const params = new URLSearchParams();
  params.set('api', '1');
  params.set('travelmode', mode || 'transit');
  if (Number.isFinite(Number(destLat)) && Number.isFinite(Number(destLng)) && Math.abs(Number(destLat)) > 1) {
    params.set('destination', `${Number(destLat).toFixed(6)},${Number(destLng).toFixed(6)}`);
  } else if (destText) {
    params.set('destination', String(destText).trim());
  }
  if (Number.isFinite(Number(originLat)) && Number.isFinite(Number(originLng)) && Math.abs(Number(originLat)) > 1) {
    params.set('origin', `${Number(originLat).toFixed(6)},${Number(originLng).toFixed(6)}`);
  } else if (originText) {
    params.set('origin', String(originText).trim());
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function openExternalMapUrl(url) {
  if (!url) return;
  if (window.AndroidBridge && typeof window.AndroidBridge.openExternalUrl === 'function') {
    try { window.AndroidBridge.openExternalUrl(url); return; } catch {}
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

function hapticTap(style = 'light') {
  try {
    if (window.AndroidBridge && typeof window.AndroidBridge.haptic === 'function') {
      window.AndroidBridge.haptic(style);
    } else if (navigator.vibrate) {
      navigator.vibrate(style === 'medium' ? 14 : 8);
    }
  } catch {}
}

function replayAnim(el, cls, ms = 180) {
  if (!el || !cls) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  if (el._auAnimTimer) clearTimeout(el._auAnimTimer);
  el._auAnimTimer = setTimeout(() => { el.classList.remove(cls); }, ms);
}

let _ptrRefreshing = false;
function initPullToRefresh() {
  const ind = document.getElementById('ptrIndicator');
  const iconEl = document.getElementById('ptrIcon');
  const textEl = document.getElementById('ptrText');
  if (!ind || !iconEl || !textEl || window._auPtrInit) return;
  window._auPtrInit = true;

  let armed = false, startY = 0, startX = 0, pull = 0, crossed = false;
  const THRESHOLD = 48;

  function canPull(target) {
    if (_ptrRefreshing || window.scrollY > 1) return false;
    const okView = (state.mode === 'ego' && (state.egoTab === 'routes' || state.egoTab === 'stop'))
      || (state.mode === 'train' && state.trainTab !== 'map');
    if (!okView) return false;
    for (const id of MODAL_IDS) {
      const m = document.getElementById(id);
      if (m && !m.classList.contains('hidden')) return false;
    }
    if (target && target.closest && target.closest('.leaflet-container, canvas, input, textarea, select, .modal-panel')) return false;
    let cur = target;
    while (cur && cur !== document.body) {
      if (cur.scrollTop > 0) return false;
      cur = cur.parentElement;
    }
    return true;
  }

  function resetPtrUI() {
    ind.style.transition = 'opacity 140ms ease, transform 160ms cubic-bezier(0.2, 0.8, 0.2, 1)';
    ind.style.opacity = '0';
    ind.style.transform = 'translate(-50%, -18px)';
    ind.dataset.state = 'idle';
    iconEl.classList.remove('animate-spin');
    iconEl.style.transform = '';
    iconEl.textContent = '↓';
    textEl.textContent = 'Yenilemek için çekin';
    armed = false; pull = 0; crossed = false;
  }

  function triggerRefresh() {
    _ptrRefreshing = true;
    ind.dataset.state = 'loading';
    ind.style.transition = 'opacity 120ms ease, transform 140ms ease';
    ind.style.opacity = '1';
    ind.style.transform = 'translate(-50%, 10px)';
    iconEl.style.transform = '';
    iconEl.textContent = '↻';
    iconEl.classList.add('animate-spin');
    textEl.textContent = 'Yenileniyor...';
    const startedAt = Date.now();
    let job = Promise.resolve();
    let toastMsg = 'Güncellendi ✓';

    if (state.mode === 'ego' && state.egoTab === 'routes') {
      if (state.proxyUrl && state.egoRouteNo) job = Promise.resolve(fetchEgoRouteData(state.egoRouteNo)).catch(() => {});
      toastMsg = state.egoRouteNo ? `Hat ${state.egoRouteNo} güncellendi ✓` : 'Hat ekranı güncellendi ✓';
    } else if (state.mode === 'ego' && state.egoTab === 'stop') {
      if (state.proxyUrl && state.egoStopCode) job = Promise.resolve(fetchLiveEgoStop(state.egoStopCode, true)).catch(() => {});
      toastMsg = 'Durak saatleri güncellendi ✓';
    } else if (state.mode === 'train') {
      toastMsg = 'Sefer saatleri güncellendi ✓';
    }

    job.finally(() => {
      setTimeout(() => {
        if (state.mode === 'ego') renderEgoView();
        else if (state.mode === 'train') renderTrainView();
        _ptrRefreshing = false;
        resetPtrUI();
        showToast(toastMsg);
      }, Math.max(0, 350 - (Date.now() - startedAt)));
    });
  }

  window.addEventListener('touchstart', (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    if (!canPull(e.target)) { armed = false; return; }
    armed = true;
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    pull = 0;
    crossed = false;
  }, { passive: true });

  window.addEventListener('touchmove', (e) => {
    if (!armed || _ptrRefreshing || !e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dy = t.clientY - startY;
    const dx = t.clientX - startX;
    if (window.scrollY > 1 || dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.15) {
      resetPtrUI();
      return;
    }
    if (dy > 14) {
      pull = Math.min(72, (dy - 14) * 0.48);
      ind.style.transition = 'none';
      ind.style.opacity = String(Math.min(1, pull / 32));
      ind.style.transform = `translate(-50%, ${Math.round(pull - 18)}px)`;
      const ready = pull >= THRESHOLD;
      ind.dataset.state = ready ? 'ready' : 'pulling';
      iconEl.style.transform = ready ? 'rotate(180deg)' : 'rotate(0deg)';
      textEl.textContent = ready ? 'Bırakın, yenilensin' : 'Yenilemek için çekin';
      if (ready && !crossed) {
        crossed = true;
        hapticTap('medium');
      } else if (!ready && crossed) {
        crossed = false;
      }
    }
  }, { passive: true });

  const finishTouch = () => {
    if (!armed) return;
    const shouldRefresh = pull >= THRESHOLD && !_ptrRefreshing;
    armed = false; pull = 0; crossed = false;
    if (shouldRefresh) triggerRefresh();
    else resetPtrUI();
  };
  window.addEventListener('touchend', finishTouch, { passive: true });
  window.addEventListener('touchcancel', finishTouch, { passive: true });
}

function renderHomeSmartSuggest(rawQ) {
  const box = document.getElementById('homeSearchSuggestBox');
  if (!box) return;
  const q = String(rawQ || '').trim();
  if (!q) { box.classList.add('hidden'); box.innerHTML = ''; return; }
  const ql = q.toLocaleLowerCase('tr-TR');
  const items = [];
  if (/^\d{4,5}$/.test(q)) {
    items.push(`<button type="button" data-hs-stop="${escHtml(q)}" class="w-full px-3 py-2 rounded-xl surface-sub flex items-center gap-2 text-left text-xs font-bold text-main"><span class="px-1.5 py-0.5 rounded-md btn-accent text-[10px] font-black">DURAK</span><span>Durak ${escHtml(q)} canlı saatlerini aç</span></button>`);
  }
  [...EGO_STOPS, ...ANKARA_LANDMARKS]
    .filter((s, i, arr) => arr.findIndex(x => x.code === s.code) === i)
    .filter(s => s.code.includes(q) || (s.name || '').toLocaleLowerCase('tr-TR').includes(ql))
    .slice(0, 3)
    .forEach(s => {
      items.push(`<button type="button" data-hs-stop="${escHtml(s.code)}" data-hs-name="${escHtml(s.name)}" data-hs-addr="${escHtml(s.address || '')}" class="w-full px-3 py-2 rounded-xl surface-sub flex items-center justify-between gap-2 text-left text-xs font-bold text-main"><span class="truncate">📍 ${escHtml(s.code)} — ${escHtml(s.name)}</span><span class="text-[10px] text-muted shrink-0">Durak</span></button>`);
    });
  Object.keys(ROUTES_DB)
    .filter(code => code.toLocaleLowerCase('tr-TR').includes(ql) || (ROUTES_DB[code].name || '').toLocaleLowerCase('tr-TR').includes(ql))
    .slice(0, 3)
    .forEach(code => {
      items.push(`<button type="button" data-hs-line="${escHtml(code)}" class="w-full px-3 py-2 rounded-xl surface-sub flex items-center justify-between gap-2 text-left text-xs font-bold text-main"><span class="truncate">🚌 Hat ${escHtml(code)} — ${escHtml(ROUTES_DB[code].name)}</span><span class="text-[10px] text-muted shrink-0">Hat</span></button>`);
    });
  ['M1', 'M4', 'A1', 'B1'].forEach(lk => {
    const spec = getRailSystemSpec(lk);
    spec.canonical.filter(st => st.n.toLocaleLowerCase('tr-TR').includes(ql)).slice(0, 2).forEach(st => {
      items.push(`<button type="button" data-hs-rail="${escHtml(lk)}" data-hs-st="${escHtml(st.c)}" class="w-full px-3 py-2 rounded-xl surface-sub flex items-center justify-between gap-2 text-left text-xs font-bold text-main"><span class="truncate">🚇 ${escHtml(st.n)} (${escHtml(spec.name)})</span><span class="text-[10px] text-muted shrink-0">Raylı</span></button>`);
    });
  });
  if (!items.length && /^\d{1,3}(?:-\d)?$/.test(q)) {
    items.push(`<button type="button" data-hs-line="${escHtml(q.toUpperCase())}" class="w-full px-3 py-2 rounded-xl surface-sub flex items-center gap-2 text-left text-xs font-bold text-main"><span class="px-1.5 py-0.5 rounded-md badge-accent-soft text-[10px] font-black">HAT</span><span>Hat ${escHtml(q.toUpperCase())} saat &amp; güzergâh aç</span></button>`);
  }
  box.innerHTML = items.slice(0, 6).join('');
  box.classList.toggle('hidden', items.length === 0);
}

function handleHomeUnifiedSearch(raw) {
  const q = String(raw || '').trim();
  const box = document.getElementById('homeSearchSuggestBox');
  if (box) box.classList.add('hidden');
  if (!q) { showToast('Durak no, hat no veya istasyon adı yazın.'); return; }
  const digits = q.replace(/\D/g, '');
  if (/^\d{4,5}$/.test(q)) {
    selectEgoStop(q); switchAppMode('ego'); switchEgoTab('stop', true); return;
  }
  if (/^\d{1,3}(?:-\d)?$/.test(q)) {
    switchAppMode('ego');
    switchEgoTab('routes', true);
    const li = document.getElementById('egoLineInput');
    if (li) { li.value = q.toUpperCase(); document.getElementById('egoLineSearchForm')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); }
    return;
  }
  const ql = q.toLocaleLowerCase('tr-TR');
  const lm = [...EGO_STOPS, ...ANKARA_LANDMARKS].find(s => (s.name || '').toLocaleLowerCase('tr-TR').includes(ql));
  if (lm) { selectEgoStop(lm.code, lm.name, lm.address || ''); switchAppMode('ego'); switchEgoTab('stop', true); return; }
  for (const lk of ['M1', 'M4', 'A1', 'B1']) {
    const st = getRailSystemSpec(lk).canonical.find(x => x.n.toLocaleLowerCase('tr-TR').includes(ql));
    if (st) { selectRailSystem(lk); setActiveRailStationCode(st.c); switchAppMode('train'); return; }
  }
  if (digits.length >= 4) { selectEgoStop(digits.slice(0, 5)); switchAppMode('ego'); switchEgoTab('stop', true); return; }
  switchAppMode('ego');
  switchEgoTab('routes', true);
  const li = document.getElementById('egoLineInput');
  if (li) { li.value = q.toUpperCase(); document.getElementById('egoLineSearchForm')?.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); }
}

// =========================================================================
// 8D. IN-APP ANDROID UPDATE CHECKER & INSTALLER (DATA-PRESERVING)
// =========================================================================
const APP_VERSION = '6.2.3';
const UPDATE_CHECK_URL = 'https://api.github.com/repos/dorukx1/ego/releases/latest';
const UPDATE_LAST_CHECK_KEY = 'au_update_last_check';
const UPDATE_DISMISSED_KEY = 'au_update_dismissed_tag';
let _availableUpdate = null;
let _updateChecking = false;

function getInstalledAppVersion() {
  try {
    if (window.AndroidBridge && typeof window.AndroidBridge.getAppVersion === 'function') {
      const v = String(window.AndroidBridge.getAppVersion() || '').trim();
      if (v) return v.replace(/^v/i, '');
    }
  } catch {}
  return APP_VERSION;
}

function compareSemver(a, b) {
  const pa = String(a || '0').replace(/^v/i, '').split('.').map(x => parseInt(x, 10) || 0);
  const pb = String(b || '0').replace(/^v/i, '').split('.').map(x => parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0, db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

function setUpdateUI({ statusText = '', showInstall = false, progress = null, bannerShow = false, versionLabel = '' } = {}) {
  const verEl = document.getElementById('updateVersionLabel');
  if (verEl) verEl.textContent = `v${getInstalledAppVersion()}`;
  const stEl = document.getElementById('updateStatusText');
  if (stEl && statusText) stEl.textContent = statusText;
  const instBtn = document.getElementById('installUpdateBtn');
  if (instBtn) {
    instBtn.classList.toggle('hidden', !showInstall);
    if (showInstall && versionLabel) instBtn.textContent = `v${versionLabel} İndir & Kur`;
  }
  const pWrap = document.getElementById('updateProgressWrap');
  const pBar = document.getElementById('updateProgressBar');
  if (pWrap && pBar) {
    const showProg = typeof progress === 'number';
    pWrap.classList.toggle('hidden', !showProg);
    if (showProg) pBar.style.width = `${Math.max(4, Math.min(100, progress))}%`;
  }
  const hdrBtn = document.getElementById('headerUpdateBtn');
  const has = Boolean(bannerShow || showInstall);
  if (hdrBtn) {
    hdrBtn.classList.toggle('hidden', !has);
    hdrBtn.classList.toggle('flex', has);
    document.getElementById('headerUpdateDot')?.classList.toggle('hidden', !has);
  }
  const tinyVer = document.getElementById('homeVersionTiny');
  if (tinyVer) {
    const inst = getInstalledAppVersion();
    tinyVer.textContent = has && versionLabel ? `v${inst} • v${versionLabel} hazır` : `v${inst} • Güncel`;
  }
  const banner = document.getElementById('homeUpdateBanner');
  const bTxt = document.getElementById('homeUpdateText');
  if (banner) {
    banner.classList.toggle('hidden', !bannerShow);
    if (bannerShow && bTxt && versionLabel) bTxt.textContent = `Yeni sürüm v${versionLabel} hazır`;
  }
}

window.__auOnUpdateStatus = function(status, pct, message) {
  const btn = document.getElementById('installUpdateBtn');
  if (status === 'downloading') {
    if (btn) btn.disabled = true;
    setUpdateUI({ statusText: message || `İndiriliyor... %${pct}`, showInstall: true, progress: Number(pct) || 0, bannerShow: false });
  } else if (status === 'installing') {
    if (btn) btn.disabled = false;
    setUpdateUI({ statusText: message || 'Kurulum ekranı açılıyor...', showInstall: true, progress: 100, bannerShow: false });
    showToast('Kurulum ekranı açılıyor...');
  } else if (status === 'permission') {
    if (btn) btn.disabled = false;
    setUpdateUI({ statusText: message || 'Bilinmeyen uygulama yükleme iznini açın.', showInstall: true, progress: null });
    showToast('Yükleme iznini açıp tekrar deneyin.');
  } else if (status === 'error') {
    if (btn) btn.disabled = false;
    setUpdateUI({ statusText: message || 'Güncelleme başarısız.', showInstall: Boolean(_availableUpdate), progress: null });
    showToast(message || 'Güncelleme indirilemedi.');
  }
};

async function checkForAppUpdate(silent = false) {
  if (_updateChecking) return;
  _updateChecking = true;
  const curVer = getInstalledAppVersion();
  if (!silent) setUpdateUI({ statusText: 'Kontrol ediliyor...', showInstall: false, progress: null });
  try {
    const resp = await fetch(UPDATE_CHECK_URL, { headers: { Accept: 'application/vnd.github+json' } });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const rel = await resp.json();
    const tag = String(rel.tag_name || '').trim();
    const latestVer = tag.replace(/^v/i, '');
    const apkAsset = Array.isArray(rel.assets) ? rel.assets.find(a => /\.apk$/i.test(a.name || '')) : null;
    try { localStorage.setItem(UPDATE_LAST_CHECK_KEY, String(Date.now())); } catch {}

    if (latestVer && compareSemver(latestVer, curVer) > 0 && apkAsset && apkAsset.browser_download_url) {
      _availableUpdate = {
        tag,
        version: latestVer,
        name: rel.name || tag,
        url: apkAsset.browser_download_url,
        sizeMb: apkAsset.size ? (apkAsset.size / (1024 * 1024)).toFixed(1) : '',
        pageUrl: rel.html_url || `https://github.com/dorukx1/ego/releases/tag/${tag}`
      };
      let dismissedTag = '';
      try { dismissedTag = localStorage.getItem(UPDATE_DISMISSED_KEY) || ''; } catch {}
      const showBanner = isAndroidApp() && dismissedTag !== tag;
      const sizeInfo = _availableUpdate.sizeMb ? ` (${_availableUpdate.sizeMb} MB)` : '';
      setUpdateUI({
        statusText: `Yeni sürüm bulundu: v${latestVer}${sizeInfo} — verileriniz korunur.`,
        showInstall: true,
        progress: null,
        bannerShow: showBanner,
        versionLabel: latestVer
      });
      if (!silent) showToast(`Yeni sürüm v${latestVer} mevcut!`);
    } else {
      _availableUpdate = null;
      setUpdateUI({
        statusText: `Güncel sürümü kullanıyorsunuz (v${curVer}).`,
        showInstall: false,
        progress: null,
        bannerShow: false
      });
      if (!silent) showToast('Uygulama güncel ✓');
    }
  } catch {
    if (!silent) {
      setUpdateUI({ statusText: 'Güncelleme kontrol edilemedi. İnternet bağlantısını kontrol edin.', showInstall: false, progress: null });
      showToast('Güncelleme sunucusuna ulaşılamadı.');
    }
  } finally {
    _updateChecking = false;
  }
}

function startInAppUpdate() {
  if (!_availableUpdate) { checkForAppUpdate(false); return; }
  if (window.AndroidBridge && typeof window.AndroidBridge.downloadAndInstallApk === 'function') {
    try {
      hapticTap('light');
      window.AndroidBridge.downloadAndInstallApk(_availableUpdate.url, _availableUpdate.version);
      return;
    } catch {}
  }
  openExternalMapUrl(_availableUpdate.pageUrl || _availableUpdate.url);
}

// Live Ongoing Notification Tracking ("Takip Et")
let _liveTrackLastPush = 0;
function startLiveBusTrack(routeNo, busKey) {
  const stop = getCurrentEgoStop();
  if (!stop) return;
  state.liveTrack = {
    stopCode: stop.code,
    stopName: stop.name,
    routeNo: String(routeNo || '').toUpperCase(),
    busKey: busKey || ''
  };
  _liveTrackLastPush = 0;
  let startedNative = false;
  try {
    if (window.AndroidBridge && typeof window.AndroidBridge.startLiveTrackService === 'function') {
      const px = (state.proxyUrl && String(state.proxyUrl).trim()) || DEFAULT_PROXY_URL;
      window.AndroidBridge.startLiveTrackService(stop.code, stop.name, state.liveTrack.routeNo, px);
      startedNative = true;
    }
  } catch {}
  if (!startedNative) {
    tickLiveBusTrack(true);
  }
  renderLiveTrackBanner();
  showToast(`📡 ${state.liveTrack.routeNo} canlı bildirim takibi başladı${startedNative ? ' (arka planda güncellenir)' : ''}`);
}
function stopLiveBusTrack(silent = false) {
  state.liveTrack = null;
  try {
    if (window.AndroidBridge && typeof window.AndroidBridge.stopLiveTrackNotification === 'function') {
      window.AndroidBridge.stopLiveTrackNotification();
    }
  } catch {}
  renderLiveTrackBanner();
  if (!silent) showToast('Canlı takip durduruldu.');
}
function renderLiveTrackBanner() {
  const el = document.getElementById('liveTrackBanner');
  if (!el) return;
  const lt = state.liveTrack;
  if (!lt) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const txt = document.getElementById('liveTrackBannerTxt');
  if (txt) txt.textContent = `Hat ${lt.routeNo} • ${lt.stopName} canlı takip ediliyor`;
}
window.__auStopLiveTrack = function() { stopLiveBusTrack(true); };
window.__auOpenStopFromIntent = function(rawCode) {
  const code = String(rawCode || '').replace(/\D/g, '').slice(0, 5);
  if (!code) return;
  try {
    switchAppMode('ego');
    switchEgoTab('stop', true);
    selectEgoStop(code, '', '', null, null, true);
  } catch {}
};
function tickLiveBusTrack(force = false) {
  const lt = state.liveTrack;
  if (!lt) return;
  const now = Date.now();
  if (!force && now - _liveTrackLastPush < 10000) return;
  _liveTrackLastPush = now;
  const buses = (state.egoStopCode === lt.stopCode) ? getActiveEgoBuses() : [];
  let match = buses.find(b => b.key === lt.busKey);
  if (!match) {
    const same = buses.filter(b => String(b.routeNo || '').toUpperCase() === lt.routeNo);
    const liveSame = same.filter(b => b.isLive && getEffectiveBusSec(b) !== null);
    if (liveSame.length) {
      liveSame.sort((a, b) => getEffectiveBusSec(a) - getEffectiveBusSec(b));
      match = liveSame[0];
    } else {
      match = same[0] || null;
    }
  }
  let body = 'Süre bilgisi bekleniyor...';
  if (match) {
    const eff = getEffectiveBusSec(match);
    if (match.isLive && eff !== null) {
      body = eff <= 45 ? 'Durağa yaklaşmak üzere (Şimdi!)' : `Yaklaşık ${Math.max(1, Math.round(eff / 60))} dk kaldı`;
    } else if (match.sureText) {
      body = String(match.sureText);
    }
  }
  if (window.AndroidBridge && typeof window.AndroidBridge.startLiveTrackService === 'function') {
    return; // Native LiveTrackService handles polling & updating even in background
  }
  const title = `Hat ${lt.routeNo} • ${lt.stopName}`;
  try {
    if (window.AndroidBridge && typeof window.AndroidBridge.updateLiveTrackNotification === 'function') {
      window.AndroidBridge.updateLiveTrackNotification(title, body, lt.stopCode);
    }
  } catch {}
}

function initAppUpdater() {
  const verEl = document.getElementById('updateVersionLabel');
  if (verEl) verEl.textContent = `v${getInstalledAppVersion()}`;
  const tinyVerEl = document.getElementById('homeVersionTiny'); if (tinyVerEl) tinyVerEl.textContent = `v${getInstalledAppVersion()} • Güncel`;
  syncWidgetFavorites();
  const hb = document.getElementById('headerUpdateBtn');
  if (hb && isAndroidApp()) {
    hb.addEventListener('click', () => { if (_availableUpdate) startInAppUpdate(); else checkForAppUpdate(false); });
  }
  document.getElementById('checkUpdateBtn')?.addEventListener('click', () => checkForAppUpdate(false));
  document.getElementById('installUpdateBtn')?.addEventListener('click', startInAppUpdate);
  document.getElementById('homeUpdateInstallBtn')?.addEventListener('click', () => {
    if (_availableUpdate) startInAppUpdate();
  });
  document.getElementById('homeUpdateDismissBtn')?.addEventListener('click', () => {
    document.getElementById('homeUpdateBanner')?.classList.add('hidden');
    if (_availableUpdate?.tag) {
      try { localStorage.setItem(UPDATE_DISMISSED_KEY, _availableUpdate.tag); } catch {}
    }
  });
  if (isAndroidApp()) {
    let lastTs = 0;
    try { lastTs = Number(localStorage.getItem(UPDATE_LAST_CHECK_KEY) || 0); } catch {}
    if (Date.now() - lastTs > 3600 * 1000) {
      setTimeout(() => checkForAppUpdate(true), 3500);
    }
  }
}

