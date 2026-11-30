"use strict";

const net = require("node:net");
const { renderReceiptCommand } = require("./render");
const { receiptlineDefaultPort } = require("../../config");

/**
 * ReceiptLine 記法の印刷データを有線 LAN 接続のサーマルプリンタ(TCP RAW ポート)へ送信する。
 * @param {string} data ReceiptLine 記法の印刷データ
 * @param {object} opts
 * @param {string} opts.host プリンタの IP アドレス
 * @param {number} [opts.port=9100]
 * @param {object} [opts.profile] レンダリングプロファイルの上書き
 * @param {number} [opts.timeoutMs=10000]
 * @returns {Promise<void>}
 */
function printLan(data, { host, port = receiptlineDefaultPort, profile = {}, timeoutMs = 10000 } = {}) {
  if (!host) {
    return Promise.reject(new Error("プリンタの IP アドレス(host)が指定されていません。"));
  }
  const command = renderReceiptCommand(data, profile);

  return new Promise((resolve, reject) => {
    let sent = false;

    const socket = net.connect(port, host, () => {
      socket.end(command, "binary");
      sent = true;
    });

    socket.on("close", () => {
      if (sent) {
        resolve();
      }
    });

    socket.on("error", (err) => {
      reject(err);
    });

    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      reject(new Error("タイムアウトしました。プリンタの IP アドレス / 電源 / LAN 接続を確認してください。"));
    });
  });
}

module.exports = { printLan };
