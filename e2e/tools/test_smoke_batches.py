"""The smoke batches stay small, runnable and honest about what they leave out."""
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

import pytest

from affected_flows import CLOUD_EXCLUDED, load_suites
from selected_suites import left_out, selected_suites

E2E = Path(__file__).resolve().parents[1]
WORKFLOW = E2E.parent / '.github/workflows/e2e-browserstack.yml'
BATCHES = {'smoke-core', 'smoke-money', 'smoke-secrets'}
CASES = [case for suite in load_suites().values() for case in suite['cases']]


def test_every_smoke_tag_belongs_to_a_batch():
    assert {tag for case in CASES for tag in case if tag.startswith('smoke-')} == BATCHES


@pytest.mark.parametrize('batch', sorted(BATCHES))
def test_a_batch_stays_a_smoke_run(batch):
    cases = [case for case in CASES if batch in case]
    unattended = [case for case in cases if not case & CLOUD_EXCLUDED]
    assert len(unattended) >= 10, 'too few cases run without a wallet for a pass to mean anything'
    assert len(cases) <= 30, 'a batch this size is a suite; drop a case for each one added'
    for case in cases:
        # run.sh excludes the first and browserstack.sh both, so the tag would promise a check that never happens.
        assert not case & {'slow', 'wip'}, case


def test_the_money_batch_holds_the_cases_that_move_funds():
    money = {tag for case in CASES if 'smoke-money' in case for tag in case}
    assert {'id:send.execute.testnet', 'id:swap.exec.algo-to-usdc', 'id:assets.opt-in.execute'} <= money


def test_a_batch_names_the_scenarios_its_run_leaves_out(tmp_path):
    suite = tmp_path / 'a.robot'
    suite.write_text('*** Test Cases ***\nRuns\n    [Tags]    id:a.runs    smoke-money\n    No Operation\n'
                     'Funded\n    [Tags]    id:a.funded    smoke-money    needs-funded\n    No Operation\n'
                     'Other\n    [Tags]    id:a.other    needs-funded\n    No Operation\n')
    arguments = ['--exclude', 'needs-funded', '--include', 'smoke-money', str(suite)]
    assert left_out(arguments) == {'a.funded': ['needs-funded']}
    assert left_out(['--exclude', 'needs-*', '--include', 'smoke-money', str(suite)]) == {'a.funded': ['needs-*']}
    # An affected run asks for whole suites by their own tags, so the list is not only for smoke cases.
    assert left_out(['--exclude', 'needs-funded', '--include', 'needs-*', str(suite)]) == {
        'a.funded': ['needs-funded'], 'a.other': ['needs-funded']}
    assert left_out(['--exclude', 'needs-funded', str(suite)]) == {}
    assert selected_suites(arguments) == [str(suite)]
    result = subprocess.run([sys.executable, str(E2E / 'tools/selected_suites.py'),
                             '--manifest', str(tmp_path / 'selection.json'), *arguments], capture_output=True, text=True)
    assert result.returncode == 0 and result.stdout.strip() == str(suite)
    assert 'a.funded' in (tmp_path / 'left-out.md').read_text() and 'a.funded' in result.stderr


def test_the_local_runner_lists_what_was_excluded_and_what_skipped(tmp_path):
    """Robot runs for real here, on a copy of the harness whose only suite needs no device."""
    e2e = tmp_path / 'e2e'
    (e2e / 'tools').mkdir(parents=True)
    (e2e / 'resources').mkdir()
    (e2e / 'tests').mkdir()
    for name in ('run.sh', 'selected_suites.py'):
        shutil.copy(E2E / 'tools' / name, e2e / 'tools' / name)
    (e2e / 'tests/a.robot').write_text(
        '*** Test Cases ***\nRuns\n    [Tags]    id:a.runs    smoke-money\n    No Operation\n'
        'Skips\n    [Tags]    id:a.skips    smoke-money\n    Skip    No wallet is set.\n'
        'Funded\n    [Tags]    id:a.funded    smoke-money    needs-funded\n    No Operation\n')
    (tmp_path / 'venv/bin').mkdir(parents=True)
    (tmp_path / 'venv/bin/python').symlink_to(sys.executable)
    (tmp_path / 'adb').write_text('#!/bin/sh\n')
    (tmp_path / 'adb').chmod(0o755)
    env = {k: v for k, v in os.environ.items() if k != 'E2E_FUNDED'}
    env.update(PATH=f'{tmp_path}:{env["PATH"]}', ANDROID_UDID='test-device', ANDROID_SYSTEM_PORT='8300',
               E2E_VENV=str(tmp_path / 'venv'), E2E_RESULTS_DIR=str(tmp_path / 'results'),
               PYTHONPATH=os.pathsep.join(p for p in sys.path if p))

    result = subprocess.run(['bash', str(e2e / 'tools/run.sh'), 'android', '--include', 'smoke-money'],
                            env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
    listed = (tmp_path / 'results/left-out.md').read_text()
    assert listed.count('`a.funded`: tagged needs-funded') == 1
    assert listed.count('`a.skips`: No wallet is set.') == 1
    assert 'a.runs' not in listed and listed in result.stdout


@pytest.mark.parametrize('runner', [['run.sh', 'android'], ['browserstack.sh', 'android', 'bs://abc']])
def test_a_runner_refuses_an_empty_tag_filter(runner):
    """Robot reads `--include ''` as no filter, so "nothing is affected" would run the whole suite."""
    result = subprocess.run(['bash', str(E2E / 'tools' / runner[0]), *runner[1:], '--include', ''],
                            capture_output=True, text=True)
    joined = subprocess.run(['bash', str(E2E / 'tools' / runner[0]), *runner[1:], '--include='], capture_output=True, text=True)
    assert joined.returncode == 2 and joined.stderr == result.stderr
    assert result.returncode == 2 and 'no flow is affected' in result.stderr


def test_the_workflow_hands_the_validated_tags_to_the_run():
    workflow = WORKFLOW.read_text()
    assert 'include: ${{ steps.validate.outputs.include }}' in workflow
    assert 'INCLUDE: ${{ needs.configuration.outputs.include }}' in workflow
    assert 'left-out.md' in workflow
    # Without the history `affected` cannot find where the branch left main.
    assert 'fetch-depth: 0' in workflow.split('id: validate')[0]


def _configure(tmp_path, affected='', **env):
    """Runs the workflow's own validation step with a stand-in for the affected-flows script."""
    step = re.search(r'id: validate\n.*?run: \|\n(.*?)\n\n    e2e:', WORKFLOW.read_text(), re.S)[1]
    (tmp_path / 'python3').write_text(f'#!/bin/sh\necho "{affected}"\n')
    (tmp_path / 'python3').chmod(0o755)
    output = tmp_path / 'output'
    output.write_text('')
    result = subprocess.run(['bash', '-c', step], capture_output=True, text=True, env={
        'PATH': f'{tmp_path}:{os.environ["PATH"]}', 'GITHUB_OUTPUT': str(output), 'EVENT': 'workflow_dispatch',
        'GITHUB_STEP_SUMMARY': str(tmp_path / 'summary'), 'ANDROID_APP': 'bs://abc', 'IOS_APP': '', 'INCLUDE': '', **env})
    return result.returncode, dict(line.split('=', 1) for line in output.read_text().splitlines())


@pytest.mark.parametrize('profile, include', [
    ('full', ''), ('critical', 'p0'), ('core', 'smoke-core'), ('money', 'smoke-money'), ('secrets', 'smoke-secrets'),
    ('affected', 'contactsORsmoke-*ANDaccounts'),
])
def test_the_workflow_maps_each_profile_onto_its_tags(tmp_path, profile, include):
    code, outputs = _configure(tmp_path, affected=include, PROFILE=profile)
    assert code == 0 and outputs == {'include': include, 'enabled': 'true'}
    assert f'{profile},' in WORKFLOW.read_text() or f'{profile}]' in WORKFLOW.read_text()


def test_the_workflow_never_starts_a_run_that_tests_nothing(tmp_path):
    assert _configure(tmp_path, affected='', PROFILE='affected')[0] != 0
    assert _configure(tmp_path, PROFILE='typo')[0] != 0
    assert _configure(tmp_path, PROFILE='money', INCLUDE='card')[0] != 0
    assert _configure(tmp_path, PROFILE='full', INCLUDE='card\ninclude=')[0] != 0
    assert _configure(tmp_path, PROFILE='full', INCLUDE='card') == (0, {'include': 'card', 'enabled': 'true'})
