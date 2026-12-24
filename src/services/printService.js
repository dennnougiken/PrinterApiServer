"use strict";

/**
 * テンプレート / プリンタ種別に応じて実際の印刷ライブラリへ振り分ける層。
 * ルートからは常にこのモジュール経由で印刷する(直列化は enqueue で行う)。
 */

const crypto = require("node:crypto");
const { printLabel, parseLbxFile, resolveCutOption, resolveMultiLabelPrintPlans } = require("../brother/printLabel");
const { printLan } = require("../receiptline/printLan");
const { printUsb } = require("../receiptline/printUsb");
const { printUsbDirect } = require("../receiptline/usbDirect");
const { getPrinterByName } = require("../db");
const { enqueue } = require("./printQueue");

/** `{{ name }}` プレースホルダを vars で置換する。未指定のキーは空文字にする。 */
function renderMarkup(markup, vars = {}) {
  return String(markup).replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key) => {
    const value = vars[key];
    return value === undefined || value === null ? "" : String(value);
  });
}

/** markup 内で使われている {{ name }} の一覧を返す。 */
function extractPlaceholders(markup) {
  const names = new Set();
  const re = /\{\{\s*([\w.-]+)\s*\}\}/g;
  let m;
  while ((m = re.exec(String(markup))) !== null) {
    names.add(m[1]);
  }
  return [...names];
}

/**
 * プレーンテキストを、ReceiptLine の記法として解釈されないマークアップに変換する。
 * 書いたとおりに左寄せで印刷される(行頭の空白=インデントも残る)。
 *  - 改行は CRLF / CR / LF のどれでもよい
 *  - タブは空白 4 つにする(制御文字は ReceiptLine に削られるため)。ほかの制御文字は削る
 *  - 特殊文字 \ { | } - = _ " ` ^ ~ の前に \ を付けて文字どおりに出す
 *  - 行頭の空白は \x20 にする(普通の空白だと削られたうえ右寄せの合図になる)
 *  - 行末に " |" を付けて左寄せにする(ReceiptLine は寄せを列の前後の空白で決め、空白がないと中央寄せ。
 *    行全体の前後の空白は先に削られるので、末尾を "|" にして列の右側の空白として残す)
 *  - 空白だけの行は空行にする
 */
function plainTextToMarkup(text) {
  return String(text)
    .replace(/\r\n?/g, "\n")
    // ファイル末尾の改行 1 つは行の終わりとみなす(余分な空行にしない)
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => {
      const s = line
        .replace(/\t/g, "    ")
        .replace(/[\x00-\x1f\x7f]/g, "")
        .replace(/[ ]+$/, "");
      if (s === "") return "";
      const indent = s.match(/^ */)[0].length;
      const body = s.slice(indent).replace(/[\\{|}\-=_"`^~]/g, "\\$&");
      return "\\x20".repeat(indent) + body + " |";
    })
    .join("\n");
}

function receiptlineProfileOf(printer) {
  return {
    cpl: printer.cpl,
    encoding: printer.encoding,
    command: printer.command,
    asImage: Boolean(printer.asImage),
  };
}

/**
 * ReceiptLine プリンタ(レコード)へ markup を印刷する。
 * @returns {Promise<string>} 送信先の説明(host:port / 共有名 / USB デバイス)
 */
async function printReceiptlineTo(printer, markup) {
  const profile = receiptlineProfileOf(printer);
  if (printer.connection === "usb") {
    await printUsb(markup, { shareName: printer.shareName, profile });
    return `usb:${printer.shareName}`;
  }
  if (printer.connection === "usbdirect") {
    const device = await printUsbDirect(markup, { usbDevice: printer.usbDevice, profile });
    return `usbdirect:${device}`;
  }
  if (printer.connection === "lan") {
    await printLan(markup, { host: printer.host, port: printer.port || undefined, profile });
    return `lan:${printer.host}:${printer.port || 9100}`;
  }
  throw new Error(
    `プリンタ "${printer.name}" の connection が不正です ("${printer.connection}")。"lan" / "usb" / "usbdirect" のいずれかを指定してください。`
  );
}

/** リクエスト内容の誤り(クライアント側の問題)を表すエラー。ルートで 400 になる。 */
function badRequest(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

/**
 * brother 印刷のリクエストを、印刷キューに入れる前に検証する。
 * 部数・カット指定・差し込み名(テンプレートに存在するか)の誤りは 400 にする。
 * printLabel() 内でも同じ検証が走るが、そこで失敗すると印刷エラー(502)と区別できないため。
 */
function validateBrotherRequest(templatePath, options) {
  if (!Number.isInteger(options.copies) || options.copies < 1) {
    throw badRequest(`copies は 1 以上の整数を指定してください(指定値: ${options.copies})。`);
  }
  if (options.labels !== undefined) {
    options.labels.forEach((label, i) => {
      if (!label || typeof label !== "object" || Array.isArray(label)) {
        throw badRequest(`labels[${i}] はオブジェクト({ 差し込み名: 値 })で指定してください。`);
      }
    });
  } else if (typeof options.fields !== "object" || Array.isArray(options.fields)) {
    throw badRequest("fields はオブジェクト({ 差し込み名: 値 })で指定してください。");
  }
  // テンプレートファイル自体の欠落・破損はサーバー側の問題なので、ここでは 400 にしない(従来どおり 502)。
  parseLbxFile(templatePath);
  try {
    resolveCutOption(options.cutMode);
    resolveMultiLabelPrintPlans(templatePath, options.labels || [options.fields]);
  } catch (err) {
    throw badRequest(err.message);
  }
}

/**
 * 登録済みテンプレートで印刷する(POST /api/print)。
 * @param {object} template db.getTemplateByAlias の戻り値
 * @param {object} body リクエストボディ
 * @returns {Promise<{jobId: string, printer: string, target: string}>}
 */
async function printByTemplate(template, body) {
  const printer = getPrinterByName(template.printerName);
  if (!printer) {
    throw new Error(`テンプレート "${template.alias}" が参照するプリンタ "${template.printerName}" が見つかりません。`);
  }
  const jobId = crypto.randomUUID();

  if (template.type === "brother") {
    const { fields, labels, copies, cut } = body;
    const options = {
      printerName: printer.windowsPrinterName || "",
      // 未指定(undefined / null / 空文字)だけを 1 部とみなす。0 や負数は validateBrotherRequest で 400 にする。
      copies: copies === undefined || copies === null || copies === "" ? 1 : Number(copies),
      fields: fields || {},
      labels: Array.isArray(labels) && labels.length > 0 ? labels : undefined,
      cutMode: cut || "",
    };
    validateBrotherRequest(template.filePath, options);
    const usedPrinter = await enqueue(() => printLabel(template.filePath, options));
    return { jobId, printer: printer.name, target: usedPrinter };
  }

  if (template.type === "receiptline") {
    const markup = renderMarkup(template.markup || "", body.vars || {});
    const target = await enqueue(() => printReceiptlineTo(printer, markup));
    return { jobId, printer: printer.name, target };
  }

  throw new Error(`未対応のテンプレート種別です: ${template.type}`);
}

/**
 * 生の ReceiptLine マークアップを印刷する(POST /api/print/receiptline)。
 * @returns {Promise<{jobId: string, printer: string, target: string}>}
 */
async function printReceiptlineRaw(printer, markup) {
  if (printer.type !== "receiptline") {
    throw new Error(`プリンタ "${printer.name}" は receiptline プリンタではありません (type=${printer.type})。`);
  }
  const jobId = crypto.randomUUID();
  const target = await enqueue(() => printReceiptlineTo(printer, markup));
  return { jobId, printer: printer.name, target };
}

module.exports = {
  renderMarkup,
  extractPlaceholders,
  plainTextToMarkup,
  receiptlineProfileOf,
  printByTemplate,
  printReceiptlineRaw,
};
