"use strict";

/**
 * Brother b-PAC SDK を使って .lbx テンプレートを印刷するライブラリ。
 *
 * CLI / SQLite / Node バージョン再実行チェックは PrinterApiServer 側の責務のため含めない。
 *
 * b-PAC SDK は Windows 用の COM コンポーネント (ProgID: "bpac.Document")。
 * Node.js から COM を直接呼ぶ手段が無いため、一時 .ps1 を生成して powershell.exe を
 * 子プロセスとして起動し、PowerShell 側で b-PAC を操作する。
 */

const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { parseLbxFile } = require("./lbx");

// b-PAC (IDocument.StartPrint) が使う印刷オプションのビットマスク。
// - PrintOut() の option 引数は無効(常に 0)。カット方式は StartPrint() の option で指定する。
const PRINT_OPTION = {
  NONE: 0, // bpoDefault: 現在のドライバーの設定を引き継ぐ
  AUTO_CUT: 0x1, // bpoAutoCut: 1枚ずつカットする
  CUT_AT_END: 0x04000000, // bpoCutAtEnd: 複数枚印刷時、最後のラベルでのみカットする
};

/**
 * `cut` で指定されたカットモードを b-PAC の PrintOptionConstants に変換する。
 * @param {string} cutMode "" | "each" | "connected"
 */
function resolveCutOption(cutMode) {
  if (!cutMode) {
    return PRINT_OPTION.NONE;
  }
  if (cutMode === "each") {
    return PRINT_OPTION.AUTO_CUT;
  }
  if (cutMode === "connected") {
    return PRINT_OPTION.CUT_AT_END;
  }
  throw new Error(
    `cut の値が不正です: "${cutMode}"。"each"(1枚ずつカットする) または ` +
      `"connected"(繋げて印刷し最後にまとめてカットする) を指定してください。`
  );
}

/**
 * PowerShell の二重引用符文字列リテラルに安全に埋め込めるようにエスケープする。
 * @param {string} value
 */
function escapePsString(value) {
  return String(value)
    .replace(/`/g, "``")
    .replace(/\$/g, "`$")
    .replace(/"/g, '`"');
}

/**
 * ラベルごとの差し込み値({ 名前: 値 })を、テキストオブジェクト用と
 * バーコード/QRコードオブジェクト用の実行計画に振り分ける。
 *
 * テキスト: b-PAC の Objects.Count は templateMergeTarget="LABELLIST" のオブジェクトを
 * 含めず、GetTextIndex(name) も使えない(名前ではなくテンプレート上の初期テキストで
 * 引く仕様のため)。そこで label.xml をパースして得たテキストオブジェクトの出現順を
 * 逆順にしたものを SetText のインデックス順とみなす。この逆順規則は実機 1 件のみの
 * 確認のため、印刷直前に GetText(index) で内容を検証する。
 *
 * バーコード/QR: GetBarcodeIndex(objectName) がオブジェクト名で直接引けることを実機
 * 確認済み(Objects.Count が 0 の LABELLIST テンプレートでも動作する)。読み取り用の
 * API(GetBarcodeData 相当)が存在しないため、テキストのような事前検証はできない。
 *
 * 複数枚を同じジョブで印刷する場合、2枚目以降の GetText の実際値は「直前のラベルで
 * SetText した値」になるため、インデックスごとに期待値をラベルをまたいで追跡する。
 *
 * @param {string} templatePath
 * @param {Array<Record<string, string>>} labelFieldsList
 * @returns {Array<{
 *   textPlan: Array<{index: number, name: string, expectedText: string, value: string}>,
 *   barcodePlan: Array<{name: string, value: string}>,
 * }>}
 */
function resolveMultiLabelPrintPlans(templatePath, labelFieldsList) {
  const hasAnyField = labelFieldsList.some((fields) => Object.keys(fields).length > 0);
  if (!hasAnyField) {
    return labelFieldsList.map(() => ({ textPlan: [], barcodePlan: [] }));
  }

  const info = parseLbxFile(templatePath);
  const textObjectsXmlOrder = info.objects.filter((obj) => obj.type === "text:text");
  const barcodeObjects = info.objects.filter((obj) => obj.type === "barcode:barcode");
  const barcodeNames = new Set(barcodeObjects.map((obj) => obj.name));
  const reversed = [...textObjectsXmlOrder].reverse();

  const nameToIndex = new Map();
  reversed.forEach((obj, index) => {
    nameToIndex.set(obj.name, index);
  });

  const expectedByIndex = new Map();
  reversed.forEach((obj, index) => {
    expectedByIndex.set(index, obj.text);
  });

  const availableNames = () =>
    [...reversed.map((obj) => obj.name), ...barcodeObjects.map((obj) => obj.name)].join(", ") || "(なし)";

  return labelFieldsList.map((fields) => {
    const textPlan = [];
    const barcodePlan = [];
    for (const name of Object.keys(fields)) {
      const value = fields[name];
      if (nameToIndex.has(name) && barcodeNames.has(name)) {
        throw new Error(`オブジェクト名 "${name}" がテキストとバーコードの両方に存在し、一意に決まりません。`);
      }
      if (nameToIndex.has(name)) {
        const index = nameToIndex.get(name);
        textPlan.push({ index, name, expectedText: expectedByIndex.get(index), value });
        expectedByIndex.set(index, value);
      } else if (barcodeNames.has(name)) {
        barcodePlan.push({ name, value });
      } else {
        throw new Error(`オブジェクト "${name}" がテンプレートに見つかりません。利用可能な名前: ${availableNames()}`);
      }
    }
    return { textPlan, barcodePlan };
  });
}

/**
 * textPlan から、検証つきで SetText を呼び出す PowerShell コード断片を生成する。
 * @param {Array<{index: number, name: string, expectedText: string, value: string}>} setTextPlan
 */
function buildSetTextScript(setTextPlan) {
  if (setTextPlan.length === 0) {
    return "";
  }

  const lines = ["    # 差し込みテキストの設定(内容検証つき)"];
  setTextPlan.forEach(({ index, name, expectedText, value }, i) => {
    const actualVar = `actual${i}`;
    const escName = escapePsString(name);
    const escExpected = escapePsString(expectedText);
    const escValue = escapePsString(value);
    lines.push(`    $${actualVar} = ""`);
    lines.push(`    if (-not $doc.GetText(${index}, [ref]$${actualVar})) {`);
    lines.push(`        throw "テキストの読み取りに失敗しました (index=${index}, name=${escName})"`);
    lines.push(`    }`);
    lines.push(`    if ($${actualVar} -ne "${escExpected}") {`);
    lines.push(
      `        throw "オブジェクト '${escName}' (index=${index}) の内容が想定と異なります。期待値='${escExpected}' 実際='$${actualVar}'。テンプレートの構成が変わった可能性があります。"`
    );
    lines.push(`    }`);
    lines.push(`    if (-not $doc.SetText(${index}, "${escValue}")) {`);
    lines.push(`        throw "テキストの設定に失敗しました: ${escName}"`);
    lines.push(`    }`);
  });
  return lines.join("\n");
}

/**
 * barcodePlan から、GetBarcodeIndex(name) + SetBarcodeData(index, value) を呼び出す
 * PowerShell コード断片を生成する。GetBarcodeData 相当の読み取り API が b-PAC に無いため、
 * テキストのような設定前後の内容検証はできない(index が見つからない場合と SetBarcodeData
 * の戻り値のみチェックする)。
 * @param {Array<{name: string, value: string}>} barcodePlan
 */
function buildSetBarcodeScript(barcodePlan) {
  if (barcodePlan.length === 0) {
    return "";
  }

  const lines = ["    # 差し込みバーコード/QRコードデータの設定"];
  barcodePlan.forEach(({ name, value }, i) => {
    const idxVar = `bcIdx${i}`;
    const escName = escapePsString(name);
    const escValue = escapePsString(value);
    lines.push(`    $${idxVar} = $doc.GetBarcodeIndex("${escName}")`);
    lines.push(`    if ($${idxVar} -lt 0) {`);
    lines.push(`        throw "バーコード/QRコードオブジェクト '${escName}' がテンプレートに見つかりません。"`);
    lines.push(`    }`);
    lines.push(`    if (-not $doc.SetBarcodeData($${idxVar}, "${escValue}")) {`);
    lines.push(`        throw "バーコード/QRコードデータの設定に失敗しました: ${escName}"`);
    lines.push(`    }`);
  });
  return lines.join("\n");
}

/**
 * b-PAC を COM 経由で操作する PowerShell スクリプトを生成する。
 * @param {{templatePath: string, printerName: string, copies: number, labels: Array<ReturnType<typeof resolveMultiLabelPrintPlans>[number]>, cutOption: number}} opts
 */
function buildPrintScript({ templatePath, printerName, copies, labels, cutOption }) {
  const labelScripts = labels
    .map(({ textPlan, barcodePlan }, i) => {
      const setTextScript = buildSetTextScript(textPlan);
      const setBarcodeScript = buildSetBarcodeScript(barcodePlan);
      const labelNo = i + 1;
      return `
    # --- ラベル ${labelNo}/${labels.length} ---
${setTextScript}
${setBarcodeScript}
        if (-not $doc.PrintOut($Copies, 0)) {
            throw "ラベル ${labelNo}/${labels.length} の印刷に失敗しました。プリンタの接続状態を確認してください。"
        }`;
    })
    .join("\n");

  return `
# Windows PowerShell 5.1 はコンソール出力を既定のシステムコードページで扱うため、
# 日本語メッセージが文字化けしないよう明示的に UTF-8 に固定する。
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"
$TemplatePath = "${templatePath.replace(/"/g, '""')}"
$PrinterName  = "${(printerName || "").replace(/"/g, '""')}"
$Copies       = ${copies}
$CutOption    = ${cutOption}

$doc = $null
try {
    $doc = New-Object -ComObject bpac.Document

    if (-not $doc.Open($TemplatePath)) {
        throw "テンプレートファイルを開けませんでした: $TemplatePath"
    }

    try {
        if ($PrinterName -ne "") {
            if (-not $doc.SetPrinter($PrinterName, $false)) {
                throw "プリンタを設定できませんでした: $PrinterName"
            }
        }

        Write-Output ("USING_PRINTER:" + $doc.GetPrinterName())

        if (-not $doc.StartPrint("", $CutOption)) {
            throw "印刷の開始に失敗しました。"
        }

        try {
${labelScripts}
        } finally {
            $doc.EndPrint() | Out-Null
        }
    } finally {
        $doc.Close() | Out-Null
    }

    Write-Output "PRINT_RESULT:SUCCESS"
} catch {
    Write-Error $_.Exception.Message
    exit 1
} finally {
    if ($doc) {
        [System.Runtime.InteropServices.Marshal]::ReleaseComObject($doc) | Out-Null
    }
}
`;
}

/**
 * .lbx テンプレートを印刷する。
 * @param {string} templatePath 印刷する .lbx ファイルの絶対パス
 * @param {object} [options]
 * @param {string} [options.printerName] 使用する Windows プリンタ名。省略時はテンプレートの保存値。
 * @param {number} [options.copies=1] ラベル1枚あたりの印刷部数
 * @param {Record<string, string>} [options.fields] 単一ラベルの差し込みテキスト・バーコード/QRコードデータ
 *   (テンプレート内のテキストオブジェクト名・バーコード/QRコードオブジェクト名どちらも同じ場所で指定できる)
 * @param {Array<Record<string, string>>} [options.labels] 複数枚を値違いで印刷する場合。指定時は fields より優先。
 * @param {string} [options.cutMode] "" | "each" | "connected"
 * @returns {Promise<string>} 実際に使用されたプリンタ名
 */
function printLabel(templatePath, options = {}) {
  const { printerName = "", copies = 1, fields = {}, labels, cutMode = "" } = options;

  if (!fs.existsSync(templatePath)) {
    return Promise.reject(new Error(`テンプレートファイルが見つかりません: ${templatePath}`));
  }

  const labelFieldsList = labels && labels.length > 0 ? labels : [fields];

  let cutOption;
  let printPlans;
  try {
    cutOption = resolveCutOption(cutMode);
    printPlans = resolveMultiLabelPrintPlans(templatePath, labelFieldsList);
  } catch (err) {
    return Promise.reject(err);
  }

  const script = buildPrintScript({ templatePath, printerName, copies, labels: printPlans, cutOption });
  const scriptPath = path.join(os.tmpdir(), `bpac-print-${crypto.randomUUID()}.ps1`);
  // PowerShell 5.1 は BOM 無し .ps1 をシステムコードページで読むため BOM 付き UTF-8 で保存する。
  const BOM = "\uFEFF";
  fs.writeFileSync(scriptPath, BOM + script, "utf8");

  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
      { windowsHide: true },
      (error, stdout, stderr) => {
        fs.unlink(scriptPath, () => {});

        if (error) {
          reject(new Error(stderr.trim() || error.message));
          return;
        }

        const usedPrinterMatch = stdout.match(/USING_PRINTER:(.*)/);
        const usedPrinter = usedPrinterMatch ? usedPrinterMatch[1].trim() : "";

        if (!stdout.includes("PRINT_RESULT:SUCCESS")) {
          reject(new Error(stderr.trim() || "印刷に失敗しました。"));
          return;
        }

        resolve(usedPrinter);
      }
    );
  });
}

module.exports = {
  printLabel,
  parseLbxFile,
  resolveCutOption,
  resolveMultiLabelPrintPlans,
};
