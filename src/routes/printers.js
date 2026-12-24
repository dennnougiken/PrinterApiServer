"use strict";

const express = require("express");
const receiptline = require("receiptline");
const db = require("../db");
const { checkPrinterExistsOnWindows } = require("../brother/printerCheck");
const { listUsbPrinters } = require("../receiptline/usbDirect");
const { enqueue } = require("../services/printQueue");
const { asyncHandler, HttpError } = require("./asyncHandler");

const router = express.Router();

const VALID_TYPES = ["brother", "receiptline"];
const VALID_CONNECTIONS = ["lan", "usb", "usbdirect"];
const VALID_COMMANDS = Object.keys(receiptline.commands).filter((c) => !["base", "svg", "text"].includes(c));
const VALID_ENCODING_RE = /^(cp(437|85[28]|86[0356]|1252|93[26]|949|950)|multilingual|shiftjis|gb18030|ksc5601|big5|tis620)$/;

router.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json({ ok: true, printers: db.listPrinters() });
  })
);

router.get(
  "/:name",
  asyncHandler(async (req, res) => {
    const printer = db.getPrinterByName(req.params.name);
    if (!printer) {
      throw new HttpError(404, `プリンタ "${req.params.name}" は登録されていません。`);
    }
    res.json({ ok: true, printer });
  })
);

router.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const { name, type } = body;

    if (!name || typeof name !== "string") {
      throw new HttpError(400, "name(論理名)は必須です。");
    }
    if (!VALID_TYPES.includes(type)) {
      throw new HttpError(400, `type は ${VALID_TYPES.join(" / ")} のいずれかを指定してください。`);
    }

    const record = {
      name,
      type,
      note: typeof body.note === "string" ? body.note : "",
    };
    const warnings = [];

    if (type === "brother") {
      if (!body.windowsPrinterName) {
        throw new HttpError(400, "brother プリンタには windowsPrinterName(Windows のプリンタ名)が必須です。");
      }
      record.windowsPrinterName = body.windowsPrinterName;
      if (!checkPrinterExistsOnWindows(body.windowsPrinterName)) {
        warnings.push(
          `Windows のプリンタ一覧に "${body.windowsPrinterName}" が見つかりませんでした(ドライバ未インストールか名前誤りの可能性)。`
        );
      }
    } else {
      const connection = body.connection;
      if (!VALID_CONNECTIONS.includes(connection)) {
        throw new HttpError(400, `receiptline プリンタには connection (${VALID_CONNECTIONS.join(" / ")}) が必須です。`);
      }
      record.connection = connection;
      if (connection === "lan") {
        if (!body.host) {
          throw new HttpError(400, "connection=lan には host(IP アドレス)が必須です。");
        }
        record.host = body.host;
        record.port = body.port ? Number(body.port) : null;
      } else if (connection === "usbdirect") {
        if (!body.usbDevice || typeof body.usbDevice !== "string") {
          throw new HttpError(
            400,
            'connection=usbdirect には usbDevice(デバイスを特定する文字列。例: "VID_04B8&PID_0E28")が必須です。' +
              "GET /api/usb-devices で接続中のデバイスを確認できます。"
          );
        }
        record.usbDevice = body.usbDevice.trim();
        // 登録の妨げにはしない(プリンタ未接続のまま先に登録したい場合もあるため)。警告のみ。
        try {
          const needle = record.usbDevice.toLowerCase();
          const devices = await enqueue(() => listUsbPrinters());
          const hits = devices.filter((d) =>
            [d.instanceId, d.devicePath].some((v) => v && v.toLowerCase().includes(needle))
          );
          if (hits.length === 0) {
            warnings.push(`"${record.usbDevice}" に一致する USB プリンタは現在接続されていません。`);
          } else if (hits.length > 1) {
            warnings.push(`"${record.usbDevice}" に一致する USB プリンタが ${hits.length} 台あります。印刷時にエラーになるため、より長い文字列で登録し直してください。`);
          }
        } catch (err) {
          warnings.push(`USB プリンタの確認に失敗しました: ${err.message}`);
        }
      } else {
        if (!body.shareName) {
          throw new HttpError(400, "connection=usb には shareName(Windows 共有名)が必須です。");
        }
        record.shareName = body.shareName;
      }
      if (body.cpl !== undefined && body.cpl !== null && body.cpl !== "") {
        const raw = body.cpl;
        const parsed =
          typeof raw === "number"
            ? raw
            : typeof raw === "string" && /^\d+$/.test(raw.trim())
              ? Number(raw.trim())
              : NaN;
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new HttpError(400, "cpl(1 行の文字数)は 1 以上の整数を指定してください。");
        }
        record.cpl = parsed;
      }
      if (body.encoding !== undefined && body.encoding !== null && body.encoding !== "") {
        if (typeof body.encoding !== "string" || !VALID_ENCODING_RE.test(body.encoding)) {
          throw new HttpError(400, `encoding "${body.encoding}" は未対応の文字コードです。`);
        }
        record.encoding = body.encoding;
      }
      if (body.command !== undefined && body.command !== null && body.command !== "") {
        if (typeof body.command !== "string" || !VALID_COMMANDS.includes(body.command)) {
          throw new HttpError(
            400,
            `command "${body.command}" は未対応です。epson / escpos / generic などの対応コマンドを指定してください。`
          );
        }
        record.command = body.command;
      }
      if (body.asImage !== undefined && body.asImage !== null) {
        if (typeof body.asImage !== "boolean") {
          throw new HttpError(400, "asImage は true または false(boolean)で指定してください。");
        }
        record.asImage = body.asImage;
      }
    }

    let created;
    try {
      created = db.addPrinter(record);
    } catch (err) {
      throw new HttpError(409, err.message);
    }
    res.status(201).json({ ok: true, printer: created, warnings });
  })
);

router.delete(
  "/:name",
  asyncHandler(async (req, res) => {
    try {
      db.removePrinter(req.params.name);
    } catch (err) {
      throw new HttpError(409, err.message);
    }
    res.json({ ok: true });
  })
);

module.exports = router;
