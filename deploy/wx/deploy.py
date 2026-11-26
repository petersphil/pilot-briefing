#!/usr/bin/env python3
"""Redeploy wx.empressaero.com (static export + PHP proxies) through the WHM API.

Needs WHM_API_TOKEN (reseller local28). No SSH: files go up with UAPI Fileman::save_file_content
(base64 tarball), and a temporary cron line runs deploy/wx/server-run.sh on the server to unpack it.

  bash scripts/build-web.sh && python3 deploy/wx/deploy.py
"""
import base64, io, json, os, sys, tarfile, time, uuid
import requests

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WHM = os.environ.get("WHM_URL", "https://whm.empressaero.com")  # cPanel proxy on 443 (2087 is blocked from the box)
USER = "empress"
HOME = "/home/empress"
H = {"Authorization": f"whm local28:{os.environ['WHM_API_TOKEN']}"}
CRON_MARK = "# wx-deploy (temporary)"


def uapi(mod, fn, **kw):
    data = {"api.version": "1", "cpanel.user": USER, "cpanel.module": mod, "cpanel.function": fn, **kw}
    r = requests.post(f"{WHM}/json-api/uapi_cpanel", data=data, headers=H, timeout=180)
    r.raise_for_status()
    u = r.json()["data"]["uapi"]
    if not u.get("status"):
        raise RuntimeError(f"{mod}::{fn}: {u.get('errors')}")
    return u.get("data")


def api2(mod, fn, **kw):
    data = {"api.version": "1", "cpanel_jsonapi_user": USER, "cpanel_jsonapi_apiversion": "2",
            "cpanel_jsonapi_module": mod, "cpanel_jsonapi_func": fn, **kw}
    r = requests.post(f"{WHM}/json-api/cpanel", data=data, headers=H, timeout=60)
    r.raise_for_status()
    return r.json()["cpanelresult"]


def save(path, content):
    d, f = path.rsplit("/", 1)
    uapi("Fileman", "save_file_content", dir=d, file=f, content=content)


def read(path):
    try:
        return uapi("Fileman", "get_file_content", dir=path.rsplit("/", 1)[0], file=path.rsplit("/", 1)[1]).get("content", "")
    except Exception:
        return ""


def bundle():
    out = os.path.join(ROOT, "out")
    php = os.path.join(ROOT, "deploy", "wx", "php")
    if not os.path.isfile(os.path.join(out, "index.html")):
        sys.exit("out/index.html missing: run bash scripts/build-web.sh first")
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for src in (out, php):
            for name in sorted(os.listdir(src)):
                tar.add(os.path.join(src, name), arcname=name)
    return base64.b64encode(buf.getvalue()).decode()


def cron_lines():
    return [l for l in (api2("Cron", "listcron").get("data") or []) if l.get("command")]


def remove_cron():
    for l in cron_lines():
        if "wx-deploy/run.sh" in l.get("command", ""):
            api2("Cron", "remove_line", linekey=str(l["linekey"]))


def main():
    dep_id = time.strftime("%Y%m%dT%H%M%S") + "-" + uuid.uuid4().hex[:6]
    b64 = bundle()
    print(f"bundle {len(b64)//1024} KiB (base64), id {dep_id}")
    api2("Fileman", "mkdir", path=HOME, name="wx-deploy")  # no-op if it exists
    with open(os.path.join(ROOT, "deploy", "wx", "server-run.sh")) as f:
        save(f"{HOME}/wx-deploy/run.sh", f.read())
    save(f"{HOME}/wx-deploy/bundle.b64", b64)
    save(f"{HOME}/wx-deploy/pending", dep_id)
    remove_cron()
    api2("Cron", "add_line", minute="*", hour="*", day="*", month="*", weekday="*",
         command=f"/bin/bash {HOME}/wx-deploy/run.sh >/dev/null 2>&1")
    try:
        for _ in range(30):  # up to ~3 min
            time.sleep(6)
            log = read(f"{HOME}/wx-deploy/last.log")
            if dep_id in log and ("OK" in log.split(dep_id, 2)[-1] or "FAIL" in log or "rror" in log):
                if f"deploy {dep_id} OK" in log:
                    print(log)
                    return
                print(log)
                time.sleep(4)
                print(read(f"{HOME}/wx-deploy/last.log"))
                sys.exit("deploy failed")
        sys.exit("timed out waiting for the server cron to run deploy")
    finally:
        remove_cron()


if __name__ == "__main__":
    main()
