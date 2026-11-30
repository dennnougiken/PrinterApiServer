"use strict";

const { execFile } = require("node:child_process");

/**
 * サーバー PC の Windows プリンタ一覧(Get-Printer)を返す。
 * Web UI の登録画面で「Windows のプリンタ名」「共有名」を選択式にするために使う。
 * 表示名(Name)と共有名(ShareName)は別物になりうるので両方返す。
 * @returns {Promise<Array<{name: string, shareName: string, shared: boolean, driverName: string, portName: string}>>}
 */
function listWindowsPrinters() {
  // 日本語のプリンタ名が化けないよう、出力を UTF-8 にしてから JSON で返す。
  // 1 台だけのとき ConvertTo-Json が配列にしないので -InputObject @(...) で包む。
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$list = @(Get-Printer -ErrorAction Stop | ForEach-Object {",
    "  [pscustomobject]@{ name = [string]$_.Name; shareName = [string]$_.ShareName; shared = [bool]$_.Shared;",
    "    driverName = [string]$_.DriverName; portName = [string]$_.PortName } })",
    "ConvertTo-Json -InputObject $list -Compress",
  ].join("\n");
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { encoding: "utf8", windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error(`Windows のプリンタ一覧を取得できませんでした: ${(stderr || err.message).trim()}`));
          return;
        }
        try {
          const text = stdout.trim();
          const list = text ? JSON.parse(text) : [];
          resolve(Array.isArray(list) ? list : [list]);
        } catch (e) {
          reject(new Error(`Windows のプリンタ一覧を解析できませんでした: ${e.message}`));
        }
      }
    );
  });
}

module.exports = { listWindowsPrinters };
