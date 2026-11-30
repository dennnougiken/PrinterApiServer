"use strict";

/** async ルートハンドラの例外を next() に流すラッパー。 */
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** クライアント起因のエラー(4xx)を表す。app.js のエラーハンドラが status を見る。 */
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = { asyncHandler, HttpError };
