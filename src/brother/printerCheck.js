"use strict";

const { execFileSync } = require("node:child_process");

/**
 * Windows にそのプリンタ名が実在するかを Get-Printer で確認する。
 * あくまで警告用の参考情報であり、失敗しても登録自体はブロックしない
 * (ドライバのインストール前に先に登録しておきたい場合もあるため)。
 * @param {string} printerName
 * @returns {boolean}
 */
function checkPrinterExistsOnWindows(printerName) {
  try {
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-Printer -Name '${printerName.replace(/'/g, "''")}' -ErrorAction SilentlyContinue) -ne $null`,
      ],
      { encoding: "utf8", windowsHide: true }
    );
    return out.trim() === "True";
  } catch {
    return false;
  }
}

module.exports = { checkPrinterExistsOnWindows };
