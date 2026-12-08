import base64
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from run import CLI, HERE, source, dump, execute


def cases(name, n):
    for i in range(n):
        if name == 'base58':
            mode=i%8
            value=bytes(i%5)+hashlib.sha256(str(i).encode()).digest()[:16]
            flags=[[],['-c'],['-d'],['--decode'],['-d','-c'],['--check'],['-d'],['-cd']][mode]
            if mode in [2,3,4,6,7]:
                value=(('1'* (i%3))+format(i,'x').replace('0','z')+('!' if mode==6 else 'A')).encode()
            yield {'kind':'cli','argv':flags,'stdin':base64.b64encode(value).decode()}
        else:
            path='/payload.bin'
            start=i%997
            end=start+1+i//997
            header={'range':[f'bytes={start}-{end}']}
            if i%17==0: header={'range':[f'bytes={1024+i}-']}
            if i%29==0: header={'range':[f'wrong={i}']}
            if i%31==0: path=f'/missing-{i}'
            if i==0: path='/payload.bin';header={}
            # Distinct resource/range observations, including a full GET and HEAD.
            yield dict(kind='http',method='HEAD' if i%7==1 else 'GET',path=path,headers=header)


def run_app(name, scratch, cache, n):
    if n < 101: raise ValueError('Use at least 101 exchanges')
    upstream=scratch/'upstream'
    source(name,upstream,cache)
    unit=scratch/'ts-port'/name
    unit.mkdir(parents=True)
    config={'source':'../../upstream','kind':'cli' if name=='base58' else 'http'}
    if name=='base58':
        config['original']=[sys.executable,'-m','base58']
        entry=upstream/'base58/__main__.py'
    else:
        public=upstream/'public'
        public.mkdir()
        payload=public/'payload.bin'
        payload.write_bytes(bytes(range(256))*4)
        os.utime(payload,(1700000000,1700000000))
        launch="import os,sys,runpy;sys.path.insert(0,os.getcwd());os.chdir('public');sys.argv=['RangeHTTPServer',os.environ['PORT'],'-b','127.0.0.1'];runpy.run_module('RangeHTTPServer',run_name='__main__')"
        config['original']=[sys.executable,'-c',launch]
        config['environment']={'SOURCE_SERVER':'SimpleHTTP/0.6 Python/'+sys.version.split()[0]}
        entry=upstream/'RangeHTTPServer/__main__.py'
    dump(unit/'app.json',config)
    inputs=list(cases(name,n))
    count=len(set(map(json.dumps,inputs)))
    assert count==n,(count,n)
    dump(scratch/'inputs.json',inputs)
    def app(cmd,*args):
        return execute('node',CLI,'app',cmd,unit,*args)
    app('front-door')
    app('record','--inputs',scratch/'inputs.json')
    app('replay')
    shutil.copy(HERE/name/'app.ts',unit/'src/app.ts')
    app('wire','*')
    app('replay')
    for family in ['commands','flags','routes','env','failures','exports']:
        execute('node',CLI,'obligations','attest',unit,family,'--reason',
                'Reviewed the pinned program for the recorded stdin codec or single-file HTTP deployment. See the documented proof scope.')
    app('lift')
    entry.rename(entry.with_suffix('.disabled'))
    if name=='base58':
        result=execute('node',CLI,'app','front-door',unit,'--serve','--',input=b'hello',stdout=subprocess.PIPE)
        assert result.stdout==b'Cn8eVZg'
    else:
        with socket.socket() as s:
            s.bind(('127.0.0.1',0));port=s.getsockname()[1]
        child=subprocess.Popen(['node',str(CLI),'app','front-door',str(unit),'--serve','--port',str(port)])
        try:
            for _ in range(100):
                if child.poll() is not None: raise RuntimeError('Lifted server exited')
                try:
                    with urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{port}/payload.bin',headers={'Range':'bytes=8-15'}),timeout=1) as response:
                        assert response.status==206 and response.read()==bytes(range(8,16))
                    break
                except ConnectionError: time.sleep(.1)
                except urllib.error.URLError: time.sleep(.1)
            else: raise RuntimeError('Lifted server unavailable')
        finally:
            child.terminate();child.wait(timeout=10)
    print('Lifted entry passed with original entry removed', flush=True)
