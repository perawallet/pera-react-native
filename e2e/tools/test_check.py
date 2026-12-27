import os
from pathlib import Path
import subprocess
import sys

CHECK = Path(__file__).with_name('check.sh')


def test_each_job_reports_as_it_goes_and_a_failure_fails_the_run(tmp_path):
    interpreter = tmp_path / 'venv/bin/python'
    interpreter.parent.mkdir(parents=True)
    release = tmp_path / 'release'
    # pytest says where it is and then hangs; the android dry run fails at once.
    interpreter.write_text(f'''#!{sys.executable}
import os, sys, time
if sys.argv[2] == 'pytest':
    print('collected')
    for _ in range(200):
        if os.path.exists({str(release)!r}):
            sys.exit(0)
        time.sleep(0.1)
    sys.exit(3)
sys.exit('PLATFORM:android' in sys.argv)
''')
    interpreter.chmod(0o755)
    env = dict(os.environ, E2E_VENV=str(interpreter.parents[1]))
    with subprocess.Popen([str(CHECK)], env=env, stdout=subprocess.PIPE, text=True) as run:
        early = {run.stdout.readline().strip() for _ in range(3)}
        release.touch()
        late = run.stdout.read().split()
    assert early == {'[pytest] collected', '[android] FAILED', '[ios] passed'}
    assert late == ['[pytest]', 'passed']
    assert run.returncode == 1
