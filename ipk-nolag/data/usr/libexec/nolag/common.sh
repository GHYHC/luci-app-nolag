#!/bin/sh
# nolag 共享函数库
# 由 /etc/init.d/nolag 与 /usr/libexec/nolag/{status,interfaces} 引用

TC_FALLBACK=/usr/libexec/nolag/tc
IF_DEFAULT=br-lan

# 找可用的 tc：
#   1) 系统自带的优先（用户装过 iproute2 / tc-full 时，版本和本机内核最匹配）
#   2) 否则用包内自带的（构建时按架构装入，脱机、全新系统也能直接用）
# 内置 tc 先用 -V 探一次：x86_64 那份是 musl 动态链接，极小概率撞上 glibc 版
# OpenWrt 或砍掉 loader 的精简系统。探不通就记条日志，但仍把路径交回去——
# 直接返回 1 会让调用方以为"没装 tc"，实际是装了跑不起来，报错会误导排查。
find_tc() {
	local c
	for c in /usr/sbin/tc /sbin/tc /usr/bin/tc /bin/tc; do
		[ -x "$c" ] && { echo "$c"; return 0; }
	done
	c=$(command -v tc 2>/dev/null)
	[ -n "$c" ] && { echo "$c"; return 0; }

	[ -x "$TC_FALLBACK" ] || return 1
	if ! "$TC_FALLBACK" -V >/dev/null 2>&1; then
		logger -t nolag "内置 tc 无法运行：缺 musl 动态链接器（glibc 系统）或依赖库，建议安装 iproute2-tc" 2>/dev/null
	fi
	echo "$TC_FALLBACK"
}

cfg() {
	local v
	v=$(uci -q get "nolag.@nolag[0].$1")
	[ -n "$v" ] || v="$2"
	echo "$v"
}

# 取某个网络接口绑定的设备名；多设备时取第一个，并去掉 vlan 后缀
iface_dev() {
	local d
	d=$(uci -q get "network.$1.device")
	[ -n "$d" ] || d=$(uci -q get "network.$1.ifname")
	set -- $d
	echo "${1%%.*}"
}

# 虚拟/隧道/回环接口，不参与自动选择
is_virtual() {
	case "$1" in
		''|lo|dummy*|ifb-*|pppoe-*|ppp*|tun*|tap*|wg*|sit*|gre*|ip6gre*|ip6tnl*|tunl*|vti*|xfrm*|nlmon*|teql*|veth*|docker*|virbr*|bond*|erspan*)
			return 0;;
	esac
	return 1
}

# 自动挑选最适合整形的接口（下行方向）
#   1) 用户在页面显式指定且设备存在         -> 尊重用户
#   2) br-lan（LAN 网桥，有线无线汇聚点）    -> 首选
#   3) 其它非 WAN 网桥 br-*
#   4) /etc/config/network 里 lan 绑定的设备
#   5) 任一非 WAN 的以太网口
# 找不到时返回非 0
detect_ifname() {
	local sel dev cand wd

	sel=$(uci -q get nolag.@nolag[0].ifname)

	if [ -n "$sel" ] && [ "$sel" != "auto" ] && [ -e "/sys/class/net/$sel" ]; then
		echo "$sel"
		return 0
	fi

	if [ -e /sys/class/net/br-lan ]; then
		echo br-lan
		return 0
	fi

	for dev in /sys/class/net/br-*; do
		[ -e "$dev" ] || continue
		cand=${dev##*/}
		case "$cand" in br-wan*) continue;; esac
		echo "$cand"
		return 0
	done

	cand=$(iface_dev lan)
	if [ -n "$cand" ] && [ -e "/sys/class/net/$cand" ] && ! is_virtual "$cand"; then
		echo "$cand"
		return 0
	fi

	wd=$(iface_dev wan)
	for dev in /sys/class/net/*; do
		[ -e "$dev" ] || continue
		cand=${dev##*/}
		case "$cand" in eth*) ;; *) continue;; esac
		case "$cand" in *.*) continue;; esac
		[ "$cand" = "$wd" ] && continue
		echo "$cand"
		return 0
	done

	return 1
}

# 开机时等目标接口就绪（纯路由模式没有 br-lan，最多等 10 秒）
wait_iface() {
	local target i
	target=$(cfg ifname "$IF_DEFAULT")
	case "$target" in
		auto|'') target=br-lan;;
	esac
	i=0
	while [ ! -e "/sys/class/net/$target" ] && [ $i -lt 10 ]; do
		sleep 1
		i=$((i+1))
	done
}

# 找上行整形的出口设备：数据包真正从哪个口出网，就在哪里排队
#   1) 页面手动指定且存在                    -> 尊重用户
#   2) wan 逻辑接口的 L3 设备（PPPoE 时是 pppoe-wan，DHCP/静态时是 eth0）
#   3) /etc/config/network 里 wan 绑定的设备
#   4) 兜底 eth0
# 找不到返回非 0
detect_wan() {
	local sel dev

	sel=$(uci -q get nolag.@nolag[0].wan_ifname)
	if [ -n "$sel" ] && [ "$sel" != "auto" ] && [ -e "/sys/class/net/$sel" ]; then
		echo "$sel"
		return 0
	fi

	# PPPoE 拨号时 wan 的 device 是物理口（eth0），真正发数据的是 pppoe-wan
	if command -v ubus >/dev/null 2>&1; then
		dev=$(ubus call network.interface.wan status 2>/dev/null | jsonfilter -e '@.l3_device' 2>/dev/null)
		[ -n "$dev" ] || dev=$(ubus call network.interface.wan status 2>/dev/null \
			| sed -n 's/.*"l3_device"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)
		if [ -n "$dev" ] && [ -e "/sys/class/net/$dev" ]; then
			echo "$dev"
			return 0
		fi
	fi

	dev=$(iface_dev wan)
	if [ -n "$dev" ] && [ -e "/sys/class/net/$dev" ]; then
		echo "$dev"
		return 0
	fi

	[ -e /sys/class/net/eth0 ] && { echo eth0; return 0; }

	return 1
}

# WAN 配的是 PPPoE、但此刻只有物理口可用（= 拨号还没通）时返回 0。
#
# 判据故意做得很简单：proto 是 pppoe 的情况下，正确的出口永远是 ppp/pppoe-*，
# 物理口（eth0）只在拨号没起来时才会被 detect_wan 选中。所以"探测结果 == 物理口"
# 本身就是"还没拨通"的证据，不需要再去猜 l3_device 或数 ppp 设备——
# 重拨瞬间 pppoe-wan 往往还在、ubus 已经空了，用设备存在性判断会漏。
#
# 这时往物理口下发是错的：数据真正从 pppoe-wan 出网，物理口那份既匹配不到流量、
# 也永远没人来清，一直挂着，等用户把上行上限改大，它仍按旧值卡 —— 表现就是"改了没效果"。
# 所以这一轮不下发，交给 hotplug 的「接口 wan 上线」再补。
wan_pppoe_down() {
	local proto
	proto=$(uci -q get network.wan.proto)
	case "$proto" in
		pppoe|pppoe-*) return 0;;
	esac
	return 1
}

# 由「总上限」推导三档配比，上下行共用同一套比例（只有这一个公式，页面不再让用户改）
#   rt     实时类（UDP 小包：游戏/语音/DNS）保障（htb 的 rate）
#   ceil   实时类峰值（htb 的 ceil，空闲时能借到的上限）
#   normal 普通类 = 总数 - 实时类（大流量，兜底吃满整条线）
#
# rate 和 ceil 必须各夹一次，只夹 rate 会出问题：
#   ceil 原来算成 rate x 倍数，而 rate 被绝对值封顶（40/60M），倍数却照乘，
#   于是峰值随带宽变化跑偏——100M~500M 时正好占总带宽 50%，10M 时 100%。
#   极端情况下那条"只占 5% 保障"的语音类握着半条线的借用权，会把普通流量挤掉。
#   正确做法：峰值同时受"总带宽百分比"约束，跟带宽成正比而不是跟倍数走。
#   balanced   均衡：保障 5%（最多 40M）、峰值最多 12% 总带宽（默认，下载与游戏兼顾）
#   aggressive 激进：保障 10%（最多 60M）、峰值最多 20% 总带宽（多人语音、直播、远程桌面）
# 用法: shape_rates <总数> [模式]    输出: "total normal rt ceil"
shape_rates() {
	awk -v t="$1" -v m="${2:-balanced}" 'BEGIN{
		if (m == "aggressive") { p = 0.10; cap = 60; k = 5; c = 0.20 }
		else                   { p = 0.05; cap = 40; k = 3; c = 0.12 }
		if (t < 1) t = 1

		# 保障：占比 p，绝对上限 cap，且不超过总数的 1/4（留够普通类的兜底空间）
		rt = int(t * p + 0.5)
		if (rt < 2) rt = 2
		if (rt > cap) rt = cap
		if (rt > int(t / 4)) rt = int(t / 4)
		if (rt < 1) rt = 1

		n = t - rt
		if (n < 1) n = 1

		# 峰值：保障的 k 倍 与 总带宽的 c 取小，但不低于 2 倍保障（否则借不动）
		ce = rt * k
		lim = int(t * c + 0.5)
		if (ce > lim) ce = lim
		if (ce < rt * 2) ce = rt * 2
		if (ce > t) ce = t

		printf "%d %d %d %d", t, n, rt, ce
	}'
}
