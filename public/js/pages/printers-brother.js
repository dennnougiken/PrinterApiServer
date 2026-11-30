import { api, postJson, del, esc, showMsg, showResult, busy, toSafeName, uniqueName, autoInput, table, getPrinters, options } from "../common.js";

/** Windows のプリンタ名から論理名の候補を作る(例: "Brother QL-800 (1 コピー)" → "QL-800_1")。 */
function nameFromWindows(winName) {
  return toSafeName(String(winName).replace(/^brother\s+/i, "")) || "brother";
}

export default {
  title: "プリンター登録(Brother ラベル)",
  async render(el) {
    el.innerHTML = `
      <h1>プリンター登録 — Brother ラベル</h1>
      <p class="lead">このサーバー PC に入っている Windows のプリンターから選んで登録します。</p>
      <div class="cols">
        <section class="panel">
          <h2>新しく登録</h2>
          <label class="field" for="win">Windows のプリンター <span class="hint">(サーバー PC の一覧)</span></label>
          <select id="win"><option value="">読み込み中…</option></select>
          <div class="actions" style="margin-top:.4rem"><button type="button" class="small" id="reload">一覧を読み直す</button></div>
          <label class="field" for="name">論理名 <span class="hint">(API で使う名前。自動で入ります。書き換えもできます)</span></label>
          <input type="text" id="name" />
          <label class="field" for="note">メモ <span class="hint">(省略可)</span></label>
          <input type="text" id="note" />
          <div class="actions"><button type="button" class="primary" id="add">登録する</button></div>
          <div class="msg" id="msg"></div>
        </section>
        <section class="panel">
          <h2>登録済み</h2>
          <div id="list"></div>
        </section>
      </div>`;

    const $ = (s) => el.querySelector(s);
    const name = autoInput($("#name"));
    let registered = [];

    async function loadList() {
      registered = await getPrinters("brother");
      $("#list").innerHTML = table(
        [
          { label: "論理名", html: (p) => esc(p.name), cls: "nowrap" },
          { label: "Windows のプリンター", html: (p) => esc(p.windowsPrinterName) },
          { label: "メモ", html: (p) => esc(p.note) },
          { label: "", html: (p) => `<button type="button" class="small danger" data-del="${esc(p.name)}">削除</button>` },
        ],
        registered
      );
    }

    async function loadWindows() {
      const sel = $("#win");
      sel.innerHTML = '<option value="">読み込み中…</option>';
      try {
        const { printers } = await api("/api/windows-printers");
        // Brother を先頭に並べる
        const sorted = [...printers].sort((a, b) => /brother/i.test(b.name) - /brother/i.test(a.name));
        sel.innerHTML = '<option value="">選んでください</option>' + options(sorted, (p) => p.name, (p) => `${p.name}(${p.portName})`);
      } catch (e) {
        sel.innerHTML = '<option value="">(取得できませんでした)</option>';
        showMsg($("#msg"), "err", e.message);
      }
    }

    $("#win").addEventListener("change", () => {
      const win = $("#win").value;
      name.set(win ? uniqueName(nameFromWindows(win), registered.map((p) => p.name)) : "");
    });
    $("#reload").addEventListener("click", (e) => busy(e.target, loadWindows));

    $("#add").addEventListener("click", (e) =>
      busy(e.target, async () => {
        const windowsPrinterName = $("#win").value;
        if (!windowsPrinterName) return showMsg($("#msg"), "err", "Windows のプリンターを選んでください。");
        if (!$("#name").value.trim()) return showMsg($("#msg"), "err", "論理名を入れてください。");
        try {
          const r = await postJson("/api/printers", {
            name: $("#name").value.trim(),
            type: "brother",
            windowsPrinterName,
            note: $("#note").value,
          });
          showResult($("#msg"), `「${r.printer.name}」を登録しました。`, r.warnings);
          $("#win").value = "";
          name.reset();
          $("#note").value = "";
          await loadList();
        } catch (err) {
          showMsg($("#msg"), "err", err.message);
        }
      })
    );

    $("#list").addEventListener("click", async (e) => {
      const target = e.target.dataset.del;
      if (!target || !confirm(`プリンター「${target}」を削除しますか?`)) return;
      try {
        await del("/api/printers/" + encodeURIComponent(target));
        showMsg($("#msg"), "ok", `「${target}」を削除しました。`);
        await loadList();
      } catch (err) {
        showMsg($("#msg"), "err", err.message);
      }
    });

    await Promise.all([loadList(), loadWindows()]);
  },
};
