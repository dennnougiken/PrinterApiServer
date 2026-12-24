# AGENTS.md

本ファイルは、PrinterApiServer（OSS 版・MIT License）における AI エージェント（Antigravity / Claude Code 等）共通の開発ガイドラインの唯一の正本です。

## プロジェクト概要・動作環境

- **概要**: HTTP リクエストおよびブラウザ UI から、Brother ラベルプリンタ（b-PAC 対応機）と ESC/POS 対応サーマルレシートプリンタ（ReceiptLine 記法）へ印刷する Web アプリ / Web API サーバー。
- **本番動作環境**:
  - OS: Windows 10 / 11（64bit）
  - ランタイム: Node.js **22 以上**（標準組み込み `node:sqlite` を使用。`server.js` 起動時にバージョン検証を実施）
  - Brother ラベル印刷時: 各機種の Windows プリンタドライバおよび b-PAC クライアントコンポーネント（64bit 版）
  - レシート印刷（`usbdirect`）時: メーカー製ドライバ不要（Windows 標準 `usbprint.sys` へ PowerShell + C# P/Invoke 経由で直接書き込み）

## ディレクトリ構成

```text
PrinterApiServer/
├── server.js                  # エントリポイント（Node >= 22 検証、DB 初期化、HTTP 起動）
├── config.js                  # サーバー設定・DB/テンプレートパス・ReceiptLine 既定プロファイル
├── package.json               # 依存パッケージ・スクリプト定義（start / check / test）
├── src/
│   ├── app.js                 # Express アプリ組み立て・ルーティング・集約エラーハンドラ
│   ├── db.js                  # SQLite（node:sqlite）アクセス・遅延初期化・migrate()
│   ├── windowsPrinters.js     # PowerShell（Get-Printer）経由での Windows プリンタ列挙
│   ├── routes/                # REST API ルート（asyncHandler / HttpError 使用）
│   │   ├── asyncHandler.js
│   │   ├── printers.js        # /api/printers
│   │   ├── templates.js       # /api/templates
│   │   ├── print.js           # /api/print, /api/print/receiptline
│   │   ├── preview.js         # /api/preview/receiptline
│   │   ├── usbDevices.js      # /api/usb-devices
│   │   └── windowsPrinters.js # /api/windows-printers
│   ├── services/
│   │   ├── printQueue.js      # サーバー全体の単一 Promise キュー（enqueue）
│   │   └── printService.js    # 印刷処理の振り分け・テンプレート展開・プロファイル生成
│   ├── brother/               # Brother ラベル印刷（.lbx 解析、b-PAC 連携）
│   └── receiptline/
│       ├── render.js          # ReceiptLine レンダリング層（ESC/POS バイナリ文字列生成）
│       ├── usbDirect.js       # 送信層: USB 直接印刷（usbDirect.ps1 呼び出し）
│       ├── usbDirect.ps1      # USB プリンタクラス列挙・書き込み用 PowerShell/C#
│       ├── printLan.js        # 送信層: LAN（TCP RAW ポート 9100）
│       └── printUsb.js        # 送信層: Windows ローカル共有プリンタ（copy /b）
├── public/                    # Web UI（SPA、フレームワーク不使用の HTML/CSS/ESM JS）
│   ├── index.html
│   ├── css/app.css
│   └── js/                    # app.js, common.js, pages/*.js
├── test/                      # node:test による単体テスト
├── data/                      # 実行時データ（SQLite DB・アップロード済み .lbx。Git 管理外）
├── demo/                      # Excel マクロからの呼び出しサンプル
└── doc/                       # セットアップ手順書・サーバ設定手順書
```

## コーディング規約・設計原則

1. **モジュール形式・厳格モード**
   - サーバー側（`server.js`, `config.js`, `src/`, `test/`）は **CommonJS**（`require` / `module.exports`）とファイル先頭の `"use strict";` で統一する。
   - ブラウザ側（`public/js/`）はネイティブ ES Modules（`import` / `export`）を使用する。
2. **ネイティブビルド禁止**
   - C++ ネイティブビルド（`node-gyp` / Visual Studio Build Tools 等）が必須の依存パッケージは追加しない。
   - ネイティブ機能が必要な場合は、プリビルドバイナリ配布パッケージ（例: `@resvg/resvg-js`）または Windows 標準の PowerShell / .NET 連携を採用し、`npm ci` のみで導入できる状態を維持する。
3. **DB スキーマの後方互換性**
   - スキーマ変更は `src/db.js` の `CREATE TABLE IF NOT EXISTS` 更新に加え、`migrate()` 内で `PRAGMA table_info(...)` を確認し、後方互換な `ALTER TABLE ... ADD COLUMN` として追加する。既存の `data/printerapiserver.db` を壊さないこと。
4. **印刷処理の直列化**
   - 印刷ジョブおよびデバイスを開く処理（`listUsbPrinters` 等）は、必ず `src/services/printQueue.js` の `enqueue()` 経由で直列化する。
5. **レンダリング層と送信層の責務分離**
   - ReceiptLine のマークアップから ESC/POS コマンド文字列への変換（テキストモード・画像／ラスターモード双方）は `src/receiptline/render.js` に集約する。
   - 送信層（`usbDirect.js` / `printLan.js` / `printUsb.js`）は `renderReceiptCommand()` の結果を受け取って各トランスポートへ送出する責務に専念させ、接続方式を問わず共通のレンダリング機能が使えるようにする。
6. **言語・メッセージ**
   - Web UI のラベル・説明、API のエラーメッセージ・警告メッセージ、ドキュメントはすべて日本語で記載する。

## 開発・検証の役割分担

| 環境 | 担当 | 役割・実施内容 |
|---|---|---|
| **Ubuntu 環境** | AI エージェント | コード実装、依存関係更新、`npm run check`（構文確認）、`npm test`（`node --test` による単体テスト） |
| **Windows 実機環境** | 人間 | 実機プリンタ（USB 直接 / LAN / Bluetooth / Brother b-PAC）での印字検証・用紙幅やコマンド互換性の最終確認 |

## よく使うコマンド

- 依存パッケージ導入: `npm ci`
- サーバー起動: `npm start`（または `node server.js`）
- 構文チェック: `npm run check`
- 単体テスト実行: `npm test`（`node --test`）

## ブランチ・コミット運用

- `main` ブランチへ直接コミットせず、機能・修正ごとに作業ブランチを作成して開発する。
- `data/printerapiserver.db` や `node_modules/` など一時・実行時ファイルはコミットしない。
