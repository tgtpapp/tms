// Sinh tự động từ web/src/lib/tabImport.ts bằng "npm run build:ext". Không sửa tay.

// src/lib/scheduleImport.ts
var pad = (n) => String(n).padStart(2, "0");
function isoFromParts(year, month, day) {
  const y = Number(year), m = Number(month), d = Number(day);
  if (!Number.isInteger(y) || y < 1900 || y > 2200 || !Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(d) || d < 1 || d > 31) return "";
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return "";
  return `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
}
var norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ").trim();
var routeKey = (s) => norm(s).replace(/\b(bx|ben xe)\b/g, " ").replace(/[⇄→⇒>–—-]+/g, "|").replace(/\s*\|\s*/g, "|").replace(/\s+/g, " ").trim();
var plateKey = (s) => String(s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
function parseVexere(txt) {
  const T = String(txt ?? "").replace(/\r/g, "").replace(/([^\s\d])(\d+\s+Chuyến\s*\()/g, "$1\n$2");
  const L = T.split("\n").map((x) => x.trim());
  const warn = [];
  const hdr = {};
  const cnt = {};
  const remaining = {};
  const isoMatches = [...T.matchAll(/(?:^|[^\d])(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?!\d)/g)];
  const dmyMatches = [...T.matchAll(/(?:^|[^\d])(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?!\d)/g)];
  const dateValues = [
    ...isoMatches.map((m) => isoFromParts(m[1], m[2], m[3])),
    ...dmyMatches.map((m) => isoFromParts(m[3], m[2], m[1]))
  ];
  const invalidOrConflictingDate = dateValues.some((value) => !value) || new Set(dateValues.filter(Boolean)).size > 1;
  const ngay = !invalidOrConflictingDate && dateValues.length ? dateValues[0] : "";
  if (invalidOrConflictingDate) warn.push("Ng\xE0y Vexere kh\xF4ng h\u1EE3p l\u1EC7 ho\u1EB7c c\xF3 nhi\u1EC1u ng\xE0y m\xE2u thu\u1EABn; kh\xF4ng \u0111\u01B0\u1EE3c \xE1p d\u1EE5ng l\u1ECBch n\xE0y.");
  const plateRe = /^\d{2}[A-ZĐ]{1,2}-\d{3,4}\.\d{2}$/i;
  const tmRe = /^(?:Đổi giờ)?\s*(\d{1,2}):(\d{2})$/;
  const chon = /^Chọn loại xe$/i;
  const NOISE = /^(Chưa (?:xếp|có) (?:xe|lái)|Chuyến bán vé|Chuyến chở hàng|Chuyến chạy|Ẩn\b|Vị trí xe|AUTO$|-$|Ghế ngồi|Giường|Chọn loại|Ẩn các|Giờ\b|Tuyến đường|Nhóm tuyến|ĐHX|Đổi giờ$|Chưa XB|Đã XB|Đã xuất bến|Đã hủy|Hủy)/i;
  const out = [];
  let route = "";
  let pendingHeader = null;
  let cand = "";
  let cur = null;
  const isRouteName = (x) => !NOISE.test(x) && x.length <= 80 && !/\d/.test(x) && x.split(" - ").length === 2;
  const nextNon = (i) => {
    let k = i + 1;
    while (k < L.length && !L[k]) k++;
    return k < L.length ? L[k] : "";
  };
  const setHeader = (name, header) => {
    const existing = hdr[name];
    if (existing) {
      if (existing.n !== header.n || existing.h !== header.h) {
        warn.push(`Tuy\u1EBFn ${name}: Vexere l\u1EB7p header nh\u01B0ng t\u1ED5ng chuy\u1EBFn kh\xF4ng nh\u1EA5t qu\xE1n; c\u1EA7n ki\u1EC3m tra ngu\u1ED3n.`);
      }
      return;
    }
    hdr[name] = header;
    remaining[name] = header.n;
  };
  for (let i = 0; i < L.length; i++) {
    const s = L[i];
    if (!s) continue;
    if (chon.test(s)) {
      cur = null;
      continue;
    }
    if (chon.test(nextNon(i))) {
      route = s;
      cand = s;
      if (pendingHeader) {
        setHeader(route, pendingHeader);
        pendingHeader = null;
      }
      cur = null;
      continue;
    }
    if (isRouteName(s)) {
      cand = s;
      if (pendingHeader) {
        route = s;
        setHeader(route, pendingHeader);
        pendingHeader = null;
      }
    }
    const h = s.match(/^(\d+)\s+Chuyến\s*\(([^)]*)\)/i);
    if (h) {
      const prev = L.slice(0, i).reverse().find((x) => x) ?? "";
      const header = { n: +h[1], h: +(h[2].match(/(\d+)\s*Hủy/i) ?? [0, 0])[1] };
      if (cand) route = cand;
      else if (prev && !NOISE.test(prev) && !/\d/.test(prev) && !chon.test(prev)) route = prev;
      else route = "";
      cand = "";
      if (route) {
        setHeader(route, header);
      } else {
        pendingHeader = header;
      }
      cur = null;
      continue;
    }
    const t = s.match(tmRe);
    if (t) {
      if (route && (remaining[route] ?? 0) > 0) {
        cur = { tuyen: route, gio: `${pad(+t[1])}:${t[2]}`, bks: "", lai: "", fin: false, huy: false, cho: 0, xacNhanChuaXe: false, xacNhanChuaLai: false };
        out.push(cur);
        cnt[route] = (cnt[route] ?? 0) + 1;
        remaining[route]--;
      }
      continue;
    }
    if (!cur) continue;
    if (/^(đã\s*)?hủy\b/i.test(s)) {
      cur.huy = true;
      cur.fin = true;
      continue;
    }
    if (cur.fin) continue;
    if (/^Chưa (?:xếp|có) xe$/i.test(s)) {
      cur.xacNhanChuaXe = true;
      continue;
    }
    if (/^Chưa (?:xếp|có) lái$/i.test(s)) {
      cur.xacNhanChuaLai = true;
      continue;
    }
    if (plateRe.test(s)) {
      cur.bks = s;
      continue;
    }
    const gh = s.match(/^(?:Ghế ngồi|Giường nằm|Limousine)\s+(\d+)\s*(chỗ|giường)/i);
    if (gh) {
      cur.cho = +gh[1];
      continue;
    }
    if (/^\d+%\s*\(\s*\d+\s*vé/i.test(s)) {
      if (/hủy/i.test(s.slice(s.indexOf(")") + 1))) cur.huy = true;
      cur.fin = true;
      continue;
    }
    if (NOISE.test(s)) continue;
    if (!cur.lai) cur.lai = s;
  }
  for (const r of Object.keys(hdr)) {
    const p = cnt[r] ?? 0, H = hdr[r];
    if (p !== H.n && p !== H.n - H.h) warn.push(`Tuy\u1EBFn ${r}: \u0111\u1ECDc \u0111\u01B0\u1EE3c ${p} chuy\u1EBFn nh\u01B0ng Vexere ghi ${H.n} chuy\u1EBFn${H.h ? ` (${H.h} h\u1EE7y)` : ""}. C\xF3 th\u1EC3 d\xE1n thi\u1EBFu ho\u1EB7c \u0111ang \u1EA9n chuy\u1EBFn.`);
  }
  const routeNames = Object.keys(hdr);
  const routes = routeNames.length;
  if (routes && !ngay) warn.push("Kh\xF4ng th\u1EA5y ng\xE0y trong n\u1ED9i dung d\xE1n: d\xF9ng ng\xE0y \u0111ang xem.");
  const toItem = (x) => ({ ngay, tuyen: x.tuyen, gio: x.gio, bks: x.bks, lai: x.lai, cho: x.cho, xacNhanChuaXe: x.xacNhanChuaXe, xacNhanChuaLai: x.xacNhanChuaLai });
  const items = out.filter((x) => !x.huy).map(toItem);
  const cancelledItems = out.filter((x) => x.huy).map(toItem);
  return { kind: routes ? "vexere" : "", items, cancelledItems, warn, routes, routeNames, ngay, nHuy: cancelledItems.length };
}

// src/lib/routes.ts
var SEP = /\s+([-–—])\s+/;
function reverseName(s) {
  const sep = SEP.exec(s)?.[1];
  if (!sep) return s;
  return s.split(SEP).filter((_x, i) => i % 2 === 0).reverse().join(` ${sep} `);
}
function dirName(r, d) {
  if (!r) return "";
  return d === "ve" ? r.name_ve?.trim() || reverseName(r.name) : r.name;
}

// src/lib/vexereCrewParity.ts
function matchesVexereCrewSnapshot(activeCrew, expectedDriverId) {
  if (!expectedDriverId) return activeCrew.length === 0;
  return activeCrew.length === 1 && activeCrew[0].staff_id === expectedDriverId && activeCrew[0].role === "lai_xe_1";
}

// src/lib/tabImport.ts
var HUY_TU_VEXERE = "Kh\xF4ng c\xF3 trong l\u1ECBch Vexere (thi\u1EBFu xe ho\u1EB7c l\xE1i; \u0111\u1ED3ng b\u1ED9 ngu\u1ED3n chu\u1EA9n)";
var HUY_TU_VEXERE_CU = "Kh\xF4ng c\xF3 t\xE0i x\u1EBF tr\xEAn l\u1ECBch Vexere";
var isHuyTuVexere = (t) => {
  const lyDo = t.cancel_reason ?? "";
  return t.status === "huy" && (lyDo.startsWith("Kh\xF4ng c\xF3 trong l\u1ECBch Vexere") || lyDo.startsWith(HUY_TU_VEXERE_CU));
};
var TZ = "Asia/Ho_Chi_Minh";
var hhmm = (iso) => new Date(iso).toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
var msg = (e) => e instanceof Error ? e.message : String(e);
var todayVn = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: TZ });
async function importNewTrips(text, db, today, tuyChon = {}) {
  const ngayTuongLai = today > todayVn();
  const huyChuyenCon = ngayTuongLai ? false : tuyChon.huyChuyenCon ?? true;
  const P = parseVexere(text);
  const canCoLich = P.items.length > 0 || P.kind === "vexere" && P.routeNames.length > 0;
  if (!canCoLich) {
    const mau = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    throw new Error(`Kh\xF4ng nh\u1EADn ra l\u1ECBch Vexere trong n\u1ED9i dung \u0111\u1ECDc \u0111\u01B0\u1EE3c. M\u1EDF \u0111\xFAng trang \u0110i\u1EC1u h\xE0nh xe r\u1ED3i th\u1EED l\u1EA1i. [\u0110\xE3 \u0111\u1ECDc: ${mau || "tr\u1ED1ng"}]`);
  }
  const parseWarnings = P.warn.filter((w) => !w.startsWith("Kh\xF4ng th\u1EA5y ng\xE0y trong n\u1ED9i dung d\xE1n"));
  if (parseWarnings.length) throw new Error(`D\u1EEF li\u1EC7u Vexere ch\u01B0a \u0111\u1EA7y \u0111\u1EE7; d\u1EEBng \u0111\u1ED3ng b\u1ED9 \u0111\u1EC3 tr\xE1nh c\u1EADp nh\u1EADt/h\u1EE7y nh\u1EA7m: ${parseWarnings.join(" | ")}`);
  if (tuyChon.requireDateMatch && P.ngay !== today && tuyChon.verifiedDate !== today) throw new Error(`Kh\xF4ng x\xE1c minh \u0111\u01B0\u1EE3c ng\xE0y tr\xEAn snapshot VeXeRe; ng\xE0y y\xEAu c\u1EA7u ${today}. D\u1EEBng tr\u01B0\u1EDBc khi ghi TMS.`);
  const ngay = P.ngay || today;
  if (P.ngay && P.ngay !== today) throw new Error(`Ng\xE0y Vexere ${P.ngay} kh\xF4ng kh\u1EDBp ng\xE0y y\xEAu c\u1EA7u ${today}.`);
  const out = { ngay, khong_huy: !huyChuyenCon, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0, doi_gio: 0, can_sua: [], khong_khop: [], loi: [], huy: [], giu_ve: [], partial_success: false };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);
  const [routes, trips, vehicles, staff] = await Promise.all([
    db.select("routes", "id, name, name_ve", {}),
    db.select("trips", "id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at, edit_unlocked_at", { service_date: ngay }),
    db.select("vehicles", "id, plate", {}),
    db.select("staff_members", "id, full_name, position", {})
  ]);
  const crew = trips.length ? await db.select("trip_crew", "trip_id, staff_id, role", {
    active: true,
    trip_id: trips.map((trip) => trip.id)
  }) : [];
  const opts = routes.flatMap((r) => ["di", "ve"].map((d) => ({ id: r.id, dir: d, k: routeKey(dirName(r, d)) })));
  const findRoute = (t) => {
    const found = opts.filter((o) => o.k === routeKey(t));
    if (found.length > 1) throw new Error(`Tuy\u1EBFn ${t} kh\u1EDBp nhi\u1EC1u tuy\u1EBFn/chi\u1EC1u trong TMS; d\u1EEBng \u0111\u1ED3ng b\u1ED9 \u0111\u1EC3 tr\xE1nh gh\xE9p nh\u1EA7m.`);
    return found[0] ?? null;
  };
  const keys = /* @__PURE__ */ new Set();
  for (const it of items) {
    const route = findRoute(it.tuyen);
    if (!route) continue;
    const key = `${route.id}|${route.dir}|${it.gio}`;
    if (keys.has(key)) throw new Error(`L\u1ECBch Vexere c\xF3 chuy\u1EBFn tr\xF9ng tuy\u1EBFn/chi\u1EC1u/gi\u1EDD: ${it.gio} ${it.tuyen}. Ch\u01B0a ghi d\u1EEF li\u1EC7u.`);
    keys.add(key);
  }
  if (!items.length && !P.nHuy && !P.routeNames.length) return out;
  const findVeh = (bks) => {
    if (!bks) return null;
    const matches = vehicles.filter((v) => plateKey(v.plate) === plateKey(bks));
    return matches.length === 1 ? matches[0] : null;
  };
  const findEmp = (n) => {
    if (!n) return null;
    const matches = staff.filter((s) => norm(s.full_name) === norm(n));
    return matches.length === 1 ? matches[0] : null;
  };
  const lai1 = (tripId) => crew.find((c) => c.trip_id === tripId && c.role === "lai_xe_1")?.staff_id ?? null;
  const routeName = (routeId, d) => dirName(routes.find((x) => x.id === routeId), d);
  const unknownRoutes = /* @__PURE__ */ new Set();
  for (const name of [...P.routeNames, ...items.map((x) => x.tuyen), ...(P.cancelledItems ?? []).map((x) => x.tuyen)]) {
    if (!findRoute(name)) unknownRoutes.add(name);
  }
  if (unknownRoutes.size) {
    throw new Error(`C\xF3 tuy\u1EBFn VeXeRe ch\u01B0a \xE1nh x\u1EA1 trong TMS: ${[...unknownRoutes].join(", ")}. D\u1EEBng to\xE0n b\u1ED9 l\u01B0\u1EE3t \u0111\u1ED3ng b\u1ED9 ng\xE0y ${ngay} tr\u01B0\u1EDBc khi ghi b\u1EA5t k\u1EF3 d\u1EEF li\u1EC7u n\xE0o.`);
  }
  const seenRoutes = /* @__PURE__ */ new Set();
  for (const name of [...P.routeNames, ...items.map((x) => x.tuyen)]) {
    const route = findRoute(name);
    if (route) seenRoutes.add(`${route.id}|${route.dir}`);
  }
  const explicitCancelIds = /* @__PURE__ */ new Set();
  for (const cancelled of P.cancelledItems ?? []) {
    const route = findRoute(cancelled.tuyen);
    if (!route) continue;
    seenRoutes.add(`${route.id}|${route.dir}`);
    const matches = trips.filter((t) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === cancelled.gio && (t.status === "mo" || t.status === "huy"));
    if (matches.length > 1) throw new Error(`D\xF2ng H\u1EE7y ${cancelled.gio} ${cancelled.tuyen} kh\u1EDBp nhi\u1EC1u chuy\u1EBFn TMS; kh\xF4ng th\u1EC3 x\xE1c \u0111\u1ECBnh duy nh\u1EA5t.`);
    if (matches[0]?.status === "mo") explicitCancelIds.add(matches[0].id);
  }
  const matched = /* @__PURE__ */ new Set();
  const hits = [];
  const reopens = [];
  const adds = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) {
      out.khong_khop.push(label);
      continue;
    }
    seenRoutes.add(`${route.id}|${route.dir}`);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} ch\u01B0a \xE1nh x\u1EA1 duy nh\u1EA5t trong TMS. D\u1EEBng to\xE0n b\u1ED9 ng\xE0y tr\u01B0\u1EDBc khi ghi.`);
    if (it.lai && !e) throw new Error(`${label}: l\xE1i xe ${it.lai} ch\u01B0a \xE1nh x\u1EA1 duy nh\u1EA5t trong TMS. D\u1EEBng to\xE0n b\u1ED9 ng\xE0y tr\u01B0\u1EDBc khi ghi.`);
    const cung = (t) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio;
    const moMatches = trips.filter((t) => cung(t) && t.status === "mo");
    const huyMatches = trips.filter((t) => cung(t) && t.status === "huy");
    if (moMatches.length + huyMatches.length > 1) throw new Error(`${label}: TMS c\xF3 nhi\u1EC1u chuy\u1EBFn tr\xF9ng gi\u1EDD; d\u1EEBng \u0111\u1ED3ng b\u1ED9 \u0111\u1EC3 tr\xE1nh gh\xE9p/h\u1EE7y nh\u1EA7m.`);
    const mo = moMatches[0];
    if (mo) {
      matched.add(mo.id);
      hits.push({ trip: mo, veh: v?.id ?? null, drv: e?.id ?? null, label });
      continue;
    }
    const huy = huyMatches[0];
    if (huy) {
      reopens.push({ trip: huy, veh: v?.id ?? null, drv: e?.id ?? null, label });
      continue;
    }
    adds.push({ route, time: it.gio, veh: v?.id ?? null, drv: e?.id ?? null, label });
  }
  const nhom = /* @__PURE__ */ new Map();
  for (const t of trips) {
    if (!["mo", "huy"].includes(t.status) || matched.has(t.id) || explicitCancelIds.has(t.id) || !seenRoutes.has(`${t.route_id}|${t.direction}`)) continue;
    const k = `${t.route_id}|${t.direction}`;
    const g = nhom.get(k) ?? { trips: [], adds: [] };
    g.trips.push(t);
    nhom.set(k, g);
  }
  for (const a of adds) nhom.get(`${a.route.id}|${a.route.dir}`)?.adds.push(a);
  for (const [groupKey, g] of nhom) {
    if (g.trips.length > 0 && g.adds.length > 0) {
      const [routeId, direction] = groupKey.split("|");
      const routeLabel = routeName(routeId, direction);
      if (g.trips.length !== 1 || g.adds.length !== 1) {
        throw new Error(`Kh\xF4ng x\xE1c \u0111\u1ECBnh duy nh\u1EA5t chuy\u1EBFn \u0111\u1ED5i gi\u1EDD \u1EDF tuy\u1EBFn/chi\u1EC1u ${routeLabel}: TMS c\xF2n ${g.trips.length}, Vexere c\xF3 ${g.adds.length} \u1EE9ng vi\xEAn. Kh\xF4ng gh\xE9p g\u1EA7n nh\u1EA5t.`);
      }
      const oldTrip = g.trips[0];
      const sourceTrip = g.adds[0];
      const durationMs = new Date(oldTrip.arrive_at).getTime() - new Date(oldTrip.depart_at).getTime();
      if (!Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Error(`Kh\xF4ng x\xE1c minh \u0111\u01B0\u1EE3c th\u1EDDi l\u01B0\u1EE3ng chuy\u1EBFn c\u0169 \u0111\u1EC3 c\u1EADp nh\u1EADt gi\u1EDD Vexere: ${sourceTrip.label}`);
      }
      const depart = /* @__PURE__ */ new Date(`${ngay}T${sourceTrip.time}:00+07:00`);
      if (Number.isNaN(depart.getTime())) throw new Error(`Gi\u1EDD Vexere kh\xF4ng h\u1EE3p l\u1EC7: ${sourceTrip.label}`);
      const changedTime = {
        depart_at: depart.toISOString(),
        arrive_at: new Date(depart.getTime() + durationMs).toISOString()
      };
      if (oldTrip.status === "huy") {
        reopens.push({ trip: oldTrip, veh: sourceTrip.veh, drv: sourceTrip.drv, label: sourceTrip.label, ...changedTime });
      } else {
        hits.push({ trip: oldTrip, veh: sourceTrip.veh, drv: sourceTrip.drv, label: sourceTrip.label, ...changedTime });
        matched.add(oldTrip.id);
      }
      const addIndex = adds.indexOf(sourceTrip);
      if (addIndex >= 0) adds.splice(addIndex, 1);
      out.doi_gio++;
    }
  }
  const missingCandidates = trips.filter((t) => t.status === "mo" && seenRoutes.has(`${t.route_id}|${t.direction}`) && !matched.has(t.id) && (huyChuyenCon || explicitCancelIds.has(t.id)));
  const missing = [];
  for (const t of missingCandidates) {
    missing.push(t);
  }
  const plan = [];
  const reopenEligible = reopens;
  for (const h of hits) {
    const curV = h.trip.vehicle_id;
    const curD = lai1(h.trip.id);
    const newV = h.veh;
    const newD = h.drv;
    const hasUnprovidedCrew = crew.some((x) => x.trip_id === h.trip.id && !!x.role && x.role !== "lai_xe_1");
    const unchanged = newV === curV && newD === curD && !hasUnprovidedCrew;
    if (unchanged) out.da_co++;
    const overwrite = !!curV && newV !== curV || !!curD && newD !== curD;
    plan.push({ trip_id: h.trip.id, route_id: h.trip.route_id, direction: h.trip.direction, vehicle_id: newV, driver1: newD, depart_at: h.depart_at ?? h.trip.depart_at, arrive_at: h.arrive_at ?? h.trip.arrive_at, label: h.label, kind: "hit", overwrite, unchanged });
  }
  const reopenIds = reopenEligible.map((r) => r.trip.id);
  for (const r of reopenEligible) {
    plan.push({ trip_id: r.trip.id, route_id: r.trip.route_id, direction: r.trip.direction, vehicle_id: r.veh, driver1: r.drv, depart_at: r.depart_at ?? r.trip.depart_at, arrive_at: r.arrive_at ?? r.trip.arrive_at, label: r.label, kind: "mo_lai", overwrite: false });
  }
  const addPayload = adds.map((a) => ({
    route_id: a.route.id,
    direction: a.route.dir,
    depart_time: a.time,
    vehicle_id: a.veh,
    driver1: a.drv,
    note: null
  }));
  const rows = plan;
  const cancelIds = missing.map((t) => t.id);
  const failedAssignmentIds = /* @__PURE__ */ new Set();
  try {
    const result = await db.rpc("sync_vexere_day_scoped", {
      p_service_date: ngay,
      p_reopen_ids: reopenIds,
      p_adds: addPayload,
      p_rows: rows.map(({ trip_id, route_id, direction, vehicle_id, driver1, depart_at, arrive_at }) => ({
        trip_id,
        route_id,
        direction,
        vehicle_id,
        driver1,
        ...depart_at && arrive_at ? { depart_at, arrive_at } : {}
      })),
      p_cancel_ids: cancelIds,
      p_scope: [...seenRoutes].map((key) => {
        const [route_id, direction] = key.split("|");
        return { route_id, direction };
      })
    });
    if (!result?.atomic || result.service_date !== ngay) {
      throw new Error("RPC kh\xF4ng x\xE1c nh\u1EADn \u0111\xFAng ng\xE0y ho\u1EB7c kh\xF4ng x\xE1c nh\u1EADn t\xEDnh nguy\xEAn t\u1EED.");
    }
    out.partial_success = result.partial_success ?? false;
    out.mo_lai = result.reopened_trip_ids?.length ?? 0;
    const cancelledIds = new Set(result.cancelled_trip_ids ?? []);
    out.moi = (result.created_trip_ids ?? []).filter((id) => !cancelledIds.has(id)).length;
    out.huy = [
      ...missing.filter((t) => cancelledIds.has(t.id)).map((t) => `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`)
    ];
    for (const assigned of result.assignment_results ?? []) {
      if (!assigned.ok) {
        failedAssignmentIds.add(assigned.trip_id);
        out.loi.push(`Vexere ch\u01B0a \xE1p d\u1EE5ng \u0111\u01B0\u1EE3c chuy\u1EBFn ${assigned.trip_id}; ph\xE2n c\xF4ng c\u0169 c\u1EE7a chuy\u1EBFn n\xE0y \u0111\u01B0\u1EE3c gi\u1EEF nguy\xEAn: ${assigned.error ?? "l\u1ED7i kh\xF4ng x\xE1c \u0111\u1ECBnh"}`);
        continue;
      }
      const p = rows.find((a) => a.trip_id === assigned.trip_id);
      const planRow = plan.find((a) => a.trip_id === assigned.trip_id);
      if (p?.kind === "hit" && planRow && !planRow.unchanged) {
        if (planRow.overwrite) out.cap_nhat++;
        else out.bo_sung++;
      }
    }
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? String(err.code ?? "") : "";
    if (/^[0-9A-Z]{5}$/.test(code)) {
      out.loi.push(`\u0110\u1ED3ng b\u1ED9 ng\xE0y ${ngay} b\u1ECB CSDL t\u1EEB ch\u1ED1i (SQLSTATE ${code}); giao d\u1ECBch \u0111\xE3 rollback to\xE0n b\u1ED9 ng\xE0y: ${msg(err)}. Kh\xF4ng c\xF3 thay \u0111\u1ED5i n\xE0o \u0111\u01B0\u1EE3c x\xE1c nh\u1EADn.`);
      return out;
    }
    out.loi.push(`Kh\xF4ng x\xE1c nh\u1EADn \u0111\u01B0\u1EE3c k\u1EBFt qu\u1EA3 \u0111\u1ED3ng b\u1ED9 ng\xE0y ${ngay}: ${msg(err)}. H\xE3y t\u1EA3i l\u1EA1i d\u1EEF li\u1EC7u v\xE0 ki\u1EC3m tra tr\u01B0\u1EDBc khi th\u1EED l\u1EA1i; giao d\u1ECBch c\xF3 th\u1EC3 \u0111\xE3 \u0111\u01B0\u1EE3c ghi.`);
  }
  try {
    const readBackTrips = await db.select("trips", "id, route_id, direction, depart_at, arrive_at, vehicle_id, status, cancel_reason, departed_at", { service_date: ngay });
    const readBackCrew = readBackTrips.length ? await db.select("trip_crew", "trip_id, staff_id, role", {
      active: true,
      trip_id: readBackTrips.map((trip) => trip.id)
    }) : [];
    const sourceKeys = /* @__PURE__ */ new Set();
    const parityErrors = [];
    for (const it of items) {
      const route = findRoute(it.tuyen);
      if (!route) continue;
      const key = `${route.id}|${route.dir}|${it.gio}`;
      sourceKeys.add(key);
      const matches = readBackTrips.filter((t) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
      if (matches.length !== 1) {
        parityErrors.push(`${it.gio} ${it.tuyen}: TMS c\xF3 ${matches.length} chuy\u1EBFn, y\xEAu c\u1EA7u \u0111\xFAng 1`);
        continue;
      }
      const trip = matches[0];
      if (trip.status !== "mo") {
        parityErrors.push(`${it.gio} ${it.tuyen}: tr\u1EA1ng th\xE1i chuy\u1EBFn kh\xF4ng kh\u1EDBp ngu\u1ED3n \u0111ang ho\u1EA1t \u0111\u1ED9ng`);
        continue;
      }
      if (failedAssignmentIds.has(trip.id)) continue;
      const vehicle = findVeh(it.bks);
      const driver = findEmp(it.lai);
      if (!it.bks && trip.vehicle_id !== null) parityErrors.push(`${it.gio} ${it.tuyen}: ngu\u1ED3n kh\xF4ng x\u1EBFp xe nh\u01B0ng TMS c\xF2n xe c\u0169`);
      if (it.bks && vehicle && trip.vehicle_id !== vehicle.id) parityErrors.push(`${it.gio} ${it.tuyen}: sai xe sau khi ghi`);
      const activeCrew = readBackCrew.filter((x) => x.trip_id === trip.id);
      if (!matchesVexereCrewSnapshot(activeCrew, driver?.id ?? null)) {
        parityErrors.push(`${it.gio} ${it.tuyen}: t\u1ED5 l\xE1i TMS kh\xF4ng kh\u1EDBp ch\xEDnh x\xE1c ph\xE2n c\xF4ng Vexere (k\u1EC3 c\u1EA3 l\xE1i ph\u1EE5/ph\u1EE5 xe c\u0169)`);
      }
    }
    if (huyChuyenCon) {
      for (const trip of readBackTrips.filter((t) => t.status === "mo" && seenRoutes.has(`${t.route_id}|${t.direction}`))) {
        const key = `${trip.route_id}|${trip.direction}|${hhmm(trip.depart_at)}`;
        if (!sourceKeys.has(key)) parityErrors.push(`TMS c\xF2n chuy\u1EBFn th\u1EEBa ${hhmm(trip.depart_at)} ${routeName(trip.route_id, trip.direction)}`);
      }
    }
    if (parityErrors.length) out.loi.push(`\u0110\u1ED1i chi\u1EBFu l\u1EA1i sau \u0111\u1ED3ng b\u1ED9 kh\xF4ng \u0111\u1EA1t: ${parityErrors.slice(0, 20).join(" | ")}`);
  } catch (err) {
    out.loi.push(`Kh\xF4ng \u0111\u1ECDc x\xE1c minh l\u1EA1i \u0111\u01B0\u1EE3c l\u1ECBch TMS sau \u0111\u1ED3ng b\u1ED9: ${msg(err)}`);
  }
  return out;
}
function summarizeImport(r) {
  const d = r.ngay.split("-");
  const parts = r.loi.length ? [r.partial_success ? `\u0110\u1ED3ng b\u1ED9 l\u1ECBch ng\xE0y ${d[2]}/${d[1]}/${d[0]} \u0110\xC3 C\u1EACP NH\u1EACT M\u1ED8T PH\u1EA6N theo Vexere; chuy\u1EBFn l\u1ED7i gi\u1EEF nguy\xEAn ph\xE2n c\xF4ng c\u0169` : `\u0110\u1ED3ng b\u1ED9 l\u1ECBch ng\xE0y ${d[2]}/${d[1]}/${d[0]} CH\u01AFA HO\xC0N T\u1EA4T, ch\u01B0a x\xE1c nh\u1EADn c\u1EADp nh\u1EADt \u0111\u1EA7y \u0111\u1EE7 theo Vexere`] : [`L\u1ECBch ng\xE0y ${d[2]}/${d[1]}/${d[0]}: th\xEAm m\u1EDBi ${r.moi} chuy\u1EBFn, b\u1ECF qua ${r.da_co} chuy\u1EBFn \u0111\xE3 c\xF3`];
  if (r.mo_lai) parts.push(`m\u1EDF l\u1EA1i ${r.mo_lai} chuy\u1EBFn Vexere c\xF3 l\u1EA1i`);
  if (r.bo_sung) parts.push(`\u0111i\u1EC1n xe / l\xE1i cho ${r.bo_sung} chuy\u1EBFn ch\u01B0a x\u1EBFp`);
  if (r.cap_nhat) parts.push(`c\u1EADp nh\u1EADt xe / l\xE1i theo Vexere cho ${r.cap_nhat} chuy\u1EBFn`);
  if (r.huy.length) parts.push(`\u0111\xE3 \xE1p d\u1EE5ng tr\u1EA1ng th\xE1i h\u1EE7y theo Vexere cho ${r.huy.length} chuy\u1EBFn; v\xE9 v\xE0 d\u1EEF li\u1EC7u giao d\u1ECBch v\u1EABn \u0111\u01B0\u1EE3c gi\u1EEF: ${r.huy.slice(0, 5).join("; ")}`);
  if (r.giu_ve.length) parts.push(`${r.giu_ve.length} chuy\u1EBFn c\xF3 th\xF4ng tin v\xE9 c\u1EA7n \u0111\u1ED1i chi\u1EBFu: ${r.giu_ve.slice(0, 5).join("; ")}`);
  if (r.can_sua.length) parts.push(`${r.can_sua.length} chuy\u1EBFn c\u1EA7n s\u1EEDa tay (ch\u01B0a thay \u0111\u1ED5i): ${r.can_sua.slice(0, 5).join("; ")}`);
  if (r.khong_khop.length) parts.push(`${r.khong_khop.length} d\xF2ng kh\xF4ng kh\u1EDBp trong app: ${r.khong_khop.slice(0, 5).join("; ")}`);
  if (r.loi.length) parts.push(`${r.loi.length} l\u1ED7i: ${r.loi.slice(0, 3).join("; ")}`);
  return parts.join(". ") + ".";
}
export {
  HUY_TU_VEXERE,
  HUY_TU_VEXERE_CU,
  importNewTrips,
  isHuyTuVexere,
  summarizeImport,
  todayVn
};
