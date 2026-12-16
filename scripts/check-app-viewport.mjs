/** Focused browser regression. Pass a local fixture URL for each representative page.
 * AGENT_BROWSER=/path/to/agent-browser node scripts/check-app-viewport.mjs URL...
 * Uses an isolated browser session; never accepts a Production URL.
 */
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
const urls = process.argv.slice(2);
assert(urls.length > 0, "Pass local Home, Settings, Plan and onboarding fixture URLs");
for (const url of urls) assert(["127.0.0.1", "localhost"].includes(new URL(url).hostname));
const browser = (...args) =>
  execFileSync(
    process.env.AGENT_BROWSER || "agent-browser",
    ["--session", "scenik-viewport-regression", ...args],
    { encoding: "utf8" },
  ).trim();
for (const url of urls) {
  browser("open", url);
  browser("wait", "#scenik-app-viewport");
  for (const [width, height] of [
    [320, 568],
    [393, 852],
    [430, 932],
  ]) {
    browser("set", "viewport", String(width), String(height));
    const result = JSON.parse(
      browser(
        "eval",
        `(() => {
      document.documentElement.scrollLeft = 32;
      document.body.scrollLeft = 32;
      window.scrollTo(32, 0);
      const root = document.documentElement, app = document.getElementById('scenik-app-viewport');
      const shell = document.querySelector('.onboarding-question,.onboarding-reveal');
      if (shell) { shell.style.paddingTop='59px'; shell.style.paddingBottom='34px'; }
      const footer = shell?.querySelector('footer');
      return { scrollWidth:root.scrollWidth,clientWidth:root.clientWidth,
        bodyWidth:document.body.scrollWidth, appWidth:app.getBoundingClientRect().width,
        x:scrollX,rootX:root.scrollLeft,bodyX:document.body.scrollLeft,
        footerBottom:footer?.getBoundingClientRect().bottom, y:scrollY,
        error:document.body.dataset.error || null };
    })()`,
      ),
    );
    assert.equal(result.error, null);
    assert(
      result.scrollWidth <= result.clientWidth && result.bodyWidth <= width,
      JSON.stringify(result),
    );
    assert(Math.abs(result.appWidth - width) < 1, JSON.stringify(result));
    assert.equal(result.x, 0);
    assert.equal(result.rootX, 0);
    assert.equal(result.bodyX, 0);
    if (result.footerBottom !== undefined) {
      assert(result.footerBottom <= height - 34 + 1);
      assert.equal(result.y, 0);
    }
    console.log(JSON.stringify({ url, width, height, ...result }));
  }
}
