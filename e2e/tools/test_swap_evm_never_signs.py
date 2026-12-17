"""The EVM swap cases read the confirmation and close it; nothing in them signs."""
from pathlib import Path

E2E = Path(__file__).resolve().parents[1]
FILES = [E2E / 'tests' / 'swap_evm.robot', E2E / 'resources' / 'swap_evm.resource']


def test_the_evm_swap_suite_never_slides_to_confirm():
    for path in FILES:
        for number, line in enumerate(path.read_text().splitlines(), 1):
            assert 'Slide To Confirm' not in line, f'{path.name}:{number} signs a swap'
            assert not (line.strip().startswith('Tap') and 'CONFIRM_SLIDE' in line), (
                f'{path.name}:{number} taps the confirm slide'
            )
