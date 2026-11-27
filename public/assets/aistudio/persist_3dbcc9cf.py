"""Keeps data.json / state.json (and the pasted note images) across Render free-tier restarts
by mirroring them to a GitHub Gist. Inactive unless GIST_TOKEN and GIST_ID are set."""
import base64
import json
import logging
import os
import re
import signal
import sys
import threading
import time

import requests

log = logging.getLogger("smc-persist")
IMG_RE = re.compile(r"^[a-f0-9]{16}\.(jpg|png|webp)$")


def _read(path):
    try:
        with open(path) as f:
            return f.read()
    except OSError:
        return None


class GistSync:
    def __init__(self, token, gist_id, paths, img_dir=None):
        self.url = f"https://api.github.com/gists/{gist_id}"
        self.h = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}
        self.paths, self.last = paths, {}
        self.img_dir, self.imgs = img_dir, set()   # imgs = image files that exist in the gist (as img_<name>.b64)

    def _text(self, f):
        text = f.get("content") or ""
        if f.get("truncated"):
            text = requests.get(f["raw_url"], headers=self.h, timeout=30).text
        return text

    def restore(self):
        r = requests.get(self.url, headers=self.h, timeout=20)
        r.raise_for_status()
        remote = r.json().get("files", {})
        for name, path in self.paths.items():
            f = remote.get(name)
            if not f:
                continue
            text = self._text(f)
            try:
                has_data = bool(json.loads(text))
            except ValueError:
                has_data = False
            if has_data:
                with open(path, "w") as fh:
                    fh.write(text)
                log.info("Restored %s from Gist", name)
        if self.img_dir:
            os.makedirs(self.img_dir, exist_ok=True)
            n = 0
            for gname, f in remote.items():
                m = re.match(r"^img_(.+)\.b64$", gname)
                if not (m and IMG_RE.match(m.group(1))):
                    continue
                target = os.path.join(self.img_dir, m.group(1))
                try:
                    if not os.path.exists(target):
                        with open(target, "wb") as fh:
                            fh.write(base64.b64decode(self._text(f)))
                        n += 1
                    self.imgs.add(gname)
                except Exception as e:   # one bad image must not stop the restore
                    log.warning("Could not restore %s: %s", gname, e)
            if n:
                log.info("Restored %d note image(s) from Gist", n)
        self.last = {name: _read(path) for name, path in self.paths.items()}

    def push_changes(self):
        files = {}
        for name, path in self.paths.items():
            text = _read(path)
            try:
                if not text or not json.loads(text):
                    continue
            except ValueError:
                continue                      # file caught mid-write, try again next round
            if text != self.last.get(name):
                files[name] = {"content": text}
        new_imgs, gone_imgs = set(), set()
        if self.img_dir and os.path.isdir(self.img_dir):
            local = {f for f in os.listdir(self.img_dir) if IMG_RE.match(f)}
            for f in local:
                gname = f"img_{f}.b64"
                if gname not in self.imgs:
                    with open(os.path.join(self.img_dir, f), "rb") as fh:
                        files[gname] = {"content": base64.b64encode(fh.read()).decode()}
                    new_imgs.add(gname)
            for gname in self.imgs:           # image deleted locally (no note uses it any more) -> delete in the gist
                if gname[4:-4] not in local:
                    files[gname] = None
                    gone_imgs.add(gname)
        if not files:
            return
        r = requests.patch(self.url, headers=self.h, json={"files": files}, timeout=60)
        r.raise_for_status()
        for name, f in files.items():
            if name in self.paths:
                self.last[name] = f["content"]
        self.imgs = (self.imgs | new_imgs) - gone_imgs
        log.info("Saved %s to Gist", ", ".join(files))


def start(data_file, state_file, img_dir=None, every=10):
    token, gist_id = os.getenv("GIST_TOKEN"), os.getenv("GIST_ID")
    if not token or not gist_id:
        log.warning("GIST_TOKEN / GIST_ID not set: edits will be lost on restart")
        return None
    sync = GistSync(token, gist_id, {"data.json": data_file, "state.json": state_file}, img_dir)
    for n in range(5):
        try:
            sync.restore()
            break
        except Exception as e:
            log.warning("Gist restore failed (%s), retrying", e)
            time.sleep(3 * (n + 1))
    else:
        log.error("Gist unreachable: persistence disabled for this run (nothing will be overwritten)")
        return None

    def loop():
        while True:
            time.sleep(every)
            try:
                sync.push_changes()
            except Exception as e:
                log.warning("Gist save failed: %s", e)

    def on_term(*_):                          # Render stops the service with SIGTERM: save one last time
        try:
            sync.push_changes()
        finally:
            sys.exit(0)

    signal.signal(signal.SIGTERM, on_term)
    threading.Thread(target=loop, daemon=True, name="gist-sync").start()
    log.info("Gist persistence on (saves changes every %ss)", every)
    return sync
