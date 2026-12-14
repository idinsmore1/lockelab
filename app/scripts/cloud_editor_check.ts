// Exercise the compiled UI against the real local Worker with a fresh browser profile.
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import assert from "node:assert/strict";
import { connectChrome } from "./e2e_verify";

export async function verifyCloudEditor(host: string, code: string, bytes: Uint8Array, updated: Uint8Array) {
  const chrome = await connectChrome();
  const { cdp } = chrome;
  try {
    const {targetId} = await cdp.send("Target.createTarget", {url:"about:blank"});
    const {sessionId} = await cdp.send("Target.attachToTarget", {targetId, flatten:true});
    const browserErrors: string[] = [];
    cdp.on("Runtime.exceptionThrown", ({exceptionDetails}) => browserErrors.push(exceptionDetails.text));
    cdp.on("Runtime.consoleAPICalled", ({type, args}) => {
      if (type === "error") browserErrors.push(args[0]?.description ?? args[0]?.value ?? "console.error");
    });
    await cdp.send("Runtime.enable", {}, sessionId);
    const evaluate = async (expression: string) => {
      const response = await cdp.send("Runtime.evaluate", {
        expression, returnByValue:true, awaitPromise:true,
      }, sessionId);
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
      return response.result?.value;
    };
    async function waitFor(expression:string, label:string) {
      for (let i=0; i<100; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
      }
      throw new Error(label + ": " + await evaluate("document.querySelector(\"details\")?.textContent ?? document.body.innerText.slice(-1300)"));
    }
    const click = (label:string, selector = "button") => waitFor(`(() => {
      const b = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.offsetWidth && el.textContent.trim()===${JSON.stringify(label)});
      if (!b || b.matches(":disabled")) return false;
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
      await waitFor('document.body?.innerText.includes("Link Save")',"Cloud run");
      await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="Skip tour")?.click()');
      const count = 'performance.getEntriesByType("resource").filter(e=>e.name.endsWith("/backup")).length';
      assert.equal(await evaluate(count),0);
      if (!direct) {
        await click("Link Save");
        await waitFor('document.body.innerText.includes("Cloud save loaded")',"Current cloud file");
      }
      await click(direct ? "Editor" : "Open in Editor");
      await click("Trainer & Badges");
      await waitFor('Array.from(document.querySelectorAll("label")).some(l=>l.textContent.includes("Money") && l.querySelector("input")?.value==="4200")',"Restored money");
      assert.equal(await evaluate(count),1);
      const preference = `localStorage.getItem(JSON.stringify(["lockelab-backup", (await (await fetch("/api/auth/session")).json()).accountId, "test-run"]))`;
      assert.equal(await evaluate(`(async () => ${preference})()`), direct ? "paused" : "1");
      if (!direct) {
        await evaluate(`document.querySelector('header button[aria-label="Account"]').click()`);
        await click("Manage backups");
        await waitFor('document.querySelector("details[open] summary")?.textContent.includes("Emulator backup")', "Backup settings");
        await click("Pause on this device");
        await waitFor('document.body.innerText.includes("Enable backups")', "Device pause");
        await click("Done");
        await waitFor('!document.querySelector(\'[aria-labelledby="backup-settings-title"]\')', "Backup drawer closed");
      }
    }
    // Use a real, persistable Chromium file handle. Only the OS picker is stubbed.
    await click("Tracker");
    const pill = `document.querySelector('button[aria-label="Local save file monitoring"]')`;
    const controls = '[role="dialog"][aria-label="Save file monitoring controls"]';
    // Only a linked file has an Auto-sync switch. Actions close the pill's dialog.
    const toggle = `document.querySelector('${controls} [role="switch"][aria-label="Auto-sync"]')`;
    const openMonitor = async () => {
      await waitFor(`${pill}?.offsetWidth > 0`, "Save monitor pill");
      await evaluate(`${pill}.click()`);
      await waitFor(`!!document.querySelector('${controls}')`, "Save monitor controls");
    };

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
    // An unlinked run shows one Link Save button in place of the monitor pill.
    assert.equal(await evaluate(pill), null);
    await click("Link Save");
    await waitFor('document.body.innerText.includes("Cloud save loaded")', "Matching cloud file");
    await click("Choose Local Save");
    await waitFor('document.body.innerText.includes("Import a copy")', "Explicit fallback");
    assert.deepEqual(await evaluate("[window.picks, window.manualPicks]"), [1,0]);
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
    await evaluate(`(() => {
      const pick = window.showOpenFilePicker;
      window.showOpenFilePicker = () => new Promise(resolve => {
        window.finishPick = () => resolve(pick());
      });
    })()`);
    await click("Pick another");
    await waitFor(`typeof window.finishPick === "function" &&
      [...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Link Local File" && b.disabled)`,
      "Previous link cannot be accepted during selection");
    await evaluate("window.finishPick()");
    await click("Link Local File");
    const watching = `${pill}?.title.startsWith("local.sav") && ${pill}.previousElementSibling?.textContent.trim() === "Watching"`;
    await waitFor(watching, "Watching matching local file");
    await openMonitor();
    assert.equal(await evaluate(`${toggle}?.getAttribute("aria-checked")`), "true");
    // The fresh profile has one linked file. The UI updates before the async
    // handle transaction commits, and reloading can abort a pending write.
    const handleCount = `(async () => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open("lockelab-save-handles-v1");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const req = db.transaction("handles").objectStore("handles").count();
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
      } finally { db.close(); }
    })()`;
    await waitFor(`${handleCount}.then(n => n === 1)`, "Initial file handle persisted");
    await click("Unlink", controls + " button");
    await waitFor(`${handleCount}.then(n => n === 0)`, "Unlink persisted");
    await evaluate('document.documentElement.dataset.beforeReload = "true"');
    await cdp.send("Page.reload", {}, sessionId);
    // Wait for the restored status before opening its menu: a status change while
    // the menu is open re-renders the pill and closes it.
    await waitFor(`document.body && !document.documentElement.dataset.beforeReload && ${pill}?.previousElementSibling?.title.includes("reconnect")`, "Reconnect status after reload");
    await openMonitor();
    await waitFor(`document.querySelector('${controls}')?.innerText.includes("reconnect")`, "Unlinked after reload");
    assert.equal(await evaluate(toggle), null);
    assert.equal(await evaluate(writeFile), true);
    await evaluate(`(() => {
      const pick = window.showOpenFilePicker;
      window.picks = 0;
      window.showOpenFilePicker = () => { window.picks++; return pick(); };
    })()`);
    await click("Reconnect", controls + " button");
    await waitFor(watching, "Direct local link from the synced fingerprint");
    assert.equal(await evaluate("window.picks"), 1);
    assert.equal(await evaluate('performance.getEntriesByType("resource").filter(e=>e.name.endsWith("/backup")).length'), 0);
    await waitFor(`${handleCount}.then(n => n === 1)`, "Reconnected handle persisted");
    await evaluate('document.documentElement.dataset.beforeReload = "true"');
    await cdp.send("Page.reload", {}, sessionId);
    await waitFor("document.body && !document.documentElement.dataset.beforeReload", "Reload after reconnect");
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
    await waitFor(`document.body.innerText.includes('Watching "local.sav" locally')`, "Failed editor switch preserves previous link");
    // Real browser file writes -> monitor -> editor -> Worker -> independent session.
    const remote = '(async () => (await fetch("/api/runs/test-run")).json())()';
    assert.equal((await evaluate(remote)).revision, 1, "Linking must not edit the cloud run");
    await evaluate(`document.querySelector('header button[aria-label="Account"]').click()`);
    await click("Manage backups");
    await waitFor('document.querySelector("details[open] summary")?.textContent.includes("Emulator backup")', "Backup controls");
    await click("Enable backups");
    await waitFor('document.body.innerText.includes("Pause on this device")', "Backup opt-in");
    await click("Done");
    await waitFor('!document.querySelector(\'[aria-labelledby="backup-settings-title"]\')', "Backup drawer closed");
    const writeLinked = async (data: Uint8Array) => {
      assert.equal(await evaluate(`(async () => {
        const handle = await (await navigator.storage.getDirectory()).getFileHandle("local.sav");
        const stream = await handle.createWritable();
        await stream.write(Uint8Array.from(atob("${Buffer.from(data).toString("base64")}"), c=>c.charCodeAt(0)));
        await stream.close();
        return true;
      })()`), true);
    };
    // Exercise a real editor write before the next simulated in-game save.
    // Block automatic .bak downloads outside the disposable browser profile.
    await cdp.send("Browser.setDownloadBehavior", { behavior: "deny" });
    await evaluate(`(() => {
      const input = [...document.querySelectorAll("label")].find(l=>l.textContent.includes("Money")).querySelector("input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "4300");
      input.dispatchEvent(new Event("input", { bubbles:true }));
    })()`);
    await click("Export .sav");
    await waitFor(
      `[...document.querySelectorAll("button")].some(b => b.textContent.trim() === "Write to Linked File" && b.disabled)`,
      "Write to Linked File requires emulator-closed acknowledgement",
    );
    await evaluate(`(() => {
      const box = [...document.querySelectorAll("label")].find(l => l.textContent.includes("I have closed the game in my emulator"))?.querySelector('input[type="checkbox"]');
      if (!box) throw new Error("Missing emulator-closed checkbox");
      box.click();
    })()`);
    await click("Write to Linked File");
    // A File snapshot becomes unreadable if the editor replaces it between
    // getFile() and arrayBuffer(). Tracker publication follows the write.
    await waitFor(`(async () => (await ${remote}).revision === 2)()`, "Editor revision published");
    await waitFor(`(async () => {
      const file = await (await (await navigator.storage.getDirectory()).getFileHandle("local.sav")).getFile();
      const data = new Uint8Array(await file.arrayBuffer());
      if (data[0x25f3] !== 0 || data[0x25f4] !== 0x43 || data[0x25f5] !== 0) return false;
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
      const hash = Array.from(digest, n=>n.toString(16).padStart(2,"0")).join("");
      const backup = await fetch("/api/runs/test-run/backup", { method:"HEAD" });
      return backup.headers.get("X-Backup-Sha256") === hash;
    })()`, "Editor write-back and automatic backup");
    assert.equal((await evaluate(remote)).revision, 2);
    await writeLinked(updated);
    const updatedHash = createHash("sha256").update(updated).digest("hex");
    await waitFor('Array.from(document.querySelectorAll("label")).some(l=>l.textContent.includes("Money") && l.querySelector("input")?.value==="5000")', "Live editor refresh");
    await waitFor(`(async () => (await fetch("/api/runs/test-run/backup",{method:"HEAD"})).headers.get("X-Backup-Sha256")==="${updatedHash}")()`, "Backup updated");
    const latest = await evaluate(remote);
    assert.equal(latest.revision, 3);
    assert.equal(latest.run.lastSave.hash, updatedHash);
    assert.equal(Object.values<{ level: number }>(latest.run.encounters)[0].level, 19);

    await writeLinked(bytes);
    await waitFor('document.body.innerText.includes("Review Changes")', "Older save paused");
    assert.equal((await evaluate(remote)).revision, 3);
    await click("Cancel");
    await click("Tracker");
    await evaluate(`document.querySelector('header button[aria-label="Account"]').click()`);
    await click("Manage backups");
    await waitFor('document.querySelector("details[open] summary")?.textContent.includes("Emulator backup")', "Account menu opens active backup");
    await click("Done");
    await waitFor('!document.querySelector(\'[aria-labelledby="backup-settings-title"]\')', "Backup drawer closed");
    await evaluate(`document.querySelector('header button[aria-label="Account"]').click()`);
    await click("Manage account");
    await click("Export synced runs");
    await waitFor('document.body.innerText.includes("Export ready")', "Cloud JSON export");
    assert.equal(
      await evaluate(`[...document.querySelectorAll('[aria-labelledby="manage-account-title"] button')].some(b => b.textContent.trim() === "Done")`),
      false,
      "Account drawer has no Done button",
    );
    await evaluate(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
    await waitFor('!document.body.innerText.includes("Export synced runs") && !document.querySelector(\'[aria-labelledby="manage-account-title"]\')', "Account drawer closed");
    await click("Settings");
    await waitFor('document.body.innerText.includes("Appearance & Settings")', "Settings drawer opened");
    const settingsText = await evaluate('document.querySelector(\'[aria-labelledby="settings-drawer-title"]\')?.innerText ?? ""');
    assert.equal(
      /Cloud Sync|Sign out|Manage account|Manage backups|Emulator backup|Export synced runs|Delete cloud account/i.test(settingsText),
      false,
      "Settings must not contain account controls",
    );
    assert.equal(
      await evaluate('Boolean(document.querySelector(\'[aria-labelledby="settings-drawer-title"] [aria-label="Cloud Sync"], [aria-labelledby="settings-drawer-title"] [aria-label*="cloud sync"]\'))'),
      false,
      "Settings must not contain cloud sync controls",
    );
    await click("Done");
    await waitFor('!document.querySelector(\'[aria-labelledby="settings-drawer-title"]\')', "Settings drawer closed");
    await evaluate(`document.querySelector('header button[aria-label="Account"]').click()`);
    await click("Manage account");
    const enrollment = `document.querySelector('[aria-label="Disable cloud sync for Test"]')`;
    await waitFor(`Boolean(${enrollment})`, "Enrollment control");
    assert.equal(
      await evaluate(`[...document.querySelectorAll('[aria-labelledby="manage-account-title"] button')].some(b => b.textContent.trim() === "Done")`),
      false,
      "Account drawer has no Done button",
    );
    await evaluate(`${enrollment}.click()`);
    await waitFor('document.body.innerText.includes("Local only on this device.")', "Unenrolled");
    await click("Sign out");
    await waitFor('!!document.querySelector("input[name=code]")', "Signed out");
    await evaluate('document.documentElement.dataset.beforeReload = "true"');
    await cdp.send("Page.reload", {}, sessionId);
    await waitFor('document.body && !document.documentElement.dataset.beforeReload && document.body.innerText.includes("Sparky")', "Local copy survives sign-out");
    const local = await evaluate('JSON.parse(localStorage.getItem("lockelab:runs:v1")).runs');
    assert.equal(local.length, 1);
    assert.equal(local[0].lastSave.hash, updatedHash);
    assert.deepEqual(browserErrors, []);
    console.log("Live save, backup, rollback pause, unenrollment and local retention passed.");
    console.log("Verified identical-file linking, stale-file rejection and local editor reload.");
    console.log("Cloud save loaded through Link Save and direct Editor after reload, once per page.");
  } finally {
    cdp.close();
    chrome.proc.kill();
    await chrome.proc.exited;
    rmSync(chrome.userDataDir,{recursive:true,force:true});
  }
}
