import os
import re
from pathlib import Path

from openai import OpenAI


FREE_ROUTER = "openrouter/free"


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
    parts = {part.lower() for part in relative.parts}
    if ".git" in parts or ".github" in parts:
        raise ValueError("Không cho phép sửa nội dung trong .git hoặc .github.")
    if any(part.startswith(".env") for part in parts):
        raise ValueError("Không cho phép sửa file môi trường.")
    if parts & {"secrets", "credentials", ".ssh"}:
        raise ValueError("Không cho phép sửa thư mục bí mật/credentials.")
    filename = candidate.name.lower()
    if filename.startswith(("id_rsa", "id_ed25519", "id_ecdsa", "id_dsa")) or filename.endswith((".pem", ".key", ".p12", ".pfx")):
        raise ValueError("Không cho phép sửa file khóa/chứng chỉ.")
    return candidate


def main() -> None:
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        raise ValueError("Thiếu OPENROUTER_API_KEY trong GitHub Actions Secrets.")
    target_file = os.environ.get("TARGET_FILE", "").strip()
    instruction = os.environ.get("INSTRUCTION", "").strip()
    model_name = os.environ.get("MODEL_NAME", FREE_ROUTER).strip()
    if model_name != FREE_ROUTER:
        raise ValueError(f"Chỉ cho phép router miễn phí {FREE_ROUTER}; không chấp nhận model trả phí.")
    if not instruction:
        raise ValueError("INSTRUCTION không được để trống.")

    path = resolve_target_file(target_file)
    original_code = path.read_text(encoding="utf-8")
    client = OpenAI(
        api_key=api_key,
        base_url="https://openrouter.ai/api/v1",
        timeout=90.0,
        max_retries=2,
    )
    response = client.chat.completions.create(
        model=FREE_ROUTER,
        messages=[
            {
                "role": "system",
                "content": (
                    "Bạn là lập trình viên sửa code. Trả về TOÀN BỘ nội dung file đã sửa, "
                    "không giải thích và không bọc trong markdown."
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
    actual_model = getattr(response, "model", None)
    model_lines = str(actual_model or "").splitlines()
    model_candidate = model_lines[0] if model_lines else ""
    clean_model = re.sub(r"[^A-Za-z0-9._:/-]", "", model_candidate).strip() or "unknown"
    print(f"Router: {FREE_ROUTER}")
    print(f"Model thực tế được OpenRouter chọn: {clean_model}")
    print(f"Đã cập nhật {path.relative_to(Path.cwd())}.")

    output_file = os.environ.get("GITHUB_OUTPUT")
    if output_file:
        with open(output_file, "a", encoding="utf-8") as output:
            output.write(f"actual_model={clean_model}\n")


if __name__ == "__main__":
    main()
