// 定制(fork)侧栏两行总览 —— 直接编入主包。本地 profile 安装不经过商店审核,
// 因此不再为 256 KiB 单文件上限拆 chunk(那一步曾导致侧栏整块不渲染)。
// 第一行:GPT Pro(ChatGPT 订阅)周额度剩余百分比;第二行:其余模型今日按量计费合计,
// 悬停展开分厂商/模型明细,并附 DeepSeek 余额与 Gemini 港币折算(Gemini 走港币结算)。
// 注意:本片段必须以字典序排在 03-settings-panels-main.js 之前(当前 03-a-…),
// 否则会被拼到 __ModuleLoader__ 工厂闭包之外,运行期变成自由标识符直接报错。
const SPLIT_GPT_PROVIDER = /^(openai-codex|codex|llm-openai-codex|llm-codex)$/i
const SPLIT_HKD_PROVIDER = /^google/i
const splitProbe = (name, detail) => {
  try {
    localStorage.setItem('cm-split:' + name, String(detail ?? '').slice(0, 500))
  } catch {}
}
splitProbe('loaded', Date.now())

// 宿主的 sidebar.footer.action 是"返回元素的渲染函数"契约:若在槽位函数里直接调用带
// hook 的组件函数,dispatch 上下文为空,React 会抛 #321 invalid hook call(实测)。
// 因此槽位只返回元素,真正的组件由下面的类错误边界渲染,渲染期异常也能兜住并显示原因。
const ReactBase = (React && React.Component) || class {}
class SidebarFooterGuard extends ReactBase {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidCatch(error) {
    splitProbe('sideerror', String(error?.stack ?? error).slice(0, 600))
  }
  render() {
    if (this.state.error) {
      return el('div', { className: 'cm-foot' },
        el('span', { className: 'cm-bal-label' }, '侧栏错误'),
        el('span', { className: 'cm-num cm-bal-amt' }, String(this.state.error?.message ?? this.state.error).slice(0, 80)))
    }
    return el(SidebarFooter, this.props)
  }
}
const splitProviderName = id => {
  const p = String(id || '').toLowerCase()
  if (SPLIT_GPT_PROVIDER.test(p)) return 'GPT Pro'
  if (/^deepseek/.test(p)) return 'DeepSeek'
  if (/^moonshot/.test(p)) return 'Kimi'
  if (SPLIT_HKD_PROVIDER.test(p)) return 'Gemini'
  return p === 'zen' ? 'Go' : p
}
// 账本桶的 apiCost 由宿主按计费口径重算(订阅桶为 0),缺失时退回 cost。
const splitApiCostOf = bucket => {
  const api = Number(bucket?.apiCost)
  return Number.isFinite(api) ? api : Number(bucket?.cost) || 0
}
function SplitSidebarRows(props) {
  const { state, wide, api } = props
  const config = state?.config ?? {}
  splitProbe('render', 'today=' + (state?.today ? 'y' : 'n') + ' codex=' + config.planBilling?.providers?.codex + ' quota=' + config.codexQuotaEnabled)
  const en = resolveLocale(config) === 'en'
  const text = (zh, english) => en ? english : zh
  const enabled = config.codexQuotaEnabled === true
  const source = config.codexQuotaSource ?? 'auto'
  // 复用插件既有的 Codex 额度缓存(60s 轮询 + 订阅总线),不再自建 RPC 通道:
  // 槽位 props 上没有 getPiAiCodexQuota,那是我上一版误判导致的 "—"。
  const snap = useCodexQuota(enabled, source)
  const busy = snap.status === 'idle'
  const refresh = () => { void fetchCodexQuota(true, enabled, source) }
  const enable = () => {
    if (!api?.updateConfig) return
    try {
      const pending = api.updateConfig({ codexQuotaEnabled: true })
      if (pending && typeof pending.catch === 'function') pending.catch(() => {})
    } catch {}
  }
  // ── 第一行:Codex 周额度剩余 ──
  const win = snap?.windows?.weekly ?? snap?.windows?.five ?? null
  const used = win && Number.isFinite(Number(win.percent)) ? Math.max(0, Math.min(100, Number(win.percent))) : null
  const remaining = used === null ? null : Math.round(100 - used)
  const resetAt = Date.parse(win?.resetsAt)
  const resetText = Number.isFinite(resetAt)
    ? new Date(resetAt).toLocaleString(en ? 'en-US' : 'zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    : null
  const off = !enabled
  const gptValue = remaining === null ? (off ? text('未开启', 'off') : '—') : text('剩余 ', 'left ') + remaining + '%'
  const tipGpt = [
    text('GPT Pro · ChatGPT 订阅额度', 'GPT Pro · ChatGPT subscription'),
    win ? text('本周已用 ' + Math.round(used) + '% · 剩余 ' + remaining + '%', 'used ' + Math.round(used) + '% this week')
      : snap ? text('额度读取失败,点击重试: ', 'quota unavailable — click to retry: ') + (snap.message ?? snap.status ?? '')
        : text('正在读取额度…', 'reading quota…'),
    resetText ? text('重置 ', 'resets ') + resetText : null,
    text('订阅制:按额度扣,不产生 API 费用', 'Subscription: quota-based, no API charge'),
    snap?.fetchedAt ? text('更新于 ', 'updated ') + new Date(snap.fetchedAt).toLocaleTimeString() : null,
    text('点击刷新', 'Click to refresh'),
    busy ? text('刷新中…', 'refreshing…') : null,
  ].filter(Boolean).join('\n')
  // ── 第二行:其余模型「本月」API 消费(本月是首要口径,今日/建账以来挪进悬停) ──
  const dayKey = String(state?.meta?.dayKey ?? new Date().toISOString().slice(0, 10))
  const monthKey = dayKey.slice(0, 7)
  const collect = (map, out) => {
    for (const key of Object.keys(map ?? {})) {
      const bucket = map[key]
      const sep = key.indexOf(':')
      const provider = sep > 0 ? key.slice(0, sep) : 'deepseek'
      if (SPLIT_GPT_PROVIDER.test(provider)) continue
      const usd = splitApiCostOf(bucket)
      if (!(usd > 0)) continue
      const prev = out.get(key)
      out.set(key, {
        provider,
        model: sep > 0 ? key.slice(sep + 1) : key,
        usd: usd + (prev ? prev.usd : 0),
        calls: (Number(bucket?.calls) || 0) + (prev ? prev.calls : 0),
      })
    }
  }
  const monthMap = new Map()
  let firstDay = ''
  let monthGap = 0
  // 逐日按当前分类重算,不依赖宿主月聚合里可能过期的 apiCost:GPT 归为订阅后
  // 只有按量桶计入;缺分模型明细的老账本回退到当日 apiCost 并单独说明。
  for (const day of Array.isArray(state?.history) ? state.history : []) {
    const date = String(day?.date ?? '')
    if (date.length < 10) continue
    if (firstDay === '' || date < firstDay) firstDay = date
    if (date.slice(0, 7) !== monthKey || date === dayKey) continue
    if (day.byProviderModel && Object.keys(day.byProviderModel).length) collect(day.byProviderModel, monthMap)
    else monthGap += splitApiCostOf(day)
  }
  collect(state?.today?.byProviderModel, monthMap)
  const monthRows = [...monthMap.values()].sort((a, b) => b.usd - a.usd)
  const monthDetail = monthRows.reduce((n, item) => n + item.usd, 0)
  const monthUsd = monthDetail + monthGap
  const todayTotal = splitApiCostOf(state?.today)
  const allTotal = splitApiCostOf(state?.total)
  const hkd = Number(config.fxRates?.HKD)
  const lineOf = row => splitProviderName(row.provider) + ' ' + row.model + ' · ' + formatMoneyUsd(row.usd, config)
    + (SPLIT_HKD_PROVIDER.test(row.provider) && hkd > 0 ? '(HK$ ' + (row.usd * hkd).toFixed(2) + ')' : '')
    + (row.calls > 0 ? ' · ' + row.calls + text(' 次', ' calls') : '')
  const shown = monthRows.slice(0, 8)
  const balance = state?.balance?.status === 'ok' && Number.isFinite(Number(state.balance.totalBalance))
    ? formatBalanceMoney(state.balance.totalBalance, config, state.balance.currency) : null
  const tipOthers = [
    text('其他模型 · 本月合计 ', 'Others · month ') + formatMoneyUsd(monthUsd, config),
    monthRows.length ? null : text('本月暂无按量计费消费', 'No API spend this month'),
    ...shown.map(lineOf),
    monthRows.length > shown.length ? text('…其余 ' + (monthRows.length - shown.length) + ' 个', '… ' + (monthRows.length - shown.length) + ' more') : null,
    monthGap > 0
      ? text('另有 ', 'plus ') + formatMoneyUsd(monthGap, config) + text(' 来自无分模型明细的历史日', ' from days without per-model detail')
      : null,
    text('今日 ', 'Today ') + formatMoneyUsd(todayTotal, config),
    text('建账以来 ', 'All time ') + formatMoneyUsd(allTotal, config) + (firstDay ? text(' (自 ', ' (since ') + firstDay.slice(5) + text(' 起)', ')') : ''),
    balance ? text('DeepSeek 余额 ', 'DeepSeek balance ') + balance : null,
    text('GPT Pro 走订阅额度,不计入此合计', 'GPT Pro is subscription-based and excluded'),
    hkd > 0 ? text('Gemini 按港币结算,按 ¥1 = HK$' + hkd + ' 折算', 'Gemini bills in HKD (¥1 = HK$' + hkd + ')') : null,
  ].filter(item => item !== null && item !== '').join('\n')
  const row = (label, value, tip, click) => el(Tooltip, { portal: true, label: el('span', { style: { whiteSpace: 'pre-line' } }, tip), side: 'right', delayMs: 300 },
    el('div', {
      className: 'cm-foot' + (click ? ' clickable' : '') + (busy ? ' busy' : ''),
      'data-cm-split': label,
      role: 'button',
      tabIndex: 0,
      onClick: click,
      onKeyDown: event => { if (click && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); click() } },
    },
      el('span', { className: 'cm-bal-label' }, label),
      el('span', { className: 'cm-num cm-bal-amt' }, value)))
  return el(Fragment, null,
    row('GPT Pro', gptValue, off ? text('Codex 额度未开启,点击开启', 'Codex quota off — click to enable') : tipGpt, off ? enable : refresh),
    row(text('其他模型 · 本月', 'Others · month'), formatMoneyUsd(monthUsd, config), tipOthers, null))
}
// 出错时不要把整块侧栏交给宿主错误边界吞掉:就地渲染一行可见的错误摘要,
// 同时把错误写进 localStorage 便于离线排查(crumb: cm-split:error)。
class SplitSidebarBoundary extends ReactBase {
  constructor(props) {
    super(props)
    this.state = { message: null }
  }
  static getDerivedStateFromError(error) {
    return { message: String(error?.message ?? error) }
  }
  componentDidCatch(error, info) {
    splitProbe('error', String(error?.message ?? error) + ' @ ' + String(info?.componentStack ?? '').slice(0, 300))
  }
  render() {
    if (this.state.message) {
      return el('div', { className: 'cm-foot', 'data-cm-split': '错误' },
        el('span', { className: 'cm-bal-label' }, '两行面板错误'),
        el('span', { className: 'cm-num cm-bal-amt' }, String(this.state.message).slice(0, 80)))
    }
    return this.props.children
  }
}
