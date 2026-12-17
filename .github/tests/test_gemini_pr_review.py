import hashlib
import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'gemini_pr_review.py'
SPEC = importlib.util.spec_from_file_location('review', SCRIPT)
review = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(review)


def diff(path='src/example.ts', count=20):
    lines = [f'diff --git a/{path} b/{path}', 'new file mode 100644', 'index 0000000..1234567', '--- /dev/null', f'+++ b/{path}', f'@@ -0,0 +1,{count} @@']
    lines.extend(f'+line {i:03d}: ' + 'x' * 30 for i in range(1, count + 1))
    return '\n'.join(lines) + '\n'


def union(chunks):
    result = set()
    for chunk in chunks:
        for section in review.files_from_diff(chunk['diff']):
            result |= review.changed_lines(''.join(section))
    return result


class GeminiReviewTests(unittest.TestCase):
    def test_chunking_preserves_all_changed_lines_and_numbers(self):
        source = diff(count=80) + diff('src/second.sql', count=3)
        chunks = review.chunk_diff(source, 500)
        self.assertGreater(len(chunks), 2)
        self.assertTrue(all(review.size(chunk['diff']) <= 500 for chunk in chunks))
        expected = set().union(*(review.changed_lines(''.join(section)) for section in review.files_from_diff(source)))
        self.assertEqual(union(chunks), expected)
        self.assertEqual(set(path for chunk in chunks for path in chunk['files']), {'src/example.ts', 'src/second.sql'})

    def test_changed_lines_that_look_like_headers_are_not_lost(self):
        source = 'diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,2 +1,2 @@\n--- old comment\n+++ new comment\n unchanged\n'
        self.assertEqual(review.changed_lines(source), {('a', 'old', 1, '-- old comment'), ('a', 'new', 1, '++ new comment')})

    def test_deleted_file_uses_old_path(self):
        source = 'diff --git a/deleted.sql b/deleted.sql\ndeleted file mode 100644\n--- a/deleted.sql\n+++ /dev/null\n@@ -1 +0,0 @@\n-old\n'
        self.assertEqual(review.file_name(source), 'deleted.sql')
        self.assertEqual(review.changed_lines(source), {('deleted.sql', 'old', 1, 'old')})

    def test_git_path_handles_spaces_and_quoted_unicode(self):
        self.assertEqual(review.git_path('b/space name.sql\t'), 'b/space name.sql')
        self.assertEqual(review.git_path('"b/t\\303\\252n.sql"'), 'b/tên.sql')
        self.assertEqual(review.file_name('diff --git a/a b/a\n--- a/a\n+++ b/space name.sql\t\n'), 'space name.sql')

    def test_context_contains_manifest_diff_and_prior_comments(self):
        meta = {'number': 366, 'head_sha': 'abc', 'base_sha': 'def', 'title': 'Title', 'body': 'Body', 'files': ['a', 'b']}
        chunk = {'id': '001', 'kind': 'diff', 'files': ['a'], 'diff': diff('a', 1)}
        output = review.context(meta, chunk, 'UNRESOLVED comment')
        self.assertIn('HEAD: abc', output)
        self.assertIn('- b', output)
        self.assertIn('UNRESOLVED comment', output)
        self.assertIn('+line 001', output)

    def test_strict_json_and_chatter_are_separated(self):
        valid = {'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a'], 'findings': [], 'notes': []}
        text = 'tool chatter\nBEGIN_GEMINI_REVIEW\n' + json.dumps(valid) + '\nEND_GEMINI_REVIEW\nmore chatter'
        self.assertEqual(review.parse_response(text, '001'), valid)
        self.assertEqual(review.parse_response('prefix ' + json.dumps(valid) + ' suffix', '001'), valid)
        self.assertEqual(review.parse_response('```json\n' + json.dumps(valid) + '\n```', '001'), valid)
        self.assertEqual(review.parse_response(json.dumps({'response': json.dumps(valid)}), '001'), valid)
        self.assertEqual(review.parse_response(json.dumps({'response': 'BEGIN_GEMINI_REVIEW\n' + json.dumps(valid) + '\nEND_GEMINI_REVIEW'}), '001'), valid)
        self.assertEqual(review.parse_response(json.dumps({'response': '```json\n' + json.dumps(valid) + '\n```'}), '001'), valid)

    def test_invalid_response_never_counts_as_review(self):
        for text in ('', 'no findings', '{"chunk":"002","status":"reviewed","reviewed_files":[],"findings":[]}', '{"chunk":"001","status":"reviewed","reviewed_files":[],"findings":"bad"}'):
            with self.assertRaises(ValueError):
                review.parse_response(text, '001')

    def test_diagnostics_never_echo_response_content(self):
        data = review.diagnostics('private text\nBEGIN_GEMINI_REVIEW\n{"chunk":"001","reviewed_files":["a"]}\nEND_GEMINI_REVIEW')
        self.assertEqual(data, {'length': len('private text\nBEGIN_GEMINI_REVIEW\n{"chunk":"001","reviewed_files":["a"]}\nEND_GEMINI_REVIEW'), 'begin_marker': True, 'end_marker': True, 'json_object': False, 'chunk': None, 'reviewed_files': None})
        self.assertNotIn('private text', json.dumps(data))

    def test_error_diagnostics_classify_without_echoing_stderr(self):
        value = 'private raw output: 429 RESOURCE_EXHAUSTED; quota exceeded; API key x-secret'
        data = review.error_diagnostics(value)
        self.assertEqual(data, {'length': len(value), 'categories': ['authentication', 'quota'], 'retry_seconds': None, 'limits': [], 'models': [], 'quota_limits': [], 'quota_pairs': []})
        self.assertNotIn('private', json.dumps(data))
        self.assertEqual(review.error_diagnostics(''), {'length': 0, 'categories': [], 'retry_seconds': None, 'limits': [], 'models': [], 'quota_limits': [], 'quota_pairs': []})
        self.assertEqual(review.error_diagnostics('Please retry in 12.5s; requests per minute quota')['retry_seconds'], 12)
        self.assertEqual(review.error_diagnostics('retryDelay: "25s"; requests per day')['limits'], ['per_day'])
        quota = review.error_diagnostics('Quota exceeded, limit: 0, model: gemini-3.1-pro-preview; private data')
        self.assertEqual(quota['models'], ['gemini-3.1-pro-preview'])
        self.assertEqual(quota['quota_limits'], [0])
        self.assertEqual(quota['quota_pairs'], [{'model': 'gemini-3.1-pro-preview', 'limit': 0}])
        self.assertNotIn('private', json.dumps(quota))
        self.assertEqual(review.error_diagnostics('404 Not Found: private model endpoint')['categories'], ['model'])
        self.assertEqual(review.error_diagnostics('model not found: private details')['categories'], ['model'])

    def test_secret_output_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'credential'):
            review.parse_response('AIza' + 'A' * 35, '001')
        self.assertIn('[REDACTED_CREDENTIAL]', review.redacted('ghp_' + 'A' * 30))

    def test_prior_review_states_are_preserved_even_without_body(self):
        text = review.comment_text([{'kind': 'review', 'id': 1, 'state': 'CHANGES_REQUESTED', 'body': ''}])
        self.assertIn('CHANGES_REQUESTED', text)
        self.assertIn('(no body)', text)

    def test_rest_pagination_works_without_gh_slurp(self):
        first = [{'id': i} for i in range(100)]
        with patch.object(review, 'run', side_effect=[json.dumps(first), json.dumps([{'id': 100}])]) as call:
            self.assertEqual(len(review.github('x/y', 'issues/1/comments')), 101)
            self.assertEqual(call.call_args_list[0].args[0], ['gh', 'api', 'repos/x/y/issues/1/comments?per_page=100&page=1'])
            self.assertEqual(call.call_args_list[1].args[0], ['gh', 'api', 'repos/x/y/issues/1/comments?per_page=100&page=2'])

    def test_nested_threads_paginate_and_keep_resolution(self):
        c1 = {'id': 'G1', 'databaseId': 1, 'body': 'one', 'url': 'https://example.test/1', 'author': {'login': 'a'}}
        c2 = {'id': 'G2', 'databaseId': 2, 'body': 'two', 'url': 'https://example.test/2', 'author': {'login': 'b'}}
        first = {'repository': {'pullRequest': {'reviewThreads': {'pageInfo': {'hasNextPage': False}, 'nodes': [{'id': 'T1', 'isResolved': True, 'path': 'a', 'comments': {'pageInfo': {'hasNextPage': True, 'endCursor': 'C1'}, 'nodes': [c1]}}]}}}}
        nested = {'node': {'comments': {'pageInfo': {'hasNextPage': False}, 'nodes': [c2]}}}
        with patch.object(review, 'graphql', side_effect=[first, nested]) as call:
            result = review.thread_comments('x/y', '366')
            self.assertEqual([item['resolution'] for item in result], ['RESOLVED', 'RESOLVED'])
            self.assertEqual([item['id'] for item in result], [1, 2])
            self.assertEqual(call.call_args_list[1].kwargs, {'thread': 'T1', 'cursor': 'C1'})

    def test_thread_resolution_is_added_to_existing_rest_comment(self):
        rest = [{'kind': 'review-comment', 'id': 42, 'path': 'a', 'body': 'same'}]
        thread = [{'kind': 'thread', 'id': 42, 'node_id': 'G42', 'path': 'a', 'body': 'same', 'resolution': 'UNRESOLVED'}]
        self.assertEqual(review.merge_comments(rest, thread), [{'kind': 'review-comment', 'id': 42, 'path': 'a', 'body': 'same', 'resolution': 'UNRESOLVED'}])

    def test_comments_only_chunk_rejects_findings(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'chunks': [{'id': '001', 'files': [], 'kind': 'comments'}]}))
            (root / 'response.txt').write_text(json.dumps({'chunk': '001', 'status': 'reviewed', 'reviewed_files': [], 'findings': [{'severity': 'High', 'path': 'a', 'line': 1, 'side': 'new', 'quote': 'x', 'impact': 'x', 'fix': 'x'}]}))
            args = type('Args', (), {'response': str(root / 'response.txt'), 'output': str(root), 'chunk': '001', 'result': str(root / 'result.json')})
            with self.assertRaisesRegex(ValueError, 'Comments-only'):
                review.validate(args)

    def test_empty_diff_still_has_a_verifiable_chunk(self):
        self.assertEqual(review.chunk_diff(''), [])

    def test_validate_rejects_missing_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'chunks': [{'id': '001', 'files': ['a'], 'kind': 'diff'}]}))
            (root / 'response.txt').write_text(json.dumps({'chunk': '001', 'status': 'reviewed', 'reviewed_files': [], 'findings': []}))
            args = type('Args', (), {'response': str(root / 'response.txt'), 'output': str(root), 'chunk': '001', 'result': str(root / 'result.json')})
            with self.assertRaisesRegex(ValueError, 'Reviewed files'):
                review.validate(args)

    # ---------------------------------------------------------------- Hành vi "unavailable":
    # CLI/model không hoàn tất hoặc reviewed_files sai phải ghi kết quả trung thực thay vì làm đỏ CI.
    def test_validate_fallback_writes_unavailable_result_instead_of_raising(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'chunks': [{'id': '001', 'files': ['a'], 'kind': 'diff'}]}))
            (root / 'response.txt').write_text('')  # Gemini trả về không có gì
            args = type('Args', (), {'response': str(root / 'response.txt'), 'output': str(root), 'chunk': '001',
                                     'result': str(root / 'result-001.json'), 'on_fail_unavailable': str(root / 'result-001.json'), 'stderr_log': None})
            review.validate(args)  # không được raise
            data = json.loads((root / 'result-001.json').read_text(encoding='utf-8'))
            self.assertEqual(data['chunk'], '001')
            self.assertEqual(data['status'], 'unavailable')
            self.assertEqual(data['reviewed_files'], [])
            self.assertEqual(data['findings'], [])
            self.assertIn('Gemini returned no review', data['reason'])

    def test_unavailable_reason_redacts_credentials_and_classifies_stderr(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'primary-stderr.log').write_text('private raw: API key invalid; 429 quota exceeded')
            review.write_unavailable_result(root / 'result-001.json', '001', RuntimeError('AIza' + 'A' * 35), str(root / 'primary-stderr.log'))
            data = json.loads((root / 'result-001.json').read_text(encoding='utf-8'))
            self.assertNotIn('AIzaAAAA', data['reason'])
            self.assertIn('[REDACTED_CREDENTIAL]', data['reason'])
            self.assertIn('authentication', data['reason'])
            self.assertIn('quota', data['reason'])
            self.assertNotIn('private raw', data['reason'])

    def test_model_cannot_self_declare_unavailable(self):
        with self.assertRaises(ValueError):
            review.parse_response(json.dumps({'chunk': '001', 'status': 'unavailable', 'reviewed_files': [], 'findings': [], 'reason': 'skip please'}), '001')

    # ------------------------------------------------- Bền vững parser (model hay đổi định dạng):
    def test_parser_accepts_numeric_chunk_id_and_status_variants(self):
        base = {'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a'], 'findings': [], 'notes': []}
        for chunk_value in ('001', '1', 1, 1.0):
            payload = {**base, 'chunk': chunk_value}
            self.assertEqual(review.parse_response(json.dumps(payload), '001')['reviewed_files'], ['a'])
        for status in ('reviewed', 'ok', 'done', 'completed', 'success'):
            payload = {**base, 'status': status}
            self.assertEqual(review.parse_response(json.dumps(payload), '001')['status'], 'reviewed')

    def test_parser_rejects_review_of_a_different_chunk(self):
        payload = {'chunk': '002', 'status': 'reviewed', 'reviewed_files': ['a'], 'findings': [], 'notes': []}
        with self.assertRaises(ValueError):
            review.parse_response(json.dumps(payload), '001')

    def test_parser_normalizes_severity_and_line(self):
        payload = {'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a'],
                   'findings': [{'severity': 'cao', 'path': './a', 'line': '12', 'side': 'new', 'quote': 'q', 'impact': 'i', 'fix': 'f'}],
                   'notes': []}
        finding = review.parse_response(json.dumps(payload), '001')['findings'][0]
        self.assertEqual(finding['severity'], 'High')
        self.assertEqual(finding['line'], 12)
        self.assertEqual(finding['path'], 'a')

    def test_validate_accepts_reply_that_omits_chunk_when_files_match_exactly(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'chunks': [{'id': '001', 'files': ['a.ts'], 'kind': 'diff'}]}))
            payload = {'status': 'reviewed', 'reviewed_files': ['a.ts'], 'findings': [], 'notes': []}
            (root / 'response.txt').write_text(json.dumps(payload))
            args = type('Args', (), {'response': str(root / 'response.txt'), 'output': str(root), 'chunk': '001',
                                     'result': str(root / 'result-001.json'), 'on_fail_unavailable': None, 'stderr_log': None})
            review.validate(args)
            self.assertEqual(json.loads((root / 'result-001.json').read_text())['reviewed_files'], ['a.ts'])

    def test_validate_rejects_reply_without_chunk_when_files_do_not_match(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'chunks': [{'id': '001', 'files': ['a.ts'], 'kind': 'diff'}]}))
            payload = {'status': 'reviewed', 'reviewed_files': ['b.ts'], 'findings': [], 'notes': []}
            (root / 'response.txt').write_text(json.dumps(payload))
            args = type('Args', (), {'response': str(root / 'response.txt'), 'output': str(root), 'chunk': '001',
                                     'result': str(root / 'result-001.json'), 'on_fail_unavailable': str(root / 'result-001.json'), 'stderr_log': None})
            review.validate(args)
            data = json.loads((root / 'result-001.json').read_text())
            self.assertEqual(data['status'], 'unavailable')
            self.assertEqual(data['reviewed_files'], [])

    def test_quota_or_auth_failure_is_marked_blocked_not_reviewed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'stderr.log').write_text('429 RESOURCE_EXHAUSTED: quota exceeded for this api key')
            review.write_unavailable_result(root / 'result-001.json', '001', RuntimeError('model call failed'), str(root / 'stderr.log'))
            data = json.loads((root / 'result-001.json').read_text())
            self.assertEqual(data['status'], 'blocked')
            self.assertEqual(data['reviewed_files'], [])
            self.assertIn('quota', data['categories'])

    def test_review_status_lists_files_actually_reviewed_per_chunk(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'head_sha': 'abc', 'files': ['a.ts', 'b.ts'],
                                                          'chunks': [{'id': '001', 'kind': 'diff', 'files': ['a.ts']}, {'id': '002', 'kind': 'diff', 'files': ['b.ts']}]}))
            (root / 'result-001.json').write_text(json.dumps({'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a.ts'], 'findings': [], 'notes': []}))
            (root / 'result-002.json').write_text(json.dumps({'chunk': '002', 'status': 'blocked', 'reviewed_files': [], 'findings': [], 'notes': [], 'reason': 'quota'}))
            report = review.review_status(type('Args', (), {'output': str(root), 'output_json': None, 'chunk': None}))
            self.assertEqual(report['reviewed_files'], ['a.ts'])
            self.assertEqual(report['files_not_reviewed'], ['b.ts'])
            self.assertEqual([row['status'] for row in report['chunks']], ['reviewed', 'blocked'])

    def test_review_status_chunk_scope_reports_only_that_chunk(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'head_sha': 'abc', 'files': ['a.ts', 'b.ts'],
                                                          'chunks': [{'id': '001', 'kind': 'diff', 'files': ['a.ts']}, {'id': '002', 'kind': 'diff', 'files': ['b.ts']}]}))
            (root / 'result-001.json').write_text(json.dumps({'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a.ts'], 'findings': [], 'notes': []}))
            report = review.review_status(type('Args', (), {'output': str(root), 'output_json': None, 'chunk': '001'}))
            self.assertEqual(report['scope'], 'chunk')
            self.assertEqual(len(report['chunks']), 1)
            self.assertEqual(report['reviewed_files'], ['a.ts'])
            self.assertEqual(report['files_not_reviewed'], [])

    def test_aggregate_accepts_unavailable_chunks_and_reports_them(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            d1, d2 = diff('a', 5), diff('b', 5)
            full = d1 + d2
            chunks = review.chunk_diff(full, 400)
            self.assertEqual(len(chunks), 2)
            for index, chunk in enumerate(chunks, 1):
                chunk['id'] = f'{index:03d}'
                chunk['kind'] = 'diff'
            meta = {'number': 387, 'head_sha': 'abc', 'base_sha': 'def', 'files': ['a', 'b'],
                    'diff_bytes': review.size(full), 'diff_sha256': hashlib.sha256(full.encode()).hexdigest(),
                    'comments_count': 0, 'limit': 400,
                    'chunks': [{'id': c['id'], 'kind': 'diff', 'files': c['files']} for c in chunks]}
            (root / 'manifest.json').write_text(json.dumps(meta))
            (root / f"result-{chunks[0]['id']}.json").write_text(json.dumps({'chunk': chunks[0]['id'], 'status': 'reviewed', 'reviewed_files': chunks[0]['files'], 'findings': [], 'notes': []}))
            (root / f"result-{chunks[1]['id']}.json").write_text(json.dumps({'chunk': chunks[1]['id'], 'status': 'unavailable', 'reviewed_files': [], 'findings': [], 'notes': [], 'reason': 'Gemini returned no review'}))
            with patch.object(review, 'run', return_value=full):
                review.aggregate(type('Args', (), {'output': str(root)}))
            summary = (root / 'summary.md').read_text(encoding='utf-8')
            self.assertIn('CHƯA rà được', summary)
            self.assertIn('Gemini returned no review', summary)
            self.assertIn('Không có finding có thể thao tác trong phần diff đã kiểm tra', summary)
            report = json.loads((root / 'findings.json').read_text(encoding='utf-8'))
            self.assertEqual([item['chunk'] for item in report['unavailable_chunks']], [chunks[1]['id']])

    def test_aggregate_still_fails_on_missing_result_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'chunks': [{'id': '001', 'kind': 'diff', 'files': ['a']}], 'files': ['a']}))
            with self.assertRaisesRegex(ValueError, 'Missing review for chunk 001'):
                review.aggregate(type('Args', (), {'output': str(root)}))

    def test_aggregate_requires_full_coverage_without_unavailable(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps({'chunks': [{'id': '001', 'kind': 'diff', 'files': ['a', 'b']}], 'files': ['a', 'b']}))
            (root / 'result-001.json').write_text(json.dumps({'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a'], 'findings': [], 'notes': []}))
            with self.assertRaisesRegex(ValueError, 'Incomplete coverage'):
                review.aggregate(type('Args', (), {'output': str(root)}))




class _FakeResponse:
    def __init__(self, body):
        self._body = body.encode('utf-8')

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def read(self):
        return self._body


class GeminiReviewStudioHardeningTests(unittest.TestCase):
    """Các bổ sung hardened của harness: sửa JSON nhẹ, REST structured output, neo/drop finding."""

    def test_parse_repairs_minor_json_defects(self):
        valid = {'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a'], 'findings': [], 'notes': []}
        fenced = 'BEGIN_GEMINI_REVIEW\n```json\n' + json.dumps(valid) + '\n```\nEND_GEMINI_REVIEW'
        self.assertEqual(review.parse_response(fenced, '001')['reviewed_files'], ['a'])
        trailing = 'BEGIN_GEMINI_REVIEW\n{"chunk":"001","status":"reviewed","reviewed_files":["a"],"findings":[],"notes":[],}\nEND_GEMINI_REVIEW'
        self.assertEqual(review.parse_response(trailing, '001')['reviewed_files'], ['a'])

    def test_marker_error_is_structural_without_content(self):
        text = 'BEGIN_GEMINI_REVIEW\nmô tả không phải JSON\nEND_GEMINI_REVIEW'
        with self.assertRaisesRegex(ValueError, 'markers'):
            review.parse_response(text, '001')

    def test_default_chunk_limit_keeps_every_chunk_small_enough_for_flash_models(self):
        # Chunk quá lớn khiến model Flash-Lite bỏ hợp đồng JSON và trả văn xuôi (sự cố chunk 002).
        self.assertLessEqual(review.MAX_CHUNK, 40_000)
        source = ''.join(self.diff(f'src/file{i}.ts', count=300) for i in range(4))
        chunks = review.chunk_diff(source)
        self.assertGreater(len(chunks), 1)
        self.assertTrue(all(review.size(chunk['diff']) <= review.MAX_CHUNK for chunk in chunks))
        expected = set().union(*(review.changed_lines(''.join(section)) for section in review.files_from_diff(source)))
        result = set()
        for chunk in chunks:
            for section in review.files_from_diff(chunk['diff']):
                result |= review.changed_lines(''.join(section))
        self.assertEqual(result, expected)

    def diff(self, path='src/example.ts', count=20):
        lines = [f'diff --git a/{path} b/{path}', 'new file mode 100644', 'index 0000000..1234567', '--- /dev/null', f'+++ b/{path}', f'@@ -0,0 +1,{count} @@']
        lines.extend(f'+line {i:03d}: ' + 'x' * 30 for i in range(1, count + 1))
        return '\n'.join(lines) + '\n'

    def test_rest_review_writes_structured_response_and_requires_api_key(self):
        valid = {'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a'], 'findings': [], 'notes': []}
        payload = {'candidates': [{'content': {'parts': [{'text': json.dumps(valid)}]}, 'finishReason': 'STOP'}]}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'chunk-001.md').write_text('# chunk fixture\n', encoding='utf-8')
            args = type('Args', (), {'output': str(root), 'chunk': '001', 'model': 'gemini-3.1-flash-lite'})
            with patch.dict(os.environ, {'GEMINI_API_KEY': 'AIza' + 'A' * 30}):
                with patch.object(review.urllib.request, 'urlopen', return_value=_FakeResponse(json.dumps(payload))):
                    review.rest_review(args)
            self.assertEqual(json.loads((root / 'response.txt').read_text(encoding='utf-8')), valid)
            review.parse_response((root / 'response.txt').read_text(encoding='utf-8'), '001')
            with patch.dict(os.environ, {}, clear=True):
                with self.assertRaisesRegex(ValueError, 'GEMINI_API_KEY'):
                    review.rest_review(args)

    def test_rest_review_reports_blocked_without_echoing_content(self):
        payload = {'promptFeedback': {'blockReason': 'SAFETY'}}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'chunk-001.md').write_text('# chunk fixture\n', encoding='utf-8')
            args = type('Args', (), {'output': str(root), 'chunk': '001', 'model': 'gemini-3.1-flash-lite'})
            with patch.dict(os.environ, {'GEMINI_API_KEY': 'AIza' + 'A' * 30}):
                with patch.object(review.urllib.request, 'urlopen', return_value=_FakeResponse(json.dumps(payload))):
                    with self.assertRaisesRegex(ValueError, 'safety filter'):
                        review.rest_review(args)

    def test_aggregate_reanchors_off_by_line_findings_and_drops_unverifiable_ones(self):
        source = self.diff('a', 2)
        meta = {'number': 1, 'head_sha': 'h', 'base_sha': 'b', 'files': ['a'],
                'diff_bytes': review.size(source), 'diff_sha256': hashlib.sha256(source.encode()).hexdigest(),
                'comments_count': 0, 'limit': 5000,
                'chunks': [{'id': '001', 'kind': 'diff', 'files': ['a']}]}
        exact_quote = 'line 001: ' + 'x' * 30
        wrong_line_finding = {'severity': 'High', 'path': 'a', 'line': 2, 'side': 'new', 'quote': exact_quote, 'impact': 'i', 'fix': 'f'}
        fabricated_finding = {'severity': 'Low', 'path': 'a', 'line': 1, 'side': 'new', 'quote': 'dòng này không tồn tại trong diff', 'impact': 'i', 'fix': 'f'}
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'manifest.json').write_text(json.dumps(meta))
            (root / 'result-001.json').write_text(json.dumps({'chunk': '001', 'status': 'reviewed', 'reviewed_files': ['a'], 'findings': [wrong_line_finding, fabricated_finding], 'notes': []}))
            args = type('Args', (), {'output': str(root)})
            with patch.object(review, 'run', return_value=source):
                review.aggregate(args)
            result = json.loads((root / 'findings.json').read_text(encoding='utf-8'))
            self.assertEqual(len(result['findings']), 1)
            self.assertEqual(result['findings'][0]['line'], 1)
            self.assertTrue(any('không trích được dòng chính xác' in note for note in result['notes']))


if __name__ == '__main__':
    unittest.main()
