"use strict";

/**
 * 印刷ジョブを直列化する簡易キュー。
 *
 * b-PAC(PowerShell 子プロセス + COM)や共有プリンタへの copy /b、TCP RAW 送信は
 * 同時多重で走らせると競合しうるため、v1 ではプリンタ単位ではなくサーバー全体で
 * 1 本の Promise チェーンにつないで順番に実行する。
 */

let tail = Promise.resolve();
let pending = 0;

/**
 * @template T
 * @param {() => Promise<T>} job
 * @returns {Promise<T>}
 */
function enqueue(job) {
  pending += 1;
  const run = tail.then(job, job);
  // チェーンが例外で途切れないよう、待ち行列用の tail は常に解決させる。
  tail = run.then(
    () => {
      pending -= 1;
    },
    () => {
      pending -= 1;
    }
  );
  return run;
}

function queueLength() {
  return pending;
}

module.exports = { enqueue, queueLength };
