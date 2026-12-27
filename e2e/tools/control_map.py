"""Which app controls the device suite operates, and which it never touches.

Usage:
  python e2e/tools/control_map.py [--module card] [--gaps] [--format md|json]
  python e2e/tools/control_map.py --check     # CI: fails on a control nobody accounted for
  python e2e/tools/control_map.py --prune     # drops the lines of control-gaps.txt that are closed

COVERAGE.md maps user journeys; this maps the buttons, inputs and toggles under them. It joins two
scans: every interactive JSX element in apps/mobile/src with the testID it ends up with, and every
locator a Robot scenario acts on, followed through its keywords and their arguments.

"Operated" means a scenario taps, types into or drags the control. "Seen" means one only waits for
it or reads it, which proves the control is drawn and nothing about what it does.

Both scans read source and run nothing, so a value only known at run time becomes a wildcard: an
account row counts as operated when a scenario taps any account row.
"""

import argparse
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field
from functools import lru_cache
import json
from pathlib import Path
import re
import sys

from robot.api import TestSuiteBuilder
from robot.running import ResourceFile

E2E = Path(__file__).resolve().parents[1]
SRC = E2E.parent / "apps/mobile/src"
GAPS = E2E / "control-gaps.txt"
# Where remote config declares its defaults. A flag is a control too: its two sides are two apps.
FLAG_FILES = ("extensions/platform/src/remote-config/models/index.ts", "packages/chain-algorand/src/blockchain/remote-config.ts")

# Not part of the app a user of the mobile build can reach.
EXCLUDED = {
    "test-utils/": "test helpers",
    "components/core/": "the primitives themselves; their uses are the controls",
    "modules/settings/screens/developer/": "developer tooling",
    "modules/vault/": "browser extension only",
    "modules/dapp/": "browser extension only",
}
HANDLERS = {"onPress", "onLongPress", "onChangeText", "onValueChange", "onToggle", "onSelect", "onConfirm", "onChange"}
# Take their handler or testID through a spread as often as by name.
INTERACTIVE = {
    "PWButton", "PWCheckbox", "PWChip", "PWCodeInput", "PWDropdown", "PWInput", "PWListItem", "PWNumpad",
    "PWRadioButton", "PWSlideToConfirm", "PWSwitch", "PWTapToConfirm", "PWTouchableIcon", "PWTouchableOpacity",
    "Pressable", "TextInput", "TouchableOpacity",
}
# Library keywords that operate what they are given. Coordinates count too: they trace back to the
# element whose location they were computed from.
ACTIONS = {
    "clickelement", "clicktext", "inputtext", "inputvalue", "inputpassword", "longpress", "tap",
    "tapwithpositions", "tapinonegesture", "swipe", "executescript", "draganddrop",
}
WILD = "\0"
ANY = "\1"

# A tag can carry a type argument: `<ConfirmActionContent<Result> `.
TAG = re.compile(r"<([A-Z][\w.]*)(?:<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>)?(?=[\s/>])")
ALIAS = re.compile(r"const (\w+)\s*=\s*(?:React\.)?(?:memo|forwardRef|(?:Animated\.)?createAnimatedComponent)\(\s*([A-Z]\w*)")
COMPONENT = re.compile(r"^(?:export\s+)?(?:const|function)\s+([A-Z]\w*)", re.M)
NAME = re.compile(r"[A-Za-z_][\w:-]*")
TEST_ID_NAME = re.compile(r"\w*[tT]estID\w*")
STRING = re.compile(r"""(?<!=== )(?<!!== )(["'`])((?:\\.|(?!\1).)*)\1""", re.S)


# --- the app -----------------------------------------------------------------------------------


@dataclass
class Control:
    file: str
    line: int
    tag: str
    ids: list
    handler: str
    scenarios: list = field(default_factory=list)
    seen_by: list = field(default_factory=list)
    status: str = ""

    @property
    def module(self):
        parts = self.file.split("/")
        if self.tag == "flag":
            return "feature flags"
        return parts[1] if parts[0] == "modules" and len(parts) > 2 else parts[0]

    @property
    def key(self):
        # No line number and, given an ID, no file: moving a control must not make it a new one.
        if self.ids:
            return f"{self.module}: {' | '.join(self.ids).replace(ANY, '*')}"
        return f"{self.file}: {self.tag} {self.handler}"


def _skip_braces(text, i):
    """The index after the `}` that closes the `{` at i, past strings, templates and comments."""
    depth = 0
    while i < len(text):
        c = text[i]
        if c in "\"'`":
            i += 1
            while i < len(text) and text[i] != c:
                if text[i] == "\\":
                    i += 1
                elif c == "`" and text.startswith("${", i):
                    i = _skip_braces(text, i + 1) - 1
                i += 1
        elif text.startswith("//", i):
            i = text.find("\n", i)
            if i < 0:
                return len(text)
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            if end < 0:  # a `/*` inside a string or a regular expression, such as 'image/*'
                return len(text)
            i = end + 1
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if not depth:
                return i + 1
        i += 1
    return len(text)


def _attributes(text, i):
    """The props of the opening tag whose name ends at i, as raw source. Spreads go under `...`."""
    props = {}
    while i < len(text):
        c = text[i]
        if c == ">" or text.startswith("/>", i):
            break
        if c == "{":
            end = _skip_braces(text, i)
            props["..."] = props.get("...", "") + text[i:end]
            i = end
            continue
        name = NAME.match(text, i)
        if not name:
            i += 1
            continue
        i = name.end()
        value = "true"
        # A generic such as `<T = Row>` has the shape of a tag; only JSX puts a brace or a quote here.
        if re.match(r"=[{\"']", text[i : i + 2]):
            i += 1
            end = _skip_braces(text, i) if text[i] == "{" else text.index(text[i], i + 1) + 1
            value, i = text[i:end], end
        props[name.group()] = value
    return props


def _template(body):
    """A template literal's body, with forwarded testID props kept by name and the rest wild."""

    def part(match):
        name = match.group(1).strip()
        return f"\2{name}\2" if TEST_ID_NAME.fullmatch(name) else ANY

    return re.sub(r"\$\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}", part, body)


def _id_templates(value, text):
    """Every testID a prop value can take. `\\2name\\2` stands for a prop the component forwards."""
    if value is None:
        return []
    inner = value[1:-1].strip() if value.startswith("{") else value
    if TEST_ID_NAME.fullmatch(inner):
        declared = re.search(rf"const {inner}\s*=\s*(.+)", text)
        found = STRING.findall(declared.group(1)) if declared else []
        return [_template(body) for _, body in found] or [f"\2{inner}\2"]
    called = re.fullmatch(r"(\w*[tT]estID)\(.*\)", inner)
    if called:  # getTestID={item => `row_${item}`}
        return [f"\2{called.group(1)}\2"]
    literals = [_template(body) for _, body in STRING.findall(inner)]
    literals = [x for x in literals if re.fullmatch(r"[\w\-\1\2 ]+", x)]
    for local, body in re.findall(r"const (\w*[tT]estID\w*)\s*=\s*['\"`]([^'\"`]+)['\"`]", text):
        literals = [x.replace(f"\2{local}\2", _template(body)) for x in literals]
    forwarded = re.match(r"(\w*[tT]estID\w*)\s*\?\?", inner)
    if forwarded and literals:
        literals.insert(0, f"\2{forwarded.group(1)}\2")
    if literals:
        return literals
    if re.fullmatch(r"[A-Z][A-Z0-9_]+", inner):
        declared = re.search(rf"\b{inner}\s*=\s*['\"`]([^'\"`]+)", text)
        return [_template(declared.group(1))] if declared else []
    return [ANY]


def _sources(src):
    for path in sorted(src.rglob("*.ts*")):
        name = path.relative_to(src).as_posix()
        if re.search(r"__tests__|__integration__|\.spec\.|\.stub\.|\.web\.|\.d\.ts", name):
            continue
        yield name, path.read_text(encoding="utf-8")


# PWInfoView and PWResultView draw these as buttons named after the view: `${testID}-primary`.
VIEW_ACTIONS = ("primary", "secondary", "link")


# toChainFilterOptions ends each chip's testID in its chain, so the chips exist only as this prefix.
CHIP_PREFIX = re.compile(r"(?:\btestIDPrefix:|\buse\w*FilterOptions\([^()]*,)\s*(['\"`])([^'\"`]+)\1,")


def _handler(source):
    """A handler's source as part of a key: comments and layout out, so re-wrapping it is not a new control."""
    source = re.sub(r"/\*.*?\*/|(?<!:)//[^\n]*", " ", source, flags=re.S)
    source = re.sub(r",(?=\s*[)\]}])", "", source)
    return re.sub(r"(?<=[(\[{]) | (?=[)\]}.]|\?\.)", "", re.sub(r"\s+", " ", source).strip())[:60]


def _expression_end(text, i):
    """Where the value starting at i ends: the next comma outside brackets."""
    depth = 0
    while i < len(text) and (depth or text[i] != ","):
        depth += (text[i] in "([{") - (text[i] in ")]}")
        i += 1
    return i


def _object_controls(name, text):
    """Buttons and options written as data, `{ label, onPress, testID }`, and drawn by a list."""
    for match in CHIP_PREFIX.finditer(text):
        yield Control(name, text.count("\n", 0, match.start()) + 1, "option", [f"{_template(match.group(2))}_{ANY}"], "onPress=")
    for match in re.finditer(r"\{", text):
        end = _skip_braces(text, match.start())
        body = text[match.start() + 1 : end - 1]
        if len(body) > 1500 or "TestID" not in body and "testID" not in body and "onPress" not in body:
            continue
        # Only this object's own keys: blank out what is nested in it, `${}` included.
        flat, i = "", 0
        while i < len(body):
            if body[i] == "{":
                end = _skip_braces(body, i)
                flat += "{" + " " * (end - i - 2) + "}"
                i = end
            else:
                flat += body[i]
                i += 1
        if re.search(r"[<;]|\breturn\b", flat):  # JSX, a type or a block, not an object literal
            continue
        press = re.search(r"\bon(?:Press|Select|Confirm)(?::\s*([^\n]+)|(?=\s*(?:,|$)))", flat)
        source = (press.group(1) or "").strip(" ,") if press else ""
        if re.search(r"=> (?:void|undefined)$|^[\w.]+\.onPress$", source):  # a type's member, or passed along
            continue
        before = text[: match.start()]
        constant = re.findall(r"\bconst (\w+)", before)[-1:]
        if re.search(r"(?:primary|secondary|link)Action(?:=\{[^{}]*|:\s*)$", before) or \
                "testID" not in flat and constant and constant[0] in [f"{a}Action" for a in VIEW_ACTIONS]:
            continue  # counted where the view is drawn
        tags = [*TAG.finditer(before)] if "testID" not in flat and re.search(r"\baction=\{[^{}]*$", before) else []
        if tags and "testID" in _attributes(text, tags[-1].end()):
            continue  # drawn as `<testID>-action` by the component that takes it
        ids = []
        found = re.search(r"\b(?:testID|confirmTestID|tabBarButtonTestID)(?::\s*([^,]+)|(?=,))", flat)
        if found:
            # Blanking keeps every position, so the expression can be read back whole.
            value = body[found.start(1) : found.end(1)].strip() if found.group(1) else ""
            table = re.match(r"(\w+)\[", value)
            if table:
                start = re.search(rf"\bconst {table.group(1)}\b[^=]*=\s*", text)
                value = text[start.end() : _skip_braces(text, text.index("{", start.end()))] if start else ""
                ids = [_template(x) for _, x in STRING.findall(value)]
            else:
                declared = re.search(rf"\bconst {value}\s*=\s*(['\"`].+)", text) if re.fullmatch(r"\w+", value) else None
                ids = [_template(x) for _, x in STRING.findall(declared.group(1) if declared else value)]
            if not ids:
                continue  # handed on from the object that names it
        elif re.search(r"\bid:\s*['`]", flat):  # a row whose testID ends in the option's own id
            drawn = re.search(r"testID=\{`([^`$]*)\$\{\w+\.id\}`\}", text)
            prefix = drawn.group(1) if drawn else "account_option_" if "SheetOption" in text else None
            if prefix:
                ids = [prefix + _template(STRING.search(body, re.search(r"\bid:", body).end()).group(2))]
        if press and not source and not ids:
            continue  # `{ label, onPress }` hands on what a caller named
        if source:  # a handler can run over several lines, and `flat` has its braces blanked
            source = body[press.start(1) : _expression_end(flat, press.start(1))]
        optional = ids and re.search(r"button|option|filter|chip|category|sort|type|chain", ids[0])
        # A key of this object, not a word inside one of its strings such as an i18n key.
        named = re.search(r"(?:^|,)\s*(?:label|title|text)\s*(?:[:,]|$)", STRING.sub("''", flat))
        if not (press and (ids or named) or optional or ids and "tabBarButtonTestID" in flat):
            continue
        line = text.count("\n", 0, match.start()) + 1
        # An id built from a prefix belongs to whoever passes the prefix; wild is close enough here.
        yield Control(name, line, "option", [re.sub("\2.+?\2", ANY, i) for i in ids], f"onPress={_handler(source)}")


@dataclass(frozen=True)
class Leaf:
    """A primitive a finger lands on, inside a component that takes its testID from outside."""

    ids: tuple
    needs: tuple = ()  # drawn only for a caller that passes one of these props


# Its close icon shows by default only on full-height sheets, which the call does not say. Counted
# where the caller asks for one, so a sheet without the icon is not reported as an open gap.
CONDITIONAL = {("SheetHeader", "-close"): ("onClose", "showClose"), ("PanelButton", "_learn_more"): ("learnMore",)}
SPREAD = re.compile(r"\.\.\.(?:props|rest|\w*[pP]rops)\b")


def scan_controls(src=SRC):
    """Every control a user can operate, once per place the app decides what it does."""
    elements, defaults, components, controls, aliases, unnamed = [], {}, set(), [], {}, set()
    for name, text in _sources(src):
        owners = [(m.start(), m.group(1)) for m in COMPONENT.finditer(text)]
        aliases.update(ALIAS.findall(text))
        if not name.startswith("components/core/"):
            components.update(owner for _, owner in owners)
        for prop, value in re.findall(r"(\w*[tT]estID\w*)\s*=\s*['\"`]([\w-]+)['\"`]\s*,", text):
            for _, owner in owners:
                defaults.setdefault((owner, prop), value)
        if any(name.startswith(prefix) for prefix in EXCLUDED):
            continue
        controls += _object_controls(name, text)
        if not name.endswith(".tsx"):
            continue
        for match in TAG.finditer(text):
            props = _attributes(text, match.end())
            owner = next((o for start, o in reversed(owners) if start < match.start()), Path(name).stem)
            elements.append((name, text, match, props, owner))

    wrappers = defaultdict(list)

    def resolve(element):
        """(handler, leaves) for an element that is or draws a control; ids may still hold props."""
        _, text, match, props, owner = element
        tag, spread = aliases.get(match.group(1), match.group(1)), SPREAD.search(props.get("...", ""))
        handler = next((h for h in props if h in HANDLERS), "")
        needs = re.fullmatch(r"\{(on[A-Z]\w*)\}", props.get(handler, ""))
        needs = (needs.group(1),) if needs and f"{needs.group(1)}?:" in text else ()
        if re.fullmatch(r"\{[\w.]+\??\.\w*[tT]estID\}", props.get("testID") or ""):
            return handler, []  # drawn from a list of options, counted by _object_controls
        if tag in ("PWNumpad", "NumberPad"):  # both build their key ids in code
            return handler, [Leaf((f"numpad_key_{ANY}",))]
        if tag in wrappers:
            leaves = []
            for leaf in wrappers[tag]:
                if leaf.needs and not spread and not set(leaf.needs) & props.keys():
                    continue
                ids = []
                for template in leaf.ids:
                    options = [template]
                    for prop in set(re.findall("\2(.+?)\2", template)):
                        given = _id_templates(props.get(prop), text)
                        if not given and spread:
                            given = [f"\2{prop}\2"]
                        if not given and (tag, prop) in defaults:
                            given = [defaults[tag, prop]]
                        options = [o.replace(f"\2{prop}\2", g) for o in options for g in given]
                    ids += options
                leaves.append(Leaf(tuple(dict.fromkeys(ids)), needs))
            named = [leaf for leaf in leaves if leaf.ids]
            # Drawn with no id and no handler of its own, it does the same thing everywhere: a copy
            # icon, an info sheet's Got it. That is one control, reported where the component is.
            if leaves and not named and not handler:
                unnamed.add(tag)
            return handler, named or ([Leaf(())] if handler and leaves else [])
        if tag in components or not (handler or tag in INTERACTIVE and (spread or "testID" in props)):
            return handler, []
        value = props.get("testID")
        ids = _id_templates(value, text) or (["\2testID\2"] if spread else [])
        for (component, suffix), props_needed in CONDITIONAL.items():
            if owner == component and any(i.endswith(suffix) for i in ids):
                needs = props_needed
        return handler, [Leaf(tuple(dict.fromkeys(ids)), needs)]

    def drawn_controls(element):
        """What `resolve` finds, plus the buttons a view draws from its action props."""
        _, text, _, props, _ = element
        handler, leaves = resolve(element)
        for action in VIEW_ACTIONS:
            drawn = props.get(f"{action}Action")
            own = re.search(r"\btestID:\s*([^,}]+)", drawn or "")
            if own or drawn and props.get("testID"):
                ids = _id_templates("{" + own.group(1) + "}", text) if own else \
                    [f"{i}-{action}" for i in _id_templates(props["testID"], text)]
                ids = tuple(ids)
                handler, leaves = f"{action}Action", [*leaves, Leaf(ids)]
        return handler, leaves

    # A component that hands its testID on is not a control itself; each place that draws it is.
    # Resolved outwards until no component gains another leaf.
    grew = True
    while grew:
        grew = False
        for element in elements:
            for leaf in drawn_controls(element)[1]:
                known = wrappers.get(element[4], [])
                if any("\2" in i for i in leaf.ids) and leaf.ids not in [k.ids for k in known]:
                    wrappers[element[4]].append(leaf)
                    grew = True

    for element in elements:
        name, text, match, props, owner = element
        handler, leaves = drawn_controls(element)
        for leaf in leaves:
            if any("\2" in i for i in leaf.ids):
                if owner not in unnamed or not handler or name.startswith("components/core/"):
                    continue
                leaf = Leaf(())
            source = _handler(props.get(handler, ""))
            controls.append(Control(
                name, text.count("\n", 0, match.start()) + 1, match.group(1),
                sorted(i for i in leaf.ids if i.strip(ANY + "_-")), f"{handler}={source}",
            ))
    controls.sort(key=lambda c: (c.file, c.line))
    # Without a testID the key is the handler's source, which two controls of one file can share.
    places = defaultdict(list)
    for control in controls:
        lines = places[control.key]
        if not control.ids and control.line not in lines:
            lines.append(control.line)
        if len(lines) > 1:
            control.handler += f" #{len(lines)}"
    return controls


def scan_flags(root=E2E.parent):
    """The remote-config keys, named by the Feature Flags row a scenario overrides them with."""
    for name in FLAG_FILES:
        text = (root / name).read_text(encoding="utf-8")
        start = re.search(r"Defaults: Readonly<[^=]*= \{", text).end()
        for match in re.finditer(r"^    (\w+): (.+),$", text[start : text.index("\n}", start)], re.M):
            boolean = not re.match(r"[\d'\"]", match.group(2))
            row = "override" if boolean else "string_input"
            line = text.count("\n", 0, start + match.start()) + 1
            yield Control(name, line, "flag", [f"feature_flag_{row}_{match.group(1)}"], f"default={match.group(2)}")


# --- the suite ---------------------------------------------------------------------------------

VARIABLE = re.compile(r"[$@&]\{([^{}]+)\}")
BARE_VARIABLE = re.compile(r"\$([A-Za-z_]\w*)")
MAX_VALUES = 40


def _norm(name):
    return re.sub(r"[\s_]", "", str(name)).lower()


def _load(path, platform, loaded):
    path = path.resolve()
    if path in loaded or not path.exists():
        return
    loaded[path] = resource = ResourceFile.from_file_system(str(path))
    for item in resource.imports:
        if item.type == "RESOURCE":
            _load(path.parent / item.name.replace("${PLATFORM}", platform), platform, loaded)


class Suite:
    """One .robot file with the keywords and variables it can see."""

    def __init__(self, path, platform):
        self.model = TestSuiteBuilder().build(str(path))
        loaded = {}
        for item in self.model.resource.imports:
            if item.type == "RESOURCE":
                _load(path.parent / item.name.replace("${PLATFORM}", platform), platform, loaded)
        self.keywords, self.variables, self.done = {}, {}, {}
        for resource in [*reversed(loaded.values()), self.model.resource]:
            self.keywords.update({_norm(k.name): k for k in resource.keywords})
            for v in resource.variables:
                name = re.sub(r"^[$@&]\{|\}\s*=?$", "", v.name)
                self.variables[_norm(name)] = [str(x) for x in v.value]

    def values(self, text, local, depth=0):
        """Every string `text` can be: arguments stay as \\2name\\2, unknown values become wild."""
        text = str(text)
        found = VARIABLE.search(text)
        if not found or depth > 8:
            return {VARIABLE.sub(WILD, text)}
        name = _norm(found.group(1))
        if name in local:
            options = local[name]
        elif name in self.variables:
            value = self.variables[name]
            joined = value if found.group(0)[0] == "@" else ["".join(value)]
            options = set().union(*(self.values(v, {}, depth + 1) for v in joined)) if joined else {""}
        else:
            options = {WILD}
        out = set()
        for option in options:
            out |= self.values(text[: found.start()] + option + text[found.end() :], local, depth + 1)
            if len(out) > MAX_VALUES:
                return {VARIABLE.sub(WILD, text)}
        return out

    def touched(self, body, local=None):
        """(acted on, seen) by these steps. In a keyword the strings may still name its arguments."""
        local, acted, seen = dict(local or {}), set(), set()

        def call(name, args):
            """Records what a call touches, and returns what its result can be traced back to."""
            key = _norm(name).removeprefix("appiumlibrary.")
            given = [self.values(re.sub(r"^\w+=(?=[$@&]\{)", "", str(a)), local).union(*(
                local.get(_norm(n), ()) for n in BARE_VARIABLE.findall(str(a))
            )) for a in args]
            used = set().union(*given)
            if key.startswith(("runkeyword", "waituntilkeyword")):
                for i, a in enumerate(args):
                    if _norm(a).removeprefix("appiumlibrary.") in self.keywords.keys() | ACTIONS:
                        call(a, args[i + 1 :])
                        break
            if key not in self.keywords:
                (acted if key in ACTIONS else seen).update(used)
                return used
            inner_acted, inner_seen = self.keyword(key)
            names = [_norm(n) for n in self.keywords[key].args.positional_or_named]
            defaults = {_norm(n): v for n, v in self.keywords[key].args.defaults.items()}
            bound = dict(zip(names, given))
            for a in args:
                left, _, right = str(a).partition("=")
                if _norm(left) in names and right:
                    bound[_norm(left)] = self.values(right, local)
            for target, source in ((acted, inner_acted), (seen, inner_seen)):
                for text in source:
                    options = {text}
                    for name_ in set(re.findall("\2(.+?)\2", text)):
                        values = bound.get(name_) or self.values(defaults.get(name_, WILD), {})
                        options = {o.replace(f"\2{name_}\2", v) for o in options for v in values}
                    target.update(options)
            return used

        def walk(steps):
            for step in steps:
                kind = getattr(step, "type", "KEYWORD")
                if kind == "FOR":
                    options = set().union(*(self.values(v, local) for v in step.values)) if step.values else {WILD}
                    literal = str(step.flavor) == "IN"
                    for variable in step.assign:
                        local[_norm(variable[2:-1])] = options if literal and len(step.assign) == 1 else {WILD}
                if kind == "VAR":
                    name = _norm(re.sub(r"^[$@&]\{|\}.*$", "", step.name))
                    local[name] = set().union(
                        *(self.values(v, local) for v in step.value),
                        *(local.get(_norm(n), ()) for v in step.value for n in BARE_VARIABLE.findall(str(v))),
                    ) or {""}
                if getattr(step, "name", None) and hasattr(step, "args"):
                    result = call(step.name, step.args)
                    for variable in step.assign or ():
                        name = _norm(re.sub(r"^[$@&]\{|\}.*$", "", variable))
                        local[name] = local.get(name, set()) | result | {WILD}
                if getattr(step, "body", None):
                    walk(step.body)

        walk(body)
        return acted, seen

    def keyword(self, key):
        if key not in self.done:
            self.done[key] = (set(), set())  # a keyword that reaches itself adds nothing new
            keyword = self.keywords[key]
            local = {_norm(n): {f"\2{_norm(n)}\2"} for n in keyword.args.positional_or_named}
            steps = [*([keyword.setup] if keyword.has_setup else []), *keyword.body,
                     *([keyword.teardown] if keyword.has_teardown else [])]
            self.done[key] = self.touched(steps, local)
        return self.done[key]


def _locators(strings):
    """The testIDs named by a locator: exact ones, and patterns with wildcards."""
    out = set()
    for text in strings:
        for prefix in re.findall(r"starts-with\(@[\w-]+,\s*'([^']+)'", text):
            out.add(prefix.rstrip(WILD) + WILD)
        for quoted in re.findall(r"@(?:resource-id|name|content-desc)='([^']+)'", text):
            out.add(quoted)
        for direct in re.findall(r"(?:tid|id|accessibility_id)=([^=\]']+)$", text):
            out.add(direct)
        if re.fullmatch(r"[\w\-\0]+", text):  # a bare id handed to Scroll Into View and the like
            out.add(text)
    return {x for x in out if len(x.replace(WILD, "")) >= 4}


def scenario_actions(e2e=E2E, platforms=("android", "ios")):
    """Scenario ID -> its tags and the testIDs it acts on and sees, on either platform."""
    out = {}
    for path in sorted((e2e / "tests").glob("*.robot")):
        for platform in platforms:
            suite = Suite(path, platform)
            shared = suite.model.setup
            for test in suite.model.tests:
                tags = [str(t) for t in test.tags]
                name = next((t[3:] for t in tags if t.startswith("id:")), test.name)
                steps = [s for s in (shared, test.setup) if s] + list(test.body)
                acted, seen = suite.touched(steps)
                entry = out.setdefault(name, {"tags": tags, "acted": set(), "seen": set()})
                entry["acted"] |= _locators(acted)
                entry["seen"] |= _locators(seen)
    return out


# --- the join ----------------------------------------------------------------------------------


@lru_cache(maxsize=None)
def _regex(pattern):
    return re.compile(".+".join(re.escape(p) for p in re.split(f"[{WILD}{ANY}]+", pattern)))


@lru_cache(maxsize=None)
def matches(control_id, locator):
    """Whether a locator can find a control, either of which may hold wildcards."""
    # `row_~` finds `row_<id>`, not `row_notice_<id>`: that is another control inside the row.
    prefix = locator[:-1]
    fixed = control_id.split(ANY)[0]
    if locator.endswith(WILD) and WILD not in prefix and fixed != prefix and fixed.startswith(prefix):
        return False
    if _regex(control_id).fullmatch(locator) or _regex(locator).fullmatch(control_id):
        return True
    if ANY not in control_id or WILD not in locator:
        return False
    a, b = control_id.split(ANY), locator.split(WILD)
    head = a[0].startswith(b[0]) or b[0].startswith(a[0])
    tail = a[-1].endswith(b[-1]) or b[-1].endswith(a[-1])
    return bool(a[0] and b[0]) and head and tail


# browserstack.sh leaves these out, so a control only they operate is not covered nightly.
LOCAL_ONLY = {"slow", "needs-funded", "excludefromci", "device-shell", "wip"}


def build_map(src=SRC, e2e=E2E):
    controls = scan_controls(src) + (list(scan_flags()) if src == SRC else [])
    scenarios = scenario_actions(e2e)
    acted, seen = defaultdict(set), defaultdict(set)
    for name, entry in scenarios.items():
        for locator in entry["acted"]:
            acted[locator].add(name)
        for locator in entry["seen"]:
            seen[locator].add(name)
    nightly = {name for name, entry in scenarios.items() if not LOCAL_ONLY & set(entry["tags"])}
    for control in controls:
        for target, index in ((control.scenarios, acted), (control.seen_by, seen)):
            names = set().union(*(users for locator, users in index.items()
                                  if any(matches(i, locator) for i in control.ids))) if control.ids else set()
            target.extend(sorted(names))
        if control.scenarios:
            control.status = "operated" if nightly & set(control.scenarios) else "local only"
        else:
            control.status = "seen" if control.seen_by else "not reached" if control.ids else "no testID"
    return controls


OPERATED = {"operated", "local only"}


def read_gaps(path=GAPS):
    """Known gap -> the reason it is accepted, empty while it is only waiting for a scenario."""
    gaps = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            key, _, reason = line.partition("  # ")
            gaps[key.strip()] = reason.strip()
    return gaps


def compare(controls, gaps):
    """(gaps nobody accounted for, listed gaps that are closed or gone)."""
    # Two places can share a key; one of them being operated does not close the other.
    open_keys = {c.key for c in controls if c.status not in OPERATED}
    return sorted(open_keys - gaps.keys()), sorted(gaps.keys() - open_keys)


def _escape(text):
    return text.replace(ANY, "*").replace("|", "\\|")


def render(controls, gaps, only_gaps=False):
    statuses = ["operated", "local only", "seen", "not reached", "no testID"]
    by_module = defaultdict(list)
    for control in controls:
        by_module[control.module].append(control)
    total = Counter(c.status for c in controls)
    lines = ["# Device E2E control map", "",
             f"{total['operated'] + total['local only']} of {len(controls)} controls are operated by a scenario.", "",
             "| Module | Controls | " + " | ".join(statuses) + " |", "|---|---:|" + "---:|" * len(statuses)]
    for module, found in sorted(by_module.items(), key=lambda m: (-len(m[1]), m[0])):
        count = Counter(c.status for c in found)
        lines.append(f"| {module} | {len(found)} | " + " | ".join(str(count[s]) for s in statuses) + " |")
    for module, found in sorted(by_module.items()):
        rows = [c for c in found if not only_gaps or c.status not in OPERATED]
        if not rows:
            continue
        lines += ["", f"## {module}", "", "| Control | Where | Status | Scenarios |", "|---|---|---|---|"]
        for c in rows:
            names = c.scenarios or c.seen_by
            shown = ", ".join(names[:3]) + (f" and {len(names) - 3} more" if len(names) > 3 else "")
            shown = shown or gaps.get(c.key, "")
            what = _escape(" / ".join(c.ids) or f"{c.tag} {c.handler}")
            lines.append(f"| `{what}` | {c.file}:{c.line} | {c.status} | {shown} |")
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--module", help="only this app module, e.g. card")
    parser.add_argument("--gaps", action="store_true", help="only the controls no scenario operates")
    parser.add_argument("--format", choices=["md", "json"], default="md")
    parser.add_argument("--check", action="store_true", help="fail on a gap control-gaps.txt does not list")
    parser.add_argument("--prune", action="store_true", help="drop closed gaps from control-gaps.txt")
    args = parser.parse_args(argv)
    controls, gaps = build_map(), read_gaps() if GAPS.exists() else {}
    if args.check or args.prune:
        new, closed = compare(controls, gaps)
        if args.prune and closed:
            kept = [line for line in GAPS.read_text(encoding="utf-8").splitlines()
                    if line.partition("  # ")[0].strip() not in closed]
            GAPS.write_text("\n".join(kept) + "\n", encoding="utf-8")
            print(f"Removed {len(closed)} closed gaps.")
            closed = []
        if new:
            print("No scenario operates these controls:", *(f"  {k}" for k in new), sep="\n")
            print("Give each a testID and a step in e2e/, or add its line to e2e/control-gaps.txt "
                  "with `  # why it cannot run on a device`.")
        if closed:
            print("These gaps are closed or gone:", *(f"  {k}" for k in closed), sep="\n")
            print("Run `python e2e/tools/control_map.py --prune`.")
        return 1 if new or closed else 0
    if args.module:
        controls = [c for c in controls if c.module == args.module]
    if args.format == "json":
        shown = [c for c in controls if not args.gaps or c.status not in OPERATED]
        print(json.dumps([{**asdict(c), "ids": [i.replace(ANY, "*") for i in c.ids], "key": c.key} for c in shown],
                         indent=1))
    else:
        print(render(controls, gaps, args.gaps), end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
