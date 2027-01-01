// Kiểm thử hồi quy SA05: ngữ nghĩa lịch (manual/recurring/date_range, qua nửa đêm)
// và đối soát run tồn đọng (stale reconciliation).
import {
  isWithinWindow,
  isDayAllowed,
  isTickAllowed,
  isScheduleModeKnown,
  localScheduleParts,
  type ScheduleSettings,
} from "../../functions/platform-self-heal/schedule.ts";
import {
  decideRunReconciliation,
  evaluateCronHealth,
  CRON_STALE_MINUTES,
  PENDING_STALE_MINUTES,
  RUNNING_STALE_MINUTES,
} from "../../functions/platform-self-heal/reconcile.ts";

function assert(condition: unknown, message?: string): void {
  if (!condition) throw new Error(message ?? "assertion failed");
}
function assertEquals(actual: unknown, expected: unknown, message?: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(message ?? `expected ${e}, got ${a}`);
}

Deno.test("cửa sổ giờ: qua nửa đêm (22:00→06:00), trong ngày, start==end là cả ngày", () => {
  // 23:30 = 1410 phút: trong cửa sổ qua đêm 22:00→06:00
  assert(isWithinWindow("22:00", "06:00", 23 * 60 + 30), "23:30 phải nằm trong cửa sổ qua đêm");
  assert(isWithinWindow("22:00", "06:00", 2 * 60 + 0), "02:00 phải nằm trong cửa sổ qua đêm");
  assert(!isWithinWindow("22:00", "06:00", 12 * 60), "12:00 phải nằm ngoài cửa sổ qua đêm");
  // Cửa sổ trong ngày 08:00→17:00
  assert(isWithinWindow("08:00", "17:00", 9 * 60));
  assert(!isWithinWindow("08:00", "17:00", 17 * 60), "17:00 đúng biên end là loại [start,end)");
  assert(isWithinWindow("08:00", "08:00", 23 * 60 + 59), "start==end là cả ngày");
});

Deno.test("manual chỉ chạy khi Super Admin đã chọn ngày đó (không tự chạy hằng ngày)", () => {
  const settings: ScheduleSettings = {
    schedule_mode: "manual", start_time: "00:00", end_time: "05:00",
    weekdays: [0, 1, 2, 3, 4, 5, 6], selected_dates: ["2026-12-30"],
  };
  assert(!isDayAllowed(settings, { date: "2026-12-27", weekday: 0, minutes: 60 }),
    "manual KHÔNG được chạy tự động ngày chưa chọn — đây là khác biệt bật hệ thống vs bật lịch");
  assert(isDayAllowed(settings, { date: "2026-12-30", weekday: 3, minutes: 60 }),
    "manual chạy đúng ngày Super Admin đã chọn");
});

Deno.test("recurring theo thứ đã chọn; date_range theo khoảng ngày; selected_dates là ngoại lệ cho cả hai", () => {
  const recurring: ScheduleSettings = {
    schedule_mode: "recurring", start_time: "22:00", end_time: "06:00",
    weekdays: [0, 6], // Chủ nhật + Thứ 7
    selected_dates: ["2027-01-13"],
  };
  assert(isDayAllowed(recurring, { date: "2027-01-10", weekday: 0, minutes: 0 }), "Chủ nhật được chạy");
  assert(isDayAllowed(recurring, { date: "2027-01-09", weekday: 6, minutes: 0 }), "Thứ 7 được chạy");
  assert(!isDayAllowed(recurring, { date: "2027-01-12", weekday: 2, minutes: 0 }), "Thứ 3 không được chạy");
  assert(isDayAllowed(recurring, { date: "2027-01-13", weekday: 3, minutes: 0 }), "Ngày chọn thủ công là ngoại lệ");

  const range: ScheduleSettings = {
    schedule_mode: "date_range", start_time: "00:00", end_time: "05:00",
    date_from: "2027-01-01", date_to: "2027-01-05", selected_dates: [],
  };
  assert(isDayAllowed(range, { date: "2027-01-03", weekday: 0, minutes: 0 }), "Trong khoảng ngày được chạy");
  assert(!isDayAllowed(range, { date: "2027-01-06", weekday: 3, minutes: 0 }), "Ngoài khoảng ngày bị chặn");
  assert(!isDayAllowed({ ...range, date_to: null } as ScheduleSettings, { date: "2027-01-03", weekday: 0, minutes: 0 }),
    "date_range thiếu date_to phải fail-closed (không mở lịch vô hạn)");
});

Deno.test("tick phải thỏa cả ngày VÀ cửa sổ giờ; mode lạ fail-closed", () => {
  const settings: ScheduleSettings = {
    schedule_mode: "recurring", start_time: "22:00", end_time: "06:00",
    weekdays: [0, 1, 2, 3, 4, 5, 6], selected_dates: [],
  };
  assert(isTickAllowed(settings, { date: "2027-01-11", weekday: 1, minutes: 23 * 60 + 30 }), "23:30 qua cửa sổ");
  assert(!isTickAllowed(settings, { date: "2027-01-11", weekday: 1, minutes: 12 * 60 }), "12:00 ngoài cửa sổ");
  assert(!isTickAllowed({ ...settings, schedule_mode: "weird" }, { date: "2027-01-11", weekday: 1, minutes: 100 }),
    "mode lạ không được dispatch");
  assert(!isScheduleModeKnown("weird"));
  assert(isScheduleModeKnown("manual") && isScheduleModeKnown("recurring") && isScheduleModeKnown("date_range"));
});

Deno.test("localScheduleParts trả ngày/thứ/phút theo múi giờ Asia/Ho_Chi_Minh", () => {
  // 2026-12-27T18:30:00Z + 7h = 2026-12-28 01:30 giờ Việt Nam (thứ Hai)
  const parts = localScheduleParts(new Date("2026-12-27T18:30:00Z"));
  assertEquals(parts.date, "2026-12-28");
  assertEquals(parts.weekday, 1);
  assertEquals(parts.minutes, 90);
});

Deno.test("reconcile: queued/dispatching quá hạn → failure với lý do + bằng chứng (tái hiện 6 run kẹt 25–26/12)", () => {
  const nowMs = Date.parse("2026-12-27T16:00:00Z");
  // Run kẹt từ 2026-12-25 02:44 — đúng hồ sơ tồn đọng thật trong Production
  const decision = decideRunReconciliation(
    { status: "queued", requested_at: "2026-12-25T02:44:25Z" },
    nowMs,
  );
  assert(decision !== null, "run kẹt 2 ngày phải được đối soát");
  assertEquals(decision!.new_status, "failure");
  assertEquals(decision!.reason, "stale_pending_no_dispatch");
  assert(decision!.evidence.stale_minutes > PENDING_STALE_MINUTES);
  assertEquals(decision!.evidence.worker_last_checked_at, null);

  assertEquals(decideRunReconciliation({ status: "dispatching", requested_at: new Date(nowMs - 40 * 60_000).toISOString() }, nowMs)?.reason, "stale_pending_no_dispatch");
  // Run pending còn tươi → không đụng (chống đóng nhầm run đang xử lý)
  assertEquals(decideRunReconciliation({ status: "queued", requested_at: new Date(nowMs - 10 * 60_000).toISOString() }, nowMs), null);
});

Deno.test("reconcile: running mất tim đập → failure; running còn tươi → không đụng", () => {
  const nowMs = Date.parse("2026-12-27T16:00:00Z");
  // Worker biến mất từ 3 tiếng trước (không heartbeat)
  const lost = decideRunReconciliation(
    { status: "running", requested_at: new Date(nowMs - 4 * 60 * 60_000).toISOString(), worker_last_checked_at: new Date(nowMs - 3 * 60 * 60_000).toISOString() },
    nowMs,
  );
  assertEquals(lost?.reason, "stale_worker_lost");
  // Không bao giờ heartbeat (crash ngay sau dispatch)
  assertEquals(
    decideRunReconciliation({ status: "running", requested_at: new Date(nowMs - 2 * 60 * 60_000).toISOString() }, nowMs)?.reason,
    "stale_worker_no_heartbeat",
  );
  // Worker còn tim đập gần đây → tuyệt đối không đụng (run đang chạy thật)
  assertEquals(
    decideRunReconciliation(
      { status: "running", requested_at: new Date(nowMs - 20 * 60_000).toISOString(), worker_last_checked_at: new Date(nowMs - 5 * 60_000).toISOString() },
      nowMs,
    ),
    null,
  );
  // Ngưỡng running > timeout worker 45 phút (không đóng nhầm run chạy hết hạn mức)
  assert(RUNNING_STALE_MINUTES > 45);
});

Deno.test("reconcile: trạng thái đã chốt không bao giờ bị sửa (bảo toàn lịch sử)", () => {
  const nowMs = Date.parse("2026-12-27T16:00:00Z");
  for (const status of ["success", "failure", "cancelled", "skipped"]) {
    assertEquals(
      decideRunReconciliation({ status, requested_at: "2026-12-01T00:00:00Z" }, nowMs),
      null,
      `status ${status} đã chốt phải bất biến`,
    );
  }
});

Deno.test("cron health: stale >15 phút hoặc result error = unhealthy (cron lỗi/không đánh thức được)", () => {
  const nowMs = Date.parse("2026-12-27T16:00:00Z");
  const fresh = evaluateCronHealth(
    { last_tick_at: new Date(nowMs - 5 * 60_000).toISOString(), last_result: "ok", last_error: null },
    nowMs,
  );
  assertEquals(fresh.healthy, true);
  const stale = evaluateCronHealth(
    { last_tick_at: new Date(nowMs - (CRON_STALE_MINUTES + 5) * 60_000).toISOString(), last_result: "ok", last_error: null },
    nowMs,
  );
  assertEquals(stale.healthy, false, "bỏ nhiều tick liên tiếp phải báo unhealthy");
  assertEquals(stale.age_minutes, CRON_STALE_MINUTES + 5);
  const errored = evaluateCronHealth(
    { last_tick_at: new Date(nowMs - 60_000).toISOString(), last_result: "error:DB down", last_error: "DB down" },
    nowMs,
  );
  assertEquals(errored.healthy, false, "tick lỗi phải báo unhealthy");
  const never = evaluateCronHealth({ last_tick_at: null, last_result: null, last_error: null }, nowMs);
  assertEquals(never.healthy, false, "chưa từng tick phải báo unhealthy");
});


Deno.test("dispatch: không có worker nào được nhận thì không được để run ở trạng thái running", () => {
  const source = Deno.readTextFileSync("supabase/functions/platform-self-heal/index.ts");
  const guardAt = source.indexOf('result: "no_worker_dispatched"');
  const finalWriteAt = source.indexOf("finalDispatchWriteError", guardAt);
  assert(guardAt > 0, "phải có nhánh kết thúc riêng cho zero-dispatch");
  assert(finalWriteAt > guardAt, "zero-dispatch guard phải đứng trước lần ghi trạng thái cuối");
  const guard = source.slice(source.lastIndexOf("if (dispatched.length === 0)", guardAt), finalWriteAt);
  assert(guard.includes('status: "skipped"'), "lượt không dispatch worker phải kết thúc bằng skipped, không giả success");
  assert(guard.includes('dispatch_outcome: "all_candidate_slots_already_claimed"'), "phải ghi nguyên nhân duplicate slot");
  assert(guard.includes('.eq("status", "dispatching")'), "chỉ chốt nếu run vẫn ở dispatching, tránh ghi đè trạng thái mới");
  assert(!guard.includes('status: "running"'), "nhánh zero-dispatch tuyệt đối không được ghi running");
});
