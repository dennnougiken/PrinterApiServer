import { api, esc, getPrinters, getTemplates } from "../common.js";

export default {
  title: "ホーム",
  async render(el) {
    el.innerHTML = `
      <h1>PrinterApiServer</h1>
      <p class="lead">Brother ラベルプリンタ(b-PAC / .lbx)とレシートプリンタ(ReceiptLine)の印刷サーバーです。認証なし・LAN 内で使う前提です。</p>
      <div class="stats" id="stats"><div class="stat"><div class="label">読み込み中…</div></div></div>
      <div class="panel">
        <h2>使い方</h2>
        <div class="links">
          <a href="#/printers/brother">1. プリンターを登録<small>Brother ラベル</small></a>
          <a href="#/printers/receipt">1. プリンターを登録<small>レシート</small></a>
          <a href="#/templates/brother">2. テンプレートを登録<small>Brother ラベル(.lbx)</small></a>
          <a href="#/templates/receipt">2. テンプレートを登録<small>レシート(.txt)</small></a>
          <a href="#/print/brother">3. 印刷テスト<small>Brother ラベル</small></a>
          <a href="#/print/receipt">3. 印刷テスト<small>レシート(プレビューあり)</small></a>
        </div>
      </div>`;
    const [health, printers, templates] = await Promise.all([api("/api/health"), getPrinters(), getTemplates()]);
    const count = (list, type) => list.filter((x) => x.type === type).length;
    const stat = (num, label) => `<div class="stat"><div class="num">${esc(num)}</div><div class="label">${esc(label)}</div></div>`;
    el.querySelector("#stats").innerHTML =
      stat(count(printers, "brother"), "Brother プリンター") +
      stat(count(printers, "receiptline"), "レシートプリンター") +
      stat(count(templates, "brother"), "Brother テンプレート") +
      stat(count(templates, "receiptline"), "レシートテンプレート") +
      stat(health.queue, `印刷待ち(Node ${health.node})`);
  },
};
