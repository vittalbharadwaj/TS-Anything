"""Reproduce the large-project gates with checked upstream sources and isolated workdirs."""
import argparse
from contextlib import nullcontext
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CLI = ROOT / 'packages/cli/dist/index.js'
PINS = json.loads((HERE / 'archives.json').read_text())


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False))


def execute(*command, **options):
    print('$', ' '.join(map(str, command)), flush=True)
    return subprocess.run(list(map(str, command)), check=True, **options)


def checked_bytes(path, url, digest, label):
    if path.is_file():
        content = path.read_bytes()
    else:
        with urllib.request.urlopen(url, timeout=45) as response:
            content = response.read()
    actual = hashlib.sha256(content).hexdigest()
    if actual != digest:
        raise ValueError(f'{label} SHA-256 mismatch: {actual}')
    if not path.exists():
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as spool:
            temporary = Path(spool.name)
            try:
                spool.write(content)
                spool.close()
                os.replace(temporary, path)
            finally:
                temporary.unlink(missing_ok=True)
    return content


def source(name, target, cache):
    label, url, digest, filename = PINS[name]
    archive = cache / filename
    checked_bytes(archive, url, digest, label)
    print(label, 'SHA-256', digest, flush=True)
    extract = target.parent / 'extract'
    extract.mkdir()
    if filename.endswith('.zip'):
        with zipfile.ZipFile(archive) as z:
            z.extractall(extract)
        tree = next(extract.rglob('go.mod')).parent
    else:
        with tarfile.open(archive) as t:
            t.extractall(extract, filter='data')
        tree, = extract.iterdir()
    tree.rename(target)


def setup(name, upstream, unit):
    dest = unit / 'src'
    dest.mkdir(parents=True)
    fixture = HERE / name
    for f in fixture.glob('*.ts'):
        shutil.copy(f, dest)
    string = dict(kind='string', alphabet='abcdefghišџир🦉', min=3, max=18)
    if name == 'snowball':
        lib = upstream / 'src/snowballstemmer'
        shutil.copy(fixture / 'original.py', upstream/'src/original.py')
        execute(sys.executable, fixture/'translate.py', lib, dest)
        files = [lib/f for f in ['basestemmer.py','among.py','english_stemmer.py','serbian_stemmer.py']]
        config = dict(source='../../upstream/src',language='python', module='original',
                      targets={'english':[string], 'serbian':[string]})
        test = "import {english,serbian} from './src/port'; test('English and Serbian morphology',()=>{ expect(english('running')).toBe('run'); expect(serbian('')).toBe(''); });"
    elif name == 'pako':
        shutil.copy(fixture/'original.cjs', upstream)
        execute(sys.executable, fixture/'translate.py', upstream, dest)
        files = sorted((upstream/'lib').rglob('*.js'))
        config = dict(source='../../upstream',language='javascript',module='original.cjs',
                      targets={'pack':[string,dict(kind='integer',min=0,max=9),dict(kind='pick',values=['raw','gzip','zlib'])], 'unpack':None})
        test = "import {pack,unpack} from './src/port'; test('gzip and raw round trip',()=>{ for(const mode of ['gzip','raw']) expect(unpack(pack('odd🦉',3,mode),mode)).toBe(Buffer.from('odd🦉').toString('base64')); });"
    elif name == 'go-stemmers':
        wrapper=upstream/'proof'
        wrapper.mkdir()
        shutil.copy(fixture/'original.go',wrapper/'proof.go')
        shutil.copy(HERE/'snowball/runtime.ts',dest)
        execute(sys.executable,fixture/'translate.py',upstream,dest)
        files=[upstream/'env.go',upstream/'among.go']+[
            upstream/lang/(lang+'_stemmer.go') for lang in ['french','spanish','portuguese']]
        config=dict(source='../../upstream',language='go',module='proof',goFile='proof/proof.go',
                    targets={lang:[string] for lang in ['French','Spanish','Portuguese']})
        test="import {French,Spanish} from './src/port'; test('French and Spanish plurals',()=>{expect(French('chats')).toBe('chat');expect(Spanish('libros')).toBe('libr');});"
    else:
        shutil.copy(fixture/'original.go', upstream/'proof.go')
        files = [upstream/f for f in ['reader.go','decode.go','bit_reader.go','huffman.go','state.go','prefix.go','transform.go']]
        config = dict(source='../../upstream',language='go',module='.',goFile='proof.go',
                      targets={'Decode':[dict(kind='string',alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',min=4,max=16)]})
        test = "import {Decode} from './src/port'; import {brotliCompressSync} from 'node:zlib'; test('Brotli plaintext',()=>{expect(Decode(brotliCompressSync('hi').toString('base64'))).toBe('aGk=');});"
    total = sum(len(f.read_bytes().splitlines()) for f in files)
    print('Upstream production source (physical lines):', total, ', '.join(f.name for f in files), flush=True)
    assert total > 3000
    dump(unit/'ts-anything.json', dict(config, casesPerTarget=64))
    dump(unit/'tsconfig.json', {'compilerOptions':dict(strict=True, target='ES2023',module='NodeNext',skipLibCheck=True), 'include':['src/**/*.ts']})
    (unit/'eslint.config.mjs').write_text("import parser from '@typescript-eslint/parser'; export default [{files:['src/**/*.ts'],languageOptions:{parser},rules:{'no-debugger':'error'}}];")
    (unit/'vitest.config.mjs').write_text('export default {test:{globals:true}}')
    (unit/'port.test.ts').write_text(test)
    return total


def add_vocabulary(path, name, cache):
    languages = {'snowball': ['english','serbian'],
                 'go-stemmers': ['french','portuguese','spanish']}.get(name, [])
    if not languages:
        return
    pins = json.loads((HERE/'vocabulary.json').read_text())
    inputs = json.loads(path.read_text())
    for lang in languages:
        url, digest = pins[lang]
        file = cache / (lang + '-voc.txt')
        data = checked_bytes(file, url, digest, lang+' vocabulary')
        words = data.decode('utf-8').splitlines()
        target = lang if name == 'snowball' else lang.title()
        for i in range(1024):
            inputs.append({'target':target,'args':[words[i*len(words)//1024]]})
        print(f'{lang}: 1024 sampled vocabulary entries; SHA-256 {digest}', flush=True)
    dump(path, inputs)


def run_unit(name, scratch, cache):
    upstream = scratch/'upstream'
    unit = scratch/'ts-port'/name
    source(name,upstream,cache)
    setup(name,upstream,unit)
    inputs = scratch/'supplied.json'
    execute('node', HERE/'corpus.mjs',name,inputs)
    add_vocabulary(inputs,name,cache)
    execute('node',CLI,'record',unit,'--inputs',inputs,'--seed','4919')
    data = json.loads((unit/'cases.json').read_text())['cases']
    distinct = len({json.dumps(case['input'],sort_keys=True) for case in data})
    print(f'{distinct} distinct recorded calls',flush=True)
    assert distinct >= 5000
    execute('node',CLI,'gate',unit)
    execute('node',CLI,'bench',unit,'--rounds','3')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('proof', choices=list(PINS))
    parser.add_argument('--cache', type=Path, default=Path(tempfile.gettempdir())/'ts-anything-upstream')
    parser.add_argument('--exchanges',type=int,default=5000)
    parser.add_argument('--keep', action='store_true',
                        help='Keep the original, generated TypeScript, cases and gate receipt for review')
    args=parser.parse_args()
    args.cache.mkdir(parents=True,exist_ok=True)
    if args.keep:
        scratch = tempfile.mkdtemp(dir=ROOT, prefix='.replay-large-')
        print('Keeping proof checkout at', scratch, flush=True)
        checkout = nullcontext(scratch)
    else:
        checkout = tempfile.TemporaryDirectory(dir=ROOT, prefix='.replay-large-')
    with checkout as tmp:
        if args.proof in ['base58','range']:
            from apps import run_app
            run_app(args.proof,Path(tmp),args.cache,args.exchanges)
        else:
            run_unit(args.proof,Path(tmp),args.cache)
