import assert from "node:assert/strict";
import { crc32 } from "node:zlib";

// Store exactly the two verified CLI outputs, in order, with a fixed DOS date.
// No compressor, host metadata, additional manifests or archive rewrites.
export function pair(version, entries) {
  assert.match(version, /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/);
  const names = ["avatcado-zapier-" + version + ".zip", "avatcado-zapier-source-" + version + ".zip"];
  assert.deepEqual(entries.map(entry => entry.name), names);
  const files = [];
  const directory = [];
  let size = 0;
  let indexSize = 0;
  for (const { name, bytes } of entries) {
    assert.ok(Buffer.isBuffer(bytes) && bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50);
    const filename = Buffer.from(name, "ascii");
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(33, 12);
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(filename.length, 26);
    files.push(header, filename, bytes);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(20, 4);
    header.copy(record, 6, 4);
    record.writeUInt32LE(size, 42);
    directory.push(record, filename);
    size += header.length + filename.length + bytes.length;
    indexSize += record.length + filename.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(indexSize, 12);
  end.writeUInt32LE(size, 16);
  assert.ok(size + indexSize + end.length <= 25 * 1024 * 1024);
  return Buffer.concat([...files, ...directory, end]);
}
