#!/usr/bin/env python3
"""Mô phỏng các bước shell của job 'review' trong gemini-review.yml để kiểm tra logic chọn kết quả.

Không chạy trong CI (cần jq + git); dùng tay: python3 .github/tests/sim_gemini_review_steps.py
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ROOT / '.github' / 'workflows' / 'gemini-review.yml'


def steps_by_name():
    doc = yaml.safe_load(WORKFLOW.read_text(encoding='utf-8'))
    steps = doc['jobs']['review']['steps']
    return {step.get('name'): step for step in steps if step.get('name')}


def check_workflow_shape():
    """Chặn lỗi làm GitHub không parse được workflow (0 job, run fail ngay).

    GitHub báo lỗi kiểu này ở tầng workflow nên không có job nào chạy và log
    không tải được — phải bắt được bằng kiểm tra tĩnh trước khi push."""
    problems = []
    doc = yaml.safe_load(WORKFLOW.read_text(encoding='utf-8'))
    for job_name, job in (doc.get('jobs') or {}).items():
        for index, step in enumerate(job.get('steps') or []):
            if not isinstance(step, dict):
                problems.append(f'{job_name}[{index}]: step không phải mapping')
                continue
            # Mỗi step chỉ được có một khoá "uses" và một "with"/"env"/"run".
            if list(step.keys()).count('uses') > 1:
                problems.append(f'{job_name}[{index}] "{step.get("name", "?")}": có nhiều khoá `uses` trùng lặp')
            if list(step.keys()).count('run') > 1:
                problems.append(f'{job_name}[{index}] "{step.get("name", "?")}": có nhiều khoá `run` trùng lặp')
            if list(step.keys()).count('with') > 1:
                problems.append(f'{job_name}[{index}] "{step.get("name", "?")}": có nhiều khoá `with` trùng lặp')
            if list(step.keys()).count('env') > 1:
                problems.append(f'{job_name}[{index}] "{step.get("name", "?")}": có nhiều khoá `env` trùng lặp')
            if 'uses' in step and 'run' in step:
                problems.append(f'{job_name}[{index}] "{step.get("name", "?")}": vừa có `uses` vừa có `run`')
            if 'uses' in step and 'with' in step and not isinstance(step['with'], dict):
                problems.append(f'{job_name}[{index}] "{step.get("name", "?")}": `with` không phải mapping')
    # `on:` phải tồn tại (PyYAML 1.1 đọc khoá "on" thành True)
    raw = yaml.safe_load(WORKFLOW.read_text(encoding='utf-8'))
    if True not in raw and 'on' not in raw:
        problems.append('workflow thiếu khối kích hoạt `on:`')
    return problems


def make_chunk_files(root, chunk='001', files=('a.ts', 'b.ts')):
    review = root / '.gemini' / 'review'
    review.mkdir(parents=True, exist_ok=True)
    (review / 'manifest.json').write_text(json.dumps({
        'number': 387, 'head_sha': 'abc', 'base_sha': 'def', 'files': list(files),
        'diff_bytes': 10, 'diff_sha256': 'x', 'comments_count': 0, 'limit': 100,
        'chunks': [{'id': chunk, 'kind': 'diff', 'files': list(files)}],
    }), encoding='utf-8')
    return review


def response_text(reviewed_files, chunk='001'):
    return 'BEGIN_GEMINI_REVIEW\n' + json.dumps({
        'chunk': chunk, 'status': 'reviewed', 'reviewed_files': list(reviewed_files),
        'findings': [], 'notes': [],
    }) + '\nEND_GEMINI_REVIEW'


def run_step(step, cwd, env):
    proc = subprocess.run(['bash', '-e', '-c', step['run']], cwd=cwd, env={**os.environ, **env},
                          capture_output=True, text=True)
    return proc


def scenario(name, primary_summary, fallback_summary, stdout_log, expect_status, stderr_log=None):
    steps = steps_by_name()
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        review = make_chunk_files(root)
        # script được gọi bằng đường dẫn tương đối trong workflow → cần có trong thư mục làm việc
        scripts = root / '.github' / 'scripts'
        scripts.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(ROOT / '.github' / 'scripts', scripts)
        artifacts = root / 'gemini-artifacts'
        artifacts.mkdir()
        if stdout_log is not None:
            (artifacts / 'stdout.log').write_text(stdout_log, encoding='utf-8')
        if stderr_log is not None:
            (artifacts / 'stderr.log').write_text(stderr_log, encoding='utf-8')
        env = {'CHUNK': '001', 'GEMINI_SUMMARY': primary_summary,
               'FALLBACK_SUMMARY': fallback_summary, 'PRIMARY_STATUS': '', 'GITHUB_OUTPUT': str(root / 'gh_output')}
        (root / 'gh_output').write_text('', encoding='utf-8')

        # Bước 5: validate primary
        proc = run_step(steps['Extract and validate primary Gemini response'], root, env)
        if proc.returncode != 0:
            return f'FAIL {name}: bước validate primary lỗi: {proc.stderr[-400:]}'
        outputs = dict(line.split('=', 1) for line in (root / 'gh_output').read_text().splitlines() if '=' in line)
        primary_status = outputs.get('primary_status', '')
        env['PRIMARY_STATUS'] = primary_status

        # Bước 7: validate final (chọn primary hoặc fallback)
        proc = run_step(steps['Validate machine-readable review and coverage'], root, env)
        if proc.returncode != 0:
            return f'FAIL {name}: bước validate final lỗi: {proc.stderr[-400:]}'
        result = json.loads((review / 'result-001.json').read_text(encoding='utf-8'))
        got = result.get('status')
        if got != expect_status:
            return f'FAIL {name}: status cuối = {got} (mong đợi {expect_status}); reason={result.get("reason")}'
        if expect_status in ('unavailable', 'blocked') and result.get('reviewed_files'):
            return f'FAIL {name}: chunk chưa rà được nhưng vẫn có reviewed_files — không được tính là đã review'
        return f'PASS {name}: primary_status={primary_status!r} -> status={got}'


def main():
    if shutil.which('jq') is None:
        print('Bỏ qua: cần jq để mô phỏng.')
        return 0
    problems = check_workflow_shape()
    if problems:
        print('FAIL cấu trúc workflow (GitHub sẽ không tạo job nào):')
        for problem in problems:
            print('  -', problem)
        return 1
    print('PASS cấu trúc workflow: không có khoá trùng lặp, mọi step hợp lệ.')
    valid = response_text(['a.ts', 'b.ts'])
    invalid = response_text([])
    stdout_valid = json.dumps({'response': valid})

    checks = [
        scenario('primary hợp lệ', valid, '', stdout_valid, 'reviewed'),
        scenario('primary rỗng, fallback hợp lệ', invalid, valid, stdout_valid, 'reviewed'),
        scenario('primary rỗng, fallback cũng rỗng', invalid, invalid, stdout_valid, 'unavailable'),
        scenario('primary không có, fallback hợp lệ', '', valid, stdout_valid, 'reviewed'),
        scenario('cả hai không có', '', '', '', 'unavailable'),
        scenario('hết hạn mức → BLOCKED', '', '', '', 'blocked', stderr_log='429 RESOURCE_EXHAUSTED: quota exceeded for api key'),
        scenario('lỗi xác thực → BLOCKED', '', '', '', 'blocked', stderr_log='401 Unauthorized: API key not valid'),
    ]
    for line in checks:
        print(line)
    failed = [line for line in checks if line.startswith('FAIL')]
    print(f'\nTổng: {len(checks) - len(failed)}/{len(checks)} kịch bản đạt')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
