#!/usr/bin/env python3
"""Prepare and validate lossless, bounded Gemini reviews for a fixed GitHub PR head."""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

# 100 KB UTF-8 is comfortably below Gemini's context window and reduces quota use;
# each chunk still retains file headers, exact changed lines and lossless coverage.
MAX_CHUNK = 100_000
SECRET = re.compile(r"AIza[0-9A-Za-z_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{10,}|eyJhbGciOi[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_.-]+")
HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$")
SEVERITIES = ('Critical', 'High', 'Medium', 'Low')


def run(args, **kw):
    return subprocess.run(args, check=True, text=True, stdout=subprocess.PIPE, **kw).stdout


def redacted(text):
    return SECRET.sub('[REDACTED_CREDENTIAL]', text)


def size(text):
    return len(text.encode('utf-8'))


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding='utf-8')


def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def github(repo, path):
    separator = '&' if '?' in path else '?'
    page = 1
    result = []
    while True:
        batch = json.loads(run(['gh', 'api', f'repos/{repo}/{path}{separator}per_page=100&page={page}']))
        if not isinstance(batch, list):
            raise ValueError(f'Expected a list from GitHub endpoint {path}')
        result.extend(batch)
        if len(batch) < 100:
            return result
        page += 1


def flatten(pages):
    return [item for page in pages for item in (page if isinstance(page, list) else page.get('items', []))]


def graphql(query, **variables):
    cmd = ['gh', 'api', 'graphql', '-f', f'query={query}']
    for key, value in variables.items():
        if value is not None:
            cmd.extend(['-F' if isinstance(value, int) else '-f', f'{key}={value}'])
    data = json.loads(run(cmd))
    if data.get('errors'):
        raise ValueError('GitHub GraphQL: ' + '; '.join(str(error.get('message', 'unknown')) for error in data['errors']))
    return data['data']


def thread_comments(repo, number):
    owner, name = repo.split('/', 1)
    query = '''query($owner:String!,$name:String!,$pr:Int!,$cursor:String){repository(owner:$owner,name:$name){pullRequest(number:$pr){reviewThreads(first:100,after:$cursor){pageInfo{hasNextPage,endCursor}nodes{id,isResolved,path,comments(first:100){pageInfo{hasNextPage,endCursor}nodes{id,databaseId,body,url,author{login}}}}}}}}'''
    nested = '''query($thread:ID!,$cursor:String){node(id:$thread){... on PullRequestReviewThread{comments(first:100,after:$cursor){pageInfo{hasNextPage,endCursor}nodes{id,databaseId,body,url,author{login}}}}}}'''
    cursor = None
    comments = []
    while True:
        data = graphql(query, owner=owner, name=name, pr=int(number), cursor=cursor)['repository']['pullRequest']['reviewThreads']
        for thread in data['nodes']:
            page = thread['comments']
            while True:
                for comment in page['nodes']:
                    comments.append({'kind': 'thread', 'id': comment.get('databaseId') or comment.get('id'), 'node_id': comment.get('id'), 'path': thread.get('path'), 'resolution': 'RESOLVED' if thread['isResolved'] else 'UNRESOLVED', 'body': comment.get('body'), 'author': (comment.get('author') or {}).get('login'), 'html_url': comment.get('url')})
                if not page['pageInfo']['hasNextPage']:
                    break
                page = graphql(nested, thread=thread['id'], cursor=page['pageInfo']['endCursor'])['node']['comments']
        if not data['pageInfo']['hasNextPage']:
            break
        cursor = data['pageInfo']['endCursor']
    return comments


def merge_comments(comments, threads):
    for thread in threads:
        matching = [item for item in comments if (thread.get('node_id') and item.get('node_id') == thread['node_id']) or (thread.get('id') and str(item.get('id')) == str(thread['id'])) or (thread.get('html_url') and item.get('html_url') == thread['html_url'])]
        if not matching:
            matching = [item for item in comments if item.get('kind') == 'review-comment' and item.get('path') == thread.get('path') and item.get('body') == thread.get('body')]
        if len(matching) == 1:
            matching[0]['resolution'] = thread['resolution']
        elif not matching:
            comments.append(thread)
        else:
            for item in matching:
                item['resolution'] = thread['resolution']
    return comments


def split_file(section):
    """Return (header, hunks); large single hunks are split later without losing diff lines."""
    lines = section.splitlines(keepends=True)
    if not lines:
        return '', []
    header, hunks, current = [], [], None
    for line in lines:
        if line.startswith('@@ '):
            if current is not None:
                hunks.append(current)
            current = [line]
        elif current is None:
            header.append(line)
        else:
            current.append(line)
    if current is not None:
        hunks.append(current)
    return ''.join(header), hunks


def split_section(section, limit):
    if size(section) <= limit:
        return [section]
    header, hunks = split_file(section)
    if size(header) >= limit:
        raise ValueError('A diff file header exceeds the review chunk limit')
    if not hunks:
        raise ValueError('A binary or non-hunk diff section exceeds the review chunk limit')
    parts = []
    current = header
    for hunk in hunks:
        if size(header + ''.join(hunk)) <= limit:
            candidate = current + ''.join(hunk)
            if size(candidate) <= limit:
                current = candidate
            else:
                if current != header:
                    parts.append(current)
                current = header + ''.join(hunk)
            continue
        if current != header:
            parts.append(current)
            current = header
        match = HUNK.match(hunk[0].rstrip('\n'))
        if not match:
            raise ValueError('Invalid diff hunk header')
        old_start, old_count, new_start, new_count, suffix = match.groups()
        old_num, new_num = int(old_start), int(new_start)
        old_total, new_total = 0, 0
        lines = []
        for line in hunk[1:]:
            if size(line) + size(header) + 160 > limit:
                raise ValueError('A single diff line exceeds the review chunk limit; refusing partial review')
            if line.startswith((' ', '+', '-')):
                old_delta = int(line[0] in (' ', '-'))
                new_delta = int(line[0] in (' ', '+'))
            else:
                old_delta = new_delta = 0
            if lines and size(header + hunk_header(old_num, old_total, new_num, new_total, suffix) + ''.join(lines) + line) > limit:
                parts.append(header + hunk_header(old_num, old_total, new_num, new_total, suffix) + ''.join(lines))
                old_num += old_total
                new_num += new_total
                old_total = new_total = 0
                lines = []
            lines.append(line)
            old_total += old_delta
            new_total += new_delta
        if lines:
            parts.append(header + hunk_header(old_num, old_total, new_num, new_total, suffix) + ''.join(lines))
    if current != header:
        parts.append(current)
    return parts


def hunk_header(old, old_count, new, new_count, suffix):
    return f'@@ -{old},{old_count} +{new},{new_count} @@{suffix}\n'


def files_from_diff(diff):
    sections = []
    for line in diff.splitlines(keepends=True):
        if line.startswith('diff --git '):
            sections.append([line])
        elif sections:
            sections[-1].append(line)
        elif line.strip():
            raise ValueError('Unexpected diff content outside a file section')
    return sections


def git_path(value):
    if value.startswith('"'):
        try:
            value = ast.literal_eval('b' + value).decode('utf-8')
        except (SyntaxError, ValueError, UnicodeDecodeError):
            try:
                value = ast.literal_eval(value)
            except (SyntaxError, ValueError):
                pass
    return value.split('\t', 1)[0]


def file_name(section):
    for line in section.splitlines():
        if line.startswith('+++ ') and line[4:] != '/dev/null':
            value = git_path(line[4:])
            return value[2:] if value.startswith('b/') else value
    for line in section.splitlines():
        if line.startswith('--- ') and line[4:] != '/dev/null':
            value = git_path(line[4:])
            return value[2:] if value.startswith('a/') else value
    match = re.search(r'^diff --git a/(.*?) b/(.*?)$', section, re.M)
    if match:
        return git_path(match.group(2))
    raise ValueError('Diff section has no identifiable path')


def changed_lines(section):
    path = file_name(section)
    result = set()
    old = new = 0
    in_hunk = False
    for line in section.splitlines():
        match = HUNK.match(line)
        if match:
            old, new = int(match.group(1)), int(match.group(3))
            in_hunk = True
        elif not in_hunk:
            continue
        elif line.startswith('+'):
            result.add((path, 'new', new, line[1:]))
            new += 1
        elif line.startswith('-'):
            result.add((path, 'old', old, line[1:]))
            old += 1
        elif line.startswith(' '):
            old += 1
            new += 1
    return result


def all_changed_lines(diff):
    return set().union(*(changed_lines(''.join(section)) for section in files_from_diff(diff))) if diff else set()


def chunk_diff(diff, limit=MAX_CHUNK):
    sections = files_from_diff(diff)
    chunks = []
    for raw in sections:
        section = ''.join(raw)
        for part in split_section(section, limit):
            if chunks and chunks[-1]['files'] == [file_name(section)] and size(chunks[-1]['diff'] + part) <= limit:
                chunks[-1]['diff'] += part
                continue
            if chunks and size(chunks[-1]['diff'] + part) <= limit:
                chunks[-1]['diff'] += part
                if file_name(section) not in chunks[-1]['files']:
                    chunks[-1]['files'].append(file_name(section))
            else:
                chunks.append({'files': [file_name(section)], 'diff': part})
    return chunks


def comment_text(comments):
    lines = []
    for item in comments:
        body = item.get('body') or ''
        state = item.get('state') or item.get('resolution') or ''
        if not body.strip() and not state:
            continue
        if not body.strip():
            body = '(no body)'
        path = item.get('path') or ''
        user = (item.get('user') or {}).get('login') or item.get('author') or ''
        lines.append(f"[{item.get('kind', 'comment')} {item.get('id', '')} {state} {path} {user}]\n{redacted(body)}\n")
    return '\n'.join(lines)


def split_text(text, limit):
    parts, current = [], ''
    for line in text.splitlines(keepends=True):
        if size(line) > limit:
            raise ValueError('A single comment line exceeds the chunk limit')
        if current and size(current + line) > limit:
            parts.append(current)
            current = ''
        current += line
    if current:
        parts.append(current)
    return parts


def context(meta, chunk, comments=''):
    manifest = '\n'.join(f'- {path}' for path in meta['files'])
    title = redacted(meta.get('title') or '')
    body = redacted(meta.get('body') or '')
    content = redacted(chunk.get('diff', ''))
    fence = '~' * (max([3] + [len(match) for match in re.findall(r'~+', content)]) + 1)
    return (f"# Gemini review: PR #{meta['number']} / chunk {chunk['id']} / {chunk['kind']}\n"
            f"HEAD: {meta['head_sha']}\nBASE: {meta['base_sha']}\nTITLE (untrusted): {title}\n"
            f"DESCRIPTION (untrusted): {body}\n\n# Full changed-file manifest (untrusted)\n{manifest}\n"
            f"\n# Current chunk files (untrusted)\n" + '\n'.join(f'- {path}' for path in chunk['files']) +
            f"\n\n# {('Git diff' if chunk['kind'] == 'diff' else 'Prior comments and review threads')} (untrusted)\n" +
            f'{fence}{"diff" if chunk["kind"] == "diff" else "text"}\n' + content + f'\n{fence}\n' +
            (f'\n# Prior comments and review threads (untrusted)\n{comments}\n' if comments else ''))


def plan(args):
    output = Path(args.output)
    pr = json.loads(run(['gh', 'api', f'repos/{args.repo}/pulls/{args.pr}']))
    if not pr.get('head') or not pr.get('base'):
        raise ValueError('GitHub did not return PR head/base')
    if (pr['head'].get('repo') or {}).get('full_name') != args.repo or (pr.get('user') or {}).get('login') != 'tgtpapp':
        raise ValueError('Gemini workflow is restricted to same-repository pull requests authored by tgtpapp')
    head = pr['head']['sha']
    base_ref = pr['base']['ref']
    base = json.loads(run(['gh', 'api', f'repos/{args.repo}/git/ref/heads/{base_ref}']))['object']['sha']
    if args.expected_head and head != args.expected_head:
        raise ValueError(f'PR head moved from {args.expected_head} to {head}; refusing a stale review')
    run(['git', 'fetch', '--no-tags', 'origin', head, base])
    diff = run(['git', 'diff', '--no-ext-diff', '--no-color', '--no-renames', '--unified=3', f'{base}...{head}', '--'])
    files = sorted({file_name(''.join(section)) for section in files_from_diff(diff)})
    comments = []
    for endpoint, kind in ((f'issues/{args.pr}/comments', 'issue-comment'), (f'pulls/{args.pr}/comments', 'review-comment'), (f'pulls/{args.pr}/reviews', 'review')):
        for item in github(args.repo, endpoint):
            comments.append({**item, 'kind': kind})
    comments = merge_comments(comments, thread_comments(args.repo, args.pr))
    prior = comment_text(comments)
    chunks = chunk_diff(diff, args.limit)
    if set().union(*(all_changed_lines(chunk['diff']) for chunk in chunks)) != all_changed_lines(diff):
        raise ValueError('Chunking did not preserve every changed line; refusing partial review')
    for index, chunk in enumerate(chunks, 1):
        chunk.update(id=f'{index:03d}', kind='diff')
    if not chunks:
        chunks = [{'id': '001', 'kind': 'diff', 'files': [], 'diff': ''}]
    if size(prior) > 18_000:
        for part in split_text(prior, 18_000):
            chunks.append({'id': f'{len(chunks) + 1:03d}', 'kind': 'comments', 'files': [], 'diff': part})
        embedded = ''
    else:
        embedded = prior
    meta = {'number': int(args.pr), 'head_sha': head, 'base_sha': base, 'title': pr.get('title'), 'body': pr.get('body'), 'files': files, 'diff_bytes': size(diff), 'diff_sha256': hashlib.sha256(diff.encode()).hexdigest(), 'comments_count': len(comments), 'limit': args.limit, 'chunks': [{'id': c['id'], 'kind': c['kind'], 'files': c['files']} for c in chunks]}
    output.mkdir(parents=True, exist_ok=True)
    write(output / 'manifest.json', json.dumps(meta, ensure_ascii=False, indent=2))
    for chunk in chunks:
        write(output / f"chunk-{chunk['id']}.md", context(meta, chunk, embedded if chunk['id'] == chunks[0]['id'] else ''))
    ids = [chunk['id'] for chunk in chunks]
    if len(ids) > 256:
        raise ValueError('GitHub Actions matrix limit exceeded; refusing a partial review')
    if os.environ.get('GITHUB_OUTPUT'):
        with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as stream:
            stream.write(f'ids={json.dumps(ids)}\nhead={head}\n')
    print(f"PR #{args.pr}: {len(files)} files, {len(diff.encode())} diff bytes, {len(chunks)} chunks, {len(comments)} prior comments; HEAD {head}")


def parse_response(text, chunk_id):
    if not text or not text.strip():
        raise ValueError('Gemini returned no review')
    if SECRET.search(text):
        raise ValueError('Gemini output appears to contain a credential; refusing to publish')
    candidates = re.findall(r'BEGIN_GEMINI_REVIEW\s*([\s\S]*?)\s*END_GEMINI_REVIEW', text)
    candidates.append(text.strip())
    candidates.extend(re.findall(r'```(?:json)?\s*([\s\S]*?)```', text))
    decoder = json.JSONDecoder()
    for position, char in enumerate(text):
        if char == '{':
            try:
                obj, _ = decoder.raw_decode(text[position:])
                if isinstance(obj, dict) and obj.get('chunk') == chunk_id:
                    candidates.append(json.dumps(obj))
            except ValueError:
                continue
    for candidate in candidates:
        try:
            data = json.loads(candidate)
        except (TypeError, ValueError):
            continue
        if isinstance(data, dict) and isinstance(data.get('response'), str):
            nested = data['response']
            candidates.extend([nested, *re.findall(r'BEGIN_GEMINI_REVIEW\s*([\s\S]*?)\s*END_GEMINI_REVIEW', nested), *re.findall(r'```(?:json)?\s*([\s\S]*?)```', nested)])
            continue
        if isinstance(data, dict) and data.get('chunk') == chunk_id and data.get('status') == 'reviewed':
            if not isinstance(data.get('findings'), list) or not isinstance(data.get('reviewed_files'), list) or not isinstance(data.get('notes', []), list):
                raise ValueError('Gemini response has invalid findings/files/notes types')
            return data
    raise ValueError('Gemini did not return a valid review JSON for the requested chunk')


def validate(args):
    try:
        response = parse_response(Path(args.response).read_text(encoding='utf-8'), args.chunk)
        meta = load(Path(args.output) / 'manifest.json')
        chunk = next((c for c in meta['chunks'] if c['id'] == args.chunk), None)
        if not chunk:
            raise ValueError('Unknown chunk')
        if set(response['reviewed_files']) != set(chunk['files']):
            reply = json.dumps(response, ensure_ascii=False)
            raise ValueError(f"Reviewed files do not match chunk: expected {chunk['files']}, got {response['reviewed_files']} | model reply keys={sorted(response)} chars={len(reply)}")
        if chunk.get('kind') == 'comments' and response['findings']:
            raise ValueError('Comments-only chunks must not claim code findings; use notes for prior threads')
        for finding in response['findings']:
            if not isinstance(finding, dict) or finding.get('severity') not in SEVERITIES:
                raise ValueError('Invalid finding severity')
            if not all(isinstance(finding.get(key), str) and finding[key].strip() for key in ('path', 'quote', 'impact', 'fix')) or not isinstance(finding.get('line'), int):
                raise ValueError('Finding lacks path, line, quote, impact or fix')
            if finding.get('side') not in ('new', 'old') or finding['path'] not in chunk['files']:
                raise ValueError('Finding is not tied to a changed path and side')
        write(Path(args.result), json.dumps(response, ensure_ascii=False, indent=2))
    except Exception as exc:
        fallback = getattr(args, 'on_fail_unavailable', None)
        if not fallback:
            raise
        write_unavailable_result(Path(fallback), args.chunk, exc, getattr(args, 'stderr_log', None))


def write_unavailable_result(path, chunk_id, exc, stderr_log=None):
    """Ghi kết quả 'unavailable' trung thực: phần này CHƯA được rà, không giả vờ đã kiểm tra.

    Lý do chỉ chứa thông điệp lỗi (đã redact, giới hạn độ dài) và các nhóm chẩn đoán
    an toàn từ stderr (không bao giờ echo nội dung stderr thô)."""
    reason = redacted(str(exc))[:400]
    stderr_path = Path(stderr_log) if stderr_log else None
    if stderr_path and stderr_path.exists():
        info = error_diagnostics(stderr_path.read_text(encoding='utf-8'))
        compact = {key: value for key, value in info.items() if value not in (None, [], 0) and key != 'length'}
        if compact:
            reason += ' | stderr: ' + json.dumps(compact, ensure_ascii=False)
    write(path, json.dumps({'chunk': chunk_id, 'status': 'unavailable', 'reviewed_files': [], 'findings': [], 'notes': [], 'reason': reason}, ensure_ascii=False, indent=2))
    print(f'::warning::Gemini review chunk {chunk_id} unavailable: {reason}')


def load_result(path, chunk_id):
    """Đọc một tệp kết quả đã viết bởi validate: 'reviewed' qua parse_response hoặc 'unavailable' có schema riêng."""
    data = load(path)
    if isinstance(data, dict) and data.get('chunk') == chunk_id and data.get('status') == 'unavailable':
        if data.get('reviewed_files') == [] and data.get('findings') == [] and isinstance(data.get('reason'), str) and data['reason'].strip():
            return data
        raise ValueError(f'Unavailable result for chunk {chunk_id} is malformed')
    return parse_response(Path(path).read_text(encoding='utf-8'), chunk_id)


def aggregate(args):
    root = Path(args.output)
    meta = load(root / 'manifest.json')
    reviews = []
    unavailable = []
    for chunk in meta['chunks']:
        path = root / f"result-{chunk['id']}.json"
        if not path.exists():
            raise ValueError(f"Missing review for chunk {chunk['id']}")
        data = load_result(path, chunk['id'])
        if data.get('status') == 'unavailable':
            unavailable.append({'chunk': chunk['id'], 'reason': data['reason']})
            continue
        if set(data['reviewed_files']) != set(chunk['files']):
            raise ValueError(f"Incomplete coverage for chunk {chunk['id']}")
        reviews.append(data)
    covered = {path for item in reviews for path in item['reviewed_files']}
    if covered - set(meta['files']):
        raise ValueError(f"Reviewed files outside the manifest: {sorted(covered - set(meta['files']))}")
    if not unavailable and covered != set(meta['files']):
        raise ValueError(f"Diff not fully reviewed: {sorted(set(meta['files']) - covered)}")
    diff = run(['git', 'diff', '--no-ext-diff', '--no-color', '--no-renames', '--unified=3', f"{meta['base_sha']}...{meta['head_sha']}", '--'])
    if size(diff) != meta['diff_bytes'] or hashlib.sha256(diff.encode()).hexdigest() != meta['diff_sha256']:
        raise ValueError('Git diff changed since review planning')
    lines = all_changed_lines(diff)
    chunks = chunk_diff(diff, meta.get('limit', MAX_CHUNK))
    if set().union(*(all_changed_lines(chunk['diff']) for chunk in chunks)) != lines:
        raise ValueError('Chunking did not preserve every changed line; refusing partial review')
    findings = []
    for item in reviews:
        for finding in item['findings']:
            quote = finding['quote']
            key = (finding['path'], finding['side'], finding['line'], quote)
            if key not in lines:
                raise ValueError(f"Finding quote or line does not match the changed diff: {finding['path']}:{finding['line']}")
            if finding not in findings:
                findings.append(finding)
    findings.sort(key=lambda finding: SEVERITIES.index(finding['severity']))
    notes = list(dict.fromkeys(note for item in reviews for note in item.get('notes', []) if isinstance(note, str) and note.strip()))
    if unavailable:
        print(f'::warning::Gemini review còn {len(unavailable)} phần chưa rà được: {", ".join(item["chunk"] for item in unavailable)}; phần diff tương ứng chưa được kiểm tra tự động.')
    summary = [f"## Gemini review — PR #{meta['number']}", f"HEAD `{meta['head_sha']}` · base `{meta['base_sha']}`"]
    if unavailable:
        summary.append(f"Đã rà **{len(reviews)}/{len(meta['chunks'])} phần** của diff ({len(meta['files'])} tệp / {meta['diff_bytes']:,} byte); đã kiểm tra **{meta['comments_count']} comment/review cũ**. Có **{len(unavailable)} phần CHƯA rà được** — phần diff tương ứng chưa được kiểm tra tự động, không tính là đã soát toàn bộ PR.")
    else:
        summary.append(f"Đã rà toàn bộ diff Git thực tế: **{len(meta['files'])} tệp / {meta['diff_bytes']:,} byte / {len(reviews)} phần**; không cắt bớt. Đã kiểm tra **{meta['comments_count']} comment/review cũ** (bao gồm thread nếu có).")
    summary.append('')
    if findings:
        summary.append('### Finding có căn cứ')
        for finding in findings:
            summary.extend([f"- **{finding['severity']} · `{finding['path']}:{finding['line']}` ({finding['side']})**", f"  - Dòng: `{finding['quote']}`", f"  - Ảnh hưởng: {finding['impact']}", f"  - Sửa: {finding['fix']}"])
    else:
        summary.append('Không có finding có thể thao tác trong phần diff đã kiểm tra.')
    if unavailable:
        summary.extend(['', '### Phần chưa rà được (không tính là đã kiểm tra)', *[f"- Chunk {item['chunk']}: {item['reason']}" for item in unavailable]])
    if notes:
        summary.extend(['', '### Ghi chú từ comments/threads', *[f'- {note}' for note in notes]])
    summary.extend(['', 'Phạm vi ưu tiên: bảo mật, quyền và cách ly tenant, migration/RLS/EXECUTE/search_path, Worker/lease/retry/idempotency, UI và test. Đây là rà soát hỗ trợ, không thay thế CI hoặc phê duyệt con người.'])
    text = '\n'.join(summary)
    if SECRET.search(text):
        raise ValueError('Summary contains a credential; refusing to publish')
    write(root / 'summary.md', text)
    write(root / 'findings.json', json.dumps({'manifest': meta, 'findings': findings, 'notes': notes, 'unavailable_chunks': unavailable}, ensure_ascii=False, indent=2))


def post(args):
    text = Path(args.summary).read_text(encoding='utf-8')
    parts = split_text(text, 55_000)
    for index, part in enumerate(parts, 1):
        if len(parts) > 1:
            part = f'Phần {index}/{len(parts)}\n\n' + part
        if SECRET.search(part):
            raise ValueError('Refusing to publish a credential')
        payload = json.dumps({'body': part}, ensure_ascii=False)
        subprocess.run(['gh', 'api', f'repos/{args.repo}/issues/{args.pr}/comments', '--method', 'POST', '--input', '-'], input=payload, text=True, check=True, stdout=subprocess.DEVNULL)


def diagnostics(text):
    value = text or ''
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError):
        parsed = None
    return {'length': len(value), 'begin_marker': 'BEGIN_GEMINI_REVIEW' in value, 'end_marker': 'END_GEMINI_REVIEW' in value, 'json_object': isinstance(parsed, dict), 'chunk': parsed.get('chunk') if isinstance(parsed, dict) else None, 'reviewed_files': len(parsed['reviewed_files']) if isinstance(parsed, dict) and isinstance(parsed.get('reviewed_files'), list) else None}


def error_diagnostics(text):
    value = text or ''
    patterns = {
        'authentication': r'\b(401|403|unauthenticated|unauthorized|api key|authentication|permission denied)\b',
        'quota': r'\b(429|quota|rate limit|resource exhausted|too many requests)\b',
        'model': r'\b(model not found|unknown model|not supported|model.*not available|404)\b',
        'turn_limit': r'\b(max[_ -]?session[_ -]?turns|max[_ -]?turns|turn limit|maximum.*turns)\b',
        'configuration': r'\b(invalid (setting|config|argument)|unknown (setting|option)|settings validation|config.*invalid)\b',
        'network': r'\b(ECONNRESET|ENOTFOUND|ETIMEDOUT|fetch failed|network|timeout|timed out)\b',
    }
    retry = re.search(r'(?:retry(?:\s+in|\s+after|delay["\s:]+)|reset(?:\s+in|\s+after)|wait(?:\s+for)?)[\s:"=]*(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|s|minutes?|m|hours?|h)\b', value, re.I)
    retry_seconds = None
    if retry:
        amount = float(retry.group(1))
        unit = retry.group(2).lower()
        retry_seconds = int(amount * (0.001 if unit.startswith(('ms', 'millisecond')) else 60 if unit.startswith('m') else 3600 if unit.startswith('h') else 1))
    limits = [name for name, pattern in {'per_day': r'per\s*day|daily|requests per day', 'per_minute': r'per\s*minute|rpm|requests per minute', 'tokens_per_minute': r'tokens per minute|tpm'}.items() if re.search(pattern, value, re.I)]
    models = sorted({item.lower() for item in re.findall(r'\bmodel["\s:=]+(gemini[-a-z0-9._]+)', value, re.I)})
    quota_limits = sorted({int(item) for item in re.findall(r'\blimit["\s:=]+(\d+)\b', value, re.I)})
    pairs = set()
    for match in re.finditer(r'\blimit["\s:=]+(\d+)\b[^\n,;]{0,80}[,;]\s*(?:model|["\\]+model)["\s:=]+(gemini[-a-z0-9._]+)', value, re.I):
        pairs.add((match.group(2).lower(), int(match.group(1))))
    for match in re.finditer(r'\bmodel["\s:=]+(gemini[-a-z0-9._]+)[^\n,;]{0,80}[,;]\s*(?:limit|["\\]+limit)["\s:=]+(\d+)\b', value, re.I):
        pairs.add((match.group(1).lower(), int(match.group(2))))
    return {'length': len(value), 'categories': [name for name, pattern in patterns.items() if re.search(pattern, value, re.I)], 'retry_seconds': retry_seconds, 'limits': limits, 'models': models, 'quota_limits': quota_limits, 'quota_pairs': [{'model': model, 'limit': limit} for model, limit in sorted(pairs)]}


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('plan'); p.add_argument('--repo', required=True); p.add_argument('--pr', required=True); p.add_argument('--output', required=True); p.add_argument('--expected-head'); p.add_argument('--limit', type=int, default=MAX_CHUNK); p.set_defaults(fn=plan)
    p = sub.add_parser('validate'); p.add_argument('--response', required=True); p.add_argument('--output', required=True); p.add_argument('--chunk', required=True); p.add_argument('--result', required=True); p.add_argument('--on-fail-unavailable', dest='on_fail_unavailable', default=None); p.add_argument('--stderr-log', dest='stderr_log', default=None); p.set_defaults(fn=validate)
    p = sub.add_parser('diagnose'); p.add_argument('--stderr', required=True); p.set_defaults(fn=lambda args: print('::notice::Gemini stderr diagnostics: ' + json.dumps(error_diagnostics(Path(args.stderr).read_text(encoding='utf-8') if Path(args.stderr).exists() else ''), separators=(',', ':'))))
    p = sub.add_parser('aggregate'); p.add_argument('--output', required=True); p.set_defaults(fn=aggregate)
    p = sub.add_parser('post'); p.add_argument('--repo', required=True); p.add_argument('--pr', required=True); p.add_argument('--summary', required=True); p.set_defaults(fn=post)
    args = parser.parse_args()
    try:
        args.fn(args)
    except Exception as exc:
        if args.command == 'validate':
            try:
                print('::notice::Gemini response diagnostics: ' + json.dumps(diagnostics(Path(args.response).read_text(encoding='utf-8')), separators=(',', ':')), file=sys.stderr)
            except OSError:
                pass
        print(f'::error::Gemini review failed: {exc}', file=sys.stderr)
        raise SystemExit(1)


if __name__ == '__main__':
    main()
