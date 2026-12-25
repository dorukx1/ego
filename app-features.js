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
// 8B. ANKARA OTOBÜS KOŞUSU 2.0 (Delta-Time, Skins, Power-Ups, Districts)
// =========================================================================
const GAME_HI_KEY = 'au_game_hi_v1';
const GAME_SKIN_KEY = 'au_game_skin_v1';
const GAME_SOUND_KEY = 'au_game_sound_v1';
const GAME_COINS_KEY = 'au_game_coins_v1';

const GAME_DISTRICTS = [
  { name: 'Kızılay Bulvarı', road: '#1E293B', shoulder: '#334155', curbA: '#E2E8F0', curbB: '#DC2626', tree: '#16A34A', night: false },
  { name: 'Tunalı • Çankaya', road: '#1F2937', shoulder: '#374151', curbA: '#FEF3C7', curbB: '#D97706', tree: '#15803D', night: false },
  { name: 'Bahçelievler 7. Cd', road: '#27272A', shoulder: '#3F3F46', curbA: '#E0F2FE', curbB: '#0284C7', tree: '#059669', night: false },
  { name: 'Eskişehir Yolu', road: '#172033', shoulder: '#26354F', curbA: '#F1F5F9', curbB: '#2563EB', tree: '#0F766E', night: false },
  { name: 'Gece Ankara • Atakule', road: '#0B1120', shoulder: '#131C31', curbA: '#94A3B8', curbB: '#F43F5E', tree: '#064E3B', night: true }
];

const GAME_SKINS = {
  solo: { body: '#C8102E', stripe: '#FFFFFF', roof: '#F8FAFC', ac: '#E2E8F0', led: '#FBBF24', label: 'EGO', articulated: false },
  man_mavi: { body: '#1D4ED8', stripe: '#93C5FD', roof: '#EFF6FF', ac: '#CBD5E1', led: '#FBBF24', label: 'MAN', articulated: true },
  elektrikli: { body: '#059669', stripe: '#6EE7B7', roof: '#ECFDF5', ac: '#1E293B', led: '#34D399', label: 'Elektrik', articulated: false, eco: true },
  oho: { body: '#0284C7', stripe: '#FACC15', roof: '#F8FAFC', ac: '#CBD5E1', led: '#FDE047', label: 'ÖHO', articulated: false }
};

let _gRaf = null, _gRunning = false, _gPaused = false, _gLastTs = 0;
let _gLane = 1, _gX = 170, _gScore = 0, _gSpeed = 200, _gDashY = 0;
let _gItems = [], _gParticles = [], _gPopups = [], _gSpawnCd = 0.65;
let _gLives = 3, _gInvuln = 0, _gShake = 0, _gCombo = 1, _gComboTimer = 0, _gMaxCombo = 1;
let _gShield = false, _gMagnet = 0, _gTurbo = 0, _gCoinsRun = 0, _gAlerted60 = false;
let _gBest = 0, _gSkin = 'solo', _gSoundOn = true, _gAudioCtx = null, _gTotalCoins = 0;
try {
  _gBest = Number(localStorage.getItem(GAME_HI_KEY) || 0) || 0;
  const sk = localStorage.getItem(GAME_SKIN_KEY);
  if (sk && GAME_SKINS[sk]) _gSkin = sk;
  _gSoundOn = localStorage.getItem(GAME_SOUND_KEY) !== '0';
  _gTotalCoins = Number(localStorage.getItem(GAME_COINS_KEY) || 0) || 0;
} catch {}

function playGameSfx(type) {
  if (!_gSoundOn) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!_gAudioCtx) _gAudioCtx = new AC();
    if (_gAudioCtx.state === 'suspended') _gAudioCtx.resume();
    const now = _gAudioCtx.currentTime;
    const osc = _gAudioCtx.createOscillator();
    const gain = _gAudioCtx.createGain();
    osc.connect(gain); gain.connect(_gAudioCtx.destination);
    if (type === 'coin') {
      osc.type = 'sine'; osc.frequency.setValueAtTime(660, now); osc.frequency.exponentialRampToValueAtTime(990, now + 0.08);
      gain.gain.setValueAtTime(0.11, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.start(now); osc.stop(now + 0.12);
    } else if (type === 'power') {
      osc.type = 'triangle'; osc.frequency.setValueAtTime(440, now); osc.frequency.exponentialRampToValueAtTime(880, now + 0.18);
      gain.gain.setValueAtTime(0.13, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now); osc.stop(now + 0.23);
    } else if (type === 'miss') {
      osc.type = 'triangle'; osc.frequency.setValueAtTime(520, now); osc.frequency.exponentialRampToValueAtTime(760, now + 0.07);
      gain.gain.setValueAtTime(0.08, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.start(now); osc.stop(now + 0.11);
    } else if (type === 'hit') {
      osc.type = 'sawtooth'; osc.frequency.setValueAtTime(170, now); osc.frequency.exponentialRampToValueAtTime(58, now + 0.2);
      gain.gain.setValueAtTime(0.14, now); gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now); osc.stop(now + 0.23);
    }
  } catch {}
}

function spawnGameParticles(x, y, color, count = 10) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const spd = 45 + Math.random() * 110;
    _gParticles.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, life: 0.45 + Math.random() * 0.25, maxLife: 0.7, color, r: 2 + Math.random() * 2.6 });
  }
}

function spawnGamePopup(x, y, text, color = '#FEF08A') {
  _gPopups.push({ x, y, text, color, life: 0.85, maxLife: 0.85 });
}

function getGameDistrict() {
  const idx = Math.min(GAME_DISTRICTS.length - 1, Math.floor(_gScore / 200));
  return GAME_DISTRICTS[idx];
}

function syncGameHudDOM() {
  const hEl = document.getElementById('gameHearts');
  if (hEl) hEl.textContent = '❤️'.repeat(Math.max(0, _gLives)) + '🖤'.repeat(Math.max(0, 3 - _gLives));
  const scEl = document.getElementById('gameScore');
  if (scEl) scEl.textContent = String(Math.floor(_gScore));
  const bestEl = document.getElementById('gameBest');
  if (bestEl) bestEl.textContent = String(_gBest);
  const cBadge = document.getElementById('gameComboBadge');
  if (cBadge) {
    cBadge.classList.toggle('hidden', _gCombo <= 1);
    cBadge.textContent = `x${_gCombo}`;
  }
  const dBadge = document.getElementById('gameDistrictBadge');
  if (dBadge) dBadge.textContent = getGameDistrict().name;
  const pBar = document.getElementById('gamePowerupsBar');
  if (pBar) {
    const pills = [];
    if (_gShield) pills.push(`<span class="px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-700 dark:text-sky-300 text-[10px] font-extrabold">🛡️ Kalkan</span>`);
    if (_gMagnet > 0) pills.push(`<span class="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px] font-extrabold tabular-nums">🧲 ${_gMagnet.toFixed(1)}s</span>`);
    if (_gTurbo > 0) pills.push(`<span class="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold tabular-nums">⚡ 2× ${_gTurbo.toFixed(1)}s</span>`);
    pBar.innerHTML = pills.join('');
    pBar.classList.toggle('hidden', pills.length === 0);
  }
  document.querySelectorAll('.game-skin-btn').forEach(b => {
    const active = b.dataset.gameSkin === _gSkin;
    b.className = `game-skin-btn py-1 rounded-xl text-[10px] transition ${active ? 'btn-accent font-extrabold' : 'surface-sub text-main font-bold'}`;
  });
  const sndBtn = document.getElementById('gameSoundBtn');
  if (sndBtn) sndBtn.textContent = _gSoundOn ? '🔊' : '🔇';
  const pauseBtn = document.getElementById('gamePauseBtn');
  if (pauseBtn) pauseBtn.textContent = _gPaused ? '▶' : '⏸';
}

function setBusGameSkin(skin) {
  if (!GAME_SKINS[skin]) return;
  _gSkin = skin;
  try { localStorage.setItem(GAME_SKIN_KEY, skin); } catch {}
  syncGameHudDOM();
}

function toggleBusGameSound() {
  _gSoundOn = !_gSoundOn;
  try { localStorage.setItem(GAME_SOUND_KEY, _gSoundOn ? '1' : '0'); } catch {}
  syncGameHudDOM();
}

function toggleBusGamePause() {
  if (!_gRunning) return;
  _gPaused = !_gPaused;
  document.getElementById('gamePauseOverlay')?.classList.toggle('hidden', !_gPaused);
  syncGameHudDOM();
  if (!_gPaused) {
    _gLastTs = performance.now();
    _gRaf = requestAnimationFrame(loopBusGame);
  } else if (_gRaf !== null) {
    cancelAnimationFrame(_gRaf); _gRaf = null;
  }
}

function updateGameTrackerHud() {
  const rNo = state.gameTrackedRoute;
  const fl = state.gameTrackedFleet;
  const bKey = state.gameTrackedKey;
  const badge = document.getElementById('gameTrackBadge');
  const etaEl = document.getElementById('gameTrackEta');
  const progEl = document.getElementById('gameTrackProg');
  if (!badge || !etaEl || !progEl) return;
  if (!rNo) {
    badge.textContent = '🚌 Serbest Sürüş';
    etaEl.textContent = `${_gTotalCoins} ₺`;
    etaEl.className = 'px-2 py-0.5 rounded-lg text-[11px] font-black tabular-nums bg-amber-500 text-slate-950 shrink-0';
    progEl.style.width = `${Math.min(100, Math.round(((_gScore % 200) / 200) * 100))}%`;
    progEl.style.background = 'var(--accent)';
    return;
  }
  badge.textContent = `🚌 Hat ${rNo}`;
  const pool = getActiveEgoBuses();
  const match = (fl && fl !== '-' ? pool.find(b => b.routeNo === rNo && b.fleetNo === fl) : null)
    || (bKey ? pool.find(b => b.key === bKey) : null)
    || pool.find(b => b.routeNo === rNo && b.isLive && (getEffectiveBusSec(b) ?? 0) > 20)
    || pool.find(b => b.routeNo === rNo)
    || null;
  if (!match) { etaEl.textContent = 'Bekleniyor'; etaEl.className = 'px-2 py-0.5 rounded-lg text-[11px] font-black surface-card text-muted shrink-0'; progEl.style.width = '15%'; return; }
  const effSec = getEffectiveBusSec(match);
  const isLive = Boolean(state.proxyUrl && match.isLive && effSec !== null);
  const txt = isLive ? formatCountdown(effSec) : (match.sureText || 'Tarife');
  etaEl.textContent = String(txt).length > 16 ? 'Tarifeli' : txt;
  const prog = isLive ? Math.max(12, Math.min(100, Math.round((1 - effSec / 900) * 100))) : 35;
  progEl.style.width = `${prog}%`;
  if (isLive && effSec <= 60) {
    etaEl.className = 'px-2 py-0.5 rounded-lg text-[11px] font-black tabular-nums bg-rose-600 text-white animate-pulse shrink-0';
    progEl.style.background = '#E11D48';
    if (!_gAlerted60) {
      _gAlerted60 = true;
      try { if (window.AndroidBridge?.vibratePattern) window.AndroidBridge.vibratePattern('0,250,120,250'); else if (navigator.vibrate) navigator.vibrate([250, 120, 250]); } catch {}
      showToast(`🚌 Hat ${rNo} durağa yaklaşıyor (${txt})!`);
    }
  } else {
    etaEl.className = 'px-2 py-0.5 rounded-lg text-[11px] font-black tabular-nums bg-emerald-600 text-white shrink-0';
    progEl.style.background = 'var(--accent)';
  }
}

function stopBusGame() {
  _gRunning = false;
  _gPaused = false;
  if (_gRaf !== null) { cancelAnimationFrame(_gRaf); _gRaf = null; }
  document.getElementById('gamePauseOverlay')?.classList.add('hidden');
}

function resetAndStartBusGame() {
  stopBusGame();
  _gLane = 1; _gX = 170; _gScore = 0; _gSpeed = 205; _gDashY = 0;
  _gItems = []; _gParticles = []; _gPopups = []; _gSpawnCd = 0.45;
  _gLives = 3; _gInvuln = 0; _gShake = 0; _gCombo = 1; _gComboTimer = 0; _gMaxCombo = 1;
  _gShield = false; _gMagnet = 0; _gTurbo = 0; _gCoinsRun = 0;
  document.getElementById('gameOverOverlay')?.classList.add('hidden');
  document.getElementById('gamePauseOverlay')?.classList.add('hidden');
  syncGameHudDOM();
  updateGameTrackerHud();
  _gRunning = true;
  _gLastTs = performance.now();
  _gRaf = requestAnimationFrame(loopBusGame);
}

function openBusGame(routeNo = '', fleetNo = '', busKey = '') {
  state.gameTrackedRoute = routeNo || '';
  state.gameTrackedFleet = fleetNo || '';
  state.gameTrackedKey = busKey || '';
  _gAlerted60 = false;
  openModal('busGameModal');
  resetAndStartBusGame();
}

function moveGameLane(delta) {
  if (!_gRunning || _gPaused) return;
  _gLane = Math.max(0, Math.min(2, _gLane + delta));
}

function drawPlayerBus(ctx, px, py, tilt, skinCfg, nightMode) {
  const isArtic = Boolean(skinCfg.articulated);
  const busW = 36, halfW = busW / 2;
  const frontY = isArtic ? -50 : -42;
  const rearY = isArtic ? 52 : 42;
  const totalLen = rearY - frontY;
  const routeTxt = (state.gameTrackedRoute || skinCfg.label || 'EGO').toString().slice(0, 5).toUpperCase();

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(tilt);

  // Turbo speed trail behind rear bumper
  if (_gTurbo > 0) {
    const tg = ctx.createLinearGradient(0, rearY, 0, rearY + 34);
    tg.addColorStop(0, 'rgba(167,139,250,0.65)');
    tg.addColorStop(1, 'rgba(167,139,250,0)');
    ctx.fillStyle = tg;
    ctx.beginPath(); ctx.roundRect(-halfW + 3, rearY - 2, busW - 6, 34, 6); ctx.fill();
  }

  // Twin headlight beams from front corners
  const beamAlpha = nightMode ? 0.56 : 0.30;
  const g = ctx.createLinearGradient(0, frontY, 0, frontY - 88);
  g.addColorStop(0, `rgba(254,249,195,${beamAlpha})`);
  g.addColorStop(1, 'rgba(254,249,195,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(-halfW + 2, frontY + 2);
  ctx.lineTo(-halfW - 22, frontY - 88);
  ctx.lineTo(halfW + 22, frontY - 88);
  ctx.lineTo(halfW - 2, frontY + 2);
  ctx.closePath();
  ctx.fill();

  // Ground contact shadow
  ctx.fillStyle = 'rgba(0,0,0,0.38)';
  ctx.beginPath(); ctx.roundRect(-halfW - 1, frontY + 3, busW + 5, totalLen + 2, 6); ctx.fill();

  // Helper for side tinted windows & door recesses
  const drawSideWindows = (y0, y1, drawDoors) => {
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(-halfW + 0.5, y0, 3, y1 - y0);
    ctx.fillRect(halfW - 3.5, y0, 3, y1 - y0);
    ctx.fillStyle = skinCfg.body;
    for (let wy = y0 + 8; wy < y1 - 4; wy += 9.5) {
      ctx.fillRect(-halfW + 0.5, wy, 3, 1.5);
      ctx.fillRect(halfW - 3.5, wy, 3, 1.5);
    }
    if (drawDoors) {
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(halfW - 2, y0 - 2, 2.5, 9);
      ctx.fillRect(halfW - 2, (y0 + y1) / 2 - 4, 2.5, 9);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.fillRect(halfW - 1.5, y0 + 2.2, 1.6, 0.8);
      ctx.fillRect(halfW - 1.5, (y0 + y1) / 2 + 0.2, 1.6, 0.8);
    }
  };

  // Rear trailer + flexing pleated accordion joint (MAN Körüklü)
  if (isArtic) {
    const bellowsShift = -tilt * 10;
    // Articulated rear trailer (slight counter-rotation while steering)
    ctx.save();
    ctx.translate(bellowsShift * 0.5, 11);
    ctx.rotate(-tilt * 0.35);
    // Rear wheels peeking
    ctx.fillStyle = '#020617';
    ctx.fillRect(-halfW - 1.2, 23, 2, 9); ctx.fillRect(halfW - 0.8, 23, 2, 9);
    // Trailer shell
    ctx.fillStyle = skinCfg.body;
    ctx.beginPath(); ctx.roundRect(-halfW, 4, busW, 37, [2, 2, 4.5, 4.5]); ctx.fill();
    // Side stripe on trailer
    ctx.fillStyle = skinCfg.stripe;
    ctx.fillRect(-halfW, 4, 3.5, 34); ctx.fillRect(halfW - 3.5, 4, 3.5, 34);
    drawSideWindows(7, 34, false);
    // Trailer roof deck
    ctx.fillStyle = skinCfg.roof;
    ctx.beginPath(); ctx.roundRect(-halfW + 3.5, 6, busW - 7, 31, 3); ctx.fill();
    // Trailer AC unit with twin fan grilles
    ctx.fillStyle = skinCfg.ac || '#CBD5E1';
    ctx.beginPath(); ctx.roundRect(-10, 12, 20, 15, 3); ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.beginPath(); ctx.arc(-4.5, 19.5, 3.6, 0, Math.PI * 2); ctx.arc(4.5, 19.5, 3.6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#94A3B8'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.arc(-4.5, 19.5, 2, 0, Math.PI * 2); ctx.arc(4.5, 19.5, 2, 0, Math.PI * 2); ctx.stroke();
    // Rear engine louver vents & taillights
    ctx.fillStyle = '#1E293B';
    for (let lv = 0; lv < 3; lv++) ctx.fillRect(-10, 35.5 + lv * 1.6, 20, 0.9);
    ctx.fillStyle = '#EF4444'; ctx.fillRect(-halfW + 3, 39, 6.5, 2.5); ctx.fillRect(halfW - 9.5, 39, 6.5, 2.5);
    ctx.fillStyle = '#F59E0B'; ctx.fillRect(-halfW + 1, 39, 2, 2.5); ctx.fillRect(halfW - 3, 39, 2, 2.5);
    ctx.restore();

    // Flexible pleated accordion bellows (körük)
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(-halfW + 1 + bellowsShift * 0.15, 5, busW - 2, 11);
    for (let ry = 6.5; ry <= 14.5; ry += 2.6) {
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(-halfW + 1.5 + bellowsShift * ((ry - 5) / 14), ry, busW - 3, 1.3);
      ctx.fillStyle = '#475569';
      ctx.fillRect(-halfW + 2 + bellowsShift * ((ry - 5) / 14), ry + 1.3, busW - 4, 0.7);
    }
  }

  // Main cabin bounds
  const cabTop = frontY;
  const cabBot = isArtic ? 6 : rearY;
  const cabH = cabBot - cabTop;

  // Subtle wheel edges
  ctx.fillStyle = '#020617';
  ctx.fillRect(-halfW - 1.2, cabTop + 14, 2, 9); ctx.fillRect(halfW - 0.8, cabTop + 14, 2, 9);
  if (!isArtic) {
    ctx.fillRect(-halfW - 1.2, cabBot - 20, 2, 9); ctx.fillRect(halfW - 0.8, cabBot - 20, 2, 9);
  }

  // Twin forward-swept municipal bus side mirrors
  ctx.strokeStyle = '#0F172A'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(-halfW + 1, cabTop + 6); ctx.lineTo(-halfW - 4.5, cabTop + 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(halfW - 1, cabTop + 6); ctx.lineTo(halfW + 4.5, cabTop + 2); ctx.stroke();
  ctx.fillStyle = '#0F172A';
  ctx.beginPath(); ctx.roundRect(-halfW - 6.5, cabTop - 1, 3.2, 6, 1.2); ctx.fill();
  ctx.beginPath(); ctx.roundRect(halfW + 3.3, cabTop - 1, 3.2, 6, 1.2); ctx.fill();

  // Main bus chassis body
  ctx.fillStyle = skinCfg.body;
  ctx.beginPath(); ctx.roundRect(-halfW, cabTop, busW, cabH, isArtic ? [5.5, 5.5, 2, 2] : [5.5, 5.5, 4.5, 4.5]); ctx.fill();

  // Side livery accent stripes (e.g. Ankara ÖHO yellow stripe)
  ctx.fillStyle = skinCfg.stripe;
  ctx.fillRect(-halfW, cabTop + 12, busW, 2.2);
  drawSideWindows(cabTop + 15, cabBot - (isArtic ? 4 : 9), true);

  // Panoramic curved front windshield + sheen + wipers
  const wg = ctx.createLinearGradient(-15, cabTop + 1, 15, cabTop + 12);
  wg.addColorStop(0, '#0F172A');
  wg.addColorStop(0.55, '#38BDF8');
  wg.addColorStop(1, '#1E293B');
  ctx.fillStyle = wg;
  ctx.beginPath(); ctx.roundRect(-halfW + 2.5, cabTop + 1.5, busW - 5, 10.5, [4, 4, 1.5, 1.5]); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath(); ctx.moveTo(-10, cabTop + 2.5); ctx.lineTo(-4, cabTop + 2.5); ctx.lineTo(-9, cabTop + 11); ctx.lineTo(-13, cabTop + 11); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,0.75)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(-9, cabTop + 11.2); ctx.lineTo(-2, cabTop + 7.2); ctx.moveTo(2, cabTop + 11.2); ctx.lineTo(9, cabTop + 7.2); ctx.stroke();

  // Glowing amber/emerald LED hat tabelası (destination board) above windshield
  ctx.fillStyle = '#020617';
  ctx.beginPath(); ctx.roundRect(-11, cabTop - 0.5, 22, 4.8, 1.2); ctx.fill();
  ctx.fillStyle = skinCfg.led || '#FBBF24';
  ctx.font = '900 4px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(routeTxt, 0, cabTop + 2.1);

  // Front corner LED headlights & amber turn markers
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(-halfW + 3, cabTop, 6, 2); ctx.fillRect(halfW - 9, cabTop, 6, 2);
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(-halfW + 0.8, cabTop + 0.5, 2, 2); ctx.fillRect(halfW - 2.8, cabTop + 0.5, 2, 2);

  // Elevated white/light roof deck
  const roofY = cabTop + 13.5;
  const roofH = cabBot - roofY - (isArtic ? 3 : 7);
  ctx.fillStyle = skinCfg.roof;
  ctx.beginPath(); ctx.roundRect(-halfW + 3.5, roofY, busW - 7, roofH, 3); ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,0.14)'; ctx.lineWidth = 0.8;
  ctx.stroke();

  if (isArtic) {
    // CNG tank fairing pod on MAN Körüklü front cabin
    ctx.fillStyle = skinCfg.ac || '#CBD5E1';
    ctx.beginPath(); ctx.roundRect(-10, roofY + 3, 20, roofH - 7, 4); ctx.fill();
    ctx.fillStyle = '#64748B';
    ctx.fillRect(-7, roofY + 6, 14, 1.4); ctx.fillRect(-7, roofY + 9.5, 14, 1.4);
    ctx.fillStyle = '#1D4ED8';
    ctx.font = '900 6.5px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('MAN', 0, roofY + roofH * 0.62);
  } else if (skinCfg.eco) {
    // Twin dark battery pods on Electric bus roof + lightning badge
    ctx.fillStyle = '#1E293B';
    ctx.beginPath(); ctx.roundRect(-11, roofY + 4, 22, 16, 3); ctx.fill();
    ctx.beginPath(); ctx.roundRect(-11, roofY + 24, 22, 14, 3); ctx.fill();
    ctx.strokeStyle = '#34D399'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(-11, roofY + 4, 22, 16, 3); ctx.stroke();
    ctx.fillStyle = '#34D399';
    ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('⚡', 0, roofY + 12.5);
    // Rear AC fan
    ctx.fillStyle = '#334155';
    ctx.beginPath(); ctx.arc(-4.5, roofY + 31, 3.2, 0, Math.PI * 2); ctx.arc(4.5, roofY + 31, 3.2, 0, Math.PI * 2); ctx.fill();
  } else {
    // Standard municipal bus: front emergency hatch + central dual-fan AC unit + rear hatch + stripe text
    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(-5.5, roofY + 3, 11, 8);
    ctx.fillStyle = skinCfg.roof;
    ctx.fillRect(-4.2, roofY + 4.2, 8.4, 5.6);

    ctx.fillStyle = skinCfg.ac || '#CBD5E1';
    ctx.beginPath(); ctx.roundRect(-11, roofY + 15, 22, 18, 3); ctx.fill();
    ctx.fillStyle = '#334155';
    ctx.beginPath(); ctx.arc(-5, roofY + 24, 4, 0, Math.PI * 2); ctx.arc(5, roofY + 24, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#94A3B8'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.arc(-5, roofY + 24, 2.1, 0, Math.PI * 2); ctx.arc(5, roofY + 24, 2.1, 0, Math.PI * 2); ctx.stroke();

    ctx.fillStyle = skinCfg.body;
    ctx.font = '900 6.5px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(skinCfg.label === 'ÖHO' ? 'ÖHO' : 'EGO', 0, roofY + roofH - 13);

    ctx.fillStyle = '#94A3B8';
    ctx.fillRect(-5.5, roofY + roofH - 9, 11, 7);
    ctx.fillStyle = skinCfg.roof;
    ctx.fillRect(-4.2, roofY + roofH - 7.8, 8.4, 4.6);
  }

  // Rear engine deck & brake lights (for solo/electric/oho buses)
  if (!isArtic) {
    ctx.fillStyle = '#1E293B';
    for (let lv = 0; lv < 3; lv++) ctx.fillRect(-10, cabBot - 6 + lv * 1.6, 20, 0.9);
    ctx.fillStyle = '#EF4444'; ctx.fillRect(-halfW + 3, cabBot - 2.6, 6.5, 2.4); ctx.fillRect(halfW - 9.5, cabBot - 2.6, 6.5, 2.4);
    ctx.fillStyle = '#F59E0B'; ctx.fillRect(-halfW + 1, cabBot - 2.6, 2, 2.4); ctx.fillRect(halfW - 3, cabBot - 2.6, 2, 2.4);
  }

  // Elongated shield barrier hugging the whole bus
  if (_gShield) {
    ctx.strokeStyle = 'rgba(56,189,248,0.92)';
    ctx.lineWidth = 2.8;
    ctx.fillStyle = 'rgba(56,189,248,0.13)';
    ctx.beginPath(); ctx.roundRect(-halfW - 7, frontY - 6, busW + 14, totalLen + 12, 16);
    ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}

function loopBusGame(ts) {
  if (!_gRunning || _gPaused) return;
  const cv = document.getElementById('busGameCanvas');
  if (!cv) { stopBusGame(); return; }
  const ctx = cv.getContext('2d');
  const W = 340, H = 380, laneW = 90, roadX = (W - laneW * 3) / 2;
  const laneCenter = (l) => roadX + l * laneW + laneW / 2;

  const dt = Math.min(0.05, Math.max(0.008, ((ts || performance.now()) - _gLastTs) / 1000));
  _gLastTs = ts || performance.now();

  const district = getGameDistrict();
  const skinCfg = GAME_SKINS[_gSkin] || GAME_SKINS.solo;
  const mult = _gTurbo > 0 ? 1.38 : 1.0;

  // Update speed & timers
  _gSpeed = Math.min(430, _gSpeed + 8.5 * dt);
  const curSpd = _gSpeed * mult;
  _gDashY = (_gDashY + curSpd * dt * 1.15) % 46;

  const prevX = _gX;
  _gX += (laneCenter(_gLane) - _gX) * Math.min(1, dt * 16);
  const tilt = Math.max(-0.22, Math.min(0.22, ((_gX - prevX) / Math.max(0.01, dt)) * 0.00055));

  if (_gInvuln > 0) _gInvuln = Math.max(0, _gInvuln - dt);
  if (_gShake > 0) _gShake = Math.max(0, _gShake - dt * 2.8);
  if (_gMagnet > 0) _gMagnet = Math.max(0, _gMagnet - dt);
  if (_gTurbo > 0) _gTurbo = Math.max(0, _gTurbo - dt);
  if (_gComboTimer > 0) {
    _gComboTimer -= dt;
    if (_gComboTimer <= 0) _gCombo = 1;
  }

  // Spawn obstacles, coins & power-ups (never block all 3 lanes simultaneously)
  _gSpawnCd -= dt;
  if (_gSpawnCd <= 0) {
    const occupiedNearTop = new Set(_gItems.filter(it => it.y < 90 && (it.kind === 'car' || it.kind === 'cone')).map(it => it.lane));
    const lane = Math.floor(Math.random() * 3);
    const r = Math.random();
    let kind = 'coin';
    if (r < 0.50 && occupiedNearTop.size < 2) kind = Math.random() < 0.62 ? 'car' : 'cone';
    else if (r < 0.80) kind = 'coin';
    else if (r < 0.88) kind = 'star';
    else if (r < 0.925) kind = 'shield';
    else if (r < 0.96) kind = 'magnet';
    else if (r < 0.985) kind = 'turbo';
    else kind = 'heart';
    _gItems.push({
      lane, x: laneCenter(lane), y: -38, kind, nearMissed: false,
      color: ['#2563EB', '#EAB308', '#64748B', '#059669', '#DC2626'][Math.floor(Math.random() * 5)]
    });
    _gSpawnCd = Math.max(0.36, 0.92 - (_gSpeed / 650));
  }

  ctx.save();
  if (_gShake > 0) {
    const mag = _gShake * 6;
    ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
  }

  // Draw District Background & Road
  ctx.fillStyle = district.shoulder;
  ctx.fillRect(0, 0, W, H);
  // Animated roadside scenery (trees / street lamps)
  for (let y = -46; y < H + 46; y += 92) {
    const sy = y + (_gDashY * 1.0);
    ctx.fillStyle = district.night ? '#334155' : district.tree;
    ctx.beginPath(); ctx.arc(14, sy, 8, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(W - 14, sy + 36, 8, 0, Math.PI * 2); ctx.fill();
    if (district.night) {
      ctx.fillStyle = 'rgba(253,224,71,0.45)';
      ctx.beginPath(); ctx.arc(14, sy, 14, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(W - 14, sy + 36, 14, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Alternating Ankara curbs
  for (let y = -46; y < H + 46; y += 23) {
    const sy = y + (_gDashY % 46);
    ctx.fillStyle = (Math.floor((y + 46) / 23) % 2 === 0) ? district.curbA : district.curbB;
    ctx.fillRect(roadX - 9, sy, 9, 23);
    ctx.fillRect(roadX + laneW * 3, sy, 9, 23);
  }
  // Asphalt
  ctx.fillStyle = district.road;
  ctx.fillRect(roadX, 0, laneW * 3, H);
  // Lane dashes
  ctx.fillStyle = _gTurbo > 0 ? 'rgba(250,204,21,0.75)' : 'rgba(255,255,255,0.42)';
  for (let l = 1; l <= 2; l++) {
    const lx = roadX + l * laneW - 2;
    for (let y = -46; y < H + 46; y += 46) ctx.fillRect(lx, y + _gDashY, 4, 22);
  }

  const px = _gX, py = H - 76;

  // Update & Draw Items
  const keep = [];
  let died = false;
  for (const it of _gItems) {
    const speedFactor = it.kind === 'car' ? 1.15 : 1.0;
    it.y += curSpd * dt * speedFactor;

    // Magnet pulls coins & stars smoothly to player bus
    if (_gMagnet > 0 && (it.kind === 'coin' || it.kind === 'star')) {
      const md = Math.hypot(px - it.x, py - it.y);
      if (md < 145) {
        it.x += (px - it.x) * Math.min(1, dt * 10);
        it.y += (py - it.y) * Math.min(1, dt * 7);
      }
    }
    const ix = it.x, iy = it.y;

    if (it.kind === 'car') {
      // Compact passenger sedan (clearly smaller than the municipal bus)
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.beginPath(); ctx.roundRect(ix - 14, iy - 19, 28, 42, 7); ctx.fill();
      ctx.fillStyle = it.color;
      ctx.beginPath(); ctx.roundRect(ix - 14, iy - 21, 28, 42, 7); ctx.fill();
      // Windshield & rear glass
      ctx.fillStyle = '#0F172A';
      ctx.beginPath(); ctx.roundRect(ix - 11, iy - 11, 22, 8, 2.5); ctx.fill();
      ctx.beginPath(); ctx.roundRect(ix - 10, iy + 6, 20, 6, 2); ctx.fill();
      // Roof panel
      ctx.fillStyle = 'rgba(255,255,255,0.26)';
      ctx.beginPath(); ctx.roundRect(ix - 10, iy - 4, 20, 10, 2.5); ctx.fill();
      // Headlights & taillights
      ctx.fillStyle = '#FEF08A'; ctx.fillRect(ix - 11, iy - 21, 5, 2.5); ctx.fillRect(ix + 6, iy - 21, 5, 2.5);
      ctx.fillStyle = '#EF4444'; ctx.fillRect(ix - 11, iy + 18.5, 6, 2.5); ctx.fillRect(ix + 5, iy + 18.5, 6, 2.5);
    } else if (it.kind === 'cone') {
      ctx.fillStyle = '#F97316';
      ctx.beginPath(); ctx.moveTo(ix, iy - 16); ctx.lineTo(ix - 13, iy + 12); ctx.lineTo(ix + 13, iy + 12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#FFFFFF'; ctx.fillRect(ix - 6, iy - 2, 12, 4);
    } else if (it.kind === 'coin') {
      ctx.fillStyle = '#FACC15'; ctx.beginPath(); ctx.arc(ix, iy, 11, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#92400E'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#78350F'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('₺', ix, iy + 0.5);
    } else {
      const meta = {
        star: { bg: '#10B981', fg: '#ECFDF5', ch: '★' },
        shield: { bg: '#0EA5E9', fg: '#FFFFFF', ch: '🛡' },
        magnet: { bg: '#F59E0B', fg: '#FFFFFF', ch: '🧲' },
        turbo: { bg: '#8B5CF6', fg: '#FFFFFF', ch: '⚡' },
        heart: { bg: '#F43F5E', fg: '#FFFFFF', ch: '❤' }
      }[it.kind];
      ctx.fillStyle = meta.bg; ctx.beginPath(); ctx.arc(ix, iy, 13, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.8; ctx.stroke();
      ctx.fillStyle = meta.fg; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(meta.ch, ix, iy + 0.5);
    }

    const dx = Math.abs(ix - px), dy = Math.abs(iy - py);
    if (it.kind === 'car' || it.kind === 'cone') {
      if (dx < 25 && dy < 40) {
        if (_gShield) {
          _gShield = false;
          _gInvuln = 0.8;
          _gShake = 0.5;
          spawnGameParticles(ix, iy, '#38BDF8', 14);
          spawnGamePopup(px, py - 34, 'Kalkan!', '#7DD3FC');
          playGameSfx('power');
          continue;
        } else if (_gInvuln <= 0) {
          _gLives--;
          _gCombo = 1;
          _gComboTimer = 0;
          _gInvuln = 1.4;
          _gShake = 1.0;
          spawnGameParticles(px, py - 10, '#FB923C', 16);
          playGameSfx('hit');
          try { if (window.AndroidBridge?.vibratePattern) window.AndroidBridge.vibratePattern('0,130'); else if (navigator.vibrate) navigator.vibrate(130); } catch {}
          if (_gLives <= 0) died = true;
          continue;
        }
      } else if (!it.nearMissed && it.y > py + 28 && Math.abs(ix - px) < 98 && Math.abs(ix - px) >= 25) {
        it.nearMissed = true;
        _gScore += 15 * _gCombo * (_gTurbo > 0 ? 2 : 1);
        spawnGamePopup(px, py - 44, `Sıyırdı! +${15 * _gCombo}`, '#86EFAC');
        playGameSfx('miss');
      }
    } else if (dx < 30 && dy < 42) {
      if (it.kind === 'coin' || it.kind === 'star') {
        _gComboTimer = 3.2;
        _gCombo = Math.min(4, _gCombo + (it.kind === 'star' ? 1 : 0));
        if (_gCombo > _gMaxCombo) _gMaxCombo = _gCombo;
        const base = it.kind === 'star' ? 25 : 10;
        const gain = base * _gCombo * (_gTurbo > 0 ? 2 : 1);
        _gScore += gain;
        if (it.kind === 'coin') { _gCoinsRun++; _gTotalCoins++; }
        spawnGameParticles(ix, iy, it.kind === 'star' ? '#34D399' : '#FACC15', 10);
        spawnGamePopup(ix, iy - 12, `+${gain}`, it.kind === 'star' ? '#6EE7B7' : '#FDE047');
        playGameSfx('coin');
      } else if (it.kind === 'shield') {
        _gShield = true; spawnGamePopup(ix, iy - 12, 'Kalkan!', '#7DD3FC'); spawnGameParticles(ix, iy, '#38BDF8', 12); playGameSfx('power');
      } else if (it.kind === 'magnet') {
        _gMagnet = 6.0; spawnGamePopup(ix, iy - 12, 'Mıknatıs!', '#FCD34D'); spawnGameParticles(ix, iy, '#F59E0B', 12); playGameSfx('power');
      } else if (it.kind === 'turbo') {
        _gTurbo = 5.0; spawnGamePopup(ix, iy - 12, '2× Turbo!', '#C4B5FD'); spawnGameParticles(ix, iy, '#A78BFA', 14); playGameSfx('power');
      } else if (it.kind === 'heart') {
        _gLives = Math.min(3, _gLives + 1); spawnGamePopup(ix, iy - 12, '+1 Can!', '#FDA4AF'); spawnGameParticles(ix, iy, '#FB7185', 12); playGameSfx('power');
      }
      continue;
    }
    if (iy < H + 50) keep.push(it);
  }
  _gItems = keep;

  // Draw Player Bus (blink when invulnerable)
  if (_gInvuln <= 0 || Math.floor(_gInvuln * 12) % 2 === 0) {
    drawPlayerBus(ctx, px, py, tilt, skinCfg, district.night);
  }

  // Particles
  const keepP = [];
  for (const p of _gParticles) {
    p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
    if (p.life > 0) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      keepP.push(p);
    }
  }
  ctx.globalAlpha = 1;
  _gParticles = keepP;

  // Floating Popups
  const keepPop = [];
  ctx.font = 'bold 12px Inter, sans-serif'; ctx.textAlign = 'center';
  for (const pop of _gPopups) {
    pop.y -= 36 * dt; pop.life -= dt;
    if (pop.life > 0) {
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.fillStyle = '#020617'; ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
      ctx.fillStyle = pop.color; ctx.fillText(pop.text, pop.x, pop.y);
      keepPop.push(pop);
    }
  }
  ctx.globalAlpha = 1;
  _gPopups = keepPop;

  ctx.restore();

  if (died) {
    stopBusGame();
    const finalSc = Math.floor(_gScore);
    if (finalSc > _gBest) { _gBest = finalSc; try { localStorage.setItem(GAME_HI_KEY, String(_gBest)); } catch {} }
    try { localStorage.setItem(GAME_COINS_KEY, String(_gTotalCoins)); } catch {}
    syncGameHudDOM();
    document.getElementById('gameOverScore').textContent = String(finalSc);
    document.getElementById('gameOverBest').textContent = String(_gBest);
    document.getElementById('gameOverCoins').textContent = String(_gCoinsRun);
    document.getElementById('gameOverCombo').textContent = `x${_gMaxCombo}`;
    document.getElementById('gameOverDistrict').textContent = getGameDistrict().name;
    document.getElementById('gameOverOverlay').classList.remove('hidden');
    return;
  }

  _gScore += dt * 4.5 * (_gTurbo > 0 ? 2 : 1);
  if (Math.floor(_gScore) % 5 === 0) updateGameTrackerHud();
  syncGameHudDOM();
  _gRaf = requestAnimationFrame(loopBusGame);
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
  const gb = document.getElementById('statsGameBest'); if (gb) gb.textContent = String(_gBest || 0);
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
      { key: 'M4', color: '#0284C7' },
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
const APP_VERSION = '6.0.6';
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
  if (hdrBtn) {
    const has = Boolean(bannerShow || showInstall);
    document.getElementById('headerUpdateDot')?.classList.toggle('hidden', !has);
    hdrBtn.classList.toggle('text-emerald-600', has);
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
  syncWidgetFavorites();
  const hb = document.getElementById('headerUpdateBtn');
  if (hb && isAndroidApp()) {
    hb.classList.remove('hidden'); hb.classList.add('flex');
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
    if (Date.now() - lastTs > 6 * 3600 * 1000) {
      setTimeout(() => checkForAppUpdate(true), 3500);
    }
  }
}

