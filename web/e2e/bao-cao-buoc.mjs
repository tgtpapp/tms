// Reporter phụ cho CI: khi test thất bại / hết giờ, in CHUỖI BƯỚC cuối (kể cả API steps
// mà reporter 'json' loại bỏ vì chỉ serialize category === 'test.step') thành annotation
// ::error:: ngắn. Bước đang chạy (duration = -1) chính là lệnh bị treo — kèm location
// file:line:cột trong spec = call-site. Chạy trong tiến trình dispatcher, nhận mọi step.
const GOC_RUNNER = "/home/runner/work/tms/tms/";
const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g;

function rutGon(duong) {
  return (duong ?? "").replace(GOC_RUNNER, "").replace(/^web\//, "web/");
}

function viTri(loc) {
  if (!loc || !loc.file) return "";
  return ` ${rutGon(loc.file)}:${loc.line}:${loc.column}`;
}

function maHoa(noiDung) {
  // ::error:: hỗ trợ %XX; newline phải là %0A, giữ mỗi annotation dưới 4000 ký tự.
  return encodeURIComponent(noiDung).replace(/%20/g, " ").slice(0, 3900);
}

function inError(noiDung) {
  console.log(`::error::${maHoa(noiDung)}`);
}

export default function baoCaoBuoc(options = {}) {
  const soBuocGiua = options.maxSteps ?? 8;
  const buocTheoTest = new Map(); // testId -> mảng TeleTestStep (tham chiếu trực tiếp)

  return {
    name: "bao-cao-buoc",
    onStepBegin(test, result, step) {
      const danh = buocTheoTest.get(test.id) ?? [];
      danh.push(step);
      while (danh.length > soBuocGiua) danh.shift();
      buocTheoTest.set(test.id, danh);
    },
    onTestEnd(test, result) {
      const danh = buocTheoTest.get(test.id) ?? [];
      buocTheoTest.delete(test.id);
      const thatBai = result.status === "failed" || result.status === "timedOut";
      if (!thatBai) return;

      const tep = test.location ? `${rutGon(test.location.file)}:${test.location.line}` : "?";
      const dangChay = danh.filter((s) => s.duration < 0);
      const buocTreo = dangChay.at(-1) ?? null;
      const buocCuoi = danh.at(-1) ?? null;

      // Annotation 1 — lệnh đang chạy khi kết thúc (call-site nghi treo).
      if (buocTreo) {
        const chuoi = buocTreo.titlePath().join(" > ");
        const batDau = buocTreo.startTime ? new Date(buocTreo.startTime).toISOString().slice(11, 19) : "?";
        const ketThuc = result.startTime ? new Date(result.startTime.getTime() + result.duration).toISOString().slice(11, 19) : "?";
        inError(
          `E2E ĐANG CHẠY khi kết thúc [${test.location?.file?.split("/").pop() ?? "?"}:${test.location?.line ?? "?"}]`
          + ` (${result.status}) — LỆNH BỊ TREO: ${chuoi}${viTri(buocTreo.location)}`
          + ` [bắt đầu ${batDau}, test kết thúc ${ketThuc}]`
        );
      } else if (buocCuoi) {
        inError(
          `E2E thất bại sau bước cuối [${tep}] (${result.status})`
          + ` — bước cuối: ${buocCuoi.title}${viTri(buocCuoi.location)}`
        );
      } else {
        inError(`E2E thất bại [${tep}] (${result.status}) — không có bước nào được ghi (lỗi trước bước đầu?).`);
      }

      // Annotation 2 — chuỗi bước cuối với thời lượng (nhận biết treo hay chậm).
      if (danh.length) {
        const cacDong = danh.map((s) => {
          const thoiGian = s.duration < 0 ? "ĐANG CHẠY — BỊ TREO" : `${s.duration}ms`;
          return `- ${s.title}${viTri(s.location)} (${thoiGian})`;
        });
        inError("Chuỗi bước cuối:\n" + cacDong.join("\n"));
      }
      // Annotation 3 — thông báo lỗi của bước cuối CÓ LỖI nếu có (chứa lý do actionability khi action timeout).
      const buocCoLoi = [...danh].reverse().find((s) => s.error);
      if (buocCoLoi?.error) {
        const loi = typeof buocCoLoi.error === "string" ? buocCoLoi.error : buocCoLoi.error?.message;
        if (loi) inError(`Lỗi của bước « ${buocCoLoi.title} »: ${loi.replace(ANSI, "").slice(0, 1200)}`);
      }
    },
    onEnd(result) {
      if (result?.status === "failed") {
        inError(`Kết quả tổng: ${result.status}. Chi tiết từng test xem các annotation trên và bước "Tóm tắt lỗi kiểm thử giao diện".`);
      }
    },
  };
}
