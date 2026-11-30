"use strict";

const express = require("express");
const { listUsbPrinters } = require("../receiptline/usbDirect");
const { enqueue } = require("../services/printQueue");
const { asyncHandler } = require("./asyncHandler");

const router = express.Router();

/**
 * 接続中の USB プリンタクラスのデバイス一覧(ドライバ不要の USB 直接印刷 = connection "usbdirect" 用)。
 * 列挙時にデバイスを開いて IEEE 1284 ID を読むため、印刷と重ならないよう印刷キューに流す。
 */
router.get(
  "/",
  asyncHandler(async (_req, res) => {
    const devices = await enqueue(() => listUsbPrinters());
    res.json({ ok: true, devices });
  })
);

module.exports = router;
