import { readFile, readdir } from 'node:fs/promises';
import { relative, sep } from 'node:path';

const summary = JSON.parse(
  await readFile('coverage/coverage-summary.json', 'utf8'),
);
const metrics = ['lines', 'branches', 'functions', 'statements'];
console.log('Package | ' + metrics.join(' | '));
for (const pkg of (await readdir('packages')).sort()) {
  const rows = Object.entries(summary).filter(
    ([path]) => relative('packages', path).split(sep)[0] === pkg,
  );
  if (!rows.length) throw new Error('No coverage data for ' + pkg);
  console.log(
    [
      pkg,
      ...metrics.map((key) => {
        const covered = rows.reduce(
          (count, [, entry]) => count + entry[key].covered,
          0,
        );
        const total = rows.reduce(
          (count, [, entry]) => count + entry[key].total,
          0,
        );
        return total
          ? (Math.floor((10000 * covered) / total) / 100).toFixed(2) +
              '% (' +
              covered +
              '/' +
              total +
              ')'
          : 'n/a';
      }),
    ].join(' | '),
  );
}
