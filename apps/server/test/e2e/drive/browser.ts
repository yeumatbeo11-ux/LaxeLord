import { chromium, type Browser, type Page } from "playwright-core";
import { homedir } from "node:os";

const CHROME =
  process.env.LAXE_CHROME ??
  (process.platform === "linux" ? `${homedir()}/.cache/ms-playwright/chromium-1254/chrome-linux64/chrome` : chromium.executablePath());
const ARGS = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
export const CLIENT = process.env.LAXE_CLIENT ?? "http://localhost:5173";

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export const pause = (min = 700, max = 1600): Promise<void> => sleep(min + Math.random() * (max - min));

export interface Opened {
  browser: Browser;
  page: Page;
}

export const launch = (): Promise<Browser> => chromium.launch({ executablePath: CHROME, headless: true, args: ARGS });

export async function openGame(viewport = { width: 1280, height: 800 }): Promise<Opened> {
  const browser = await launch();
  const page = await browser.newPage({ viewport });
  page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") console.log(`[console] ${m.text().slice(0, 300)}`);
  });
  await page.goto(`${CLIENT}/play.html?debug`);
  await page.waitForFunction(() => "laxe" in globalThis, null, { timeout: 90_000 });
  return { browser, page };
}
