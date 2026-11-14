import { chromium } from "playwright";
const browser = await chromium.launch({ channel: "chrome", args: ["--foo"] });
console.log("preload gave", browser.browserType().name(), browser.version());
await browser.close();
