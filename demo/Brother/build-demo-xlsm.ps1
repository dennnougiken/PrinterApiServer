# PrinterApiServer 宛名ラベル印刷デモ用の Excel ブック(.xlsm)を生成する。
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File demo\Brother\build-demo-xlsm.ps1
#
# 必要: Excel(デスクトップ版)、
#       [トラスト センター] > [マクロの設定] > [VBA プロジェクト オブジェクト モデルへのアクセスを信頼する] が ON
# PrinterApiServerDemo.bas(UTF-8)を CP932 に変換してブックへ取り込む。
# このファイルは UTF-8(BOM 付き)で保存すること(PowerShell 5.1 対策)。

param(
    [string]$OutPath = (Join-Path $PSScriptRoot "宛名ラベル印刷デモ.xlsm"),
    [string]$ServerUrl = "http://localhost:3000"
)

$ErrorActionPreference = "Stop"
$basPath = Join-Path $PSScriptRoot "PrinterApiServerDemo.bas"
$tmpBas = Join-Path $env:TEMP ("PrinterApiServerDemo_" + [guid]::NewGuid().ToString("N") + ".bas")

# VBE の Import は ANSI(CP932)、改行 CRLF を前提にする
$src = [IO.File]::ReadAllText($basPath, [Text.Encoding]::UTF8)
$src = ($src -replace "`r`n", "`n") -replace "`n", "`r`n"
[IO.File]::WriteAllText($tmpBas, $src, [Text.Encoding]::GetEncoding(932))

$xlOpenXMLWorkbookMacroEnabled = 52
$xlValidateList = 3
$xlCenter = -4108
$xlTop = -4160

$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false
try {
    $wb = $excel.Workbooks.Add()
    while ($wb.Worksheets.Count -gt 1) { $wb.Worksheets.Item($wb.Worksheets.Count).Delete() }

    # ---------------- 宛名ラベル印刷 シート ----------------
    $ws = $wb.Worksheets.Item(1)
    $ws.Name = "宛名ラベル印刷"
    $ws.Cells.Font.Name = "Meiryo UI"
    $ws.Cells.Font.Size = 10

    $ws.Range("A1").Value2 = "PrinterApiServer 宛名ラベル印刷デモ(address.lbx)"
    $ws.Range("A1").Font.Size = 16
    $ws.Range("A1").Font.Bold = $true

    $settings = @(
        @("A3", "サーバーURL", "C3", $ServerUrl, "PrinterApiServer を動かしている PC の IP アドレスとポート"),
        @("A4", "テンプレート", "C4", "address", "PrinterApiServer に登録したテンプレートのエイリアス"),
        @("A5", "部数", "C5", "1", "各ラベルの印刷枚数(1〜99)"),
        @("A6", "カット", "C6", "1枚ずつカット", "QL-800 のカット方法")
    )
    foreach ($s in $settings) {
        $ws.Range($s[0]).Value2 = $s[1]
        $ws.Range($s[0]).Font.Bold = $true
        $ws.Range($s[2]).Value2 = $s[3]
        $inp = $ws.Range($s[2]).Resize(1, 2)          # C:D を結合して入力欄にする
        $inp.Merge()
        $inp.Interior.Color = 0xCCF2FF   # 入力欄(薄い黄)
        $inp.Borders.LineStyle = 1
        $inp.HorizontalAlignment = -4131
        $ws.Range($s[2]).Offset(0, 2).Value2 = $s[4]
        $ws.Range($s[2]).Offset(0, 2).Font.Color = 0x808080
    }
    $ws.Range("C5").Formula = "1"
    $v = $ws.Range("C6").Validation
    $v.Delete()
    $v.Add($xlValidateList, 1, 1, "指定なし,1枚ずつカット,最後にまとめてカット")
    $v = $ws.Range("C5").Validation
    $v.Delete()
    $v.Add(1, 1, 1, "1", "99")   # xlValidateWholeNumber, between

    $ws.Range("A8").Value2 = "使い方: 印刷したい行を選んで「選択行を印刷」、または A 列に ○ を付けて「○の行を印刷」。セル内改行は Alt+Enter。"
    $ws.Range("A8").Font.Color = 0x606060

    # 表: 9 行目=種別 / 10 行目=差し込み名 / 11 行目=見出し / 12 行目〜データ
    $ws.Range("A9").Value2 = "種別"
    $ws.Range("A10").Value2 = "差し込み名"
    $ws.Range("A11").Value2 = "印刷"
    $ws.Range("B11").Value2 = "結果"
    $fields = @(
        @("text", "PostNo", "郵便番号", 14),
        @("text", "prefecture", "都道府県", 10),
        @("text", "municipalities", "市区町村", 14),
        @("text", "addressDetail", "番地・建物", 28),
        @("text", "name", "宛名", 28),
        @("barcode", "Barcode", "バーコード(CODE39)", 16),
        @("barcode", "QR1", "QRコード", 26)
    )
    for ($i = 0; $i -lt $fields.Count; $i++) {
        $col = 3 + $i
        $ws.Cells.Item(9, $col).Value2 = $fields[$i][0]
        $ws.Cells.Item(10, $col).Value2 = $fields[$i][1]
        $ws.Cells.Item(11, $col).Value2 = $fields[$i][2]
        $ws.Columns.Item($col).ColumnWidth = $fields[$i][3]
    }
    $lastCol = 2 + $fields.Count
    $ws.Columns.Item(1).ColumnWidth = 11
    $ws.Columns.Item(2).ColumnWidth = 30
    $meta = $ws.Range($ws.Cells.Item(9, 1), $ws.Cells.Item(10, $lastCol))
    $meta.Font.Color = 0x808080
    $meta.Font.Size = 8
    $hdr = $ws.Range($ws.Cells.Item(11, 1), $ws.Cells.Item(11, $lastCol))
    $hdr.Font.Bold = $true
    $hdr.Font.Color = 0xFFFFFF
    $hdr.Interior.Color = 0x7A4A1F
    $hdr.HorizontalAlignment = $xlCenter

    # データ欄は文字列書式(郵便番号・バーコードの先頭 0 を守る)
    $ws.Range($ws.Cells.Item(12, 3), $ws.Cells.Item(1000, $lastCol)).NumberFormat = "@"
    $ws.Range($ws.Cells.Item(12, 1), $ws.Cells.Item(1000, $lastCol)).VerticalAlignment = $xlTop
    $ws.Range($ws.Cells.Item(12, 1), $ws.Cells.Item(1000, 1)).HorizontalAlignment = $xlCenter
    $ws.Range($ws.Cells.Item(12, 3), $ws.Cells.Item(1000, $lastCol)).WrapText = $true
    $ws.Range($ws.Cells.Item(12, 2), $ws.Cells.Item(1000, 2)).Font.Color = 0x606060

    # サンプルデータ(架空の住所)
    $lf = "`n"
    $samples = @(
        # 注意: PowerShell では , が + より先に結合するので、連結は必ず ( ) で囲む
        @("○", "〒100-0001", "東京都", "千代田区", ("千代田1-1-1" + $lf + "サンプルビル3階"), ("株式会社サンプル" + $lf + "総務部" + $lf + "山田 太郎 様"), "1000001", "https://example.com/"),
        @("", "〒530-0001", "大阪府", "大阪市北区", "梅田2-2-2", ("見本商事株式会社" + $lf + "営業部 御中"), "5300001", "ORDER-0002"),
        @("", "〒812-0011", "福岡県", "福岡市博多区", ("博多駅前3-3-3" + $lf + "テストタワー10F"), "鈴木 花子 様", "", "")
    )
    for ($r = 0; $r -lt $samples.Count; $r++) {
        $row = 12 + $r
        $ws.Cells.Item($row, 1).Value2 = $samples[$r][0]
        for ($c = 1; $c -lt $samples[$r].Count; $c++) {
            $ws.Cells.Item($row, 2 + $c).Value2 = $samples[$r][$c]
        }
    }
    $null = $ws.Range("A12:A14").EntireRow.AutoFit()
    $tbl = $ws.Range($ws.Cells.Item(11, 1), $ws.Cells.Item(30, $lastCol))
    $tbl.Borders.LineStyle = 1
    $tbl.Borders.Color = 0xBFBFBF

    $ws.Activate()
    $excel.ActiveWindow.FreezePanes = $false
    $ws.Range("A12").Select()
    $excel.ActiveWindow.FreezePanes = $true
    $excel.ActiveWindow.DisplayGridlines = $false

    # ---------------- VBA ----------------
    $null = $wb.VBProject.VBComponents.Import($tmpBas)

    # ---------------- ボタン ----------------
    # H 列の左端から 160pt 間隔で並べる(@(行, 何番目, 表示, マクロ))
    $btnLeft = $ws.Range("H3").Left
    $buttons = @(
        @(3, 0, "接続確認", "CheckConnection"),
        @(3, 1, "差し込み項目の確認", "CheckFields"),
        @(5, 0, "選択行を印刷", "PrintSelectedRows"),
        @(5, 1, "○の行を印刷", "PrintMarkedRows"),
        @(5, 2, "結果をクリア", "ClearResults")
    )
    foreach ($b in $buttons) {
        $top = $ws.Cells.Item($b[0], 1).Top
        $btn = $ws.Buttons().Add($btnLeft + 160 * $b[1], $top, 150, 28)
        $btn.Caption = $b[2]
        $btn.OnAction = $b[3]
        $btn.Font.Size = 11
        $btn.Placement = 3   # xlFreeFloating
    }
    $ws.Rows.Item(3).RowHeight = 18
    foreach ($rr in 3..7) { $ws.Rows.Item($rr).RowHeight = 18 }

    # ---------------- 使い方 シート ----------------
    $help = $wb.Worksheets.Add([Type]::Missing, $ws)
    $help.Name = "使い方"
    $help.Cells.Font.Name = "Meiryo UI"
    $help.Columns.Item(1).ColumnWidth = 120
    $lines = @(
        "PrinterApiServer 宛名ラベル印刷デモ",
        "",
        "■ 準備",
        "1. PrinterApiServer を起動した PC で、テンプレート ""address""(address.lbx)とプリンタが登録済みであることを確認する。",
        "2. PrinterApiServer の PC の Windows ファイアウォールで、待ち受けポート(既定 3000)への受信を許可する。",
        "3. このブックを開き、「コンテンツの有効化」でマクロを有効にする。",
        "   ※ メールやダウンロードで受け取ったファイルはマクロがブロックされる。エクスプローラーでファイルを右クリック >",
        "     [プロパティ] > [全般] の「セキュリティ: 許可する」にチェックを入れてから開き直す。",
        "4. 「宛名ラベル印刷」シートの「サーバーURL」を PrinterApiServer の PC のアドレスに書き換える(例 http://192.168.0.10:3000)。",
        "5. 「接続確認」ボタンで接続できることを確認する。",
        "",
        "■ 印刷",
        "・印刷したい行のセルを選択(複数行可、Ctrl で飛び飛びも可)して「選択行を印刷」。",
        "・または A 列(印刷)に ○ などを入れて「○の行を印刷」。",
        "・複数行は 1 回のリクエスト(labels 配列)でまとめて送り、1 行 = ラベル 1 枚になる。",
        "・結果は B 列に書かれる(OK / NG とエラー内容)。",
        "・セル内改行(Alt+Enter)はラベル上でも改行になる。",
        "・空欄のテキスト項目は空で印刷する。空欄のバーコード/QRコード項目はテンプレートの初期値のまま印刷される。",
        "・CODE39 のバーコードに使えるのは英大文字・数字と一部記号(- . 空白 $ / + %)だけ。",
        "",
        "■ 列と差し込み名",
        "・10 行目の「差し込み名」が .lbx のオブジェクト名で、API の項目名になる。9 行目は種別(text / barcode)。",
        "・「差し込み項目の確認」ボタンはサーバーからテンプレートの項目一覧を取得し、足りない列を右端に追加する。",
        "  テンプレートにない差し込み名の列があると印刷はエラーになる(プリンタには何も送られない)。",
        "",
        "■ 送っているリクエスト(参考)",
        "POST <サーバーURL>/api/print",
        "Content-Type: application/json; charset=utf-8",
        "{ ""template"": ""address"", ""copies"": 1, ""cut"": ""each"",",
        "  ""labels"": [ { ""PostNo"": ""〒100-0001"", ""prefecture"": ""東京都"", ""name"": ""山田 太郎 様"", ""Barcode"": ""1000001"", ... } ] }",
        "",
        "マクロのソースは PrinterApiServer リポジトリの demo/Brother/PrinterApiServerDemo.bas。ブックは demo/Brother/build-demo-xlsm.ps1 で再生成できる。"
    )
    for ($i = 0; $i -lt $lines.Count; $i++) { $help.Cells.Item($i + 1, 1).Value2 = $lines[$i] }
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
