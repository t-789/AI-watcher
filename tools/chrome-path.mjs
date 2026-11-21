import { existsSync } from "node:fs";
import { join } from "node:path";

export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;

  const locations = {
    darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
    linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/snap/bin/chromium"],
    win32: [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
      .filter(Boolean)
      .map((directory) => join(directory, "Google", "Chrome", "Application", "chrome.exe")),
  };
  const executable = locations[process.platform]?.find((location) => existsSync(location));
  if (!executable) throw new Error("找不到 Chrome，请用 CHROME_PATH 指定浏览器可执行文件。");
  return executable;
}
