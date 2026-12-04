// "Download all" as one zip, streamed straight from storage. Files are stored
// as they are (photos and videos don't shrink), and each file's CRC-32 was
// worked out by the browser that uploaded it, so the Worker never reads the
// files: it writes the zip's headers and pipes each file through. The size is
// known before the first byte, so browsers show real progress.

export interface ZipEntry {
  /** Path inside the zip, e.g. "Photos/IMG_0001.jpg". */
  name: string;
  size: number;
  crc32: number;
  date: Date;
  /** Returns the file's bytes. */
  open: () => Promise<ReadableStream<Uint8Array> | null>;
}

const MAX32 = 0xffffffff;
const encoder = new TextEncoder();

interface Planned extends ZipEntry {
  nameBytes: Uint8Array;
  offset: number;
  zip64: boolean;
}

function dosTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

class Writer {
  bytes: Uint8Array;
  view: DataView;
  at = 0;
  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.view = new DataView(this.bytes.buffer);
  }
  u16(n: number) {
    this.view.setUint16(this.at, n, true);
    this.at += 2;
  }
  u32(n: number) {
    this.view.setUint32(this.at, n >>> 0, true);
    this.at += 4;
  }
  u64(n: number) {
    this.view.setBigUint64(this.at, BigInt(n), true);
    this.at += 8;
  }
  raw(b: Uint8Array) {
    this.bytes.set(b, this.at);
    this.at += b.length;
  }
}

function localHeader(e: Planned): Uint8Array {
  const big = e.size >= MAX32;
  const extra = big ? 20 : 0;
  const w = new Writer(30 + e.nameBytes.length + extra);
  const { time, date } = dosTime(e.date);
  w.u32(0x04034b50);
  w.u16(big ? 45 : 20);
  w.u16(0x0800); // names are UTF-8
  w.u16(0); // stored
  w.u16(time);
  w.u16(date);
  w.u32(e.crc32);
  w.u32(big ? MAX32 : e.size);
  w.u32(big ? MAX32 : e.size);
  w.u16(e.nameBytes.length);
  w.u16(extra);
  w.raw(e.nameBytes);
  if (big) {
    w.u16(0x0001);
    w.u16(16);
    w.u64(e.size);
    w.u64(e.size);
  }
  return w.bytes;
}

function localHeaderLength(e: { nameBytes: Uint8Array; size: number }): number {
  return 30 + e.nameBytes.length + (e.size >= MAX32 ? 20 : 0);
}

function centralHeader(e: Planned): Uint8Array {
  const bigSize = e.size >= MAX32;
  const bigOffset = e.offset >= MAX32;
  const extraData = (bigSize ? 16 : 0) + (bigOffset ? 8 : 0);
  const extra = extraData ? 4 + extraData : 0;
  const w = new Writer(46 + e.nameBytes.length + extra);
  const { time, date } = dosTime(e.date);
  const needed = bigSize || bigOffset ? 45 : 20;
  w.u32(0x02014b50);
  w.u16((3 << 8) | needed); // made by: Unix
  w.u16(needed);
  w.u16(0x0800);
  w.u16(0);
  w.u16(time);
  w.u16(date);
  w.u32(e.crc32);
  w.u32(bigSize ? MAX32 : e.size);
  w.u32(bigSize ? MAX32 : e.size);
  w.u16(e.nameBytes.length);
  w.u16(extra);
  w.u16(0); // comment
  w.u16(0); // disk
  w.u16(0); // internal attributes
  w.u32((0o100644 << 16) >>> 0); // a plain file, rw-r--r--
  w.u32(bigOffset ? MAX32 : e.offset);
  w.raw(e.nameBytes);
  if (extra) {
    w.u16(0x0001);
    w.u16(extraData);
    if (bigSize) {
      w.u64(e.size);
      w.u64(e.size);
    }
    if (bigOffset) w.u64(e.offset);
  }
  return w.bytes;
}

function centralHeaderLength(e: { nameBytes: Uint8Array; size: number; offset: number }): number {
  const extraData = (e.size >= MAX32 ? 16 : 0) + (e.offset >= MAX32 ? 8 : 0);
  return 46 + e.nameBytes.length + (extraData ? 4 + extraData : 0);
}

function endRecords(count: number, cdOffset: number, cdSize: number, forceZip64: boolean): Uint8Array {
  const zip64 = forceZip64 || count >= 0xffff || cdOffset >= MAX32 || cdSize >= MAX32;
  const w = new Writer((zip64 ? 56 + 20 : 0) + 22);
  if (zip64) {
    const recordOffset = cdOffset + cdSize;
    w.u32(0x06064b50);
    w.u64(44);
    w.u16((3 << 8) | 45);
    w.u16(45);
    w.u32(0);
    w.u32(0);
    w.u64(count);
    w.u64(count);
    w.u64(cdSize);
    w.u64(cdOffset);
    w.u32(0x07064b50);
    w.u32(0);
    w.u64(recordOffset);
    w.u32(1);
  }
  w.u32(0x06054b50);
  w.u16(0);
  w.u16(0);
  w.u16(zip64 ? 0xffff : count);
  w.u16(zip64 ? 0xffff : count);
  w.u32(zip64 ? MAX32 : cdSize);
  w.u32(zip64 ? MAX32 : cdOffset);
  w.u16(0);
  return w.bytes;
}

/** Plans the zip: where each file goes and the total size. */
export function planZip(entries: ZipEntry[], forceZip64 = false) {
  let offset = 0;
  const planned: Planned[] = entries.map((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const p: Planned = { ...entry, nameBytes, offset, zip64: false };
    offset += localHeaderLength(p) + entry.size;
    return p;
  });
  const cdOffset = offset;
  const cdSize = planned.reduce((sum, p) => sum + centralHeaderLength(p), 0);
  const end = endRecords(planned.length, cdOffset, cdSize, forceZip64);
  return { planned, cdOffset, cdSize, end, length: cdOffset + cdSize + end.length };
}

/** Writes the zip into `writable`. Rejects if a file is missing or the wrong size. */
export async function writeZip(plan: ReturnType<typeof planZip>, writable: WritableStream<Uint8Array>): Promise<void> {
  let writer = writable.getWriter();
  try {
    for (const entry of plan.planned) {
      await writer.write(localHeader(entry));
      const body = await entry.open();
      if (!body) throw new Error(`Missing file: ${entry.name}`);
      writer.releaseLock();
      await body.pipeTo(writable, { preventClose: true });
      writer = writable.getWriter();
    }
    const central = new Uint8Array(plan.cdSize);
    let at = 0;
    for (const entry of plan.planned) {
      const header = centralHeader(entry);
      central.set(header, at);
      at += header.length;
    }
    await writer.write(central);
    await writer.write(plan.end);
    await writer.close();
  } catch (error) {
    await writer.abort(error).catch(() => {});
    throw error;
  }
}

/** Makes names unique inside the zip: "IMG_1.jpg", "IMG_1 (2).jpg". */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const key = name.toLowerCase();
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    if (!count) return name;
    const dot = name.lastIndexOf(".");
    const slash = name.lastIndexOf("/");
    const renamed = dot > slash + 1 ? `${name.slice(0, dot)} (${count + 1})${name.slice(dot)}` : `${name} (${count + 1})`;
    seen.set(renamed.toLowerCase(), 1);
    return renamed;
  });
}
