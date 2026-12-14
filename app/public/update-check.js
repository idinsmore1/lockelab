// Standalone so an older cached app can still reach this page via /games/.
const statusText = document.getElementById("status");
const detail = document.getElementById("detail");
const apply = document.getElementById("apply");
const retry = document.getElementById("retry");
retry.onclick = () => location.reload();

function failed() {
  statusText.textContent = "Couldn’t update LockeLab";
  detail.textContent = "Check your connection and sign in again if prompted. Your saved data is unchanged.";
  apply.hidden = true;
  retry.hidden = false;
}

async function check() {
  const sw = navigator.serviceWorker;
  const registration = sw && await sw.getRegistration("/");
  if (!registration) {
    statusText.textContent = "No offline version installed";
    detail.textContent = "Open LockeLab to load the current version from the web.";
    return;
  }
  // A previous check may have finished while Safari was in the background.
  if (!registration.installing) await registration.update();
  const installing = registration.installing;
  if (installing) {
    await new Promise((resolve, reject) => {
      function changed() {
        if (installing.state === "redundant") reject();
        else if (installing.state !== "installing") resolve();
      }
      installing.addEventListener("statechange", changed);
      changed();
    });
  }
  retry.hidden = true;
  const waiting = registration.waiting;
  if (!waiting) {
    statusText.textContent = "LockeLab is up to date";
    detail.textContent = "Open LockeLab to return to your runs.";
    return;
  }
  statusText.textContent = "Update ready";
  detail.textContent = "Save any unfinished edits in other LockeLab tabs before updating. Your saved runs and settings will stay on this device.";
  apply.hidden = false;
  apply.onclick = () => {
    apply.hidden = true;
    statusText.textContent = "Updating LockeLab…";
    const timeout = setTimeout(failed, 15000);
    function activated() {
      if (waiting.state === "activated") {
        clearTimeout(timeout);
        location.replace("/");
      } else if (waiting.state === "redundant") {
        clearTimeout(timeout);
        failed();
      }
    }
    waiting.addEventListener("statechange", activated);
    if (waiting.state === "installed") waiting.postMessage({ type: "SKIP_WAITING" });
    activated();
  };
}

const timeout = setTimeout(failed, 30000);
check().catch(failed).finally(() => clearTimeout(timeout));
