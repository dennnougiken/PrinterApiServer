"use strict";

/**
 * プリンタ・テンプレートの登録情報を保存する SQLite データベース。
 *
 * DatabaseSync / getDb() 遅延初期化 / 参照整合性チェックの構成で、
 * Brother ラベルプリンタと ReceiptLine サーマルプリンタの両方を
 * 1 つの DB で扱う。
 *
 * node:sqlite は Node.js 22 以上でのみ使用可能(server.js が起動時に保証する)。
 */

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const config = require("../config");

let db = null;

function resolveDbPath() {
  return process.env.DB_PATH || config.dbPath;
}

function getDb() {
  if (db) {
    return db;
  }
  const targetPath = resolveDbPath();
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  db = new DatabaseSync(targetPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS printers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      windows_printer_name TEXT,
      connection TEXT,
      host TEXT,
      port INTEGER,
      share_name TEXT,
      usb_device TEXT,
      cpl INTEGER,
      encoding TEXT,
      command TEXT,
      as_image INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alias TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      file_path TEXT,
      markup TEXT,
      printer_id INTEGER NOT NULL REFERENCES printers(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  migrate(db);
  return db;
}

/** テスト等で DB 接続を閉じて再初期化するためのヘルパー。 */
function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}

/** 既存 DB に後から追加した列を足す(CREATE TABLE IF NOT EXISTS では既存テーブルに列が増えないため)。 */
function migrate(database) {
  const columns = database.prepare("PRAGMA table_info(printers)").all().map((c) => c.name);
  if (!columns.includes("usb_device")) {
    // connection = "usbdirect"(ドライバ不要の USB 直接印刷)でデバイスを特定する文字列
    database.exec("ALTER TABLE printers ADD COLUMN usb_device TEXT");
  }
  if (!columns.includes("as_image")) {
    // 画像／ラスター出力モード(日本語内蔵フォント非対応機向け)
    database.exec("ALTER TABLE printers ADD COLUMN as_image INTEGER NOT NULL DEFAULT 0");
  }
}

function isUniqueConstraintError(err) {
  return String(err && err.message).includes("UNIQUE constraint failed");
}

const PRINTER_COLUMNS = `
  name, type,
  windows_printer_name AS windowsPrinterName,
  connection, host, port,
  share_name AS shareName,
  usb_device AS usbDevice,
  cpl, encoding, command,
  as_image AS asImage,
  note,
  created_at AS createdAt
`;

function normalizePrinterRow(row) {
  if (!row) return row;
  return { ...row, asImage: Boolean(row.asImage) };
}

/* ----------------------------- printers ----------------------------- */

/**
 * @param {object} p
 * @param {string} p.name 論理名(API で指定する名前)
 * @param {'brother'|'receiptline'} p.type
 * @param {string} [p.windowsPrinterName] brother: b-PAC SetPrinter に渡す Windows プリンタ名
 * @param {'lan'|'usb'|'usbdirect'} [p.connection] receiptline のみ
 * @param {string} [p.host] receiptline lan
 * @param {number} [p.port] receiptline lan
 * @param {string} [p.shareName] receiptline usb
 * @param {string} [p.usbDevice] receiptline usbdirect(デバイスインスタンス ID 等の部分文字列。例: "VID_04B8&PID_0E28")
 * @param {number} [p.cpl] receiptline レンダリング上書き
 * @param {string} [p.encoding] receiptline レンダリング上書き
 * @param {string} [p.command] receiptline レンダリング上書き
 * @param {boolean} [p.asImage] receiptline 画像／ラスター出力モード
 * @param {string} [p.note]
 */
function addPrinter(p) {
  const database = getDb();
  try {
    database
      .prepare(
        `INSERT INTO printers
           (name, type, windows_printer_name, connection, host, port, share_name, usb_device, cpl, encoding, command, as_image, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        p.name,
        p.type,
        p.windowsPrinterName ?? null,
        p.connection ?? null,
        p.host ?? null,
        p.port ?? null,
        p.shareName ?? null,
        p.usbDevice ?? null,
        p.cpl ?? null,
        p.encoding ?? null,
        p.command ?? null,
        p.asImage ? 1 : 0,
        p.note ?? ""
      );
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new Error(`プリンタ "${p.name}" は既に登録されています。`);
    }
    throw err;
  }
  return getPrinterByName(p.name);
}

function listPrinters() {
  return getDb()
    .prepare(`SELECT ${PRINTER_COLUMNS} FROM printers ORDER BY name`)
    .all()
    .map(normalizePrinterRow);
}

function getPrinterByName(name) {
  return normalizePrinterRow(getDb().prepare(`SELECT ${PRINTER_COLUMNS} FROM printers WHERE name = ?`).get(name));
}

function removePrinter(name) {
  const database = getDb();
  const usedBy = database
    .prepare(
      `SELECT templates.alias AS alias
       FROM templates JOIN printers ON printers.id = templates.printer_id
       WHERE printers.name = ?`
    )
    .all(name);
  if (usedBy.length > 0) {
    const aliases = usedBy.map((row) => row.alias).join(", ");
    throw new Error(
      `プリンタ "${name}" はテンプレート (${aliases}) から参照されているため削除できません。` +
        `先にテンプレートを削除するか、別のプリンタに変更してください。`
    );
  }
  const result = database.prepare("DELETE FROM printers WHERE name = ?").run(name);
  if (result.changes === 0) {
    throw new Error(`プリンタ "${name}" は登録されていません。`);
  }
}

/* ---------------------------- templates ---------------------------- */

const TEMPLATE_COLUMNS = `
  templates.alias AS alias,
  templates.type AS type,
  templates.file_path AS filePath,
  templates.markup AS markup,
  printers.name AS printerName,
  printers.type AS printerType,
  templates.created_at AS createdAt
`;

/**
 * @param {object} t
 * @param {string} t.alias
 * @param {'brother'|'receiptline'} t.type
 * @param {string} t.printerName 事前に addPrinter 済みのプリンタ名
 * @param {string} [t.filePath] brother: 保存した .lbx の絶対パス
 * @param {string} [t.markup] receiptline: {{name}} プレースホルダ入りマークアップ
 */
function addTemplate(t) {
  const database = getDb();
  const printer = database.prepare("SELECT id, type FROM printers WHERE name = ?").get(t.printerName);
  if (!printer) {
    throw new Error(`プリンタ "${t.printerName}" が登録されていません。先にプリンタを登録してください。`);
  }
  if (printer.type !== t.type) {
    throw new Error(
      `テンプレートの種別 (${t.type}) とプリンタ "${t.printerName}" の種別 (${printer.type}) が一致しません。`
    );
  }

  try {
    database
      .prepare("INSERT INTO templates (alias, type, file_path, markup, printer_id) VALUES (?, ?, ?, ?, ?)")
      .run(t.alias, t.type, t.filePath ?? null, t.markup ?? null, printer.id);
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      throw new Error(`テンプレート名 "${t.alias}" は既に登録されています。`);
    }
    throw err;
  }
  return getTemplateByAlias(t.alias);
}

function listTemplates() {
  return getDb()
    .prepare(
      `SELECT ${TEMPLATE_COLUMNS}
       FROM templates JOIN printers ON printers.id = templates.printer_id
       ORDER BY templates.alias`
    )
    .all();
}

function getTemplateByAlias(alias) {
  return getDb()
    .prepare(
      `SELECT ${TEMPLATE_COLUMNS}
       FROM templates JOIN printers ON printers.id = templates.printer_id
       WHERE templates.alias = ?`
    )
    .get(alias);
}

function removeTemplate(alias) {
  const result = getDb().prepare("DELETE FROM templates WHERE alias = ?").run(alias);
  if (result.changes === 0) {
    throw new Error(`テンプレート "${alias}" は登録されていません。`);
  }
}

module.exports = {
  getDb,
  closeDb,
  migrate,
  addPrinter,
  listPrinters,
  getPrinterByName,
  removePrinter,
  addTemplate,
  listTemplates,
  getTemplateByAlias,
  removeTemplate,
};
