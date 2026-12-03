import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import stat
import time
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urlsplit

DATA = Path(os.getenv("DATA_DIR", "data"))
DATA.mkdir(exist_ok=True, parents=True)
DB = DATA / "portal.db"
WEB = Path(__file__).parent / "web"

DEFAULT_WALL = "#34495e"
COAST_WALL = "https://images.unsplash.com/photo-1475924156734-496f6cac6ec1?w=1920&q=80"
DEFAULT_LIBRARY = [{"name": "海岸", "url": COAST_WALL}]
CACHE_INSTANCE = secrets.token_hex(12)


def image_url(value):
    if not isinstance(value, str) or len(value) > 8192 or any(ord(c) <= 32 or c == chr(127) or c in '<>"\\' for c in value):
        return False
    try:
        url = urlsplit(value)
        return value.lower().startswith(("https://", "http://")) and bool(url.hostname) and url.username is None
    except ValueError:
        return False


def migrate_images(db):
    raw, = db.execute("SELECT config FROM portal").fetchone()
    cfg = json.loads(raw)
    if "wallpapers" in cfg:
        return
    cfg["wallpapers"] = DEFAULT_LIBRARY
    legacy = False
    if not image_url(cfg.get("wallpaper")):
        legacy = bool(cfg.get("wallpaper"))
        cfg["wallpaper"] = DEFAULT_WALL
    for item in cfg["items"]:
        if item.get("icon") and not image_url(item["icon"]):
            legacy = True
            item.pop("icon")
    if legacy:
        db.execute("CREATE TABLE IF NOT EXISTS legacy_image_config (config TEXT)")
        db.execute("INSERT INTO legacy_image_config VALUES (?)", (raw,))
    db.execute("UPDATE portal SET config=?,version=version+1", (json.dumps(cfg),))


def digest(value):
    salt = secrets.token_hex(16)
    return salt + ":" + derive(value, salt)


def derive(value, salt):
    return hashlib.pbkdf2_hmac("sha256", value.encode(), salt.encode(), 200000).hex()


def matches(value, stored):
    if not stored:
        return False
    salt, expected = stored.split(":")
    return hmac.compare_digest(derive(value, salt), expected)


def prepare_database_permissions():
    """Prepare Docker bind mounts before dropping startup privileges."""
    if not hasattr(os, "geteuid") or os.geteuid() != 0:
        return

    uid = gid = 65534  # Alpine nobody
    try:
        directory = os.open(DATA, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fchown(directory, uid, gid)
            os.fchmod(directory, stat.S_IMODE(os.fstat(directory).st_mode) | 0o700)
            for suffix in ("", "-journal", "-wal", "-shm"):
                try:
                    fd = os.open(DB.name + suffix, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
                except FileNotFoundError:
                    continue
                try:
                    mode = os.fstat(fd).st_mode
                    if not stat.S_ISREG(mode):
                        raise OSError(f"{DB.name}{suffix} 不是普通文件")
                    os.fchown(fd, uid, gid)
                    os.fchmod(fd, stat.S_IMODE(mode) | 0o600)
                finally:
                    os.close(fd)
        finally:
            os.close(directory)
        os.setgroups([])
        os.setgid(gid)
        os.setuid(uid)
    except OSError as error:
        raise SystemExit(f"无法准备数据库目录 {DATA} 的权限：{error}") from error


def init():
    with sqlite3.connect(DB) as db:
        db.execute("CREATE TABLE IF NOT EXISTS portal (id INTEGER PRIMARY KEY, password TEXT, pin TEXT, locked INTEGER, config TEXT, version INTEGER, epoch INTEGER)")
        if "pin_length" not in {row[1] for row in db.execute("PRAGMA table_info(portal)")} :
            db.execute("ALTER TABLE portal ADD COLUMN pin_length INTEGER")
        db.execute("CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER)")
        db.execute("CREATE TABLE IF NOT EXISTS attempts (ip TEXT PRIMARY KEY, count INTEGER, since INTEGER)")
        if not db.execute("SELECT id FROM portal").fetchone():
            password = os.getenv("ADMIN_PASSWORD", "")
            if len(password) < 8:
                raise SystemExit("请设置至少 8 位的 ADMIN_PASSWORD")
            items = [dict(id=t, type=t, page=0) for t in ("clock", "calendar", "search")]
            cfg = dict(pages=["主屏幕"], items=items, dock=[], wallpaper=DEFAULT_WALL, wallpapers=DEFAULT_LIBRARY, hour12=False)
            db.execute("INSERT INTO portal (id,password,pin,locked,config,version,epoch) VALUES (1,?,'',0,?,1,0)", (digest(password), json.dumps(cfg)))
        migrate_images(db)
        if db.execute("PRAGMA user_version").fetchone()[0] == 0:
            db.execute("UPDATE portal SET config=json_set(config,'$.wallpaper',?),version=version+1 WHERE json_extract(config,'$.wallpaper')=?", (DEFAULT_WALL, COAST_WALL))
            db.execute("PRAGMA user_version=1")


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body, mime="application/json", cookie=None, etag=None):
        if mime == "application/json":
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Cache-Control", "private, no-cache" if etag else "no-store")
        if etag:
            self.send_header("ETag", etag)
        self.send_header("X-Content-Type-Options", "nosniff")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def token(self):
        jar = SimpleCookie()
        jar.load(self.headers.get("Cookie", ""))
        return jar["admin"].value if "admin" in jar else ""

    def authorized(self, db):
        return bool(db.execute("SELECT 1 FROM sessions WHERE token=? AND expires>?", (self.token(), time.time())).fetchone())

    def do_GET(self):
        if self.path in ("/state", "/desktop"):
            with sqlite3.connect(DB) as db:
                db.execute("BEGIN")
                pin, locked, version, epoch, pin_length = db.execute("SELECT pin,locked,version,epoch,pin_length FROM portal").fetchone()
                if self.path == "/desktop":
                    if locked:
                        return self.reply(423, {})
                    tag = f'"{CACHE_INSTANCE}-{version}"'
                    if self.unchanged(tag):
                        return
                    raw, = db.execute("SELECT config FROM portal").fetchone()
                    body = ('{"config":' + raw + ',"version":' + str(version) + '}').encode()
                    return self.reply(200, body, "application/json; charset=utf-8", etag=tag)
                return self.reply(200, dict(locked=bool(locked), pinLength=pin_length if locked else None, enabled=bool(pin), admin=self.authorized(db), version=version, epoch=epoch))
        if self.path.split("?", 1)[0] in ("/lock-wallpaper", "/wallpaper-setting"):
            with sqlite3.connect(DB) as db:
                wallpaper, = db.execute("SELECT json_extract(config,'$.wallpaper') FROM portal").fetchone()
            if self.path == "/wallpaper-setting":
                return self.reply(200, dict(wallpaper=wallpaper))
            if re.fullmatch(r"#[0-9a-fA-F]{6}", wallpaper):
                svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="{wallpaper}"/></svg>'
                return self.reply(200, svg.encode(), "image/svg+xml")
            self.send_response(302)
            self.send_header("Location", quote(wallpaper, safe=":/?#[]@!$&'()*+,;=%"))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        files = {"/wallpaper-cache.js": ("wallpaper-cache.js", "application/javascript"), "/icon-catalog.json": ("icon-catalog.json", "application/json; charset=utf-8"), "/": ("index.html", "text/html; charset=utf-8"), "/app.js": ("app.js", "application/javascript"), "/style.css": ("style.css", "text/css")}
        if self.path in files:
            name, mime = files[self.path]
            file = WEB / name
            tag = f'"{file.stat().st_mtime_ns:x}-{file.stat().st_size:x}"'
            if not self.unchanged(tag):
                self.reply(200, file.read_bytes(), mime, etag=tag)
            return
        self.reply(404, {})

    def unchanged(self, tag):
        if self.headers.get("If-None-Match") != tag:
            return False
        self.send_response(304)
        self.send_header("ETag", tag)
        self.send_header("Cache-Control", "private, no-cache")
        self.end_headers()
        return True

    def do_POST(self):
        if self.headers.get("Content-Type") != "application/json" or (self.headers.get("Origin") and urlsplit(self.headers["Origin"]).netloc != self.headers.get("Host")):
            return self.reply(403, {})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 12000000:
                return self.reply(413, {})
            body = json.loads(self.rfile.read(length))
            with sqlite3.connect(DB, timeout=15) as db:
                db.execute("BEGIN IMMEDIATE")
                pw, pin, locked, version, epoch = db.execute("SELECT password,pin,locked,version,epoch FROM portal").fetchone()
                action = self.path
                cookie = None
                if action in ("/unlock", "/login"):
                    if action == "/login" and locked:
                        return self.reply(423, {})
                    ip = self.client_address[0]
                    row = db.execute("SELECT count,since FROM attempts WHERE ip=?", (ip,)).fetchone()
                    now = time.time()
                    count, since = row if row and now-row[1]<60 else (0, now)
                    if count >= 8:
                        return self.reply(429, {"error":"请稍后再试"})
                    if not matches(body["secret"], pin if action == "/unlock" else pw):
                        db.execute("INSERT OR REPLACE INTO attempts VALUES (?,?,?)", (ip,count+1,since))
                        return self.reply(403, {"error":"密码或 PIN 错误"})
                    db.execute("DELETE FROM attempts WHERE ip=?", (ip,))
                    if action == "/unlock":
                        db.execute("UPDATE portal SET locked=0,pin_length=?", (len(body["secret"]),))
                    else:
                        token = secrets.token_urlsafe(32)
                        db.execute("DELETE FROM sessions WHERE expires<=?", (now,))
                        db.execute("INSERT INTO sessions VALUES (?,?)", (token,now+3600))
                        cookie = "admin="+token+"; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600"
                elif action == "/lock" and pin:
                    db.execute("UPDATE portal SET locked=1,epoch=epoch+1")
                    db.execute("DELETE FROM sessions")
                elif locked or not self.authorized(db):
                    return self.reply(403, {})
                elif action == "/logout":
                    db.execute("DELETE FROM sessions WHERE token=?", (self.token(),))
                elif action == "/save":
                    if version != body["version"]:
                        return self.reply(409, {"error":"配置已更新，请刷新页面后重试"})
                    if "pin" in body:
                        value = body["pin"]
                        if not isinstance(value, str) or (value and not re.fullmatch(r"[0-9]{4,12}", value)):
                            return self.reply(400, {"error":"共享 PIN 必须为 4 至 12 位数字"})
                    if body.get("password") and (not isinstance(body["password"], str) or len(body["password"]) < 8):
                        return self.reply(400, {"error":"管理员密码至少需要 8 位"})
                    cfg = body["config"]
                    assert cfg["pages"] and all(isinstance(p,str) and p.strip() for p in cfg["pages"])
                    assert image_url(cfg["wallpaper"]) or re.fullmatch(r"#[0-9a-fA-F]{6}", cfg["wallpaper"])
                    library = cfg["wallpapers"]
                    assert isinstance(library, list) and all(w["name"].strip() and image_url(w["url"]) for w in library)
                    assert len({w["url"] for w in library}) == len(library)
                    cfg.pop("launcherShortcut", None)
                    if "dockMaxZoom" in cfg:
                        zoom = cfg["dockMaxZoom"]
                        assert type(zoom) in (int, float) and 1 <= zoom <= 3
                    system_icons = cfg.get("systemIcons", {})
                    assert isinstance(system_icons, dict) and set(system_icons) <= {"launcher", "settings", "lock"}
                    assert all(image_url(url) for url in system_icons.values())
                    ids = set()
                    for i in cfg["items"]:
                        assert i["id"] not in ids and 0 <= i["page"] < len(cfg["pages"])
                        ids.add(i["id"])
                        assert not i.get("icon") or image_url(i["icon"])
                        assert i["type"] in ("service","calendar","clock","search","folder")
                        if i["type"] == "service":
                            if "iconColor" in i:
                                assert re.fullmatch(r"#[0-9a-fA-F]{6}", i["iconColor"])
                            assert urlsplit(i["url"]).scheme in ("http","https") and urlsplit(i["url"]).hostname and i["name"].strip()
                    folders = {i["id"]: i["page"] for i in cfg["items"] if i["type"] == "folder"}
                    for item in cfg["items"]:
                        if item["type"] == "folder":
                            assert item["name"].strip()
                        if item.get("parent"):
                            assert item["type"] == "service" and folders.get(item["parent"]) == item["page"]
                    assert set(cfg["dock"]) <= {i["id"] for i in cfg["items"] if i["type"]=="service"}
                    db.execute("UPDATE portal SET config=?,version=version+1", (json.dumps(cfg),))
                    if "pin" in body:
                        value = body["pin"]
                        db.execute("UPDATE portal SET pin=?,pin_length=?", (digest(value) if value else "", len(value) or None))
                    if body.get("password"):
                        db.execute("UPDATE portal SET password=?", (digest(body["password"]),))
                        db.execute("DELETE FROM sessions")
                else:
                    return self.reply(400, {})
            self.reply(200, {}, cookie=cookie)
        except (ValueError, AttributeError, AssertionError, TypeError, KeyError):
            self.reply(400, {"error":"请检查输入内容"})


if __name__ == "__main__":
    if os.getenv("DATA_DIR") == "/data":
        prepare_database_permissions()
    init()
    ThreadingHTTPServer(("0.0.0.0", int(os.getenv("PORT","8080"))), Handler).serve_forever()
