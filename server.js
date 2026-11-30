"use strict";

/**
 * PrinterApiServer エントリポイント。
 *
 * node:sqlite(プリンタ / テンプレート DB で使用)は Node.js 22 以上が必須。
 * 22 未満で起動された場合は、nvm(nvm4w)配下にインストール済みの
 * 新しい node.exe を探して自分自身を再実行する(reexecWithModernNodeIfNeeded)。
 */

const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const MIN_NODE_MAJOR = 22;

function reexecWithModernNodeIfNeeded() {
  const currentMajor = Number(process.versions.node.split(".")[0]);
  if (currentMajor >= MIN_NODE_MAJOR) {
    return;
  }

  const nvmRoot = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "nvm") : null;
  const candidates =
    nvmRoot && fs.existsSync(nvmRoot)
      ? fs
          .readdirSync(nvmRoot, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && /^v\d+\.\d+\.\d+$/.test(entry.name))
          .map((entry) => entry.name)
          .filter((name) => Number(name.slice(1).split(".")[0]) >= MIN_NODE_MAJOR)
          .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
      : [];

  const found = candidates
    .map((name) => path.join(nvmRoot, name, "node.exe"))
    .find((nodeExe) => fs.existsSync(nodeExe));

  if (!found) {
    console.error(
      `PrinterApiServer には Node.js ${MIN_NODE_MAJOR} 以上が必要です(現在: ${process.version})。` +
        `nvm(nvm4w)で Node.js ${MIN_NODE_MAJOR} 以上をインストールしてください(例: nvm install 24.13.1)。`
    );
    process.exit(1);
  }

  const result = spawnSync(found, [__filename, ...process.argv.slice(2)], {
    stdio: "inherit",
    windowsHide: true,
  });
  process.exit(result.status === null ? 1 : result.status);
}

reexecWithModernNodeIfNeeded();

const { createApp } = require("./src/app");
const { getDb } = require("./src/db");
const config = require("./config");

// DB を起動時に初期化(テーブル作成)しておく。
getDb();

const app = createApp();
const server = app.listen(config.port, config.host, () => {
  const shown = config.host === "0.0.0.0" ? "localhost" : config.host;
  console.log(`PrinterApiServer (${process.version}) listening on http://${shown}:${config.port}`);
});

function shutdown(signal) {
  console.log(`\n${signal} を受信しました。シャットダウンします。`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
