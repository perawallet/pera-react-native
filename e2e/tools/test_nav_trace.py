import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "resources" / "libraries"))

from flow_diff import diff  # noqa: E402
from NavTrace import flow, parse, red_flags  # noqa: E402


def event(name, screen, t):
    return 'ReactNativeJS: [E2E-NAV] ' + json.dumps({"event": name, "screen": screen, "t": t})


def test_flags_double_open_leak_and_bounce():
    events = parse([
        "unrelated line",
        event("focus", "TabBar/Home", 0),
        event("focus", "Contacts/ContactsList", 100),
        event("focus", "TabBar/Home", 200),
        event("double-open", "Contacts/ViewContact", 300),
        '[E2E-NAV] {"event": "snapshot", "label": "fixture:home", "screens": ["TabBar", "Contacts"], "t": 400}',
    ])
    assert flow(events) == ["TabBar/Home", "Contacts/ContactsList", "TabBar/Home"]
    flags = red_flags(events)
    assert any(f.startswith("double-open") for f in flags)
    assert any(f.startswith("leak after fixture:home: Contacts") for f in flags)
    assert any(f.startswith("bounce") for f in flags)


def test_diff_reports_platform_divergence():
    same = {"flow": ["A", "B"], "flags": [], "status": "PASS"}
    other = {"flow": ["A", "C"], "flags": [], "status": "PASS"}
    assert diff({"x": same}, {"x": same}) == []
    assert diff({"x": same}, {"x": other})[0][1].startswith("flow differs")


def test_leak_check_allows_each_fixtures_own_landing():
    landing = {"event": "snapshot", "label": "fixture:contacts-one", "t": 1,
               "screens": ["TabBar", "TabBar/Home", "Contacts", "Contacts/ContactsList"]}
    deeper = dict(landing, screens=["TabBar", "Contacts", "Contacts/ViewContact"])
    assert red_flags([landing]) == []
    assert red_flags([deeper])


def test_ios_file_reader_returns_only_new_lines_and_survives_restart():
    import base64

    from NavTrace import NavTrace

    def lines(seqs):
        return "\n".join("[E2E-NAV] " + json.dumps({"event": "focus", "screen": "A", "t": s, "seq": s}) for s in seqs)

    class Driver:
        capabilities = {"platformName": "iOS", "bundleId": "b"}
        data = lines([1, 2, 3])

        def pull_file(self, _path):
            return base64.b64encode(self.data.encode())

    trace, driver = NavTrace(), Driver()
    assert len(trace._read_ios_file(driver)) == 3
    assert trace._read_ios_file(driver) == []
    driver.data = lines([1, 2, 3, 4])
    assert len(trace._read_ios_file(driver)) == 1
    driver.data = lines([1])
    assert len(trace._read_ios_file(driver)) == 1


def test_missing_trace_and_nonpassing_runs_are_reported():
    no_trace = {'flow': [], 'flags': [], 'status': 'PASS'}
    skipped = {'flow': ['A'], 'flags': [], 'status': 'SKIP'}
    findings = diff({'x': no_trace}, {'x': skipped})
    assert any('no navigation trace' in message for _, message in findings)
    assert any('SKIP' in message for _, message in findings)
    assert diff({}, {})


def test_malformed_trace_records_are_ignored():
    records = [[], None, 1, {'event': 'focus', 't': 1},
               {'event': 'focus', 'screen': 'A', 't': 'bad'},
               {'event': 'snapshot', 'screens': [None], 't': 1}]
    assert parse(['[E2E-NAV] ' + json.dumps(record) for record in records]) == []


def test_clock_reset_does_not_report_negative_time_bounce():
    assert red_flags([
        {'event': 'focus', 'screen': 'A', 't': 500},
        {'event': 'focus', 'screen': 'B', 't': 100},
        {'event': 'focus', 'screen': 'A', 't': 200},
    ]) == []


def test_ios_restart_with_equal_sequence_is_detected():
    import base64
    from NavTrace import NavTrace

    class Driver:
        capabilities = {'bundleId': 'b'}
        timestamp = 10

        def pull_file(self, _):
            line = '[E2E-NAV] ' + json.dumps({'event': 'focus', 'screen': 'A', 'seq': 1, 't': self.timestamp})
            return base64.b64encode(line.encode())

    trace, driver = NavTrace(), Driver()
    assert len(trace._read_ios_file(driver)) == 1
    assert not trace._read_ios_file(driver)
    driver.timestamp = 20
    assert len(trace._read_ios_file(driver)) == 1


def test_ios_snapshot_wait_falls_back_once_on_file_loss_and_recovers():
    import base64

    from NavTrace import NavTrace

    class Driver:
        capabilities = {'platformName': 'iOS', 'bundleId': 'b'}
        data = None
        reads = 0

        def pull_file(self, _):
            self.reads += 1
            if self.data is None:
                raise OSError('device unavailable')
            return base64.b64encode(self.data.encode())

    trace, driver = NavTrace(), Driver()
    trace._driver = lambda: driver
    assert not trace.wait_for_nav_snapshot('fixture:home')
    assert not trace.wait_for_nav_snapshot('fixture:home')
    assert driver.reads == 1

    driver.data = '[E2E-NAV] {"event":"focus","screen":"TabBar/Home","seq":1,"t":1}'
    trace.drain_nav_log()
    driver.data += '\n[E2E-NAV] {"event":"snapshot","label":"fixture:home","screens":[],"seq":2,"t":2}'
    assert trace.wait_for_nav_snapshot('fixture:home')
    assert driver.reads == 3


def test_any_snapshot_wait_returns_whichever_label_arrives():
    import base64

    from NavTrace import NavTrace

    class Driver:
        capabilities = {'platformName': 'iOS', 'bundleId': 'b'}
        data = '[E2E-NAV] {"event":"snapshot","label":"fixture:pera6-import:failed","screens":[],"seq":1,"t":1}'

        def pull_file(self, _):
            return base64.b64encode(self.data.encode())

    trace = NavTrace()
    trace._driver = lambda: Driver()
    label = trace.wait_for_any_nav_snapshot('fixture:pera6-import', 'fixture:pera6-import:failed', timeout=1)
    assert label == 'fixture:pera6-import:failed'


def test_any_snapshot_wait_gives_up_when_the_log_cannot_be_read():
    from NavTrace import NavTrace

    class Driver:
        capabilities = {'platformName': 'iOS', 'bundleId': 'b'}

        def pull_file(self, _):
            raise OSError('device unavailable')

    trace = NavTrace()
    trace._driver = lambda: Driver()
    assert trace.wait_for_any_nav_snapshot('fixture:pera6-import', timeout=1) is None


def test_any_snapshot_wait_times_out_on_a_readable_log_without_the_label():
    import base64

    from NavTrace import NavTrace

    class Driver:
        capabilities = {'platformName': 'iOS', 'bundleId': 'b'}

        def pull_file(self, _):
            line = '[E2E-NAV] {"event":"snapshot","label":"fixture:home","screens":[],"seq":1,"t":1}'
            return base64.b64encode(line.encode())

    trace = NavTrace()
    trace._driver = lambda: Driver()
    assert trace.wait_for_any_nav_snapshot('fixture:pera6-import', timeout=0.3) is None
