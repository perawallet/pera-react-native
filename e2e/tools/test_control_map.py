"""The control map reads source, so each shape the app or the suite uses to name a control is pinned here."""
import pytest

from control_map import ANY, WILD, Control, build_map, compare, main, matches, read_gaps, scan_controls


def app(tmp_path, **files):
    for name, text in files.items():
        path = tmp_path / "src" / "modules" / "demo" / f"{name}.tsx"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    return tmp_path / "src"


def suite(tmp_path, body, resource=""):
    (tmp_path / "e2e/tests").mkdir(parents=True)
    (tmp_path / "e2e/resources").mkdir()
    (tmp_path / "e2e/resources/demo.resource").write_text(resource)
    (tmp_path / "e2e/tests/demo.robot").write_text(
        "*** Settings ***\nResource    ../resources/demo.resource\n\n*** Test Cases ***\nCase\n    [Tags]    id:demo.case\n"
        + "".join(f"    {line}\n" for line in body)
    )
    return tmp_path / "e2e"


def ids(src):
    return sorted(i.replace(ANY, "*") for c in scan_controls(src) for i in c.ids)


def status(tmp_path, body, resource="", source="<PWButton testID='save' onPress={go} />"):
    [control] = build_map(app(tmp_path, Screen=f"export const Screen = () => {source}"), suite(tmp_path, body, resource))
    return control.status


@pytest.mark.parametrize("source, expected", [
    ("<PWButton testID='save' onPress={go} />", ["save"]),
    ("<PWButton testID={`row_${id}`} onPress={go} />", ["row_*"]),
    ("<PWButton testID={on ? 'stop' : 'start'} onPress={go} />", ["start", "stop"]),
    # Neither the comparison nor the arrow's `>` ends the tag before its testID.
    ("<PWButton onPress={() => a > b && go({ x: '}' })} testID='save' />", ["save"]),
    ("<PWView testID='box' />", []),
    ("<PWText onPress={go} testID='link'>x</PWText>", ["link"]),
    ("<PWNumpad onPress={go} />", ["numpad_key_*"]),
    ("<NumberPad onPress={go} />", ["numpad_key_*"]),
    ("<PWButton<Result<Id>> testID='save' onPress={go} />", ["save"]),
    ("<PWInfoView testID='done' primaryAction={{ label: 'OK', onPress: go, testID: 'done_ok' }} />", ["done_ok"]),
])
def test_ids_of_a_control(tmp_path, source, expected):
    assert ids(app(tmp_path, Screen=f"export const Screen = () => {source}")) == expected


def test_a_generic_type_is_not_a_tag(tmp_path):
    source = "type Rows<T = Row<'a'>> = T\nexport const Screen = () => <PWButton testID='save' onPress={go} />"
    assert ids(app(tmp_path, Screen=source)) == ["save"]


def test_a_wrapper_counts_where_it_is_drawn(tmp_path):
    src = app(
        tmp_path,
        Row="export const Row = ({ testID, onPress }) => <PWButton testID={testID} onPress={onPress} />",
        Outer="export const Outer = ({ testID }) => <Row testID={`${testID}-row`} />",
        Screen="export const Screen = () => <><Row testID='a' onPress={go} /><Outer testID='b' /></>",
    )
    assert ids(src) == ["a", "b-row"]


def test_a_result_view_inside_a_wrapper_names_its_button_after_the_caller(tmp_path):
    src = app(
        tmp_path,
        Result="export const Result = ({ testID }) => <PWResultView testID={testID} primaryAction={{ label, onPress: done }} />",
        Screen="export const Screen = () => <Result testID='import_result' />",
    )
    assert ids(src) == ["import_result-primary"]


def test_a_wrapper_uses_its_default_id_and_a_spread_carries_one(tmp_path):
    src = app(
        tmp_path,
        Info="export const Info = ({ testID = 'info-button', onPress }) => <PWButton testID={testID} onPress={onPress} />",
        Field="export const Field = props => <PWInput {...props} />",
        Screen="export const Screen = () => <><Info onPress={go} /><Field testID='name' onChangeText={set} /></>",
    )
    assert ids(src) == ["info-button", "name"]


def test_a_memo_wrapped_row_uses_the_callers_id_before_its_own(tmp_path):
    src = app(
        tmp_path,
        Row="const RowBase = ({ testID, onPress }) => <PWButton testID={testID ?? `row-${id}`} onPress={onPress} />\n"
            "export const Row = memo(RowBase)",
        Screen="export const Screen = () => <Row testID='pick' onPress={go} />",
    )
    assert ids(src) == ["pick", "row-*"]


def test_an_id_built_from_a_local_constant_is_not_a_forwarded_one(tmp_path):
    source = "export const Row = ({ id }) => {\n  const testID = `net_${id}`\n  return <PWButton testID={`${testID}_copy`} onPress={go} />\n}"
    assert ids(app(tmp_path, Row=source)) == ["net_*_copy"]


def test_a_wrapper_drawn_without_an_id_is_reported_once_where_it_is_written(tmp_path):
    src = app(
        tmp_path,
        Row="export const Row = ({ testID, onEdit }) => <PWButton testID={testID} onPress={onEdit} />",
        Screen="export const Screen = () => <><Row onEdit={go} /><Row onEdit={go} /></>",
    )
    assert [c.file for c in scan_controls(src)] == ["modules/demo/Row.tsx"]


def test_filter_chips_count_by_the_prefix_their_caller_gives(tmp_path):
    src = app(tmp_path, useList="const a = useChainFilterOptions(assets, 'asset_filter',)\n"
                                "const b = toOptions(x, { testIDPrefix: 'search_filter', all: true })\n")
    assert ids(src) == ["asset_filter_*", "search_filter_*"]


def test_an_unclosed_comment_marker_in_a_string_does_not_stop_the_scan(tmp_path):
    source = "const c = s.replace(/'/g, ''); pick({ type: 'image/*' })\nexport const Screen = () => <PWButton testID='save' onPress={go} />"
    assert ids(app(tmp_path, Screen=source)) == ["save"]


def test_a_button_of_a_wrapper_counts_only_when_the_caller_turns_it_on(tmp_path):
    src = app(
        tmp_path,
        Head="type P = { onBack?: () => void }\nexport const Head = ({ testID, onBack }: P) => "
             "<PWIcon testID={`${testID}-back`} onPress={onBack} />",
        Screen="export const Screen = () => <><Head testID='a' /><Head testID='b' onBack={go} /></>",
    )
    assert ids(src) == ["b-back"]


def test_options_written_as_data_are_controls_and_types_are_not(tmp_path):
    src = app(tmp_path, useMenu="""
type Option = { label: string; onPress: () => void }
type Member = {
    label: string
    onPress: () => void
}
const options = [
    { label: 'Hide', onPress: hide, testID: 'menu_hide' },
    { label: 'Lock', onPress: lock },
    { value, testID: `menu_filter_${value}` },
    { label: 'Nonce', value: nonce, testID: 'sign_in_nonce' },
    { label: 'Share', onPress, testID: SHARE_ID },
]
const SHARE_ID = 'menu_share'
""")
    assert ids(src) == ["menu_filter_*", "menu_hide", "menu_share"]
    assert [c.handler for c in scan_controls(src) if not c.ids] == ["onPress=lock"]


def test_a_notice_action_is_its_button_and_not_an_option_too(tmp_path):
    src = app(
        tmp_path,
        Notice="export const Notice = ({ testID, action }) => <PWButton testID={`${testID}-action`} onPress={action.onPress} />",
        Screen="export const Screen = () => <><Notice testID='failed' action={{ labelKey: 'common.retry.label', onPress: retry }} />"
               "<Notice testID='stalled' action={on ? { title: 'Retry', onPress: retry } : undefined} />"
               "<Overlay action={{ title: 'Restart', onPress: restart }} />"
               "<Empty testID='empty' action={{ label: 'Skip', onPress: skip, testID: 'empty_skip' }} /></>",
    )
    assert [c.handler for c in scan_controls(src) if c.tag == "option" and not c.ids] == ["onPress=restart"]
    assert ids(src) == ["empty_skip", "failed-action", "stalled-action"]


def test_a_word_inside_a_string_does_not_name_an_option(tmp_path):
    src = app(tmp_path, useMenu="const a = { key: 'common.retry.label', onPress: retry }\nconst b = { title, onPress: lock }\n")
    assert [c.handler for c in scan_controls(src)] == ["onPress=lock"]


def keys(src):
    return [c.key for c in scan_controls(src)]


def test_a_key_without_an_id_ignores_comments_and_how_the_handler_is_wrapped(tmp_path):
    one = "export const Screen = () => <PWButton onPress={() => open(link({ to: url }), 'https://pera.app')} />"
    wrapped = """export const Screen = () => <PWButton onPress={() =>
    // why it opens
    open(
        link({
            to: url, /* where */
        }),
        'https://pera.app',
    )
} />"""
    assert keys(app(tmp_path / "a", Screen=one)) == keys(app(tmp_path / "b", Screen=wrapped)) == [
        "modules/demo/Screen.tsx: PWButton onPress={() => open(link({to: url}), 'https://pera.app')}"]


def test_two_controls_of_a_file_with_one_handler_text_are_two_keys(tmp_path):
    src = app(tmp_path, useMenu="""
const options = [
    { label: 'Hide', onPress: () =>
        toggle(first) },
    { label: 'Lock', onPress: () =>
        toggle(second) },
    { label: 'Show', onPress: () => toggle(first) },
]
""", Screen="export const Screen = () => <>\n<PWButton onPress={go} />\n<PWButton onPress={go} />\n</>")
    assert keys(src) == [
        "modules/demo/Screen.tsx: PWButton onPress={go}",
        "modules/demo/Screen.tsx: PWButton onPress={go} #2",
        "modules/demo/useMenu.tsx: option onPress=() => toggle(first)",
        "modules/demo/useMenu.tsx: option onPress=() => toggle(second)",
        "modules/demo/useMenu.tsx: option onPress=() => toggle(first) #2",
    ]


@pytest.mark.parametrize("body, resource, expected", [
    (["Click Element    tid=save"], "", "operated"),
    (["Page Should Contain Element    tid=save"], "", "seen"),
    (["Click Element    tid=other"], "", "not reached"),
    # Through a variable, a keyword argument, a keyword run by another and an XPath.
    (["Tap    ${SAVE}"], "*** Variables ***\n${SAVE}    tid=save\n*** Keywords ***\nTap\n    [Arguments]    ${l}\n    Click Element    ${l}\n", "operated"),
    (["Run Keyword And Return Status    Click Element    tid=save"], "", "operated"),
    (["Click Element    xpath=//*[@resource-id='save' or @name='save']"], "", "operated"),
    # A slide is a swipe between points computed from the control's position.
    (["Slide    tid=save"], "*** Keywords ***\nSlide\n    [Arguments]    ${l}\n    ${at}=    Get Element Location    ${l}\n"
     "    ${x}=    Evaluate    int($at['x'])\n    Swipe    start_x=${x}    start_y=1    end_x=9    end_y=1\n", "operated"),
    # A point computed from the control's position, handed on to a keyword that taps it.
    (["Hit    tid=save"], "*** Keywords ***\nTap Point\n    [Arguments]    ${x}\n    Tap In One Gesture    ${x}    1    2\n"
     "Hit\n    [Arguments]    ${l}\n    ${at}=    Get Element Location    ${l}\n    Tap Point    ${{int($at['x'])}}\n", "operated"),
    # Waiting inside the keyword that receives a locator is not operating it.
    (["Await    tid=save"], "*** Keywords ***\nAwait\n    [Arguments]    ${l}\n    Wait Until Page Contains Element    ${l}\n", "seen"),
])
def test_what_counts_as_operating_a_control(tmp_path, body, resource, expected):
    assert status(tmp_path, body, resource) == expected


def test_loop_values_and_argument_parts_reach_the_id(tmp_path):
    resource = "*** Keywords ***\nPick\n    [Arguments]    ${name}\n    Click Element    tid=theme_${name}_radio\n"
    src = app(tmp_path, Screen="export const Screen = () => <>" + "".join(
        f"<PWRadioButton testID='theme_{t}_radio' onPress={{go}} />" for t in ("light", "dark", "system")) + "</>")
    e2e = suite(tmp_path, ["FOR    ${t}    IN    light    dark", "    Pick    ${t}", "END"], resource)
    assert {c.ids[0]: c.status for c in build_map(src, e2e)} == {
        "theme_light_radio": "operated", "theme_dark_radio": "operated", "theme_system_radio": "not reached",
    }


def test_an_option_id_can_be_chosen_looked_up_or_derived(tmp_path):
    src = app(tmp_path, useMenu="""
const TEST_IDS = { scan: 'restore_scan', manual: 'restore_manual' }
const items = [{ label, testID: on ? 'menu_hide' : 'menu_show', onPress: () => toggle({ on }) }]
const rows = keys.map(key => ({ title: key, testID: TEST_IDS[key], onPress: () => pick(key) }))
const options: SheetOption[] = [{ id: 'rename-account', title, onPress: rename }]
""", Done="export const Done = () => <PWResultView testID='sent' primaryAction={{ label, onPress: done }} "
          "linkAction={url && { label, onPress: open }} />")
    assert ids(src) == ["account_option_rename-account", "menu_hide", "menu_show", "restore_manual", "restore_scan",
                        "sent-link", "sent-primary"]


def test_a_row_drawn_from_option_data_counts_once(tmp_path):
    src = app(tmp_path, Screen="""
const options = [{ label: 'Add', onPress: add, testID: 'add_button' }]
export const Row = ({ testID, onPress }) => <PWButton testID={testID} onPress={onPress} />
export const Screen = () => options.map(option => <Row testID={option.testID} onPress={option.onPress} />)
""")
    assert [c.ids for c in scan_controls(src)] == [["add_button"]]


def test_wildcards_match_only_when_the_fixed_parts_agree():
    assert matches(f"row_{ANY}", f"row_{WILD}")
    assert matches(f"row_{ANY}", "row_ABC")
    assert not matches(f"row_{ANY}", f"column_{WILD}")
    assert not matches("save", "save_all")
    assert not matches(f"row_notice_{ANY}-action", f"row_{WILD}")
    assert not matches(f"backup_{ANY}_back_up", f"backup_restore_word_input_{WILD}")


def test_a_control_only_a_local_case_operates_is_not_nightly_coverage(tmp_path):
    src = app(tmp_path, Screen="export const Screen = () => <PWButton testID='save' onPress={go} />")
    e2e = suite(tmp_path, ["Click Element    tid=save"])
    robot = e2e / "tests/demo.robot"
    robot.write_text(robot.read_text().replace("id:demo.case", "id:demo.case    device-shell"))
    assert [c.status for c in build_map(src, e2e)] == ["local only"]


def test_new_gaps_and_closed_gaps_are_both_reported(tmp_path):
    controls = [Control("modules/a/a.tsx", 1, "PWButton", ["new"], "onPress={go}", status="not reached"),
                Control("modules/a/b.tsx", 2, "PWButton", ["known"], "onPress={go}", status="seen"),
                Control("modules/a/b.tsx", 3, "PWButton", ["done"], "onPress={go}", status="operated")]
    listed = tmp_path / "gaps.txt"
    listed.write_text("# heading\na: known  # needs a camera\na: done\n")
    gaps = read_gaps(listed)
    assert gaps == {"a: known": "needs a camera", "a: done": ""}
    assert compare(controls, gaps) == (["a: new"], ["a: done"])


def test_every_control_is_operated_or_a_known_gap(capsys):
    assert main(["--check"]) == 0, capsys.readouterr().out
