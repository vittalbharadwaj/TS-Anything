import { gunzipSync } from 'node:zlib';

type Field = number | Buffer;

function varint(buffer: Buffer, start: number) {
  let value = 0;
  let factor = 1;
  let offset = start;
  while (offset < buffer.length && factor < 2 ** 70) {
    const byte = buffer[offset++];
    if (byte === undefined) break;
    value += (byte & 127) * factor;
    if (!(byte & 128)) return { value, offset };
    factor *= 128;
  }
  throw new Error('Invalid varint in Go CPU profile');
}

function fields(buffer: Buffer) {
  const table = new Map<number, Field[]>();
  let offset = 0;
  while (offset < buffer.length) {
    const key = varint(buffer, offset);
    offset = key.offset;
    const field = Math.floor(key.value / 8);
    const wire = key.value % 8;
    let value: Field;
    if (wire === 0) {
      const part = varint(buffer, offset);
      value = part.value;
      offset = part.offset;
    } else if (wire === 2) {
      const part = varint(buffer, offset);
      offset = part.offset + part.value;
      value = buffer.subarray(part.offset, offset);
    } else if (wire === 1 || wire === 5) {
      const end = offset + (wire === 1 ? 8 : 4);
      value = buffer.subarray(offset, end);
      offset = end;
    } else {
      throw new Error(`Unknown Go CPU profile wire type: ${wire}`);
    }
    if (offset > buffer.length) throw new Error('Truncated Go CPU profile');
    const entries = table.get(field) ?? [];
    entries.push(value);
    table.set(field, entries);
  }
  return table;
}

function messages(table: Map<number, Field[]>, key: number) {
  return (table.get(key) ?? []).filter(Buffer.isBuffer).map(fields);
}

function numbers(table: Map<number, Field[]>, key: number) {
  return (table.get(key) ?? []).flatMap((field) => {
    if (typeof field === 'number') return [field];
    const result: number[] = [];
    let offset = 0;
    while (offset < field.length) {
      const part = varint(field, offset);
      offset = part.offset;
      result.push(part.value);
    }
    return result;
  });
}

export function goCpuHits(profile: Buffer) {
  const table = fields(
    gunzipSync(profile, { maxOutputLength: 64 * 1024 * 1024 }),
  );
  const strings = (table.get(6) ?? [])
    .filter(Buffer.isBuffer)
    .map((value) => value.toString());
  const valueTypes = messages(table, 1).map((type) => ({
    name: strings[numbers(type, 1)[0] ?? 0],
    unit: strings[numbers(type, 2)[0] ?? 0],
  }));
  const cpuIndex = valueTypes.findIndex(
    (type) => type.name === 'cpu' && type.unit === 'nanoseconds',
  );
  const countIndex = valueTypes.findIndex((type) => type.name === 'samples');
  if (cpuIndex < 0)
    throw new Error('Go workload did not produce a CPU profile');
  const functions = new Map(
    messages(table, 5).map((fn) => [
      numbers(fn, 1)[0],
      {
        qualified: strings[numbers(fn, 2)[0] ?? 0],
        file: strings[numbers(fn, 4)[0] ?? 0],
      },
    ]),
  );
  const locations = new Map(
    messages(table, 4).map((location) => {
      const line = messages(location, 4)[0];
      return [
        numbers(location, 1)[0],
        line ? numbers(line, 1)[0] : undefined,
      ] as const;
    }),
  );
  return messages(table, 2).flatMap((sample) => {
    const id = numbers(sample, 1)[0];
    const fn = id === undefined ? undefined : functions.get(locations.get(id));
    if (!fn?.qualified || !fn.file) return [];
    const values = numbers(sample, 2);
    return [
      {
        file: fn.file,
        name: fn.qualified.split('.').at(-1) ?? fn.qualified,
        selfMs: (values[cpuIndex] ?? 0) / 1_000_000,
        samples: values[countIndex] ?? 0,
      },
    ];
  });
}
