"""Migrate pako 2.1.0's classic DEFLATE kernel to typed ESM, preserving its algorithm."""
from pathlib import Path
import re
import sys

source, dest = map(Path, sys.argv[1:])
lib = source / 'lib/zlib'
def emit(name, code):
    (dest/(name+'.ts')).write_text('// Modified TypeScript edition of pako 2.1.0.\n'+code+'\n')

def load(name):
    return re.sub(r'/\* eslint-(?:disable|enable)[^*]*\*/', '', (lib/(name+'.js')).read_text()).replace("'use strict';",'')

# The stream and state are initialized by deflateInit2 before the first block.
state_fields = dict(strm='ZStream', pending_buf='Uint8Array', window='Uint8Array',
                    prev='Uint16Array',head='Uint16Array',gzhead='GzipHeader',
                    l_desc='TreeDesc',d_desc='TreeDesc',bl_desc='TreeDesc')
stream_fields=dict(input='Uint8Array',output='Uint8Array',state='DeflateState')
def constructor(code, name, fields):
    pattern=r'function '+name+r'\(\) \{(.*?)\n\}'
    def make(m):
        body=re.sub(r'^  this\.(\w+)\s*= null;', lambda a:'  '+a[1]+'!: '+fields[a[1]]+';', m[1],flags=re.M)
        return 'export class '+name+' {'+re.sub(r'^  this\.', '  ',body,flags=re.M)+'\n}'
    return re.sub(pattern,make,code,flags=re.S)

params={'s':'DeflateState','strm':'ZStream','desc':'TreeDesc',
        **dict.fromkeys(['tree','ltree','dtree','bl_count','depth'],'NumericArray'),
        'dictionary':'Uint8Array','head':'GzipHeader','last':'boolean | number'}
def annotate(code, overrides):
    def typed(m):
        names=m[3].strip().split(',')
        if names==['']: return m[0]
        fields=[]
        for word in names:
            key=word.strip()
            fields.append(key+': '+overrides.get((m[2],key),params.get(key,'number')))
        return m[1]+m[2]+' = ('+', '.join(fields)+') =>'
    return re.sub(r'^(const |let )(\w+)\s*=\s*\(([\w, ]*)\)\s*=>',typed,code,flags=re.M)

types = 'type NumericArray = number[] | Uint16Array | Uint8Array;\n'
for name in ['adler32','crc32']:
    text=annotate(load(name),{(name,'buf'):'Uint8Array'})
    emit(name,text.replace('module.exports =','export default'))
emit('messages',load('messages').replace('module.exports =','const messages: Record<number,string> =')+'\nexport default messages;')
emit('constants',load('constants').replace('module.exports =','export default'))
stream = constructor(load('zstream'),'ZStream',stream_fields)
emit('zstream',"import type {DeflateState} from './deflate.js';\n"+stream.replace('module.exports = ZStream;',''))

trees=load('trees')
trees=re.sub(r'function StaticTreeDesc\(.*?\n\}', '''class StaticTreeDesc {
  has_stree: number;
  constructor(public static_tree: number[], public extra_bits: Uint8Array, public extra_base:number, public elems:number, public max_length:number) {
    this.has_stree = static_tree.length;
  }
}''',trees,flags=re.S)
trees=re.sub(r'function TreeDesc\(.*?\n\}', '''export class TreeDesc {
  max_code = 0;
  constructor(public dyn_tree: Uint16Array, public stat_desc: StaticTreeDesc) {}
}''',trees,flags=re.S)
trees=trees.replace('new Array(','new Array<number>(').replace('function zero(buf)', 'function zero(buf:NumericArray)')
trees=re.sub(r'let (static_\w+_desc);',r'let \1: StaticTreeDesc;',trees)
trees=annotate(trees,{})
trees=re.sub(r'^module.exports\.(\w+)\s*=\s*\1;',r'export { \1 };',trees,flags=re.M)
emit('trees',"import type {DeflateState} from './deflate.js';\n"+types+trees)

text=load('deflate')
text=re.sub(r'const (\{[^}]*\}|\w+)\s*=\s*require\(\'\./(\w+)\'\);',
            lambda m: (f"import constants from './constants.js';\nconst {m[1]}=constants;" if m[2]=='constants' else f"import {m[1]} from './{m[2]}.js';"),text)
text=re.sub(r'function Config\(.*?\n\}', '''class Config {
  constructor(public good_length:number, public max_lazy:number, public nice_length:number,
              public max_chain:number, public func:(state:DeflateState,flush:number)=>number) {}
}''',text,flags=re.S)
text=constructor(text,'DeflateState',state_fields)
# Typed array fields are already zero-filled.
text=re.sub(r'^  zero\(this\.\w+\);$', '', text,flags=re.M)
text=text.replace('export class DeflateState {','export class DeflateState {\n  high_water!: number;')
text=text.replace('gzhead!: GzipHeader;', 'gzhead: GzipHeader | null = null;').replace('s.gzhead.', 's.gzhead!.')
text=annotate(text,{('zero','buf'):'NumericArray',('read_buf','buf'):'Uint8Array'})
# deflateEnd invalidates the stream after the library has finished using it.
text=text.replace('strm.state = null;', 'delete (strm as Partial<ZStream>).state;')
text=text[:text.index('module.exports.deflateInit')]+'export {deflateInit2,deflate,deflateEnd};\n'
emit('deflate',"import type {ZStream} from './zstream.js';\nimport type {TreeDesc} from './trees.js';\n"+types+
     'type GzipHeader={text:number,time:number,os:number,extra:Uint8Array,name:string,comment:string,hcrc:number};\n'+text)
