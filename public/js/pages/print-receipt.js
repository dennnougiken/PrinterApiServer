import { api, postJson, esc, showMsg, clearMsg, busy, getPrinters, getTemplates, options } from "../common.js";

const SAMPLE = `^^喫茶ReceiptLine
----------------
\`テスト印刷\`
コーヒー | 1 | 450
ケーキ | 1 | 500
----------------
^合計 | ^950`;

export default {
  title: "印刷テスト(レシート)",
  async render(el, params) {
    el.innerHTML = `
      <h1>印刷テスト — レシート</h1>
      <p class="lead">「プレビュー」は紙を使わずに仕上がりを表示します。「印刷する」で実際に印刷します。</p>
      <div class="tabs" role="tablist">
        <button type="button" data-tab="tpl" class="active">テンプレートで印刷</button>
        <button type="button" data-tab="raw">直接入力して印刷</button>
      </div>

      <section class="panel" data-pane="tpl">
        <label class="field" for="tpl">テンプレート</label>
        <select id="tpl"></select>
        <div id="vars"></div>
        <div class="actions">
          <button type="button" id="tpl-preview">プレビュー</button>
          <button type="button" class="primary" id="tpl-print">印刷する</button>
        </div>
        <div class="msg" id="tpl-msg"></div>
        <div class="preview" id="tpl-svg"></div>
      </section>

      <section class="panel" data-pane="raw" hidden>
        <label class="field" for="raw-printer">プリンター</label>
        <select id="raw-printer"></select>
        <label class="field" for="raw-kind">入力の種類</label>
        <select id="raw-kind">
          <option value="markup">ReceiptLine 記法(マークアップ)</option>
          <option value="text">プレーンテキスト(記法を使わず、書いたとおりに左寄せで印刷)</option>
        </select>
        <label class="field" for="raw-markup" id="raw-label">内容</label>
        <textarea id="raw-markup" rows="10" spellcheck="false"></textarea>
        <div class="actions">
          <button type="button" id="raw-preview">プレビュー</button>
          <button type="button" class="primary" id="raw-print">印刷する</button>
        </div>
        <div class="msg" id="raw-msg"></div>
        <div class="preview" id="raw-svg"></div>
      </section>`;

    const $ = (s) => el.querySelector(s);
    $("#raw-markup").value = SAMPLE;

    el.querySelectorAll("[data-tab]").forEach((btn) =>
      btn.addEventListener("click", () => {
        el.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b === btn));
        el.querySelectorAll("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== btn.dataset.tab));
      })
    );

    const [templates, printers] = await Promise.all([getTemplates("receiptline"), getPrinters("receiptline")]);

    // ---- テンプレートで印刷 ----
    const tplButtons = [$("#tpl-preview"), $("#tpl-print")];
    if (templates.length) {
      $("#tpl").innerHTML = options(templates, (t) => t.alias, (t) => `${t.alias}(${t.printerName})`, params.t);
    } else {
      $("#tpl").innerHTML = '<option value="">(レシートテンプレートが未登録です)</option>';
      showMsg($("#tpl-msg"), "warn", "先に「テンプレート登録 → レシート」でテンプレートを登録してください。");
      tplButtons.forEach((b) => (b.disabled = true));
    }

    async function loadVars() {
      const box = $("#vars");
      $("#tpl-svg").innerHTML = "";
      clearMsg($("#tpl-msg"));
      if (!$("#tpl").value) return (box.innerHTML = "");
      try {
        const r = await api("/api/templates/" + encodeURIComponent($("#tpl").value) + "/fields");
        box.innerHTML = r.fields.length
          ? r.fields
              .map((f, i) => `<label class="field" for="v${i}">${esc(f.name)}</label>
                <textarea class="short" rows="1" id="v${i}" data-var="${esc(f.name)}" spellcheck="false"></textarea>`)
              .join("") +
            '<p class="muted">値の中の ReceiptLine の記号(| { } など)はそのまま記法として扱われます。明細のように複数行を入れることもできます。</p>'
          : '<p class="muted">このテンプレートには差し込み項目がありません。</p>';
        // 行数に合わせて欄を伸ばす
        box.querySelectorAll("textarea").forEach((t) =>
          t.addEventListener("input", () => {
            t.style.height = "auto";
            t.style.height = t.scrollHeight + 2 + "px";
          })
        );
      } catch (e) {
        box.innerHTML = `<p class="msg err">${esc(e.message)}</p>`;
      }
    }
    const tplBody = () => {
      const vars = {};
      el.querySelectorAll("[data-var]").forEach((t) => (vars[t.dataset.var] = t.value));
      return { template: $("#tpl").value, vars };
    };
    $("#tpl").addEventListener("change", loadVars);

    // ---- マークアップを直接印刷 ----
    if (printers.length) {
      $("#raw-printer").innerHTML = options(printers, (p) => p.name, (p) => p.name);
    } else {
      $("#raw-printer").innerHTML = '<option value="">(レシートプリンターが未登録です)</option>';
      $("#raw-print").disabled = true;
    }
    // 入力の種類を切り替えたとき、欄がサンプルのままなら種類に合ったサンプルに入れ替える
    const SAMPLE_TEXT = "プレーンテキストの印刷\n  行頭の空白もそのまま\n----- | { } ^ などの記号も文字どおり -----";
    $("#raw-kind").addEventListener("change", () => {
      const v = $("#raw-markup").value;
      if (v === SAMPLE || v === SAMPLE_TEXT) $("#raw-markup").value = $("#raw-kind").value === "text" ? SAMPLE_TEXT : SAMPLE;
      $("#raw-svg").innerHTML = "";
      clearMsg($("#raw-msg"));
    });
    const rawBody = () => ({
      printer: $("#raw-printer").value || undefined,
      [$("#raw-kind").value === "text" ? "text" : "markup"]: $("#raw-markup").value,
    });

    // ---- 共通: プレビュー / 印刷 ----
    function wire(prefix, bodyOf, printPath) {
      const msg = $(`#${prefix}-msg`);
      const svg = $(`#${prefix}-svg`);
      $(`#${prefix}-preview`).addEventListener("click", (e) =>
        busy(e.target, async () => {
          try {
            const r = await postJson("/api/preview/receiptline", bodyOf());
            svg.innerHTML = r.svg;
            showMsg(msg, "ok", `プレビュー(1 行 ${r.cpl} 文字)`);
          } catch (err) {
            svg.innerHTML = "";
            showMsg(msg, "err", err.message);
          }
        })
      );
      $(`#${prefix}-print`).addEventListener("click", (e) =>
        busy(e.target, async () => {
          showMsg(msg, "warn", "印刷しています…");
          try {
            const r = await postJson(printPath, bodyOf());
            showMsg(msg, "ok", `印刷しました。プリンター: ${r.printer}(${r.target})`);
          } catch (err) {
            showMsg(msg, "err", err.message);
          }
        })
      );
    }
    wire("tpl", tplBody, "/api/print");
    wire("raw", rawBody, "/api/print/receiptline");

    if (!templates.length && printers.length) $('[data-tab="raw"]').click();
    await loadVars();
  },
};
