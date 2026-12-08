// 에디터 스크린샷 (에디터 서버가 켜져 있어야 함): node tools/shot.mjs <곡 이름> <out.png> [key|mix|ab|ask]
//   key(기본): 프로젝트 창 + 키 에디터 (멜로디 트랙)
//   mix: 재생하면서 믹서(미터가 움직이는 모습)
//   ask: 오른쪽 "부탁하기" 칸을 연 모습 (서버에 남은 대화가 보임)
//   ab:  사운드폰트를 "all"로 바꿔 다시 연주한 뒤 분석 탭에서 A(전)/B(후) 파형을 함께 보여 줌
import fs from "node:fs";
import { chromium } from "playwright-core";
const [name, out, mode = "key"] = process.argv.slice(2);
const exe = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 940 } });
await page.goto(`http://127.0.0.1:${process.env.PORT || 5191}/src/editor/index.html?song=${name}&nohelp`);
const rendered = () => page.waitForFunction(() => /연주 \d+ms/.test(document.getElementById("status").textContent), null, { timeout: 60000 });
await rendered();
const ruler = await page.$("#ruler");
const box = await ruler.boundingBox();
if (mode === "ab") {
  await page.selectOption("#f_banks", "all");
  await page.waitForTimeout(500);
  await rendered();
  await page.click('[data-tab="ana"]');
  await page.waitForTimeout(300);
  await page.mouse.click(box.x + box.width * 0.4, box.y + 28);
} else if (mode === "ask") {
  if (await page.$eval("#askPanel", (e) => e.hidden)) await page.click("#askBtn");
  await page.waitForTimeout(300);
  await page.mouse.click(box.x + box.width * 0.3, box.y + 28);
} else if (mode === "mix") {
  await page.click('[data-tab="mix"]');
  await page.mouse.click(box.x + box.width * 0.55, box.y + 28);
  await page.click("#playBtn");
  await page.waitForTimeout(2500);
} else {
  await page.mouse.click(box.x + box.width * 0.3, box.y + 28);
}
await page.waitForTimeout(400);
await page.screenshot({ path: out });
await browser.close();
console.log("wrote", out);
