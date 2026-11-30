"use strict";

const express = require("express");
const receiptline = require("receiptline");
const db = require("../db");
const { receiptlineDefaults } = require("../../config");
const { renderMarkup, plainTextToMarkup } = require("../services/printService");
const { asyncHandler, HttpError } = require("./asyncHandler");

const router = express.Router();

/**
 * ReceiptLine を印刷せずに SVG で返す(紙を使わずにレイアウトを確かめる用)。
 * テンプレート: { template, vars? }  /  生マークアップ: { markup, printer? }  /  プレーンテキスト: { text, printer? }
 * 用紙幅(cpl)と文字コードは、対象プリンタの設定(なければ既定値)を使う。
 */
router.post(
  "/receiptline",
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    let markup;
    let printer = null;

    if (body.template) {
      const template = db.getTemplateByAlias(body.template);
      if (!template) {
        throw new HttpError(404, `テンプレート "${body.template}" は登録されていません。`);
      }
      if (template.type !== "receiptline") {
        throw new HttpError(400, `テンプレート "${body.template}" は receiptline テンプレートではありません。`);
      }
      markup = renderMarkup(template.markup || "", body.vars || {});
      printer = db.getPrinterByName(template.printerName);
    } else {
      if (typeof body.text === "string" && body.text !== "") {
        markup = plainTextToMarkup(body.text);
      } else if (body.markup && typeof body.markup === "string") {
        markup = body.markup;
      } else {
        throw new HttpError(400, "template、markup(ReceiptLine 記法の文字列)、text(プレーンテキスト)のいずれかを指定してください。");
      }
      if (body.printer) {
        printer = db.getPrinterByName(body.printer);
        if (!printer) {
          throw new HttpError(404, `プリンタ "${body.printer}" は登録されていません。`);
        }
      }
    }

    const profile = { ...receiptlineDefaults };
    if (printer) {
      if (printer.cpl != null) profile.cpl = printer.cpl;
      if (printer.encoding != null) profile.encoding = printer.encoding;
    }
    profile.command = "svg";

    let svg;
    try {
      svg = receiptline.transform(markup, profile);
    } catch (err) {
      throw new HttpError(400, `プレビューを作れませんでした: ${err.message}`);
    }
    res.json({ ok: true, svg, cpl: profile.cpl, encoding: profile.encoding });
  })
);

module.exports = router;
