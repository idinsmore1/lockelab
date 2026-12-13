// Exercise the compiled UI against the real local Worker with a fresh browser profile.
import { rmSync } from "node:fs";
import assert from "node:assert/strict";
import { CdpClient, launchChrome } from "./e2e_verify";

export async function verifyCloudEditor(host: string, code: string, bytes: Uint8Array) {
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
      throw new Error(label + ": " + await evaluate("document.querySelector(\"details\")?.textContent ?? document.body.innerText.slice(-1300)"));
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
    // Use a real, persistable Chromium file handle. Only the OS picker is stubbed.
    await click("Tracker");
    const toggle = `document.querySelector('[aria-label="Local save file monitoring"] [role="switch"]')`;
    await evaluate(`(() => {
      window.picks = 0;
      window.manualPicks = 0;
      document.addEventListener("click", e => {
        if (e.target.matches('input[type="file"]')) { window.manualPicks++; e.preventDefault(); }
      }, true);
      window.showOpenFilePicker = async () => {
        window.picks++;
        return [{getFile: async () => { throw new DOMException("Denied", "NotAllowedError"); }}];
      };
    })()`);
    await click("Link Save File");
    await waitFor('document.body.innerText.includes("blocked file access")', "Denied link explained");
    assert.equal(await evaluate(`${toggle}.getAttribute("aria-checked")`), "false");
    assert.deepEqual(await evaluate("[window.picks, window.manualPicks]"), [1,0]);
    await click("Import Manually");
    await click("Choose Local Save");
    assert.deepEqual(await evaluate("[window.picks, window.manualPicks]"), [1,1]);
    await click("Cancel");
    await click("Sync Save");
    await waitFor('document.body.innerText.includes("Cloud save loaded")', "Matching cloud file");
    await click("Choose Local Save");
    await waitFor('document.body.innerText.includes("Import a copy")', "Explicit fallback");
    assert.deepEqual(await evaluate("[window.picks, window.manualPicks]"), [2,1]);
    const writeFile = `(async () => {
      const dir = await navigator.storage.getDirectory();
      const file = await dir.getFileHandle("local.sav", {create:true});
      const writer = await file.createWritable();
      await writer.write(Uint8Array.from(atob("${Buffer.from(bytes).toString("base64")}"), c=>c.charCodeAt(0)));
      await writer.close();
      window.showOpenFilePicker = async () => [file];
      return true;
    })()`;
    assert.equal(await evaluate(writeFile), true);
    await click("Choose Local Save");
    await waitFor('document.body.textContent.includes("Link Local File")', "Link identical save");
    await evaluate(`(async () => {
      const [file] = await showOpenFilePicker();
      const writer = await file.createWritable({keepExistingData:true});
      await writer.write(new Uint8Array([123,45,67]));
      await writer.close();
    })()`);
    await click("Link Local File");
    await waitFor('document.body.innerText.includes("The linked file changed")', "Changed file rejected");
    assert.equal(await evaluate(writeFile), true);
    await click("Pick another");
    await click("Link Local File");
    const watching = `document.body.innerText.includes('Watching "local.sav" locally')`;
    await waitFor(watching, "Watching matching local file");
    await click("Unlink");
    await cdp.send("Page.reload", {}, sessionId);
    await Bun.sleep(400);
    await waitFor(`${toggle}?.getAttribute("aria-checked") === "false"`, "Unlinked after reload");
    assert.equal(await evaluate(writeFile), true);
    await evaluate(`(() => {
      const pick = window.showOpenFilePicker;
      window.picks = 0;
      window.showOpenFilePicker = () => { window.picks++; return pick(); };
      ${toggle}.click();
    })()`);
    await waitFor(watching, "Direct local link from the synced fingerprint");
    assert.equal(await evaluate("window.picks"), 1);
    assert.equal(await evaluate('performance.getEntriesByType("resource").filter(e=>e.name.endsWith("/backup")).length'), 0);
    await cdp.send("Page.reload", {}, sessionId);
    await Bun.sleep(400);
    await waitFor(watching, "Persistent link after reload");
    await click("Editor");
    await click("Trainer & Badges");
    await waitFor('Array.from(document.querySelectorAll("label")).some(l=>l.textContent.includes("Money") && l.querySelector("input")?.value==="4200")',"Linked money");
    await evaluate(`(() => {
      window.manualPicks = 0;
      document.addEventListener("click", e => {
        if (e.target.matches('input[type="file"]')) { window.manualPicks++; e.preventDefault(); }
      }, true);
      window.showOpenFilePicker = async () => { throw new DOMException("Blocked", "SecurityError"); };
    })()`);
    await click("Switch File");
    await waitFor('document.body.innerText.includes("Import a copy")', "Editor fallback");
    assert.equal(await evaluate("window.manualPicks"), 0);
    await waitFor(watching, "Failed editor switch preserves previous link");
    console.log("Verified identical-file linking, stale-file rejection and local editor reload.");
    console.log("Cloud save loaded through Sync Save and direct Editor after reload, once per page.");
  } finally {
    cdp.close();
    chrome.proc.kill();
    await chrome.proc.exited;
    rmSync(chrome.userDataDir,{recursive:true,force:true});
  }
}
