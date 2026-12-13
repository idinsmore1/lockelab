"""Run privately in Terminal after bw login --quiet. Never export vault contents."""
import base64
import getpass
import json
import os
import subprocess
import sys
import warnings


def groups():
    for stage, prefix in (("Development", "CLOUDFLARE_PREVIEW"), ("Production", "CLOUDFLARE")):
        yield "Cloudflare " + stage, (
            "GitHub Actions deployment and D1 migrations. https://dash.cloudflare.com/profile/api-tokens"
        ), [(prefix + suffix, prefix + suffix) for suffix in ("_ACCOUNT_ID", "_API_TOKEN")]
    for provider, url in [
        ("Google", "https://console.cloud.google.com/auth/clients"),
        ("GitHub", "https://github.com/settings/developers"),
        ("Discord", "https://discord.com/developers/applications"),
        ("Session", "https://dash.cloudflare.com/"),
    ]:
        session = provider == "Session"
        keys = ["SESSION_SECRET"] if session else [
            provider.upper() + "_CLIENT_" + part for part in ("ID", "SECRET")
        ]
        purpose = "Worker session hashing. Rotation signs everyone out." if session else (
            "LockeLab sign-in. Callback path /api/auth/" + provider.lower() + "/callback"
        )
        yield provider + (" Secrets" if session else " OAuth"), purpose + " " + url, [
            (label + " " + key, "LOCKELAB_" + stage + "_" + key)
            for label, stage in (("Development", "DEV"), ("Production", "PROD"))
            for key in keys
        ]


def bw(args, env, payload=None):
    data = None if payload is None else base64.b64encode(json.dumps(payload).encode())
    result = subprocess.run(["bw", *args], input=data, env=env, capture_output=True, check=True)
    return result.stdout.strip()


def collect(existing):
    pending = []
    for title, notes, specs in groups():
        name = "LockeLab – " + title
        if name in existing:
            print("Already exists, skipping", name)
            continue
        print(name)
        fields = []
        for label, source in specs:
            value = os.environ.get(source)
            if not value or input(f"Use {source} from environment for {label}? [y/N] ").lower() != "y":
                value = getpass.getpass(f"  {label} (Return to skip) ").strip()
            if value:
                fields.append({"type": 1, "name": label, "value": value})
        if fields:
            pending.append(dict(type=2, secureNote={"type": 0}, name=name, notes=notes, fields=fields))
    return pending


def save(env):
    bw(["sync"], env)
    folders = [f["id"] for f in json.loads(bw(["list", "folders"], env)) if f["name"] == "LockeLab"]
    if len(folders) > 1:
        sys.exit("Multiple LockeLab folders found. Resolve duplicates first.")
    existing = {i["name"] for i in json.loads(bw(["list", "items", "--search", "LockeLab"], env))}
    pending = collect(existing)
    if not pending:
        print("Nothing to import.")
        return
    for item in pending:
        print(item["name"], "—", ", ".join(f["name"] for f in item["fields"]))
    if input("Type SAVE to create these personal vault notes in LockeLab ").strip() != "SAVE":
        return
    folder = folders[0] if folders else json.loads(bw(["create", "folder"], env, {"name": "LockeLab"}))["id"]
    for item in pending:
        item["folderId"] = folder
        saved = json.loads(bw(["create", "item"], env, item))
        if saved.get("folderId") != folder or not saved.get("id") or [
            (f["name"], f["type"], f["value"]) for f in saved["fields"]
        ] != [(f["name"], f["type"], f["value"]) for f in item["fields"]]:
            sys.exit("Unexpected response. Check the last note in Bitwarden.")
        print("Saved", item["name"])


def main():
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        sys.exit("Use an interactive Terminal.")
    warnings.simplefilter("error", getpass.GetPassWarning)
    env = {k: v for k, v in os.environ.items() if k in (
        "HOME", "PATH", "LANG", "USER", "TMPDIR", "BITWARDENCLI_APPDATA_DIR"
    )}
    status = json.loads(bw(["status"], env))
    if status["status"] == "unauthenticated":
        sys.exit("Run bw login --quiet first.")
    print("Personal vault", status["userEmail"], status.get("serverUrl") or "Bitwarden US")
    if input("Use this vault and lock the CLI afterward? [y/N] ").lower() != "y":
        return
    try:
        password = getpass.getpass("Bitwarden master password (hidden) ")
        key = bw(["unlock", "--passwordenv", "LL_UNLOCK", "--raw"], dict(env, LL_UNLOCK=password))
        del password
        if not key:
            sys.exit("Unlock failed.")
        env["BW_SESSION"] = key.decode()
        save(env)
    finally:
        try:
            bw(["lock"], env)
        except subprocess.CalledProcessError:
            print("Could not confirm CLI lock. Run bw lock.")


if __name__ == "__main__":
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        sys.exit("Stopped. Previously saved notes remain.")
    except Exception:
        sys.exit("Import stopped. Check Bitwarden login, connection and saved notes before retrying.")
