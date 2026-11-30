"use strict";

const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const multer = require("multer");
const db = require("../db");
const { templateDir } = require("../../config");
const { parseLbxFile } = require("../brother/printLabel");
const { extractPlaceholders } = require("../services/printService");
const { asyncHandler, HttpError } = require("./asyncHandler");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const ALIAS_RE = /^[\w.-]+$/;

function lbxPathFor(alias) {
  return path.join(templateDir, `${alias}.lbx`);
}

router.get(
  "/",
  asyncHandler(async (_req, res) => {
    res.json({ ok: true, templates: db.listTemplates() });
  })
);

router.get(
  "/:alias",
  asyncHandler(async (req, res) => {
    const template = db.getTemplateByAlias(req.params.alias);
    if (!template) {
      throw new HttpError(404, `テンプレート "${req.params.alias}" は登録されていません。`);
    }
    res.json({ ok: true, template });
  })
);

/** brother: .lbx のテキストオブジェクト名 / receiptline: markup の {{ }} 名を返す。 */
router.get(
  "/:alias/fields",
  asyncHandler(async (req, res) => {
    const template = db.getTemplateByAlias(req.params.alias);
    if (!template) {
      throw new HttpError(404, `テンプレート "${req.params.alias}" は登録されていません。`);
    }
    if (template.type === "brother") {
      const info = parseLbxFile(template.filePath);
      const textFields = info.objects
        .filter((o) => o.type === "text:text")
        .map((o) => ({ name: o.name, kind: "text", default: o.text }));
      const barcodeFields = info.objects
        .filter((o) => o.type === "barcode:barcode")
        .map((o) => ({ name: o.name, kind: "barcode", protocol: o.protocol, default: o.text }));
      res.json({ ok: true, type: "brother", fields: [...textFields, ...barcodeFields] });
      return;
    }
    const names = extractPlaceholders(template.markup || "");
    res.json({ ok: true, type: "receiptline", fields: names.map((name) => ({ name })) });
  })
);

router.post(
  "/",
  upload.single("file"),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const alias = body.alias;
    const printerName = body.printer || body.printerName;

    if (!alias || !ALIAS_RE.test(alias)) {
      throw new HttpError(400, "alias は必須で、英数字・ハイフン・アンダースコア・ドットのみ使用できます。");
    }
    if (!printerName) {
      throw new HttpError(400, "printer(登録済みプリンタの論理名)は必須です。");
    }

    const printer = db.getPrinterByName(printerName);
    if (!printer) {
      throw new HttpError(400, `プリンタ "${printerName}" が登録されていません。`);
    }

    if (printer.type === "brother") {
      if (!req.file) {
        throw new HttpError(400, "brother テンプレートには .lbx ファイル(multipart フィールド名 file)が必須です。");
      }
      // 永続化前にパースを試み、壊れた .lbx を弾く。
      const tmp = path.join(templateDir, `.tmp-${Date.now()}-${alias}.lbx`);
      fs.mkdirSync(templateDir, { recursive: true });
      fs.writeFileSync(tmp, req.file.buffer);
      try {
        parseLbxFile(tmp);
      } catch (err) {
        fs.unlinkSync(tmp);
        throw new HttpError(400, `.lbx ファイルの解析に失敗しました: ${err.message}`);
      }
      const dest = lbxPathFor(alias);
      fs.renameSync(tmp, dest);

      try {
        const created = db.addTemplate({ alias, type: "brother", printerName, filePath: dest });
        res.status(201).json({ ok: true, template: created });
      } catch (err) {
        fs.rmSync(dest, { force: true });
        throw new HttpError(409, err.message);
      }
      return;
    }

    // receiptline
    const markup = body.markup;
    if (!markup || typeof markup !== "string") {
      throw new HttpError(400, "receiptline テンプレートには markup(ReceiptLine 記法の文字列)が必須です。");
    }
    try {
      const created = db.addTemplate({ alias, type: "receiptline", printerName, markup });
      res.status(201).json({ ok: true, template: created });
    } catch (err) {
      throw new HttpError(409, err.message);
    }
  })
);

router.delete(
  "/:alias",
  asyncHandler(async (req, res) => {
    const template = db.getTemplateByAlias(req.params.alias);
    if (!template) {
      throw new HttpError(404, `テンプレート "${req.params.alias}" は登録されていません。`);
    }
    db.removeTemplate(req.params.alias);
    if (template.type === "brother" && template.filePath) {
      fs.rmSync(template.filePath, { force: true });
    }
    res.json({ ok: true });
  })
);

module.exports = router;
