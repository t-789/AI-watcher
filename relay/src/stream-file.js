import { createReadStream } from "node:fs";

function sendStreamError(res, status, code, message) {
  if (res.headersSent || res.writableEnded) {
    res.destroy?.();
    return;
  }
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify({ ok: false, error: { code, message } }));
}

// 统一流式发送文件：读流失败不崩进程；客户端断开时销毁读流。
export function streamFile(res, fileReal, opts = {}) {
  const { start, end } = opts;
  const rs = createReadStream(fileReal, start === undefined && end === undefined ? undefined : { start, end });
  let settled = false;
  rs.on("error", (error) => {
    if (settled) return;
    settled = true;
    if (res.headersSent) {
      res.destroy?.();
      return;
    }
    const missing = error?.code === "ENOENT" || error?.code === "ENOTDIR" || error?.code === "EISDIR";
    sendStreamError(res, missing ? 404 : 500, missing ? "asset_not_found" : "internal_error", missing ? "文件不存在" : "文件读取失败");
  });
  const destroyRead = () => {
    if (!rs.destroyed) rs.destroy();
  };
  const onResError = () => destroyRead();
  if (res.destroyed || res.closed || res.writableEnded) {
    rs.destroy();
    return rs;
  }
  res.on?.("error", onResError);
  res.once?.("close", destroyRead);
  rs.once("close", () => {
    res.off?.("close", destroyRead);
    res.off?.("error", onResError);
  });
  rs.pipe(res);
  return rs;
}
