"""Translate control flow and immutable affix tables in three pinned Go stemmers."""
import json
from pathlib import Path
import re
import sys

source, dest = map(Path, sys.argv[1:])
for language in ['french','portuguese','spanish']:
    text=(source/language/(language+'_stemmer.go')).read_text()
    text=text[text.index('var A_0'):]
    def table(match):
        rows=[]
        for line in match[2].strip().splitlines():
            item=re.fullmatch(r'\s*\{Str: ("(?:[^"\\]|\\.)*"), A: -?\d+, B: (-?\d+), F: nil\},',line)
            if not item: raise ValueError(line)
            rows.append([json.loads(item[1]),int(item[2])])
        rows.sort(key=lambda r:-len(r[0]))
        return f'const {match[1]}:Rule[] = '+json.dumps(rows,ensure_ascii=False)+';'
    text=re.sub(r'var (A_\d+) = \[\]\*snowballRuntime.Among\{(.*?)\n\}',table,text,flags=re.S)
    text=re.sub(r'var (G_\w+) = \[\]byte\{([^}]+)\}',r'const \1 = [\2];',text)
    text=re.sub(r'type Context struct \{(.*?)\n\}',lambda m:'type Context={'+re.sub(r'(\w+) int',r'\1:number;',m[1])+'};',text,flags=re.S)
    text=text.replace('env *snowballRuntime.Env','env: Env').replace(', ctx interface{}',', context:Context')
    text=re.sub(r'func (\w+)\(([^)]*)\) bool \{',r'function \1(\2):boolean {',text)
    text=text.replace('function Stem(', 'export function Stem(')
    text=text.replace('context := ctx.(*Context)','').replace('_ = context','').replace('= &Context{','= {')
    text=re.sub(r'var (\w+) int32',r'let \1 = 0;',text)
    text=re.sub(r'for range \[(\d+)\]struct\{\}\{\} \{',r'for(let repeat=0;repeat<\1;repeat++){',text)
    text=text.replace('var ', 'let ').replace('for {','while (true) {')
    text=re.sub(r'\bif (.*?) \{',r'if (\1) {',text)
    text=text.replace(' == ',' === ').replace(' != ',' !== ')
    for old,new in {'Cursor':'cursor','LimitBackward':'limit_backward','Limit':'limit','Ket':'ket','Bra':'bra','EqSB':'eq_s_b','EqS':'eq_s','SliceFrom':'slice_from','SliceDel':'slice_del','NextChar()':'cursor++','PrevChar()':'cursor--'}.items():
        text=re.sub(r'env\.'+re.escape(old)+('' if '(' in old else r'\b'),lambda m:'env.'+new,text)
    text=re.sub(r'env\.FindAmong(B?)\((A_\d+), context\)',lambda m:'env.find_among'+('_b' if m[1] else '')+'('+m[2]+')',text)
    text=re.sub(r'env\.(In|Out)Grouping(B?)\((G_\w+), (\d+), (\d+)\)',lambda m:f'env.groupBits({m[3]},{m[4]},{m[5]},{str(bool(m[2])).lower()},{str(m[1]=="In").lower()})',text)
    notice=(source/'COPYING').read_text()
    (dest/(language+'.ts')).write_text('/* Adapted from blevesearch/snowballstem v0.9.0.\n'+notice.replace('*/','* /')+'\n*/\nimport {Env} from "./env.js";\nimport type {Rule} from "./runtime.js";\n'+text)
