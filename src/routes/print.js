"use strict";

const express = require("express");
const db = require("../db");
const { printByTemplate, printReceiptlineRaw, plainTextToMarkup } = require("../services/printService");
const { asyncHandler, HttpError } = require("./asyncHandler");

const router = express.Router();

/**
 * 統合印刷。template(エイリアス)で種別とプリンタを解決する。
 * brother:      { template, fields?, labels?, copies?, cut? }
 * receiptline:  { template, vars? }
 */
router.post(
  "/",
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    if (!body.template) {
      throw new HttpError(400, "template(登録済みテンプレートのエイリアス)は必須です。");
    }
    const template = db.getTemplateByAlias(body.template);
    if (!template) {
      throw new HttpError(404, `テンプレート "${body.template}" は登録されていません。`);
    }

    try {
      const result = await printByTemplate(template, body);
      res.json({ ok: true, ...result });
    } catch (err) {
      throw new HttpError(err.status || 502, err.message);
    }
  })
);

/**
 * markup(ReceiptLine 記法)か text(プレーンテキスト)のどちらか一方を取り出し、
 * 印刷するマークアップにして返す。text は記法を無視して書いたとおりに左寄せで印刷される。
 */
function markupFromBody(body) {
  const hasMarkup = body.markup !== undefined && body.markup !== null;
  const hasText = body.text !== undefined && body.text !== null;
  if (hasMarkup && hasText) {
    throw new HttpError(400, "markup と text は、どちらか一方だけを指定してください。");
  }
  if (hasText) {
    if (typeof body.text !== "string" || body.text === "") {
      throw new HttpError(400, "text(プレーンテキストの文字列)が空です。");
    }
    return plainTextToMarkup(body.text);
  }
  if (!body.markup || typeof body.markup !== "string") {
    throw new HttpError(400, "markup(ReceiptLine 記法の文字列)または text(プレーンテキスト)を指定してください。");
  }
  return body.markup;
}

/**
 * 生の ReceiptLine マークアップ / プレーンテキストの印刷。
 * { printer, markup }  または  { printer, text }
 */
router.post(
  "/receiptline",
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const printerName = body.printer;
    if (!printerName) {
      throw new HttpError(400, "printer(登録済みプリンタの論理名)は必須です。");
    }
    const markup = markupFromBody(body);
    const printer = db.getPrinterByName(printerName);
    if (!printer) {
      throw new HttpError(404, `プリンタ "${printerName}" は登録されていません。`);
    }

    try {
      const result = await printReceiptlineRaw(printer, markup);
      res.json({ ok: true, ...result });
    } catch (err) {
      throw new HttpError(err.status || 502, err.message);
    }
  })
);

module.exports = router;
