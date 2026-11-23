// 名单随服务启动加载，修改配置后重启。历史缓存只用于离线审核。
import tier1 from "../../config/fact-verification/tier-1.json" with { type: "json" };
import tier2 from "../../config/fact-verification/tier-2.json" with { type: "json" };
import tier3 from "../../config/fact-verification/tier-3.json" with { type: "json" };
import { compileFactSources } from "../core/fact-sources.js";

export const factSourceCatalog = compileFactSources({ 1: tier1, 2: tier2, 3: tier3 });
