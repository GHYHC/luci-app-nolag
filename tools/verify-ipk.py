#!/usr/bin/env python3
"""对构建出来的 ipk 做结构校验，把"能装上去但不工作"的问题拦在发布之前。

用法:
    python tools/verify-ipk.py luci-app-nolag_1.5.1-1_x86_64.ipk
    python tools/verify-ipk.py dist/*.ipk --quiet       # 只打印失败的项

校验内容（全部来自过去实际踩过的坑）:
  * 外层是不是 opkg 能识别的三件套，debian-binary 是否 2.0
  * control 字段是否自洽：Architecture 与文件名一致、Installed-Size 与实际体积相符、
    Depends 是否带上 kmod-sched-core（x86_64 官方镜像没有 sch_htb，漏了会静默失效）
  * 必需文件是否齐全、可执行位是否正确（丢权限的 init 脚本装上去不会开机自启）
  * 有没有混进 CRLF（会让路由器上的 /bin/sh 直接报 not found）
  * tc.bin 的 ELF 架构是否与 Architecture 一致（装错架构只报 "not found"，最难查）
  * lib/ 下的动态库架构是否与 tc.bin 一致
"""
import argparse
import io
import os
import re
import struct
import sys
import tarfile

ELF_ARCH = {3: "i386_pentium4", 62: "x86_64", 183: "aarch64_cortex-a53"}

# 包内必须存在的文件（相对包根）
REQUIRED = [
    "etc/config/nolag",
    "etc/init.d/nolag",
    "etc/hotplug.d/iface/30-nolag",
    "usr/libexec/nolag/common.sh",
    "usr/libexec/nolag/interfaces",
    "usr/libexec/nolag/rates",
    "usr/libexec/nolag/speedtest",
    "usr/libexec/nolag/status",
    "usr/libexec/nolag/tc",
    "usr/libexec/nolag/tc.bin",
    "usr/share/luci/menu.d/luci-app-nolag.json",
    "usr/share/rpcd/acl.d/luci-app-nolag.json",
    "www/luci-static/resources/view/nolag/overview.js",
    "www/luci-static/resources/nolag/echarts.min.js",
]

# 必须有可执行位的文件
EXEC = [
    "etc/init.d/nolag",
    "etc/hotplug.d/iface/30-nolag",
    "usr/libexec/nolag/tc",
    "usr/libexec/nolag/tc.bin",
    "usr/libexec/nolag/status",
    "usr/libexec/nolag/speedtest",
    "usr/libexec/nolag/rates",
    "usr/libexec/nolag/interfaces",
]

JUNK = re.compile(r"(^|/)(\.DS_Store|Thumbs\.db|__pycache__|\.git|.*\.pyc|.*\.swp)$")

results = []


def check(ok, label, detail=""):
    results.append((bool(ok), label, detail))
    return bool(ok)


def elf_arch(blob):
    if blob[:4] != b"\x7fELF":
        return None
    return struct.unpack("<H", blob[18:20])[0]


def parse_control(text):
    """control 支持续行（以空格开头），这里拼回单行。"""
    out, key = {}, None
    for line in text.splitlines():
        if not line.strip():
            continue
        if line[0] in " \t" and key:
            out[key] += " " + line.strip()
            continue
        if ":" in line:
            k, v = line.split(":", 1)
            key = k.strip()
            out[key] = v.strip()
    return out


def verify(path, want_arch=None, want_version=None, quiet=False):
    name = os.path.basename(path)
    print("\n===== %s =====" % name)

    if not os.path.isfile(path):
        check(False, "文件存在", path)
        return False
    size = os.path.getsize(path)
    print("体积: %d 字节 (%.0f KB)" % (size, size / 1024.0))

    # ---------- 外层 ----------
    try:
        raw = open(path, "rb").read()
        outer = tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz")
        members = {m.name.lstrip("./"): m for m in outer.getmembers() if m.isfile()}
    except Exception as e:
        check(False, "外层 tar.gz 可解析", str(e))
        return False

    check(True, "外层 tar.gz 可解析")
    for need in ("debian-binary", "data.tar.gz", "control.tar.gz"):
        check(need in members, "外层含 %s" % need)

    if "debian-binary" in members:
        db = outer.extractfile(members["debian-binary"]).read()
        check(db == b"2.0\n", "debian-binary == 2.0", repr(db[:8]))

    if "control.tar.gz" not in members or "data.tar.gz" not in members:
        return report(quiet)

    # ---------- control ----------
    ctl_tar = tarfile.open(fileobj=io.BytesIO(outer.extractfile(members["control.tar.gz"]).read()), mode="r:gz")
    ctl = {m.name.lstrip("./"): m for m in ctl_tar.getmembers() if m.isfile()}
    if "control" not in ctl:
        check(False, "control 文件存在")
        return report(quiet)
    ctl_text = ctl_tar.extractfile(ctl["control"]).read().decode("utf-8", "replace")
    fields = parse_control(ctl_text)

    check(fields.get("Package") == "luci-app-nolag", "Package 正确", fields.get("Package", "<缺>"))
    ver = fields.get("Version", "")
    check(bool(ver), "Version 非空", ver)
    if want_version:
        check(ver == want_version, "Version 与预期一致", "包内 %s / 预期 %s" % (ver, want_version))
    arch = fields.get("Architecture", "")
    check(bool(arch), "Architecture 非空", arch)
    if want_arch:
        check(arch == want_arch, "Architecture 与预期一致", "包内 %s / 预期 %s" % (arch, want_arch))
    deps = fields.get("Depends", "")
    check("kmod-sched-core" in deps, "Depends 含 kmod-sched-core", deps or "<缺>")
    check("luci-base" in deps, "Depends 含 luci-base", deps or "<缺>")
    for f in ("postinst", "prerm"):
        ok = f in ctl
        check(ok, "control.tar.gz 含 %s" % f)
        if ok:
            check(ctl[f].mode & 0o111 != 0, "%s 有可执行位" % f, oct(ctl[f].mode))
    if "conffiles" in ctl:
        cf = ctl_tar.extractfile(ctl["conffiles"]).read().decode("utf-8", "replace")
        check("/etc/config/nolag" in cf, "conffiles 含 /etc/config/nolag", cf.strip())

    # ---------- data ----------
    data_tar = tarfile.open(fileobj=io.BytesIO(outer.extractfile(members["data.tar.gz"]).read()), mode="r:gz")
    files = {m.name.lstrip("./"): m for m in data_tar.getmembers() if m.isfile()}

    missing = [f for f in REQUIRED if f not in files]
    check(not missing, "必需文件齐全", "缺: " + ", ".join(missing) if missing else "%d 个" % len(REQUIRED))

    bad_mode = [f for f in EXEC if f in files and not files[f].mode & 0o111]
    check(not bad_mode, "可执行位正确", "丢权限: " + ", ".join(bad_mode) if bad_mode else "%d 个" % len(EXEC))

    junk = [f for f in files if JUNK.search(f)]
    check(not junk, "无垃圾文件", ", ".join(junk[:5]) if junk else "干净")

    # 包内文本不能有 CRLF
    crlf = []
    for f, m in files.items():
        if f.endswith((".bin", ".so")) or "/nolag/lib/" in f or f.endswith(".js"):
            continue
        blob = data_tar.extractfile(m).read()
        if b"\r\n" in blob:
            crlf.append(f)
    check(not crlf, "文本文件均为 LF", "含 CRLF: " + ", ".join(crlf[:5]) if crlf else "全部 LF")

    # tc.bin 架构
    if "usr/libexec/nolag/tc.bin" in files:
        tc = data_tar.extractfile(files["usr/libexec/nolag/tc.bin"]).read()
        mach = elf_arch(tc)
        check(mach is not None, "tc.bin 是 ELF", "前 4 字节 %r" % tc[:4])
        got = ELF_ARCH.get(mach)
        check(got == arch, "tc.bin 架构与 Architecture 一致",
              "e_machine=%s -> %s / control %s" % (mach, got, arch))

    # lib/ 下的动态库架构
    for f, m in files.items():
        if "/nolag/lib/" not in f:
            continue
        lib = data_tar.extractfile(m).read()
        mach = elf_arch(lib)
        got = ELF_ARCH.get(mach)
        check(got == arch, "%s 架构一致" % f.split("/")[-1], "e_machine=%s -> %s" % (mach, got))

    # Installed-Size 是否与实际相符（opkg 界面显示用，差太多通常是漏算了大文件）
    total = sum(m.size for m in files.values())
    isz = fields.get("Installed-Size", "")
    if isz.isdigit() and total:
        diff = abs(int(isz) - total) / float(total)
        check(diff < 0.05, "Installed-Size 与实际体积相符",
              "control %s / 实际 %d（偏差 %.1f%%）" % (isz, total, diff * 100))

    # 包装层是否指向 tc.bin
    if "usr/libexec/nolag/tc" in files:
        w = data_tar.extractfile(files["usr/libexec/nolag/tc"]).read()
        check(w.startswith(b"#!/bin/sh"), "tc 包装层 shebang 正确", repr(w.split(b"\n")[0]))
        check(b"tc.bin" in w, "tc 包装层指向 tc.bin")

    # 前端资源非空（曾出现过克隆后缺 echarts 导致页面空白）
    for f in ("www/luci-static/resources/nolag/echarts.min.js", "www/luci-static/resources/view/nolag/overview.js"):
        if f in files:
            check(files[f].size > 10 * 1024, "%s 体积正常" % f.split("/")[-1],
                  "%d B" % files[f].size)

    return report(quiet)


def report(quiet):
    bad = [r for r in results if not r[0]]
    if not quiet:
        for ok, label, detail in results:
            mark = "  ok  " if ok else "  FAIL"
            print("%s %-42s %s" % (mark, label, detail))
    if bad:
        print("  -> %d 项失败" % len(bad))
        for _, label, detail in bad:
            print("     x %s %s" % (label, detail))
        return False
    if not quiet:
        print("  -> 全部 %d 项通过" % len(results))
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("ipk", nargs="+", help="一个或多个 ipk")
    ap.add_argument("--arch", default=None, help="预期的 Architecture")
    ap.add_argument("--version", default=None, help="预期的 Version")
    ap.add_argument("--quiet", action="store_true", help="只输出结果摘要")
    a = ap.parse_args()

    all_ok = True
    for p in a.ipk:
        results.clear()
        if verify(p, a.arch, a.version, a.quiet):
            print("  PASS  %s" % os.path.basename(p))
        else:
            print("  FAIL  %s" % os.path.basename(p))
            all_ok = False
    print("\n%s" % ("全部通过" if all_ok else "存在失败项"))
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
