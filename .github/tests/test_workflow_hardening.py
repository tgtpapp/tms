"""Hardening contract guards (SA05 §42) for the self-heal worker and CI scope job.

Invariants:
1. The worker must never persist the GitHub token into .git/config via a
   credential-bearing remote URL: the OpenCode agent (follow-CI rounds) can
   read workspace files, so push auth stays transient (http.extraheader),
   at parity with the other agent workflows.
2. The worker's run_id workflow input must be regex-validated before any
   shell use and reach the repair-branch name via env, never via raw
   ${{ inputs.run_id }} interpolation into a run script.
3. ci.yml must classify tag/release runs against HEAD^ instead of always
   failing closed on an empty baseline (the workflow declares tag/release
   triggers; the scope job must be able to classify them).
"""

import pathlib
import re
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
WF = REPO_ROOT / ".github" / "workflows"


class WorkerHardeningTest(unittest.TestCase):
    def setUp(self) -> None:
        self.text = (WF / "tms-self-heal-worker.yml").read_text(encoding="utf-8")

    def test_no_credential_bearing_remote_url(self) -> None:
        self.assertNotIn("x-access-token:$GH_TOKEN@", self.text)
        self.assertNotIn("set-url origin \"https://x-access-token:", self.text)

    def test_push_auth_is_transient_header_at_both_sites(self) -> None:
        pushes = re.findall(
            r'git -c http\.extraheader="AUTHORIZATION: basic \$auth" push origin "HEAD:refs/heads/\$REPAIR_BRANCH"',
            self.text,
        )
        self.assertEqual(len(pushes), 2)

    def test_run_id_validated_and_passed_via_env(self) -> None:
        self.assertIn("RUN_ID: ${{ inputs.run_id }}", self.text)
        self.assertIn(
            '[[ "$RUN_ID" =~ ^[A-Za-z0-9._-]{1,64}$ ]]', self.text
        )
        self.assertIn('repair_branch="ai/self-heal-$RUN_ID-${SOURCE_SHA:0:8}"', self.text)
        self.assertNotIn("ai/self-heal-${{ inputs.run_id }}", self.text)


class CiBaselineTest(unittest.TestCase):
    def test_missing_edge_function_entrypoint_is_skipped_without_failing_loop(self) -> None:
        text = (WF / "ci.yml").read_text(encoding="utf-8")
        self.assertIn('if [ -f "supabase/functions/$dir/index.ts" ]; then', text)
        self.assertIn('deno check "supabase/functions/$dir/index.ts"', text)
        self.assertNotIn('[ -f "supabase/functions/$dir/index.ts" ] && deno check', text)

    def test_tag_and_release_runs_get_parent_baseline(self) -> None:
        text = (WF / "ci.yml").read_text(encoding="utf-8")
        self.assertIn(
            'elif [ "${{ github.event_name }}" = "release" ] || [[ "${{ github.ref }}" == refs/tags/* ]]; then',
            text,
        )
        # The parent-baseline assignment must follow the tag/release branch.
        head = text.split("refs/tags/*", 1)[1][:400]
        self.assertIn("git rev-parse HEAD^", head)


if __name__ == "__main__":
    unittest.main()
