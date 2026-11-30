"use strict";

/**
 * .lbx ファイル(実体はZIP)の中身を解析するモジュール。
 * 構成:
 *   - label.xml : 用紙設定・オブジェクト(テキスト/画像/バーコード等)の定義
 *   - prop.xml  : 作成者・作成日時などのメタ情報
 *   - Object*.bmp / *.png など : 画像オブジェクトの実データ
 */

const fs = require("node:fs");
const path = require("node:path");
const { readZip } = require("./zip");
const { parseXml, findFirst } = require("./xml");

function textOf(node) {
  return node ? node.text.trim() : undefined;
}

function parsePropXml(buffer) {
  const root = parseXml(buffer.toString("utf8"));
  const properties = {};
  for (const child of root.children) {
    const key = child.name.split(":").pop();
    properties[key] = textOf(child) || "";
  }
  return properties;
}

function parseObjectStyle(objectNode) {
  const styleNode = findFirst(objectNode, "pt:objectStyle");
  if (!styleNode) return {};

  const expandedNode = findFirst(styleNode, "pt:expanded");
  return {
    name: expandedNode ? expandedNode.attributes.objectName : undefined,
    x: styleNode.attributes.x,
    y: styleNode.attributes.y,
    width: styleNode.attributes.width,
    height: styleNode.attributes.height,
    angle: styleNode.attributes.angle,
  };
}

function parseObjectNode(objectNode) {
  const base = { type: objectNode.name, ...parseObjectStyle(objectNode) };

  if (objectNode.name === "text:text") {
    return { ...base, text: textOf(findFirst(objectNode, "pt:data")) };
  }

  if (objectNode.name === "image:image") {
    const styleNode = findFirst(objectNode, "image:imageStyle");
    return {
      ...base,
      fileName: styleNode ? styleNode.attributes.fileName : undefined,
      originalFileName: styleNode ? styleNode.attributes.originalName : undefined,
    };
  }

  if (objectNode.name === "barcode:barcode") {
    const barcodeStyle = findFirst(objectNode, "barcode:barcodeStyle");
    return {
      ...base,
      text: textOf(findFirst(objectNode, "pt:data")),
      protocol: barcodeStyle ? barcodeStyle.attributes.protocol : undefined,
    };
  }

  return base;
}

function parseLabelXml(buffer) {
  const root = parseXml(buffer.toString("utf8"));
  const paperNode = findFirst(root, "style:paper");
  const cutLineNode = findFirst(root, "style:cutLine");
  const objectsNode = findFirst(root, "pt:objects");

  const objects = objectsNode ? objectsNode.children.map(parseObjectNode) : [];

  return {
    paper: paperNode ? { ...paperNode.attributes } : {},
    cutLine: cutLineNode ? { ...cutLineNode.attributes } : {},
    objects,
  };
}

/**
 * .lbx ファイルを解析し、用紙設定・オブジェクト一覧・メタ情報を返す。
 * @param {string} lbxPath
 * @returns {{
 *   filePath: string,
 *   entries: {name: string, uncompressedSize: number, compressedSize: number}[],
 *   properties: object,
 *   paper: object,
 *   cutLine: object,
 *   objects: object[],
 * }}
 */
function parseLbxFile(lbxPath) {
  if (!fs.existsSync(lbxPath)) {
    throw new Error(`lbxファイルが見つかりません: ${lbxPath}`);
  }

  const buffer = fs.readFileSync(lbxPath);
  const files = readZip(buffer);

  const entries = [...files.entries()].map(([name, info]) => ({
    name,
    uncompressedSize: info.uncompressedSize,
    compressedSize: info.compressedSize,
  }));

  const labelXmlFile = files.get("label.xml");
  if (!labelXmlFile) {
    throw new Error("label.xml がZIP内に見つかりません。正しい .lbx ファイルか確認してください。");
  }
  const propXmlFile = files.get("prop.xml");

  return {
    filePath: path.resolve(lbxPath),
    entries,
    properties: propXmlFile ? parsePropXml(propXmlFile.data) : {},
    ...parseLabelXml(labelXmlFile.data),
  };
}

module.exports = { parseLbxFile };
