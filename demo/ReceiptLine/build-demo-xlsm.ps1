# PrinterApiServer レシート印刷デモ(ReceiptLine)用の Excel ブック(.xlsm)を生成する。
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File demo\ReceiptLine\build-demo-xlsm.ps1
#
# 必要: Excel(デスクトップ版)、
#       [トラスト センター] > [マクロの設定] > [VBA プロジェクト オブジェクト モデルへのアクセスを信頼する] が ON
# ReceiptDemo.bas(UTF-8)を CP932 に変換してブックへ取り込む。
# receipt-template.txt(UTF-8)を「テンプレート」シートの A 列に 1 行ずつ入れる。
# このファイルは UTF-8(BOM 付き)で保存すること(PowerShell 5.1 対策)。

param(
    [string]$OutPath = (Join-Path $PSScriptRoot "レシート印刷デモ.xlsm"),
    [string]$ServerUrl = "http://localhost:3000",
    [string]$PrinterName = "tm m10"
)

$ErrorActionPreference = "Stop"
$basPath = Join-Path $PSScriptRoot "ReceiptDemo.bas"
$tplPath = Join-Path $PSScriptRoot "receipt-template.txt"
$tmpBas = Join-Path $env:TEMP ("ReceiptDemo_" + [guid]::NewGuid().ToString("N") + ".bas")

# VBE の Import は ANSI(CP932)、改行 CRLF を前提にする
$src = [IO.File]::ReadAllText($basPath, [Text.Encoding]::UTF8)
$src = ($src -replace "`r`n", "`n") -replace "`n", "`r`n"
[IO.File]::WriteAllText($tmpBas, $src, [Text.Encoding]::GetEncoding(932))

$tplLines = ([IO.File]::ReadAllText($tplPath, [Text.Encoding]::UTF8) -replace "`r`n", "`n").TrimEnd("`n").Split("`n")

$xlOpenXMLWorkbookMacroEnabled = 52
$xlCenter = -4108
$xlLeft = -4131
$xlRight = -4152

$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false
try {
    $wb = $excel.Workbooks.Add()
    while ($wb.Worksheets.Count -gt 1) { $wb.Worksheets.Item($wb.Worksheets.Count).Delete() }

    # ---------------- レシート印刷 シート ----------------
    $ws = $wb.Worksheets.Item(1)
    $ws.Name = "レシート印刷"
    $ws.Cells.Font.Name = "Meiryo UI"
    $ws.Cells.Font.Size = 10
    $ws.Columns.Item(1).ColumnWidth = 26   # A: 差し込み名 / 品名
    $ws.Columns.Item(2).ColumnWidth = 12   # B: 値 / 単価
    $ws.Columns.Item(3).ColumnWidth = 8    # C: 数量
    $ws.Columns.Item(4).ColumnWidth = 12   # D: 金額
    $ws.Columns.Item(5).ColumnWidth = 44   # E: 説明

    $ws.Range("A1").Value2 = "PrinterApiServer レシート印刷デモ(ReceiptLine)"
    $ws.Range("A1").Font.Size = 16
    $ws.Range("A1").Font.Bold = $true

    # 設定(B:D を結合して入力欄にする)
    $settings = @(
        @(3, "サーバーURL", $ServerUrl, "PrinterApiServer を動かしている PC の IP アドレスとポート"),
        @(4, "テンプレート", "receipt", "PrinterApiServer に登録した ReceiptLine テンプレートのエイリアス"),
        @(5, "プリンタ", $PrinterName, "テンプレート登録時だけ使う(PrinterApiServer に登録したプリンタ名)"),
        @(6, "結果", "", "")
    )
    foreach ($s in $settings) {
        $row = $s[0]
        $ws.Cells.Item($row, 1).Value2 = $s[1]
        $ws.Cells.Item($row, 1).Font.Bold = $true
        $inp = $ws.Range($ws.Cells.Item($row, 2), $ws.Cells.Item($row, 4))
        $inp.Merge()
        $inp.HorizontalAlignment = $xlLeft
        $inp.Borders.LineStyle = 1
        if ($row -ne 6) { $inp.Interior.Color = 0xCCF2FF }   # 入力欄(薄い黄)
        $ws.Cells.Item($row, 2).Value2 = $s[2]
        $ws.Cells.Item($row, 5).Value2 = $s[3]
        $ws.Cells.Item($row, 5).Font.Color = 0x808080
    }
    $ws.Range("B6").Font.Color = 0x606060

    # 差し込み値: 9 行目=見出し / 10〜21 行目
    $ws.Range("A8").Value2 = "■ 差し込み値(テンプレートの {{ 差し込み名 }} に入る。計算式のセルは表示どおりの文字で送る)"
    $ws.Range("A8").Font.Bold = $true
    $ws.Range("A9").Value2 = "差し込み名"
    $ws.Range("B9").Value2 = "値"
    $ws.Range("E9").Value2 = "説明"
    $ws.Range("B9:D9").Merge()
    $vars = @(
        @("shop", "喫茶 PrinterApiServer", "店名(大きな文字)"),
        @("address", "東京都千代田区千代田1-1-1", "住所"),
        @("tel", "03-0000-0000", "電話番号"),
        @("date", "=NOW()", "日時(印刷時の日時。固定するなら文字で入力)"),
        @("no", "0001", "レシート番号"),
        @("total", "=SUM(D25:D39)", "合計(明細の金額の合計)"),
        @("tax", "=INT(B15*10/110)", "内消費税等(10% 内税として計算)"),
        @("paid", "3000", "お預かり"),
        @("change", "=B17-B15", "お釣り"),
        @("message", "ご来店ありがとうございました", "最後のメッセージ")
    )
    for ($i = 0; $i -lt 12; $i++) {
        $row = 10 + $i
        $ws.Range($ws.Cells.Item($row, 2), $ws.Cells.Item($row, 4)).Merge()
        $ws.Range($ws.Cells.Item($row, 2), $ws.Cells.Item($row, 4)).HorizontalAlignment = $xlLeft
        if ($i -lt $vars.Count) {
            $ws.Cells.Item($row, 1).Value2 = $vars[$i][0]
            $v = $vars[$i][1]
            if ($v.StartsWith("=")) {
                $ws.Cells.Item($row, 2).Formula = $v
            } else {
                $ws.Cells.Item($row, 2).NumberFormat = "@"
                $ws.Cells.Item($row, 2).Value2 = $v
            }
            $ws.Cells.Item($row, 5).Value2 = $vars[$i][2]
        }
    }
    $ws.Range("B13").NumberFormat = "yyyy/mm/dd hh:mm"
    $ws.Range("B15:B18").NumberFormat = "#,##0"
    $ws.Range("B17").NumberFormat = "#,##0"
    $ws.Range("B17").Value2 = [double]3000
    $ws.Range("B15:B16").Interior.Color = 0xF2F2F2   # 計算式(灰色)
    $ws.Range("B18").Interior.Color = 0xF2F2F2
    $ws.Range("B13").Interior.Color = 0xF2F2F2
    $ws.Range("E10:E21").Font.Color = 0x808080
    $varTbl = $ws.Range("A9:E21")
    $varTbl.Borders.LineStyle = 1
    $varTbl.Borders.Color = 0xBFBFBF

    # 明細: 24 行目=見出し / 25〜39 行目
    $ws.Range("A23").Value2 = "■ 明細(差し込み名 items として「品名 | 数量 | 金額」の行にして送る。品名が空の行は送らない)"
    $ws.Range("A23").Font.Bold = $true
    $ws.Range("A24").Value2 = "品名"
    $ws.Range("B24").Value2 = "単価"
    $ws.Range("C24").Value2 = "数量"
    $ws.Range("D24").Value2 = "金額"
    $ws.Range("A25:A39").NumberFormat = "@"
    $ws.Range("B25:B39").NumberFormat = "#,##0"
    $ws.Range("D25:D39").NumberFormat = "#,##0"
    $ws.Range("D25:D39").Formula = '=IF(OR(A25="",B25="",C25=""),"",B25*C25)'
    $ws.Range("D25:D39").Interior.Color = 0xF2F2F2
    $items = @(
        @("コーヒー", 450, 1),
        @("サンドイッチ", 380, 1),
        @("チーズケーキ", 420, 2)
    )
    for ($i = 0; $i -lt $items.Count; $i++) {
        $row = 25 + $i
        $ws.Cells.Item($row, 1).Value2 = $items[$i][0]
        $ws.Cells.Item($row, 2).Value2 = [double]$items[$i][1]
        $ws.Cells.Item($row, 3).Value2 = [double]$items[$i][2]
    }
    $itemTbl = $ws.Range("A24:D39")
    $itemTbl.Borders.LineStyle = 1
    $itemTbl.Borders.Color = 0xBFBFBF

    foreach ($hdrAddr in @("A9:E9", "A24:D24")) {
        $hdr = $ws.Range($hdrAddr)
        $hdr.Font.Bold = $true
        $hdr.Font.Color = 0xFFFFFF
        $hdr.Interior.Color = 0x7A4A1F
        $hdr.HorizontalAlignment = $xlCenter
    }

    $ws.Activate()
    $excel.ActiveWindow.DisplayGridlines = $false
    $ws.Range("A25").Select()

    # ---------------- VBA ----------------
    $null = $wb.VBProject.VBComponents.Import($tmpBas)

    # ---------------- ボタン ----------------
    # G 列の左端から 160pt 間隔で並べる(@(行, 何番目, 表示, マクロ))
    $btnLeft = $ws.Range("G3").Left
    $buttons = @(
        @(3, 0, "接続確認", "CheckConnection"),
        @(3, 1, "差し込み項目の確認", "CheckFields"),
        @(5, 0, "レシートを印刷", "PrintReceipt"),
        @(5, 1, "テンプレートを登録", "RegisterTemplate")
    )
    foreach ($b in $buttons) {
        $top = $ws.Cells.Item($b[0], 1).Top
        $btn = $ws.Buttons().Add($btnLeft + 160 * $b[1], $top, 150, 28)
        $btn.Caption = $b[2]
        $btn.OnAction = $b[3]
        $btn.Font.Size = 11
        $btn.Placement = 3   # xlFreeFloating
    }
    foreach ($rr in 3..7) { $ws.Rows.Item($rr).RowHeight = 18 }

    # ---------------- テンプレート シート ----------------
    $tpl = $wb.Worksheets.Add([Type]::Missing, $ws)
    $tpl.Name = "テンプレート"
    $tpl.Cells.Font.Name = "MS Gothic"
    $tpl.Columns.Item(1).ColumnWidth = 60
    $tpl.Columns.Item(1).NumberFormat = "@"   # "-" や "=" で始まる行を文字のまま入れる
    for ($i = 0; $i -lt $tplLines.Count; $i++) { $tpl.Cells.Item($i + 1, 1).Value2 = $tplLines[$i] }
    $tpl.Range("C1").Value2 = "← A 列が ReceiptLine のマークアップ(1 セル = 1 行)。{{ 名前 }} が差し込み名。"
    $tpl.Range("C2").Value2 = "   直したら「レシート印刷」シートの「テンプレートを登録」で PrinterApiServer に登録し直す。"
    $tpl.Range("C3").Value2 = "   元ファイル: PrinterApiServer リポジトリの demo/ReceiptLine/receipt-template.txt"
    $tpl.Range("C1:C3").Font.Name = "Meiryo UI"
    $tpl.Range("C1:C3").Font.Color = 0x808080

    # ---------------- 使い方 シート ----------------
    $help = $wb.Worksheets.Add([Type]::Missing, $tpl)
    $help.Name = "使い方"
    $help.Cells.Font.Name = "Meiryo UI"
    $help.Columns.Item(1).ColumnWidth = 120
    $lines = @(
        "PrinterApiServer レシート印刷デモ(ReceiptLine)",
        "",
        "■ 準備",
        "1. PrinterApiServer を起動した PC で、ReceiptLine プリンタ(例 TM-m10)を登録しておく(Web 画面の「プリンタ」)。",
        "2. PrinterApiServer の PC の Windows ファイアウォールで、待ち受けポート(既定 3000)への受信を許可する。",
        "3. このブックを開き、「コンテンツの有効化」でマクロを有効にする。",
        "   ※ メールやダウンロードで受け取ったファイルはマクロがブロックされる。エクスプローラーでファイルを右クリック >",
        "     [プロパティ] > [全般] の「セキュリティ: 許可する」にチェックを入れてから開き直す。",
        "4. 「レシート印刷」シートの「サーバーURL」を PrinterApiServer の PC のアドレスに書き換える(例 http://192.168.0.10:3000)。",
        "5. 「接続確認」ボタンで接続できることを確認する。",
        "6. 「プリンタ」に 1. で登録したプリンタ名を入れ、「テンプレートを登録」を押す。",
        "   「テンプレート」シートの内容が、テンプレート名(既定 receipt)で PrinterApiServer に登録される。既にあれば確認のうえ上書きする。",
        "",
        "■ 印刷",
        "・差し込み値と明細を入力して「レシートを印刷」。結果は「結果」欄に書かれる(OK / NG とエラー内容)。",
        "・差し込み値はセルの表示どおりの文字で送る(日時や金額の書式もそのまま)。",
        "・明細は品名が入っている行だけを送る。1 行が「品名 | 数量 | 金額」になり、長い品名は折り返される。",
        "・ReceiptLine の特殊文字(\ { | } - = _ "" ` ^ ~)はマクロがエスケープして送るので、そのまま入力してよい。",
        "・セル内改行は空白に置き換えて送る。",
        "",
        "■ テンプレートと差し込み名",
        "・「テンプレート」シートの A 列が ReceiptLine のマークアップで、{{ 名前 }} の所に差し込み値が入る。",
        "・{{ items }} には明細の行が入る(items だけはマクロが表の行を組み立てる)。",
        "・テンプレートで使っていない差し込み名を送っても無視される。テンプレートにあって送らなかった名前は空になる。",
        "・「差し込み項目の確認」ボタンはサーバーからテンプレートの差し込み名を取得し、足りない名前を差し込み値の表に追加する。",
        "",
        "■ 送っているリクエスト(参考)",
        "POST <サーバーURL>/api/print",
        "Content-Type: application/json; charset=utf-8",
        "{ ""template"": ""receipt"",",
        "  ""vars"": { ""shop"": ""喫茶 PrinterApiServer"", ""total"": ""1,670"", ..., ""items"": ""コーヒー | 1 | 450\nサンドイッチ | 1 | 380\n..."" } }",
        "",
        "マクロのソースは PrinterApiServer リポジトリの demo/ReceiptLine/ReceiptDemo.bas。ブックは demo/ReceiptLine/build-demo-xlsm.ps1 で再生成できる。"
    )
    for ($i = 0; $i -lt $lines.Count; $i++) {
        $help.Cells.Item($i + 1, 1).NumberFormat = "@"
        $help.Cells.Item($i + 1, 1).Value2 = $lines[$i]
    }
    $help.Range("A1").Font.Size = 14
    $help.Range("A1").Font.Bold = $true
    foreach ($i in 0..($lines.Count - 1)) {
        if ($lines[$i].StartsWith("■")) { $help.Cells.Item($i + 1, 1).Font.Bold = $true }
    }

    $ws.Activate()
    if (Test-Path $OutPath) { Remove-Item $OutPath -Force }
    $wb.SaveAs($OutPath, $xlOpenXMLWorkbookMacroEnabled)
    $wb.Close($false)
    Write-Host "作成しました: $OutPath"
}
finally {
    $excel.Quit()
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel)
    Remove-Item $tmpBas -ErrorAction SilentlyContinue
}
