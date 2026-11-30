import { postJson, del, esc, showMsg, clearMsg, busy, toSafeName, uniqueName, autoInput, dropZone, table, getPrinters, getTemplates, options } from "../common.js";

/**
 * テキストファイルを文字列にする。UTF-8 として正しく読めればそれを使い、
 * 読めなければ Shift_JIS(メモ帳の「ANSI」で保存したもの)として読む。
 */
export async function readTextFile(file) {
  const buf = await file.arrayBuffer();
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buf), encoding: "UTF-8" };
  } catch {
    return { text: new TextDecoder("shift_jis").decode(buf), encoding: "Shift_JIS" };
  }
}

const placeholders = (markup) => [...new Set([...markup.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((m) => m[1]))];

export default {
  title: "テンプレート登録(レシート)",
  async render(el) {
    el.innerHTML = `
      <h1>テンプレート登録 — レシート</h1>
      <p class="lead">ReceiptLine 記法で書いたテキストファイル(.txt)を登録します。<code>{{ 名前 }}</code> の所に印刷時の値が入ります。文字コードは UTF-8 と Shift_JIS のどちらでもかまいません。</p>
      <div class="cols">
        <section class="panel">
          <h2>新しく登録</h2>
          <label class="field" for="printer">印刷するプリンター</label>
          <select id="printer"></select>
          <label class="field">テンプレートファイル(.txt)</label>
          <div class="dropzone" id="drop">ここにドラッグ&ドロップ、またはクリックして選ぶ<div class="file-name"></div></div>
          <div id="loaded" hidden>
            <label class="field" for="markup">内容 <span class="hint" id="enc"></span></label>
            <textarea id="markup" rows="12" spellcheck="false"></textarea>
            <p class="muted" id="vars"></p>
          </div>
          <label class="field" for="alias">エイリアス <span class="hint">(API で使う名前。半角英数字と _ . - だけ。ファイル名から自動で入ります)</span></label>
          <input type="text" id="alias" />
          <div class="actions">
            <button type="button" id="preview">プレビュー</button>
            <button type="button" class="primary" id="add">登録する</button>
          </div>
          <div class="msg" id="msg"></div>
          <div class="preview" id="svg"></div>
        </section>
        <section class="panel">
          <h2>登録済み</h2>
          <div id="list"></div>
        </section>
      </div>`;

    const $ = (s) => el.querySelector(s);
    const alias = autoInput($("#alias"));
    let registered = [];

    const showVars = () => {
      const names = placeholders($("#markup").value);
      $("#vars").textContent = names.length ? "差し込み項目: " + names.join("、") : "差し込み項目はありません。";
    };

    const zone = dropZone($("#drop"), {
      accept: ".txt",
      async onFile(f) {
        const { text, encoding } = await readTextFile(f);
        $("#markup").value = text.replace(/\r\n/g, "\n");
        $("#enc").textContent = `(${encoding} として読み込みました)`;
        $("#loaded").hidden = false;
        $("#svg").innerHTML = "";
        clearMsg($("#msg"));
        showVars();
        const base = toSafeName(f.name.replace(/\.txt$/i, "")) || "receipt";
        alias.set(uniqueName(base, registered.map((t) => t.alias)));
      },
    });
    $("#markup").addEventListener("input", showVars);

    async function loadPrinters() {
      const printers = await getPrinters("receiptline");
      $("#printer").innerHTML = printers.length
        ? options(printers, (p) => p.name, (p) => p.name)
        : '<option value="">(レシートプリンターが未登録です)</option>';
      if (!printers.length) {
        showMsg($("#msg"), "warn", "先に「プリンター登録 → レシート」でプリンターを登録してください。");
      }
    }

    async function loadList() {
      registered = await getTemplates("receiptline");
      $("#list").innerHTML = table(
        [
          { label: "エイリアス", html: (t) => esc(t.alias), cls: "nowrap" },
          { label: "プリンター", html: (t) => esc(t.printerName) },
          { label: "差し込み項目", html: (t) => esc(placeholders(t.markup || "").join("、")) },
          {
            label: "",
            cls: "row-actions",
            html: (t) => `<a href="#/print/receipt?t=${encodeURIComponent(t.alias)}">印刷テスト</a>
              <button type="button" class="small danger" data-del="${esc(t.alias)}">削除</button>`,
          },
        ],
        registered
      );
    }

    $("#preview").addEventListener("click", (e) =>
      busy(e.target, async () => {
        if (!$("#markup").value.trim()) return showMsg($("#msg"), "err", "テンプレートファイルを選んでください。");
        try {
          // {{ 名前 }} のままだと ReceiptLine の { } 記法と衝突するので、項目名に置き換えて見せる
          const markup = $("#markup").value.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, n) => n);
          const r = await postJson("/api/preview/receiptline", { markup, printer: $("#printer").value || undefined });
          $("#svg").innerHTML = r.svg;
          showMsg($("#msg"), "ok", `プレビュー(1 行 ${r.cpl} 文字)。差し込み項目は項目名で表示しています。`);
        } catch (err) {
          showMsg($("#msg"), "err", err.message);
        }
      })
    );

    $("#add").addEventListener("click", (e) =>
      busy(e.target, async () => {
        const msg = $("#msg");
        const markup = $("#markup").value;
        if (!$("#printer").value) return showMsg(msg, "err", "プリンターを選んでください。");
        if (!markup.trim()) return showMsg(msg, "err", "テンプレートファイルを選んでください。");
        const a = $("#alias").value.trim();
        if (!/^[\w.-]+$/.test(a)) return showMsg(msg, "err", "エイリアスは半角英数字と _ . - だけで入れてください。");
        try {
          await postJson("/api/templates", { alias: a, printer: $("#printer").value, markup });
          showMsg(msg, "ok", `「${a}」を登録しました。`);
          zone.clear();
          alias.reset();
          $("#markup").value = "";
          $("#loaded").hidden = true;
          $("#svg").innerHTML = "";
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
