import os
import re
from pathlib import Path

from openai import OpenAI


def log(message: str) -> None:
    print(message, flush=True)


def resolve_target_file(raw_path: str) -> Path:
    if not raw_path.strip():
        raise ValueError("TARGET_FILE không được để trống.")
    repo_root = Path.cwd().resolve()
    candidate = (repo_root / raw_path).resolve()
    try:
        relative = candidate.relative_to(repo_root)
    except ValueError as exc:
        raise ValueError("Đường dẫn phải nằm bên trong repository.") from exc
    if not candidate.is_file():
        raise FileNotFoundError(f"Không tìm thấy file thường: {raw_path}")
    parts = relative.parts
    if ".git" in parts or ".github" in parts:
        raise ValueError("Không cho phép sửa nội dung trong .git hoặc .github.")
    if candidate.name.lower() in {".env", ".env.local", ".env.production"}:
        raise ValueError("Không cho phép sửa file môi trường.")
    if any(part.lower() in {"secrets", "credentials"} for part in parts):
        raise ValueError("Không cho phép sửa thư mục bí mật/credentials.")
    return candidate


def main() -> None:
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        raise ValueError("Thiếu OPENROUTER_API_KEY trong GitHub Actions Secrets.")
    target_file = os.environ["TARGET_FILE"]
    instruction = os.environ["INSTRUCTION"].strip()
    model_name = os.environ.get("MODEL_NAME", "").strip() or "openrouter/free"
    if not instruction:
        raise ValueError("INSTRUCTION không được để trống.")

    path = resolve_target_file(target_file)
    original_code = path.read_text(encoding="utf-8")
    log(f"[1/3] Đã đọc {target_file} ({len(original_code)} ký tự).")
    log(f"[2/3] Đang gọi OpenRouter model {model_name}; timeout 60 giây, không tự retry.")

    client = OpenAI(
        api_key=api_key,
        base_url="https://openrouter.ai/api/v1",
        timeout=60.0,
        max_retries=0,
    )
    response = client.chat.completions.create(
        model=model_name,
        messages=[
            {
                "role": "system",
                "content": (
                    "Bạn là lập trình viên sửa code. Chỉ sửa tối thiểu theo yêu cầu. "
                    "Trả về TOÀN BỘ nội dung file đã sửa, không giải thích và không bọc markdown."
                ),
            },
            {
                "role": "user",
                "content": (
                    f"Yêu cầu sửa:\n{instruction}\n\n"
                    f"Nội dung file hiện tại:\n{original_code}"
                ),
            },
        ],
    )
    log("[3/3] Đã nhận phản hồi; đang kiểm tra nội dung trước khi ghi.")
    if not response.choices:
        raise ValueError("OpenRouter không trả về lựa chọn hoàn thành.")
    content = response.choices[0].message.content or ""
    content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
    if content.startswith("```"):
        lines = content.splitlines()
        if len(lines) >= 2 and lines[-1].strip() == "```":
            content = "\n".join(lines[1:-1]).strip()
    if not content:
        raise ValueError("Model trả về nội dung rỗng, hủy ghi file.")
    if content == original_code.strip():
        raise ValueError("Model không tạo ra thay đổi nào; hủy tạo PR.")
    path.write_text(content + "\n", encoding="utf-8")
    log(f"Hoàn tất: đã cập nhật {path.relative_to(Path.cwd())} bằng {model_name}.")


if __name__ == "__main__":
    main()
