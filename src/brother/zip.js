"use strict";

/**
 * 依存パッケージなしで ZIP ファイルを読むための最小限のリーダー。
 * 圧縮方式は STORED(無圧縮) と DEFLATE のみ対応(.lbx で使われるのはこの2種類)。
 * Node.js 標準の zlib.inflateRawSync が DEFLATE の解凍を担う。
 */

const zlib = require("node:zlib");

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;

function findEndOfCentralDirectory(buffer) {
  const minEocdSize = 22;
  const maxCommentSize = 0xffff;
  const searchFloor = Math.max(0, buffer.length - minEocdSize - maxCommentSize);

  for (let offset = buffer.length - minEocdSize; offset >= searchFloor; offset--) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      return offset;
    }
  }

  throw new Error(
    "ZIPのEnd Of Central Directoryが見つかりません。ファイルが破損しているか、ZIP形式ではありません。"
  );
}

function readCentralDirectoryEntries(buffer) {
  const eocdOffset = findEndOfCentralDirectory(buffer);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let offset = buffer.readUInt32LE(eocdOffset + 16);

  const entries = [];
  for (let i = 0; i < totalEntries; i++) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_DIR_SIGNATURE) {
      throw new Error(`中央ディレクトリのシグネチャが不正です (offset=${offset})`);
    }

    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraFieldLength = buffer.readUInt16LE(offset + 30);
    const fileCommentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const fileName = buffer.toString("utf8", offset + 46, offset + 46 + fileNameLength);

    entries.push({
      fileName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });

    offset += 46 + fileNameLength + extraFieldLength + fileCommentLength;
  }

  return entries;
}

function extractEntryData(buffer, entry) {
  if (buffer.readUInt32LE(entry.localHeaderOffset) !== LOCAL_FILE_SIGNATURE) {
    throw new Error(`ローカルファイルヘッダのシグネチャが不正です: ${entry.fileName}`);
  }

  const fileNameLength = buffer.readUInt16LE(entry.localHeaderOffset + 26);
  const extraFieldLength = buffer.readUInt16LE(entry.localHeaderOffset + 28);
  const dataStart = entry.localHeaderOffset + 30 + fileNameLength + extraFieldLength;
  const compressedData = buffer.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.compressionMethod === 0) {
    return compressedData;
  }
  if (entry.compressionMethod === 8) {
    return zlib.inflateRawSync(compressedData);
  }
  throw new Error(`未対応の圧縮方式です (method=${entry.compressionMethod}): ${entry.fileName}`);
}

/**
 * ZIPファイルの全エントリを読み込む。
 * @param {Buffer} buffer ZIPファイル全体のバイナリ
 * @returns {Map<string, {data: Buffer, compressedSize: number, uncompressedSize: number, compressionMethod: number}>}
 */
function readZip(buffer) {
  const entries = readCentralDirectoryEntries(buffer);
  const files = new Map();

  for (const entry of entries) {
    files.set(entry.fileName, {
      data: extractEntryData(buffer, entry),
      compressedSize: entry.compressedSize,
      uncompressedSize: entry.uncompressedSize,
      compressionMethod: entry.compressionMethod,
    });
  }

  return files;
}

module.exports = { readZip };
