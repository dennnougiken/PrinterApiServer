"use strict";

const receiptline = require("receiptline");
const { Resvg } = require("@resvg/resvg-js");
const { receiptlineDefaults } = require("../../config");

// ReceiptLine の SVG 出力における 1 桁あたりの基本ドット幅(203dpi で 48 桁 = 576 dots / 42 桁 = 504 dots)
const DOTS_PER_CHAR = 12;
// 1 行目(特に倍角文字 ^^)が SVG 上端やサーマルヘッドの印字開始位置で欠けないようにするための上余白(24px ≒ 3mm)
const TOP_PADDING_PX = 24;

/**
 * SVG の viewBox と height に上余白を追加する。
 * 横幅は変更せず 1:1 ドット等倍を維持するため、QR コードやバーコードがにじまない。
 *
 * @param {string} svg
 * @param {number} topPadding
 * @returns {string}
 */
function addSvgTopPadding(svg, topPadding) {
  if (!topPadding || topPadding <= 0) {
    return svg;
  }
  return svg.replace(
    /<svg([^>]*?)height="(\d+(?:\.\d+)?)px"([^>]*?)viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/,
    (_match, beforeHeight, heightStr, between, vbW, vbH) => {
      const nextHeight = Number(heightStr) + topPadding;
      const nextVbH = Number(vbH) + topPadding;
      return `<svg${beforeHeight}height="${nextHeight}px"${between}viewBox="0 -${topPadding} ${vbW} ${nextVbH}"`;
    }
  );
}

/**
 * SVG 文字列を PNG バッファへ同期変換する。
 * 指定フォント(例: Windows の MS Gothic)が存在しない環境(Ubuntu テスト環境等)でも、
 * loadSystemFonts: true のシステムフォントフォールバックによりエラーなく描画される。
 *
 * @param {string} svg
 * @param {object} profile
 * @returns {Buffer}
 */
function rasterizeSvgToPng(svg, profile) {
  const cpl = Number(profile.cpl) > 0 ? Number(profile.cpl) : receiptlineDefaults.cpl;
  const targetWidth = Math.max(1, Math.round(cpl * DOTS_PER_CHAR));
  const paddedSvg = addSvgTopPadding(svg, TOP_PADDING_PX);

  const fontOptions = { loadSystemFonts: true };
  if (typeof profile.fontFamily === "string" && profile.fontFamily.trim() !== "") {
    const family = profile.fontFamily.trim();
    fontOptions.defaultFontFamily = family;
    fontOptions.monospaceFamily = family;
    fontOptions.sansSerifFamily = family;
  }

  const resvg = new Resvg(paddedSvg, {
    background: "#ffffff",
    fitTo: { mode: "width", value: targetWidth },
    font: fontOptions,
  });
  return resvg.render().asPng();
}

/**
 * ReceiptLine 記法の文字列を ESC/POS コマンド文字列(バイナリ文字列)に変換する。
 *
 * - profile.asImage が false(既定): 従来のテキストベース ESC/POS を生成する。
 * - profile.asImage が true: SVG 化 → PNG ラスター化 → `{image:<base64>}` として
 *   ESC/POS 画像コマンドを生成する(日本語内蔵フォント非対応機向け)。
 *
 * @param {string} data ReceiptLine 記法の印刷データそのもの(ファイルパスではない)
 * @param {object} [profileOverrides] プリンタごとの上書き設定(cpl / encoding / command / asImage 等)
 * @returns {string}
 */
function renderReceiptCommand(data, profileOverrides = {}) {
  if (typeof data !== "string" || data.length === 0) {
    throw new Error("印刷データ(markup)が指定されていません。");
  }
  const profile = { ...receiptlineDefaults };
  for (const [key, value] of Object.entries(profileOverrides)) {
    if (value !== undefined && value !== null) {
      profile[key] = value;
    }
  }

  if (!profile.asImage) {
    return receiptline.transform(data, profile);
  }

  // 1. ReceiptLine で SVG を生成
  const svg = receiptline.transform(data, { ...profile, command: "svg" });
  // 2. @resvg/resvg-js で cpl * 12 px 幅の PNG バッファへ変換(上余白つき)
  const pngBuffer = rasterizeSvgToPng(svg, profile);
  // 3. Base64 化した画像を {image:...} として対象 command で ESC/POS 化(文字・バーコード鮮明化のため gradient: false)
  const imageMarkup = `{image:${pngBuffer.toString("base64")}}`;
  return receiptline.transform(imageMarkup, {
    ...profile,
    gradient: false,
  });
}

module.exports = { renderReceiptCommand, addSvgTopPadding };
