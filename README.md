# luci-app-nolag

[![build-ipk](https://github.com/GHYHC/luci-app-nolag/actions/workflows/build.yml/badge.svg)](https://github.com/GHYHC/luci-app-nolag/actions/workflows/build.yml)

一个 OpenWrt / iStoreOS 的 LuCI 流量整形插件：给上下行各设一个安全上限，让下载、上传打满带宽时，游戏和语音依然不卡。

不是按设备或按 IP 限速，而是**按包的特征分类**——UDP 小包和 ICMP 走独立的高优先级通道，与设备无关，有线和 WiFi 都生效。

---

## 它解决什么问题

家用宽带跑满时卡顿，绝大多数不是"带宽不够"，而是**缓冲区膨胀（bufferbloat）**：

- 线路上游的队列被大流量塞满，游戏的小包排在几 MB 的下载数据后面，延迟从 30ms 涨到几百毫秒；
- 队列溢出后开始丢包，TCP 反复重传，进一步加剧拥塞。

上行比下行更容易出问题：家宽上行通常只有几十兆，一个网盘同步或直播就能占满，然后所有交互流量一起变慢。

本插件在本地就把队列排好序，让该快的快、该慢的慢。

## 工作方式

在下行（LAN 网桥出口）和上行（WAN 出口）各建一棵三层 HTB 类树，每个叶子挂 `fq_codel`：

```
1:1    根，rate = ceil = 总上限        ← 硬天花板，防止把线路压满
├─ 1:20  prio 2   普通类：TCP 下载、视频、QUIC 等大流量
└─ 1:30  prio 0   实时类：UDP 小包 + ICMP，优先出队，可向上借用空闲带宽
```

实时类的分类判据是 **「协议 + 包长」**，共 5 条 `u32` 规则：

| 规则 | 匹配 | 目的 |
|---|---|---|
| IPv4 UDP | `protocol 17` 且 IP 总长 < 1024 | 游戏状态同步、语音、DNS、QUIC 小包 |
| IPv4 ICMP echo req | 类型 8 且总长 < 1024 | 用户判断"卡不卡"最常用 ping，满速时也得准 |
| IPv4 ICMP echo reply | 类型 0 且总长 < 1024 | 同上，回程方向 |
| IPv6 UDP | `next-header 17` 且 payload len < 1024 | 游戏/微信语音大量走 IPv6 |
| IPv6 ICMPv6 | `next-header 58` 且 payload len < 1024 | ping6 与邻居发现 |

几个踩过的细节：

- **阈值取 1024 而不是 512**：游戏上行状态同步包常在 600~900 字节，512 会漏掉一大批；而视频和下载包是 1400+，不会误判进来。
- **IPv4 与 IPv6 的 prio 必须错开（1 和 2）**：`tc` 的 filter 按 `(协议, prio)` 建索引，同一 prio 下挂第二个协议会被内核拒绝，而且这个失败**只往 stderr 打一行**，很容易以为装好了。
- **装了必须校验条数**：服务启动时会数一遍 `flowid 1:30` 的规则，不足 5 条就写 WARN 到日志。装不全等于"只有限速、没有优先"。
- **`tc class change` 不带 `prio` 会把它重置为 0**，所以测速时临时抬高上限要显式再写一次 prio。

burst / cburst 不写死，按速率算（约 1ms 的流量，夹在 2 个 MTU ~ 128KB 之间）。写死 50k 在高带宽下偏紧（限不住突发），在低带宽下又偏松（20M 时相当于 20ms 突发，等于放大抖动）。

## 参数怎么配

高级设置里**上下行各只填一个总数**，其余三档由同一个公式（`common.sh` 的 `shape_rates()`）推导，页面预览和实际下发用的是同一份代码，不会出现两边数字对不上。

| 模式 | 实时类占比 | 峰值倍数 | 峰值上限 |
|---|---|---|---|
| `balanced`（均衡，默认） | 5% | 3× | 总上限的 12% |
| `aggressive`（激进） | 10% | 5× | 总上限的 20% |

峰值上限是被总上限约束住的——这一点曾经写错过：早期只做了 `rt × k`，导致 100~500M 区间内激进模式的实时峰值能占到总带宽的 50%，等于把游戏流量变成了主力流量。

实际配出来的值：

| 总上限 | 模式 | 普通 | 实时保障 | 实时峰值 |
|---|---|---|---|---|
| 845 Mbps | balanced | 805 | 40 | 101 |
| 845 Mbps | aggressive | 785 | 60 | 169 |
| 65 Mbps | balanced | 62 | 3 | 8 |
| 65 Mbps | aggressive | 58 | 7 | 14 |

## 目录结构

```
build_ipk.py                     打包脚本（纯 Python，无第三方依赖）
tools/fetch-tc.py                取 tc 二进制与 libmnl（不入库）
tools/fetch-echarts.py           可选：把图表库换成官方完整版
tools/verify-ipk.py              发布前的包结构校验（28 项）
.github/workflows/build.yml      GitHub Actions：自动构建 + 打 tag 发 Release
ipk-nolag/
├── control/                     control / postinst / prerm / conffiles
├── data/
│   ├── etc/config/nolag         UCI 默认配置
│   ├── etc/init.d/nolag         服务：下发 / 拆除整形
│   ├── etc/hotplug.d/iface/     接口 up 后自动恢复（拨号重连、WAN 抖动）
│   └── usr/
│       ├── libexec/nolag/       common.sh（配比公式）status / speedtest / rates / interfaces
│       └── share/ + www/        LuCI 菜单、ACL、页面
└── bins/<arch>/                 tc 与动态库（由 fetch 脚本填充）
```

`data/` 与架构无关，只有 `bins/<arch>/` 区分。打包时 `bins/<arch>/tc` 改名为 `tc.bin`，其余文件进 `lib/`，由 `tc` 包装层用私有 `LD_LIBRARY_PATH` 加载——不往系统 `/usr/lib` 塞文件，也不跟 opkg 冲突。

## 构建

需要 Python 3.6+，不需要交叉编译工具链。

```sh
python tools/fetch-tc.py          # 取 tc + libmnl（两个架构都取）

python build_ipk.py --arch aarch64_cortex-a53
python build_ipk.py --arch x86_64
```

产物为 `luci-app-nolag_<version>_<arch>.ipk`。

### 自动构建（GitHub Actions）

推到 `main`、提 PR 或手动触发时，流水线（`.github/workflows/build.yml`）会自动构建 x86_64 与 aarch64 两个包，跑完整校验后作为 artifact 上传，保留 30 天。

**发版本只需打个 tag**：

```sh
git tag v1.5.3
git push origin v1.5.3
```

流水线会编译两个架构、校验结构，然后建一个 Release 把 ipk 和 `SHA256SUMS-*.txt` 挂到附件上。重复跑同一个 tag 不会报错，会覆盖已有附件。

流水线分两个阶段：

| 阶段 | 做什么 |
|---|---|
| `lint` | Python 语法、shell 语法（`bash -n`）、换行符必须 LF、不提交敏感串 |
| `build` | 按架构并行：取 tc/libmnl → 打包 → `verify-ipk.py` 校验 → 上传 artifact |

`verify-ipk.py` 检查 28 项，包括：control 字段自洽、`Installed-Size` 与实际体积相符、`Depends` 是否带 `kmod-sched-core`（x86_64 官方镜像不带 `sch_htb`，漏了会静默失效）、必需文件齐全、可执行位正确、包内无 CRLF、`tc.bin` 的 ELF 架构与 `Architecture` 一致、`lib/` 下动态库架构一致。任何一项不过就中断构建。

手动触发时可以指定 tc 的来源版本（默认 24.10.8）：

```
Actions → build-ipk → Run workflow → OpenWrt 版本
```


页面用的图表库已随仓库提供（自编译精简版，518 KB，只保留折线图 + 图例）。想换成官方完整版可以用 `python tools/fetch-echarts.py`，体积约 1 MB，功能完全覆盖。

`build_ipk.py` 做的事：把两棵树按 ipk 规范（`debian-binary` + `control.tar.gz` + `data.tar.gz`）组装，替换 control 里的 `Architecture` / `Version` / `Installed-Size`，统一 CRLF 为 LF，设置可执行位，并在打包前**用 ELF `e_machine` 校验 tc 与 `--arch` 是否匹配**——把 ARM 二进制打进 x86 包这种情况装上去只会报 "not found"，是最难查的错。

支持的架构见 `tools/fetch-tc.py` 里的 `VARIANTS`，加一个架构只需加一行。

## 安装

```sh
opkg update
opkg install luci-app-nolag_1.5.3-1_aarch64_cortex-a53.ipk
```

装完会自动注册开机启动并立即下发规则。打开 LuCI → 网络 → NoLag 即可。

**依赖 `kmod-sched-core`**。OpenWrt **x86/64 官方镜像默认不含** `sch_htb` / `sch_fq_codel`，aarch64 的 iStoreOS 一般自带。control 里已声明这个依赖；如果 opkg 因内核版本卡住，先 `opkg update` 让它从自己的源解析。

卸载：

```sh
opkg remove luci-app-nolag
```

会拆掉队列并装回系统默认的 `fq_codel`，配置文件保留在 `/etc/config/nolag`。

## 配置项

| 选项 | 默认 | 说明 |
|---|---|---|
| `enabled` | `1` | 总开关 |
| `ifname` | `auto` | 下行整形接口。`auto` 优先选 LAN 网桥（`br-lan`），也可填 `br-lan` / `eth0` |
| `total_rate` | `860` | **下行总上限**（Mbps）。建议填实测带宽的 90% 左右 |
| `up_enabled` | `0` | 是否也整形上行 |
| `up_total_rate` | `60` | **上行总上限**（Mbps）。建议实测上行 × 0.9 |
| `wan_ifname` | `auto` | 上行出口。`auto` 会问 `ubus` 拿 `l3_device`，PPPoE 时得到 `pppoe-wan` 而不是 `eth0` |
| `mode` | `balanced` | `balanced` / `aggressive`，见上表 |

页面里还有一键双向测速：测完自动按 `峰值 × 0.89`（下行）和 `上行峰值 × 0.9` 配好参数。测速期间不会拆除整形规则，只是临时把上限抬到 4Gbit，避免测速本身被自己的限速压住。

## 实测结果

设备：RK3568（EasePi R1 / iStoreOS 24.10.8），PPPoE 千兆下行 / 65M 上行。

| 项目 | 结果 |
|---|---|
| 下行 845 设定满载 | 818~831 Mbps，延迟 33~34 ms，抖动 0~3 ms，丢弃 0 |
| 上行 65 设定满载 | 59 / 2 Mbps，33.2 / 30.9 ms，丢包 0% |
| 分类命中 | IPv4 ping +46 包；IPv6 ICMPv6 精确 +60 包（与发包数一致）；1400 字节大包零误收 |
| 接口重连自愈 | 手工删掉 WAN 队列后触发 `ifup`，10 秒内自动恢复 |
| 内置 tc 路径 | 移走系统 tc 后规则/状态/日志全正常 |

关于**满载延迟保护**的一项，结论要说得准确一些：

总上限压到 20M、用双路并发把下行打到 19/20 Mbps（饱和），从 PC 侧 ping：

| 场景 | min / avg / max | 丢包 |
|---|---|---|
| 空载 | 35.9 / 36.1 / 36.3 ms | 0% |
| 饱和，带 5 条分类规则 | 35 / 35 / 37 ms | 0% |
| 饱和，**删掉全部分类规则** | 35 / 36 / 38 ms | 0% |

也就是说：**满载时延迟确实不涨，但主要功劳是 `fq_codel` 的流隔离，不是优先级分类**——ICMP 本身就是一条独立的流，`fq_codel` 已经把它从大流量里分出来了。分类真正的价值在链路极窄、上行只有 3M 这类序列化严重、或者多路 UDP 语音与 TCP 抢队尾的场景，20M 这个量级测不出差距。

## 已知限制

- **不支持多 WAN / 多拨**。只处理一个下行接口和一个上行出口。
- **硬件分载（flow offloading）会让整形失效**。`flow_offloading_hw` 的流量绕过 qdisc，软件分载不影响。页面检测到硬件分载会在标题下标警告。
- **10M 以下的链路**：实时类有 2 Mbps 保底，此时占比会到 20~40%，需要手动调小总上限或换模式。
- **845 Mbps 时 softirq 约占 50% CPU**（RK3568）。
- **x86_64 只做了静态校验**（ELF 架构、依赖闭环、权限、包结构），没有真机验证过；aarch64 为实机全量测试。
- 测速会消耗约 1.2 GB 流量。

## 常见问题

**页面显示已开启，但速度没变化？**
先看内核有没有 htb：

```sh
ls /sys/module/sch_htb || opkg install kmod-sched-core
tc qdisc show dev br-lan        # 应看到 htb 1: default 0x20
tc filter show dev br-lan       # 应有 5 条 flowid 1:30
logread | grep nolag            # 有无 ERROR / WARN
```

**换固件后配置被覆盖？**
`/etc/config/nolag` 在 `conffiles` 里，opkg 升级会保留你的修改，并把新版放到 `/etc/config/nolag-opkg` 供比对。

**为什么不用 SQM / sqm-scripts？**
SQM 面向"整条链路限速 + 单一队列"，本插件在它之上多做了**按包特征分优先级**，并且把"只填一个总数、其余自动推导"和双向测速做进了一个页面。两者定位不同，也可以关掉本插件只用 SQM。

## License

GPL-2.0-only，见 [LICENSE](LICENSE)。

随包分发的第三方组件：`tc`（iproute2，GPL-2.0）、`libmnl`（LGPL-2.1）、Apache ECharts（Apache-2.0）。
