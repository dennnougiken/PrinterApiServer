"use strict";

const path = require("node:path");
const express = require("express");

const printersRouter = require("./routes/printers");
const templatesRouter = require("./routes/templates");
const printRouter = require("./routes/print");
const usbDevicesRouter = require("./routes/usbDevices");
const windowsPrintersRouter = require("./routes/windowsPrinters");
const previewRouter = require("./routes/preview");
const { queueLength } = require("./services/printQueue");

function createApp() {
  const app = express();

  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));

  // 認証は v1 では入れない(信頼された LAN 内前提)。将来ここに差し込む。
  // app.use(require("./middleware/auth"));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, queue: queueLength(), node: process.version });
  });

  app.use("/api/printers", printersRouter);
  app.use("/api/templates", templatesRouter);
  app.use("/api/print", printRouter);
  app.use("/api/usb-devices", usbDevicesRouter);
  app.use("/api/windows-printers", windowsPrintersRouter);
  app.use("/api/preview", previewRouter);

  app.use(express.static(path.join(__dirname, "..", "public")));

  // 404 (API)
  app.use("/api", (_req, res) => {
    res.status(404).json({ ok: false, error: "該当するエンドポイントがありません。" });
  });

  // 集約エラーハンドラ
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = err.status && Number.isInteger(err.status) ? err.status : 500;
    if (status >= 500) {
      console.error(err);
    }
    res.status(status).json({ ok: false, error: err.message || "内部エラー" });
  });

  return app;
}

module.exports = { createApp };
