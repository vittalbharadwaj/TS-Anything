"""Count physical production lines from the same checked sources used by the gates."""
import argparse
from pathlib import Path
import tempfile

from run import HERE, PINS, setup, source


def lines(files):
    return sum(len(path.read_bytes().splitlines()) for path in files)


def measure(name, cache, scratch):
    original = scratch / 'upstream'
    source(name, original, cache)
    authored = list((HERE / name).glob('*.ts'))
    if name in {'base58', 'range'}:
        package = original / ('base58' if name == 'base58' else 'RangeHTTPServer')
        return lines(package.glob('*.py')), lines(authored), 0
    unit = scratch / 'ts-port' / name
    upstream_lines = setup(name, original, unit)
    if name == 'go-stemmers':
        authored.append(HERE / 'snowball/runtime.ts')
    by_name = {path.name: path.read_bytes() for path in authored}
    generated = []
    for path in sorted((unit / 'src').glob('*.ts')):
        if path.name in by_name:
            assert path.read_bytes() == by_name.pop(path.name)
        else:
            generated.append(path)
    assert not by_name
    return upstream_lines, lines(authored), lines(generated)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cache', type=Path, default=Path(tempfile.gettempdir())/'ts-anything-upstream')
    args = parser.parse_args()
    args.cache.mkdir(exist_ok=True, parents=True)
    for name in PINS:
        with tempfile.TemporaryDirectory() as checkout:
            counts = measure(name, args.cache, Path(checkout))
            print(f'LINES {name} upstream={counts[0]} authored_ts={counts[1]} generated_ts={counts[2]}', flush=True)
