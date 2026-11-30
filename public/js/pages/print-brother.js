import { api, postJson, esc, showMsg, clearMsg, busy, getTemplates, options } from "../common.js";

export default {
  title: "印刷テスト(Brother ラベル)",
  async render(el, params) {
    el.innerHTML = `
      <h1>印刷テスト — Brother ラベル</h1>
      <p class="lead">登録したテンプレートで、差し込む値を入れて印刷します。<strong>実際にラベルが出ます。</strong></p>
      <section class="panel">
        <label class="field" for="tpl">テンプレート</label>
        <select id="tpl"></select>
        <div id="fields"></div>
        <div class="grid3" style="margin-top:.25rem">
          <div><label class="field" for="copies">部数</label><input type="number" id="copies" value="1" min="1" step="1" /></div>
          <div>
            <label class="field" for="cut">カット</label>
            <select id="cut">
              <option value="">プリンターの設定どおり</option>
              <option value="each">1 枚ずつカット</option>
              <option value="connected">つなげて最後にカット</option>
            </select>
          </div>
        </div>
        <div class="actions"><button type="button" class="primary" id="print">印刷する</button></div>
        <div class="msg" id="msg"></div>
      </section>`;

    const $ = (s) => el.querySelector(s);
    const templates = await getTemplates("brother");
    if (!templates.length) {
      $("#tpl").innerHTML = '<option value="">(Brother テンプレートが未登録です)</option>';
      showMsg($("#msg"), "warn", "先に「テンプレート登録 → Brother ラベル」でテンプレートを登録してください。");
      $("#print").disabled = true;
      return;
    }
    $("#tpl").innerHTML = options(templates, (t) => t.alias, (t) => `${t.alias}(${t.printerName})`, params.t);

    async function loadFields() {
      const box = $("#fields");
      box.innerHTML = '<p class="muted">差し込み項目を読み込み中…</p>';
      clearMsg($("#msg"));
      try {
        const r = await api("/api/templates/" + encodeURIComponent($("#tpl").value) + "/fields");
        if (!r.fields.length) {
          box.innerHTML = '<p class="muted">このテンプレートには差し込み項目がありません。</p>';
          return;
        }
        box.innerHTML = r.fields
          .map((f, i) => {
            const kind = f.kind === "barcode" ? ` <span class="hint">[${esc(f.protocol || "バーコード")}]</span>` : "";
            return `<label class="field" for="f${i}">${esc(f.name)}${kind}</label>
              <input type="text" id="f${i}" data-field="${esc(f.name)}" placeholder="${esc(f.default ? "空欄なら: " + f.default : "")}" />`;
          })
          .join("");
      } catch (e) {
        box.innerHTML = `<p class="msg err">${esc(e.message)}</p>`;
      }
    }
    $("#tpl").addEventListener("change", loadFields);

    $("#print").addEventListener("click", (e) =>
      busy(e.target, async () => {
        const fields = {};
        el.querySelectorAll("[data-field]").forEach((input) => {
          if (input.value !== "") fields[input.dataset.field] = input.value;
        });
        const body = { template: $("#tpl").value, fields, copies: $("#copies").value };
        if ($("#cut").value) body.cut = $("#cut").value;
        showMsg($("#msg"), "warn", "印刷しています…");
        try {
          const r = await postJson("/api/print", body);
          showMsg($("#msg"), "ok", `印刷しました。プリンター: ${r.printer}(${r.target})`);
        } catch (err) {
          showMsg($("#msg"), "err", err.message);
        }
      })
    );

    await loadFields();
  },
};
