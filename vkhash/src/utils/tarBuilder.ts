import type { ProjectFile } from '../data/cppProject';

const BLOCK_SIZE = 512;

function writeString(buf: Uint8Array, offset: number, str: string, maxLen: number): void {
  const bytes = new TextEncoder().encode(str);
  const len = Math.min(bytes.length, maxLen);
  for (let i = 0; i < len; i++) {
    buf[offset + i] = bytes[i];
  }
}

function writeOctal(buf: Uint8Array, offset: number, value: number, width: number): void {
  const octal = value.toString(8).padStart(width - 1, '0');
  writeString(buf, offset, octal, width - 1);
  buf[offset + width - 1] = 0;
}

/**
 * Generates a standard POSIX USTAR .tar archive completely locally in-browser
 * so the user can extract directly on Linux via: tar -xvf vkhash-linux-cpp.tar
 */
export function buildTarArchive(rootDir: string, files: ProjectFile[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const mtime = Math.floor(Date.now() / 1000);

  if (!rootDir || rootDir.includes('..') || rootDir.startsWith('/') || rootDir.includes('\0')) {
    throw new Error('Invalid archive root directory');
  }

  for (const file of files) {
    if (
      !file.path ||
      file.path.startsWith('/') ||
      file.path.includes('\0') ||
      file.path.split('/').some((seg) => seg === '..' || seg === '.')
    ) {
      throw new Error(`Unsafe archive entry path rejected: ${file.path}`);
    }
    const fullName = `${rootDir}/${file.path}`;
    if (encoder.encode(fullName).length > 100) {
      throw new Error(`Archive entry path exceeds USTAR 100-byte limit: ${fullName}`);
    }
    const contentBytes = encoder.encode(file.content);
    const header = new Uint8Array(BLOCK_SIZE);

    writeString(header, 0, fullName, 100);
    writeOctal(header, 100, file.executable ? 0o755 : 0o644, 8);
    writeOctal(header, 108, 1000, 8); // uid
    writeOctal(header, 116, 1000, 8); // gid
    writeOctal(header, 124, contentBytes.length, 12);
    writeOctal(header, 136, mtime, 12);

    // Fill checksum field with spaces prior to calculation
    for (let i = 148; i < 156; i++) {
      header[i] = 0x20;
    }

    header[156] = 0x30; // '0' regular file
    writeString(header, 257, 'ustar', 6);
    header[262] = 0;
    writeString(header, 263, '00', 2);
    writeString(header, 265, 'developer', 32);
    writeString(header, 297, 'developer', 32);

    let checksum = 0;
    for (let i = 0; i < BLOCK_SIZE; i++) {
      checksum += header[i];
    }
    const chkStr = checksum.toString(8).padStart(6, '0');
    writeString(header, 148, chkStr, 6);
    header[154] = 0;
    header[155] = 0x20;

    chunks.push(header);
    chunks.push(contentBytes);

    const remainder = contentBytes.length % BLOCK_SIZE;
    if (remainder !== 0) {
      chunks.push(new Uint8Array(BLOCK_SIZE - remainder));
    }
  }

  // Two 512-byte zero blocks mark end-of-archive in POSIX tar
  chunks.push(new Uint8Array(BLOCK_SIZE * 2));

  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

export interface BinaryTarEntry {
  path: string;
  data: Uint8Array | string;
}

/**
 * Generates a POSIX USTAR .tar archive supporting both binary (e.g. .stl) and UTF-8 text entries.
 */
export function buildBinaryTarArchive(rootDir: string, entries: BinaryTarEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const mtime = Math.floor(Date.now() / 1000);

  if (!rootDir || rootDir.includes('..') || rootDir.startsWith('/') || rootDir.includes('\0')) {
    throw new Error('Invalid archive root directory');
  }

  for (const entry of entries) {
    if (
      !entry.path ||
      entry.path.startsWith('/') ||
      entry.path.includes('\0') ||
      entry.path.split('/').some((seg) => seg === '..' || seg === '.')
    ) {
      throw new Error(`Unsafe archive entry path rejected: ${entry.path}`);
    }
    const fullName = `${rootDir}/${entry.path}`;
    if (encoder.encode(fullName).length > 100) {
      throw new Error(`Archive entry path exceeds USTAR 100-byte limit: ${fullName}`);
    }
    const contentBytes = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const header = new Uint8Array(BLOCK_SIZE);

    writeString(header, 0, fullName, 100);
    writeOctal(header, 100, 0o644, 8);
    writeOctal(header, 108, 1000, 8);
    writeOctal(header, 116, 1000, 8);
    writeOctal(header, 124, contentBytes.length, 12);
    writeOctal(header, 136, mtime, 12);

    for (let i = 148; i < 156; i++) {
      header[i] = 0x20;
    }

    header[156] = 0x30;
    writeString(header, 257, 'ustar', 6);
    header[262] = 0;
    writeString(header, 263, '00', 2);
    writeString(header, 265, 'developer', 32);
    writeString(header, 297, 'developer', 32);

    let checksum = 0;
    for (let i = 0; i < BLOCK_SIZE; i++) {
      checksum += header[i];
    }
    const chkStr = checksum.toString(8).padStart(6, '0');
    writeString(header, 148, chkStr, 6);
    header[154] = 0;
    header[155] = 0x20;

    chunks.push(header);
    chunks.push(contentBytes);

    const remainder = contentBytes.length % BLOCK_SIZE;
    if (remainder !== 0) {
      chunks.push(new Uint8Array(BLOCK_SIZE - remainder));
    }
  }

  chunks.push(new Uint8Array(BLOCK_SIZE * 2));

  const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  return output;
}

export function triggerFileDownload(filename: string, content: Uint8Array | string, mime: string): void {
  const blobPart =
    typeof content === 'string'
      ? content
      : new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  const blob = new Blob([blobPart as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
