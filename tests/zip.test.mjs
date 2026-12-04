// Checks the zip writer against Python's zipfile and `unzip -t`, and the
// CRC-32 against zlib's. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 as zlibCrc } from "node:zlib";
import { planZip, writeZip, uniqueNames } from "../worker/zip.ts";
import { crc32 } from "../src/shared/crc32.ts";

function bytes(n, seed) {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    out[i] = x & 0xff;
  }
  return out;
}

async function build(files, forceZip64 = false) {
  const entries = files.map((f) => ({
    name: f.name,
    size: f.data.length,
    crc32: crc32(f.data),
    date: new Date(2026, 4, 8, 10, 30, 0),
    open: async () => new Blob([f.data]).stream(),
  }));
  const plan = planZip(entries, forceZip64);
  const { readable, writable } = new TransformStream();
  const done = writeZip(plan, writable);
  const out = new Uint8Array(await new Response(readable).arrayBuffer());
  await done;
  assert.equal(out.length, plan.length, "size planned matches size written");
  return out;
}

test("crc32 matches zlib, in one go and in pieces", () => {
  for (const n of [0, 1, 7, 8, 9, 1000, 65537]) {
    const data = bytes(n, n + 1);
    assert.equal(crc32(data), zlibCrc(data));
    const half = Math.floor(n / 2);
    assert.equal(crc32(data.subarray(half), crc32(data.subarray(0, half))), zlibCrc(data));
  }
});

for (const forceZip64 of [false, true]) {
  test(`zip opens and checks out${forceZip64 ? " (zip64 end records)" : ""}`, async () => {
    const files = [
      { name: "Photos/IMG_0001.jpg", data: bytes(12345, 1) },
      { name: "Photos/Café ñame.jpg", data: bytes(1, 2) },
      { name: "Videos/clip.mp4", data: bytes(300000, 3) },
      { name: "empty.txt", data: new Uint8Array(0) },
    ];
    const zip = await build(files, forceZip64);
    const dir = mkdtempSync(join(tmpdir(), "zip-"));
    const file = join(dir, "test.zip");
    writeFileSync(file, zip);
    execFileSync("unzip", ["-t", file]);
    const listed = execFileSync("python3", [
      "-I",
      "-c",
      "import sys,zipfile,zlib;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print('\\n'.join(f'{i.filename}|{i.file_size}|{zlib.crc32(z.read(i))}' for i in z.infolist()))",
      file,
    ]).toString().trim().split("\n");
    assert.deepEqual(
      listed,
      files.map((f) => `${f.name}|${f.data.length}|${zlibCrc(f.data)}`),
    );
  });
}

test("unique names inside a zip", () => {
  assert.deepEqual(uniqueNames(["a.jpg", "A.jpg", "a.jpg", "b", "b"]), ["a.jpg", "A (2).jpg", "a (3).jpg", "b", "b (2)"]);
});
