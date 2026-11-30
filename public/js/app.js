// 画面の切り替え(URL の # 以降で決める。ページは 1 つのまま)。
import home from "./pages/home.js";
import printersBrother from "./pages/printers-brother.js";
import printersReceipt from "./pages/printers-receipt.js";
import templatesBrother from "./pages/templates-brother.js";
import templatesReceipt from "./pages/templates-receipt.js";
import printBrother from "./pages/print-brother.js";
import printReceipt from "./pages/print-receipt.js";
import { esc } from "./common.js";

const routes = {
  "/": home,
  "/printers/brother": printersBrother,
  "/printers/receipt": printersReceipt,
  "/templates/brother": templatesBrother,
  "/templates/receipt": templatesReceipt,
  "/print/brother": printBrother,
  "/print/receipt": printReceipt,
};

const content = document.getElementById("content");
const sidebar = document.getElementById("sidebar");
const backdrop = document.getElementById("backdrop");
const menuBtn = document.getElementById("menu-btn");

function setNav(open) {
  document.body.classList.toggle("nav-open", open);
  backdrop.hidden = !open;
  menuBtn.setAttribute("aria-expanded", String(open));
}
menuBtn.addEventListener("click", () => setNav(!document.body.classList.contains("nav-open")));
backdrop.addEventListener("click", () => setNav(false));

async function render() {
  // 例: #/print/brother?t=address → path "/print/brother", params { t: "address" }
  const [rawPath, query = ""] = location.hash.replace(/^#/, "").split("?");
  const path = rawPath || "/";
  const params = Object.fromEntries(new URLSearchParams(query));
  const page = routes[path];
  setNav(false);
  sidebar.querySelectorAll("a").forEach((a) => {
    a.classList.toggle("active", a.getAttribute("href") === "#" + path);
  });
  if (!page) {
    content.innerHTML = `<h1>ページが見つかりません</h1><p class="lead">${esc(path)}</p><p><a href="#/">ホームへ</a></p>`;
    document.title = "PrinterApiServer";
    return;
  }
  document.title = `${page.title} - PrinterApiServer`;
  document.getElementById("topbar-title").textContent = page.title;
  content.innerHTML = "";
  window.scrollTo(0, 0);
  try {
    await page.render(content, params);
  } catch (e) {
    content.insertAdjacentHTML("beforeend", `<p class="msg err">画面の表示に失敗しました: ${esc(e.message)}</p>`);
  }
}

window.addEventListener("hashchange", render);
render();
