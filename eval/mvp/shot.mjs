import { chromium } from 'file:///C:/Users/oyf/Desktop/ai%E4%BA%A7%E5%93%81%E5%AD%A6%E4%B9%A0/.qa/node_modules/playwright-core/index.mjs';
const browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const targets = [
  ['http://127.0.0.1:4421/explore', '01_explore_map_B'],
  ['http://127.0.0.1:4420/interview', '02_interview_A'],
  ['http://127.0.0.1:4421/job', '03_job_match_B_J03'],
  ['http://127.0.0.1:4421/resume', '04_resume_studio_B'],
  ['http://127.0.0.1:4421/profile', '05_profile_evidence_B'],
];
for (const [url, name] of targets) {
  const r = await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `C:/Users/oyf/Desktop/ai产品学习/Career Agent/eval/mvp/screenshots/${name}.png`, fullPage: true });
  console.log(name, r.status(), (await page.title()).slice(0, 30));
}
await browser.close();
