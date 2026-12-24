"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

const db = require("../src/db");
const { receiptlineProfileOf } = require("../src/services/printService");

describe("db migration and asImage persistence", () => {
  let tmpDir;
  let prevDbPath;

  beforeEach(() => {
    prevDbPath = process.env.DB_PATH;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pas-db-test-"));
    process.env.DB_PATH = path.join(tmpDir, "test.db");
    db.closeDb();
  });

  afterEach(() => {
    db.closeDb();
    if (prevDbPath === undefined) {
      delete process.env.DB_PATH;
    } else {
      process.env.DB_PATH = prevDbPath;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("migrates legacy printers table lacking as_image and usb_device columns", () => {
    // 既存 DB(as_image / usb_device 列なし)を模擬作成
    const legacy = new DatabaseSync(process.env.DB_PATH);
    legacy.exec(`
      CREATE TABLE printers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL,
        windows_printer_name TEXT,
        connection TEXT,
        host TEXT,
        port INTEGER,
        share_name TEXT,
        cpl INTEGER,
        encoding TEXT,
        command TEXT,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO printers (name, type, connection, host, cpl, encoding, command)
      VALUES ('legacy-tm', 'receiptline', 'lan', '192.168.0.10', 35, 'shiftjis', 'epson');
    `);
    legacy.close();

    // getDb() 経由で開くと migrate() が自動実行される
    const database = db.getDb();
    const columns = database.prepare("PRAGMA table_info(printers)").all().map((c) => c.name);
    assert.ok(columns.includes("usb_device"), "usb_device 列が追加されていること");
    assert.ok(columns.includes("as_image"), "as_image 列が追加されていること");

    // 既存レコードは asImage: false (boolean) として読み出されること
    const row = db.getPrinterByName("legacy-tm");
    assert.ok(row);
    assert.strictEqual(row.asImage, false);
    assert.strictEqual(row.cpl, 35);
    assert.strictEqual(row.command, "epson");
  });

  it("saves and reads asImage as boolean for both true and false", () => {
    const imgPrinter = db.addPrinter({
      name: "munbyn-80mm",
      type: "receiptline",
      connection: "usbdirect",
      usbDevice: "VID_0483&PID_5743",
      cpl: 48,
      encoding: "shiftjis",
      command: "generic",
      asImage: true,
      note: "80mm 検証用",
    });

    assert.strictEqual(imgPrinter.asImage, true);
    assert.strictEqual(imgPrinter.cpl, 48);
    assert.strictEqual(imgPrinter.command, "generic");

    const textPrinter = db.addPrinter({
      name: "tm-m10",
      type: "receiptline",
      connection: "lan",
      host: "192.168.0.25",
    });
    assert.strictEqual(textPrinter.asImage, false);

    const list = db.listPrinters();
    const byName = Object.fromEntries(list.map((p) => [p.name, p]));
    assert.strictEqual(byName["munbyn-80mm"].asImage, true);
    assert.strictEqual(byName["tm-m10"].asImage, false);

    assert.deepStrictEqual(receiptlineProfileOf(imgPrinter), {
      cpl: 48,
      encoding: "shiftjis",
      command: "generic",
      asImage: true,
    });
    assert.deepStrictEqual(receiptlineProfileOf(textPrinter), {
      cpl: null,
      encoding: null,
      command: null,
      asImage: false,
    });
  });
});
