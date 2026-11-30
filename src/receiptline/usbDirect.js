"use strict";

/**
 * ドライバ不要の USB 直接印刷(connection: "usbdirect")。
 *
 * USB プリンタクラスのデバイスには、メーカー製ドライバを入れなくても Windows 標準の
 * usbprint.sys が自動で割り当てられる。このモジュールはそのデバイス
 * (デバイスインターフェイス GUID_DEVINTERFACE_USBPRINT)を直接開いて ESC/POS の
 * バイト列を書き込む。印刷キュー・プリンタ共有・メーカー製ドライバはいずれも不要。
 *
 * Node.js から Win32 API(SetupAPI / CreateFile / WriteFile)を直接呼ぶ手段が無いため、
 * b-PAC と同様に powershell.exe を子プロセスとして起動し、同じフォルダの
 * usbDirect.ps1(C# の P/Invoke を Add-Type でコンパイル)に処理させる。
 *
 * 対象外: USB シリアル(COM ポートとして見える機種)、ベンダー独自クラス
 * (デバイスマネージャーで「ほかのデバイス」になる機種)。
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { renderReceiptCommand } = require("./render");

const SCRIPT_PATH = path.join(__dirname, "usbDirect.ps1");
const RESULT_PREFIX = "LSUSB_RESULT:";

// よく出る Win32 エラーコードの説明
const WIN32_ERRORS = {
  2: "デバイスが見つかりません(USB が抜けた可能性があります)",
  5: "アクセスが拒否されました(他のプログラムが使用中の可能性があります)",
  31: "デバイスが応答しません(電源・用紙・カバーを確認してください)",
  32: "他のプロセスが使用中です",
  121: "タイムアウトしました(電源・用紙・カバーを確認してください)",
  1167: "デバイスが接続されていません",
};

function describeWin32(code) {
  if (!code) return "";
  return `Win32 エラー ${code}${WIN32_ERRORS[code] ? `: ${WIN32_ERRORS[code]}` : ""}`;
}

/** デバイス一覧を人が読める 1 行ずつの文字列にする。 */
function formatDevices(devices) {
  if (!devices || devices.length === 0) {
    return "(USB プリンタクラスのデバイスは見つかりませんでした)";
  }
  return devices.map((d) => `- ${d.instanceId || d.devicePath}${d.description ? ` (${d.description})` : ""}`).join("\n");
}

/**
 * usbDirect.ps1 を実行して結果 JSON を返す。
 * @param {string[]} args
 * @param {number} timeoutMs
 */
function runScript(args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT_PATH, ...args],
      { windowsHide: true, timeout: timeoutMs, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const line = String(stdout || "")
          .split(/\r?\n/)
          .find((l) => l.startsWith(RESULT_PREFIX));
        if (line) {
          try {
            resolve(JSON.parse(line.slice(RESULT_PREFIX.length)));
            return;
          } catch {
            // 下で汎用エラーにする
          }
        }
        if (error && error.killed) {
          reject(
            new Error(
              `USB 直接印刷が ${Math.round(timeoutMs / 1000)} 秒以内に終わりませんでした。` +
                "プリンタの電源・用紙・カバーを確認してください。"
            )
          );
          return;
        }
        reject(new Error(String(stderr || "").trim() || (error && error.message) || "USB 直接印刷の補助スクリプトが失敗しました。"));
      }
    );
  });
}

/**
 * 接続中の USB プリンタクラスのデバイスを列挙する。
 * 各デバイスの IEEE 1284 デバイス ID(MFG/MDL など。機種の特定に使う)も読み取る。
 * デバイスを開くため、印刷と同時に実行しないよう呼び出し側で印刷キューに流すこと。
 * @returns {Promise<Array<{devicePath: string, instanceId: string|null, description: string|null, ieee1284Id: string|null}>>}
 */
async function listUsbPrinters({ timeoutMs = 30000 } = {}) {
  const result = await runScript(["-Mode", "list"], timeoutMs);
  if (!result.ok) {
    throw new Error(`USB プリンタの列挙に失敗しました: ${result.message || result.code} ${describeWin32(result.win32Error)}`.trim());
  }
  return result.devices || [];
}

/**
 * ReceiptLine 記法の印刷データを、ドライバなしで USB プリンタクラスのデバイスへ直接送信する。
 * @param {string} data ReceiptLine 記法の印刷データ
 * @param {object} opts
 * @param {string} opts.usbDevice デバイスを特定する文字列。デバイスインスタンス ID または
 *   デバイスパスに(大文字小文字を区別せず)含まれる部分文字列。例: "VID_04B8&PID_0E28"
 * @param {object} [opts.profile] レンダリングプロファイルの上書き
 * @param {number} [opts.timeoutMs=60000]
 * @returns {Promise<string>} 実際に書き込んだデバイスのインスタンス ID(取れなければデバイスパス)
 */
async function printUsbDirect(data, { usbDevice, profile = {}, timeoutMs = 60000 } = {}) {
  if (!usbDevice) {
    throw new Error("USB デバイスの指定(usbDevice)がありません。");
  }
  const command = renderReceiptCommand(data, profile);
  const tmpFile = path.join(os.tmpdir(), `receiptline-${crypto.randomUUID()}.prn`);
  fs.writeFileSync(tmpFile, command, "binary");

  let result;
  try {
    result = await runScript(["-Mode", "print", "-Match", usbDevice, "-DataFile", tmpFile], timeoutMs);
  } finally {
    fs.unlink(tmpFile, () => {});
  }

  if (result.ok) {
    return result.instanceId || result.devicePath;
  }
  switch (result.code) {
    case "NOT_FOUND":
      throw new Error(
        `"${usbDevice}" に一致する USB プリンタが見つかりません。電源と USB 接続を確認してください。` +
          `\n接続中の USB プリンタ:\n${formatDevices(result.devices)}`
      );
    case "AMBIGUOUS":
      throw new Error(
        `"${usbDevice}" に一致する USB プリンタが複数あります。シリアル番号を含めるなど、より長い文字列で指定してください。` +
          `\n一致したデバイス:\n${formatDevices(result.devices)}`
      );
    case "OPEN_FAILED":
      throw new Error(`USB プリンタを開けませんでした。${describeWin32(result.win32Error)}`);
    case "WRITE_FAILED":
    case "WRITE_STALLED":
      throw new Error(`USB プリンタへの書き込みに失敗しました(${result.message})。${describeWin32(result.win32Error)}`);
    default:
      throw new Error(`USB 直接印刷に失敗しました: ${result.message || result.code} ${describeWin32(result.win32Error)}`.trim());
  }
}

module.exports = { listUsbPrinters, printUsbDirect };
