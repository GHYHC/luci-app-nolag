'use strict';
'require view';
'require fs';
'require uci';
'require poll';
'require ui';

var STATUS_CMD = '/usr/libexec/nolag/status';
var IFACES_CMD = '/usr/libexec/nolag/interfaces';
var SPEEDTEST_CMD = '/usr/libexec/nolag/speedtest';
var RATES_CMD = '/usr/libexec/nolag/rates';
var SAVE_CMD = '/usr/libexec/nolag/savecfg';
var SVC = '/etc/init.d/nolag';
var ECHARTS_URL = '/luci-static/resources/nolag/echarts.min.js';

var HIST_N = 40;        /* 曲线缓冲点数 */
var POLL_SEC = 3;       /* 采样间隔，40 x 3s = 2 分钟 */

var IF_TYPES = {
	bridge:   [ '网桥', 0 ],
	ethernet: [ '以太网', 1 ],
	vlan:     [ 'VLAN 子接口', 2 ],
	other:    [ '其它', 3 ]
};

/* ---------- 样式 ---------- */
var CSS = [
'.nl-wrap{max-width:100%}',
'.nl-head{margin:0 0 14px}',
'.nl-head h2{margin:0;font-size:20px;font-weight:600;line-height:1.35;color:var(--text-color,#1f2937)}',
'.nl-head .nl-head-sub{margin-top:3px;font-size:13px;font-weight:400;line-height:1.5;color:var(--text-color-medium,#6b7280)}',
'.nl-card{margin:0 0 12px;padding:15px 18px;border-radius:10px;border:1px solid var(--border-color-low,#e5e8ec);background:var(--background-color-high,#fff)}',

/* 顶部状态行 */
'.nl-top{display:flex;align-items:flex-start;gap:14px}',
'.nl-top-text{flex:1 1 auto;min-width:0}',
'.nl-dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#9aa4b2;box-shadow:0 0 0 3px rgba(154,164,178,.16);margin-right:8px;vertical-align:1px}',
'.nl-dot.ok{background:#22a06b;box-shadow:0 0 0 3px rgba(34,160,107,.16)}',
'.nl-dot.err{background:#d93f3f;box-shadow:0 0 0 3px rgba(217,63,63,.16)}',
'.nl-title{font-size:16px;font-weight:600;line-height:1.4;color:var(--text-color,#1f2937)}',
'.nl-sub{font-size:13px;line-height:1.5;color:var(--text-color-medium,#6b7280);margin-top:3px}',
'.nl-lat{display:inline-block;margin-left:11px;padding-left:11px;border-left:1px solid var(--border-color-low,#e6eaf0);font-variant-numeric:tabular-nums;white-space:nowrap}',
'.nl-lat.g{color:#18a058}',
'.nl-lat.y{color:#c98a00}',
'.nl-lat.r{color:#d93f3f}',
'.nl-lat.n{color:#9aa4b2}',


/* 开关 */
'.nl-sw{position:relative;flex:0 0 auto;width:46px;height:26px;margin-top:1px}',
'.nl-sw input{position:absolute;top:0;left:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer;z-index:2}',
'.nl-sw i{position:absolute;top:0;left:0;width:100%;height:100%;border-radius:13px;background:#c6ccd6;transition:background .18s ease}',
'.nl-sw i:after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .18s ease}',
'.nl-sw input:checked+i{background:#22a06b}',
'.nl-sw input:checked+i:after{transform:translateX(20px)}',
'.nl-sw input:disabled+i{opacity:.5}',

/* 读数 + 曲线 */
'.nl-readout{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin:16px 0 8px}',
'.nl-big{font-size:32px;font-weight:600;line-height:1.1;letter-spacing:-.6px;color:var(--text-color,#1f2937)}',
'.nl-big .nl-unit{font-size:13px;font-weight:400;letter-spacing:0;color:var(--text-color-medium,#6b7280);margin-left:6px}',
'.nl-readout-r{font-size:12px;color:var(--text-color-medium,#6b7280);text-align:right}',
'.nl-readout-r b{font-size:13px;font-weight:600;color:var(--text-color,#1f2937)}',
'.nl-chart{position:relative;height:154px;margin:2px 0 0}',
'.nl-ec{position:absolute;inset:0}',
'.nl-chart .nl-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--text-color-medium,#9aa4b2);pointer-events:none}',
'.nl-legend{display:flex;align-items:center;flex-wrap:wrap;gap:6px 16px;margin-top:6px;font-size:12px;color:var(--text-color-medium,#6b7280)}',
'.nl-lg{display:inline-flex;align-items:center;gap:5px;cursor:pointer;user-select:none;transition:opacity .15s}',
'.nl-lg:hover{opacity:.72}',
'.nl-lg.off{opacity:.38}',
'.nl-lg.off i{background:#c3cbd8}',
'.nl-lg i{width:8px;height:8px;border-radius:2px;background:#2f7df6}',
'.nl-lg i.g{background:#22a06b}',
'.nl-legend .nl-meta{margin-left:auto}',
'.nl-lg-u{color:#9aa4b2;font-size:11px}',

/* 一键优化横条 */
'.nl-strip{display:flex;align-items:center;gap:10px 22px;flex-wrap:wrap}',
'.nl-strip-text{flex:1 1 240px;min-width:0}',
'.nl-strip-act{display:flex;align-items:center;gap:14px;flex-wrap:wrap}',
'.nl-btn{font-size:15px !important;padding:9px 22px !important}',
'.nl-prog{display:none;height:6px;border-radius:3px;background:var(--background-color-medium,#eef1f4);overflow:hidden;margin:12px 0 0;width:100%}',
'.nl-prog.on{display:block}',
'.nl-prog i{display:block;height:100%;width:0;background:#2f7df6;transition:width .35s ease}',
'.nl-msg{font-size:13px;line-height:1.5;color:var(--text-color-medium,#6b7280);margin-top:8px}',
'.nl-msg:empty{display:none}',
'.nl-msg b{color:#22a06b}',
'.nl-msg em{color:#d93f3f;font-style:normal}',
'.nl-tip{font-size:12px;line-height:1.55;color:var(--text-color-medium,#9aa4b2)}',

/* 自作提示条：底部居中深色胶囊，2.6 秒自己淡出 */
'.nl-toast{position:fixed;left:50%;bottom:36px;z-index:99999;display:flex;align-items:center;gap:9px;max-width:min(86vw,460px);padding:10px 17px 10px 14px;border-radius:11px;background:#232c3a;color:#fff;font-size:13.5px;line-height:1.45;box-shadow:0 10px 30px rgba(16,24,40,.24);opacity:0;transform:translate(-50%,12px);transition:opacity .22s ease,transform .22s ease;pointer-events:none}',
'.nl-toast.in{opacity:1;transform:translate(-50%,0)}',
'.nl-toast .nl-ico{position:relative;flex:0 0 auto;width:17px;height:17px;border-radius:50%;background:#22a06b}',
'.nl-toast .nl-ico:after{content:"";position:absolute;left:5.5px;top:3.5px;width:4px;height:8px;border:1.8px solid #fff;border-top:0;border-left:0;transform:rotate(42deg)}',
'.nl-toast.err .nl-ico{background:#e5484d}',
'.nl-toast.err .nl-ico:after{content:"!";left:0;top:0;width:17px;height:17px;border:0;transform:none;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;line-height:1}',

/* 高级设置：折叠卡片 */
'.nl-adv{margin:0 0 12px}',
'.nl-adv>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;padding:13px 18px;font-size:14px;font-weight:600;color:var(--text-color,#1f2937);background:var(--background-color-high,#fff);border:1px solid var(--border-color-low,#e5e8ec);border-radius:10px;outline:none;transition:background .15s ease}',
'.nl-adv>summary::-webkit-details-marker{display:none}',
'.nl-adv>summary:after{content:"";margin-left:auto;width:7px;height:7px;border-right:1.7px solid currentColor;border-bottom:1.7px solid currentColor;transform:rotate(45deg);opacity:.45;transition:transform .18s ease}',
'.nl-adv[open]>summary{border-radius:10px 10px 0 0;border-bottom-color:transparent;background:var(--background-color-high,#fff)}',
'.nl-adv[open]>summary:after{transform:rotate(-135deg)}',
'.nl-adv-b{border:1px solid var(--border-color-low,#e5e8ec);border-top:0;border-radius:0 0 10px 10px;background:var(--background-color-high,#fff);padding:14px 18px 16px}',

/* 接口行 */
'.nl-sel{min-width:270px;max-width:100%;padding:8px 10px;border-radius:8px;border:1px solid var(--border-color-low,#dfe3e9);background:var(--background-color-high,#fff);font-size:13.5px;line-height:1.4;color:var(--text-color,#1f2937);outline:none}',
'.nl-sel:focus{border-color:#2f7df6;box-shadow:0 0 0 3px rgba(47,125,246,.12)}',
'.nl-sw-s{width:40px;height:23px;margin-top:0}',
'.nl-sw-s i{border-radius:12px}',
'.nl-sw-s i:after{width:17px;height:17px}',
'.nl-sw-s input:checked+i:after{transform:translateX(17px)}',

/* 高级设置：上下行两块面板 */
'.nl-panes{display:grid;gap:12px;margin-top:12px}',
'@media(min-width:820px){.nl-panes{grid-template-columns:1fr 1fr;align-items:start}}',
'.nl-pane{padding:14px 16px 14px;border-radius:11px;background:var(--background-color-medium,#f6f7f9);border:1px solid transparent;transition:opacity .2s ease,border-color .15s ease,background .15s ease}',
'.nl-pane:focus-within{background:var(--background-color-high,#fff);border-color:#b9cdf3;box-shadow:0 0 0 3px rgba(47,125,246,.09)}',
'.nl-pane.off{opacity:.55}',
'.nl-pane.bad{background:#fdf3f3;border-color:#f0c4c4}',
'.nl-pane-h{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:23px}',
'.nl-pane-t{font-size:13px;font-weight:600;color:#39445a}',
'.nl-pane-tag{font-size:10.5px;font-weight:600;color:#8a94a3;background:rgba(138,148,163,.12);padding:1px 6px;border-radius:5px}',
'.nl-pane-in{display:flex;align-items:baseline;gap:6px;margin-top:4px}',
'.nl-pane-u{font-size:12px;color:#9aa4b2}',
'.nl-pane-d{margin-top:3px;font-size:11.5px;line-height:1.5;color:#9aa4b2}',
'.nl-pane.bad .nl-pane-d{color:#c0392b}',
'.nl-pane input{flex:0 0 auto;width:auto;max-width:100%;min-width:0;margin:0;padding:0;border:0;background:none;font-size:27px;font-weight:600;line-height:1.2;letter-spacing:-.4px;color:#1f2937;outline:none;box-shadow:none;-moz-appearance:textfield}',
'.nl-pane input::-webkit-outer-spin-button,.nl-pane input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}',
'.nl-bands{margin-top:12px;display:grid;gap:7px}',
'.nl-band-note{margin-top:9px;font-size:11px;line-height:1.5;color:#a6adb8}',
'.nl-band{display:flex;align-items:center;gap:9px}',
'.nl-band-k{flex:0 0 28px;font-size:11px;color:#8a94a3}',
'.nl-band-t{position:relative;flex:1 1 auto;height:7px;border-radius:4px;background:var(--border-color-low,#e6eaf0);overflow:hidden}',
'.nl-band-f{position:absolute;left:0;top:0;bottom:0;border-radius:4px}',
'.nl-band-f.p{background:linear-gradient(90deg,#5b9bf9,#2f7df6)}',
'.nl-band-f.r{background:#22a06b}',
'.nl-band-c{position:absolute;top:0;bottom:0}',
'.nl-band-c.p{background:repeating-linear-gradient(135deg,rgba(47,125,246,.26) 0 3px,transparent 3px 7px)}',
'.nl-band-c.r{background:repeating-linear-gradient(135deg,rgba(34,160,107,.30) 0 3px,transparent 3px 7px)}',
'.nl-band-v{flex:0 0 auto;min-width:62px;text-align:right;font-size:11.5px;font-variant-numeric:tabular-nums;color:#5b6472}',
'.nl-band-off{height:7px;border-radius:4px;background:var(--border-color-low,#e6eaf0);font-size:11px;line-height:7px;color:#9aa4b2;text-indent:6px;overflow:hidden}',
'.nl-opt{margin-top:12px;display:grid;gap:8px}',
'.nl-opt-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:9px 14px;border-radius:9px;background:var(--background-color-medium,#f6f7f9)}',
'.nl-opt-k{flex:0 0 auto;min-width:58px;font-size:12.5px;font-weight:600;color:#39445a}',
'.nl-opt-h{flex:1 1 180px;font-size:11.5px;line-height:1.5;color:#9aa4b2}',
'.nl-seg{display:inline-flex;flex:0 0 auto;padding:2px;border-radius:8px;background:var(--border-color-low,#e6eaf0)}',
'.nl-seg button{padding:4px 15px;border:0;border-radius:6px;background:none;font-size:12.5px;line-height:1.5;color:#5b6472;cursor:pointer;transition:background .15s ease,color .15s ease}',
'.nl-seg button.on{background:var(--background-color-high,#fff);color:#1f2937;font-weight:600;box-shadow:0 1px 3px rgba(16,24,40,.13)}',

/* 按钮 */
'.nl-act{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:18px;padding-top:14px;border-top:1px solid var(--border-color-low,#eef1f4)}',
'.nl-act .nl-tip{margin-right:auto}',
'.nl-b2{border:1px solid var(--border-color-low,#dfe3e9) !important;background:var(--background-color-high,#fff) !important;color:#39445a !important;border-radius:8px !important;padding:8px 16px !important;font-size:13.5px !important;line-height:1.4 !important;box-shadow:none !important;min-width:0 !important}',
'.nl-b2:hover{border-color:#b9c3d1 !important;background:#fafbfc !important}',
'.nl-b2.primary{background:#2f7df6 !important;border-color:#2f7df6 !important;color:#fff !important}',
'.nl-b2.primary:hover{background:#1f6ae8 !important;border-color:#1f6ae8 !important}',
'.nl-b2[disabled]{opacity:.55}',

'.nl-wrap .cbi-page-actions{display:none !important}',
'@media (max-width:560px){',
'.nl-big{font-size:26px}.nl-chart{height:110px}',
'.nl-sel{min-width:0;width:100%}',
'.nl-act .nl-tip{margin-right:0;width:100%;order:-1}',
'}'
].join('');

/* ---------- 小工具 ---------- */
function fmtRate(bps) {
	if (bps === null || bps === undefined)
		return '—';
	if (bps >= 1e9)
		return '%.2f'.format(bps / 1e9);
	if (bps >= 1e6)
		return '%.0f'.format(bps / 1e6);
	return '%.1f'.format(bps / 1e3);
}

function unitOf(bps) {
	if (bps === null || bps === undefined)
		return '';
	return bps >= 1e9 ? 'Gbps' : (bps >= 1e6 ? 'Mbps' : 'Kbps');
}

/* 游戏语音右轴：只留 0 / 中 / 顶 三个刻度，峰值很小也要有起伏 */
function niceRtMax(v) {
	var steps = [ 0.5, 1, 2, 3, 5, 10, 20, 30, 50, 100, 200 ];
	var need = Math.max(v * 1.35, 0.6);
	for (var i = 0; i < steps.length; i++) {
		if (steps[i] * 2 >= need)
			return steps[i] * 2;
	}
	return 400;
}

/* 纵轴上限：拆成 4 格，每格取整数步长，刻度才等距又不会出现 2.5 这种 */
function niceMax(v) {
	if (!(v > 0))
		return 4;

	var raw = v / 4;
	var p = Math.pow(10, Math.floor(Math.log10(raw)));
	var n = raw / p;
	var mults = [ 1, 2, 3, 4, 5, 6, 8, 10 ];
	var m = 10;

	for (var i = 0; i < mults.length; i++) {
		if (n <= mults[i]) {
			m = mults[i];
			break;
		}
	}

	var step = m * p;
	if (step < 1)
		step = 1;

	return step * 4;
}

/* tc -j 输出里 a 是先、b 是后，两次快照间隔 1 秒 */
function htbPair(st) {
	var map = {};
	if (!st || !st.a || !st.b)
		return map;
	st.a.forEach(function(c) {
		if (c['class'] === 'htb')
			map[c.handle] = { a: c, b: null };
	});
	st.b.forEach(function(c) {
		if (c['class'] === 'htb' && map[c.handle])
			map[c.handle].b = c;
	});
	return map;
}

function orderIfaces(list) {
	return list.slice().sort(function(a, b) {
		if (a.recommend !== b.recommend)
			return a.recommend ? -1 : 1;
		var ra = IF_TYPES[a.type] ? IF_TYPES[a.type][1] : 9,
		    rb = IF_TYPES[b.type] ? IF_TYPES[b.type][1] : 9;
		if (ra !== rb)
			return ra - rb;
		return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
	});
}

return view.extend({
	callStatus: function() {
		return fs.exec(STATUS_CMD).then(function(res) {
			if (res.code !== 0)
				throw new Error(res.stderr || _('读取状态失败'));
			return JSON.parse(res.stdout);
		});
	},

	callIfaces: function() {
		return fs.exec(IFACES_CMD).then(function(res) {
			if (res.code !== 0)
				throw new Error(res.stderr || _('读取接口失败'));
			return JSON.parse(res.stdout || '[]');
		}).then(orderIfaces);
	},

	load: function() {
		return Promise.all([
			uci.load('nolag'),
			this.callStatus().catch(function() { return null; }),
			this.callIfaces().catch(function() { return []; })
		]);
	},

	/* ---------- 提示条（不用 LuCI 那条通栏横幅） ---------- */
	toast: function(msg, type) {
		var old = document.getElementById('nl-toast');
		if (old && old.parentNode)
			old.parentNode.removeChild(old);

		var el = E('div', { 'class': 'nl-toast' + (type === 'danger' ? ' err' : '') }, [
			E('span', { 'class': 'nl-ico' }),
			E('span', {}, msg)
		]);
		el.id = 'nl-toast';
		document.body.appendChild(el);

		window.setTimeout(function() { el.classList.add('in'); }, 16);

		window.clearTimeout(this._toastT);
		this._toastT = window.setTimeout(function() {
			el.classList.remove('in');
			window.setTimeout(function() {
				if (el.parentNode)
					el.parentNode.removeChild(el);
			}, 260);
		}, 2600);
	},

	/* ---------- 曲线：ECharts 精简构建（line + grid + tooltip + markLine + canvas） ---------- */
	loadEcharts: function() {
		if (this._ecPromise)
			return this._ecPromise;

		if (window.echarts && window.echarts.init) {
			this._ecPromise = Promise.resolve(window.echarts);
			return this._ecPromise;
		}

		this._ecPromise = new Promise(function(resolve, reject) {
			var s = document.createElement('script');
			s.src = ECHARTS_URL;
			s.async = true;
			s.onload = function() {
				if (window.echarts && window.echarts.init)
					resolve(window.echarts);
				else
					reject(new Error('echarts missing'));
			};
			s.onerror = function() { reject(new Error('echarts load error')); };
			document.head.appendChild(s);
		});

		return this._ecPromise;
	},

	/* 元素还没挂进 DOM 时宽度是 0，ECharts 会画成一片空白，所以等有宽度再 init */
	initChart: function(attempt) {
		var view = this, el = this._ecEl;
		if (!el || this._ec)
			return;

		if (!el.offsetWidth) {
			if ((attempt || 0) < 25)
				window.setTimeout(function() { view.initChart((attempt || 0) + 1); }, 80);
			return;
		}

		this.loadEcharts().then(function(ec) {
			if (view._ec)
				return;

			view._bg = (function(node) {
				while (node && node.nodeType === 1) {
					var c = getComputedStyle(node).backgroundColor;
					if (c && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)')
						return c;
					node = node.parentNode;
				}
				return '#fff';
			})(el);

			view._ec = ec.init(el, null, { renderer: 'canvas' });
			view._ec.setOption(view.chartOption());
			view.drawChart();

			// 图表自己处理了选中状态，这里只负责把页面图例和记忆同步过来
			view._ec.on('legendselectchanged', function(ev) {
				view.syncLegend(ev.selected);
			});

			var resize = function() { if (view._ec) view._ec.resize(); };
			if (window.ResizeObserver) {
				view._ro = new ResizeObserver(resize);
				view._ro.observe(el);
			}
			else {
				window.addEventListener('resize', resize);
			}
		}).catch(function() {
			if (view._emptyEl)
				view._emptyEl.textContent = _('图表加载失败，刷新页面重试');
		});
	},

	chartOption: function() {
		var view = this;

		// 序列名只在这里定一次，图例开关（dispatchAction）要按名字找序列，两边必须一致
		this._names = [ _('普通下行'), _('游戏语音') ];

		var sel = {};
		sel[this._names[0]] = !(this._hidden && this._hidden[0]);
		sel[this._names[1]] = !(this._hidden && this._hidden[1]);

		return {
			animation: false,
			grid: { left: 2, right: 10, top: 14, bottom: 6, containLabel: true },
			// 用 ECharts 自带的图例组件做开关，只把它的显示关掉（样式仍用页面里的 HTML 图例）
			legend: {
				show: false,
				data: this._names,
				selected: sel
			},
			tooltip: {
				trigger: 'axis',
				backgroundColor: 'rgba(35,44,58,.94)',
				borderWidth: 0,
				borderRadius: 8,
				padding: [ 7, 11 ],
				extraCssText: 'box-shadow:0 6px 18px rgba(16,24,40,.18);',
				textStyle: { color: '#fff', fontSize: 12 },
				axisPointer: { type: 'line', lineStyle: { color: 'rgba(47,125,246,.4)', width: 1 } },
				formatter: function(ps) {
					var out = [];
					var hide = view._hidden || {};
					ps.forEach(function(p) {
						if (p.value === null || p.value === undefined || p.seriesIndex > 1 || hide[p.seriesIndex])
							return;
						out.push('<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:' +
							p.color + ';margin-right:6px"></span>' + p.seriesName + ' ' +
							Number(p.value).toFixed(1) + ' Mbps');
					});
					return out.join('<br/>');
				}
			},
			xAxis: {
				type: 'category',
				boundaryGap: false,
				data: [],
				axisLine: { show: false },
				axisTick: { show: false },
				axisLabel: { show: false }
			},
			yAxis: [
				{
					type: 'value',
					// min 写死 0：左轴的序列被图例关掉后，没有数据范围可算的轴会被 ECharts 整根收掉，
					// 卡片会空一块。给了确定的上下限，刻度和网格就一直挂着。
					min: 0,
					max: 10,
					splitNumber: 4,
					axisLine: { show: false },
					axisTick: { show: false },
					axisLabel: {
						color: '#9aa4b2',
						fontSize: 10,
						margin: 8,
						// 单位统一是 Mbps，混着 G 会让人误读；0 刻度省掉，免得贴着图例
						formatter: function(v) { return v === 0 ? '' : Math.round(v); }
					},
					splitLine: { lineStyle: { color: 'rgba(128,140,160,.22)', type: [ 3, 4 ] } }
				},
				{
					// 游戏语音单独一根右轴：它通常只有几 Mbps，跟 800 多 Mbps 共轴会被压成一条贴底的线
					type: 'value',
					position: 'right',
					min: 0,
					max: 1,
					splitNumber: 2,
					axisLine: { show: false },
					axisTick: { show: false },
					axisLabel: {
						color: '#22a06b',
						fontSize: 9,
						margin: 6,
						formatter: function(v) {
							if (v === 0) return '0';
							return v < 10 ? String(Math.round(v * 10) / 10) : String(Math.round(v));
						}
					},
					splitLine: { show: false }
				}
			],
			series: [
				{
					name: this._names[0],
					type: 'line',
					data: [],
					symbol: 'none',
					smooth: false,
					lineStyle: { width: 2, color: '#2f7df6' },
					areaStyle: {
						color: {
							type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
							colorStops: [
								{ offset: 0, color: 'rgba(47,125,246,.32)' },
								{ offset: 1, color: 'rgba(47,125,246,.02)' }
							]
						}
					}
				},
				{
					name: this._names[1],
					type: 'line',
					yAxisIndex: 1,
					data: [],
					symbol: 'none',
					smooth: false,
					lineStyle: { width: 2, color: '#22a06b' }
				},
				{
					// 单开一条没有数据的序列放上限虚线：这样隐藏“普通下行”时虚线还在
					name: 'cap',
					type: 'line',
					data: [],
					silent: true,
					lineStyle: { opacity: 0 },
					markLine: {
						silent: true,
						symbol: [ 'none', 'none' ],
						label: {
							show: true,
							position: 'insideEndTop',
							formatter: _('上限 {c}'),
							color: '#b07d00',
							fontSize: 10,
							padding: [ 1, 3 ],
							backgroundColor: this._bg || '#fff'
						},
						lineStyle: { color: '#e0a800', type: 'dashed', width: 1 },
						data: []
					}
				}
			]
		};
	},

	/* 图例点击：直接下发 ECharts 自带的图例开关，隐藏/恢复由图表自己算 */
	legendItem: function(idx, cls, kids) {
		var view = this;
		var el = E('span', { 'class': cls, 'title': _('点击隐藏或显示') }, kids);

		if (this._hidden && this._hidden[idx])
			el.classList.add('off');

		this._lgEls = this._lgEls || [];
		this._lgEls[idx] = el;

		el.addEventListener('click', function() {
			if (view._ec && view._names) {
				view._ec.dispatchAction({ type: 'legendToggleSelect', name: view._names[idx] });
				return;
			}
			// 图表还没初始化（脚本还在加载）时先记账，等初始化时按记录回填
			view._hidden = view._hidden || {};
			view._hidden[idx] = !view._hidden[idx];
			el.classList.toggle('off', !!view._hidden[idx]);
			view.saveHidden();
		});

		return el;
	},

	/* 图例状态变化后：同步页面图例样式、记忆到 localStorage、空态提示 */
	syncLegend: function(selected) {
		var hide = {};

		for (var i = 0; i < 2; i++) {
			var on = !selected || selected[this._names[i]] !== false;
			if (!on)
				hide[i] = true;
			if (this._lgEls && this._lgEls[i])
				this._lgEls[i].classList.toggle('off', !on);
		}

		this._hidden = hide;
		this.saveHidden();
		this.updateEmpty();

		// 两个都关掉时把悬停提示收掉，不然它会一直停在最后一次的内容上
		if (hide[0] && hide[1] && this._ec)
			this._ec.dispatchAction({ type: 'hideTip' });
	},

	saveHidden: function() {
		try {
			window.localStorage.setItem('nolag.hide', JSON.stringify(this._hidden || {}));
		} catch (e) {}
	},

	showEmpty: function(on) {
		if (this._emptyEl)
			this._emptyEl.style.display = on ? 'flex' : 'none';
	},

	/* 空态提示：没采到数据时提示采集，两个指标都被关掉时提示怎么恢复 */
	updateEmpty: function() {
		var hide = this._hidden || {};

		if (hide[0] && hide[1]) {
			this._emptyEl.textContent = _('两个指标都关掉了，点图例可以恢复');
			this.showEmpty(true);
			return;
		}

		this._emptyEl.textContent = _('正在采集速率…');
		this.showEmpty((this._hist || []).length < 2);
	},

	drawChart: function() {
		if (!this._ec)
			return;

		var hist = this._hist || [];
		var cap = this._cap || 0;

		var total = [], rt = [], peak = 0, rtSum = 0;

		for (var j = 0; j < hist.length; j++) {
			var v = hist[j].n + hist[j].g;
			total.push(v);
			rt.push(hist[j].g);
			rtSum += hist[j].g;
			if (v > peak)
				peak = v;
		}

		var yMax = niceMax(Math.max(peak * 1.25, 4));

		var rtPeak = 0;
		for (var k = 0; k < rt.length; k++) {
			if (rt[k] > rtPeak)
				rtPeak = rt[k];
		}
		var rtMax = niceRtMax(rtPeak);

		// 采样点还没攒满时，x 轴就按已有长度铺满整宽，否则右边会留一大片空白
		var slots = Math.max(hist.length, 2);

		// 显示/隐藏交给图例组件，这里只管数据。轴上下限由我们自己算死，隐藏后纵轴不会跳。
		this._ec.setOption({
			xAxis: { data: new Array(slots).fill('') },
			yAxis: [ { min: 0, max: yMax }, { max: rtMax } ],
			series: [
				{ data: total },
				{ data: rt },
				{ markLine: { data: (cap > 0 && cap <= yMax) ? [ { yAxis: cap } ] : [] } }
			]
		});

		this.updateEmpty();

		if (this._meta) {
			var secs = hist.length * POLL_SEC;
			var win = secs >= 120 ? _('%d 分钟').format(Math.round(secs / 60))
			                      : _('%d 秒').format(secs);
			this._meta.textContent = _('最近 %s · 峰值 %.1f Mbps').format(win, peak);
		}
	},

	/* ---------- 状态卡 ---------- */
	renderState: function(st, push) {
		var refs = this._refs;
		if (!refs)
			return;

		var map = st ? htbPair(st) : {};
		var total  = map['1:1']  ? map['1:1'].b  : null,
		    normal = map['1:20'] ? map['1:20'].b : null,
		    real   = map['1:30'] ? map['1:30'].b : null;

		var live = 0, liveRt = 0, drops = 0;
		if (normal && map['1:20'].a && normal.stats)
			live = Math.max(0, normal.stats.bytes - map['1:20'].a.stats.bytes) * 8 / 1e6;
		if (real && map['1:30'].a && real.stats)
			liveRt = Math.max(0, real.stats.bytes - map['1:30'].a.stats.bytes) * 8 / 1e6;
		if (normal && map['1:20'].a && normal.stats)
			drops += Math.max(0, normal.stats.drops - map['1:20'].a.stats.drops);
		if (real && map['1:30'].a && real.stats)
			drops += Math.max(0, real.stats.drops - map['1:30'].a.stats.drops);

		this._cap = total ? total.rate * 8 / 1e6 : 0;

		var on = !!(st && st.enabled === true);
		var active = !!(st && st.active);

		refs.dot.className = 'nl-dot';
		refs.sw.checked = on;

		if (push && st && active) {
			this._hist.push({ n: live, g: liveRt });
			while (this._hist.length > HIST_N)
				this._hist.shift();
		}

		// 曲线画的是「普通 + 游戏语音」的合计，大数字也得是合计，否则两处对不上
		var liveAll = live + liveRt;

		if (liveAll >= 1000) {
			refs.now.textContent = '%.2f'.format(liveAll / 1000);
			refs.unit.textContent = 'Gbps';
		} else {
			refs.now.textContent = '%.1f'.format(liveAll);
			refs.unit.textContent = 'Mbps';
		}
		refs.cap.textContent = this._cap ? '%d'.format(Math.round(this._cap)) : '—';
		refs.foot.textContent = (liveRt >= 0.05)
			? _('游戏语音 %.1f Mbps · 丢包 %d').format(liveRt, drops)
			: _('游戏语音 无流量（不在游戏或通话时正常）· 丢包 %d').format(drops);

		if (!st) {
			refs.dot.className = 'nl-dot err';
			refs.title.textContent = _('读不到状态');
			refs.sub.textContent = _('服务可能没在运行，试试重启路由器');
		} else if (st.tc_missing) {
			refs.dot.className = 'nl-dot err';
			refs.title.textContent = _('缺少 tc 命令');
			refs.sub.textContent = _('限速无法生效，建议重新安装本插件');
		} else if (st.if_missing) {
			refs.dot.className = 'nl-dot err';
			refs.title.textContent = _('找不到可用网卡');
			refs.sub.textContent = _('请在高级设置里手动选一个接口');
		} else if (!on) {
			refs.title.textContent = _('防护已关闭');
			refs.sub.textContent = _('打开右侧开关就生效，其他都不用管');
		} else if (!active) {
			refs.dot.className = 'nl-dot err';
			refs.title.textContent = _('已开启，但规则没生效');
			refs.sub.textContent = _('%s 上找不到限速队列，把开关关掉再打开试试').format(st.ifname);
		} else {
			refs.dot.className = 'nl-dot ok';
			refs.title.textContent = _('防护中');

			// 上行开着就把两个方向的上限都报出来，省得用户还得进高级设置确认
			if (this._cap && st.up && st.up_total)
				refs.sub.textContent = _('下行 %d Mbps · 上行 %d Mbps · 接口 %s')
					.format(Math.round(this._cap), st.up_total, st.ifname);
			else if (this._cap)
				refs.sub.textContent = _('下行上限 %d Mbps · 接口 %s')
					.format(Math.round(this._cap), st.ifname);
			else
				refs.sub.textContent = _('接口 %s').format(st.ifname);

			if (st.up_cfg && !st.up)
				refs.sub.textContent += ' ' + _('（上行规则没生效，点开关重开试试）');
		}

		// 硬件分载开着时，包由交换机芯片直接转发，进不了 qdisc，
		// 限速会静默失效，但页面照样显示“防护中”——必须让用户看见。
		if (st.hw && refs.sub.textContent.indexOf('流量分载') < 0)
			refs.sub.textContent += ' ' + _('（硬件流量分载已开启，限速可能不生效）');

		this.renderLatency(st);
		this.drawChart();
	},

	/* 延迟：速率高不代表不卡，这个数字才是“防护有没有用”的直接证据。
	   三档配色按体感分：50 以内是绿的，100 以上说明排队已经很长了。 */
	renderLatency: function(st) {
		var el = this._refs && this._refs.lat;
		if (!el)
			return;

		var ms = parseInt(st.lat, 10) || 0;

		if (!ms) {
			el.className = 'nl-lat n';
			el.textContent = _('延迟 —');
			el.title = _('测不到外网延迟（目标不可达或被限速）');
			return;
		}

		// 单次样本会跳，做三点平滑，避免数字来回抖动
		var box = this._latBox || (this._latBox = []);
		box.push(ms);
		if (box.length > 3)
			box.shift();
		var avg = Math.round(box.reduce(function(a, b) { return a + b; }, 0) / box.length);

		var jit = parseInt(st.jit, 10) || 0;
		el.className = 'nl-lat ' + (avg < 60 ? 'g' : avg < 120 ? 'y' : 'r');
		el.textContent = _('延迟 %d ms').format(avg);
		el.title = jit ? _('最近波动 ±%d ms').format(jit) : '';
	},

	/* apply 之后顶栏那颗“未保存的配置”不会自己消失（服务端 uci changes 已空），手动收掉 */
	clearChangeBadge: function() {
		try {
			ui.hideIndicator('uci-changes');
		} catch (e) {}
		var el = document.querySelector('[data-indicator="uci-changes"]');
		if (el)
			el.textContent = '';
	},

	/* ---------- 开关：点一下直接生效 ---------- */
	toggleEnabled: function(on) {
		var view = this, refs = this._refs;

		refs.sw.disabled = true;
		refs.sub.textContent = _('正在应用…');

		uci.set('nolag', 'settings', 'enabled', on ? '1' : '0');

		return uci.save().then(function() {
			return uci.apply(10);
		}).then(function() {
			view.clearChangeBadge();
			return fs.exec(SVC, [ 'reload' ]);
		}).then(function() {
			return new Promise(function(r) { window.setTimeout(r, 1200); });
		}).then(function() {
			return view.callStatus();
		}).then(function(ns) {
			view.renderState(ns, false);
			refs.sw.disabled = false;
			view.toast(on ? _('防护已开启') : _('防护已关闭，不再限制任何流量'));
		}).catch(function(e) {
			refs.sw.checked = !on;
			refs.sw.disabled = false;
			refs.sub.textContent = e.message || _('操作失败');
			view.toast(e.message || _('操作失败'), 'danger');
		});
	},

	/* ---------- 测速 ---------- */
	resetTest: function(refs, msg) {
		refs.btn.disabled = false;
		refs.btn.textContent = _('重新测速');
		refs.prog.classList.remove('on');
		refs.msg.innerHTML = '';
		if (msg)
			refs.msg.appendChild(E('em', {}, msg));
	},

	applyResult: function(refs, st) {
		var view = this;

		refs.bar.style.width = '100%';
		refs.btn.disabled = false;
		refs.btn.textContent = _('重新测速');

		// 上行没测出结果（端点不可达）时，保持原来的上行配置不动
		var upOk = st.up_state === 'done' && st.up_total >= 5;

		// 同步到输入框，避免之后点“保存并应用”时用旧值把结果覆盖掉
		var sync = [ [ 'total_rate', st.total ] ];
		if (upOk)
			sync.push([ 'up_total_rate', st.up_total ]);

		sync.forEach(function(p) {
			var f = view._fields[p[0]];
			if (!f)
				return;
			f.input.value = String(p[1]);
			// 走一遍 input 事件，把输入框宽度按新数字重排一次
			f.input.dispatchEvent(new Event('input'));
		});

		if (upOk && view._upSw)
			view._upSw.checked = true;

		var kids = [ _('实测下行 '), E('b', {}, '%d Mbps'.format(st.mbps)) ];
		if (upOk)
			kids.push(_('、上行 '), E('b', {}, '%d Mbps'.format(st.up_mbps)));
		kids.push(_('，已配好上限 '), E('b', {}, '%d Mbps'.format(st.total)));
		if (upOk)
			kids.push(_(' / %d Mbps').format(st.up_total));
		kids.push(_('，正在应用…'));

		refs.msg.innerHTML = '';
		refs.msg.appendChild(E('span', {}, kids));

		uci.set('nolag', 'settings', 'total_rate', String(st.total));
		if (upOk) {
			uci.set('nolag', 'settings', 'up_total_rate', String(st.up_total));
			uci.set('nolag', 'settings', 'up_enabled', '1');
		}

		// 注意：uci.save() 只写入暂存区，必须 uci.apply() 才会提交到 /etc/config
		return uci.save().then(function() {
			return uci.apply(10);
		}).then(function() {
			view.clearChangeBadge();
			return fs.exec(SVC, [ 'reload' ]);
		}).then(function() {
			// 等服务重建完队列再读状态，否则会读到删除与重建之间的空档
			return new Promise(function(resolve) { window.setTimeout(resolve, 1600); });
		}).then(function() {
			return view.callStatus();
		}).then(function(ns) {
			view._refs.sw.checked = true;
			view.renderState(ns, true);
			view.calcPreview();

			refs.prog.classList.remove('on');
			refs.msg.innerHTML = '';

			var done = [ E('b', {}, '%d Mbps'.format(st.mbps)) ];
			if (upOk)
				done.push(_(' / '), E('b', {}, '%d Mbps'.format(st.up_mbps)));
			done.push(_(' 实测 → 上限 %d Mbps').format(st.total));
			if (upOk)
				done.push(' / %d Mbps'.format(st.up_total));
			done.push(_('，已生效'));

			refs.msg.appendChild(E('span', {}, done));
		}).catch(function(e) {
			refs.msg.innerHTML = '';
			refs.msg.appendChild(E('em', {}, e.message || e || _('应用失败')));
		});
	},

	pollTest: function(refs, n) {
		var view = this;

		if (n > 45) {
			this.resetTest(refs, _('测速超时，请重试'));
			return Promise.resolve();
		}

		return new Promise(function(resolve) { window.setTimeout(resolve, 900); })
			.then(function() { return fs.exec(SPEEDTEST_CMD, [ 'status' ]); })
			.then(function(res) {
				var st;
				try {
					st = JSON.parse(res.stdout || '{}');
				} catch (e) {
					st = { state: 'error', msg: _('测速返回格式异常') };
				}

				if (st.state === 'running') {
					var p = st.progress || 0;
					refs.bar.style.width = p + '%';
					refs.msg.textContent = _('正在测速… %d%%，请先别用其他设备下载或上传').format(p);
					return view.pollTest(refs, n + 1);
				}
				if (st.state === 'done')
					return view.applyResult(refs, st);
				if (st.state === 'error') {
					view.resetTest(refs, st.msg || _('测速失败'));
					return;
				}
				return view.pollTest(refs, n + 1);
			})
			.catch(function(e) {
				view.resetTest(refs, e.message || _('测速失败'));
			});
	},

	runTest: function(refs) {
		var view = this;

		refs.btn.disabled = true;
		refs.btn.textContent = _('正在测速…');
		refs.prog.classList.add('on');
		refs.bar.style.width = '0%';
		refs.msg.textContent = _('准备中，这 20 秒会临时放开限速以测出真实带宽');

		return fs.exec(SPEEDTEST_CMD, [ 'start' ]).then(function() {
			return view.pollTest(refs, 0);
		}).catch(function(e) {
			view.resetTest(refs, e.message || _('启动测速失败'));
		});
	},

	/* ---------- 高级设置：自己画的表单 ---------- */
	/* 上下行各一块面板：一个大数字输入 + 两条占用条。
	   比例由后端 shape_rates() 算好送过来，这里只负责画，不参与计算。 */
	pane: function(key, title, desc, val, opts) {
		var view = this;
		opts = opts || {};

		var fitW = function() {
			input.style.width = (String(input.value).length + 0.6) + 'ch';
		};

		var input = E('input', {
			'type': 'number',
			'inputmode': 'numeric',
			'min': '1',
			'max': '100000',
			'step': '1',
			'value': String(val),
			'input': function() { pane.classList.remove('bad'); fitW(); view.calcPreview(); }
		});
		fitW();

		var bands = E('div', { 'class': 'nl-bands' });
		var dEl = E('div', { 'class': 'nl-pane-d' }, desc);

		var pane = E('section', { 'class': 'nl-pane' }, [
			E('div', { 'class': 'nl-pane-h' }, [
				E('span', { 'class': 'nl-pane-t' }, title),
				opts.extra || E('span', {})
			]),
			E('div', { 'class': 'nl-pane-in' }, [
				input,
				E('span', { 'class': 'nl-pane-u' }, 'Mbps')
			]),
			dEl,
			bands
		]);

		this._fields[key] = { input: input, box: pane, desc: dEl, text: desc };
		return pane;
	},

	/* 问后端要一组配比（公式只在 common.sh 里一份，页面不重复实现） */
	calcPreview: function() {
		var view = this;

		if (this._calcT)
			window.clearTimeout(this._calcT);

		this._calcT = window.setTimeout(function() {
			var fd = view._fields.total_rate || {}, fu = view._fields.up_total_rate || {};
			var dn = fd.input ? parseInt(fd.input.value, 10) : 0;
			var up = fu.input ? parseInt(fu.input.value, 10) : 0;

			// 输入到一半（空、abc、超出范围）时别拿去算：
			// 硬按 1 兜底会让预览闪成「1 / 1–1」，看着像配置真被改成了 1M。
			// 这里直接保留上一组有效配比，等用户改对再刷新。
			if (!isFinite(dn) || dn < 1 || dn > 100000)
				return;
			if (!isFinite(up) || up < 1 || up > 100000)
				return;

			fs.exec(RATES_CMD, [ String(dn), String(up), view._mode || 'balanced' ]).then(function(res) {
				var j;
				try { j = JSON.parse(res.stdout); } catch (e) { return; }
				if (!j || !j.d || !j.u)
					return;
				view._rates = j;
				view.renderBands();
			}).catch(function() { /* 预览失败不影响保存，数字以应用后为准 */ });
		}, 260);
	},

	renderBands: function() {
		var j = this._rates;
		if (!j)
			return;

		var on = this._upSw ? this._upSw.checked : true;
		this.drawBands('total_rate', j.d, true);
		this.drawBands('up_total_rate', j.u, on);
	},

	drawBands: function(key, r, on) {
		var f = this._fields[key];
		if (!f)
			return;

		var host = f.box.querySelector('.nl-bands');
		if (!host)
			return;

		host.innerHTML = '';

		if (!on) {
			host.appendChild(E('div', { 'class': 'nl-band-off' }, _('已关闭，不做上行整形')));
			return;
		}

		var total = Math.max(1, r[0] || 1);
		var pct = function(v) { return Math.max(0, Math.min(100, v / total * 100)); };

		var row = function(k, w1, w2, cls, txt) {
			var track = E('div', { 'class': 'nl-band-t', 'title': _('实线是保障带宽，斜纹是空闲时可以借到的上限') }, [
				E('i', { 'class': 'nl-band-f ' + cls, 'style': 'width:%.1f%%'.format(w1) })
			]);
			if (w2 > 0.2)
				track.appendChild(E('i', {
					'class': 'nl-band-c ' + cls,
					'style': 'left:%.1f%%;width:%.1f%%'.format(w1, w2)
				}));
			return E('div', { 'class': 'nl-band' }, [
				E('span', { 'class': 'nl-band-k' }, k),
				track,
				E('span', { 'class': 'nl-band-v' }, txt)
			]);
		};

		var wn = pct(r[1]), wr = pct(r[2]), wc = pct(r[3]);

		host.appendChild(row(_('普通'), wn, 100 - wn, 'p', String(r[1])));
		host.appendChild(row(_('语音'), wr, Math.max(0, wc - wr), 'r',
			'%d–%d'.format(r[2], r[3])));
	},

	shadeUp: function(on) {
		var f = this._fields.up_total_rate;
		if (f && f.box)
			f.box.classList.toggle('off', !on);
	},

	collectForm: function() {
		var self = this, bad = false, out = {};

		Object.keys(this._fields).forEach(function(k) {
			var f = self._fields[k];
			var n = parseInt(String(f.input.value).replace(/[^\d]/g, ''), 10);
			if (!isFinite(n) || n < 1 || n > 100000) {
				f.box.classList.add('bad');
				f.desc.textContent = _('请填 1 ~ 100000 之间的整数');
				bad = true;
				return;
			}
			f.box.classList.remove('bad');
			f.desc.textContent = f.text;
			f.input.value = String(n);
			out[k] = String(n);
		});

		if (bad)
			throw new Error(_('有数值没填对，标红的那一项需要改一下'));

		out.ifname = this._sel.value || 'auto';
		out.up_enabled = (this._upSw && this._upSw.checked) ? '1' : '0';
		out.mode = this._mode || 'balanced';
		return out;
	},

	saveCfg: function(apply) {
		var view = this, v;

		try {
			v = this.collectForm();
		} catch (e) {
			view.toast(e.message, 'danger');
			return Promise.resolve();
		}

		view._saveBtnA.disabled = true;
		view._saveBtnB.disabled = true;

		// 两个按钮都走包内的 savecfg 直接写 /etc/config，不用 LuCI 的 uci.save()：
		//   · save 把改动存在 rpcd 的会话内存里，不紧跟 apply 就落不了盘 ——
		//     页面一刷新改动直接消失，而用户看到的是"已保存"；
		//   · 紧跟 apply 又会发 config.change 事件，procd 的 reload trigger 立刻
		//     把队列也重下发一遍，于是"只保存"和"保存并应用"变成同一个动作；
		//   · 配置已经等于磁盘内容时 apply 干脆什么都不做，连事件都不发，
		//     这时点"保存并应用"就成了一次空操作（规则仍是旧的）。
		// 直接 commit 不发事件，于是"要不要重新下发"由这里明明白白决定。
		var args = Object.keys(v).map(function(k) { return k + '=' + v[k]; });

		return fs.exec(SAVE_CMD, args).then(function(res) {
			if (res.code !== 0)
				throw new Error(String(res.stderr || res.stdout || _('写入配置失败')).trim());

			view.clearChangeBadge();

			if (!apply) {
				view.toast(_('已写入配置，规则尚未下发；点“保存并应用”立即生效，重启后也会生效'));
				return null;
			}

			return fs.exec(SVC, [ 'reload' ]).then(function() {
				return new Promise(function(r) { window.setTimeout(r, 1500); });
			}).then(function() {
				return view.callStatus();
			}).then(function(ns) {
				view.renderState(ns, false);
				view.calcPreview();
				view.toast(_('设置已保存并生效'));
			});
		}).catch(function(e) {
			view.toast(e.message || _('应用失败'), 'danger');
		}).then(function() {
			view._saveBtnA.disabled = false;
			view._saveBtnB.disabled = false;
		});
	},

	/* ---------- 渲染 ---------- */
	render: function(data) {
		var st = data[1];
		var ifaces = data[2] || [];
		var view = this;

		document.head.appendChild(E('style', {}, CSS));

		this._hist = [];

		// ===== 仪表盘 =====
		var refs = {
			dot: E('span', { 'class': 'nl-dot' }),
			title: E('span', {}, '—'),
			sub: E('div', { 'class': 'nl-sub' }, '—'),
			sw: E('input', {
				'type': 'checkbox',
				'change': function(ev) { view.toggleEnabled(ev.target.checked); }
			}),
			now: E('span', { 'class': 'nl-num' }, '0.0'),
			unit: E('span', { 'class': 'nl-unit' }, 'Mbps'),
			cap: E('b', {}, '—'),
			lat: E('span', { 'class': 'nl-lat n' }, ''),
			foot: E('span', {}, '')
		};

		try {
			this._hidden = JSON.parse(window.localStorage.getItem('nolag.hide') || '{}') || {};
		} catch (e) {
			this._hidden = {};
		}

		this._ecEl = E('div', { 'class': 'nl-ec' });
		this._emptyEl = E('div', { 'class': 'nl-empty' }, _('正在采集速率…'));
		this._chart = E('div', { 'class': 'nl-chart' }, [ this._ecEl, this._emptyEl ]);
		this._meta = E('span', {});

		this._refs = refs;

		var hero = E('div', { 'class': 'nl-card' }, [
			E('div', { 'class': 'nl-top' }, [
				E('div', { 'class': 'nl-top-text' }, [
					E('div', { 'class': 'nl-title' }, [ refs.dot, refs.title ]),
					refs.sub
				]),
				E('label', { 'class': 'nl-sw' }, [ refs.sw, E('i', {}) ])
			]),
			E('div', { 'class': 'nl-readout' }, [
				E('div', { 'class': 'nl-big' }, [ refs.now, refs.unit ]),
				E('div', { 'class': 'nl-readout-r' }, [
					_('上限 '), refs.cap, ' Mbps',
					refs.lat
				])
			]),
			this._chart,
			E('div', { 'class': 'nl-legend' }, [
				this.legendItem(0, 'nl-lg', [ E('i', {}), _('普通下行') ]),
				this.legendItem(1, 'nl-lg', [ E('i', { 'class': 'g' }), _('游戏语音'), E('span', { 'class': 'nl-lg-u' }, _('（右轴）')) ]),
				E('span', { 'class': 'nl-meta' }, [
					refs.foot, ' · ', this._meta
				])
			])
		]);

		this.renderState(st, true);

		// ===== 一键优化 =====
		var tRefs = {
			btn: E('button', {
				'class': 'cbi-button cbi-button-action nl-btn',
				'click': function(ev) {
					ev.preventDefault();
					view.runTest(tRefs);
				}
			}, _('开始测速并配置')),
			bar: E('i', {}),
			msg: E('div', { 'class': 'nl-msg' })
		};
		tRefs.prog = E('div', { 'class': 'nl-prog' }, [ tRefs.bar ]);

		var boostCard = E('div', { 'class': 'nl-card' }, [
			E('div', { 'class': 'nl-strip' }, [
				E('div', { 'class': 'nl-strip-text' }, [
					E('div', { 'class': 'nl-title' }, _('一键优化')),
					E('div', { 'class': 'nl-sub' }, _('测出宽带的真实速度，自动配好上行和下行的全部限速。'))
				]),
				E('div', { 'class': 'nl-strip-act' }, [
					E('div', { 'class': 'nl-tip' }, _('约 20 秒 · 消耗约 1.2 GB 流量')),
					tRefs.btn
				])
			]),
			tRefs.prog,
			tRefs.msg
		]);

		// ===== 高级设置 =====
		this._fields = {};

		var cfgIf = uci.get('nolag', 'settings', 'ifname') || 'auto';
		var recName = null, known = {};
		ifaces.forEach(function(d) {
			known[d.name] = true;
			if (d.recommend)
				recName = d.name;
		});

		var sel = E('select', { 'class': 'nl-sel' }, [
			E('option', { 'value': 'auto' },
				recName ? _('自动选择（推荐 %s）').format(recName) : _('自动选择'))
		]);
		ifaces.forEach(function(d) {
			var info = IF_TYPES[d.type] || IF_TYPES.other;
			var extra = _(info[0]);
			if (d.recommend) extra += _('，推荐');
			if (!d.up) extra += _('，未启用');
			sel.appendChild(E('option', { 'value': d.name },
				'%s（%s）'.format(d.name, extra)));
		});
		if (cfgIf !== 'auto' && !known[cfgIf])
			sel.appendChild(E('option', { 'value': cfgIf },
				'%s（%s）'.format(cfgIf, _('未找到该接口'))));
		sel.value = cfgIf;
		this._sel = sel;

		// 两块并排：下行 / 上行。用户只填各一个总数，其余档位由后端按比例推导；
		// 下面两条占用条把推导结果画出来，"普通能吃多少、语音能借到多少"一眼看到。
		var mode = uci.get('nolag', 'settings', 'mode') || 'balanced';
		this._mode = mode;

		var upSw = E('input', { 'type': 'checkbox' });
		upSw.checked = (uci.get('nolag', 'settings', 'up_enabled') || '0') === '1';
		this._upSw = upSw;

		var downPane = this.pane('total_rate', _('下行保护'),
			_('全部下行的硬上限，约实测速度的 90%'),
			uci.get('nolag', 'settings', 'total_rate') || 860,
			{ extra: E('span', { 'class': 'nl-pane-tag' }, _('常开')) });

		var upPane = this.pane('up_total_rate', _('上行保护'),
			_('上传、网盘同步、直播把上行占满时，游戏一样会卡'),
			uci.get('nolag', 'settings', 'up_total_rate') || 60,
			{ extra: E('label', { 'class': 'nl-sw nl-sw-s', 'title': _('关闭后不做上行整形') },
				[ upSw, E('i', {}) ]) });

		upSw.addEventListener('change', function() {
			view.shadeUp(upSw.checked);
			view.renderBands();
		});
		this.shadeUp(upSw.checked);

		var panes = E('div', { 'class': 'nl-panes' }, [ downPane, upPane ]);
		var bandNote = E('div', { 'class': 'nl-band-note' },
			_('实线＝保障的带宽，斜纹＝空闲时可以借到的上限（有上限，不会把整条线吃满）；两条都按线路总宽度来画'));

		// 优先级模式：只给两档，不把 5% / 3 倍这类数字丢给用户
		var modes = [
			[ 'balanced', _('均衡'), _('游戏语音优先通行，绝大部分带宽留给下载和上传') ],
			[ 'aggressive', _('激进'), _('给游戏语音更宽裕的借用上限，多人语音、直播、远程桌面更稳') ]
		];
		var modeHint = E('span', { 'class': 'nl-opt-h' });
		var seg = E('div', { 'class': 'nl-seg' });

		modes.forEach(function(o) {
			var b = E('button', { 'type': 'button' }, o[1]);
			if (o[0] === mode) {
				b.classList.add('on');
				modeHint.textContent = o[2];
			}
			b.addEventListener('click', function() {
				view._mode = o[0];
				Array.prototype.forEach.call(seg.children, function(x) { x.classList.remove('on'); });
				b.classList.add('on');
				modeHint.textContent = o[2];
				view.calcPreview();
			});
			seg.appendChild(b);
		});

		var optRows = E('div', { 'class': 'nl-opt' }, [
			E('div', { 'class': 'nl-opt-row' }, [
				E('span', { 'class': 'nl-opt-k' }, _('生效接口')),
				sel,
				E('span', { 'class': 'nl-opt-h' }, _('一般保持自动选择，网络结构特殊时才需要手改'))
			]),
			E('div', { 'class': 'nl-opt-row' }, [
				E('span', { 'class': 'nl-opt-k' }, _('优先级')),
				seg,
				modeHint
			])
		]);

		var btnApply = E('button', {
			'class': 'cbi-button nl-b2 primary',
			'click': function(ev) { ev.preventDefault(); view.saveCfg(true); }
		}, _('保存并应用'));

		var btnSave = E('button', {
			'class': 'cbi-button nl-b2',
			'click': function(ev) { ev.preventDefault(); view.saveCfg(false); }
		}, _('只保存'));

		this._saveBtnA = btnApply;
		this._saveBtnB = btnSave;

		poll.add(function() {
			// 开关正在提交时不要去刷状态，否则会把“正在应用…”冲掉
			// 页面在后台时也别每 3 秒去戳一次 tc
			if (refs.sw.disabled || document.hidden)
				return Promise.resolve();

			return view.callStatus().then(function(ns) {
				view.renderState(ns, true);
			}).catch(function() {
				view.renderState(null, false);
			});
		}, POLL_SEC);

		var adv = E('details', { 'class': 'nl-adv' }, [
			E('summary', {}, _('高级设置')),
			E('div', { 'class': 'nl-adv-b' }, [
				panes,
				bandNote,
				optRows,
				E('div', { 'class': 'nl-act' }, [
					E('div', { 'class': 'nl-tip' }, _('改完点“保存并应用”，不用重启路由器')),
					btnApply,
					btnSave
				])
			])
		]);

		// Argon 主题会把操作栏抽到页面容器里，藏掉它，按钮都在卡片内
		var hideBar = function() {
			var b = document.querySelector('.cbi-page-actions');
			if (b)
				b.style.display = 'none';
		};
		window.setTimeout(hideBar, 150);
		window.setTimeout(hideBar, 700);

		var head = E('div', { 'class': 'nl-head' }, [
			E('h2', {}, [
				_('防卡顿'),
				E('div', { 'class': 'nl-head-sub' }, _('下载、上传都不再拖累游戏和语音'))
			])
		]);

		var wrap = E('div', { 'class': 'nl-wrap' }, [ head, hero, boostCard, adv ]);

		// 等 LuCI 把它插进 DOM、量到宽度之后再初始化图表
		window.setTimeout(function() { view.initChart(); }, 0);
		window.setTimeout(function() { view.calcPreview(); }, 30);

		return wrap;
	}
});
