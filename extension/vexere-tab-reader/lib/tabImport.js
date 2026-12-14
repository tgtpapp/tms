// Sinh tự động từ web/src/lib/tabImport.ts bằng "npm run build:ext". Không sửa tay.

// src/lib/scheduleImport.ts
var pad = (n) => String(n).padStart(2, "0");
var norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/\s+/g, " ").trim();
var routeKey = (s) => norm(s).replace(/\b(bx|ben xe)\b/g, " ").replace(/[⇄→⇒>–—-]+/g, "|").replace(/\s*\|\s*/g, "|").replace(/\s+/g, " ").trim();
var plateKey = (s) => String(s ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
function parseVexere(txt) {
  const T = String(txt ?? "").replace(/\r/g, "").replace(/([^\s\d])(\d+\s+Chuyến\s*\()/g, "$1\n$2");
  const L = T.split("\n").map((x) => x.trim());
  const warn = [];
  const hdr = {};
  const cnt = {};
  const dm = T.match(/(\d{2})\/(\d{2})\/(\d{4})/) ?? T.match(/(\d{2})-(\d{2})-(\d{4})/);
  const ngay = dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : "";
  const plateRe = /^\d{2}[A-ZĐ]{1,2}-\d{3,4}\.\d{2}$/i;
  const tmRe = /^(?:Đổi giờ)?\s*(\d{1,2}):(\d{2})$/;
  const chon = /^Chọn loại xe$/i;
  const NOISE = /^(Chuyến bán vé|Chuyến chở hàng|Chuyến chạy|Ẩn\b|Vị trí xe|AUTO$|-$|Ghế ngồi|Giường|Chọn loại|Ẩn các|Giờ\b|Tuyến đường|Nhóm tuyến|ĐHX|Đổi giờ$|Chưa XB|Đã XB)/i;
  const out = [];
  let route = "";
  let cand = "";
  let cur = null;
  const isRouteName = (x) => !NOISE.test(x) && x.length <= 80 && !/\d/.test(x) && x.split(" - ").length === 2;
  const nextNon = (i) => {
    let k = i + 1;
    while (k < L.length && !L[k]) k++;
    return k < L.length ? L[k] : "";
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
      cur = null;
      continue;
    }
    if (isRouteName(s)) cand = s;
    const h = s.match(/^(\d+)\s+Chuyến\s*\(([^)]*)\)/i);
    if (h) {
      const prev = L.slice(0, i).reverse().find((x) => x) ?? "";
      if (cand) route = cand;
      else if (prev && !NOISE.test(prev) && !/\d/.test(prev) && !chon.test(prev)) route = prev;
      cand = "";
      if (route) hdr[route] = { n: +h[1], h: +(h[2].match(/(\d+)\s*Hủy/i) ?? [0, 0])[1] };
      cur = null;
      continue;
    }
    const t = s.match(tmRe);
    if (t && route) {
      cur = { tuyen: route, gio: `${pad(+t[1])}:${t[2]}`, bks: "", lai: "", fin: false, huy: false, cho: 0 };
      out.push(cur);
      cnt[route] = (cnt[route] ?? 0) + 1;
      continue;
    }
    if (!cur || cur.fin) continue;
    if (/^(đã\s*)?hủy\b/i.test(s)) {
      cur.huy = true;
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
  const routes = Object.keys(hdr).length;
  if (routes && !ngay) warn.push("Kh\xF4ng th\u1EA5y ng\xE0y trong n\u1ED9i dung d\xE1n: d\xF9ng ng\xE0y \u0111ang xem.");
  const items = out.filter((x) => !x.huy).map((x) => ({ ngay, tuyen: x.tuyen, gio: x.gio, bks: x.bks, lai: x.lai, cho: x.cho }));
  const nHuy = Math.max(out.length - items.length, Object.values(hdr).reduce((n, h) => n + h.h, 0));
  return { kind: routes ? "vexere" : "", items, warn, routes, ngay, nHuy, routeNames: Object.keys(hdr) };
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

// src/lib/tabImport.ts
var HUY_TU_VEXERE = "Kh\xF4ng c\xF3 trong l\u1ECBch Vexere (t\u1EF1 h\u1EE7y khi \u0111\u1ECDc l\u1ECBch: kh\xF4ng c\xF3 xe, l\xE1i, ch\u01B0a b\xE1n v\xE9)";
var HUY_TU_VEXERE_CU = "Kh\xF4ng c\xF3 t\xE0i x\u1EBF tr\xEAn l\u1ECBch Vexere";
var isHuyTuVexere = (t) => {
  const lyDo = t.cancel_reason ?? "";
  return t.status === "huy" && (lyDo.startsWith("Kh\xF4ng c\xF3 trong l\u1ECBch Vexere") || lyDo.startsWith(HUY_TU_VEXERE_CU));
};
var TZ = "Asia/Ho_Chi_Minh";
var hhmm = (iso) => new Date(iso).toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
var msg = (e) => e instanceof Error ? e.message : String(e);
var vnIso = (ngay, gio) => `${ngay}T${gio}:00+07:00`;
var todayVn = () => (/* @__PURE__ */ new Date()).toLocaleDateString("sv-SE", { timeZone: TZ });
async function importNewTrips(text, db, today, tuyChon = {}) {
  const huyChuyenCon = tuyChon.huyChuyenCon ?? true;
  const P = parseVexere(text);
  const canCoLich = P.items.length > 0 || P.routes > 0 && P.nHuy > 0 && (P.routeNames?.length ?? 0) > 0;
  if (!canCoLich) {
    const mau = String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    throw new Error(`Kh\xF4ng nh\u1EADn ra l\u1ECBch Vexere trong n\u1ED9i dung \u0111\u1ECDc \u0111\u01B0\u1EE3c. M\u1EDF \u0111\xFAng trang \u0110i\u1EC1u h\xE0nh xe r\u1ED3i th\u1EED l\u1EA1i. [\u0110\xE3 \u0111\u1ECDc: ${mau || "tr\u1ED1ng"}]`);
  }
  const parseWarnings = P.warn.filter((w) => !w.startsWith("Kh\xF4ng th\u1EA5y ng\xE0y trong n\u1ED9i dung d\xE1n"));
  if (parseWarnings.length) throw new Error(`D\u1EEF li\u1EC7u Vexere ch\u01B0a \u0111\u1EA7y \u0111\u1EE7; d\u1EEBng \u0111\u1ED3ng b\u1ED9 \u0111\u1EC3 tr\xE1nh c\u1EADp nh\u1EADt/h\u1EE7y nh\u1EA7m: ${parseWarnings.join(" | ")}`);
  if (tuyChon.requireDateMatch && P.ngay !== today && tuyChon.verifiedDate !== today) throw new Error(`Không xác minh được ngày trên snapshot VeXeRe; ngày yêu cầu ${today}. Dừng trước khi ghi TMS.`);
  const ngay = P.ngay || today;
  if (P.ngay && P.ngay !== today) throw new Error(`Ng\xE0y Vexere ${P.ngay} kh\xF4ng kh\u1EDBp ng\xE0y y\xEAu c\u1EA7u ${today}.`);
  const out = { ngay, khong_huy: !huyChuyenCon, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0, doi_gio: 0, can_sua: [], khong_khop: [], loi: [], huy: [], giu_ve: [] };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);
  const [routes, trips, vehicles, staff, crew] = await Promise.all([
    db.select("routes", "id, name, name_ve", { is_active: true }),
    db.select("trips", "id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at", { service_date: ngay }),
    db.select("vehicles", "id, plate", { is_active: true }),
    db.select("staff_members", "id, full_name, position", { is_active: true }),
    db.select("trip_crew", "trip_id, staff_id", { role: "lai_xe_1", active: true })
  ]);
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
  if (!items.length && !P.nHuy) return out;
  const findVeh = (bks) => {
    if (!bks) return null;
    const matches = vehicles.filter((v) => plateKey(v.plate) === plateKey(bks));
    return matches.length === 1 ? matches[0] : null;
  };
  const findEmp = (n) => {
    if (!n) return null;
    const c = staff.filter((s) => norm(s.full_name) === norm(n));
    const drivers = c.filter((s) => s.position === "lai_xe");
    return drivers.length === 1 ? drivers[0] : null;
  };
  const lai1 = (tripId) => crew.find((c) => c.trip_id === tripId)?.staff_id ?? null;
  const routeName = (routeId, d) => dirName(routes.find((x) => x.id === routeId), d);
  const coVeCache = /* @__PURE__ */ new Map();
  const coVe = async (tripId) => {
    if (!coVeCache.has(tripId)) {
      const ve = await db.select("seat_inventory", "status", { trip_id: tripId });
      coVeCache.set(tripId, ve.some((x) => ["giu", "dat", "da_tt", "cho_xep"].includes(x.status)));
    }
    return coVeCache.get(tripId);
  };
  const unknownRoutes = /* @__PURE__ */ new Set();
  for (const name of [...P.routeNames ?? [], ...items.map((x) => x.tuyen)]) {
    if (!findRoute(name)) unknownRoutes.add(name);
  }
  if (unknownRoutes.size) {
    throw new Error(`Có tuyến VeXeRe chưa ánh xạ trong TMS: ${[...unknownRoutes].join(", ")}. Dừng toàn bộ lượt đồng bộ ngày ${ngay} trước khi ghi bất kỳ dữ liệu nào.`);
  }
  const seenRoutes = /* @__PURE__ */ new Set();
  for (const name of P.routeNames ?? []) {
    const route = findRoute(name);
    if (route) seenRoutes.add(route.id);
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
    seenRoutes.add(route.id);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} ch\u01B0a \u00E1nh x\u1EA1 duy nh\u1EA5t trong TMS. D\u1EEBng to\xE0n b\u1ED9 ng\xE0y tr\u01B0\u1EDBc khi ghi.`);
    if (it.lai && !e) throw new Error(`${label}: l\xE1i xe ${it.lai} ch\u01B0a \u00E1nh x\u1EA1 duy nh\u1EA5t trong TMS. D\u1EEBng to\xE0n b\u1ED9 ng\xE0y tr\u01B0\u1EDBc khi ghi.`);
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
    if (t.status !== "mo" || matched.has(t.id) || !seenRoutes.has(t.route_id)) continue;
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
      throw new Error(`Không xác định được danh tính chuyến ở tuyến/chiều ${routeLabel}: TMS còn ${g.trips.length} chuyến chưa khớp giờ và VeXeRe có ${g.adds.length} chuyến chưa khớp. Không có mã chuyến ổn định để xác nhận đổi giờ hay chuyến mới; đã dừng trước khi ghi dữ liệu.`);
    }
  }
  // Preflight vé và lịch sử trước BẤT KỲ thao tác ghi nào.
  for (const h of hits) {
    if (h.veh && h.veh !== h.trip.vehicle_id && await coVe(h.trip.id)) {
      throw new Error(`Chuy\u1EBFn ${h.label} \u0111ang c\xF3 v\xE9; VeXeRe \u0111\u1ED5i xe nh\u01B0ng TMS ph\u1EA3i gi\u1EEF nguy\u00EAn v\xE9 v\u00E0 s\u01A1 \u0111\u1ED3 gh\u1EBF. D\u1EEBng to\xE0n b\u1ED9 ng\u00E0y, c\u1EA7n x\u1EED l\xFD th\u1EE7 c\xF4ng.`);
    }
  }
  for (const r of reopens) {
    if (await coVe(r.trip.id)) {
      throw new Error(`Chuy\u1EBFn ${r.label} \u0111\u00E3 h\u1EE7y nh\u01B0ng c\xF2n v\xE9. Kh\xF4ng t\u1EF1 m\u1EDF l\u1EA1i ho\u1EB7c thay \u0111\u1ED5i v\xE9; d\u1EEBng to\xE0n b\u1ED9 ng\u00E0y.`);
    }
  }
  if (huyChuyenCon) {
    const missing = trips.filter((t) => t.status === "mo" && seenRoutes.has(t.route_id) && !matched.has(t.id));
    for (const t of missing) {
      const label = `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`;
      if (t.departed_at) throw new Error(`Chuy\u1EBFn ${label} \u0111\u00E3 xu\u1EA5t b\u1EBFn nh\u01B0ng kh\xF4ng c\xF2n trong snapshot VeXeRe. D\u1EEBng to\xE0n b\u1ED9 ng\u00E0y, kh\xF4ng t\u1EF1 h\u1EE7y l\u1ECBch s\u1EED.`);
      if (await coVe(t.id)) throw new Error(`Chuy\u1EBFn ${label} kh\xF4ng c\xF2n trong VeXeRe nh\u01B0ng \u0111ang c\xF3 v\xE9. Gi\u1EEF nguy\u00EAn v\xE9 v\u00E0 d\u1EEBng to\xE0n b\u1ED9 ng\u00E0y.`);
    }
  }

  const plan = [];
  for (const h of hits) {
    const curV = h.trip.vehicle_id;
    const curD = lai1(h.trip.id);
    const newV = h.veh ?? curV;
    const newD = h.drv ?? curD;
    const doi = !!h.gio && hhmm(h.trip.depart_at) !== h.gio;
    if (!doi && newV === curV && newD === curD) {
      out.da_co++;
      continue;
    }
    const overwrite = !!curV && newV !== curV || !!curD && newD !== curD;
    const row = { trip_id: h.trip.id, vehicle_id: newV, driver1: newD, label: h.label, kind: doi ? "doi_gio" : "hit", overwrite };
    if (doi) {
      row.depart_at = vnIso(ngay, h.gio);
      row.arrive_at = new Date(Date.parse(row.depart_at) + (Date.parse(h.trip.arrive_at) - Date.parse(h.trip.depart_at))).toISOString();
    }
    plan.push(row);
  }
  for (const r of reopens) {
    try {
      if (await coVe(r.trip.id)) {
        out.can_sua.push(`${r.label} (\u0111\xE3 h\u1EE7y v\xE0 c\xF3 v\xE9: kh\xF4ng m\u1EDF l\u1EA1i)`);
        continue;
      }
      await db.rpc("reopen_trip", { p_trip_id: r.trip.id });
      out.mo_lai++;
      if (r.veh || r.drv) plan.push({ trip_id: r.trip.id, vehicle_id: r.veh, driver1: r.drv, label: r.label, kind: "mo_lai", overwrite: false });
    } catch (err) {
      out.loi.push(`M\u1EDF l\u1EA1i ${r.label}: ${msg(err)}`);
    }
  }
  for (const a of adds) {
    try {
      const tripId = await db.rpc("add_extra_trip", { p_route_id: a.route.id, p_direction: a.route.dir, p_date: ngay, p_time: a.time, p_note: null });
      out.moi++;
      if (a.veh || a.drv) plan.push({ trip_id: tripId, vehicle_id: a.veh, driver1: a.drv, label: a.label, kind: "them", overwrite: false });
    } catch (err) {
      out.loi.push(`${a.label}: ${msg(err)}`);
    }
  }
  const rows = plan.filter((p) => p.vehicle_id || p.driver1 || p.depart_at);
  if (rows.length) {
    try {
      const res = await db.rpc("import_schedule", {
        p_rows: rows.map(({ trip_id, vehicle_id, driver1, depart_at, arrive_at }) => ({ trip_id, vehicle_id, driver1, ...depart_at ? { depart_at, arrive_at } : {} })),
        p_src: "Tab Vexere",
        p_scope: [...seenRoutes]
      });
      for (const x of res) {
        const p = rows.find((a) => a.trip_id === x.trip_id);
        if (!x.ok) {
          out.loi.push(`${p?.label ?? "chuy\u1EBFn"}: ${x.error ?? "l\u1ED7i"}`);
          continue;
        }
        if (p?.kind === "doi_gio") out.doi_gio++;
        if (p?.kind === "hit" || p?.kind === "doi_gio") {
          if (p.overwrite) out.cap_nhat++;
          else if (p.kind === "hit") out.bo_sung++;
        }
      }
    } catch (err) {
      out.loi.push(`X\u1EBFp xe / l\xE1i: ${msg(err)}`);
    }
  }
  // Chỉ hủy chuyến dư sau khi toàn bộ preflight và các thao tác cập nhật trước đó không có lỗi.
  if (huyChuyenCon && out.loi.length === 0 && unknownRoutes.size === 0) {
    const khongCon = trips.filter((t) => t.status === "mo" && seenRoutes.has(t.route_id) && !matched.has(t.id));
    for (const t of khongCon) {
      const label = `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`;
      if (t.departed_at) {
        out.can_sua.push(`${label} (\u0111\xE3 xu\u1EA5t b\u1EBFn: kh\xF3a, kh\xF4ng h\u1EE7y)`);
        continue;
      }
      try {
        if (await coVe(t.id)) {
          out.giu_ve.push(label);
          continue;
        }
        await db.rpc("cancel_trip", { p_trip_id: t.id, p_reason: HUY_TU_VEXERE });
        out.huy.push(label);
      } catch (err) {
        out.loi.push(`H\u1EE7y ${label}: ${msg(err)}`);
      }
    }
  }
  // Đọc lại dữ liệu TMS sau khi áp dụng để xác minh lịch thực tế.
  try {
    const [readBackTrips, readBackCrew] = await Promise.all([
      db.select("trips", "id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at", { service_date: ngay }),
      db.select("trip_crew", "trip_id, staff_id", { role: "lai_xe_1", active: true })
    ]);
    const sourceKeys = /* @__PURE__ */ new Set();
    const parityErrors = [];
    for (const it of items) {
      const route = findRoute(it.tuyen);
      if (!route) continue;
      const key = `${route.id}|${route.dir}|${it.gio}`;
      sourceKeys.add(key);
      const matches = readBackTrips.filter((t) => t.status === "mo" && t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
      if (matches.length !== 1) {
        parityErrors.push(`${it.gio} ${it.tuyen}: TMS c\xF3 ${matches.length} chuy\u1EBFn \u0111ang m\u1EDF, y\u00EAu c\u1EA7u \u0111\u00FAng 1`);
        continue;
      }
      const trip = matches[0];
      if (it.bks) {
        const vehicle = findVeh(it.bks);
        if (vehicle && trip.vehicle_id !== vehicle.id) parityErrors.push(`${it.gio} ${it.tuyen}: sai xe sau khi ghi`);
      }
      if (it.lai) {
        const driver = findEmp(it.lai);
        if (driver && !readBackCrew.some((x) => x.trip_id === trip.id && x.staff_id === driver.id)) parityErrors.push(`${it.gio} ${it.tuyen}: sai t\u00E0i x\u1EBF sau khi ghi`);
      }
    }
    for (const trip of readBackTrips.filter((t) => t.status === "mo" && seenRoutes.has(t.route_id))) {
      const key = `${trip.route_id}|${trip.direction}|${hhmm(trip.depart_at)}`;
      if (!sourceKeys.has(key)) parityErrors.push(`TMS c\xF2n chuy\u1EBFn th\u1EEBa ${hhmm(trip.depart_at)} ${routeName(trip.route_id, trip.direction)}`);
    }
    if (parityErrors.length) out.loi.push(`\u0110\u1ED1i chi\u1EBFu l\u1EA1i sau \u0111\u1ED3ng b\u1ED9 kh\xF4ng \u0111\u1EA1t: ${parityErrors.slice(0, 20).join(' | ')}`);
  } catch (err) {
    out.loi.push(`Kh\xF4ng \u0111\u1ECDc x\xE1c minh l\u1EA1i \u0111\u01B0\u1EE3c l\u1ECBch TMS sau \u0111\u1ED3ng b\u1ED9: ${msg(err)}`);
  }

  return out;
}
function summarizeImport(r) {
  const d = r.ngay.split("-");
  const parts = [`L\u1ECBch ng\xE0y ${d[2]}/${d[1]}/${d[0]}: th\xEAm m\u1EDBi ${r.moi} chuy\u1EBFn, b\u1ECF qua ${r.da_co} chuy\u1EBFn \u0111\xE3 c\xF3`];
  if (r.mo_lai) parts.push(`m\u1EDF l\u1EA1i ${r.mo_lai} chuy\u1EBFn Vexere c\xF3 l\u1EA1i`);
  if (r.bo_sung) parts.push(`\u0111i\u1EC1n xe / l\xE1i cho ${r.bo_sung} chuy\u1EBFn ch\u01B0a x\u1EBFp`);
  if (r.cap_nhat) parts.push(`c\u1EADp nh\u1EADt xe / l\xE1i theo Vexere cho ${r.cap_nhat} chuy\u1EBFn`);
  if (r.huy.length) parts.push(`h\u1EE7y ${r.huy.length} chuy\u1EBFn kh\xF4ng c\xF2n tr\xEAn Vexere (ch\u01B0a c\xF3 v\xE9): ${r.huy.slice(0, 5).join("; ")}`);
  if (r.giu_ve.length) parts.push(`${r.giu_ve.length} chuy\u1EBFn kh\xF4ng c\xF2n tr\xEAn Vexere nh\u01B0ng \u0111\xE3 c\xF3 v\xE9, gi\u1EEF nguy\xEAn: ${r.giu_ve.slice(0, 5).join("; ")}`);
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
