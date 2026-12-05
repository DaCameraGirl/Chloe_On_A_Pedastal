import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = resolve(import.meta.dirname, "..");
const evidence = resolve(root, "qa");
await mkdir(evidence, { recursive: true });
const mime = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
};

const server = createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  const path = resolve(root, "." + pathname + (pathname.endsWith("/") ? "index.html" : ""));
  try {
    if (!path.startsWith(root + sep)) throw new Error("Outside puzzle");
    const buffer = await readFile(path);
    response.writeHead(200, { "Content-Type": mime[extname(path)] || "application/octet-stream" });
    response.end(buffer);
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const url = process.env.CHLOE_PREVIEW || "http://127.0.0.1:" + server.address().port;
const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const executablePath = process.env.CHLOE_CHROME || await access(chrome).then(() => chrome, () => undefined);
const browser = await chromium.launch({ executablePath });
const report = { errors: [] };

function piece(index) { return "#tray .piece[data-index='" + index + "']"; }
function slot(index) { return "#slots .slot[data-index='" + index + "']"; }
async function center(page, selector) {
  const rect = await page.locator(selector).boundingBox();
  assert.ok(rect?.width > 0 && rect.height > 0, selector + " must be visible");
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}
async function eventually(page, selector, value) {
  await page.waitForFunction(([selector, value]) => document.querySelector(selector).textContent === value, [selector, value]);
}

async function pageFor(viewport, touch = false, reducedMotion = "no-preference") {
  const context = await browser.newContext({ viewport, isMobile: touch, hasTouch: touch, reducedMotion });
  const page = await context.newPage();
  page.on("pageerror", error => report.errors.push(error.message));
  await page.goto(url);
  await page.locator("#boardImage").evaluate(image => image.decode());
  await eventually(page, "#progressText", "0 / 25 matched");
  return page;
}

try {
  const desktop = await pageFor({ width: 1365, height: 900 });
  await desktop.screenshot({ path: resolve(evidence, "chloe-desktop.png") });
  const originalLevels = await desktop.locator("#difficultySelect option").evaluateAll(options => options.map(option => option.value));
  assert.deepEqual(originalLevels, ["3x3", "4x4", "5x5", "6x6", "5x10", "8x8", "10x10"]);
  await desktop.locator("#difficultySelect").selectOption("10x10");
  await eventually(desktop, "#progressText", "0 / 100 matched");
  await desktop.locator("#difficultySelect").selectOption("3x3");
  await desktop.locator("#resetButton").click();
  const curve = await desktop.locator(piece(4) + " .piece-edge").getAttribute("d");
  assert.ok((curve.match(/C /g) || []).length > 12, "interlocking shape must have curved edges");
  const start = await center(desktop, piece(0));
  const end = await center(desktop, slot(0));
  await desktop.mouse.move(start.x, start.y);
  await desktop.mouse.down();
  await desktop.mouse.move(start.x - 20, start.y + 8);
  await desktop.locator("#motionLayer .ghost").waitFor();
  const lift = await center(desktop, "#motionLayer .ghost");
  assert.ok(Math.hypot(lift.x - (start.x - 20), lift.y - (start.y + 8)) < 3, "dragged piece follows its grab point");
  await desktop.mouse.move(end.x, end.y, { steps: 25 });
  await desktop.locator(slot(0) + ".match").waitFor();
  await desktop.mouse.up();
  await eventually(desktop, "#progressText", "1 / 9 matched");
  await desktop.locator("#motionLayer .ghost").waitFor({ state: "detached" });
  await desktop.locator("#shuffleButton").click();
  await eventually(desktop, "#progressText", "1 / 9 matched");
  await desktop.locator(piece(1)).click();
  await desktop.locator(slot(8)).click();
  await eventually(desktop, "#moveCount", "2");
  await eventually(desktop, "#progressText", "1 / 9 matched");
  await desktop.locator("#motionLayer .ghost").waitFor({ state: "detached" });
  await desktop.locator("#hintButton").click();
  assert.equal(await desktop.locator(slot(1)).evaluate(el => el.classList.contains("hint")), true);
  await desktop.locator(slot(1)).click();
  await eventually(desktop, "#progressText", "2 / 9 matched");
  await desktop.locator("#previewButton").click();
  assert.equal(await desktop.locator("#previewButton").getAttribute("aria-pressed"), "true");
  await desktop.locator("#previewButton").click();
  for (let index = 2; index < 9; index++) {
    await desktop.locator(piece(index)).click();
    await desktop.locator(slot(index)).click();
  }
  await desktop.locator("#winPanel").waitFor();
  assert.equal(await desktop.locator("#moveCount").textContent(), "10");
  assert.match(await desktop.locator("#winStats").textContent(), /10 moves/);
  const time = await desktop.locator("#timer").textContent();
  await desktop.waitForTimeout(1100);
  assert.equal(await desktop.locator("#timer").textContent(), time);
  await desktop.screenshot({ path: resolve(evidence, "chloe-completed.png") });
  await desktop.locator("#replayButton").click();
  await eventually(desktop, "#moveCount", "0");
  await desktop.locator("#pictureButton").click();
  await desktop.locator("[data-picture=illustration]").click();
  await desktop.waitForFunction(() => document.querySelector("#boardImage").src.endsWith("chloe-cartoon.jpg"));
  await desktop.locator("#pictureButton").click();
  await desktop.locator("#photoInput").setInputFiles(resolve(root, "Chloe.jpg"));
  await desktop.waitForFunction(() => document.querySelector("#boardImage").src.startsWith("blob:"));
  await desktop.locator("#solveButton").click();
  await desktop.locator("#winPanel").waitFor();
  assert.match(await desktop.locator("#winStats").textContent(), /Solved with help/);
  report.desktop = { levels: originalLevels, smoothDrag: true, wrongSlotRejected: true,
    completedMoves: 10, timerStopped: time, replay: true, shuffleRetainedProgress: true, preview: true, upload: true };
  await desktop.close();

  const mobile = await pageFor({ width: 360, height: 640 }, true);
  await mobile.locator("#difficultySelect").selectOption("3x3");
  await mobile.locator("#resetButton").tap();
  const phone = await mobile.evaluate(() => {
    const tray = document.querySelector("#tray").getBoundingClientRect();
    const board = document.querySelector("#board").getBoundingClientRect();
    return { width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth,
      trayBottom: tray.bottom, boardTop: board.top, boardBottom: board.bottom };
  });
  assert.ok(phone.scrollWidth <= phone.width && phone.boardTop > 0 && phone.trayBottom <= phone.height, JSON.stringify(phone));
  await mobile.screenshot({ path: resolve(evidence, "chloe-mobile.png") });
  const from = await center(mobile, piece(0));
  const to = await center(mobile, slot(0));
  const cdp = await mobile.context().newCDPSession(mobile);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; step <= 22; step++) {
    const t = step / 22;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [
      { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t },
    ] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await eventually(mobile, "#progressText", "1 / 9 matched");
  await mobile.locator("#motionLayer .ghost").waitFor({ state: "detached" });
  async function tapMobile(selector) {
    const point = await center(mobile, selector);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await mobile.waitForTimeout(70);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  await tapMobile("#nextPage");
  await eventually(mobile, "#pageText", "2 / 2");
  await tapMobile(piece(5));
  await tapMobile(slot(5));
  await eventually(mobile, "#progressText", "2 / 9 matched");
  await mobile.screenshot({ path: resolve(evidence, "chloe-touch-placement.png") });
  report.mobile = { viewport: phone, touchDrag: true, trayPaging: true, tapPlacement: true };
  await mobile.close();

  const accessible = await pageFor({ width: 900, height: 700 }, false, "reduce");
  await accessible.locator("#difficultySelect").selectOption("3x3");
  await accessible.locator("#resetButton").click();
  await accessible.locator(piece(1)).focus();
  await accessible.keyboard.press("Space");
  await accessible.locator(slot(0)).focus();
  await accessible.keyboard.press("ArrowRight");
  await accessible.keyboard.press("Enter");
  await eventually(accessible, "#progressText", "1 / 9 matched");
  assert.equal(await accessible.locator("#motionLayer .ghost").count(), 0);
  report.keyboardAndReducedMotion = true;
  assert.deepEqual(report.errors, []);
} catch (error) {
  report.failure = String(error);
  throw error;
} finally {
  await writeFile(resolve(evidence, "puzzle-report.json"), JSON.stringify(report, null, 2) + "\n");
  await browser.close();
  server.close();
}
