const EGO_HOST = "https://egocptsrvand.ego.gov.tr/mblSrv14/service.asp";
const EGO_HIBRIT_HOST = "https://egocptsrvand.ego.gov.tr/hibrit/action.asp";
const EGO_UA = "EGO Cepte/8 CFNetwork/1568.300.101 Darwin/24.0.0";
const UPSTREAM_TIMEOUT_MS = 9000;

const BASE_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8"
};

function makeHeaders(cacheControl = "no-store, max-age=0") {
  return {
    ...BASE_CORS_HEADERS,
    "Cache-Control": cacheControl
  };
}

function jsonResponse(payload, status = 200, cacheControl = "no-store, max-age=0", pretty = false) {
  return new Response(JSON.stringify(payload, null, pretty ? 2 : undefined), {
    status,
    headers: makeHeaders(cacheControl)
  });
}

function fetchWithTimeout(url, options = {}) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timer = null;
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return fetch(url, { ...options, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  }
  const signal = controller ? controller.signal : undefined;
  if (controller) {
    timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  }
  return fetch(url, { ...options, signal }).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function withEdgeCache(cacheKeyUrl, ttlSeconds, computeFn) {
  const cache = (typeof caches !== "undefined" && caches.default) ? caches.default : null;
  const cacheReq = cache ? new Request(cacheKeyUrl, { method: "GET" }) : null;

  if (cache && cacheReq) {
    try {
      const hit = await cache.match(cacheReq);
      if (hit) {
        const body = await hit.text();
        return new Response(body, {
          status: hit.status,
          headers: makeHeaders(`public, max-age=${ttlSeconds}, s-maxage=${ttlSeconds}`)
        });
      }
    } catch {}
  }

  const data = await computeFn();
  const body = JSON.stringify(data);
  const resp = new Response(body, {
    status: 200,
    headers: makeHeaders(`public, max-age=${ttlSeconds}, s-maxage=${ttlSeconds}`)
  });

  if (cache && cacheReq) {
    try {
      await cache.put(cacheReq, resp.clone());
    } catch {}
  }
  return resp;
}

async function withLiveMicroCache(cacheKeyUrl, ttlSeconds, computeFn) {
  const cache = (typeof caches !== "undefined" && caches.default) ? caches.default : null;
  const cacheReq = cache ? new Request(cacheKeyUrl, { method: "GET" }) : null;

  if (cache && cacheReq) {
    try {
      const hit = await cache.match(cacheReq);
      if (hit) {
        const body = await hit.text();
        return new Response(body, {
          status: hit.status,
          headers: makeHeaders("no-store, max-age=0")
        });
      }
    } catch {}
  }

  const data = await computeFn();
  const body = JSON.stringify(data);

  if (cache && cacheReq) {
    try {
      const storeResp = new Response(body, {
        status: 200,
        headers: makeHeaders(`public, max-age=${ttlSeconds}, s-maxage=${ttlSeconds}`)
      });
      await cache.put(cacheReq, storeResp);
    } catch {}
  }

  return new Response(body, {
    status: 200,
    headers: makeHeaders("no-store, max-age=0")
  });
}

function decodeTurkish(buf) {
  let text = new TextDecoder("utf-8").decode(buf);
  if (text.includes("\uFFFD")) {
    try { text = new TextDecoder("windows-1254").decode(buf); } catch {}
  }
  return text;
}

function normalizeTurkishJson(rawText) {
  const cleaned = rawText.trim().replace(/^\uFEFF/, "");
  try { return JSON.parse(cleaned); }
  catch { return JSON.parse(cleaned.replace(/[\u0000-\u001F]+/g, " ")); }
}

function extractRows(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    if (payload.length > 0 && payload[0] && Array.isArray(payload[0].table)) return payload[0].table;
    return payload;
  }
  return payload.table || payload.data || payload.rows || payload.otobusler || [];
}

async function fetchHibritRows(params) {
  const qs = new URLSearchParams({ VER: "3.1.0", LAN: "tr", ...params });
  const resp = await fetchWithTimeout(`${EGO_HIBRIT_HOST}?${qs.toString()}`, {
    headers: { "User-Agent": EGO_UA, "Accept": "application/json, text/plain, */*" }
  });
  if (!resp.ok) throw new Error(`EGO Hibrit HTTP ${resp.status}`);
  const text = decodeTurkish(await resp.arrayBuffer());
  return extractRows(normalizeTurkishJson(text));
}

async function fetchStopGeo(code) {
  try {
    const rows = await fetchHibritRows({ FNC: "Durak", KOD: code });
    const r = rows && rows[0];
    if (!r) return null;
    const lat = Number(r.lat);
    const lng = Number(r.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) < 35) return null;
    return {
      code: String(r.kod || code).trim(),
      name: String(r.ad || "").trim(),
      address: String(r.konum || r.detay || "").trim(),
      lat,
      lng
    };
  } catch {
    return null;
  }
}

function classifyAnkaraBus(row) {
  const hat = String(row.hat_kod || row.hat_no || row.kod || row.HAT_KOD || "").trim();
  const plate = String(row.plaka_no || row.plaka || row.PLAKA || "").toUpperCase();
  const arac = String(row.arac_no || row.kapi_no || row.ARAC_NO || "").trim();

  let foundKoruklu = false;
  let foundSolo = false;
  let foundOho = false;
  let foundElektrik = false;
  let foundMidibus = false;

  for (const [rawKey, rawVal] of Object.entries(row || {})) {
    const k = rawKey.toLowerCase();
    const v = String(rawVal ?? "").trim();
    const vl = v.toLowerCase();
    const vu = v.toUpperCase();

    if (k.includes("koruk") || k.includes("körük")) {
      if (vu === "1" || vu === "E" || vu === "EVET" || vu === "TRUE" || vu === "VAR" || vu === "Y" || vu === "K") {
        foundKoruklu = true;
      } else if (vu === "0" || vu === "H" || vu === "HAYIR" || vu === "FALSE" || vu === "N") {
        foundSolo = true;
      }
    }
    if (k === "hat_adi" || k === "ad" || k === "hat") continue;
    if (vl.includes("körük") || vl.includes("koruk") || vl.includes("18m") || vl.includes("18 m")) foundKoruklu = true;
    if (vl.includes("solo")) foundSolo = true;
    if (vl.includes("öho") || vl.includes("öta") || vl.includes("halk oto")) foundOho = true;
    if (vl.includes("elektrik") || vl.includes("belka") || vl.includes("e-ata") || vl.includes("bozankaya")) foundElektrik = true;
    if (vl.includes("midi") || vl.includes("atak") || vl.includes("karsan") || vl.includes("8.3m") || vl.includes("8m")) foundMidibus = true;
  }

  if (foundOho || plate.includes("HO") || /^(35|37)-/.test(arac) || /-(5|6|7)$/.test(hat)) {
    return "oho";
  }
  if (foundElektrik) return "elektrikli";

  const fleetYear = /^(\d{2})-/.exec(arac);
  const yy = fleetYear ? Number(fleetYear[1]) : null;
  if (foundKoruklu) {
    if (yy === 12 || yy === 13) return "man_mavi";
    return "koruklu";
  }
  if (foundSolo) {
    if (yy !== null && yy >= 7 && yy <= 11) return "man_solo";
    return "solo";
  }
  if (yy === 12 || yy === 13) return "man_mavi";
  if (yy !== null && yy >= 7 && yy <= 11) return "man_solo";
  if (foundMidibus) return "midibus";
  return "solo";
}

function normalizeRow(row) {
  const hatKod = String(row.hat_kod || row.hat_no || row.kod || row.HAT_KOD || "").trim();
  const hatAdi = String(row.hat_adi || row.hat_ad || row.ad || row.hat || row.HAT_ADI || "").trim();
  const aracNo = String(row.arac_no || row.kapi_no || row.ARAC_NO || "-").trim();
  const plaka = String(row.plaka_no || row.plaka || row.PLAKA || "").trim();
  const sureText = String(row.sure || row.SURE || "").trim();
  const saniyeRaw = row.saniye ?? row.SANIYE ?? row.kalan_saniye;
  const saniye = saniyeRaw !== undefined && saniyeRaw !== null && !isNaN(Number(saniyeRaw)) ? Number(saniyeRaw) : null;
  const lat = Number(row.lat ?? row.enlem ?? row.LAT ?? 0) || null;
  const lng = Number(row.lng ?? row.boylam ?? row.LNG ?? 0) || null;
  const stopNameHint = String(row.durak_adi || row.durak_ad || row.DURAK_ADI || "").trim();
  const isLive = Boolean(aracNo && aracNo !== "-" && saniye !== null && saniye < 900000);
  const out = {
    routeNo: hatKod,
    routeName: hatAdi || `Hat ${hatKod}`,
    fleetNo: aracNo,
    plate: plaka || (aracNo !== "-" ? `Filo ${aracNo}` : "Tarifeli Kalkış"),
    rawPlate: plaka,
    secLeft: isLive ? Math.max(0, saniye) : null,
    sureText: sureText || (isLive ? `${Math.ceil(saniye / 60)} dk` : "Sıradaki sefer"),
    isLive,
    lat,
    lng,
    busTypeKey: classifyAnkaraBus(row)
  };
  if (stopNameHint) out.stopNameHint = stopNameHint;
  return out;
}

async function fetchEgoRaw(params) {
  const qs = new URLSearchParams({ VER: "3.1.0", LAN: "tr", ...params });
  const resp = await fetchWithTimeout(`${EGO_HOST}?${qs.toString()}`, {
    headers: { "User-Agent": EGO_UA, "Accept": "application/json, text/plain, */*" }
  });
  if (!resp.ok) throw new Error(`EGO HTTP ${resp.status}`);
  const text = decodeTurkish(await resp.arrayBuffer());
  return extractRows(normalizeTurkishJson(text));
}

async function fetchEgo(params) {
  const rawRows = await fetchEgoRaw(params);
  const rows = rawRows.map(normalizeRow).filter(r => r.routeNo);
  rows.sort((a, b) => (a.isLive !== b.isLive ? (a.isLive ? -1 : 1) : ((a.secLeft ?? 9e9) - (b.secLeft ?? 9e9))));
  return rows;
}

function decodeHtmlEntities(s) {
  const named = {
    nbsp: " ", amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">",
    Ccedil: "Ç", ccedil: "ç", Ouml: "Ö", ouml: "ö", Uuml: "Ü", uuml: "ü"
  };
  return String(s || "")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => (name in named ? named[name] : full));
}

function stripTags(s) {
  return decodeHtmlEntities(String(s || "").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function extractScheduleColumn(rawCellHtml) {
  const out = [];
  const parts = String(rawCellHtml || "").split(/<br\s*\/?>/gi);
  for (const part of parts) {
    let line = stripTags(part);
    if (!/^\d{2}:\d{2}/.test(line)) continue;
    line = line.replace(/\s+-\s*$/, "").trim();
    if (line) out.push(line);
  }
  return out;
}

async function enrichStopsWithCoords(stops) {
  if (!stops || !stops.length) return stops;
  const BATCH = 16;
  for (let i = 0; i < stops.length; i += BATCH) {
    const slice = stops.slice(i, i + BATCH);
    await Promise.all(slice.map(async (st) => {
      const geo = await fetchStopGeo(st.code);
      if (geo) {
        st.lat = geo.lat;
        st.lng = geo.lng;
        if (!st.address && geo.address) st.address = geo.address;
      }
    }));
  }
  return stops;
}

async function fetchScheduleAndStops(hat) {
  const resp = await fetchWithTimeout("https://www.ego.gov.tr/HareketSaatleri", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Referer": "https://www.ego.gov.tr/hareketsaatleri",
      "User-Agent": EGO_UA
    },
    body: `hat_no1=${encodeURIComponent(hat)}`
  });
  if (!resp.ok) throw new Error(`EGO Tarife HTTP ${resp.status}`);
  const html = decodeTurkish(await resp.arrayBuffer());

  const meta = { hatAdi: "", kalkis: "", varis: "", mesafe: "", sure: "" };
  const weekday = [], saturday = [], sunday = [];
  const stops = [];

  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const rawTds = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(x => x[1]);
    if (rawTds.length === 0) continue;
    const tds = rawTds.map(x => stripTags(x));

    if (tds.length === 3 && tds[1] === ":") {
      const k = tds[0].toLocaleLowerCase("tr-TR");
      const v = tds[2];
      if (k.includes("hat ad")) meta.hatAdi = v;
      else if (k.includes("kalkış yeri") || k.includes("kalkis yeri")) meta.kalkis = v;
      else if (k.includes("varış yeri") || k.includes("varis yeri")) meta.varis = v;
      else if (k.includes("mesafe")) meta.mesafe = v;
      else if (k.includes("süre") || k.includes("sure")) meta.sure = v;
      continue;
    }

    if (tds.length === 3 && /^\d{2}:\d{2}/.test(tds[0])) {
      weekday.push(...extractScheduleColumn(rawTds[0]));
      saturday.push(...extractScheduleColumn(rawTds[1]));
      sunday.push(...extractScheduleColumn(rawTds[2]));
      continue;
    }

    if (tds.length >= 3 && /^\d{5}$/.test(tds[1])) {
      stops.push({ seq: Number(tds[0]) || stops.length + 1, code: tds[1], name: tds[2], address: tds[3] || "" });
    }
  }

  if (!stops.length) {
    try {
      const hStops = await fetchHibritRows({ FNC: "DuraklardanGecisSaatleri", HAT: hat });
      const seen = new Set();
      for (const r of hStops) {
        const code = String(r.kod || "").trim();
        if (!code || seen.has(code)) continue;
        seen.add(code);
        stops.push({ seq: Number(r.sira) || stops.length + 1, code, name: String(r.ad || "").trim(), address: "" });
      }
    } catch {}
  }

  await enrichStopsWithCoords(stops);

  return {
    hat,
    meta,
    weekday: weekday.slice(0, 300),
    saturday: saturday.slice(0, 300),
    sunday: sunday.slice(0, 300),
    stops
  };
}

async function fetchLineCatalog(q) {
  try {
    const rows = await fetchHibritRows({ FNC: "HatAra", QUERY: q || "" });
    if (rows && rows.length) {
      const ql = String(q || "").toLocaleLowerCase("tr-TR");
      return rows
        .filter(r => String(r.tur || "").includes("OTOBÜS"))
        .filter(r => !ql || String(r.kod || "").toLocaleLowerCase("tr-TR").includes(ql) || String(r.ad || "").toLocaleLowerCase("tr-TR").includes(ql))
        .slice(0, 80)
        .map(r => ({ code: String(r.kod).trim(), label: `${r.kod} - ${r.ad}` }));
    }
  } catch {}

  const resp = await fetchWithTimeout("https://www.ego.gov.tr/AjaxData/HatListesiOtobus", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Requested-With": "XMLHttpRequest",
      "Referer": "https://www.ego.gov.tr/hareketsaatleri",
      "User-Agent": EGO_UA
    },
    body: `hat_no=${encodeURIComponent(q || "")}`
  });
  if (!resp.ok) throw new Error(`EGO Hat Listesi HTTP ${resp.status}`);
  const html = decodeTurkish(await resp.arrayBuffer());
  const lines = [];
  for (const m of html.matchAll(/<option[^>]*value="([^"]+)"[^>]*>([\s\S]*?)<\/option>/gi)) {
    const code = stripTags(m[1]);
    const label = stripTags(m[2]);
    if (code && code !== "0") lines.push({ code, label });
  }
  return lines.slice(0, 80);
}

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { headers: makeHeaders("no-store, max-age=0") });
    const url = new URL(request.url);
    const origin = url.origin;

    if (url.pathname === "/api/raw") {
      const code = (url.searchParams.get("code") || "").replace(/\D/g, "").slice(0, 5);
      if (code.length < 4) return jsonResponse({ ok: false, error: "code zorunlu." }, 400);
      try {
        const raw = await fetchEgoRaw({ FNC: "Otobusler", DURAK: code });
        return jsonResponse({ ok: true, count: raw.length, sample: raw.slice(0, 5) }, 200, "no-store, max-age=0", true);
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "Zaman aşımı veya upstream hatası." }, 502);
      }
    }

    if (url.pathname === "/api/nearby") {
      const lat = Number(url.searchParams.get("lat"));
      const lng = Number(url.searchParams.get("lng"));
      const msf = Math.min(2500, Math.max(100, Number(url.searchParams.get("msf") || 600)));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return jsonResponse({ ok: false, error: "lat ve lng zorunlu." }, 400);
      try {
        const cacheKey = `${origin}/__cache/nearby/${lat.toFixed(4)}/${lng.toFixed(4)}/${msf}`;
        return await withEdgeCache(cacheKey, 600, async () => {
          const rows = await fetchHibritRows({ FNC: "YakinDuraklar", LAT: String(lat), LNG: String(lng), MSF: String(msf) });
          const stops = (rows || []).slice(0, 40).map(r => ({
            code: String(r.kod || "").trim(),
            name: String(r.ad || "").trim(),
            address: String(r.konum || "").trim(),
            lat: Number(r.lat),
            lng: Number(r.lng),
            distM: Number(r.msf) || 0,
            lines: String(r.hatlar || "").split(",").map(x => x.trim()).filter(Boolean)
          })).filter(s => s.code && Number.isFinite(s.lat) && Number.isFinite(s.lng));
          return { ok: true, count: stops.length, stops };
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "Yakın duraklar alınamadı." }, 502);
      }
    }

    if (url.pathname === "/api/stop-info") {
      const code = (url.searchParams.get("code") || "").replace(/\D/g, "").slice(0, 5);
      if (code.length < 4) return jsonResponse({ ok: false, error: "Geçerli durak no girin." }, 400);
      try {
        const cacheKey = `${origin}/__cache/stop-info/${code}`;
        return await withEdgeCache(cacheKey, 86400, async () => {
          const geo = await fetchStopGeo(code);
          return geo ? { ok: true, ...geo } : { ok: false, error: "Durak koordinatı bulunamadı." };
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "Durak bilgisi alınamadı." }, 502);
      }
    }

    if (url.pathname === "/api/stop") {
      const code = (url.searchParams.get("code") || "").replace(/\D/g, "").slice(0, 5);
      if (code.length < 4) return jsonResponse({ ok: false, error: "Geçerli durak no girin." }, 400);
      try {
        const cacheKey = `${origin}/__cache/stop/${code}`;
        return await withLiveMicroCache(cacheKey, 3, async () => {
          const [buses, geo] = await Promise.all([
            fetchEgo({ FNC: "Otobusler", DURAK: code }),
            fetchStopGeo(code)
          ]);
          const stopName = (geo && geo.name) || (buses.find(b => b.stopNameHint) || {}).stopNameHint || "";
          const payload = { ok: true, stopCode: code, fetchedAt: new Date().toISOString(), count: buses.length, buses };
          if (stopName) payload.stopName = stopName;
          if (geo) {
            payload.stopLat = geo.lat;
            payload.stopLng = geo.lng;
            if (geo.address) payload.stopAddress = geo.address;
          }
          return payload;
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "EGO sunucusu yanıt vermedi." }, 502);
      }
    }

    if (url.pathname === "/api/line") {
      const hat = (url.searchParams.get("hat") || "").trim().toUpperCase();
      const code = (url.searchParams.get("code") || "").replace(/\D/g, "").slice(0, 5);
      if (!hat || code.length < 4) return jsonResponse({ ok: false, error: "hat ve code zorunlu." }, 400);
      try {
        const cacheKey = `${origin}/__cache/line/${encodeURIComponent(hat)}/${code}`;
        return await withLiveMicroCache(cacheKey, 3, async () => {
          const buses = await fetchEgo({ FNC: "Otobus", HAT: hat, DURAK: code });
          return { ok: true, stopCode: code, hat, fetchedAt: new Date().toISOString(), count: buses.length, buses };
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "EGO sunucusu yanıt vermedi." }, 502);
      }
    }

    if (url.pathname === "/api/schedule") {
      const hat = (url.searchParams.get("hat") || "").trim().toUpperCase();
      if (!hat) return jsonResponse({ ok: false, error: "hat parametresi zorunlu." }, 400);
      try {
        const cacheKey = `${origin}/__cache/schedule-v26/${encodeURIComponent(hat)}`;
        return await withEdgeCache(cacheKey, 3600, async () => {
          const data = await fetchScheduleAndStops(hat);
          return { ok: true, ...data };
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "EGO tarife sunucusu yanıt vermedi." }, 502);
      }
    }

    if (url.pathname === "/api/lines") {
      const q = (url.searchParams.get("q") || "").trim();
      try {
        const cacheKey = `${origin}/__cache/lines-v26/${encodeURIComponent(q.toLowerCase())}`;
        return await withEdgeCache(cacheKey, 3600, async () => {
          const lines = await fetchLineCatalog(q);
          return { ok: true, count: lines.length, lines };
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message || "EGO hat listesi yanıt vermedi." }, 502);
      }
    }

    return jsonResponse({
      ok: true,
      service: "Ankara EGO PRO Canlı Proxy v2.6",
      endpoints: ["/api/stop", "/api/stop-info", "/api/line", "/api/schedule", "/api/lines", "/api/raw"]
    });
  }
};
