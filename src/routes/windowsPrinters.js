"use strict";

const express = require("express");
const { listWindowsPrinters } = require("../windowsPrinters");
const { asyncHandler } = require("./asyncHandler");

const router = express.Router();

/** サーバー PC の Windows プリンタ一覧(登録画面の選択肢用)。 */
router.get(
  "/",
  asyncHandler(async (_req, res) => {
    const printers = await listWindowsPrinters();
    printers.sort((a, b) => a.name.localeCompare(b.name, "ja"));
    res.json({ ok: true, printers });
  })
);

module.exports = router;
