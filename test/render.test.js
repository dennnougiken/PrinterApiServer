"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { renderReceiptCommand, addSvgTopPadding } = require("../src/receiptline/render");

const SAMPLE_MARKUP = [
  "^^テスト商店 80mm レシート",
  "------------------------",
  "ブレンドコーヒー | 1 | 450",
  "チーズケーキ | 2 | 1,000",
  "------------------------",
  "^合計 | ^1,450",
  "{code:123456789012;option:code128}",
  "{code:https://example.com/receipt/001;option:qrcode}",
].join("\n");

describe("renderReceiptCommand", () => {
  it("throws when markup is empty or not a string", () => {
    assert.throws(() => renderReceiptCommand(""), /印刷データ/);
    assert.throws(() => renderReceiptCommand(null), /印刷データ/);
  });

  it("renders traditional text-based ESC/POS when asImage is false (default)", () => {
    const out = renderReceiptCommand("テスト印刷\nコーヒー | 450", {
      cpl: 35,
      encoding: "shiftjis",
      command: "epson",
      asImage: false,
    });
    assert.strictEqual(typeof out, "string");
    assert.ok(out.length > 0);
    const buf = Buffer.from(out, "binary");
    // ESC @ (初期化コマンド) を含む
    assert.ok(buf.includes(Buffer.from([0x1b, 0x40])));
    // テキストのみなので GS ( L / GS v 0 ラスター画像は含まない
    assert.strictEqual(buf.includes(Buffer.from([0x1d, 0x28, 0x4c])), false);
    assert.strictEqual(buf.includes(Buffer.from([0x1d, 0x76, 0x30])), false);
  });

  it("renders Japanese + barcode + QR as ESC/POS image with GS ( L for epson and escpos", () => {
    for (const command of ["epson", "escpos"]) {
      const out = renderReceiptCommand(SAMPLE_MARKUP, {
        cpl: 48,
        encoding: "shiftjis",
        command,
        asImage: true,
      });
      assert.strictEqual(typeof out, "string");
      assert.ok(out.length > 1000, `${command} で画像バイナリが生成されること`);
      const buf = Buffer.from(out, "binary");
      // GS ( L (1D 28 4C) グラフィックスコマンドが含まれること
      assert.ok(buf.includes(Buffer.from([0x1d, 0x28, 0x4c])), `${command} は GS ( L を含むこと`);
    }
  });

  it("renders 80mm (cpl=48 -> 576 dots) raster image with GS v 0 for generic command", () => {
    const out = renderReceiptCommand(SAMPLE_MARKUP, {
      cpl: 48,
      encoding: "shiftjis",
      command: "generic",
      asImage: true,
    });
    assert.strictEqual(typeof out, "string");
    assert.ok(out.length > 1000);
    const buf = Buffer.from(out, "binary");
    // GS v 0 (1D 76 30) ラスタービットイメージコマンドが含まれること
    const idx = buf.indexOf(Buffer.from([0x1d, 0x76, 0x30]));
    assert.ok(idx >= 0, "generic は GS v 0 を含むこと");
    // GS v 0 m xL xH yL yH → xBytes = 576 / 8 = 72 (0x48, 0x00)
    const xBytes = buf[idx + 4] | (buf[idx + 5] << 8);
    assert.strictEqual(xBytes, (48 * 12) / 8, "cpl=48 の横幅が 576 dots (72 bytes) であること");
  });

  it("renders 80mm standard (cpl=42 -> 504 dots) raster image with GS v 0 for generic command", () => {
    const out = renderReceiptCommand(SAMPLE_MARKUP, {
      cpl: 42,
      encoding: "shiftjis",
      command: "generic",
      asImage: true,
    });
    const buf = Buffer.from(out, "binary");
    const idx = buf.indexOf(Buffer.from([0x1d, 0x76, 0x30]));
    assert.ok(idx >= 0, "generic は GS v 0 を含むこと");
    const xBytes = buf[idx + 4] | (buf[idx + 5] << 8);
    assert.strictEqual(xBytes, (42 * 12) / 8, "cpl=42 の横幅が 504 dots (63 bytes) であること");
  });

  it("adds top padding to SVG viewBox and height without altering width", () => {
    const svg = '<svg width="576px" height="100px" viewBox="0 0 576 100" xmlns="http://www.w3.org/2000/svg"></svg>';
    const padded = addSvgTopPadding(svg, 24);
    assert.ok(padded.includes('width="576px"'));
    assert.ok(padded.includes('height="124px"'));
    assert.ok(padded.includes('viewBox="0 -24 576 124"'));
  });

  it("falls back cleanly even when configured fontFamily is not installed", () => {
    const out = renderReceiptCommand("日本語フォールバック検証", {
      cpl: 48,
      command: "generic",
      asImage: true,
      fontFamily: "NonExistentFontFamily_ForTest",
    });
    assert.strictEqual(typeof out, "string");
    assert.ok(out.length > 0);
    assert.ok(Buffer.from(out, "binary").includes(Buffer.from([0x1d, 0x76, 0x30])));
  });
});
