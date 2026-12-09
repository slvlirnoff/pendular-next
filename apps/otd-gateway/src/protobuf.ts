/**
 * Just enough of the protobuf wire format to walk a GTFS-RT message and rewrite parts of it,
 * without a schema compiler: fields are read as (number, wire type, bytes) and written back the
 * same way. Lengths of the messages around a changed one are recomputed on the way out.
 */

/** A field as it is on the wire: for a varint (wire type 0) its encoded bytes, else its payload. */
export type Field = { no: number; wire: number; value: Uint8Array };

/** A varint as a number: exact up to 2^53, which covers keys and lengths. */
export function readVarint(buf: Uint8Array, at: number): [number, number] {
  let v = 0;
  let mul = 1;
  for (let i = at; i < buf.length && i < at + 10; i++) {
    const b = buf[i]!;
    v += (b & 0x7f) * mul;
    if ((b & 0x80) === 0) return [v, i + 1];
    mul *= 128;
  }
  throw new Error(`bad varint at ${at}`);
}

/** The fields of a message, in order. Throws on anything that is not a well-formed message. */
export function readFields(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let at = 0;
  while (at < buf.length) {
    const [key, next] = readVarint(buf, at);
    at = next;
    const no = Math.floor(key / 8);
    const wire = key % 8;
    if (no === 0) throw new Error('field number 0');
    let start = at;
    let end: number;
    if (wire === 0) end = readVarint(buf, at)[1];
    else if (wire === 1) end = at + 8;
    else if (wire === 5) end = at + 4;
    else if (wire === 2) {
      const [len, n] = readVarint(buf, at);
      start = n;
      end = n + len;
    } else throw new Error(`wire type ${wire}`); // groups (3, 4) are not used by GTFS-RT; 6 and 7 do not exist
    if (end > buf.length) throw new Error('truncated field');
    out.push({ no, wire, value: buf.subarray(start, end) });
    at = end;
  }
  return out;
}

export function varint(n: number): Uint8Array {
  const out: number[] = [];
  let x = n;
  while (x >= 0x80) {
    out.push((x % 0x80) | 0x80);
    x = Math.floor(x / 0x80);
  }
  out.push(x);
  return Uint8Array.from(out);
}

export function writeFields(fields: Field[]): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 0;
  for (const f of fields) {
    const head = varint(f.no * 8 + f.wire);
    parts.push(head);
    size += head.length;
    if (f.wire === 2) {
      const len = varint(f.value.length);
      parts.push(len);
      size += len.length;
    }
    parts.push(f.value);
    size += f.value.length;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s);
export const text = (b: Uint8Array): string => new TextDecoder().decode(b);
