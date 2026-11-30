Attribute VB_Name = "ReceiptDemo"
'==============================================================================
' PrinterApiServer レシート印刷デモ(Excel VBA / ReceiptLine)
'
' 別の PC の PrinterApiServer に HTTP でレシート印刷を依頼する。
'   GET    /api/health                    接続確認
'   GET    /api/templates/<alias>/fields  差し込み項目({{ 名前 }})の確認
'   POST   /api/print                     印刷 { template, vars:{...} }
'   GET    /api/printers/<name>           テンプレート登録前のプリンタ確認
'   GET    /api/templates/<alias>         テンプレートの有無の確認
'   DELETE /api/templates/<alias>         既存テンプレートの削除(上書き登録時)
'   POST   /api/templates                 テンプレート登録 { alias, printer, markup }
'
' 差し込み値はサーバー側でそのままマークアップに埋め込まれるので、ReceiptLine の
' 特殊文字(\ { | } - = _ " ` ^ ~)はこのマクロで \ を付けてエスケープしてから送る。
' 明細(items)だけはマクロが ReceiptLine の表の行("品名 | 数量 | 金額")を組み立てて送る。
'
' 参照設定は不要(CreateObject で MSXML2.ServerXMLHTTP.6.0 / VBScript.RegExp を使う)。
' このファイルは demo/ReceiptLine/build-demo-xlsm.ps1 がブックに取り込む元ソース。
'==============================================================================
Option Explicit

Private Const SHEET_NAME As String = "レシート印刷"
Private Const TEMPLATE_SHEET_NAME As String = "テンプレート"

' 設定セル
Private Const CELL_URL As String = "B3"
Private Const CELL_TEMPLATE As String = "B4"
Private Const CELL_PRINTER As String = "B5"
Private Const CELL_RESULT As String = "B6"

' 差し込み値の表(A: 差し込み名 / B: 値)
Private Const ROW_VARS_FIRST As Long = 10
Private Const ROW_VARS_LAST As Long = 21
Private Const COL_VAR_NAME As Long = 1
Private Const COL_VAR_VALUE As Long = 2

' 明細の表(A: 品名 / B: 単価 / C: 数量 / D: 金額)
Private Const ROW_ITEMS_FIRST As Long = 25
Private Const ROW_ITEMS_LAST As Long = 39
Private Const COL_ITEM_NAME As Long = 1
Private Const COL_ITEM_QTY As Long = 3
Private Const COL_ITEM_AMOUNT As Long = 4

' 明細の差し込み名(テンプレートの {{ items }})
Private Const ITEMS_VAR As String = "items"

Private Const CONNECT_TIMEOUT_MS As Long = 5000
Private Const PRINT_TIMEOUT_MS As Long = 180000   ' 印刷は直列キュー待ちがあるので長め

'------------------------------------------------------------------------------
' ボタンから呼ぶマクロ
'------------------------------------------------------------------------------

' 接続確認
Public Sub CheckConnection()
    Dim url As String, status As Long, body As String
    On Error GoTo Fail
    url = BaseUrl() & "/api/health"
    body = HttpRequest("GET", url, "", status, CONNECT_TIMEOUT_MS)
    If status = 200 Then
        MsgBox "接続できました。" & vbLf & vbLf & url & vbLf & body, vbInformation, "接続確認"
    Else
        MsgBox "サーバーから応答がありましたが、エラーです(HTTP " & status & ")。" & vbLf & body, vbExclamation, "接続確認"
    End If
    Exit Sub
Fail:
    MsgBox "サーバーに接続できませんでした。" & vbLf & vbLf & _
           "URL: " & url & vbLf & "詳細: " & Err.Description & vbLf & vbLf & _
           "・PrinterApiServer が起動しているか" & vbLf & _
           "・URL(IP アドレスとポート)が正しいか" & vbLf & _
           "・サーバー側の Windows ファイアウォールでポートが許可されているか" & vbLf & _
           "を確認してください。", vbCritical, "接続確認"
End Sub

' テンプレートの差し込み項目とシートの差し込み値を照合する。足りない項目は空き行に追加する。
Public Sub CheckFields()
    Dim ws As Worksheet, url As String, status As Long, body As String
    Dim re As Object, matches As Object, m As Object
    Dim names As Object, sheetVars As Object, k As Variant
    Dim r As Long, nm As String, added As String, unknown As String, missing As String, msg As String
    Dim hasItems As Boolean

    On Error GoTo Fail
    Set ws = DemoSheet()
    url = BaseUrl() & "/api/templates/" & UrlEncode(TemplateAlias()) & "/fields"
    body = HttpRequest("GET", url, "", status, CONNECT_TIMEOUT_MS)
    If status <> 200 Then
        MsgBox "項目を取得できませんでした(HTTP " & status & ")。" & vbLf & ErrorMessageOf(body) & vbLf & vbLf & _
               "テンプレートが未登録なら「テンプレートを登録」ボタンで登録してください。", vbExclamation, "差し込み項目の確認"
        Exit Sub
    End If
    If JsonGetString(body, "type") <> "receiptline" Then
        MsgBox "テンプレート """ & TemplateAlias() & """ は ReceiptLine のテンプレートではありません(type=" & _
               JsonGetString(body, "type") & ")。", vbExclamation, "差し込み項目の確認"
        Exit Sub
    End If

    ' {"name":"..."} を拾う
    Set re = CreateObject("VBScript.RegExp")
    re.Global = True
    re.Pattern = """name""\s*:\s*""((?:[^""\\]|\\.)*)"""
    Set matches = re.Execute(body)
    Set names = CreateObject("Scripting.Dictionary")
    For Each m In matches
        names(JsonUnescape(m.SubMatches(0))) = True
    Next
    hasItems = names.Exists(ITEMS_VAR)

    ' シート側の差し込み値
    Set sheetVars = CreateObject("Scripting.Dictionary")
    For r = ROW_VARS_FIRST To ROW_VARS_LAST
        nm = Trim$(CStr(ws.Cells(r, COL_VAR_NAME).Value))
        If nm <> "" Then
            sheetVars(nm) = r
            If Not names.Exists(nm) Then unknown = unknown & "  " & nm & vbLf
        End If
    Next

    ' テンプレートにあってシートにない項目(items 以外)は空き行に追加
    For Each k In names.Keys
        nm = CStr(k)
        If nm <> ITEMS_VAR And Not sheetVars.Exists(nm) Then
            r = FirstEmptyVarRow(ws)
            If r = 0 Then
                missing = missing & "  " & nm & vbLf
            Else
                ws.Cells(r, COL_VAR_NAME).Value = nm
                sheetVars(nm) = r
                added = added & "  " & nm & vbLf
            End If
        End If
    Next

    msg = "テンプレート """ & TemplateAlias() & """ の差し込み項目は " & names.Count & " 個です。" & vbLf
    If added = "" And unknown = "" And missing = "" And hasItems Then msg = msg & vbLf & "シートと一致しています。"
    If added <> "" Then msg = msg & vbLf & "差し込み値に追加しました(値を入力してください):" & vbLf & added
    If missing <> "" Then msg = msg & vbLf & "差し込み値の表に空きがなく、追加できませんでした:" & vbLf & missing
    If unknown <> "" Then msg = msg & vbLf & "テンプレートで使われていない差し込み名です(送っても印刷されません):" & vbLf & unknown
    If Not hasItems Then msg = msg & vbLf & "テンプレートに {{ " & ITEMS_VAR & " }} がないため、明細は印刷されません。" & vbLf
    MsgBox msg, IIf(unknown = "" And missing = "" And hasItems, vbInformation, vbExclamation), "差し込み項目の確認"
    Exit Sub
Fail:
    MsgBox "項目の確認に失敗しました。" & vbLf & Err.Description, vbCritical, "差し込み項目の確認"
End Sub

' レシートを印刷する
Public Sub PrintReceipt()
    Dim ws As Worksheet, itemCount As Long, json As String
    Dim url As String, status As Long, body As String

    On Error GoTo Fail
    Set ws = DemoSheet()
    json = BuildPrintJson(itemCount)
    If itemCount = 0 Then
        MsgBox "明細(" & ROW_ITEMS_FIRST & "〜" & ROW_ITEMS_LAST & " 行目)に品名が 1 つもありません。", vbExclamation, "印刷"
        Exit Sub
    End If

    If MsgBox("明細 " & itemCount & " 件のレシートを印刷します。" & vbLf & _
              "テンプレート: " & TemplateAlias() & vbLf & vbLf & "よろしいですか?", _
              vbOKCancel + vbQuestion, "印刷") <> vbOK Then Exit Sub

    url = BaseUrl() & "/api/print"
    Application.StatusBar = "PrinterApiServer に印刷を依頼しています... (" & url & ")"
    Application.Cursor = xlWait
    body = HttpRequest("POST", url, json, status, PRINT_TIMEOUT_MS)
    Application.Cursor = xlDefault
    Application.StatusBar = False

    If status = 200 Then
        ws.Range(CELL_RESULT).Value = "OK " & Format$(Now, "hh:nn:ss") & "  job=" & JsonGetString(body, "jobId") & _
                                      "  (" & JsonGetString(body, "target") & ")"
    Else
        ws.Range(CELL_RESULT).Value = "NG " & Format$(Now, "hh:nn:ss") & "  " & ErrorMessageOf(body) & " (HTTP " & status & ")"
        MsgBox "印刷に失敗しました(HTTP " & status & ")。" & vbLf & vbLf & ErrorMessageOf(body), vbExclamation, "印刷"
    End If
    Exit Sub

Fail:
    Application.Cursor = xlDefault
    Application.StatusBar = False
    MsgBox "印刷を依頼できませんでした。" & vbLf & vbLf & Err.Description & vbLf & vbLf & _
           "「接続確認」ボタンでサーバーに届くか確認してください。", vbCritical, "印刷"
End Sub

' 「テンプレート」シートの内容を PrinterApiServer にテンプレートとして登録する(既にあれば確認して上書き)
Public Sub RegisterTemplate()
    Dim alias As String, printerName As String, markup As String
    Dim url As String, status As Long, body As String, json As String

    On Error GoTo Fail
    alias = TemplateAlias()
    printerName = Trim$(CStr(DemoSheet().Range(CELL_PRINTER).Value))
    If printerName = "" Then
        MsgBox "プリンタ(" & CELL_PRINTER & ")に、PrinterApiServer に登録した ReceiptLine プリンタの名前を入力してください。", vbExclamation, "テンプレートを登録"
        Exit Sub
    End If
    markup = TemplateMarkup()
    If Trim$(markup) = "" Then
        MsgBox "「" & TEMPLATE_SHEET_NAME & "」シートの A 列にマークアップがありません。", vbExclamation, "テンプレートを登録"
        Exit Sub
    End If

    ' プリンタの確認(先に確かめておかないと、既存テンプレートを消したあとで登録に失敗しうる)
    body = HttpRequest("GET", BaseUrl() & "/api/printers/" & UrlEncode(printerName), "", status, CONNECT_TIMEOUT_MS)
    If status <> 200 Then
        MsgBox "プリンタ """ & printerName & """ を確認できませんでした(HTTP " & status & ")。" & vbLf & ErrorMessageOf(body) & vbLf & vbLf & _
               "PrinterApiServer の Web 画面で ReceiptLine プリンタを登録してから実行してください。", vbExclamation, "テンプレートを登録"
        Exit Sub
    End If
    If JsonGetString(body, "type") <> "receiptline" Then
        MsgBox "プリンタ """ & printerName & """ は ReceiptLine プリンタではありません(type=" & JsonGetString(body, "type") & ")。", vbExclamation, "テンプレートを登録"
        Exit Sub
    End If

    ' 既存テンプレートの確認(更新 API はないので、上書きは削除 → 登録)
    url = BaseUrl() & "/api/templates/" & UrlEncode(alias)
    body = HttpRequest("GET", url, "", status, CONNECT_TIMEOUT_MS)
    If status = 200 Then
        If MsgBox("テンプレート """ & alias & """ は既に登録されています(種別: " & JsonGetString(body, "type") & ")。" & vbLf & _
                  "削除して「" & TEMPLATE_SHEET_NAME & "」シートの内容で登録し直しますか?", _
                  vbOKCancel + vbQuestion, "テンプレートを登録") <> vbOK Then Exit Sub
        body = HttpRequest("DELETE", url, "", status, CONNECT_TIMEOUT_MS)
        If status <> 200 Then
            MsgBox "既存のテンプレートを削除できませんでした(HTTP " & status & ")。" & vbLf & ErrorMessageOf(body), vbExclamation, "テンプレートを登録"
            Exit Sub
        End If
    ElseIf status <> 404 Then
        MsgBox "テンプレートの確認に失敗しました(HTTP " & status & ")。" & vbLf & ErrorMessageOf(body), vbExclamation, "テンプレートを登録"
        Exit Sub
    End If

    json = "{" & JsonStr("alias") & ":" & JsonStr(alias) & "," & _
                 JsonStr("printer") & ":" & JsonStr(printerName) & "," & _
                 JsonStr("markup") & ":" & JsonStr(markup) & "}"
    body = HttpRequest("POST", BaseUrl() & "/api/templates", json, status, CONNECT_TIMEOUT_MS)
    If status = 201 Then
        MsgBox "テンプレート """ & alias & """ を登録しました(プリンタ: " & printerName & ")。", vbInformation, "テンプレートを登録"
    Else
        MsgBox "テンプレートを登録できませんでした(HTTP " & status & ")。" & vbLf & ErrorMessageOf(body), vbExclamation, "テンプレートを登録"
    End If
    Exit Sub
Fail:
    MsgBox "テンプレートの登録に失敗しました。" & vbLf & vbLf & Err.Description, vbCritical, "テンプレートを登録"
End Sub

'------------------------------------------------------------------------------
' リクエストの組み立て
'------------------------------------------------------------------------------

' POST /api/print の本文 { template, vars:{ ..., items } } を作る。itemCount に明細の件数を返す。
Private Function BuildPrintJson(ByRef itemCount As Long) As String
    Dim ws As Worksheet, r As Long, nm As String
    Dim varsJson As String, itemsMarkup As String

    Set ws = DemoSheet()
    Application.Calculate
    itemCount = 0

    ' 差し込み値(items 以外)
    For r = ROW_VARS_FIRST To ROW_VARS_LAST
        nm = Trim$(CStr(ws.Cells(r, COL_VAR_NAME).Value))
        If nm <> "" And nm <> ITEMS_VAR Then
            If varsJson <> "" Then varsJson = varsJson & ","
            varsJson = varsJson & JsonStr(nm) & ":" & JsonStr(RlEscape(CellText(ws.Cells(r, COL_VAR_VALUE))))
        End If
    Next

    ' 明細: 1 行 = "品名 | 数量 | 金額"(空白の位置で 左寄せ | 中央 | 右寄せ になる)
    For r = ROW_ITEMS_FIRST To ROW_ITEMS_LAST
        If CellText(ws.Cells(r, COL_ITEM_NAME)) <> "" Then
            If itemsMarkup <> "" Then itemsMarkup = itemsMarkup & vbLf
            itemsMarkup = itemsMarkup & RlEscape(CellText(ws.Cells(r, COL_ITEM_NAME))) & " | " & _
                                        RlEscape(CellText(ws.Cells(r, COL_ITEM_QTY))) & " | " & _
                                        RlEscape(CellText(ws.Cells(r, COL_ITEM_AMOUNT)))
            itemCount = itemCount + 1
        End If
    Next
    If varsJson <> "" Then varsJson = varsJson & ","
    varsJson = varsJson & JsonStr(ITEMS_VAR) & ":" & JsonStr(itemsMarkup)

    BuildPrintJson = "{" & JsonStr("template") & ":" & JsonStr(TemplateAlias()) & "," & _
                           JsonStr("vars") & ":{" & varsJson & "}}"
End Function

'------------------------------------------------------------------------------
' 設定・シートの読み取り
'------------------------------------------------------------------------------

Private Function DemoSheet() As Worksheet
    Set DemoSheet = ThisWorkbook.Worksheets(SHEET_NAME)
End Function

Private Function BaseUrl() As String
    Dim s As String
    s = Trim$(CStr(DemoSheet().Range(CELL_URL).Value))
    Do While Right$(s, 1) = "/"
        s = Left$(s, Len(s) - 1)
    Loop
    If s = "" Then Err.Raise vbObjectError + 513, , "サーバーURL(" & CELL_URL & ")を入力してください。"
    If LCase$(Left$(s, 7)) <> "http://" And LCase$(Left$(s, 8)) <> "https://" Then s = "http://" & s
    BaseUrl = s
End Function

Private Function TemplateAlias() As String
    TemplateAlias = Trim$(CStr(DemoSheet().Range(CELL_TEMPLATE).Value))
    If TemplateAlias = "" Then Err.Raise vbObjectError + 514, , "テンプレート(" & CELL_TEMPLATE & ")を入力してください。"
End Function

' 「テンプレート」シートの A 列(1 行 = マークアップ 1 行)を LF でつなぐ
Private Function TemplateMarkup() As String
    Dim ws As Worksheet, lastRow As Long, r As Long, s As String
    Set ws = ThisWorkbook.Worksheets(TEMPLATE_SHEET_NAME)
    lastRow = ws.Cells(ws.Rows.Count, 1).End(xlUp).Row
    For r = 1 To lastRow
        If r > 1 Then s = s & vbLf
        If Not IsError(ws.Cells(r, 1).Value) Then s = s & CStr(ws.Cells(r, 1).Value)
    Next
    TemplateMarkup = s
End Function

Private Function FirstEmptyVarRow(ByVal ws As Worksheet) As Long
    Dim r As Long
    For r = ROW_VARS_FIRST To ROW_VARS_LAST
        If Trim$(CStr(ws.Cells(r, COL_VAR_NAME).Value)) = "" Then
            FirstEmptyVarRow = r
            Exit Function
        End If
    Next
End Function

' セルの表示文字列(日付・金額の書式をそのまま使う)。列幅不足で ### のときは値にする。
Private Function CellText(ByVal cell As Range) As String
    Dim s As String
    If IsError(cell.Value) Then Exit Function
    s = Trim$(CStr(cell.Text))
    If s <> "" And Replace(s, "#", "") = "" Then s = Trim$(CStr(cell.Value))
    CellText = s
End Function

' ReceiptLine の特殊文字をエスケープする。改行は空白にする(表の行が崩れないように)。
Private Function RlEscape(ByVal s As String) As String
    Dim specials As Variant, ch As Variant
    s = Replace(s, vbCrLf, " ")
    s = Replace(s, vbCr, " ")
    s = Replace(s, vbLf, " ")
    s = Replace(s, vbTab, " ")
    s = Replace(s, "\", "\\")
    specials = Array("{", "|", "}", "-", "=", "_", """", "`", "^", "~")
    For Each ch In specials
        s = Replace(s, ch, "\" & ch)
    Next
    RlEscape = s
End Function

'------------------------------------------------------------------------------
' HTTP / JSON
'------------------------------------------------------------------------------

' 同期 HTTP。接続できないときは VBA のエラーになる。
' MSXML は String の本文を UTF-8 で送る。
Private Function HttpRequest(ByVal method As String, ByVal url As String, ByVal body As String, _
                             ByRef status As Long, ByVal timeoutMs As Long) As String
    Dim http As Object
    Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
    http.setTimeouts CONNECT_TIMEOUT_MS, CONNECT_TIMEOUT_MS, timeoutMs, timeoutMs
    http.Open method, url, False
    If body = "" Then
        http.send
    Else
        http.setRequestHeader "Content-Type", "application/json; charset=utf-8"
        http.send body
    End If
    status = http.status
    HttpRequest = http.responseText
End Function

Private Function ErrorMessageOf(ByVal body As String) As String
    ErrorMessageOf = JsonGetString(body, "error")
    If ErrorMessageOf = "" Then ErrorMessageOf = Left$(body, 300)
End Function

' JSON 文字列リテラルを作る(改行は \n)
Private Function JsonStr(ByVal s As String) As String
    Dim i As Long, code As Long, ch As String, out As String
    s = Replace(s, vbCrLf, vbLf)
    s = Replace(s, vbCr, vbLf)
    For i = 1 To Len(s)
        ch = Mid$(s, i, 1)
        code = AscW(ch) And &HFFFF&
        Select Case code
            Case 34: out = out & "\"""
            Case 92: out = out & "\\"
            Case 10: out = out & "\n"
            Case 9: out = out & "\t"
            Case Is < 32: out = out & "\u" & Right$("000" & Hex$(code), 4)
            Case Else: out = out & ch
        End Select
    Next
    JsonStr = """" & out & """"
End Function

' 簡易: 任意位置の "key":"文字列" を 1 つ取り出す
Private Function JsonGetString(ByVal json As String, ByVal key As String) As String
    Dim re As Object, ms As Object
    Set re = CreateObject("VBScript.RegExp")
    re.Pattern = """" & key & """\s*:\s*""((?:[^""\\]|\\.)*)"""
    Set ms = re.Execute(json)
    If ms.Count > 0 Then JsonGetString = JsonUnescape(ms(0).SubMatches(0))
End Function

Private Function JsonUnescape(ByVal s As String) As String
    Dim i As Long, ch As String, out As String
    i = 1
    Do While i <= Len(s)
        ch = Mid$(s, i, 1)
        If ch = "\" And i < Len(s) Then
            i = i + 1
            ch = Mid$(s, i, 1)
            Select Case ch
                Case "n": out = out & vbLf
                Case "r": out = out & vbCr
                Case "t": out = out & vbTab
                Case "b", "f": ' 無視
                Case "u"
                    out = out & ChrW(CLng("&H" & Mid$(s, i + 1, 4)))
                    i = i + 4
                Case Else: out = out & ch   ' \" \\ \/
            End Select
        Else
            out = out & ch
        End If
        i = i + 1
    Loop
    JsonUnescape = out
End Function

' URL のパス部分用。UTF-8 でパーセントエンコードする(プリンタ名に日本語や空白があってもよい)。
Private Function UrlEncode(ByVal s As String) As String
    Dim i As Long, ch As String, code As Long, out As String
    For i = 1 To Len(s)
        ch = Mid$(s, i, 1)
        code = AscW(ch) And &HFFFF&
        If (code >= 48 And code <= 57) Or (code >= 65 And code <= 90) Or (code >= 97 And code <= 122) _
           Or ch = "-" Or ch = "_" Or ch = "." Or ch = "~" Then
            out = out & ch
        ElseIf code < &H80& Then
            out = out & PctByte(code)
        ElseIf code < &H800& Then
            out = out & PctByte(&HC0& Or (code \ &H40&)) & PctByte(&H80& Or (code And &H3F&))
        ElseIf code >= &HD800& And code <= &HDBFF& And i < Len(s) Then
            ' サロゲートペア → 4 バイト
            Dim lo As Long, cp As Long
            lo = AscW(Mid$(s, i + 1, 1)) And &HFFFF&
            cp = &H10000 + (code - &HD800&) * &H400& + (lo - &HDC00&)
            out = out & PctByte(&HF0& Or (cp \ &H40000)) & PctByte(&H80& Or ((cp \ &H1000&) And &H3F&)) & _
                        PctByte(&H80& Or ((cp \ &H40&) And &H3F&)) & PctByte(&H80& Or (cp And &H3F&))
            i = i + 1
        Else
            out = out & PctByte(&HE0& Or (code \ &H1000&)) & PctByte(&H80& Or ((code \ &H40&) And &H3F&)) & _
                        PctByte(&H80& Or (code And &H3F&))
        End If
    Next
    UrlEncode = out
End Function

Private Function PctByte(ByVal b As Long) As String
    PctByte = "%" & Right$("0" & Hex$(b), 2)
End Function
