"""What changed between the package about to deploy and the one running now: a file list with line diffs, GitHub style.

The zips are read in place on the target. AES zips (Build Packager) store CRC 0, so files up to TEXT_MAX are read and
compared by content; bigger ones (the image .tar) by size only and never downloaded. image.tar is always listed.
"""
import difflib
import posixpath

import pyzipper

from backend.core.enums import JobKind
from backend.jobs.store import all_jobs
from backend.utils.images import parse_pkg

TEXT_MAX = 256 * 1024   # bigger files are compared, not diffed
MAX_FILES = 400         # ponytail: caps the reply; a package with more changed files lists only the first
MAX_ROWS = 1500         # diff rows per file


def _entries(z):
    """{relative path: ZipInfo} without the package's top folder; the image tar is named "image.tar"."""
    files = [i for i in z.infolist() if not i.is_dir()]
    tops = {i.filename.split("/", 1)[0] for i in files}
    top = tops.pop() if len(tops) == 1 and all("/" in i.filename for i in files) else ""
    out = {}
    for i in files:
        rel = i.filename[len(top) + 1:] if top else i.filename
        if top and rel == top + ".tar":
            rel = "image.tar"
        out[rel] = i
    return out


def _text(z, info, pw):
    if info.file_size > TEXT_MAX:
        return None
    raw = z.read(info, pwd=pw)
    if b"\0" in raw[:8192]:
        return None
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return None


def diff_rows(a, b, context=3):
    """Unified diff as hunks of rows [kind, old line no, new line no, text]; kind is " ", "-" or "+"."""
    al, bl = a.splitlines(), b.splitlines()
    hunks, n = [], 0
    for group in difflib.SequenceMatcher(None, al, bl, autojunk=False).get_grouped_opcodes(context):
        rows = []
        for tag, i1, i2, j1, j2 in group:
            if tag == "equal":
                rows += [[" ", i1 + k + 1, j1 + k + 1, al[i1 + k]] for k in range(i2 - i1)]
                continue
            if tag in ("replace", "delete"):
                rows += [["-", i + 1, None, al[i]] for i in range(i1, i2)]
            if tag in ("replace", "insert"):
                rows += [["+", None, j + 1, bl[j]] for j in range(j1, j2)]
        g0, g1 = group[0], group[-1]
        hunks.append({"header": f"@@ -{g0[1] + 1},{g1[2] - g0[1]} +{g0[3] + 1},{g1[4] - g0[3]} @@", "rows": rows})
        n += len(rows)
        if n > MAX_ROWS:
            break
    return hunks, n > MAX_ROWS


def compare(za, zb, pw):
    """Files that differ between zip a (before) and zip b (after)."""
    ea, eb = _entries(za), _entries(zb)
    files = []
    for path in sorted(set(ea) | set(eb)):
        ia, ib = ea.get(path), eb.get(path)
        if ia and ib:
            if ia.file_size == ib.file_size and ia.CRC and ib.CRC and ia.CRC == ib.CRC:
                continue  # ZipCrypto / plain zips carry a real CRC
            if ia.file_size == ib.file_size and path != "image.tar":
                if ia.file_size > TEXT_MAX:
                    continue  # ponytail: same-size big files count as unchanged (AES has no CRC); hash them if that misleads
                if za.read(ia, pwd=pw) == zb.read(ib, pwd=pw):
                    continue
        f = {"path": path, "status": "added" if not ia else "removed" if not ib else "modified",
             "old_size": ia.file_size if ia else None, "new_size": ib.file_size if ib else None,
             "binary": False, "adds": 0, "dels": 0, "hunks": [], "truncated": False}
        ta = _text(za, ia, pw) if ia else ""
        tb = _text(zb, ib, pw) if ib else ""
        if path == "image.tar" or ta is None or tb is None:
            f["binary"] = True
        else:
            f["hunks"], f["truncated"] = diff_rows(ta, tb)
            rows = [r for h in f["hunks"] for r in h["rows"]]
            f["adds"], f["dels"] = sum(r[0] == "+" for r in rows), sum(r[0] == "-" for r in rows)
        files.append(f)
        if len(files) >= MAX_FILES:
            break
    return files


def find_base(sftp, t, path):
    """The package to compare with: the last successful deploy of this service on this target (if its zip is still
    there), else the newest older package of the service in the same folder. (path, why) or (None, None)."""
    svc, ts, _ = parse_pkg(posixpath.basename(path))
    for j in all_jobs():  # newest first
        if (j["kind"] == JobKind.DEPLOY and j["status"] == "success" and j["package"] == svc and j["target"] == t["id"]
                and j.get("package_path") and j["package_path"] != path):
            try:
                sftp.stat(j["package_path"])
                return j["package_path"], "last-deploy"
            except OSError:
                break
    d, me = posixpath.dirname(path), posixpath.basename(path)
    older = []
    for a in sftp.listdir_attr(d):
        p = parse_pkg(a.filename)
        if a.filename != me and p and p[0] == svc:
            older.append(((p[1] or "") if ts else "", a.st_mtime or 0, a.filename))
    mine = sftp.stat(path).st_mtime or 0
    older = [o for o in older if (o[0] < ts if ts and o[0] else o[1] < mine)]
    return (posixpath.join(d, max(older)[2]), "previous-package") if older else (None, None)


def package_changes(sh, t, path, pw):
    """Reply of POST /api/deploys/changes. Raises RuntimeError on a wrong password."""
    sftp = sh.sftp()
    base, why = find_base(sftp, t, path)
    out = {"package": posixpath.basename(path), "base": base and posixpath.basename(base), "base_path": base, "base_reason": why, "files": []}
    pwb = pw.encode()
    with sftp.open(path, "rb") as fb, pyzipper.AESZipFile(fb) as zb:
        if base is None:  # first deploy: still check the password, then list what the package holds
            eb = _entries(zb)
            small = next((i for i in eb.values() if i.file_size), None)
            if small:
                zb.read(small, pwd=pwb)
            out["listing"] = [{"path": p, "size": i.file_size} for p, i in sorted(eb.items())][:MAX_FILES]
            return out
        with sftp.open(base, "rb") as fa, pyzipper.AESZipFile(fa) as za:
            try:
                out["files"] = compare(za, zb, pwb)
            except RuntimeError as e:
                if "password" in str(e).lower() and za.infolist():
                    # tell apart: does the password open the new package?
                    small = next((i for i in _entries(zb).values() if i.file_size), None)
                    if small:
                        zb.read(small, pwd=pwb)  # raises if the new one is wrong too
                    out["base_error"] = "The earlier package uses a different zip password, so it can't be compared."
                    out["files"] = []
                    return out
                raise
    return out


if __name__ == "__main__":  # self-check
    hs, more = diff_rows("a\nb\nc\nd\n", "a\nB\nc\nd\ne\n", 1)
    rows = [r for h in hs for r in h["rows"]]
    assert ["-", 2, None, "b"] in rows and ["+", None, 2, "B"] in rows and ["+", None, 5, "e"] in rows and not more, rows
    assert diff_rows("same\n", "same\n") == ([], False)
    import io
    def mk(files):
        buf = io.BytesIO()
        with pyzipper.AESZipFile(buf, "w", encryption=pyzipper.WZ_AES) as z:
            z.setpassword(b"pw")
            for n, d in files.items():
                z.writestr("svc_20260101_000000/" + n if n != "TAR" else "svc_20260101_000000/svc_20260101_000000.tar", d)
        buf.seek(0)
        return pyzipper.AESZipFile(buf)
    a = mk({"app.py": "x = 1\n", "old.txt": "bye\n", "same.txt": "s\n", "TAR": b"\0" * 10})
    b = mk({"app.py": "x = 2\n", "new.txt": "hi\n", "same.txt": "s\n", "TAR": b"\0" * 12})
    fs = {f["path"]: f for f in compare(a, b, b"pw")}
    assert set(fs) == {"app.py", "old.txt", "new.txt", "image.tar"}, fs.keys()
    assert fs["app.py"]["adds"] == 1 and fs["app.py"]["dels"] == 1 and fs["new.txt"]["status"] == "added"
    assert fs["image.tar"]["binary"] and fs["image.tar"]["old_size"] == 10 and fs["image.tar"]["new_size"] == 12
    try:
        compare(a, b, b"nope")
        raise AssertionError("wrong password must raise")
    except RuntimeError:
        pass
    print("changes ok")
