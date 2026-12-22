import importlib.util
import json
import os
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'ai_agent_supervisor_watchdog.py'
SPEC = importlib.util.spec_from_file_location('watchdog', SCRIPT)
watchdog = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(watchdog)


def pr(number=366, **kw):
    return {'number': number, 'state': 'open', 'merged': False, 'draft': False, 'updated_at': '2026-12-15T00:00:00Z', 'user': {'login': 'example'}, 'head': {'ref': f'branch-{number}', 'sha': f'sha-{number}'}, **kw}


def check(name, conclusion=None, status='completed', identifier=1):
    return {'name': name, 'conclusion': conclusion, 'status': status, 'id': identifier, 'started_at': '2026-12-15T00:00:00Z'}


def context(name, state, identifier=1):
    return {'context': name, 'state': state, 'id': identifier, 'updated_at': '2026-12-15T00:00:00Z'}


class WatchdogTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 12, 15, 1, tzinfo=timezone.utc)

    def row(self, number=366, checks=(), statuses=(), **kw):
        return watchdog.assess_pr(pr(number, **kw), {'check_runs': list(checks)}, {'state': 'pending', 'statuses': list(statuses), 'total_count': len(statuses)}, self.now)

    def test_pr_failure_does_not_poison_target(self):
        green = self.row(checks=[check('CI', 'success')])
        failed = self.row(360, checks=[check('CI', 'failure')])
        report = watchdog.build_report([green, failed], 366, self.now)
        self.assertEqual(report['exit_code'], 0)
        self.assertEqual(report['failed_prs'], [360])
        self.assertEqual(report['other_failed_prs'], [360])
        self.assertEqual(report['target_pr']['readiness'], 'READY_FOR_REVIEW')
        self.assertEqual(watchdog.build_report([green, failed], None, self.now)['exit_code'], 1)

    def test_target_failure_is_not_hidden(self):
        failed = self.row(checks=[check('CI', 'failure')])
        self.assertEqual(watchdog.build_report([failed], 366, self.now)['exit_code'], 1)
        self.assertEqual(failed['readiness'], 'BLOCKED')

    def test_latest_attempt_by_id_even_when_queued(self):
        data = [check('CI', 'failure', identifier=1), check('CI', None, 'queued', identifier=2)]
        self.assertEqual(watchdog.evaluate_health(data, [], 'pending'), 'IN_PROGRESS')
        data.append(check('CI', 'success', identifier=3))
        self.assertEqual(watchdog.evaluate_health(data, [], 'pending'), 'CHECKS_GREEN')

    def test_independent_checks_and_statuses(self):
        self.assertEqual(watchdog.evaluate_health([check('CI', 'success')], [context('deploy', 'error')], 'pending'), 'FAILED')
        self.assertEqual(watchdog.evaluate_health([check('CI', 'success')], [context('external', 'pending')], 'pending'), 'IN_PROGRESS')

    def test_self_checks_never_count(self):
        self.assertEqual(self.row(checks=[check('Inspect open agent work', 'failure'), check('TMS AI Agent Supervisor Watchdog', None, 'queued'), check('CI', 'success')])['health'], 'CHECKS_GREEN')
        self.assertEqual(self.row(statuses=[context('TMS AI Agent Supervisor Watchdog', 'error')])['health'], 'CHECKS_UNKNOWN')

    def test_real_states_are_distinct(self):
        self.assertEqual(self.row()['readiness'], 'IN_PROGRESS')
        self.assertEqual(self.row(checks=[check('CI', None, 'in_progress')])['readiness'], 'IN_PROGRESS')
        self.assertEqual(self.row(checks=[check('CI', 'success')], draft=True)['readiness'], 'DRAFT')
        self.assertEqual(self.row(checks=[check('CI', 'success')])['readiness'], 'READY_FOR_REVIEW')
        self.assertEqual(self.row(checks=[check('CI', 'cancelled')])['readiness'], 'BLOCKED')
        self.assertEqual(self.row(mergeable=False)['readiness'], 'BLOCKED')
        self.assertEqual(self.row(state='closed')['readiness'], 'CLOSED')
        self.assertEqual(self.row(state='closed', merged=True)['readiness'], 'MERGED')
        self.assertEqual(self.row(state='closed', merged=True)['state'], 'MERGED')

    def test_merge_blockers_fail_only_the_target_or_global_scope(self):
        green = self.row(checks=[check('CI', 'success')])
        for kw in ({'mergeable': False}, {'mergeable_state': 'behind'}, {'labels': [{'name': 'blocked'}]}):
            blocked = self.row(360, checks=[check('CI', 'success')], **kw)
            self.assertEqual(blocked['readiness'], 'BLOCKED')
            self.assertEqual(watchdog.build_report([green, blocked], 366, self.now)['exit_code'], 0)
            self.assertEqual(watchdog.build_report([green, blocked], 360, self.now)['exit_code'], 1)
            self.assertEqual(watchdog.build_report([green, blocked], None, self.now)['blocked_prs'], [360])
        self.assertEqual(self.row(mergeable=True, mergeable_state='blocked')['readiness'], 'IN_PROGRESS')

    def test_closed_prs_do_not_fail_global(self):
        closed = self.row(state='closed', checks=[check('CI', 'failure')])
        self.assertEqual(watchdog.build_report([closed], None, self.now)['exit_code'], 0)
        self.assertEqual(watchdog.build_report([closed], 366, self.now)['exit_code'], 0)

    def test_skipped_only_is_not_green(self):
        self.assertEqual(self.row(checks=[check('production', 'skipped')])['health'], 'CHECKS_UNKNOWN')
        self.assertEqual(self.row(checks=[check('production', 'skipped'), check('CI', 'success')])['health'], 'CHECKS_GREEN')

    def test_unknown_or_empty_checks_are_not_a_false_green(self):
        for result in ([], [check('new', 'mystery')]):
            self.assertEqual(watchdog.evaluate_health(result, [], 'success'), 'CHECKS_UNKNOWN')
        self.assertEqual(watchdog.evaluate_health([], [], 'success', 1), 'CHECKS_GREEN')

    def test_target_missing_raises(self):
        with self.assertRaisesRegex(RuntimeError, 'Target PR #999'):
            watchdog.build_report([self.row()], 999, self.now)

    def test_pagination_uses_link_independent_pages(self):
        data = [{'id': i} for i in range(100)]
        def api(path):
            return {'check_runs': data if path.endswith('page=1') else [{'id': 100}]}
        with patch.object(watchdog, 'api', side_effect=api):
            self.assertEqual(len(watchdog._pages('/commits/sha/check-runs', 'check_runs')), 101)

    def test_status_paginates_beyond_100_contexts(self):
        first = {'state': 'failure', 'statuses': [context(str(i), 'success', i) for i in range(100)], 'total_count': 101}
        second = {'state': 'failure', 'statuses': [context('last', 'error', 101)], 'total_count': 101}
        with patch.object(watchdog, 'REPO', 'x'), patch.object(watchdog, 'api', side_effect=[first, second]):
            result = watchdog.commit_status('sha')
            self.assertEqual(len(result['statuses']), 101)
            self.assertEqual(result['statuses'][-1]['context'], 'last')

    def test_unrelated_api_failure_does_not_poison_target(self):
        def api(path):
            if path.startswith('/repos/x/pulls?'):
                return [pr(366), pr(360)]
            if '/sha-360/' in path:
                raise RuntimeError('other PR unavailable')
            if path.endswith('/status?per_page=100'):
                return {'state': 'success', 'statuses': []}
            return {'check_runs': [check('CI', 'success')]}
        with patch.dict(os.environ, {'TARGET_PR_NUMBER': '366'}), patch.object(watchdog, 'REPO', 'x'), patch.object(watchdog, 'api', side_effect=api), patch('builtins.print') as output:
            self.assertEqual(watchdog.main(), 0)
            report = json.loads(output.call_args.args[0])
            self.assertEqual(report['target_pr']['health'], 'CHECKS_GREEN')
            self.assertEqual(report['pull_requests'][1]['health'], 'CHECKS_UNKNOWN')

    def test_main_targets_a_closed_pr_when_not_open(self):
        closed = pr(state='closed', merged=True)
        def api(path):
            if path.startswith('/repos/x/pulls?'):
                return []
            if path == '/repos/x/pulls/366':
                return closed
            if path.endswith('/status?per_page=100'):
                return {'state': 'success', 'statuses': []}
            return {'check_runs': []}
        with patch.dict(os.environ, {'TARGET_PR_NUMBER': '366'}), patch.object(watchdog, 'REPO', 'x'), patch.object(watchdog, 'api', side_effect=api), patch('builtins.print') as output:
            self.assertEqual(watchdog.main(), 0)
            report = json.loads(output.call_args.args[0])
            self.assertEqual(report['target_pr']['state'], 'MERGED')

    def test_completed_ci_workflow_failure_is_counted_immediately(self):
        pull = pr(469, head={"ref": "opencode/task-469", "sha": "head-469"})
        checks = {"check_runs": [check("CI", None, "in_progress", identifier=1)]}
        run = {
            "id": 9001, "name": "CI", "event": "pull_request",
            "conclusion": "failure", "head_sha": "head-469",
            "created_at": "2026-12-22T09:00:00Z",
        }
        assessed = watchdog.assess_pr(
            pull,
            watchdog.apply_ci_workflow_run(checks, pull, run),
            {"state": "pending", "statuses": [], "total_count": 0},
            self.now,
        )
        self.assertEqual(assessed["health"], "FAILED")
        self.assertEqual(assessed["checks"]["CI workflow conclusion"], "failure")

    def test_stale_ci_workflow_run_does_not_poison_new_pr_head(self):
        pull = pr(469, head={"ref": "opencode/task-469", "sha": "new-head"})
        checks = {"check_runs": [check("CI", "success")]}
        run = {
            "id": 9002, "name": "CI", "event": "pull_request",
            "conclusion": "failure", "head_sha": "old-head",
        }
        assessed = watchdog.assess_pr(
            pull,
            watchdog.apply_ci_workflow_run(checks, pull, run),
            {"state": "success", "statuses": [], "total_count": 0},
            self.now,
        )
        self.assertEqual(assessed["health"], "CHECKS_GREEN")
        self.assertNotIn("CI workflow conclusion", assessed["checks"])


if __name__ == '__main__':
    unittest.main()
