# PrinterApiServer

HTTP リクエストで **Brother ラベルプリンタ** と **ESC/POS 対応のレシートプリンタ** に印刷させる、
Windows 用の Web アプリ / Web API です。

- ブラウザの画面から、プリンタとテンプレートを登録して印刷できます
- Excel マクロや業務システムなど、HTTP が使えるものから JSON で印刷できます
- LAN 内の別の PC から、1 台の印刷用 PC に印刷を頼めます

## できること

| 種類 | テンプレート | 接続 |
|---|---|---|
| Brother ラベルプリンタ(QL-800 などの b-PAC 対応機) | P-touch Editor で作った `.lbx`。テキスト・バーコード・QR コードに差し込み | Windows のプリンタドライバ経由 |
| レシートプリンタ(EPSON TM-m10 などの ESC/POS 機) | [ReceiptLine](https://github.com/receiptline/receiptline) 記法の `.txt`。`{{ 名前 }}` に差し込み | LAN(TCP 9100)/ USB(Windows の共有プリンタ経由)/ **USB 直接(ドライバ不要)** |

- 印刷は 1 件ずつ順番に処理します(同時に届いた依頼も順に印刷します)
- レシートは、紙を使わずに画面でプレビューできます
- レシートプリンタは 58mm(既定: 35 文字)に加え、**80mm(48 文字 / 576 dots)** やカスタム文字数(`cpl`)を指定できます
- 日本語(Shift_JIS)内蔵フォント非対応の ESC/POS 機向けに、**画像モード(`asImage: true`)** で SVG をラスター画像化して印刷できます(コマンド種別 `epson` / `escpos` / `generic` の切替に対応)
- 「USB 直接」は Windows 標準の USB プリンタクラスドライバ(`usbprint.sys`)に直接書き込むため、
  メーカーのドライバを入れずに印刷できます(USB シリアル(COM ポート)の機種は対象外)

## 動作環境

- Windows 10 / 11(64bit)
- Node.js **22 以上**(`node:sqlite` を使うため)
- Brother を使う場合:
  - 各機種のプリンタドライバ
  - [b-PAC クライアントコンポーネント(64bit 版)](https://support.brother.co.jp/j/s/es/dev/ja/bpac/download/index.html)
- テンプレートの `.lbx` を作るには P-touch Editor が要ります(印刷するだけの PC には不要)

ドライバと b-PAC は本ソフトウェアに含まれていません。各社のサイトから入手してください。

## インストール

詳しい手順(画面写真つき)は [セットアップ手順書](doc/setup/セットアップ手順書.md) を見てください。

```
git clone https://github.com/dennnougiken/PrinterApiServer.git
cd PrinterApiServer
npm ci
```

(`依存パッケージのインストール.bat` をダブルクリックしても同じです)

## 起動

```
node server.js
```

(`サーバ起動.bat` をダブルクリックしても同じです)

ブラウザで `http://localhost:3000` を開くと画面が出ます。
別の PC からは `http://<この PC の IP アドレス>:3000` で開けます。

| 環境変数 | 既定値 | 内容 |
|---|---|---|
| `PORT` | `3000` | 待ち受けるポート |
| `HOST` | `0.0.0.0` | 待ち受けるアドレス(全部の NIC) |

登録したプリンタ・テンプレートは `data/` の下に保存されます。

## 使い方(画面)

1. **プリンター登録**:Brother は Windows のプリンタ名を、レシートは接続方法(LAN の IP / USB 共有名 / USB 直接)を選んで登録します
2. **テンプレート登録**:`.lbx` または `.txt` をドラッグ&ドロップして、エイリアス(呼び出し名)を付けます
3. **印刷テスト**:差し込む値を入れて印刷します

詳しい手順(画面写真つき)は [サーバ設定手順書](doc/config/サーバ設定手順書.md) を見てください。

## API

レスポンスは JSON です。エラーのときは `{ "ok": false, "error": "メッセージ" }` を返します。

| メソッド | パス | 内容 |
|---|---|---|
| `GET` | `/api/health` | 動作確認 |
| `GET` / `POST` | `/api/printers` | プリンタの一覧 / 登録 |
| `GET` / `DELETE` | `/api/printers/:name` | プリンタの取得 / 削除(使っているテンプレートがあると削除できません) |
| `GET` / `POST` | `/api/templates` | テンプレートの一覧 / 登録(`.lbx` は multipart の `file`) |
| `GET` / `DELETE` | `/api/templates/:alias` | テンプレートの取得 / 削除 |
| `GET` | `/api/templates/:alias/fields` | 差し込める項目の一覧 |
| `POST` | `/api/print` | テンプレートを使って印刷 |
| `POST` | `/api/print/receiptline` | ReceiptLine 記法やプレーンテキストを直接印刷 |
| `POST` | `/api/preview/receiptline` | レシートのプレビュー(SVG) |
| `GET` | `/api/windows-printers` | サーバー PC の Windows プリンタ一覧 |
| `GET` | `/api/usb-devices` | USB 直接で使えるプリンタの一覧 |

### 例:ラベルを印刷する

```
POST /api/print
Content-Type: application/json

{
  "template": "address",
  "fields": { "Name": "山田 太郎", "Address": "東京都千代田区…" },
  "copies": 1
}
```

複数枚をまとめて印刷するときは `labels` に配列で渡します。
`cut` は `"connected"`(最後にまとめてカット)か `"each"`(1 枚ずつカット)です。

```
{
  "template": "address",
  "labels": [
    { "Name": "山田 太郎" },
    { "Name": "佐藤 花子" }
  ],
  "cut": "each"
}
```

### 例:レシートを印刷する

```
POST /api/print
Content-Type: application/json

{
  "template": "receipt",
  "vars": { "shop": "サンプル商店", "total": "1,200" }
}
```

差し込む値はそのまま ReceiptLine に渡されます。値に ReceiptLine の特殊文字
(`\ { | } - = _ " ` ^ ~`)が入るときは、前に `\` を付けてください。

記法を使わずに文字どおり印刷したいときは `text` を使います。

```
POST /api/print/receiptline
Content-Type: application/json

{ "printer": "tm-m10", "text": "書いたとおりに\n  左寄せで印刷されます" }
```

## Excel からの印刷(デモ)

`demo/` に、Excel マクロから API を呼んで印刷するサンプルがあります。

- `demo/Brother/` — 宛名ラベル
- `demo/ReceiptLine/` — レシート(テンプレート `receipt-template.txt` つき)

マクロのソースは `.bas` です。`build-demo-xlsm.ps1` で `.xlsm` を作り直せます
(Excel の「VBA プロジェクト オブジェクト モデルへのアクセスを信頼する」をオンにする必要があります)。

## 注意

- **認証はありません。** 信頼できる LAN の中だけで使ってください。インターネットに公開しないでください
- 動作を確認した機種は Brother QL-800 と EPSON TM-m10 だけです

## 既知の制限

- **Windows 専用です。** Brother の印刷は b-PAC(Windows の COM)を使うため、ほかの OS では動きません
- **登録済みのプリンタ・テンプレートは変更できません。** 削除してから登録し直してください
  (テンプレートが使っているプリンタは削除できないので、先にテンプレートを削除します)
- **レシートの差し込み値はエスケープしません。** ReceiptLine の特殊文字は呼び出す側で `\` を付けてください
  (「例:レシートを印刷する」を参照)
- Brother のテンプレートで差し込めるのはテキストとバーコード / QR コードだけです(画像は差し替えられません)
- 印刷は、サーバー全体で 1 件ずつ順番に処理します(プリンタが別でも同時には印刷しません)
- 印刷の API は、印刷が終わってから(または失敗してから)応答を返します。
  ジョブの受付番号や、あとから状態を問い合わせる API はありません
- 「USB 直接」は Windows の USB プリンタクラスとして認識される機種だけが対象です。
  USB シリアル(COM ポート)の機種や、「ほかのデバイス」と表示される機種は使えません。
  メーカーのドライバなしで動くことを確認したのは EPSON TM-m10 だけです
- 画面とメッセージは日本語だけです

## ライセンス

[MIT License](LICENSE)

使っているパッケージ(express、multer、iconv-lite、receiptline、@resvg/resvg-js など)は、それぞれのライセンスに従います。

## 商標について

Brother、b-PAC、P-touch は Brother Industries, Ltd. の、EPSON、ESC/POS はセイコーエプソン株式会社の
商標または登録商標です。本ソフトウェアは各社の公式製品ではなく、各社とは関係ありません。
各社にお問い合わせしないでください。
