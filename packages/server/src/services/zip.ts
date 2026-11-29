/**
 * Zip files for the backups, written and read with Node's zlib only. Large files (the database) are deflated and
 * photos, which are JPEG already, are stored as they are. No zip64: a backup stays under 4 GB and 65,535 files.
 */
import { open, type FileHandle } from 'node:fs/promises';
import { promisify } from 'node:util';
import { deflateRaw, inflateRaw } from 'node:zlib';

const deflate = promisify(deflateRaw);
const inflate = promisify(inflateRaw);

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
const UTF8_NAMES = 0x0800;
const LIMIT = 0xffffffff;

export class ZipFormatError extends Error {
  override name = 'ZipFormatError';
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The date and time in the MS-DOS form zip uses, in local time. */
function dosDateTime(when: Date): { date: number; time: number } {
  const year = Math.max(when.getFullYear(), 1980);
  return {
    date: ((year - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | Math.floor(when.getSeconds() / 2),
  };
}

interface WrittenEntry {
  name: Buffer;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
  date: number;
  time: number;
}

export class ZipWriter {
  private readonly entries: WrittenEntry[] = [];
  private offset = 0;

  private constructor(private readonly file: FileHandle) {}

  /** Starts a new zip file; fails if the file already exists. */
  static async create(path: string): Promise<ZipWriter> {
    return new ZipWriter(await open(path, 'wx'));
  }

  async add(name: string, data: Buffer, options: { compress: boolean; when?: Date }): Promise<void> {
    const crc = crc32(data);
    let body = data;
    let method = 0;
    if (options.compress) {
      const packed = await deflate(data, { level: 6 });
      if (packed.length < data.length) {
        body = packed;
        method = 8;
      }
    }
    const nameBytes = Buffer.from(name, 'utf8');
    if (this.entries.length >= 0xffff) throw new Error('The backup has too many files.');
    if (this.offset + 30 + nameBytes.length + body.length > LIMIT || data.length > LIMIT) throw new Error('The backup would be larger than 4 GB.');
    const { date, time } = dosDateTime(options.when ?? new Date());
    const header = Buffer.alloc(30);
    header.writeUInt32LE(LOCAL_HEADER, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(UTF8_NAMES, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    header.writeUInt16LE(0, 28);
    await this.write(Buffer.concat([header, nameBytes]));
    await this.write(body);
    this.entries.push({ name: nameBytes, method, crc, compressed: body.length, size: data.length, offset: this.offset, date, time });
    this.offset += 30 + nameBytes.length + body.length;
  }

  /** Writes the central directory, flushes the file to disk and closes it. */
  async close(): Promise<void> {
    const start = this.offset;
    const parts: Buffer[] = [];
    for (const entry of this.entries) {
      const header = Buffer.alloc(46);
      header.writeUInt32LE(CENTRAL_HEADER, 0);
      header.writeUInt16LE(20, 4);
      header.writeUInt16LE(20, 6);
      header.writeUInt16LE(UTF8_NAMES, 8);
      header.writeUInt16LE(entry.method, 10);
      header.writeUInt16LE(entry.time, 12);
      header.writeUInt16LE(entry.date, 14);
      header.writeUInt32LE(entry.crc, 16);
      header.writeUInt32LE(entry.compressed, 20);
      header.writeUInt32LE(entry.size, 24);
      header.writeUInt16LE(entry.name.length, 28);
      header.writeUInt32LE(entry.offset, 42);
      parts.push(header, entry.name);
    }
    const central = Buffer.concat(parts);
    if (start + central.length > LIMIT) throw new Error('The backup would be larger than 4 GB.');
    const end = Buffer.alloc(22);
    end.writeUInt32LE(END_OF_CENTRAL, 0);
    end.writeUInt16LE(this.entries.length, 8);
    end.writeUInt16LE(this.entries.length, 10);
    end.writeUInt32LE(central.length, 12);
    end.writeUInt32LE(start, 16);
    await this.write(Buffer.concat([central, end]));
    await this.file.sync();
    await this.file.close();
  }

  /** Closes the file after a failure; the caller deletes it. */
  async abort(): Promise<void> {
    await this.file.close().catch(() => undefined);
  }

  private async write(data: Buffer): Promise<void> {
    let done = 0;
    while (done < data.length) {
      const { bytesWritten } = await this.file.write(data, done, data.length - done);
      done += bytesWritten;
    }
  }
}

export interface ZipEntry {
  name: string;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

export class ZipReader {
  private constructor(
    private readonly file: FileHandle,
    private readonly fileSize: number,
    readonly entries: ZipEntry[],
  ) {}

  /** Opens a zip file and reads its list of files; throws ZipFormatError if it isn't one. */
  static async open(path: string): Promise<ZipReader> {
    const file = await open(path, 'r');
    try {
      const { size } = await file.stat();
      const tailLength = Math.min(size, 22 + 0xffff);
      if (tailLength < 22) throw new ZipFormatError('The file is too short to be a zip file.');
      const tail = await readAt(file, size - tailLength, tailLength);
      let at = -1;
      for (let i = tail.length - 22; i >= 0; i -= 1) {
        if (tail.readUInt32LE(i) === END_OF_CENTRAL) {
          at = i;
          break;
        }
      }
      if (at < 0) throw new ZipFormatError('The file is not a zip file.');
      const count = tail.readUInt16LE(at + 10);
      const centralSize = tail.readUInt32LE(at + 12);
      const centralStart = tail.readUInt32LE(at + 16);
      if (centralStart + centralSize > size) throw new ZipFormatError('The zip file is cut short.');
      const central = await readAt(file, centralStart, centralSize);
      const entries: ZipEntry[] = [];
      let pos = 0;
      for (let index = 0; index < count; index += 1) {
        if (pos + 46 > central.length || central.readUInt32LE(pos) !== CENTRAL_HEADER) throw new ZipFormatError('The zip file is damaged.');
        const nameLength = central.readUInt16LE(pos + 28);
        const extraLength = central.readUInt16LE(pos + 30);
        const commentLength = central.readUInt16LE(pos + 32);
        entries.push({
          name: central.toString('utf8', pos + 46, pos + 46 + nameLength),
          method: central.readUInt16LE(pos + 10),
          crc: central.readUInt32LE(pos + 16),
          compressedSize: central.readUInt32LE(pos + 20),
          size: central.readUInt32LE(pos + 24),
          offset: central.readUInt32LE(pos + 42),
        });
        pos += 46 + nameLength + extraLength + commentLength;
      }
      return new ZipReader(file, size, entries);
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  find(name: string): ZipEntry | undefined {
    return this.entries.find((entry) => entry.name === name);
  }

  /** Reads one file out of the zip, checking its size and checksum. */
  async read(entry: ZipEntry): Promise<Buffer> {
    const header = await readAt(this.file, entry.offset, 30);
    if (header.readUInt32LE(0) !== LOCAL_HEADER) throw new ZipFormatError(`The zip file is damaged at ${entry.name}.`);
    const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
    if (start + entry.compressedSize > this.fileSize) throw new ZipFormatError(`The zip file is cut short at ${entry.name}.`);
    const body = await readAt(this.file, start, entry.compressedSize);
    let data: Buffer;
    if (entry.method === 0) data = body;
    else if (entry.method === 8) {
      try {
        data = await inflate(body, { maxOutputLength: Math.max(entry.size, 1) });
      } catch {
        throw new ZipFormatError(`The zip file is damaged at ${entry.name}.`);
      }
    } else throw new ZipFormatError(`${entry.name} is packed in a way Sales Manager doesn't read.`);
    if (data.length !== entry.size || crc32(data) !== entry.crc) throw new ZipFormatError(`The zip file is damaged at ${entry.name}.`);
    return data;
  }

  async close(): Promise<void> {
    await this.file.close();
  }
}

async function readAt(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await file.read(buffer, done, length - done, position + done);
    if (bytesRead === 0) throw new ZipFormatError('The zip file is cut short.');
    done += bytesRead;
  }
  return buffer;
}
