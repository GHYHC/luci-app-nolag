#!/usr/bin/env python3
"""从 OpenWrt 官方源获取打包所需的 tc 二进制与动态库。

仓库不提交 ELF 二进制（跨架构、每份 350~480 KB），构建前先跑这个脚本把它们取回来。

用法:
    python tools/fetch-tc.py                    # 两个架构都取
    python tools/fetch-tc.py --arch x86_64      # 只取一个
    python tools/fetch-tc.py --release 24.10.8  # 指定 OpenWrt 版本

出来的东西:
    ipk-nolag/bins/<arch>/tc          -> 打包时改名 tc.bin，权限 0755
    ipk-nolag/bins/<arch>/libmnl.so.0 -> 打包时进 lib/，由 tc 包装层用私有
                                         LD_LIBRARY_PATH 加载，不碰系统 /usr/lib

为什么每个架构取的变体不同（2026-12 实测）:
    x86_64  -> tc-tiny  (357,283 B)，与官方包逐字节一致（md5 相同）
    aarch64 -> tc-full  (484,024 B)，这台设备已实测通过的也是 tc-full 变体
    tc-tiny 只 NEEDED libc + libmnl，tc-full 还要 libbpf1 / libelf1。
    两者在 htb / fq_codel / u32 / selector / flowid / quantum / burst / cburst
    上字符串完全一致，本项目用不到 full 里多出来的 ematch / bpf 部分。
    之所以 aarch64 仍用 full: 手里的 aarch64 包就是用 full 验证的，不换件。
"""
import argparse
import hashlib
import io
import os
import re
import struct
import sys
import tarfile
import urllib.request

RELEASE = "24.10.8"
MIRROR = "https://downloads.openwrt.org/releases/{rel}/packages/{arch}/base/"

# 架构 -> (tc 包名, 包内成员, 目标文件名)
VARIANTS = {
    "x86_64": ("tc-tiny", "./usr/libexec/tc-tiny", "tc"),
    "aarch64_cortex-a53": ("tc-full", "./usr/libexec/tc-full", "tc"),
}
LIBS = {"libmnl0": ("./usr/lib/libmnl.so.0.2.0", "libmnl.so.0")}

ELF_ARCH = {62: "x86_64", 183: "aarch64_cortex-a53"}

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
BINS = os.path.join(ROOT, "ipk-nolag", "bins")


def get(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": "luci-app-nolag-fetch/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def find_filename(arch, pkg, rel):
    """在目录索引里找该架构下这个包的真实文件名（带版本号，不写死）。"""
    url = MIRROR.format(rel=rel, arch=arch)
    idx = get(url).decode("utf-8", "replace")
    hits = sorted(set(re.findall(re.escape(pkg) + r"_[^\"'<>]+?\.ipk", idx)))
    if not hits:
        sys.exit("在 %s 的索引里没找到 %s" % (arch, pkg))
    return url + hits[-1], hits[-1]


def extract_ipk(blob, basename):
    """ipk 是 tar.gz 外层，里面套 data.tar.gz。"""
    outer = tarfile.open(fileobj=io.BytesIO(blob), mode="r:gz")
    data = outer.extractfile("./data.tar.gz").read()
    inner = tarfile.open(fileobj=io.BytesIO(data), mode="r:gz")
    for m in inner.getmembers():
        if m.isfile() and m.name.endswith(basename):
            return inner.extractfile(m).read()
    sys.exit("包里没有成员 %s" % basename)


def elf_machine(data):
    return struct.unpack("<H", data[18:20])[0] if data[:4] == b"\x7fELF" else None


def save(path, data, mode):
    with open(path, "wb") as f:
        f.write(data)
    os.chmod(path, mode)
    return hashlib.md5(data).hexdigest()


def fetch_arch(arch, rel):
    if arch not in VARIANTS:
        sys.exit("不支持的架构: %s（可选：%s）" % (arch, ", ".join(VARIANTS)))
    out = os.path.join(BINS, arch)
    os.makedirs(out, exist_ok=True)
    pkg, member, as_name = VARIANTS[arch]
    print("[%s] 使用 %s" % (arch, pkg))

    url, fn = find_filename(arch, pkg, rel)
    blob = extract_ipk(get(url), member.split("/")[-1])
    mach = elf_machine(blob)
    if mach is None:
        sys.exit("  %s 里取到的不是 ELF 文件" % fn)
    if ELF_ARCH.get(mach) != arch:
        sys.exit("  架构不符: %s 的 e_machine=%d" % (fn, mach))
    md5 = save(os.path.join(out, as_name), blob, 0o755)
    print("  %-42s -> bins/%s/%s  %d B  e_machine=%d  md5=%s"
          % (fn, arch, as_name, len(blob), mach, md5))

    for lpkg, (lmember, lname) in LIBS.items():
        url, fn = find_filename(arch, lpkg, rel)
        lib = extract_ipk(get(url), lmember.split("/")[-1])
        if elf_machine(lib) != {62: 62, 183: 183}.get(mach):
            sys.exit("  %s 架构与 tc 不一致" % fn)
        md5 = save(os.path.join(out, lname), lib, 0o644)
        print("  %-42s -> bins/%s/%s  %d B  md5=%s" % (fn, arch, lname, len(lib), md5))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--arch", action="append", choices=sorted(VARIANTS), help="可重复，默认全部")
    ap.add_argument("--release", default=RELEASE, help="OpenWrt 版本，默认 " + RELEASE)
    a = ap.parse_args()

    print("OpenWrt %s -> %s\n" % (a.release, os.path.relpath(BINS, ROOT)))
    for arch in (a.arch or sorted(VARIANTS)):
        fetch_arch(arch, a.release)
    print("\n完成。可以构建了：python build_ipk.py --arch <arch>")


if __name__ == "__main__":
    main()
