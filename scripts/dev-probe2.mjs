import { chromium } from "playwright";
const DEV = "https://shipsite-site-prj-5b5219ab0a0138730e4436e1-wat-dev.dennis-donght.workers.dev";
const b = await chromium.launch();
const page = await (await b.newContext()).newPage();
await page.goto(DEV + "/", { waitUntil: "domcontentloaded" });
const r = await page.request.get(DEV + "/workers/inpaint.worker.mjs");
console.log("status:", r.status());
for (const [k, v] of r.headersArray()) console.log(`${k}: ${v}`);
const v2 = await page.evaluate(() => new Promise((resolve) => {
  const w = new Worker("/workers/inpaint.worker.mjs?v=probe2", { type: "module" });
  const out = {};
  w.onerror = () => { out.onerror = true; resolve(out); };
  w.onmessage = (e) => { out.msg = e.data && e.data.type; resolve(out); };
  setTimeout(() => resolve({ timeout: true, ...out }), 10000);
}));
console.log("query-variant worker:", JSON.stringify(v2));
await b.close();
