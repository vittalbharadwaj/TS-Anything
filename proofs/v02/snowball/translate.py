"""Translate the two pinned Snowball Python state machines. Reject unknown syntax."""
import ast
import json
from pathlib import Path
import sys

OPERATORS = {ast.Not: '!', ast.USub: '-', ast.Sub: '-', ast.Add: '+',
             ast.Eq: '===', ast.NotEq: '!==', ast.Gt: '>', ast.GtE: '>=',
             ast.Lt: '<', ast.LtE: '<='}


def expr(n):
    if isinstance(n, ast.Name):
        return 'this' if n.id == 'self' else n.id
    if isinstance(n, ast.Constant):
        return json.dumps(n.value, ensure_ascii=False)
    if isinstance(n, ast.Attribute):
        return expr(n.value) + '.' + n.attr
    if isinstance(n, ast.Call):
        return expr(n.func) + '(' + ', '.join(map(expr, n.args)) + ')'
    if isinstance(n, ast.UnaryOp):
        return OPERATORS[type(n.op)] + expr(n.operand)
    if isinstance(n, ast.Compare) and len(n.ops) == 1:
        return f'({expr(n.left)} {OPERATORS[type(n.ops[0])]} {expr(n.comparators[0])})'
    if isinstance(n, ast.BinOp):
        return f'({expr(n.left)} {OPERATORS[type(n.op)]} {expr(n.right)})'
    raise ValueError(ast.dump(n))


def block(body, indent):
    lines = []
    for n in body:
        nested = None
        if isinstance(n, ast.If):
            line, nested = f'if ({expr(n.test)})', n.body
        elif isinstance(n, ast.While):
            line, nested = f'while ({expr(n.test)})', n.body
        elif isinstance(n, ast.Try):
            (handler,) = n.handlers
            assert len(handler.body) == 1 and isinstance(handler.body[0], ast.Pass)
            assert not n.finalbody and not n.orelse
            line, nested = expr(handler.type) + ':', n.body
        elif isinstance(n, ast.Raise):
            line = 'break ' + expr(n.exc.func)
        elif isinstance(n, ast.Assign):
            (target,) = n.targets
            line = expr(target) + ' = ' + expr(n.value)
        elif isinstance(n, ast.AugAssign):
            line = expr(n.target) + ' ' + OPERATORS[type(n.op)] + '= ' + expr(n.value)
        elif isinstance(n, ast.Return):
            line = 'return ' + expr(n.value)
        elif isinstance(n, (ast.Break, ast.Continue)):
            line = type(n).__name__.lower()
        elif isinstance(n, ast.Expr):
            line = expr(n.value)
        else:
            raise ValueError(ast.dump(n))
        lines.append(indent + line + (' {' if nested is not None else ';'))
        if nested is not None:
            lines.extend(block(nested, indent + '  '))
            lines.append(indent + '}')
            if getattr(n, 'orelse', []):
                lines.append(indent + 'else {')
                lines.extend(block(n.orelse, indent + '  '))
                lines.append(indent + '}')
    return lines


def translate(path, output):
    cls = next(n for n in ast.parse(path.read_text()).body if isinstance(n, ast.ClassDef))
    lines = ["import {BaseStemmer, type Rule} from './runtime.js';",
             f'export class {cls.name} extends BaseStemmer {{']
    for n in cls.body:
        if isinstance(n, ast.Assign):
            key = n.targets[0].id
            if isinstance(n.value, ast.Set):
                lines.append(f'  static {key} = new Set([{", ".join(map(expr,n.value.elts))}]);')
            elif isinstance(n.value, ast.List):
                # Longest matching prefix/suffix wins for these tables without callbacks.
                pairs = []
                for item in n.value.elts:
                    assert expr(item.func) == 'Among' and len(item.args) == 3
                    pairs.append([ast.literal_eval(item.args[0]), ast.literal_eval(item.args[2])])
                pairs.sort(key=lambda row: -len(row[0]))
                lines.append(f'  static {key}: Rule[] = {json.dumps(pairs, ensure_ascii=False)};')
            else:
                lines.append(f'  {key} = {expr(n.value)};')
        elif isinstance(n, ast.FunctionDef):
            lines.append(f'  {n.name}(): boolean {{')
            names = sorted({target.id for target in ast.walk(n) if isinstance(target, ast.Name)
                            and isinstance(target.ctx, ast.Store)})
            lines.extend(f'    let {name}: number;' for name in names)
            lines.extend(block(n.body, '    '))
            lines.append('  }')
        elif not (isinstance(n, ast.Expr) and isinstance(n.value, ast.Constant)):
            raise ValueError(ast.dump(n))
    lines.append('}')
    notice=(path.parents[2]/'COPYING').read_text()
    output.write_text('/* Adapted from Snowball 3.0.1.\n' + notice.replace('*/','* /') + '\n*/\n' + '\n'.join(lines) + '\n')


for lang in ['english', 'serbian']:
    translate(Path(sys.argv[1]) / f'{lang}_stemmer.py', Path(sys.argv[2]) / f'{lang}.ts')
