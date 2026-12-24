import { api, postJson, del, esc, showMsg, clearMsg, showResult, busy, toSafeName, uniqueName, autoInput, table, getPrinters, options } from "../common.js";

// サーバーの既定値(config.js の receiptlineDefaults)。未選択のときはこの値で印刷される。
const DEFAULTS = { cpl: 35, encoding: "shiftjis", command: "epson", asImage: false };
const ENCODINGS = [
  ["shiftjis", "日本語(Shift_JIS)"], ["cp932", "日本語(CP932)"],
  ["multilingual", "多言語(欧文)"], ["cp437", "米国(CP437)"], ["cp1252", "西欧(CP1252)"],
  ["cp936", "簡体字中国語(CP936)"], ["gb18030", "簡体字中国語(GB18030)"],
  ["cp950", "繁体字中国語(CP950)"], ["big5", "繁体字中国語(Big5)"],
  ["cp949", "韓国語(CP949)"], ["ksc5601", "韓国語(KS C 5601)"], ["tis620", "タイ語(TIS-620)"],
];
const COMMANDS = [
  ["epson", "EPSON (GS ( L)"], ["escpos", "ESC/POS 汎用 (GS ( L)"], ["generic", "Generic (GS v 0・互換機向け)"],
  ["sii", "セイコーインスツル"], ["citizen", "シチズン"], ["fit", "富士通"],
  ["impact", "TM-U220"], ["impactb", "TM-U220 フォントB"],
  ["starmbcs", "StarPRNT(日本語)"], ["starsbcs", "StarPRNT(1バイト文字)"], ["starmbcs2", "StarPRNT(中国語・韓国語)"],
  ["starlinembcs", "Star ラインモード(日本語)"], ["starlinesbcs", "Star ラインモード(1バイト文字)"],
  ["emustarlinembcs", "Star ラインモード エミュレーション(日本語)"], ["stargraphic", "Star グラフィックモード"],
];
const CONN_LABEL = { lan: "LAN", usbdirect: "USB(直接)", usb: "USB(共有)" };

// 登録用の一致文字列を作る。インスタンス ID は「USB\VID_xxxx&PID_yyyy\<シリアル>」の形。
// 機種がシリアル番号を持たない場合、<シリアル> 部は Windows が接続ポートから作った値
// (「5&228C54A3&0&8」のように & を含む)で、挿すポートを変えると変わるため使わない。
function usbMatchKey(d) {
  const parts = (d.instanceId || "").split("\\");
  if (parts.length < 2) return d.devicePath || "";
  const vidPid = parts[1];
  const serial = parts[2] || "";
  return serial && !serial.includes("&") ? vidPid + "\\" + serial : vidPid;
}

function usbModelName(d) {
  const model = (d.ieee1284Id || "").match(/(?:MDL|MODEL):([^;]*)/i);
  const mfg = (d.ieee1284Id || "").match(/(?:MFG|MANUFACTURER):([^;]*)/i);
  return { model: model ? model[1].trim() : "", full: [mfg && mfg[1].trim(), model && model[1].trim()].filter(Boolean).join(" ") || d.description || "(名称不明)" };
}

function targetOf(p) {
  if (p.connection === "lan") return `${p.host}:${p.port || 9100}`;
  if (p.connection === "usbdirect") return p.usbDevice;
  return p.shareName;
}

function formatPaperWidth(cpl) {
  const effective = cpl == null ? DEFAULTS.cpl : cpl;
  if (effective === 35) return "58mm (35文字)";
  if (effective === 32) return "58mm (32文字)";
  if (effective === 42) return "80mm (42文字)";
  if (effective === 48) return "80mm (48文字)";
  return `${effective}文字`;
}

function formatCommand(command) {
  return command || DEFAULTS.command;
}

const selectEncodingWithDefault = (list, def, labelOf) =>
  `<option value="">既定(${esc(labelOf(def))})</option>` + options(list, (x) => x[0], (x) => `${x[1]} — ${x[0]}`);

const selectCommandWithDefault = (list, def) =>
  `<option value="">${esc(def)} (既定)</option>` + options(list, (x) => x[0], (x) => `${x[0]} — ${x[1]}`);

export default {
  title: "プリンター登録(レシート)",
  async render(el) {
    const encLabel = (v) => (ENCODINGS.find((x) => x[0] === v) || [v, v])[1];
    el.innerHTML = `
      <h1>プリンター登録 — レシート</h1>
      <p class="lead">ReceiptLine で印刷するサーマルプリンターを登録します。</p>

      <section class="panel">
        <h2>新しく登録</h2>
        <div class="form-narrow">
          <label class="field">つなぎ方</label>
          <div class="radio-row">
            <label><input type="radio" name="conn" value="usbdirect" checked /> USB(直接・ドライバ不要)</label>
            <label><input type="radio" name="conn" value="lan" /> LAN</label>
            <label><input type="radio" name="conn" value="usb" /> USB(Windows の共有プリンター)</label>
          </div>

          <div data-conn="usbdirect">
            <div class="actions"><button type="button" id="detect">接続中の USB プリンターを探す</button></div>
            <div id="usb-list"></div>
          </div>
          <div data-conn="lan" hidden>
            <label class="field" for="host">IP アドレス <span class="hint">(プリンターの設定に合わせて入力)</span></label>
            <input type="text" id="host" placeholder="192.168.0.25" inputmode="decimal" />
            <label class="field" for="port">ポート番号 <span class="hint">(ふつうは空欄のまま = 9100)</span></label>
            <input type="number" id="port" placeholder="9100" min="1" max="65535" />
          </div>
          <div data-conn="usb" hidden>
            <label class="field" for="share">共有プリンター <span class="hint">(サーバー PC で「共有」にしているもの)</span></label>
            <select id="share"><option value="">読み込み中…</option></select>
            <div class="actions" style="margin-top:.4rem"><button type="button" class="small" id="reload-share">一覧を読み直す</button></div>
          </div>

          <label class="field" for="name">論理名 <span class="hint">(API で使う名前。自動で入ります。書き換えもできます)</span></label>
          <input type="text" id="name" />

          <label class="field" for="paper-width">用紙幅（1 行の文字数）</label>
          <select id="paper-width">
            <option value="">58mm（35 文字 / 既定・TM-m10 確認済み）</option>
            <option value="32">58mm 狭幅（32 文字 / 384 dots）</option>
            <option value="42">80mm 標準（42 文字 / 504 dots・512 dots 機向け）</option>
            <option value="48">80mm 広幅（48 文字 / 576 dots・72mm フル幅機向け）</option>
            <option value="custom">カスタム（文字数を直接入力）</option>
          </select>

          <div id="cpl-custom-wrap" hidden>
            <label class="field" for="cpl-custom">カスタム文字数（cpl） <span class="hint">(1 以上の整数。1 文字 = 12 dots)</span></label>
            <input type="number" id="cpl-custom" min="1" step="1" placeholder="42" />
          </div>

          <label class="field" for="cmd">コマンド種別</label>
          <select id="cmd">${selectCommandWithDefault(COMMANDS, DEFAULTS.command)}</select>
          <p class="muted" style="margin:.25rem 0 0">80mm 互換機で画像が欠ける・ずれる場合は、用紙幅を「80mm 標準 (42 文字)」にするか、コマンド種別を「generic」へ切り替えてお試しください。</p>

          <label class="check-row">
            <input type="checkbox" id="as-image" />
            <span>画像モードで印刷（日本語内蔵フォント非対応機向け）<br><span class="hint">SVG を画像化して印刷します。TM-m10 など日本語内蔵フォント対応機ではオフのままで構いません。</span></span>
          </label>

          <details style="margin-top:.85rem">
            <summary>詳細設定（文字コード — ふつうは既定のままでかまいません）</summary>
            <label class="field" for="enc">文字コード</label>
            <select id="enc">${selectEncodingWithDefault(ENCODINGS, DEFAULTS.encoding, encLabel)}</select>
          </details>

          <label class="field" for="note">メモ <span class="hint">(省略可)</span></label>
          <input type="text" id="note" />
          <div class="actions"><button type="button" class="primary" id="add">登録する</button></div>
          <div class="msg" id="msg"></div>
        </div>
      </section>

      <section class="panel">
        <h2>登録済み</h2>
        <div id="list"></div>
      </section>`;

    const $ = (s) => el.querySelector(s);
    const name = autoInput($("#name"));
    let registered = [];
    let sharesLoaded = false;
    const conn = () => el.querySelector('input[name="conn"]:checked').value;
    const suggest = (base) => name.set(base ? uniqueName(toSafeName(base) || "receipt", registered.map((p) => p.name)) : "");

    async function loadList() {
      registered = await getPrinters("receiptline");
      $("#list").innerHTML = table(
        [
          { label: "論理名", html: (p) => esc(p.name), cls: "nowrap" },
          { label: "つなぎ方", html: (p) => esc(CONN_LABEL[p.connection] || p.connection), cls: "nowrap" },
          { label: "接続先", html: (p) => esc(targetOf(p)), cls: "break" },
          { label: "用紙幅", html: (p) => esc(formatPaperWidth(p.cpl)), cls: "nowrap" },
          { label: "コマンド種別", html: (p) => esc(formatCommand(p.command)), cls: "nowrap" },
          {
            label: "画像モード",
            html: (p) => (p.asImage ? '<span class="badge">ON</span>' : '<span class="badge muted-badge">OFF</span>'),
            cls: "nowrap",
          },
          { label: "メモ", html: (p) => esc(p.note) },
          { label: "", html: (p) => `<button type="button" class="small danger" data-del="${esc(p.name)}">削除</button>`, cls: "nowrap" },
        ],
        registered
      );
    }

    async function loadShares() {
      const sel = $("#share");
      sel.innerHTML = '<option value="">読み込み中…</option>';
      try {
        const { printers } = await api("/api/windows-printers");
        const shared = printers.filter((p) => p.shared && p.shareName);
        sel.innerHTML = shared.length
          ? '<option value="">選んでください</option>' + options(shared, (p) => p.shareName, (p) => `${p.shareName}(表示名: ${p.name})`)
          : '<option value="">(共有しているプリンターがありません)</option>';
        sharesLoaded = true;
      } catch (e) {
        sel.innerHTML = '<option value="">(取得できませんでした)</option>';
        showMsg($("#msg"), "err", e.message);
      }
    }

    function onConnChange() {
      const c = conn();
      el.querySelectorAll("[data-conn]").forEach((d) => (d.hidden = d.dataset.conn !== c));
      clearMsg($("#msg"));
      name.set("");
      if (c === "usb") {
        if (!sharesLoaded) loadShares();
        suggest($("#share").value);
      } else if (c === "lan") {
        suggest($("#host").value.trim() && "LAN_" + $("#host").value.trim());
      } else {
        const picked = el.querySelector('input[name="usbdev"]:checked');
        suggest(picked && picked.dataset.model);
      }
    }
    el.querySelectorAll('input[name="conn"]').forEach((r) => r.addEventListener("change", onConnChange));

    $("#paper-width").addEventListener("change", () => {
      $("#cpl-custom-wrap").hidden = $("#paper-width").value !== "custom";
    });

    $("#detect").addEventListener("click", (e) =>
      busy(e.target, async () => {
        const box = $("#usb-list");
        box.innerHTML = '<p class="muted">探しています…</p>';
        try {
          const { devices } = await api("/api/usb-devices");
          if (!devices.length) {
            box.innerHTML =
              '<p class="msg err">USB プリンタークラスの機器が見つかりません。電源と USB ケーブルを確かめてください。' +
              "(COM ポートや「ほかのデバイス」として見える機種は、この方式では使えません)</p>";
            return;
          }
          box.innerHTML =
            '<div class="choice-list">' +
            devices
              .map((d) => {
                const n = usbModelName(d);
                return `<label><input type="radio" name="usbdev" value="${esc(usbMatchKey(d))}" data-model="${esc(n.model || n.full)}" />
                  <span>${esc(n.full)}<br><span class="muted">${esc(d.instanceId || d.devicePath)}</span></span></label>`;
              })
              .join("") +
            "</div>";
          box.querySelectorAll('input[name="usbdev"]').forEach((r) =>
            r.addEventListener("change", () => suggest(r.dataset.model))
          );
          if (devices.length === 1) {
            const only = box.querySelector('input[name="usbdev"]');
            only.checked = true;
            suggest(only.dataset.model);
          }
        } catch (err) {
          box.innerHTML = `<p class="msg err">${esc(err.message)}</p>`;
        }
      })
    );
    $("#host").addEventListener("input", () => suggest($("#host").value.trim() && "LAN_" + $("#host").value.trim()));
    $("#share").addEventListener("change", () => suggest($("#share").value));
    $("#reload-share").addEventListener("click", (e) => busy(e.target, loadShares));

    $("#add").addEventListener("click", (e) =>
      busy(e.target, async () => {
        const msg = $("#msg");
        const body = { name: $("#name").value.trim(), type: "receiptline", connection: conn(), note: $("#note").value };
        if (body.connection === "usbdirect") {
          const picked = el.querySelector('input[name="usbdev"]:checked');
          if (!picked) return showMsg(msg, "err", "「接続中の USB プリンターを探す」を押して、プリンターを選んでください。");
          body.usbDevice = picked.value;
        } else if (body.connection === "lan") {
          body.host = $("#host").value.trim();
          if (!body.host) return showMsg(msg, "err", "IP アドレスを入れてください。");
          if ($("#port").value) body.port = $("#port").value;
        } else {
          body.shareName = $("#share").value;
          if (!body.shareName) return showMsg(msg, "err", "共有プリンターを選んでください。");
        }
        if (!body.name) return showMsg(msg, "err", "論理名を入れてください。");

        const widthPreset = $("#paper-width").value;
        if (widthPreset === "custom") {
          const rawCpl = $("#cpl-custom").value.trim();
          const parsedCpl = /^\d+$/.test(rawCpl) ? Number(rawCpl) : NaN;
          if (!Number.isInteger(parsedCpl) || parsedCpl < 1) {
            return showMsg(msg, "err", "カスタム文字数(cpl)は 1 以上の整数を入力してください。");
          }
          body.cpl = parsedCpl;
        } else if (widthPreset) {
          body.cpl = Number(widthPreset);
        }

        if ($("#enc").value) body.encoding = $("#enc").value;
        if ($("#cmd").value) body.command = $("#cmd").value;
        body.asImage = $("#as-image").checked;

        try {
          const r = await postJson("/api/printers", body);
          showResult(msg, `「${r.printer.name}」を登録しました。`, r.warnings);
          name.reset();
          $("#note").value = "";
          await loadList();
        } catch (err) {
          showMsg(msg, "err", err.message);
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

    await loadList();
  },
};
