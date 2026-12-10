#!/usr/bin/env python3
"""提交前的静态检查：换行符、敏感串、脚本 shebang。

放在 Python 里而不是 shell 里，是因为 grep 在 Windows 的 Git Bash 下会以文本模式
读文件、把 CRLF 的 CR 吃掉，同一段检查在本地和 CI 上结论不同——这种事不能靠猜。

用法:
    python tools/lint.py            # 检查 git 已跟踪的文件
    python tools/lint.py --all      # 检查工作区所有文件（含未跟踪）

输出兼容 GitHub Actions 的注解格式（::error file=...::），在 CI 里能直接定位到行。
"""
import argparse
import os
import re
import subprocess
import sys

# 二进制类文件不参与换行符检查
BINARY_EXT = (".ipk", ".png", ".jpg", ".jpeg", ".gif", ".ico", ".gz", ".xz", ".zip", ".so", ".bin", ".woff", ".woff2")

# 疑似凭据。只用通用特征，不写具体口令——否则检查脚本本身就成了泄漏源。
# 这些模式在本文件的源码里都不会自匹配（源码里是转义后的正则文本，没有真实值）。
SECRETS = [
    (re.compile(r"\b(?:192\.168|10|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b"), "内网地址"),
    (re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"), "GitHub 令牌"),
    (re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}"), "GitHub 细粒度令牌"),
    (re.compile(r"BEGIN [A-Z ]*PRIVATE KEY"), "私钥"),
    (re.compile(r"(?i)\b(?:passwd|password|pass)\s*[=:]\s*['\"]?[^\s'\"]{6,}"), "明文口令赋值"),
]

SELF = os.path.normpath(os.path.join("tools", "lint.py"))


def tracked_files(all_files=False):
    if all_files:
        out = []
        for root, dirs, files in os.walk("."):
            dirs[:] = [d for d in dirs if d not in (".git", "node_modules", "__pycache__", "dist")]
            for f in files:
                out.append(os.path.relpath(os.path.join(root, f), ".").replace("\\", "/"))
        return sorted(out)
    try:
        r = subprocess.run(["git", "ls-files"], capture_output=True, text=True)
        if r.returncode == 0 and r.stdout.strip():
            return sorted(p for p in r.stdout.splitlines() if p.strip())
    except OSError:
        pass
    print("  提示: 没有 git 仓库信息，退回扫描工作区")
    return tracked_files(all_files=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true", help="扫描工作区全部文件（含未跟踪）")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args()

    files = tracked_files(a.all)
    problems = []

    crlf, secrets = [], []
    for f in files:
        if not os.path.isfile(f):
            continue
        if os.path.normpath(f) in (SELF,):
            continue
        try:
            with open(f, "rb") as fh:
                data = fh.read()
        except OSError:
            continue

        if not f.lower().endswith(BINARY_EXT) and b"\r\n" in data:
            crlf.append("%s（%d 处 CRLF）" % (f, data.count(b"\r\n")))

        # .github/ 里是流水线自己，写着待匹配的模式，跳过避免自己命中自己
        if f.startswith(".github/"):
            continue
        text = data.decode("utf-8", "replace")
        for i, line in enumerate(text.splitlines(), 1):
            for pat, label in SECRETS:
                if pat.search(line):
                    secrets.append("%s:%d  %s  %s" % (f, i, label, line.strip()[:60]))

    if crlf:
        for c in crlf:
            print("::error file=%s::含 CRLF，会让路由器上的 /bin/sh 报 not found" % c.split("（")[0])
        problems.append("换行符")
    if secrets:
        for s in secrets:
            print("::error::疑似凭据 %s" % s)
        problems.append("敏感串")

    # 会被丢进路由器执行的脚本，shebang 必须是 #!/bin/sh
    shell_dirs = ("ipk-nolag/data/etc/init.d/", "ipk-nolag/data/etc/hotplug.d/",
                  "ipk-nolag/data/usr/libexec/nolag/")
    bad_shebang = []
    for f in files:
        if not f.startswith(shell_dirs) or not os.path.isfile(f):
            continue
        if f.endswith("common.sh"):
            continue  # 被 source，没有 shebang 也正常
        with open(f, "rb") as fh:
            head = fh.read(64)
        if not head.startswith(b"#!/bin/sh") and not head.startswith(b"#!/usr/bin/env sh"):
            bad_shebang.append(f)
    if bad_shebang:
        for f in bad_shebang:
            print("::error file=%s::缺 #!/bin/sh shebang" % f)
        problems.append("shebang")

    if problems:
        print("\n检查未通过: %s" % "、".join(problems))
        return 1

    if not a.quiet:
        print("检查通过（%d 个文件）：无 CRLF、无敏感串、shebang 正常" % len(files))
    return 0


if __name__ == "__main__":
    sys.exit(main())
