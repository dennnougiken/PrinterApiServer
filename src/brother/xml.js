"use strict";

/**
 * 依存パッケージなしの簡易XMLパーサー。
 * label.xml / prop.xml のような、CDATA・DTDを含まない単純なXMLを読める範囲で対応する
 * (名前空間の解決はせず、タグ名は "style:paper" のような接頭辞付き文字列のまま扱う)。
 */

const ENTITY_MAP = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, entity) => {
    if (entity[0] === "#") {
      const isHex = entity[1] === "x" || entity[1] === "X";
      const code = isHex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isNaN(code) ? match : String.fromCodePoint(code);
    }
    return Object.prototype.hasOwnProperty.call(ENTITY_MAP, entity) ? ENTITY_MAP[entity] : match;
  });
}

function parseAttributes(attrString) {
  const attributes = {};
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*"([^"]*)"|([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*'([^']*)'/g;
  let match;
  while ((match = attrRegex.exec(attrString)) !== null) {
    const name = match[1] || match[3];
    const value = match[2] !== undefined ? match[2] : match[4];
    attributes[name] = decodeEntities(value);
  }
  return attributes;
}

/**
 * @param {string} xmlString
 * @returns {{name: string, attributes: object, children: object[], text: string}} ルート要素
 */
function parseXml(xmlString) {
  const len = xmlString.length;
  let pos = 0;
  const root = { name: "#document", attributes: {}, children: [], text: "" };
  const stack = [root];

  while (pos < len) {
    const ltIndex = xmlString.indexOf("<", pos);
    if (ltIndex === -1) break;

    if (ltIndex > pos) {
      const text = xmlString.slice(pos, ltIndex);
      if (text.trim() !== "") {
        stack[stack.length - 1].text += decodeEntities(text);
      }
    }

    if (xmlString.startsWith("<?", ltIndex)) {
      const end = xmlString.indexOf("?>", ltIndex);
      pos = end === -1 ? len : end + 2;
      continue;
    }
    if (xmlString.startsWith("<!--", ltIndex)) {
      const end = xmlString.indexOf("-->", ltIndex);
      pos = end === -1 ? len : end + 3;
      continue;
    }
    if (xmlString.startsWith("<![CDATA[", ltIndex)) {
      const end = xmlString.indexOf("]]>", ltIndex);
      const content = xmlString.slice(ltIndex + 9, end === -1 ? len : end);
      stack[stack.length - 1].text += content;
      pos = end === -1 ? len : end + 3;
      continue;
    }
    if (xmlString.startsWith("<!", ltIndex)) {
      const end = xmlString.indexOf(">", ltIndex);
      pos = end === -1 ? len : end + 1;
      continue;
    }
    if (xmlString.startsWith("</", ltIndex)) {
      const end = xmlString.indexOf(">", ltIndex);
      if (end === -1) {
        pos = len;
        break;
      }
      if (stack.length > 1) stack.pop();
      pos = end + 1;
      continue;
    }

    // 開始タグ / 自己終了タグ。属性値内の '>' に惑わされないよう引用符の中は無視して終端を探す。
    let nameEnd = ltIndex + 1;
    while (nameEnd < len && !/[\s/>]/.test(xmlString[nameEnd])) nameEnd++;
    const tagName = xmlString.slice(ltIndex + 1, nameEnd);

    let tagEnd = nameEnd;
    let quoteChar = null;
    while (tagEnd < len) {
      const ch = xmlString[tagEnd];
      if (quoteChar) {
        if (ch === quoteChar) quoteChar = null;
      } else if (ch === '"' || ch === "'") {
        quoteChar = ch;
      } else if (ch === ">") {
        break;
      }
      tagEnd++;
    }

    const rawInner = xmlString.slice(nameEnd, tagEnd);
    const selfClosing = rawInner.trimEnd().endsWith("/");
    const attrString = selfClosing ? rawInner.trimEnd().slice(0, -1) : rawInner;

    const node = {
      name: tagName,
      attributes: parseAttributes(attrString),
      children: [],
      text: "",
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);

    pos = tagEnd + 1;
  }

  return root.children[0] || root;
}

function findAll(node, tagName, results = []) {
  if (!node) return results;
  for (const child of node.children) {
    if (child.name === tagName) results.push(child);
    findAll(child, tagName, results);
  }
  return results;
}

function findFirst(node, tagName) {
  return findAll(node, tagName)[0];
}

module.exports = { parseXml, findAll, findFirst, decodeEntities };
