Attribute VB_Name = "PrinterApiServerDemo"
'==============================================================================
' PrinterApiServer 宛名ラベル印刷デモ(Excel VBA)
'
' 別の PC の PrinterApiServer に HTTP で印刷を依頼する。
'   GET  /api/health                    接続確認
'   GET  /api/templates/<alias>/fields  差し込み項目の確認
'   POST /api/print                     印刷 { template, labels:[{...}], copies, cut }
'
' 参照設定は不要(CreateObject で MSXML2.ServerXMLHTTP.6.0 / VBScript.RegExp を使う)。
' このファイルは demo/Brother/build-demo-xlsm.ps1 がブックに取り込む元ソース。
'==============================================================================
Option Explicit

Private Const SHEET_NAME As String = "宛名ラベル印刷"

' 設定セル
Private Const CELL_URL As String = "C3"
Private Const CELL_TEMPLATE As String = "C4"
Private Const CELL_COPIES As String = "C5"
Private Const CELL_CUT As String = "C6"

' 表のレイアウト
Private Const ROW_KIND As Long = 9      ' 種別(text / barcode)
Private Const ROW_NAME As Long = 10     ' 差し込み名(.lbx のオブジェクト名)
Private Const ROW_HEADER As Long = 11   ' 見出し(表示用)
Private Const ROW_DATA As Long = 12     ' データ開始行
Private Const COL_MARK As Long = 1      ' A: 印刷対象の印
Private Const COL_RESULT As Long = 2    ' B: 結果
Private Const COL_FIELD As Long = 3     ' C 以降: 差し込み項目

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

' テンプレートの差し込み項目とシートの列を照合する。足りない列は右端に追加する。
Public Sub CheckFields()
    Dim ws As Worksheet, url As String, status As Long, body As String
    Dim re As Object, matches As Object, m As Object
    Dim names As Object, sheetCols As Object, k As Variant
    Dim c As Long, lastCol As Long, nm As String, kind As String
    Dim added As String, unknown As String, msg As String

    On Error GoTo Fail
    Set ws = DemoSheet()
    url = BaseUrl() & "/api/templates/" & UrlEncode(TemplateAlias()) & "/fields"
    body = HttpRequest("GET", url, "", status, CONNECT_TIMEOUT_MS)
    If status <> 200 Then
        MsgBox "項目を取得できませんでした(HTTP " & status & ")。" & vbLf & ErrorMessageOf(body), vbExclamation, "差し込み項目の確認"
        Exit Sub
    End If

    ' {"name":"...","kind":"text|barcode", ...} を拾う
    Set re = CreateObject("VBScript.RegExp")
    re.Global = True
    re.Pattern = """name""\s*:\s*""((?:[^""\\]|\\.)*)""\s*,\s*""kind""\s*:\s*""(\w+)"""
    Set matches = re.Execute(body)

    Set names = CreateObject("Scripting.Dictionary")
    For Each m In matches
        names(JsonUnescape(m.SubMatches(0))) = m.SubMatches(1)
    Next

    ' シート側の列
    Set sheetCols = CreateObject("Scripting.Dictionary")
    lastCol = LastFieldCol(ws)
    For c = COL_FIELD To lastCol
        nm = Trim$(CStr(ws.Cells(ROW_NAME, c).Value))
        If nm <> "" Then
            sheetCols(nm) = c
            If names.Exists(nm) Then
                ws.Cells(ROW_KIND, c).Value = names(nm)
            Else
                unknown = unknown & "  " & nm & vbLf
            End If
        End If
    Next

    ' テンプレートにあってシートにない項目は右端に追加
    For Each k In names.Keys
        nm = CStr(k)
        If Not sheetCols.Exists(nm) Then
            lastCol = lastCol + 1
            ws.Cells(ROW_KIND, lastCol).Value = names(nm)
            ws.Cells(ROW_NAME, lastCol).Value = nm
            ws.Cells(ROW_HEADER, lastCol).Value = nm
            ws.Range(ws.Cells(ROW_DATA, lastCol), ws.Cells(ws.Rows.Count, lastCol)).NumberFormat = "@"
            added = added & "  " & nm & vbLf
        End If
    Next

    msg = "テンプレート """ & TemplateAlias() & """ の差し込み項目は " & names.Count & " 個です。" & vbLf
    If added = "" And unknown = "" Then
        msg = msg & vbLf & "シートの列と一致しています。"
    End If
    If added <> "" Then msg = msg & vbLf & "シートに列を追加しました:" & vbLf & added
    If unknown <> "" Then
        msg = msg & vbLf & "テンプレートにない列があります(このまま印刷するとエラーになります。差し込み名を直すか列を削除してください):" & vbLf & unknown
    End If
    MsgBox msg, IIf(unknown = "", vbInformation, vbExclamation), "差し込み項目の確認"
    Exit Sub
Fail:
    MsgBox "項目の確認に失敗しました。" & vbLf & Err.Description, vbCritical, "差し込み項目の確認"
End Sub

' 選択しているセルの行を印刷する(複数行なら 1 回のリクエストでまとめて印刷)
Public Sub PrintSelectedRows()
    Dim ws As Worksheet, targetRows As Collection, seen As Object
    Dim area As Range, r As Long

    Set ws = DemoSheet()
    If Not ActiveSheet Is ws Then
        MsgBox "「" & SHEET_NAME & "」シートで印刷したい行を選択してから実行してください。", vbExclamation
        Exit Sub
    End If
    If TypeName(Selection) <> "Range" Then
        MsgBox "印刷したい行のセルを選択してください。", vbExclamation
        Exit Sub
    End If

    Set targetRows = New Collection
    Set seen = CreateObject("Scripting.Dictionary")
    For Each area In Selection.Areas
        For r = area.Row To area.Row + area.Rows.Count - 1
            If r >= ROW_DATA And Not seen.Exists(r) Then
                If Not IsRowEmpty(ws, r) Then
                    seen(r) = True
                    targetRows.Add r
                End If
            End If
            If r > ROW_DATA + 10000 Then Exit For   ' 列全体選択などの暴走よけ
        Next
    Next

    If targetRows.Count = 0 Then
        MsgBox "印刷するデータ行(" & ROW_DATA & " 行目以降の入力済みの行)を選択してください。", vbExclamation
        Exit Sub
    End If
    PrintRows ws, targetRows
End Sub

' A 列に印(何か文字)が入っている行をまとめて印刷する
Public Sub PrintMarkedRows()
    Dim ws As Worksheet, targetRows As Collection, r As Long, lastRow As Long

    Set ws = DemoSheet()
    lastRow = LastDataRow(ws)
    Set targetRows = New Collection
    For r = ROW_DATA To lastRow
        If Trim$(CStr(ws.Cells(r, COL_MARK).Value)) <> "" And Not IsRowEmpty(ws, r) Then targetRows.Add r
    Next

    If targetRows.Count = 0 Then
        MsgBox "A 列(印刷)に「○」などを入れた行がありません。", vbExclamation
        Exit Sub
    End If
    PrintRows ws, targetRows
End Sub

' 結果列をクリアする
Public Sub ClearResults()
    Dim ws As Worksheet, lastRow As Long
    Set ws = DemoSheet()
    lastRow = LastDataRow(ws)
    If lastRow >= ROW_DATA Then ws.Range(ws.Cells(ROW_DATA, COL_RESULT), ws.Cells(lastRow, COL_RESULT)).ClearContents
End Sub

'------------------------------------------------------------------------------
' 印刷本体
'------------------------------------------------------------------------------

Private Sub PrintRows(ByVal ws As Worksheet, ByVal targetRows As Collection)
    Dim lastCol As Long, c As Long, i As Long, r As Long
    Dim copies As Long, cut As String
    Dim labelsJson As String, oneLabel As String, value As String, kind As String, nm As String
    Dim json As String, url As String, status As Long, body As String
    Dim resultText As String, rowList As String

    On Error GoTo Fail

    lastCol = LastFieldCol(ws)
    copies = CopiesValue()
    cut = CutValue()

    ' labels: 1 行 = ラベル 1 枚
    For i = 1 To targetRows.Count
        r = targetRows(i)
        oneLabel = ""
        For c = COL_FIELD To lastCol
            nm = Trim$(CStr(ws.Cells(ROW_NAME, c).Value))
            If nm <> "" Then
                value = CellText(ws.Cells(r, c))
                kind = LCase$(Trim$(CStr(ws.Cells(ROW_KIND, c).Value)))
                ' 空欄のバーコードは送らない(テンプレートの初期値のまま印刷される)。
                ' 空欄のテキストは空文字で上書きする。
                If Not (value = "" And kind = "barcode") Then
                    If oneLabel <> "" Then oneLabel = oneLabel & ","
                    oneLabel = oneLabel & JsonStr(nm) & ":" & JsonStr(value)
                End If
            End If
        Next
        If labelsJson <> "" Then labelsJson = labelsJson & ","
        labelsJson = labelsJson & "{" & oneLabel & "}"
        rowList = rowList & IIf(rowList = "", "", ", ") & r
    Next

    json = "{" & JsonStr("template") & ":" & JsonStr(TemplateAlias()) & "," & _
                 JsonStr("labels") & ":[" & labelsJson & "]," & _
                 JsonStr("copies") & ":" & copies
    If cut <> "" Then json = json & "," & JsonStr("cut") & ":" & JsonStr(cut)
    json = json & "}"

    If MsgBox(targetRows.Count & " 件(" & rowList & " 行目)を印刷します。" & vbLf & _
              "部数: " & copies & "  カット: " & IIf(cut = "", "指定なし", cut) & vbLf & vbLf & _
              "よろしいですか?", vbOKCancel + vbQuestion, "印刷") <> vbOK Then Exit Sub

    url = BaseUrl() & "/api/print"
    Application.StatusBar = "PrinterApiServer に印刷を依頼しています... (" & url & ")"
    Application.Cursor = xlWait
    body = HttpRequest("POST", url, json, status, PRINT_TIMEOUT_MS)
    Application.Cursor = xlDefault
    Application.StatusBar = False

    If status = 200 Then
        resultText = "OK " & Format$(Now, "hh:nn:ss") & "  job=" & JsonGetString(body, "jobId")
    Else
        resultText = "NG " & Format$(Now, "hh:nn:ss") & "  " & ErrorMessageOf(body) & " (HTTP " & status & ")"
    End If
    For i = 1 To targetRows.Count
        ws.Cells(targetRows(i), COL_RESULT).Value = resultText
    Next

    If status <> 200 Then
        MsgBox "印刷に失敗しました(HTTP " & status & ")。" & vbLf & vbLf & ErrorMessageOf(body), vbExclamation, "印刷"
    End If
    Exit Sub

Fail:
    Application.Cursor = xlDefault
    Application.StatusBar = False
    MsgBox "印刷を依頼できませんでした。" & vbLf & vbLf & Err.Description & vbLf & vbLf & _
           "「接続確認」ボタンでサーバーに届くか確認してください。", vbCritical, "印刷"
End Sub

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

Private Function CopiesValue() As Long
    Dim v As Variant
    v = DemoSheet().Range(CELL_COPIES).Value
    If IsEmpty(v) Or Trim$(CStr(v)) = "" Then
        CopiesValue = 1
    ElseIf IsNumeric(v) Then
        CopiesValue = CLng(v)
    Else
        CopiesValue = 0
    End If
    If CopiesValue < 1 Or CopiesValue > 99 Then Err.Raise vbObjectError + 515, , "部数(" & CELL_COPIES & ")は 1〜99 で入力してください。"
End Function

' シート上の表示「1枚ずつカット」などを API の値に変換する
Private Function CutValue() As String
    Dim s As String
    s = Trim$(CStr(DemoSheet().Range(CELL_CUT).Value))
    Select Case True
        Case s = "", InStr(s, "指定なし") > 0: CutValue = ""
        Case InStr(s, "each") > 0, InStr(s, "1枚ずつ") > 0: CutValue = "each"
        Case InStr(s, "connected") > 0, InStr(s, "最後") > 0: CutValue = "connected"
        Case Else
            Err.Raise vbObjectError + 516, , "カット(" & CELL_CUT & ")の値が不正です: " & s
    End Select
End Function

Private Function LastFieldCol(ByVal ws As Worksheet) As Long
    LastFieldCol = ws.Cells(ROW_NAME, ws.Columns.Count).End(xlToLeft).Column
    If LastFieldCol < COL_FIELD Then LastFieldCol = COL_FIELD - 1
End Function

Private Function LastDataRow(ByVal ws As Worksheet) As Long
    Dim c As Long, r As Long
    LastDataRow = ROW_DATA - 1
    For c = COL_MARK To LastFieldCol(ws)
        r = ws.Cells(ws.Rows.Count, c).End(xlUp).Row
        If r > LastDataRow Then LastDataRow = r
    Next
End Function

Private Function IsRowEmpty(ByVal ws As Worksheet, ByVal r As Long) As Boolean
    Dim c As Long
    For c = COL_FIELD To LastFieldCol(ws)
        If CellText(ws.Cells(r, c)) <> "" Then Exit Function
    Next
    IsRowEmpty = True
End Function

' セルの値を文字列で取り出す(セル内改行 Alt+Enter は LF)
Private Function CellText(ByVal cell As Range) As String
    If IsError(cell.Value) Then
        CellText = ""
    Else
        CellText = Trim$(CStr(cell.Value))
    End If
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
    If method = "GET" Then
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

' JSON 文字列リテラルを作る。改行は b-PAC のテンプレートに合わせて CRLF にする。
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
            Case 10: out = out & "\r\n"
            Case 9: out = out & "\t"
            Case Is < 32: out = out & "\u" & Right$("000" & Hex$(code), 4)
            Case Else: out = out & ch
        End Select
    Next
    JsonStr = """" & out & """"
End Function

' 簡易: トップレベル/任意位置の "key":"文字列" を 1 つ取り出す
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

Private Function UrlEncode(ByVal s As String) As String
    Dim i As Long, ch As String, code As Long
    For i = 1 To Len(s)
        ch = Mid$(s, i, 1)
        code = AscW(ch)
        If (code >= 48 And code <= 57) Or (code >= 65 And code <= 90) Or (code >= 97 And code <= 122) _
           Or ch = "-" Or ch = "_" Or ch = "." Then
            UrlEncode = UrlEncode & ch
        Else
            ' テンプレート名は英数字・ハイフン・アンダースコア・ドットのみなので、ここに来るのは入力ミス
            UrlEncode = UrlEncode & "%" & Right$("0" & Hex$(code And &HFF), 2)
        End If
    Next
End Function
