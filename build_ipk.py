#!/usr/bin/env python3
# OpenWrt ipk = gzip 压缩的 tar 归档（OPKG），成员为
#   ./debian-binary  ./data.tar.gz  ./control.tar.gz
#
# 用法:
#   python build_ipk.py
#   python build_ipk.py --version 1.5.4-1
#
# 本包是纯 CPU 架构无关的 LuCI 包（Architecture: all）：
# 包里只有脚本与前端资源，不再携带 tc 之类的 ELF 二进制——tc 由上游
# 软件源的 tc-bpf 包提供（见 control 里的 Depends），所以同一份 ipk
# 可以装到所有架构上，无需按架构分别构建。
import os, sys, time, tarfile, gzip, shutil, argparse

ap = argparse.ArgumentParser()
ap.add_argument("--arch", default="all", help="Architecture 字段（默认 all，仅调试时需要改）")
ap.add_argument("--root", default="ipk-nolag", help="包根目录（默认 ipk-nolag）")
ap.add_argument("--version", default=None, help="覆盖 control 里的 Version")
ap.add_argument("--out", default=None, help="输出文件名（默认按版本+架构生成）")
args = ap.parse_args()

ROOT = args.root
ARCH = args.arch
DATA = os.path.join(ROOT, "data")
TMP = "_build_" + ARCH
NOW = int(time.time())

if not os.path.isdir(DATA):
    sys.exit("找不到 data 目录: %s" % DATA)


# ---------- 准备临时包树 ----------
shutil.rmtree(TMP, ignore_errors=True)
os.makedirs(TMP)
PKG = os.path.join(TMP, "data")
shutil.copytree(DATA, PKG)


def norm_crlf(path):
    with open(path, "rb") as f:
        d = f.read()
    if b"\r\n" in d:
        with open(path, "wb") as f:
            f.write(d.replace(b"\r\n", b"\n"))
        return True
    return False


def walk_data():
    out = []
    for root, dirs, files in os.walk(PKG):
        dirs.sort()
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, PKG).replace("\\", "/")
            out.append((full, rel))
    return out


def add_file(tf, src, arcname, mode):
    ti = tarfile.TarInfo(arcname)
    ti.size = os.path.getsize(src)
    ti.mode = mode
    ti.uid = ti.gid = 0
    ti.uname = ti.gname = "root"
    ti.mtime = NOW
    with open(src, "rb") as f:
        tf.addfile(ti, f)


def add_dir(tf, arcname):
    ti = tarfile.TarInfo(arcname)
    ti.type = tarfile.DIRTYPE
    ti.mode = 0o755
    ti.uid = ti.gid = 0
    ti.uname = ti.gname = "root"
    ti.mtime = NOW
    tf.addfile(ti)


# 可执行：init 脚本、hotplug 脚本、libexec 下的工具脚本
EXEC = set()
for full, rel in walk_data():
    name = os.path.basename(rel)
    if rel.startswith("etc/init.d/") or rel.startswith("etc/hotplug.d/") \
       or name in ("status", "interfaces", "speedtest", "rates", "savecfg"):
        EXEC.add(rel)

# 文本统一 CRLF -> LF（前端压缩库跳过，避免无故改动大文件）
changed = []
for full, rel in walk_data():
    if rel.endswith(".js"):
        continue
    if norm_crlf(full):
        changed.append(rel)
print("CRLF 转换:", changed or "无")

# ---------- control ----------
with open(os.path.join(ROOT, "control", "control"), "r", encoding="utf-8") as f:
    clines = f.read().splitlines()

ver = args.version
for ln in clines:
    if ln.startswith("Version:") and not ver:
        ver = ln.split(":", 1)[1].strip()
if not ver:
    sys.exit("control 里没有 Version")

data_total = sum(os.path.getsize(f) for f, r in walk_data())

out = []
for ln in clines:
    if ln.startswith("Architecture:"):
        ln = "Architecture: " + ARCH
    elif ln.startswith("Version:"):
        ln = "Version: " + ver
    elif ln.startswith("Installed-Size:"):
        ln = "Installed-Size: %d" % data_total
    out.append(ln)
ctl_txt = "\n".join(out) + "\n"

ctl_src = os.path.join(TMP, "control")
with open(ctl_src, "w", encoding="utf-8", newline="\n") as f:
    f.write(ctl_txt)

OUT = args.out or "luci-app-nolag_%s_%s.ipk" % (ver, ARCH)

# ---------- control.tar.gz ----------
ctl_path = os.path.join(TMP, "control.tar.gz")
with tarfile.open(ctl_path, "w:gz", format=tarfile.GNU_FORMAT) as tf:
    add_dir(tf, ".")
    add_file(tf, ctl_src, "./control", 0o644)
    for name, mode in [("conffiles", 0o644), ("postinst", 0o755), ("prerm", 0o755)]:
        src = os.path.join(ROOT, "control", name)
        if not os.path.exists(src):
            continue
        if name in ("postinst", "prerm"):
            norm_crlf(src)
        add_file(tf, src, "./" + name, mode)

# ---------- data.tar.gz ----------
data_path = os.path.join(TMP, "data.tar.gz")
with tarfile.open(data_path, "w:gz", format=tarfile.GNU_FORMAT) as tf:
    for root, dirs, files in os.walk(PKG):
        dirs.sort()
        rel_root = os.path.relpath(root, PKG).replace("\\", "/")
        if rel_root != ".":
            add_dir(tf, "./" + rel_root)
    for full, rel in walk_data():
        add_file(tf, full, "./" + rel, 0o755 if rel in EXEC else 0o644)

print("data 原始体积: %.1f KB (%d 字节)" % (data_total / 1024, data_total))

# ---------- 外层 ipk ----------
with gzip.GzipFile(OUT, "wb", compresslevel=9, mtime=0) as gz:
    with tarfile.open(fileobj=gz, mode="w", format=tarfile.GNU_FORMAT) as tf:
        tmp_db = os.path.join(TMP, "debian-binary")
        with open(tmp_db, "wb") as f:
            f.write(b"2.0\n")
        add_file(tf, tmp_db, "./debian-binary", 0o644)
        add_file(tf, data_path, "./data.tar.gz", 0o644)
        add_file(tf, ctl_path, "./control.tar.gz", 0o644)

print("\n=== 产物 ===")
print("arch : %s" % ARCH)
print("ver  : %s" % ver)
print("%-52s %d bytes (%.0f KB)" % (OUT, os.path.getsize(OUT), os.path.getsize(OUT) / 1024))

# ---------- 校验 ----------
with tarfile.open(OUT, "r:gz") as tf:
    names = [m.name for m in tf.getmembers()]
    assert "./debian-binary" in names
    assert tf.extractfile("./debian-binary").read() == b"2.0\n"

print("\n=== data.tar.gz 内容 ===")
with tarfile.open(data_path, "r:gz") as tf:
    for m in tf.getmembers():
        if m.isfile():
            flag = "x" if m.mode & 0o111 else " "
            print("  [%s] %-46s %8d" % (flag, m.name, m.size))

shutil.rmtree(TMP, ignore_errors=True)
