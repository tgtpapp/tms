import os
import re
from pathlib import Path
from openai import OpenAI

api_key = os.environ["OPENROUTER_API_KEY"]
target_file = os.environ["TARGET_FILE"]
instruction = os.environ["INSTRUCTION"]
model_name = os.environ.get("MODEL_NAME", "deepseek/deepseek-r1:free")

path = Path(target_file)
if not path.exists():
    raise FileNotFoundError(f"Không tìm thấy file: {target_file}")

original_code = path.read_text(encoding="utf-8")

client = OpenAI(
    api_key=api_key,
    base_url="https://openrouter.ai/api/v1",
)

response = client.chat.completions.create(
    model=model_name,
    messages=[
        {
            "role": "system",
            "content": (
                "Bạn là lập trình viên sửa code. Chỉ trả về TOÀN BỘ nội dung file mới "
                "sau khi đã sửa, không giải thích thêm và không bọc trong markdown ```."
            ),
        },
        {
            "role": "user",
            "content": f"Yêu cầu sửa:\n{instruction}\n\nNội dung file hiện tại:\n{original_code}",
        },
    ],
)

content = response.choices[0].message.content or ""

# Loại bỏ khối suy luận <think>...</think> nếu dùng model reasoning (như deepseek-r1)
content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()

# Loại bỏ dấu ```language ở đầu và ``` ở cuối nếu model vẫn trả về markdown
content = re.sub(r"^```[a-zA-Z0-9_-]*\n", "", content)
content = re.sub(r"\n```$", "", content)

path.write_text(content.strip() + "\n", encoding="utf-8")
print(f"Đã cập nhật {target_file} bằng {model_name}")
