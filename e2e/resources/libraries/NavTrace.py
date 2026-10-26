"""Collects the app's [E2E-NAV] trace per test and flags navigation red flags.

The E2E build logs screen mount/unmount, focus/blur, app foreground/background
and same-screen double opens (apps/mobile/.../handlers/e2eNavTracer.ts). This
listener reads them from the device log after every test, records the flow, and
reports:
- double-open: the same screen pushed twice in one stack
- leak: a screen still mounted after a fixture reset, outside the tab shell
- bounce: focus leaving a screen and coming straight back within BOUNCE_MS
Flows are written to <outputdir>/nav-flows.json for tools/flow_diff.py.
"""

import base64
import json
import math
import os
import time
from pathlib import Path

from robot.api import logger
from robot.libraries.BuiltIn import BuiltIn

TAG = "[E2E-NAV]"
BOUNCE_MS = 400
STRESS_TIERS = Path(__file__).resolve().parent.parent.parent / "stress-tiers.json"
# Screens outside the tab shell that each fixture opens on purpose; anything else mounted
# right after it is a leak.
FIXTURE_LANDING = {
    "fixture:contacts-empty": {"Contacts", "Contacts/ContactsList"},
    "fixture:contacts-one": {"Contacts", "Contacts/ContactsList"},
    # One contacts-<n> fixture per stress tier; stress-tiers.json is the list.
    **{
        f"fixture:contacts-{tier['contacts']}": {"Contacts", "Contacts/ContactsList"}
        for tier in json.loads(STRESS_TIERS.read_text())["tiers"].values()
    },
}


def parse(lines):
    events = []
    for line in lines:
        at = line.find(TAG)
        if at < 0:
            continue
        try:
            event = json.loads(line[at + len(TAG):].strip())
        except ValueError:
            continue
        if not isinstance(event, dict) or not isinstance(event.get("event"), str):
            continue
        timestamp = event.get("t")
        if not isinstance(timestamp, (int, float)) or isinstance(timestamp, bool) or not math.isfinite(timestamp):
            continue
        if event["event"] in {"focus", "blur", "mount", "unmount", "double-open"}:
            if not isinstance(event.get("screen"), str):
                continue
        elif event["event"] == "snapshot":
            if not isinstance(event.get("screens"), list) or not all(isinstance(s, str) for s in event["screens"]):
                continue
        elif event["event"] != "app":
            continue
        events.append(event)
    return events


def red_flags(events):
    flags = []
    focus = [e for e in events if e.get("event") == "focus"]
    for e in events:
        if e.get("event") == "double-open":
            flags.append(f"double-open: {e['screen']}")
        if e.get("event") == "snapshot" and str(e.get("label", "")).startswith("fixture:"):
            landing = FIXTURE_LANDING.get(e.get("label"), set())
            leaked = [s for s in e.get("screens", []) if not s.startswith("TabBar") and s not in landing]
            if leaked:
                flags.append(f"leak after {e.get('label')}: {', '.join(sorted(set(leaked)))}")
    for a, b, c in zip(focus, focus[1:], focus[2:]):
        if a["screen"] == c["screen"] != b["screen"] and 0 <= c["t"] - a["t"] < BOUNCE_MS:
            flags.append(f"bounce: {a['screen']} -> {b['screen']} -> back in {c['t'] - a['t']}ms")
    return flags


def flow(events):
    """Focus sequence without immediate repeats: the path the user actually saw."""
    seq = []
    for e in events:
        if e.get("event") == "focus" and (not seq or seq[-1] != e["screen"]):
            seq.append(e["screen"])
    return seq


class NavTrace:
    ROBOT_LIBRARY_SCOPE = "GLOBAL"
    ROBOT_LISTENER_API_VERSION = 3

    def __init__(self):
        self.ROBOT_LIBRARY_LISTENER = self
        self.flows = {}
        self.outdir = None
        self.pending = []
        self.tracer_seen = None
        self.last_seq = 0
        self.last_event = None

    def _driver(self):
        try:
            appium = BuiltIn().get_library_instance("AppiumLibrary")
            return appium._current_application()
        except Exception:
            return None

    def _read(self):
        driver = self._driver()
        if driver is None:
            return []
        platform = str(driver.capabilities.get("platformName", "")).lower()
        if platform == "android":
            try:
                lines = [entry.get("message", "") for entry in driver.get_log("logcat")]
            except Exception:
                self.tracer_seen = False
                return []
            if self.tracer_seen is False and parse(lines):
                self.tracer_seen = True
            return lines
        return self._read_ios_file(driver)

    def _read_ios_file(self, driver):
        """iOS release builds keep console.log out of the system log, so the app mirrors the
        trace to Documents/e2e-nav.log; return only lines newer than the last one seen."""
        bundle = driver.capabilities.get("bundleId") or driver.capabilities.get("appium:bundleId")
        try:
            raw = base64.b64decode(driver.pull_file(f"@{bundle}:data/Documents/e2e-nav.log")).decode()
        except Exception:
            # A physical session can continue over LAN after USB file access
            # drops. The next regular read can restore snapshot waits.
            self.tracer_seen = False
            return []
        records = [(line, event) for line in raw.splitlines() for event in parse([line])
                   if isinstance(event.get("seq"), int) and event["seq"] > 0]
        # The rolling file can restart and reach the SAME counter before our next pull. Compare
        # the old counter's event too, instead of detecting restarts only when the counter shrank.
        previous = next((event for _, event in records if event["seq"] == self.last_seq), None)
        if records and (records[-1][1]["seq"] < self.last_seq or
                        (previous is not None and self.last_event is not None and previous != self.last_event)):
            self.last_seq = 0
        fresh = [line for line, event in records if event["seq"] > self.last_seq]
        if records:
            self.tracer_seen = True
            self.last_event = records[-1][1]
            self.last_seq = self.last_event["seq"]
        return fresh

    def drain_nav_log(self):
        """Keeps everything logged so far for the test's flow, so a later wait sees only new lines."""
        self.pending.extend(self._read())

    def wait_for_nav_snapshot(self, label, timeout=5.0):
        """Waits until the app logs the snapshot that follows a fixture reset.

        Returns False when no such line arrives in time (for example a device log that
        cannot be read), so the caller can fall back to a fixed wait.
        """
        return self.wait_for_any_nav_snapshot(label, timeout=timeout) is not None

    def wait_for_any_nav_snapshot(self, *labels, timeout=5.0):
        """Waits for the first snapshot whose label is one of `labels` and returns that label.

        Returns None when none arrives in time or the device log cannot be read, so the
        caller can fall back to a fixed wait. For a fixture that can end in more than one way.
        """
        if self.tracer_seen is False:
            return None  # Ordinary trace reads can restore availability.
        deadline = time.monotonic() + float(timeout)
        while time.monotonic() < deadline:
            lines = self._read()
            self.pending.extend(lines)
            for event in parse(lines):
                if event.get("event") == "snapshot" and event.get("label") in labels:
                    self.tracer_seen = True
                    return event["label"]
            if self.tracer_seen is False:
                return None
            time.sleep(0.1)
        if self.tracer_seen is None:
            self.tracer_seen = False
        return None

    def start_test(self, data, result):
        self.outdir = BuiltIn().get_variable_value("${OUTPUT DIR}")
        self._read()  # drop whatever was logged before this test
        self.pending = []

    def end_test(self, data, result):
        events = parse(self.pending + self._read())
        self.pending = []
        test_id = next((t[3:] for t in result.tags if t.startswith("id:")), result.longname)
        self.flows[test_id] = {"flow": flow(events), "flags": red_flags(events), "status": result.status}
        if events:
            logger.info("Navigation flow: " + " > ".join(self.flows[test_id]["flow"]))
        for flag in self.flows[test_id]["flags"]:
            logger.warn(f"{result.name}: {flag}")
        # Rewritten after every test so a crashed run still leaves its flows behind.
        if self.outdir:
            with open(os.path.join(self.outdir, "nav-flows.json"), "w") as f:
                json.dump(self.flows, f, indent=1, sort_keys=True)
