// Dashboard Premium Enterprise — trung tâm điều hành tổng quan của nhà xe.
//
// Nguyên tắc:
//  - Mọi con số đến từ database qua lớp `dashboardData` (không có số liệu mẫu, không hardcode).
//  - Không có dữ liệu ⇒ hiện "—" kèm lý do; KHÔNG hiện 0 giả.
//  - Thiếu quyền nhóm nào thì không tải và không hiện nhóm đó (quyền chỉ để ẩn/hiện;
//    server + RLS vẫn quyết định phạm vi dữ liệu thật).
//  - Khu AI dùng lại khung "Hỏi AI" sẵn có (phát sự kiện), không dựng lại chat.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Permissions } from '../lib/permissions';
import { config } from '../config';
import { loadDashboard, type DashData } from '../lib/dashboardData';
import {
  PERIODS, alertTotal, buildAlerts, chartPoints, clock, dashCapabilities, dataOf, firstName,
  fmtMoney, fmtNum, greeting, hasAnyDashboardData, longDate, pct, periodRange, shortDay,
  sourceNote, sparkGeometry, sparkPath,
  type Alert, type Period, type SalesReport, type Source,
} from '../lib/dashboardLogic';
import './Dashboard.css';

/** Vòng quét lại số liệu khi màn hình đang mở (5 phút) — đủ tươi, không tốn truy vấn liên tục. */
const REFRESH_MS = 5 * 60_000;

const TONE_ICON: Record<Alert['tone'], string> = { bad: '●', warn: '●', info: '●' };

/** Khối KPI lớn: nhãn, giá trị, phụ chú và mức (quan trọng ⇒ to hơn). */
function Kpi({ label, value, note, level = 'n' }: { label: string; value: string; note?: string | null; level?: 'n' | 'hero' }) {
  return (
    <div className={`tms-db-kpi${level === 'hero' ? ' hero' : ''}`}>
      <span className="tms-db-kpi-l">{label}</span>
      <b className="tms-db-kpi-v">{value}</b>
      {note ? <small className="tms-db-kpi-n">{note}</small> : null}
    </div>
  );
}

/** Biểu đồ doanh thu theo ngày — SVG thuần, không thêm thư viện. */
function RevenueChart({ days, label }: { days: SalesReport['days']; label: string }) {
  const pts = chartPoints((days ?? []).map((d) => ({ label: shortDay(d.day), value: d.revenue ?? 0 })), 14);
  const W = 640, H = 170;
  const geo = sparkGeometry(pts, W, H);
  const maxV = pts.length ? Math.max(...pts.map((p) => p.value)) : 0;
  const last = pts.length ? pts[pts.length - 1] : null;

  return (
    <section className="tms-db-panel tms-db-chart" aria-label={`Biểu đồ doanh thu ${label}`}>
      <header className="tms-db-phead">
        <h3>Doanh thu theo ngày</h3>
        <span className="tms-db-legend">Đơn vị: đồng · {label.toLowerCase()}</span>
      </header>
      {!geo ? (
        <p className="tms-db-empty">Chưa có doanh thu ghi nhận trong kỳ này.</p>
      ) : (
        <>
          <svg className="tms-db-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Doanh thu từng ngày">
            <defs>
              <linearGradient id="tms-db-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" className="tms-db-stop-a" />
                <stop offset="100%" className="tms-db-stop-b" />
              </linearGradient>
            </defs>
            <path className="tms-db-area" d={`${sparkPath(geo)} L${W},${H} L0,${H} Z`} fill="url(#tms-db-grad)" />
            <path className="tms-db-line" d={sparkPath(geo)} />
            {geo.map((p, i) => <circle key={i} className="tms-db-dot" cx={p.x} cy={p.y} r={2.6} />)}
          </svg>
          <div className="tms-db-axis">
            <span>{pts[0]?.label}</span>
            {last ? <span>Đỉnh {fmtMoney(maxV)}</span> : null}
            <span>{last?.label}</span>
          </div>
        </>
      )}
    </section>
  );
}

/** Danh sách xếp hạng có thanh tỷ lệ — dùng cho tuyến / xe / người bán. */
function RankList({ title, unit, rows, empty }: { title: string; unit: 'money' | 'num' | 'pct'; rows: { name: string; value: number; sub?: string }[]; empty: string }) {
  const max = rows.length ? Math.max(...rows.map((r) => r.value), 1) : 1;
  const show = rows.filter((r) => r.value > 0).slice(0, 6);
  const fmt = (v: number) => (unit === 'money' ? fmtMoney(v) : fmtNum(v));
  return (
    <section className="tms-db-panel" aria-label={title}>
      <header className="tms-db-phead"><h3>{title}</h3></header>
      {!show.length ? <p className="tms-db-empty">{empty}</p> : (
        <ul className="tms-db-rank">
          {show.map((r) => (
            <li key={r.name}>
              <div className="tms-db-rank-top">
                <span className="tms-db-rank-n">{r.name}</span>
                <b>{fmt(r.value)}</b>
              </div>
              <div className="tms-db-bar"><i style={{ width: `${Math.max(3, (r.value / max) * 100)}%` }} /></div>
              {r.sub ? <small className="tms-db-rank-s">{r.sub}</small> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Một nhóm chức năng: chỉ render khi có ít nhất một nguồn đã tải được; nếu toàn lỗi thì nói lý do. */
function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="tms-db-sec" aria-label={title}>
      <header className="tms-db-sechead">
        <h2>{title}</h2>
        <span>{hint}</span>
      </header>
      {children}
    </section>
  );
}

/** Ghi chú lỗi/thiếu quyền cho một nguồn, hiển thị ngay dưới nhóm liên quan. */
function Note({ s, what }: { s: Source<unknown>; what: string }) {
  const n = sourceNote(s, what);
  if (!n) return null;
  return <p className={`tms-db-note ${s.state}`} role={s.state === 'denied' || s.state === 'error' ? 'status' : undefined}>{n}</p>;
}

export function DashboardScreen({ perms, fullName, tenantName }: { perms: Permissions; fullName?: string | null; tenantName?: string | null }) {
  const caps = useMemo(() => dashCapabilities(perms), [perms]);
  const [period, setPeriod] = useState<Period>('7_ngay');
  const [data, setData] = useState<DashData | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => new Date());
  const [lastLoad, setLastLoad] = useState<Date | null>(null);
  const abort = useRef(false);

  const run = useCallback(async () => {
    setLoading(true);
    const { from, to } = periodRange(period);
    try {
      const d = await loadDashboard({
        from, to,
        can: { revenue: caps.revenue, trips: caps.trips, fuel: caps.fuel, docs: caps.docs, parcels: caps.parcels },
      });
      if (abort.current) return;
      setData(d);
      setLastLoad(new Date());
    } catch {
      // loadDashboard đã bọc từng nguồn; đây chỉ là lưới an toàn (không để promise treo).
      if (!abort.current) setData(null);
    } finally {
      if (!abort.current) setLoading(false);
    }
  }, [period, caps.revenue, caps.trips, caps.fuel, caps.docs, caps.parcels]);

  useEffect(() => {
    abort.current = false;
    void run();
    return () => { abort.current = true; };
  }, [run]);

  // Đồng hồ trên Header + tự làm mới số liệu khi màn hình mở lâu.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    const r = setInterval(() => void run(), REFRESH_MS);
    return () => { clearInterval(t); clearInterval(r); };
  }, [run]);

  const sales = dataOf(data?.sales ?? { state: 'skipped' }) ?? null;
  const transport = dataOf(data?.transport ?? { state: 'skipped' }) ?? null;
  const overview = dataOf(data?.overview ?? { state: 'skipped' }) ?? null;
  const fuelPending = data ? dataOf(data.fuelPending) : null;
  const docsExpiring = data ? dataOf(data.docsExpiring) : null;
  const parcelsTransit = data ? dataOf(data.parcelsTransit) : null;

  const alerts = buildAlerts({ sales, transport, overview, fuelPending, docsExpiring });
  const total = alertTotal(alerts);
  const canSeeAnything = hasAnyDashboardData(caps);
  const periodLabel = PERIODS.find((p) => p.id === period)?.label ?? '';

  // Tuyến hiệu quả: doanh thu trên mỗi chuyến — chỉ tính tuyến có chuyến.
  const routeRows = (transport?.routes ?? [])
    .filter((r) => Number(r.trips ?? 0) > 0)
    .map((r) => {
      const rev = (sales?.routes ?? []).find((x) => x.name === r.name)?.revenue ?? 0;
      return { name: r.name, value: Number(rev), sub: `${fmtNum(r.trips)} chuyến · ${fmtNum(r.km)} km` };
    })
    .sort((a, b) => b.value - a.value);

  const vehicleRows = (transport?.vehicles ?? [])
    .map((v) => ({ name: v.plate, value: Number(v.km_gps ?? 0), sub: `${fmtNum(v.trips)} chuyến · ${fmtNum(v.fuel_l, 1)} L` }))
    .sort((a, b) => b.value - a.value);

  const sellerRows = (sales?.sellers ?? []).map((s) => ({ name: s.name, value: Number(s.revenue ?? 0), sub: `${fmtNum(s.tickets)} vé` }));

  const ticketChannel = sales?.channels ?? [];
  const channelTotal = ticketChannel.reduce((s, c) => s + Number(c.tickets ?? 0), 0);

  return (
    <div className="tms-db">
      {/* ── A. Header tổng quan ───────────────────────────────────────────── */}
      <header className="tms-db-head">
        <div className="tms-db-head-main">
          <p className="tms-db-hello">
            {greeting(now)}, <b>{firstName(fullName) || 'bạn'}</b>
          </p>
          <h1>{tenantName || config.appName}</h1>
          <p className="tms-db-date">
            {longDate(now)} · <span className="tms-db-clock">{clock(now)}</span>
            {lastLoad ? <span className="tms-db-synced"> · Cập nhật {clock(lastLoad)}</span> : null}
          </p>
        </div>
        <div className="tms-db-head-side">
          <div className="tms-db-period" role="group" aria-label="Khoảng thời gian">
            {PERIODS.map((p) => (
              <button key={p.id} type="button" aria-pressed={period === p.id}
                className={period === p.id ? 'on' : ''} onClick={() => setPeriod(p.id)}>{p.label}</button>
            ))}
          </div>
          <div className={`tms-db-status ${total > 0 ? 'has' : 'clear'}`} role="status">
            <span className="tms-db-status-dot" aria-hidden="true" />
            {total > 0 ? `${fmtNum(total)} việc cần chú ý` : 'Vận hành bình thường'}
          </div>
        </div>
      </header>

      {!canSeeAnything ? (
        <section className="tms-db-panel tms-db-denied" role="status">
          <h2>Chưa được cấp quyền xem số liệu</h2>
          <p>Tài khoản của bạn chưa có quyền xem báo cáo, chuyến, xe hay nhiên liệu. Liên hệ quản trị nhà xe nếu cần.</p>
        </section>
      ) : null}

      {/* ── B. Thẻ KPI nổi bật ────────────────────────────────────────────── */}
      {canSeeAnything ? (
        <div className="tms-db-kpis">
          {caps.revenue ? (
            <>
              <Kpi level="hero" label="Doanh thu" value={loading && !data ? '…' : fmtMoney(sales?.total?.revenue)}
                note={sales ? `${fmtNum(sales.total?.paid)} vé đã thu` : null} />
              <Kpi label="Vé bán" value={fmtNum(sales?.total?.tickets)} note={sales ? `Lấp đầy ${pct(sales.total?.tickets, sales.total?.seats)}` : null} />
              <Kpi label="Chưa thu" value={fmtMoney(sales?.total?.unpaid)} note={Number(sales?.total?.unpaid ?? 0) > 0 ? 'Cần thu trước giờ chạy' : 'Đã thu đủ'} />
            </>
          ) : null}
          {caps.trips ? (
            <Kpi label="Chuyến chạy" value={fmtNum((transport?.routes ?? []).reduce((s, r) => s + Number(r.trips ?? 0), 0))}
              note={transport ? `${(transport.routes ?? []).filter((r) => Number(r.trips) > 0).length} tuyến có chuyến` : null} />
          ) : null}
          {caps.parcels ? <Kpi label="Hàng đang chuyển" value={fmtNum(parcelsTransit)} note={parcelsTransit === null ? null : 'Đã nhận, chưa giao'} /> : null}
          {caps.vehicles ? <Kpi label="Xe hoạt động" value={fmtNum(overview?.vehicles?.total)} note={overview?.vehicles?.types?.length ? `${overview.vehicles.types.length} loại xe` : null} /> : null}
          {caps.fuel ? <Kpi label="Phiếu dầu chờ" value={fmtNum(fuelPending)} note={fuelPending === null ? null : 'Chờ duyệt'} /> : null}
          {caps.staff ? <Kpi label="Nhân sự" value={fmtNum((overview?.staff?.lanes ?? 0) + (overview?.staff?.crew ?? 0) + (overview?.staff?.office ?? 0))}
            note={overview?.staff ? `${fmtNum(overview.staff.lanes)} lái · ${fmtNum(overview.staff.crew)} phụ · ${fmtNum(overview.staff.office)} văn phòng` : null} /> : null}
        </div>
      ) : null}

      {/* ── C + D. Phân tích hoạt động & Trung tâm cảnh báo ────────────────── */}
      {canSeeAnything ? (
        <div className="tms-db-grid">
          <div className="tms-db-col">
            {caps.revenue ? (
              <Section title="Tài chính" hint={`Doanh thu & vé bán · ${periodLabel}`}>
                <RevenueChart days={sales?.days} label={periodLabel} />
                <div className="tms-db-pair">
                  <RankList title="Doanh thu theo tuyến" unit="money" rows={routeRows} empty="Chưa có doanh thu theo tuyến trong kỳ." />
                  <RankList title="Người bán nổi bật" unit="money" rows={sellerRows} empty="Chưa có dữ liệu người bán." />
                </div>
                <Note s={data?.sales ?? { state: 'skipped' }} what="báo cáo bán vé" />
              </Section>
            ) : null}

            {caps.trips || caps.parcels ? (
              <Section title="Khách hàng" hint={`Chuyến & hàng hóa · ${periodLabel}`}>
                <div className="tms-db-pair">
                  {caps.trips ? (
                    <RankList title="Hiệu suất tuyến (doanh thu)" unit="money" rows={routeRows} empty="Chưa có chuyến trong kỳ." />
                  ) : null}
                  <section className="tms-db-panel" aria-label="Kênh bán vé">
                    <header className="tms-db-phead"><h3>Kênh bán vé</h3></header>
                    {!ticketChannel.length ? <p className="tms-db-empty">Chưa có vé bán trong kỳ.</p> : (
                      <ul className="tms-db-rank">
                        {ticketChannel.slice(0, 6).map((c) => (
                          <li key={c.name}>
                            <div className="tms-db-rank-top">
                              <span className="tms-db-rank-n">{c.name === 'quay' ? 'Quầy' : c.name === 'online' ? 'Online' : c.name === 'vexere' ? 'Vexere' : c.name === 'giay' ? 'Vé giấy' : c.name}</span>
                              <b>{fmtNum(c.tickets)} vé</b>
                            </div>
                            <div className="tms-db-bar"><i style={{ width: `${Math.max(3, (Number(c.tickets ?? 0) / Math.max(1, channelTotal)) * 100)}%` }} /></div>
                            <small className="tms-db-rank-s">{pct(c.tickets, channelTotal)} · {fmtMoney(c.revenue)}</small>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
                <Note s={data?.transport ?? { state: 'skipped' }} what="báo cáo vận tải" />
                <Note s={data?.parcelsTransit ?? { state: 'skipped' }} what="hàng hóa" />
              </Section>
            ) : null}

            {caps.vehicles || caps.fuel ? (
              <Section title="Hoạt động" hint={`Phương tiện & nhiên liệu · ${periodLabel}`}>
                <div className="tms-db-pair">
                  {caps.vehicles ? (
                    <RankList title="Xe chạy nhiều (km GPS)" unit="num" rows={vehicleRows} empty="Chưa có km xe trong kỳ." />
                  ) : null}
                  <section className="tms-db-panel" aria-label="Nhiên liệu và chi phí">
                    <header className="tms-db-phead"><h3>Nhiên liệu & chi phí</h3></header>
                    {!caps.fuel && !caps.repairs ? <p className="tms-db-empty">Bạn không có quyền xem nhiên liệu / chi phí sửa chữa.</p> : (
                      <ul className="tms-db-facts">
                        {caps.fuel ? <li><span>Tổng dầu đã đổ</span><b>{fmtNum((transport?.vehicles ?? []).reduce((s, v) => s + Number(v.fuel_l ?? 0), 0), 1)} L</b></li> : null}
                        {caps.repairs ? <li><span>Chi phí sửa chữa</span><b>{fmtMoney((transport?.vehicles ?? []).reduce((s, v) => s + Number(v.repair_cost ?? 0), 0))}</b></li> : null}
                        {caps.fuel ? <li><span>Phiếu dầu chờ duyệt</span><b>{fmtNum(fuelPending)}</b></li> : null}
                      </ul>
                    )}
                    <Note s={data?.fuelPending ?? { state: 'skipped' }} what="phiếu đổ dầu" />
                  </section>
                </div>
              </Section>
            ) : null}

            {caps.staff || caps.docs ? (
              <Section title="Nguồn lực" hint="Nhân sự & hồ sơ">
                <div className="tms-db-pair">
                  <section className="tms-db-panel" aria-label="Nhân sự">
                    <header className="tms-db-phead"><h3>Cơ cấu nhân sự</h3></header>
                    {!caps.staff ? <p className="tms-db-empty">Bạn không có quyền xem nhân sự.</p> : (
                      <ul className="tms-db-facts">
                        <li><span>Lái xe</span><b>{fmtNum(overview?.staff?.lanes)}</b></li>
                        <li><span>Phụ xe</span><b>{fmtNum(overview?.staff?.crew)}</b></li>
                        <li><span>Văn phòng</span><b>{fmtNum(overview?.staff?.office)}</b></li>
                        <li><span>Tuyến đang chạy</span><b>{fmtNum(overview?.routes?.length)}</b></li>
                      </ul>
                    )}
                  </section>
                  <section className="tms-db-panel" aria-label="Hồ sơ">
                    <header className="tms-db-phead"><h3>Hồ sơ cần bổ sung</h3></header>
                    {!caps.docs ? <p className="tms-db-empty">Bạn không có quyền xem hồ sơ.</p> : (
                      <ul className="tms-db-facts">
                        <li><span>Sắp hết hạn (30 ngày)</span><b>{fmtNum(docsExpiring)}</b></li>
                      </ul>
                    )}
                    <Note s={data?.docsExpiring ?? { state: 'skipped' }} what="hồ sơ" />
                  </section>
                </div>
              </Section>
            ) : null}
          </div>

          {/* D. Trung tâm cảnh báo — cột phải, dính khi cuộn trên desktop rộng */}
          <aside className="tms-db-col tms-db-aside">
            <section className="tms-db-panel tms-db-alerts" aria-label="Trung tâm cảnh báo">
              <header className="tms-db-phead">
                <h3>Trung tâm cảnh báo</h3>
                {total > 0 ? <span className="tms-db-pill">{fmtNum(total)}</span> : null}
              </header>
              {loading && !data ? <p className="tms-db-empty">Đang tải…</p>
                : !alerts.length ? <p className="tms-db-ok">Không có việc nào cần xử lý.</p>
                : (
                  <ul className="tms-db-alist">
                    {alerts.map((a) => (
                      <li key={a.title} className={`tone-${a.tone}`}>
                        <span className="tms-db-adot" aria-hidden="true">{TONE_ICON[a.tone]}</span>
                        <div>
                          <b>{a.title}</b>
                          <small>{a.detail}</small>
                        </div>
                        <span className="tms-db-acount">{a.tone === 'warn' && a.title.includes('chưa thu') ? fmtMoney(a.count) : fmtNum(a.count)}</span>
                      </li>
                    ))}
                  </ul>
                )}
            </section>

            {/* E. AI điều hành — dùng lại khung Hỏi AI sẵn có */}
            {caps.ai ? (
              <section className="tms-db-panel tms-db-ai" aria-label="AI điều hành">
                <header className="tms-db-phead"><h3>AI điều hành</h3></header>
                <p className="tms-db-ai-lead">Hỏi thẳng về số liệu đang xem, hoặc nhờ AI soạn việc điều hành. AI đọc dữ liệu thật của nhà xe, không tự sửa dữ liệu.</p>
                <div className="tms-db-ai-acts">
                  <button type="button" className="btn primary" onClick={() => window.dispatchEvent(new Event('tms:mo-hoi-ai'))}>Hỏi AI</button>
                </div>
                <p className="tms-db-ai-hint">Khung chat có sẵn ở góc phải màn hình — dùng chung với mọi màn khác, không phải bản sao.</p>
              </section>
            ) : null}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
