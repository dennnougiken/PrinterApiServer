"use strict";

const path = require("node:path");

const DATA_DIR = path.join(__dirname, "data");

module.exports = {
  // HTTP サーバーの待ち受けポート(環境変数 PORT で上書き可能)
  port: Number(process.env.PORT) || 3000,

  // 信頼された LAN 内での運用を前提としているため、既定では全インタフェースで待ち受ける。
  // 特定の NIC だけに絞りたい場合は環境変数 HOST を設定する。
  host: process.env.HOST || "0.0.0.0",

  // データ格納先
  dataDir: DATA_DIR,
  dbPath: process.env.DB_PATH || path.join(DATA_DIR, "printerapiserver.db"),
  templateDir: path.join(DATA_DIR, "templates"),

  // ReceiptLine のレンダリング既定プロファイル。
  // プリンタごとに DB の cpl / encoding / command / as_image 列で個別に上書きできる。
  // 既定値は EPSON TM-m10(58mm 紙)の実機で確認した値。
  receiptlineDefaults: {
    cpl: 35,
    encoding: "shiftjis",
    command: "epson",
    spacing: true,
    cutting: true,
    // 画像／ラスター出力モード(true で SVG → PNG 化して ESC/POS 画像として出力。日本語内蔵フォント非対応機向け)
    asImage: false,
    // 画像モード用の既定設定(Windows 既定の等幅日本語フォント。未インストール環境ではシステムフォントにフォールバック)
    fontFamily: "MS Gothic",
    gamma: 1.0,
    threshold: 128,
  },

  // ReceiptLine LAN 接続の既定ポート(EPSON 標準の RAW ポート)
  receiptlineDefaultPort: 9100,
};
