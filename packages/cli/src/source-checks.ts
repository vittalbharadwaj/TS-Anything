import { readFile } from 'node:fs/promises';
import { relative } from 'node:path';
import ts from 'typescript';
import { decode, type Case } from '../../core/src/index.js';
import { type Project } from './project.js';
import { sourceFiles } from './replay.js';

import { checkRecordedPairs, recordedPairs } from './recorded-pairs.js';

const stub =
  /\b(?:not implemented|unimplemented|implement me|todo|placeholder|stub)\b/i;
const recordingImport = /(?:^|[\\/])(?:cases|gate)\.json$/;
type Primitive = null | string | boolean | number | bigint | undefined;

function literal(node: ts.Node): Primitive {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isBigIntLiteral(node))
    return BigInt(node.text.slice(0, -1).replaceAll('_', ''));
  return undefined;
}

function recordedValues(cases: Case[]): Set<Primitive> {
  const values = new Set<Primitive>();
  const visited = new Set<object>();
  function visit(value: unknown) {
    if (
      (typeof value === 'string' && value.length >= 4) ||
      typeof value === 'number' ||
      typeof value === 'bigint'
    ) {
      values.add(value);
    } else if (
      typeof value === 'object' &&
      value !== null &&
      !visited.has(value)
    ) {
      visited.add(value);
      Object.values(value).forEach(visit);
    }
  }
  for (const entry of cases) {
    if (entry.outcome.result.kind === 'return')
      visit(decode(entry.outcome.result.value));
  }
  return values;
}

export async function checkSource(
  project: Pick<Project, 'dir'>,
  cases: Case[],
): Promise<void> {
  const expected = recordedValues(cases);
  const pairs = recordedPairs(cases);
  const violations = new Set<string>();
  for (const file of await sourceFiles(project)) {
    const text = await readFile(file, 'utf8');
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
    );
    function flag(position: number, message: string) {
      const line = source.getLineAndCharacterOfPosition(position).line + 1;
      violations.add(`${relative(project.dir, file)}:${line} ${message}`);
    }
    const comments = ts.createScanner(
      ts.ScriptTarget.Latest,
      false,
      ts.LanguageVariant.Standard,
      text,
    );
    for (
      let token = comments.scan();
      token !== ts.SyntaxKind.EndOfFileToken;
      token = comments.scan()
    ) {
      if (
        (token === ts.SyntaxKind.SingleLineCommentTrivia ||
          token === ts.SyntaxKind.MultiLineCommentTrivia) &&
        /@ts-(?:ignore|nocheck|expect-error)\b/.test(comments.getTokenText())
      ) {
        flag(
          comments.getTokenStart(),
          'TypeScript suppression comments are forbidden',
        );
      }
    }
    function check(node: ts.Node) {
      if (node.kind === ts.SyntaxKind.AnyKeyword)
        flag(node.getStart(source), 'explicit any is forbidden');
      if (ts.isStringLiteralLike(node) && recordingImport.test(node.text)) {
        flag(
          node.getStart(source),
          'port refers to a recording or gate artifact',
        );
      }
      if (
        ts.isBlock(node) &&
        ts.isFunctionLike(node.parent) &&
        node.statements.length === 0 &&
        !(
          ts.isConstructorDeclaration(node.parent) &&
          node.parent.parameters.some((parameter) =>
            ts.isParameterPropertyDeclaration(parameter, node.parent),
          )
        )
      ) {
        flag(node.getStart(source), 'empty implementation');
      }
      if (
        ts.isThrowStatement(node) &&
        (((ts.isNewExpression(node.expression) ||
          ts.isCallExpression(node.expression)) &&
          node.expression.arguments?.some((arg) => {
            return ts.isTemplateExpression(arg)
              ? [
                  arg.head,
                  ...arg.templateSpans.map((span) => span.literal),
                ].some((part) => stub.test(part.text))
              : ts.isStringLiteralLike(arg) && stub.test(arg.text);
          })) ||
          (ts.isStringLiteralLike(node.expression) &&
            stub.test(node.expression.text)))
      ) {
        flag(node.getStart(source), 'unimplemented stub');
      }
      if (ts.isSwitchStatement(node)) {
        const possibleAnswers = new Set(
          node.caseBlock.clauses
            .flatMap((clause) =>
              clause.statements.flatMap((statement) =>
                ts.isReturnStatement(statement) && statement.expression
                  ? [literal(statement.expression)]
                  : [],
              ),
            )
            .filter((value) => expected.has(value)),
        );
        if (possibleAnswers.size >= 3)
          flag(
            node.getStart(source),
            'switch contains multiple recorded answers',
          );
      }
      if (
        ts.isObjectLiteralExpression(node) ||
        ts.isArrayLiteralExpression(node)
      ) {
        const values = ts.isObjectLiteralExpression(node)
          ? node.properties.flatMap((property) =>
              ts.isPropertyAssignment(property) ? [property.initializer] : [],
            )
          : node.elements;
        const matches = new Set(
          values.map(literal).filter((value) => expected.has(value)),
        );
        if (matches.size >= 3 && matches.size * 2 >= values.length) {
          flag(
            node.getStart(source),
            'lookup table contains multiple recorded answers',
          );
        }
      }
      ts.forEachChild(node, check);
    }
    check(source);
    checkRecordedPairs(source, pairs, flag);
  }
  if (violations.size) throw new Error([...violations].join('\n'));
}
