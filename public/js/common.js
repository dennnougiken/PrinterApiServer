// 各画面で共通に使う小物。

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** API を呼ぶ。{ ok:false } や HTTP エラーは Error にする。 */
export async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({ ok: false, error: `サーバーの応答を読めませんでした(HTTP ${res.status})。` }));
  if (!res.ok || !data.ok) throw new Error(data.error || res.statusText);
  return data;
}

export const postJson = (path, body) =>
  api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const del = (path) => api(path, { method: "DELETE" });

/** メッセージ欄に結果を出す。kind: "ok" | "err" | "warn" */
export function showMsg(el, kind, text) {
  el.className = "msg " + kind;
  el.textContent = text;
}
export function clearMsg(el) {
  el.className = "msg";
  el.textContent = "";
}

/** 登録時の警告(サーバーの warnings)付きの成功メッセージ。 */
export function showResult(el, text, warnings) {
  if (warnings && warnings.length) showMsg(el, "warn", text + "\n警告: " + warnings.join("\n"));
  else showMsg(el, "ok", text);
}

/** ボタンを押している間は無効にする(二重送信防止)。 */
export async function busy(button, fn) {
  button.disabled = true;
  try {
    return await fn();
  } finally {
    button.disabled = false;
  }
}

/** 名前に使える文字([A-Za-z0-9_.-])だけにする。日本語などは落とす。 */
export function toSafeName(text) {
  return String(text ?? "")
    .normalize("NFKC")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .replace(/_{2,}/g, "_");
}

/** 既存の名前と重ならないよう、必要なら _2, _3… を付ける。 */
export function uniqueName(base, existing) {
  const used = new Set(existing);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) {
    if (!used.has(`${base}_${i}`)) return `${base}_${i}`;
  }
}

/**
 * 自動入力する入力欄。利用者が手で書き換えたら、それ以降は自動入力で上書きしない。
 * 欄を空にすると自動入力に戻る。
 */
export function autoInput(input) {
  let manual = false;
  input.addEventListener("input", () => {
    manual = input.value.trim() !== "";
  });
  return {
    set(value) {
      if (!manual) input.value = value;
    },
    reset() {
      manual = false;
      input.value = "";
    },
  };
}

/**
 * ファイル選択欄(クリックで選択 / ドラッグ&ドロップ)。
 * @param {HTMLElement} zone .dropzone 要素
 * @param {{accept: string, onFile: (file: File) => void}} opts
 */
export function dropZone(zone, { accept, onFile }) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.hidden = true;
  zone.after(input);
  const exts = accept.split(",").map((s) => s.trim().toLowerCase());
  const pick = (file) => {
    if (!file) return;
    if (!exts.some((e) => file.name.toLowerCase().endsWith(e))) {
      alert(`${accept} のファイルを選んでください。`);
      return;
    }
    zone.querySelector(".file-name").textContent = file.name;
    onFile(file);
  };
  zone.tabIndex = 0;
  zone.addEventListener("click", () => input.click());
  zone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
  input.addEventListener("change", () => pick(input.files[0]));
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    pick(e.dataTransfer.files[0]);
  });
  return {
    clear() {
      input.value = "";
      zone.querySelector(".file-name").textContent = "";
    },
  };
}

/** 一覧表を作る。cols: [{ label, html(row) }] */
export function table(cols, rows, emptyText = "(まだ登録されていません)") {
  if (!rows.length) return `<p class="empty">${esc(emptyText)}</p>`;
  const head = "<tr>" + cols.map((c) => `<th>${esc(c.label)}</th>`).join("") + "</tr>";
  const body = rows.map((r) => "<tr>" + cols.map((c) => `<td class="${c.cls || ""}">${c.html(r)}</td>`).join("") + "</tr>").join("");
  return `<div class="table-wrap"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

export async function getPrinters(type) {
  const { printers } = await api("/api/printers");
  return type ? printers.filter((p) => p.type === type) : printers;
}

export async function getTemplates(type) {
  const { templates } = await api("/api/templates");
  return type ? templates.filter((t) => t.type === type) : templates;
}

/** <option> の並びを作る。 */
export const options = (items, value, label, selected) =>
  items.map((x) => `<option value="${esc(value(x))}"${value(x) === selected ? " selected" : ""}>${esc(label(x))}</option>`).join("");
