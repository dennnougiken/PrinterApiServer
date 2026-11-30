import { api, del, esc, showMsg, busy, toSafeName, uniqueName, autoInput, dropZone, table, getPrinters, getTemplates, options } from "../common.js";

export default {
  title: "テンプレート登録(Brother ラベル)",
  async render(el) {
    el.innerHTML = `
      <h1>テンプレート登録 — Brother ラベル</h1>
      <p class="lead">P-touch Editor で作ったレイアウト(.lbx)を登録します。</p>
      <div class="cols">
        <section class="panel">
          <h2>新しく登録</h2>
          <label class="field" for="printer">印刷するプリンター</label>
          <select id="printer"></select>
          <label class="field">.lbx ファイル</label>
          <div class="dropzone" id="drop">ここにドラッグ&ドロップ、またはクリックして選ぶ<div class="file-name"></div></div>
          <label class="field" for="alias">エイリアス <span class="hint">(API で使う名前。半角英数字と _ . - だけ。ファイル名から自動で入ります)</span></label>
          <input type="text" id="alias" />
          <div class="actions"><button type="button" class="primary" id="add">登録する</button></div>
          <div class="msg" id="msg"></div>
        </section>
        <section class="panel">
          <h2>登録済み</h2>
          <div id="list"></div>
        </section>
      </div>`;

    const $ = (s) => el.querySelector(s);
    const alias = autoInput($("#alias"));
    let file = null;
    let registered = [];
    const zone = dropZone($("#drop"), {
      accept: ".lbx",
      onFile(f) {
        file = f;
        const base = toSafeName(f.name.replace(/\.lbx$/i, "")) || "label";
        alias.set(uniqueName(base, registered.map((t) => t.alias)));
      },
    });

    async function loadPrinters() {
      const printers = await getPrinters("brother");
      $("#printer").innerHTML = printers.length
        ? options(printers, (p) => p.name, (p) => `${p.name}(${p.windowsPrinterName})`)
        : '<option value="">(Brother プリンターが未登録です)</option>';
      if (!printers.length) {
        showMsg($("#msg"), "warn", "先に「プリンター登録 → Brother ラベル」でプリンターを登録してください。");
      }
    }

    async function loadList() {
      registered = await getTemplates("brother");
      $("#list").innerHTML = table(
        [
          { label: "エイリアス", html: (t) => esc(t.alias), cls: "nowrap" },
          { label: "プリンター", html: (t) => esc(t.printerName) },
          {
            label: "",
            cls: "row-actions",
            html: (t) => `<a href="#/print/brother?t=${encodeURIComponent(t.alias)}">印刷テスト</a>
              <button type="button" class="small danger" data-del="${esc(t.alias)}">削除</button>`,
          },
        ],
        registered
      );
    }

    $("#add").addEventListener("click", (e) =>
      busy(e.target, async () => {
        const msg = $("#msg");
        if (!$("#printer").value) return showMsg(msg, "err", "プリンターを選んでください。");
        if (!file) return showMsg(msg, "err", ".lbx ファイルを選んでください。");
        const a = $("#alias").value.trim();
        if (!/^[\w.-]+$/.test(a)) return showMsg(msg, "err", "エイリアスは半角英数字と _ . - だけで入れてください。");
        const fd = new FormData();
        fd.append("alias", a);
        fd.append("printer", $("#printer").value);
        fd.append("file", file);
        try {
          await api("/api/templates", { method: "POST", body: fd });
          showMsg(msg, "ok", `「${a}」を登録しました。`);
          file = null;
          zone.clear();
          alias.reset();
          await loadList();
        } catch (err) {
          showMsg(msg, "err", err.message);
        }
      })
    );

    $("#list").addEventListener("click", async (e) => {
      const target = e.target.dataset.del;
      if (!target || !confirm(`テンプレート「${target}」を削除しますか?`)) return;
      try {
        await del("/api/templates/" + encodeURIComponent(target));
        showMsg($("#msg"), "ok", `「${target}」を削除しました。`);
        await loadList();
      } catch (err) {
        showMsg($("#msg"), "err", err.message);
      }
    });

    await Promise.all([loadPrinters(), loadList()]);
  },
};
