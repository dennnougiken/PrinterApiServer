"use strict";

const { describe, it, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const db = require("../src/db");
const { createApp } = require("../src/app");

describe("POST /api/printers validation and persistence", () => {
  let tmpDir;
  let prevDbPath;
  let server;
  let baseUrl;

  before(async () => {
    prevDbPath = process.env.DB_PATH;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pas-api-test-"));
    process.env.DB_PATH = path.join(tmpDir, "api-test.db");
    db.closeDb();
    db.getDb();

    const app = createApp();
    server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    db.closeDb();
    if (prevDbPath === undefined) {
      delete process.env.DB_PATH;
    } else {
      process.env.DB_PATH = prevDbPath;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    db.getDb().exec("DELETE FROM templates; DELETE FROM printers;");
  });

  async function postPrinter(payload) {
    const res = await fetch(`${baseUrl}/api/printers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  it("registers an 80mm image-mode receiptline printer and returns boolean asImage", async () => {
    const { status, json } = await postPrinter({
      name: "itpp047p",
      type: "receiptline",
      connection: "lan",
      host: "192.168.0.50",
      cpl: 48,
      encoding: "shiftjis",
      command: "generic",
      asImage: true,
    });

    assert.strictEqual(status, 201);
    assert.strictEqual(json.ok, true);
    assert.strictEqual(json.printer.name, "itpp047p");
    assert.strictEqual(json.printer.cpl, 48);
    assert.strictEqual(json.printer.encoding, "shiftjis");
    assert.strictEqual(json.printer.command, "generic");
    assert.strictEqual(json.printer.asImage, true);

    const getRes = await fetch(`${baseUrl}/api/printers/itpp047p`);
    const getJson = await getRes.json();
    assert.strictEqual(getRes.status, 200);
    assert.strictEqual(getJson.printer.asImage, true);
    assert.strictEqual(getJson.printer.cpl, 48);
    assert.strictEqual(getJson.printer.command, "generic");
  });

  it("accepts numeric string cpl and defaults asImage to false", async () => {
    const { status, json } = await postPrinter({
      name: "tm-m10-default",
      type: "receiptline",
      connection: "lan",
      host: "192.168.0.51",
      cpl: "35",
      command: "epson",
    });

    assert.strictEqual(status, 201);
    assert.strictEqual(json.printer.cpl, 35);
    assert.strictEqual(json.printer.command, "epson");
    assert.strictEqual(json.printer.asImage, false);
  });

  it("rejects non-boolean asImage with 400", async () => {
    for (const badAsImage of ["true", "false", 1, 0, []]) {
      const { status, json } = await postPrinter({
        name: "bad-as-image",
        type: "receiptline",
        connection: "lan",
        host: "192.168.0.52",
        asImage: badAsImage,
      });
      assert.strictEqual(status, 400, `asImage=${JSON.stringify(badAsImage)} は 400 になること`);
      assert.strictEqual(json.ok, false);
    }
  });

  it("rejects invalid cpl values with 400", async () => {
    for (const badCpl of [0, -1, 48.5, "0", "-5", "48.2", "abc", true]) {
      const { status, json } = await postPrinter({
        name: "bad-cpl",
        type: "receiptline",
        connection: "lan",
        host: "192.168.0.53",
        cpl: badCpl,
      });
      assert.strictEqual(status, 400, `cpl=${JSON.stringify(badCpl)} は 400 になること`);
      assert.strictEqual(json.ok, false);
    }
  });

  it("rejects unsupported command and encoding values with 400", async () => {
    for (const badCmd of ["unknown", "svg", "text", 123]) {
      const { status, json } = await postPrinter({
        name: "bad-cmd",
        type: "receiptline",
        connection: "lan",
        host: "192.168.0.54",
        command: badCmd,
      });
      assert.strictEqual(status, 400, `command=${JSON.stringify(badCmd)} は 400 になること`);
      assert.strictEqual(json.ok, false);
    }

    for (const badEnc of ["utf8", "invalid-enc", 932]) {
      const { status, json } = await postPrinter({
        name: "bad-enc",
        type: "receiptline",
        connection: "lan",
        host: "192.168.0.55",
        encoding: badEnc,
      });
      assert.strictEqual(status, 400, `encoding=${JSON.stringify(badEnc)} は 400 になること`);
      assert.strictEqual(json.ok, false);
    }
  });
});
