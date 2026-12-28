"""Select suite files with Robot's own tag/test/suite filtering before cloud sessions start."""

import sys
import json
from pathlib import Path

from robot.api import ExecutionResult, ResultVisitor, TestSuiteBuilder
from robot.conf import RobotSettings
from robot.errors import DataError
from robot.run import RobotFramework


def select(arguments):
    options, paths = RobotFramework().parse_arguments(arguments)
    suite = TestSuiteBuilder().build(*paths)
    suite.configure(**RobotSettings(options).suite_config)
    # A single input file is the root itself; multiple files have a synthetic parent.
    return [s for s in (suite.suites or [suite]) if s.test_count]


def identity(test):
    return next((tag for tag in test.tags if tag.startswith("id:")), test.name)


def left_out(arguments):
    """Scenarios the invocation asks for by tag and its excludes drop, each with the tags that did it."""
    options, paths = RobotFramework().parse_arguments(arguments)
    if not options.get("include"):
        return {}
    excludes = options.pop("exclude", [])
    suite = TestSuiteBuilder().build(*paths)
    try:
        suite.configure(**RobotSettings(options).suite_config)
    except DataError:
        return {}
    return {identity(t).removeprefix("id:"): [e for e in excludes if t.tags.match([e])]
            for s in (suite.suites or [suite]) for t in s.tests if t.tags.match(excludes)}


class Skipped(ResultVisitor):
    def __init__(self):
        self.cases = {}

    def visit_test(self, test):
        if test.skipped:
            self.cases[identity(test).removeprefix("id:")] = " ".join(test.message.split())


def report(path, title, cases):
    """A batch that ran without some of its cases must not read as the whole batch."""
    text = "\n".join([f"### {title}", "", *(f"- `{name}`: {why}" for name, why in sorted(cases.items())), ""])
    with open(path, "a", encoding="utf-8") as f:
        f.write(text + "\n")
    print(text, file=sys.stderr)


def selected_suites(arguments):
    return [str(s.source) for s in select(arguments)]


if __name__ == "__main__":
    arguments = sys.argv[1:]
    if arguments[:1] == ["--skipped"]:
        skipped = Skipped()
        ExecutionResult(arguments[1]).visit(skipped)
        if skipped.cases:
            report(arguments[2], "Scenarios that skipped", skipped.cases)
        sys.exit()
    manifest = None
    if arguments[:1] == ["--manifest"]:
        manifest, arguments = arguments[1], arguments[2:]
    dropped = left_out(arguments) if manifest else {}
    if dropped:
        # Before the selection, which fails when nothing is left of it.
        report(Path(manifest).with_name("left-out.md"), "Scenarios this run leaves out",
               {name: "tagged " + ", ".join(tags) for name, tags in dropped.items()})
    suites = select(arguments)
    if manifest:
        with open(manifest, "w", encoding="utf-8") as f:
            json.dump({str(s.source): [identity(t) for t in s.tests] for s in suites}, f, indent=2)
    print("\n".join(str(s.source) for s in suites))
