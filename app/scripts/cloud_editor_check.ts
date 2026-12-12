// Exercise the compiled UI against the real local Worker with a fresh browser profile.
import { rmSync } from "node:fs";
import assert from "node:assert/strict";
import { CdpClient, launchChrome } from "./e2e_verify";

export async function verifyCloudEditor(host: string, code: string) {
  const chrome = await launchChrome();
  const cdp = await CdpClient.connect(chrome.wsUrl);
  try {
    const {targetId} = await cdp.send("Target.createTarget", {url:"about:blank"});
    const {sessionId} = await cdp.send("Target.attachToTarget", {targetId, flatten:true});
    const evaluate = async (expression: string) => (await cdp.send("Runtime.evaluate", {
      expression, returnByValue:true, awaitPromise:true,
    }, sessionId)).result?.value;
    async function waitFor(expression:string, label:string) {
      for (let i=0; i<100; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
      }
      throw new Error(label + ": " + await evaluate("document.body.innerText.slice(0,650)"));
    }
    const click = (label:string) => waitFor(`(() => {
      const b = [...document.querySelectorAll("button")].find(el => el.offsetWidth && el.textContent.trim()===${JSON.stringify(label)});
      if (!b || b.disabled) return false;
      b.click(); return true;
    })()`,label);
    await cdp.send("Page.navigate", {url:host}, sessionId);
    await waitFor("!!document.querySelector('input[name=code]:enabled')","Pairing form");
    await evaluate(`(() => {
      const field = document.querySelector("input[name=code]");
      field.value = ${JSON.stringify(code)};
      field.form.requestSubmit();
    })()`);
    for (const direct of [false,true]) {
      if (direct) {
        await cdp.send("Page.reload", {}, sessionId);
        await Bun.sleep(300);
      }
      await waitFor('document.body.innerText.includes("Sync Save")',"Cloud run");
      await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="Skip tour")?.click()');
      const count = 'performance.getEntriesByType("resource").filter(e=>e.name.endsWith("/backup")).length';
      assert.equal(await evaluate(count),0);
      if (!direct) {
        await click("Sync Save");
        await waitFor('document.body.innerText.includes("Cloud save loaded")',"Current cloud file");
      }
      await click(direct ? "Editor" : "Open in Editor");
      await click("Trainer & Badges");
      await waitFor('Array.from(document.querySelectorAll("label")).some(l=>l.textContent.includes("Money") && l.querySelector("input")?.value==="4200")',"Restored money");
      assert.equal(await evaluate(count),1);
      const preference = `localStorage.getItem(JSON.stringify(["lockelab-backup", (await (await fetch("/api/auth/session")).json()).accountId, "test-run"]))`;
      assert.equal(await evaluate(`(async () => ${preference})()`), direct ? "paused" : "1");
      if (!direct) {
        await click("Settings");
        await waitFor(`document.querySelector("summary") && [...document.querySelectorAll("summary")].some(s=>s.textContent.trim()==="Emulator backup")`, "Backup settings");
        await evaluate(`[...document.querySelectorAll("summary")].find(s=>s.textContent.trim()==="Emulator backup").click()`);
        await click("Pause on this device");
        await waitFor('document.body.innerText.includes("Enable backups")', "Device pause");
      }
    }
    console.log("Cloud save loaded through Sync Save and direct Editor after reload, once per page.");
  } finally {
    cdp.close();
    chrome.proc.kill();
    await chrome.proc.exited;
    rmSync(chrome.userDataDir,{recursive:true,force:true});
  }
}
