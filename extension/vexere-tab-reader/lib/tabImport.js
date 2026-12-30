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
  const remaining = {};
  const dm = T.match(/(\d{2})\/(\d{2})\/(\d{4})/) ?? T.match(/(\d{2})-(\d{2})-(\d{4})/);
  const ngay = dm ? `${dm[3]}-${dm[2]}-${dm[1]}` : "";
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
  const items = out.map((x) => ({ ngay, tuyen: x.tuyen, gio: x.gio, bks: x.bks, lai: x.lai, cho: x.cho, xacNhanChuaXe: x.xacNhanChuaXe, xacNhanChuaLai: x.xacNhanChuaLai, xacNhanHuy: x.huy }));
  const nHuy = Object.values(hdr).reduce((sum, value) => sum + value.h, 0);
  const nHuyVisible = out.filter((x) => x.huy).length;
  if (nHuy !== nHuyVisible) warn.push(`Vexere báo ${nHuy} chuyến Hủy nhưng chỉ đọc được ${nHuyVisible} dòng Hủy; cần hiển thị đầy đủ hoặc cung cấp mã chuyến để định danh. Dừng đồng bộ, không đoán chuyến.`);
  return { kind: routes ? "vexere" : "", items, warn, routes, routeNames, ngay, nHuy };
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
  const out = { ngay, khong_huy: true, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0, doi_gio: 0, can_sua: [], canh_bao: [], khong_khop: [], loi: [], huy: [], giu_ve: [] };
  const items = P.items.filter((x) => (x.ngay || ngay) === ngay);
  const [routes, trips, vehicles, staff] = await Promise.all([
    db.select("routes", "id, name, name_ve", { is_active: true }),
    db.select("trips", "id, route_id, direction, depart_at, arrive_at, vehicle_id, status, departed_at, edit_unlocked_at", { service_date: ngay }),
    db.select("vehicles", "id, plate", { is_active: true }),
    db.select("staff_members", "id, full_name, position", { is_active: true })
  ]);
  const crew = await db.select("trip_crew", "trip_id, staff_id, active", { role: "lai_xe_1" });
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
    const c = staff.filter((s) => norm(s.full_name) === norm(n));
    const drivers = c.filter((s) => s.position === "lai_xe");
    return drivers.length === 1 ? drivers[0] : null;
  };
  const lai1 = (tripId) => crew.find((c) => c.trip_id === tripId && c.active)?.staff_id ?? crew.find((c) => c.trip_id === tripId)?.staff_id ?? null;
  const routeName = (routeId, d) => dirName(routes.find((x) => x.id === routeId), d);
  const unknownRoutes = /* @__PURE__ */ new Set();
  for (const name of [...P.routeNames, ...items.map((x) => x.tuyen)]) {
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
  const matched = /* @__PURE__ */ new Set();
  const explicitCancelled = /* @__PURE__ */ new Set();
  const hits = [];
  const reopens = [];
  const cancelledRows = [];
  const adds = [];
  for (const it of items) {
    const label = `${it.gio} ${it.tuyen}`;
    const route = findRoute(it.tuyen);
    if (!route) { out.khong_khop.push(label); continue; }
    seenRoutes.add(`${route.id}|${route.dir}`);
    const cung = (t) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio;
    const moMatches = trips.filter((t) => cung(t) && t.status === "mo");
    const huyMatches = trips.filter((t) => cung(t) && t.status === "huy");
    if (moMatches.length + huyMatches.length > 1) throw new Error(`${label}: TMS có nhiều chuyến trùng giờ; dừng đồng bộ để tránh ghép/hủy nhầm.`);
    const mo = moMatches[0];
    if (it.xacNhanHuy) {
      const v = findVeh(it.bks);
      const e = findEmp(it.lai);
      if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày.`);
      if (it.lai && !e) throw new Error(`${label}: lái xe ${it.lai} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày.`);
      let tripToCancel = mo;
      if (v || e) {
        const sameAssignment = trips.filter((t) => t.status === 'mo' && t.route_id === route.id
          && t.direction === route.dir && !matched.has(t.id) && !!v && !!e
          && t.vehicle_id === v.id && lai1(t.id) === e.id);
        const assignmentMatches = sameAssignment.length ? sameAssignment : trips.filter((t) =>
          t.status === 'mo' && t.route_id === route.id && t.direction === route.dir && !matched.has(t.id)
          && ((!!v && t.vehicle_id === v.id) || (!!e && lai1(t.id) === e.id)));
        if (assignmentMatches.length > 1 || (tripToCancel && assignmentMatches.some((t) => t.id !== tripToCancel.id))) {
          throw new Error(`${label}: Vexere Hủy nhưng xe/lái khớp nhiều chuyến TMS; cần mã chuyến ổn định, không ghép gần nhất.`);
        }
        if (!tripToCancel && !huyMatches[0] && assignmentMatches.length === 1) tripToCancel = assignmentMatches[0];
      }
      if (tripToCancel) {
        explicitCancelled.add(tripToCancel.id);
        matched.add(tripToCancel.id);
        cancelledRows.push({ trip: tripToCancel, veh: v?.id ?? tripToCancel.vehicle_id, drv: e?.id ?? lai1(tripToCancel.id), time: it.gio, label });
      } else if (huyMatches[0]) {
        const currentDriver = lai1(huyMatches[0].id);
        if (hhmm(huyMatches[0].depart_at) !== it.gio || !!v && v.id !== huyMatches[0].vehicle_id || !!e && e.id !== currentDriver) {
          throw new Error(`${label}: chuyến đã Hủy trong TMS nhưng giờ/xe/lái khác snapshot Vexere; cần Vexere mở lại hoặc mã chuyến ổn định để đồng bộ đúng. Dừng toàn bộ ngày, không bỏ qua xung đột.`);
        }
        matched.add(huyMatches[0].id);
      } else {
        throw new Error(`${label}: Vexere ghi Hủy nhưng TMS không có chuyến trùng giờ/xe/lái duy nhất; cần mã chuyến ổn định. Dừng toàn bộ ngày, không ghép gần nhất.`);
      }
      continue;
    }
    const hasVehicle = !!it.bks.trim();
    const hasDriver = !!it.lai.trim();
    if (!hasVehicle && it.xacNhanChuaXe !== true) throw new Error(`${label}: không có biển số nhưng VeXeRe chưa xác nhận "Chưa xếp xe". Dừng toàn bộ ngày.`);
    if (!hasDriver && it.xacNhanChuaLai !== true) throw new Error(`${label}: không có lái xe nhưng VeXeRe chưa xác nhận "Chưa xếp lái". Dừng toàn bộ ngày.`);
    const v = findVeh(it.bks);
    const e = findEmp(it.lai);
    if (it.bks && !v) throw new Error(`${label}: xe ${it.bks} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    if (it.lai && !e) throw new Error(`${label}: lái xe ${it.lai} chưa ánh xạ duy nhất trong TMS. Dừng toàn bộ ngày trước khi ghi.`);
    const sameAssignment = trips.filter((t) => (t.status === "mo" || t.status === "huy") && t.route_id === route.id && t.direction === route.dir && !matched.has(t.id) && !!v && !!e && t.vehicle_id === v.id && lai1(t.id) === e.id);
    const assignmentMatches = sameAssignment.length ? sameAssignment : trips.filter((t) => (t.status === "mo" || t.status === "huy") && t.route_id === route.id && t.direction === route.dir && !matched.has(t.id) && ((!!v && t.vehicle_id === v.id) || (!!e && lai1(t.id) === e.id)));
    if (mo) {
      if (sameAssignment.some((t) => t.id !== mo.id)) throw new Error(`${label}: giờ khớp một chuyến nhưng xe/lái lại khớp chuyến khác; định danh mơ hồ, dừng toàn bộ ngày.`);
      matched.add(mo.id);
      hits.push({ trip: mo, veh: v?.id ?? null, drv: e?.id ?? null, time: it.gio, label });
      continue;
    }
    if (huyMatches[0]) {
      if (assignmentMatches.some((t) => t.id !== huyMatches[0].id)) throw new Error(`${label}: có chuyến Hủy đúng giờ và chuyến khác khớp xe/lái; không thể xác định duy nhất.`);
      matched.add(huyMatches[0].id);
      reopens.push({ trip: huyMatches[0], veh: v?.id ?? null, drv: e?.id ?? null, time: it.gio, label });
      continue;
    }
    if (assignmentMatches.length > 1) throw new Error(`${label}: giờ đã đổi nhưng xe/lái khớp ${assignmentMatches.length} chuyến TMS; cần mã chuyến ổn định, không ghép gần nhất.`);
    if (assignmentMatches.length === 1) {
      const trip = assignmentMatches[0];
      matched.add(trip.id);
      if (trip.status === "huy") reopens.push({ trip, veh: v?.id ?? null, drv: e?.id ?? null, time: it.gio, label });
      else hits.push({ trip, veh: v?.id ?? null, drv: e?.id ?? null, time: it.gio, label });
      continue;
    }
    adds.push({ route, time: it.gio, veh: v?.id ?? null, drv: e?.id ?? null, label });
  }
  const nhom = /* @__PURE__ */ new Map();
  for (const t of trips) {
    if ((t.status !== "mo" && t.status !== "huy") || matched.has(t.id) || !seenRoutes.has(`${t.route_id}|${t.direction}`)) continue;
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
      throw new Error(`Kh\xF4ng x\xE1c \u0111\u1ECBnh \u0111\u01B0\u1EE3c danh t\xEDnh chuy\u1EBFn \u1EDF tuy\u1EBFn/chi\u1EC1u ${routeLabel}: TMS c\xF2n ${g.trips.length} chuy\u1EBFn ch\u01B0a kh\u1EDBp gi\u1EDD v\xE0 VeXeRe c\xF3 ${g.adds.length} chuy\u1EBFn ch\u01B0a kh\u1EDBp. Kh\xF4ng c\xF3 m\xE3 chuy\u1EBFn \u1ED5n \u0111\u1ECBnh \u0111\u1EC3 x\xE1c nh\u1EADn \u0111\u1ED5i gi\u1EDD hay chuy\u1EBFn m\u1EDBi; \u0111\xE3 d\u1EEBng tr\u01B0\u1EDBc khi ghi d\u1EEF li\u1EC7u.`);
    }
  }
  const missingCandidates = trips.filter((t) => t.status === "mo" && explicitCancelled.has(t.id));
  const missing = [...missingCandidates];
  const plan = [];
  const reopenEligible = [...reopens];
  for (const h of hits) {
    const curV = h.trip.vehicle_id;
    const curD = lai1(h.trip.id);
    const newV = h.veh;
    const newD = h.drv;
    const timeChanged = hhmm(h.trip.depart_at) !== h.time;
    let depart_at, arrive_at;
    if (timeChanged) {
      const sourceDepart = new Date(`${ngay}T${h.time}:00+07:00`);
      const durationMs = Date.parse(h.trip.arrive_at) - Date.parse(h.trip.depart_at);
      if (!Number.isFinite(sourceDepart.getTime()) || !Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Error(`${h.label}: không xác định được thời lượng chuyến cũ để cập nhật giờ an toàn; dừng toàn bộ ngày.`);
      }
      depart_at = sourceDepart.toISOString();
      arrive_at = new Date(sourceDepart.getTime() + durationMs).toISOString();
    }
    const unchanged = newV === curV && newD === curD && !timeChanged;
    if (unchanged) out.da_co++;
    const overwrite = newV !== curV || newD !== curD;
    plan.push({ trip_id: h.trip.id, vehicle_id: newV, driver1: newD, ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}),
      expected_departed_at: h.trip.departed_at ?? null,
      label: h.label, kind: "hit", overwrite, unchanged, timeChanged });
  }
  const reopenIds = reopenEligible.map((r) => r.trip.id);
  for (const r of reopenEligible) {
    const timeChanged = hhmm(r.trip.depart_at) !== r.time;
    let depart_at, arrive_at;
    if (timeChanged) {
      const sourceDepart = new Date(`${ngay}T${r.time}:00+07:00`);
      const durationMs = Date.parse(r.trip.arrive_at) - Date.parse(r.trip.depart_at);
      if (!Number.isFinite(sourceDepart.getTime()) || !Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Error(`${r.label}: không xác định được thời lượng chuyến đã hủy để mở lại an toàn; dừng toàn bộ ngày.`);
      }
      depart_at = sourceDepart.toISOString();
      arrive_at = new Date(sourceDepart.getTime() + durationMs).toISOString();
    }
    plan.push({ trip_id: r.trip.id, vehicle_id: r.veh, driver1: r.drv, ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}),
      expected_departed_at: r.trip.departed_at ?? null,
      label: r.label, kind: "mo_lai", overwrite: false, timeChanged });
  }
  const addPayload = adds.map((a) => ({
    route_id: a.route.id,
    direction: a.route.dir,
    depart_time: a.time,
    vehicle_id: a.veh,
    driver1: a.drv,
    note: null
  }));
  for (const r of cancelledRows) {
    const timeChanged = hhmm(r.trip.depart_at) !== r.time;
    let depart_at, arrive_at;
    if (timeChanged) {
      const sourceDepart = new Date(`${ngay}T${r.time}:00+07:00`);
      const durationMs = Date.parse(r.trip.arrive_at) - Date.parse(r.trip.depart_at);
      if (!Number.isFinite(sourceDepart.getTime()) || !Number.isFinite(durationMs) || durationMs <= 0) {
        throw new Error(`${r.label}: không xác định được thời lượng chuyến bị hủy; dừng toàn bộ ngày.`);
      }
      depart_at = sourceDepart.toISOString();
      arrive_at = new Date(sourceDepart.getTime() + durationMs).toISOString();
    }
    const overwrite = r.veh !== r.trip.vehicle_id || r.drv !== lai1(r.trip.id);
    plan.push({ trip_id: r.trip.id, vehicle_id: r.veh, driver1: r.drv,
      ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}),
      cancel_after_assignment: true, expected_departed_at: r.trip.departed_at ?? null,
      label: r.label, kind: "hit", overwrite, unchanged: !overwrite && !timeChanged, timeChanged });
  }
  const rows = plan;
  const cancelIds = missing.map((t) => t.id);
  try {
    const result = await db.rpc("sync_vexere_day", {
      p_service_date: ngay,
      p_reopen_ids: reopenIds,
      p_adds: addPayload,
      p_rows: rows.map(({ trip_id, vehicle_id, driver1, depart_at, arrive_at, cancel_after_assignment }) => ({ trip_id, vehicle_id, driver1, ...(depart_at && arrive_at ? { depart_at, arrive_at } : {}), ...(cancel_after_assignment ? { cancel_after_assignment: true } : {}) })),
      p_cancel_ids: cancelIds
    });
    if (!result?.atomic || result.service_date !== ngay) {
      throw new Error("RPC kh\xF4ng x\xE1c nh\u1EADn \u0111\xFAng ng\xE0y ho\u1EB7c kh\xF4ng x\xE1c nh\u1EADn t\xEDnh nguy\xEAn t\u1EED.");
    }
    out.mo_lai = result.reopened_trip_ids?.length ?? 0;
    const cancelledIds = new Set(result.cancelled_trip_ids ?? []);
    out.moi = (result.created_trip_ids ?? []).filter((id) => !cancelledIds.has(id)).length;
    out.huy = missing.filter((t) => cancelledIds.has(t.id))
      .map((t) => `${hhmm(t.depart_at)} ${routeName(t.route_id, t.direction)}`);
    for (const assigned of result.assignment_results ?? []) {
      if (!assigned.ok) throw new Error(`RPC tr\u1EA3 v\u1EC1 d\xF2ng x\u1EBFp xe/l\xE1i l\u1ED7i: ${assigned.error ?? assigned.trip_id}`);
      const p = rows.find((a) => a.trip_id === assigned.trip_id);
      const planRow = plan.find((a) => a.trip_id === assigned.trip_id);
      if (assigned.warnings?.length) out.canh_bao.push(`${planRow?.label ?? assigned.trip_id}: ${assigned.warnings.join('; ')}`);
      if (planRow?.timeChanged) out.doi_gio++;
      if (p?.kind === "hit" && planRow) {
        if (planRow.overwrite) out.cap_nhat++;
        else if (!planRow.unchanged && !planRow.timeChanged) out.bo_sung++;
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
    const readBackCrew = await db.select("trip_crew", "trip_id, staff_id, active", { role: "lai_xe_1" });
    const parityErrors = [];
    for (const it of items) {
      const route = findRoute(it.tuyen);
      if (!route) continue;
      const matches = readBackTrips.filter((t) => t.route_id === route.id && t.direction === route.dir && hhmm(t.depart_at) === it.gio);
      if (matches.length !== 1) {
        parityErrors.push(`${it.gio} ${it.tuyen}: TMS có ${matches.length} chuyến, yêu cầu đúng 1`);
        continue;
      }
      const trip = matches[0];
      const initialTrip = [...trips, ...gone].find((t) => t.id === trip.id);
      const planRow = plan.find((p) => p.trip_id === trip.id);
      const expectedDepartedAt = planRow?.expected_departed_at ?? initialTrip?.departed_at ?? null;
      const departureHistoryOk = expectedDepartedAt === null
        ? trip.departed_at === null
        : !!trip.departed_at && Date.parse(trip.departed_at) === Date.parse(expectedDepartedAt);
      if (!departureHistoryOk) parityErrors.push(`${it.gio} ${it.tuyen}: lịch sử xuất bến thực tế đã bị thay đổi`);
      if (hhmm(trip.depart_at) !== it.gio) parityErrors.push(`${it.gio} ${it.tuyen}: giờ khởi hành sau đồng bộ không khớp Vexere`);
      if (planRow?.arrive_at && Date.parse(trip.arrive_at) !== Date.parse(planRow.arrive_at)) {
        parityErrors.push(`${it.gio} ${it.tuyen}: giờ đến kế hoạch không được lưu đúng`);
      }
      const vehicle = it.bks ? findVeh(it.bks) : null;
      const driver = it.lai ? findEmp(it.lai) : null;
      const expectedVehicle = it.xacNhanHuy && !it.bks ? initialTrip?.vehicle_id ?? null : vehicle?.id ?? null;
      const expectedDriver = it.xacNhanHuy && !it.lai ? (initialTrip ? lai1(initialTrip.id) : null) : driver?.id ?? null;
      if (trip.vehicle_id !== expectedVehicle) parityErrors.push(`${it.gio} ${it.tuyen}: xe sau đồng bộ không khớp Vexere`);
      const expectedCrewActive = trip.status !== "huy";
      const hasExpectedDriver = expectedDriver === null
        ? !readBackCrew.some((x) => x.trip_id === trip.id && x.active === expectedCrewActive)
        : readBackCrew.some((x) => x.trip_id === trip.id && x.staff_id === expectedDriver && x.active === expectedCrewActive);
      if (!hasExpectedDriver) parityErrors.push(`${it.gio} ${it.tuyen}: lái xe sau đồng bộ không khớp Vexere hoặc dấu vết Hủy`);
      if (it.xacNhanHuy && trip.status !== "huy") parityErrors.push(`${it.gio} ${it.tuyen}: Vexere xác nhận Hủy nhưng TMS chưa hủy chuyến`);
      if (!it.xacNhanHuy && trip.status !== "mo") parityErrors.push(`${it.gio} ${it.tuyen}: chuyến đang hoạt động trên Vexere nhưng TMS chưa mở`);
    }
    // Vexere là nguồn chuẩn: ghi lịch trùng xe/lái theo snapshot và cảnh báo, không tự sửa chuyến khác.
    const touchedIds = new Set([...plan.map((p) => p.trip_id), ...(result.created_trip_ids ?? [])]);
    const activeDriverByTrip = new Map(readBackCrew.filter((x) => x.active).map((x) => [x.trip_id, x.staff_id]));
    const overlapWarnings = new Set();
    for (let i = 0; i < readBackTrips.length; i++) {
      const a = readBackTrips[i];
      if (a.status !== 'mo') continue;
      const aStart = Date.parse(a.depart_at), aEnd = Date.parse(a.arrive_at);
      if (!Number.isFinite(aStart) || !Number.isFinite(aEnd) || aEnd <= aStart) continue;
      for (let j = i + 1; j < readBackTrips.length; j++) {
        const b = readBackTrips[j];
        if (b.status !== 'mo' || (!touchedIds.has(a.id) && !touchedIds.has(b.id))) continue;
        const bStart = Date.parse(b.depart_at), bEnd = Date.parse(b.arrive_at);
        if (!Number.isFinite(bStart) || !Number.isFinite(bEnd) || bEnd <= bStart || aStart >= bEnd || bStart >= aEnd) continue;
        const aLabel = `${hhmm(a.depart_at)} ${routeName(a.route_id, a.direction)}`;
        const bLabel = `${hhmm(b.depart_at)} ${routeName(b.route_id, b.direction)}`;
        if (a.vehicle_id && a.vehicle_id === b.vehicle_id) {
          const plate = vehicles.find((v) => v.id === a.vehicle_id)?.plate ?? a.vehicle_id;
          overlapWarnings.add(`Xe ${plate} trùng giờ giữa ${aLabel} và ${bLabel}; lịch Vexere đã được áp dụng, không tự đổi chuyến khác.`);
        }
        const aDriver = activeDriverByTrip.get(a.id), bDriver = activeDriverByTrip.get(b.id);
        if (aDriver && aDriver === bDriver) {
          const name = staff.find((s) => s.id === aDriver)?.full_name ?? aDriver;
          overlapWarnings.add(`Lái xe ${name} trùng giờ giữa ${aLabel} và ${bLabel}; lịch Vexere đã được áp dụng, cần điều hành xử lý.`);
        }
      }
    }
    out.canh_bao.push(...overlapWarnings);
    // Không suy diễn hủy chuyến từ việc vắng khỏi snapshot.
    if (parityErrors.length) out.loi.push(`\u0110\u1ED1i chi\u1EBFu l\u1EA1i sau \u0111\u1ED3ng b\u1ED9 kh\xF4ng \u0111\u1EA1t: ${parityErrors.slice(0, 20).join(" | ")}`);
  } catch (err) {
    out.loi.push(`Kh\xF4ng \u0111\u1ECDc x\xE1c minh l\u1EA1i \u0111\u01B0\u1EE3c l\u1ECBch TMS sau \u0111\u1ED3ng b\u1ED9: ${msg(err)}`);
  }
  return out;
}
function summarizeImport(r) {
  const d = r.ngay.split("-");
  const parts = r.loi.length ? [`\u0110\u1ED3ng b\u1ED9 l\u1ECBch ng\xE0y ${d[2]}/${d[1]}/${d[0]} CH\u01AFA HO\xC0N T\u1EA4T, kh\xF4ng t\xEDnh l\xE0 \u0111\xE3 c\u1EADp nh\u1EADt theo Vexere`] : [`L\u1ECBch ng\xE0y ${d[2]}/${d[1]}/${d[0]}: th\xEAm m\u1EDBi ${r.moi} chuy\u1EBFn, b\u1ECF qua ${r.da_co} chuy\u1EBFn \u0111\xE3 c\xF3`];
  if (r.mo_lai) parts.push(`m\u1EDF l\u1EA1i ${r.mo_lai} chuy\u1EBFn Vexere c\xF3 l\u1EA1i`);
  if (r.bo_sung) parts.push(`\u0111i\u1EC1n xe / l\xE1i cho ${r.bo_sung} chuy\u1EBFn ch\u01B0a x\u1EBFp`);
  if (r.cap_nhat) parts.push(`c\u1EADp nh\u1EADt xe / l\xE1i theo Vexere cho ${r.cap_nhat} chuy\u1EBFn`);
  if (r.huy.length) parts.push(`h\u1EE7y m\u1EC1m v\xE0 \u1EA9n ${r.huy.length} chuy\u1EBFn thi\u1EBFu xe/l\xE1i ho\u1EB7c kh\xF4ng c\xF2n tr\xEAn Vexere; v\xE9 v\xE0 d\u1EEF li\u1EC7u giao d\u1ECBch v\u1EABn \u0111\u01B0\u1EE3c gi\u1EEF: ${r.huy.slice(0, 5).join("; ")}`);
  if (r.giu_ve.length) parts.push(`${r.giu_ve.length} chuy\u1EBFn c\xF3 v\xE9 n\xEAn kh\xF4ng t\u1EF1 h\u1EE7y/kh\xF4i ph\u1EE5c, gi\u1EEF nguy\xEAn: ${r.giu_ve.slice(0, 5).join("; ")}`);
  if (r.can_sua.length) parts.push(`${r.can_sua.length} chuy\u1EBFn c\u1EA7n s\u1EEDa tay (ch\u01B0a thay \u0111\u1ED5i): ${r.can_sua.slice(0, 5).join("; ")}`);
  if (r.canh_bao.length) parts.push(`CẢNH BÁO vận hành (lịch Vexere đã được áp dụng): ${r.canh_bao.slice(0, 5).join('; ')}`);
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
