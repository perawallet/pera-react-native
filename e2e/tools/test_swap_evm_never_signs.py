"""The EVM swap cases read the confirmation and close it; nothing in them signs."""
from pathlib import Path

from robot.api import get_model, get_resource_model
from robot.parsing.model import ModelVisitor

E2E = Path(__file__).resolve().parents[1]

# The slide may only be waited for or looked at, through keywords that cannot act on it.
READ_ONLY = {
    'waituntilsettled',
    'waituntilpagecontainselement',
    'waituntilpagedoesnotcontainelement',
    'pageshouldcontainelement',
    'pageshouldnotcontainelement',
}
SLIDE_NAMES = ('confirm_slide', 'swap-confirm-slide')


def normalised(name):
    return name.lower().replace(' ', '').replace('_', '')


class Calls(ModelVisitor):
    def __init__(self):
        self.calls = []

    def visit_KeywordCall(self, node):
        self.calls.append((node.lineno, normalised(node.keyword or ''), ' '.join(node.args).lower()))


def calls_in(model):
    visitor = Calls()
    visitor.visit(model)
    return visitor.calls


def test_the_evm_swap_suite_never_slides_to_confirm():
    models = {
        'swap_evm.robot': get_model(str(E2E / 'tests' / 'swap_evm.robot')),
        'swap_evm.resource': get_resource_model(str(E2E / 'resources' / 'swap_evm.resource')),
    }
    for name, model in models.items():
        calls = calls_in(model)
        assert calls, name
        for line, keyword, args in calls:
            assert keyword != 'slidetoconfirm', f'{name}:{line} signs a swap'
            if any(slide in args for slide in SLIDE_NAMES):
                assert keyword in READ_ONLY, f'{name}:{line} acts on the confirm slide through {keyword}'
