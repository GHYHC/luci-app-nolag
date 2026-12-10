#!/usr/bin/env python3
"""获取页面用的图表库 echarts.min.js（第三方依赖，不提交进仓库）。

用法:
    python tools/fetch-echarts.py
    python tools/fetch-echarts.py --version 5.5.1 --from unpkg

说明:
  仓库里不存这个文件。原开发机上是按需裁剪过的自编译包（只保留折线图 + 图例，
  约 518 KB），这里直接取官方全量包（约 1 MB），功能完全覆盖。
  如果你在意包体积，可以按 chart-build 的方式自行裁剪，但**必须保留 LegendComponent**，
  否则图例点击隐藏序列的功能会失效（这是踩过的坑）。
"""
import argparse
import os
import sys
import urllib.request

DEFAULT_VERSION = "5.5.1"
MIRRORS = {
    "jsdelivr": "https://cdn.jsdelivr.net/npm/echarts@{ver}/dist/echarts.min.js",
    "unpkg": "https://unpkg.com/echarts@{ver}/dist/echarts.min.js",
}

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DEST = os.path.join(ROOT, "ipk-nolag", "data", "www", "luci-static", "resources", "nolag", "echarts.min.js")


def get(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": "luci-app-nolag-fetch/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", default=DEFAULT_VERSION)
    ap.add_argument("--from", dest="src", default=None, choices=sorted(MIRRORS), help="指定 CDN，默认依次尝试")
    a = ap.parse_args()

    order = [a.src] if a.src else ["jsdelivr", "unpkg"]
    data = None
    for name in order:
        url = MIRRORS[name].format(ver=a.version)
        try:
            data = get(url)
            print("已从 %s 下载: %s" % (name, url))
            break
        except Exception as e:
            print("  %s 失败: %s" % (name, e))
    if data is None:
        sys.exit("所有 CDN 都失败，请检查网络或手动下载 echarts.min.js 放到:\n  %s" % DEST)

    if not data.lstrip()[:1] in (b"(", b"!", b"/", b"v", b"f", b"c"):
        sys.exit("下载内容不像 JS（前 32 字节: %r），可能被劫持或重定向" % data[:32])

    os.makedirs(os.path.dirname(DEST), exist_ok=True)
    with open(DEST, "wb") as f:
        f.write(data)
    print("已写入 %s (%d B)" % (os.path.relpath(DEST, ROOT), len(data)))


if __name__ == "__main__":
    main()
