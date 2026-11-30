"use strict";

const receiptline = require("receiptline");
const { receiptlineDefaults } = require("../../config");

/**
 * ReceiptLine 記法の文字列を ESC/POS コマンド文字列(バイナリ文字列)に変換する。
 * @param {string} data ReceiptLine 記法の印刷データそのもの(ファイルパスではない)
 * @param {object} [profileOverrides] プリンタごとの上書き設定(cpl / encoding / command 等)
 * @returns {string}
 */
function renderReceiptCommand(data, profileOverrides = {}) {
  if (typeof data !== "string" || data.length === 0) {
    throw new Error("印刷データ(markup)が指定されていません。");
  }
  const profile = { ...receiptlineDefaults };
  for (const [key, value] of Object.entries(profileOverrides)) {
    if (value !== undefined && value !== null) {
      profile[key] = value;
    }
  }
  return receiptline.transform(data, profile);
}

module.exports = { renderReceiptCommand };
