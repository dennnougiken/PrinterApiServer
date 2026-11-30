"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const iconv = require("iconv-lite");
const { renderReceiptCommand } = require("./render");

/**
 * ReceiptLine 記法の印刷データを USB 接続(Windows ローカル共有プリンタ経由)のサーマルプリンタへ送信する。
 * 前提: プリンタが Windows にプリンターとして追加済みで、ローカル共有(共有名 = shareName)が有効なこと。
 *   Set-Printer -Name "<プリンタ名>" -Shared $true -ShareName "<共有名>"
 * @param {string} data ReceiptLine 記法の印刷データ
 * @param {object} opts
 * @param {string} opts.shareName Windows のプリンタ共有名
 * @param {object} [opts.profile] レンダリングプロファイルの上書き
 * @returns {Promise<void>}
 */
function printUsb(data, { shareName, profile = {} } = {}) {
  if (!shareName) {
    return Promise.reject(new Error("プリンタの共有名(shareName)が指定されていません。"));
  }
  const command = renderReceiptCommand(data, profile);
  const tmpFile = path.join(os.tmpdir(), `receiptline-${crypto.randomUUID()}.prn`);
  fs.writeFileSync(tmpFile, command, "binary");

  const dest = `\\\\localhost\\${shareName}`;

  return new Promise((resolve, reject) => {
    // cmd.exe の出力は日本語 Windows では既定で CP932(OEM)なので iconv-lite で変換する。
    execFile("cmd.exe", ["/c", "copy", "/b", tmpFile, dest], { encoding: "buffer" }, (err, stdout, stderr) => {
      fs.unlink(tmpFile, () => {});
      if (err) {
        const message = iconv.decode(stderr, "cp932").trim() || err.message;
        reject(new Error(`${message}(共有名「${shareName}」で共有されているか確認してください)`));
        return;
      }
      resolve();
    });
  });
}

module.exports = { printUsb };
