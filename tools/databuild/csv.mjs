import { readFile } from 'node:fs/promises';

/** Read an RFC 4180 style table with a unique header and strict row widths. */
export async function readCsv(path) {
  const input = (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closed = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else field += char;
    } else if (char === '"' && field === '' && !closed) {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
      closed = false;
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[index + 1] === '\n') index += 1;
      row.push(field);
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      field = '';
      closed = false;
    } else if (closed || char === '"') {
      throw new Error(`${path}: malformed CSV near character ${index}`);
    } else field += char;
  }
  if (quoted) throw new Error(`${path}: unclosed quoted field`);
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows;
  if (!header || new Set(header).size !== header.length || header.some((key) => !key)) {
    throw new Error(`${path}: missing or duplicate header`);
  }
  return body.map((values, index) => {
    if (values.length !== header.length) {
      throw new Error(`${path}:${index + 2}: expected ${header.length} columns, got ${values.length}`);
    }
    return Object.fromEntries(header.map((key, column) => [key, values[column]]));
  });
}
