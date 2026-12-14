// 隔离 UI 验收：本地合成页面＋固定响应，不访问 B 站、不调用真实模型。
// 需要现有可选 puppeteer-core；缺失时退出，不自动安装。
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { ROOT, setupE2E } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";
const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
let puppeteer;
try { puppeteer = require("puppeteer-core"); } catch { console.error("缺少已有可选依赖 puppeteer-core，未启动浏览器。"); process.exit(2); }
const ws = await setupE2E({ name: "perspectives", defaultPort: 3792 });
const stub = `
window.__starts=[];
const empty=location.pathname.includes('empty');
const offline=location.pathname.includes('offline');
const roundup=location.pathname.includes('roundup');
const roles=[{id:'engineering',title:'工程与系统视角',version:'2-event',questions:['实际条件是什么？']},{id:'economics',title:'经济与成本视角',version:'2-event',questions:['成本由谁承担？']}];
const makeCard=(id)=>({role_id:id,focus:'实施条件',facts:[{text:'报道提及协商尚在进行',evidence:[{source_id:'s1',quote:'星河公司员工代表表示夜班安排仍在协商。'}]}],analysis:[],evaluation:{text:id==='economics'?'应关注成本分担':'目前应结合实施条件评价',value_premises:['公开评价标准']},conditions:[]});
window.__progress={watched_s:0,chars:0};
window.__aiWatcher={progress:()=>window.__progress,getState:()=>({paused:false}),flushForVerify:async()=>!roundup};
let record={status:'idle',roles,recommended_role:'engineering',fallback:{title:'当前合成视频线索',topics:['星河公司调整夜班安排','其他新闻主题'],excerpt:'尚未核实的视频文字',questions:['哪些信息有直接证据？'],event_options:roundup?[{id:'headline:other',title:'北城机场恢复夜航'},{id:'headline:target',title:'星河公司调整夜班安排并公布试行期间工时变化及相关配套措施'}]:[]}};
const preferences={};
window.chrome={storage:{local:{get:async(key)=>({[key]:preferences[key]}),set:async(entries)=>{Object.assign(preferences,entries);}}},runtime:{sendMessage:async(msg, callback)=>{
  if(msg.type==='mineProfile') {
    const response={ok:true,data:{samples:{},notes:[],blocks:[],summary:{text:'合成推荐流分析'}}};
    callback?.(response);
    return response;
  }
  if(msg.type==='perspectives') return {ok:true,data:{ok:true,enabled:true,auto_enabled:!roundup,...record,roles}};
  if(msg.type==='perspectivesStart'||msg.type==='perspectivesAuto'){
    if(msg.type==='perspectivesAuto'&&record.run_id)return {ok:true,data:{enabled:true,...record,automatic:{state:'waiting_new_material'}}};
    window.__starts.push(msg.type==='perspectivesAuto'?'auto':msg.scope);
    window.__selectedEvent=msg.event_id;
    if(msg.scope==='experts') { const id=msg.role_ids[0]; record={...record,status:'done',expert_status:'done',role_ids:[id],expert_cards:[makeCard(id)],expert_cache:{...record.expert_cache,[id]:{card:makeCard(id),version:'2-event'}}}; }
    else if(offline) record={...record,run_id:'offline',status:'degraded',core_status:'degraded',context:[],summary:'已初步识别主题。检索服务未配置。',event:{id:'event1',entity:'星河公司',action:'调整夜班',input_basis:'metadata_only',anchors:[]}};
    else record={...record,run_id:'synthetic',status:'done',core_status:'done',expert_status:empty?'idle':'done',role_ids:['engineering'],result_version:1,stale:false,roles,
      summary:empty?'当前材料没有需要补充的具体事件或议题。':'找到1条相关资料，可补充了解各方回应。',assessment:empty?null:'event_context',
      claim:empty?null:{quote:'我认为应立即实施夜班调整。',t_ms:13000},event:empty?null:{id:'event1',entity:'星河公司',action:'调整夜班',input_basis:'observed_excerpt',anchors:[{from:'passage',quote:'星河公司正在讨论夜班安排。'}]},
      context:empty?[]:[{kind:'response',label:'各方回应',status:'party_statement',novelty:'new',text:'星河公司员工代表表示夜班安排仍在协商。',evidence:[{source_id:'s1',quote:'星河公司员工代表表示夜班安排仍在协商。'}]}],open_questions:empty?[]:['实际影响有哪些依据？'],
      references:empty?[]:['夜班安排的协商进展','夜班试行方案与工时变化','公司的后续回应'].map((title,i)=>({title,url:'https://example.org/reference/'+i,site:'example.org',snippet:'合成资料摘要。'})),
      viewpoint_status:empty?'not_applicable':'complete',viewpoints:empty?[]:[{speaker:'员工代表',quote:'员工代表认为安排尚在协商。',relation:'conditional_support',source_id:'s1'}],
      evidence:empty?[]:[{source_id:'s1',title:'合成来源 <img src=x onerror=alert(1)>',url:'https://example.org/evidence',site:'example.org',tier:1,snippet:'星河公司员工代表表示夜班安排仍在协商。'}],expert_cards:empty?[]:[makeCard('engineering')],expert_cache:empty?{}:{engineering:{card:makeCard('engineering'),version:'2-event'}},related_picks:[{title:'相关合成内容',url:'https://bilibili.com/video/BVexample'}],observed:{passages:[{t_ms:13000,end_ms:18000}]},checked_at:Date.now()};
    if(roundup&&record.event) {record.requested_event_id=msg.event_id;record.event.input_basis='metadata_only';record.context.forEach(c=>c.novelty='uncompared');record.observed.passages=[];}
    return {ok:true,data:{ok:true,enabled:true,...record}};
  }
  if(msg.type==='perspectivesCancel')return {ok:true,data:{ok:true}};
  if(msg.type==='verify')return {ok:true,data:{gate:{status:'eligible'},verifications:[]}};
  if(msg.type==='state')return {ok:true,data:{paused:false}};
  return {ok:false,error:{message:'隔离界面测试，不连接真实服务'}};
}}};`;
const server = createServer((req, res) => {
  const file = {
    "/overlay.js": "overlay.js",
    "/verify.js": "verify-panel.js",
    "/perspectives.js": "perspectives-panel.js",
    "/stream-analysis-panel.js": "stream-analysis-panel.js",
  }[req.url];
  res.setHeader("content-type", file ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8");
  res.end(file ? readFileSync(join(ROOT, "extension/content", file)) : `<!doctype html><html lang="zh"><meta charset="utf-8"><title>多视角隔离验收</title><body><p>本地合成页面，不连接真实账号</p><script>${stub}</script><script src="/stream-analysis-panel.js"></script><script src="/overlay.js"></script><script src="/verify.js"></script><script src="/perspectives.js"></script></body></html>`);
});
async function checkExpertLayout(page, path) {
  const expert = await page.evaluateHandle(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector(".ps-experts"));
  assert.ok(await expert.evaluate((el) => {
    const select = el.querySelector("select").getBoundingClientRect();
    const heading = el.querySelector(".ps-expert-heading").getBoundingClientRect();
    const output = el.querySelector(".ps-expert-output").getBoundingClientRect();
    const summary = el.querySelector(".ps-expert-output summary");
    return el.scrollWidth <= el.clientWidth + 1 && heading.bottom < select.top && select.bottom < output.top
      && Math.abs(select.width - output.width) < 1 && getComputedStyle(summary, "::before").content === "none";
  }), "专业视角标题、选择器与解读抽屉独占一行，窄屏和大字不溢出");
  await expert.asElement().screenshot({ path });
  await expert.dispose();
}
let browser;
try {
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(ws.port, "127.0.0.1", resolve); });
  browser = await puppeteer.launch({ headless: true, executablePath: findChrome(),
    userDataDir: ws.profile, args: ["--no-first-run", "--no-default-browser-check", "--disable-background-networking"] });
  const page = await browser.newPage();
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(ws.base + "/video/BVsynthetic/");
  await page.waitForFunction(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector(".ps-experts"));
  assert.equal(await page.evaluate(() => window.__starts.length), 0, "观看不足不发起分析");
  await page.evaluate(() => { window.__progress={watched_s:20,chars:100}; });
  await page.waitForFunction(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector(".ps-card"));
  assert.ok(await page.evaluate(() => {
    const shadow = document.getElementById("ai-watcher-host").shadowRoot;
    return shadow.querySelector('details[data-key="context"] a') && shadow.querySelector(".ps-viewpoints").textContent.includes("员工代表 · 有条件支持")
      && shadow.querySelector(".ps-experts").textContent.includes("非真实专家发言");
  }));
  assert.deepEqual(await page.evaluate(() => window.__starts), ["auto"], "不开抽屉、不按按钮也能补充与生成一位专业评价");
  await page.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="ball"]').click());
  assert.ok(await page.evaluate(() => {
    const shadow = document.getElementById("ai-watcher-host").shadowRoot;
    const perspectives = shadow.querySelector(".aw-persp");
    const verify = shadow.querySelector('[data-role="verifyPane"]');
    if (!verify.contains(perspectives) || perspectives.getClientRects().length) return false;
    shadow.querySelector('[data-tab="verify"]').click();
    return !verify.hidden && perspectives.getClientRects().length > 0 && !verify.querySelector(".vp-head button");
  }), "专业视角直接在核验页展示，页头无额外的跳转按钮");
  assert.equal(await page.evaluate(() => { const s=document.getElementById('ai-watcher-host').shadowRoot; const children=[...s.querySelector('.aw-persp').children]; return children.indexOf(s.querySelector('.ps-experts')) < children.findIndex(n=>n.dataset.key==='related'); }),true);
  assert.equal(await page.evaluate(() => document.getElementById('ai-watcher-host').shadowRoot.querySelectorAll('.ps-card').length),1);
  assert.ok(await page.evaluate(() => {
    const shadow = document.getElementById('ai-watcher-host').shadowRoot;
    const output = shadow.querySelector('details[data-key="expert-output"]');
    const collected = shadow.querySelector('details[data-key="collected"]');
    const more = shadow.querySelector('details[data-key="more-references"]');
    const visibleReferences = () => [...shadow.querySelectorAll('.ps-reference')].filter((item) => item.checkVisibility()).length;
    if (output.open || collected.open || shadow.querySelector('details[data-key="feedback"]')) return false;
    if (more.open || visibleReferences() !== 2) return false;
    more.querySelector('summary').click();
    if (!more.open || visibleReferences() !== 3) return false;
    output.querySelector('summary').click();
    return output.open && output.querySelector('.ps-card').getClientRects().length > 0;
  }));
  await page.evaluate(() => { const s=document.getElementById('ai-watcher-host').shadowRoot.querySelector('.ps-experts select');s.value='economics';s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => document.getElementById('ai-watcher-host').shadowRoot.querySelector('.ps-card')?.textContent.includes('成本分担'));
  assert.equal(await page.evaluate(() => document.getElementById('ai-watcher-host').shadowRoot.querySelectorAll('.ps-card').length),1);
  await page.evaluate(() => { const s=document.getElementById('ai-watcher-host').shadowRoot.querySelector('.ps-experts select');s.value='engineering';s.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => document.getElementById('ai-watcher-host').shadowRoot.querySelector('.ps-card')?.textContent.includes('实施条件'));
  assert.deepEqual(await page.evaluate(() => window.__starts), ['auto','experts'], '切回已生成角色不重发模型请求');
  await page.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-focus-key="fold-expert-output"]').focus());
  await page.keyboard.press("Enter");
  assert.equal(await page.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('details[data-key="expert-output"]').open), false);
  await page.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.activeElement?.blur());
  await checkExpertLayout(page, join(ws.shots, "expert-desktop.png"));
  await page.evaluate(() => { const s=document.getElementById('ai-watcher-host').shadowRoot; s.querySelector('details[data-key="context"]').open=true; });
  assert.equal(await page.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelectorAll(".aw-persp img").length), 0, "外部内容不能成为 HTML");
  const component = await page.evaluateHandle(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector(".aw-persp"));
  await component.asElement().screenshot({ path: join(ws.shots, "perspectives-desktop.png") });
  const tabs = await page.evaluate(() => {
    const shadow = document.getElementById("ai-watcher-host").shadowRoot;
    const analysis = shadow.querySelector('[data-role="analysisPane"]');
    const perspectives = shadow.querySelector(".aw-persp");
    shadow.querySelector('[data-role="tabs"] [data-tab="profile"]').click();
    shadow.querySelector('[data-tab="analysis"]').click();
    const analysisVisible = analysis.getClientRects().length > 0;
    const perspectivesHidden = perspectives.getClientRects().length === 0;
    shadow.querySelector('[data-role="observationTabs"] [data-tab="profile"]').click();
    return { analysisVisible, perspectivesHidden, analysisHidden: analysis.hidden,
      perspectivesVisible: perspectives.getClientRects().length > 0 };
  });
  assert.ok(tabs.analysisVisible && tabs.perspectivesHidden && tabs.analysisHidden && !tabs.perspectivesVisible,
    "推荐观察的概览和浏览分析均不展示当前视频的专业视角");
  await page.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-tab="verify"]').click());
  await page.setViewport({ width: 320, height: 800 });
  assert.equal(await page.evaluate(() => { const s = document.getElementById("ai-watcher-host").shadowRoot.querySelector(".aw-persp"); return s.scrollWidth <= s.clientWidth + 1; }), true);
  await component.asElement().screenshot({ path: join(ws.shots, "perspectives-narrow.png") });
  await page.evaluate(() => { document.getElementById("ai-watcher-host").shadowRoot.querySelector(".aw-wrap").dataset.textSize = "largest"; });
  await checkExpertLayout(page, join(ws.shots, "expert-narrow-largest.png"));
  await page.goto(ws.base + "/video/BVempty/");
  await page.evaluate(() => document.getElementById("ai-watcher-host").shadowRoot.querySelector('[data-role="ball"]').click());
  await page.waitForFunction(() => document.getElementById('ai-watcher-host').shadowRoot.querySelector('.ps-fallback'));
  await page.evaluate(() => { window.__progress={watched_s:20,chars:100}; });
  await page.waitForFunction(() => window.__starts.includes('auto'));
  assert.equal(await page.evaluate(() => document.getElementById('ai-watcher-host').shadowRoot.querySelector('.ps-fallback')?.textContent.includes('尚未核实')),true);
  assert.equal(await page.evaluate(() => document.getElementById('ai-watcher-host').shadowRoot.querySelectorAll('.ps-card').length),0);
  assert.equal(await page.evaluate(() => Boolean(document.getElementById('ai-watcher-host').shadowRoot.querySelector('.ps-experts select'))),true);
  await page.goto(ws.base + "/video/BVoffline/");
  await page.waitForFunction(() => document.getElementById('ai-watcher-host').shadowRoot.querySelectorAll('.ps-topics li').length === 2);
  assert.equal(await page.evaluate(() => window.__starts.length), 0);
  await page.evaluate(() => { window.__progress={watched_s:3,chars:18}; });
  await page.waitForFunction(() => document.getElementById('ai-watcher-host').shadowRoot.querySelector('.aw-persp')?.textContent.includes('初步识别：星河公司'));
  assert.ok(await page.evaluate(() => {
    const s = document.getElementById('ai-watcher-host').shadowRoot;
    return s.querySelector('.aw-persp').textContent.includes('检索服务未配置') && !s.querySelector('.ps-context') && !s.querySelector('.ps-card');
  }));
  await page.goto(ws.base + "/video/BVroundup/");
  await page.evaluate(() => {
    const shadow = document.getElementById('ai-watcher-host').shadowRoot;
    if (shadow.querySelector('[data-role="drawer"]').hidden) shadow.querySelector('[data-role="ball"]').click();
    shadow.querySelector('[data-tab="verify"]').click();
  });
  await page.waitForFunction(() => document.getElementById('ai-watcher-host').shadowRoot.querySelector('[data-focus-key="headline-events"]')?.getClientRects().length);
  assert.deepEqual(await page.evaluate(() => window.__starts), []);
  assert.ok(await page.evaluate(() => {
    const panel = document.getElementById('ai-watcher-host').shadowRoot.querySelector('.aw-persp');
    return panel.clientWidth > 0 && panel.scrollWidth <= panel.clientWidth + 1
      && panel.querySelector('[role="switch"]').getAttribute('aria-checked') === 'false';
  }));
  await page.evaluate(() => {
    const shadow = document.getElementById('ai-watcher-host').shadowRoot;
    shadow.querySelector('[data-focus-key="headline-events"]').value = 'headline:target';
    shadow.querySelector('[data-focus-key="analyze-headline"]').click();
  });
  await page.waitForFunction(() => document.getElementById('ai-watcher-host').shadowRoot.querySelector('.aw-persp').textContent.includes('未对照字幕'));
  assert.equal(await page.evaluate(() => window.__selectedEvent), 'headline:target');
  assert.equal(await page.evaluate(() => document.getElementById('ai-watcher-host').shadowRoot.querySelector('details[data-key="context"]').open), false);
  assert.deepEqual(errors, []);
  console.log("多视角合成界面验收通过；截图：" + ws.shots);
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
