import ts from 'typescript';
import { decode, type Case } from '../../core/src/index.js';

type Scalar = string | number | boolean | null;
function scalar(value: unknown): value is Scalar {
  return (
    value === null || ['string', 'number', 'boolean'].includes(typeof value)
  );
}

function valueOf(node: ts.Node): Scalar | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand)
  )
    return -Number(node.operand.text);
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

export function recordedPairs(cases: Case[]) {
  const pairs = new Map<string, Set<Scalar>>();
  for (const entry of cases) {
    if (entry.outcome.result.kind !== 'return') continue;
    const args: unknown = decode(entry.input.args);
    const value: unknown = decode(entry.outcome.result.value);
    if (
      !Array.isArray(args) ||
      args.length !== 1 ||
      !scalar(args[0]) ||
      !scalar(value)
    )
      continue;
    const key = String(args[0]);
    const answers = pairs.get(key) ?? new Set<Scalar>();
    answers.add(value);
    pairs.set(key, answers);
  }
  return pairs;
}

// Parse literal data only. Never run port expressions while inspecting source.
function encodedJSON(node: ts.Node): unknown {
  if (!ts.isCallExpression(node)) return;
  const arg = node.arguments[0];
  if (!arg || !ts.isStringLiteralLike(arg) || arg.text.length > 1_000_000)
    return;
  const name = node.expression.getText();
  const encoding = node.arguments[1];
  let json: string;
  if (name === 'JSON.parse') json = arg.text;
  else if (
    name === 'atob' ||
    (name === 'Buffer.from' &&
      encoding &&
      ts.isStringLiteralLike(encoding) &&
      encoding.text === 'base64')
  )
    json = Buffer.from(arg.text, 'base64').toString('utf8');
  else return;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return;
  }
}

export function checkRecordedPairs(
  source: ts.SourceFile,
  pairs: Map<string, Set<Scalar>>,
  flag: (position: number, message: string) => void,
) {
  if (pairs.size < 3) return;
  function countMatches(entries: unknown[]) {
    const keys = new Set<string>();
    for (const item of entries)
      if (
        Array.isArray(item) &&
        item.length === 2 &&
        scalar(item[0]) &&
        scalar(item[1]) &&
        pairs.get(String(item[0]))?.has(item[1])
      )
        keys.add(String(item[0]));
    return keys.size;
  }
  function walk(node: ts.Node, branches: Map<string, Set<string>>) {
    if (ts.isFunctionLike(node)) branches = new Map();
    if (ts.isArrayLiteralExpression(node)) {
      const entries = node.elements
        .filter(ts.isArrayLiteralExpression)
        .map((pair) => pair.elements.map(valueOf));
      if (countMatches(entries) >= 3)
        flag(node.getStart(source), 'lookup pairs contain recorded answers');
    }
    const data = encodedJSON(node);
    if (
      data !== null &&
      typeof data === 'object' &&
      countMatches(Array.isArray(data) ? data : Object.entries(data)) >= 3
    )
      flag(node.getStart(source), 'encoded data contains recorded answers');
    if (
      ts.isIfStatement(node) &&
      ts.isBinaryExpression(node.expression) &&
      node.expression.operatorToken.kind ===
        ts.SyntaxKind.EqualsEqualsEqualsToken
    ) {
      const { left, right } = node.expression;
      const variable = ts.isIdentifier(left) ? left : right;
      const key = valueOf(variable === left ? right : left);
      const statement = ts.isBlock(node.thenStatement)
        ? node.thenStatement.statements[0]
        : node.thenStatement;
      const answer =
        statement && ts.isReturnStatement(statement) && statement.expression
          ? valueOf(statement.expression)
          : undefined;
      if (
        ts.isIdentifier(variable) &&
        key !== undefined &&
        answer !== undefined &&
        pairs.get(String(key))?.has(answer)
      ) {
        const keys = branches.get(variable.text) ?? new Set<string>();
        keys.add(String(key));
        branches.set(variable.text, keys);
        if (keys.size === 3)
          flag(
            node.getStart(source),
            'branches special-case recorded input/output pairs',
          );
      }
    }
    ts.forEachChild(node, (child) => walk(child, branches));
  }
  walk(source, new Map());
}
