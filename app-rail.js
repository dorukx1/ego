// =========================================================================
// 7. UNIFIED ANKARA RAIL ENGINE (METRO M1-M3, KEÇİÖREN M4, ANKARAY A1, BAŞKENTRAY B1)
// =========================================================================
function parseMin(val) { if (typeof val === 'number') return val; const [h, m] = String(val).split(':').map(Number); return (h || 0) * 60 + (m || 0); }
function formatMinHHMM(minVal) { const m = ((Math.floor(minVal) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }

const RAIL_THEMES = {
  M1: { badge: 'Ankara Metrosu (M1-M2-M3) • Resmî EGO Tarifesi', sprite: () => METRO_SPRITE_URI, catenary: false, lineCol: '#E11D48', dirCols: ['#E11D48', '#2563EB'], mapTitle: 'M1-M2-M3 Koru – OSB-Törekent Metro Hattı' },
  M4: { badge: 'Keçiören Metrosu (M4) • Resmî EGO Tarifesi', sprite: () => METRO_M4_SPRITE_URI, catenary: false, lineCol: '#E11D48', dirCols: ['#E11D48', '#2563EB'], mapTitle: 'M4 Kızılay – Şehitler (Keçiören) Metro Hattı' },
  A1: { badge: 'Ankaray (A1) • Resmî EGO Tarifesi', sprite: () => ANKARAY_SPRITE_URI, catenary: false, lineCol: '#EA580C', dirCols: ['#059669', '#EA580C'], mapTitle: 'A1 AŞTİ – Dikimevi Ankaray Hattı' },
  B1: { badge: 'Başkentray (B1) • TCDD Resmî Tarife', sprite: () => TRAIN_SPRITE_URI, catenary: true, lineCol: '#2563EB', dirCols: ['#1D4ED8', '#C8102E'], mapTitle: 'B1 Sincan – Kayaş Başkentray Hattı' }
};

function getRailSystemSpec(lineKey = state.railLine) {
  if (lineKey === 'B1') {
    const revSt = [...TRAIN_STATIONS].reverse().map(s => ({ c: String(s.id), n: s.name, la: s.lat, lo: s.lng, o: s.ks, tr: s.transfers.map(t => ({ t, s: t === 'M1' ? 'M1' : (t === 'M4' ? 'M4' : (t === 'A1' ? 'A1' : null)), c: t === 'M1' ? 'M2' : (t === 'M4' ? 'M410' : (t === 'A1' ? 'A5' : null)) })) }));
    const fwdSt = TRAIN_STATIONS.map(s => ({ c: String(s.id), n: s.name, la: s.lat, lo: s.lng, o: s.sk, tr: s.transfers.map(t => ({ t, s: t === 'M1' ? 'M1' : (t === 'M4' ? 'M4' : (t === 'A1' ? 'A1' : null)), c: t === 'M1' ? 'M2' : (t === 'M4' ? 'M410' : (t === 'A1' ? 'A5' : null)) })) }));
    const packB1 = (arr) => arr.map(m => m * 100);
    return {
      id: 'B1', name: 'Başkentray', sub: 'Sincan ⇄ Kayaş',
      canonical: fwdSt,
      dirs: [
        { id: 'B1-S', from: 'Kayaş', to: 'Sincan', st: revSt, wd: packB1(WEEKDAY_DEPS), sat: packB1(WEEKEND_DEPS), sun: packB1(WEEKEND_DEPS) },
        { id: 'B1-K', from: 'Sincan', to: 'Kayaş', st: fwdSt, wd: packB1(WEEKDAY_DEPS), sat: packB1(WEEKEND_DEPS), sun: packB1(WEEKEND_DEPS) }
      ]
    };
  }
  const sys = RAIL_DATA[lineKey];
  const orderedDirs = (lineKey === 'M1' || lineKey === 'A1') ? [sys.dirs[1], sys.dirs[0]] : sys.dirs;
  return { id: sys.id, name: sys.name, sub: sys.sub, canonical: sys.dirs[0].st, dirs: orderedDirs };
}

function getRailDayLabel(dayKey = state.railDay, lineKey = state.railLine) {
  if (lineKey === 'B1') return dayKey === 'wd' ? 'Hafta İçi' : 'Hafta Sonu';
  return dayKey === 'sat' ? 'Cumartesi' : (dayKey === 'sun' ? 'Pazar' : 'Hafta İçi');
}

function cycleRailDay() {
  if (state.railLine === 'B1') {
    state.railDay = state.railDay === 'wd' ? 'sat' : 'wd';
  } else {
    state.railDay = state.railDay === 'wd' ? 'sat' : (state.railDay === 'sat' ? 'sun' : 'wd');
  }
  state.trainIsWeekend = state.railDay !== 'wd';
}

function getActiveRailStationCode(lineKey = state.railLine) {
  const spec = getRailSystemSpec(lineKey);
  const saved = String(state.railStByLine[lineKey] ?? '');
  if (spec.canonical.some(s => s.c === saved)) return saved;
  const def = spec.canonical[Math.floor(spec.canonical.length / 2)].c;
  state.railStByLine[lineKey] = def;
  return def;
}

function setActiveRailStationCode(code, lineKey = state.railLine) {
  state.railStByLine[lineKey] = String(code);
  if (lineKey === 'B1') state.trainStationId = Number(code);
  try {
    localStorage.setItem('au_rail_stations', JSON.stringify(state.railStByLine));
    if (lineKey === 'B1') localStorage.setItem('au_train_station', String(code));
  } catch {}
}

function saveRailFavs() {
  try { localStorage.setItem('au_rail_favs', JSON.stringify(state.railFavsByLine)); } catch {}
}

// Compute exact arrival times at station `stCode` on `lineKey` in direction `dirIdx` (0 or 1)
function getStationArrivalsForDir(lineKey, dirIdx, stCode, dayKey) {
  const spec = getRailSystemSpec(lineKey);
  const dirObj = spec.dirs[dirIdx] || spec.dirs[0];
  const stIdx = dirObj.st.findIndex(s => s.c === String(stCode));
  if (stIdx < 0) return [];
  const targetOff = dirObj.st[stIdx].o;
  const rawTrips = dirObj[dayKey] || dirObj.wd || [];
  const mins = [];
  for (let i = 0; i < rawTrips.length; i++) {
    const v = rawTrips[i];
    const depM = Math.floor(v / 100);
    const startIdx = v % 100;
    if (startIdx <= stIdx) {
      const startOff = dirObj.st[startIdx] ? dirObj.st[startIdx].o : 0;
      mins.push(depM + (targetOff - startOff));
    }
  }
  mins.sort((a, b) => a - b);
  return mins;
}

function getNextRailForStation(lineKey, stCode, dirIdx, nowMin, dayKey = state.railDay) {
  const arrMins = getStationArrivalsForDir(lineKey, dirIdx, stCode, dayKey);
  const out = [];
  if (nowMin < 130) {
    for (const arrM of arrMins) {
      const shifted = arrM - 1440;
      const diffSec = Math.round((shifted - nowMin) * 60);
      if (diffSec >= -15) out.push({ arrMin: shifted, arrStr: formatMinHHMM(shifted), diffSec: Math.max(0, diffSec), isTomorrow: false });
    }
  }
  for (const arrM of arrMins) {
    const diffSec = Math.round((arrM - nowMin) * 60);
    if (diffSec >= -15) {
      out.push({ arrMin: arrM, arrStr: formatMinHHMM(arrM), diffSec: Math.max(0, diffSec), isTomorrow: false });
      if (out.length >= 3) break;
    }
  }
  if (out.length < 3) {
    for (const arrM of arrMins) {
      const tom = arrM + 1440;
      out.push({ arrMin: tom, arrStr: formatMinHHMM(tom), diffSec: Math.max(0, Math.round((tom - nowMin) * 60)), isTomorrow: true });
      if (out.length >= 3) break;
    }
  }
  return out.slice(0, 3);
}

function getActiveRailTrains(lineKey, nowMin, dayKey = state.railDay) {
  const spec = getRailSystemSpec(lineKey);
  const active = [];
  spec.dirs.forEach((dirObj, dirIdx) => {
    const totalDur = Math.max(1, dirObj.st[dirObj.st.length - 1].o);
    const rawTrips = dirObj[dayKey] || dirObj.wd || [];
    rawTrips.forEach(v => {
      const depM = Math.floor(v / 100), startIdx = v % 100;
      const startOff = dirObj.st[startIdx] ? dirObj.st[startIdx].o : 0;
      const remDur = totalDur - startOff;
      if (remDur <= 0) return;
      let el = nowMin - depM;
      if (el < 0 && nowMin < 120) el = nowMin - (depM - 1440);
      if (el >= 0 && el <= remDur) {
        const curOff = startOff + el;
        // Find exact station segment along dirObj.st
        let sIdx = 0, frac = 0;
        for (let i = 0; i < dirObj.st.length - 1; i++) {
          if (curOff >= dirObj.st[i].o && curOff <= dirObj.st[i + 1].o) {
            sIdx = i;
            frac = (curOff - dirObj.st[i].o) / Math.max(0.5, dirObj.st[i + 1].o - dirObj.st[i].o);
            break;
          }
        }
        const a = dirObj.st[sIdx], b = dirObj.st[Math.min(dirObj.st.length - 1, sIdx + 1)];
        active.push({
          dirIdx,
          lat: a.la + (b.la - a.la) * frac,
          lng: a.lo + (b.lo - a.lo) * frac
        });
      }
    });
  });
  return active;
}

function populateRailSelects() {
  const spec = getRailSystemSpec(state.railLine);
  const stCode = getActiveRailStationCode(state.railLine);
  const opts = spec.canonical.map(s => `<option value="${escHtml(s.c)}">${escHtml(s.n)}</option>`).join('');
  ['trainStationSelect', 'tripFromSel', 'tripToSel'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = opts;
  });
  const pair = state.railTripByLine[state.railLine] || [spec.canonical[0].c, spec.canonical[spec.canonical.length - 1].c];
  if (!spec.canonical.some(s => s.c === String(pair[0]))) pair[0] = spec.canonical[0].c;
  if (!spec.canonical.some(s => s.c === String(pair[1])) || pair[1] === pair[0]) pair[1] = spec.canonical[spec.canonical.length - 1].c;
  state.railTripByLine[state.railLine] = pair;
  document.getElementById('trainStationSelect').value = stCode;
  document.getElementById('tripFromSel').value = String(pair[0]);
  document.getElementById('tripToSel').value = String(pair[1]);
}

function selectRailSystem(lineKey, optionalStationCode = null) {
  if (!['B1', 'M1', 'M4', 'A1'].includes(lineKey)) return;
  hapticTap('light');
  state.railLine = lineKey;
  try { localStorage.setItem('au_rail_line', lineKey); } catch {}
  if (optionalStationCode) setActiveRailStationCode(optionalStationCode, lineKey);
  globalMapView.zoom = 1; globalMapView.panX = 0; globalMapView.panY = 0;
  const zBtn = document.getElementById('trainZoomResetBtn'); if (zBtn) zBtn.textContent = '1.0x';
  populateRailSelects();
  renderTrainView();
  syncActiveSceneVideos();
}

const globalMapView = { zoom: 1, panX: 0, panY: 0, stationPoints: [] };
function clampGlobalPan(W, H) {
  const maxX = Math.max(0, (W * globalMapView.zoom - W) / 2 + 56), maxY = Math.max(0, (H * globalMapView.zoom - H) / 2 + 56);
  globalMapView.panX = Math.max(-maxX, Math.min(maxX, globalMapView.panX));
  globalMapView.panY = Math.max(-maxY, Math.min(maxY, globalMapView.panY));
}
function setGlobalMapZoom(nextZoom) {
  globalMapView.zoom = Math.max(1, Math.min(4.8, nextZoom));
  if (globalMapView.zoom <= 1.01) { globalMapView.zoom = 1; globalMapView.panX = 0; globalMapView.panY = 0; }
  const zBtn = document.getElementById('trainZoomResetBtn'); if (zBtn) zBtn.textContent = `${globalMapView.zoom.toFixed(1)}x`;
  const t = getAnkaraTimeParts(); drawTrainGlobalCanvas(t.h * 60 + t.m + t.s / 60);
}

function drawTrainGlobalCanvas(nowMin) {
  const canvas = document.getElementById('trainGlobalCanvas'); if (!canvas) return;
  const dpr = window.devicePixelRatio || 1, rect = canvas.getBoundingClientRect(); if (!rect.width) return;
  if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
    canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
  }
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const W = rect.width, H = rect.height, isDark = isDarkTheme(state.theme);
  clampGlobalPan(W, H);

  ctx.fillStyle = isDark ? '#0B1221' : '#F8FAFC'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.07)' : 'rgba(15,23,42,0.045)'; ctx.lineWidth = 1;
  for (let gx = 32; gx < W; gx += 42) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke(); }
  for (let gy = 32; gy < H; gy += 42) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke(); }

  // Compute geographic bounds focused cleanly on active rail line (with full network visible around it!)
  const activeSpec = getRailSystemSpec(state.railLine);
  let minLa = Infinity, maxLa = -Infinity, minLo = Infinity, maxLo = -Infinity;
  activeSpec.canonical.forEach(s => {
    if (s.la < minLa) minLa = s.la; if (s.la > maxLa) maxLa = s.la;
    if (s.lo < minLo) minLo = s.lo; if (s.lo > maxLo) maxLo = s.lo;
  });
  const padLa = Math.max(0.014, (maxLa - minLa) * 0.18), padLo = Math.max(0.02, (maxLo - minLo) * 0.14);
  minLa -= padLa; maxLa += padLa; minLo -= padLo; maxLo += padLo;

  const z = globalMapView.zoom;
  const proj = (lat, lng) => [
    (22 + ((lng - minLo) / Math.max(0.01, maxLo - minLo)) * (W - 44) - W / 2) * z + W / 2 + globalMapView.panX,
    (H - 24 - ((lat - minLa) / Math.max(0.01, maxLa - minLa)) * (H - 48) - H / 2) * z + H / 2 + globalMapView.panY
  ];

  // 1. Draw other Ankara rail lines in subtle background context so transfers are clear!
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ['B1', 'M1', 'M4', 'A1'].forEach(lk => {
    if (lk === state.railLine) return;
    const sp = getRailSystemSpec(lk);
    ctx.strokeStyle = RAIL_THEMES[lk].lineCol;
    ctx.globalAlpha = isDark ? 0.24 : 0.20;
    ctx.lineWidth = Math.min(5, 2.8 + z * 0.4);
    ctx.beginPath();
    sp.canonical.forEach((s, i) => { const [x, y] = proj(s.la, s.lo); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
    ctx.stroke();
  });
  ctx.globalAlpha = 1;

  // 2. Draw active rail line bold & crisp
  const th = RAIL_THEMES[state.railLine];
  ctx.strokeStyle = isDark ? '#0F172A' : '#FFFFFF';
  ctx.lineWidth = Math.min(12, 7.5 + z * 0.9);
  ctx.beginPath(); activeSpec.canonical.forEach((s, i) => { const [x, y] = proj(s.la, s.lo); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }); ctx.stroke();

  ctx.strokeStyle = th.lineCol;
  ctx.lineWidth = Math.min(7.5, 4.4 + z * 0.65);
  ctx.beginPath(); activeSpec.canonical.forEach((s, i) => { const [x, y] = proj(s.la, s.lo); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }); ctx.stroke();

  const activeStCode = getActiveRailStationCode(state.railLine);
  const nSt = activeSpec.canonical.length;
  const step = nSt > 24 ? 3 : (nSt > 14 ? 2 : 1);
  const showAll = z >= 1.55 || nSt <= 13;
  globalMapView.stationPoints = [];
  const placedBoxes = [], visible = [];
  const overlaps = (b) => placedBoxes.some(p => !(b.x2 < p.x1 || b.x1 > p.x2 || b.y2 < p.y1 || b.y1 > p.y2));

  activeSpec.canonical.forEach((s, idx) => {
    const [x, y] = proj(s.la, s.lo);
    globalMapView.stationPoints.push({ code: s.c, name: s.n, x, y });
    if (x < -40 || x > W + 40 || y < -24 || y > H + 24) return;
    const isSel = s.c === activeStCode, hasTr = Boolean(s.tr && s.tr.length);
    if (isSel) { ctx.fillStyle = th.lineCol + '33'; ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = isSel ? th.lineCol : (hasTr ? '#F59E0B' : (isDark ? '#F8FAFC' : '#0F172A'));
    ctx.beginPath(); ctx.arc(x, y, isSel ? 6.2 : (hasTr ? 4.8 : (showAll ? 3.8 : 3.2)), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = isDark ? '#0B1221' : '#FFFFFF'; ctx.lineWidth = 1.8; ctx.stroke();
    if (showAll || isSel || hasTr || idx === 0 || idx === nSt - 1 || idx % step === 0) visible.push({ s, idx, x, y, isSel, hasTr });
  });

  visible.sort((a, b) => (b.isSel ? 2 : (b.hasTr ? 1 : 0)) - (a.isSel ? 2 : (a.hasTr ? 1 : 0)));
  visible.forEach(({ s, idx, x, y, isSel, hasTr }) => {
    ctx.textAlign = 'center'; ctx.font = isSel ? '800 10.5px Inter, sans-serif' : '700 9px Inter, sans-serif';
    const lbl = s.n;
    const tw = ctx.measureText(lbl).width;
    const cands = (idx % 2 === 0 || isSel) ? [-11, 16, -23, 28] : [16, -11, 28, -23];
    let yOff = null;
    for (const yo of cands) {
      const box = { x1: x - tw / 2 - 4, y1: y + yo - 9, x2: x + tw / 2 + 4, y2: y + yo + 3 };
      if (box.x1 < 2 || box.x2 > W - 2 || box.y1 < 2 || box.y2 > H - 2) continue;
      if (!overlaps(box)) { yOff = yo; placedBoxes.push(box); break; }
    }
    if (yOff === null && !isSel) return;
    const fy = yOff === null ? -11 : yOff;
    ctx.fillStyle = isDark ? 'rgba(11,18,33,0.86)' : 'rgba(248,250,252,0.92)';
    ctx.fillRect(x - tw / 2 - 3, y + fy - 9, tw + 6, 12);
    ctx.fillStyle = isSel ? th.lineCol : (isDark ? '#E2E8F0' : '#0F172A');
    ctx.fillText(lbl, x, y + fy);
  });

  const trains = getActiveRailTrains(state.railLine, nowMin);
  const titleEl = document.getElementById('trainMapTitle'); if (titleEl) titleEl.textContent = th.mapTitle;
  document.getElementById('trainActiveCount').textContent = `${trains.length} aktif tren • Diğer hatlar arka planda`;
  const d0Name = activeSpec.dirs[0].to, d1Name = activeSpec.dirs[1].to;
  const legEl = document.getElementById('trainMapLegend');
  if (legEl) legEl.textContent = `● ${d0Name} Yönü • ● ${d1Name} Yönü`;

  trains.forEach(tr => {
    const [x, y] = proj(tr.lat, tr.lng);
    ctx.fillStyle = th.dirCols[tr.dirIdx] || th.lineCol;
    ctx.beginPath(); ctx.arc(x, y, Math.min(9, 6.4 + z * 0.4), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#FFFFFF'; ctx.font = 'bold 8px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(tr.dirIdx === 1 ? '▶' : '◀', x + (tr.dirIdx === 1 ? 0.5 : -0.5), y + 0.5);
    ctx.textBaseline = 'alphabetic';
  });
}

function switchTrainTab(tab, skipHistory = false) {
  const prevSnap = getNavSnapshot();
  const changed = state.trainTab !== tab;
  state.trainTab = tab;
  ['station', 'map', 'trip', 'schedule'].forEach(t => document.getElementById(`train-tab-${t}`).classList.toggle('hidden', t !== tab));
  document.querySelectorAll('.train-nav-btn').forEach(b => {
    const act = b.dataset.trainTab === tab;
    b.classList.toggle('nav-active', act); b.classList.toggle('nav-idle', !act);
  });
  if (tab !== 'station' && typeof stopRailPanoLoop === 'function') stopRailPanoLoop();
  if (changed) {
    hapticTap('light');
    window.scrollTo(0, 0);
    replayAnim(document.getElementById(`train-tab-${tab}`), 'tab-enter', 160);
  }
  renderTrainView();
  syncActiveSceneVideos();
  if (changed && !skipHistory) {
    pushAppBackSnapshot(prevSnap);
    pushNavHistory();
  }
}

function describeRailSegment(nextTr, dirObj, targetStIdx) {
  if (!nextTr) return 'Şu an aktif sefer bekleniyor';
  if (nextTr.isTomorrow) return `Bugün son sefer geçti • İlk tren ${nextTr.arrStr}`;
  const targetSt = dirObj.st[targetStIdx], minAway = nextTr.diffSec / 60;
  const curOff = Math.max(0, targetSt.o - minAway);
  let next = targetSt;
  for (let i = 0; i < dirObj.st.length - 1; i++) {
    if (curOff >= dirObj.st[i].o && curOff <= dirObj.st[i + 1].o) { next = dirObj.st[i + 1]; break; }
  }
  if (curOff <= 0.4) return `Tren ${dirObj.from} istasyonundan yeni kalktı`;
  if (next.c === targetSt.c || minAway <= 2.2) return `Tren perona yaklaşıyor`;
  return `Tren ${next.n} istasyonuna yaklaşıyor`;
}

function renderTrainView() {
  const t = getAnkaraTimeParts(), nowMin = t.h * 60 + t.m + t.s / 60;
  const lk = state.railLine, spec = getRailSystemSpec(lk), th = RAIL_THEMES[lk];
  const stCode = getActiveRailStationCode(lk);
  const canonIdx = Math.max(0, spec.canonical.findIndex(s => s.c === stCode));
  const st = spec.canonical[canonIdx];

  // System switcher active pill + hero theme
  document.querySelectorAll('.rail-sys-btn').forEach(b => {
    const act = b.dataset.railSys === lk;
    b.classList.toggle('seg-active', act); b.classList.toggle('seg-idle', !act);
  });
  const heroCard = document.getElementById('railHeroCard');
  if (heroCard) heroCard.setAttribute('data-rail', lk);
  const heroSubEl = document.getElementById('trainHeroSub');
  if (heroSubEl) heroSubEl.textContent = th.badge;
  document.getElementById('trainHeroName').textContent = st.n;

  const selEl = document.getElementById('trainStationSelect');
  if (selEl.options.length !== spec.canonical.length) populateRailSelects();
  selEl.value = stCode;

  const favList = state.railFavsByLine[lk] || [];
  document.getElementById('trainFavBtn').classList.toggle('train-fav-active', favList.includes(stCode));
  document.getElementById('trainDayToggleBtn').textContent = getRailDayLabel(state.railDay, lk);

  // Direction button titles
  const d0 = spec.dirs[0], d1 = spec.dirs[1];
  document.getElementById('focusDirSincanBtn').textContent = `← ${d0.to} Yönü`;
  document.getElementById('focusDirKayasBtn').textContent = `${d1.to} Yönü →`;
  document.getElementById('schedDirSBtn').textContent = d0.to;
  document.getElementById('schedDirKBtn').textContent = d1.to;

  // Sprite swap for close-up rail map (panoramic stage loads sprites dynamically)
  const sprUri = th.sprite();
  const rImg = document.getElementById('trainRoadSpriteImg');
  if (rImg && rImg.dataset.rail !== lk) { rImg.dataset.rail = lk; rImg.src = sprUri; rImg.alt = spec.name; }

  // Clickable cross-line transfer badges ONLY (no redundant origin duration pills)
  const trBadges = document.getElementById('trainTransferBadges');
  const trList = st.tr || [];
  trBadges.classList.toggle('hidden', trList.length === 0);
  const badgeKey = `${lk}:${stCode}`;
  if (trBadges.dataset.key !== badgeKey) {
    trBadges.dataset.key = badgeKey;
    trBadges.innerHTML = trList.map(tr => tr.s && tr.s !== 'TRAIN'
      ? `<button type="button" data-rail-transfer="${escHtml(tr.s)}" data-rail-tr-st="${escHtml(tr.c || '')}" class="px-2 py-0.5 rounded-full bg-amber-400/30 hover:bg-amber-400/45 text-white text-[10px] font-extrabold transition whitespace-nowrap shrink-0">⇄ ${escHtml(tr.t)} Aktarma</button>`
      : (tr.s === 'TRAIN'
        ? `<button type="button" data-rail-transfer="B1" data-rail-tr-st="${escHtml(tr.c || '13')}" class="px-2 py-0.5 rounded-full bg-amber-400/30 hover:bg-amber-400/45 text-white text-[10px] font-extrabold transition whitespace-nowrap shrink-0">⇄ Başkentray Aktarma</button>`
        : `<span class="px-2 py-0.5 rounded-full bg-white/25 text-white text-[10px] font-extrabold whitespace-nowrap shrink-0">${escHtml(tr.t)} Aktarma</span>`)
    ).join('');
  }

  const tfRib = document.getElementById('trainFavRibbon');
  tfRib.classList.toggle('hidden', favList.length === 0);
  const tfKey = `${lk}|${stCode}|${favList.join(',')}`;
  if (tfRib.dataset.key !== tfKey) {
    tfRib.dataset.key = tfKey;
    tfRib.innerHTML = favList.map(fid => {
      const fs = spec.canonical.find(x => x.c === String(fid)); if (!fs) return '';
      return `<button type="button" data-tfav="${escHtml(fs.c)}" class="px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 transition ${fs.c === stCode ? 'bg-white text-slate-900' : 'bg-white/15 text-white hover:bg-white/25'}">★ ${escHtml(fs.n)}</button>`;
    }).join('');
  }

  if (state.trainTab === 'station') tickTrainStationTab(nowMin, true);
  else if (state.trainTab === 'map') { if (state.trainMapSub === 'global') drawTrainGlobalCanvas(nowMin); else tickTrainCloseMap(nowMin); }
  else if (state.trainTab === 'trip') renderTrainTripCalculator(nowMin);
  else renderTrainScheduleGrid(nowMin);
}

function tickTrainStationTab(nowMin, structural = false) {
  const lk = state.railLine, spec = getRailSystemSpec(lk), th = RAIL_THEMES[lk];
  const stCode = getActiveRailStationCode(lk);
  const dirIdx = state.railDirByLine[lk] ?? 1;
  const isRight = dirIdx === 1;
  const dirObj = spec.dirs[dirIdx] || spec.dirs[0];
  const stIdx = Math.max(0, dirObj.st.findIndex(s => s.c === stCode));
  const st = dirObj.st[stIdx];
  const fCol = th.dirCols[dirIdx] || th.lineCol;
  const fBgSoft = fCol + '20';

  const fList = getNextRailForStation(lk, stCode, dirIdx, nowMin);
  const fNextTr = fList[0];

  if (structural) {
    const btn0 = document.getElementById('focusDirSincanBtn'), btn1 = document.getElementById('focusDirKayasBtn');
    btn0.className = !isRight ? 'py-2 rounded-lg text-xs font-extrabold transition text-white shadow-sm' : 'py-2 rounded-lg text-xs font-extrabold transition text-white/80';
    btn0.style.background = !isRight ? th.dirCols[0] : '';
    btn1.className = isRight ? 'py-2 rounded-lg text-xs font-extrabold transition text-white shadow-sm' : 'py-2 rounded-lg text-xs font-extrabold transition text-white/80';
    btn1.style.background = isRight ? th.dirCols[1] : '';
  }

  let segIdxA = stIdx, segIdxB = stIdx, segFrac = 0.5;
  if (fNextTr && !fNextTr.isTomorrow) {
    const minAway = fNextTr.diffSec / 60;
    const curOff = Math.max(0, st.o - minAway);
    for (let i = 0; i < dirObj.st.length - 1; i++) {
      if (curOff >= dirObj.st[i].o && curOff <= dirObj.st[i + 1].o) {
        segIdxA = i; segIdxB = i + 1;
        segFrac = Math.max(0.12, Math.min(0.88, (curOff - dirObj.st[i].o) / Math.max(0.5, dirObj.st[i + 1].o - dirObj.st[i].o)));
        break;
      }
    }
  }

  const oppIdxEarly = isRight ? 0 : 1;
  const oppObjEarly = spec.dirs[oppIdxEarly] || spec.dirs[0];
  const oppNextEarly = getNextRailForStation(lk, stCode, oppIdxEarly, nowMin)[0];
  const etaHudEl = document.getElementById('trainEtaHud');
  if (etaHudEl && !window._railPano?.animating && !window._railPano?.dragging) {
    etaHudEl.className = isRight ? 'train-eta-hud dir-right' : 'train-eta-hud dir-left';
  }
  if (typeof syncRailPanoramaData === 'function') {
    syncRailPanoramaData({
      lk,
      spec,
      th,
      stName: st.n,
      dirIdx,
      isRight,
      segFrac,
      nextTr: fNextTr,
      oppNext: oppNextEarly,
      d0To: spec.dirs[0].to,
      d1To: spec.dirs[1].to,
      oppTo: oppObjEarly.to,
      catenary: Boolean(th.catenary)
    }, structural);
  }

  const fHudRow = document.getElementById('trainHudSubRow');
  const fHudSub = document.getElementById('trainHudSubLbl'), fHudDot = document.getElementById('trainHudDot'), fLightEta = document.getElementById('trainLightEta');
  if (!fNextTr) {
    if (fHudRow) fHudRow.classList.add('hidden');
    fLightEta.textContent = 'Sefer yok';
  } else if (fNextTr.isTomorrow) {
    if (fHudRow) fHudRow.classList.remove('hidden');
    if (fHudSub) fHudSub.textContent = 'İLK SEFER';
    if (fHudDot) fHudDot.className = 'w-1.5 h-1.5 rounded-full bg-amber-300';
    fLightEta.textContent = fNextTr.arrStr;
  } else if (fNextTr.diffSec <= 20) {
    if (fHudRow) fHudRow.classList.add('hidden');
    fLightEta.textContent = 'Peronda';
  } else {
    if (fHudRow) fHudRow.classList.add('hidden');
    const mm = Math.floor(fNextTr.diffSec / 60), ss = String(fNextTr.diffSec % 60).padStart(2, '0');
    fLightEta.innerHTML = mm > 0 ? `${mm}<span class="train-beam-unit">dk</span> ${ss}<span class="train-beam-unit">sn</span>` : `${fNextTr.diffSec}<span class="train-beam-unit">sn</span>`;
  }

  document.getElementById('trainFocusPillTxt').textContent = fNextTr ? (fNextTr.isTomorrow ? 'İlk Sefer ' + fNextTr.arrStr : 'Varış ' + fNextTr.arrStr) : 'Sefer yok';
  document.getElementById('trainFocusDot').className = `w-1.5 h-1.5 rounded-full ${isRight ? 'bg-rose-400' : 'bg-sky-400'} animate-pulse`;
  const fSignEl = document.getElementById('trainFocusSign');
  if (fSignEl) fSignEl.textContent = st.n;

  // 3-station live rail strip under track
  const maxStart = Math.max(0, dirObj.st.length - 3);
  const base = Math.min(maxStart, Math.max(0, segIdxA));
  const s0 = dirObj.st[base], s1 = dirObj.st[Math.min(dirObj.st.length - 1, base + 1)], s2 = dirObj.st[Math.min(dirObj.st.length - 1, base + 2)];
  const [iL, iM, iR] = isRight ? [s0, s1, s2] : [s2, s1, s0];
  document.getElementById('railArr1').textContent = isRight ? '▶' : '◀';
  document.getElementById('railArr2').textContent = isRight ? '▶' : '◀';
  document.getElementById('railLeftSt').textContent = iL.n; document.getElementById('railMidSt').textContent = iM.n; document.getElementById('railRightSt').textContent = iR.n;
  const segBSt = dirObj.st[segIdxB] || st;
  const dotCol = (stn) => stn.c === st.c ? '#22C55E' : (stn.c === segBSt.c ? fCol : '#94A3B8');
  document.getElementById('railDotLeft').style.background = dotCol(iL); document.getElementById('railDotMid').style.background = dotCol(iM); document.getElementById('railDotRight').style.background = dotCol(iR);

  document.getElementById('trainSegDot').style.background = fCol;
  document.getElementById('trainSegTxt').textContent = describeRailSegment(fNextTr, dirObj, stIdx);
  const segArr = document.getElementById('trainSegArr'); segArr.textContent = fNextTr ? fNextTr.arrStr : '--:--'; segArr.style.background = fBgSoft; segArr.style.color = fCol;

  const nextStopSt = dirObj.st[stIdx + 1] || null, termSt = dirObj.st[dirObj.st.length - 1];
  const nextDur = nextStopSt ? Math.max(1, nextStopSt.o - st.o) : 0, termDur = Math.max(0, termSt.o - st.o), isAtTerm = st.c === termSt.c;
  const jCard = document.getElementById('trainJourneyCard'), jKey = `${lk}:${st.c}:${dirIdx}`;
  if (jCard.dataset.key !== jKey) {
    jCard.dataset.key = jKey;
    jCard.innerHTML = `
      <div class="journey-line-track"><div class="journey-line-fill" style="width:100%; background:${fCol}35;"></div><div class="journey-moving-dot" style="background:${fCol};"></div></div>
      <div class="flex items-start justify-between gap-2 pt-1">
        <div class="journey-node"><div class="journey-node-dot active" style="background:${fCol};"></div><div class="text-[9.5px] font-bold text-muted uppercase">Buradasınız</div><div class="text-[11.5px] font-extrabold text-main truncate max-w-full">${escHtml(st.n)}</div></div>
        <div class="journey-node"><div class="journey-node-dot" style="background:${nextStopSt ? fCol : '#94A3B8'};"></div><div class="text-[9.5px] font-bold text-muted uppercase">Sonraki</div><div class="text-[11.5px] font-extrabold text-main truncate max-w-full">${nextStopSt ? escHtml(nextStopSt.n) : '—'}</div><div class="text-[9.5px] font-bold" style="color:${fCol}">${nextStopSt ? '+' + nextDur + ' dk' : 'Son durak'}</div></div>
        <div class="journey-node"><div class="journey-node-dot" style="background:#0F172A;"></div><div class="text-[9.5px] font-bold text-muted uppercase">Son Durak</div><div class="text-[11.5px] font-extrabold text-main truncate max-w-full">${escHtml(termSt.n)}</div><div class="text-[9.5px] font-bold text-muted">${isAtTerm ? 'Buradasınız' : '+' + termDur + ' dk'}</div></div>
      </div>`;
  }

  const lastDepEl = document.getElementById('railLastDepBanner');
  if (lastDepEl) {
    const arrAll = getStationArrivalsForDir(lk, dirIdx, stCode, state.railDay);
    const lastM = arrAll.length ? arrAll[arrAll.length - 1] : null;
    const firstStr = arrAll.length ? formatMinHHMM(arrAll[0]) : '06:00';
    const txt = lastM !== null ? getLastDepartureBanner(lastM, nowMin, firstStr) : '';
    lastDepEl.textContent = txt;
    lastDepEl.classList.toggle('hidden', !txt);
  }

  const ntBox = document.getElementById('trainNextTwoBox');
  const ntKey = `${lk}:${dirIdx}:` + fList.slice(1, 3).map(tr => `${tr.arrStr}:${Math.round(tr.diffSec / 60)}:${tr.isTomorrow ? 1 : 0}`).join('|');
  if (ntBox.dataset.key !== ntKey) {
    ntBox.dataset.key = ntKey;
    ntBox.innerHTML = fList.slice(1, 3).map((tr, i) => `
      <div class="rounded-xl surface-sub px-3 py-2 flex items-center justify-between text-[11px]">
        <span class="font-bold text-main tabular-nums">${i + 2}. Sefer • ${tr.isTomorrow ? 'İlk ' : ''}${tr.arrStr}</span>
        <span class="font-bold tabular-nums text-muted">${formatCountdownCompact(tr.diffSec)}</span>
      </div>`).join('');
  }

  // Opposite direction preview strip
  const oppIdx = oppIdxEarly;
  const oppObj = oppObjEarly;
  const oppNext = oppNextEarly;
  const oppLbl = document.getElementById('trainOppDirLabel');
  const oppEta = document.getElementById('trainOppDirEta');
  if (oppLbl) oppLbl.textContent = `⇄ Karşı yön (${oppIdx === 0 ? '← ' : ''}${oppObj.to}${oppIdx === 1 ? ' →' : ''})`;
  if (oppEta) {
    oppEta.textContent = oppNext
      ? (oppNext.isTomorrow ? `İlk ${oppNext.arrStr}` : `${formatCountdownCompact(oppNext.diffSec)} • ${oppNext.arrStr}`)
      : 'Sefer yok';
    oppEta.style.color = th.dirCols[oppIdx] || 'var(--accent-text)';
  }
}

// -------------------------------------------------------------------------
// 60fps First-Person Panoramic Platform Camera Engine
// -------------------------------------------------------------------------
const _railPano = window._railPano = {
  yaw: 0,           // 0 = dirIdx 1 (right), 0.5 = platform center, 1 = dirIdx 0 (left)
  targetYaw: 0,
  startYaw: 0,
  vel: 0,
  animating: false,
  animStart: 0,
  animDur: 820,
  dragging: false,
  rafId: 0,
  lastTs: 0,
  tScroll: 0,
  data: null,
  sprites: {},
  lastW: 0,
  lastH: 0,
  switchedMid: false,
  onMidSwitch: null
};

function getRailPanoSprite(lk) {
  if (_railPano.sprites[lk]) return _railPano.sprites[lk];
  const th = RAIL_THEMES[lk];
  if (!th || typeof th.sprite !== 'function') return null;
  const img = new Image();
  img._loaded = false;
  img.onload = () => { img._loaded = true; };
  img.src = th.sprite();
  _railPano.sprites[lk] = img;
  return img;
}

function whipPanEase(t) {
  // Smooth accelerate -> fast whip through center platform (t=0.5) -> gentle settle
  if (t < 0.5) {
    const k = t * 2;
    return 0.5 * (k * k * (2.6 - 1.6 * k));
  }
  const k = (t - 0.5) * 2;
  const inv = 1 - k;
  return 1 - 0.5 * (inv * inv * (2.6 - 1.6 * inv));
}

function syncRailPanoramaData(d, structural = false) {
  _railPano.data = d;
  const desiredYaw = d.isRight ? 0 : 1;
  if (!_railPano.animating && !_railPano.dragging) {
    if (structural && Math.abs(_railPano.yaw - desiredYaw) > 0.01) {
      _railPano.yaw = desiredYaw;
      _railPano.targetYaw = desiredYaw;
    } else if (!_railPano.initialized) {
      _railPano.yaw = desiredYaw;
      _railPano.targetYaw = desiredYaw;
    }
  }
  _railPano.initialized = true;
  getRailPanoSprite(d.lk);
  ensureRailPanoLoop();
}

function startRailPanoramaPan(targetDirIdx, onMidSwitch) {
  const targetYaw = targetDirIdx === 1 ? 0 : 1;
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || state.trainTab !== 'station' || state.mode !== 'train') {
    _railPano.yaw = targetYaw;
    _railPano.targetYaw = targetYaw;
    _railPano.vel = 0;
    _railPano.animating = false;
    if (onMidSwitch) onMidSwitch();
    renderRailPanoramaFrame(performance.now());
    return;
  }
  _railPano.startYaw = _railPano.yaw;
  _railPano.targetYaw = targetYaw;
  _railPano.animStart = performance.now();
  _railPano.animDur = Math.max(420, Math.round(Math.abs(targetYaw - _railPano.yaw) * 820));
  _railPano.animating = true;
  _railPano.switchedMid = false;
  _railPano.onMidSwitch = onMidSwitch || null;
  const hud = document.getElementById('trainEtaHud');
  if (hud) hud.classList.add('pan-fading');
  ensureRailPanoLoop();
}

function ensureRailPanoLoop() {
  if (document.hidden || state.mode !== 'train' || state.trainTab !== 'station') return;
  if (_railPano.animating || _railPano.dragging) {
    if (_railPano.timerId) {
      clearTimeout(_railPano.timerId);
      _railPano.timerId = 0;
    }
  }
  if (_railPano.rafId || _railPano.timerId) return;
  _railPano.lastTs = performance.now();
  const scheduleNext = () => {
    if (document.hidden || state.mode !== 'train' || state.trainTab !== 'station') return;
    if (_railPano.animating || _railPano.dragging) {
      _railPano.rafId = requestAnimationFrame(step);
    } else {
      _railPano.timerId = setTimeout(() => {
        _railPano.timerId = 0;
        step(performance.now());
      }, 42);
    }
  };
  const step = (ts) => {
    _railPano.rafId = 0;
    if (document.hidden || state.mode !== 'train' || state.trainTab !== 'station') return;
    renderRailPanoramaFrame(ts);
    scheduleNext();
  };
  scheduleNext();
}

function stopRailPanoLoop() {
  if (_railPano.rafId) {
    cancelAnimationFrame(_railPano.rafId);
    _railPano.rafId = 0;
  }
  if (_railPano.timerId) {
    clearTimeout(_railPano.timerId);
    _railPano.timerId = 0;
  }
}

function drawPanoTrain(ctx, opts) {
  const { x, y, w, h, facingRight, img, lineCol, isLiveSoon, bob } = opts;
  ctx.save();
  ctx.translate(x, y + bob);

  // Volumetric headlight cone
  const beamLen = w * 1.45;
  const beamStart = facingRight ? w - 6 : 6;
  const beamDir = facingRight ? 1 : -1;
  const bg = ctx.createLinearGradient(beamStart, 0, beamStart + beamDir * beamLen, 0);
  bg.addColorStop(0, isLiveSoon ? 'rgba(255,253,231,0.88)' : 'rgba(255,253,231,0.68)');
  bg.addColorStop(0.28, 'rgba(254,240,138,0.34)');
  bg.addColorStop(0.75, 'rgba(254,249,195,0.08)');
  bg.addColorStop(1, 'rgba(254,249,195,0)');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.moveTo(beamStart, h * 0.54);
  ctx.lineTo(beamStart + beamDir * beamLen, -h * 0.25);
  ctx.lineTo(beamStart + beamDir * beamLen, h * 1.15);
  ctx.lineTo(beamStart, h * 0.84);
  ctx.closePath();
  ctx.fill();

  // Contact shadow on rail
  ctx.fillStyle = 'rgba(2,6,23,0.48)';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h + 1, w * 0.48, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // Draw crisp sprite or clean vector train fallback
  if (img && img._loaded && img.naturalWidth > 0) {
    const aspect = img.naturalHeight / img.naturalWidth;
    const dh = Math.min(h * 1.25, w * aspect);
    const dy = h - dh;
    ctx.save();
    if (!facingRight) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(img, 0, dy, w, dh);
    ctx.restore();
  } else {
    ctx.fillStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.roundRect(0, 2, w, h - 2, [10, 10, 4, 4]);
    ctx.fill();
    ctx.fillStyle = lineCol || '#C8102E';
    ctx.fillRect(0, h * 0.58, w, h * 0.24);
    ctx.fillStyle = '#0F172A';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(14 + i * (w - 38) / 4, h * 0.22, (w - 58) / 4, h * 0.26);
    }
  }

  // Bright nose headlight flare
  const fx = facingRight ? w - 4 : 4;
  const fy = h * 0.68;
  const fg = ctx.createRadialGradient(fx, fy, 1, fx, fy, 14);
  fg.addColorStop(0, 'rgba(255,255,255,0.98)');
  fg.addColorStop(0.35, 'rgba(254,240,138,0.85)');
  fg.addColorStop(1, 'rgba(253,224,71,0)');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.arc(fx, fy, 14, 0, Math.PI * 2);
  ctx.fill();

  // Glint reflection along the rail ahead of train
  const rg = ctx.createLinearGradient(fx, h + 1, fx + beamDir * 130, h + 1);
  rg.addColorStop(0, 'rgba(255,255,255,0.95)');
  rg.addColorStop(0.45, 'rgba(253,224,71,0.72)');
  rg.addColorStop(1, 'rgba(253,224,71,0)');
  ctx.fillStyle = rg;
  ctx.fillRect(facingRight ? fx : fx - 130, h, 130, 3);

  ctx.restore();
}

function renderRailPanoramaFrame(ts) {
  const canvas = document.getElementById('trainPanoramaCanvas');
  const d = _railPano.data;
  if (!canvas || !d) return;

  const dt = Math.min(0.05, Math.max(0.001, (ts - (_railPano.lastTs || ts)) / 1000));
  _railPano.lastTs = ts;
  _railPano.tScroll += dt;

  const prevYaw = _railPano.yaw;
  if (_railPano.animating) {
    const p = Math.min(1, (ts - _railPano.animStart) / _railPano.animDur);
    const e = whipPanEase(p);
    _railPano.yaw = _railPano.startYaw + (_railPano.targetYaw - _railPano.startYaw) * e;
    if (!_railPano.switchedMid && p >= 0.48) {
      _railPano.switchedMid = true;
      if (_railPano.onMidSwitch) {
        const cb = _railPano.onMidSwitch;
        _railPano.onMidSwitch = null;
        cb();
      }
      const hud = document.getElementById('trainEtaHud');
      if (hud) {
        hud.className = (_railPano.targetYaw === 0 ? 'train-eta-hud dir-right' : 'train-eta-hud dir-left') + ' pan-fading';
      }
    }
    if (p >= 1) {
      _railPano.yaw = _railPano.targetYaw;
      _railPano.animating = false;
      _railPano.vel = 0;
      const hud = document.getElementById('trainEtaHud');
      if (hud) {
        hud.className = _railPano.targetYaw === 0 ? 'train-eta-hud dir-right' : 'train-eta-hud dir-left';
      }
    }
  }
  const rawVel = (dt > 0) ? (_railPano.yaw - prevYaw) / dt : 0;
  _railPano.vel = _railPano.vel * 0.65 + rawVel * 0.35;

  const rect = canvas.getBoundingClientRect();
  const W = Math.max(1, Math.round(rect.width));
  const H = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
    canvas.width = W * dpr;
    canvas.height = H * dpr;
  }
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.scale(dpr, dpr);

  const yaw = _railPano.yaw;
  const absVel = Math.abs(_railPano.vel);
  const spanW = W * 1.48;
  const stripH = 30;
  const deckH = 18;
  const railTop = H - stripH - deckH - 12;

  // Subtle camera head-turn FOV pullback + gentle vertical arc
  const zoomScale = 1 - Math.min(0.055, absVel * 0.025);
  const arcY = Math.sin(yaw * Math.PI) * 3.5;
  ctx.translate(W * 0.5, H * 0.5 + arcY);
  ctx.scale(zoomScale, zoomScale);
  ctx.translate(-W * 0.5, -H * 0.5);

  const sky = document.documentElement.getAttribute('data-sky') || 'day';
  const isOutdoor = d.lk === 'B1';
  const lineCol = d.th?.lineCol || '#2563EB';
  const useVideoBg = Boolean(state.videoAnims && window._auTrainStageVideoReady);

  if (useVideoBg) {
    ctx.clearRect(-40, -40, W + 80, H + 80);
    const vidEl = document.getElementById('trainStageBgVideo');
    window._auRailSkyImgs = window._auRailSkyImgs || {};
    let railSkyImg = null;
    if (isOutdoor && (sky === 'night' || sky === 'sunset' || sky === 'dawn')) {
      const key = sky === 'night' ? 'night' : 'sunset';
      if (!window._auRailSkyImgs[key]) {
        const im = new Image();
        im.src = key === 'night' ? './media/img/scene_rail_night.png' : './media/img/scene_rail_sunset.png';
        window._auRailSkyImgs[key] = im;
      }
      const im = window._auRailSkyImgs[key];
      if (im.complete && im.naturalWidth > 0) railSkyImg = im;
    }
    if (railSkyImg) {
      if (vidEl) vidEl.style.opacity = '0';
      const tw = Math.round(H * (railSkyImg.naturalWidth / railSkyImg.naturalHeight));
      const dirSign = yaw < 0.5 ? -1 : 1;
      const off = ((_railPano.tScroll * 128 * dirSign) % tw + tw) % tw;
      for (let x = off - tw; x < W; x += tw) {
        ctx.drawImage(railSkyImg, x, 0, tw, H);
      }
      const wg = ctx.createLinearGradient(0, railTop - 40, 0, railTop + 12);
      wg.addColorStop(0, 'rgba(2,6,23,0)');
      wg.addColorStop(1, 'rgba(2,6,23,0.34)');
      ctx.fillStyle = wg;
      ctx.fillRect(-20, railTop - 40, W + 40, 54);
    } else {
      if (vidEl) {
        vidEl.style.opacity = '1';
        const panPct = ((-yaw + 0.5) * 6).toFixed(2);
        const flipX = yaw < 0.5 ? 1 : -1;
        const tf = `translate3d(${panPct}%, 0, 0) scale(1.14) scaleX(${flipX})`;
        if (_railPano.lastVidTf !== tf) {
          _railPano.lastVidTf = tf;
          vidEl.style.transform = tf;
        }
      }
      const wg = ctx.createLinearGradient(0, 0, 0, railTop + 12);
      wg.addColorStop(0, 'rgba(2,6,23,0.12)');
      wg.addColorStop(0.55, 'rgba(2,6,23,0.02)');
      wg.addColorStop(1, 'rgba(2,6,23,0.34)');
      ctx.fillStyle = wg;
      ctx.fillRect(-20, 0, W + 40, railTop + 14);
    }
  } else {

  // 1. Background atmosphere (Outdoor Ankara sky OR Underground Metro Hall)
  if (isOutdoor) {
    const sg = ctx.createLinearGradient(0, 0, 0, H);
    if (sky === 'night') {
      sg.addColorStop(0, '#040814'); sg.addColorStop(0.54, '#0D192E'); sg.addColorStop(1, '#091120');
    } else if (sky === 'sunset') {
      sg.addColorStop(0, '#1E1B4B'); sg.addColorStop(0.42, '#9D174D'); sg.addColorStop(0.76, '#FB923C'); sg.addColorStop(1, '#0F172A');
    } else if (sky === 'dawn') {
      sg.addColorStop(0, '#334155'); sg.addColorStop(0.42, '#818CF8'); sg.addColorStop(0.76, '#FCD34D'); sg.addColorStop(1, '#1E293B');
    } else {
      sg.addColorStop(0, '#0EA5E9'); sg.addColorStop(0.48, '#7DD3FC'); sg.addColorStop(0.78, '#DBEAFE'); sg.addColorStop(1, '#1E293B');
    }
    ctx.fillStyle = sg;
    ctx.fillRect(-30, -20, W + 60, H + 40);

    // Stars at night (0.18x parallax)
    if (sky === 'night') {
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      for (let i = 0; i < 24; i++) {
        const sx = (((i * 73) % (W + 180)) - yaw * 40 + W + 180) % (W + 180) - 90;
        const sy = 10 + (i * 29) % 68;
        ctx.globalAlpha = 0.45 + 0.5 * Math.sin(_railPano.tScroll * 1.8 + i);
        ctx.beginPath();
        ctx.arc(sx, sy, (i % 3 === 0) ? 1.5 : 1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // Sun / moon orb (0.25x parallax)
    const orbX = W * 0.72 - (yaw - 0.5) * W * 0.42;
    const orbY = sky === 'night' ? 42 : (sky === 'sunset' ? 76 : 46);
    const og = ctx.createRadialGradient(orbX, orbY, 2, orbX, orbY, sky === 'night' ? 26 : 38);
    og.addColorStop(0, sky === 'night' ? 'rgba(241,245,249,0.95)' : 'rgba(254,249,195,0.96)');
    og.addColorStop(0.4, sky === 'night' ? 'rgba(148,163,184,0.22)' : 'rgba(253,224,71,0.34)');
    og.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = og;
    ctx.beginPath(); ctx.arc(orbX, orbY, 38, 0, Math.PI * 2); ctx.fill();

    // Soft drifting clouds (0.28x parallax)
    if (sky !== 'night') {
      ctx.fillStyle = sky === 'sunset' ? 'rgba(255,220,200,0.28)' : 'rgba(255,255,255,0.55)';
      for (let i = 0; i < 4; i++) {
        const cx = ((i * 150 + _railPano.tScroll * (5 + i * 1.5) - yaw * W * 0.45) % (W + 220) + (W + 220)) % (W + 220) - 90;
        const cy = 22 + (i % 2) * 20;
        ctx.beginPath();
        ctx.roundRect(cx, cy, 46 + (i % 3) * 14, 11, 6);
        ctx.fill();
      }
    }

    // Panoramic Ankara Skyline (0.38x parallax — Atakule & buildings)
    const skyOff = -yaw * W * 0.62;
    ctx.save();
    ctx.translate(skyOff, 0);
    const horizonY = railTop + 4;
    ctx.fillStyle = sky === 'night' ? '#0B1325' : (sky === 'sunset' ? 'rgba(30,27,75,0.55)' : 'rgba(15,23,42,0.22)');
    const bld = [
      [0,24,28],[30,42,24],[58,28,36],[98,54,28],[132,34,32],[168,20,22],
      [194,46,28],[226,30,30],[262,58,24],[292,26,34],[330,44,30],[366,22,26],
      [398,40,34],[438,28,28],[472,52,26],[504,32,34],[544,44,28],[578,24,36],[618,48,30]
    ];
    bld.forEach(([bx, bh, bw], idx) => {
      ctx.fillRect(bx, horizonY - bh, bw, bh + 12);
      if (sky === 'night' && idx % 2 === 0) {
        ctx.fillStyle = 'rgba(253,224,71,0.34)';
        for (let wy = horizonY - bh + 6; wy < horizonY - 6; wy += 9) {
          for (let wx = bx + 5; wx < bx + bw - 5; wx += 7) {
            if ((wx + wy) % 3 !== 0) ctx.fillRect(wx, wy, 3, 4);
          }
        }
        ctx.fillStyle = '#0B1325';
      }
    });
    // Atakule landmark silhouette near center panorama
    const atkX = W * 0.5 + W * 0.30;
    ctx.fillRect(atkX - 3, horizonY - 76, 6, 76);
    ctx.beginPath(); ctx.ellipse(atkX, horizonY - 74, 11, 5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(atkX - 1, horizonY - 88, 2, 14);
    ctx.restore();
  } else {
    // Underground Metro / Ankaray Station Hall
    const mg = ctx.createLinearGradient(0, 0, 0, H);
    mg.addColorStop(0, '#070B14');
    mg.addColorStop(0.32, '#131C2E');
    mg.addColorStop(0.75, '#0F172A');
    mg.addColorStop(1, '#060A12');
    ctx.fillStyle = mg;
    ctx.fillRect(-30, -20, W + 60, H + 40);

    // Ceiling structural ribs & recessed LED strips sweeping across (0.85x)
    const ribOff = (-yaw * spanW * 0.72) % 92;
    for (let x = ribOff - 92; x < W + 92; x += 92) {
      ctx.fillStyle = 'rgba(148,163,184,0.08)';
      ctx.fillRect(x, 0, 8, railTop - 4);
      ctx.fillStyle = 'rgba(226,232,240,0.45)';
      ctx.fillRect(x + 28, 26, 40, 3);
      const lg = ctx.createLinearGradient(0, 29, 0, 96);
      lg.addColorStop(0, 'rgba(226,232,240,0.12)');
      lg.addColorStop(1, 'rgba(226,232,240,0)');
      ctx.fillStyle = lg;
      ctx.fillRect(x + 20, 29, 56, 67);
    }

    // Line-colored architectural stripe along opposite wall
    ctx.fillStyle = lineCol;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(-20, railTop - 36, W + 40, 5);
    ctx.globalAlpha = 1;

    // Tunnel portals at BOTH ends of the panoramic platform
    const drawTunnel = (tx) => {
      ctx.save();
      ctx.fillStyle = '#020617';
      ctx.beginPath();
      ctx.roundRect(tx - 44, railTop - 68, 88, 72, [28, 28, 0, 0]);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.22)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = 'rgba(254,240,138,0.08)';
      ctx.fillRect(tx - 24, railTop - 52, 48, 2);
      ctx.restore();
    };
    drawTunnel(0.08 * spanW - yaw * spanW);
    drawTunnel(0.92 * spanW - yaw * spanW + W * 0.14);
  }

  // Horizon atmospheric contrast wash
  const hg = ctx.createLinearGradient(0, 0, 0, railTop + 12);
  hg.addColorStop(0, 'rgba(2,6,23,0.18)');
  hg.addColorStop(0.55, 'rgba(2,6,23,0.05)');
  hg.addColorStop(1, 'rgba(2,6,23,0.52)');
  ctx.fillStyle = hg;
  ctx.fillRect(-20, 0, W + 40, railTop + 14);

  // 2. Overhead Catenary Wire & Masts for Outdoor Başkentray (B1)
  if (d.catenary) {
    const wireY = railTop - 38;
    ctx.strokeStyle = 'rgba(226,232,240,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(-20, wireY); ctx.lineTo(W + 20, wireY); ctx.stroke();
    const mastDir = yaw < 0.5 ? 1 : -1;
    const mastSpacing = 104;
    const mShift = ((-yaw * spanW * 0.85) + (_railPano.tScroll * 38 * mastDir)) % mastSpacing;
    ctx.fillStyle = 'rgba(148,163,184,0.34)';
    for (let mx = mShift - mastSpacing; mx < W + mastSpacing; mx += mastSpacing) {
      ctx.fillRect(mx, wireY - 12, 2.5, railTop - wireY + 18);
      ctx.fillRect(mx - 10, wireY - 2, 22, 1.8);
    }
  }

  // 3. Railway Track Bed & Scrolling Sleepers
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(-20, railTop, W + 40, 14);
  const trackDir = yaw < 0.5 ? -1 : 1;
  const slSp = 22;
  const slOff = (((-yaw * spanW * 1.05) + (_railPano.tScroll * 52 * trackDir)) % slSp + slSp) % slSp;
  ctx.fillStyle = 'rgba(148,163,184,0.38)';
  for (let sx = slOff - slSp; sx < W + slSp; sx += slSp) {
    ctx.fillRect(sx, railTop + 4, 8, 6);
  }
  // Gleaming steel rail top
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(-20, railTop + 1, W + 40, 2.2);

  } // end procedural background fallback

  // 4. Zone A (u=0 -> Direction 1, right-facing) & Zone C (u=1 -> Direction 0, left-facing)
  const img = getRailPanoSprite(d.lk);
  const trainW = Math.min(168, Math.max(132, W * 0.44));
  const trainH = 34;
  const bob = Math.sin(_railPano.tScroll * 8.5) * 1.1;

  const prog1 = d.isRight ? (d.segFrac ?? 0.45) : (d.oppNext && !d.oppNext.isTomorrow ? Math.max(0.12, Math.min(0.88, 1 - d.oppNext.diffSec / 600)) : 0.25);
  const train1X = (14 + prog1 * 24) - yaw * spanW;
  if (train1X + trainW * 2.5 > -40 && train1X < W + 40) {
    drawPanoTrain(ctx, {
      x: train1X,
      y: railTop - trainH + 2,
      w: trainW,
      h: trainH,
      facingRight: true,
      img,
      lineCol: d.th?.dirCols?.[1] || lineCol,
      isLiveSoon: d.isRight && d.nextTr && d.nextTr.diffSec <= 90,
      bob
    });
  }

  const prog0 = !d.isRight ? (d.segFrac ?? 0.45) : (d.oppNext && !d.oppNext.isTomorrow ? Math.max(0.12, Math.min(0.88, 1 - d.oppNext.diffSec / 600)) : 0.25);
  const train0X = W - trainW - (14 + prog0 * 24) + (1 - yaw) * spanW;
  if (train0X - trainW * 1.5 < W + 40 && train0X + trainW > -40) {
    drawPanoTrain(ctx, {
      x: train0X,
      y: railTop - trainH + 2,
      w: trainW,
      h: trainH,
      facingRight: false,
      img,
      lineCol: d.th?.dirCols?.[0] || lineCol,
      isLiveSoon: !d.isRight && d.nextTr && d.nextTr.diffSec <= 90,
      bob: -bob
    });
  }

  // 5. Zone B (Platform Center: Totem Sign, Lamp Cone & Bench — sweeps directly across your vision!)
  const midX = W * 0.5 + (0.5 - yaw) * spanW * 1.05;
  if (midX > -170 && midX < W + 170) {
    // Warm overhead lamp cone
    const cone = ctx.createRadialGradient(midX, 34, 6, midX, railTop - 16, 118);
    cone.addColorStop(0, 'rgba(254,240,138,0.28)');
    cone.addColorStop(1, 'rgba(254,240,138,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.arc(midX, railTop - 22, 118, 0, Math.PI * 2);
    ctx.fill();

    // Central totem pole
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(midX - 4, 48, 8, railTop - 46);
    ctx.fillStyle = '#334155';
    ctx.fillRect(midX - 2, 48, 2, railTop - 46);

    // Station bench silhouette
    ctx.fillStyle = 'rgba(15,23,42,0.82)';
    ctx.beginPath();
    ctx.roundRect(midX - 38, railTop - 14, 76, 6, 3);
    ctx.fill();
    ctx.fillRect(midX - 28, railTop - 8, 4, 9);
    ctx.fillRect(midX + 24, railTop - 8, 4, 9);

    // Illuminated Station Nameplate Sign
    ctx.save();
    ctx.font = '800 12px system-ui, -apple-system, sans-serif';
    const nameTxt = String(d.stName || 'İSTASYON').toLocaleUpperCase('tr-TR');
    const dirTxt = `← ${d.d0To}   |   ${d.d1To} →`;
    const bw = Math.min(220, Math.max(128, Math.max(ctx.measureText(nameTxt).width + 38, dirTxt.length * 5.8 + 20)));
    const bx = midX - bw * 0.5;
    const by = 60;
    ctx.fillStyle = 'rgba(15,23,42,0.92)';
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, 46, 10);
    ctx.fill();
    ctx.stroke();

    // Line accent bar at top of sign
    ctx.fillStyle = lineCol;
    ctx.beginPath();
    ctx.roundRect(bx + 1, by + 1, bw - 2, 5, [9, 9, 0, 0]);
    ctx.fill();

    // Station name
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(nameTxt.slice(0, 22), midX, by + 20);

    // Split directional arrows
    ctx.font = '700 9.5px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#CBD5E1';
    ctx.fillText(dirTxt.slice(0, 32), midX, by + 35);
    ctx.restore();
  }

  // 6. Foreground Concrete Platform Deck + Yellow Tactile Safety Strip (1.25x parallax)
  const deckY = H - stripH - deckH;
  const dg = ctx.createLinearGradient(0, deckY, 0, deckY + deckH);
  dg.addColorStop(0, '#334155');
  dg.addColorStop(1, '#1E293B');
  ctx.fillStyle = dg;
  ctx.fillRect(-20, deckY, W + 40, deckH);

  // Perspective tile seams sweeping faster than background for 3D depth
  const tileSp = 44;
  const tileOff = ((-yaw * spanW * 1.28) % tileSp + tileSp) % tileSp;
  ctx.strokeStyle = 'rgba(15,23,42,0.45)';
  ctx.lineWidth = 1.5;
  for (let tx = tileOff - tileSp; tx < W + tileSp; tx += tileSp) {
    ctx.beginPath();
    ctx.moveTo(tx, deckY);
    ctx.lineTo(tx - 10, deckY + deckH);
    ctx.stroke();
  }

  // Unmistakable bright yellow tactile warning edge
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(-20, deckY + 2, W + 40, 4.5);
  ctx.fillStyle = 'rgba(15,23,42,0.28)';
  for (let dx = tileOff - tileSp; dx < W + tileSp; dx += 11) {
    ctx.fillRect(dx, deckY + 3.2, 4, 2);
  }

  // Foreground Canopy Pillars whipping past rapidly during turn (1.38x parallax)
  const pPositions = [0.22, 0.50, 0.78];
  pPositions.forEach(pu => {
    const px = W * 0.5 + (pu - yaw) * spanW * 1.38;
    if (px < -30 || px > W + 30) return;
    const pAlpha = Math.max(0.08, Math.min(0.45, 0.22 + absVel * 0.08));
    ctx.fillStyle = `rgba(15,23,42,${pAlpha.toFixed(2)})`;
    ctx.fillRect(px - 6, -10, 12, deckY + 12);
    ctx.fillStyle = `rgba(255,255,255,${(pAlpha * 0.18).toFixed(2)})`;
    ctx.fillRect(px - 2, -10, 2, deckY + 12);
  });

  // 7. Cinema-grade horizontal motion-blur streaks during peak whip-pan
  if (absVel > 0.35) {
    const sAlpha = Math.min(0.32, (absVel - 0.35) * 0.14);
    const dirSign = _railPano.vel > 0 ? -1 : 1;
    ctx.strokeStyle = `rgba(255,255,255,${sAlpha.toFixed(2)})`;
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 8; i++) {
      const ly = 28 + ((i * 23) % (deckY - 24));
      const lx = ((i * 89 + ts * 0.7 * dirSign) % W + W) % W;
      const len = 36 + absVel * 28;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx + dirSign * len, ly);
      ctx.stroke();
    }
  }

  // Soft peripheral edge vignette
  const vig = ctx.createRadialGradient(W * 0.5, H * 0.45, W * 0.25, W * 0.5, H * 0.5, W * 0.72);
  vig.addColorStop(0, 'rgba(2,6,23,0)');
  vig.addColorStop(1, 'rgba(2,6,23,0.34)');
  ctx.fillStyle = vig;
  ctx.fillRect(-20, -20, W + 40, H + 40);

  ctx.restore();
}

function tickTrainCloseMap(nowMin) {
  const lk = state.railLine, spec = getRailSystemSpec(lk), stCode = getActiveRailStationCode(lk);
  const dirIdx = state.railDirByLine[lk] ?? 1, isRight = dirIdx === 1, dirObj = spec.dirs[dirIdx];
  const st = spec.canonical.find(s => s.c === stCode) || spec.canonical[0];
  const nextTr = getNextRailForStation(lk, stCode, dirIdx, nowMin)[0];
  const prog = nextTr && !nextTr.isTomorrow ? Math.max(0.08, Math.min(0.88, 1 - nextTr.diffSec / 600)) : 0.14;
  document.getElementById('trainRoadTitle').textContent = `${dirObj.to} Yönü`;
  document.getElementById('trainRoadEta').textContent = nextTr ? (nextTr.isTomorrow ? 'İlk ' + nextTr.arrStr : formatCountdown(nextTr.diffSec)) : '--';
  const rBadge = document.getElementById('trainRoadBadgeTxt');
  if (rBadge) {
    const showBadge = !nextTr || nextTr.isTomorrow;
    rBadge.classList.toggle('hidden', !showBadge);
    if (showBadge) rBadge.textContent = nextTr ? `Son sefer geçti • İlk tren ${nextTr.arrStr}` : 'Sefer bekleniyor';
  }
  document.getElementById('trainRoadSpriteImg').style.transform = isRight ? 'scaleX(1)' : 'scaleX(-1)';
  document.getElementById('trainRoadBed').style.animationDirection = isRight ? 'normal' : 'reverse';
  document.getElementById('trainRoadBgVideo')?.classList.toggle('dir-left', !isRight);
  document.getElementById('trainSpriteWrap').style.left = `${(isRight ? (15 + prog * 70) : (85 - prog * 70)).toFixed(1)}%`;
  document.getElementById('trainRoadStrip').innerHTML = isRight
    ? `<span>${escHtml(dirObj.from)}'dan</span><span class="text-amber-300 font-bold">★ ${escHtml(st.n)}</span><span>${escHtml(dirObj.to)} →</span>`
    : `<span>← ${escHtml(dirObj.to)}</span><span class="text-sky-300 font-bold">★ ${escHtml(st.n)}</span><span>${escHtml(dirObj.from)}'dan</span>`;
}

function computeRailPathKm(canonList, i1, i2) {
  const a = Math.min(i1, i2), b = Math.max(i1, i2);
  let sum = 0;
  for (let i = a; i < b; i++) sum += haversineKm(canonList[i].la, canonList[i].lo, canonList[i + 1].la, canonList[i + 1].lo);
  return sum * 1.08;
}

function getTripCalculations(nowMin) {
  const lk = state.railLine, spec = getRailSystemSpec(lk), th = RAIL_THEMES[lk];
  const fromCode = String(document.getElementById('tripFromSel')?.value || state.railTripByLine[lk][0]);
  const toCode = String(document.getElementById('tripToSel')?.value || state.railTripByLine[lk][1]);
  const c1 = spec.canonical.findIndex(s => s.c === fromCode), c2 = spec.canonical.findIndex(s => s.c === toCode);
  if (c1 < 0 || c2 < 0 || c1 === c2) return null;

  // Determine matching direction where `fromCode` precedes `toCode`
  let dirIdx = 0;
  for (let d = 0; d < spec.dirs.length; d++) {
    const a = spec.dirs[d].st.findIndex(s => s.c === fromCode), b = spec.dirs[d].st.findIndex(s => s.c === toCode);
    if (a >= 0 && b > a) { dirIdx = d; break; }
  }
  const dirObj = spec.dirs[dirIdx];
  const i1 = dirObj.st.findIndex(s => s.c === fromCode), i2 = dirObj.st.findIndex(s => s.c === toCode);
  const s1 = dirObj.st[i1], s2 = dirObj.st[i2];
  const dur = Math.max(1, s2.o - s1.o), stops = Math.abs(i2 - i1);
  const airKm = haversineKm(s1.la, s1.lo, s2.la, s2.lo), railKm = computeRailPathKm(spec.canonical, c1, c2);
  const pickedTimeStr = document.getElementById('tripTimeInput')?.value || formatMinHHMM(nowMin);
  const pickedMin = parseMin(pickedTimeStr);
  const dayVal = document.getElementById('tripDaySel')?.value || state.railDay;
  const arrAtFrom = getStationArrivalsForDir(lk, dirIdx, fromCode, dayVal);
  const nextDeps = [];
  const isArrMode = state.tripTimeMode === 'arr';
  if (isArrMode) {
    const candidates = [];
    for (const depM of arrAtFrom) {
      if (depM + dur <= pickedMin) {
        candidates.push({ depMin: depM, arrMin: depM + dur, depStr: formatMinHHMM(depM), arrStr: formatMinHHMM(depM + dur) });
      }
    }
    nextDeps.push(...candidates.slice(-3).reverse());
  } else {
    for (const depM of arrAtFrom) {
      if (depM >= pickedMin) {
        nextDeps.push({ depMin: depM, arrMin: depM + dur, depStr: formatMinHHMM(depM), arrStr: formatMinHHMM(depM + dur) });
        if (nextDeps.length >= 3) break;
      }
    }
  }
  return { lk, spec, dirIdx, dirObj, fCol: th.dirCols[dirIdx] || th.lineCol, s1, s2, dur, stops, airKm, railKm, pickedTimeStr, dayVal, isArrMode, nextDeps };
}

function renderTrainTripCalculator(nowMin) {
  const box = document.getElementById('tripSummaryBox'), calc = getTripCalculations(nowMin);
  if (!calc) { box.dataset.key = 'invalid'; box.innerHTML = '<div class="text-xs text-muted text-center py-2">İki farklı istasyon seçin.</div>'; return; }
  const key = `${calc.lk}|${calc.s1.c}|${calc.s2.c}|${calc.pickedTimeStr}|${calc.dayVal}|${calc.isArrMode ? 'A' : 'D'}|${state.tripSelectedDepIdx}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  const fCol = calc.fCol;
  box.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <div class="font-extrabold text-main text-[13px] truncate">${escHtml(calc.s1.n)} → ${escHtml(calc.s2.n)}</div>
      <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white shrink-0" style="background:${fCol}">${escHtml(calc.dirObj.to)} Yönü</span>
    </div>
    <div class="grid grid-cols-3 gap-2">
      <div class="surface-card rounded-xl p-2 text-center"><div class="text-[9.5px] font-bold text-muted uppercase">Süre</div><div class="text-sm font-black text-main tabular-nums">${calc.dur} dk</div></div>
      <div class="surface-card rounded-xl p-2 text-center"><div class="text-[9.5px] font-bold text-muted uppercase">Mesafe</div><div class="text-[12.5px] font-black text-main tabular-nums">${calc.railKm.toFixed(1)} km</div><div class="text-[9px] text-muted">kuş ${calc.airKm.toFixed(1)} km</div></div>
      <div class="surface-card rounded-xl p-2 text-center"><div class="text-[9.5px] font-bold text-muted uppercase">Durak</div><div class="text-sm font-black text-main tabular-nums">${calc.stops}</div></div>
    </div>
    ${(calc.s2.tr && calc.s2.tr.length) ? `<div class="flex flex-wrap gap-1">${calc.s2.tr.map(tr => `<span class="px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[10px] font-bold">${escHtml(calc.s2.n)}'da ${escHtml(tr.t)} aktarması</span>`).join('')}</div>` : ''}
    <div class="space-y-1.5">${calc.nextDeps.length ? calc.nextDeps.map((nd, idx) => {
      const sel = idx === state.tripSelectedDepIdx;
      return `<button type="button" data-pick-dep="${idx}" class="w-full surface-card rounded-xl px-3 py-2 flex items-center justify-between text-[11px] border transition" style="${sel ? `border-color:${fCol}; box-shadow:0 0 0 2px ${fCol}22;` : ''}"><span class="font-bold text-sub">${idx + 1}. Sefer • <strong class="text-main tabular-nums">${nd.depStr}</strong></span><span class="font-extrabold tabular-nums" style="color:${fCol}">Varış ${nd.arrStr}${sel ? ' ✓' : ''}</span></button>`;
    }).join('') : `<div class="text-[11px] text-muted">${calc.isArrMode ? 'Bu saate yetişecek daha erken sefer bulunamadı.' : 'Bu saat sonrası bugün sefer yok.'}</div>`}</div>`;
}

function renderTrainScheduleGrid(nowMin) {
  const lk = state.railLine, spec = getRailSystemSpec(lk), stCode = getActiveRailStationCode(lk);
  const st = spec.canonical.find(s => s.c === stCode) || spec.canonical[0];
  const dirIdx = state.railSchedDirByLine[lk] ?? (state.railDirByLine[lk] ?? 1);
  document.getElementById('schedDirSBtn').className = dirIdx === 0 ? 'px-2.5 py-1 rounded-md text-[10px] font-bold seg-active' : 'px-2.5 py-1 rounded-md text-[10px] font-bold seg-idle';
  document.getElementById('schedDirKBtn').className = dirIdx === 1 ? 'px-2.5 py-1 rounded-md text-[10px] font-bold seg-active' : 'px-2.5 py-1 rounded-md text-[10px] font-bold seg-idle';
  const arrMins = getStationArrivalsForDir(lk, dirIdx, stCode, state.railDay);
  document.getElementById('trainSchedTitle').textContent = `${st.n} — ${getRailDayLabel(state.railDay, lk)} (${arrMins.length})`;
  const next = getNextRailForStation(lk, stCode, dirIdx, nowMin)[0];
  document.getElementById('trainSchedNextBanner').innerHTML = `<span class="font-bold text-sub">${next?.isTomorrow ? 'Bugün bitti • İlk sefer' : 'Sıradaki sefer'}</span><span class="font-black tabular-nums" style="color:var(--accent-text)">${next ? `${next.arrStr} (${formatCountdownCompact(next.diffSec)})` : '--'}</span>`;
  const grid = document.getElementById('trainSchedGrid');
  const gKey = `${lk}|${stCode}|${dirIdx}|${state.railDay}|${Math.floor(nowMin)}`;
  if (grid.dataset.key === gKey) return;
  grid.dataset.key = gKey;
  let nextMarked = false;
  grid.innerHTML = arrMins.map(m => {
    const dispMin = m >= 1440 ? m : m;
    const past = dispMin < nowMin && !(nowMin < 120 && m >= 1440 && (m - 1440) >= nowMin);
    const isNext = !past && !nextMarked;
    if (isNext) nextMarked = true;
    const hhmm = formatMinHHMM(m);
    if (past) {
      return `<div class="py-2 rounded-xl text-center text-[11px] font-bold tabular-nums surface-sub text-muted opacity-45">${hhmm}</div>`;
    }
    return `<button type="button" data-sched-alarm-min="${m}" data-sched-alarm-str="${hhmm}" class="py-2 rounded-xl text-center text-[11px] font-bold tabular-nums transition active:scale-95 ${isNext ? 'sched-next-pill' : 'surface-sub text-main hover:border-amber-400'}">${hhmm}</button>`;
  }).join('');
}

