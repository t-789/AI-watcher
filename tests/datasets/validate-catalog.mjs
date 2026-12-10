import { existsSync, readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { datasets } from "./catalog.mjs";

const root = new URL("../../", import.meta.url);
const requirement = /(?:ENG|FUN|BND|UX)-\d{2}/g;
const familyPattern = /\b[A-Z]{2,4}-\d{2}(?![\d-])/g;
const groups = ["business", "cross-module", "user-tasks"];
const read = (path) => readFileSync(new URL(path, root), "utf8");
const has = (path) => typeof path === "string" && existsSync(new URL(path, root));

export async function checkCatalog() {
  const errors = [];
  const a = read("docs/TEST-A.md");
  const b = read("docs/TEST-B.md");
  const declared = new Set([...a.matchAll(/^\| ((?:ENG|FUN|BND|UX)-\d{2})（/gm)].map((match) => match[1]));
  const tree = b.split("## B2")[0];
  const families = new Set(tree.match(familyPattern));
  const mapping = b.split("## B3")[1]?.split("\n\n**")[0] ?? "";
  const foundRequirements = new Set(mapping.match(requirement));
  const mappedFamilies = new Set(mapping.match(familyPattern));
  const registered = new Set([...datasets.values()].flatMap((set) => set.families));
  for (const id of declared) if (!foundRequirements.has(id)) errors.push(id + " 缺少 TEST-B 主家族映射");
  for (const id of foundRequirements) if (!declared.has(id)) errors.push(id + " 在 TEST-B 映射但 TEST-A 未定义");
  for (const family of families) {
    if (!registered.has(family)) errors.push(family + " 在 TEST-B 但 CLI 未登记");
    if (!mappedFamilies.has(family)) errors.push(family + " 缺少 TEST-B 需求映射");
  }
  for (const family of registered) if (!families.has(family)) errors.push(family + " 在 CLI 但未列入 TEST-B");

  for (const group of groups) {
    const directory = new URL("tests/datasets/" + group + "/", root);
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && /^[A-Z]{2,4}-\d{2}$/.test(entry.name) && !registered.has(entry.name)) {
        errors.push(entry.name + " 有用例目录但 CLI 未登记");
      }
    }
  }

  const idOwners = new Map();
  for (const { families: setFamilies, modules } of datasets.values()) {
    const seen = new Set();
    for (const path of modules) {
      const family = path.split("/").at(-2);
      try {
        const { cases } = await import(new URL(path, root));
        if (!Array.isArray(cases) || !cases.length) throw new Error("缺少用例");
        seen.add(family);
        for (const entry of cases) {
          const { id, title, card, target } = entry;
          const firstRequirement = new RegExp("^" + requirement.source).exec(title)?.[0];
          if (!new RegExp("^" + family + "-\\d{2}$").test(id)) errors.push(id + " 不属于 " + family);
          if (!declared.has(firstRequirement)) errors.push(id + " 缺少有效 TEST-A 需求编号");
          if (idOwners.has(id)) errors.push(id + " 重复登记，见 " + idOwners.get(id) + " 和 " + path);
          idOwners.set(id, path);
          for (const source of new Set([...(entry.sources ?? []), ...(target ? [target.file] : [])])) {
            if (!has(source)) errors.push(id + " 缺少材料或回归目标 " + source);
          }
          if (target && (target.names.some((name) => typeof name !== "string" || !name.trim()) ||
            new Set(target.names).size !== target.names.length)) errors.push(id + " 回归目标测试名为空或重复");
          if (entry.mode === "manual" && (!has(card) || !read(card).includes(id))) {
            errors.push(id + " 缺少对应该编号的任务卡 " + card);
          }
        }
      } catch (error) {
        errors.push(family + " 无法载入 " + path + " · " + error.message);
      }
    }
    for (const family of setFamilies) if (!seen.has(family)) errors.push(family + " 未装载任何用例");
  }
  // TEST-B 中引用现行脚本或任务卡的本地链接也纳入检查。
  for (const [link] of b.matchAll(/\((\.\.\/(?:tests|tools)\/[^\s)#]+)(?:#[^\s)]+)?\)/g)) {
    const path = link.slice(4).split(/[#)]/)[0];
    if (!has(path)) errors.push("TEST-B 引用路径不存在 " + path);
  }
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("目录校验通过，" + declared.size + " 项需求、" + registered.size + " 个家族、" + idOwners.size + " 条用例");
}
