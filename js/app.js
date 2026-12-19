/* ============================================
   记账本 Bookkeeping - App Logic
   ============================================ */

// 发布时要和 sw.js 的 CACHE_NAME、index.html 里的 sw.js?v= 一起改
// 当前版本号。逐版本的改动记录在仓库根目录的 CHANGELOG.md（从 git 历史生成），
// 这里只留当前版本 —— 以前是把几千字的更新日志挤在这一行的注释里，
// 读代码第一眼看到的全是历史，真正要看的东西反而找不到。
const APP_VERSION = '1.42.13';

// 对账容差：按"这个月动过多少钱"的 1% 算，下限 50 元、上限 500 元。
// 上限是必须的：不封顶时净资产月增 30 万会放过 3000 元漏记，体检结论不可信；
// 下限也不能是 1 元，否则余额四舍五入到百元就会月月误报。
const RECON_TOL_CAP = 500;
const RECON_TOL_FLOOR = 50;
function reconTolerance(movement) {
    return Math.min(RECON_TOL_CAP, Math.max(RECON_TOL_FLOOR, Math.abs(movement || 0) * 0.01));
}

// ---- On-demand library loading ----
// Chart.js (~200KB) and the Excel lib (~881KB) used to load synchronously in
// <head>, so the phone had to parse and execute ~1MB of JS before painting the
// first screen — that was the white screen. They now load only when needed.
let __chartPromise = null;
function loadChartLib() {
    if (typeof Chart !== 'undefined') return Promise.resolve();
    if (!__chartPromise) {
        __chartPromise = new Promise((resolve, reject) => {
            const el = document.createElement('script');
            el.src = 'vendor/chart.umd.min.js';
            el.onload = () => resolve();
            el.onerror = () => { __chartPromise = null; reject(new Error('chart load failed')); };
            document.head.appendChild(el);
        });
    }
    return __chartPromise;
}

let __xlsxPromise = null;
function loadXlsxLib() {
    if (typeof XLSX !== 'undefined') return Promise.resolve();
    if (!__xlsxPromise) {
        __xlsxPromise = new Promise((resolve, reject) => {
            const el = document.createElement('script');
            el.src = 'js/xlsx.full.min.js';
            el.onload = () => resolve();
            el.onerror = () => { __xlsxPromise = null; reject(new Error('xlsx load failed')); };
            document.head.appendChild(el);
        });
    }
    return __xlsxPromise;
}

// ---- Default Data ----
const DEFAULT_EXPENSE_CATEGORIES = [
    { id: 'e_food', name: '餐饮', icon: 'fa-utensils', color: '#ff6b6b', type: 'expense' },
    { id: 'e_transport', name: '交通', icon: 'fa-car', color: '#4ecdc4', type: 'expense' },
    { id: 'e_renqing', name: '人情', icon: 'fa-hand-holding-heart', color: '#e84393', type: 'expense' },
    { id: 'e_jiayong', name: '家用', icon: 'fa-basket-shopping', color: '#feca57', type: 'expense' },
    { id: 'e_shuma', name: '数码', icon: 'fa-laptop', color: '#55a3ff', type: 'expense' },
    { id: 'e_other', name: '其他', icon: 'fa-ellipsis', color: '#636e72', type: 'expense' },
    { id: 'e_shuidianmei', name: '水电煤', icon: 'fa-bolt', color: '#fdcb6e', type: 'expense' },
    { id: 'e_jiayou', name: '加油', icon: 'fa-gas-pump', color: '#00cec9', type: 'expense' },
    { id: 'e_qingke', name: '请客', icon: 'fa-mug-hot', color: '#d63031', type: 'expense' },
    { id: 'e_xuexi', name: '学习', icon: 'fa-graduation-cap', color: '#6c5ce7', type: 'expense' },
    { id: 'e_entertain', name: '娱乐', icon: 'fa-gamepad', color: '#a29bfe', type: 'expense' },
    { id: 'e_comm', name: '通讯', icon: 'fa-phone', color: '#0984e3', type: 'expense' },
    { id: 'e_laopo', name: '老婆', icon: 'fa-heart', color: '#fd79a8', type: 'expense' },
    { id: 'e_baoxian', name: '保险', icon: 'fa-shield-heart', color: '#26de81', type: 'expense' },
    { id: 'e_baobao', name: '宝宝', icon: 'fa-baby', color: '#ff9ff3', type: 'expense' },
    { id: 'e_fahongbao', name: '发红包', icon: 'fa-gift', color: '#fc5c65', type: 'expense' },
    { id: 'e_fushi', name: '服饰', icon: 'fa-shirt', color: '#ff7a45', type: 'expense' },
    { id: 'e_yiyao', name: '医药', icon: 'fa-briefcase-medical', color: '#e17055', type: 'expense' },
    { id: 'e_housing', name: '住房', icon: 'fa-house', color: '#00b894', type: 'expense' },
    { id: 'e_meifa', name: '美发', icon: 'fa-scissors', color: '#9b59b6', type: 'expense' },
    { id: 'e_kuaidi', name: '快递', icon: 'fa-box', color: '#2d98da', type: 'expense' },
    { id: 'e_zhuangxiu', name: '装修', icon: 'fa-tools', color: '#b33939', type: 'expense' },
    { id: 'e_shoufu', name: '首付', icon: 'fa-building', color: '#84817a', type: 'expense' },
    { id: 'e_fangdai', name: '房贷', icon: 'fa-hand-holding-dollar', color: '#ee5253', type: 'expense' },
    { id: 'e_hunli', name: '婚礼', icon: 'fa-champagne-glasses', color: '#f368e0', type: 'expense' },
];

const DEFAULT_INCOME_CATEGORIES = [
    { id: 'i_ziji', name: '自己', icon: 'fa-user', color: '#00b894', type: 'income' },
    { id: 'i_xinzi', name: '薪资', icon: 'fa-money-bill-wave', color: '#0984e3', type: 'income' },
    { id: 'i_other', name: '其他', icon: 'fa-ellipsis', color: '#636e72', type: 'income' },
    { id: 'i_shouhongbao', name: '收红包', icon: 'fa-envelope-open', color: '#d63031', type: 'income' },
    { id: 'i_cai', name: '采', icon: 'fa-cart-shopping', color: '#feca57', type: 'income' },
    { id: 'i_taoke', name: '淘客', icon: 'fa-tags', color: '#e84393', type: 'income' },
    { id: 'i_zhuan', name: '转', icon: 'fa-right-left', color: '#6c5ce7', type: 'income' },
    { id: 'i_zhuanqian', name: '赚钱', icon: 'fa-coins', color: '#26de81', type: 'income' },
];

// 旧默认分类 → 新分类 的迁移映射（v2）
const CATEGORY_MIGRATION_V2 = {
    e_food: 'e_food', e_transport: 'e_transport', e_shopping: 'e_fushi', e_grocery: 'e_jiayong',
    e_entertain: 'e_entertain', e_housing: 'e_housing', e_medical: 'e_yiyao', e_education: 'e_xuexi',
    e_comm: 'e_comm', e_other: 'e_other',
    i_salary: 'i_xinzi', i_bonus: 'i_zhuanqian', i_invest: 'i_zhuanqian', i_parttime: 'i_zhuanqian',
    i_redpacket: 'i_shouhongbao', i_other: 'i_other',
};

// 资产负债：预设账户（kind 决定计入资产还是负债，group 用于分组统计）
const DEFAULT_ACCOUNTS = [
    { id: 'a_wechat',    name: '微信',   kind: 'asset',     group: '流动资金', icon: 'fa-mobile-screen-button', color: '#07c160', bucket: 'cash' },
    { id: 'a_alipay',    name: '支付宝', kind: 'asset',     group: '流动资金', icon: 'fa-mobile-screen-button', color: '#1677ff', bucket: 'cash' },
    { id: 'a_icbc',      name: '工商',   kind: 'asset',     group: '流动资金', icon: 'fa-building-columns',     color: '#f5444e', bucket: 'cash' },
    { id: 'a_boc',       name: '中国',   kind: 'asset',     group: '流动资金', icon: 'fa-building-columns',     color: '#b51e2d', bucket: 'cash' },
    { id: 'a_pingan',    name: '平安',   kind: 'asset',     group: '流动资金', icon: 'fa-building-columns',     color: '#e60012', bucket: 'cash' },
    { id: 'a_eastmoney', name: '东方',   kind: 'asset',     group: '投资理财', icon: 'fa-chart-line',           color: '#ff9500', bucket: 'growth' },
    { id: 'a_ttjj',      name: '天天',   kind: 'asset',     group: '投资理财', icon: 'fa-chart-line',           color: '#ffcc00', bucket: 'growth' },
    { id: 'a_morgan',    name: '摩根',   kind: 'asset',     group: '投资理财', icon: 'fa-chart-line',           color: '#5ac8fa', bucket: 'growth' },
    { id: 'a_huaan',     name: '华安',   kind: 'asset',     group: '投资理财', icon: 'fa-chart-line',           color: '#af52de', bucket: 'growth' },
    { id: 'a_ccb',       name: '建设',   kind: 'asset',     group: '流动资金', icon: 'fa-building-columns',     color: '#0a4d9c', bucket: 'cash' },
    { id: 'a_abc',       name: '农业',   kind: 'asset',     group: '流动资金', icon: 'fa-building-columns',     color: '#009b4d', bucket: 'cash' },
    { id: 'a_house',     name: '房产',   kind: 'asset',     group: '固定资产', icon: 'fa-house',                color: '#a2845e', bucket: 'growth' },
    { id: 'l_loan',      name: '借款',   kind: 'liability', group: '其他负债', icon: 'fa-hand-holding-dollar',  color: '#ff3b30' },
    { id: 'a_cash',      name: '现金',   kind: 'asset',     group: '流动资金', icon: 'fa-money-bill-wave',      color: '#34c759', bucket: 'cash' },
];

// ---- 币种（v1.39.89）----
// 月度账单里一个账户可以同时有美元、港币、人民币：把上面的「币种」切到「其他币种」，
// 账户下面就按币种展开成多行；每格只记**真实的原币数**，人民币换算统一在右侧合计里做。
//
// state.currencies = 用户自己的币种清单（默认美元 + 港币，可以再自己加）
//     [{ code:'USD', label:'美元', symbol:'$' }, { code:'HKD', label:'港币', symbol:'HK$' }]
// state.fxRates = 汇率（按月存：{ '2026-10': { USD: 7.15, HKD: 0.92 } }）
//     按月存是因为汇率月月都变；这个月没填就沿用最近填过的那个月，不必每月重敲一遍。
const CURRENCY_DEFS = {
    CNY: { code: 'CNY', label: '人民币', symbol: '¥' },
    USD: { code: 'USD', label: '美元', symbol: '$' },
    HKD: { code: 'HKD', label: '港币', symbol: 'HK$' },
    EUR: { code: 'EUR', label: '欧元', symbol: '€' },
    JPY: { code: 'JPY', label: '日元', symbol: '¥' },
    GBP: { code: 'GBP', label: '英镑', symbol: '£' },
    SGD: { code: 'SGD', label: '新元', symbol: 'S$' },
    AUD: { code: 'AUD', label: '澳元', symbol: 'A$' },
    CAD: { code: 'CAD', label: '加元', symbol: 'C$' },
    KRW: { code: 'KRW', label: '韩元', symbol: '₩' },
    TWD: { code: 'TWD', label: '新台币', symbol: 'NT$' },
};
const DEFAULT_CURRENCY_LIST = ['USD', 'HKD'];

// 用户自己的币种清单（默认美元 + 港币）
function currencyList() {
    const arr = Array.isArray(state.currencies) ? state.currencies : [];
    return arr.map(c => (typeof c === 'string'
            ? (CURRENCY_DEFS[c] || { code: c, label: c, symbol: '' })
            : (c && c.code ? c : null)))
        .filter(c => c && c.code && c.code !== 'CNY');
}
// 一页里要展开成几行：人民币在最前，后面跟用户自己的币种清单
function monthlyCurrencyRows() {
    return ['CNY'].concat(currencyList().map(c => c.code));
}
function currencyDef(code) {
    if (!code) code = 'CNY';
    if (CURRENCY_DEFS[code]) return CURRENCY_DEFS[code];
    const c = currencyList().find(x => x.code === code);
    return c || { code, label: code, symbol: '' };
}
function currencyLabel(code) { return currencyDef(code).label; }
function currencySymbol(code) { return currencyDef(code).symbol; }
// 中文名 → 币种代码（Excel 回读用：导出写的是「美元」这种中文名）
function currencyCodeFromLabel(label) {
    const s = String(label || '').trim();
    if (!s) return 'CNY';
    const def = Object.keys(CURRENCY_DEFS).map(k => CURRENCY_DEFS[k]).find(c => c.label === s);
    if (def) return def.code;
    const own = currencyList().find(c => c.label === s || c.code === s);
    return own ? own.code : 'CNY';
}

// 某月某币种的汇率。人民币恒等于 1。
// ⚠️ 口径（v1.39.94）：汇率 = 「1 人民币 = ? 外币」，所以换算是【除法】：
//     外币金额 ÷ 汇率 = 人民币金额（fxToCNY）
//     例：美元填 0.14 → 100 美元 = 714.29 元
// v1.39.98：**不再自动沿用上个月的汇率** —— 自动填上的话，框里明明是空的
// （其实被填了）容易让人以为这个月已经填过了。这个月没填就是没填。
function fxRate(month, code) {
    if (!code || code === 'CNY') return 1;
    const m = String(month || '');
    const v = Number(((state.fxRates || {})[m] || {})[code]);
    return v > 0 ? v : 1;
}
function setFxRate(month, code, rate) {
    if (!month || !code || code === 'CNY') return;
    if (!state.fxRates) state.fxRates = {};
    if (!state.fxRates[month]) state.fxRates[month] = {};
    const v = Number(rate);
    if (!isFinite(v) || v <= 0) { delete state.fxRates[month][code]; return; }
    state.fxRates[month][code] = v;
}

// 新建账户时按分组给的默认资金桶（四笔钱页的 cash / steady / growth）。
// 只在"分组能对上"时才给，认不出的分组留空 → 界面照样提示去归类，不瞎猜。
const DEFAULT_ACCOUNT_BUCKET_BY_GROUP = {
    '流动资金': 'cash',
    '储蓄存款': 'cash',
    '投资理财': 'growth',
    '固定资产': 'growth',
    // '其他资产' 故意不给：默认桶瞎猜比留空更糟，让用户在「去归类」里自己定。
};

// 四笔钱：三个资产桶 + 保险保障清单
const FUND_BUCKETS = [
    { key: 'cash',   name: '活钱管理', color: '#34c759', icon: 'fa-wallet',            hint: '随取随用，一般留 3-6 个月开销' },
    { key: 'steady', name: '稳健理财', color: '#007aff', icon: 'fa-shield-halved',     hint: '低风险、求稳的增值部分' },
    { key: 'growth', name: '长期投资', color: '#ff9500', icon: 'fa-arrow-trend-up',    hint: '拿得住、博长期回报的部分' },
];
const INSURANCE_TYPES = ['社保', '惠民保', '意外险', '医疗险', '重疾险', '财产险', '燃气险', '家庭成员责任险'];
const DEFAULT_INSURANCE_MEMBERS = ['本人'];

const ASSET_GROUPS = ['流动资金', '储蓄存款', '投资理财', '固定资产', '其他资产'];
const LIABILITY_GROUPS = ['消费负债', '大额负债', '其他负债'];
// v1.41.46：删掉第 3 个 fa-vault、第 6 个 fa-certificate，末尾补微信 / 支付宝。
// 微信、支付宝是 Brands 字体图标，而账户图标各处统一输出 fa-solid，
// 所以 css 里给这两个单独纠正字体族（见 .fa-solid.fa-weixin）。
const ACCOUNT_ICON_CHOICES = ['fa-wallet', 'fa-building-columns', 'fa-coins', 'fa-arrow-trend-up',
    'fa-house', 'fa-car-side', 'fa-hand-holding-dollar', 'fa-credit-card',
    'fa-mobile-screen-button', 'fa-handshake', 'fa-gem', 'fa-landmark', 'fa-briefcase',
    'fa-weixin', 'fa-alipay', 'fa-ellipsis'];

// v1.39.80：默认支付方式里去掉「微信支付」，只留「微信」——
// 用户的账本里两个都有（微信 716 笔、微信支付 0 笔），下拉框里重复且「微信支付」三个字太长。
const DEFAULT_PAYMENT_METHODS = ['微信', '支付宝', '现金', '银行卡', '信用卡', '其他'];

// v1.41.46：删掉第 15 个 fa-red-envelope（FA6 没有这个图标，一直是空白格）
const ICON_OPTIONS = [
    'fa-utensils', 'fa-car', 'fa-bag-shopping', 'fa-basket-shopping',
    'fa-gamepad', 'fa-house', 'fa-briefcase-medical', 'fa-graduation-cap',
    'fa-mobile-screen', 'fa-ellipsis', 'fa-money-bill-wave', 'fa-gift',
    'fa-chart-line', 'fa-laptop', 'fa-plane',
    'fa-film', 'fa-mug-hot', 'fa-shirt', 'fa-dumbbell',
    'fa-paw', 'fa-baby', 'fa-tools', 'fa-credit-card',
    'fa-bus', 'fa-train', 'fa-taxi', 'fa-bicycle',
];

// v1.41.52：收入分类、支付方式各有自己的一套图标，弹窗里切换类型时整套跟着换。
// 每个字形都已在 vendor/fontawesome/css/all.min.css 里核过 :before 存在，避免出现空白格。
const INCOME_ICON_OPTIONS = [
    'fa-sack-dollar', 'fa-money-bill-wave', 'fa-hand-holding-dollar', 'fa-coins',
    'fa-chart-line', 'fa-arrow-trend-up', 'fa-chart-simple', 'fa-percent',
    'fa-piggy-bank', 'fa-landmark', 'fa-building-columns', 'fa-circle-dollar-to-slot',
    'fa-money-bill-transfer', 'fa-file-invoice-dollar', 'fa-receipt', 'fa-rotate-left',
    'fa-gift', 'fa-briefcase', 'fa-laptop-code', 'fa-store',
    'fa-house', 'fa-building', 'fa-seedling', 'fa-star', 'fa-wallet', 'fa-ellipsis',
];
const PAYMENT_ICON_OPTIONS = [
    'fa-wallet', 'fa-money-bill-wave', 'fa-credit-card', 'fa-building-columns',
    'fa-mobile-screen-button', 'fa-coins', 'fa-piggy-bank', 'fa-qrcode',
    'fa-money-check-dollar', 'fa-receipt', 'fa-hand-holding-dollar', 'fa-sack-dollar',
    'fa-building', 'fa-circle-dollar-to-slot', 'fa-money-bill-transfer',
    'fa-file-invoice-dollar', 'fa-landmark', 'fa-store', 'fa-gift', 'fa-ellipsis',
];
const CAT_TYPE_DEFAULTS = {
    expense: { icon: 'fa-utensils', color: '#ff6b6b' },
    income: { icon: 'fa-sack-dollar', color: '#00b894' },
    payment: { icon: 'fa-wallet', color: '#0984e3' },
};
function iconOptionsFor(type) {
    if (type === 'income') return INCOME_ICON_OPTIONS;
    if (type === 'payment') return PAYMENT_ICON_OPTIONS;
    return ICON_OPTIONS;
}

const COLOR_OPTIONS = [
    '#ff6b6b', '#4ecdc4', '#ff9ff3', '#feca57', '#a29bfe',
    '#fd79a8', '#e17055', '#6c5ce7', '#00cec9', '#636e72',
    '#00b894', '#0984e3', '#e84393', '#d63031', '#fdcb6e',
    '#55a3ff', '#ff7a45', '#9b59b6', '#26de81', '#fc5c65',
];

// 用户自己决定每个资产类别归到哪一类（固定资产 / 流动资产 / 长期投资 / 其他投资）
const BAL_CLASS_TAGS = ['流动资产', '长期投资', '固定资产', '其他投资'];
const BAL_CLASS_TAG_DEFAULT = {
    cash: '流动资产', mmf: '其他投资', fixed: '流动资产',
    stock: '长期投资', gold: '长期投资', other: '其他投资',
};

// 月度账单 / 资产负债页共用的「自定义列」数据源（有序）。
// kind: asset=资产类别(存进 state.balances 的 cat) / liab=负债列 / ret=收益列(存进 state.returns)。
// 改名 / 删除 / 新增 / 拖拽排序都只改这一个数组，两处页面都从它渲染。
const DEFAULT_SHEET_COLS = [
    { key: 'cash', kind: 'asset', label: '现金', icon: 'fa-wallet', color: '#34c759' },
    { key: 'mmf', kind: 'asset', label: '货币基金', icon: 'fa-piggy-bank', color: '#007aff' },
    { key: 'fixed', kind: 'asset', label: '定期存款', icon: 'fa-vault', color: '#5856d6' },
    { key: 'stock', kind: 'asset', label: '股票基金', icon: 'fa-chart-line', color: '#ff9500' },
    { key: 'gold', kind: 'asset', label: '黄金', icon: 'fa-coins', color: '#ffcc00' },
    { key: 'other', kind: 'asset', label: '其他', icon: 'fa-box-open', color: '#8e8e93' },
    { key: 'liab', kind: 'liab', label: '负债', icon: 'fa-credit-card', color: '#ff3b30' },
    { key: 'ret', kind: 'ret', label: '收益', icon: 'fa-sack-dollar', color: '#30b0c7' },
];

// ---- State ----
let state = {
    transactions: [],
    categories: [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES],
    budgets: [],
    paymentMethods: [...DEFAULT_PAYMENT_METHODS],
    accounts: DEFAULT_ACCOUNTS.map(a => ({ ...a })),
    balances: [],
    returns: [],               // 投资收益：{id, member, accountId, month, amount}
    lendings: [],              // 借出款：{id, person, amount, lendDate, dueDate, repaidAt, createdAt, updatedAt}
    reviews: { monthly: {}, yearly: {} },  // 自己写的月度/年度回顾（全家一份，不按成员分）
    recurring: [],               // 周期记账规则：{id, type, amount, categoryId, paymentMethod, note, member, dayOfMonth, startDate, untilDate, lastRunPeriod, active}
    pendingRecurring: [],        // 到点生成、但还没入账的周期账（本机待办队列，不参与同步）
    recurringSkipped: {},        // 'ruleId|日期' -> true：手动跳过的期次，不再重复生成
    returnPeriod: 'month',
    returnYear: null,
    returnMonth: null,
    // v1.42.0：投资页默认改为「收益率 + 折线图」——投资看的是收益率，不是绝对金额。
    returnChartType: 'line',
    returnCalMetric: 'rate',     // v1.42.0 月度格子默认收益率（原 amount）
    tacTab: 'stats',           // 总资产变动模块：区间统计 / 变动趋势
    returnMetric: 'rate',        // v1.42.0 主图默认收益率（原 amount）
    returnCalMode: 'month',      // 月度格子：月收益（12 格）/ 年收益（按年一格）
    returnCalYear: null,         // 月收益视图看哪一年；null = 跟随页面年份
    returnGran: null,
    returnScopeOpen: false,      // 口径那行小字：详情是否展开
    closeMonth: null,            // 月度结账清单盯哪个月；null = 最近一个已过完的月
    closeCollapsed: true,        // 报表页结账清单默认收起，只留标题 + 待办数（本地 UI 偏好，不进云同步）
    balancePeriod: 'month',
    balanceYear: null,
    balanceMonth: null,
    balanceMetric: 'asset',
    balanceChartType: 'line',
    balanceDim: 'cat',
    balanceGran: null,
    settings: { currency: '¥', theme: 'light', defaultPaymentMethod: '微信', defaultView: 'transactions', autoOpenAdd: false },
    currentView: 'transactions',
    transactionFilter: 'all',
    searchQuery: '',
    monthFilter: '',
    excludedAnomalies: {},       // txnId -> true：用户手动"排除"的异常订单，不再在徽标/提示/只看异常里出现；可单笔或一键恢复
    closedExclude: {},           // accountId -> true=排除 / false=点过「恢复」的墓碑；月结里"真的没有余额"的账户，不当待办；随账本同步（并集 + 本地优先）
    // v1.39.67：本机存储层的"重复值编码"字典（短码 -> 明文名）。只服务 localStorage 这一份
    // 本机副本，不进云同步/备份/Excel——那些通道一律明文，旧版本 App 也读得懂。
    memberCodes: {},             // 如 m1 -> 本人
    pmCodes: {},                 // 如 p1 -> 微信
    reportPeriod: 'month',
    reportYear: null,
    reportMonth: null,
    deleted: { transactions: [], categories: [], budgets: [], paymentMethods: [], accounts: [], balances: [], returns: [], members: [], insuranceMembers: [], insurance: [], insuranceTypes: [], recurring: [], cols: [], currencies: [] },  // soft-delete markers  // soft-delete markers
    pmAddedAt: {},          // payment method name -> when it was added (names are the identity)
    pmStyles: {},           // v1.41.52 支付方式的图标/颜色：name -> {icon, color, updatedAt}。名字数组本身不动
    lastExportAt: 0,        // 最近一次导出的时间戳，用于备份提醒
    fundTargets: { cash: 0, steady: 0, growth: 0 },
    insuranceMembers: [...DEFAULT_INSURANCE_MEMBERS],
    insuranceMemberAddedAt: {},  // 保险成员名 -> 添加时间（名字即身份，同家庭成员）
    insurancePolicies: [],   // {id, type, member, covered, amount, premium, createdAt, updatedAt}
    insuranceTypes: [...INSURANCE_TYPES],   // 险种清单（可改名 / 删除，名字即身份，同保险成员）
    insuranceTypeAddedAt: {},  // 险种名 -> 添加时间（名字即身份，删除按墓碑裁决）
    balanceMembers: ['本人'],   // 家庭资产负债表的成员名单
    memberAddedAt: {},        // 成员名 -> 添加时间（名字就是身份，同支付方式的做法）
    balanceOwner: 'all',       // 当前筛选：'all' 或某成员
    purgeSampleDone: false,   // 示例数据残留已清过一次（v1.39.26），只清一次就不再清
    balClassTags: Object.assign({}, BAL_CLASS_TAG_DEFAULT),  // 每个资产类别归到哪一类（固定资产/流动资产/长期投资/其他投资）
    sheetCols: DEFAULT_SHEET_COLS.map(c => ({ ...c })),       // 月度账单/资产负债页共用的自定义列（见下方 helper）
    currencies: DEFAULT_CURRENCY_LIST.map(c => ({ ...CURRENCY_DEFS[c] })),  // 用户自己的币种清单（默认美元+港币，可自建）
    fxRates: {},                 // 汇率（按月×币种）：{ '2026-10': { USD: 7.15, HKD: 0.92 } }
    sheetColOrder: {},            // 列的顺序按成员各排各的：sheetColOrder[成员] = [列key…]（没设 = 用默认顺序）
    hiddenItems: {},              // 收起来的行/列：hiddenItems[成员][月份] = { cols:[], accounts:[] }（本地 UI 状态，不进云同步）
    hiddenForever: {},            // v1.41.17：按成员长期收起的行/列，跨月生效（本地 UI，不进云同步）
    hiddenForeverMigrated: false, // 把「当前月已收起的」并进长期集合，只做一次
    monthlyOpen: {},              // 月度账单「账户×渠道」开关，按成员分别记录：monthlyOpen[member][accountId][cat]=true/false（显式覆盖）；不写=按自动规则（该成员上个月记过才开）
    moneyVisibleByPage: { balance: false, funds: false, returns: false },  // 每页独立的金额眼睛状态（默认全闭眼）
    reportMetric: 'expense',
    breakdownExpanded: false,
    reportChartType: 'pie',
    reportGranularity: null,
    editingTransactionId: null,
    editingCategoryId: null,
    selectedTransactionType: 'expense',
    selectedCategoryType: 'expense',
    selectedCategoryId: null,
    selectedIcon: 'fa-utensils',
    selectedColor: '#ff6b6b',
};

// ---- 数组字段兜底（v1.39.99）----
// state 里这些字段永远是数组：写进去的时候统一过一道，调用处就可以直接用
// state.balances.map(...) / state.accounts.filter(...)，不用每处再写 `|| []`
// （以前 175 处直接用、50 处带 || []、19 处写成 (state.X || [])，三种写法混着，
//   漏一处就是 undefined.map 抛错、整页渲染中断 —— 这里收成一处。）
const ARRAY_STATE_FIELDS = ['transactions', 'categories', 'budgets', 'paymentMethods', 'accounts', 'balances', 'returns', 'lendings', 'recurring', 'pendingRecurring', 'insuranceMembers', 'insurancePolicies', 'balanceMembers', 'sheetCols', 'currencies'];
function ensureArrayFields() {
    ARRAY_STATE_FIELDS.forEach(k => {
        if (!Array.isArray(state[k])) state[k] = [];
    });
    // 支付方式样式是对象不是数组，单独兜底（老账本没这个键）
    if (!state.pmStyles || typeof state.pmStyles !== 'object') state.pmStyles = {};
    // 回顾是对象不是数组，单独兜底（老账本没有这两个键）
    if (!state.reviews || typeof state.reviews !== 'object') state.reviews = {};
    if (!state.reviews.monthly || typeof state.reviews.monthly !== 'object') state.reviews.monthly = {};
    if (!state.reviews.yearly || typeof state.reviews.yearly !== 'object') state.reviews.yearly = {};
    // deleted 里那十三个墓碑列表同理（老数据可能缺键）
    if (!state.deleted || typeof state.deleted !== 'object') state.deleted = {};
    Object.keys(state.deleted).forEach(k => {
        if (Array.isArray(state.deleted[k])) return;
        if (k === 'cols' || k === 'currencies' || Array.isArray(state.deleted[k])) {
            state.deleted[k] = Array.isArray(state.deleted[k]) ? state.deleted[k] : [];
        }
    });
    ['transactions','categories','budgets','paymentMethods','accounts','balances','returns','recurring',
     'members','insuranceMembers','insurance','insuranceTypes','cols','currencies'].forEach(k => {
        if (!Array.isArray(state.deleted[k])) state.deleted[k] = [];
    });
    if (!Array.isArray(state.insuranceTypes)) state.insuranceTypes = [];
    if (!state.insuranceTypeAddedAt || typeof state.insuranceTypeAddedAt !== 'object') state.insuranceTypeAddedAt = {};
}

// v1.41.52：支付方式样式从本机 / 云端 / 备份读进来时的唯一入口。
// 只认白名单形状，颜色必须是 #hex（渲染时会拼进 style，防注入），其余一律丢弃。
function normalizePmStyles(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach(k => {
        const v = raw[k];
        if (!v || typeof v !== 'object') return;
        const icon = (typeof v.icon === 'string' && /^fa-[a-z0-9- ]+$/i.test(v.icon)) ? v.icon : '';
        const color = (typeof v.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v.color)) ? v.color : '';
        if (!icon && !color) return;
        out[k] = { icon, color, updatedAt: Number(v.updatedAt) || 0 };
    });
    return out;
}

// ============================================================
//  复合键层（v1.41.0）
// ============================================================
//  state 里凡是「几个维度拼起来当键」的地方，都在这里拼、在这里拆，
//  别处不再手写 '__'。现在收着这几套（存储形状各不相同，但键的拼法统一了）：
//
//    锁       monthlyOpen[成员][账户][币种][类别] = true/false
//    隐藏     hiddenItems[成员][月份] = { cols:[], accounts:[], rows:[] }
//    列序     sheetColOrder[成员] = [列key…]
//    账户序   账户.orders[成员] = n
//    草稿     monthlyDrafts[成员] = { bal:{}, ret:{}, flow:{}, wt:{} }
//    归属     账户.members = [成员名…]
//
//  键的形状（改了会影响存量数据，必须配套迁移，迁移函数见 normalizeBalanceIds /
//  normalizeReturnIds）：
//    格子键      账户__币种__类别      草稿用；__ret / __flow / __wt 是特殊类别
//    账户币种键  账户__币种            隐藏的「行」用
//    余额记录键  成员__账户__币种__类别__月份
//    收益记录键  成员__账户__币种__月份
const KEY_SEP = '__';

// 格子键：账户 × 币种 × 类别
function cellKey(accountId, cur, cat) {
    return accountId + KEY_SEP + (cur || 'CNY') + KEY_SEP + (cat || '');
}
// 账户 × 币种
function acctCurKey(accountId, cur) {
    return accountId + KEY_SEP + (cur || 'CNY');
}
// 余额记录 id：成员 × 账户 × 币种 × 类别 × 月份
function balanceRecordId(member, accountId, cur, cat, month) {
    return member + KEY_SEP + accountId + KEY_SEP + (cur || 'CNY') + KEY_SEP + cat + KEY_SEP + month;
}
// 收益记录 id：成员 × 账户 × 币种 × 月份
function returnRecordId(member, accountId, cur, month) {
    return member + KEY_SEP + accountId + KEY_SEP + (cur || 'CNY') + KEY_SEP + month;
}
// 保险：类型__序号（保险单的 id）
function insurancePolicyId(type, n) { return type + KEY_SEP + n; }
// 保险：成员__账户__月份
function insuranceAccountKey(member, accountId, month) {
    return member + KEY_SEP + accountId + KEY_SEP + month;
}
// 拆格子键
function parseCellKey(key) {
    const p = String(key || '').split(KEY_SEP);
    return { accountId: p[0] || '', cur: p[1] || 'CNY', cat: p[2] || '' };
}
// 拆账户币种键
function parseAcctCurKey(key) {
    const p = String(key || '').split(KEY_SEP);
    return { accountId: p[0] || '', cur: p[1] || 'CNY' };
}

let charts = {};

// ---- Storage ----
const STORAGE_KEY = 'bookkeeping_app_data';

// 每台安装一个唯一 id：iCloud 同步用它区分「我自己写的」和「别的设备写的」。
// 之前用 deviceName === 'Mac' 判断，两台 Mac 会互相把对方的改动当成自己的而丢掉。
const DEVICE_ID = (function () {
    const KEY = STORAGE_KEY + '_device_id';
    try {
        let v = localStorage.getItem(KEY);
        if (!v) { v = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); localStorage.setItem(KEY, v); }
        return v;
    } catch (e) { return 'dev_transient'; }
})();

// 节流写入：连续改动只在约 400ms 内落盘一次，避免每记一笔都把整本账重新序列化。
// 关页面 / 切后台时强制补写，保证不丢。
let __saveTimer = null;
let __lastSavedBytes = 0;      // 最近一次序列化出来的字节数
let __storageError = '';         // 非空表示存盘失败，需要醒目提示

// ---- v1.39.67 本机存储层：压缩 + 重复值编码（只作用于 localStorage 这一份本机副本）----
// ① 重复值编码：交易的 type/member/paymentMethod 写成短码、不再存 createdAt。
//    存前编码、读后解码，内存里永远是明文——界面/报表/Excel/云同步全部无感。
// ② deflate 压缩：编码后的 JSON 经 fflate 压成 base64 存（LZ1: 前缀），实测 11 倍。
// 为什么只在本机做：云端/备份/iCloud 保持明文结构，任何旧版本 App 都读得懂，
// 从根上消除"新旧数据格式在唯一一份云端账本里打架"的风险（砍 id/删字段若直接改
// 同步格式，旧设备会把新格式推乱，这正是该方案被否的原因）。
// fflate 选同步 API（deflateSync/inflateSync）而非 CompressionStream：保存链路
// （saveStateNow/flushState）是同步的，且每次切后台都会触发，不能等异步流。
const LOCAL_Z_PREFIX = 'LZ1:';               // 本机压缩标记：LZ1 + base64(zlib)
const LOCAL_Z_THRESHOLD = 24 * 1024;         // 不到 24KB 的账本不折腾
const TXN_TYPE_ENC = { expense: 'e', income: 'i', transfer: 't' };
const TXN_TYPE_DEC = { e: 'expense', i: 'income', t: 'transfer' };
let __loadFailed = false;   // 本机数据读不出来（更新版本写的格式/损坏）→ 禁止保存和同步，
                            // 绝不能用默认空状态覆盖真数据，更不能把空账本推上云端
const __usedIds = new Set();   // v1.39.68：已占用的 id，uid() 发号前查重，撞了重发

// ---- v1.41.74 数据保险丝 ----
// 主存档整个不见了（不是"读不出来"，是键直接没了：被系统清理、被清网站数据、被单独删掉），
// 而本地副本 bookkeeping_app_data_prev 还在 → 说明这台机器以前有账。
// 这时候绝不能静默当成"新账本"继续跑：先停保存、停同步，问用户要不要从副本恢复。
// 注意 __loadFailed 管的是"读出来了但解析不了"，__loadLost 管的是"根本没东西可读"，两回事。
const STORAGE_PREV_KEY = 'bookkeeping_app_data_prev';    // 上一次的本地副本（每天轮一份）
const STORAGE_PREV_DAY = 'bookkeeping_app_data_prev_day'; // 副本是哪天轮的（YYYY-MM-DD）
// 只有"存档丢了、用户选择了先按空账本打开"这一条罕见路径才会写它，而且永不自动覆盖、永不自动轮换：
// 那份数据是唯一的救命稻草，不能因为用户第二天随手记了一笔就被换掉。
const STORAGE_RESCUE_KEY = 'bookkeeping_app_data_rescue';
let __loadLost = false;
let __prevCandidate = null;   // 检测到"存档丢失"时，这里存着待恢复的副本原文

// 只要有一条成立，就禁止写盘和同步
function storageBlocked() { return __loadFailed || __loadLost; }

function packForStorage(text) {
    try {
        if (!window.fflate || text.length <= LOCAL_Z_THRESHOLD) return text;
        const packed = LOCAL_Z_PREFIX + bytesToBase64(fflate.deflateSync(fflate.strToU8(text)));
        return packed.length < text.length ? packed : text;   // 压不动就别白折腾（同 encodeSyncPayload）
    } catch (e) { return text; }
}

function unpackFromStorage(raw) {
    if (typeof raw !== 'string' || raw.indexOf(LOCAL_Z_PREFIX) !== 0) return raw;
    if (!window.fflate) throw new Error('缺少解压组件（fflate 未加载）');
    return fflate.strFromU8(fflate.inflateSync(base64ToBytes(raw.slice(LOCAL_Z_PREFIX.length))));
}

// v1.41.74：每天轮一份本地副本（bookkeeping_app_data_prev）。
// 参数是"写新值之前的主存档原文"——由 saveStateNow 在写盘前读下来、写盘成功后才传进来，
// 这样副本永远不会抢走主存档需要的配额。
function rememberLocalPrev(prevRaw) {
    try {
        if (!prevRaw) return;                                          // 没有旧数据可留
        const today = _ymd(Date.now());
        if (localStorage.getItem(STORAGE_PREV_DAY) === today) return;   // 今天已经轮过
        if (prevRaw.length > 2 * 1024 * 1024) return;                   // 太大就别翻倍占空间
        // 旧存档是空的、而已有的副本里有真数据 → 绝不能拿空账本盖掉那份能救命的东西。
        // 场景：存档丢了 → 用户点了"先按空账本打开" → 第二天第一次保存正好走到这里。
        if (localStorage.getItem(STORAGE_PREV_KEY) && ledgerRawIsEmpty(prevRaw)) return;
        localStorage.setItem(STORAGE_PREV_KEY, prevRaw);
        localStorage.setItem(STORAGE_PREV_DAY, today);
    } catch (e) { /* 空间不够就放弃这份副本，绝不能挡住正常保存 */ }
}

// 一份存档原文里到底有没有真数据（解不开就当成"有"，宁可不动副本）
function ledgerRawIsEmpty(raw) {
    try {
        const d = JSON.parse(unpackFromStorage(raw));
        return !((d.transactions || []).length + (d.balances || []).length + (d.returns || []).length);
    } catch (e) { return false; }
}

// 「清空全部」专用：连本机的历史副本一起清掉，并把今天的轮换名额占掉，
// 免得紧随其后的那次保存又把刚删掉的旧账捞回来当副本。
function clearLocalPrevCopies() {
    try {
        localStorage.removeItem(STORAGE_PREV_KEY);
        localStorage.removeItem(STORAGE_RESCUE_KEY);
        localStorage.setItem(STORAGE_PREV_DAY, _ymd(Date.now()));
    } catch (e) { /* 删不掉也不能挡住清空流程 */ }
}

// 名字 -> 短码（懒分配，码只进本机存储）。守卫：新码不能撞上任何现存明文名字，
// 否则解码时会把真名字误当成码。
function shortCodeFor(name, codeMap, plainNames, prefix) {
    for (const k in codeMap) if (codeMap[k] === name) return k;
    let n = Object.keys(codeMap).length + 1, code;
    do { code = prefix + (n++); } while (codeMap[code] || plainNames.indexOf(code) >= 0);
    codeMap[code] = name;
    return code;
}

// 存前编码：只动 data 里的浅拷贝，绝不碰 state（云端同步读的是内存里的明文）。
function encodeStorageState(data) {
    const memberNames = [...new Set([...state.balanceMembers, ...state.insuranceMembers])];
    const pmNames = [...new Set(state.paymentMethods)];
    state.transactions.forEach(t => {
        if (!t) return;
        if (t.member) memberNames.push(t.member);
        if (t.paymentMethod) pmNames.push(t.paymentMethod);
    });
    data.transactions = state.transactions.map(t => {
        if (!t) return t;
        const c = Object.assign({}, t);
        if (TXN_TYPE_ENC[c.type]) c.type = TXN_TYPE_ENC[c.type];
        if (c.member) c.member = shortCodeFor(c.member, state.memberCodes, memberNames, 'm');
        if (c.paymentMethod) c.paymentMethod = shortCodeFor(c.paymentMethod, state.pmCodes, pmNames, 'p');
        delete c.createdAt;   // v1.39.67：存储里不存 createdAt（updatedAt 已够合并裁判和墓碑判死用）
        return c;
    });
    return data;
}

// 读后解码：短码还原成明文；明文字段原样保留（新旧格式混存时都得认）。
// 注意不删 createdAt——旧账本磁盘上带来的 createdAt 留在内存里当排序次级键挺好。
function decodeStorageState(data) {
    const mm = state.memberCodes || {}, pm = state.pmCodes || {};
    (data.transactions || []).forEach(t => {
        if (!t) return;
        if (TXN_TYPE_DEC[t.type]) t.type = TXN_TYPE_DEC[t.type];
        if (t.member != null && mm[t.member] !== undefined) t.member = mm[t.member];
        if (t.paymentMethod != null && pm[t.paymentMethod] !== undefined) t.paymentMethod = pm[t.paymentMethod];
    });
    return data;
}

// 合并远端数据后若本地内容其实没变，就只落盘、不回推 iCloud。
// 否则两台设备会互相触发对方的「远端有更新」，无限来回写。
let __suppressSyncSchedule = false;

function saveState() {
    if (__saveTimer) return;                       // 已排队，等这次窗口结束统一写
    __saveTimer = setTimeout(() => { __saveTimer = null; saveStateNow(); }, 400);
}

function flushState() {
    if (__saveTimer) { clearTimeout(__saveTimer); __saveTimer = null; }
    saveStateNow();
}

// 保存一份生成的文件。桌面版 WKWebView 不认 <a download> 那套（点了没反应），
// 必须交给原生「存储」面板；浏览器里仍用 object URL 下载。
// 返回 true 表示用户取消了保存。
function saveGeneratedFile(blob, filename) {
    if (isElectron() && window.electronAPI && typeof window.electronAPI.saveFile === 'function') {
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = () => {
                const base64 = String(reader.result).split(',')[1] || '';
                window.electronAPI.saveFile({ name: filename, base64 })
                    .then(saved => resolve(saved === 'cancelled'))
                    .catch(() => { showToast('保存失败', 'error'); resolve(true); });
            };
            reader.onerror = () => { showToast('读取数据失败', 'error'); resolve(true); };
            reader.readAsDataURL(blob);
        });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return Promise.resolve(false);
}

function saveStateNow() {
    // v1.39.67：本机数据读不出来时绝不保存——否则默认空状态会覆盖真数据，
    // 接着同步再把空账本推上去，三台设备一起空。
    // v1.41.74：__loadLost（存档整个不见了、等他决定要不要从副本恢复）同样禁止写盘。
    if (storageBlocked()) {
        __storageError = __loadLost
            ? '本机账本不见了，已暂停保存和同步，等你决定是否从本地副本恢复。'
            : '本机账本格式读不出（可能是更新版本写入的），已停止保存。请更新 App 后重试。';
        renderStorageWarning();
        return;
    }
    const data = {
        purgeSampleDone: state.purgeSampleDone,
        transactions: state.transactions,
        categories: state.categories,
        budgets: state.budgets,
        paymentMethods: state.paymentMethods,
        accounts: state.accounts,
        balances: state.balances,
        returns: state.returns,
        // v1.41.44：借出款台账和手写回顾以前只进同步载荷、没进本机这份，
        // 断网 / 关同步时本机刷新就看不到。两份都补上（同步按 updatedAt 较新胜，不会打架）。
        lendings: state.lendings,
        reviews: state.reviews,
        fundTargets: state.fundTargets,
        insuranceMembers: state.insuranceMembers,
        insuranceMemberAddedAt: state.insuranceMemberAddedAt,
        insurancePolicies: state.insurancePolicies,
        // v1.41.76：险种清单（v1.41.6 改成可编辑）以前只进了同步载荷、漏了本机这份。
        // loadState 一直在读 data.insuranceTypes，读不到就种回默认 8 种，于是：
        //  · 新增的险种：刷新即消失（没有墓碑可救，它压根没落过盘）
        //  · 改名的险种：旧名被墓碑过滤、新名又没落盘 → 新旧都没了，险种总数还少一个
        //  · 四笔钱「保险保障」总保额按险种清单逐项加，这些保单的保额会凭空少掉
        // 而「按成员的年保费」直接遍历保单、不受影响 → 同一页面两个数对不上。
        // 这是第三次同类问题了（v1.39.65 excludedAnomalies、v1.41.5 closedExclude），
        // 所以配了 test/storage-guard.js 做静态护栏，第四次不用靠肉眼。
        insuranceTypes: state.insuranceTypes,
        insuranceTypeAddedAt: state.insuranceTypeAddedAt,
        balanceMembers: state.balanceMembers,
        memberAddedAt: state.memberAddedAt,
        settings: state.settings,
        categoryVersion: state.categoryVersion || 2,
        deleted: state.deleted,
        pmAddedAt: state.pmAddedAt,
        pmStyles: state.pmStyles || {},
        lastExportAt: state.lastExportAt,
        recurring: state.recurring,
        // 待确认队列和"这期我跳过了"的标记必须落盘：
        // 不存的话刷新一次，被跳过的那期又会冒出来，等于跳过没生效。
        pendingRecurring: state.pendingRecurring,
        recurringSkipped: state.recurringSkipped || {},
        monthlyOpen: state.monthlyOpen || {},  // 月度账单「账户×渠道」开关状态（本地 UI，不进 iCloud 同步）
        hiddenItems: state.hiddenItems || {},  // v1.39.95：收起来的行/列（本地 UI，不进 iCloud 同步）
        hiddenForever: state.hiddenForever || {},          // v1.41.17：跨月长期收起（本地 UI，不进 iCloud 同步）
        hiddenForeverMigrated: !!state.hiddenForeverMigrated,
        sheetColOrder: state.sheetColOrder || {},  // v1.39.96：列顺序按成员各排各的（跟着数据一起同步）
        // v1.39.67 修复 v1.39.65 漏存：异常订单「排除」列表此前没进本机存储，
        // 关网刷新即丢（有网时靠从云端合并回来"看起来"没丢）。
        excludedAnomalies: state.excludedAnomalies,
        // v1.41.5：月结「排除的无余额账户」以前只进了同步载荷、没进本机存储，
        // loadState 一直在读，刷新一次就丢。这里补上落盘。
        closedExclude: state.closedExclude || {},
        // 存储层短码字典：没有它，存成的短码就解不回来了
        memberCodes: state.memberCodes || {},
        pmCodes: state.pmCodes || {},
        // B02 修复：资产归类(balClassTags)与自定义列(sheetCols)以前漏写，刷新/同步后退回默认
        balClassTags: state.balClassTags,
        sheetCols: state.sheetCols,
        // 币种清单与汇率（v1.39.89）：不存的话换算就没了、币种列表也回到默认
        currencies: state.currencies,
        fxRates: state.fxRates,
        moneyVisibleByPage: state.moneyVisibleByPage,  // 每页独立的金额眼睛状态
        // 成员筛选和三个页面的时间档：以前每次打开都回到"全部 + 月报"，
        // 天天看同一本账的人等于每天重新点一遍。
        uiPrefs: {
            balanceOwner: state.balanceOwner,
            balancePeriod: state.balancePeriod,
            reportPeriod: state.reportPeriod,
            returnPeriod: state.returnPeriod,
            // v1.41.81：closeMonth 不再落盘。月度结账每个月都是新任务，记住上次选的月份
            // 会让清单永远停在那个月（12 月打开还显示 10 月）；现在关掉 App 再开回「上月」。
            closeCollapsed: !!state.closeCollapsed,
        },
    };
    // v1.39.67：先编码（短码+去 createdAt，只动浅拷贝）再压缩，然后才落盘。
    // __lastSavedBytes 记的是"实际存进去的字符串长度"——数据体检的占用%以此为准。
    encodeStorageState(data);
    const text = JSON.stringify(data);
    const stored = packForStorage(text);
    __lastSavedBytes = stored.length;
    // v1.41.74：先写主存档、成功了再把"上一版"记成副本。
    // 反过来（先写副本）会在配额将满时用副本把主存档需要的空间先吃掉，
    // 等于为了保护旧数据而让新数据存不进去。
    let __prevBeforeWrite = null;
    try { __prevBeforeWrite = localStorage.getItem(STORAGE_KEY); } catch (e) { __prevBeforeWrite = null; }
    try {
        localStorage.setItem(STORAGE_KEY, stored);
        if (__storageError) { __storageError = ''; renderStorageWarning(); }
    } catch (e) {
        // 写不进去绝不能装作成功：内存里还在，但关掉就没了
        const quota = e && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22);
        // v1.41.74：配额满时先把本地副本丢掉再试一次 —— 当前这笔账必须存进去，
        // 不能为了保护一天前的副本让今天的记录丢掉。
        if (quota) {
            let freed = false;
            try {
                if (localStorage.getItem(STORAGE_PREV_KEY)) {
                    localStorage.removeItem(STORAGE_PREV_KEY);
                    localStorage.removeItem(STORAGE_PREV_DAY);
                    freed = true;
                }
            } catch (e2) { /* 删不掉就算了 */ }
            if (freed) {
                try {
                    localStorage.setItem(STORAGE_KEY, stored);
                    __storageError = '';
                    renderStorageWarning();
                    showToast('存储空间不足，已清掉本地副本腾出空间，这次的改动保存好了', 'info', 6000);
                    if (!__suppressSyncSchedule) { scheduleICloudSync(); scheduleRemoteSync(); }
                    return;
                } catch (e3) { /* 还是不行，走下面的报错 */ }
            }
        }
        __storageError = quota
            ? '浏览器存储空间已满，新改动无法保存！请立刻用「导出备份」存一份，然后删除历史记录。'
            : ('保存失败：' + ((e && e.message) || '未知错误'));
        renderStorageWarning();
        showToast(__storageError, 'error');
        return;                       // 没存成功，不要触发同步
    }
    // 主存档写成功了，才轮到留副本（失败也不报错，副本只是保险）
    rememberLocalPrev(__prevBeforeWrite);
    renderStorageWarning();

    // Trigger iCloud sync (debounced)
    if (!__suppressSyncSchedule) {
        scheduleICloudSync();
        scheduleRemoteSync();
    }
}

// localStorage 上限约 5MB，到 80% 就先提醒，别等写失败才知道
const STORAGE_SOFT_LIMIT = 4 * 1024 * 1024;

function renderStorageWarning() {
    const bar = document.getElementById('storageWarning');
    if (!bar) return;
    const nearLimit = __lastSavedBytes > STORAGE_SOFT_LIMIT;
    if (!__storageError && !nearLimit) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
    bar.classList.remove('hidden');
    const mb = (__lastSavedBytes / 1024 / 1024).toFixed(2);
    if (__storageError) {
        bar.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i>
            <span>${_esc(__storageError)}（当前约 ${mb} MB）</span>
            <button class="secondary-btn" onclick="exportSyncJSON()"><i class="fa-solid fa-download"></i> 立即备份</button>`;
    } else {
        bar.innerHTML = `<i class="fa-solid fa-circle-info"></i>
            <span>账本已约 ${mb} MB，接近浏览器 5 MB 存储上限，建议先点「导出备份」。</span>
            <button class="secondary-btn" onclick="exportSyncJSON()">备份</button>`;
    }
}

// ==================== 删除撤销 ====================
// 删除是"打墓碑 + 从数组里摘掉"，所以撤销必须同时做两件事：把行放回去、把刚写的墓碑撤掉，
// 否则 applyTombstones 会立刻把它再删一遍。
const UNDO_BUCKET = {
    transactions: 'transactions', balances: 'balances', returns: 'returns',
    accounts: 'accounts', categories: 'categories', budgets: 'budgets',
    insurancePolicies: 'insurance', paymentMethods: 'paymentMethods',
    insuranceMembers: 'insuranceMembers', insuranceTypes: 'insuranceTypes',
    recurring: 'recurring',
};
let __undoStack = [];
let __undoSeq = 0;        // v1.41.74：撤销操作的序号（toast 靠它只撤自己那条）
let __lastUndoToken = null; // 最近一次 pushUndo 的序号，showUndoToast 默认认它

// rowsByCollection 例：{ transactions:[rowObj,...], accounts:[...] }；传对象快照，不传引用
function pushUndo(label, rowsByCollection) {
    const rows = {};
    let any = false;
    Object.keys(rowsByCollection || {}).forEach(coll => {
        const list = rowsByCollection[coll] || [];
        if (!list.length) return;
        rows[coll] = list.map(x => (x && typeof x === 'object' ? Object.assign({}, x) : x));
        any = true;
    });
    if (!any) return false;
    // v1.41.74：每次删除发一个 token。以前 toast 上的「撤销」一律调 undoLastDelete()，
    // 弹的是全局栈顶（后进先出）—— 连删 A、B 两笔后点 A 那条 toast，恢复的其实是 B，
    // 文案却还写着 A。现在按钮只撤"自己那条"。
    const token = ++__undoSeq;
    __undoStack.push({ label, rows, at: Date.now(), token });
    __lastUndoToken = token;
    if (__undoStack.length > 10) __undoStack.shift();
    return true;
}

function undoLastDelete(token) {
    // 指定了 token 就只撤那一条；没指定（老调用点 / 快捷键）才退化成栈顶
    let idx;
    if (token === undefined || token === null) idx = __undoStack.length - 1;
    else idx = __undoStack.findIndex(op => op && op.token === token);
    if (idx < 0) { showToast('这条删除已经撤销过了', 'info'); return false; }
    const op = __undoStack.splice(idx, 1)[0];
    if (!op) { showToast('没有可撤销的删除', 'error'); return false; }
    Object.keys(op.rows).forEach(coll => {
        const items = op.rows[coll] || [];
        const bucket = UNDO_BUCKET[coll];
        if (coll === 'claimAdd' || coll === 'claimDel') {
            items.forEach(one => {
                const p = state.insurancePolicies.find(x => x.id === one.policyId);
                if (!p) return;
                if (!Array.isArray(p.claims)) p.claims = [];
                if (coll === 'claimAdd') p.claims = p.claims.filter(c => c.id !== one.claimId);
                else if (one.claim && !p.claims.some(c => c.id === one.claim.id)) p.claims.push(Object.assign({}, one.claim));
                p.updatedAt = Date.now();
            });
        } else if (coll === 'recurConfirm') {
            // 把生成的交易收回去（写墓碑，别让另一台设备再把它带回来）、待确认项复原
            items.forEach(one => {
                (one.txns || []).forEach(id => {
                    if (state.transactions.some(t => t.id === id)) {
                        state.transactions = state.transactions.filter(t => t.id !== id);
                        addTombstone('transactions', id);
                    }
                });
                (one.pending || []).forEach(p => {
                    if (!Array.isArray(state.pendingRecurring)) state.pendingRecurring = [];
                    if (!state.pendingRecurring.some(x => x.id === p.id)) state.pendingRecurring.push(Object.assign({}, p));
                });
                (one.skips || []).forEach(k => { delete state.recurringSkipped[k]; });
            });
        } else if (coll === 'arraySnapshot') {
            // 整段数组换回清理前的样子（顺序、被删掉的重复条目都原样回来）
            items.forEach(snap => {
                if (!snap) return;
                if (Array.isArray(snap.rows) && Array.isArray(state[snap.snapColl])) {
                    state[snap.snapColl] = snap.rows.slice();
                } else if (snap.rows && typeof snap.rows === 'object'
                    && state[snap.snapColl] && typeof state[snap.snapColl] === 'object') {
                    // 对象型（比如 state.deleted 墓碑表）也整份换回来 ——
                    // 删币种时打了墓碑，不把墓碑一起撤销的话，恢复出来的记录又会被墓碑抹掉
                    state[snap.snapColl] = JSON.parse(JSON.stringify(snap.rows));
                }
            });
        } else if (coll === 'memberMove') {
            // 先按"并入后"的 id 删掉，再把原来的行塞回去（撞车被吃掉的那条也能复活）
            items.forEach(mv => {
                if (!Array.isArray(state[mv.coll])) return;
                const gone = new Set(mv.ids || []);
                state[mv.coll] = state[mv.coll].filter(r => !gone.has(r.id));
                (mv.rows || []).forEach(r => {
                    if (!state[mv.coll].some(x => x.id === r.id)) state[mv.coll].push(Object.assign({}, r));
                });
            });
        } else if (coll === 'insuranceMembers') {
            items.forEach(name => {
                if (!state.insuranceMembers.includes(name)) {
                    state.insuranceMembers.push(name);
                    state.insuranceMemberAddedAt[name] = Date.now();
                }
                if (Array.isArray(state.deleted.insuranceMembers)) {
                    state.deleted.insuranceMembers = state.deleted.insuranceMembers.filter(t => t.id !== name);
                }
            });
        } else if (coll === 'insuranceTypes') {
            // 险种名是字符串身份，撤销要连「添加时间」一起复活，否则会被自己的墓碑吃掉（同保险成员）。
            items.forEach(name => {
                if (!state.insuranceTypes.includes(name)) {
                    state.insuranceTypes.push(name);
                    state.insuranceTypeAddedAt[name] = Date.now();
                }
                if (Array.isArray(state.deleted.insuranceTypes)) {
                    state.deleted.insuranceTypes = state.deleted.insuranceTypes.filter(t => t.id !== name);
                }
            });
        } else if (coll === 'sheetCols') {
            // 把删掉的列按原位置插回去，并清掉它的墓碑
            items.forEach(s => {
                if (!s || !s.col) return;
                const at = Math.max(0, Math.min(s.index | 0, state.sheetCols.length));
                state.sheetCols.splice(at, 0, Object.assign({}, s.col));
                if (Array.isArray(state.deleted.cols)) {
                    state.deleted.cols = state.deleted.cols.filter(t => t.id !== s.col.key);
                }
            });
        } else if (coll === 'members') {
            // 成员名单是字符串数组，且要连"添加时间"一起复活，否则会被自己的墓碑吃掉
            items.forEach(name => {
                if (!state.balanceMembers.includes(name)) {
                    state.balanceMembers.push(name);
                    state.memberAddedAt[name] = Date.now();
                }
                if (Array.isArray(state.deleted.members)) {
                    state.deleted.members = state.deleted.members.filter(t => t.id !== name);
                }
            });
        } else if (coll === 'paymentMethods') {
            items.forEach(name => {
                if (!state.paymentMethods.includes(name)) {
                    state.paymentMethods.push(name);
                    state.pmAddedAt[name] = Date.now();      // 加得比删得晚，才不会被自己的墓碑吃掉
                }
            });
        } else {
            const target = state[coll];
            if (!Array.isArray(target)) return;
            items.forEach(row => {
                if (target.some(x => x.id === row.id)) return;
                const clone = Object.assign({}, row);
                clone.updatedAt = Date.now();
                target.push(clone);
            });
        }
        if (bucket && Array.isArray(state.deleted[bucket])) {
            const ids = new Set(items.map(x => (coll === 'paymentMethods' ? x : x.id)));
            state.deleted[bucket] = state.deleted[bucket].filter(t => !ids.has(t.id));
        }
    });
    saveState();
    refreshOpenSurfaces();
    if (op.rows.members) renderAccountManageList();
    if (op.rows.insuranceMembers || op.rows.insurancePolicies || op.rows.insuranceTypes) renderFourFunds();
    showToast('已撤销：' + op.label, 'success');
    return true;
}

// 撤销 / 删除之后，凡是"开着的面板"都要重画。
// 以前只重画当前视图，结果账户管理弹窗里刚撤销回来的账户要关掉重开才看得见。
function refreshOpenSurfaces() {
    renderView(state.currentView);
    refreshAccountLists();
    // 账户列表整块重画很便宜，不做"开着才画"的判断：
    // 以前就是这句偷懒，导致改了类型/分类之后弹窗里的下拉选项还留着旧数据。
    renderAccountManageList();
    const hist = document.getElementById('accountHistoryModal');
    if (hist && !hist.classList.contains('hidden')) {
        if (returnHistoryAccountId) renderReturnAccountHistory();
        else if (historyAccountId) renderAccountHistory();
    }
}

// 带「撤销」按钮的提示条
function showUndoToast(label) {
    const container = document.getElementById('toastContainer');
    if (!container) { showToast('已删除：' + label, 'success'); return; }
    const toast = document.createElement('div');
    toast.className = 'toast undo';
    toast.innerHTML = `<i class="fa-solid fa-trash-arrow-up"></i> 已删除「${_esc(label)}」`
        + `<button class="toast-undo-btn" type="button">撤销</button>`;
    const btn = toast.querySelector('.toast-undo-btn');
    // 绑住"这次删除"的序号：连删好几笔时，点哪条就撤哪条，不会撤错
    const token = __lastUndoToken;
    if (btn) btn.addEventListener('click', () => { undoLastDelete(token); toast.remove(); });
    container.appendChild(toast);
    setTimeout(() => { toast.classList.add('fade-out'); setTimeout(() => toast.remove(), 300); }, 8000);
}

// ==================== 周期记账 ====================
// 关键点：生成的交易 id 由「规则 id + 实际日期」决定，是确定性的。
// 这样同一台设备重复跑不会重复记，两台设备各自生成也会得到相同 id，合并时自然去重。
const RECUR_INTERVALS = { monthly: '每月', weekly: '每周', daily: '每天', yearly: '每年' };

// parseLocalDate 返回的是"当天中午"（为了躲时区/夏令时边界），
// 而周期落点建在当天零点；不统一基准的话首期会被 cur >= start 判假而丢掉。
function dayStart(d) {
    if (!d || isNaN(d.getTime())) return null;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function ymdStr(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// 列出规则在 [startDate, min(today, untilDate)] 之间的所有落点
function recurringOccurrences(rule, today) {
    const out = [];
    const start = dayStart(parseLocalDate(rule.startDate));
    if (!start) return out;
    const limit = dayStart(today || new Date());
    const cap = rule.untilDate ? dayStart(parseLocalDate(rule.untilDate)) : null;
    const end = (cap && cap < limit) ? cap : limit;
    if (!end || end < start) return out;

    const interval = rule.interval || 'monthly';
    let guard = 0;

    if (interval === 'monthly') {
        const day = Math.max(1, Math.min(31, Number(rule.dayOfMonth) || start.getDate()));
        let y = start.getFullYear(), m = start.getMonth();
        // 从起始月往后逐月推进，月末不足天数就夹到当月最后一天（31 号在 2 月记成 28/29）
        while (guard++ < 1200) {
            const cur = new Date(y, m, Math.min(day, getDaysInMonth(y, m + 1)));
            if (cur > end) break;
            if (cur >= start) out.push(cur);
            m += 1; if (m > 11) { m = 0; y += 1; }
        }
    } else if (interval === 'yearly') {
        let y = start.getFullYear();
        while (guard++ < 200) {
            const cur = new Date(y, start.getMonth(),
                Math.min(start.getDate(), getDaysInMonth(y, start.getMonth() + 1)));
            if (cur > end) break;
            if (cur >= start) out.push(cur);
            y += 1;
        }
    } else {
        const step = interval === 'weekly' ? 7 : 1;
        let cur = new Date(start);
        while (guard++ < 5000) {
            if (cur > end) break;
            out.push(cur);
            cur = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + step);
        }
    }
    return out;
}

// 到期的规则先进「待确认」队列，不直接变成交易：
// 人不在的时候让机器替自己记一笔，事后要么没发现、要么发现也删不干净。
// 返回新生成的待确认条目。
function runRecurringRules(silent) {
    if (!Array.isArray(state.recurring)) state.recurring = [];
    if (!Array.isArray(state.pendingRecurring)) state.pendingRecurring = [];
    if (!state.recurringSkipped || typeof state.recurringSkipped !== 'object') state.recurringSkipped = {};
    const today = new Date(); today.setHours(23, 59, 59, 999);
    const existing = new Set(state.transactions.map(t => t.id).concat(state.pendingRecurring.map(p => p.id)));
    const created = [];
    state.recurring.forEach(rule => {
        if (!rule || !rule.active) return;
        if (!state.categories.some(c => c.id === rule.categoryId)) return;   // 分类被删了就不记
        recurringOccurrences(rule, today).forEach(dt => {
            const dateStr = ymdStr(dt);
            const id = `rec_${rule.id}_${dateStr}`;
            if (existing.has(id)) return;
            if (state.recurringSkipped[`${rule.id}|${dateStr}`]) return;      // 这期被手动跳过过
            const item = {
                id, ruleId: rule.id,
                type: rule.type === 'income' ? 'income' : 'expense',
                amount: Number(rule.amount) || 0,
                categoryId: rule.categoryId,
                date: dateStr,
                time: rule.time || '',
                note: rule.note || '',
                paymentMethod: rule.paymentMethod || '现金',
                createdAt: Date.now(), updatedAt: Date.now(),
            };
            state.pendingRecurring.push(item);
            existing.add(id);
            created.push(item);
        });
    });
    if (created.length) {
        flushState();
        renderView(state.currentView);
        renderPendingRecurring();
        updateSidebarSummary();
        if (!silent) showToast(`周期记账有 ${created.length} 笔待确认`, 'info');
    }
    return created;
}

// ---- 待确认队列：入账 / 跳过 / 全部入账 ----
function pendingRecurringSorted() {
    return state.pendingRecurring.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function confirmPendingRecurring(id, amount) {
    if (!Array.isArray(state.pendingRecurring)) return false;
    const idx = state.pendingRecurring.findIndex(p => p.id === id);
    if (idx < 0) return false;
    const p = state.pendingRecurring[idx];
    const amt = (amount === undefined || amount === null || amount === '')
        ? (Number(p.amount) || 0) : (Number(amount) || 0);
    state.pendingRecurring.splice(idx, 1);
    let created = null;
    if (!state.transactions.some(t => t.id === p.id)) {
        created = {
            id: p.id, type: p.type, amount: amt, categoryId: p.categoryId, date: p.date,
            time: p.time || '', note: p.note || '', paymentMethod: p.paymentMethod || '现金',
            recurringRuleId: p.ruleId, createdAt: Date.now(), updatedAt: Date.now(),
            member: state.balanceOwner === 'all' ? (state.balanceMembers[0] || '本人') : state.balanceOwner,
        };
        state.transactions.push(created);
    }
    const label = created ? `${p.date} 的周期账` : '该期（账本里已有同一条，只移出待办）';
    const canUndo = pushUndo(label, { recurConfirm: [{ txns: created ? [created.id] : [], pending: [p], skips: [] }] });
    saveState();
    refreshOpenSurfaces();
    renderPendingRecurring();
    if (canUndo) showUndoToast(label);
    else showToast('已入账', 'success');
    return true;
}

function skipPendingRecurring(id) {
    if (!Array.isArray(state.pendingRecurring)) return false;
    const idx = state.pendingRecurring.findIndex(p => p.id === id);
    if (idx < 0) return false;
    const p = state.pendingRecurring[idx];
    state.pendingRecurring.splice(idx, 1);
    const key = `${p.ruleId}|${p.date}`;
    state.recurringSkipped[key] = true;
    const label = `跳过 ${p.date} 的周期账`;
    const canUndo = pushUndo(label, { recurConfirm: [{ txns: [], pending: [p], skips: [key] }] });
    saveState();
    renderPendingRecurring();
    refreshOpenSurfaces();
    if (canUndo) showUndoToast(label);
    return true;
}

function confirmAllPendingRecurring() {
    const ids = pendingRecurringSorted().map(p => p.id);
    if (!ids.length) { showToast('没有待确认的周期账', 'info'); return; }
    ids.forEach(id => confirmPendingRecurring(id));
}

function renderPendingRecurring() {
    const banner = document.getElementById('recurQueueBanner');
    const list = pendingRecurringSorted();
    if (banner) {
        banner.classList.toggle('hidden', list.length === 0);
        if (list.length) {
            document.getElementById('recurQueueCount').textContent = `${list.length} 笔周期账待确认`;
            document.getElementById('recurQueueHint').textContent =
                `最早 ${list[0].date} · 确认后才会进交易记录`;
        }
    }
    const dot = document.getElementById('navDotTransactions');
    if (dot) {
        dot.classList.toggle('hidden', list.length === 0);
        dot.title = list.length ? `${list.length} 笔周期账待确认` : '';
    }
    const body = document.getElementById('recurQueueList');
    if (body && !document.getElementById('recurQueueModal').classList.contains('hidden')) {
        const sub = document.getElementById('recurQueueModalSub');
        if (sub) sub.textContent = list.length
            ? `${list.length} 笔待确认 · 金额可以直接改，确认后才会进交易记录；跳过表示这期不记`
            : '都处理完了';
        const allBtn = document.getElementById('recurQueueAllBtn');
        if (allBtn) { allBtn.disabled = !list.length; allBtn.textContent = list.length ? `全部入账（${list.length}）` : '全部入账'; }
        const cats = state.categories;
        body.innerHTML = list.length ? list.map(p => {
            const cat = cats.find(c => c.id === p.categoryId);
            return `<div class="rq-row" data-rq="${p.id}">
                <div class="rq-main">
                    <div class="rq-name">${p.type === 'income' ? '收入' : '支出'} · ${_esc(cat ? cat.name : '分类已删除')}</div>
                    <div class="rq-meta">${_esc(p.date)}${p.note ? ' · ' + _esc(p.note) : ''} · ${_esc(p.paymentMethod || '现金')}</div>
                </div>
                <div class="be-input rq-amt"><span class="currency-symbol">${state.settings.currency}</span>
                    <input type="number" step="0.01" class="text-input be-field" data-rq-amount="${p.id}" value="${Number(p.amount) || 0}"></div>
                <button class="link-btn" data-rq-ok="${p.id}">入账</button>
                <button class="link-btn rq-skip" data-rq-skip="${p.id}">跳过</button>
            </div>`;
        }).join('') : '<div class="breakdown-empty">没有待确认的周期账，都处理完了</div>';
    }
}

function openRecurQueue() {
    const modal = document.getElementById('recurQueueModal');
    if (!modal) return;
    modal.classList.remove('hidden');       // 先显形再画：renderPendingRecurring 只在弹窗可见时填列表
    raiseOverlay(modal);
    renderPendingRecurring();
}

function closeRecurQueue() {
    const modal = document.getElementById('recurQueueModal');
    if (modal) modal.classList.add('hidden');
}

function initInsClaimModal() {
    const modal = document.getElementById('insClaimModal');
    if (!modal || modal.$wired) return;
    modal.$wired = true;
    const add = document.getElementById('claimAddBtn');
    if (add) add.addEventListener('click', addInsClaim);
    modal.addEventListener('click', e => {
        const t = e.target.closest ? e.target.closest('[data-claim-del]') : null;
        if (t) removeInsClaim(t.dataset.claimDel);
    });
}

function initRecurQueueModal() {
    const modal = document.getElementById('recurQueueModal');
    if (!modal || modal.$wired) return;
    modal.$wired = true;
    modal.addEventListener('click', e => {
        const t = e.target.closest ? e.target.closest('[data-rq-ok],[data-rq-skip],[data-rq-all]') : null;
        if (!t) return;
        if (t.dataset.rqAll !== undefined) { confirmAllPendingRecurring(); return; }
        const id = t.dataset.rqOk || t.dataset.rqSkip;
        const amtEl = modal.querySelector(`[data-rq-amount="${id}"]`);
        if (t.dataset.rqOk) confirmPendingRecurring(id, amtEl ? amtEl.value : undefined);
        else skipPendingRecurring(id);
    });
}

function nextDueText(rule) {
    if (!rule.active) return '已暂停';
    const start = parseLocalDate(rule.startDate);
    if (!start) return '';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (rule.untilDate) {
        const u = parseLocalDate(rule.untilDate);
        if (u && u < today) return '已结束';
    }
    const next = recurringOccurrences(rule, new Date(today.getFullYear(), today.getMonth(), today.getDate() + 400))
        .find(d => d >= today);
    if (!next) return '—';
    const label = RECUR_INTERVALS[rule.interval] || '每月';
    return `${label} · 下次 ${ymdStr(next).replace(/-/g, '/')}`;
}

function renderRecurringSection() {
    const box = document.getElementById('recurringSection');
    if (!box) return;
    if (!Array.isArray(state.recurring)) state.recurring = [];
    const cats = state.categories;
    const rows = state.recurring.map(rule => {
        const cat = cats.find(c => c.id === rule.categoryId);
        const name = `${rule.type === 'income' ? '收入' : '支出'} · ${cat ? cat.name : '分类已删除'} ${formatCurrency(rule.amount)}`;
        return `
        <div class="recur-row ${rule.active ? '' : 'off'}">
            <div class="recur-main">
                <div class="recur-name">${_esc(name)}</div>
                <div class="recur-meta">${_esc(nextDueText(rule))} · 自 ${_esc(rule.startDate || '')}${rule.note ? ' · ' + _esc(rule.note) : ''}</div>
            </div>
            <button class="icon-btn" data-recur-toggle="${rule.id}" title="${rule.active ? '暂停' : '启用'}">
                <i class="fa-solid ${rule.active ? 'fa-pause' : 'fa-play'}"></i>
            </button>
            <button class="icon-btn" data-recur-run="${rule.id}" title="立即生成一期（进待确认）"><i class="fa-solid fa-forward"></i></button>
            <button class="bh-delete" data-recur-del="${rule.id}" title="删除规则"><i class="fa-solid fa-trash"></i></button>
        </div>`;
    }).join('');

    box.innerHTML = `
        ${rows}
        <div class="recur-form">
            <div class="recur-form-grid">
                <label class="rf-field"><span class="rf-lab">收支</span>
                    <select class="text-input" id="rfType">
                        <option value="expense">支出</option><option value="income">收入</option>
                    </select></label>
                <label class="rf-field"><span class="rf-lab">分类</span>
                    <select class="text-input" id="rfCat">${cats.map(c => `<option value="${c.id}">${_esc(c.name)}</option>`).join('')}</select></label>
                <label class="rf-field"><span class="rf-lab">金额</span>
                    <input class="text-input" id="rfAmount" type="number" step="0.01" min="0" placeholder="金额"></label>
                <label class="rf-field"><span class="rf-lab">周期</span>
                    <select class="text-input" id="rfInterval">
                        <option value="monthly">每月</option><option value="weekly">每周</option>
                        <option value="daily">每天</option><option value="yearly">每年</option>
                    </select></label>
                <label class="rf-field"><span class="rf-lab">每月几号</span>
                    <input class="text-input" id="rfDay" type="number" min="1" max="31" placeholder="1-31" value="${new Date().getDate()}"></label>
                <label class="rf-field"><span class="rf-lab">备注</span>
                    <input class="text-input" id="rfNote" placeholder="可空"></label>
                <label class="rf-field"><span class="rf-lab">开始日期</span>
                    <input class="text-input" id="rfStart" type="date" value="${todayStr()}"></label>
                <label class="rf-field"><span class="rf-lab">截止日期</span>
                    <input class="text-input" id="rfUntil" type="date" placeholder="结束（可空）"></label>
            </div>
            <button class="primary-btn" id="rfAdd"><i class="fa-solid fa-plus"></i> 添加规则</button>
        </div>`;

    // 折叠标题状态徽标：规则数 / 还没有周期记账
    const rcState = document.getElementById('recurringState');
    if (rcState) {
        rcState.innerHTML = state.recurring.length
            ? '<span class="cs-badge cs-on">' + state.recurring.length + ' 条规则</span>'
            : '<span class="cs-badge cs-off">还没有周期记账</span>';
    }

    const gv = id => (document.getElementById(id) || {});
    const addBtn = document.getElementById('rfAdd');
    if (addBtn) addBtn.addEventListener('click', () => {
        const amount = parseFloat(gv('rfAmount').value || '');
        const categoryId = gv('rfCat').value;
        const startDate = gv('rfStart').value;
        if (!isFinite(amount) || amount <= 0) { showToast('请输入有效金额', 'error'); return; }
        if (!categoryId || !startDate) { showToast('请选择分类和开始日期', 'error'); return; }
        state.recurring.push({
            id: 'rc_' + uid(),
            type: gv('rfType').value === 'income' ? 'income' : 'expense',
            amount, categoryId,
            paymentMethod: state.settings.defaultPaymentMethod || '现金',
            note: (gv('rfNote').value || '').trim(),
            interval: gv('rfInterval').value || 'monthly',
            dayOfMonth: Math.max(1, Math.min(31, parseInt(gv('rfDay').value, 10) || 1)),
            startDate,
            untilDate: (gv('rfUntil').value || '').trim() || null,
            active: true,
            createdAt: Date.now(), updatedAt: Date.now(),
        });
        saveState();
        renderRecurringSection();
        const made = runRecurringRules(true);
        showToast(made.length ? `规则已添加，${made.length} 笔进了待确认` : '规则已添加', 'success');
    });

    box.onclick = e => {
        const t = e.target.closest ? e.target.closest('[data-recur-toggle],[data-recur-run],[data-recur-del]') : null;
        if (!t) return;
        const id = t.dataset.recurToggle || t.dataset.recurRun || t.dataset.recurDel;
        const rule = state.recurring.find(x => x.id === id);
        if (!rule) return;
        if (t.dataset.recurToggle) { rule.active = !rule.active; rule.updatedAt = Date.now(); saveState(); renderRecurringSection(); }
        else if (t.dataset.recurDel) {
            if (!confirm(`删除规则「${rule.note || rule.categoryId}」？已生成的交易不会被删除。`)) return;
            const gone = state.recurring.find(x => x.id === id);
            state.recurring = state.recurring.filter(x => x.id !== id);
            addTombstone('recurring', id);        // 不写墓碑的话，另一台设备会把它带回来
            const canUndo = pushUndo(`规则「${rule.note || rule.categoryId}」`, { recurring: gone ? [gone] : [] });
            saveState(); renderRecurringSection();
            if (canUndo) showUndoToast(`规则「${rule.note || rule.categoryId}」`);
            else showToast('规则已删除', 'success');
        } else if (t.dataset.recurRun) {
            const made = runRecurringRules(false);
            if (!made.length) showToast('这一期已经记过或已跳过', 'info');
            renderRecurringSection();
            renderPendingRecurring();
        }
    };
}

// ---- Modal stacking ----
// Every overlay used to sit at z-index 1000, so a modal opened from inside another
// modal (报表分析 → 分类明细 → 点某笔记录) ended up painted *behind* its parent.
// Each open now takes the next slot in the stack.
let overlayZ = 1000;
const OVERLAY_Z_START = 1000;
const OVERLAY_Z_MAX = 1900;   // toast 是 2000；弹窗一旦超过它，撤销条就会被盖在下面

function raiseOverlay(id) {
    const el = typeof id === 'string' ? document.getElementById(id) : id;
    if (!el) return;
    // v1.41.74：overlayZ 以前只增不减，约 100 次开弹窗之后就会爬过 toast 的 2000，
    // 于是删除后那条带「撤销」的黄条被弹窗压住、看不见也点不到。到顶就重新编号一次。
    if (overlayZ >= OVERLAY_Z_MAX) {
        const open = [...document.querySelectorAll('.modal-overlay, .action-sheet-overlay')]
            .filter(x => !x.classList.contains('hidden'))
            .map(x => ({ el: x, z: parseInt(x.style.zIndex, 10) || 0 }))
            .sort((a, b) => a.z - b.z);
        overlayZ = OVERLAY_Z_START;
        open.forEach(o => { overlayZ += 10; o.el.style.zIndex = String(overlayZ); });
    }
    overlayZ += 10;
    el.style.zIndex = String(overlayZ);
}

// v1.41.53：Mac 上把操作面板放到鼠标点中的位置（手机仍是底部弹出）。
// CSS 只在 html.mac-app 下读这两个变量，所以这里只在 Mac 壳里写，手机零影响。
function placeSheetAt(sheet, x, y) {
    if (!sheet || !document.documentElement.classList.contains('mac-app')) return;
    // 用面板真实量出来的宽高来夹住位置，别写死：按钮数量不同（分类 2 个 / 支付 3 个）高度不一样
    const box = sheet.querySelector ? sheet.querySelector('.action-sheet') : null;
    const W = (box && box.offsetWidth) || 240;
    const H = (box && box.offsetHeight) || 230;
    let px = Number(x), py = Number(y);
    if (!isFinite(px) || !isFinite(py)) {          // 程序触发、没有鼠标坐标时退回屏幕中间
        px = window.innerWidth / 2 - W / 2;
        py = window.innerHeight / 2 - H / 2;
    }
    const left = Math.max(8, Math.min(px, Math.max(8, window.innerWidth - W - 8)));
    const top = Math.max(8, Math.min(py, Math.max(8, window.innerHeight - H - 8)));
    sheet.style.setProperty('--sheet-x', Math.round(left) + 'px');
    sheet.style.setProperty('--sheet-y', Math.round(top) + 'px');
}

function topmostOverlay() {
    let best = null, bestZ = -1;
    document.querySelectorAll('.modal-overlay, .action-sheet-overlay').forEach(el => {
        if (el.classList.contains('hidden')) return;
        const z = parseInt(getComputedStyle(el).zIndex, 10) || 0;
        if (z > bestZ) { bestZ = z; best = el; }
    });
    return best;
}

function closeTopmostOverlay() {
    const top = topmostOverlay();
    if (!top) return;
    // v1.41.74：会丢草稿的两个弹窗必须走各自的"未保存确认"。
    // 以前只特判了两个 id，其余一律 classList.add('hidden') —— 于是按 Esc 关月度盘点会绕过
    // confirmCloseMonthlyModal，整屏没保存的数就这么没了。
    // v1.41.77：点遮罩那条路（16806 附近的通用处理器）当时漏了，现在统一调这个函数，
    // 键盘、鼠标、触屏三条路走同一套收尾。
    if (top.id === 'categoryTxnModal') closeCategoryTxnModal();
    else if (top.id === 'accountHistoryModal') closeAccountHistoryModal();
    else if (top.id === 'transactionModal') confirmCloseTransactionModal();
    else if (top.id === 'monthlyModal') confirmCloseMonthlyModal();
    else top.classList.add('hidden');
}

// ---- Soft delete (tombstones) ----
// Deleting a record keeps a marker behind so the removal can travel to other
// devices: a plain union merge could only ever add rows, never remove them.
// 墓碑保留期。设备离线超过这个时间再上线，删除标记已经过期，
// 并集合并只会"加"不会"删"，那台设备上的旧记录就会复活。
// 两台设备交替用，一个月不同步很常见，30 天太紧；墓碑每条约 40 字节，
// 留一年多也才几 KB，直接放宽到 400 天。
const TOMBSTONE_TTL_DAYS = 400;

function normalizeTombstones(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const clean = list => Array.isArray(list)
        ? list.filter(x => x && x.id && x.deletedAt).map(x => ({ id: String(x.id), deletedAt: Number(x.deletedAt) }))
        : [];
    return {
        transactions: clean(src.transactions),
        categories: clean(src.categories),
        budgets: clean(src.budgets),
        paymentMethods: clean(src.paymentMethods),
        accounts: clean(src.accounts),
        balances: clean(src.balances),
        returns: clean(src.returns),
        members: clean(src.members),
        insuranceMembers: clean(src.insuranceMembers),
        insurance: clean(src.insurance),
        insuranceTypes: clean(src.insuranceTypes),
        recurring: clean(src.recurring),
        cols: clean(src.cols),
        currencies: clean(src.currencies),   // v1.39.92：删掉的币种也要有墓碑
    };
}

function normalizeAddedAtMap(raw) {
    const out = {};
    if (raw && typeof raw === 'object') {
        Object.keys(raw).forEach(k => {
            const v = Number(raw[k]);
            if (k && v > 0) out[k] = v;
        });
    }
    return out;
}

// ============================================================
//  「名字数组」修复：支付方式 / 家庭成员 / 保险成员
// ============================================================
// 这三个集合是**字符串数组**（名字就是身份，没有 id）。历史上有一条路会把它们
// 当普通记录克隆：`Object.assign({}, "微信")` 得到 `{0:"微",1:"信"}`，再加个
// updatedAt 塞回数组 —— 界面上就冒出一堆名字叫 `[object Object]` 的支付方式。
// （根因在 recoverMissingFromBackup，已单独修；这里负责把已经坏掉的数据捞回来。）
//
// 好在字符一个都没丢：对象里就是 `{0:"微",1:"信"}`，按数字键顺序拼起来正好还原。
// 这个函数是幂等的，多跑几次没有副作用。
function repairNameList(arr) {
    const out = [];
    const seen = new Set();
    (Array.isArray(arr) ? arr : []).forEach(x => {
        let name;
        if (typeof x === 'string') name = x;
        else if (x && typeof x === 'object') {
            const idx = Object.keys(x).filter(k => /^\d+$/.test(k)).sort((a, b) => a - b);
            if (idx.length) name = idx.map(k => x[k]).join('');      // {0:"微",1:"信"} -> "微信"
            else if (typeof x.name === 'string') name = x.name;      // 万一将来存成 {name:...}
            else name = '';
        } else if (x === null || x === undefined) return;
        else name = String(x);
        name = String(name).trim();
        if (!name || name === '[object Object]' || seen.has(name)) return;
        seen.add(name);
        out.push(name);
    });
    return out;
}

// 返回 true 表示真的修了东西（调用方据此决定要不要落盘 / 提示用户）
function repairNameLists() {
    let changed = false;
    [['paymentMethods', 'pmAddedAt'],
     ['balanceMembers', 'memberAddedAt'],
     ['insuranceMembers', 'insuranceMemberAddedAt']].forEach(([key, atKey]) => {
        const before = Array.isArray(state[key]) ? state[key] : [];
        const fixed = repairNameList(before);
        if (fixed.length !== before.length || fixed.some((v, i) => v !== before[i])) {
            state[key] = fixed;
            changed = true;
        }
        // 顺带把「新增时间」表也收干净：键必须是真名字，且别指向不存在的项
        if (state[atKey] && typeof state[atKey] === 'object') {
            const cleaned = {};
            Object.keys(state[atKey]).forEach(k => {
                if (k && k !== '[object Object]' && state[key].includes(k)) cleaned[k] = state[atKey][k];
            });
            if (Object.keys(cleaned).length !== Object.keys(state[atKey]).length) {
                state[atKey] = cleaned;
                changed = true;
            }
        }
    });
    // 绝不让列表空掉 —— 空数组会让下拉框没得选
    if (!state.paymentMethods.length) { state.paymentMethods = [...DEFAULT_PAYMENT_METHODS]; changed = true; }
    // v1.39.80：把「微信支付」并进「微信」。
    // 用户账本里两个支付方式同时存在（微信 716 笔、微信支付 0 笔），
    // 下拉框里重复、而且「微信支付」三个字太长挤位置。
    // 历史交易如果用了「微信支付」，一并改成「微信」——不能丢数据。
    if (state.paymentMethods.includes('微信支付')) {
        const hasWechat = state.paymentMethods.includes('微信');
        state.paymentMethods = state.paymentMethods
            .filter(p => p !== '微信支付')
            .concat(hasWechat ? [] : ['微信']);
        // 保持「微信」在第一位（它是默认方式）
        state.paymentMethods.sort((a, b) => (a === '微信' ? -1 : b === '微信' ? 1 : 0));
        let touched = false;
        state.transactions.forEach(t => {
            if (t && t.paymentMethod === '微信支付') { t.paymentMethod = '微信'; touched = true; }
        });
        if (touched) changed = true;
        // 默认支付方式正好是「微信支付」的话，改成「微信」
        if (state.settings && state.settings.defaultPaymentMethod === '微信支付') {
            state.settings.defaultPaymentMethod = '微信';
        }
        // 顺手清掉「微信支付」的墓碑标记：它已经并进「微信」了，
        // 留着墓碑会让别的设备以为「微信支付」被删过，白白少一个。
        if (state.deleted && Array.isArray(state.deleted.paymentMethods)) {
            const before = state.deleted.paymentMethods.length;
            state.deleted.paymentMethods = state.deleted.paymentMethods.filter(x => x !== '微信支付');
            if (state.deleted.paymentMethods.length !== before) changed = true;
        }
        if (state.pmAddedAt && state.pmAddedAt['微信支付']) {
            delete state.pmAddedAt['微信支付'];
        }
        changed = true;
    }
    if (!state.balanceMembers.length) { state.balanceMembers = ['本人']; changed = true; }
    if (!state.insuranceMembers.length) { state.insuranceMembers = [...DEFAULT_INSURANCE_MEMBERS]; changed = true; }
    // v1.41.6：险种清单改为可编辑（改名 / 删除）。老账本没有这个字段，用默认 8 种补齐。
    if (!state.insuranceTypes || !state.insuranceTypes.length) { state.insuranceTypes = [...INSURANCE_TYPES]; changed = true; }
    state.insuranceTypeAddedAt = normalizeAddedAtMap(state.insuranceTypeAddedAt || {});
    if (!Array.isArray(state.deleted.insuranceTypes)) state.deleted.insuranceTypes = [];
    // 垃圾墓碑：名字数组的墓碑 id 必须是真名字。
    // `addTombstone('paymentMethods', obj)` 会写出 `{id:"[object Object]"}` 这种。
    [['paymentMethods', 'pmAddedAt'], ['members', 'memberAddedAt'], ['insuranceMembers', 'insuranceMemberAddedAt']]
        .forEach(([k, atKey]) => {
            const list = state.deleted[k];
            if (!Array.isArray(list)) return;
            const kept = list.filter(t => t && typeof t.id === 'string' && t.id && t.id !== '[object Object]');
            if (kept.length !== list.length) { state.deleted[k] = kept; changed = true; }
        });
    // 默认支付方式必须是个存在的名字
    const dpm = state.settings && state.settings.defaultPaymentMethod;
    if (typeof dpm !== 'string' || !state.paymentMethods.includes(dpm)) {
        state.settings.defaultPaymentMethod = state.paymentMethods[0];
        changed = true;
    }
    return changed;
}

function addTombstone(kind, id) {
    // 兜底：state.deleted 缺这个键时不能直接 .find → TypeError 会让删除静默失败。
    // 以前的写法只在 12 个键都齐全时才安全，属于埋雷（和 v1.38.2 的 balClassTags 同一类坑）。
    if (!state.deleted) state.deleted = {};
    if (!Array.isArray(state.deleted[kind])) state.deleted[kind] = [];
    const list = state.deleted[kind];
    const existing = list.find(x => x.id === id);
    if (existing) existing.deletedAt = Date.now();
    else list.push({ id, deletedAt: Date.now() });
}

// Drop markers older than the retention window so the lists cannot grow forever.
function pruneTombstones() {
    const cutoff = Date.now() - TOMBSTONE_TTL_DAYS * 86400000;
    if (!state.deleted) return;
    Object.keys(state.deleted).forEach(k => {
        if (!Array.isArray(state.deleted[k])) { state.deleted[k] = []; return; }
        state.deleted[k] = state.deleted[k].filter(x => x && x.deletedAt > cutoff);
    });
}

// Hide any live row a newer marker covers. A row edited after the deletion wins
// (last write wins), which is what lets an intentional re-add resurrect a record.
// 用 >= 而不是 > ：saveMonthly 是「先写墓碑、紧接着写回新记录」，两者 Date.now() 常常
// 落在同一毫秒。若判成 <= 就会把用户刚存进去的那一格当成"已被删除"抹掉。
function applyTombstones() {
    const drop = (list, marks) => {
        if (!Array.isArray(list)) return list || [];
        if (!marks || !marks.length) return list;
        const byId = new Map(marks.map(m => [m.id, m.deletedAt]));
        return list.filter(item => {
            const at = byId.get(item.id);
            if (at === undefined) return true;
            return (item.updatedAt || item.createdAt || 0) >= at;
        });
    };
    state.transactions = drop(state.transactions, state.deleted.transactions);
    state.categories = drop(state.categories, state.deleted.categories);
    state.budgets = drop(state.budgets, state.deleted.budgets);
    state.accounts = drop(state.accounts, state.deleted.accounts);
    state.balances = drop(state.balances, state.deleted.balances);
    state.returns = drop(state.returns, state.deleted.returns);
    state.recurring = drop(state.recurring, state.deleted.recurring);
    state.insurancePolicies = drop(state.insurancePolicies, state.deleted.insurance);

    // v1.39.92：删掉的币种（墓碑记着的）从清单里去掉 ——
    // 不然「本机删了、云端还留着」时，这个币种又会冒出来。
    if (Array.isArray(state.deleted.currencies) && state.deleted.currencies.length) {
        const marks = new Set(state.deleted.currencies.map(m => m.id));
        state.currencies = state.currencies.filter(c => c && c.code && !marks.has(c.code));
    }

    // 成员名单也是「名字即身份」的纯字符串，所以「什么时候加的」记在 memberAddedAt，
    // 删除标记按名字裁决：删得比加得晚就消失（和支付方式同一套逻辑）。
    const memMarks = new Map(state.deleted.members.map(m => [m.id, m.deletedAt]));
    if (memMarks.size) {
        const keptMembers = state.balanceMembers.filter(name => {
            const at = memMarks.get(name);
            if (at === undefined) return true;
            return (state.memberAddedAt[name] || 0) > at;
        });
        if (keptMembers.length > 0) state.balanceMembers = keptMembers;
    }

    // 保险成员：同家庭成员，按墓碑 vs 添加时间裁决，至少保留一个
    const insMarks = new Map(state.deleted.insuranceMembers.map(m => [m.id, m.deletedAt]));
    if (insMarks.size) {
        const keptIns = state.insuranceMembers.filter(name => {
            const at = insMarks.get(name);
            if (at === undefined) return true;
            return (state.insuranceMemberAddedAt[name] || 0) > at;
        });
        if (keptIns.length > 0) state.insuranceMembers = keptIns;
    }

    // 险种清单：同保险成员，按墓碑 vs 添加时间裁决
    const itMarks = new Map(state.deleted.insuranceTypes.map(m => [m.id, m.deletedAt]));
    if (itMarks.size) {
        const keptTypes = state.insuranceTypes.filter(name => {
            const at = itMarks.get(name);
            if (at === undefined) return true;
            return (state.insuranceTypeAddedAt[name] || 0) > at;
        });
        if (keptTypes.length > 0) state.insuranceTypes = keptTypes;
    }

    // Payment methods are plain strings with no per-row timestamp, so "when was
    // this added" lives in pmAddedAt. Unknown age counts as 0, i.e. a deletion
    // always wins unless the method was demonstrably re-added afterwards.
    const pmMarks = new Map(state.deleted.paymentMethods.map(m => [m.id, m.deletedAt]));
    if (pmMarks.size) {
        const kept = state.paymentMethods.filter(name => {
            const at = pmMarks.get(name);
            if (at === undefined) return true;
            return (state.pmAddedAt[name] || 0) > at;
        });
        // never leave the user without a payment method
        if (kept.length > 0) state.paymentMethods = kept;
    }
}

function mergeTombstoneList(local, remote) {
    const map = new Map((local || []).map(m => [m.id, m]));
    (remote || []).forEach(m => {
        if (!m || !m.id || !m.deletedAt) return;
        const cur = map.get(m.id);
        if (!cur || m.deletedAt > cur.deletedAt) map.set(m.id, m);
    });
    return Array.from(map.values());
}

// ---- iCloud Sync ----
let iCloudSyncTimer = null;
let iCloudSyncEnabled = false;
let iCloudLastSyncTime = null;
// v1.41.78：三个标记，专治「本机变空了却把 iCloud 那份盖掉」
//  · __icloudHasRecords：这次打开后真的从 iCloud 读到过账（读到过 = 那边有东西，不能拿空账本盖）
//  · __icloudAllowEmptyWrite：「清空全部」这种"我就是要清空"的一次性放行
//  · __icloudEmptyBlocked：上一次自动写被拦住了（设置里要说明白，别静默）
let __icloudHasRecords = false;
let __icloudAllowEmptyWrite = false;
let __icloudEmptyBlocked = false;

// v1.42.2：iCloud 回到「固定只一份」bookkeeping-sync.json，每次改动 3 秒防抖后原子覆盖。
// v1.41.78/79 曾改成一天一个带日期的文件，等于把「按天留档」重复塞进同步目录：
// 每份都是全量密文账本，越攒越多、每台设备各存一份，启动时 readICloudAll() 还要枚举目录
// 合并最近 30 份，白白拖慢开机。留版本这件事交给本地快照（精确到秒的文件名）就够了。
// 「哪天改的」看文件自身的修改时间、封套里的 lastModified、设置页的「上次同步」。
// 形参 d 保留只为兼容老的调用点；老的三类命名在 Swift 侧仍然识别，历史文件不删不改名。
function icloudSyncFileName(d) {
    return 'bookkeeping-sync.json';
}

function isElectron() {
    return typeof window.electronAPI !== 'undefined' && window.electronAPI.isElectron;
}

// v1.42.2：本地快照改由这条防抖链推送，所以即使 iCloud Drive 不可用也必须照常跑，
// 不能再被 iCloudSyncEnabled 挡住（syncToICloud 内部会自己决定要不要写云端）。
function scheduleICloudSync() {
    if (iCloudSyncTimer) clearTimeout(iCloudSyncTimer);
    iCloudSyncTimer = setTimeout(() => {
        syncToICloud();
    }, 3000);
}

async function initICloudSync() {
    if (!isElectron()) {
        // PWA mode - show manual import/export UI
        updateICloudSyncUI();
        return;
    }

    try {
        const available = await window.electronAPI.icloud.isAvailable();
        if (!available) {
            iCloudSyncEnabled = false;
            updateICloudSyncUI();
            return;
        }

        iCloudSyncEnabled = true;

        // Listen for file changes from other devices
        window.electronAPI.icloud.onFileChange(() => {
            // 监听只告诉我们"文件夹变了"，具体要合并的是全部文件
            handleICloudFileChange(null);
        });

        // On startup, pull from iCloud and merge
        await mergeAllCloud('startup');

        // Push current data to iCloud
        await syncToICloud();
        updateICloudSyncUI();
    } catch (e) {
        console.error('iCloud sync init error:', e);
    }
}

// 同步文档的统一结构：iCloud 通道和云同步通道共用，避免两边字段漂移
function buildSyncPayload() {
    // 本机偏好绝不进同步载荷：
    //  · autoOpenAdd —— Mac 没开会把手机上开了的状态覆盖成关（用户只在手机上记账）
    //  · theme —— 外观跟各自的设备走，尤其「跟随系统」是按本机系统深浅色解析的，
    //    让旧版本的另一台设备把它盖成 light/dark，这台就不再自动切换了。
    const { autoOpenAdd, theme, ...settingsForSync } = state.settings;
    return {
        version: 1,
        lastModified: Date.now(),
        deviceName: isElectron() ? ('Mac-' + DEVICE_ID.slice(-4)) : 'iPhone',
        deviceId: DEVICE_ID,
        // Token 到期日（epoch ms，本地正午）。非机密，随同步载荷传播，
        // 这样多台设备共用同一个 Token 时，到期提醒日期自动一致。
        tokenExpiresAt: remoteSyncCfg.tokenExpiresAt,
        tokenExpiresAtAt: remoteSyncCfg.tokenExpiresAtAt,
        data: {
            transactions: state.transactions,
            categories: state.categories,
            budgets: state.budgets,
            paymentMethods: state.paymentMethods,
            accounts: state.accounts,
            balances: state.balances,
            returns: state.returns,
            lendings: state.lendings,
            reviews: state.reviews,
            balanceMembers: state.balanceMembers,
            memberAddedAt: state.memberAddedAt,
            fundTargets: state.fundTargets,
            insuranceMembers: state.insuranceMembers,
            insuranceMemberAddedAt: state.insuranceMemberAddedAt,
            insurancePolicies: state.insurancePolicies,
            insuranceTypes: state.insuranceTypes,
            insuranceTypeAddedAt: state.insuranceTypeAddedAt,
            settings: settingsForSync,
            deleted: state.deleted,
            pmAddedAt: state.pmAddedAt,
            pmStyles: state.pmStyles || {},
            // 周期规则也要走同步：不然 Mac 上建的房租规则，手机上根本不存在，
            // 待确认队列就永远只在 Mac 上冒出来。队列本身仍是本机的（确认是"人+设备"的动作）。
            recurring: state.recurring,
            // 异常订单"排除"列表也同步：同一本账本，一份"这笔不是异常"的判断不必各设备各记一份。
            // 合并时按 txnId 取并集（任一台排除过 = 全部排除）。
            excludedAnomalies: state.excludedAnomalies,
            closedExclude: state.closedExclude,
            // 自定义列（月度账单 + 资产负债页共用）：以前漏进同步载荷，
            // 导致 Mac 上「增加列」后手机永远收不到。这里补上。
            sheetCols: state.sheetCols,
            // v1.39.89：币种清单与汇率也要同步 —— 手机上不拿到汇率就换不出人民币合计。
            currencies: state.currencies,
            fxRates: state.fxRates,
        },
    };
}

async function syncToICloud() {
    // v1.42.2：本地快照也走这条链，所以 iCloud Drive 不可用时仍要继续跑（下面自己判断要不要写云端）
    if (!isElectron()) return;

    // v1.41.78：自动写也要有「空账本不许盖」这道闸。
    // 手动点「存为 iCloud 同步文件」早就有一道（ledgerLooksEmpty() 先问一句），
    // 自动这条路以前没有 —— 于是「本机数据丢了变空 + iCloud 那份恰好读不到」这两个条件撞在
    // 一起时，3 秒后就把唯一那份异地副本整份盖成空的。现在：只要这次打开后确实从 iCloud
    // 读到过账，就不许拿空账本去盖它；「清空全部」那种"我就是要清"走一次性放行。
    if (ledgerLooksEmpty() && __icloudHasRecords && !__icloudAllowEmptyWrite) {
        __icloudEmptyBlocked = true;
        updateICloudSyncUI();
        return;
    }
    __icloudEmptyBlocked = false;

    try {
        const payload = buildSyncPayload();
        const envelope = await buildCloudEnvelope(payload);
        if (LedgerCrypto.isEnabled() && !envelope) return;      // 拿不到密钥就这次不写云，绝不退回明文
        // v1.42.2：本地快照改由网页推「这次要存的内容」给原生，每次保存（3 秒防抖）留一份。
        // 老做法是原生 Timer 自己去读 iCloud 目录再比对内容，11-25 改按天命名后那条链悄悄断了
        // 21 天没有任何提示。现在彻底不依赖目录权限与 iCloud 开关。
        // 内容与云端那份同源（同一个 payload / envelope），decodeBackupText() 的「导入 / 合并」照样能恢复。
        if (typeof window.electronAPI.writeSnapshot === 'function') {
            const snapshotText = envelope
                ? JSON.stringify(envelope, null, 2)
                : JSON.stringify(payload, null, 2);
            window.electronAPI.writeSnapshot(snapshotText).catch(() => {});
        }
        if (iCloudSyncEnabled) {
            await window.electronAPI.icloud.writeData(payload, envelope, icloudSyncFileName());
            iCloudLastSyncTime = Date.now();
        }
        __icloudAllowEmptyWrite = false;                        // 放行只给一次
        updateICloudSyncUI();
    } catch (e) {
        console.error('iCloud sync error:', e);
    }
}

// 云端那份：先压缩再加密；lastModified 放在封套顶层，Mac 端靠它挑最新文件
async function buildCloudEnvelope(payload) {
    if (!LedgerCrypto.isEnabled()) return null;
    beginAskCycle(1);
    try {
        await ensureUnlocked(LedgerCrypto.keyring(), '云同步需要解锁');
    } catch (e) {
        __remoteLastError = '加密已开启但本机未解锁：' + ((e && e.message) || e);
        return null;
    }
    const env = await LedgerCrypto.encryptString(await encodeSyncPayload(payload || buildSyncPayload()));
    env.lastModified = Date.now();
    return env;
}

// iOS WebKit 把 AES-GCM 解不开报成 OperationError: The operation failed for an
// operation-specific reason。原来只认自家 WRONG_KEY，于是既不重试也不弹口令框，
// 直接把这句英文贴到状态栏，手机就一直卡在「正在同步…」。
function isKeyMismatch(e, msg) {
    const text = String(msg || (e && e.message) || '');
    if (text === 'WRONG_KEY' || text === 'NEED_SECRET') return true;
    if (e && (e.name === 'OperationError' || e.name === 'InvalidAccessError')) return true;
    return /operation-specific reason|operation failed for an/i.test(text);
}

// 云端读回来的东西可能是密文，统一还原成同步载荷；没开加密时原样返回
async function resolveCloudPayload(raw) {
    if (!raw) return null;
    if (!LedgerCrypto.looksEncrypted(raw)) return raw;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            // 第一次用本机密钥静默解；钥匙不对就第二次强制弹口令，
            // 用口令重算出正确主密钥并覆盖本机缓存，以后就安静了
            await ensureUnlocked(raw.keyring, '读取云端数据', attempt > 0);
            // v1.41.10：把本次启动输过的口令一起交给 decryptEnvelope，
            // 本机密钥开不了这份数据时它自己会重新解，不必再弹一次口令框。
            const out = await decodeSyncPayload(await LedgerCrypto.decryptEnvelope(raw, __sessionSecret || undefined));
            if (attempt > 0) showToast(__sessionSecret ? '云端那份已用本次口令解锁' : '已解锁云端加密数据，之后不用再输', 'success');
            return out;
        } catch (e) {
            const msg = (e && e.message) || String(e);
            const keyBad = isKeyMismatch(e, msg);
            if (keyBad && attempt === 0) continue;
            if (msg === '已取消') { __remoteLastError = '已取消：云端那份是加密的，本机打不开'; return null; }
            __remoteLastError = keyBad
                ? '加密钥匙没对齐：同步时输入和 Mac 相同的加密口令（或恢复码），本机就会自动对齐'
                : '云端数据解不开：' + msg;
            return null;
        }
    }
    return null;
}

// 拉取并合并同步文件夹里的**全部**账本。
// 以前只挑 lastModified 最大的那一份，而 Mac 每次保存都会刷新自己那份的时间戳，
// 手机导出的那份（以及 iOS 生成的"副本"）几乎永远竞争不过 → 看起来"识别不了"。
// 从旧到新逐个合并：并集 + 墓碑后写优先，多合几份是幂等的，最后的删除也能生效。
// v1.41.78：一份同步载荷里到底有没有"账"。只数真正跟钱有关的几类，
// 内置账户/分类/支付方式这些清空后会自动恢复的默认项不算 —— 否则新装设备永远"看起来有账"。
function icloudPayloadRowCount(d) {
    if (!d || typeof d !== 'object') return 0;
    const n = k => (Array.isArray(d[k]) ? d[k].length : 0);
    return n('transactions') + n('balances') + n('returns') + n('lendings') + n('insurancePolicies');
}

async function mergeAllCloud(reason) {
    beginAskCycle(1);          // 整批文件合起来最多问一次口令
    let list = null;
    try {
        if (window.electronAPI && window.electronAPI.icloud
            && typeof window.electronAPI.icloud.readAll === 'function') {
            list = await window.electronAPI.icloud.readAll();
        }
    } catch (e) {
        console.error('readAll failed:', e);
    }
    if (!Array.isArray(list)) {
        // 老版 App 没有 readAll：退回单份读取，至少不比以前差
        const one = await resolveCloudPayload(await window.electronAPI.icloud.readData());
        list = one ? [one] : [];
    }
    let changed = false, merged = 0, locked = 0;
    for (const raw of list) {
        if (!raw) continue;
        let data = raw;
        if (LedgerCrypto.looksEncrypted(raw)) {
            data = await resolveCloudPayload(raw);
            if (!data) { locked++; continue; }        // 解不开的那些已经累计在 __remoteLastError 里
        }
        if (!data || !data.data) continue;
        // v1.41.78：只要 iCloud 那边真读到过记录，就记一笔 —— 之后本机要是变空了，
        // 自动写会被拦住，不会把这份唯一的异地副本盖成空账本。
        if (icloudPayloadRowCount(data.data) > 0) __icloudHasRecords = true;
        if (data.deviceId && data.deviceId === DEVICE_ID && list.length > 1) continue;  // 自己写的那份不必再合
        if (mergeRemoteData(data)) changed = true;
        merged++;
    }
    if (merged) iCloudLastSyncTime = Date.now();
    if (locked) __remoteLastError = `有 ${locked} 份加密文件解不开（口令不对或不是同一把钥匙）`;
    return { changed, merged, locked };
}

async function handleICloudFileChange() {
    const r = await mergeAllCloud('change');
    if (!r.changed) return;               // 对端只是回写了一份和这里相同的内容
    renderView(state.currentView);
    updateSidebarSummary();
    showToast('已从 iCloud 同步最新数据', 'success');
}

// 内容指纹：只看每行的 id + 时间戳，忽略数组顺序（合并会重建数组，顺序变化不算改动）。
// 用于判断「这次合并到底改没改东西」，没改就不回推 iCloud。
// 载荷版本可以算在远端内容上，Gist 同步要靠它判断"远端已经是这份了，别重复推"。
function fingerprintOfPayload(p) {
    const sig = list => (Array.isArray(list) ? list : [])
        .map(x => `${x.id !== undefined ? x.id : ''}:${x.updatedAt !== undefined ? x.updatedAt : (x.deletedAt || '')}`)
        .sort().join(',');
    const d = (p && p.data) || {};
    const del = d.deleted || {};
    return [
        sig(d.transactions), sig(d.categories), sig(d.budgets),
        sig(d.accounts), sig(d.balances), sig(d.returns),
        sig(d.insurancePolicies),
        (d.paymentMethods || []).slice().sort().join(','),
        (d.balanceMembers || []).slice().sort().join(','),
        (d.insuranceMembers || []).slice().sort().join(','),
        JSON.stringify(d.fundTargets || {}),
        sig(d.recurring),
        // v1.41.68：settings 必须进指纹。收益页「口径」里勾的账户存在 settings.returnAccountIds，
        // 以前指纹完全不看 settings → 勾完 saveState 算出的指纹和云端一样 → remotePush 判定
        // 「远端已是这份」直接跳过上传，手机上永远看不到 Mac 勾的那一项（updatedAtSeed 白设）。
        // buildSyncPayload 已把 autoOpenAdd / theme 这两个本机偏好摘掉，这里 stringify 不会
        // 把它们带进来，不会造成两台设备互盖外观。
        JSON.stringify(d.settings || {}),
        // 异常订单"排除"列表（txnId -> true）：必须进指纹，否则某台设备排除后
        // 指纹不变、remotePush 误判"远端已是这份"而跳过上传（v1.39.66 修复，
        // 与 v1.39.43 的 tokenExpiresAt 漏字段同类）。排序保证与设备无关。
        Object.keys(d.excludedAnomalies || {}).sort().join(','),
        // v1.41.5：月结「排除」名单也要进指纹，否则只排除/恢复一个账户时，
        // 其它字段全没变 → 指纹不变 → 推送被误判「远端已是这份」而跳过。
        // 值也要算进去：点「恢复」是把 true 改成 false，key 没变，只比 key 会漏掉。
        Object.keys(d.closedExclude || {}).sort()
            .map(k => k + ':' + (d.closedExclude[k] ? 1 : 0)).join(','),
        // 自定义列（月度账单 + 资产负债）必须进指纹：否则在某台设备「增加/删除/移动列」后，
        // 指纹不变、remotePush 误判"远端已是这份"而跳过上传，手机就永远收不到新列（v1.39.88 修复）。
        (d.sheetCols || []).map(c => [c.key, c.kind, c.label, c.color || '', c.icon || ''].join(':')).sort().join(','),
        // v1.39.89：币种清单与汇率同样要进指纹，否则改了币种/汇率指纹不变、推送会被跳过。
        (d.currencies || []).map(c => (c.code || '') + ':' + (c.label || '')).sort().join(','),
        JSON.stringify(d.fxRates || {}),
        sig(del.transactions), sig(del.balances), sig(del.returns), sig(del.accounts), sig(del.insurance),
        sig(del.recurring), sig(del.cols),
        // v1.41.6：险种清单（改名 / 删除）也要进指纹，否则某台设备改了险种名、删除险种后，
        // 指纹不变、remotePush 误判「远端已是这份」而跳过上传，别的设备收不到。
        (d.insuranceTypes || []).slice().sort().join(','),
        JSON.stringify(d.insuranceTypeAddedAt || {}),
        sig(del.insuranceTypes),
        String((p && p.tokenExpiresAt) || 0),
        String((p && p.tokenExpiresAtAt) || 0),
    ].join('|');
}

function syncFingerprint() {
    return fingerprintOfPayload(buildSyncPayload());
}

// v1.41.74：分类 / 预算合并用——带时间戳的胜过没时间戳的，都有就比新旧。
// 两个都没有（本版之前的老数据）才退回"远端覆盖本地"的老口径，避免老账本同步行为突变。
function pickNewer(localItem, remoteItem) {
    if (!localItem) return remoteItem;
    const a = remoteItem.updatedAt || 0, b = localItem.updatedAt || 0;
    if (a && b) return a > b ? remoteItem : localItem;
    if (a && !b) return remoteItem;
    if (!a && b) return localItem;   // 本地刚改过、远端是没时间戳的旧记录 → 别盖掉
    return remoteItem;
}

function mergeRemoteData(remoteData) {
    ensureArrayFields();     // v1.39.99：合并前先把数组字段兜成数组
    const remote = remoteData.data;
    if (!remote) return false;
    // Token 到期日随同步载荷传播：没填的设备自动 adopt，已填的不会被没填的设备覆盖，
    // 但任一设备更新日期后其他设备会同步到新值（共用同一 Token 时日期本应一致）。
    const _re = remoteData.tokenExpiresAt;
    const _rea = remoteData.tokenExpiresAtAt || 0;
    // 最后设置的设备赢（用设置时间戳比较），避免两台设备各填各的互相覆盖。
    // 本机没填（为 0）时一定 adopt 远端；本机已填但远端更新则覆盖；本机更新则保留。
    if (_re && (_rea > (remoteSyncCfg.tokenExpiresAtAt || 0))) {
        remoteSyncCfg.tokenExpiresAt = _re;
        remoteSyncCfg.tokenExpiresAtAt = _rea;
        saveRemoteSyncConfig();
    }
    const fingerprintBefore = syncFingerprint();

    // Merge transactions: union by ID, keep latest
    const txnMap = new Map();
    state.transactions.forEach(t => txnMap.set(t.id, t));
    (remote.transactions || []).forEach(t => {
        const existing = txnMap.get(t.id);
        if (!existing) {
            txnMap.set(t.id, t);
        } else {
            const localTime = existing.updatedAt || existing.createdAt || 0;
            const remoteTime = t.updatedAt || t.createdAt || 0;
            if (remoteTime > localTime) {
                txnMap.set(t.id, t);
            }
        }
    });

    // Merge categories: union by ID
    // v1.41.74：以前是「远端无条件覆盖本地」，加上 saveCategory 不写 updatedAt，
    // 结果是改个分类名过一轮同步就悄悄变回去，而且永远推不出去。
    // 现在按时间戳较新胜；两边都没有时间戳（本版之前的老数据）才沿用旧的远端优先。
    const catMap = new Map();
    state.categories.forEach(c => catMap.set(c.id, c));
    (remote.categories || []).forEach(c => catMap.set(c.id, pickNewer(catMap.get(c.id), c)));

    // Merge budgets: union by categoryId
    // v1.41.74：预算同样改成较新胜（budgets 以前根本不带 updatedAt，本次一并补上）
    const budMap = new Map();
    state.budgets.forEach(b => budMap.set(b.categoryId, b));
    (remote.budgets || []).forEach(b => budMap.set(b.categoryId, pickNewer(budMap.get(b.categoryId), b)));

    // Merge accounts: union by ID, newer definition wins
    const accMap = new Map();
    state.accounts.forEach(a => accMap.set(a.id, a));
    (remote.accounts || []).forEach(a => {
        const cur = accMap.get(a.id);
        if (!cur || (a.updatedAt || 0) > (cur.updatedAt || 0)) accMap.set(a.id, a);
    });

    // Merge balance snapshots: id is accountId + month, so re-recording a month updates in place
    const balMap = new Map();
    state.balances.forEach(b => balMap.set(b.id, b));
    (remote.balances || []).forEach(b => {
        const cur = balMap.get(b.id);
        if (!cur || (b.updatedAt || 0) > (cur.updatedAt || 0)) balMap.set(b.id, b);
    });

    // Merge investment returns: id is member + accountId + month
    const retMap = new Map();
    state.returns.forEach(r => retMap.set(r.id, r));
    (remote.returns || []).forEach(r => {
        const cur = retMap.get(r.id);
        if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) retMap.set(r.id, r);
    });

    // Merge payment methods: union by name, remember when each was added
    const pmSet = new Set(state.paymentMethods);
    (remote.paymentMethods || []).forEach(p => pmSet.add(p));
    state.paymentMethods = Array.from(pmSet);
    const remoteAddedAt = normalizeAddedAtMap(remoteData.data.pmAddedAt);
    Object.keys(remoteAddedAt).forEach(k => {
        if (!state.pmAddedAt[k] || remoteAddedAt[k] > state.pmAddedAt[k]) state.pmAddedAt[k] = remoteAddedAt[k];
    });
    // v1.41.52：支付方式样式按名字较新胜（同步 / 备份恢复 / 导入都走这里）
    if (!state.pmStyles || typeof state.pmStyles !== 'object') state.pmStyles = {};
    const remoteStyles = normalizePmStyles(remoteData.data.pmStyles);
    Object.keys(remoteStyles).forEach(k => {
        const cur = state.pmStyles[k], r = remoteStyles[k];
        if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) state.pmStyles[k] = r;
    });

    // Merge the soft-delete markers, then let them hide any row they cover
    const remoteDeleted = normalizeTombstones(remoteData.data.deleted);
    state.deleted = {
        transactions: mergeTombstoneList(state.deleted.transactions, remoteDeleted.transactions),
        categories: mergeTombstoneList(state.deleted.categories, remoteDeleted.categories),
        budgets: mergeTombstoneList(state.deleted.budgets, remoteDeleted.budgets),
        paymentMethods: mergeTombstoneList(state.deleted.paymentMethods, remoteDeleted.paymentMethods),
        accounts: mergeTombstoneList(state.deleted.accounts, remoteDeleted.accounts),
        balances: mergeTombstoneList(state.deleted.balances, remoteDeleted.balances),
        returns: mergeTombstoneList(state.deleted.returns, remoteDeleted.returns),
        members: mergeTombstoneList(state.deleted.members, remoteDeleted.members),
        insuranceMembers: mergeTombstoneList(state.deleted.insuranceMembers, remoteDeleted.insuranceMembers),
        insurance: mergeTombstoneList(state.deleted.insurance, remoteDeleted.insurance),
        insuranceTypes: mergeTombstoneList(state.deleted.insuranceTypes, remoteDeleted.insuranceTypes),
        recurring: mergeTombstoneList(state.deleted.recurring, remoteDeleted.recurring),
        cols: mergeTombstoneList(state.deleted.cols || [], remoteDeleted.cols),
        // v1.39.92：币种删除也要随同步走 —— 不然删掉的币种会被云端那份「并集」重新搬回来
        currencies: mergeTombstoneList(state.deleted.currencies || [], remoteDeleted.currencies),
    };

    // 自定义列（月度账单 + 资产负债页共用）跨设备同步：
    // 按 key 取并集——本地已有的列顺序不动，远端独有、且未被墓碑删除的列补到末尾；
    // 任一台删过的列（deleted.cols 墓碑）在这里剔除，保证"删除列"也跨设备生效。
    {
        const localKeys = new Set(state.sheetCols.map(c => c.key));
        const colMarks = new Map((state.deleted.cols || []).map(m => [m.id, m.deletedAt]).filter(([k]) => k));
        const merged = [];
        state.sheetCols.forEach(c => { if (c && c.key && !colMarks.has(c.key)) merged.push(c); });
        (remote.sheetCols || []).forEach(c => {
            if (!c || !c.key || colMarks.has(c.key)) return;
            if (!localKeys.has(c.key) && !merged.find(m => m.key === c.key)) merged.push(Object.assign({}, c));
        });
        if (merged.length) state.sheetCols = merged;
    }

    // v1.39.89：币种清单（并集）与汇率（按月×币种，后者取较新的一份）。
    {
        // 删掉的币种有墓碑：本地有墓碑的，从清单里去掉；云端那份里的同名币种也别再搬回来。
        // （以前这里是纯并集，删掉日元后下一次同步就会把日元带回来 —— v1.39.92 修）
        const curMarks = new Set((state.deleted.currencies || []).map(m => m.id));
        state.currencies = state.currencies.filter(c => c && c.code && !curMarks.has(c.code));
        const seenCur = new Set(state.currencies.map(c => c.code));
        (remote.currencies || []).forEach(c => {
            if (!c || !c.code || c.code === 'CNY' || seenCur.has(c.code)) return;
            if (curMarks.has(c.code)) return;      // 这个币种被删过，别又搬回来
            seenCur.add(c.code);
            state.currencies.push({ code: c.code, label: c.label || c.code, symbol: c.symbol || '' });
        });
        const remoteRates = (remote.fxRates && typeof remote.fxRates === 'object') ? remote.fxRates : {};
        if (!state.fxRates) state.fxRates = {};
        Object.keys(remoteRates).forEach(m => {
            const r = remoteRates[m] || {};
            if (!state.fxRates[m]) state.fxRates[m] = {};
            Object.keys(r).forEach(cur => {
                const v = Number(r[cur]);
                if (v > 0 && !state.fxRates[m][cur]) state.fxRates[m][cur] = v;
            });
        });
    }

    // 保险清单：按 id 取并集，较新的赢；成员取并集；目标金额取较新的一份
    const polMap = new Map();
    state.insurancePolicies.forEach(p => polMap.set(p.id, p));
    (remote.insurancePolicies || []).forEach(p => {
        const cur = polMap.get(p.id);
        if (!cur || (p.updatedAt || 0) > (cur.updatedAt || 0)) polMap.set(p.id, p);
    });
    state.insurancePolicies = Array.from(polMap.values());
    state.insuranceMembers = [...new Set([...state.insuranceMembers, ...(remote.insuranceMembers || [])])];
    const remoteInsAdded = normalizeAddedAtMap(remote.insuranceMemberAddedAt);
    Object.keys(remoteInsAdded).forEach(k => {
        if (!state.insuranceMemberAddedAt[k] || remoteInsAdded[k] > state.insuranceMemberAddedAt[k]) state.insuranceMemberAddedAt[k] = remoteInsAdded[k];
    });
    // v1.41.6：险种清单（名字即身份）按并集合并；删除靠下面的墓碑生效。
    if (Array.isArray(remote.insuranceTypes)) {
        const seen = new Set(state.insuranceTypes);
        remote.insuranceTypes.forEach(t => { if (!seen.has(t)) { seen.add(t); state.insuranceTypes.push(t); } });
    }
    const remoteTypeAdded = normalizeAddedAtMap(remote.insuranceTypeAddedAt);
    Object.keys(remoteTypeAdded).forEach(k => {
        if (!state.insuranceTypeAddedAt[k] || remoteTypeAdded[k] > state.insuranceTypeAddedAt[k]) state.insuranceTypeAddedAt[k] = remoteTypeAdded[k];
    });
    // 周期规则：按 id 并集、较新的一份赢；删除靠上面的墓碑生效
    const ruleMap = new Map();
    state.recurring.forEach(r => ruleMap.set(r.id, r));
    (remote.recurring || []).forEach(r => {
        const cur = ruleMap.get(r.id);
        if (!cur || (r.updatedAt || 0) > (cur.updatedAt || 0)) ruleMap.set(r.id, r);
    });
    state.recurring = Array.from(ruleMap.values());

    // v1.41.15 借出款：按 id 并集、较新的赢；删除靠记录自带 deletedAt（不新增墓碑 kind，
    // 避免整体重赋值 state.deleted 时漏掉新 kind）。手写回顾按「月/年 key」较新的赢。
    {
        const lMap = new Map();
        state.lendings.forEach(l => { if (l && l.id) lMap.set(l.id, l); });
        (remote.lendings || []).forEach(l => {
            if (!l || !l.id) return;
            const cur = lMap.get(l.id);
            if (!cur || (l.updatedAt || 0) > (cur.updatedAt || 0)) lMap.set(l.id, l);
        });
        state.lendings = Array.from(lMap.values());
        const rr = (remote.reviews && typeof remote.reviews === 'object') ? remote.reviews : {};
        ['monthly', 'yearly'].forEach(kind => {
            const src = rr[kind] || {};
            Object.keys(src).forEach(k => {
                const v = src[k];
                if (!v || typeof v !== 'object') return;
                const cur = state.reviews[kind][k];
                if (!cur || (v.updatedAt || 0) > (cur.updatedAt || 0)) state.reviews[kind][k] = v;
            });
        });
    }

    // 家庭成员名单：并集（余额/收益记录的 id 编码了成员名，名单丢了记录就悬空）
    state.balanceMembers = [...new Set([...state.balanceMembers, ...(remote.balanceMembers || [])])];
    const remoteMemAdded = normalizeAddedAtMap(remote.memberAddedAt);
    Object.keys(remoteMemAdded).forEach(k => {
        if (!state.memberAddedAt[k] || remoteMemAdded[k] > state.memberAddedAt[k]) state.memberAddedAt[k] = remoteMemAdded[k];
    });
    if ((remoteData.lastModified || 0) >= (iCloudLastSyncTime || 0) && remote.fundTargets) {
        state.fundTargets = { ...state.fundTargets, ...remote.fundTargets };
    }

    state.transactions = Array.from(txnMap.values());
    state.categories = Array.from(catMap.values());
    state.budgets = Array.from(budMap.values());
    state.accounts = Array.from(accMap.values());
    state.balances = Array.from(balMap.values());
    state.returns = Array.from(retMap.values());
    // 云端副本可能是老版本写的，里面的余额 id 是三段式；不收一遍就会和本地四段并存、
    // 同一格算两遍（「东方资产翻倍」）。放在 prune/apply 之前，墓碑判定才拿得到正确 id。
    normalizeBalanceIds();
    normalizeReturnIds();
    pruneTombstones();
    applyTombstones();
    ensureAccountOrder();   // 云端旧副本没有 order 字段，合并后要补齐
    // 合并可能把别处的异常数据带进来（名字数组里混进对象）—— 统一收一遍再落盘。
    // 注意要在 syncFingerprint() 之前修，否则会把"坏数据"当成一次内容变更推回去。
    repairNameLists();

    // Settings: prefer remote if newer；但「自动弹出记一笔」和「外观」都是本机偏好，
    // 绝不从远端覆盖（见 buildSyncPayload）：手机常开自动弹记账、Mac 跟随系统深浅色，
    // 不该被另一台设备的设置盖掉。
    if (remoteData.lastModified > (iCloudLastSyncTime || 0)) {
        const { autoOpenAdd: _drop, theme: _dropTheme, ...remoteSettings } = remote.settings || {};
        state.settings = { ...state.settings, ...remoteSettings };
        refreshAppliedTheme();
    }

    // 异常订单"排除"列表：按 txnId 并集（任一台排除过 = 全部排除）。本地优先，但并集下顺序无影响。
    if (remote.excludedAnomalies && typeof remote.excludedAnomalies === 'object') {
        state.excludedAnomalies = Object.assign({}, remote.excludedAnomalies, state.excludedAnomalies || {});
    }

    // 月度结账"排除的无余额账户"：按 accountId 并集，本地优先（v1.41.5）。
    // 值可能是 true（排除）或 false（点过「恢复」的墓碑）；false 会压住另一台设备的旧 true，
    // 这样「恢复」也能同步出去，不会被云端搬回来。
    if (remote.closedExclude && typeof remote.closedExclude === 'object') {
        state.closedExclude = Object.assign({}, remote.closedExclude, state.closedExclude || {});
    }

    const changed = syncFingerprint() !== fingerprintBefore;
    if (changed) {
        saveState();                       // persist + schedule a push of our own
    } else {
        // 内容没变：只落本地，不回推，避免两台设备互相触发、无限写。
        __suppressSyncSchedule = true;
        saveStateNow();
        __suppressSyncSchedule = false;
    }
    iCloudLastSyncTime = Date.now();
    updateICloudSyncUI();
    return changed;
}

// PWA: Export to iCloud (download JSON)
// 导出一份完整的账本备份（JSON）。桌面版走原生存储面板。
// v1.42.2：文件名由 icloudSyncFileName() 给，固定一份 bookkeeping-sync.json、每次整份覆盖。

async function exportSyncJSON(filename, toastText, opts = {}) {
    // v1.41.74：opts.asBackup === false 表示"这不是备份"（存 iCloud 同步文件是覆盖同一份，
    // 不算备份），不该重置"上次备份时间"——否则一份会把好数据盖掉的导出，反而让备份提醒静默 7 天。
    const asBackup = opts.asBackup !== false;
    const syncData = buildSyncPayload();
    syncData.deviceName = isElectron() ? 'Mac-backup' : 'browser-backup';
    const stamp = _ymd(Date.now());   // v1.41.45：备份文件名按设备本地日期，凌晨别写成昨天
    const name = filename || `记账本-备份-${stamp}.json`;
    let text = JSON.stringify(syncData, null, 2);
    let encrypted = false;
    if (LedgerCrypto.isEnabled()) {
        try {
            await ensureUnlocked(LedgerCrypto.keyring(), '导出需要解锁');
            const env = await LedgerCrypto.encryptString(text);
            text = JSON.stringify(env, null, 2);
            encrypted = true;
        } catch (e) {
            if (e && e.message !== '已取消') showToast('加密失败：' + e.message, 'error');
            return false;
        }
    }
    const blob = new Blob([text], { type: 'application/json' });
    return saveGeneratedFile(blob, name).then(cancelled => {
        if (cancelled) return false;
        iCloudLastSyncTime = Date.now();
        updateICloudSyncUI();
        if (asBackup) markExported();
        showToast(toastText || (encrypted ? '已导出加密备份' : '已导出 JSON 备份'), 'success');
        return true;
    });
}

// 存到 iCloud Drive 的「记账本」文件夹时请用这个名字，Mac 端按它读取
function exportToICloud() {
    // v1.41.74：这道闸是整条丢数据链上唯一由用户手按下去、且不可逆的一步。
    // 数据在浏览器里没了 → 打开看到空账本 → 顺手点「存一份」→ 唯一那份异地副本被空账本盖掉。
    // 空的账本没有资格覆盖那份文件，所以先拦一下。
    if (ledgerLooksEmpty()) {
        const ok = confirm(
            '这台设备上的账本现在是空的（没有流水、余额、收益）。\n\n' +
            `继续会把 iCloud 里那份账本（${icloudSyncFileName()}）盖成空的，而且不能撤销。\n\n` +
            '如果数据像是丢了：点「取消」，先用「导入 / 合并」挑一份备份，或者到 GitHub 的 gist 里翻上一版再拉回来。\n\n' +
            '确认这台设备本来就是全新开始 → 点「确定」。'
        );
        if (!ok) {
            showToast('已取消，iCloud 那份文件没有被改动', 'info');
            return Promise.resolve(false);
        }
    }
    // v1.42.2：跟自动写用同一个固定名，手动存和自动写落在同一个文件上（整份覆盖）。
    return exportSyncJSON(icloudSyncFileName(), '已导出，请存入 iCloud 的「记账本」文件夹', { asBackup: false });
}

// 本机账本是不是空的（用来判断"要不要拦一下覆盖性导出"）
function ledgerLooksEmpty() {
    return ((state.transactions || []).length
        + (state.balances || []).length
        + (state.returns || []).length
        + (state.lendings || []).length
        + (state.insurancePolicies || []).length) === 0;
}

// ---------------- 加密解锁：口令 / 恢复码输入 ----------------
let __secretResolve = null;

function askSecret(opts) {
    const o = opts || {};
    return new Promise(resolve => {
        __secretResolve = resolve;
        document.getElementById('secretTitle').textContent = o.title || '输入加密口令';
        document.getElementById('secretHint').textContent = o.hint || '';
        const inp = document.getElementById('secretInput');
        inp.value = '';
        inp.type = 'password';
        const peek = document.getElementById('secretPeek');
        if (peek) peek.checked = false;
        if (!inp.dataset.bound) {
            inp.dataset.bound = '1';
            inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitSecretModal(); });
        }
        if (peek && !peek.dataset.bound) {
            peek.dataset.bound = '1';
            peek.addEventListener('change', () => {
                document.getElementById('secretInput').type = peek.checked ? 'text' : 'password';
            });
        }
        showSecretError(o.error || '');
        document.getElementById('secretModal').classList.remove('hidden');
        raiseOverlay('secretModal');
        setTimeout(() => { try { inp.focus(); } catch (e) { /* 拿不到焦点就算了 */ } }, 80);
    });
}
function showSecretError(msg) {
    const el = document.getElementById('secretError');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
}
function closeSecretModal(value) {
    document.getElementById('secretModal').classList.add('hidden');
    const r = __secretResolve; __secretResolve = null;
    if (r) r(value);
}
function submitSecretModal() {
    const v = document.getElementById('secretInput').value;
    if (!v) { showSecretError('请输入内容'); return; }
    closeSecretModal(v);
}

// ---------------- v1.41.10：启动锁屏 + 一次口令全会话复用 ----------------
// 从前口令只在「要写加密备份 / 读云端密文」时才问；启动时有好几条链路
// （iCloud 合并、Gist 拉取、推送）各自去要钥匙，还各自重置「问一次」的配额，
// 于是出现「刚输完又弹一次」。现在改成：首屏画完先盖一层毛玻璃，只问一次；
// 这一次输的口令记在内存里，后面所有链路遇到别的钥匙都拿它静默解，不再弹窗。
// ⚠️ 本机账本本身仍是明文存储，这层是「打开软件时的遮挡」，不是重新加密账本。
let __sessionSecret = '';            // 只活在这一次页面生命周期里，关掉就没了
let __startupLockResolve = null;
let __startupLockBound = false;
let __startupUnlockBusy = false;
let __startupAutoTimer = null;

// v1.41.11：手机软键盘上还要多点一下「解锁并进入」才放行，用户嫌麻烦。
// 触屏设备上停手约 1.2 秒就静默试一次；桌面端不这么干——打字中途停顿很常见，
// 自动提交会不停拿半截口令去算，反而添乱（桌面上按回车就能直接进）。
function startupIsTouch() {
    try { return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); }
    catch (e) { return false; }
}

function startupLockError(msg) {
    const el = document.getElementById('startupLockError');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
}

function startupUnlockGate() {
    const lock = document.getElementById('startupLock');
    if (!lock || !LedgerCrypto.isEnabled()) return Promise.resolve(true);   // 没开加密就没有口令这回事
    document.body.classList.add('app-locked');
    lock.classList.remove('hidden');
    const inp = document.getElementById('startupLockInput');
    if (inp) { inp.value = ''; inp.type = 'password'; }
    startupLockError('');
    const peek = document.getElementById('startupLockPeek');
    if (peek) peek.checked = false;
    const forgotBox = document.getElementById('startupLockForgotBox');
    if (forgotBox) forgotBox.classList.add('hidden');
    const hint = document.getElementById('startupLockHint');
    if (hint) hint.textContent = startupIsTouch()
        ? '输完会直接进去，不用点按钮'
        : '输完按回车，或点上面的按钮';
    if (!__startupLockBound) {
        __startupLockBound = true;
        if (inp) {
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { e.preventDefault(); submitStartupLock(); }
            });
            inp.addEventListener('input', () => {
                if (!startupIsTouch() || !document.body.classList.contains('app-locked')) return;
                if (__startupAutoTimer) clearTimeout(__startupAutoTimer);
                __startupAutoTimer = setTimeout(() => {
                    __startupAutoTimer = null;
                    startupAutoUnlock();
                }, 1200);
            });
        }
        if (peek) peek.addEventListener('change', () => {
            const box = document.getElementById('startupLockInput');
            if (box) box.type = peek.checked ? 'text' : 'password';
        });
    }
    // 锁屏期间底层界面一律不收键盘事件，防止 ⌘K / ⌘N 之类快捷键把弹窗叫起来
    document.addEventListener('keydown', startupLockKeyGuard, true);
    document.addEventListener('keyup', startupLockKeyGuard, true);
    setTimeout(() => { try { if (inp) inp.focus(); } catch (e) { /* 拿不到焦点就算了 */ } }, 60);
    return new Promise(resolve => { __startupLockResolve = resolve; });
}

function startupLockKeyGuard(e) {
    if (!document.body.classList.contains('app-locked')) return;
    const t = e.target;
    if (t && t.closest && t.closest('#startupLock')) return;    // 锁屏自己的输入框照常打字
    e.preventDefault();
    e.stopImmediatePropagation();
}

function closeStartupLock() {
    if (__startupAutoTimer) { clearTimeout(__startupAutoTimer); __startupAutoTimer = null; }
    document.body.classList.remove('app-locked');
    const lock = document.getElementById('startupLock');
    if (lock) lock.classList.add('hidden');
    document.removeEventListener('keydown', startupLockKeyGuard, true);
    document.removeEventListener('keyup', startupLockKeyGuard, true);
    const r = __startupLockResolve; __startupLockResolve = null;
    if (r) r(true);
}

// 解锁动作抽成一处：quiet=true 是「手机输到一半的自动试探」，
// 没成功就当没发生，绝不清空输入、不弹红字、不抢焦点，用户接着输就行。
async function tryStartupUnlock(secret, quiet) {
    try {
        await LedgerCrypto.unlock(secret, LedgerCrypto.keyring());
        __sessionSecret = secret;
        closeStartupLock();
        return true;
    } catch (e) {
        if (!quiet) {
            startupLockError('口令或恢复码不正确，再试一次');
            const inp = document.getElementById('startupLockInput');
            if (inp) { inp.value = ''; try { inp.focus(); } catch (e2) {} }
        }
        return false;
    }
}

async function submitStartupLock() {
    if (!document.body.classList.contains('app-locked') || __startupUnlockBusy) return;
    const inp = document.getElementById('startupLockInput');
    const btn = document.getElementById('startupLockBtn');
    const secret = inp ? inp.value : '';
    if (!secret) { startupLockError('请输入口令或恢复码'); return; }
    startupLockError('');
    __startupUnlockBusy = true;
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 正在解锁…'; }
    try {
        await tryStartupUnlock(secret, false);
    } finally {
        __startupUnlockBusy = false;
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fa-solid fa-lock-open"></i> 解锁并进入'; }
    }
}

async function startupAutoUnlock() {
    if (!document.body.classList.contains('app-locked') || __startupUnlockBusy) return;
    const inp = document.getElementById('startupLockInput');
    const secret = inp ? inp.value : '';
    if (!secret || secret.length < 8) return;      // 口令至少 8 位，没输够别白算一次
    __startupUnlockBusy = true;
    try {
        await tryStartupUnlock(secret, true);
    } finally {
        __startupUnlockBusy = false;
    }
}

function startupLockForgot() {
    const box = document.getElementById('startupLockForgotBox');
    if (box) box.classList.toggle('hidden');
}

// 兜底：口令和恢复码都丢了时不能把人永久锁在本机明文账本外面。
// 这是用户明确点选的逃生口，进去以后同步 / 备份依旧按老规矩要钥匙。
function startupLockBypass() {
    const msg = '不解锁就直接打开？\n\n本机账本会照常显示，但这次打开期间云端同步和加密备份都读不了、也写不了。\n只有口令和恢复码都找不回来时才用这个。';
    let yes = false;
    try { yes = window.confirm(msg); } catch (e) { yes = false; }
    if (!yes) return;
    __sessionSecret = '';
    closeStartupLock();
}

// 口令框的"配额"：一次用户操作里最多弹一轮。
// 同步文件夹里可能躺着多份用不同主密钥加密的旧副本，批量合并时如果每份都弹一次，
// 用户会被连环弹窗淹掉，而且点"取消"也停不下来（下一个文件继续弹）。
let __askBudget = 1;
function beginAskCycle(n) { __askBudget = n === undefined ? 1 : n; }

// 有本机密钥就静默通过；没有就问到口令或恢复码（最多三次）
async function ensureUnlocked(kring, why, force) {
    const kr = kring || LedgerCrypto.keyring();
    if (!force && await LedgerCrypto.hasLocalKey()) return true;
    // v1.41.10：本次打开已经在锁屏输过一次口令了，后面任何链路都拿它去开这份数据
    //（云端那份可能是另一台设备的钥匙），不再重新弹窗。
    if (__sessionSecret) {
        try { await LedgerCrypto.unlock(__sessionSecret, kr); return true; }
        catch (e) { /* 这份数据用的不是同一个口令，才继续走下面的询问 */ }
    }
    if (__askBudget <= 0) throw new Error('已取消');   // 这轮已经问过了，不再骚扰
    __askBudget -= 1;
    const hint = (force ? '这台设备存的密钥开不了这份数据（可能两台设备各自开启过加密）。' : '')
        + (kr && kr.hint ? `口令以 ${kr.hint} 开头。忘记口令可用恢复码。` : '输入口令或恢复码。');
    let lastError = '';
    for (let i = 0; i < 3; i++) {
        const secret = await askSecret({
            title: (why || '解锁账本') + '：输入加密口令',
            hint: hint + (i ? `（第 ${i + 1} / 3 次）` : ''),
            error: lastError,
        });
        if (secret === null) throw new Error('已取消');
        try {
            await LedgerCrypto.unlock(secret, kr);
            // v1.41.25：iOS 切后台触发 pagehide 会清空 __sessionSecret。
            // 这里问到一次就记进本次会话，后面解密 / 备份 / 推送不用反复再问。
            __sessionSecret = secret;
            return true;
        } catch (e) {
            lastError = (e && e.message) || '口令或恢复码不正确';
        }
    }
    throw new Error(lastError || '口令或恢复码不正确');
}

// ==================== 数据体检 ====================
// 只报告，不自动修：这些情况多半是"另一台设备/导入的旧文件"带来的，
// 自动删等于替用户做决定，删错了账本就毁了。
function dataHealthCheck() {
    const acctIds = new Set(state.accounts.map(a => a.id));
    const catIds = new Set(state.categories.map(c => c.id));
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const uniq = list => [...new Set(list.filter(Boolean))];
    const dupIds = list => {
        const seen = new Set(), dup = new Set();
        list.forEach(x => { const k = x && x.id; if (k) { if (seen.has(k)) dup.add(k); seen.add(k); } });
        return [...dup];
    };
    const shorten = names => names.length <= 6 ? names.join('、')
        : `${names.slice(0, 6).join('、')} 等 ${names.length} 项`;

    const findings = [];
    const add = (level, text, detail, fix) => findings.push({ level, text, detail: detail || '', fix: fix || null });

    const orphanBal = state.balances.filter(b => !acctIds.has(b.accountId));
    const orphanRet = state.returns.filter(r => !acctIds.has(r.accountId));
    if (orphanBal.length) add('warn', `${orphanBal.length} 条余额指向已删除的账户`,
        shorten(uniq(orphanBal.map(b => b.accountId))), { label: '清理', kind: 'orphans' });
    if (orphanRet.length) add('warn', `${orphanRet.length} 条收益指向已删除的账户`,
        shorten(uniq(orphanRet.map(r => r.accountId))), { label: '清理', kind: 'orphans' });
    const badCat = state.transactions.filter(t => t.categoryId && !catIds.has(t.categoryId));
    if (badCat.length) add('warn', `${badCat.length} 笔交易的分类已不存在`, shorten(uniq(badCat.map(t => t.categoryId))));
    const future = state.transactions.filter(t => t.date && t.date > todayKey);
    if (future.length) add('info', `${future.length} 笔交易日期在未来`, shorten(uniq(future.map(t => t.date))));
    const zero = state.transactions.filter(t => !(Number(t.amount) > 0));
    if (zero.length) add('info', `${zero.length} 笔交易金额是 0 或负数`, shorten(zero.slice(0, 6).map(t => `${t.date} ${t.amount}`)));
    const dups = [].concat(
        dupIds(state.transactions), dupIds(state.balances), dupIds(state.returns),
        dupIds(state.categories), dupIds(state.accounts), dupIds(state.insurancePolicies));
    // v1.41.77：保单 id 是「险种__成员」，险种/成员改名后旧 id 与新 id 是**两个不同 id**，
    // dupIds 查不出来（它比的是同一个 id 重复）。但业务上是同一份保障，会被算两遍保费。
    {
        const seen = new Map(), clash = new Set();
        state.insurancePolicies.forEach(p => {
            const k = `${p.member}｜${p.type}`;
            if (seen.has(k)) clash.add(k); else seen.set(k, p.id);
        });
        // 保留更新的一条，其余交给「去重」清掉（台账按险种渲染，重复那条在界面上看不见）。
        if (clash.size) add('warn', `${clash.size} 份保单重复（同一险种同一成员有两条，保费会算两遍）`,
            shorten([...clash]), { label: '去重', kind: 'dups' });
    }
    // 预算是按 categoryId 存的，同一个分类出现两条就是脏数据
    const dupBud = dupIds(state.budgets.map(b => ({ id: b.categoryId })));
    if (dupBud.length) add('warn', `${dupBud.length} 个分类有重复的预算条目`, shorten(dupBud), { label: '去重', kind: 'dups' });
    if (dups.length) add('warn', `${dups.length} 个重复的记录 id（多设备合并可能撞车）`, shorten(dups.slice(0, 8)), { label: '去重', kind: 'dups' });

    // 账户平时在记、中间却断了几个月：这是最常见的漏记
    // 保险到期提醒只扫填了日期的保单 —— 没填的人永远收不到提醒，也没人告诉他为什么
    const noRenew = state.insurancePolicies.filter(p => p.covered && !p.renewAt);
    if (noRenew.length) add('info', `${noRenew.length} 张已配置的保单没填缴费/到期日，到期提醒不会算它`,
        shorten(noRenew.map(p => `${p.member}·${p.type}`)));

    const gaps = [];
    const byAcct = {};
    state.balances.forEach(b => {
        if (!b.month) return;
        (byAcct[b.accountId] = byAcct[b.accountId] || []).push(b.month);
    });
    Object.keys(byAcct).forEach(id => {
        const ms = [...new Set(byAcct[id])].sort();
        if (ms.length < 2) return;
        const a = accountById(id);
        if (!a) return;
        let missing = 0;
        const start = ms[0], end = ms[ms.length - 1];
        let cur = start;
        while (cur < end) { cur = nextMonthOf(cur); if (ms.indexOf(cur) < 0) missing++; }
        if (missing) gaps.push({ name: a.name, missing });
    });
    if (gaps.length) add('info', `${gaps.length} 个账户的余额月份有断档`,
        shorten(gaps.slice(0, 8).map(g => `${g.name} 缺 ${g.missing} 个月`)));

    const txnMonths = uniq(state.transactions.map(t => getMonthKey(t.date))).sort();
    const balMonths = uniq(state.balances.map(b => b.month)).sort();
    const tombCount = Object.keys(state.deleted || {}).reduce((s, k) => s + ((state.deleted[k] || []).length), 0);
    const all = [].concat(state.transactions, state.balances, state.returns);
    const ids = all.map(x => x.id).filter(Boolean);
    const noId = all.length - ids.length;
    if (noId) add('warn', `${noId} 条记录没有 id，同步时可能丢`, '');

    return {
        findings,
        stats: {
            txn: state.transactions.length,
            txnSpan: txnMonths.length ? `${txnMonths[0]} ~ ${txnMonths[txnMonths.length - 1]}` : '—',
            txnMonths: txnMonths.length,
            bal: state.balances.length,
            balMonths: balMonths.length,
            balSpan: balMonths.length ? `${balMonths[0]} ~ ${balMonths[balMonths.length - 1]}` : '—',
            ret: state.returns.length,
            accounts: state.accounts.length,
            assets: state.accounts.filter(a => a.kind === 'asset').length,
            liabilities: state.accounts.filter(a => a.kind === 'liability').length,
            tombstones: tombCount,
            // 直接量当前存进去的字符串：__lastSavedBytes 只在真正落盘后才更新，
            // 刚打开设置页时还是 0，会显示"0 KB / 约占上限 0%"
            bytes: (() => {
                try {
                    const raw = localStorage.getItem(STORAGE_KEY);
                    return raw ? raw.length : (__lastSavedBytes || 0);
                } catch (e) { return __lastSavedBytes || 0; }
            })(),
            limit: 5 * 1024 * 1024,            // 单个源大约 5MB 额度（4MB 是提前预警线）
            origin: location.origin,
            deviceId: typeof DEVICE_ID !== 'undefined' ? DEVICE_ID : '',
            lastExportAt: state.lastExportAt || 0,
            encrypted: LedgerCrypto.isEnabled(),
            gist: !!(typeof remoteSyncCfg !== 'undefined' && remoteSyncCfg && remoteSyncCfg.gistId),
            native: isElectron(),
        },
    };
}

function renderDataHealth() {
    const box = document.getElementById('dataHealthSection');
    if (!box) return;
    const h = dataHealthCheck();
    const s = h.stats;
    const warn = h.findings.filter(f => f.level === 'warn').length;
    const info = h.findings.filter(f => f.level === 'info').length;
    const fixable = h.findings.filter(f => f.fix);
    const pct = s.limit > 0 ? Math.min(100, (s.bytes / s.limit) * 100) : 0;
    const exportTxt = s.lastExportAt ? relTimeText(s.lastExportAt) : '从未导出';

    const head = warn > 0
        ? `<div class="dh-sum warn"><i class="fa-solid fa-circle-exclamation"></i> 发现 ${warn} 项需要留意${info ? `、${info} 项仅供参考` : ''}</div>`
        : (info > 0
            ? `<div class="dh-sum ok"><i class="fa-solid fa-circle-check"></i> 没有发现明显问题${`（${info} 项仅供参考）`}</div>`
            : `<div class="dh-sum ok"><i class="fa-solid fa-circle-check"></i> 数据看起来是干净的</div>`);

    const grid = [
        { k: '交易', v: `${s.txn} 笔`, n: `跨 ${s.txnMonths} 个月 · ${s.txnSpan}` },
        { k: '余额记录', v: `${s.bal} 条`, n: `${s.balMonths} 个月 · ${s.balSpan}` },
        { k: '收益记录', v: `${s.ret} 条`, n: '' },
        { k: '账户', v: `${s.accounts} 个`, n: `资产 ${s.assets} · 负债 ${s.liabilities}` },
        { k: '存储占用', v: `${(s.bytes / 1024).toFixed(0)} KB`, n: `约占上限 ${pct.toFixed(0)}%` },
        { k: '上次导出', v: exportTxt, n: s.encrypted ? '备份已加密' : '备份为明文' },
    ];

    box.innerHTML = head
        + `<div class="dh-grid">${grid.map(g => `
            <div class="dh-cell"><span class="dh-k">${_esc(g.k)}</span>
                <span class="dh-v">${_esc(g.v)}</span>${g.n ? `<span class="dh-n">${_esc(g.n)}</span>` : ''}</div>`).join('')}</div>`
        + (fixable.length ? `<div class="dh-fixbar">
            <span>${fixable.length} 项可以一键处理，处理后会弹 8 秒撤销。</span>
            <button class="secondary-btn" type="button" data-dhfix="all">一键全部处理</button></div>` : '')
        + (h.findings.length ? `<div class="dh-list">${h.findings.map(f => `
                <div class="dh-item ${f.level}"><i class="fa-solid ${f.level === 'warn' ? 'fa-triangle-exclamation' : 'fa-circle-info'}"></i>
                    <span class="dh-text">${_esc(f.text)}${f.detail ? `<em>${_esc(f.detail)}</em>` : ''}</span>
                    ${f.fix ? `<button class="link-btn dh-fix" type="button" data-dhfix="${f.fix.kind}">${_esc(f.fix.label)}</button>` : ''}</div>`).join('')}</div>` : '')
        + `<div class="dh-where">
            <div><span>数据所在地址</span><code>${_esc(s.origin)}</code></div>
            <div><span>本机设备号</span><code>${_esc(s.deviceId)}</code></div>
            <div class="dh-tip">浏览器按地址隔离数据：换一个地址（哪怕同一份程序）就是一本全新的账，
                换设备请用「导出备份」存一份、到新设备「导入 / 合并」。${s.gist ? '云同步已开启。' : ''}</div>
        </div>`;
    box.querySelectorAll('[data-dhfix]').forEach(btn =>
        btn.addEventListener('click', () => applyDataFix(btn.dataset.dhfix)));
}

// ---- 体检里"能修的那几项"真的去修 ----
// 快照式撤销：去重是把同一 id 的多余几条删掉，通用撤销按 id 回填会把它们挡在门外
// （因为"保留的那条"还占着这个 id），所以这里整段数组换进换出。
function dhDedupe(coll) {
    const seen = new Set(), keep = [];
    let dropped = 0;
    (state[coll] || []).slice()
        // 倒序：让 updatedAt 最新的那条先被看到、被留下，丢掉的是旧的那条
        .sort((a, b) => (Number(b && b.updatedAt) || 0) - (Number(a && a.updatedAt) || 0))
        .forEach(row => {
            const k = row && row.id;
            if (k && seen.has(k)) { dropped++; return; }
            if (k) seen.add(k);
            keep.push(row);
        });
    return { keep, dropped };
}

function applyDataFix(kind) {
    const acctIds = new Set(state.accounts.map(a => a.id));
    const catIds = new Set(state.categories.map(c => c.id));
    const snaps = [];
    let removed = 0;
    const take = (coll, next) => {
        if (next === state[coll]) return;
        // 同一个数组只留第一份快照 = 清理前的原样；
        // 否则"先删孤儿、再去重"会存下两份，撤销时后一份把干净的那份盖掉。
        if (!snaps.some(x => x.snapColl === coll)) snaps.push({ snapColl: coll, rows: state[coll].slice() });
        state[coll] = next;
    };
    const doOrphans = () => {
        const nb = state.balances.filter(b => acctIds.has(b.accountId));
        const nr = state.returns.filter(r => acctIds.has(r.accountId));
        removed += (state.balances.length - nb.length) + (state.returns.length - nr.length);
        take('balances', nb);
        take('returns', nr);
    };
    const doDups = () => {
        ['transactions', 'balances', 'returns', 'categories', 'accounts', 'insurancePolicies'].forEach(coll => {
            const r = dhDedupe(coll);
            removed += r.dropped;
            take(coll, r.keep);
        });
        // v1.41.77：险种/成员改名会留下「同一险种同一成员」的两条保单（id 不同，dupIds 查不出）。
        // 保留 updatedAt 较新的那条，其余打墓碑 —— 不打墓碑的话下次合并又被并回来。
        // 台账按险种渲染、insPolicy() 用 find，所以重复的那条在界面上根本看不见，只能在这里清。
        {
            const byKey = new Map();
            const droppedIds = [];
            const kept = [];
            state.insurancePolicies.slice()
                .sort((a, b) => (Number(b && b.updatedAt) || 0) - (Number(a && a.updatedAt) || 0))
                .forEach(p => {
                    if (!p) return;
                    const k = `${p.member}｜${p.type}`;
                    if (byKey.has(k)) { droppedIds.push(p.id); return; }
                    byKey.set(k, p);
                    kept.push(p);
                });
            if (droppedIds.length) {
                // 墓碑也要进快照，否则撤销把保单放回来了、墓碑还在，下次 applyTombstones 又把它抹掉
                if (!snaps.some(x => x.snapColl === 'deleted')) {
                    snaps.push({ snapColl: 'deleted', rows: JSON.parse(JSON.stringify(state.deleted || {})) });
                }
                droppedIds.forEach(id => addTombstone('insurance', id));
                removed += droppedIds.length;
                take('insurancePolicies', kept);
            }
        }
        const seenB = new Set();
        const buds = state.budgets.filter(b => {
            if (b && b.categoryId && seenB.has(b.categoryId)) { removed++; return false; }
            if (b && b.categoryId) seenB.add(b.categoryId);
            return true;
        });
        take('budgets', buds);
    };
    if (kind === 'orphans') doOrphans();
    else if (kind === 'dups') doDups();
    else { doOrphans(); doDups(); }

    if (!snaps.length) { showToast('没有需要处理的项目', 'info'); return; }
    const touchedOrphan = kind !== 'dups';
    const label = touchedOrphan && removed ? `孤儿记录和 ${removed} 条重复条目`
        : (removed ? `${removed} 条重复记录` : '指向已删除账户的记录');
    const canUndo = pushUndo(label, { arraySnapshot: snaps });
    saveState();
    refreshOpenSurfaces();
    renderSettings();
    if (canUndo) showUndoToast(label);
    else showToast(`已清理${removed ? ` ${removed} 条` : ''}`, 'success');
}

// ---------------- 加密设置区 ----------------
let __encMode = 'setup';          // setup | change | showcode
let __pendingRecoveryCode = '';

function renderEncryptionSection() {
    const box = document.getElementById('encryptionSection');
    if (!box) return;
    // 折叠标题状态徽标：已开启 / 未开启（折叠状态下也看得见）
    const encState = document.getElementById('encryptionState');
    if (encState) {
        if (!LedgerCrypto.isSupported()) encState.innerHTML = '<span class="cs-badge cs-off">本浏览器不支持</span>';
        else if (!LedgerCrypto.isEnabled()) encState.innerHTML = '<span class="cs-badge cs-off">未开启</span>';
        else encState.innerHTML = '<span class="cs-badge cs-on">已开启</span>';
    }
    if (!LedgerCrypto.isSupported()) {
        box.innerHTML = `<div class="settings-row"><div class="settings-label">本浏览器不支持加密
            <div class="settings-sublabel">需要 HTTPS 或本机环境下的 WebCrypto</div></div></div>`;
        return;
    }
    if (!LedgerCrypto.isEnabled()) {
        box.innerHTML = `
            <div class="settings-row">
                <div class="settings-label">未开启
                    <div class="settings-sublabel">开启后备份文件和云同步内容变成密文，只有口令或恢复码能打开。
                        日常无感：口令只在这台设备首次解锁时输一次。</div>
                </div>
                <button class="secondary-btn" onclick="openEncSetup()"><i class="fa-solid fa-lock"></i> 开启加密</button>
            </div>`;
        return;
    }
    const kr = LedgerCrypto.keyring() || {};
    box.innerHTML = `
        <div class="settings-row">
            <div class="settings-label">已开启
                <div class="settings-sublabel">口令提示 <b>${_esc(kr.hint || '')}</b> ·
                    ${LedgerCrypto.isUnlocked() ? '本机已解锁，打开不用再输' : '本机未缓存密钥，导出/同步时会询问'}<br>
                    忘记口令没有找回通道，只能用恢复码。换设备时用同一个口令即可解开。</div>
            </div>
        </div>
        <div class="settings-row">
            <div class="settings-label">修改口令<div class="settings-sublabel">只换钥匙的包装，数据不用重新加密</div></div>
            <div class="rs-inline"><button class="secondary-btn" onclick="openEncChange()">修改口令</button></div>
        </div>
        <div class="settings-row">
            <div class="settings-label">恢复码<div class="settings-sublabel">不显示已保存的那一个，只能重发新的（旧的随即失效）</div></div>
            <div class="rs-inline"><button class="secondary-btn" onclick="rotateRecoveryCodeClick()"><i class="fa-solid fa-rotate"></i> 重发恢复码</button></div>
        </div>
        <div class="settings-row">
            <div class="settings-label">关闭加密<div class="settings-sublabel">之后的备份与同步退回明文</div></div>
            <div class="rs-inline"><button class="danger-btn" onclick="disableEncryptionClick()">关闭</button></div>
        </div>`;
}

function encSetupShowError(msg) {
    const el = document.getElementById('encSetupError');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
}
function encSetupShowStep(step) {
    document.getElementById('encStep1').classList.toggle('hidden', step !== 1);
    document.getElementById('encStep2').classList.toggle('hidden', step !== 2);
    const btn = document.getElementById('encSetupNext');
    if (btn) btn.textContent = step === 1 ? '下一步' : '完成';
    encSetupShowError('');
}
function openEncMode(mode, title, sub) {
    __encMode = mode;
    __pendingRecoveryCode = '';
    document.getElementById('encSetupTitle').textContent = title;
    document.getElementById('encSetupSub').textContent = sub || '';
    const p1 = document.getElementById('encPass1'), p2 = document.getElementById('encPass2');
    if (p1) p1.value = '';
    if (p2) p2.value = '';
    const ack = document.getElementById('encAck'); if (ack) ack.checked = false;
    const cancel = document.querySelector('#encSetupModal .modal-footer .secondary-btn');
    if (cancel) cancel.style.display = mode === 'showcode' ? 'none' : '';
    encSetupShowStep(1);
    document.getElementById('encSetupModal').classList.remove('hidden');
    raiseOverlay('encSetupModal');
    if (mode !== 'showcode') setTimeout(() => { try { p1.focus(); } catch (e) { /* 拿不到焦点就算了 */ } }, 80);
}
function openEncSetup() {
    if (!LedgerCrypto.isSupported()) { showToast('这个浏览器不支持加密', 'error'); return; }
    openEncMode('setup', '开启加密', '给备份和云同步加一道口令');
}
function openEncChange() {
    openEncMode('change', '修改加密口令', '数据不用重新加密，只是换一把钥匙的包装');
}
function closeEncSetup() {
    document.getElementById('encSetupModal').classList.add('hidden');
    __pendingRecoveryCode = '';
    renderEncryptionSection();
}
function revealRecoveryCode(code) {
    __encMode = 'showcode';
    __pendingRecoveryCode = code;
    const box = document.getElementById('recoveryCodeBox');
    if (box) box.textContent = LedgerCrypto.formatRecoveryCode(code);
    const ack = document.getElementById('encAck'); if (ack) ack.checked = false;
    encSetupShowStep(2);
}
async function encSetupAdvance() {
    if (__encMode === 'showcode') {
        const ack = document.getElementById('encAck');
        if (ack && !ack.checked) return encSetupShowError('请先确认已保存恢复码');
        closeEncSetup();
        return;
    }
    const p1 = (document.getElementById('encPass1') || {}).value || '';
    const p2 = (document.getElementById('encPass2') || {}).value || '';
    if (p1.length < 8) return encSetupShowError('口令至少 8 位');
    if (p1 !== p2) return encSetupShowError('两次输入不一样');
    try {
        if (__encMode === 'setup') {
            const r = await LedgerCrypto.setup(p1);
            await rewriteCloudAfterCrypto('加密设置');    // 云端那份必须从明文换成密文
            revealRecoveryCode(r.recoveryCode);
            showToast('加密已开启', 'success');
        } else {
            await LedgerCrypto.changePassphrase(null, p1);
            await rewriteCloudAfterCrypto('口令');         // 旧口令不该还能解开云端那份
            showToast('口令已修改', 'success');
            closeEncSetup();
        }
    } catch (e) {
        if (e && e.message === 'NEED_SECRET') {
            // 本机没缓存密钥：先补一次解锁再试
            try {
                await ensureUnlocked(null, '修改口令需要先解锁');
                await LedgerCrypto.changePassphrase(null, p1);
                await rewriteCloudAfterCrypto('口令');
                showToast('口令已修改', 'success');
                closeEncSetup();
            } catch (e2) {
                encSetupShowError(e2 && e2.message === '已取消' ? '已取消' : String((e2 && e2.message) || e2));
            }
        } else {
            encSetupShowError((e && e.message) || '操作失败');
        }
    }
}
async function rotateRecoveryCodeClick() {
    beginAskCycle(1);
    try {
        await ensureUnlocked(null, '重发恢复码');
        const code = await LedgerCrypto.rotateRecoveryCode(null);
        openEncMode('showcode', '新的恢复码', '旧恢复码已立即失效');
        revealRecoveryCode(code);
        showToast('已生成新的恢复码', 'success');
    } catch (e) {
        if (e && e.message === '已取消') return;
        showToast((e && e.message) || '操作失败', 'error');
    }
}
function copyRecoveryCode() {
    const text = __pendingRecoveryCode || '';
    if (!text) return;
    const done = () => showToast('恢复码已复制', 'success');
    const fallback = () => {
        const box = document.getElementById('recoveryCodeBox');
        try {
            const range = document.createRange();
            range.selectNodeContents(box);
            const sel = window.getSelection();
            sel.removeAllRanges(); sel.addRange(range);
            const ok = document.execCommand('copy');
            sel.removeAllRanges();
            if (ok) done(); else showToast('复制失败，请长按选中上面的字符手动复制', 'error');
        } catch (e) { showToast('复制失败，请长按选中手动复制', 'error'); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else fallback();
}
async function disableEncryptionClick() {
    // 关掉加密 = 解除整份账本的保密，必须先证明知道加密口令（与同步/导出同一道口令），
    // 否则任何人打开 app 点一下就能关掉再导出明文。
    try {
        await ensureUnlocked(LedgerCrypto.keyring(), '关闭加密需要解锁');
    } catch (e) { showToast('关闭已取消：' + (e && e.message || e), 'info'); return; }
    if (!confirm('关闭加密？之后的备份与同步退回明文。已经导出的加密文件仍需口令或恢复码才能打开。')) return;
    try {
        await LedgerCrypto.disable();
        await rewriteCloudAfterCrypto('设置');        // 用明文覆盖云端那份密文，免得下次没口令打不开
        showToast('已关闭加密', 'success');
    } catch (e) { showToast('关闭失败：' + (e && e.message || e), 'error'); }
    renderEncryptionSection();
}

// ---------------- 检查更新 ----------------
// 导航走 cache-first + 后台刷新，所以过去要"开两次"才换新，看起来像更新失败。
// 这里给一个手动入口：强制 worker 重新检查，并把状态说清楚。
// 只写站点根地址；版本号从根下的 version.json 读，
// 不再正则扒首页 HTML —— 改版式把「版本 x.y.z」挪走会让桌面版检查静默失效
const UPDATE_CHECK_BASES = [
    // v1.41.74：以前这两条是老地址（/Flow/ 停在 1.35.0、qwenwork 停在 1.28.0），
    // 于是「检查更新」永远拿一个比当前旧的版本号来比 —— 结论必然是"已是最新"。
    // 第一条改成真正的发布地址；老地址留作兜底，万一它有一天又能访问。
    'https://tv6kybgp6m-sketch.github.io/accounting-app/',
    'https://tv6kybgp6m-sketch.github.io/Flow/',
    'https://hghx5zcg.qwenwork.host/',
];
let __updateCheck = null;         // { version, newer, at } —— 桌面版启动时静默查一次的结果

async function fetchWithTimeout(url, ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms || 5000);
    try {
        const res = await fetch(url + (url.indexOf('?') >= 0 ? '&' : '?') + 'cb=' + Date.now(),
            { cache: 'no-store', signal: ctrl.signal });
        return res.ok ? res : null;
    } finally { clearTimeout(timer); }
}

async function fetchPublishedVersion() {
    for (const base of UPDATE_CHECK_BASES) {
        // 首选 version.json
        try {
            const res = await fetchWithTimeout(base + 'version.json');
            if (res) {
                const j = await res.json();
                if (j && /^\d+\.\d+\.\d+$/.test(String(j.version))) return String(j.version);
            }
        } catch (e) { /* 落到 HTML 兜底 */ }
        // 兜底：老站点没有 version.json，仍从首页文字里取
        try {
            const res = await fetchWithTimeout(base + 'index.html');
            if (!res) continue;
            const v = ((await res.text()).match(/版本\s+(\d+\.\d+\.\d+)/) || [])[1];
            if (v) return v;
        } catch (e) { /* 换下一个地址 */ }
    }
    return null;
}

function versionNewer(a, b) {
    const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
    for (let i = 0; i < 3; i++) {
        const x = pa[i] || 0, y = pb[i] || 0;
        if (x !== y) return x > y;
    }
    return false;
}

// 桌面版没法自己更新，只能告诉你"线上是几点几版，去重装 dmg"
async function checkAppUpdate(reason) {
    const v = await fetchPublishedVersion();
    if (!v) return null;
    __updateCheck = { version: v, newer: versionNewer(v, APP_VERSION), at: Date.now() };
    if (reason === 'startup') {
        if (__updateCheck.newer) showToast(`发现新版本 v${v}，需要重装 dmg 更新`, 'info');
    }
    return __updateCheck;
}

function renderUpdateHint() {
    const hint = document.getElementById('updateHint');
    if (!hint) return;
    if (!__updateCheck) { hint.textContent = '离线缓存会在后台自动升级；卡住时可以点这里'; return; }
    const when = relTimeText(__updateCheck.at);
    hint.textContent = __updateCheck.newer
        ? `线上已是 v${__updateCheck.version}（当前 v${APP_VERSION}），请重新下载安装 ${when}查过`
        : `线上 v${__updateCheck.version} · 已是最新（${when}查过）`;
}

async function checkForUpdate() {
    const hint = document.getElementById('updateHint');
    const say = (t) => { if (hint) hint.textContent = t; };

    // 桌面版：没有离线缓存这回事，比的是"线上版本 vs 打包进 .app 的版本"
    if (isElectron()) {
        say('正在比对线上版本…');
        const r = await checkAppUpdate('manual');
        if (!r) { say('连不上发布地址，稍后再试'); showToast('检查更新失败：网络不通', 'error'); return; }
        renderUpdateHint();
        showToast(r.newer ? `有新版本 v${r.version}，请重装 dmg` : `已是最新 v${APP_VERSION}`, r.newer ? 'info' : 'success');
        return;
    }

    if (!('serviceWorker' in navigator)) {
        say('这个环境没有离线缓存，刷新页面即可');
        showToast('没有离线缓存，刷新页面即可', 'info');
        return;
    }
    say('正在检查…');
    let reg = null;
    try { reg = await navigator.serviceWorker.getRegistration(); } catch (e) { reg = null; }
    if (!reg) {
        say('尚未启用离线缓存');
        showToast('尚未启用离线缓存，刷新页面即可', 'info');
        return;
    }
    try { await reg.update(); } catch (e) { /* 网络不通下面按状态说明 */ }
    await new Promise(r => setTimeout(r, 1500));
    const running = ((reg.active && reg.active.scriptURL) || '').replace(/^.*[?&]v=/, '');
    if (reg.installing) {
        say(`正在下载新版本 v${APP_VERSION}…`);
        showToast('发现新版本，正在下载', 'info');
    } else if (reg.waiting) {
        say('新版本已就绪，即将自动重新加载');
        showToast('新版本已就绪', 'success');
    } else if (running && running !== APP_VERSION) {
        say(`当前离线包 v${running}，未能更新，请彻底退出后重开`);
        showToast('更新没走通，请彻底退出后再打开', 'error');
    } else {
        say(`已是最新 v${APP_VERSION} · ${relTimeText(Date.now())}`);
        showToast('已经是最新版本', 'success');
    }
}

// ---- 备份历史（桌面版由 App 自动留版本；浏览器里没有本地归档）----
function relTimeText(ms) {
    const diff = Math.max(0, Date.now() - ms);
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return m + ' 分钟前';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' 小时前';
    return Math.floor(h / 24) + ' 天前';
}

async function renderBackupHistory() {
    const sub = document.getElementById('backupHistorySub');
    const btn = document.getElementById('backupFolderBtn');
    if (!sub) return;
    if (!(isElectron() && window.electronAPI && typeof window.electronAPI.listBackups === 'function')) {
        sub.textContent = '网页版没有本地归档，请定期点「导出备份」并存到别处';
        if (btn) btn.classList.add('hidden');
        return;
    }
    try {
        const info = await window.electronAPI.listBackups();
        const list = (info && info.snapshots) || [];
        if (!list.length) {
            sub.textContent = '还没有生成快照（有改动后约 10 分钟留一份）';
            if (btn) btn.classList.add('hidden');
            return;
        }
        const newest = list[0];
        const when = Date.parse(newest.date);
        // v1.42.2：把静默失败变成看得见。以前快照链断了 21 天，这行只会显示"54 份、21 天前"，
        // 没有任何地方说明写盘失败过；现在由原生返回上次留档结果/时间。
        const st = (info && info.lastSnapshot) || null;
        let tail = ' · 恢复：选中文件后点「导入 / 合并」';
        if (st && st.ok === false) {
            tail = ` · 上次留档失败：${st.reason || '未知原因'}`;
        } else if (st && st.at) {
            const sat = Date.parse(st.at);
            tail = ` · 上次留档 ${isNaN(sat) ? '' : relTimeText(sat)}` + tail;
        }
        // 每次改动留一份会很勤快，攒多了给个软提醒（不代用户删任何文件）
        if (list.length > 200) tail += ` · 快照已攒 ${list.length} 份，建议在文件夹里清理旧的`;
        sub.textContent = `本机已保留 ${list.length} 份快照，最新一份 ${isNaN(when) ? '' : relTimeText(when)}`
            + `（约 ${Math.max(1, Math.round((newest.bytes || 0) / 1024))} KB）` + tail;
        if (btn) btn.classList.remove('hidden');
    } catch (e) {
        sub.textContent = '读取备份列表失败';
        if (btn) btn.classList.add('hidden');
    }
}

function openBackupFolderClick() {
    if (!(isElectron() && window.electronAPI && typeof window.electronAPI.openBackupFolder === 'function')) {
        showToast('网页版没有本地备份文件夹', 'error');
        return;
    }
    window.electronAPI.openBackupFolder()
        .then(() => showToast('已打开备份文件夹', 'success'))
        .catch(() => showToast('打开备份文件夹失败', 'error'));
}

// 把一份 JSON 备份合并进当前账本
// 读出一段备份文本背后的账本对象：解不开/格式不对会自己弹提示并返回 null
async function decodeBackupText(text) {
    beginAskCycle(1);
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (e) { showToast('导入失败：不是有效的 JSON', 'error'); return null; }
    if (LedgerCrypto.looksEncrypted(parsed)) {
        let plain = null, lastMsg = '';
        for (let attempt = 0; attempt < 2 && !plain; attempt++) {
            try {
                await ensureUnlocked(parsed.keyring, '这份备份是加密的', attempt > 0);
                plain = await LedgerCrypto.decryptEnvelope(parsed, __sessionSecret || undefined);
            } catch (e) {
                lastMsg = (e && e.message) || String(e);
                if (lastMsg === 'WRONG_KEY' && attempt === 0) continue;
                if (lastMsg === '已取消') return null;
                showToast('导入失败：' + lastMsg, 'error');
                return null;
            }
        }
        if (!plain) { showToast('导入失败：口令解不开这份备份', 'error'); return null; }
        // 解密出来的内层可能是「先压缩再加密」的同步载荷（BKZ1:…），也可能就是纯 JSON 备份。
        // 必须交给 decodeSyncPayload 还原成对象，否则 BKZ1: 这种压缩串直接 JSON.parse 会报「不是有效的 JSON」。
        // iCloud 同步文件和每 10 分钟快照都走 encryptString(encodeSyncPayload(...)) 这条链；
        // 数据量大到超过 48KB 就会被压成 BKZ1:，手动「导出备份」才是纯 JSON。两条路都要能导入。
        try {
            const inner = (typeof plain === 'string') ? await decodeSyncPayload(plain) : plain;
            if (!inner || !inner.data) { showToast('导入失败：文件里没有账本数据', 'error'); return null; }
            return inner;
        } catch (e) {
            showToast('导入失败：' + ((e && e.message) || '内容无法解析'), 'error');
            return null;
        }
    }
    if (!parsed || !parsed.data) { showToast('导入失败：文件里没有账本数据', 'error'); return null; }
    return parsed;
}

// 「覆盖恢复」要先把本地清掉。关键坑：不能照抄「清空数据」一律打墓碑 ——
// 备份里的记录时间戳都比"现在"早，一律打墓碑的话，等下合并时会被自己的墓碑吃掉，
// 结果什么也没恢复回来。所以只给"备份里没有、这次真的要删掉"的记录打墓碑。
function wipeForReplace(data) {
    const idsOf = list => new Set((Array.isArray(list) ? list : []).map(x => x && x.id));
    const keep = {
        transactions: idsOf(data.transactions), categories: idsOf(data.categories),
        budgets: idsOf(data.budgets), accounts: idsOf(data.accounts),
        balances: idsOf(data.balances), returns: idsOf(data.returns),
        insurance: idsOf(data.insurancePolicies),
    };
    const mark = (list, coll) => (list || []).forEach(x => {
        if (x && !keep[coll].has(x.id)) addTombstone(coll, x.id);
    });
    mark(state.transactions, 'transactions');
    mark(state.categories, 'categories');
    mark(state.budgets, 'budgets');
    mark(state.accounts, 'accounts');
    mark(state.balances, 'balances');
    mark(state.returns, 'returns');
    mark(state.insurancePolicies, 'insurance');

    const keepPm = new Set(Array.isArray(data.paymentMethods) ? data.paymentMethods : []);
    state.paymentMethods.filter(p => !keepPm.has(p)).forEach(p => addTombstone('paymentMethods', p));
    const keepMem = new Set(Array.isArray(data.balanceMembers) ? data.balanceMembers : []);
    state.balanceMembers.filter(m => m !== '本人' && !keepMem.has(m)).forEach(m => addTombstone('members', m));
    const keepIns = new Set(Array.isArray(data.insuranceMembers) ? data.insuranceMembers : []);
    state.insuranceMembers.filter(m => m !== '本人' && !keepIns.has(m)).forEach(m => addTombstone('insuranceMembers', m));

    // 内置账户/分类会被默认值补回来，所以只给"用户自己加的、且备份里没有"的打墓碑
    const defaultIds = new Set(DEFAULT_ACCOUNTS.map(a => a.id));
    state.accounts.filter(a => !defaultIds.has(a.id)).forEach(a => { if (!keep.accounts.has(a.id)) addTombstone('accounts', a.id); });
    const defaultCats = new Set([...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES].map(c => c.id));
    state.categories.filter(c => !defaultCats.has(c.id)).forEach(c => { if (!keep.categories.has(c.id)) addTombstone('categories', c.id); });

    state.accounts = DEFAULT_ACCOUNTS.map(a => Object.assign({}, a));
    state.categories = [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES];
    state.transactions = []; state.budgets = []; state.balances = []; state.returns = [];
    state.insurancePolicies = []; state.paymentMethods = []; state.pmAddedAt = {}; state.pmStyles = {};
    state.memberAddedAt = {}; state.insuranceMemberAddedAt = {};
    state.balanceMembers = ['本人']; state.insuranceMembers = [...DEFAULT_INSURANCE_MEMBERS];
    state.balanceOwner = 'all';
}

const SYNC_BUCKETS = {
    transactions: 'transactions', categories: 'categories', budgets: 'budgets',
    accounts: 'accounts', balances: 'balances', returns: 'returns',
    insurancePolicies: 'insurance', paymentMethods: 'paymentMethods',
    balanceMembers: 'members', insuranceMembers: 'insuranceMembers', recurring: 'recurring',
};

// 备份里存在的记录，它们身上的删除标记要一并抹掉。
// 否则「8 月手滑删了一条 → 9 月想用 8 月的备份退回去」这条路会失败：
// 删除标记的时间是"现在"，备份里那条的时间是 8 月，合并时被判定成"已删除"直接吃掉。
function clearTombstonesFor(data) {
    Object.keys(SYNC_BUCKETS).forEach(coll => {
        const bucket = state.deleted[SYNC_BUCKETS[coll]];
        const list = data[coll];
        if (!Array.isArray(bucket) || !bucket.length || !Array.isArray(list)) return;
        const ids = new Set(list.map(x => (typeof x === 'string' ? x : (x && x.id))).filter(Boolean));
        state.deleted[SYNC_BUCKETS[coll]] = bucket.filter(t => !ids.has(t.id));
    });
}

// 「补回缺失」：只把"备份里有、本地没有"的记录捞回来，本地已有的一条不动、也不删任何东西。
// 复活时把 updatedAt 刷成现在 —— 不刷的话，别的设备（和本机残留的标记）会把它再次吃掉。
//
// ⚠️ 这里的「补回」必须区分两种集合，判断依据是**备份里那一项本身是不是字符串**：
//   · 名字数组（paymentMethods / balanceMembers / insuranceMembers）：名字即身份，
//     直接 push 字符串，并把「新增时间」补上；
//   · 普通记录数组：克隆一份 + 刷 updatedAt。
//   以前只特判了 balanceMembers / insuranceMembers，paymentMethods 掉进了克隆分支 ——
//   `Object.assign({}, "微信")` 变成 `{0:"微",1:"信"}`，界面上就出现一堆
//   叫 `[object Object]` 的支付方式（v1.39.17 修）。以后新增字符串集合也不用再改这里。
function recoverMissingFromBackup(data) {
    const report = { added: 0, byKind: {} };
    Object.keys(SYNC_BUCKETS).forEach(coll => {
        const bucketName = SYNC_BUCKETS[coll];
        const list = Array.isArray(data[coll]) ? data[coll] : [];
        const target = coll === 'balanceMembers' ? state.balanceMembers
            : coll === 'insuranceMembers' ? state.insuranceMembers : state[coll];
        if (!Array.isArray(target)) return;
        const have = new Set(target.map(x => (typeof x === 'string' ? x : (x && x.id))));
        list.forEach(row => {
            const isName = typeof row === 'string';
            const key = isName ? row : (row && row.id);
            if (!key || have.has(key)) return;
            if (Array.isArray(state.deleted[bucketName])) {
                state.deleted[bucketName] = state.deleted[bucketName].filter(t => t.id !== key);
            }
            if (isName) {
                // 名字即身份：只 push 名字，并且给「新增时间」打上现在的时间戳
                target.push(key);
                const at = coll === 'balanceMembers' ? state.memberAddedAt
                    : coll === 'insuranceMembers' ? state.insuranceMemberAddedAt
                        : coll === 'paymentMethods' ? state.pmAddedAt : null;
                if (at) at[key] = Date.now();
            } else {
                const clone = Object.assign({}, row);
                clone.updatedAt = Date.now();
                target.push(clone);
            }
            have.add(key);
            report.added++;
            report.byKind[coll] = (report.byKind[coll] || 0) + 1;
        });
    });
    return report;
}

async function applyImportedJSON(text, opts) {
    ensureArrayFields();     // v1.39.99：导入前先兜底，避免导入的脏数据把数组字段变成非数组
    // 明文备份走同步快路：先就地解析，只有加密的才 await 解锁。
    // （改成"进函数先 await"会让不 await 调用方的老代码看到"什么都没发生"）
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (e) {
        // 明文文件本身也可能是「先压缩」的同步载荷（BKZ1:…，比如从 GitHub Gist 拷出来的同步文件），
        // 先试着解压再解析，解不开才报"不是有效的 JSON"
        if (typeof text === 'string' && text.indexOf(GIST_PREFIX) === 0) {
            try { parsed = await decodeSyncPayload(text); } catch (_) { parsed = null; }
        }
        if (!parsed) { showToast('导入失败：不是有效的 JSON', 'error'); return false; }
    }
    if (LedgerCrypto.looksEncrypted(parsed)) {
        parsed = await decodeBackupText(text);
        if (!parsed) return false;
    } else if (!parsed || !parsed.data) {
        showToast('导入失败：文件里没有账本数据', 'error');
        return false;
    }
    const mode = (opts && opts.mode) || (opts && opts.replace ? 'replace' : 'merge');
    const replace = mode === 'replace';
    if (mode === 'recover') {
        const rep = recoverMissingFromBackup(parsed.data);
        const fixed = repairNameLists();   // 补回过程中若有异常条目，顺手收干净
        saveState();
        applyTheme(state.settings.theme);
        renderView(state.currentView);
        updateSidebarSummary();
        updateICloudSyncUI();
        const tail = fixed ? '（已同时修好列表中异常的条目）' : '';
        showToast(rep.added ? `已补回 ${rep.added} 条记录，本地原有的没动${tail}` : `备份里没有可补回的记录（一条都没少）${tail}`,
            rep.added ? 'success' : 'info');
        return true;
    }
    if (replace) {
        const d = parsed.data;
        const n = list => (Array.isArray(list) ? list.length : 0);
        if (!confirm(`用这份备份【覆盖】当前账本？

当前：交易 ${state.transactions.length} 笔、余额 ${state.balances.length} 条、收益 ${state.returns.length} 条
备份：交易 ${n(d.transactions)} 笔、余额 ${n(d.balances)} 条、收益 ${n(d.returns)} 条

不在备份里的现有记录会被删除，并且这个删除会同步到另一台设备。覆盖不能撤销 —— 建议先点「导出备份」把现在的数据存一份。`)) return false;
        const savedDeleted = JSON.parse(JSON.stringify(state.deleted));  // B06 兜底：覆盖失败则还原删除标记，避免部分改动已生效
        try {
            wipeForReplace(d);
            clearTombstonesFor(parsed.data);
            mergeRemoteData(parsed);
        } catch (e) {
            state.deleted = savedDeleted;
            showToast('覆盖恢复失败，账本未改动：' + (e && e.message ? e.message : e), 'error');
            return false;
        }
    }
    // 导入的这份备份可能是老版本导出的，里面余额 id 是三段式。
    // 不走这一步就会和本地的四段记录并存 → 同一格算两遍（「东方资产翻倍」那种）。
    normalizeBalanceIds();
    normalizeReturnIds();
    applyTheme(state.settings.theme);
    renderView(state.currentView);
    updateSidebarSummary();
    updateICloudSyncUI();
    showToast(replace ? '已按这份备份覆盖恢复' : '已导入并合并 JSON 备份', 'success');
    return true;
}

async function importJsonFile(opts) {
    const picked = await pickLocalFile(['json']);
    if (!picked) return;
    if (picked.error) { showToast(picked.error, 'error'); return; }
    applyImportedJSON(base64ToText(picked.base64), opts);
}

// 真正的回滚入口：先清掉本地、再按那份备份重建
function restoreBackupOverwrite() {
    return importJsonFile({ mode: 'replace' });
}

// 治手滑删除的入口：只补回缺的，不删任何东西
function restoreBackupMissing() {
    return importJsonFile({ mode: 'recover' });
}


function updateICloudSyncUI() {
    const container = document.getElementById('icloudSyncSection');
    if (!container) return;

    if (isElectron()) {
        if (iCloudSyncEnabled) {
            const timeStr = iCloudLastSyncTime
                ? new Date(iCloudLastSyncTime).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
                : '尚未同步';
            // v1.42.2：固定一份、每次覆盖；"哪天改的"由上面的「上次同步」和文件修改时间说明。
            // 被空账本闸拦住时也要明说，不能静默地什么都不写。
            const fileStr = icloudSyncFileName();
            container.innerHTML = `
                <div class="icloud-status">
                    <div class="icloud-status-row">
                        <span class="icloud-status-dot ${__icloudEmptyBlocked ? 'inactive' : 'active'}"></span>
                        <span class="icloud-status-text">${__icloudEmptyBlocked ? '本机是空的，已停止覆盖 iCloud' : 'iCloud 自动同步已启用'}</span>
                    </div>
                    <div class="icloud-status-info">上次同步: ${timeStr}</div>
                    <div class="icloud-status-info">文件名: ${fileStr}</div>
                    ${__icloudEmptyBlocked ? `<div class="icloud-status-info">这台设备上的账本现在没有记录，iCloud 里那份（或者备份）还在。<b>要么先点「恢复本地副本」，要么点「立即同步」从 iCloud 拉回来</b>，确认数据回来了再继续记。</div>` : ''}
                    <button class="secondary-btn" onclick="syncFromICloudNow()">
                        <i class="fa-solid fa-rotate"></i> 立即同步
                    </button>
                </div>
            `;
        } else {
            container.innerHTML = `
                <div class="icloud-status">
                    <div class="icloud-status-row">
                        <span class="icloud-status-dot inactive"></span>
                        <span class="icloud-status-text">iCloud Drive 不可用</span>
                    </div>
                    <div class="icloud-status-info">请在系统设置中开启 iCloud Drive</div>
                </div>
            `;
        }
    } else {
        const timeStr = iCloudLastSyncTime
            ? new Date(iCloudLastSyncTime).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
            : '尚未同步';
        container.innerHTML = `
            <div class="icloud-status">
                <div class="settings-row">
                    <div class="settings-label">存为 iCloud 同步文件<div class="settings-sublabel">固定一份 ${icloudSyncFileName()}，每次存会整份覆盖；想留某一版的历史请用上面的「导出备份」</div></div>
                    <button class="secondary-btn" onclick="exportToICloud()">
                        <i class="fa-solid fa-cloud-arrow-up"></i> 存一份
                    </button>
                </div>
                <div class="icloud-hint">
                    <i class="fa-solid fa-circle-info"></i>
                    浏览器读不到 iCloud：想把 Mac 的数据拿过来，用上面的「导入 / 合并」，在文件选择里选 iCloud Drive → 记账本 → 那个文件
                </div>
                <div class="icloud-status-info">上次操作: ${timeStr}</div>
            </div>
        `;
    }
}

async function syncFromICloudNow() {
    if (!isElectron() || !iCloudSyncEnabled) return;
    try {
        const r = await mergeAllCloud('manual');
        if (r.merged === 0) {
            showToast(r.locked ? `有 ${r.locked} 份加密文件解不开（口令不对，或不是同一把钥匙）`
                              : 'iCloud 文件夹里没有可读的账本',
                r.locked ? 'error' : 'info');
            return;
        }
        if (r.changed) {
            renderView(state.currentView);
            updateSidebarSummary();
            showToast(`已合并 ${r.merged} 份文件，账本有更新`, 'success');
        } else if (__remoteLastError) {
            showToast(__remoteLastError, 'error');
        } else {
            showToast(`已检查 ${r.merged} 份文件，没有新内容`, 'info');
        }
    } catch (e) {
        showToast('同步失败', 'error');
    }
}

// ==================== 云同步（私密 GitHub Gist）====================
// iPhone 上的 PWA 读不到 iCloud Drive，所以跨平台走一个「设备都拿得到」的中转：
// 一个私密 Gist 存同一份账本 JSON。iPhone / Mac / 浏览器都直接和 api.github.com
// 通信（它开了 CORS），不需要自建服务器；token 只存在各设备本地，不进同步内容。

const GIST_API = 'https://api.github.com';
const GIST_FILENAME = 'bookkeeping-sync.json';
const REMOTE_SYNC_KEY = 'bookkeeping_remote_sync';
const REMOTE_POLL_MS = 60000;
const GIST_SIZE_LIMIT = 950 * 1024;          // GitHub 单文件上限约 1MB，按"编码后"字节数判断
const GIST_PREFIX = 'BKZ1:';                 // 压缩标记：BKZ1 + base64(zlib)
const GIST_COMPRESS_THRESHOLD = 48 * 1024;   // 超过这个大小才值得压缩

// ---- Gist 载荷压缩（账本大了明文会顶到 GitHub 单文件 1MB 上限）----
function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
}

function base64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

// 环境不支持 CompressionStream 时返回 null，调用方退回明文
async function encodeSyncPayload(obj) {
    const text = JSON.stringify(obj);
    if (text.length <= GIST_COMPRESS_THRESHOLD || typeof CompressionStream === 'undefined') return text;
    try {
        const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate'));
        const buf = new Uint8Array(await new Response(stream).arrayBuffer());
        const packed = GIST_PREFIX + bytesToBase64(buf);
        return packed.length < text.length ? packed : text;   // 压不动就别白折腾
    } catch (e) { return text; }
}

// 同时兼容明文（旧数据 / 别的设备写的）
async function decodeSyncPayload(str) {
    if (typeof str !== 'string') throw new Error('内容不是字符串');
    if (str.indexOf(GIST_PREFIX) === 0) {
        if (typeof DecompressionStream === 'undefined') throw new Error('本浏览器不支持解压，请更新系统浏览器');
        const raw = base64ToBytes(str.slice(GIST_PREFIX.length));
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'));
        return JSON.parse(await new Response(stream).text());
    }
    return JSON.parse(str);
}

let remoteSyncCfg = { enabled: false, token: '', gistId: '', lastSyncAt: 0, tokenExpiresAt: 0, tokenExpiresAtAt: 0 };
let __remotePushTimer = null;
let __remotePollTimer = null;
let __remoteVisibilityHooked = false;
let __remoteBusy = false;
let __lastPushedFingerprint = null;
let __remoteLastError = '';
// v1.41.26：同步没成功时不能只写在设置页里，用户在别的页面根本发现不了。
// 记下上次弹过的错误和时刻，后台每 60 秒轮询时别反复骚扰。
let __remoteAlertedError = '';
let __remoteAlertedAt = 0;
// v1.41.25：拉到旧版封套（可能 data 与 keyring 不配套）时，即使账本内容没变，
// 也要重推一份自洽的封套，把云端那份替换掉 —— 否则另一台设备永远解不开。
let __remoteNeedRewrite = false;
// 上一次从远端读到的内容指纹（也是成功推送后的内容），用来避免重复回推
let __remoteSeenFingerprint = null;

function loadRemoteSyncConfig() {
    try {
        const raw = localStorage.getItem(REMOTE_SYNC_KEY);
        if (raw) remoteSyncCfg = Object.assign(remoteSyncCfg, JSON.parse(raw));
    } catch (e) { /* 首次或损坏，用默认值 */ }
    if (typeof remoteSyncCfg.enabled !== 'boolean') remoteSyncCfg.enabled = false;
}

function saveRemoteSyncConfig() {
    try { localStorage.setItem(REMOTE_SYNC_KEY, JSON.stringify(remoteSyncCfg)); } catch (e) {}
}

function remoteSyncReady() {
    return !!(remoteSyncCfg.enabled && remoteSyncCfg.token && remoteSyncCfg.gistId);
}

function remoteErrorText(status) {
    if (status === 401) return 'Token 无效或已过期，请重新填写';
    if (status === 403) return '被 GitHub 拒绝（多为访问频率超限，或 token 缺少 gist 权限）';
    if (status === 404) return '找不到该同步库：Gist ID 不对，或 token 没有 gist 读取权限';
    return '请求失败（HTTP ' + status + '）';
}

async function gistApi(path, method, body) {
    const init = {
        method: method || 'GET',
        cache: 'no-store',
        headers: {
            'Authorization': 'Bearer ' + remoteSyncCfg.token,
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'bookkeeping-app',
        },
    };
    if (body !== undefined) {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
    }
    try {
        const res = await fetch(GIST_API + path, init);
        const scopes = res.headers.get('x-oauth-scopes');
        if (res.status === 204) return { status: 204, body: null, scopes };
        const json = await res.json().catch(() => null);
        return { status: res.status, body: json, scopes };
    } catch (e) {
        return { status: 0, body: null, networkError: true };
    }
}

// 校验 token 是否可用。注意：只缺 gist 权限的 classic token 访问 /gists 依然返回
// 200 + 空列表，光看状态码会误判成功，所以必须看 X-OAuth-Scopes。
async function remoteValidateToken() {
    const r = await gistApi('/gists?per_page=1');
    if (r.networkError) { __remoteLastError = '网络不通，检查是否能访问 api.github.com'; return false; }
    if (r.status === 401 || r.status === 403) { __remoteLastError = remoteErrorText(r.status); return false; }
    if (r.status !== 200) { __remoteLastError = remoteErrorText(r.status); return false; }
    if (typeof r.scopes === 'string' && r.scopes && !/(^|,)\s*gist\s*(,|$)/i.test(r.scopes)) {
        __remoteLastError = '这个 Token 没有 gist 权限（现有权限：' + r.scopes + '）。请在 GitHub 上新建一个只勾选 gist 的 Token';
        return false;
    }
    __remoteLastError = '';
    return true;
}

// 一键新建私密 Gist 作为同步库
async function remoteCreateGist() {
    if (!remoteSyncCfg.token) { showToast('请先填写 Token', 'error'); return false; }
    const r = await gistApi('/gists', 'POST', {
        description: '记账本云同步（自动生成，请勿手动编辑）',
        public: false,
        files: { [GIST_FILENAME]: { content: await encodeSyncPayload(buildSyncPayload()) } },
    });
    if ((r.status === 201 || r.status === 200) && r.body && r.body.id) {
        remoteSyncCfg.gistId = r.body.id;
        remoteSyncCfg.enabled = true;
        remoteSyncCfg.lastSyncAt = Date.now();
        __lastPushedFingerprint = syncFingerprint();
        saveRemoteSyncConfig();
        updateRemoteSyncUI();
        showToast('同步库已创建', 'success');
        return true;
    }
    __remoteLastError = remoteErrorText(r.status);
    updateRemoteSyncUI();
    showToast(__remoteLastError, 'error');
    return false;
}

function gistLedgerFile(gist) {
    const files = (gist && gist.files) || {};
    if (files[GIST_FILENAME]) return files[GIST_FILENAME];
    const first = Object.keys(files)[0];
    return first ? files[first] : null;
}

async function remotePullAndMerge() {
    beginAskCycle(1);          // v1.41.24：钥匙对不上时给「强制弹口令框」留一次配额
    const r = await gistApi('/gists/' + encodeURIComponent(remoteSyncCfg.gistId));
    if (r.networkError) { __remoteLastError = '网络不通'; return false; }
    if (r.status !== 200) { __remoteLastError = remoteErrorText(r.status); return false; }
    __remoteLastError = '';
    const file = gistLedgerFile(r.body);
    if (!file || !file.content) return false;            // 空库，稍后把本地推上去
    let remoteData = null;
    try {
        let raw = null;
        const trimmed = String(file.content).trim();
        if (trimmed.charAt(0) === '{' && trimmed.indexOf(ENC_MAGIC) >= 0) {
            try { raw = JSON.parse(trimmed); } catch (e) { raw = null; }
        }
        // 新版封套都带 knownKeyrings；没有的就是旧版写的，其中有一批是错位的。
        // 标记一下，这次拉完强制重写，用户不用再手动去 Mac 记一笔触发同步。
        if (raw !== null && LedgerCrypto.looksEncrypted(raw) && !Array.isArray(raw.knownKeyrings))
            __remoteNeedRewrite = true;
        remoteData = raw !== null && LedgerCrypto.looksEncrypted(raw)
            ? await resolveCloudPayload(raw)
            : await decodeSyncPayload(file.content);
    }
    catch (e) { __remoteLastError = '云端内容无法解析：' + ((e && e.message) || '格式错误'); return false; }
    if (!remoteData || !remoteData.data) {
        if (LedgerCrypto.isEnabled() && !__remoteLastError) __remoteLastError = '云端那份是加密的，本机解不开';
        return false;
    }
    const changed = mergeRemoteData(remoteData);
    if (changed) {
        renderView(state.currentView);
        updateSidebarSummary();
    }
    __remoteSeenFingerprint = fingerprintOfPayload(remoteData);   // 远端现在的内容长这样
    __lastPushedFingerprint = syncFingerprint();          // 拉下来的状态即视为已同步基线
    return true;
}

async function remotePush() {
    const payload = buildSyncPayload();
    // 远端已经是这份内容就别再写了：否则两台设备会每 60 秒互相回推一份
    // 一模一样的数据，还会不停刷 Gist 的 revision 历史
    const mine = fingerprintOfPayload(payload);
    if (!__remoteNeedRewrite && __remoteSeenFingerprint && mine === __remoteSeenFingerprint) {
        __remoteLastError = '';
        return true;
    }
    let text;
    if (LedgerCrypto.isEnabled()) {
        const env = await buildCloudEnvelope(payload);
        if (!env) return false;                       // 未解锁：宁可不同步，也不推明文
        text = JSON.stringify(env);
    } else {
        text = await encodeSyncPayload(payload);
    }
    // 上限判断用"编码后"长度：压缩让 1MB 账本降到约 130KB，不至于被误判放不下
    if (text.length > GIST_SIZE_LIMIT) {
        __remoteLastError = '账本太大（编码后仍 ' + Math.round(text.length / 1024) + 'KB），Gist 放不下，请先清理或导出备份';
        return false;
    }
    const r = await gistApi('/gists/' + encodeURIComponent(remoteSyncCfg.gistId), 'PATCH', {
        files: { [GIST_FILENAME]: { content: text } },
    });
    if (r.networkError) { __remoteLastError = '网络不通'; return false; }
    if (r.status !== 200) { __remoteLastError = remoteErrorText(r.status); return false; }
    __remoteLastError = '';
    __remoteNeedRewrite = false;      // 云端那份已换成自洽的新封套
    __remoteSeenFingerprint = mine;
    __lastPushedFingerprint = syncFingerprint();
    remoteSyncCfg.lastSyncAt = Date.now();
    saveRemoteSyncConfig();
    return true;
}

// v1.41.77：加密开关 / 改口令之后，必须把云端那一份强制重写一次。
// 以前这三个动作只调了 scheduleRemoteSync()，而它有两条都会把这次重写挡掉：
//   ① `if (syncFingerprint() === __lastPushedFingerprint) return;` —— 加密状态变了，
//      但账本内容一个字没变，指纹当然一样，于是连 remoteSyncCycle 都不会被调用；
//   ② remotePush 里 `mine === __remoteSeenFingerprint` 同样短路。
// 后果：开了加密，云端那份一直是明文；改了口令，旧口令仍然能解开云端那份。
// 这里直接推（不走"先拉后推"）：改口令后旧封套可能拉不开，先拉会把推送一起挡掉。
async function rewriteCloudAfterCrypto(reason) {
    __remoteNeedRewrite = true;
    __remoteSeenFingerprint = null;
    if (!remoteSyncReady()) return true;                 // 没配同步就没什么可重写的
    if (storageBlocked() || __remoteBusy) return false;
    __remoteBusy = true;
    try {
        const ok = await remotePush();
        if (ok) showToast(`云端那份已按新的${reason}重写`, 'success');
        else if (__remoteLastError) showToast('云端那份还没重写成功：' + __remoteLastError + '（下次同步会再试）', 'error', 8000);
        return ok;
    } catch (e) {
        showToast('云端那份还没重写成功：' + ((e && e.message) || e) + '（下次同步会再试）', 'error', 8000);
        return false;
    } finally {
        __remoteBusy = false;
        updateRemoteSyncUI();
    }
}

// 一次完整同步：先拉后推。串行加锁，避免定时器叠起来。
async function remoteSyncCycle(reason) {
    if (!remoteSyncReady() || __remoteBusy || storageBlocked()) return false;   // v1.39.67：读不出/丢了 → 整周期禁止
    __remoteBusy = true;
    try {
        const pulled = await remotePullAndMerge();
        if (pulled) checkTokenExpiryReminder(false);   // 拉取后到期日可能已同步过来，顺势检查提醒
        if (!pulled && __remoteLastError) return false;
        const ok = await remotePush();
        if (ok && reason === 'manual') showToast('已同步到云端', 'success');
        // 只要这次真的和云端对上了（拉到新数据，或推成功/确认已一致），就刷新"上次同步"时间。
        // 之前只在 remotePush 真正写库时才更新，于是只拉不推的设备（浏览器/手机）时间永远停在建库那天。
        if (pulled || ok) {
            remoteSyncCfg.lastSyncAt = Date.now();
            saveRemoteSyncConfig();
        }
        return ok;
    } finally {
        __remoteBusy = false;
        updateRemoteSyncUI();
        maybeAlertSyncIssue(reason === 'manual');
    }
}

// v1.41.26：同步没成功时在任何页面都弹一条（跟「已经是最新版本」同一个位置）。
// 后台轮询每 60 秒跑一次，同一条错误 10 分钟内只弹一次；手动点「立即同步」必弹。
// 切页面时也会顺带检查一次，避免启动时那条提示错过了就再也看不到。
function maybeAlertSyncIssue(force) {
    if (!__remoteLastError) { __remoteAlertedError = ''; return; }
    if (!remoteSyncReady()) return;
    const now = Date.now();
    const quiet = !force && __remoteAlertedError === __remoteLastError && (now - __remoteAlertedAt) < 10 * 60 * 1000;
    if (quiet) return;
    __remoteAlertedError = __remoteLastError;
    __remoteAlertedAt = now;
    showToast('云同步没成功：' + __remoteLastError, 'error', 6000);
}

// 本地数据有改动后延迟推送（复用 saveState 的调用点）
function scheduleRemoteSync() {
    if (!remoteSyncReady() || storageBlocked()) return;   // v1.39.67：本机数据读不出/丢失时禁止同步（防止把空状态推上去）
    if (__remotePushTimer) clearTimeout(__remotePushTimer);
    __remotePushTimer = setTimeout(() => {
        __remotePushTimer = null;
        if (syncFingerprint() === __lastPushedFingerprint) return;   // 内容没变就别白传一次
        remoteSyncCycle('auto');
    }, 6000);
}

function startRemotePolling() {
    if (__remotePollTimer) clearInterval(__remotePollTimer);
    __remotePollTimer = setInterval(() => {
        if (!remoteSyncReady()) return;
        if (document.visibilityState && document.visibilityState !== 'visible') return;  // 后台不打扰
        remoteSyncCycle('poll');
    }, REMOTE_POLL_MS);

    if (!__remoteVisibilityHooked) {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && remoteSyncReady()) remoteSyncCycle('foreground');
        });
        __remoteVisibilityHooked = true;
    }
}

async function remoteManualSync() {
    if (!remoteSyncReady()) { showToast('请先开启云同步并填好 Token / 同步库', 'error'); return; }
    showToast('正在同步…', 'info');
    await remoteSyncCycle('manual');
}

async function remoteToggleEnabled(on) {
    remoteSyncCfg.enabled = !!on;
    saveRemoteSyncConfig();
    if (on && remoteSyncCfg.token && !remoteSyncCfg.gistId) {
        const ok = await remoteValidateToken();
        if (!ok) showToast(__remoteLastError, 'error');
    }
    if (on) remoteSyncCycle('enable');
    updateRemoteSyncUI();
}

function remoteSaveToken(value) {
    remoteSyncCfg.token = (value || '').trim();
    saveRemoteSyncConfig();
    updateRemoteSyncUI();
}

function remoteSaveGistId(value) {
    // 允许直接粘 Gist 链接，自动抽出 id
    const m = (value || '').trim().match(/([0-9a-f]{20,})/i);
    remoteSyncCfg.gistId = m ? m[1] : (value || '').trim();
    saveRemoteSyncConfig();
    updateRemoteSyncUI();
}

// 把 epoch 转本地 YYYY-MM-DD（避免 toISOString 的 UTC 偏移把日期算错一天）
function _ymd(ts) {
    const d = new Date(ts);
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

// 保存「Token 到期日」：存为本地正午的 epoch，立即刷新倒计时、给一次反馈，并推到云端让其他设备同步
function remoteSaveExpiry(value) {
    remoteSyncCfg.tokenExpiresAt = value ? new Date(value + 'T12:00:00').getTime() : 0;
    remoteSyncCfg.tokenExpiresAtAt = remoteSyncCfg.tokenExpiresAt ? Date.now() : 0;
    saveRemoteSyncConfig();
    updateRemoteSyncUI();
    checkTokenExpiryReminder(true);
    scheduleRemoteSync();
}

// 面板里那段倒计时 / 高亮文字
function renderTokenExpiryHint() {
    const exp = remoteSyncCfg.tokenExpiresAt;
    if (!exp) {
        return '<div class="settings-sublabel" style="color:var(--text-muted)">未填到期日：Token 过期后同步会悄悄停止，建议填上以便提醒</div>';
    }
    const diffDays = Math.ceil((exp - Date.now()) / 86400000);
    if (diffDays <= 0) {
        return '<div class="settings-sublabel token-exp-bad">⚠ 已于 ' + _ymd(exp) + ' 过期，同步已停止：请重新生成 Token 并点「校验」</div>';
    }
    if (diffDays <= 14) {
        return '<div class="settings-sublabel token-exp-warn">⚠ 还有 ' + diffDays + ' 天到期，请提前在 GitHub 重新生成 Token</div>';
    }
    return '<div class="settings-sublabel">将于 ' + _ymd(exp) + ' 到期（还有 ' + diffDays + ' 天）</div>';
}

// 主动提醒：过期或临近（≤14 天）时弹 toast。同一天只弹一次（force=true 时忽略，用于刚保存日期的即时反馈）
function checkTokenExpiryReminder(force) {
    const exp = remoteSyncCfg.tokenExpiresAt;
    if (!exp || !remoteSyncCfg.token) return;   // 没填日期或没填 Token 就不打扰
    const diffDays = Math.ceil((exp - Date.now()) / 86400000);
    let msg = null, type = 'info';
    if (diffDays <= 0) {
        msg = '⚠ Token 已于 ' + _ymd(exp) + ' 过期，同步已停止：请到 GitHub 重新生成 Token 并点「校验」';
        type = 'error';
    } else if (diffDays <= 14) {
        msg = '⚠ 同步 Token 还有 ' + diffDays + ' 天到期，请提前在 GitHub 重新生成';
        type = 'info';
    }
    if (!msg) return;
    if (!force) {
        const today = _ymd(Date.now());
        if (localStorage.getItem('bk_expiry_warn_' + today)) return;
        try { localStorage.setItem('bk_expiry_warn_' + today, '1'); } catch (e) {}
    }
    showToast(msg, type);
}

async function remoteTestConnection() {
    showToast('正在校验…', 'info');
    const ok = await remoteValidateToken();
    if (ok) {
        if (!remoteSyncCfg.gistId) {
            showToast('Token 可用，点「新建同步库」即可开始', 'success');
        } else {
            const done = await remoteSyncCycle('manual');
            showToast(done ? '连接正常，已同步' : (__remoteLastError || '同步未完成'), done ? 'success' : 'error');
        }
    } else {
        showToast(__remoteLastError || 'Token 校验失败', 'error');
    }
    updateRemoteSyncUI();
}

function updateRemoteSyncUI() {
    const box = document.getElementById('remoteSyncSection');
    if (!box) return;
    const esc = (s) => String(s == null ? '' : s).replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const on = !!remoteSyncCfg.enabled;
    const ready = remoteSyncReady();
    let statusLine;
    if (!on) statusLine = '未开启';
    else if (!remoteSyncCfg.token) statusLine = '需要填写 Token';
    else if (!remoteSyncCfg.gistId) statusLine = 'Token 已填，点「新建同步库」开始';
    else if (__remoteLastError) statusLine = '⚠ ' + __remoteLastError;
    else statusLine = remoteSyncCfg.lastSyncAt
        ? '上次同步 ' + new Date(remoteSyncCfg.lastSyncAt).toLocaleString('zh-CN', { hour12: false })
        : '已就绪，尚未同步';

    box.innerHTML = `
        <div class="settings-row">
            <div class="settings-label">开启云同步<div class="settings-sublabel">iPhone / Mac / 电脑浏览器共用同一本账</div></div>
            <label class="ios-toggle">
                <input type="checkbox" id="remoteSyncToggle" ${on ? 'checked' : ''}>
                <span class="ios-toggle-slider"></span>
            </label>
        </div>
        <div class="settings-row settings-row-stack">
            <div class="settings-label">GitHub Token<div class="settings-sublabel">只需要 gist 权限。存在这台设备的浏览器存储里（加密的账本密钥保护不了它，所以共用电脑时留意）。不要用带 repo 权限的 Token</div></div>
            <div class="rs-inline">
                <input type="password" class="text-input" id="remoteSyncToken" placeholder="github_pat_… 或 ghp_…"
                       autocomplete="off" spellcheck="false" value="${esc(remoteSyncCfg.token)}">
                <button class="secondary-btn rs-edit-btn hidden" id="remoteSyncTokenEdit">编辑</button>
                <button class="secondary-btn" id="remoteSyncTestBtn"><i class="fa-solid fa-plug"></i> 校验</button>
            </div>
        </div>
        <div class="settings-row settings-row-stack">
            <div class="settings-label">同步库<div class="settings-sublabel">私密 Gist 的 ID，多台设备填同一个即可</div></div>
            <div class="rs-inline">
                <input type="text" class="text-input" id="remoteSyncGist" placeholder="留空则点右边新建"
                       autocomplete="off" spellcheck="false" value="${esc(remoteSyncCfg.gistId)}">
                <button class="secondary-btn rs-edit-btn hidden" id="remoteSyncGistEdit">编辑</button>
                <button class="secondary-btn" id="remoteSyncCreateBtn"><i class="fa-solid fa-wand-magic-sparkles"></i> 新建同步库</button>
            </div>
        </div>
        <div class="settings-row settings-row-stack">
            <div class="settings-label">Token 到期日<div class="settings-sublabel">填了会在临近时高亮提醒；多台设备共用同一个 Token 时此日期自动同步</div></div>
            <div class="rs-inline">
                <input type="date" class="text-input" id="remoteSyncExpiry" value="${remoteSyncCfg.tokenExpiresAt ? _ymd(remoteSyncCfg.tokenExpiresAt) : ''}">
                <button class="secondary-btn rs-edit-btn hidden" id="remoteSyncExpiryEdit">编辑</button>
            </div>
            ${renderTokenExpiryHint()}
        </div>
        <div class="settings-row">
            <div class="settings-label">状态<div class="settings-sublabel">${statusLine}</div></div>
            <button class="secondary-btn" id="remoteSyncNowBtn" ${ready ? '' : 'disabled'}>
                <i class="fa-solid fa-rotate"></i> 立即同步
            </button>
        </div>
        <div class="settings-row settings-row-stack">
            <div class="settings-label">Token 到期了怎么办？<div class="settings-sublabel">到期只是同步暂停，本机和云端数据都还在。重新生成 Token 替换即可，不用新建同步库。</div></div>
            <button class="secondary-btn" id="gistHelpBtn"><i class="fa-solid fa-circle-question"></i> 查看设置步骤</button>
        </div>
        <div class="settings-note">换 Token 后只需在上方粘贴新 Token 并点「校验」，<b>不要</b>点「新建同步库」（否则会多出一个账本）。手机端填同一个 Token + Mac 上显示的同步库 ID 即可。</div>`;

    const toggle = document.getElementById('remoteSyncToggle');
    if (toggle) toggle.addEventListener('change', e => remoteToggleEnabled(e.target.checked));
    const token = document.getElementById('remoteSyncToken');
    if (token) token.addEventListener('change', e => remoteSaveToken(e.target.value));
    const gist = document.getElementById('remoteSyncGist');
    if (gist) gist.addEventListener('change', e => remoteSaveGistId(e.target.value));
    const exp = document.getElementById('remoteSyncExpiry');
    if (exp) exp.addEventListener('change', e => remoteSaveExpiry(e.target.value));
    const testBtn = document.getElementById('remoteSyncTestBtn');
    if (testBtn) testBtn.addEventListener('click', () => { remoteSaveToken((token && token.value) || ''); remoteTestConnection(); });
    const createBtn = document.getElementById('remoteSyncCreateBtn');
    if (createBtn) createBtn.addEventListener('click', async () => {
        remoteSaveToken((token && token.value) || '');
        remoteSaveGistId((gist && gist.value) || '');
        if (!remoteSyncCfg.token) { showToast('请先填写 Token', 'error'); return; }
        if (remoteSyncCfg.gistId) {
            // 已有同步库：再新建会多出一个账本，必须确认
            if (!confirm('你已经有同步库（ID: ' + remoteSyncCfg.gistId.slice(0, 8) + '…）。\n再点「新建同步库」会建一个全新的库，原来那个变成没人管的旧库（出现两份账本）。\n如果只是换 Token，点「校验」即可，不必新建。\n\n确定要新建一个全新的同步库吗？')) return;
            await remoteCreateGist();
            return;
        }
        // 没填同步库 ID：可能之前有库，可复用
        if (!confirm('如果你之前已经有同步库，可以直接把之前的 ID 填到上方「同步库」框里复用，不必新建。\n\n确定要新建一个全新的同步库吗？')) return;
        await remoteCreateGist();
    });
    const nowBtn = document.getElementById('remoteSyncNowBtn');
    if (nowBtn) nowBtn.addEventListener('click', remoteManualSync);
    const helpBtn = document.getElementById('gistHelpBtn');
    if (helpBtn) helpBtn.addEventListener('click', openGistHelp);
    // GitHub Token / 同步库 / 到期日：有值时禁用 + 显示「编辑」按钮，点编辑才可改；空值直接可输入
    wireEditGate(document.getElementById('remoteSyncToken'), document.getElementById('remoteSyncTokenEdit'));
    wireEditGate(document.getElementById('remoteSyncGist'), document.getElementById('remoteSyncGistEdit'));
    wireEditGate(document.getElementById('remoteSyncExpiry'), document.getElementById('remoteSyncExpiryEdit'));

    // 折叠标题状态徽标：已开启/未开启 + Token 过期提醒（折叠状态下也看得见）
    const stEl = document.getElementById('remoteSyncState');
    if (stEl) {
        const expired = remoteSyncCfg.tokenExpiresAt && Date.now() > remoteSyncCfg.tokenExpiresAt;
        let html = '<span class="cs-badge ' + (remoteSyncCfg.enabled ? 'cs-on' : 'cs-off') + '">' + (remoteSyncCfg.enabled ? '已开启同步' : '未开启') + '</span>';
        if (expired) html += ' <span class="cs-badge cs-warn">⚠ Token 已过期</span>';
        stEl.innerHTML = html;
    }
}

// 云同步字段只读-编辑门：防误触。有值→禁用且显示「编辑」；点编辑→可改；改完失焦/change 恢复禁用
// 用 disabled 而非 readOnly：readOnly 在手机端 type=date 上不生效（iOS 仍能直接改），disabled 在所有浏览器/输入类型都生效
function wireEditGate(input, editBtn) {
    if (!input) return;
    const apply = () => {
        const has = !!input.value;
        input.disabled = has;
        if (editBtn) editBtn.classList.toggle('hidden', !has);
    };
    apply();
    if (editBtn) editBtn.addEventListener('click', () => {
        input.disabled = false;
        editBtn.classList.add('hidden');
        input.focus();
    });
    input.addEventListener('blur', apply);
    input.addEventListener('change', apply);
}

// 云同步「查看设置步骤」弹窗：讲清 Token 怎么建、Mac / 手机分别怎么填
function openGistHelp() {
    const m = document.getElementById('gistHelpModal');
    if (!m) return;
    m.classList.remove('hidden');
    raiseOverlay('gistHelpModal');
}
function closeGistHelp() {
    const m = document.getElementById('gistHelpModal');
    if (m) m.classList.add('hidden');
}


// ---- v1.41.74：本地副本（上一版存档）的读写与恢复 ----
// 为什么需要它：全仓只有 bookkeeping_app_data 一个键。Mac 端有 Swift 的每 10 分钟快照，
// iPhone 端什么都没有——写坏一次、被单独删一次，就没有任何可回退的东西。
//
// v1.41.76 修：以前这里的优先级是「日常副本 → 救命副本」，结果那句
// 「旧的那份还留着，随时可在设置 → 恢复本地副本 取回」只在当天成立 ——
// 用户在新空账本上继续记账，第二天第一次保存就把日常副本换成那份只有几笔的新账本，
// 而救命副本没有任何入口能读到，等于承诺的那条退路自己消失了。
// 更糟的是「恢复」是整本替换：按提示去恢复，恢复的是新的小账本，
// 还顺手把旧账本盖掉，用户以为已经救回来了。
// 所以现在：救命副本优先（它才是他被承诺的那一份），日常副本做次选。
function localPrevSource() {
    try {
        const rescue = localStorage.getItem(STORAGE_RESCUE_KEY);
        if (rescue) return { raw: rescue, kind: 'rescue', day: '' };
        const prev = localStorage.getItem(STORAGE_PREV_KEY);
        if (!prev) return null;
        return { raw: prev, kind: 'prev', day: localStorage.getItem(STORAGE_PREV_DAY) || '' };
    } catch (e) { return null; }
}

function localPrevRaw() {
    const s = localPrevSource();
    return s ? s.raw : null;
}

// 返回一个能直接塞进句子的定语：「11 月 23 日留的」/「你选择按空账本打开之前留的」
function localPrevDayText() {
    const s = localPrevSource();
    if (!s) return '';
    if (s.kind === 'rescue') return '你选择「先按空账本打开」之前留的';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.day)) return '之前留的';
    return `${Number(s.day.slice(5, 7))} 月 ${Number(s.day.slice(8, 10))} 日留的`;
}

// 把副本写回主存档，然后整页重载——比在内存里就地拼状态可靠得多
function restoreFromLocalPrev() {
    const src = localPrevSource();
    const raw = src ? src.raw : null;
    if (!raw) { showToast('没有可用的本地副本', 'error'); return false; }
    // 先验证副本本身解得开，否则恢复出来的还是一场空
    try {
        JSON.parse(unpackFromStorage(raw));
    } catch (e) {
        showToast('本地副本也读不出来。请用「导入 / 合并」选一份导出过的备份文件。', 'error', 8000);
        return false;
    }
    try {
        localStorage.setItem(STORAGE_KEY, raw);
    } catch (e) {
        showToast('恢复失败：浏览器存储空间不足', 'error');
        return false;
    }
    // v1.41.76：副本已经变成主存档了，把两处副本都清掉。
    // 不清的话：救命副本会一直被优先返回，下一次「恢复」又把旧账本盖回新账上；
    // 日常副本留着那份小账本也没用了（下一次保存会从刚恢复的账本重新留一份）。
    try {
        localStorage.removeItem(STORAGE_RESCUE_KEY);
        localStorage.removeItem(STORAGE_PREV_KEY);
        localStorage.removeItem(STORAGE_PREV_DAY);
    } catch (e) { /* 删不掉不影响这次恢复 */ }
    __loadLost = false;
    __loadFailed = false;
    location.reload();
    return true;
}

function dismissLoadLost() {
    // 先把这份副本单独存成"救命副本"：日常副本第二天就会被新账本轮掉，
    // 而用户此刻明确说的是"我先按空账本打开"，不等于"我不要那份旧数据了"。
    try {
        // v1.41.76：以「刚才被拒的那一份」为准，且绝不覆盖已经存在的救命副本。
        // 以前固定拿日常副本去盖：第二次丢存档时，日常副本早已被新小账本顶掉，
        // 这一盖就把上次留下的真账本换成了一份几乎空的。
        const keep = __prevCandidate || localPrevRaw();
        if (keep && !localStorage.getItem(STORAGE_RESCUE_KEY)) localStorage.setItem(STORAGE_RESCUE_KEY, keep);
    } catch (e) { /* 空间不够就算了，日常副本还在 */ }
    __loadLost = false;
    __storageError = '';
    renderStorageWarning();
    showToast('已按空账本打开。旧的那份还留着，随时可在「设置 → 恢复本地副本」取回。', 'info', 8000);
}

// 设置页里的手动入口
function restoreLocalPrevManual() {
    const raw = localPrevRaw();
    if (!raw) { showToast('还没有本地副本（每天第一次保存时自动留一份）', 'info'); return; }
    if (!confirm(`把${localPrevDayText()}本地副本写回本机账本？\n\n`
        + '⚠️ 整本替换，不是合并：\n'
        + '· 副本之后新记的流水 / 余额 / 收益会消失\n'
        + '· 副本之后改过的会变回当时的数值\n'
        + '· 副本之后删掉的会重新出现\n\n'
        + '只是想补回被误删的几条，请用「从备份补回缺失的记录」，那个不会覆盖任何东西。')) return;
    restoreFromLocalPrev();
}

// 启动后问一次：存档不见了，要不要从副本恢复
function maybeAskRestoreFromPrev() {
    if (!__loadLost || !__prevCandidate) return;
    const goRestore = confirm(
        '这台设备上的账本不见了（本机存储里找不到账本，可能是被系统清理了）。\n\n' +
        `发现一份本地副本（${localPrevDayText()}）。\n\n` +
        '点「确定」＝ 恢复那天的副本\n' +
        '点「取消」＝ 先按空账本打开（副本会保留，之后可在 设置 → 恢复本地副本 取回）'
    );
    if (goRestore) restoreFromLocalPrev();
    else dismissLoadLost();
}

// 让系统别自动回收这份数据（iOS 17+ / Chrome / Edge 有效；不支持就静默跳过）
function requestPersistentStorage() {
    try {
        if (!navigator.storage || typeof navigator.storage.persist !== 'function') return;
        navigator.storage.persisted()
            .then(p => (p ? true : navigator.storage.persist()))
            .catch(() => null);
    } catch (e) { /* 老浏览器没有 Storage API，忽略 */ }
}

function loadState() {
    const raw = localStorage.getItem(STORAGE_KEY);
    // v1.41.74：主存档整个不见了，但本地副本还在 → 这台机器以前有账，先别当成新账本。
    // 这是"某天早上打开变成一个空账本"的唯一可判定入口：只有副本活着才判得出来，
    // 因为整个源被清时副本也一起没了 —— 那种情况只能靠导出拦截兜（见 exportToICloud）。
    if (!raw) {
        const prev = localPrevRaw();
        if (prev) { __loadLost = true; __prevCandidate = prev; }
    }
    if (raw) {
        // v1.39.68：拆成两段 try。v1.39.67 把"解析"和"迁移"合在一个 try 里的坑：
        // 解析明明成功了（用户看得见全部数据），但后面的历史数据迁移
        // （normalizeBalanceIds 等）一抛错，就被 catch 按"格式读不出"误判 →
        // __loadFailed 停保存 → 记一笔存一笔、Cmd+Q 都不落盘。
        // 第一段只负责"字节→对象"：只有它失败才 __loadFailed 停保存。
        let data = null;
        try {
            // 压缩串（LZ1: 前缀）先解压再解析；明文老数据原样解析
            data = JSON.parse(unpackFromStorage(raw));
        } catch (e) {
            console.error('Failed to parse storage:', e);
            if (raw.trim().charAt(0) !== '{') {
                __loadFailed = true;
                showToast('本机账本读不出来（可能是更新版本写入的格式）。请更新到最新版 App 再打开，切勿反复开关。', 'error');
            }
        }
        if (data) {
            try {
                state.transactions = data.transactions || [];
            // 短码字典要先读出来，才能把交易里的 type/member/paymentMethod 短码还原成明文
            state.memberCodes = (data.memberCodes && typeof data.memberCodes === 'object') ? data.memberCodes : {};
            state.pmCodes = (data.pmCodes && typeof data.pmCodes === 'object') ? data.pmCodes : {};
            decodeStorageState(data);
            state.excludedAnomalies = (data.excludedAnomalies && typeof data.excludedAnomalies === 'object') ? data.excludedAnomalies : {};
            state.closedExclude = (data.closedExclude && typeof data.closedExclude === 'object') ? data.closedExclude : {};
            state.categories = data.categories || [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES];
            state.budgets = data.budgets || [];
            state.paymentMethods = (data.paymentMethods && data.paymentMethods.length > 0)
                ? data.paymentMethods
                : [...DEFAULT_PAYMENT_METHODS];
            state.accounts = Array.isArray(data.accounts) && data.accounts.length > 0
                ? data.accounts
                : DEFAULT_ACCOUNTS.map(a => ({ ...a }));
            ensureAccountOrder();
            state.balances = Array.isArray(data.balances) ? data.balances : [];
            state.returns = Array.isArray(data.returns) ? data.returns : [];
            // v1.41.44：本机那份也要读回来（旧账本没这两个键 → 空，随后 ensureArrayFields 兜底）
            state.lendings = Array.isArray(data.lendings) ? data.lendings : [];
            state.reviews = (data.reviews && typeof data.reviews === 'object') ? data.reviews : {};
            state.purgeSampleDone = !!data.purgeSampleDone;
            // 资产归类：现金/货币基金/定期存款/股票基金/黄金/其他 各自归到
            // 固定资产 / 流动资产 / 长期投资 / 其他投资，由用户自己定；负债单独算
            state.balClassTags = Object.assign({}, BAL_CLASS_TAG_DEFAULT, data.balClassTags || {});
            // 自定义列（月度账单 + 资产负债页共用）：旧账本没有就种默认 6 类 + 负债 + 收益
            state.sheetCols = Array.isArray(data.sheetCols) && data.sheetCols.length
                ? data.sheetCols.map(c => ({ ...c }))
                : DEFAULT_SHEET_COLS.map(c => ({ ...c }));
            // 币种清单（v1.39.89）：旧账本没有就种默认的美元 + 港币，用户自己加的也存着
            state.currencies = Array.isArray(data.currencies) && data.currencies.length
                ? data.currencies.map(c => (typeof c === 'string'
                    ? (CURRENCY_DEFS[c] || { code: c, label: c, symbol: '' })
                    : Object.assign({}, c))).filter(c => c && c.code)
                : DEFAULT_CURRENCY_LIST.map(c => ({ ...CURRENCY_DEFS[c] }));
            // 汇率（按月×币种）：没存就是空对象，取值时沿用最近一个月填过的
            state.fxRates = (data.fxRates && typeof data.fxRates === 'object') ? data.fxRates : {};
            // v1.39.99：所有数组字段先兜成数组，再往下走 —— 后面的迁移函数
            // （normalizeBalanceIds / normalizeReturnIds / applyTombstones …）都要遍历它们，
            // 字段缺了就是 undefined.map 抛错、整页打不开。
            ensureArrayFields();
            // v1.39.94：汇率口径从「1 外币 = ? 人民币」（乘法）改成「1 人民币 = ? 外币」（除法），
            // 老汇率取倒数迁过来（只在本机做一次）
            migrateFxRatesToDiv();
            // 月度账单「账户×渠道」开关：v1.39.58 起按成员分别记录，升级时把旧的「全成员共用」结构拆回本地自动规则
            migrateMonthlyOpen();
            // v1.39.94：锁再按币种分一层（老结构的一层值复制到每个币种）
            migrateMonthlyOpenCur();
            // 附加修复：手工锁/解锁状态写进了本地，但之前没从备份读回，刷新后退回自动规则
            state.monthlyOpen = (data.monthlyOpen && typeof data.monthlyOpen === 'object') ? data.monthlyOpen : {};
            state.recurring = Array.isArray(data.recurring) ? data.recurring : [];
            state.pendingRecurring = Array.isArray(data.pendingRecurring) ? data.pendingRecurring : [];
            state.recurringSkipped = (data.recurringSkipped && typeof data.recurringSkipped === 'object')
                ? data.recurringSkipped : {};
            state.memberAddedAt = Object.assign({}, data.memberAddedAt || {});
            state.insuranceMemberAddedAt = Object.assign({}, data.insuranceMemberAddedAt || {});
            state.fundTargets = { cash: 0, steady: 0, growth: 0, ...(data.fundTargets || {}) };
            state.insuranceMembers = Array.isArray(data.insuranceMembers) && data.insuranceMembers.length ? data.insuranceMembers : [...DEFAULT_INSURANCE_MEMBERS];
            state.insuranceMemberAddedAt = normalizeAddedAtMap(data.insuranceMemberAddedAt);
            // v1.41.6：险种清单改为可编辑；旧账本没有就种默认 8 种。
            state.insuranceTypes = Array.isArray(data.insuranceTypes) && data.insuranceTypes.length ? data.insuranceTypes : [...INSURANCE_TYPES];
            state.insuranceTypeAddedAt = normalizeAddedAtMap(data.insuranceTypeAddedAt);
            state.insurancePolicies = Array.isArray(data.insurancePolicies) ? data.insurancePolicies : [];
            state.balanceMembers = Array.isArray(data.balanceMembers) && data.balanceMembers.length ? data.balanceMembers : ['本人'];
            state.memberAddedAt = normalizeAddedAtMap(data.memberAddedAt);
            state.settings = { ...{ currency: '¥', theme: 'light', defaultPaymentMethod: '微信', defaultView: 'transactions', autoOpenAdd: false }, ...data.settings };
            // v1.41.5：金额眼睛一律默认闭着，不再沿用上次「开着」的状态。
            // 存档里仍留着这个字段（saveStateNow 会写），但打开 App 一律按闭眼处理。
            state.moneyVisibleByPage = { balance: false, funds: false, returns: false };
            state.deleted = normalizeTombstones(data.deleted);
            state.pmAddedAt = normalizeAddedAtMap(data.pmAddedAt);
            state.pmStyles = normalizePmStyles(data.pmStyles);
            state.lastExportAt = Number(data.lastExportAt) || 0;
            const ui = data.uiPrefs || {};
            if (ui.balanceOwner === 'all' || state.balanceMembers.includes(ui.balanceOwner)) state.balanceOwner = ui.balanceOwner;
            ['balancePeriod', 'reportPeriod', 'returnPeriod'].forEach(k => {
                if (['month', 'year', 'all'].indexOf(ui[k]) >= 0) state[k] = ui[k];
            });
            if (typeof ui.closeCollapsed === 'boolean') state.closeCollapsed = ui.closeCollapsed;
            // v1.41.81：老存档里的 uiPrefs.closeMonth 一律忽略（读了就会又停在旧月份）。
            // 字段留着不删，旧备份导进来也不会报错；新存档已经不写它了。
            // 仪表盘页面已移除：旧设置迁移到交易记录
            if (state.settings.defaultView === 'dashboard') state.settings.defaultView = 'transactions';

            // 家庭资产负债表 v2 迁移：账户类型全家共用，成员维度落到余额记录上。
            // 旧记录没有 member 字段、id 为 accountId__month，回填为首要成员并改用新 id 格式。
            //
            // ⚠️ 致命坑（v1.39.21 修）：这里过去只会拼出 `member__account__month`。
            //    但 v1.37.0 起一格 = 成员 + 账户 + **类别** + 月份（支付宝同时有余额和花呗），
            //    id 是四段式的。结果这个函数**每次启动**都把带类别的 id 降级成三段：
            //      ① 同一账户同月有两个类别时，降级后 id 撞车 → 后面的直接当重复丢掉；
            //      ② 降级后的 id 会撞上 saveMonthly 写下的删除墓碑（墓碑正是按降级后的 id 记的），
            //         applyTombstones 就把它当"用户删过"直接抹掉 —— 表现成"更新后某月某成员的数据没了"。
            //    id 的拼法必须和 saveMonthly / normalizeBalanceCats 完全一致。
            normalizeBalanceIds();
            normalizeReturnIds();
            state.accounts.forEach(a => { if (a.owner !== undefined) delete a.owner; });

            // 交易记录补 member 字段：旧数据/导入未带成员，统一归到首要成员，
            // 否则净资产桥在「按成员筛选」时无法把流水正确归属到具体成员。
            if (Array.isArray(state.transactions)) {
                const prim = state.balanceMembers[0] || '本人';
                state.transactions.forEach(t => {
                    if (!t.member) t.member = prim;
                    // v1.39.69：Excel 导入曾把数字单元格原样写进备注（真实数据里 note=2080 一笔），
                    // 类型不统一的备注会让搜索的 toLowerCase 抛异常、整条搜索链崩掉。
                    // 加载时统一规整成字符串，治存量数据。
                    if (t.note != null && typeof t.note !== 'string') t.note = String(t.note);
                });
            }

            // 分类体系 v2 迁移：替换旧默认分类为新的，交易/预算的旧分类ID同步映射
            if (!data.categoryVersion || data.categoryVersion < 2) {
                const customCats = state.categories.filter(c => c.id.startsWith('c_'));
                state.categories = [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES, ...customCats];
                state.transactions.forEach(t => {
                    if (CATEGORY_MIGRATION_V2[t.categoryId]) t.categoryId = CATEGORY_MIGRATION_V2[t.categoryId];
                });
                state.budgets.forEach(b => {
                    if (CATEGORY_MIGRATION_V2[b.categoryId]) b.categoryId = CATEGORY_MIGRATION_V2[b.categoryId];
                });
                state.categoryVersion = 2;
            }
        } catch (e) {
            console.error('Failed to load state:', e);
            // 第二段：state 填充 + 迁移。数据已经读进内存，此时绝不能 __loadFailed
            // （禁保存会让用户之后的所有操作全部丢失）。只警告，照常使用。
            showToast('账本的部分历史格式整理没完成，不影响查看和保存', 'error');
        }
        // v1.39.68：把现有 id 灌进防撞表，之后新发号绝不会和它们撞
        try {
            __usedIds.clear();
            ['transactions', 'accounts', 'categories', 'balances', 'returns', 'insurancePolicies'].forEach(coll => {
                (state[coll] || []).forEach(r => { if (r && r.id) __usedIds.add(r.id); });
            });
            state.budgets.forEach(b => { if (b && b.id) __usedIds.add(b.id); });
        } catch (e) { /* 灌表失败不致命，uid 仍有随机兜底 */ }
        }
    }
    // 最后统一收一遍「名字数组」：把历史上被误存成对象的支付方式 / 成员还原成名字，
    // 并清掉 `[object Object]` 这类垃圾墓碑。修过就立刻落盘，让它跟着同步走。
    try {
        if (repairNameLists()) {
            saveState();
            console.warn('已修复「名字数组」中的异常条目（支付方式 / 成员）');
        }
    } catch (e) {
        console.error('repairNameLists failed:', e);
    }
}

// ---- Utils ----
// 全站统一金额格式：不带货币符号、不带千位分隔符、去掉多余小数尾零
// （例：2850000.55 -> "2850000.55"，-31.10 -> "-31.1"，400 -> "400"）
function formatCurrency(amount) {
    const sign = amount < 0 ? '-' : '';
    const abs = Math.abs(amount);
    const str = abs.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
    return sign + str;
}

// 隐私遮罩：每页独立的眼睛状态（state.moneyVisibleByPage），默认全部闭眼（false）。
// 闭眼时金额显示成 ****，占比（<em>%</em> 走另一套代码）不受影响。
// moneyVisible 这里只表示「当前正在渲染的那一页」是否可见，在各页 render 开头被赋值。
let moneyVisible = false;
function maskMoney(v) {
    return moneyVisible ? formatCurrency(v) : '****';
}
// v1.41.60：金额遮罩用的是全局 moneyVisible，「谁最后重画谁说了算」。
// 但两张主图都是下一帧才画（requestAnimationFrame + Chart.js 懒加载），
// setBalanceOwner() 会先 renderBalance() 再 renderReturns()，于是画资产负债图时
// 那个全局开关已经是收益页的状态了 —— 眼睛明明开着，图上读数却全是 ****。
// 画图函数一律在开头按自己那页的眼睛拨回来，并把这个读数函数闭包带进 tooltip，
// 这样之后别页再重画、或用户过一会儿才 hover，读数都不会突然变脸。
function chartMaskFor(page) {
    const show = !!(state.moneyVisibleByPage && state.moneyVisibleByPage[page]);
    moneyVisible = show;
    return show ? formatCurrency : () => '****';
}
function maskMoneySigned(v) {
    return moneyVisible ? (v > 0 ? '+' : '') + formatCurrency(v) : '****';
}
// 切换某一页的金额可见性：只翻那一页的状态，不影响其他页（B：每页独立开闭）
function toggleMoneyEye(page) {
    const cur = state.moneyVisibleByPage[page] = !state.moneyVisibleByPage[page];
    moneyVisible = cur;
    updateMoneyEyeIcons();
    if (page === 'balance') renderBalance();
    else if (page === 'funds') renderFourFunds();
    else if (page === 'returns') renderReturns();
}
// 按各页自己的状态翻眼睛图标（不再一处开全开）
function updateMoneyEyeIcons() {
    document.querySelectorAll('.money-eye-btn').forEach(btn => {
        const icon = btn.querySelector('i');
        if (!icon) return;
        const p = btn.dataset.eyePage;
        const visible = p ? !!(state.moneyVisibleByPage && state.moneyVisibleByPage[p]) : moneyVisible;
        if (visible) {
            icon.className = 'fa-solid fa-eye';
            btn.title = '点击隐藏金额';
            btn.setAttribute('aria-label', '隐藏金额');
            btn.classList.remove('eye-off');
        } else {
            icon.className = 'fa-solid fa-eye-slash';
            btn.title = '点击显示金额';
            btn.setAttribute('aria-label', '显示金额');
            btn.classList.add('eye-off');
        }
    });
}


function formatDateFull(dateStr) {
    const d = parseLocalDate(dateStr);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// v1.41.45：取「今天」一律按设备本地年月日。旧写法用 toISOString()（世界时），
// 在 UTC+8 的 00:00–07:59 会返回前一天；复用项目里已有的本地日期函数 _ymd。
function todayStr() {
    return _ymd(Date.now());
}

function nowTimeStr() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function getMonthKey(dateStr) {
    const d = new Date(dateStr);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getMonthLabel(monthKey) {
    const [y, m] = monthKey.split('-');
    return `${y}年${parseInt(m)}月`;
}

function getCurrentMonthKey() {
    return _ymd(Date.now()).slice(0, 7);   // v1.41.45：每月 1 号凌晨别退回上个月
}

function getDaysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
}

function uid() {
    // v1.39.68：防撞。v1.39.67 把 uid 缩成"时间 8 位 + 随机 4 位"后，批量导入
    // （几千行空 ID 同时现场发号）在同一毫秒里撞出过重复 id——两笔不同交易
    // 共用一个 id，体检报"多设备合并可能撞车"。发号前查重，撞了重发。
    let id;
    do { id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
    while (__usedIds.has(id));
    __usedIds.add(id);
    return id;
}

function getCategoryById(id) {
    return state.categories.find(c => c.id === id);
}

function showToast(message, type = 'success', duration = 2500) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const iconMap = { success: 'fa-check-circle', error: 'fa-times-circle', info: 'fa-info-circle' };
    // 消息里可能夹带外部内容（GitHub 响应头、错误文本），必须转义再进 innerHTML；
    // 真需要富文本的调用方走自己的构造（见 showUndoToast）
    toast.innerHTML = `<i class="fa-solid ${iconMap[type] || iconMap.success}"></i> ${_esc(message)}`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.classList.add('fade-out');
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

// ---- Navigation ----
// 每次「点进」报表分析页，都回到「这个月 + 月报 + 饼图」（v1.41.4）。
// 刻意放在 switchView 而不是 renderView：页面内部的刷新（改月份、存完一笔流水、
// 云端同步回来、重新检查结账清单）都会走 renderView / renderReports，那些一律不重置，
// 否则用户刚选好的月份会被冲掉。启动时的 switchView(defaultView) 也会经过这里。
function resetReportEntryDefaults() {
    const now = new Date();
    state.reportPeriod = 'month';
    state.reportYear = now.getFullYear();
    state.reportMonth = now.getMonth() + 1;
    state.reportChartType = 'pie';
    state.reportGranularity = null;   // 回到该期间自带的粒度，别把上次的「按年」带到饼图切回折线时
    // 顶部「月报/年报/全部」的高亮是静态 HTML 写死的，state 改回来后要跟着刷一遍
    document.querySelectorAll('#view-reports .period-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.period === state.reportPeriod);
    });
}

// v1.41.68：启动时把本机保存的导航顺序贴回去。手机 / Mac 各存各的 key，互不覆盖，
// 也不进云同步（顺序是"这台设备怎么用"的偏好，不该被另一台设备改掉）。
function applyNavOrder() {
    const bar = document.querySelector('.nav-menu');
    if (!bar) return;
    let order;
    try { order = JSON.parse(localStorage.getItem('bookkeeping_nav_order_' + (isElectron() ? 'desktop' : 'mobile')) || 'null'); } catch (e) {}
    if (!Array.isArray(order) || !order.length) return;
    const byView = new Map();
    Array.from(bar.querySelectorAll('.nav-item')).forEach(el => byView.set(el.dataset.view, el));
    order.forEach(v => { const el = byView.get(v); if (el) { bar.appendChild(el); byView.delete(v); } });
    byView.forEach(el => bar.appendChild(el));   // 新增的项（没在旧存档里）补到末尾
}

function switchView(viewName) {
    maybeAlertSyncIssue(false);   // v1.41.26：同步还挂着错误时，切到任何页面都提醒一次
    if (viewName === 'reports') resetReportEntryDefaults();
    // v1.41.5：这三个页面的金额眼睛，每次「点进来」都回到闭着（隐私默认）。
    // 只在切视图时重置；页面内部刷新（存完一笔、同步回来、翻月份）不重置，
    // 所以用户当次点开眼睛后仍能一直看到金额，退出再进来才重新遮上。
    if (viewName === 'balance' || viewName === 'funds' || viewName === 'returns') {
        if (!state.moneyVisibleByPage || typeof state.moneyVisibleByPage !== 'object') {
            state.moneyVisibleByPage = { balance: false, funds: false, returns: false };
        }
        state.moneyVisibleByPage[viewName] = false;
    }
    state.currentView = viewName;
    document.body.classList.toggle('show-txn-fab', viewName === 'transactions');
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.toggle('active', item.dataset.view === viewName);
    });
    document.querySelectorAll('.view').forEach(view => {
        view.classList.remove('active', 'page-flip-layer', 'page-swap-in', 'view-settled');
        view.style.transform = '';
        view.style.transition = '';
    });
    const target = document.getElementById(`view-${viewName}`);
    target.classList.add('active');
    // v1.42.8：Mac 原生壳顶栏显示当前页面名，跟系统红绿灯同一排。
    // 名字直接取各页现成的 <h1>，不用另维护一份清单；手机上顶栏本身是隐藏的。
    const topBar = document.getElementById('macTopBar');
    const pageTitle = target ? target.querySelector('h1') : null;
    if (topBar && pageTitle) topBar.textContent = pageTitle.textContent.trim();
    // Render the view
    renderView(viewName);
    // 切页后回到顶部（横滑前页面可能已滚到中段，不回顶就沿用旧高度）。
    const scroller = document.querySelector('.main-content');
    if (scroller) scroller.scrollTop = 0;
}

function renderView(viewName) {
    switch (viewName) {
        case 'transactions': renderTransactions(); break;
        case 'reports': renderReports(); break;
        case 'budget': renderBudget(); break;
        case 'balance': renderBalance(); break;
        case 'funds': renderFourFunds(); break;
        case 'returns': renderReturns(); break;
        case 'categories': renderCategories(); break;
        case 'settings': renderSettings(); break;
    }
    // Sidebar month summary always reflects current month regardless of active view
    updateSidebarSummary();
    renderPendingRecurring();
    updateInsBadges();
    updateMoneyEyeIcons();   // 每页独立的眼睛：切换视图后按各页状态刷新图标
}

// ---- Sidebar summary (desktop sidebar month card) ----
function updateSidebarSummary() {
    const si = document.getElementById('sidebarIncome');
    if (!si) return;
    const monthKey = getCurrentMonthKey();
    const monthTxns = state.transactions.filter(t => getMonthKey(t.date) === monthKey);
    const income = monthTxns.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const expense = monthTxns.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    const balance = income - expense;

    si.textContent = formatCurrency(income);
    document.getElementById('sidebarExpense').textContent = formatCurrency(expense);
    document.getElementById('sidebarBalance').textContent = formatCurrency(balance);
    document.getElementById('sidebarMonth').textContent = getMonthLabel(monthKey);
}


// ---- Transactions ----
function transactionItemHTML(t, anomalyMap) {
    const cat = getCategoryById(t.categoryId);
    const icon = cat?.icon || 'fa-ellipsis';
    const color = cat?.color || '#636e72';
    const name = cat?.name || '未知';
    const sign = t.type === 'income' ? '+' : '-';
    const payment = t.paymentMethod || '现金';
    const paymentIcon = paymentIconFor(payment);
    // 没填备注就留空，不再重复显示分类名
    const noteHtml = t.note ? `<span class="txn-note-text">${escapeHtml(t.note)}</span> ` : '';
    // 多成员家庭：在列表里标注这笔归谁，方便核对（单人家庭不显示，保持极简）
    const memberBadge = (state.balanceMembers.length > 1 && t.member && t.member !== '全家')
        ? `<span class="txn-member"><i class="fa-solid fa-user"></i> ${escapeHtml(t.member)}</span>` : '';

    // 异常订单徽标：标注这笔"为什么异常"（金额异常 / 重复记账），只读不写
    const anomalyBadges = (anomalyMap && anomalyMap.get(t.id))
        ? anomalyMap.get(t.id).map(r => {
            const isAmount = r.startsWith('金额异常');
            const isDup = r.indexOf('重复记账') >= 0;
            const label = isAmount ? '金额异常' : (isDup ? '重复记账' : '异常');
            const cls = isAmount ? 'amount' : (isDup ? 'dup' : '');
            return `<span class="txn-anomaly-badge ${cls}" title="${escapeHtml(r)}">${label}</span>`;
        }).join('') : '';

    // 异常"排除"交互：已被排除的显示"已排除"可恢复；未被排除但确有异常的显示"排除"按钮。
    // 两个按钮都 stopPropagation，避免点到编辑弹窗。
    let anomalyExcludeControl = '';
    if (state.excludedAnomalies[t.id]) {
        anomalyExcludeControl = `<button class="txn-exclude-btn restored" title="已不再标记为异常，点击恢复" onclick="restoreAnomaly('${t.id}');event.stopPropagation();"><i class="fa-solid fa-eye"></i> 已排除</button>`;
    } else if (anomalyMap && anomalyMap.get(t.id)) {
        anomalyExcludeControl = `<button class="txn-exclude-btn" title="这笔不是真的异常？点此不再标记" onclick="excludeAnomaly('${t.id}');event.stopPropagation();"><i class="fa-solid fa-eye-slash"></i> 排除</button>`;
    }

    return `
        <div class="transaction-item" onclick="editTransaction('${t.id}')">
            <div class="transaction-icon" style="background:${color}22;color:${color}">
                <i class="fa-solid ${icon}"></i>
            </div>
            <div class="transaction-info">
                <div class="transaction-category">${name}</div>
                <div class="transaction-note">${noteHtml}<span class="txn-payment"><i class="${paymentIcon}"></i> ${payment}</span>${memberBadge}${anomalyBadges}${anomalyExcludeControl}</div>
            </div>
            <div class="transaction-amount ${t.type}">${sign}${formatCurrency(t.amount)}</div>
        </div>
    `;
}

function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 表头用的日期：今天 / 昨天 / 8月24日 / 2025年8月24日
function formatDayHeader(dateStr) {
    const d = parseLocalDate(dateStr);
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const only = new Date(d); only.setHours(0, 0, 0, 0);
    const yest = new Date(today); yest.setDate(yest.getDate() - 1);
    if (only.getTime() === today.getTime()) return '今天';
    if (only.getTime() === yest.getTime()) return '昨天';
    if (d.getFullYear() === today.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日`;
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

const txnDayKey = t => String(t.date).slice(0, 10);

// 同一天内的排序键：把「时:分」换成当天分钟数；空值 / 异常值记 -1（排到当天最下面）。
// 记一笔默认写 nowTimeStr()，Excel 导入也带「时间」列；兼容 H:m / HH:mm / HH:mm:ss 三种写法。
function txnTimeMinutes(t) {
    const s = String((t && t.time) || '').trim();
    const m = /^(\d{1,2}):(\d{1,2})(?::\d{2})?$/.exec(s);
    if (!m) return -1;
    const h = Number(m[1]), min = Number(m[2]);
    return (h > 23 || min > 59) ? -1 : h * 60 + min;
}

// 按天分组的时间线：同一天只显示一个日期表头 + 当日小计
function transactionGroupsHTML(txns, anomalyMap) {
    const groups = [];
    txns.forEach(t => {
        const key = txnDayKey(t);
        const last = groups[groups.length - 1];
        if (last && last.key === key) last.rows.push(t);
        else groups.push({ key, date: t.date, rows: [t] });
    });
    return groups.map(g => {
        const inc = g.rows.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
        const exp = g.rows.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
        const sum = [
            inc ? `<span class="tds income">+${formatCurrency(inc)}</span>` : '',
            exp ? `<span class="tds expense">-${formatCurrency(exp)}</span>` : '',
        ].join('');
        return `
        <div class="txn-group">
            <div class="txn-day">
                <span class="txn-day-date">${formatDayHeader(g.date)}</span>
                <span class="txn-day-sum">${sum}</span>
            </div>
            <div class="transaction-list">${g.rows.map(t => transactionItemHTML(t, anomalyMap)).join('')}</div>
        </div>`;
    }).join('');
}

function renderTransactions() {
    updateMonthFilter();
    // 异常筛选态：列表与汇总都只看异常订单，且每笔标注异常原因
    txnCurrentAnomalyReasons = txnAnomalyReasons();
    let filtered;
    if (txnAnomalyOnly) {
        const ids = new Set(txnCurrentAnomalyReasons.keys());
        filtered = getFilteredTransactions().filter(t => ids.has(t.id));
        updateTransactionMonthSummary(filtered);
    } else {
        filtered = getFilteredTransactions();
        updateTransactionMonthSummary();
    }

    // 日期分组仍然新→旧；同一天改成按「这笔的时刻」晚→早（v1.41.3）。
    // 同一时刻用录入先后（updatedAt / 老数据 createdAt）倒序兜底；没填时刻的排当天最下面。
    // filtered 是 getFilteredTransactions() 产出的副本，排序不动 state.transactions 的存储顺序。
    filtered.sort((a, b) =>
        parseLocalDate(b.date) - parseLocalDate(a.date)
        || txnTimeMinutes(b) - txnTimeMinutes(a)
        || (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
    );

    const container = document.getElementById('allTransactions');
    const empty = document.getElementById('emptyTransactions');

    if (filtered.length === 0) {
        txnRenderList = [];
        txnRenderedTo = 0;
        container.innerHTML = '';
        empty.classList.remove('hidden');
        if (txnAnomalyOnly) {
            empty.innerHTML = '<i class="fa-solid fa-circle-check"></i><p>异常订单均为 0 笔 · 数据很干净</p>'
                + '<button class="secondary-btn" onclick="toggleTxnAnomalyOnly()">查看全部订单</button>';
            return;
        }
        const filtering = !!state.monthFilter || !!state.searchQuery || state.transactionFilter !== 'all';
        if (state.transactions.length === 0) {
            empty.innerHTML = '<i class="fa-solid fa-receipt"></i><p>还没有交易记录</p>'
                + '<button class="primary-btn" onclick="openTransactionModal()"><i class="fa-solid fa-plus"></i> 记一笔</button>';
        } else if (filtering) {
            let btns = '';
            if (state.searchQuery) btns += '<button class="secondary-btn" onclick="clearSearch()">清除搜索</button>';
            if (state.monthFilter || state.transactionFilter !== 'all') btns += '<button class="secondary-btn" onclick="resetTxnFilter()">重置筛选</button>';
            empty.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i><p>没有符合条件的记录</p>' + btns;
        } else {
            empty.innerHTML = '<i class="fa-solid fa-receipt"></i><p>还没有交易记录</p>'
                + '<button class="primary-btn" onclick="openTransactionModal()"><i class="fa-solid fa-plus"></i> 记一笔</button>';
        }
        return;
    }
    empty.classList.add('hidden');
    // Render in day-sized chunks instead of the whole history at once. With many
    // records, one giant innerHTML was what made switching to this view stall.
    //
    // v1.41.77：同一份列表被"后台刷新"重画时（云同步 60 秒轮询拉到自己刚改的数、
    // 或者别处 saveState 触发 renderView），不要把人踹回顶部。
    // 以前无条件 scrollTop = 0：正翻到 3 月的时候同步跑一轮，眼睛就跳回最新一笔。
    // 判据是"筛选条件 + 条数 + 首尾 id 都没变"＝还是同一份列表，只是重画一遍。
    const scroller = document.querySelector('.main-content');
    const txnKey = [
        state.monthFilter || '', state.searchQuery || '', state.transactionFilter || '',
        txnAnomalyOnly ? '1' : '0', filtered.length,
        filtered.length ? filtered[0].id : '', filtered.length ? filtered[filtered.length - 1].id : '',
    ].join('|');
    const keepPos = (txnKey === txnRenderKey) && txnRenderedTo > 0;
    const prevRendered = txnRenderedTo;
    const prevScroll = scroller ? scroller.scrollTop : 0;
    txnRenderKey = txnKey;
    txnRenderList = filtered;
    txnRenderedTo = 0;
    container.innerHTML = '';
    if (keepPos) {
        // 补画到原来那么多条，再放回原来的位置（否则滚动高度不够，设了也会被夹到顶部）
        const want = Math.min(prevRendered, filtered.length);
        let guard = 0;
        while (txnRenderedTo < want && guard++ < 2000) appendTxnChunk();
        if (scroller) scroller.scrollTop = prevScroll;
    } else {
        if (scroller) scroller.scrollTop = 0;
        appendTxnChunk();
    }
}

// ---- Transactions infinite render ----
let txnRenderList = [];
let txnRenderedTo = 0;
let txnRenderKey = '';                 // v1.41.77：上一份列表的"身份"，用来判断这次是重画还是换了筛选
const TXN_CHUNK = 60;
let txnAnomalyOnly = false;            // 交易记录「只看异常订单」模式开关（只读增强，不写数据）
let txnCurrentAnomalyReasons = null;   // 当前列表每笔异常原因 Map，供徽标渲染复用

function appendTxnChunk() {
    if (txnRenderedTo >= txnRenderList.length) return;
    const target = Math.min(txnRenderList.length, txnRenderedTo + TXN_CHUNK);
    let end = txnRenderedTo;
    // grow whole day-groups at a time so a day is never split across chunks
    while (end < txnRenderList.length && end < target) {
        const k = txnDayKey(txnRenderList[end]);
        while (end < txnRenderList.length && txnDayKey(txnRenderList[end]) === k) end++;
    }
    const chunk = txnRenderList.slice(txnRenderedTo, end);
    txnRenderedTo = end;
    document.getElementById('allTransactions').insertAdjacentHTML('beforeend', transactionGroupsHTML(chunk, txnCurrentAnomalyReasons));
}

function initTxnInfiniteScroll() {
    const scroller = document.querySelector('.main-content');
    if (!scroller) return;
    scroller.addEventListener('scroll', () => {
        if (state.currentView !== 'transactions') return;
        if (txnRenderedTo >= txnRenderList.length) return;
        if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 400) appendTxnChunk();
    }, { passive: true });
}

// 月份筛选：v1.39.69 从原生 <select>（平铺全部月份，真实数据 118 个月）改成年份折叠面板。
// 年份行从新到旧、默认全部折叠；点年份行展开该年各月，点月份即筛选。
// 展开态记在 monthFilterExpanded 里，renderTransactions 每次重绘都不会把用户展开的年份收起来。
let monthFilterExpanded = new Set();

// 月份筛选的按钮文字。下拉面板已换成通用年月轮盘（v1.39.73，见 initMonthFilterPanel），
// 这里只负责把当前筛选写回按钮上的字——「所有月份」或「2026年9月」。
function updateMonthFilter() {
    const label = document.getElementById('monthFilterLabel');
    if (label) label.textContent = state.monthFilter ? getMonthLabel(state.monthFilter) : '所有月份';
}

// 交易列表的筛选条件（类型 / 月份 / 搜索）抽成公共函数，列表和顶部汇总都用同一套，
// 这样顶部"筛选结果合计"和下方列表永远对得上（Fix：汇总随筛选变化）。
function getFilteredTransactions() {
    let list = [...state.transactions];
    if (state.transactionFilter !== 'all') list = list.filter(t => t.type === state.transactionFilter);
    if (state.monthFilter) list = list.filter(t => getMonthKey(t.date) === state.monthFilter);
    if (state.searchQuery) {
        const q = state.searchQuery.trim().toLowerCase();
        if (q) {
            // v1.39.69：Excel 导入可能把数字单元格写进备注（真实数据里有 note=2080 一笔），
            // 原来直接 t.note.toLowerCase() 在这笔上抛 TypeError，整个筛选链崩掉 →
            // 任何搜索词都搜不出东西（用户体感"搜索框无效"）。现在一律先转字符串再匹配。
            // 搜索范围同时从"备注+分类"扩到"备注/分类/支付方式/金额"——都是列表界面上
            // 看得见的字段，搜它们搜不出才叫真的"无效"。支付方式在内存里已是明文
            // （短码在 loadState 的 decodeStorageState 里已还原），直接用。
            list = list.filter(t => {
                const note = t.note == null ? '' : String(t.note);
                const cat = getCategoryById(t.categoryId);
                const catName = cat && cat.name != null ? String(cat.name) : '';
                const pm = t.paymentMethod == null ? '' : String(t.paymentMethod);
                const amt = String(t.amount);
                return note.toLowerCase().includes(q)
                    || catName.toLowerCase().includes(q)
                    || pm.toLowerCase().includes(q)
                    || amt.includes(q);
            });
        }
    }
    return list;
}

// 顶部汇总：默认显示"本月概览"（当前月收支结余）；一旦应用了筛选（月份 / 搜索 / 收支类型），
// 就改显"筛选结果合计"（与下方列表同一套筛选）。标签随状态切换，避免被误当成列表合计。
// displayList：传入时（只看异常订单模式）直接用它算收支结余，否则按"筛选 / 本月"原逻辑
function updateTransactionMonthSummary(displayList) {
    const card = document.getElementById('txnMonthSummary');
    if (!card) return;
    const scopeEl = document.getElementById('tmsScope');
    const list = displayList || getFilteredTransactions();
    const filtering = !!state.monthFilter || !!state.searchQuery || state.transactionFilter !== 'all';
    let income, expense;
    if (displayList) {
        income = list.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
        expense = list.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    } else if (filtering) {
        income = list.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
        expense = list.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    } else {
        const monthKey = getCurrentMonthKey();
        const monthTxns = state.transactions.filter(t => getMonthKey(t.date) === monthKey);
        income = monthTxns.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
        expense = monthTxns.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    }
    const balance = income - expense;
    document.getElementById('tmsIncome').textContent = formatCurrency(income);
    document.getElementById('tmsExpense').textContent = formatCurrency(expense);
    document.getElementById('tmsBalance').textContent = formatCurrency(balance);
    if (scopeEl) scopeEl.textContent = txnAnomalyOnly ? `异常订单 ${list.length} 笔` : (filtering ? '筛选结果合计' : '本月概览');
    renderTxnAnomalyHint();
}

// 计算当前筛选结果里每笔「异常订单」的原因，返回 Map<txnId, string[]>。
// 只读、不写数据；只做两类"可疑但合法"的核对：
//  (a) 金额异常：某笔金额 = 同分类里某个"常用金额"的整 100 倍（多按两个零 / 忘小数点）。
//      基础金额需出现 ≥2 次才算"常用"，且本笔金额本身不能是常用值，以此降低误报。
//  (b) 重复记账：同分类、同金额、相隔 ≤3 天出现两笔以上。
// 主列表徽标与提示条共用此函数，保证两边口径一致。
function txnAnomalyReasons() {
    // 被用户手动"排除"的异常订单不参与任何检测（徽标/提示/只看异常都不出现）
    const list = getFilteredTransactions().filter(t => !state.excludedAnomalies[t.id]);
    const reasons = new Map();
    const round2 = v => Math.round(Math.abs(v) * 100) / 100;

    // 按分类统计各金额出现次数（用于"常用金额"判断）
    const catAmountFreq = {};
    list.forEach(t => {
        const c = t.categoryId;
        if (!catAmountFreq[c]) catAmountFreq[c] = new Map();
        const a = round2(t.amount);
        catAmountFreq[c].set(a, (catAmountFreq[c].get(a) || 0) + 1);
    });

    // (a) 金额异常：整 100 倍指纹
    const COMMON_MIN = 2; // 基础金额至少出现这么多次才算"常用"
    list.forEach(t => {
        const A = round2(t.amount);
        if (A <= 0) return;
        const freq = catAmountFreq[t.categoryId];
        if (!freq) return;
        const X = Math.round((A / 100) * 100) / 100; // = A/100，两位小数
        // 本笔金额本身也是常用值 → 视为正常大额，不报；只有"基础金额常用、本笔不常用"才报
        if (X > 0 && freq.get(X) >= COMMON_MIN && (freq.get(A) || 0) < COMMON_MIN) {
            if (!reasons.has(t.id)) reasons.set(t.id, []);
            reasons.get(t.id).push('金额异常：疑似多按零/忘小数点（是其常用金额的 100 倍）');
        }
    });

    // (b) 重复记账：同分类、同金额、同一天出现两笔以上。
    // 用"同日"而不是"几天内"——同一笔花销录两遍几乎总是同一天；跨天同金额多半是正常复购（如连着两天买同价咖啡），不报，避免误伤。
    const byKey = {};
    list.forEach(t => {
        const k = t.categoryId + '|' + round2(t.amount) + '|' + String(t.date).slice(0, 10);
        (byKey[k] = byKey[k] || []).push(t);
    });
    Object.keys(byKey).forEach(k => {
        const g = byKey[k];
        if (g.length < 2) return;
        g.forEach(tx => {
            if (!reasons.has(tx.id)) reasons.set(tx.id, []);
            const msg = '重复记账：同分类同金额同日出现 ' + g.length + ' 笔';
            if (!reasons.get(tx.id).includes(msg)) reasons.get(tx.id).push(msg);
        });
    });

    return reasons;
}

// 点击提示条：在主列表 / 只看异常订单之间切换（只读，不改任何数据）
function toggleTxnAnomalyOnly() {
    txnAnomalyOnly = !txnAnomalyOnly;
    renderTransactions();
}

// 异常订单"排除"：用户确认某笔不是真异常，把它从异常检测里摘掉（只读核对的一部分，不改任何金额数据）。
// 只记 txnId，随账本持久化；恢复时直接删记录即可。
// v1.39.76：排除后立刻给一条 8 秒的「撤销」提示条（和删记录/清空账户那几处一个套路）。
// 之前是在提示条里常驻一个「已排除 N 笔·恢复」链接 —— 那个链接一直挂在页面上，
// 手一抖点上去就把排除全撤销了，白排除一遍。现在链接去掉，撤销只给 8 秒；
// 单笔的长期反悔仍可用该行上的「已排除」按钮。
function excludeAnomaly(id) {
    if (!id) return;
    state.excludedAnomalies[id] = true;
    saveState();
    renderTransactions();
    showExcludeUndoToast(id);
}

// 排除后的临时撤销条：8 秒后自动消失（和 showUndoToast 同一个时间窗）
function showExcludeUndoToast(id) {
    const container = document.getElementById('toastContainer');
    if (!container) { showToast('已排除该笔的异常标记', 'success'); return; }
    const toast = document.createElement('div');
    toast.className = 'toast undo';
    toast.innerHTML = '<i class="fa-solid fa-eye-slash"></i> 已排除该笔的异常标记'
        + '<button class="toast-undo-btn" type="button">撤销</button>';
    const btn = toast.querySelector('.toast-undo-btn');
    if (btn) btn.addEventListener('click', () => { restoreAnomaly(id); toast.remove(); });
    container.appendChild(toast);
    setTimeout(() => { toast.classList.add('fade-out'); setTimeout(() => toast.remove(), 300); }, 8000);
}
function restoreAnomaly(id) {
    if (!id) return;
    delete state.excludedAnomalies[id];
    saveState();
    renderTransactions();
}

// 交易记录顶部"异常订单"低调提示（只读，不写任何数据）：
// 统计当前列表（与下方列表同一套筛选）里「金额异常（多按零/忘小数点）」和「疑似重复记账」的笔数。
// 有异常时可点击直达"只看异常订单"；再次点击恢复全部。
function renderTxnAnomalyHint() {
    const el = document.getElementById('txnAnomalyHint');
    if (!el) return;
    const reasons = txnAnomalyReasons();
    const list = getFilteredTransactions();
    // 当前筛选范围内被"排除"的异常订单数（只统计仍在列表里的，避免脏 id 干扰）
    const listIds = new Set(list.map(t => t.id));
    const excludedCount = Object.keys(state.excludedAnomalies).filter(id => listIds.has(id)).length;
    // v1.39.76：这里不再挂常驻的「已排除 N 笔·恢复」链接 —— 它一直显示在页面上，
    // 误触就会把排除全部撤销（白筛一遍）。撤销改成排除后 8 秒的临时提示条；
    // 单笔想反悔，仍可点该行上的「已排除」按钮。
    const excludedInfo = excludedCount ? ` · 已排除 ${excludedCount} 笔` : '';
    // 已处于"只看异常订单"模式：提示条变成可点的返回开关
    if (txnAnomalyOnly) {
        el.className = 'txn-anomaly-hint active';
        el.innerHTML = `<i class="fa-solid fa-filter"></i> 正在只看异常订单（<b>${reasons.size}</b> 笔） · 点击查看全部${excludedInfo}`;
        el.onclick = toggleTxnAnomalyOnly;
        return;
    }
    if (!list.length) { el.className = 'txn-anomaly-hint'; el.innerHTML = ''; el.onclick = null; return; }
    let amountAnomaly = 0, dup = 0;
    reasons.forEach(rs => rs.forEach(r => {
        if (r.startsWith('金额异常')) amountAnomaly++;
        else if (r.indexOf('重复记账') >= 0) dup++;
    }));
    if (!amountAnomaly && !dup) {
        // v1.41.6：没有待处理异常时，不再追加「· 已排除 N 笔」——
        // 用户要求：没异常或都已排除就直接显示「未发现异常」，别再显示多少笔。
        el.className = 'txn-anomaly-hint ok';
        el.innerHTML = '<i class="fa-solid fa-circle-check"></i> 未发现异常金额或重复记账';
        el.onclick = null;
        return;
    }
    const parts = [];
    if (amountAnomaly) parts.push(`<b>${amountAnomaly}</b> 笔金额异常`);
    if (dup) parts.push(`<b>${dup}</b> 笔疑似重复`);
    el.className = 'txn-anomaly-hint warn';
    el.innerHTML = '<i class="fa-solid fa-circle-info"></i> ' + parts.join(' · ') + '（点击只看这些）' + excludedInfo;
    el.onclick = toggleTxnAnomalyOnly;
}

// 空状态里的"清除搜索 / 重置筛选"按钮（Fix：区分无数据、无搜索结果）
function clearSearch() {
    state.searchQuery = '';
    txnAnomalyOnly = false;
    const inp = document.getElementById('searchInput');
    if (inp) inp.value = '';
    renderTransactions();
}

function resetTxnFilter() {
    state.monthFilter = '';
    state.transactionFilter = 'all';
    txnAnomalyOnly = false;
    // v1.39.69：月份筛选改成年份折叠面板，没有 select.value 可清；
    // label 和选中态由 renderTransactions → updateMonthFilter 重建，展开态一并清掉。
    monthFilterExpanded.clear();
    document.querySelectorAll('.filter-tab').forEach(t => t.classList.toggle('active', t.dataset.filter === 'all'));
    renderTransactions();
}

// ---- Transaction Modal ----
// 记一笔的日期：v1.39.74 改回系统原生 date 控件。
// v1.39.73 给桌面端换过的那套 ‹‹ ‹ [日期] › ›› 步进器试下来更不好用，按用户要求撤掉；
// 「记一笔」的日期框恢复成原生 <input type="date">，读 dateInput.value 的老逻辑本就零改动。
//
// v1.39.81：手机端日期只显示「月.日」（如 10.22），不显示年 —— 更简洁。
// 做法：dateDisplay 是一层只读显示框（显示 10.22），
// 底下压着透明的原生 dateInput —— 点它照样唤起 iOS 原生日期选择器，
// 真值仍在 dateInput.value 里，保存逻辑一行都不用改。
// 桌面端保持原样（原生日期框直接显示完整日期），只多一层结构但被 CSS 隐藏。

// 把 dateInput 的值同步到显示层：2026-10-22 → 10.22
function syncDateDisplay() {
    const inp = document.getElementById('dateInput');
    const disp = document.getElementById('dateDisplay');
    if (!inp || !disp) return;
    const v = inp.value || '';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    disp.value = m ? `${Number(m[2])}.${Number(m[3])}` : '';
}

function openTransactionModal(id) {
    const modal = document.getElementById('transactionModal');
    const title = document.getElementById('transactionModalTitle');

    if (id) {
        state.editingTransactionId = id;
        const t = state.transactions.find(x => x.id === id);
        if (!t) return;
        title.textContent = '编辑交易';
        state.selectedTransactionType = t.type;
        state.selectedCategoryId = t.categoryId;
        setCalcValue(String(t.amount));
        document.getElementById('dateInput').value = t.date;
        document.getElementById('timeInput').value = t.time || nowTimeStr();
        document.getElementById('noteInput').value = t.note || '';
        renderPaymentOptions(t.paymentMethod);
    } else {
        state.editingTransactionId = null;
        title.textContent = '记一笔';
        state.selectedTransactionType = 'expense';
        state.selectedCategoryId = null;
        resetCalc();
        document.getElementById('dateInput').value = todayStr();
        document.getElementById('timeInput').value = nowTimeStr();
        document.getElementById('noteInput').value = '';
        renderPaymentOptions();
    }
    syncDateDisplay();

    // Show delete button only when editing
    document.getElementById('deleteTxnBtn').style.display = id ? '' : 'none';

    // Update type toggle
    document.querySelectorAll('#transactionModal .type-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.type === state.selectedTransactionType);
    });

    // Update currency symbol
    document.getElementById('modalCurrency').textContent = state.settings.currency;

    // Render category picker
    renderCategoryPicker();

    // 归属成员选择器：编辑时回填该笔原成员；新增时固定默认「本人」。
    // v1.41.83：以前新增跟着资产负债页的筛选成员走（全家视图才回退首位成员），
    // 结果昨天在资产页切到「家人」，今天打开记账就默认记到家人名下 —— 每天记的绝大多数是本人，
    // 跟着筛选走只会制造「怎么不是本人」的困惑。要给家人记，打开后手动选一下是一秒的事。
    // 「本人」被改名/删掉时回退首位成员（renderMemberSelector 里还有一道兜底）。
    {
        const ed = id ? state.transactions.find(x => x.id === id) : null;
        const def = ed ? (ed.member || state.balanceMembers[0])
                       : (state.balanceMembers.includes('本人') ? '本人' : state.balanceMembers[0]);
        renderMemberSelector(def);
    }

    modal.classList.remove('hidden');
    raiseOverlay(modal);
    // Amount is now entered via the custom number pad below; no system keyboard needed
    txnOpenSnapshot = captureTxnSnapshot();   // v1.41.46：记下打开时的样子，用来判断「有没有真改过」
}

function closeTransactionModal() {
    document.getElementById('transactionModal').classList.add('hidden');
    state.editingTransactionId = null;
    state.selectedCategoryId = null;
    txnOpenSnapshot = null;
}

// ---- 滑动返回 / 点 X：共用「有无未保存内容」判断（记一笔 / 月度账单）----
// 两者同源：滑掉前、点 X 关前，只要真改过东西就 confirm「放弃未保存的填写？」，没改直接走。
// v1.41.46：以前只看「金额或备注有没有字」，从列表点开一笔已有交易时这两个本来就有值，
// 于是「只点开看看、什么都没改」也会被拦。改成跟打开那一刻的快照比：有变化才算未保存。
// 只选分类不算有内容（沿用既有口径）；日期 / 时间 / 支付方式 / 成员 / 收支类型的改动会被认出来。
let txnOpenSnapshot = null;
function captureTxnSnapshot() {
    const gv = k => String((document.getElementById(k) || {}).value || '');
    return JSON.stringify([gv('amountValue'), gv('dateInput'), gv('timeInput'), gv('noteInput'),
        gv('paymentInput'), gv('memberInput'), state.selectedTransactionType || '']);
}
function transactionHasUnsavedContent() {
    if (txnOpenSnapshot === null) return false;
    return captureTxnSnapshot() !== txnOpenSnapshot;
}
function monthlyHasUnsavedContent() {
    if (typeof monthlyDirty !== 'undefined' && !monthlyDirty) return false;
    const modal = document.getElementById('monthlyModal');
    if (!modal) return false;
    const sel = 'input[data-bal], input[data-ret], input[data-flow-in], input[data-wallet-total]';
    const inputs = modal.querySelectorAll(sel);
    for (const inp of inputs) {
        const v = (inp.value || '').trim();
        if (v && v !== '0') return true;
    }
    return false;
}
function confirmCloseTransactionModal() {
    if (transactionHasUnsavedContent() && !window.confirm('放弃未保存的填写？')) return;
    closeTransactionModal();
}
function confirmCloseMonthlyModal() {
    if (monthlyHasUnsavedContent() && !window.confirm('放弃未保存的填写？')) return;
    closeMonthlyModal();
}

// v1.39.78：数字键盘按压反馈（JS 兜底）
// iOS Safari 上 :active 不可靠（按下瞬间常看不到变化），所以用 touch 事件显式切类。
// 桌面端鼠标同样走这套（mousedown/mouseup），保证两端一致。
// 幂等：重复调用不会叠加监听（用 dataset.pressBound 守卫）。
function bindNumpadPressFeedback() {
    const pad = document.getElementById('numpad');
    if (!pad) return;
    // v1.41.14：长按（尤其 ⌫）在部分 WebView 会弹系统「拷贝 / 选择」菜单，
    // 结果一个数也没删掉。CSS 的 -webkit-touch-callout 管 iOS，这里再挡住
    // contextmenu / selectstart（安卓、桌面右键）；只绑在键盘容器上，
    // 金额输入框和账本其它地方的长按复制完全不受影响。
    if (!pad.dataset.menuBound) {
        pad.dataset.menuBound = '1';
        pad.addEventListener('contextmenu', e => e.preventDefault());
        pad.addEventListener('selectstart', e => e.preventDefault());
    }
    const btns = pad.querySelectorAll('.numpad-btn');
    btns.forEach(btn => {
        if (btn.dataset.pressBound) return;
        btn.dataset.pressBound = '1';
        const press = () => btn.classList.add('is-pressed');
        const release = () => btn.classList.remove('is-pressed');
        // touchstart 立刻加色；touchend / touchcancel 移除。
        // 用 touchend 而不是 click —— click 在手指抬起时才触发，那时已经没感觉了。
        btn.addEventListener('touchstart', press, { passive: true });
        btn.addEventListener('touchend', release, { passive: true });
        btn.addEventListener('touchcancel', release, { passive: true });
        // 手指滑出按钮外也要还原
        btn.addEventListener('touchmove', (e) => {
            const t = e.touches && e.touches[0];
            if (!t) return;
            const r = btn.getBoundingClientRect();
            const inside = t.clientX >= r.left && t.clientX <= r.right
                && t.clientY >= r.top && t.clientY <= r.bottom;
            if (!inside) release();
        }, { passive: true });
        // 桌面鼠标
        btn.addEventListener('mousedown', press);
        btn.addEventListener('mouseup', release);
        btn.addEventListener('mouseleave', release);
    });

    // v1.41.17：⌫ 长按连续删。短按仍走原来的 click（只删一位），
    // 长按 400ms 后先删一位、再每 90ms 删一位；松手 / 滑出 / 金额删空即停。
    // 只绑退格键，其它数字键行为不变；容器级的长按菜单拦截照旧生效。
    const back = document.getElementById('numpadBack');
    if (back && !back.dataset.repeatBound) {
        back.dataset.repeatBound = '1';
        let delay = null, timer = null, repeating = false;
        const stop = () => {
            if (delay) { clearTimeout(delay); delay = null; }
            if (timer) { clearInterval(timer); timer = null; }
        };
        const start = () => {
            stop();
            repeating = false;
            delay = setTimeout(() => {
                delay = null;
                repeating = true;
                numpadBack();
                timer = setInterval(() => {
                    if (!calc.expr) { stop(); return; }
                    numpadBack();
                }, 90);
            }, 400);
        };
        // 有 Pointer Events 就只走这一套，避免触屏「touchstart + 合成 mousedown」重复启动
        const usePointer = typeof window.PointerEvent === 'function';
        if (usePointer) {
            back.addEventListener('pointerdown', start);
            ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => back.addEventListener(t, stop));
        } else {
            back.addEventListener('touchstart', start, { passive: true });
            back.addEventListener('mousedown', start);
            ['touchend', 'touchcancel', 'mouseup', 'mouseleave'].forEach(t =>
                back.addEventListener(t, stop, { passive: true }));
            back.addEventListener('touchmove', (e) => {
                const t = e.touches && e.touches[0];
                if (!t) return;
                const r = back.getBoundingClientRect();
                if (t.clientX < r.left || t.clientX > r.right || t.clientY < r.top || t.clientY > r.bottom) stop();
            }, { passive: true });
        }
        // 长按松手后浏览器还会补一个 click；捕获阶段挡掉，避免多删一位
        back.addEventListener('click', (e) => {
            if (repeating) { e.preventDefault(); e.stopImmediatePropagation(); repeating = false; }
        }, true);
    }
}

// ---- Custom Calculator-style Number Pad ----
// State for the in-modal calculator: tracks the running expression so + / - can chain
const calc = {
    expr: '',      // running expression text, e.g. "10+20-5"
    justOp: false, // true if the last input was an operator (so the next digit starts fresh)
};

function resetCalc() {
    calc.expr = '';
    calc.justOp = false;
    renderCalc();
}

function setCalcValue(amount) {
    // Used when editing an existing transaction: prefill with the stored amount
    calc.expr = String(amount);
    calc.justOp = false;
    renderCalc();
}

function renderCalc() {
    const display = document.getElementById('amountInput');
    const exprEl = document.getElementById('amountExpression');
    const hidden = document.getElementById('amountValue');
    if (!display) return;

    // Compute the value that should appear in the big display
    let shown;
    if (!calc.expr) {
        shown = '';
    } else {
        // If the last char is an operator, evaluate so far to show running result
        const last = calc.expr[calc.expr.length - 1];
        if (last === '+' || last === '-') {
            shown = String(safeEval(calc.expr.slice(0, -1)));
        } else {
            shown = String(safeEval(calc.expr));
            // safeEval("12.") 得到 12，结尾的小数点会被"吃掉"，用户看不出自己按没按到。
            // 单段数字（没参与加减）时把小数点原样补回显示。
            if (last === '.' && !/[+\-]/.test(calc.expr) && !isNaN(parseFloat(shown))) {
                shown += '.';
            }
        }
    }
    display.value = shown;

    // Expression line shows the full expression (e.g. "10+20-5 = 25")
    const evaluated = (() => {
        if (!calc.expr) return '';
        const last = calc.expr[calc.expr.length - 1];
        // 运算符后、或小数刚点了一半时不显示结果，避免出现 "12. = 12" 这种怪东西
        if (last === '+' || last === '-' || last === '.') return '';
        const v = safeEval(calc.expr);
        if (isNaN(v) || !isFinite(v)) return '';
        return calc.expr + ' = ' + formatNum(v);
    })();
    exprEl.textContent = evaluated;

    // Hidden field stores the final numeric value used by saveTransaction()
    const finalVal = shown && !isNaN(parseFloat(shown)) ? parseFloat(shown) : 0;
    hidden.value = finalVal;
}

function safeEval(expr) {
    // Only allow digits, decimal points, and + / - operators
    if (!/^[\d+\-.\s]+$/.test(expr)) return NaN;
    try {
        // eslint-disable-next-line no-new-func
        return Function('"use strict"; return (' + expr + ')')();
    } catch (e) {
        return NaN;
    }
}

function formatNum(n) {
    // Trim trailing zeros for a clean display (e.g. 25 not 25.0)
    if (Number.isInteger(n)) return String(n);
    return n.toFixed(2).replace(/\.?0+$/, '');
}

function numpadPress(key) {
    if (key === '.') {
        // Add decimal only if the current number segment doesn't already have one
        const seg = currentSegment();
        if (seg.includes('.')) return;
        if (calc.justOp || !calc.expr) {
            // 空表达式或刚按完运算符：新数从 "0." 开始（原来这里会拼空串，点被吞掉）
            calc.expr += '0.';
            calc.justOp = false;
        } else {
            calc.expr += '.';
        }
    } else if (key === '+' || key === '-') {
        if (!calc.expr) return; // need a number first
        const last = calc.expr[calc.expr.length - 1];
        if (last === '+' || last === '-') {
            // Replace the previous operator
            calc.expr = calc.expr.slice(0, -1) + key;
        } else {
            calc.expr += key;
        }
        calc.justOp = true;
    } else {
        // Digit
        if (calc.justOp) {
            // Start a new number after an operator
            calc.expr += key;
            calc.justOp = false;
        } else {
            // Avoid leading zeros (except "0.")
            const seg = currentSegment();
            if (seg === '0') {
                calc.expr = calc.expr.slice(0, -1) + key;
            } else {
                calc.expr += key;
            }
        }
    }
    renderCalc();
}

function currentSegment() {
    // The numeric segment after the last operator
    const m = calc.expr.match(/[+\-](?!.*[+\-])$/);
    return m ? calc.expr.slice(m.index + 1) : calc.expr;
}

function numpadBack() {
    if (!calc.expr) return;
    const last = calc.expr[calc.expr.length - 1];
    calc.expr = calc.expr.slice(0, -1);
    // After a backspace the user is in the middle of a number, not after an operator
    calc.justOp = (last === '+' || last === '-');
    renderCalc();
}


// v1.39.69：金额显示屏支持直接键入和粘贴。
// 原来 #amountInput 是 readonly 且没有任何输入监听，往里粘一整段金额毫无反应。
// 现在三条输入通道都汇到同一个 calc.expr：
//   ① paste：解析剪贴板文本（容忍 ¥、千分位逗号、全角、"元"等杂质），整体替换当前表达式；
//   ② beforeinput：把键入的单个字符导进和数字键盘完全相同的 numpadPress 规则；
//   ③ input：兜底——老浏览器没有 beforeinput 时，键入已写进显示值，重新规整回表达式。
// inputmode=none 保留：手机点这个框不弹系统键盘，走下面的数字键盘。
function initAmountInput() {
    const inp = document.getElementById('amountInput');
    if (!inp || inp.dataset.amountBound) return;
    inp.dataset.amountBound = '1';

    inp.addEventListener('paste', (e) => {
        const text = (e.clipboardData || window.clipboardData)?.getData('text/plain') || '';
        const expr = pasteToCalcExpr(text);
        e.preventDefault();
        if (!expr) return;                       // 粘进来的不是数字内容，忽略
        calc.expr = expr;
        calc.justOp = false;
        renderCalc();
    });

    inp.addEventListener('beforeinput', (e) => {
        const ch = e.data;
        if (ch == null) return;                  // 删除/剪切等编辑操作放行
        e.preventDefault();                      // 一律拦截，按计算器规则处理
        if (/^[0-9.+-]$/.test(ch)) numpadPress(ch);
    });

    inp.addEventListener('input', () => {
        // 只有 beforeinput 不生效（老浏览器）时才走到这：显示值已被浏览器改写，
        // 重新规整回表达式，保证 calc.expr 和屏幕永远一致。
        const expr = sanitizeCalcExpr(inp.value);
        if (expr == null) return;
        if (expr !== calc.expr) {
            calc.expr = expr;
            calc.justOp = false;
            renderCalc();
        }
    });
}

// 粘贴进金额框时先把整段文本规整成计算器认识的数字/表达式。
// 关键：金额常从别处复制「1e5」「¥1,234.56」「1.5e3」这类；其中科学计数法（1e5）
// 若走逐字符清洗，'e' 会被当杂质吃掉、1e5 变成 15 —— 这是静默错值（账面实亏）。
// 所以：整体是合法数字（含科学计数法）就先 Number 展开；含加减号的表达式才走老路径。
// keepSign = true 时保留负号（收益可以是负数）；默认 false —— 记账页的金额只存正数，
// 收支方向由「收/支」类型决定（v1.39.98：以前这里无条件取绝对值，
// 导致月度账单的收益填「-100」被存成 +100，亏了钱反而记成赚了）。
function pasteToCalcExpr(text, keepSign) {
    if (text == null) return '';
    const sci = String(text)
        .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))   // 全角数字→半角
        .replace(/[＋]/g, '+').replace(/[－—−]/g, '-')
        .replace(/[。．]/g, '.').replace(/[，,]/g, '')
        .replace(/[^\d.eE+-]/g, '');   // 去掉 ¥ 元 空格 等杂质（保留 e 以便识别科学计数法）
    if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(sci) && Number.isFinite(Number(sci))) {
        // 最多保留 6 位小数；keepSign 时负号留着
        const n = Math.round(Number(sci) * 1e6) / 1e6;
        return String(keepSign ? n : Math.abs(n));
    }
    return sanitizeCalcExpr(text, keepSign);   // 形如「100+50」的加减表达式走原有逐字符规整
}

// 把任意文本规整成计算器认识的表达式：只保留 数字/小数点/加减号。
// 容忍 "¥1,234.56元"、全角数字、"12.5 " 这类杂质；规整不出内容返回 ''。
function sanitizeCalcExpr(text, keepSign) {
    if (text == null) return '';
    let s = String(text)
        .replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))  // 全角数字→半角
        .replace(/[＋]/g, '+').replace(/[－—−]/g, '-')
        .replace(/[。．]/g, '.').replace(/[，,]/g, '');
    s = s.replace(/[^\d.+-]/g, '');              // 去掉货币符号、单位、空格等一切杂质
    if (!s) return '';
    // 开头多余的运算符丢掉 —— 但 keepSign 时不能丢，否则「-100」变成「100」（v1.39.98）
    if (!keepSign) s = s.replace(/^[+-]+/, '');
    s = s.replace(/[+-]{2,}/g, m => m.slice(-1)); // 连续运算符只保留最后一个
    // 一段数字里只留第一个小数点（"1.2.3" → "1.23"）
    let out = '', seg = '';
    for (const ch of s) {
        if (ch === '+' || ch === '-') { seg = ''; out += ch; continue; }
        if (ch === '.') { if (seg.includes('.')) continue; seg += '.'; out += '.'; continue; }
        seg += ch; out += ch;
    }
    return out;
}

// 月度账单 / 收益 / 净入金的输入框解析：容忍千分位逗号、货币符号、全角、空格，
// 并支持「100+50」这类加减表达式（与记账页金额框一致）。返回数字或 null。
// 这是 v1.39.86 修的「复制带千分位逗号的金额只识别逗号前数字」的根因：
// 旧代码直接 parseFloat("1,234,567") → 1（parseFloat 在第一个逗号处截断）。
function parseMonthlyAmount(raw) {
    if (raw == null) return null;
    // v1.39.98：保留负号 —— 收益可以是负的（亏钱），净入金也可以（从账户里取钱出来）
    const s = pasteToCalcExpr(String(raw).trim(), true);   // 去杂质（含千分位逗号），返回数字串或规整后的表达式
    if (s === '') return null;
    if (/[+\-]/.test(s)) {                            // 含加减号 → 当表达式求值
        const v = evalAddSub(s);
        if (v === null || !isFinite(v)) return null;
        return v;
    }
    const n = parseFloat(s);
    return isFinite(n) ? n : null;
}

// 仅支持 + / - 的安全求值（记账页也只开放这两种运算）。
function evalAddSub(expr) {
    if (!/^[\d.+\-]+$/.test(expr)) return null;
    const parts = expr.split(/(?=[+\-])/);            // 按运算符切分（保留符号）
    let sum = 0;
    for (const p of parts) {
        const n = parseFloat(p);
        if (!isFinite(n)) return null;
        sum += n;
    }
    return sum;
}

function numpadQuickSave() {
    // Save the current transaction and immediately prepare for the next entry
    saveTransaction({ reopen: true });
}

function renderPaymentOptions(selected) {
    const sel = document.getElementById('paymentInput');
    const methods = state.paymentMethods;
    // Default: user setting (微信), fallback to first method
    const target = selected || state.settings.defaultPaymentMethod || '微信';
    const value = methods.includes(target) ? target : methods[0];
    sel.innerHTML = methods.map(p => `<option value="${p}" ${p === value ? 'selected' : ''}>${p}</option>`).join('');
    updatePaymentIconBadge();
}

// v1.41.52：原生 <option> 里放不了字体图标，在「支付方式」标签旁放一个小图标，
// 跟着当前选中项变，自定义图标和颜色在记一笔时也能看见。
function updatePaymentIconBadge() {
    const sel = document.getElementById('paymentInput');
    const badge = document.getElementById('paymentIconBadge');
    if (!sel || !badge) return;
    badge.className = 'pay-label-icon ' + paymentIconFor(sel.value);
    badge.style.color = paymentColorFor(sel.value) || 'var(--text-muted)';
}

// 交易归属成员选择器：只有家庭有多个成员时才显示，单人家庭保持极简（不显示）。
// def 为默认选中成员；新增的账固定归「本人」，编辑旧账回填原成员（见 openTransactionModal）。
function renderMemberSelector(def) {
    const group = document.getElementById('memberFormGroup');
    const sel = document.getElementById('memberInput');
    if (!group || !sel) return;
    if (state.balanceMembers.length <= 1) { group.style.display = 'none'; return; }
    group.style.display = '';
    const val = (def && state.balanceMembers.includes(def)) ? def : state.balanceMembers[0];
    sel.innerHTML = state.balanceMembers.map(m => `<option value="${_esc(m)}" ${m === val ? 'selected' : ''}>${_esc(m)}</option>`).join('');
}

function paymentIconFor(name) {
    // v1.41.52：用户在「新建支付方式」里挑过图标就优先用它；没挑过仍按名字给内置 logo
    const st = state.pmStyles && state.pmStyles[name];
    if (st && st.icon) {
        const ic = String(st.icon);
        return ic.indexOf(' ') > 0 ? ic : 'fa-solid ' + ic;
    }
    return {
        '现金': 'fa-solid fa-money-bill-wave',
        '微信': 'fa-brands fa-weixin',
        '支付宝': 'fa-brands fa-alipay',
        '银行卡': 'fa-solid fa-building-columns',
        '信用卡': 'fa-solid fa-credit-card',
    }[name] || 'fa-solid fa-coins';
}
function paymentColorFor(name) {
    const st = state.pmStyles && state.pmStyles[name];
    return st && st.color ? st.color : '';
}

function renderPaymentMethodsManage() {
    const container = document.getElementById('paymentMethodsList');
    if (!container) return;
    container.innerHTML = state.paymentMethods.map(p => {
        const count = state.transactions.filter(t => (t.paymentMethod || '现金') === p).length;
        const isDefault = p === (state.settings.defaultPaymentMethod || '微信');
        const col = paymentColorFor(p);
        const iconStyle = col ? ' style="color:' + col + '"' : '';
        return `
            <div class="pm-chip ${isDefault ? 'pm-chip-default' : ''}" draggable="true" data-pm="${_esc(p)}"
                 title="按住拖动可调整顺序；点一下可改 / 删">
                <i class="${paymentIconFor(p)}"${iconStyle}></i>
                <span>${_esc(p)}</span>
                ${isDefault ? '<span class="pm-default-tag">默认</span>' : ''}
            </div>
        `;
    }).join('');
    bindPaymentMethodDrag(container);
    bindTouchSort(container, '.pm-chip', el => el.dataset.pm, reorderPaymentMethod);
}

// 支付方式卡的拖拽排序（与账户 / 分类同一套观感）。事件委托绑在容器上，只绑一次。
// 卡片本身就是「按住拖动排序 / 点一下出操作面板」，所以卡上不再挂常驻的编辑、删除按钮
// （和支出分类一致：点一下才出「编辑 / 删除」，列表更干净）。
// ⚠️ 支付方式的「名字」就是身份（没有 id），而且名字用户能改。所以一切点击都走
//    委托 + data-pm 读取，**不要**把名字拼进 onclick="fn('${p}')" —— 那样名字里
//    一旦有单引号（_esc 会还原成裸引号）内联 JS 就成了语法错误，按钮直接点不动。
//    成员条（memberBarHTML）早就因为这个原因改成委托了，这里保持一致。
function bindPaymentMethodDrag(container) {
    if (container.$dragWired) return;
    container.$dragWired = true;
    const chipFromEvent = (e) => {
        let el = e.target;
        while (el && el !== document) {
            if (el.classList && el.classList.contains('pm-chip')) return el;
            el = el.parentElement;
        }
        return null;
    };
    container.addEventListener('click', e => {
        const chip = chipFromEvent(e);
        if (!chip || !chip.dataset.pm) return;
        openPmActionSheet(chip.dataset.pm, e.clientX, e.clientY);
    });
    container.addEventListener('dragstart', e => {
        const chip = chipFromEvent(e);
        if (!chip) return;
        chip.classList.add('dragging');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', chip.dataset.pm || ''); } catch (_) {}
        mwSetDragImage(e, chip, chip);
    });
    container.addEventListener('dragend', e => {
        const chip = chipFromEvent(e);
        if (chip) chip.classList.remove('dragging');
        container.querySelectorAll('.pm-chip.drag-over').forEach(x => x.classList.remove('drag-over'));
    });
    container.addEventListener('dragover', e => {
        e.preventDefault();
        const chip = chipFromEvent(e);
        if (chip) chip.classList.add('drag-over');
    });
    container.addEventListener('dragleave', e => {
        const chip = chipFromEvent(e);
        if (chip) chip.classList.remove('drag-over');
    });
    container.addEventListener('drop', e => {
        e.preventDefault();
        const chip = chipFromEvent(e);
        if (!chip) return;
        chip.classList.remove('drag-over');
        const from = e.dataTransfer.getData('text/plain');
        const to = chip.dataset.pm;
        if (from && to && from !== to) reorderPaymentMethod(from, to);
    });
}

// 支付方式操作面板（与分类面板同款：点一下卡片才出「编辑 / 删除」）。
// 名字就是身份，所以用模块级变量记住当前操作的是哪一个，绝不在按钮上拼名字。
let pmSheetName = null;

function openPmActionSheet(name, x, y) {
    if (!name || !state.paymentMethods.includes(name)) return;
    const sheet = document.getElementById('pmActionSheet');
    if (!sheet) return;
    pmSheetName = name;
    const icon = document.getElementById('pmSheetIcon');
    if (icon) {
        icon.style.background = 'rgba(88, 101, 242, 0.12)';
        icon.style.color = 'var(--accent)';
        icon.innerHTML = `<i class="${paymentIconFor(name)}"></i>`;
    }
    const title = document.getElementById('pmSheetTitle');
    if (title) title.textContent = name;
    // 已经是默认了就把「设为默认」收起来，别给一个点了没反应的按钮
    const defBtn = document.getElementById('pmSheetDefaultBtn');
    if (defBtn) defBtn.style.display = ((state.settings.defaultPaymentMethod || '微信') === name) ? 'none' : '';
    sheet.classList.remove('hidden');
    placeSheetAt(sheet, x, y);
    raiseOverlay(sheet);
}

function closePmActionSheet() {
    const sheet = document.getElementById('pmActionSheet');
    if (sheet) sheet.classList.add('hidden');
    pmSheetName = null;
}

function pmSheetSetDefault() {
    const n = pmSheetName;
    closePmActionSheet();
    if (n) setDefaultPaymentMethod(n);
}

// v1.41.53：不再用系统 prompt() 只改名字，统一开那个「名称 + 图标 + 颜色」的弹窗
function pmSheetEdit() {
    const n = pmSheetName;
    closePmActionSheet();
    if (n) openCategoryModal(null, n);
}

function pmSheetDelete() {
    const n = pmSheetName;
    closePmActionSheet();
    if (n) deletePaymentMethod(n);
}

function reorderPaymentMethod(from, to) {
    if (!from || !to || from === to) return;
    const arr = state.paymentMethods.slice();
    const fi = arr.indexOf(from);
    if (fi < 0) return;
    arr.splice(fi, 1);
    const ti = arr.indexOf(to);
    if (ti < 0) arr.push(from); else arr.splice(ti, 0, from);
    state.paymentMethods = arr;
    saveState();
    renderPaymentMethodsManage();
    showToast('支付方式顺序已更新', 'success');
}

// 支付方式以「名字」为身份，改名要连带改：交易引用、默认项、新增时间键（否则同步会打架），
// 并给旧名打墓碑，避免别的设备把旧名又合并回来。
// v1.41.53：加一个可选 preset —— 编辑弹窗把新名字传进来，就完全不弹系统输入框；
// 不传时仍保持原来的 prompt 行为（别的入口／老习惯都不受影响）。
function renamePaymentMethod(old, preset, quiet) {
    const input = (typeof preset === 'string') ? preset : prompt('修改支付方式名称', old);
    if (input === null) return;
    const n = input.trim();
    if (!n || n === old) return;
    if (state.paymentMethods.includes(n)) { showToast('已存在同名支付方式', 'error'); return; }
    const idx = state.paymentMethods.indexOf(old);
    if (idx < 0) return;
    state.paymentMethods[idx] = n;
    state.transactions.forEach(t => { if ((t.paymentMethod || '现金') === old) { t.paymentMethod = n; t.updatedAt = Date.now(); } });
    if (state.pmAddedAt[old] !== undefined) { state.pmAddedAt[n] = state.pmAddedAt[old]; delete state.pmAddedAt[old]; }
    else state.pmAddedAt[n] = Date.now();
    // v1.41.52：名字就是样式的 key，改名要一起搬，否则自定义图标/颜色会丢
    if (state.pmStyles && state.pmStyles[old]) {
        state.pmStyles[n] = { ...state.pmStyles[old], updatedAt: Date.now() };
        delete state.pmStyles[old];
    }
    if ((state.settings.defaultPaymentMethod || '微信') === old) state.settings.defaultPaymentMethod = n;
    addTombstone('paymentMethods', old);
    saveState();
    renderPaymentMethodsManage();
    try { renderPaymentOptions(); } catch (_) {}
    if (!quiet) showToast(`已改名为「${n}」`, 'success');
}

function setDefaultPaymentMethod(name) {
    state.settings.defaultPaymentMethod = name;
    saveState();
    renderPaymentMethodsManage();
    showToast(`默认支付方式已设为「${name}」`, 'success');
}

function addPaymentMethod() {
    const input = document.getElementById('newPaymentInput');
    const name = input.value.trim();
    if (!name) { showToast('请输入支付方式名称', 'error'); return; }
    if (state.paymentMethods.includes(name)) { showToast('该支付方式已存在', 'error'); return; }
    state.paymentMethods.push(name);
    state.pmAddedAt[name] = Date.now();
    saveState();
    input.value = '';
    renderPaymentMethodsManage();
    showToast('支付方式已添加', 'success');
}

function deletePaymentMethod(name) {
    if (state.paymentMethods.length <= 1) {
        showToast('至少保留一种支付方式', 'error');
        return;
    }
    const count = state.transactions.filter(t => (t.paymentMethod || '现金') === name).length;
    if (count > 0) {
        showToast(`该支付方式有 ${count} 笔交易记录，无法删除`, 'error');
        return;
    }
    pushUndo(`支付方式「${name}」`, { paymentMethods: [name] });
    addTombstone('paymentMethods', name);
    state.paymentMethods = state.paymentMethods.filter(p => p !== name);
    if (state.pmStyles) delete state.pmStyles[name];
    if ((state.settings.defaultPaymentMethod || '微信') === name) {
        state.settings.defaultPaymentMethod = state.paymentMethods[0];
    }
    saveState();
    renderPaymentMethodsManage();
    showToast('支付方式已删除', 'success');
}

function renderCategoryPicker() {
    const container = document.getElementById('categoryPicker');
    const cats = state.categories.filter(c => c.type === state.selectedTransactionType);

    container.innerHTML = cats.map(c => `
        <div class="cat-pick-item ${c.id === state.selectedCategoryId ? 'selected' : ''}"
             onclick="selectCategory('${c.id}')">
            <div class="cat-pick-icon" style="background:${_esc(c.color)}22;color:${_esc(c.color)}">
                <i class="fa-solid ${_esc(c.icon)}"></i>
            </div>
            <div class="cat-pick-name">${_esc(c.name)}</div>
        </div>
    `).join('');

    // Auto-select first if none selected
    if (!state.selectedCategoryId && cats.length > 0) {
        state.selectedCategoryId = cats[0].id;
        renderCategoryPicker();
        return;
    }
    lockPickerHeight(container);
}

// 电脑端：收入分类比支出少很多，宫格高度按两类中较多的一方锁定，
// 切换支出/收入时弹窗尺寸保持不变。手机端不处理。
function lockPickerHeight(container) {
    if (!window.matchMedia('(min-width: 641px)').matches) {
        container.style.minHeight = '';
        return;
    }
    const item = container.querySelector('.cat-pick-item');
    if (!item) { container.style.minHeight = ''; return; }
    const style = getComputedStyle(container);
    const cols = Math.max(1, (style.gridTemplateColumns || '').split(' ').filter(Boolean).length);
    const maxCount = Math.max(
        state.categories.filter(c => c.type === 'expense').length,
        state.categories.filter(c => c.type === 'income').length
    );
    const rowH = item.getBoundingClientRect().height;
    const gap = parseFloat(style.rowGap) || 0;
    const rows = Math.max(1, Math.ceil(maxCount / cols));
    container.style.minHeight = (rows * rowH + (rows - 1) * gap) + 'px';
}

function selectCategory(id) {
    state.selectedCategoryId = id;
    renderCategoryPicker();
}

function saveTransaction(opts = {}) {
    // Read the evaluated amount from the hidden field managed by the custom numpad
    const amount = parseFloat(document.getElementById('amountValue').value);
    const date = document.getElementById('dateInput').value;
    const note = document.getElementById('noteInput').value.trim();
    const paymentMethod = document.getElementById('paymentInput').value;
    // 归属成员：选择器值优先；单人家庭或空值时回退首要成员（loadState 已给旧交易补过 member）
    const memberVal = document.getElementById('memberInput').value || (state.balanceMembers[0] || '本人');

    if (!amount || amount <= 0) {
        showToast('请输入有效金额', 'error');
        return;
    }
    if (!date) {
        showToast('请选择日期', 'error');
        return;
    }
    if (!state.selectedCategoryId) {
        showToast('请选择分类', 'error');
        return;
    }

    if (state.editingTransactionId) {
        const t = state.transactions.find(x => x.id === state.editingTransactionId);
        if (t) {
            t.type = state.selectedTransactionType;
            t.amount = amount;
            t.categoryId = state.selectedCategoryId;
            t.date = date;
            t.time = document.getElementById('timeInput').value || nowTimeStr();
            t.note = note;
            t.paymentMethod = paymentMethod;
            t.member = memberVal;
            t.updatedAt = Date.now();
        }
        showToast('交易已更新', 'success');
    } else {
        state.transactions.push({
            id: uid(),
            type: state.selectedTransactionType,
            amount,
            categoryId: state.selectedCategoryId,
            date,
            time: document.getElementById('timeInput').value || nowTimeStr(),
            note,
            paymentMethod,
            member: memberVal,
            createdAt: Date.now(),
        });
        showToast(opts.reopen ? '已保存，继续记下一笔' : '交易已添加', 'success');
    }

    saveState();

    if (opts.reopen) {
        // Quick-save mode: keep modal open, reset the calculator and note for the next entry
        resetCalc();
        document.getElementById('noteInput').value = '';
        document.getElementById('timeInput').value = nowTimeStr();
        // B01 修复：连续记账（"再记一笔"）后必须切回「新增」状态。
        // 否则若本次是从「编辑」进入的，editingTransactionId 仍指向旧记录，
        // 下一笔会去覆盖那笔旧交易，而不是新增一条。
        state.editingTransactionId = null;
        document.getElementById('transactionModalTitle').textContent = '记一笔';
        document.getElementById('deleteTxnBtn').style.display = 'none';
        // Re-render to update the list behind the modal
        renderView(state.currentView);
        // v1.41.46：连续记账后表单已被清空，把「打开时的样子」更新成这一刻，
        // 否则下一笔点 X 会拿旧快照比对、误弹「放弃未保存的填写？」
        txnOpenSnapshot = captureTxnSnapshot();
    } else {
        closeTransactionModal();
        renderView(state.currentView);
    }
    refreshCategoryLedger();
}

function editTransaction(id) {
    openTransactionModal(id);
}

function deleteTransaction(id) {
    const row = state.transactions.find(t => t.id === id);
    addTombstone('transactions', id);
    state.transactions = state.transactions.filter(t => t.id !== id);
    saveState();
    const label = row ? `${formatCurrency(row.amount)} · ${(getCategoryById(row.categoryId) || {}).name || '未知'}` : '交易';
    if (row && pushUndo(label, { transactions: [row] })) showUndoToast(label);
    else showToast('交易已删除', 'success');
    renderView(state.currentView);
    refreshCategoryLedger();
}

function deleteTransactionFromModal() {
    if (!state.editingTransactionId) return;
    if (!confirm('确定要删除这条交易记录吗？删除后无法恢复。')) return;
    const id = state.editingTransactionId;
    closeTransactionModal();
    deleteTransaction(id);
}

// ---- Reports ----
// 顶部年月：原来「年 select + 月 select」两个原生下拉，v1.39.73 换成一个锚点按钮 + 通用轮盘。
// 这里只负责定下当前年月、写好按钮上的字、按期间（月报/年报/全部）显示或隐藏整块。
function renderReportSelectors() {
    const wrap = document.getElementById('reportYmWrap');
    const label = document.getElementById('reportYmLabel');
    const period = state.reportPeriod;
    if (wrap) wrap.classList.toggle('hidden', period === 'all');
    if (!label) return;

    const now = new Date();
    // 有交易的年份 + 当前年（没有交易时至少还能选今年，不然下拉是空的）
    const years = [...new Set(state.transactions.map(t => parseLocalDate(t.date).getFullYear()))];
    years.push(now.getFullYear());
    const uniqueYears = [...new Set(years)].sort((a, b) => b - a);

    let currentYear = state.reportYear || now.getFullYear();
    if (!uniqueYears.includes(currentYear)) currentYear = uniqueYears[0];
    state.reportYear = currentYear;

    const cm = state.reportMonth || (now.getMonth() + 1);
    state.reportMonth = cm;
    // 年报只显示年份，月报显示年月（「全部」时整块已隐藏）
    label.textContent = period === 'year' ? `${currentYear}年` : `${currentYear}年${cm}月`;
}

// ---- 报表轮盘：只列账本里真的有记录的年月 ----
// 用户反馈「账本最早 2017 才有交易，轮盘里却有 2015」——空白年份摆在那儿只会让人以为漏记了。
// 年份清单 = 有交易的年份（外加今年，保证正在记的当年也能选到）；
// 某一年下的月份清单 = 那一年真正记过账的月份（外加当月：今天的流水还没记，但当月报表也得能看）。
function reportWheelYears() {
    const now = new Date().getFullYear();
    const ys = new Set(state.transactions.map(t => parseLocalDate(t.date).getFullYear()));
    ys.add(now);
    return [...ys].filter(y => Number.isFinite(y) && y >= YEAR_MIN && y <= now).sort((a, b) => b - a);
}

function reportWheelMonths(year) {
    const now = new Date();
    const ms = new Set();
    state.transactions.forEach(t => {
        const d = parseLocalDate(t.date);
        if (d.getFullYear() === year) ms.add(d.getMonth() + 1);
    });
    if (year === now.getFullYear()) ms.add(now.getMonth() + 1);
    return [...ms].filter(m => m >= 1 && m <= 12).sort((a, b) => a - b);
}

// ---- Reports: period helpers ----
function getReportRange() {
    const now = new Date();
    const period = state.reportPeriod;
    const selYear = state.reportYear || now.getFullYear();
    const selMonth = state.reportMonth || (now.getMonth() + 1);
    let start, end, label;

    if (period === 'all') {
        start = null;
        end = null;
        label = '全部时间';
    } else if (period === 'year') {
        start = new Date(selYear, 0, 1);
        end = new Date(selYear, 11, 31, 23, 59, 59);
        label = `${selYear}年`;
    } else {
        start = new Date(selYear, selMonth - 1, 1);
        end = new Date(selYear, selMonth, 0, 23, 59, 59);
        label = `${selYear}年${selMonth}月`;
    }
    return { period, selYear, selMonth, start, end, label };
}

// Stored dates are "YYYY-MM-DD..." strings; new Date() would read them as UTC
// midnight and shift the calendar day in non-UTC timezones. Build a local date.
function parseLocalDate(dateStr) {
    const [y, m, d] = String(dateStr).slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return new Date(dateStr);
    return new Date(y, m - 1, d, 12, 0, 0);
}

function inRange(dateStr, range) {
    if (!range.start) return true;
    const days = parseLocalDate(dateStr);
    return days >= range.start && days <= range.end;
}

function getReportFiltered() {
    const range = getReportRange();
    return { range, txns: state.transactions.filter(t => inRange(t.date, range)) };
}

// 历史月日均分母：reports 的 selMonth 是 1-indexed（2 月=2），直接传给 getDaysInMonth 即可。
// getDaysInMonth 内部用 new Date(year, month, 0) 取的是 (month-1) 月的天数，自带偏移，不要再 +1，
// 否则 2 月会被算成 31 天（B08）。
function monthDays(year, month1) {
    return getDaysInMonth(year, month1);
}

// Number of days covered by the current report period (for daily average)
function getReportDays(txns, range) {
    const now = new Date();
    if (range.period === 'all') {
        if (txns.length === 0) return 1;
        const times = txns.map(t => parseLocalDate(t.date).getTime());
        const first = new Date(Math.min(...times));
        first.setHours(0, 0, 0, 0);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        return Math.max(1, Math.floor((today - first) / 86400000) + 1);
    }
    if (range.period === 'year') {
        if (range.selYear === now.getFullYear()) {
            return Math.floor((now - new Date(range.selYear, 0, 1)) / 86400000) + 1;
        }
        return ((range.selYear % 4 === 0 && range.selYear % 100 !== 0) || range.selYear % 400 === 0) ? 366 : 365;
    }
    if (range.selYear === now.getFullYear() && range.selMonth === now.getMonth() + 1) {
        return now.getDate();
    }
    return monthDays(range.selYear, range.selMonth);
}

const METRIC_META = {
    income:  { name: '收入', color: '#34c759', light: 'rgba(52, 199, 89, 0.14)' },
    expense: { name: '支出', color: '#ff3b30', light: 'rgba(255, 59, 48, 0.14)' },
    balance: { name: '结余', color: '#007aff', light: 'rgba(0, 122, 255, 0.14)' },
};

function renderReports() {
    renderReportSelectors();
    renderCloseCard();

    const { range, txns } = getReportFiltered();
    const income = txns.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const expense = txns.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    const balance = income - expense;
    const dailyAvg = expense / getReportDays(txns, range);

    document.getElementById('reportIncome').textContent = formatCurrency(income);
    document.getElementById('reportExpense').textContent = formatCurrency(expense);
    document.getElementById('reportBalance').textContent = formatCurrency(balance);
    document.getElementById('reportDailyAvg').textContent = formatCurrency(dailyAvg);

    renderDrillChart();
    renderHeatmap();
    renderBillStats();
}

// ---- Reports: 支出日历热力图 ----
// 只在月报档显示：把当月每天的支出铺进日历格子，颜色越深花得越多。
// 只读聚合 state.transactions，不写任何数据；点某天复用现有 openBillStatsLedger 看当天流水。
function renderHeatmap() {
    const card = document.getElementById('heatmapCard');
    const grid = document.getElementById('heatmapGrid');
    if (!card || !grid) return;
    const { range, txns } = getReportFiltered();

    // 年报 / 全部档收起：日历按天铺，跨年跨月没有「某月哪天花得多」的意义
    if (range.period !== 'month') {
        card.classList.add('hidden');
        return;
    }
    card.classList.remove('hidden');

    const y = range.selYear, m = range.selMonth;
    const days = monthDays(y, m);
    const byDay = new Array(days + 1).fill(0);
    txns.forEach(t => {
        if (t.type !== 'expense') return;
        const d = parseLocalDate(t.date);
        if (d.getFullYear() === y && d.getMonth() + 1 === m) byDay[d.getDate()] += t.amount;
    });

    const maxExp = Math.max(0, ...byDay);
    // 0 = 没花钱（浅底）；有花钱按占当月最高日的比例分 4 档（越深花得越多）
    const level = v => v <= 0 ? 0 : maxExp <= 0 ? 0 : Math.min(4, 1 + Math.floor(v / maxExp * 4));
    const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 周一=0，前面补空格

    let html = '';
    for (let i = 0; i < firstDow; i++) html += '<div class="hm-blank"></div>';
    for (let d = 1; d <= days; d++) {
        const v = byDay[d];
        const lv = level(v);
        const amt = v > 0 ? formatCurrency(v) : '';
        const title = `${m}月${d}日 · 支出 ¥${v > 0 ? formatCurrency(v) : '0'}`;
        html += `<div class="hm-cell hm-lv${lv}" data-day="${d}" title="${title}" `
              + `onclick="openBillStatsLedger(${y},${m},${d},'${m}月${d}日')">`
              + `<span class="hm-day">${d}</span>`
              + (amt ? `<span class="hm-amt">${amt}</span>` : '')
              + `</div>`;
    }
    grid.innerHTML = html;
}

// 年报分组（"全部"视图）：按年折叠，默认收起，点年份展开看各月
let billYearExpanded = new Set();
let balanceYearExpanded = new Set();
let returnYearExpanded = new Set();
function toggleBillYear(y) {
    if (billYearExpanded.has(y)) billYearExpanded.delete(y);
    else billYearExpanded.add(y);
    renderBillStats();
}
function toggleBalanceYear(y) {
    if (balanceYearExpanded.has(y)) balanceYearExpanded.delete(y);
    else balanceYearExpanded.add(y);
    renderBalanceStats();
}
function toggleReturnYear(y) {
    if (returnYearExpanded.has(y)) returnYearExpanded.delete(y);
    else returnYearExpanded.add(y);
    renderReturnMonthly();
}

// v1.41.56：三张统计表跟「回顾 / 月报」关联。
// 只打开回顾弹窗、带上「哪一期 + 月报还是年报」，不写任何数；
// event.stopPropagation() 保证不抢整行原有的「看明细」点击。
function reviewEntryHTML(tab, key, title, page) {
    const t = String(title || '看这一期的回顾').replace(/"/g, '&quot;');
    const from = ['reports', 'returns', 'balance'].indexOf(page) >= 0 ? page : 'reports';
    return `<button class="bs-review-btn" type="button" title="${t}" aria-label="${t}" `
         + `onclick="event.stopPropagation();openReviewModal('${tab}','${key}','${from}')">`
         + `<i class="fa-solid fa-book-open"></i></button>`;
}

// 年月选择器旁的纯图标入口：跟着当前页的 月报 / 年报 / 全部 档位走。
// 全部档按年分组，所以带最近一个有记录的年份去年报；其余按月 / 年各归各。
// 三页都不显示回顾文字，只有这个小符号，点了才弹出回顾 / 月报。
function openReviewForCurrent(page) {
    const now = new Date();
    const y = Number(page === 'balance' ? state.balanceYear
            : page === 'returns' ? state.returnYear : state.reportYear) || now.getFullYear();
    const m = Number(page === 'balance' ? state.balanceMonth
            : page === 'returns' ? state.returnMonth : state.reportMonth) || (now.getMonth() + 1);
    const period = page === 'balance' ? state.balancePeriod
            : page === 'returns' ? state.returnPeriod : state.reportPeriod;
    if (period === 'all') {
        const ys = page === 'balance' ? balanceYears()
            : page === 'returns' ? returnYears()
            : [...new Set(state.transactions.map(t => String(t.date).slice(0, 4)))].filter(v => /^\d{4}$/.test(v)).sort();
        openReviewModal('year', String(ys.length ? ys[ys.length - 1] : y), page);
    } else if (period === 'year') {
        openReviewModal('year', String(y), page);
    } else {
        openReviewModal('month', `${y}-${String(m).padStart(2, '0')}`, page);
    }
}

// ---- Reports: 账单统计 ----
// 月报 → 日均 + 每天；年报/总 → 月均 + 每月。日期一律从新到旧排。
// "全部"视图下，月份按年份分组、默认折叠，点年份展开看该年各月。
function renderBillStats() {
    const body = document.getElementById('billStatsBody');
    if (!body) return;
    const { range, txns } = getReportFiltered();
    const subtitle = document.getElementById('billStatsSubtitle');
    subtitle.textContent = range.label;

    if (txns.length === 0) {
        body.innerHTML = `<tr><td colspan="3" class="bs-empty">${range.label}暂无账单记录</td></tr>`;
        return;
    }

    const byDay = range.period === 'month';
    const buckets = new Map();
    txns.forEach(t => {
        const d = parseLocalDate(t.date);
        const key = byDay ? `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}` : `${d.getFullYear()}-${d.getMonth() + 1}`;
        if (!buckets.has(key)) buckets.set(key, { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), rows: [] });
        buckets.get(key).rows.push(t);
    });
    const list = [...buckets.values()].sort((a, b) => b.y - a.y || b.m - a.m || b.d - a.d);

    const sumOf = rows => {
        const exp = rows.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
        const inc = rows.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
        return { inc, exp, net: inc - exp };
    };
    const total = sumOf(txns);
    const periods = byDay ? getReportDays(txns, range) : list.length;
    const avgLabel = byDay ? '日均' : '月均';
    // v1.41.56：全部档按「有记录的年份数」算年均，跟月均同一套分母逻辑。
    // 不足整年的年份也算一年，所以标签上写明按几个有记录年份平均，避免误读成整年。
    const yearCount = new Set(list.map(b => b.y)).size;
    const dayLabel = b => byDay ? `${b.m}月${b.d}日` : (range.period === 'year' ? `${b.m}月` : `${b.y}年${b.m}月`);
    const money = (v, cls) => `<span class="bs-num${v < 0 ? ' neg' : ''}${cls ? ' ' + cls : ''}">${formatCurrency(v)}</span>`;

    // 合计行紧跟表头，其后是日均/月均行；全部档在月均上方再加一行年均
    const rows = [`
        <tr class="bs-total">
            <td class="bs-label">合计</td>
            <td>${money(total.inc, 'income')}</td>
            <td>${money(total.exp, 'expense')}</td>
            <td>${money(total.net)}</td>
        </tr>`];
    if (range.period === 'all' && yearCount > 0) {
        rows.push(`
        <tr class="bs-avg bs-avg-year">
            <td class="bs-label" title="按 ${yearCount} 个有记录年份平均；不足整年的年份也算一年">年均 · ${yearCount} 年</td>
            <td>${money(total.inc / yearCount)}</td>
            <td>${money(total.exp / yearCount)}</td>
            <td>${money(total.net / yearCount)}</td>
        </tr>`);
    }
    rows.push(`
        <tr class="bs-avg">
            <td class="bs-label">${avgLabel}</td>
            <td>${money(periods ? total.inc / periods : 0)}</td>
            <td>${money(periods ? total.exp / periods : 0)}</td>
            <td>${money(periods ? total.net / periods : 0)}</td>
        </tr>`);

    // 单行（月/日）HTML：月视图折成「全部」里按年分组后，标签只显示月份
    // v1.41.56：标签后跟一个纯图标，点了跳这一期的回顾（月报档没有「日」，一律跳所属月份的月报）
    const monthKey = b => `${b.y}-${String(b.m).padStart(2, '0')}`;
    const rowHTML = (b, shortLabel) => {
        const st = sumOf(b.rows);
        const lbl = byDay ? `${b.m}月${b.d}日` : `${b.y}年${b.m}月`;
        const rev = reviewEntryHTML('month', monthKey(b), `看 ${monthKey(b)} 的月报`, 'reports');
        return `<tr class="bs-row${shortLabel ? ' bs-sub' : ''}" onclick="openBillStatsLedger(${b.y}, ${b.m}, ${byDay ? b.d : 'null'}, '${lbl}')">
            <td class="bs-label">${shortLabel || lbl}${rev}</td>
            <td>${money(st.inc)}</td>
            <td>${money(st.exp)}</td>
            <td>${money(st.net)}</td>
        </tr>`;
    };

    // "全部"视图（跨年）→ 按年份分组折叠；其余（年视图/月视图）直接平铺
    if (!byDay && range.period === 'all') {
        const years = [];
        const byYear = new Map();
        list.forEach(b => {
            if (!byYear.has(b.y)) { byYear.set(b.y, []); years.push(b.y); }
            byYear.get(b.y).push(b);
        });
        years.forEach(y => {
            const yb = byYear.get(y);
            const yst = sumOf(yb.flatMap(x => x.rows));
            const open = billYearExpanded.has(y);
            const yRev = reviewEntryHTML('year', String(y), `看 ${y} 年的年报`, 'reports');
            rows.push(`<tr class="bs-year${open ? ' open' : ' collapsed'}" data-year="${y}" onclick="toggleBillYear(${y})">
                <td class="bs-label"><span class="bs-caret">${open ? '▾' : '▸'}</span>${y} 年${yRev}</td>
                <td>${money(yst.inc, 'income')}</td>
                <td>${money(yst.exp, 'expense')}</td>
                <td>${money(yst.net)}</td>
            </tr>`);
            if (open) yb.forEach(b => rows.push(rowHTML(b, `${b.m}月`)));
        });
    } else {
        list.forEach(b => rows.push(rowHTML(b, null)));
    }
    body.innerHTML = rows.join('');
}

function openBillStatsLedger(y, m, d, label) {
    const { range } = getReportFiltered();
    const hit = state.transactions.filter(t => {
        if (!inRange(t.date, range)) return false;
        const dt = parseLocalDate(t.date);
        if (dt.getFullYear() !== y || dt.getMonth() + 1 !== m) return false;
        return d === null || dt.getDate() === d;
    });
    openLedger({ title: label, subtitle: `账单明细 · ${range.label}`, ids: [], txns: hit, bucket: null, ignoreMetric: true });
}

// ---- Reports: drill-down ----
const GRANULARITY_LABELS = { day: '按日', month: '按月', year: '按年' };
let drillRenderToken = 0;
let catLedgerTxns = [];
let catLedgerIds = [];
let catLedgerBucket = null;   // set when the ledger came from a trend point
let catLedgerIgnoreMetric = false;  // 账单统计的弹窗固定收支都显示

function defaultGranularity(period) {
    return period === 'all' ? 'year' : (period === 'year' ? 'month' : 'day');
}

function activeGranularity() {
    return state.reportGranularity || defaultGranularity(state.reportPeriod);
}

function granularityValue(d, gran) {
    if (gran === 'year') return d.getFullYear();
    if (gran === 'month') return d.getFullYear() * 100 + d.getMonth();
    return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

function granularityLabel(v, gran) {
    if (gran === 'year') return `${v}年`;
    if (gran === 'month') return `${Math.floor(v / 100)}年${(v % 100) + 1}月`;
    return `${Math.floor((v % 10000) / 100)}月${v % 100}日`;
}

// Time buckets for the trend chart. A fixed calendar frame is used for the
// month/year periods so empty days and months still show up.
function buildBuckets(txns, range, gran) {
    let values = [];
    if (gran === 'day' && range.period === 'month') {
        const days = getDaysInMonth(range.selYear, range.selMonth);
        for (let d = 1; d <= days; d++) values.push(range.selYear * 10000 + range.selMonth * 100 + d);
    } else if (gran === 'month' && range.period === 'year') {
        for (let m = 0; m < 12; m++) values.push(range.selYear * 100 + m);
    } else if (gran === 'year' && range.period === 'year') {
        values = [range.selYear];
    } else {
        values = [...new Set(txns.map(t => granularityValue(parseLocalDate(t.date), gran)))].sort((a, b) => a - b);
    }
    const map = new Map(values.map(v => [v, []]));
    txns.forEach(t => {
        const bucket = map.get(granularityValue(parseLocalDate(t.date), gran));
        if (bucket) bucket.push(t);
    });
    return values.map(v => ({ value: v, label: granularityLabel(v, gran), txns: map.get(v) || [] }));
}

function bucketTotal(txns, metric) {
    const inc = txns.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const exp = txns.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    return metric === 'income' ? inc : (metric === 'expense' ? exp : inc - exp);
}

// Category totals for the selected metric, plus the net/gross sums they add up to
function categoryTotals(txns, metric) {
    const type = metric === 'balance' ? null : metric;
    const totals = {};
    txns.forEach(t => {
        if (type && t.type !== type) return;
        const signed = (metric === 'balance' && t.type === 'expense') ? -t.amount : t.amount;
        totals[t.categoryId] = (totals[t.categoryId] || 0) + signed;
    });
    const entries = Object.entries(totals).map(([id, amount]) => ({ id, amount, signed: Math.abs(amount) }));
    const sums = {
        net: entries.reduce((s, e) => s + e.amount, 0),
        gross: entries.reduce((s, e) => s + e.signed, 0),
    };
    entries.sort((a, b) => b.signed - a.signed);
    return { entries, sums };
}

function updateReportToggleStates() {
    // 资产负债页复用了同样的类名，这里必须限定在 #view-reports 内
    document.querySelectorAll('#view-reports .report-card.clickable').forEach(card => {
        card.classList.toggle('active', card.dataset.metric === state.reportMetric);
    });
    document.querySelectorAll('#view-reports .chart-type-toggle .type-ico-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.chart === state.reportChartType);
    });
    document.querySelectorAll('#view-reports .gran-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.gran === activeGranularity());
    });
    const granWrap = document.getElementById('drillGranularity');
    if (granWrap) granWrap.classList.toggle('hidden', state.reportChartType === 'pie');
}

function setReportMetric(metric) {
    if (!METRIC_META[metric] || state.reportMetric === metric) return;
    state.reportMetric = metric;
    state.breakdownExpanded = false;
    renderDrillChart();
}

function setReportChartType(type) {
    if (state.reportChartType === type) return;
    state.reportChartType = type;
    renderDrillChart();
}

function setReportGranularity(gran) {
    if (state.reportGranularity === gran) return;
    state.reportGranularity = gran;
    renderDrillChart();
}

function showDrillEmpty(message) {
    const empty = document.getElementById('drillChartEmpty');
    const canvasWrap = document.getElementById('drillChart').parentElement;
    empty.textContent = message;
    empty.classList.remove('hidden');
    canvasWrap.classList.add('hidden');
    if (charts.drill) { charts.drill.destroy(); charts.drill = null; }
    updateReportToggleStates();
}

function hideDrillEmpty() {
    document.getElementById('drillChartEmpty').classList.add('hidden');
    document.getElementById('drillChart').parentElement.classList.remove('hidden');
}

function drillTitles(metric, chartType, gran, range) {
    const meta = METRIC_META[metric];
    document.getElementById('drillChartTitle').textContent =
        chartType === 'pie' ? `${meta.name}构成占比` : `${meta.name}走势`;
    const parts = [range.label];
    if (chartType !== 'pie') parts.push(GRANULARITY_LABELS[gran]);
    parts.push('点击图表可查看明细');
    document.getElementById('drillChartSubtitle').textContent = parts.join(' · ');
}

function renderDrillChart() {
    const { range, txns } = getReportFiltered();
    const metric = state.reportMetric;
    const chartType = state.reportChartType;
    const gran = activeGranularity();
    const total = bucketTotal(txns, metric);

    drillTitles(metric, chartType, gran, range);
    updateReportToggleStates();
    renderBreakdownList();

    if (total === 0) {
        showDrillEmpty(`${range.label}暂无${METRIC_META[metric].name}记录`);
        return;
    }
    hideDrillEmpty();

    // Wait a frame so the canvas has a laid-out size (the view may have just become visible)
    const token = ++drillRenderToken;
    requestAnimationFrame(() => {
        if (token !== drillRenderToken) return;
        const ctx = document.getElementById('drillChart');
        if (!ctx) return;
        bindChartTouchGuard(ctx);
        if (chartType === 'pie') renderDrillPie(ctx, txns, metric);
        else renderDrillTrend(ctx, txns, range, gran, metric, chartType);
    });
}

function chartPalette() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    return {
        isDark,
        text: isDark ? '#98989d' : '#6e6e73',
        grid: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
    };
}

// ==================== 图表：十字准星 + 左右拖动读数 ====================
// 需求（v1.39.77）：
//  · 鼠标在折线/柱状图上左右移动时，出现一条竖线标出"当前对着的是哪一期"，
//    并直接显示那一期的数值 —— 不用把指针精确停在那个 3px 的小圆点上（点多时圆点半径甚至是 0）。
//  · 手机上用手指左右拖动同样能读数；点一下某个点仍然打开明细。
// 分工（改的是 Chart.js 的两套"判定"，别混）：
//  ① interaction.mode='index' + intersect:false —— 提示框改成"取横向最近的一期"，
//     指针/手指只要在图上左右移动就跟着换数。这是 v3 起唯一的入口
//     （v3 把 tooltip.mode / tooltip.intersect 并进了 interaction，v4 只剩这一处）。
//     ⚠️ 靠 fallback 的话，hover 也会跟着变成 index —— 所以下面显式把 hover 写回 nearest。
//  ② hover.mode / hover.intersect 显式写回 nearest/true —— 图表自己的悬停与点击判定不变，
//     "点某个点看明细"的老行为一点没变。
//  ③ 竖线自己画（Chart.js 4 没有内置准星插件）。
//  ④ 触屏时手指正压着数据点，原生提示框会被挡住 → 另在图表左上角画一条读数。
function chartCrosshairPlugin(format) {
    return {
        id: 'chartCrosshair',
        afterDatasetsDraw(chart) {
            const tip = chart.tooltip;
            // 用提示框自己的"激活元素"取当前这一期 —— 它是按 index 模式算的（横向最近），
            // 正是我们要的那一期；图表自己的 _active 用的是 hover 模式（必须精确命中），不能用。
            const active = tip && typeof tip.getActiveElements === 'function' ? tip.getActiveElements() : [];
            if (!active || !active.length) return;
            const area = chart.chartArea;
            if (!area) return;
            const ctx = chart.ctx;
            const dark = document.documentElement.getAttribute('data-theme') === 'dark';

            // 竖线画在"当前这一期"上；多个数据集（分组柱状图）时取中间
            let x = 0, n = 0;
            active.forEach(a => {
                if (a.element && a.element.x != null) { x += a.element.x; n++; }
            });
            if (!n) return;
            x /= n;

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(x, area.top);
            ctx.lineTo(x, area.bottom);
            ctx.lineWidth = 1;
            ctx.strokeStyle = dark ? 'rgba(255,255,255,0.30)' : 'rgba(0,0,0,0.18)';
            ctx.stroke();

            // 触屏读数：手指压着的地方正是数据点，原生提示框被挡住 → 挪到图表左上角
            if (format && chart.canvas && chart.canvas.__pointerType === 'touch') {
                const entries = active.map(a => {
                    const ds = chart.data.datasets[a.datasetIndex] || {};
                    return {
                        datasetIndex: a.datasetIndex,
                        index: a.index,
                        raw: ds.data ? ds.data[a.index] : null,
                        label: (chart.data.labels || [])[a.index],
                        datasetLabel: ds.label,
                    };
                });
                const text = format(entries, chart);
                if (text) {
                    ctx.font = '600 12px -apple-system, "PingFang SC", sans-serif';
                    const tw = ctx.measureText(text).width;
                    const bw = Math.min(tw + 16, area.width - 8);
                    const bh = 22;
                    const bx = area.left + 4, by = area.top + 4;
                    ctx.fillStyle = dark ? 'rgba(40,40,44,0.94)' : 'rgba(255,255,255,0.95)';
                    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.10)';
                    ctx.lineWidth = 1;
                    ctx.beginPath();
                    ctx.rect(bx, by, bw, bh);
                    ctx.fill();
                    ctx.stroke();
                    ctx.fillStyle = dark ? '#f2f2f7' : '#1c1c1e';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(text, bx + 8, by + bh / 2 + 0.5, bw - 14);
                }
            }
            ctx.restore();
        },
    };
}


// 手机上：手指横向拖着看数，抬手后浏览器还会补一个 click，
// 那个 click 不能当成"点某个点看明细"，否则读着数就把明细弹出来了。
// 这里只负责在 canvas 上记一个"刚才拖过"的标记，由各图的 onClick 自己去判断要不要理它。
const __chartTouchState = new WeakMap();

function bindChartTouchGuard(canvas) {
    if (!canvas || canvas.dataset.touchGuard === '1') return;
    canvas.dataset.touchGuard = '1';
    const st = { moved: false, timer: null };
    __chartTouchState.set(canvas, st);
    let sx = 0, sy = 0;
    const mark = type => { if (canvas) canvas.__pointerType = type; };
    canvas.addEventListener('touchstart', e => {
        const t = e.touches && e.touches[0];
        if (!t) return;
        mark('touch');
        sx = t.clientX; sy = t.clientY;
        st.moved = false;
    }, { passive: true });
    canvas.addEventListener('touchmove', e => {
        const t = e.touches && e.touches[0];
        if (!t) return;
        mark('touch');
        if (Math.abs(t.clientX - sx) <= 8 && Math.abs(t.clientY - sy) <= 8) return;
        st.moved = true;
        // 标记留着给随后那个 click 消费；过一会儿没人消费就自己清掉，
        // 免得标记一直挂着、把下一次正常点击也吃掉。
        clearTimeout(st.timer);
        st.timer = setTimeout(() => { st.moved = false; }, 1500);
    }, { passive: true });
    canvas.addEventListener('mousemove', () => mark('mouse'), { passive: true });
}

// onClick 里统一用这个判断：刚才是在拖动看数（不是"点某个点"）就忽略这次点击。
function chartClickWasDrag(canvas) {
    const st = canvas && __chartTouchState.get(canvas);
    if (!st || !st.moved) return false;
    st.moved = false;
    clearTimeout(st.timer);
    return true;
}

function openBucketLedger(bucketIndex) {
    const { range, txns } = getReportFiltered();
    const bucket = buildBuckets(txns, range, activeGranularity())[bucketIndex];
    if (!bucket) return;
    const metric = state.reportMetric;
    const scoped = metric === 'balance' ? bucket.txns : bucket.txns.filter(t => t.type === metric);
    openLedger({
        title: bucket.label,
        subtitle: `${METRIC_META[metric].name}明细 · ${range.label}`,
        ids: [],
        bucket: bucket.value,
        txns: scoped,
    });
}

function renderDrillTrend(ctx, txns, range, gran, metric, chartType) {
    if (typeof Chart === 'undefined') { loadChartLib().then(() => renderDrillTrend(ctx, txns, range, gran, metric, chartType)).catch(() => {}); return; }
    if (charts.drill) { charts.drill.destroy(); charts.drill = null; }
    const legendBox = document.getElementById('pieLegend');
    if (legendBox) { legendBox.innerHTML = ''; legendBox.classList.add('hidden'); }
    const buckets = buildBuckets(txns, range, gran);
    const values = buckets.map(b => Math.round(bucketTotal(b.txns, metric) * 100) / 100);
    const palette = chartPalette();
    const meta = METRIC_META[metric];
    const accent = chartType === 'bar'
        ? values.map(v => (metric === 'balance' && v < 0) ? '#ff3b30' : meta.color)
        : meta.color;

    charts.drill = new Chart(ctx, {
        type: chartType,
        data: {
            labels: buckets.map(b => b.label),
            datasets: [{
                label: meta.name,
                data: values,
                borderColor: meta.color,
                backgroundColor: chartType === 'line' ? meta.light : accent,
                borderWidth: chartType === 'line' ? 2 : 0,
                fill: chartType === 'line',
                tension: 0.35,
                pointRadius: buckets.length > 20 ? 0 : 3,
                pointHoverRadius: 6,
                pointBackgroundColor: meta.color,
                borderRadius: 5,
                maxBarThickness: 44,
            }],
        },
        // 竖线准星 + 左右移动读数（v1.39.77）
        plugins: [chartCrosshairPlugin(entries => {
            const e0 = entries[0];
            if (!e0) return '';
            return `${e0.label}  ${meta.name} ${formatCurrency(e0.raw)}`;
        })],
        options: {
            ...chartReadOptions(),
            responsive: true,
            maintainAspectRatio: false,
            onClick: (evt, elements) => {
                // 刚在用手指横向拖着看数 → 抬手后补发的这次 click 不算数
                if (chartClickWasDrag(ctx)) return;
                if (elements && elements.length) openBucketLedger(elements[0].index);
            },
            onHover: (evt, elements) => {
                const target = evt.native && evt.native.target;
                if (target) target.style.cursor = (elements && elements.length) ? 'pointer' : 'default';
            },
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: (c) => `${meta.name}: ${formatCurrency(c.raw)}` } },
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: {
                        color: palette.text,
                        font: { size: 10, family: '-apple-system' },
                        maxRotation: 0,
                        autoSkip: true,
                        maxTicksLimit: gran === 'day' ? 12 : 14,
                    },
                },
                y: {
                    grid: { color: palette.grid },
                    ticks: { color: palette.text, font: { size: 10 }, callback: (v) => state.settings.currency + v },
                },
            },
        },
    });
}

// Draws "分类名 12.3%" beside each slice with a leader line (no extra plugin needed)
const pieLabelPlugin = {
    id: 'qwenPieLabels',
    afterDatasetsDraw(chart) {
        const arcs = chart.getDatasetMeta(0).data;
        if (!arcs.length) return;
        const cx = arcs[0].x;
        const cy = arcs[0].y;
        const r = arcs[0].outerRadius || 0;
        if (!r) return;

        const ctx = chart.ctx;
        const data = chart.data.datasets[0].data;
        const total = data.reduce((s, v) => s + Math.abs(v), 0);
        if (!total) return;
        const compact = chart.width < 520;

        ctx.save();
        ctx.font = `500 ${compact ? 10 : 11}px -apple-system, "PingFang SC", sans-serif`;
        ctx.textBaseline = 'middle';

        const sides = { right: [], left: [] };
        let drawn = 0;
        arcs.forEach((arc, i) => {
            const pct = (Math.abs(data[i]) / total) * 100;
            const mid = (arc.startAngle + arc.endAngle) / 2;
            const pctText = pct < 0.1 ? '不足0.1%' : `${pct.toFixed(1)}%`;
            sides[Math.cos(mid) < 0 ? 'left' : 'right'].push({
                color: arc.options.backgroundColor,
                mid,
                y: cy + Math.sin(mid) * r,
                full: `${chart.data.labels[i]} ${pctText}`,
                short: pctText,
                text: '',
            });
        });

        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        const textColor = isDark ? '#d1d1d6' : '#3a3a3c';
        const halo = isDark ? 'rgba(44,44,46,0.85)' : 'rgba(255,255,255,0.85)';

        ['right', 'left'].forEach(side => {
            const sign = side === 'right' ? 1 : -1;
            const items = sides[side];
            if (!items.length) return;
            const measure = t => ctx.measureText(t).width;
            const widestFull = items.reduce((w, it) => Math.max(w, measure(it.full)), 0);
            // narrow screens fall back to percentage-only labels so nothing is clipped
            const useFull = chart.width / 2 - widestFull - 22 >= r * 0.75;
            items.forEach(it => { it.text = useFull ? it.full : it.short; });
            const textW = items.reduce((w, it) => Math.max(w, measure(it.text)), 0);
            const labelR = Math.min(r + (compact ? 12 : 24), chart.width / 2 - textW - 20);
            if (labelR <= r * 0.7) return;
            const anchorX = cx + sign * (labelR + 10);
            // every slice gets a label, so the column is evenly spaced and the gap
            // shrinks to whatever the canvas height allows before lines are drawn
            const n = items.length;
            const gap = Math.max(10, Math.min(compact ? 14 : 16, (chart.height - 16) / n));
            const span = (n - 1) * gap;
            let startY = Math.max(8, Math.min(cy - span / 2, chart.height - 8 - span));
            items.sort((a, b) => a.y - b.y); // follow slice order top-to-bottom to avoid crossing lines
            items.forEach((it, i) => { it.y = startY + i * gap; });
            drawn += n;
            items.forEach(it => {
                const y = it.y;
                ctx.strokeStyle = it.color;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(cx + Math.cos(it.mid) * r, cy + Math.sin(it.mid) * r);
                ctx.lineTo(cx + sign * (labelR + 2), y);
                ctx.lineTo(anchorX - sign * 4, y);
                ctx.stroke();
                ctx.fillStyle = it.color;
                ctx.fillRect(sign > 0 ? anchorX : anchorX - 6, y - 3, 6, 6);
                ctx.textAlign = sign > 0 ? 'left' : 'right';
                const textX = sign > 0 ? anchorX + 10 : anchorX - 10;
                ctx.lineJoin = 'round';
                ctx.lineWidth = 4;
                ctx.strokeStyle = halo;
                ctx.strokeText(it.text, textX, y);
                ctx.fillStyle = textColor;
                ctx.fillText(it.text, textX, y);
            });
        });
        chart.$pieLabelCount = drawn;
        ctx.restore();
    },
};

const doughnutTotalPlugin = {
    id: 'qwenDoughnutTotal',
    afterDraw(chart) {
        const area = chart.chartArea;
        if (!area) return;
        const cx = (area.left + area.right) / 2;
        const cy = (area.top + area.bottom) / 2;
        const r = Math.min(area.right - area.left, area.bottom - area.top) / 2;
        if (!r) return;
        const text = chart.$centerText || {};
        const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        const { ctx } = chart;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isDark ? '#98989d' : '#8e8e93';
        ctx.font = '500 11px -apple-system, "PingFang SC", sans-serif';
        ctx.fillText(text.label || '', cx, cy - r * 0.24);
        ctx.fillStyle = isDark ? '#f5f5f7' : '#1d1d1f';
        ctx.font = `700 ${Math.max(12, Math.min(19, r * 0.28))}px -apple-system, "PingFang SC", sans-serif`;
        ctx.fillText(text.value || '', cx, cy + r * 0.1);
        ctx.restore();
    },
};

// Keep the top slices and merge the tail; 25 leaves room for a long tail of
// small categories while the adaptive label column still fits the canvas.
const PIE_MAX_SLICES = 25;
const PIE_OTHERS_COLOR = '#b2b2b7';

function topPieEntries(entries) {
    if (entries.length <= PIE_MAX_SLICES) return entries.map(e => ({ ...e, ids: [e.id] }));
    const top = entries.slice(0, PIE_MAX_SLICES).map(e => ({ ...e, ids: [e.id] }));
    const rest = entries.slice(PIE_MAX_SLICES);
    top.push({
        id: '__others__',
        ids: rest.map(e => e.id),
        name: `其余 ${rest.length} 项`,
        amount: rest.reduce((s, e) => s + e.amount, 0),
        signed: rest.reduce((s, e) => s + e.signed, 0),
    });
    return top;
}

function renderDrillPie(ctx, txns, metric) {
    if (typeof Chart === 'undefined') { loadChartLib().then(() => renderDrillPie(ctx, txns, metric)).catch(() => {}); return; }
    if (charts.drill) { charts.drill.destroy(); charts.drill = null; }
    const { entries: allEntries, sums } = categoryTotals(txns, metric);
    const entries = topPieEntries(allEntries);
    const labels = entries.map(e => e.name || getCategoryById(e.id)?.name || '未知分类');
    const data = entries.map(e => e.signed);
    const colors = entries.map(e => e.id === '__others__' ? PIE_OTHERS_COLOR : (getCategoryById(e.id)?.color || '#8e8e8e'));
    const gross = sums.gross;

    // leave room beside the ring for the leader-line labels on phones
    const narrow = (ctx.parentElement ? ctx.parentElement.clientWidth : 999) < 520;
    charts.drill = new Chart(ctx, {
        type: 'doughnut',
        data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 0, hoverOffset: 10, radius: narrow ? '78%' : '100%' }]},
        plugins: [pieLabelPlugin, doughnutTotalPlugin],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '52%',
            layout: { padding: { left: 28, right: 28, top: 10, bottom: 10 } },
            onClick: (evt, elements) => {
                if (!elements || !elements.length) return;
                const entry = entries[elements[0].index];
                if (entry) openLedgerForEntries(entry);
            },
            onHover: (evt, elements) => {
                const target = evt.native && evt.native.target;
                if (target) target.style.cursor = (elements && elements.length) ? 'pointer' : 'default';
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (c) => {
                            const pct = gross ? ((c.raw / gross) * 100).toFixed(1) : '0.0';
                            const value = metric === 'balance' ? entries[c.dataIndex].amount : c.raw;
                            return `${c.label}: ${formatCurrency(value)} (${pct}%)`;
                        },
                    },
                },
            },
        },
    });
    charts.drill.$centerText = { label: '', value: '' };
    renderPieLegend(entries, gross, metric);
}

// Colour-key list under the doughnut: the canvas labels drop to percent-only on
// narrow screens, so the category names live here instead
function renderPieLegend(entries, gross, metric) {
    const box = document.getElementById('pieLegend');
    if (!box) return;
    if (!entries || entries.length === 0 || gross <= 0) {
        box.innerHTML = '';
        pieLegendEntries = [];
        box.classList.add('hidden');
        return;
    }
    pieLegendEntries = entries;
    box.innerHTML = entries.map((e, i) => {
        const cat = e.id === '__others__' ? null : getCategoryById(e.id);
        const color = e.id === '__others__' ? PIE_OTHERS_COLOR : (cat?.color || '#8e8e8e');
        const name = cat?.name || e.name || '未知分类';
        const pct = ((e.signed / gross) * 100).toFixed(1);
        return `<div class="pie-legend-item" onclick="openPieLegendEntry(${i})">
            <span class="pl-dot" style="background:${_esc(color)}"></span>
            <span class="pl-name">${_esc(name)}</span>
            <span class="pl-pct">${pct}%</span>
        </div>`;
    }).join('');
    box.classList.remove('hidden');
}

let pieLegendEntries = [];

function openPieLegendEntry(i) {
    const entry = pieLegendEntries[i];
    if (entry) openLedgerForEntries(entry);
}

function renderBreakdownList() {
    const container = document.getElementById('drillBreakdownList');
    if (!container) return;
    const { range, txns } = getReportFiltered();
    const metric = state.reportMetric;
    const hint = document.getElementById('drillBreakdownHint');
    document.getElementById('drillBreakdownTitle').textContent = `${METRIC_META[metric].name}分类明细`;

    const { entries, sums } = categoryTotals(txns, metric);
    if (entries.length === 0) {
        hint.textContent = '点击分类查看每笔流水';
        container.innerHTML = `<div class="breakdown-empty">${range.label}暂无${METRIC_META[metric].name}记录</div>`;
        return;
    }
    // 结余按净额的占比展示，收入/支出按流水总额的占比展示
    const denominator = metric === 'balance' ? sums.net : sums.gross;
    hint.textContent = metric === 'balance' ? '占比 = 该分类净额 ÷ 净结余' : '点击分类查看每笔流水';
    const top = entries[0].signed || 1;
    // 默认只列前 10 个分类，其余折叠，点「展开」看全部
    const COLLAPSED = 10;
    const shown = state.breakdownExpanded ? entries : entries.slice(0, COLLAPSED);
    const hiddenCount = entries.length - shown.length;
    const rows = shown.map((e, i) => {
        const cat = getCategoryById(e.id);
        const color = cat?.color || '#8e8e8e';
        const pct = denominator ? ((metric === 'balance' ? e.amount : e.signed) / denominator) * 100 : 0;
        const sign = metric === 'balance' && e.amount < 0 ? '-' : '';
        return `
            <div class="breakdown-item" onclick="openLedgerForCategory('${e.id}')">
                <div class="breakdown-icon" style="background:${color}22;color:${color}">
                    <i class="fa-solid ${cat?.icon || 'fa-ellipsis'}"></i>
                </div>
                <div class="breakdown-main">
                    <div class="breakdown-head">
                        <span class="breakdown-name">${cat?.name || '未知分类'}<span class="breakdown-rank">${i + 1}</span></span>
                        <span class="breakdown-amount">${sign}${formatCurrency(Math.abs(e.amount))}<em>${pct.toFixed(1)}%</em></span>
                    </div>
                    <div class="breakdown-bar"><div class="breakdown-fill" style="width:${Math.max(3, (e.signed / top) * 100)}%;background:${color}"></div></div>
                </div>
                <i class="fa-solid fa-chevron-right breakdown-arrow"></i>
            </div>`;
    }).join('');
    let toggle = '';
    if (entries.length > COLLAPSED) {
        toggle = state.breakdownExpanded
            ? `<button class="breakdown-toggle" onclick="toggleBreakdown()"><i class="fa-solid fa-chevron-up"></i> 收起</button>`
            : `<button class="breakdown-toggle" onclick="toggleBreakdown()"><i class="fa-solid fa-chevron-down"></i> 展开其余 ${hiddenCount} 个分类</button>`;
    }
    container.innerHTML = rows + toggle;
}

function toggleBreakdown() {
    state.breakdownExpanded = !state.breakdownExpanded;
    renderBreakdownList();
}

// ---- Reports: ledger modal (category / trend bucket) ----
function openLedgerForCategory(categoryId) {
    openLedgerForEntries({ id: categoryId, ids: [categoryId] });
}

function openLedgerForEntries(entry) {
    const { range, txns } = getReportFiltered();
    const metric = state.reportMetric;
    const ids = entry.ids || [entry.id];
    const cat = ids.length === 1 ? getCategoryById(ids[0]) : null;
    openLedger({
        title: cat?.name || entry.name || '其他分类',
        subtitle: `${range.label} · ${METRIC_META[metric].name}`,
        ids,
        txns: ledgerScope(txns, ids, metric),
    });
}

function ledgerScope(txns, ids, metric) {
    const set = new Set(ids || []);
    return txns.filter(t => {
        if (set.size && !set.has(t.categoryId)) return false;
        return metric === 'balance' || t.type === metric;
    });
}

function openLedger({ title, subtitle, ids, txns, bucket = null, ignoreMetric = false }) {
    catLedgerTxns = txns;
    catLedgerIds = ids || [];
    catLedgerBucket = bucket;
    catLedgerIgnoreMetric = ignoreMetric;
    const single = catLedgerIds.length === 1 ? getCategoryById(catLedgerIds[0]) : null;
    const color = single?.color || 'var(--accent)';
    const iconEl = document.getElementById('catTxnIcon');
    iconEl.style.background = single ? `${color}22` : 'var(--accent-light)';
    iconEl.style.color = color;
    iconEl.innerHTML = `<i class="fa-solid ${single?.icon || 'fa-list-ul'}"></i>`;
    document.getElementById('catTxnTitle').textContent = title;
    document.getElementById('catTxnSubtitle').textContent = subtitle;
    renderCategoryLedger();
    document.getElementById('categoryTxnModal').classList.remove('hidden');
    raiseOverlay('categoryTxnModal');
}

function renderCategoryLedger() {
    const list = document.getElementById('catTxnList');
    const empty = document.getElementById('catTxnEmpty');
    const sorted = [...catLedgerTxns].sort((a, b) => parseLocalDate(b.date) - parseLocalDate(a.date) || (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    const income = sorted.filter(t => t.type === 'income').reduce((s, t) => s + t.amount, 0);
    const expense = sorted.filter(t => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
    const summary = document.getElementById('catTxnSummary');

    if (sorted.length === 0) {
        list.innerHTML = '';
        summary.innerHTML = '<span class="cat-txn-summary-item">暂无记录</span>';
        empty.classList.remove('hidden');
        return;
    }
    empty.classList.add('hidden');
    const parts = [`<span class="cat-txn-summary-item">共 <b>${sorted.length}</b> 笔</span>`];
    const single = catLedgerIds.length === 1 ? getCategoryById(catLedgerIds[0]) : null;
    if (single) {
        parts.push(`<span class="cat-txn-summary-item ${single.type}">${single.type === 'income' ? '收入' : '支出'}合计 <b>${formatCurrency(single.type === 'income' ? income : expense)}</b></span>`);
    } else {
        parts.push(`<span class="cat-txn-summary-item income">收入 <b>${formatCurrency(income)}</b></span>`,
            `<span class="cat-txn-summary-item expense">支出 <b>${formatCurrency(expense)}</b></span>`);
    }
    summary.innerHTML = parts.join('');
    list.innerHTML = transactionGroupsHTML(sorted, null);
}

function closeCategoryTxnModal() {
    document.getElementById('categoryTxnModal').classList.add('hidden');
    catLedgerTxns = [];
    catLedgerIds = [];
    catLedgerBucket = null;
}

// Keep an open ledger in sync after add / edit / delete
function refreshCategoryLedger() {
    const modal = document.getElementById('categoryTxnModal');
    if (modal.classList.contains('hidden')) return;
    const { txns } = getReportFiltered();
    if (catLedgerBucket !== null) {
        const gran = activeGranularity();
        const inBucket = t => granularityValue(parseLocalDate(t.date), gran) === catLedgerBucket;
        catLedgerTxns = txns.filter(t => inBucket(t) && (state.reportMetric === 'balance' || t.type === state.reportMetric));
    } else {
        catLedgerTxns = ledgerScope(txns, catLedgerIds, catLedgerIgnoreMetric ? 'balance' : state.reportMetric);
    }
    renderCategoryLedger();
}

function initReportDrillListeners() {
    document.querySelectorAll('#view-reports .report-card.clickable').forEach(card => {
        card.addEventListener('click', () => setReportMetric(card.dataset.metric));
    });
    document.querySelectorAll('#view-reports .chart-type-toggle .type-ico-btn').forEach(btn => {
        btn.addEventListener('click', () => setReportChartType(btn.dataset.chart));
    });
    document.querySelectorAll('#view-reports .gran-btn').forEach(btn => {
        btn.addEventListener('click', () => setReportGranularity(btn.dataset.gran));
    });
}

// ---- Budget ----
function renderBudget() {
    const monthKey = getCurrentMonthKey();
    const monthExpenses = state.transactions.filter(t => t.type === 'expense' && getMonthKey(t.date) === monthKey);

    const totalBudget = state.budgets.reduce((s, b) => s + b.amount, 0);
    const totalSpent = state.budgets.reduce((s, b) => {
        const spent = monthExpenses.filter(t => t.categoryId === b.categoryId).reduce((s2, t) => s2 + t.amount, 0);
        return s + spent;   // B03 修复：顶部"已使用"显示真实花费，不再用 Math.min 封顶（超支也要算进去）
    }, 0);

    document.getElementById('totalBudget').textContent = formatCurrency(totalBudget);
    document.getElementById('totalSpent').textContent = formatCurrency(totalSpent);
    // B03 修复：超支时把"已使用"标红并提示超支金额，和明细卡片保持一致
    const _spentEl = document.getElementById('totalSpent');
    if (_spentEl) {
        if (totalSpent > totalBudget) { _spentEl.style.color = '#ff3b30'; _spentEl.title = `超支 ${formatCurrency(totalSpent - totalBudget)}`; }
        else { _spentEl.style.color = ''; _spentEl.title = ''; }
    }

    const totalPct = totalBudget > 0 ? Math.min((totalSpent / totalBudget) * 100, 100) : 0;
    const fillEl = document.getElementById('totalProgress');
    fillEl.style.width = totalPct + '%';
    fillEl.style.background = totalPct > 90 ? '#ff3b30' : totalPct > 70 ? '#ff9500' : '#007aff';

    const container = document.getElementById('budgetList');
    const empty = document.getElementById('emptyBudget');

    if (state.budgets.length === 0) {
        container.innerHTML = '';
        empty.classList.remove('hidden');
        return;
    }

    empty.classList.add('hidden');
    container.innerHTML = state.budgets.map(b => {
        const cat = getCategoryById(b.categoryId);
        const spent = monthExpenses.filter(t => t.categoryId === b.categoryId).reduce((s, t) => s + t.amount, 0);
        const pct = b.amount > 0 ? Math.round((spent / b.amount) * 100) : 0;
        const overflow = pct > 100;
        const barColor = overflow ? '#ff3b30' : pct > 80 ? '#ff9500' : cat?.color || '#007aff';
        const barWidth = Math.min(pct, 100);

        return `
            <div class="budget-item">
                <div class="budget-item-icon" style="background:${cat?.color || '#636e72'}22;color:${cat?.color || '#636e72'}">
                    <i class="fa-solid ${cat?.icon || 'fa-wallet'}"></i>
                </div>
                <div class="budget-item-info">
                    <div class="budget-item-name">${cat?.name || '未知'}</div>
                    <div class="budget-item-detail">${formatCurrency(spent)} / ${formatCurrency(b.amount)}</div>
                    <div class="budget-item-bar">
                        <div class="budget-item-fill" style="width:${barWidth}%;background:${barColor}"></div>
                    </div>
                </div>
                <div class="budget-item-actions">
                    <span class="budget-item-percent" style="color:${overflow ? 'var(--expense-text)' : 'var(--text-primary)'}">${pct}%</span>
                    <button class="budget-delete" onclick="deleteBudget('${b.id}')"><i class="fa-solid fa-trash"></i></button>
                </div>
            </div>
        `;
    }).join('');
}

function openBudgetModal() {
    const select = document.getElementById('budgetCategorySelect');
    const expenseCats = state.categories.filter(c => c.type === 'expense');
    select.innerHTML = expenseCats.map(c => `<option value="${_esc(c.id)}">${_esc(c.name)}</option>`).join('');
    document.getElementById('budgetAmountInput').value = '';
    document.getElementById('budgetModal').classList.remove('hidden');
    raiseOverlay('budgetModal');
}

function closeBudgetModal() {
    document.getElementById('budgetModal').classList.add('hidden');
}

function saveBudget() {
    const categoryId = document.getElementById('budgetCategorySelect').value;
    const amount = parseFloat(document.getElementById('budgetAmountInput').value);

    if (!categoryId) { showToast('请选择分类', 'error'); return; }
    if (!amount || amount <= 0) { showToast('请输入有效金额', 'error'); return; }

    const existing = state.budgets.find(b => b.categoryId === categoryId);
    if (existing) {
        existing.amount = amount;
        existing.updatedAt = Date.now();   // v1.41.74：不写时间戳就永远是"旧的"，同步时会被盖回去
    } else {
        state.budgets.push({ id: uid(), categoryId, amount, updatedAt: Date.now() });
    }

    saveState();
    closeBudgetModal();
    renderBudget();
    showToast('预算已设置', 'success');
}

function deleteBudget(id) {
    const row = state.budgets.find(b => b.id === id);
    addTombstone('budgets', id);
    state.budgets = state.budgets.filter(b => b.id !== id);
    saveState();
    renderBudget();
    const label = row ? `「${((getCategoryById(row.categoryId) || {}).name) || '分类'}」预算` : '预算';
    if (row && pushUndo(label, { budgets: [row] })) showUndoToast(label);
    else showToast('预算已删除', 'success');
}

// ---- Categories ----
function renderCategories() {
    const expenseContainer = document.getElementById('expenseCategories');
    const incomeContainer = document.getElementById('incomeCategories');

    const expenseCats = state.categories.filter(c => c.type === 'expense');
    const incomeCats = state.categories.filter(c => c.type === 'income');

    const catCardHTML = (c) => {
        const count = state.transactions.filter(t => t.categoryId === c.id).length;
        return `
            <div class="category-card" data-id="${c.id}" data-type="${c.type}" draggable="true" title="按住拖动可调整顺序；点一下可改 / 删">
                <div class="category-card-icon" style="background:${c.color}22;color:${c.color}">
                    <i class="fa-solid ${c.icon}"></i>
                </div>
                <div>
                    <div class="category-card-name">${_esc(c.name)}</div>
                    <div class="category-card-count">${count} 笔交易</div>
                </div>
            </div>
        `;
    };

    expenseContainer.innerHTML = expenseCats.map(catCardHTML).join('');
    incomeContainer.innerHTML = incomeCats.map(catCardHTML).join('');
    renderPaymentMethodsManage();
}

// v1.41.53：同一个弹窗三种用途 —— 新建分类 / 编辑分类 / 编辑支付方式。
// 后两种都把「类型」整排收起来：分类改成别的类型会把旧交易的归属弄乱，
// 支付方式更不能变成分类。标题里直接写清楚当前是哪一类。
let catEditingPaymentName = null;

function openCategoryModal(id, paymentName) {
    const modal = document.getElementById('categoryModal');
    const title = document.getElementById('categoryModalTitle');
    const toggle = document.querySelector('#categoryModal .type-toggle');
    const pmTypeBtn = document.querySelector('#categoryModal .type-btn[data-cat-type="payment"]');
    catEditingPaymentName = null;

    if (paymentName) {
        // 编辑已有支付方式：名字、图标、颜色都从这个弹窗改
        if (!state.paymentMethods.includes(paymentName)) return;
        catEditingPaymentName = paymentName;
        state.editingCategoryId = null;
        state.selectedCategoryType = 'payment';
        const st = state.pmStyles && state.pmStyles[paymentName];
        state.selectedIcon = (st && st.icon) || paymentIconFor(paymentName);
        state.selectedColor = (st && st.color) || CAT_TYPE_DEFAULTS.payment.color;
        document.getElementById('catNameInput').value = paymentName;
        title.textContent = '编辑支付方式';
    } else if (id) {
        state.editingCategoryId = id;
        const c = state.categories.find(x => x.id === id);
        if (!c) return;
        // 锁死类型：支出就一直是支出，收入就一直是收入
        state.selectedCategoryType = (c.type === 'income') ? 'income' : 'expense';
        state.selectedIcon = c.icon;
        state.selectedColor = c.color;
        document.getElementById('catNameInput').value = c.name;
        title.textContent = state.selectedCategoryType === 'income' ? '编辑收入分类' : '编辑支出分类';
    } else {
        state.editingCategoryId = null;
        title.textContent = '新建分类';
        state.selectedCategoryType = 'expense';
        state.selectedIcon = CAT_TYPE_DEFAULTS.expense.icon;
        state.selectedColor = CAT_TYPE_DEFAULTS.expense.color;
        document.getElementById('catNameInput').value = '';
    }

    // 编辑时整排类型按钮收起并禁用（双保险，程序触发 click 也换不了类型）
    const editing = !!id || !!paymentName;
    if (toggle) toggle.style.display = editing ? 'none' : '';
    if (pmTypeBtn) pmTypeBtn.style.display = editing ? 'none' : '';
    document.querySelectorAll('#categoryModal .type-btn').forEach(btn => {
        btn.disabled = editing;
        btn.classList.toggle('active', btn.dataset.catType === state.selectedCategoryType);
    });

    renderIconPicker();
    renderColorPicker();
    modal.classList.remove('hidden');
    raiseOverlay(modal);
}

function closeCategoryModal() {
    document.getElementById('categoryModal').classList.add('hidden');
    state.editingCategoryId = null;
    catEditingPaymentName = null;
}

function renderIconPicker() {
    const container = document.getElementById('iconPicker');
    // v1.41.52：按当前类型选整套图标；编辑旧分类时若原图标不在新集合里，临时补进来保持选中态
    const opts = iconOptionsFor(state.selectedCategoryType).slice();
    if (state.selectedIcon && opts.indexOf(state.selectedIcon) < 0) opts.unshift(state.selectedIcon);
    container.innerHTML = opts.map(icon => {
        // v1.41.53：微信/支付宝这类品牌图标自带 "fa-brands ..."，再硬拼 fa-solid 会串字体族
        const cls = String(icon).indexOf(' ') > 0 ? icon : 'fa-solid ' + icon;
        return `
        <div class="icon-pick-item ${icon === state.selectedIcon ? 'selected' : ''}"
             onclick="selectIcon('${icon}')">
            <i class="${cls}"></i>
        </div>
    `;
    }).join('');
}

function renderColorPicker() {
    const container = document.getElementById('colorPicker');
    container.innerHTML = COLOR_OPTIONS.map(color => `
        <div class="color-pick-item ${color === state.selectedColor ? 'selected' : ''}"
             style="background:${color}"
             onclick="selectColor('${color}')"></div>
    `).join('');
}

function selectIcon(icon) {
    state.selectedIcon = icon;
    renderIconPicker();
}

function selectColor(color) {
    state.selectedColor = color;
    renderColorPicker();
}

function saveCategory() {
    const name = document.getElementById('catNameInput').value.trim();
    if (!name) { showToast('请输入分类名称', 'error'); return; }

    // v1.41.53：编辑支付方式 —— 名字用同一套改名搬迁逻辑（不弹 prompt），
    // 再把这次挑的图标 / 颜色写回样式表；分类一条都不碰。
    if (catEditingPaymentName) {
        const oldName = catEditingPaymentName;
        if (!state.paymentMethods.includes(oldName)) { showToast('该支付方式已不存在', 'error'); return; }
        if (name !== oldName && state.paymentMethods.includes(name)) { showToast('已存在同名支付方式', 'error'); return; }
        renamePaymentMethod(oldName, name, true);   // 只搬数据，不弹 prompt、不抢着报一次 toast
        if (!state.pmStyles || typeof state.pmStyles !== 'object') state.pmStyles = {};
        state.pmStyles[name] = { icon: state.selectedIcon, color: state.selectedColor, updatedAt: Date.now() };
        saveState();
        closeCategoryModal();
        renderPaymentMethodsManage();
        try { renderPaymentOptions(); updatePaymentIconBadge(); } catch (_) {}
        showToast(`支付方式「${name}」已更新`, 'success');
        return;
    }

    // v1.41.52：类型选「支付方式」时写进支付方式清单（名字仍是身份），
    // 图标和颜色另存对照表，不碰交易里的 paymentMethod 字段。
    if (state.selectedCategoryType === 'payment' && !state.editingCategoryId) {
        if (state.paymentMethods.includes(name)) { showToast('该支付方式已存在', 'error'); return; }
        state.paymentMethods.push(name);
        state.pmAddedAt[name] = Date.now();
        state.pmStyles[name] = { icon: state.selectedIcon, color: state.selectedColor, updatedAt: Date.now() };
        saveState();
        closeCategoryModal();
        renderPaymentMethodsManage();
        try { renderPaymentOptions(); } catch (_) {}
        showToast(`支付方式「${name}」已添加`, 'success');
        return;
    }

    if (state.editingCategoryId) {
        const c = state.categories.find(x => x.id === state.editingCategoryId);
        if (c) {
            c.name = name;
            c.icon = state.selectedIcon;
            c.color = state.selectedColor;
            // v1.41.53：类型锁死，不再从弹窗的 selectedCategoryType 回写 c.type
            // v1.41.74：必须写 updatedAt。同步指纹只认 id:updatedAt，不写的话这次改名
            // 不进指纹（被当成"内容没变"跳过上传），合并时还会被远端旧值无条件盖回去。
            c.updatedAt = Date.now();
        }
        showToast('分类已更新', 'success');
    } else {
        state.categories.push({
            id: 'c_' + uid(),
            name,
            icon: state.selectedIcon,
            color: state.selectedColor,
            type: state.selectedCategoryType,
            updatedAt: Date.now(),   // v1.41.74：新建同样要带时间戳，否则上面那条永远不成立
        });
        showToast('分类已创建', 'success');
    }

    saveState();
    closeCategoryModal();
    renderCategories();
}

// 拖拽把分类 fromId 放到 toId 的位置（只在同一类型收入/支出内部重排）。
// 与「月度盘点」「账户管理」用同一套拖拽观感。
function reorderCategory(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const fromCat = state.categories.find(c => c.id === fromId);
    const toCat = state.categories.find(c => c.id === toId);
    if (!fromCat || !toCat || fromCat.type !== toCat.type) return;
    const type = fromCat.type;
    const ids = state.categories.filter(c => c.type === type).map(c => c.id);
    const fromIdx = ids.indexOf(fromId);
    const toIdx = ids.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    ids.splice(fromIdx, 1);
    ids.splice(toIdx, 0, fromId);
    const byId = {};
    state.categories.forEach(c => { byId[c.id] = c; });
    let k = 0;
    state.categories = state.categories.map(c => c.type === type ? byId[ids[k++]] : c);
    saveState();
    renderCategories();
    showToast('分类顺序已更新', 'success');
}

function deleteCategory(id) {
    const cat = state.categories.find(c => c.id === id);
    if (!cat) return;
    const count = state.transactions.filter(t => t.categoryId === id).length;
    const goneBudgets = state.budgets.filter(b => b.categoryId === id);
    if (count > 0) {
        // v1.41.77：和删账户同一套。以前只弹一句 toast「无法删除」，用户不知道该去哪儿处理；
        // 现在给一个带直达按钮的弹窗（账户那边一直是这么做的）。
        showDeleteGuard({
            title: `「${cat.name}」下还有 ${count} 笔交易，删不掉`,
            sub: '把这些交易改成别的分类（或删掉），这个分类就能删了。'
                + (goneBudgets.length ? `\n注意：这个分类还挂着 ${goneBudgets.length} 条预算，删分类时会一起删掉。` : ''),
            rows: [{ k: '交易记录', v: count + ' 笔' }]
                .concat(goneBudgets.length ? [{ k: '预算条目（删分类时一起删）', v: goneBudgets.length + ' 条' }] : []),
            actions: [{ label: '去看这些交易', fn: () => { switchView('reports'); openLedgerForCategory(id); } }],
        });
        return;
    }
    const sameTypeCount = state.categories.filter(c => c.type === cat.type).length;
    if (sameTypeCount <= 1) {
        showToast(cat.type === 'income' ? '至少保留一个收入分类' : '至少保留一个支出分类', 'error');
        return;
    }
    // v1.41.77：确认框要说清连带删掉的预算。以前只说"确定删除分类吗"，
    // 实际却把它的预算一起删了 —— 用户是按"只删一个分类"点的确定。
    if (!confirm(`确定删除分类「${cat.name}」吗？`
        + (goneBudgets.length ? `\n\n它的 ${goneBudgets.length} 条预算会一起删掉。` : '')
        + '\n删除后 8 秒内可以撤销。')) return;
    addTombstone('categories', id);
    goneBudgets.forEach(b => addTombstone('budgets', b.id));
    state.categories = state.categories.filter(c => c.id !== id);
    state.budgets = state.budgets.filter(b => b.categoryId !== id);
    saveState();
    renderCategories();
    if (pushUndo(`分类「${cat.name}」`, { categories: [cat], budgets: goneBudgets })) showUndoToast(`分类「${cat.name}」`);
    else showToast('分类已删除', 'success');
}

// ---- Category action sheet (tap) & drag-to-reorder (long press) ----
let catSheetId = null;
let catDrag = null;          // active drag session
let catPress = null;         // pending long press
let catSuppressClick = false;

function openCatActionSheet(id, x, y) {
    const c = state.categories.find(x => x.id === id);
    if (!c) return;
    catSheetId = id;
    const icon = document.getElementById('catSheetIcon');
    icon.style.background = c.color + '22';
    icon.style.color = c.color;
    icon.innerHTML = `<i class="fa-solid ${c.icon}"></i>`;
    document.getElementById('catSheetTitle').textContent = c.name;
    const sheet = document.getElementById('catActionSheet');
    sheet.classList.remove('hidden');
    placeSheetAt(sheet, x, y);
    raiseOverlay('catActionSheet');
}

function closeCatActionSheet() {
    document.getElementById('catActionSheet').classList.add('hidden');
    catSheetId = null;
}

function catSheetEdit() {
    const id = catSheetId;
    closeCatActionSheet();
    if (id) openCategoryModal(id);
}

function catSheetDelete() {
    const id = catSheetId;
    closeCatActionSheet();
    if (id) deleteCategory(id);
}

function catCardFromEvent(e) {
    let el = e.target;
    while (el && el !== document) {
        if (el.classList && el.classList.contains('category-card') && el.dataset && el.dataset.id) return el;
        el = el.parentElement;
    }
    return null;
}

function onCatListClick(e) {
    if (catSuppressClick) { catSuppressClick = false; return; }
    const card = catCardFromEvent(e);
    if (card) openCatActionSheet(card.dataset.id, e.clientX, e.clientY);
}

// Long press = 450ms hold without moving
const CAT_PRESS_MS = 450;
const CAT_MOVE_TOLERANCE = 10;

function onCatTouchStart(e) {
    if (catDrag) return;
    const card = catCardFromEvent(e);
    if (!card) return;
    const t = e.touches[0];
    catPress = { card, x: t.clientX, y: t.clientY, timer: null };
    catPress.timer = setTimeout(() => startCatDrag(t.clientX, t.clientY), CAT_PRESS_MS);
}

function onCatTouchMove(e) {
    if (catDrag) {
        e.preventDefault();
        const t = e.touches[0];
        moveCatDrag(t.clientX, t.clientY);
        return;
    }
    if (!catPress) return;
    const t = e.touches[0];
    if (Math.abs(t.clientX - catPress.x) > CAT_MOVE_TOLERANCE ||
        Math.abs(t.clientY - catPress.y) > CAT_MOVE_TOLERANCE) {
        clearTimeout(catPress.timer);
        catPress = null;
    }
}

function onCatTouchEnd() {
    if (catDrag) { endCatDrag(); return; }
    if (catPress) { clearTimeout(catPress.timer); catPress = null; }
}

// v1.41.77：来电、切后台、系统手势打断时浏览器发的是 touchcancel，不是 touchend。
// 以前两者共用一个处理函数 —— 拖到一半被系统打断，顺序照样按落点写进了账本。
function onCatTouchCancel() {
    if (catDrag) { endCatDrag(false); return; }
    if (catPress) { clearTimeout(catPress.timer); catPress = null; }
}

function startCatDrag(clientX, clientY) {
    if (!catPress) return;
    const card = catPress.card;
    catPress = null;
    const list = card.parentElement;
    if (!list) return;
    const rect = card.getBoundingClientRect();

    // Floating clone that follows the finger / cursor
    const ghost = card.cloneNode(true);
    ghost.classList.add('cat-drag-ghost');
    ghost.style.width = rect.width + 'px';
    ghost.style.left = rect.left + 'px';
    ghost.style.top = rect.top + 'px';
    document.body.appendChild(ghost);

    // Placeholder marks the drop slot in the list
    const placeholder = document.createElement('div');
    placeholder.className = 'cat-drag-placeholder';
    placeholder.style.height = rect.height + 'px';
    list.insertBefore(placeholder, card);
    card.style.display = 'none';

    catDrag = {
        id: card.dataset.id,
        type: card.dataset.type,
        list,
        ghost,
        placeholder,
        offX: clientX - rect.left,
        offY: clientY - rect.top
    };
    document.body.classList.add('cat-dragging');
    try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) { /* ignore */ }
}

function moveCatDrag(x, y) {
    if (!catDrag) return;
    catDrag.ghost.style.left = (x - catDrag.offX) + 'px';
    catDrag.ghost.style.top = (y - catDrag.offY) + 'px';

    // Move placeholder to the slot under the finger (same list only)
    const cards = Array.from(catDrag.list.querySelectorAll('.category-card'))
        .filter(el => el.dataset.id !== catDrag.id);
    for (const el of cards) {
        const r = el.getBoundingClientRect();
        if (y < r.top + r.height / 2) {
            catDrag.list.insertBefore(catDrag.placeholder, el);
            return;
        }
    }
    catDrag.list.appendChild(catDrag.placeholder);
}

function endCatDrag(commit = true) {
    if (!catDrag) return;
    const { id, type, list, ghost, placeholder } = catDrag;

    // v1.41.77：被系统打断（touchcancel）时只收拾现场，不按当前落点落盘
    if (!commit) {
        if (ghost && ghost.remove) ghost.remove();
        if (placeholder && placeholder.remove) placeholder.remove();
        document.body.classList.remove('cat-dragging');
        if (list) {
            list.classList.remove('cat-drag-active');
            list.querySelectorAll('.category-card').forEach(c => c.classList.remove('dragging'));
        }
        catDrag = null;
        return;
    }

    // Which card comes right after the drop slot? (skip the hidden source card)
    let nextEl = placeholder.nextElementSibling;
    if (nextEl && nextEl.dataset && nextEl.dataset.id === id) nextEl = nextEl.nextElementSibling;
    const nextId = (nextEl && nextEl.dataset && nextEl.dataset.id) ? nextEl.dataset.id : null;

    ghost.remove();
    placeholder.remove();
    document.body.classList.remove('cat-dragging');

    // Rebuild the order of this type's categories
    const ids = state.categories.filter(c => c.type === type).map(c => c.id);
    const newIds = ids.filter(i => i !== id);
    let insertAt = newIds.length;
    if (nextId) {
        const idx = newIds.indexOf(nextId);
        if (idx !== -1) insertAt = idx;
    }
    newIds.splice(insertAt, 0, id);

    const byId = {};
    state.categories.forEach(c => { byId[c.id] = c; });
    let k = 0;
    state.categories = state.categories.map(c => c.type === type ? byId[newIds[k++]] : c);

    catDrag = null;
    catSuppressClick = true; // swallow the click that follows pointerup
    // v1.41.77：万一这次没跟出 click（touchmove 调过 preventDefault 时浏览器就可能不发），
    // 这个标记会一直挂着，把用户下一次真实的点击吃掉。给个上限，只吞紧随其后的那一下。
    setTimeout(() => { catSuppressClick = false; }, 500);
    saveState();
    renderCategories();
    showToast('分类顺序已更新', 'success');
}

function initCategoryInteractions() {
    ['expenseCategories', 'incomeCategories'].forEach(listId => {
        const list = document.getElementById(listId);
        if (!list) return;
        list.addEventListener('click', onCatListClick);
        // 触屏：保留长按拖拽（iOS 不支持 HTML5 drag，长按是手机端唯一能拖的路子）
        list.addEventListener('touchstart', onCatTouchStart, { passive: true });
        list.addEventListener('touchmove', onCatTouchMove, { passive: false });
        list.addEventListener('touchend', onCatTouchEnd);
        list.addEventListener('touchcancel', onCatTouchCancel);   // v1.41.77：打断 ≠ 松手
        // 桌面：整卡立即可拖（不再长按 0.45 秒），和月度账单 / 账户列表同一套观感
        // —— 卡片跟手 + 落点高亮线。
        list.addEventListener('dragstart', e => {
            const card = catCardFromEvent(e);
            if (!card) return;
            card.classList.add('dragging');
            try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', card.dataset.id); } catch (_) {}
            mwSetDragImage(e, card, card);
        });
        list.addEventListener('dragend', e => {
            const card = catCardFromEvent(e);
            if (card) card.classList.remove('dragging');
            list.querySelectorAll('.category-card.drag-over').forEach(x => x.classList.remove('drag-over'));
        });
        list.addEventListener('dragover', e => {
            e.preventDefault();
            const card = catCardFromEvent(e);
            if (card) card.classList.add('drag-over');
        });
        list.addEventListener('dragleave', e => {
            const card = catCardFromEvent(e);
            if (card) card.classList.remove('drag-over');
        });
        list.addEventListener('drop', e => {
            e.preventDefault();
            const card = catCardFromEvent(e);
            if (!card) return;
            card.classList.remove('drag-over');
            const from = e.dataTransfer.getData('text/plain');
            const to = card.dataset.id;
            if (from && to && from !== to) reorderCategory(from, to);
        });
    });
}

// ---- Settings ----
// 备份提醒：超过 7 天没备份就在设置页顶部提示；数据为空时不打扰
const BACKUP_REMIND_DAYS = 7;

function markExported() {
    state.lastExportAt = Date.now();
    saveState();
    renderBackupBanner();
}

async function renderBackupBanner() {
    const banner = document.getElementById('backupBanner');
    if (!banner) return;
    const hide = () => { banner.classList.add('hidden'); banner.innerHTML = ''; };
    const hasData = state.transactions.length > 0 || state.balances.length > 0 || state.returns.length > 0;

    // v1.41.78：反过来的情况 —— 本机是空的，但很可能只是"还没接上云端"。
    // 清缓存 / 换手机 / 重装之后，账本、Token、同步库 ID 会一起没，程序原先一声不响地
    // 摆一本空账本给你，看着像数据被吃掉了。这里至少把"去哪儿拿回来"写在脸上。
    if (!hasData) {
        if (remoteSyncReady()) return hide();       // 已经配好了，同步自己会拉回来，不用啰嗦
        if (state.lastExportAt) return hide();      // 导过备份 = 用户在管这件事，别挡着
        banner.classList.remove('hidden');
        banner.innerHTML = `
            <i class="fa-solid fa-circle-info"></i>
            这台设备上还没有账本。如果以前记过账：<b>设置 → 云同步</b> 填回 GitHub Token 和「同步库 ID」，
            点「校验」再点「立即同步」，云端那份会拉回来。
            <a href="javascript:void(0)" onclick="openGistHelp()">怎么填</a>`;
        return;
    }

    // Mac 版：每次改动都会留一份本机快照，开了 iCloud 就等于已经在异地备份了，不用提醒
    let cloud = false, hasSnapshot = false;
    if (isElectron() && window.electronAPI && typeof window.electronAPI.listBackups === 'function') {
        try {
            const info = await window.electronAPI.listBackups();
            hasSnapshot = !!((info && info.snapshots || []).length);
            cloud = !!(info && info.cloudAvailable);
        } catch (e) { /* 读不到就按网页版处理 */ }
    }
    if (hasSnapshot && cloud) return hide();
    // 手机/PWA 已开启 GitHub Token 云同步：数据在远端，但"开着同步"不等于"同步成功过"。
    // v1.41.74：只有最近 7 天内真的成功同步过才不再提醒——同步可能长期静默失败
    // （token 过期、被限流、SW 拿到陈旧副本），那段时间里本机其实只有一份孤本。
    const syncFresh = remoteSyncCfg.enabled && remoteSyncCfg.lastSyncAt
        && (Date.now() - remoteSyncCfg.lastSyncAt) < BACKUP_REMIND_DAYS * 86400000;
    if (syncFresh) return hide();

    const days = state.lastExportAt ? Math.floor((Date.now() - state.lastExportAt) / 86400000) : null;
    if (days !== null && days < BACKUP_REMIND_DAYS) return hide();

    const where = hasSnapshot
        ? 'Mac 版没开 iCloud 同步，快照只存在这台电脑上，硬盘坏了就一起没了。'
        : (remoteSyncCfg.enabled
            // 开了同步却超过 7 天没成功一次：本机实际上只有一份孤本
            ? '云同步最近 7 天没有成功过，数据目前只在这台设备上，'
            : '数据只存在这台设备的浏览器里，清缓存或换设备会丢失，');
    banner.classList.remove('hidden');
    banner.innerHTML = `
        <div class="bb-text">
            <i class="fa-solid fa-triangle-exclamation"></i>
            <span>${days === null ? '你还没有导出过备份' : `已经 ${days} 天没有备份了`}。${where}建议每 ${BACKUP_REMIND_DAYS} 天导出一份存到别处。</span>
        </div>
        <button class="secondary-btn" onclick="document.getElementById('dataMgmtSection').scrollIntoView({behavior:'smooth'})"><i class="fa-solid fa-download"></i> 去备份</button>`;
}

function renderSettings() {
    document.getElementById('currencySelect').value = state.settings.currency;
    document.querySelectorAll('.theme-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.theme === state.settings.theme);
    });
    const dvSelect = document.getElementById('defaultViewSelect');
    if (dvSelect) dvSelect.value = state.settings.defaultView || 'transactions';
    const autoToggle = document.getElementById('autoOpenAddToggle');
    if (autoToggle) autoToggle.checked = !!state.settings.autoOpenAdd;
    updateICloudSyncUI();
    updateRemoteSyncUI();
    renderBackupBanner();
    renderBackupHistory();
    renderRecurringSection();
    renderEncryptionSection();
    renderDataHealth();
    renderUpdateHint();
    // 版本号以代码里的常量为准，避免和 index.html 里的静态文字对不上
    const av = document.querySelector('.about-version');
    if (av) av.textContent = '版本 ' + APP_VERSION;
}

// ==================== 外观：浅色 / 深色 / 跟随系统（v1.41.20） ====================
// 分工别搞混：state.settings.theme 存的是「用户选了哪一档」（可能是 system），
// 而 DOM 上的 data-theme 永远是解析后的实际 light/dark —— CSS 变量覆盖、
// chartPalette() 以及各处 getAttribute('data-theme') 都只读 DOM，老逻辑一行都不用改。
const THEME_CHOICES = ['light', 'dark', 'system'];

function systemPrefersDark() {
    try {
        return typeof window.matchMedia === 'function' &&
            !!window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (e) { return false; }
}

function resolvedTheme(choice) {
    const c = THEME_CHOICES.indexOf(choice) >= 0 ? choice : 'light';   // 老备份里的异常值兜底
    if (c === 'system') return systemPrefersDark() ? 'dark' : 'light';
    return c;
}

// 手机最上面那条是系统状态栏 / Safari 工具栏，颜色由这两个 meta 决定，
// 页面自己的 CSS 管不到。跟着解析后的实际主题一起换，深色才不会留一条白。
const THEME_COLOR = { light: '#f5f5f7', dark: '#1c1c1e' };
const THEME_CHOICE_KEY = 'bookkeeping_theme_choice';   // 只给 <head> 启动脚本预读，不进账本、不进云同步

function syncThemeChrome(actual) {
    const tc = document.getElementById('themeColorMeta');
    if (tc) tc.setAttribute('content', THEME_COLOR[actual] || THEME_COLOR.light);
    const sb = document.getElementById('statusBarStyleMeta');
    if (sb) sb.setAttribute('content', actual === 'dark' ? 'black' : 'default');
}

function refreshAppliedTheme() {
    const raw = state.settings && state.settings.theme;
    const choice = THEME_CHOICES.indexOf(raw) >= 0 ? raw : 'light';
    const actual = resolvedTheme(choice);
    document.documentElement.setAttribute('data-theme', actual);
    document.querySelectorAll('.theme-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.theme === choice);
    });
    syncThemeChrome(actual);
    // 只在「选择」真的变了才写：系统深浅色自动切换时 choice 不变，这里一次盘都不落。
    try {
        if (localStorage.getItem(THEME_CHOICE_KEY) !== choice) localStorage.setItem(THEME_CHOICE_KEY, choice);
    } catch (e) { /* 隐私模式：顶多启动时按浅色起一帧，不影响账本 */ }
    return actual;
}

function refreshThemeCharts() {
    // 图表里的字色 / 网格色是画的时候从 data-theme 取的，主题换了要重画，
    // 不然折线还是上一套配色。只重画当前页的图，别整个 renderView（会动到未保存的输入）。
    try {
        if (state.currentView === 'reports') renderReports();
        else if (state.currentView === 'balance') renderBalance();
        else if (state.currentView === 'returns') renderReturns();
        else if (state.currentView === 'funds') renderFourFunds();
    } catch (e) { /* 重画失败不该挡住主题切换 */ }
}

function applyTheme(theme) {
    state.settings.theme = THEME_CHOICES.indexOf(theme) >= 0 ? theme : 'light';
    refreshAppliedTheme();
    saveState();
    refreshThemeCharts();
}

// 系统深浅色一变就跟着变。只改显示、不 saveState、不写同步载荷：
// 存着的仍然是「跟随系统」这一个选择，不该因为日落就触发一次账本上传。
function watchSystemTheme() {
    if (typeof window.matchMedia !== 'function') return false;
    let mq;
    try { mq = window.matchMedia('(prefers-color-scheme: dark)'); } catch (e) { return false; }
    if (!mq) return false;
    const onChange = () => {
        if (!state.settings || state.settings.theme !== 'system') return;
        refreshAppliedTheme();
        refreshThemeCharts();
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);
    else return false;
    return true;
}

function setDefaultView(view) {
    state.settings.defaultView = view;
    saveState();
    showToast('已设置默认打开页面', 'success');
}

function setAutoOpenAdd(enabled) {
    state.settings.autoOpenAdd = enabled;
    saveState();
    showToast(enabled ? '已开启启动自动弹出记一笔' : '已关闭启动自动弹出', 'success');
}

// ---- Data Export/Import (Excel) ----
async function exportData() {
    if (typeof XLSX === 'undefined') {
        showToast('正在加载 Excel 组件…', 'info');
        loadXlsxLib().then(() => exportData()).catch(() => showToast('Excel 组件加载失败', 'error'));
        return;
    }

    try {
        const wb = XLSX.utils.book_new();

        // Sheet 1: Transactions
        // 带 ID 列，这样同一份表再导回去是按记录匹配而不是重复插入
        const txnData = state.transactions.map(t => {
            const cat = getCategoryById(t.categoryId);
            return {
                'ID': t.id,
                '成员': t.member || '本人',
                '日期': t.date,
                '时间': t.time || '',
                '类型': t.type === 'income' ? '收入' : '支出',
                '分类': cat?.name || '未知',
                '金额': t.amount,
                '支付方式': t.paymentMethod || '现金',
                '备注': t.note || '',
            };
        });
        const ws1 = XLSX.utils.json_to_sheet(txnData);
        ws1['!cols'] = [{wch:22},{wch:14},{wch:10},{wch:8},{wch:12},{wch:14},{wch:12},{wch:24}];
        XLSX.utils.book_append_sheet(wb, ws1, '交易记录');

        // Sheet 2: Categories
        const catData = state.categories.map(c => ({
            'ID': c.id,
            '名称': c.name,
            '类型': c.type === 'income' ? '收入' : '支出',
            '图标': c.icon,
            '颜色': c.color,
        }));
        const ws2 = XLSX.utils.json_to_sheet(catData);
        ws2['!cols'] = [{wch:20},{wch:14},{wch:8},{wch:20},{wch:14}];
        XLSX.utils.book_append_sheet(wb, ws2, '分类');

        // Sheet 3: Budgets
        const budData = state.budgets.map(b => {
            const cat = getCategoryById(b.categoryId);
            return {
                '分类': cat?.name || '未知',
                '预算金额': b.amount,
            };
        });
        const ws3 = XLSX.utils.json_to_sheet(budData);
        ws3['!cols'] = [{wch:20},{wch:14}];
        XLSX.utils.book_append_sheet(wb, ws3, '预算');

        // ---- 资产负债 / 四笔钱 / 投资收益 ----
        // 空数据也要保留表头，否则导出的表看起来像缺页
        const addSheet = (name, rows, headers, widths) => {
            const data = rows.length ? rows : [headers.reduce((o, h) => { o[h] = ''; return o; }, {})];
            const ws = XLSX.utils.json_to_sheet(data);
            ws['!cols'] = widths;
            XLSX.utils.book_append_sheet(wb, ws, name);
        };
        const kindName = k => (k === 'liability' ? '负债' : '资产');
        const bucketName = b => (FUND_BUCKETS.find(x => x.key === b)?.name) || '未归类';
        const round2 = v => Math.round((Number(v) || 0) * 100) / 100;

        addSheet('账户', state.accounts.map(a => ({
            '名称': a.name, '类型': kindName(a.kind), '分组': a.group || '', '四笔钱归类': a.kind === 'asset' ? bucketName(a.bucket) : '—',
        })), ['名称', '类型', '分组', '四笔钱归类'], [{wch:18},{wch:8},{wch:14},{wch:14}]);

        addSheet('余额明细', state.balances.map(b => {
            const a = accountById(b.accountId);
            const cur = b.cur || 'CNY';
            const foreign = (b.foreign === undefined || b.foreign === null) ? b.amount : b.foreign;
            return {
                '成员': b.member || '本人', '账户': a?.name || b.accountId, '类型': catLabel(balanceCatOf(b)),
                '月份': b.month, '币种': currencyLabel(cur), '原币金额': round2(foreign), '汇率': round2(b.rate || 1),
                '金额': round2(b.amount)
            };
        }).sort((x, y) => x['月份'].localeCompare(y['月份']) || x['成员'].localeCompare(y['成员'])),
            ['成员', '账户', '类型', '月份', '币种', '原币金额', '汇率', '金额'], [{wch:10},{wch:18},{wch:8},{wch:10},{wch:8},{wch:12},{wch:8},{wch:14}]);

        addSheet('资产负债汇总', balanceMonths().map(m => {
            const t = totalsFromCat(balancesByCat(m, 'all'));
            return { '月份': m, '总资产': round2(t.asset), '总负债': round2(t.liability), '净资产': round2(t.net), '负债率': (t.ratio * 100).toFixed(1) + '%' };
        }), ['月份', '总资产', '总负债', '净资产', '负债率'], [{wch:10},{wch:14},{wch:14},{wch:14},{wch:10}]);

        addSheet('投资收益明细', state.returns.map(r => {
            const a = accountById(r.accountId);
            const cur = r.cur || 'CNY';
            const foreign = (r.foreign === undefined || r.foreign === null) ? r.amount : r.foreign;
            return {
                '成员': r.member || '本人', '账户': a?.name || r.accountId, '月份': r.month,
                '币种': currencyLabel(cur), '原币金额': round2(foreign), '汇率': round2(r.rate || 1),
                '收益': round2(r.amount)
            };
        }).sort((x, y) => x['月份'].localeCompare(y['月份']) || x['成员'].localeCompare(y['成员'])),
            ['成员', '账户', '月份', '币种', '原币金额', '汇率', '收益'], [{wch:10},{wch:18},{wch:10},{wch:8},{wch:12},{wch:8},{wch:14}]);

        let __cum = 0;
        addSheet('投资收益汇总', returnMonths().map(m => {
            const v = returnSummary([m], 'all').total;
            __cum += v;
            return { '月份': m, '本期收益': round2(v), '累计收益': round2(__cum) };
        }), ['月份', '本期收益', '累计收益'], [{wch:10},{wch:14},{wch:14}]);

        const fundActual = fundActualByBucketFor('all');
        addSheet('四笔钱', FUND_BUCKETS.map(bk => {
            const tgt = state.fundTargets[bk.key] || 0;
            const act = fundActual[bk.key] || 0;
            return { '资金桶': bk.name, '目标金额': round2(tgt), '当前实际': round2(act), '差额': round2(act - tgt), '说明': bk.hint };
        }), ['资金桶', '目标金额', '当前实际', '差额', '说明'], [{wch:12},{wch:14},{wch:14},{wch:14},{wch:34}]);

        addSheet('保险清单', state.insurancePolicies.map(p => ({
            '成员': p.member || '本人', '险种': p.type, '是否已配置': p.covered ? '已配置' : '未配置',
            '保额': round2(p.amount), '年保费': round2(p.premium),
        })), ['成员', '险种', '是否已配置', '保额', '年保费'], [{wch:10},{wch:14},{wch:12},{wch:14},{wch:12}]);

        // Use XLSX.write to generate binary, then hand it to the save path
        const wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
        const baseName = `记账本-${_ymd(Date.now())}`;   // v1.41.45：Excel 文件名按设备本地日期

        // 导出统一为普通 .xlsx（Excel / WPS / Numbers 直接打开，不再包成 .xlsx.enc）。
        // 若本机开启了加密，导出前必须再确认一次加密口令（与账本加密同一把密码），
        // 防止别人拿到已解锁的 app 后直接把账本导出去。导出的文件本身是明文 xlsx。
        if (LedgerCrypto.isEnabled()) {
            try {
                await ensureUnlocked(LedgerCrypto.keyring(), '导出 Excel 需要确认口令', true);
            } catch (e) {
                if (e && e.message !== '已取消') showToast('导出已取消：' + e.message, 'error');
                return;
            }
        }

        const blob = new Blob([wbout], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        return saveGeneratedFile(blob, baseName + '.xlsx')
            .then(cancelled => {
                if (cancelled) return;
                markExported();
                showToast('数据已导出为 Excel (.xlsx)', 'success');
            });
    } catch (err) {
        console.error('Export error:', err);
        showToast('导出失败: ' + err.message, 'error');
    }
}

// 表格里的月份可能是 "2026-09" / "2026/9" / "2026年09月" / Date / Excel 序列号
function normalizeImportMonth(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'string') {
        const m = v.trim().match(/^(\d{4})[-/年.]\s*(\d{1,2})/);
        if (m) {
            const mm = Number(m[2]);
            if (mm >= 1 && mm <= 12) return `${m[1]}-${String(mm).padStart(2, '0')}`;
        }
        return null;
    }
    if (v instanceof Date && !isNaN(v.getTime())) {
        return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}`;
    }
    if (typeof v === 'number' && isFinite(v) && v > 20000 && v < 80000) {
        const d = new Date(Math.round((v - 25569) * 86400000));
        if (!isNaN(d.getTime())) return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    return null;
}

function normalizeImportDate(v) {
    if (v == null || v === '') return todayStr();
    if (v instanceof Date && !isNaN(v.getTime())) {
        return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
    }
    if (typeof v === 'number' && isFinite(v)) {
        // Excel serial date: days since 1899-12-30
        const ms = Math.round((v - 25569) * 86400000);
        const d = new Date(ms);
        if (!isNaN(d.getTime()) && v > 20000 && v < 80000) {
            return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
        }
        return todayStr();
    }
    const s = String(v).trim();
    // 2017-01-05 / 2017/1/5 / 2017.01.05 / 2017年1月5日
    const m = s.match(/^(\d{4})[-\/.年]\s*(\d{1,2})[-\/.月]\s*(\d{1,2})日?$/);
    if (m) {
        const y = +m[1], mo = +m[2], d0 = +m[3];
        // B11 修复：校验月/日范围，非法日期（如 2026-99-99）返回 null，导入时跳过而非原样入库
        if (mo >= 1 && mo <= 12 && d0 >= 1 && d0 <= 31 && new Date(y, mo, 0).getDate() >= d0) {
            return `${y}-${String(mo).padStart(2, '0')}-${String(d0).padStart(2, '0')}`;
        }
        return null;
    }
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    return null;  // B11 修复：无法解析的日期不再悄悄当成"今天"
}

// ---- 选文件：桌面版走原生面板，浏览器走临时 input ----
function base64ToUint8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
}


// 从原始文件字节解出工作簿：自动识别 app 专属加密文件 (.xlsx.enc)。
// 加密文件本质是一段 JSON 封套（含 enc:"BKE1"），解开后里面是 xlsx 的 base64；
// 普通 xlsx 是二进制 PK 头，直接交给 XLSX 读。解密需要口令/恢复码时按"这轮最多弹一次"规则问。
async function readWorkbookFromBytes(bytes) {
    // 先试探头部是不是 JSON 信封（加密文件是纯文本 JSON，xlsx 是二进制 PK 头，第一个字节就是 'P'）
    let head = '';
    try { head = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, 256)); } catch (e) { head = ''; }
    if (head && head.charCodeAt(0) === 123 /* '{' */) {
        try {
            const obj = JSON.parse(new TextDecoder('utf-8').decode(bytes));
            if (LedgerCrypto.looksEncrypted(obj)) {
                let plain;
                try {
                    plain = await LedgerCrypto.decryptEnvelope(obj, null);
                } catch (e) {
                    if (e && (e.message === 'NEED_SECRET' || e.message === 'WRONG_KEY')) {
                        // 本机没密钥或存的密钥开不了这份数据：问口令/恢复码，解开后覆盖本机缓存
                        showToast('这个 Excel 是加密的，请在弹出的输入框里填写口令或恢复码', 'info');
                        await ensureUnlocked(obj.keyring || LedgerCrypto.keyring(), '查看 Excel 需要解锁', e.message === 'WRONG_KEY');
                        plain = await LedgerCrypto.decryptEnvelope(obj, null);
                    } else {
                        throw e;
                    }
                }
                return XLSX.read(base64ToUint8(plain), { type: 'array', cellDates: true });
            }
        } catch (e) {
            // 不是合法 JSON 信封（极少见的巧合），当普通 xlsx 继续处理
        }
    }
    return XLSX.read(bytes, { type: 'array', cellDates: true });
}

function base64ToText(b64) {
    try { return new TextDecoder('utf-8').decode(base64ToUint8(b64)); }
    catch (e) { return atob(b64); }
}

// 返回 {name, base64}；取消返回 null
function pickLocalFile(extensions) {
    const exts = extensions || [];
    if (isElectron() && window.electronAPI && typeof window.electronAPI.openFile === 'function') {
        return window.electronAPI.openFile({ extensions: exts })
            .then(r => {
                if (!r || r.cancelled) return null;
                // 读不到文件时原生侧会给出中文原因，透给调用方去提示
                if (r.error) return { error: r.error };
                return r.base64 ? { name: r.name, base64: r.base64 } : null;
            })
            .catch(() => null);
    }
    return new Promise(resolve => {
        const inp = document.createElement('input');
        inp.type = 'file';
        // 故意不设 accept：iOS 上 accept=".json" 会让「文件」选择器直接是空的
        // （iOS 只列出它认识的文档类型）。读进来之后我们会再校验内容。
        inp.style.display = 'none';
        document.body.appendChild(inp);
        let settled = false;
        const done = v => { if (settled) return; settled = true; inp.remove(); resolve(v); };
        inp.addEventListener('change', () => {
            const f = inp.files && inp.files[0];
            if (!f) { done(null); return; }
            const fr = new FileReader();
            fr.onload = () => done({ name: f.name, base64: String(fr.result).split(',')[1] || '' });
            fr.onerror = () => done(null);
            fr.readAsDataURL(f);
        });
        // 浏览器点「取消」不会触发任何事件，超时兜底避免调用方永远挂着
        setTimeout(() => done(null), 300000);
        inp.click();
    });
}

// 把一本工作簿解析进 state（与文件从哪来无关）
// v1.41.77：导入前整份快照，任何异常都整体还原。
// 以前 applyWorkbook 是"边解析边往 state 里写"，中途抛错（真实例子：「支付方式」那格是数字 2080，
// `.trim()` 直接 TypeError）会把已经加进去的半截交易留在内存里，catch 只弹一句"导入失败"，
// 之后任何一次保存（包括退出 App 的 flushState）就把半截结果落盘了 —— 用户以为没导进去。
const IMPORT_SNAPSHOT_KEYS = ['transactions', 'categories', 'budgets', 'accounts', 'balances', 'returns',
    'paymentMethods', 'pmAddedAt', 'balanceMembers', 'memberAddedAt',
    'insurancePolicies', 'insuranceMembers', 'insuranceMemberAddedAt',
    'insuranceTypes', 'insuranceTypeAddedAt', 'fundTargets', 'deleted', 'sheetCols'];

function applyWorkbook(wb) {
    let snap = null;
    try {
        const o = {};
        IMPORT_SNAPSHOT_KEYS.forEach(k => { if (state[k] !== undefined) o[k] = state[k]; });
        snap = JSON.stringify(o);
    } catch (e) { snap = null; }         // 快照失败也照常导入，只是没有回滚能力
    try {
        return applyWorkbookInner(wb);
    } catch (e) {
        if (snap) {
            try {
                const back = JSON.parse(snap);
                IMPORT_SNAPSHOT_KEYS.forEach(k => { if (back[k] !== undefined) state[k] = back[k]; });
                ensureArrayFields();
                saveState();             // 把还原后的状态盖回去，别让半截数据留在存档里
            } catch (e2) { /* 还原失败就只能报错了，至少别再继续写 */ }
        }
        throw e;
    }
}

function applyWorkbookInner(wb) {
            let txnAdded = 0, txnUpdated = 0, txnInvalid = 0;
            let accAdded = 0, insAdded = 0;

            // 账户：导出表「账户」以前只导出不回读，导致导入时余额/收益按账户名匹配不到就整行跳过。
            // 现在读回来：按名称匹配已有账户（匹配不到则新建），并回写分组、四笔钱归类(bucket)。
            // 必须放在余额/收益导入之前，否则后者仍会因账户缺失而跳过。
            const wsAcc = wb.Sheets['账户'];
            if (wsAcc) {
                const accPalette = ['#007aff', '#34c759', '#ff9500', '#af52de', '#5ac8fa', '#ff3b30', '#a2845e', '#30b0c7'];
                XLSX.utils.sheet_to_json(wsAcc).forEach(row => {
                    const name = String(row['名称'] || '').trim();
                    if (!name) return;
                    const group = String(row['分组'] || '').trim();
                    const bucketText = String(row['四笔钱归类'] || '').trim();
                    const bucket = (bucketText && bucketText !== '—' && bucketText !== '未归类')
                        ? (FUND_BUCKETS.find(x => x.name === bucketText)?.key)
                        : (DEFAULT_ACCOUNT_BUCKET_BY_GROUP[group] || undefined);
                    const found = state.accounts.find(a => a.name === name);
                    if (found) {
                        if (group) found.group = group;
                        if (bucket) found.bucket = bucket;
                        found.updatedAt = Date.now();
                    } else {
                        state.accounts.push({
                            id: 'acc_' + uid(), name, kind: 'asset', group, bucket,
                            icon: 'fa-wallet',
                            color: accPalette[state.accounts.length % accPalette.length],
                            order: state.accounts.reduce((m, a) => Math.max(m, a.order || 0), 0) + 1,
                            createdAt: Date.now(), updatedAt: Date.now(),
                        });
                        accAdded++;
                    }
                });
            }

            // 分类：按 ID 或名称 upsert，绝不删除本地已有分类
            const ws2 = wb.Sheets['分类'];
            if (ws2) {
                const catRows = XLSX.utils.sheet_to_json(ws2);
                catRows.forEach(row => {
                    const name = row['名称'] || '未知';
                    const type = row['类型'] === '收入' ? 'income' : 'expense';
                    const sheetId = String(row['ID'] || '').trim();
                    const found = (sheetId && state.categories.find(c => c.id === sheetId))
                        || state.categories.find(c => c.name === name && c.type === type);
                    if (found) {
                        found.icon = row['图标'] || found.icon;
                        found.color = row['颜色'] || found.color;
                        found.updatedAt = Date.now();
                    } else {
                        state.categories.push({
                            id: sheetId || ('c_' + uid()), name, type,
                            icon: row['图标'] || 'fa-ellipsis', color: row['颜色'] || '#636e72',
                            createdAt: Date.now(), updatedAt: Date.now(),
                        });
                    }
                });
            }

            // 交易：只按表里的 ID 匹配（命中就地更新，否则新增）。
            // 不再用"自然键"（日期+时间+金额+分类…）去做重——
            // 它会把真实存在的两笔一模一样的交易当成一笔吞掉（清空数据再导入也会，因为 byKey 在新增时也写入）。
            // 防"同一份文件导两次翻倍"靠的是：导出时每行都带唯一 ID，导回按 ID 匹配。
            const ws1 = wb.Sheets['交易记录'];
            if (ws1) {
                const txnRows = XLSX.utils.sheet_to_json(ws1);
                const byId = new Map(state.transactions.map(t => [t.id, t]));
                txnAdded = 0; txnUpdated = 0; txnInvalid = 0;
                txnRows.forEach(row => {
                    const type = row['类型'] === '收入' ? 'income' : 'expense';
                    const date = normalizeImportDate(row['日期']);
                    const amt = parseFloat(row['金额']);
                    // B11 修复：金额非法（字母/负数/非数字）或日期无法解析的行，直接跳过并计数，绝不静默写成 0 或今天
                    if (!date || !isFinite(amt) || amt <= 0) { txnInvalid++; return; }
                    const catName = row['分类'];
                    // B04 修复：同名分类很多（如"其他"收支各一个），必须带交易类型匹配，
                    // 否则配偶的"收入·其他"会被错配成本人"支出·其他"
                    const cat = state.categories.find(c => c.name === catName && c.type === type);
                    const rowMember = String(row['成员'] || '').trim();
                    if (rowMember && !state.balanceMembers.includes(rowMember)) state.balanceMembers.push(rowMember);
                    const memberVal = rowMember || (state.balanceMembers[0] || '本人');
                    const rec = {
                        type,
                        amount: amt,
                        categoryId: cat?.id || (type === 'income' ? 'i_other' : 'e_other'),
                        date,
                        // v1.39.69：Excel 单元格可能是数字/日期（真实数据里有备注=2080 一笔），
                        // 原样赋值会让内存里混进非字符串备注，搜索一碰就抛 TypeError。
                        // 三列一律 String() 化后再入库。
                        time: row['时间'] == null ? '' : String(row['时间']),
                        note: row['备注'] == null ? '' : String(row['备注']),
                        paymentMethod: row['支付方式'] == null || row['支付方式'] === '' ? '现金' : String(row['支付方式']),
                        member: memberVal,
                    };
                    const sheetId = String(row['ID'] || '').trim();
                    const existing = sheetId && byId.get(sheetId);
                    if (existing) {
                        Object.assign(existing, rec);
                        existing.updatedAt = Date.now();
                        txnUpdated++;
                    } else {
                        const t = Object.assign({ id: sheetId || uid(), createdAt: Date.now(), updatedAt: Date.now() }, rec);
                        state.transactions.push(t);
                        byId.set(t.id, t);
                        txnAdded++;
                    }
                });
                // Auto-register unknown payment methods from imported data
                txnRows.forEach(row => {
                    // v1.41.77：先把值 String() 化再 trim。单元格里是数字（真实数据里有 2080）
                    // 时 `(2080 || '').trim()` 直接 TypeError，整份导入就此中断。
                    const pm = String(row['支付方式'] == null ? '' : row['支付方式']).trim();
                    if (pm && !state.paymentMethods.includes(pm)) {
                        state.paymentMethods.push(pm);
                        state.pmAddedAt[pm] = Date.now();
                    }
                });
            }

            // 预算：一个分类一条，按 categoryId upsert
            const ws3 = wb.Sheets['预算'];
            let budAdded = 0;
            if (ws3) {
                const budRows = XLSX.utils.sheet_to_json(ws3);
                budRows.forEach(row => {
                    const cat = state.categories.find(c => c.name === row['分类']);
                    const categoryId = cat?.id || 'e_other';
                    const amount = parseFloat(row['预算金额']) || 0;
                    const existing = state.budgets.find(b => b.categoryId === categoryId);
                    if (existing) { existing.amount = amount; existing.updatedAt = Date.now(); }
                    else { state.budgets.push({ id: uid(), categoryId, amount, updatedAt: Date.now() }); budAdded++; }
                });
            }

            // 余额 / 收益：按「成员 + 账户名 + 月份」回写。账户名对不上的跳过并计数。
            const kindFromText = t => (t === '负债' ? 'liability' : (t === '资产' ? 'asset' : null));
            const accountByName = (name, kind) =>
                state.accounts.find(a => a.name === name && a.kind === kind) ||
                state.accounts.find(a => a.name === name);
            let unmatched = 0;
            let balAdded = 0;
            let retAdded = 0;

            const readRows = (sheetName, apply) => {
                const ws = wb.Sheets[sheetName];
                if (!ws) return;
                XLSX.utils.sheet_to_json(ws).forEach(r => apply(r));
            };

            readRows('余额明细', row => {
                const month = normalizeImportMonth(row['月份']);
                const amount = parseFloat(row['金额']);
                if (!month || !isFinite(amount)) { if (row['账户']) unmatched++; return; }
                // B05 修复：余额按「成员+账户+渠道(cat)+月份」唯一。现在导出写具体列标签（现金/基金/负债…），
                // 导入据此还原 cat，同账户同月多渠道（现金/基金/负债）不再撞 ID 被覆盖。
                const catText = String(row['类型'] || '').trim();
                let catKey = catKeyFromLabel(catText);
                const acc = accountByName(String(row['账户'] || '').trim(), isLiabCat(catKey) ? 'liability' : 'asset');
                if (!acc) { if (row['账户']) unmatched++; return; }
                if (catKey === 'other' && catText === '资产') catKey = assetClassOf(acc) || 'cash';  // 老导出兜底
                const member = String(row['成员'] || '本人').trim() || '本人';
                if (!state.balanceMembers.includes(member)) state.balanceMembers.push(member);
                // v1.39.89：币种。原币金额 / 汇率有就照着还原（金额列始终是人民币口径）。
                const cur = currencyCodeFromLabel(row['币种']);
                const rateIn = parseFloat(row['汇率']);
                const rate = rateIn > 0 ? rateIn : (cur === 'CNY' ? 1 : 1);
                const foreignIn = parseFloat(row['原币金额']);
                const foreign = isFinite(foreignIn) ? foreignIn : amount;
                const id = _rebalanceId(member, acc.id, month, catKey, cur);
                const existing = state.balances.find(b => b.id === id);
                if (existing) { existing.amount = amount; existing.foreign = foreign; existing.rate = rate; existing.updatedAt = Date.now(); }
                else { state.balances.push({ id, member, accountId: acc.id, cur, month, cat: catKey, amount, foreign, rate, createdAt: Date.now(), updatedAt: Date.now() }); balAdded++; }
            });

            readRows('投资收益明细', row => {
                const month = normalizeImportMonth(row['月份']);
                const amount = parseFloat(row['收益']);
                const acc = accountByName(String(row['账户'] || '').trim(), 'asset');
                if (!month || !acc || !isFinite(amount)) { if (row['账户']) unmatched++; return; }
                const member = String(row['成员'] || '本人').trim() || '本人';
                if (!state.balanceMembers.includes(member)) state.balanceMembers.push(member);
                // v1.39.89：收益也按币种分开记
                const cur = currencyCodeFromLabel(row['币种']);
                const rateIn = parseFloat(row['汇率']);
                const rate = rateIn > 0 ? rateIn : 1;
                const foreignIn = parseFloat(row['原币金额']);
                const foreign = isFinite(foreignIn) ? foreignIn : amount;
                const id = _rebalanceId(member, acc.id, month, null, cur);
                const existing = state.returns.find(r => r.id === id);
                if (existing) { existing.amount = amount; existing.foreign = foreign; existing.rate = rate; existing.updatedAt = Date.now(); }
                else { state.returns.push({ id, member, accountId: acc.id, cur, month, amount, foreign, rate, createdAt: Date.now(), updatedAt: Date.now() }); retAdded++; }
            });

            // 保险清单：导出以前只导出不回读 → 现在读回来。按 成员+险种 匹配已有保单，否则新建。
            const wsIns = wb.Sheets['保险清单'];
            if (wsIns) {
                XLSX.utils.sheet_to_json(wsIns).forEach(row => {
                    const member = String(row['成员'] || '本人').trim() || '本人';
                    const type = String(row['险种'] || '').trim();
                    if (!type) return;
                    const covered = String(row['是否已配置'] || '').includes('已配置');
                    const amount = parseFloat(row['保额']) || 0;
                    const premium = parseFloat(row['年保费']) || 0;
                    const found = state.insurancePolicies.find(p => p.member === member && p.type === type);
                    if (found) {
                        found.covered = covered; found.amount = amount; found.premium = premium;
                        found.updatedAt = Date.now();
                    } else {
                        state.insurancePolicies.push({
                            id: 'pol_' + uid(), member, type, covered, amount, premium,
                            createdAt: Date.now(), updatedAt: Date.now(),
                        });
                        insAdded++;
                    }
                });
            }

            // 四笔钱：只回写各资金桶的目标金额（当前实际/差额/说明都是派生数据，不回写）。
            const wsFund = wb.Sheets['四笔钱'];
            if (wsFund) {
                XLSX.utils.sheet_to_json(wsFund).forEach(row => {
                    const bkName = String(row['资金桶'] || '').trim();
                    const key = FUND_BUCKETS.find(x => x.name === bkName)?.key;
                    if (!key) return;
                    const tgt = parseFloat(row['目标金额']);
                    if (isFinite(tgt)) state.fundTargets[key] = Math.max(0, Math.round(tgt * 100) / 100);
                });
            }

    saveState();
    applyTheme(state.settings.theme);
    renderView(state.currentView);
    return { unmatched, txnAdded, txnUpdated, txnInvalid, balAdded, retAdded, budAdded, accAdded, insAdded };
}

async function importExcelFile() {
    if (typeof XLSX === 'undefined') {
        showToast('正在加载 Excel 组件…', 'info');
        try { await loadXlsxLib(); }
        catch (e) { showToast('Excel 组件加载失败', 'error'); return; }
    }
    const picked = await pickLocalFile(['xlsx', 'xls', 'enc', 'json']);
    if (!picked) return;
    if (picked.error) { showToast(picked.error, 'error'); return; }
    try {
        const wb = await readWorkbookFromBytes(base64ToUint8(picked.base64));
        const res = applyWorkbook(wb) || {};
        const bits = [`新增 ${res.txnAdded || 0} 笔`, `更新 ${res.txnUpdated || 0} 笔`];
        if (res.accAdded) bits.push(`${res.accAdded} 个账户`);
        if (res.insAdded) bits.push(`${res.insAdded} 份保险`);
        if (res.txnInvalid) bits.push(`${res.txnInvalid} 行金额/日期非法已跳过`);
        if (res.unmatched) bits.push(`${res.unmatched} 行账户名没对上已跳过`);
        showToast(bits.join('，'), res.unmatched || res.txnInvalid ? 'error' : 'success');
    } catch (err) {
        console.error('Import error:', err);
        const msg = (err && err.message && err.message !== '已取消') ? err.message : '';
        showToast('导入失败：' + (msg || '文件不是有效的 Excel，或密码不正确'), 'error');
    }
}

// 数据管理模块折叠：点标题收起 / 展开内部各行（内容太多时方便收起）
// 通用折叠：切换 .collapsed，箭头旋转由 CSS 负责（所有加折叠的模块默认 collapsed）
function toggleSettingsSection(id) {
    const sec = document.getElementById(id);
    if (!sec) return;
    sec.classList.toggle('collapsed');
}
function toggleDataMgmt() { toggleSettingsSection('dataMgmtSection'); }

// 旧入口：隐藏 input 的 onchange 仍可用
function importData(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const finish = () => {
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const wb = await readWorkbookFromBytes(new Uint8Array(e.target.result));
                const res = applyWorkbook(wb) || {};
                ensureArrayFields();     // v1.39.99：导入完再兜一次，脏数据不能把数组字段弄成非数组
                const _bits = [];
                if (res.txnInvalid) _bits.push(`${res.txnInvalid} 行金额/日期非法已跳过`);
                if (res.unmatched) _bits.push(`${res.unmatched} 行账户名没对上已跳过`);
                showToast(_bits.length ? _bits.join('，') : 'Excel 数据已导入', _bits.length ? 'error' : 'success');
            } catch (err) {
                console.error('Import error:', err);
                const msg = (err && err.message && err.message !== '已取消') ? ('（' + err.message + '）') : '';
                showToast('导入失败，文件格式错误' + msg, 'error');
            }
            event.target.value = '';
        };
        reader.readAsArrayBuffer(file);
    };
    if (typeof XLSX === 'undefined') {
        showToast('正在加载 Excel 组件…', 'info');
        loadXlsxLib().then(() => importData(event)).catch(() => { showToast('Excel 组件加载失败', 'error'); event.target.value = ''; });
        return;
    }
    finish();
}


function clearAllData() {
    if (!confirm('⚠️ 清空全部并同步删除？\n\n这会删除本机、云端和所有同步设备上的账本数据，且不可恢复。\n本机保存的历史副本也会一起清掉。\n只想清空本机、不影响其他设备，请改用「重置本机」。')) return;

    // v1.41.74：既然说"删除所有设备、不可恢复"，就不能在本机还留一份完整副本。
    // 同时把今天的轮换名额占掉，紧接着那次"存空账本"才不会又把旧账捞回来当副本。
    clearLocalPrevCopies();

    // v1.41.78：这是"我就是要清空"，给 iCloud 自动写放行一次 —— 否则刚加的空账本闸
    // 会把这次清空拦下来，云端留着旧数据，而删除标记又没传上去，下次合并全回来了。
    __icloudAllowEmptyWrite = true;

    // 先给每条记录打删除标记，「清空」才能真的同步到别的设备。
    // 之前这里把 state.deleted 直接清空，结果另一台设备一合并就把旧账全灌回来。
    state.transactions.forEach(t => addTombstone('transactions', t.id));
    state.budgets.forEach(b => addTombstone('budgets', b.id));
    state.balances.forEach(b => addTombstone('balances', b.id));
    state.returns.forEach(r => addTombstone('returns', r.id));
    state.insurancePolicies.forEach(p => addTombstone('insurance', p.id));

    // 内置账户/分类清完会立刻恢复默认，所以不给它们打墓碑（否则会被自己的墓碑吃掉）；
    // 只标记用户自己加的那些。
    const defaultAccountIds = new Set(DEFAULT_ACCOUNTS.map(a => a.id));
    const defaultCatIds = new Set([...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES].map(c => c.id));
    const defaultPm = new Set(DEFAULT_PAYMENT_METHODS);
    state.accounts.filter(a => !defaultAccountIds.has(a.id)).forEach(a => addTombstone('accounts', a.id));
    state.categories.filter(c => !defaultCatIds.has(c.id)).forEach(c => addTombstone('categories', c.id));
    state.paymentMethods.filter(p => !defaultPm.has(p)).forEach(p => addTombstone('paymentMethods', p));

    state.transactions = [];
    state.budgets = [];
    state.balances = [];
    state.returns = [];
    state.accounts = DEFAULT_ACCOUNTS.map(a => ({ ...a }));
    state.fundTargets = { cash: 0, steady: 0, growth: 0 };
    state.balanceMembers.filter(m => m !== '本人').forEach(m => addTombstone('members', m));
    state.balanceMembers = ['本人'];
    state.memberAddedAt = { '本人': Date.now() };
    state.balanceOwner = 'all';
    state.insuranceMembers.filter(m => m !== '本人').forEach(m => addTombstone('insuranceMembers', m));
    state.insuranceMembers = [...DEFAULT_INSURANCE_MEMBERS];
    state.insuranceMemberAddedAt = { '本人': Date.now() };
    state.insurancePolicies = [];
    state.categories = [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES];
    state.paymentMethods = [...DEFAULT_PAYMENT_METHODS];
    // 故意不重置 state.deleted：这些墓碑就是「清空」本身
    state.pmAddedAt = {};
    state.pmStyles = {};
    saveState();
    renderView(state.currentView);
    refreshAccountLists();
    showToast('所有数据已清空', 'success');
}

// 重置本机（不影响其他设备）：只清本机账本，不打墓碑、不写删除标记，
// 所以同步时不会把别的设备数据删掉。saveState() 末尾会自动排程 iCloud / Gist 同步，
// 走「并集合并」把云端数据拉回本机 —— 等于把本机还原成云端状态，无需手动推。
function resetLocalData() {
    if (!confirm('重置本机数据？\n\n本机账本会被清空，但云端和其他同步设备的数据不受影响。\n（之后本机会从云端把数据重新同步回来）')) return;

    state.transactions = [];
    state.budgets = [];
    state.balances = [];
    state.returns = [];
    state.accounts = DEFAULT_ACCOUNTS.map(a => ({ ...a }));
    state.fundTargets = { cash: 0, steady: 0, growth: 0 };
    state.balanceMembers = ['本人'];
    state.memberAddedAt = { '本人': Date.now() };
    state.balanceOwner = 'all';
    state.insuranceMembers = [...DEFAULT_INSURANCE_MEMBERS];
    state.insuranceMemberAddedAt = { '本人': Date.now() };
    state.insurancePolicies = [];
    state.categories = [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES];
    state.paymentMethods = [...DEFAULT_PAYMENT_METHODS];
    state.pmAddedAt = {};
    state.pmStyles = {};
    // 本机重置：连本地删除标记一起清空，确保同步时不会把任何墓碑
    //（含之前「清空全部」留下的全量墓碑、或单条删除的墓碑）传到别的设备。
    // 之后同步从云端把共享的删除标记和账本一起拉回来，本机与其它设备一致、但绝不多删。
    state.deleted = { transactions: [], categories: [], budgets: [], paymentMethods: [], accounts: [], balances: [], returns: [], members: [], insuranceMembers: [], insurance: [], insuranceTypes: [], recurring: [], cols: [], currencies: [] };
    saveState();
    renderView(state.currentView);
    refreshAccountLists();
    showToast('本机数据已清空（云端与其他设备不受影响）', 'success');
}

// ==================== 资产负债 ====================
const BAL_METRICS = {
    asset:     { name: '资产', color: '#34c759', light: 'rgba(52, 199, 89, 0.14)' },
    liability: { name: '负债', color: '#ff3b30', light: 'rgba(255, 59, 48, 0.14)' },
    net:       { name: '净资产', color: '#007aff', light: 'rgba(0, 122, 255, 0.14)' },
};
let balanceRenderToken = 0;

function accountById(id) {
    if (id === LENDING_ACCOUNT_ID) return lendingVirtualAccount();
    return state.accounts.find(a => a.id === id);
}

// 账户类型是全家共用的清单；成员维度作用在"余额记录"上，不是账户上
function balAccounts() { return state.accounts; }
function balanceMonths() { return [...new Set(state.balances.map(b => b.month))].sort(); }
function balanceYears() { return [...new Set(balanceMonths().map(m => m.slice(0, 4)))].sort(); }

// ==================== 借出款台账（v1.41.15）====================
// 台账只存「谁 / 什么时候借的 / 多少 / 大概什么时候还」，金额永远是用户自己填的。
// 不往 state.balances 写任何东西：读余额的两处汇总函数按月把「当时还没还的钱」
// 并进去，所以当月、以及翻回历史月份，资产负债表都会自动出现这笔；标记已还后自动消失。
// 录入表格读的是 balanceCellsByCurAtMonth，不走这里 —— 不用点「沿用上期」，
// 也不会被保存时当成手填的数写回去（绝不自动写余额）。
const LENDING_ACCOUNT_ID = '__lending__';
// v1.41.17：借出款单独成一类，不再塞进「其他」。这个 key 只出现在
// balancesByCat() 的汇总结果里，不是 sheetCols 的一列 —— 所以月度账单
// 不会多出一个可以手填的格子，也就不会和台账自动并进来的数双算。
const LENDING_CAT_KEY = 'lending';
function lendingOwner() {
    return (state.balanceMembers && state.balanceMembers[0]) || '本人';
}
function lendingVisibleFor(member) {
    return !member || member === 'all' || member === lendingOwner();
}
function lendingList() {
    return (state.lendings || []).filter(l => l && l.id && !l.deletedAt && Number(l.amount) > 0);
}
// 某月月末快照时仍未归还的那些笔（明细用）；repaidAt 落在当月内（含）就视为已还。
function lendingActiveAt(month) {
    if (!month) return [];
    const end = month + '-31';
    return lendingList().filter(l => {
        const from = String(l.lendDate || '').slice(0, 10);
        if (!from || from > end) return false;
        const repaid = String(l.repaidAt || '').slice(0, 10);
        return !(repaid && repaid <= end);
    }).sort((a, b) => String(a.lendDate || '').localeCompare(String(b.lendDate || '')));
}
// 某月月末快照时仍未归还的合计
function lendingOutstandingAt(month) {
    return lendingActiveAt(month).reduce((s, l) => s + (Number(l.amount) || 0), 0);
}
function lendingCatKey() {
    return LENDING_CAT_KEY;
}
function lendingVirtualAccount() {
    return { id: LENDING_ACCOUNT_ID, name: '借出款', kind: 'asset', group: '其他',
        icon: 'fa-hand-holding-dollar', color: '#8e8e93', virtual: true, bucket: 'other' };
}

// 只取「这个月本身」记过的账户。余额是快照不是流水，缺月不能拿上期顶替。
// 一个账户现在可能同时在好几个类别里有数（支付宝既有余额又有花呗），
// 所以这里返回的是该账户的**净额**：各类资产相加、负债那一类减掉。
function balancesAtMonth(month, member = state.balanceOwner) {
    const map = {};
    if (!month) return map;
    state.balances
        .filter(b => b.month === month && (member === 'all' || b.member === member))
        .forEach(b => {
            const v = Math.abs(Number(b.amount) || 0);
            const neg = isLiabCat(balanceCatOf(b));
            map[b.accountId] = (map[b.accountId] || 0) + (neg ? -v : v);
        });
    if (lendingVisibleFor(member)) {
        const v = lendingOutstandingAt(month);
        if (v) map[LENDING_ACCOUNT_ID] = (map[LENDING_ACCOUNT_ID] || 0) + v;
    }
    return map;
}

// 某月各账户的「资产」合计（不含负债类），供「账户资产构成占比」饼图与按账户明细用。
function accountAssetsAtMonth(month, member = state.balanceOwner) {
    const map = {};
    if (!month) return map;
    state.balances
        .filter(b => b.month === month && (member === 'all' || b.member === member) && !isLiabCat(balanceCatOf(b)))
        .forEach(b => { map[b.accountId] = (map[b.accountId] || 0) + Math.abs(Number(b.amount) || 0); });
    if (lendingVisibleFor(member)) {
        const v = lendingOutstandingAt(month);
        if (v) map[LENDING_ACCOUNT_ID] = (map[LENDING_ACCOUNT_ID] || 0) + v;
    }
    return map;
}

// 录入表格用：把每一格（账户 × 类别）的数原样取出来，负债类也是正数
function balanceCellsAtMonth(month, member = state.balanceOwner) {
    const cells = {};
    if (!month) return cells;
    state.balances
        .filter(b => b.month === month && (member === 'all' || b.member === member))
        .forEach(b => {
            const cat = balanceCatOf(b);
            const per = (cells[b.accountId] = cells[b.accountId] || {});
            per[cat] = (per[cat] || 0) + Math.abs(Number(b.amount) || 0);
        });
    return cells;
}

// 月度账单用：按「账户 × 币种」取某月的**原币**数额。
// 返回 { accountId: { cur: { cat: 原币数额 } } } —— 格子显示的就是这个原币数，
// 人民币换算不在这里做（换算统一在右侧合计里做）。
function balanceCellsByCurAtMonth(month, member = state.balanceOwner) {
    const cells = {};
    if (!month) return cells;
    state.balances
        .filter(b => b.month === month && (member === 'all' || b.member === member))
        .forEach(b => {
            const cat = balanceCatOf(b);
            const cur = b.cur || 'CNY';
            const raw = (b.foreign === undefined || b.foreign === null) ? b.amount : b.foreign;
            const per = (cells[b.accountId] = cells[b.accountId] || {});
            const perCur = (per[cur] = per[cur] || {});
            perCur[cat] = (perCur[cat] || 0) + Math.abs(Number(raw) || 0);
        });
    return cells;
}

// 月度账单用：按「账户 × 币种」取某月的收益与净入金（都是原币数额）
function returnsByCurAtMonth(month, member = state.balanceOwner) {
    const map = {};
    if (!month) return map;
    state.returns
        .filter(r => r.month === month && (member === 'all' || r.member === member))
        .forEach(r => {
            const cur = r.cur || 'CNY';
            const per = (map[r.accountId] = map[r.accountId] || {});
            const c = (per[cur] = per[cur] || { amount: 0, foreign: 0, flow: 0, flowForeign: 0 });
            c.amount += Number(r.amount) || 0;
            c.foreign += Number((r.foreign === undefined || r.foreign === null) ? r.amount : r.foreign) || 0;
            if (r.flow !== undefined && r.flow !== null && r.flow !== '') {
                c.flow += Number(r.flow) || 0;
                c.flowForeign += Number((r.flowForeign === undefined || r.flowForeign === null) ? r.flow : r.flowForeign) || 0;
            }
        });
    return map;
}

// 按类别汇总某月的余额：每个类别一个数（负债也是正数），跨账户直接相加。
// 这样才能把「中国银行信用卡」这一格正确算进负债，而不是跟现金净额冲掉。
function balancesByCat(month, member = state.balanceOwner) {
    const cat = {};
    if (!month) return cat;
    state.balances
        .filter(b => b.month === month && (member === 'all' || b.member === member))
        .forEach(b => {
            const c = balanceCatOf(b);
            cat[c] = (cat[c] || 0) + Math.abs(Number(b.amount) || 0);
        });
    if (lendingVisibleFor(member)) {
        const v = lendingOutstandingAt(month);
        if (v) {
            const k = lendingCatKey();
            cat[k] = (cat[k] || 0) + v;
        }
    }
    return cat;
}

// 三桶：资产 = 所有资产类别之和；负债 = 负债列之和；净资产 = 资产 − 负债
function totalsFromCat(cat) {
    let asset = 0, liability = 0;
    sheetAssetCats().forEach(c => { asset += (cat[c.key] || 0); });
    asset += Number(cat[LENDING_CAT_KEY] || 0);   // v1.41.17：借出款单独一类，仍算总资产
    sheetLiabCats().forEach(c => { liability += (cat[c.key] || 0); });
    return { asset, liability, net: asset - liability, ratio: asset > 0 ? liability / asset : 0 };
}

function monthHasRecords(month) {
    return !!month && (state.balances.some(b => b.month === month) || lendingOutstandingAt(month) > 0);
}


// 解析当前期间：返回要展示的余额月份
function balancePeriodInfo() {
    const now = new Date();
    const months = balanceMonths();
    const years = balanceYears();
    const period = state.balancePeriod;
    // v1.41.64：默认月份统一取「上个月」（当月还没记，要下月才填）。
    // 以前这里兜底用 now.getMonth()+1（当月），只有 renderBalanceSelectors 里回退上月，
    // 两条口径不一致——某些先于 selector 的路径就落到当月。
    const _pm = prevMonthYM();
    const selYear = state.balanceYear || _pm.y;
    const selMonth = state.balanceMonth || _pm.m;

    if (period === 'all') {
        const month = months[months.length - 1] || null;
        return { period, title: '最新一期', month, exact: !!month };
    }
    if (period === 'year') {
        const month = months.filter(m => m.slice(0, 4) === String(selYear)).pop() || null;
        return { period, title: `${selYear}年`, month, exact: !!month };
    }
    const key = `${selYear}-${String(selMonth).padStart(2, '0')}`;
    return { period, title: `${selYear}年${selMonth}月`, month: key, exact: months.includes(key), selYear, selMonth };
}

function renderBalanceSelectors() {
    const wrap = document.getElementById('balanceYmWrap');
    const label = document.getElementById('balanceYmLabel');
    const period = state.balancePeriod;
    if (wrap) wrap.classList.toggle('hidden', period === 'all');
    if (!label) return;
    // v1.39.75：未选过时默认停在「上个月」—— 当月通常还没记，进去会一片空白。
    // v1.41.6：只在「从未选过」时才回退上个月；用户一旦自己选了某个月（含当前月），
    // 就尊重他的选择，不再强制回退，这样净资产变动桥才能真正跟时间联动。
    const now = new Date();
    let cur = Number(state.balanceYear) || 0, cm = Number(state.balanceMonth) || 0;
    if (!cur || !cm) {
        const p = prevMonthYM();
        cur = p.y; cm = p.m;
    }
    state.balanceYear = cur;
    state.balanceMonth = cm;
    label.textContent = period === 'year' ? `${cur}年` : `${cur}年${cm}月`;
}

function updateBalanceToggleStates() {
    document.querySelectorAll('#view-balance .report-card.clickable').forEach(card => {
        card.classList.toggle('active', card.dataset.balMetric === state.balanceMetric);
    });
    document.querySelectorAll('#view-balance [data-bal-chart]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.balChart === state.balanceChartType && (btn.dataset.balDim || 'cat') === (state.balanceDim || 'cat'));
    });
    document.querySelectorAll('#view-balance [data-bal-gran]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.balGran === balanceActiveGran());
    });
    const gran = document.getElementById('balGranularity');
    if (gran) gran.classList.toggle('hidden', state.balanceChartType === 'pie');
}

function balanceActiveGran() {
    return state.balanceGran || (state.balancePeriod === 'year' ? 'month' : 'month');
}

function setBalanceMetric(metric) {
    if (state.balanceMetric === metric) return;
    state.balanceMetric = metric;
    renderBalanceChart();
    renderBalanceBreakdown();
}

// 资产负债统计：只在年报 / 总 两个视图出现，逐月一行，日期从新到旧
// v1.41.56：跟报表分析「账单统计」同一套样式 —— 汇总行 + 按年分组折叠 + 月报/年报/全部联动。
// ⚠️ 口径：余额是「月末快照」，不能像流水那样相加。所以第一行叫「期末」，只放最后一期；
//    「年均 / 月均」是各期平均，不是合计。年份行显示该年最后一期，不是把 12 个月加起来。
function renderBalanceStats() {
    const card = document.getElementById('balanceStatsCard');
    const body = document.getElementById('balanceStatsBody');
    if (!card || !body) return;
    card.classList.remove('hidden');

    const now = new Date();
    const period = state.balancePeriod;
    const _pm = prevMonthYM();
    const selYear = state.balanceYear || _pm.y;
    const selMonth = state.balanceMonth || _pm.m;
    const all = balanceMonths();
    const months = period === 'month'
        ? all.filter(m => m === `${selYear}-${String(selMonth).padStart(2, '0')}`)
        : period === 'year'
            ? all.filter(m => m.slice(0, 4) === String(selYear))
            : all;
    const subtitle = period === 'month' ? `${selYear}年${selMonth}月 · 当期`
        : period === 'year' ? `${selYear}年 · 逐月` : '全部时间 · 按年分组';
    const subEl = document.getElementById('balanceStatsSubtitle');
    if (subEl) subEl.textContent = subtitle;

    if (months.length === 0) {
        body.innerHTML = '<tr><td colspan="4" class="bs-empty">该范围还没有余额记录</td></tr>';
        return;
    }
    // 紧凑金额：去掉 ¥ 和千位分隔符，去掉多余的小数尾零，保证窄屏放得下
    const bsMoney = (v, cls) => {
        if (!moneyVisible) {
            return `<span class="bs-num${cls ? ' ' + cls : ''}">****</span>`;
        }
        const sign = v < 0 ? '-' : '';
        const abs = Math.abs(v);
        let str = abs.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
        return `<span class="bs-num${v < 0 ? ' neg' : ''}${cls ? ' ' + cls : ''}">${sign}${str}</span>`;
    };
    const totalsOf = m => totalsFromCat(balancesByCat(m));
    const snap = new Map(months.map(m => [m, totalsOf(m)]));
    const avgOf = list => {
        const n = list.length || 1;
        return ['asset', 'liability', 'net'].reduce((o, k) => {
            o[k] = list.reduce((s, m) => s + (snap.get(m)[k] || 0), 0) / n;
            return o;
        }, {});
    };
    const statCells = t => `<td>${bsMoney(t.asset, 'income')}</td><td>${bsMoney(t.liability, 'expense')}</td><td>${bsMoney(t.net)}</td>`;
    const rows = [];

    // 期末（不是合计）：只放最后一期
    rows.push(`<tr class="bs-total"><td class="bs-label" title="余额是月末快照，不能相加；这里只显示最后一期">期末 · 最后一期</td>${statCells(snap.get(months[months.length - 1]))}</tr>`);
    // 全部档：按有记录年份数平均（各年最后一期），与账单统计「年均」同一位置
    if (period === 'all') {
        const byYear = new Map();
        months.forEach(m => byYear.set(m.slice(0, 4), m));
        const yearEnds = [...byYear.values()];
        rows.push(`<tr class="bs-avg bs-avg-year"><td class="bs-label" title="按 ${byYear.size} 个有记录年份平均（各年最后一期）">年均 · ${byYear.size} 年</td>${statCells(avgOf(yearEnds))}</tr>`);
    }
    rows.push(`<tr class="bs-avg"><td class="bs-label" title="按 ${months.length} 期平均，不是合计">月均 · ${months.length} 期</td>${statCells(avgOf(months))}</tr>`);

    const rowHTML = (m, shortLabel) => {
        const [y, mm] = m.split('-');
        const dateLabel = shortLabel || (period === 'year' ? `${Number(mm)}月` : `${y}年${Number(mm)}月`);
        const rev = reviewEntryHTML('month', m, `看 ${m} 的月报`, 'balance');
        return `<tr class="bs-row${shortLabel ? ' bs-sub' : ''}" onclick="openAccountHistoryForPeriod('${m}', '${y}年${Number(mm)}月')">
            <td class="bs-label">${dateLabel}${rev}</td>
            ${statCells(snap.get(m))}
        </tr>`;
    };

    const desc = months.slice().reverse();
    if (period === 'all') {
        const byYear = new Map();
        desc.forEach(m => {
            const y = m.slice(0, 4);
            if (!byYear.has(y)) byYear.set(y, []);
            byYear.get(y).push(m);
        });
        byYear.forEach((list, y) => {
            const open = balanceYearExpanded.has(y);
            const last = list[0];   // desc 里第一个 = 该年最后一期
            const yRev = reviewEntryHTML('year', y, `看 ${y} 年的年报`, 'balance');
            rows.push(`<tr class="bs-year${open ? ' open' : ' collapsed'}" data-year="${y}" onclick="toggleBalanceYear('${y}')">
                <td class="bs-label" title="该年最后一期余额，不是 12 个月相加"><span class="bs-caret">${open ? '▾' : '▸'}</span>${y} 年${yRev}</td>
                ${statCells(snap.get(last))}
            </tr>`);
            if (open) list.forEach(m => rows.push(rowHTML(m, `${Number(m.slice(5, 7))}月`)));
        });
    } else {
        desc.forEach(m => rows.push(rowHTML(m, null)));
    }
    body.innerHTML = rows.join('');
}

function setBalanceChartType(type, dim) {
    dim = dim || 'cat';
    if (state.balanceChartType === type && (state.balanceDim || 'cat') === dim) return;
    state.balanceChartType = type;
    state.balanceDim = dim;
    renderBalanceChart();
    renderBalanceBreakdown();
}

function setBalanceGran(gran) {
    if (state.balanceGran === gran) return;
    state.balanceGran = gran;
    renderBalanceChart();
}

function balanceShowEmpty(message) {
    const empty = document.getElementById('balanceChartEmpty');
    empty.textContent = message;
    empty.classList.remove('hidden');
    document.getElementById('balanceChart').parentElement.classList.add('hidden');
    if (charts.balance) { charts.balance.destroy(); charts.balance = null; }
    updateBalanceToggleStates();
}

function balanceHideEmpty() {
    document.getElementById('balanceChartEmpty').classList.add('hidden');
    document.getElementById('balanceChart').parentElement.classList.remove('hidden');
}

function renderBalance() {
    moneyVisible = state.moneyVisibleByPage['balance'];  // 每页独立的眼睛：先按本页状态设定遮罩开关
    renderBalanceSelectors();

    const info = balancePeriodInfo();
    const recorded = monthHasRecords(info.month);
    const cat = recorded ? balancesByCat(info.month) : {};
    const t = totalsFromCat(cat);

    document.getElementById('balTotalAsset').textContent = maskMoney(t.asset);
    document.getElementById('balTotalLiability').textContent = maskMoney(t.liability);
    document.getElementById('balNetWorth').textContent = maskMoney(t.net);
    document.getElementById('balRatio').textContent = (t.ratio * 100).toFixed(1) + '%';
    const asOf = document.getElementById('balAsOf');
    asOf.textContent = !info.month
        ? '尚无记录'
        : (recorded ? `截至 ${info.month.replace('-', '年')}月` : '该期未记录');

    renderBalanceChart();
    renderBalanceBreakdown();
    renderBalanceStats();
    renderBalanceMemberBar();
    renderFamilySummary();
    renderFamilyChange();   // v1.41.92：家底变动单卡（含负债/扣负债切换，取代旧的两张卡）
    renderLendingCard();
    updateNavBadges();
}

// ==================== v1.41.92 家底变动（单卡 + 口径切换） ====================
// 展示层合并、算法层分开：含负债走 totalAssetChange，扣负债走 netWorthBridge，
// 两个口径各自算各自的三格，绝不混算。口径开关只是临时展示态，不落盘、不进云同步。
let fcCaliber = 'net';   // v1.41.94 默认扣负债(净资产)；'gross' 含负债(总资产)

function setFcCaliber(c) {
    fcCaliber = (c === 'net') ? 'net' : 'gross';
    document.querySelectorAll('#fcCaliber [data-fc-caliber]').forEach(b =>
        b.classList.toggle('active', b.dataset.fcCaliber === fcCaliber));
    renderFamilyChange();
}

// 当前口径下的一句话说明；detailRows 放口径专属细节（待核对/固定资产等）
function fcData() {
    const member = state.balanceOwner;
    if (fcCaliber === 'net') {
        // 扣负债：净资产变动桥（现成算法，不改）
        const info = balancePeriodInfo();
        const mp = netBridgeMonths(info);
        if (!mp) return null;
        const b = netWorthBridge(mp.cur, mp.prev, mp.range);
        if (!b.closeKnown) return null;
        const rest = b.unexplained + b.fixedMove;   // 剩下的 = 待核对 + 固定资产变动
        return {
            caliber: 'net', title: info.title, member,
            open: b.open, close: b.close, total: b.delta,
            self: b.saved, market: b.profit, rest,
            // v1.42.0：结余下面的说明从静态文字换成这个区间的具体收入/支出金额
            selfLabel: '结余', selfSub: `收 ${maskMoney(b.income)} − 支 ${maskMoney(b.expense)}`,
            marketLabel: '市场赚的', marketSub: '投资收益',
            restLabel: '待核对 + 固定资产', restSub: b.balanced ? '对得上账' : '含未对上的差',
            caliberNote: '扣掉欠债 · 真正属于你的身家变化',
            detail: buildFcNetDetail(b),
        };
    }
    // 含负债：总资产变动（现成算法，不改）
    // v1.41.94：净入金并入「其他」——用户平时不填净入金，单列一格恒为「—」没意义。
    // 净入金本就是"除投资收益外自己弄来的钱"，归到「其他」口径自洽：其他 = 总资产变动 − 投资收益。
    const t = totalAssetChange();
    if (!t.months.length || t.delta === null) return null;
    const otherMerged = t.other === null ? null : t.other + (t.flow || 0);
    return {
        caliber: 'gross', title: t.info.title, member,
        open: t.open, close: t.close, total: t.delta,
        self: null, market: t.profit, rest: otherMerged, hideSelf: true,
        selfLabel: '', selfSub: '',
        marketLabel: '市场赚的', marketSub: '投资收益',
        restLabel: '其他', restSub: '净入金 / 日常收支 / 还贷 / 非投资账户',
        caliberNote: '含负债 · 你名下所有资产的总盘子变化',
        detail: null,
    };
}

function buildFcNetDetail(b) {
    const sign = v => maskMoneySigned(v);
    const rows = [
        { k: '结余（收入 − 支出）', v: b.saved, cls: b.saved >= 0 ? 'up' : 'down', note: `${sign(b.income)} 收 / ${maskMoney(b.expense)} 支` },
    ];
    if (b.fixedTouched && Math.abs(b.fixedMove) > 0.005) {
        rows.push({ k: '固定资产市值变动', v: b.fixedMove, cls: b.fixedMove >= 0 ? 'up' : 'down', note: '房产 / 车辆期末减期初，不用另录收益' });
    }
    rows.push({ k: '待核对差额', v: b.unexplained, cls: b.balanced ? 'ok' : 'warn', note: b.balanced ? '两套记录对得上' : '可能有漏记流水或余额记错' });
    return rows;
}

// v1.41.94 逐月三条线：家底涨的 / 市场赚的 / 其他（其他 = 家底涨的 − 市场赚的）。
// 去掉原「自己弄来的」（净入金/结余）那条线——用户平时不填，恒贴地没意义；两种口径统一这三条。
// v1.42.11：为「资产怎么来的」堆叠面积图，额外把每一期拆成结余(saved)与「其他明细」
// （rest = 待核对差额 + 固定资产市值变动，net 口径）逐月累计。恒等式：
//   Σdelta = Σsaved + Σprofit + ΣfixedMove + Σunexplained，三层加起来正好 = 家底涨的。
// 只新增字段，不动原 total/market/other 的口径，旧的三条线逻辑与历史测试不受影响。
function fcSeries() {
    const member = state.balanceOwner;
    const info = balancePeriodInfo();
    const mp = netBridgeMonths(info);
    if (!mp) return { labels: [], total: [], market: [], other: [], saved: [], rest: [] };
    const keys = [mp.prev].concat(mp.range.filter(m => m !== mp.prev));
    const labels = [], total = [], market = [], other = [], saved = [], rest = [];
    let baseNet = null, baseAsset = null, accMarket = 0, accSaved = 0, accRest = 0;
    keys.forEach((m, i) => {
        const cat = balancesByCat(m, member);
        const has = Object.keys(cat).length > 0;
        const tt = has ? totalsFromCat(cat) : null;
        if (i === 0) {
            baseNet = tt ? tt.net : null;
            baseAsset = tt ? tt.asset : null;
            labels.push(m.replace('-', '年') + '月');
            total.push(0); market.push(0); other.push(0); saved.push(0); rest.push(0);
            return;
        }
        const tv = (fcCaliber === 'net')
            ? (tt && baseNet !== null ? Math.round((tt.net - baseNet) * 100) / 100 : null)
            : (tt && baseAsset !== null ? Math.round((tt.asset - baseAsset) * 100) / 100 : null);
        let mv, sv = null, rv = null;
        if (fcCaliber === 'net') {
            const b = netWorthBridge(m, keys[i - 1]);
            accMarket += b.profit;
            accSaved += b.saved;
            accRest += (b.unexplained + b.fixedMove);
            mv = Math.round(accMarket * 100) / 100;
            sv = Math.round(accSaved * 100) / 100;
            rv = Math.round(accRest * 100) / 100;
        } else {
            accMarket += returnSummary([m], member).total;
            mv = Math.round(accMarket * 100) / 100;
        }
        total.push(tv);
        market.push(mv);
        other.push(tv === null ? null : Math.round((tv - mv) * 100) / 100);
        saved.push(tv === null ? null : sv);
        rest.push(tv === null ? null : rv);
        labels.push(m.replace('-', '年') + '月');
    });
    return { labels, total, market, other, saved, rest };
}

function renderFamilyChange() {
    const card = document.getElementById('familyChangeCard');
    if (!card) return;
    const d = fcData();
    if (!d) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');
    document.getElementById('fcPeriod').textContent = `（${d.title}）`;
    // v1.41.95：口径说明那行已删，靠顶部「扣负债/含负债」开关区分，不再写 caliberNote

    // 一个总额
    const hv = document.getElementById('fcTotal');
    const tone = d.total > 0.005 ? 'up' : (d.total < -0.005 ? 'down' : '');
    hv.className = 'fc-total ' + tone;
    hv.textContent = !moneyVisible ? '****'
        : (d.total < -0.005 ? '−' : '') + formatCurrency(Math.abs(d.total));
    document.getElementById('fcRange').textContent = (d.open !== null && d.close !== null)
        ? `${maskMoney(d.open)} → ${maskMoney(d.close)}` : '';

    // 三格来源
    const parts = document.getElementById('fcParts');
    const part = (cls, label, val, sub) => {
        // v1.41.94：正数不加「+」号（红色由 .up 控制），负数沿用 formatCurrency 的「-」号
        const t = (val === null || val === undefined) ? '<span class="tac-na">—</span>'
            : _esc(maskMoney(val));
        const dir = (val === null || val === undefined) ? '' : ((val > 0.005) ? ' up' : (val < -0.005 ? ' down' : ''));
        return `<div class="fc-part ${cls}${dir}"><span class="fp-k">${_esc(label)}</span>`
            + `<span class="fp-v">${t}</span><span class="fp-s">${_esc(sub)}</span></div>`;
    };
    // 含负债口径隐藏净入金格（已并入「其他」），只显示市场赚的 / 其他
    parts.innerHTML = (d.hideSelf ? '' : part('self', d.selfLabel, d.self, d.selfSub))
        + part('market', d.marketLabel, d.market, d.marketSub)
        + part('rest', d.restLabel, d.rest, d.restSub);
    parts.classList.toggle('fc-parts-2', !!d.hideSelf);

    // 明细
    const rows = document.getElementById('fcRows');
    const note = document.getElementById('fcNote');
    if (d.detail && d.detail.length) {
        rows.innerHTML = d.detail.map(r => `<div class="bridge-row ${r.cls}">`
            + `<span class="br-key">${_esc(r.k)}</span><span class="br-val">${maskMoneySigned(r.v)}</span>`
            + (r.note ? `<span class="br-note">${_esc(r.note)}</span>` : '') + '</div>').join('');
        note.innerHTML = `<i class="fa-solid fa-circle-info"></i> 口径说明：三格加起来＝家底变动；「${_esc(d.restLabel)}」是扣掉前两项后剩下的，不是算错。`;
    } else {
        rows.innerHTML = '';
        note.innerHTML = `<i class="fa-solid fa-circle-info"></i> 口径说明：三格加起来＝总资产变动；「其他资产变动」含日常收支、还贷和非投资账户的变化，通常不为 0。`;
    }
    drawFcChart();
}

function drawFcChart() {
    const canvas = document.getElementById('fcChart');
    if (!canvas) return;
    const s = fcSeries();
    const empty = document.getElementById('fcChartEmpty');
    const pctSum = document.getElementById('fcPctSum');
    if (s.labels.length < 2 || s.total.filter(v => v !== null).length < 2) {
        if (empty) { empty.textContent = '这段时间只有不到两个月记了余额，看不出趋势'; empty.classList.remove('hidden'); }
        if (pctSum) pctSum.classList.add('hidden');
        if (charts.fc) { charts.fc.destroy(); charts.fc = null; }
        return;
    }
    if (empty) empty.classList.add('hidden');
    if (typeof Chart === 'undefined') { loadChartLib().then(drawFcChart).catch(() => {}); return; }
    if (charts.fc) { charts.fc.destroy(); charts.fc = null; }
    const palette = chartPalette();
    // v1.41.92：这张图同步绘制、只在资产负债页调用，直接用当前 moneyVisible，
    // 不调 chartMaskFor（它会按页重设全局，切口径时反而把 hero 的数字打成 ****）
    const mm = moneyVisible ? formatCurrency : () => '****';
    const wan = v => (Math.abs(v) >= 10000 ? (v / 10000).toFixed(1) + '万' : v);
    const isNet = fcCaliber === 'net';
    // v1.42.12：总额线（家底涨的）单独一条、不参与堆叠，画在最上面做「总盘子」；
    // 下面三层(两层)是来源，堆叠面积，加总 = 家底涨的。
    // 占比改按「绝对值」算：分母 = 各层绝对值之和，占比恒为正、三层和 = 100%，
    // 正负号交给金额本身的红涨绿跌去体现，不再出现「结余负但占比正」的怪相。
    const layers = isNet
        ? [
            { key: 'saved', label: '结余', data: s.saved, color: '#3b82f6' },
            { key: 'market', label: '市场赚的', data: s.market, color: '#f59e0b' },
            { key: 'rest', label: '待核对+固定资产', data: s.rest, color: '#10b981' },
          ]
        : [
            { key: 'market', label: '市场赚的', data: s.market, color: '#f59e0b' },
            { key: 'other', label: '其他', data: s.other, color: '#10b981' },
          ];
    const stackDs = layers.map(L => ({
        label: L.label, data: L.data, stack: 'source',
        borderWidth: 1, borderColor: L.color, backgroundColor: L.color,
        tension: 0.3, pointRadius: 0, pointHoverRadius: 4, fill: true,
    }));
    // 总额线：单独 stack，不堆叠，颜色用紫（跟总额框同色），带数据点。
    // 放在数组最后，让 Chart.js 最后画它 —— 面积层先画、总额线压在最上面，不被盖住。
    const totalDs = {
        label: '家底涨的', data: s.total, stack: 'total',
        borderColor: '#a855f7', backgroundColor: '#a855f7', borderWidth: 2.5,
        tension: 0.3, pointRadius: 0, pointHoverRadius: 5, fill: false,
    };
    const ds = [...stackDs, totalDs];
    // 计算某一月各来源的构成占比（按绝对值：各层 |值| 之和为分母，占比 0~100% 恒正、和=100%）
    const pctOf = (i) => {
        const vals = layers.map(L => L.data[i]);
        if (vals.some(v => v === null || v === undefined)) return null;
        const denom = vals.reduce((a, v) => a + Math.abs(v), 0);
        if (denom < 0.005) return null;
        const out = {};
        layers.forEach((L, k) => { out[L.key] = Math.round((Math.abs(vals[k]) / denom) * 1000) / 10; });
        return out;
    };
    // 底部常驻：最新一个月的构成占比
    const lastIdx = s.total.length - 1;
    const paintPctSum = () => {
        if (!pctSum) return;
        const p = pctOf(lastIdx);
        if (!p) { pctSum.classList.add('hidden'); return; }
        const bits = layers.map(L => {
            const v = p[L.key];
            const val = v === null ? '—' : v + '%';
            return `<span class="fc-ps-item"><i class="fc-ps-dot" style="background:${L.color}"></i>${_esc(L.label)} ${val}</span>`;
        }).join('');
        pctSum.innerHTML = `<span class="fc-ps-label">${_esc(s.labels[lastIdx])} 资产构成</span>` + bits;
        pctSum.classList.remove('hidden');
    };
    const paint = () => {
        // v1.41.95：以前读 --viz-series-*，但那几个变量从没定义过、注入失败就回落成黑白。
        // 写死固定鲜艳色，Mac 原生壳和手机都稳定彩色，不再依赖外部注入。
        charts.fc = new Chart(canvas.getContext('2d'), {
            type: 'line',
            data: { labels: s.labels, datasets: ds },
            plugins: [chartCrosshairPlugin(entries => {
                const idx = entries.length ? entries[0].dataIndex : lastIdx;
                const head = (entries.length && entries[0].label) ? entries[0].label : s.labels[idx];
                const p = pctOf(idx);
                const parts = layers.map(L => {
                    const v = L.data[idx];
                    const amt = (v === null || v === undefined) ? '该月未记' : mm(v);
                    const pv = (p && p[L.key] !== undefined) ? `（占 ${p[L.key]}%）` : '';
                    return `${L.label} ${amt}${pv}`;
                });
                // 总额单独一行，不占百分比（它是分母参照，不是「来源」之一）
                const tv = s.total[idx];
                const tAmt = (tv === null || tv === undefined) ? '该月未记' : mm(tv);
                return `${head}  家底涨的 ${tAmt} · ${parts.join(' · ')}`;
            })],
            options: {
                ...chartReadOptions(), responsive: true, maintainAspectRatio: false,
                plugins: {
                    legend: { display: true, position: 'bottom', labels: { color: palette.text, boxWidth: 12, font: { size: 10 } } },
                    tooltip: { callbacks: { label: c => {
                        // 鼠标 hover 走 Chart.js 默认 tooltip（chartCrosshair 的 format 只在触屏触发），
                        // 所以百分比要在这里补上，否则桌面鼠标悬停看不到占比。
                        if (c.raw === null || c.raw === undefined) return `${c.dataset.label}: 该月未记余额`;
                        const layer = layers.find(L => L.label === c.dataset.label);
                        const p = pctOf(c.dataIndex);
                        const pv = (layer && p && p[layer.key] !== undefined) ? `（占 ${p[layer.key]}%）` : '';
                        return `${c.dataset.label}: ${mm(c.raw)}${pv}`;
                    } } },
                },
                scales: {
                    x: { stacked: true, grid: { display: false }, ticks: { color: palette.text, font: { size: 10 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
                    y: { stacked: true, position: 'left', grid: { color: palette.grid }, ticks: { color: palette.text, font: { size: 10 }, callback: wan } },
                },
            },
        });
        paintPctSum();
    };
    paint();
}

function onFcDetailToggle() {
    // 明细里没有 canvas 了，展开无需重画；留空函数给 ontoggle 用
}

// ==================== 净资产变动桥 ====================
// 流水和余额快照是两套独立记录：收入支出走流水，市值涨跌走余额。
// 两边一减，剩下的"待核对"就是漏记、多记或者没录的收益 —— 这才是这张图的价值。
//
// v1.41.9：年 / 全部 是「一段时期」而不是「一个月」。期初是期初月月末的快照、期末是期末月月末的快照，
// 所以 (期初, 期末] 之间每个月的流水和收益都得累加；只算期末那一个月的话，中间月份会凭空消失、
// 全砸进「待核对差额」，算出一张假账。
// 区间按自然月列出（不是只挑有余额记录的月）—— 流水和收益常常记在没记余额的月份里。
function monthsBetween(prev, cur) {
    const out = [];
    if (!prev || !cur || prev >= cur) return out;
    let m = nextMonthOf(prev), guard = 0;
    while (m && m <= cur && guard++ < 600) { out.push(m); m = nextMonthOf(m); }
    return out;
}

function netWorthBridge(month, prevMonth, rangeMonths) {
    const member = state.balanceOwner;
    const prev = prevMonth || previousMonthOf(month);
    const prevCat = prev ? balancesByCat(prev, member) : {};
    const curCat = balancesByCat(month, member);
    const openT = totalsFromCat(prevCat);
    const closeT = totalsFromCat(curCat);
    // 不传区间 = 单月老口径（月度结账清单仍这么调），行为逐字节不变
    let range = (rangeMonths && rangeMonths.length)
        ? rangeMonths.slice()
        : (prev ? monthsBetween(prev, month) : [month]);
    if (!range.length) range.push(month);
    const inRange = new Set(range);
    const txns = state.transactions.filter(t => inRange.has(getMonthKey(t.date))
        && (member === 'all' || t.member === member));
    const income = txns.filter(t => t.type === 'income').reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const expense = txns.filter(t => t.type === 'expense').reduce((s, t) => s + (Number(t.amount) || 0), 0);
    let profit = 0;
    range.forEach(m => {
        const retMap = returnsAtMonth(m, member);
        Object.keys(retMap).forEach(k => { profit += Number(retMap[k]) || 0; });
    });
    // 固定资产（按用户归类：房产 / 车辆 / 长期持有物）升值没人录收益，但确实改变净资产，
    // 单独拆出来才不会全砸进「待核对」。取期末与期初的余额差，跨期天然成立。
    let fixedMove = 0, fixedTouched = false;
    sheetAssetCats().forEach(c => {
        if ((state.balClassTags[c.key] || '') !== '固定资产') return;
        if (prevCat[c.key] === undefined || curCat[c.key] === undefined) return;
        fixedTouched = true;
        fixedMove += (Number(curCat[c.key]) || 0) - (Number(prevCat[c.key]) || 0);
    });
    const delta = closeT.net - openT.net;
    const saved = income - expense;
    const unexplained = delta - saved - profit - fixedMove;
    // 同一个封顶容差：按本期实际变动量算，但最多放过 500 元
    const tol = reconTolerance(delta);
    return {
        month, prev, range, open: openT.net, close: closeT.net, income, expense, saved, profit,
        fixedMove, fixedTouched, delta, unexplained, txnCount: txns.length,
        openKnown: Object.keys(prevCat).length > 0,
        closeKnown: Object.keys(curCat).length > 0,
        balanced: Math.abs(unexplained) <= tol,
    };
}

// v1.41.9：净资产变动桥跟随上方时间选择器，年 / 全部 改按「一段时期」累计。
// month：选定月 vs 上月，累计 1 个月（老行为不变）。
// year ：去年最后一个有余额记录的月 → 今年最后一个有余额记录的月；
//        去年没记录 / 账本今年才开始 → 从账本最早那个月算起。
// all  ：账本最早那个月 → 最新那个月，一直以来的累计。
// 期初月本身是「月末快照」，所以累计区间是 (期初, 期末]。
function netBridgeMonths(info) {
    const months = balanceMonths();
    if (!months.length) return null;
    let cur, prev, fallback = null;

    if (info.period === 'all') {
        cur = months[months.length - 1];
        prev = months[0];
        if (prev === cur) { prev = previousMonthOf(cur); fallback = 'firstMonthOnly'; }
        else fallback = 'fromFirst';
    } else if (info.period === 'year') {
        const selYear = state.balanceYear || new Date().getFullYear();
        const inYear = months.filter(m => m.slice(0, 4) === String(selYear));
        if (!inYear.length) return null;
        cur = inYear[inYear.length - 1];
        const prevYear = months.filter(m => m.slice(0, 4) === String(selYear - 1));
        if (prevYear.length) {
            prev = prevYear[prevYear.length - 1];   // 不硬凑去年 12 月，用最后一个真记过的月
        } else {
            prev = months[0];                       // 今年才开始 → 从账本最早那个月算起
            fallback = 'noLastYear';
        }
        if (prev === cur) { prev = previousMonthOf(cur); fallback = 'firstMonthOnly'; }
    } else {
        cur = info.month;
        if (!cur) return null;
        prev = previousMonthOf(cur);
    }
    const range = prev ? monthsBetween(prev, cur) : [cur];
    if (!range.length) range.push(cur);
    return { cur, prev, range, fallback };
}

function renderNetBridge() {
    const card = document.getElementById('bridgeCard');
    if (!card) return;
    const info = balancePeriodInfo();
    const mp = netBridgeMonths(info);
    if (!mp) { card.classList.add('hidden'); return; }
    const b = netWorthBridge(mp.cur, mp.prev, mp.range);
    if (!b.closeKnown) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');

    const fmtM = m => m ? `${Number(m.slice(0, 4))}年${Number(m.slice(5, 7))}月` : '';
    const owner = state.balanceOwner === 'all' ? '全家合计' : state.balanceOwner;
    const periodTitle = info.period === 'year'
        ? `${state.balanceYear || new Date().getFullYear()} 全年变动`
        : (info.period === 'all' ? '历来累计' : fmtM(mp.cur));
    document.getElementById('bridgeSubtitle').textContent = `${periodTitle} · ${owner}`;

    const isRange = b.range.length > 1;
    const sign = v => maskMoneySigned(v);

    // v1.41.63：等式化——「变动 = 结余 + 投资收益」，涨跌上色（增加红/减少绿，跟随 --expense/--income），
    // 减少带「−」号；副行从「从 X 到 Y」改成「X-Y」。旧的「净资产增加/减少」大字行删掉。算法一行没动。
    const hero = document.getElementById('bridgeHero');
    if (hero) {
        const tone = v => v > 0.005 ? 'be-up' : (v < -0.005 ? 'be-down' : 'be-flat');
        // 正数不带 + 号（更清爽），负数保留「−」；取绝对值，闭眼时打码。
        // 等式中间的 + / − 是运算符（结余 ± 投资收益），由 bridgeProfitOp 单独控制，不受这里影响。
        const signed = v => !moneyVisible ? '****'
            : (v < -0.005 ? '−' : '') + formatCurrency(Math.abs(v));
        hero.className = 'bridge-hero';
        const hv = document.getElementById('bridgeHeroVal');
        hv.textContent = signed(b.delta); hv.className = 'be-val ' + tone(b.delta);
        const sv = document.getElementById('bridgeSavedVal');
        sv.textContent = signed(b.saved); sv.className = 'be-val ' + tone(b.saved);
        const po = document.getElementById('bridgeProfitOp');
        po.textContent = b.profit < -0.005 ? '−' : '+';
        const pv = document.getElementById('bridgeProfitVal');
        pv.textContent = moneyVisible ? formatCurrency(Math.abs(b.profit)) : '****';
        pv.className = 'be-val ' + tone(b.profit);
        document.getElementById('bridgeHeroSub').textContent = `${maskMoney(b.open)}-${maskMoney(b.close)}`;
        // v1.41.68：按最长数字位数分档，让手机端每档都尽量填满一行、左右留白均衡（短数字放大、长数字缩小）。
        // Mac 端 CSS 不读这些标记，桌面字号原样。闭眼全是 **** 时按最短档处理。
        const eq = hero.querySelector('.bridge-eq');
        if (eq) {
            const maxLen = moneyVisible
                ? Math.max(...[b.delta, b.saved, b.profit].map(v => formatCurrency(Math.abs(v)).length))
                : 0;
            eq.classList.remove('be-len-a', 'be-len-b', 'be-len-c', 'be-compact', 'be-len-d');
            if (maxLen <= 5) eq.classList.add('be-len-a');
            else if (maxLen <= 7) eq.classList.add('be-len-b');
            else if (maxLen <= 8) eq.classList.add('be-len-c');
            else if (maxLen <= 10) eq.classList.add('be-compact');
            else eq.classList.add('be-compact', 'be-len-d');
        }
    }

    // 期初 / 期末净资产两行删掉（重点块已经写了 X-Y），投资收益已经在等式里，明细也删掉
    const rows = [
        { k: isRange ? '本期储蓄（收入−支出）' : '本月储蓄（收入−支出）', v: b.saved, cls: b.saved >= 0 ? 'up' : 'down', kind: 'change', note: `${sign(b.income)} 收 / ${maskMoney(b.expense)} 支` },
    ];
    if (b.fixedTouched && Math.abs(b.fixedMove) > 0.005) {
        rows.push({ k: '固定资产市值变动', v: b.fixedMove, cls: b.fixedMove >= 0 ? 'up' : 'down', kind: 'change', note: '房产 / 车辆期末与期初余额的差值，不用另录收益' });
    }
    rows.push({
        k: '待核对差额', v: b.unexplained, cls: b.balanced ? 'ok' : 'warn', kind: 'check',
        note: b.balanced ? '两套记录对得上'
            : (b.unexplained < 0
                ? '少了一笔支出或多记了一笔收入；也可能是分红既进了流水又算进了收益（重复计算）'
                : '多了一笔收入，或有市值变动没录成收益'),
    });
    document.getElementById('bridgeRows').innerHTML = rows.map(r => `
        <div class="bridge-row ${r.cls} ${r.kind}">
            <span class="br-key">${_esc(r.k)}</span>
            <span class="br-val">${r.plain ? maskMoney(r.v) : sign(r.v)}</span>
            ${r.note ? `<span class="br-note">${_esc(r.note)}</span>` : ''}
        </div>`).join('');

    // 数据说明：把「这段时间到底算了哪些月、有多少月真有余额」明写出来，
    // 免得去年没数据时又像"选了年却没变化"，也免得中间漏填余额看不出来。
    const recorded = b.range.filter(m => Object.keys(balancesByCat(m, state.balanceOwner)).length > 0).length;
    const spanTxt = `${fmtM(b.range[0])} → ${fmtM(mp.cur)}，共 ${b.range.length} 个月，其中 ${recorded} 个月有余额记录`;
    const fallbackTxt = mp.fallback === 'noLastYear'
        ? '去年没有余额记录，本期从账本最早那个月算起。'
        : (mp.fallback === 'fromFirst' ? '从账本最早那个月累计到现在。'
        : (mp.fallback === 'firstMonthOnly' ? '目前只有一个月有余额记录，先按单月显示，多记几个月会自动累计。' : ''));
    const note = document.getElementById('bridgeNote');
    note.innerHTML = b.openKnown
        ? `<i class="fa-solid fa-circle-info"></i> <b>数据说明</b>：统计区间 ${spanTxt}。${fallbackTxt}<br>本期净资产变动 ${sign(b.delta)}。账户之间互转不影响净资产，所以不出现在这张图里；"待核对"通常来自漏记流水、余额记错，或有账户升值但没录收益。`
        : `<i class="fa-solid fa-triangle-exclamation"></i> 缺少 ${b.prev ? fmtM(b.prev) : '上个月'} 的余额，期初按 0 算，"待核对"这一项没有意义 —— 补上上月余额后才有参考价值。<br><b>数据说明</b>：统计区间 ${spanTxt}。${fallbackTxt}`;

    // v1.41.62：明细收进折叠后，瀑布图所在的容器默认 display:none，
    // Chart.js 在隐藏容器里量不到尺寸会画出空白图。所以先把 b 存起来，
    // 展开时（onBridgeDetailToggle）或本就已展开时才真正绘制。
    lastBridgeData = b;
    const detailOpen = !!(document.getElementById('bridgeDetail') && document.getElementById('bridgeDetail').open);
    if (!detailOpen) return;
    if (typeof Chart === 'undefined') { loadChartLib().then(() => drawBridgeChart(lastBridgeData)).catch(() => {}); return; }
    drawBridgeChart(b);
}

// 存最近一次算出的桥数据，供「展开看明细」时补画瀑布图
let lastBridgeData = null;
function onBridgeDetailToggle() {
    const detail = document.getElementById('bridgeDetail');
    if (!detail || !detail.open || !lastBridgeData) return;
    if (typeof Chart === 'undefined') { loadChartLib().then(() => drawBridgeChart(lastBridgeData)).catch(() => {}); return; }
    drawBridgeChart(lastBridgeData);
}

function drawBridgeChart(b) {
    const canvas = document.getElementById('bridgeChart');
    if (!canvas) return;
    if (charts.bridge) { charts.bridge.destroy(); charts.bridge = null; }
    const ctx = canvas.getContext('2d');
    const textColor = chartPalette().text;
    let run = b.open;
    const steps = [[0, b.open]];
    const labels = ['期初', '储蓄', '投资收益'];
    const colors = ['#aeaeb2',
        b.saved >= 0 ? '#34c759' : '#ff3b30',
        b.profit >= 0 ? '#34c759' : '#ff3b30'];
    steps.push([run, run + b.saved]); run += b.saved;
    steps.push([run, run + b.profit]); run += b.profit;
    if (b.fixedTouched && Math.abs(b.fixedMove) > 0.005) {
        labels.push('固定资产');
        colors.push(b.fixedMove >= 0 ? '#34c759' : '#ff3b30');
        steps.push([run, run + b.fixedMove]); run += b.fixedMove;
    }
    labels.push('待核对', '期末');
    colors.push(b.balanced ? '#aeaeb2' : '#ff9500', '#0a84ff');
    steps.push([run, run + b.unexplained]);
    steps.push([0, b.close]);
    charts.bridge = new Chart(ctx, {
        type: 'bar',
        data: {
            labels,
            datasets: [{ data: steps, backgroundColor: colors, borderRadius: 4, barPercentage: 0.68 }],
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: c => maskMoney(Math.abs(c.raw[1] - c.raw[0])) } },
            },
            scales: {
                x: { grid: { display: false }, ticks: { color: textColor, font: { size: 11 } } },
                y: { ticks: { color: textColor, font: { size: 10 }, callback: (v) => state.settings.currency + (Math.abs(v) >= 10000 ? (v / 10000).toFixed(0) + '万' : v) } },
            },
        },
    });
}

// ==================== 本月结账清单 ====================
// 只算"你一直在记的"账户：某个账户历史上记过余额，才认为这个月也该有；
// 从没记过的（比如一直没用的小额应收）不该天天挂在待办里。
function balanceCandidateAccounts() {
    const defaultIds = new Set(DEFAULT_ACCOUNTS.map(a => a.id));
    const held = new Set(state.balances.map(b => b.accountId));
    return balAccounts().filter(a => held.has(a.id) || !defaultIds.has(a.id));
}

function closeChecklist(month) {
    const member = state.balanceOwner;
    // 周期账改成待确认后，"这个月有几笔还没入账"也是每月要做的一步
    const pend = state.pendingRecurring.filter(p => p.date && p.date.slice(0, 7) === month);
    const map = balancesAtMonth(month, member);
    const cands = balanceCandidateAccounts();
    const excl = state.closedExclude || {};
    const missingBal = cands.filter(a => (map[a.id] === undefined || map[a.id] === null) && !excl[a.id]);
    const excludedCount = cands.filter(a => excl[a.id] && (map[a.id] === undefined || map[a.id] === null)).length;
    const invIds = investmentAccountIds();
    const retMap = returnsAtMonth(month, member);
    // 只挑"这个月有余额、却没录收益"的投资账户：没余额的账户本来就不用录
    const missingRet = invIds.filter(id => map[id] !== undefined && (retMap[id] === undefined || retMap[id] === null))
        .map(id => accountById(id)).filter(Boolean);
    const b = netWorthBridge(month);
    const items = [];

    if (cands.length === 0) {
        items.push({ state: 'info', text: '还没有需要记余额的账户', act: null });
    } else if (missingBal.length === 0 && excludedCount === 0) {
        items.push({ state: 'ok', text: `余额已记齐（${cands.length} 个账户）`, act: null });
    } else if (missingBal.length === 0 && excludedCount > 0) {
        items.push({
            state: 'info',
            text: `余额已记齐（已排除 ${excludedCount} 个无余额账户）`,
            act: { label: '恢复', run: () => clearAllClosedExclude() },
        });
    } else {
        items.push({
            state: 'warn',
            text: `还有 ${missingBal.length} 个账户没记余额：${missingBal.map(a => a.name).join('、')}`,
            act: { label: '去记余额', run: () => openBalanceModal(month) },
            excludeAct: { label: '排除异常', run: () => openExcludeBalanceSheet(month, missingBal) },
        });
    }

    items.push(invIds.length === 0
        ? { state: 'info', text: '没有归类为稳健理财 / 长期投资的账户，跳过收益核对', act: null }
        : missingRet.length === 0
            ? { state: 'ok', text: '投资账户本月收益都已录入', act: null }
            : {
                state: 'warn',
                text: `${missingRet.length} 个投资账户没录本月收益：${missingRet.map(a => a.name).join('、')}`,
                act: { label: '去记收益', run: () => openReturnModal(month) },
            });

    if (!b.openKnown && !b.closeKnown) {
        items.push({ state: 'info', text: '上个月和这个月的余额都没记，暂时无法核对对不对得上', act: null });
    } else if (!b.openKnown) {
        items.push({ state: 'info', text: '缺少上个月的余额，暂时无法核对这个月对不对得上', act: null });
    } else if (!b.closeKnown) {
        // v1.41.73：这个月一个余额都没记时，期末净资产会被当成 0，
        // 差额等于把整份家底报成「对不上」——数字吓人且毫无意义。缺期末就不给结论。
        items.push({ state: 'info', text: '这个月还没记余额，暂时无法核对对不对得上', act: null });
    } else {
        items.push(b.balanced
            ? { state: 'ok', text: '流水与余额对得上', act: null }
            : {
                state: 'warn',
                text: `有 ${maskMoney(Math.abs(b.unexplained))} 对不上：可能是漏记流水、余额记错，或者收益没录`,
                // 变动桥在资产负债页里；清单搬到报表页之后，光 scrollIntoView
                // 会滚到一个 display:none 的元素上，点了没反应 —— 必须先切页。
                act: { label: '看变动明细', run: () => {
                    switchView('balance');
                    setTimeout(() => document.getElementById('bridgeCard')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
                } },
            });
    }

    // 周期账待确认：这个月有几笔房租/工资还压在队列里没入账
    if (pend.length) {
        items.push({
            state: 'warn',
            text: `这个月有 ${pend.length} 笔周期账还没确认入账`,
            act: { label: '去确认', run: () => { switchView('transactions'); openRecurQueue(); } },
        });
    }

    // ⑤ 同步状态：月结最怕拿着一份旧账在核对
    const DAY = 86400000;
    const _rem = remoteSyncCfg;
    const _exp = _rem.tokenExpiresAt;
    const _expired = _exp && Date.now() > _exp;
    const _near = _exp && !_expired && (_exp - Date.now()) <= 14 * DAY;
    // v1.41.55：Mac 和手机共用这一句。以前手机那句只说「云同步已开启」+「数据自动同步」，
    // 看不到上次成功的时间，就没法判断同步到底有没有跑成功。
    const _syncOkText = `云同步已开启（上次同步 ${_rem.lastSyncAt ? relTimeText(_rem.lastSyncAt) : '尚未同步'}）`;

    if (isElectron()) {
        // Mac 原生壳：iCloud 同步 + 云同步（GitHub Token）开启情况一起看
        if (typeof iCloudSyncEnabled === 'undefined' || !iCloudSyncEnabled) {
            items.push({ state: 'info', text: '未开启 iCloud 同步，请确认手机数据已通过「导入 / 合并」传过来', act: null });
        } else {
            const age = iCloudLastSyncTime ? Math.floor((Date.now() - iCloudLastSyncTime) / DAY) : null;
            items.push(age === null
                ? { state: 'warn', text: '本机还没从 iCloud 同步过，先拉一次最新数据再核对这个月',
                    act: { label: '立即同步', run: () => syncFromICloudNow() } }
                : age >= 3
                    ? { state: 'warn', text: `已经 ${age} 天没同步 iCloud，手机上的新记录可能还没过来`,
                        act: { label: '立即同步', run: () => syncFromICloudNow() } }
                    : { state: 'ok', text: `iCloud 同步正常（${relTimeText(iCloudLastSyncTime)}）`, act: null });
        }
        // 云同步（GitHub Token）开启情况：快到期 / 已到期在这里提示，点「去设置」直接跳到 GitHub Token 设置
        if (!_rem.enabled) {
            items.push({ state: 'info', text: '云同步（GitHub Token）未开启', act: null });
        } else if (_expired) {
            items.push({ state: 'warn', text: '云同步 Token 已过期，同步已停止', act: { label: '去设置', run: openRemoteSyncSettings } });
        } else if (_near) {
            const _d = Math.ceil((_exp - Date.now()) / DAY);
            items.push({ state: 'warn', text: `云同步 Token 还有 ${_d} 天到期`, act: { label: '去设置', run: openRemoteSyncSettings } });
        } else {
            items.push({ state: 'ok', text: _syncOkText, act: null });
        }
    } else {
        // 手机 / PWA：开了云同步就不提示导出；Token 到期 / 临近才提示并跳转
        if (_rem.enabled) {
            if (_expired) {
                items.push({ state: 'warn', text: '云同步 Token 已过期，同步已停止', act: { label: '去设置', run: openRemoteSyncSettings } });
            } else if (_near) {
                const _d = Math.ceil((_exp - Date.now()) / DAY);
                items.push({ state: 'warn', text: `云同步 Token 还有 ${_d} 天到期`, act: { label: '去设置', run: openRemoteSyncSettings } });
            } else {
                items.push({ state: 'ok', text: _syncOkText, act: null });
            }
        } else {
            const expAge = state.lastExportAt ? Math.floor((Date.now() - state.lastExportAt) / DAY) : null;
            items.push(expAge === null
                ? { state: 'warn', text: '这台设备还没导出过备份，Mac 那边看不到这里记的账',
                    act: { label: '去导出', run: () => exportToICloud() } }
                : expAge >= 7
                    ? { state: 'warn', text: `这台设备已经 ${expAge} 天没导出，Mac 上核对的可能是旧账`,
                        act: { label: '去导出', run: () => exportToICloud() } }
                    : { state: 'ok', text: `这台设备上次导出 ${relTimeText(state.lastExportAt)}`, act: null });
        }
    }

    return { items, bridge: b, month, excludedCount };
}

// v1.41.73：结账候选月不再只认「记过余额」的月份。
// 以前只拿 balanceMonths()，于是「这个月记了流水、还没来得及记余额」的月份根本进不了
// 结账口径，清单会悄悄指回上一个月 —— 用户以为在看本月，其实在对上月。
// 现在：记过余额 / 记过收益 / 有流水 / 有借出款余额，任一命中都算候选月。
function closeCandidateMonths() {
    const set = new Set(balanceMonths());
    (state.returns || []).forEach(r => { if (r && r.month) set.add(r.month); });
    (state.transactions || []).forEach(t => {
        const k = t && t.date ? getMonthKey(t.date) : '';
        if (k) set.add(k);
    });
    (lendingList() || []).forEach(l => {
        // 借出款从借出那个月起就一直占着净资产，直到还清 —— 至少把起始月算进来
        const k = l && l.lendDate ? getMonthKey(l.lendDate) : '';
        if (k) set.add(k);
    });
    return [...set].sort();
}

// 结账清单默认盯「上月」：当月还没过完，催结账没意义。
// v1.41.81：以前这里先看 state.closeMonth（上次手选的月份，而且存在本机 uiPrefs 里），
// 只要那个月还有数据就一直用它 —— 于是 12 月打开还停在 10 月，跟现在是几月无关。
// 月度结账每个月都是新任务，不该跟着上次的选择走；资产负债页 / 收益页早在 v1.41.64
// 就统一成「冷启动回上月」，三页口径应当一致。
// state.closeMonth 只保留「本次打开期间手选过」这一层意思，不再落盘（关掉 App 就回上月）。
// 兜底：上月一笔记录都没有（进不了候选月）→ 退到最近一个有数据的已过完的月，
// 由 renderCloseCard 在进度行说明一句，不给你看一个空清单。
function closeCheckMonth() {
    const months = closeCandidateMonths();
    if (!months.length) return null;
    if (state.closeMonth && months.indexOf(state.closeMonth) >= 0) return state.closeMonth;
    const now = new Date();
    const nowKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const p = prevMonthYM();
    const lastMonth = `${p.y}-${String(p.m).padStart(2, '0')}`;
    if (months.indexOf(lastMonth) >= 0) return lastMonth;
    const past = months.filter(m => m < nowKey);
    return past.length ? past[past.length - 1] : months[months.length - 1];
}

// 报表页「月度结账」折叠开关：默认收起，只留标题 + 待办数；点标题展开清单。
// 折叠状态走 uiPrefs 落盘（本地 UI 偏好，不进云同步），刷新后保持。
function toggleCloseCard() {
    state.closeCollapsed = !state.closeCollapsed;
    const card = document.getElementById('closeCard');
    if (card) card.classList.toggle('collapsed', state.closeCollapsed);
    const toggle = document.getElementById('closeToggle');
    if (toggle) toggle.setAttribute('aria-expanded', state.closeCollapsed ? 'false' : 'true');
    saveState();
}

function renderCloseCard() {
    const card = document.getElementById('closeCard');
    if (!card) return;
    const month = closeCheckMonth();
    if (!month) { card.classList.add('hidden'); updateNavBadges(); return; }
    const cl = closeChecklist(month);
    // 没有异常、且没有"已排除"的账户就不显示待办清单（用户要求"只有有异常才显示"，这样最简单）。
    // 但凡有"已排除"账户，清单要保留可见，否则"恢复"按钮没地方点。
    const todo = cl.items.filter(i => i.state === 'warn').length;
    const excluded = cl.excludedCount || 0;
    if (todo === 0 && excluded === 0) { card.classList.add('hidden'); updateNavBadges(); return; }
    card.classList.remove('hidden');
    // v1.41.61：折叠状态由 uiPrefs 决定，重绘后保持用户上次的选择
    card.classList.toggle('collapsed', !!state.closeCollapsed);
    const toggle = document.getElementById('closeToggle');
    if (toggle) toggle.setAttribute('aria-expanded', state.closeCollapsed ? 'false' : 'true');
    const ms = document.getElementById('closeMonthSelect');
    if (ms) {
        const opts = closeCandidateMonths().slice(-24).reverse();
        ms.innerHTML = opts.map(m => `<option value="${m}" ${m === month ? 'selected' : ''}>${m.replace('-', '年')}月</option>`).join('');
        if (!ms.$wired) {
            ms.$wired = true;
            ms.addEventListener('change', () => { state.closeMonth = ms.value; saveState(); renderCloseCard(); updateNavBadges(); });
        }
    }
    const who = state.balanceOwner === 'all' ? '全家' : state.balanceOwner;
    // v1.41.81：上月还没有任何记录、清单退到了更早的月份时，把原因写在进度行里
    const p81 = prevMonthYM();
    const lastMonth81 = `${p81.y}-${String(p81.m).padStart(2, '0')}`;
    const fallbackNote81 = month < lastMonth81
        ? `${Number(lastMonth81.slice(5))}月还没有记录，先看${Number(month.slice(5))}月`
        : '';
    document.getElementById('closeProgress').textContent = (todo === 0
        ? `已结清 · 已排除 ${excluded} 个无余额账户`
        : `还有 ${todo} 项待处理`) + ` · ${who}` + (fallbackNote81 ? ` · ${fallbackNote81}` : '');

    const ICONS = { ok: 'fa-circle-check', warn: 'fa-circle-exclamation', info: 'fa-circle-info' };
    const list = document.getElementById('closeList');
    list.innerHTML = cl.items.map((it, i) => `
        <div class="close-item ${it.state}">
            <i class="fa-solid ${ICONS[it.state] || ICONS.info}"></i>
            <span class="ci-text">${_esc(it.text)}</span>
            <span class="ci-actions">
                ${it.act ? `<button class="ci-act" type="button" data-act="${i}">${_esc(it.act.label)}</button>` : ''}
                ${it.excludeAct ? `<button class="ci-exclude" type="button" data-excl="${i}">${_esc(it.excludeAct.label)}</button>` : ''}
            </span>
        </div>`).join('');
    list.querySelectorAll('.ci-act').forEach(btn => {
        btn.addEventListener('click', () => {
            const it = cl.items[Number(btn.dataset.act)];
            if (it && it.act) it.act.run();
        });
    });
    list.querySelectorAll('.ci-exclude').forEach(btn => {
        btn.addEventListener('click', () => {
            const it = cl.items[Number(btn.dataset.excl)];
            if (it && it.excludeAct) it.excludeAct.run();
        });
    });
    updateNavBadges();
}

// 导航角标：结账清单里还有"待处理"就在报表分析上点个小红点。
// 清单本身不显眼，容易被忽略；角标负责在别的页面时也提醒一句。
function updateNavBadges() {
    const dot = document.getElementById('navDotReports');
    if (!dot) return;
    let todo = 0;
    try {
        const m = closeCheckMonth();
        if (m) todo = closeChecklist(m).items.filter(i => i.state === 'warn').length;
    } catch (e) { todo = 0; }
    dot.classList.toggle('hidden', todo === 0);
    if (todo) dot.title = `有 ${todo} 项结账事项待处理`;
}

// 点击月结里的「去设置」：跳到设置页的云同步（GitHub Token）区块并高亮
function openRemoteSyncSettings() {
    switchView('settings');
    const wrap = document.getElementById('remoteSyncSectionWrap');
    if (wrap) wrap.classList.remove('collapsed');
    setTimeout(() => {
        const target = document.getElementById('remoteSyncSection') || wrap;
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (wrap) {
            wrap.classList.add('rs-flash');
            setTimeout(() => wrap.classList.remove('rs-flash'), 1600);
        }
    }, 140);
}

// 月结「排除异常」：确认某个账户真的没有余额，排除后不再当作待办，并随账本同步到其他设备
function openExcludeBalanceSheet(month, accounts) {
    const sheet = document.getElementById('excludeBalanceSheet');
    if (!sheet || !accounts || !accounts.length) return;
    const list = document.getElementById('excludeBalanceList');
    if (list) {
        list.innerHTML = accounts.map(a => `
            <button class="action-sheet-btn" data-acc="${a.id}"><i class="fa-solid fa-circle-check"></i> 排除「${_esc(a.name)}」</button>`).join('')
            + `<button class="action-sheet-btn action-sheet-danger" data-acc="*"><i class="fa-solid fa-circle-xmark"></i> 以上 ${accounts.length} 个全部排除</button>`;
        list.querySelectorAll('button[data-acc]').forEach(btn => btn.addEventListener('click', () => {
            const id = btn.dataset.acc;
            if (id === '*') { accounts.forEach(a => { state.closedExclude[a.id] = true; }); }
            else { state.closedExclude[id] = true; }
            saveState();
            closeExcludeBalanceSheet();
            renderCloseCard();
            updateNavBadges();
        }));
    }
    sheet.classList.remove('hidden');
    raiseOverlay(sheet);
}
function closeExcludeBalanceSheet() {
    const sheet = document.getElementById('excludeBalanceSheet');
    if (sheet) sheet.classList.add('hidden');
}
function clearAllClosedExclude() {
    // v1.41.5：不删 key，改成显式「已恢复」标记 false。
    // 云端合并是「并集 + 本地优先」，如果直接清空成 {}，另一台设备上的 true 会被搬回来，
    // 「恢复」就白点了；留下 false 才能把「我不要排除它」这个决定同步出去。
    const excl = state.closedExclude || {};
    Object.keys(excl).forEach(id => { excl[id] = false; });
    state.closedExclude = excl;
    saveState();
    renderCloseCard();
    updateNavBadges();
}

function balanceTrendMonths() {
    const all = balanceMonths();
    if (!all.length) return [];
    const info = balancePeriodInfo();
    if (balanceActiveGran() === 'year') {
        // 按年 = 该年最后一个有记录的月份，即年末值
        return balanceYears().map(y => ({
            key: all.filter(m => m.slice(0, 4) === y).pop(),
            label: `${y}年`,
        }));
    }
    if (state.balancePeriod === 'year') {
        const y = String(state.balanceYear || new Date().getFullYear());
        return Array.from({ length: 12 }, (_, i) => {
            const m = `${y}-${String(i + 1).padStart(2, '0')}`;
            return { key: m, label: `${i + 1}月` };
        });
    }
    const end = info.month || all[all.length - 1];
    return all.filter(m => m <= end).map(m => {
        const [y, mm] = m.split('-');
        return { key: m, label: `${y.slice(2)}年${Number(mm)}月` };
    });
}

function renderBalanceChart() {
    const info = balancePeriodInfo();
    const metric = state.balanceMetric;
    const meta = BAL_METRICS[metric];
    const chartType = state.balanceChartType;
    const dim = state.balanceDim || 'cat';

    document.getElementById('balChartTitle').textContent =
        chartType === 'pie' ? (dim === 'acct' ? '账户资产构成占比' : `${meta.name}构成占比`) : `${meta.name}走势`;
    const subtitle = document.getElementById('balChartSubtitle');
    const parts = [!info.month ? '尚无数据'
        : (monthHasRecords(info.month) ? `${info.month.replace('-', '年')}月记录` : `${info.month.replace('-', '年')}月未记录`)];
    if (chartType !== 'pie') parts.push(balanceActiveGran() === 'year' ? '按年' : '按月');
    parts.push('点击图表可查看该期明细');
    subtitle.textContent = parts.join(' · ');

    updateBalanceToggleStates();

    if (!info.month) {
        balanceShowEmpty('还没有记录过余额，点右上角「记余额」建立第一期');
        return;
    }
    balanceHideEmpty();

    const token = ++balanceRenderToken;
    requestAnimationFrame(() => {
        if (token !== balanceRenderToken) return;
        chartMaskFor('balance');
        const ctx = document.getElementById('balanceChart');
        if (!ctx) return;
        bindChartTouchGuard(ctx);
        if (chartType === 'pie') {
            if (dim === 'acct') renderBalanceAccountPie(ctx, info);
            else renderBalancePie(ctx, info);
        } else {
            renderBalanceTrend(ctx, chartType, meta, metric);
        }
    });
}

function balanceSeriesValue(cat, metric) {
    const t = totalsFromCat(cat);
    return metric === 'asset' ? t.asset : (metric === 'liability' ? t.liability : t.net);
}

// 折线/柱状趋势图共用的选项：提示框跟着"横向最近的一期"走，悬停/点击判定保持原样。
function chartReadOptions() {
    return {
        // 提示框：取横向最近的一期，不要求指针压在数据点上
        interaction: { mode: 'index', intersect: false },
        // 图表自己的悬停/点击：仍然要精确命中（"点某个点看明细"的老行为不变）
        hover: { mode: 'nearest', intersect: true },
    };
}
// 某个月的净资产/总资产/总负债；该月没记录就返回 null（图表上留空，不走平线）
function balanceValueAt(month, metric) {
    if (!monthHasRecords(month)) return null;
    const v = balanceSeriesValue(balancesByCat(month), metric);
    return Math.round(v * 100) / 100;
}

function renderBalanceTrend(ctx, chartType, meta, metric) {
    const mm = chartMaskFor('balance');
    if (typeof Chart === 'undefined') { loadChartLib().then(() => renderBalanceTrend(ctx, chartType, meta, metric)).catch(() => {}); return; }
    if (charts.balance) { charts.balance.destroy(); charts.balance = null; }
    const buckets = balanceTrendMonths();
    const values = buckets.map(b => balanceValueAt(b.key, metric));
    const palette = chartPalette();
    const accent = chartType === 'bar'
        ? values.map(v => (metric === 'net' && v < 0) ? '#ff3b30' : meta.color)
        : meta.color;

    charts.balance = new Chart(ctx, {
        type: chartType,
        data: {
            labels: buckets.map(b => b.label),
            datasets: [{
                label: meta.name,
                data: values,
                borderColor: meta.color,
                backgroundColor: chartType === 'line' ? meta.light : accent,
                borderWidth: chartType === 'line' ? 2 : 0,
                fill: chartType === 'line',
                spanGaps: true,
                tension: 0.3,
                pointRadius: buckets.length > 24 ? 0 : 3,
                pointHoverRadius: 6,
                pointBackgroundColor: meta.color,
                borderRadius: 5,
                maxBarThickness: 40,
            }],
        },
        // 竖线准星 + 左右移动读数（v1.39.77）
        plugins: [chartCrosshairPlugin(entries => {
            const e0 = entries[0];
            if (!e0 || e0.raw === null || e0.raw === undefined) return '';
            return `${e0.label}  ${meta.name} ${mm(e0.raw)}`;
        })],
        options: {
            ...chartReadOptions(),
            responsive: true,
            maintainAspectRatio: false,
            onClick: (evt, elements) => {
                if (chartClickWasDrag(ctx)) return;
                if (!elements || !elements.length) return;
                const b = balanceTrendMonths()[elements[0].index];
                if (b) openAccountHistoryForPeriod(b.key, b.label);
            },
            onHover: (evt, elements) => {
                const target = evt.native && evt.native.target;
                if (target) target.style.cursor = (elements && elements.length) ? 'pointer' : 'default';
            },
            plugins: {
                legend: { display: false },
                // v1.41.77：没记余额的月份是 null，这里以前直接 mm(null) ——
                // formatCurrency 里 Math.abs(null) = 0，于是悬停显示"0"，看着像那月真的一分没有。
                tooltip: { callbacks: { label: (c) => `${meta.name}: ${(c.raw === null || c.raw === undefined) ? '—' : mm(c.raw)}` } },
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { color: palette.text, font: { size: 10, family: '-apple-system' }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 },
                },
                y: {
                    grid: { color: palette.grid },
                    ticks: { color: palette.text, font: { size: 10 }, callback: (v) => state.settings.currency + (Math.abs(v) >= 10000 ? (v / 10000).toFixed(0) + '万' : v) },
                },
            },
        },
    });
}

// 构成：资产按「类别」拆（现金/货基/定期/股基/黄金/其他），
// 负债按「账户」拆（信用卡/花呗/房贷/车贷各算一笔），净资产按各账户净贡献。
// 不再靠账户的「资产/负债」标签去分 —— 中国银行信用卡这类要正确归到负债里。
function balancePieEntries(info, metric) {
    const rows = [];
    if (metric === 'asset') {
        const cat = balancesByCat(info.month);
        sheetAssetCats().forEach(c => {
            const v = cat[c.key] || 0;
            if (v > 0) rows.push({ id: c.key, label: c.label, amount: v, signed: v });
        });
        // v1.41.17：借出款单独成一类，饼图也要算进去，否则各块加起来对不上总资产
        const lv = Number(cat[LENDING_CAT_KEY] || 0);
        if (lv > 0) rows.push({ id: LENDING_CAT_KEY, label: '借出款', amount: lv, signed: lv });
    } else if (metric === 'liability') {
        const liabByAcct = {};
        state.balances
            .filter(b => b.month === info.month && isLiabCat(balanceCatOf(b)))
            .forEach(b => { liabByAcct[b.accountId] = (liabByAcct[b.accountId] || 0) + Math.abs(Number(b.amount) || 0); });
        Object.keys(liabByAcct).forEach(id => {
            const a = accountById(id);
            rows.push({ id, label: a ? a.name : id, amount: liabByAcct[id], signed: liabByAcct[id] });
        });
    } else { // net：每个账户净贡献
        const map = balancesAtMonth(info.month);
        balAccounts().forEach(a => {
            const v = map[a.id];
            if (v === undefined || v === null || v === 0) return;
            rows.push({ id: a.id, label: a.name, amount: v, signed: Math.abs(v) });
        });
    }
    rows.sort((x, y) => y.signed - x.signed);
    return rows;
}

function renderBalancePie(ctx, info) {
    const mm = chartMaskFor('balance');
    if (typeof Chart === 'undefined') { loadChartLib().then(() => renderBalancePie(ctx, info)).catch(() => {}); return; }
    if (charts.balance) { charts.balance.destroy(); charts.balance = null; }
    const metric = state.balanceMetric;
    const entries = topPieEntries(balancePieEntries(info, metric));
    const gross = entries.reduce((s, e) => s + e.signed, 0);
    const net = entries.reduce((s, e) => s + e.amount, 0);
    if (!entries.length || gross <= 0) {
        balanceShowEmpty(`该期没有可统计的${BAL_METRICS[metric].name}数据`);
        return;
    }
    balanceHideEmpty();
    // label 与 color 按口径区分：资产按 6 类，负债/净资产按账户
    const labels = entries.map(e => e.label || e.name || accountById(e.id)?.name || '未知');
    const colors = entries.map(e => {
        if (e.id === '__others__') return PIE_OTHERS_COLOR;
        if (metric === 'asset') return catColor(e.id) || '#8e8e8e';
        return accountById(e.id)?.color || '#8e8e8e';
    });

    charts.balance = new Chart(ctx, {
        type: 'doughnut',
        data: { labels, datasets: [{ data: entries.map(e => e.signed), backgroundColor: colors, borderWidth: 0, hoverOffset: 10, radius: (ctx.parentElement ? ctx.parentElement.clientWidth : 999) < 520 ? '68%' : '100%' }] },
        plugins: [pieLabelPlugin, doughnutTotalPlugin],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '52%',
            layout: { padding: { left: 28, right: 28, top: 10, bottom: 10 } },
            onClick: (evt, elements) => {
                if (!elements || !elements.length) return;
                const e = entries[elements[0].index];
                if (!e) return;
                if (metric === 'asset') {
                    // 资产口径的切片是 6 类之一，点它看该月该类别的账户明细
                    openAccountHistoryForPeriod(info.month, e.label || e.name || catLabel(e.id) || '资产');
                } else if (metric === 'liability') {
                    // 负债按账户拆，多点聚合时看该月全部负债
                    openAccountHistoryForAccount(e.ids && e.ids.length === 1 ? e.ids[0] : null, e.label || e.name);
                } else {
                    openAccountHistoryForAccount(e.ids && e.ids.length === 1 ? e.ids[0] : null, e.label || e.name);
                }
            },
            onHover: (evt, elements) => {
                const target = evt.native && evt.native.target;
                if (target) target.style.cursor = (elements && elements.length) ? 'pointer' : 'default';
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (c) => {
                            const pct = gross ? ((c.raw / gross) * 100).toFixed(1) : '0.0';
                            return `${c.label}: ${mm(c.raw)} (${pct}%)`;
                        },
                    },
                },
            },
        },
    });
    charts.balance.$centerText = { label: '', value: '' };
}

function renderBalanceAccountPie(ctx, info) {
    const mm = chartMaskFor('balance');
    if (typeof Chart === 'undefined') { loadChartLib().then(() => renderBalanceAccountPie(ctx, info)).catch(() => {}); return; }
    if (charts.balance) { charts.balance.destroy(); charts.balance = null; }
    // 按账户汇总资产（不含负债类），每个账户一块；借出款单独算一块。画进资产负债页主图（#balanceChart）。
    const map = accountAssetsAtMonth(info.month);
    const entries = [];
    balAccounts().forEach(a => {
        const v = map[a.id] || 0;
        if (v > 0) entries.push({ id: a.id, label: a.name, color: a.color, signed: v, amount: v });
    });
    if (map[LENDING_ACCOUNT_ID] > 0) {
        const lv = lendingVirtualAccount();
        entries.push({ id: LENDING_ACCOUNT_ID, label: lv.name, color: lv.color, signed: map[LENDING_ACCOUNT_ID], amount: map[LENDING_ACCOUNT_ID] });
    }
    entries.sort((x, y) => y.signed - x.signed);
    const top = topPieEntries(entries);
    const gross = top.reduce((s, e) => s + e.signed, 0);
    const labels = top.map(e => e.label);
    const colors = top.map(e => e.id === '__others__' ? PIE_OTHERS_COLOR : (e.color || '#8e8e8e'));
    if (!entries.length || gross <= 0) { balanceShowEmpty('该期没有可统计的资产数据'); return; }
    balanceHideEmpty();
    charts.balance = new Chart(ctx, {
        type: 'doughnut',
        data: { labels, datasets: [{ data: top.map(e => e.signed), backgroundColor: colors, borderWidth: 0, hoverOffset: 10, radius: (ctx.parentElement ? ctx.parentElement.clientWidth : 999) < 520 ? '68%' : '100%' }] },
        plugins: [pieLabelPlugin, doughnutTotalPlugin],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '52%',
            layout: { padding: { left: 28, right: 28, top: 10, bottom: 10 } },
            onClick: (evt, elements) => {
                if (!elements || !elements.length) return;
                const e = top[elements[0].index];
                if (!e) return;
                if (e.id === LENDING_ACCOUNT_ID) openLendingDetail(info.month || '');
                else if (e.ids && e.ids.length === 1) openAccountHistoryForAccount(e.ids[0], e.label);
                else openAccountHistoryForPeriod(info.month, '其余账户');
            },
            onHover: (evt, elements) => {
                const target = evt.native && evt.native.target;
                if (target) target.style.cursor = (elements && elements.length) ? 'pointer' : 'default';
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (c) => {
                            const pct = gross ? ((c.raw / gross) * 100).toFixed(1) : '0.0';
                            return `${c.label}: ${mm(c.raw)} (${pct}%)`;
                        },
                    },
                },
            },
        },
    });
    charts.balance.$centerText = { label: '', value: '' };
}

function renderBalanceBreakdown() {
    const container = document.getElementById('balBreakdownList');
    if (!container) return;
    const info = balancePeriodInfo();
    const metric = state.balanceMetric;
    const titleEl = document.getElementById('balBreakdownTitle');
    const dim = state.balanceDim || 'cat';

    // v1.41.39：账户维度切换（资产负债页主图第 4 个饼图按钮）联动到这里 ——
    // dim=acct 时按账户展示资产明细；否则沿用「按类别」（跟随总资产/总负债/净资产口径）。
    if (dim === 'acct') {
        if (titleEl) titleEl.textContent = '账户资产明细（按金额）';
        const map = accountAssetsAtMonth(info.month);
        const items = [];
        balAccounts().forEach(a => {
            const v = map[a.id] || 0;
            if (v > 0) items.push({ id: a.id, name: a.name, color: a.color, icon: a.icon, v });
        });
        if (map[LENDING_ACCOUNT_ID] > 0) {
            const lv = lendingVirtualAccount();
            items.push({ id: LENDING_ACCOUNT_ID, name: lv.name, color: lv.color, icon: lv.icon, v: map[LENDING_ACCOUNT_ID] });
        }
        items.sort((a, b) => b.v - a.v);
        const grand = items.reduce((s, x) => s + x.v, 0);
        const top = items.length ? items[0].v : 1;
        let html = '';
        items.forEach(it => {
            const pct = grand ? (it.v / grand) * 100 : 0;
            const click = it.id === LENDING_ACCOUNT_ID
                ? `openLendingDetail('${_esc(info.month || '')}')`
                : `openAccountHistoryForAccount('${_esc(it.id)}', '${_esc(it.name)}')`;
            html += `
        <div class="breakdown-item" onclick="${click}">
            <div class="breakdown-icon" style="background:${it.color}22;color:${it.color}">
                <i class="fa-solid ${it.icon || 'fa-building-columns'}"></i>
            </div>
            <div class="breakdown-main">
                <div class="breakdown-head">
                    <span class="breakdown-name">${_esc(it.name)}</span>
                    <span class="breakdown-amount">${maskMoney(it.v)}<em>${pct.toFixed(1)}%</em></span>
                </div>
                <div class="breakdown-bar"><div class="breakdown-fill" style="width:${Math.max(3, (it.v / top) * 100)}%;background:${it.color}"></div></div>
            </div>
        </div>`;
        });
        container.innerHTML = html || '<div class="breakdown-empty">该期还没有余额记录</div>';
        return;
    }

    // 默认（dim=cat）：按类别（跟随口径）
    if (titleEl) {
        titleEl.textContent = (metric === 'liability' ? '负债构成（按类别）'
            : metric === 'net' ? '净资产构成（按类别）' : '资产构成（按类别）');
    }
    const cat = monthHasRecords(info.month) ? balancesByCat(info.month) : {};
    const lendTotal = Number(cat[LENDING_CAT_KEY] || 0);
    const grandAsset = sheetAssetCats().reduce((s, c) => s + (cat[c.key] || 0), 0) + lendTotal;
    const grandLiab = sheetLiabCats().reduce((s, c) => s + (cat[c.key] || 0), 0);
    const grand = metric === 'liability' ? grandLiab : (metric === 'asset' ? grandAsset : grandAsset + grandLiab);
    const liabKeys = new Set(sheetLiabCats().map(c => c.key));
    const items = sheetAssetCats().concat(sheetLiabCats())
        .map(c => ({ c, v: cat[c.key] || 0 }))
        .filter(x => x.v > 0);
    if (lendTotal > 0) items.push({
        c: { key: LENDING_CAT_KEY, label: '借出款', color: '#8e8e93', icon: 'fa-hand-holding-dollar' },
        v: lendTotal
    });
    items.sort((a, b) => b.v - a.v);
    const top = items.length ? items[0].v : 1;

    let html = '';
    items.forEach(({ c, v }) => {
        const pct = grand ? (v / grand) * 100 : 0;
        const defIcon = liabKeys.has(c.key) ? 'fa-credit-card' : 'fa-chart-pie';
        const click = c.key === LENDING_CAT_KEY
            ? `openLendingDetail('${_esc(info.month || '')}')`
            : `openAccountHistoryForPeriod('${info.month}','${_esc(c.label)}')`;
        html += `
        <div class="breakdown-item" onclick="${click}">
            <div class="breakdown-icon" style="background:${c.color}22;color:${c.color}">
                <i class="fa-solid ${c.icon || defIcon}"></i>
            </div>
            <div class="breakdown-main">
                <div class="breakdown-head">
                    <span class="breakdown-name">${_esc(c.label)}</span>
                    <span class="breakdown-amount">${maskMoney(v)}<em>${pct.toFixed(1)}%</em></span>
                </div>
                <div class="breakdown-bar"><div class="breakdown-fill" style="width:${Math.max(3, (v / top) * 100)}%;background:${c.color}"></div></div>
            </div>
        </div>`;
    });
    container.innerHTML = html || '<div class="breakdown-empty">该期还没有余额记录</div>';
}

// ==================== 资产归类（用户自定每类归到 固定资产/流动资产/长期投资/其他投资）====================
// 负债永远是负债，不参与这 4 类归类；这里只让用户决定 6 个资产类别各自挂哪一类。
function openClassTagModal() {
    const rows = document.getElementById('classTagRows');
    if (!rows) return;
    rows.innerHTML = sheetAssetCats().map(c => {
        const cur = state.balClassTags[c.key] || BAL_CLASS_TAG_DEFAULT[c.key] || '其他投资';
        const opts = BAL_CLASS_TAGS.map(t => `<option value="${_esc(t)}"${t === cur ? ' selected' : ''}>${_esc(t)}</option>`).join('');
        return `
        <div class="class-tag-row">
            <span class="class-tag-name">${_esc(c.label)}</span>
            <select class="text-input class-tag-select" data-cat="${_esc(c.key)}">${opts}</select>
        </div>`;
    }).join('');
    document.getElementById('classTagModal').classList.remove('hidden');
    raiseOverlay('classTagModal');
}
function closeClassTagModal() {
    document.getElementById('classTagModal').classList.add('hidden');
}
function saveClassTagModal() {
    document.querySelectorAll('#classTagRows .class-tag-select').forEach(sel => {
        const k = sel.getAttribute('data-cat');
        if (k) state.balClassTags[k] = sel.value;
    });
    saveState();
    closeClassTagModal();
    renderBalance(); // 归类明细 + 净资产桥都依赖 balClassTags，整体重渲染
    showToast('已保存资产归类', 'success');
}

// 展开状态只活在本次会话里：折叠是为了"看一眼总数"，不值得存到账本里
const balOpenWallets = new Set();


// ---------------- 账户历史弹窗 ----------------
let historyAccountId = null;

function openAccountHistoryForAccount(accountId, fallbackName) {
    if (!accountId) { openAccountHistoryForPeriod(balancePeriodInfo().month, '其余账户'); return; }
    historyAccountId = accountId;
    const a = accountById(accountId);
    const iconEl = document.getElementById('acctHistIcon');
    const color = a?.color || 'var(--accent)';
    iconEl.style.background = a ? `${color}22` : 'var(--accent-light)';
    iconEl.style.color = color;
    iconEl.innerHTML = `<i class="fa-solid ${a?.icon || 'fa-building-columns'}"></i>`;
    document.getElementById('acctHistTitle').textContent = a?.name || fallbackName || '账户历史';
    document.getElementById('acctHistSub').textContent = a
        ? `${a.kind === 'asset' ? '资产' : '负债'} · ${a.group}` : '';
    const del = document.getElementById('acctHistDelete');
    del.style.display = a ? 'flex' : 'none';
    const editBtn = document.getElementById('acctHistEdit');
    if (editBtn) { editBtn.style.display = a ? 'flex' : 'none'; editBtn.onclick = () => openAccountEdit(accountId); }
    const rc = accountRecordCounts(accountId), rn = rc.bal + rc.ret;
    del.title = rn ? `还有 ${rn} 条记录，得先清掉才能删` : '删除账户';
    del.classList.toggle('bh-blocked', !!rn);
    del.onclick = () => deleteAccountFromHistory(accountId);
    renderAccountHistory();
    document.getElementById('accountHistoryModal').classList.remove('hidden');
    raiseOverlay('accountHistoryModal');
}

function openAccountHistoryForPeriod(month, label) {
    if (!month) return;
    historyAccountId = null;
    const map = balancesAtMonth(month); // 仅用于"这个月记了哪些账户"的列表
    const t = totalsFromCat(balancesByCat(month)); // 资产/负债按类别汇总，负债不再被账户净额吞掉
    const iconEl = document.getElementById('acctHistIcon');
    iconEl.style.background = 'var(--accent-light)';
    iconEl.style.color = 'var(--accent)';
    iconEl.innerHTML = '<i class="fa-solid fa-calendar-day"></i>';
    document.getElementById('acctHistTitle').textContent = label || month;
    document.getElementById('acctHistSub').textContent = `${month.replace('-', '年')}月余额`;
    const del = document.getElementById('acctHistDelete');
    del.style.display = 'none';
    const rows = balAccounts().filter(a => map[a.id] !== undefined).sort((x, y) => map[y.id] - map[x.id]);
    document.getElementById('acctHistSummary').innerHTML = `
        <span class="cat-txn-summary-item income">资产 <b>${maskMoney(t.asset)}</b></span>
        <span class="cat-txn-summary-item expense">负债 <b>${maskMoney(t.liability)}</b></span>
        <span class="cat-txn-summary-item">净资产 <b>${maskMoney(t.net)}</b></span>`;
    document.getElementById('acctHistList').innerHTML = rows.length
        ? rows.map(a => `
            <div class="breakdown-item" onclick="closeAccountHistoryModal();openAccountHistoryForAccount('${a.id}')">
                <div class="breakdown-icon" style="background:${_esc(a.color)}22;color:${_esc(a.color)}"><i class="fa-solid ${_esc(a.icon)}"></i></div>
                <div class="breakdown-main">
                    <div class="breakdown-head">
                        <span class="breakdown-name">${_esc(a.name)}</span>
                        <span class="breakdown-amount">${a.kind === 'liability' && moneyVisible ? '-' : ''}${maskMoney(map[a.id])}</span>
                    </div>
                </div>
                <span class="bal-group-tag">${a.group}</span>
            </div>`).join('')
        : '<div class="breakdown-empty">该期没有余额记录</div>';
    document.getElementById('accountHistoryModal').classList.remove('hidden');
    raiseOverlay('accountHistoryModal');
}

function renderAccountHistory() {
    const a = accountById(historyAccountId);
    if (!a) return;
    const all = state.balanceOwner === 'all';
    const scoped = state.balances.filter(b => b.accountId === historyAccountId && (all || b.member === state.balanceOwner));
    // 按月份聚合（'all' 时同月多成员合并），用于期数/最新/环比
    const byMonth = {};
    scoped.forEach(b => { byMonth[b.month] = (byMonth[b.month] || 0) + (Number(b.amount) || 0); });
    const monthKeys = Object.keys(byMonth).sort((x, y) => y.localeCompare(x));
    const hist = scoped.slice().sort((x, y) => y.month.localeCompare(x.month) || String(x.member).localeCompare(String(y.member)));
    const latest = monthKeys.length ? byMonth[monthKeys[0]] : undefined;
    const prev = monthKeys.length > 1 ? byMonth[monthKeys[1]] : undefined;
    const delta = (latest !== undefined && prev !== undefined) ? latest - prev : 0;
    document.getElementById('acctHistSummary').innerHTML = `
        <span class="cat-txn-summary-item">共 <b>${monthKeys.length}</b> 期</span>
        <span class="cat-txn-summary-item">最新 <b>${latest !== undefined ? maskMoney(latest) : '—'}</b></span>
        ${prev !== undefined ? `<span class="cat-txn-summary-item ${delta >= 0 ? 'income' : 'expense'}">环比 <b>${moneyVisible ? (delta >= 0 ? '+' : '') : ''}${maskMoney(delta)}</b></span>` : ''}`;
    document.getElementById('acctHistList').innerHTML = hist.length
        ? hist.map(b => `
            <div class="bal-history-row">
                <span class="bh-month">${b.month.replace('-', '年')}月${all ? `<span class="bh-member">${_esc(b.member || '')}</span>` : ''}</span>
                <span class="bh-amount">${maskMoney(b.amount)}</span>
                <button class="bh-edit" onclick="editBalanceRecord('${b.id}')" title="修改这一期"><i class="fa-solid fa-pen"></i></button>
                <button class="bh-delete" onclick="deleteBalanceSnapshot('${b.id}')" title="删除这一期"><i class="fa-solid fa-xmark"></i></button>
            </div>`).join('')
        : '<div class="breakdown-empty">该账户还没有记录过余额</div>';
}

// 「修改」不另做一套表单：直接打开那个月的录入面板（它本来就带着现值），
// 再把成员切到这条记录的人、滚到这个账户并高亮，改完照原路保存覆盖。
function editReturnRecord(id) {
    const r = state.returns.find(x => x.id === id);
    if (!r) { showToast('这条记录已经不在了', 'error'); return; }
    closeAccountHistoryModal();
    openReturnModal(r.month);
    focusMonthlyRow(r.member, r.accountId, 'ret');
}

function editBalanceRecord(id) {
    const b = state.balances.find(x => x.id === id);
    if (!b) { showToast('这条记录已经不在了', 'error'); return; }
    closeAccountHistoryModal();
    openBalanceModal(b.month);
    focusMonthlyRow(b.member, b.accountId, 'bal');
}

// 打开合并弹窗后，滚到那一行、聚焦要改的那一格
function focusMonthlyRow(member, accountId, which) {
    const ms = document.getElementById('monthlyMemberSelect');
    if (ms && member && ms.value !== member && Array.from(ms.options || []).some(o => o.value === member)) {
        ms.value = member;
        ms.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setTimeout(() => {
        const inp = document.querySelector(`#monthlyEntryList [data-${which}="${accountId}"]`);
        if (!inp) return;
        const cell = inp.closest('.mw-c') || inp.closest('td') || inp.closest('th');
        const tr = inp.closest('.mw-tr') || inp.closest('tr');
        if (cell) cell.classList.add('be-editing');
        if (tr) tr.classList.add('be-editing');
        (inp.closest('.mw-scroll') || inp).scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
        if (inp && inp.select) inp.select();
        setTimeout(() => {
            if (cell) cell.classList.remove('be-editing');
            if (tr) tr.classList.remove('be-editing');
        }, 5000);
    }, 150);
}

function deleteBalanceSnapshot(id) {
    if (!confirm('删除这一期的余额记录？')) return;
    const row = state.balances.find(b => b.id === id);
    addTombstone('balances', id);
    state.balances = state.balances.filter(b => b.id !== id);
    saveState();
    renderBalance();
    refreshOpenSurfaces();
    if (row && pushUndo('该期余额', { balances: [row] })) showUndoToast('该期余额');
    else showToast('已删除该期余额', 'success');
}

// ==================== 收益率口径面板 ====================
// 以前只能靠"算不算活钱 / 算不算房产"两个总开关调，粒度太粗：
// 想单独把某个基金剔出收益率就得改它的归类，改完资产负债页的分组也跟着乱了。
function returnScopeGroups() {
    const st = state.settings || {};
    const auto = new Set((() => {
        const keep = st.returnAccountMode;
        st.returnAccountMode = 'auto';
        const ids = investmentAccountIds();
        st.returnAccountMode = keep;
        return ids;
    })());
    const assets = state.accounts.filter(a => a.kind === 'asset');
    const groups = [
        { key: 'steady', title: '稳健理财', rows: assets.filter(a => a.bucket === 'steady') },
        { key: 'growth', title: '长期投资', rows: assets.filter(a => a.bucket === 'growth') },
        { key: 'cash', title: '活钱（一般不算）', rows: assets.filter(a => a.bucket === 'cash') },
        { key: 'other', title: '其他', rows: assets.filter(a => !['steady', 'growth', 'cash'].includes(a.bucket)) },
    ];
    return { groups, auto, picked: new Set(investmentAccountIds()) };
}

function openReturnScope() {
    const modal = document.getElementById('scopeModal');
    if (!modal) return;
    renderScopeModal();
    modal.classList.remove('hidden');
    raiseOverlay(modal);
}

function closeReturnScope() {
    const modal = document.getElementById('scopeModal');
    if (modal) modal.classList.add('hidden');
    renderReturns();
}

function renderScopeModal() {
    const body = document.getElementById('scopeModalBody');
    if (!body) return;
    const { groups, auto, picked } = returnScopeGroups();
    const manual = (state.settings || {}).returnAccountMode === 'manual';
    document.getElementById('scopeModalSub').textContent = manual
        ? `手动挑选中 · 共 ${picked.size} 个账户参与收益率`
        : `按「四笔钱」归类自动选 · 共 ${picked.size} 个账户参与收益率`;
    body.innerHTML = `<div class="scope-head">
            <span></span><span>账户</span><span></span><span>记收益</span><span>算收益率</span><span></span>
        </div>` + groups.map(g => {
        if (!g.rows.length) return '';
        return `<div class="scope-group">
            <div class="scope-group-title">${_esc(g.title)}<span class="sg-count">${g.rows.length}</span></div>
            ${g.rows.map(a => `<div class="scope-row">
                <span class="breakdown-icon" style="background:${a.color}22;color:${a.color}"><i class="fa-solid ${a.icon}"></i></span>
                <span class="sr-name">${_esc(a.name)}</span>
                ${auto.has(a.id) ? '<span class="sr-tag">自动</span>' : '<span class="sr-tag ph">自动</span>'}
                <input type="checkbox" data-scope-earn="${a.id}" ${accountEarnsReturn(a) ? 'checked' : ''} title="会不会出现在「记收益」列表里">
                <input type="checkbox" data-scope-account="${a.id}" ${picked.has(a.id) ? 'checked' : ''} title="算不算进收益率">
                <span class="sr-sub">${_esc(a.group || '')}</span>
            </div>`).join('')}
        </div>`;
    }).join('') + `<div class="settings-sublabel scope-note">「记收益」= 出现在记收益列表；「算收益率」= 进收益率的分子分母。本金未知的月份会自动跳过。</div>`;
    body.querySelectorAll('[data-scope-account]').forEach(cb => cb.addEventListener('change', () => {
        toggleScopeAccount(cb.dataset.scopeAccount);
    }));
    body.querySelectorAll('[data-scope-earn]').forEach(cb => cb.addEventListener('change', () => {
        const a = accountById(cb.dataset.scopeEarn);
        if (!a) return;
        setAccountEarnsReturn(a, cb.checked);
        saveState();
        renderScopeModal();
        refreshOpenSurfaces();
    }));
    const reset = document.getElementById('scopeAutoBtn');
    if (reset) {
        reset.disabled = !manual;
        reset.onclick = () => {
            state.settings.returnAccountMode = 'auto';
            state.settings.returnAccountIds = [];
            saveState(); renderScopeModal(); refreshOpenSurfaces();
            showToast('已恢复按归类自动选择', 'success');
        };
    }
}

function toggleScopeAccount(id) {
    const st = state.settings || (state.settings = {});
    // 第一次手动勾选时，把当前自动选中的那套原样搬进手动名单，避免"一勾就全丢"
    if (st.returnAccountMode !== 'manual') {
        st.returnAccountIds = investmentAccountIds();
        st.returnAccountMode = 'manual';
    }
    const list = st.returnAccountIds;
    const at = list.indexOf(id);
    if (at >= 0) list.splice(at, 1); else list.push(id);
    st.updatedAtSeed = Date.now();
    saveState();
    renderScopeModal();
    refreshOpenSurfaces();
}

// ==================== 编辑单个账户（名称 / 类型 / 分类 / 图标 / 颜色）====================
// 账户管理弹窗里也能改，但那是"一行一行扒拉着改"；这里给一个针对单个账户的完整表单，
// 从账户历史、排行、月度明细点进来就能直接改，不用先关窗再去找那个列表。
let editingAccountId = null;
let acctEditDraft = { icon: 'fa-wallet', color: '#007aff' };

// accountId 传 null = 新建模式（v1.39.93：月度账单点「增加账户」直接开这个窗口，
// 不用再弹那个只问名字的简陋输入框了）
function openAccountEdit(accountId, prefillName) {
    const adding = !accountId;
    const a = adding ? null : accountById(accountId);
    if (!adding && !a) { showToast('账户不存在', 'error'); return; }
    editingAccountId = adding ? null : accountId;
    acctEditDraft = {
        icon: (a && a.icon) || 'fa-wallet',
        // v1.41.24：新增模式从可选色板里轮一个（保证色板里能高亮）；编辑模式保留账户原色
        color: (a && a.color) || COLOR_OPTIONS[state.accounts.length % COLOR_OPTIONS.length],
        earnsReturn: a ? accountEarnsReturn(a) : false
    };
    const nameEl = document.getElementById('acctEditName');
    if (nameEl) nameEl.value = a ? a.name : (prefillName || '');
    // v1.39.90：多币种账户开关
    const cm = document.getElementById('acctEditMulti');
    if (cm) cm.checked = !!(a && a.multiCur);
    const titleEl = document.getElementById('acctEditTitle');
    if (titleEl) titleEl.textContent = adding ? '添加账户' : '编辑账户';
    const subEl = document.getElementById('acctEditSub');
    if (subEl) subEl.textContent = adding
        ? ''
        : `${a.group || '账户'} · ${(state.balances.filter(b => b.accountId === a.id).length)} 期余额 · ${(state.returns.filter(r => r.accountId === a.id).length)} 期收益`;
    paintAcctEditGroups(a ? a.kind : 'asset', a ? a.group : '');
    // v1.39.94：账户属于哪些家庭成员（新建时默认归当前正在录的成员）
    renderAcctEditMembers(a, adding ? [monthlyMember()] : null);
    const er = document.getElementById('acctEditEarns');
    if (er) { er.checked = acctEditDraft.earnsReturn; }
    // v1.39.93：「所属钱包」这个填写入口删掉了 —— 资产负债页按钱包分组是从账户名自动认的
    // （支付宝/微信/银行…），手填反而容易和自动认出来的对不上。
    // 原来存过的 wallet 字段留在数据里不动，只是不再让人改。
    renderAcctEditPickers();
    const modal = document.getElementById('accountEditModal');
    modal.classList.remove('hidden');
    raiseOverlay(modal);
    setTimeout(() => { const n = document.getElementById('acctEditName'); if (n) { n.focus(); n.select(); } }, 60);
}

// 账户编辑窗口里的「属于哪些家庭成员」勾选框
function renderAcctEditMembers(a, defaultMembers) {
    const box = document.getElementById('acctEditMembers');
    if (!box) return;
    const members = state.balanceMembers;
    if (!members.length) { box.innerHTML = '<span class="acct-member-pick">（还没有家庭成员）</span>'; return; }
    const sel = new Set(a ? accountMembers(a) : (defaultMembers && defaultMembers.length ? defaultMembers : members));
    box.innerHTML = members.map(m =>
        `<label class="acct-member-pick"><input type="checkbox" value="${_esc(m)}"${sel.has(m) ? ' checked' : ''}><span>${_esc(m)}</span></label>`).join('');
}
function readAcctEditMembers() {
    const box = document.getElementById('acctEditMembers');
    if (!box) return null;
    const out = [];
    box.querySelectorAll('input[type="checkbox"]').forEach(i => { if (i.checked) out.push(i.value); });
    return out;
}

function paintAcctEditGroups(kind, want) {
    const g = document.getElementById('acctEditGroup');
    if (!g) return;
    const list = groupsForKind(kind);
    g.innerHTML = list.map(x => `<option value="${_esc(x)}" ${x === want ? 'selected' : ''}>${_esc(x)}</option>`).join('');
}

function renderAcctEditPickers() {
    const icons = document.getElementById('acctEditIcons');
    if (icons) icons.innerHTML = ACCOUNT_ICON_CHOICES.map(i =>
        `<div class="icon-pick-item ${i === acctEditDraft.icon ? 'selected' : ''}" data-icon="${i}"><i class="fa-solid ${i}"></i></div>`).join('');
    const colors = document.getElementById('acctEditColors');
    if (colors) colors.innerHTML = COLOR_OPTIONS.map(c =>
        `<div class="color-pick-item ${c === acctEditDraft.color ? 'selected' : ''}" data-color="${c}" style="background:${c}"></div>`).join('');
}

function closeAccountEdit() {
    const modal = document.getElementById('accountEditModal');
    if (modal) modal.classList.add('hidden');
    editingAccountId = null;
}

function saveAccountEdit() {
    const adding = !editingAccountId;          // v1.39.93：新建模式
    const a = adding ? null : accountById(editingAccountId);
    if (!adding && !a) { closeAccountEdit(); return; }
    const name = (document.getElementById('acctEditName').value || '').trim();
    if (!name) { showToast('名称不能为空', 'error'); return; }
    if (state.accounts.some(x => x.id !== (a && a.id) && String(x.name).trim() === name)) {
        showToast(`已经有叫「${name}」的账户了`, 'error'); return;
    }
    // 类型（资产/负债）不再让用户改：一个账户里两类都可能同时存在，
    // 负债只是记账时填的那一列。kind 保留原值，仅供老数据迁移时判断。
    const kind = a ? (a.kind === 'liability' ? 'liability' : 'asset') : 'asset';
    let group = document.getElementById('acctEditGroup').value;
    if (!groupsForKind(kind).includes(group)) group = groupsForKind(kind)[0];
    // v1.39.90：多币种账户开关
    const multiEl = document.getElementById('acctEditMulti');
    const multiCur = !!(multiEl && multiEl.checked);
    // v1.39.94：属于哪些家庭成员（至少一个，否则这个账户谁也看不到）
    const picked = readAcctEditMembers();
    if (picked && !picked.length) { showToast('至少选一个家庭成员', 'error'); return; }
    if (adding) {
        // v1.41.24：账户管理的「新增账户」也走这个完整弹窗了 —— 成员、图标、颜色、
        // 收益开关都由弹窗决定；bucket 必须给（四笔钱页靠它归桶），别让自建账户丢进去。
        const acc = {
            id: 'acc_' + uid(), name, kind: 'asset', group, multiCur,
            members: (picked && picked.length) ? picked : [monthlyMember()],
            icon: acctEditDraft.icon || 'fa-wallet',
            color: acctEditDraft.color || COLOR_OPTIONS[0],
            bucket: (DEFAULT_ACCOUNT_BUCKET_BY_GROUP[group] || undefined),
            order: state.accounts.reduce((m, x) => Math.max(m, x.order || 0), 0) + 1,
            createdAt: Date.now(), updatedAt: Date.now(),
        };
        if (acctEditDraft.earnsReturn) acc.earnsReturn = true;   // 不勾就留空 = 按分类自动判断
        state.accounts.push(acc);
        ensureAccountOrder();
        saveState();
        refreshOpenSurfaces();
        // 月度账单开着的话，新账户要立刻出现在表里
        const mModal = document.getElementById('monthlyModal');
        if (mModal && !mModal.classList.contains('hidden')) renderMonthlyEntry();
        closeAccountEdit();
        showToast(`已添加「${name}」`, 'success');
        return;
    }
    // 取消勾选时如果这个账户还有外币记录，会弹确认；用户点取消就别保存了
    if (!setAccountMultiCur(a, multiCur)) return;
    Object.assign(a, { name, kind, group, multiCur, icon: acctEditDraft.icon, color: acctEditDraft.color,
        earnsReturn: kind === 'asset' ? !!acctEditDraft.earnsReturn : undefined, updatedAt: Date.now() });
    if (picked && picked.length) a.members = picked;
    if (kind !== 'asset' && a.earnsReturn === undefined) delete a.earnsReturn;
    ensureAccountOrder();
    saveState();
    refreshOpenSurfaces();
    closeAccountEdit();
    showToast(`已保存「${name}」`, 'success');
}

// ⚠️ v1.39.89：原来这里有一整套「外币换算小窗口」（openFxModal / fxRecalc / confirmFx / closeFxModal）——
// 格子里的「汇率」按钮点开填外币数额 + 汇率，把**人民币**直接写进那一格。
// 现在换成了新的口径：格子只记真实原币数，人民币换算统一在右侧合计里做（抬头那条汇率输入条管汇率），
// 所以这套旧窗口整套删掉 —— 留着它，新旧两套换算会打架（一个记原币、一个记人民币）。
// 账户上的 currency / lastFxRate 字段保留（老数据里有，不动），只是不再拿它驱动月度账单。

// 账户属于哪些家庭成员（v1.39.94）：每个家庭成员的账户可以不一样 ——
// 没设过 members 的老账户 = 所有成员都能看到（升级后行为不变）。
function accountMembers(a) {
    if (!a) return [];
    if (!Array.isArray(a.members) || !a.members.length) return state.balanceMembers.slice();
    return a.members;
}
// 这个账户在当前成员名下要不要显示
function accountVisibleFor(a, member, month) {
    if (!a) return false;
    if (!member || member === 'all') return true;
    if (accountMembers(a).indexOf(member) < 0) return false;
    // v1.39.95：收起来的行按「成员 + 月份」各记各的（本月收起的只影响本月）
    if (month && hiddenNow('accounts', member, month).indexOf(a.id) >= 0) return false;
    return true;
}

// 账户在某个成员名下的次序（v1.39.96）：各人各排各的 ——
// 用户原话：「不要我移动了本人的账户，其他成员的也跟着改变」。
// a.orders[成员] = 该成员名下的次序；没有就用全局的 a.order。
function accountOrderIn(a, member) {
    if (!a) return 9999;
    if (member && a.orders && typeof a.orders[member] === 'number') return a.orders[member];
    return (a.order ?? 9999);
}

// 列的顺序也按成员各排各的（v1.39.96）：
// state.sheetColOrder[成员] = [列key…]；没有就用 state.sheetCols 的默认顺序。
function sheetColOrderFor(member) {
    const o = state.sheetColOrder && member ? state.sheetColOrder[member] : null;
    return (Array.isArray(o) && o.length) ? o : null;
}
function sheetColsFor(member) {
    const cols = getSheetCols().slice();
    const order = sheetColOrderFor(member);
    if (!order) return cols;
    const map = new Map();
    cols.forEach((c, i) => map.set(c.key, { c, i }));
    const out = [];
    order.forEach(k => { const e = map.get(k); if (e) { out.push(e.c); map.delete(k); } });
    Array.from(map.values()).sort((x, y) => x.i - y.i).forEach(e => out.push(e.c));
    return out;
}

// 设置账户是不是「多币种账户」。
// 取消时如果这个账户还有外币记录，要先说清楚 —— 取消以后那些记录就不在月度账单里显示了，
// 但资产负债里还按人民币算着（数没丢，就是看不见），最容易对不上账。
function setAccountMultiCur(a, on) {
    if (!a) return false;
    if (!on && a.multiCur) {
        const foreign = state.balances.filter(b => b.accountId === a.id && (b.cur || 'CNY') !== 'CNY').length
            + state.returns.filter(r => r.accountId === a.id && (r.cur || 'CNY') !== 'CNY').length;
        if (foreign > 0) {
            const ok = confirm(`「${a.name}」还有 ${foreign} 条美元 / 港币的记录。\n`
                + `取消多币种以后，这些记录就不在月度账单里显示了（数还留着，资产负债里照算）。\n`
                + `确定要取消吗？`);
            if (!ok) return false;
        }
    }
    a.multiCur = !!on;
    a.updatedAt = Date.now();
    return true;
}

// 在月度账单这一行直接把账户切成「多币种账户」（或取消）—— 就在干活的地方改，不用去账户管理
function toggleAccountMultiCur(accountId) {
    const a = accountById(accountId);
    if (!a) return;
    const on = !a.multiCur;
    if (!setAccountMultiCur(a, on)) return;
    saveState();
    renderMonthlyEntry();
    renderAccountManageList();
    if (state.currentView === 'balance') renderBalance();
    showToast(on ? `「${a.name}」已设成多币种账户：按币种分成几行` : `「${a.name}」已取消多币种：只记人民币一行`, 'success');
}

// 某个账户在月度账单里要显示哪几行（哪些币种）：
// 普通账户就一行人民币；多币种账户按币种清单展开，但删掉过的币种（skipCurrencies）不再显示。
function accountCurrencyRows(a) {
    if (!a || !a.multiCur) return ['CNY'];
    const skip = Array.isArray(a.skipCurrencies) ? a.skipCurrencies : [];
    return monthlyCurrencyRows().filter(c => !skip.includes(c));
}


function initAccountEditModal() {
    const kind = document.getElementById('acctEditKind');
    if (kind) kind.addEventListener('change', () => paintAcctEditGroups(kind.value, groupsForKind(kind.value)[0]));
    const icons = document.getElementById('acctEditIcons');
    if (icons) icons.addEventListener('click', e => {
        const el = e.target.closest ? e.target.closest('[data-icon]') : null;
        if (!el) return;
        acctEditDraft.icon = el.dataset.icon; renderAcctEditPickers();
    });
    const colors = document.getElementById('acctEditColors');
    if (colors) colors.addEventListener('click', e => {
        const el = e.target.closest ? e.target.closest('[data-color]') : null;
        if (!el) return;
        acctEditDraft.color = el.dataset.color; renderAcctEditPickers();
    });
    const earns = document.getElementById('acctEditEarns');
    if (earns) earns.addEventListener('change', () => { acctEditDraft.earnsReturn = earns.checked; });
}

// ==================== 「还有记录，删不掉」弹窗 ====================
// 以前删账户只问一句"它的 N 期余额也会一并删除"就连带删光，而且 N 只数了余额、
// 没数收益：一个只录过收益、没记过月末余额的账户，提示里连个数字都没有，等于静默清库。
// 现在改成有记录就不给删，两类记录各多少条摆出来，再给跳到那些记录面前的按钮。
let __guardActions = [];

function showDeleteGuard(opt) {
    const modal = document.getElementById('guardModal');
    if (!modal) return false;
    __guardActions = opt.actions || [];
    document.getElementById('guardTitle').textContent = opt.title;
    document.getElementById('guardSub').textContent = opt.sub || '';
    document.getElementById('guardRows').innerHTML = (opt.rows || []).map(r =>
        `<div class="guard-row"><span>${_esc(r.k)}</span><b>${_esc(String(r.v))}</b></div>`).join('');
    document.getElementById('guardActions').innerHTML = __guardActions.map((a, i) =>
        `<button class="${a.primary ? 'primary-btn' : 'secondary-btn'}${a.danger ? ' guard-danger' : ''}" data-guard="${i}">${_esc(a.label)}</button>`
    ).join('') + `<button class="link-btn" data-guard-close>知道了</button>`;
    document.getElementById('guardActions').querySelectorAll('[data-guard]').forEach(b =>
        b.addEventListener('click', () => runDeleteGuard(Number(b.dataset.guard))));
    const x = document.getElementById('guardActions').querySelector('[data-guard-close]');
    if (x) x.addEventListener('click', closeDeleteGuard);
    modal.classList.remove('hidden');
    raiseOverlay(modal);
    return true;
}

function runDeleteGuard(i) {
    const a = __guardActions[i];
    closeDeleteGuard();
    if (a && typeof a.fn === 'function') a.fn();
}

function closeDeleteGuard() {
    const modal = document.getElementById('guardModal');
    if (modal) modal.classList.add('hidden');
    __guardActions = [];
}

function accountRecordCounts(id) {
    return {
        bal: state.balances.filter(b => b.accountId === id).length,
        ret: state.returns.filter(r => r.accountId === id).length,
    };
}

// 有记录 → 弹窗拦下、返回 true；没记录 → 返回 false，调用方继续删
function guardAccountWithRecords(a) {
    const c = accountRecordCounts(a.id);
    if (!c.bal && !c.ret) return false;
    const rows = [], actions = [];
    if (c.bal) { rows.push({ k: '余额记录（资产负债）', v: c.bal + ' 期' });
        actions.push({ label: '去看这些余额', fn: () => { switchView('balance'); openAccountHistoryForAccount(a.id); } }); }
    if (c.ret) { rows.push({ k: '收益记录（投资收益）', v: c.ret + ' 期' });
        actions.push({ label: '去看这些收益', fn: () => { switchView('returns'); openReturnHistoryForAccount(a.id); } }); }
    actions.push({ label: `一键清空这 ${c.bal + c.ret} 条记录`, danger: true, fn: () => clearAccountRecords(a.id) });
    showDeleteGuard({
        title: `「${a.name}」还挂着 ${c.bal + c.ret} 条记录，删不掉`,
        sub: '可以一条条删掉，也可以一键清空（两种方式删完都有 8 秒撤销）。清空后这个账户就能删了。',
        rows, actions,
    });
    return true;
}

// 一键清空某账户的余额 + 收益记录：写墓碑、进撤销栈，撤销时按 id 塞回去并清掉墓碑。
function clearAccountRecords(accountId) {
    const a = accountById(accountId);
    if (!a) return;
    const bal = state.balances.filter(b => b.accountId === accountId);
    const ret = state.returns.filter(r => r.accountId === accountId);
    const n = bal.length + ret.length;
    if (!n) { showToast('这个账户已经没有记录了', 'info'); return; }
    if (!confirm(`清空「${a.name}」的 ${n} 条记录？（余额 ${bal.length} 期 / 收益 ${ret.length} 期）\n清空后 8 秒内可以撤销。`)) return;
    bal.forEach(b => addTombstone('balances', b.id));
    ret.forEach(r => addTombstone('returns', r.id));
    state.balances = state.balances.filter(b => b.accountId !== accountId);
    state.returns = state.returns.filter(r => r.accountId !== accountId);
    const label = `清空「${a.name}」的 ${n} 条记录`;
    const canUndo = pushUndo(label, { balances: bal, returns: ret });
    saveState();
    refreshOpenSurfaces();
    if (canUndo) showUndoToast(label);
    else showToast('已清空', 'success');
}

function deleteAccountFromHistory(accountId) {
    const a = accountById(accountId);
    if (!a) return;
    if (guardAccountWithRecords(a)) return;
    if (!confirm(`确定删除账户「${a.name}」吗？它名下已经没有余额和收益记录了。`)) return;
    removeAccount(accountId);
    closeAccountHistoryModal();
}

function removeAccount(accountId) {
    const acct = accountById(accountId);
    const goneBal = state.balances.filter(b => b.accountId === accountId);
    const goneRet = state.returns.filter(r => r.accountId === accountId);
    addTombstone('accounts', accountId);
    goneBal.forEach(b => addTombstone('balances', b.id));
    goneRet.forEach(r => addTombstone('returns', r.id));
    state.accounts = state.accounts.filter(a => a.id !== accountId);
    state.balances = state.balances.filter(b => b.accountId !== accountId);
    state.returns = state.returns.filter(r => r.accountId !== accountId);
    const label = acct ? `账户「${acct.name}」` : '账户';
    const canUndo = !!acct && pushUndo(label, {
        accounts: [acct], balances: goneBal, returns: goneRet,
    });
    saveState();
    refreshOpenSurfaces();
    // 以前删账户只弹一句"已删除"、没有撤销按钮，删错只能翻备份文件
    if (canUndo) showUndoToast(label);
}

function closeAccountHistoryModal() {
    document.getElementById('accountHistoryModal').classList.add('hidden');
    markHistoryModalReturnsTone(false);
    historyAccountId = null;
}

// 从投资收益页打开的明细弹窗用"盈利红、亏损绿"；从资产负债页打开的保持全局配色
function markHistoryModalReturnsTone(on) {
    const m = document.getElementById('accountHistoryModal');
    if (m) m.classList.toggle('returns-tone', !!on);
}

// ---------------- 记余额 / 记收益的「年 + 月」选择 ----------------
// 年月选择 = 「‹ 2026年10月 ›」左右箭头逐月翻 + 点中间调出双列轮盘（iOS 风格）。
// 年份下限 2015：真实账本最早记到 2015 年附近，再往前没有意义，列表也别拖一长串。
// 月份选到当年时只开到本月——余额是月末快照、收益是整月结果，还没过完的月记了没意义。
const YEAR_MIN = 2015;

// 「上个月」的年月：今天 10 月 → 2026-09；今天 1 月 → 去年 12 月。
// 资产负债 / 投资收益 / 月度盘点都按这个口径取默认月份——当月还没记，要到下个月才记。
function prevMonthYM() {
    const now = new Date();
    let y = now.getFullYear(), m = now.getMonth(); // getMonth() 0 基：今天 10 月 → m=9 → 上月即 9（9 月）
    if (m === 0) { y -= 1; m = 12; }               // 1 月 → 上月 = 去年 12 月
    return { y, m };
}
// 轮盘各列滚动停稳后要回调的 onChange，按 prefix 存（目前只有 'monthly' 一个）
const MONTH_WHEEL_CB = {};
// 轮盘每一格的固定高度（CSS 里 .ym-wheel-col > div 的 height 必须和它一致）
const YM_WHEEL_ITEM_H = 40;

function validModalYear(y) {
    const n = Number(y);
    const nowYear = new Date().getFullYear();
    return Number.isFinite(n) && n >= YEAR_MIN && n <= nowYear ? n : null;
}

function modalMonthList(year) {
    const now = new Date();
    const cap = Number(year) === now.getFullYear() ? now.getMonth() + 1 : 12;
    const list = [];
    for (let m = cap; m >= 1; m--) list.push(m);   // 12 月在前
    return list;
}

// 把年月写进控件：中间按钮显示「2026年10月」，月份存在隐藏 select 里
// （getModalMonth 和沿用上期/清空等老逻辑继续读同一个 select，不用改）
function paintModalMonth(prefix, ym) {
    const yEl = document.getElementById(prefix + 'InYear');
    const mEl = document.getElementById(prefix + 'InMonth');
    if (!yEl || !mEl) return '';
    const now = new Date();
    const year = validModalYear(String(ym || '').slice(0, 4)) || now.getFullYear();
    const months = modalMonthList(year);
    let month = Number(String(ym || '').slice(5, 7)) || (now.getMonth() + 1);
    if (months.indexOf(month) < 0) month = months[0];
    yEl.dataset.year = String(year);
    yEl.textContent = `${year}年${month}月`;
    mEl.innerHTML = months.map(m => `<option value="${m}">${m} 月</option>`).join('');
    mEl.value = String(month);
    paintYmNav(prefix);
    closeMonthWheel(prefix);   // 弹窗重开/重绘时轮盘收起
    return `${year}-${String(month).padStart(2, '0')}`;
}

// 年份没填对就返回空串，保存逻辑会提示"请选择月份"而不是写进错误的月
function getModalMonth(prefix) {
    const yEl = document.getElementById(prefix + 'InYear');
    const mEl = document.getElementById(prefix + 'InMonth');
    if (!yEl || !mEl) return '';
    const year = validModalYear(yEl.dataset.year);
    const month = Number(mEl.value);
    if (!year || !month) return '';
    return `${year}-${String(month).padStart(2, '0')}`;
}

// 左右箭头的可用状态：到 2015-01 不能再往前；到「当年当月」不能再往后
function paintYmNav(prefix) {
    const yEl = document.getElementById(prefix + 'InYear');
    const mEl = document.getElementById(prefix + 'InMonth');
    const prev = document.getElementById(prefix + 'Prev');
    const next = document.getElementById(prefix + 'Next');
    if (!yEl || !mEl || !prev || !next) return;
    const now = new Date();
    const y = Number(yEl.dataset.year), m = Number(mEl.value);
    prev.disabled = (y <= YEAR_MIN && m <= 1);
    next.disabled = (y >= now.getFullYear() && m >= now.getMonth() + 1);
}

// 箭头逐月翻：跨年自动进位；翻进「当年未来的月份」或早于 2015-01 就原地不动
function stepModalMonth(prefix, dir) {
    const yEl = document.getElementById(prefix + 'InYear');
    const mEl = document.getElementById(prefix + 'InMonth');
    if (!yEl || !mEl) return;
    const y = Number(yEl.dataset.year), m = Number(mEl.value);
    let ny = y, nm = m + dir;
    if (nm < 1) { ny -= 1; nm = 12; }
    if (nm > 12) { ny += 1; nm = 1; }
    const months = modalMonthList(ny);
    if (ny < YEAR_MIN || months.indexOf(nm) < 0) { paintYmNav(prefix); return; }
    yEl.dataset.year = String(ny);
    mEl.innerHTML = months.map(mm => `<option value="${mm}">${mm} 月</option>`).join('');
    mEl.value = String(nm);
    yEl.textContent = `${ny}年${nm}月`;
    paintYmNav(prefix);
    const cb = MONTH_WHEEL_CB[prefix];
    if (cb) cb();                   // 箭头翻月也要触发重渲染（漏了就会「翻了月，下面的格子没变」）
    syncMonthWheelScroll(prefix);   // 轮盘开着的话跟着转过去
}

// ---- 双列轮盘：两列各自 scroll-snap 滚动，停稳后取正中一格为选中 ----
function monthWheelOpen(prefix) {
    const wheel = document.getElementById(prefix + 'Wheel');
    return !!wheel && !wheel.hidden;
}

function buildMonthWheel(prefix) {
    const yEl = document.getElementById(prefix + 'InYear');
    const mEl = document.getElementById(prefix + 'InMonth');
    const yearsCol = document.getElementById(prefix + 'WheelYears');
    const monthsCol = document.getElementById(prefix + 'WheelMonths');
    if (!yEl || !mEl || !yearsCol || !monthsCol) return;
    const now = new Date();
    const year = Number(yEl.dataset.year) || now.getFullYear();
    let years = '';
    for (let y = YEAR_MIN; y <= now.getFullYear(); y++) {
        years += `<div role="option" data-v="${y}"${y === year ? ' class="active"' : ''}>${y}年</div>`;
    }
    yearsCol.innerHTML = years;
    const months = modalMonthList(year).slice().reverse();   // 轮盘从上到下 1月→12月
    monthsCol.innerHTML = months.map(m => `<div role="option" data-v="${m}"${m === Number(mEl.value) ? ' class="active"' : ''}>${m}月</div>`).join('');
    syncMonthWheelScroll(prefix);
}

// 把两列的滚动位置对到当前选中项（_sync 期间忽略 scroll 事件，防止自己触发的滚动又被当成手选）
function syncMonthWheelScroll(prefix) {
    const yearsCol = document.getElementById(prefix + 'WheelYears');
    const monthsCol = document.getElementById(prefix + 'WheelMonths');
    if (!yearsCol || !monthsCol) return;
    const yIdx = Math.max(0, Array.prototype.indexOf.call(yearsCol.children, yearsCol.querySelector('.active')));
    const mIdx = Math.max(0, Array.prototype.indexOf.call(monthsCol.children, monthsCol.querySelector('.active')));
    yearsCol._sync = true; monthsCol._sync = true;
    yearsCol.scrollTop = yIdx * YM_WHEEL_ITEM_H;
    monthsCol.scrollTop = mIdx * YM_WHEEL_ITEM_H;
    setTimeout(() => { yearsCol._sync = false; monthsCol._sync = false; }, 80);
}

// 一列滚停了：正中那格就是选中值，写回控件并回调
function settleMonthWheel(prefix, col, kind) {
    if (col._sync) return;
    clearTimeout(col._t);
    col._t = setTimeout(() => {
        const items = col.children;
        if (!items.length) return;
        const idx = Math.max(0, Math.min(items.length - 1, Math.round(col.scrollTop / YM_WHEEL_ITEM_H)));
        applyMonthWheelPick(prefix, kind, Number(items[idx].dataset.v));
    }, 130);
}

function applyMonthWheelPick(prefix, kind, v) {
    const yEl = document.getElementById(prefix + 'InYear');
    const mEl = document.getElementById(prefix + 'InMonth');
    if (!yEl || !mEl || !Number.isFinite(v) || !v) return;
    const cb = MONTH_WHEEL_CB[prefix];
    if (kind === 'year') {
        const y = validModalYear(v);
        if (!y || y === Number(yEl.dataset.year)) return;
        yEl.dataset.year = String(y);
        const months = modalMonthList(y);
        // 换年后原月份可能超范围（如 10月 → 当年只能到 8月），贴到最近可选项
        const keep = months.indexOf(Number(mEl.value)) >= 0 ? Number(mEl.value) : months[0];
        mEl.innerHTML = months.map(mm => `<option value="${mm}">${mm} 月</option>`).join('');
        mEl.value = String(keep);
        yEl.textContent = `${y}年${keep}月`;
        buildMonthWheel(prefix);   // 月份列随年份重建，滚动位置跟着选中项走
        paintYmNav(prefix);
        if (cb) cb();
    } else {
        const y = Number(yEl.dataset.year);
        if (modalMonthList(y).indexOf(v) < 0) return;   // 当年未来的月份点不动
        if (v === Number(mEl.value)) return;
        mEl.value = String(v);
        yEl.textContent = `${y}年${v}月`;
        const monthsCol = document.getElementById(prefix + 'WheelMonths');
        if (monthsCol) {
            Array.prototype.forEach.call(monthsCol.children, el => el.classList.toggle('active', Number(el.dataset.v) === v));
            syncMonthWheelScroll(prefix);
        }
        paintYmNav(prefix);
        if (cb) cb();
    }
}

function toggleMonthWheel(prefix) {
    if (monthWheelOpen(prefix)) closeMonthWheel(prefix);
    else {
        const wheel = document.getElementById(prefix + 'Wheel');
        if (!wheel) return;
        // 同上：先显示再建列，否则 display:none 时设 scrollTop 无效，轮盘永远停在第一格
        wheel.hidden = false;
        buildMonthWheel(prefix);
        // 下一轮再挂「点外面收起」，不然这次点击自己就会把自己关掉
        setTimeout(() => document.addEventListener('click', monthWheelOutsideClose, true), 0);
    }
}

function monthWheelOutsideClose(e) {
    document.querySelectorAll('.ym-wheel:not([hidden])').forEach(wheel => {
        const prefix = wheel.id.replace(/Wheel$/, '');
        const pair = wheel.closest('.ym-pair');
        if (pair && !pair.contains(e.target)) closeMonthWheel(prefix);
    });
    if (!document.querySelector('.ym-wheel:not([hidden])')) {
        document.removeEventListener('click', monthWheelOutsideClose, true);
    }
}

function closeMonthWheel(prefix) {
    const wheel = document.getElementById(prefix + 'Wheel');
    if (!wheel || wheel.hidden) return;
    wheel.hidden = true;
    document.removeEventListener('click', monthWheelOutsideClose, true);
}

function bindModalMonth(prefix, onChange) {
    const yEl = document.getElementById(prefix + 'InYear');
    const prev = document.getElementById(prefix + 'Prev');
    const next = document.getElementById(prefix + 'Next');
    MONTH_WHEEL_CB[prefix] = onChange;
    if (prev && !prev.dataset.bound) {
        prev.dataset.bound = '1';
        prev.addEventListener('click', () => stepModalMonth(prefix, -1));
    }
    if (next && !next.dataset.bound) {
        next.dataset.bound = '1';
        next.addEventListener('click', () => stepModalMonth(prefix, 1));
    }
    if (yEl && !yEl.dataset.bound) {
        yEl.dataset.bound = '1';
        yEl.addEventListener('click', () => toggleMonthWheel(prefix));
        // 键盘：左右逐月翻、Esc 收轮盘；回车/空格由浏览器默认触发 click 开轮盘
        yEl.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowLeft') { e.preventDefault(); stepModalMonth(prefix, -1); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); stepModalMonth(prefix, 1); }
            else if (e.key === 'Escape') closeMonthWheel(prefix);
        });
    }
    ['Years', 'Months'].forEach((suffix, i) => {
        const col = document.getElementById(prefix + 'Wheel' + suffix);
        if (col && !col.dataset.bound) {
            col.dataset.bound = '1';
            col.addEventListener('scroll', () => settleMonthWheel(prefix, col, i === 0 ? 'year' : 'month'));
        }
    });
}

// ================= 通用「年月日轮盘」浮层（挂 body，fixed 定位） =================
// 月度账单弹窗里那份 .ym-wheel 是挂在弹窗内的（弹窗空间足够）。这份是给普通页面用的：
// 交易记录「所有月份」筛选、报表/资产负债/投资收益顶部的年月选择、记一笔的日期。
// 普通页面的容器常有 overflow 裁剪，若沿用弹窗那套 absolute 会被裁掉，所以这份挂 body 用 fixed。
let ymWheelState = null;

// 第 m 个月有多少天（m 是 1 基）：new Date(y, m, 0) 取的是 1 基第 m 个月的最后一天
function ymDaysInMonth(y, m) { return new Date(Number(y), Number(m), 0).getDate(); }

function ensureYmWheelDom() {
    let root = document.getElementById('ymWheelFixed');
    if (root) return root;
    root = document.createElement('div');
    root.className = 'ym-wheel-fixed';
    root.id = 'ymWheelFixed';
    root.hidden = true;
    root.innerHTML =
        '<div class="ym-wheel-cols" id="ymWheelCols">'
        + '<div class="ym-wheel-highlight"></div>'
        + '<div class="ym-wheel-col" id="ymWheelYears" role="listbox" aria-label="选择年份"></div>'
        + '<div class="ym-wheel-col" id="ymWheelMonths" role="listbox" aria-label="选择月份"></div>'
        + '<div class="ym-wheel-col ym-wheel-day" id="ymWheelDays" role="listbox" aria-label="选择日" hidden></div>'
        + '</div>'
        + '<div class="ym-wheel-clear" id="ymWheelClear" hidden>所有月份</div>';
    document.body.appendChild(root);
    return root;
}

function ymWheelFillCol(col, from, to, suffix, cur) {
    if (!col) return;
    const list = [];
    for (let v = from; v <= to; v++) list.push(v);
    ymWheelFillList(col, list, suffix, cur);
}

// 按给定清单填一列（不是连续区间时用这个，比如「只列账本里真有的月份」）
function ymWheelFillList(col, list, suffix, cur) {
    if (!col) return;
    col.innerHTML = (list || []).map(v =>
        `<div role="option" data-v="${v}"${v === cur ? ' class="active"' : ''}>${v}${suffix}</div>`).join('');
}

// 这一列该显示哪些月份：opts.monthsFor(year) 给清单（没有就退回 1–12 全列）
function ymWheelMonthList(opts, y) {
    const src = typeof opts.monthsFor === 'function' ? opts.monthsFor(y) : opts.months;
    if (!Array.isArray(src) || !src.length) return null;
    const list = [...new Set(src.map(Number))].filter(v => Number.isFinite(v) && v >= 1 && v <= 12).sort((a, b) => a - b);
    return list.length ? list : null;
}

// opts: { year, month, day, withDay, withMonth, years, monthsFor(y), minYear, maxYear,
//         onPick(y,m,d), allowClear, clearLabel, onClear() }
function ymWheelBuild(opts) {
    const root = ensureYmWheelDom();
    const now = new Date();
    // years：显式给年份清单（只列账本里真有的年份）；不给才退回 minYear..maxYear 连号
    const yearList = Array.isArray(opts.years) && opts.years.length
        ? [...new Set(opts.years.map(Number))].filter(v => Number.isFinite(v) && v <= now.getFullYear()).sort((a, b) => b - a)
        : null;
    const minYear = yearList ? yearList[yearList.length - 1] : (Number(opts.minYear) || YEAR_MIN);
    const maxYear = yearList ? yearList[0] : (Number(opts.maxYear) || now.getFullYear());
    let y = Math.min(maxYear, Math.max(minYear, Number(opts.year) || maxYear));
    const months0 = ymWheelMonthList(opts, y);
    let m = months0
        ? (months0.indexOf(Number(opts.month)) >= 0 ? Number(opts.month) : months0[months0.length - 1])
        : Math.min(12, Math.max(1, Number(opts.month) || (now.getMonth() + 1)));
    let d = Math.min(ymDaysInMonth(y, m), Math.max(1, Number(opts.day) || now.getDate()));
    ymWheelState = { opts, y, m, d, minYear, maxYear };

    const yearsCol = root.querySelector('#ymWheelYears');
    const monthsCol = root.querySelector('#ymWheelMonths');
    const daysCol = root.querySelector('#ymWheelDays');
    const clearRow = root.querySelector('#ymWheelClear');
    // 年份从新到旧：常用的年份在前，少滚几格
    let yh = '';
    if (yearList) {
        yh = yearList.map(yy => `<div role="option" data-v="${yy}"${yy === y ? ' class="active"' : ''}>${yy}年</div>`).join('');
    } else {
        for (let yy = maxYear; yy >= minYear; yy--) {
            yh += `<div role="option" data-v="${yy}"${yy === y ? ' class="active"' : ''}>${yy}年</div>`;
        }
    }
    yearsCol.innerHTML = yh;
    // withMonth:false = 按年看（年报）时整列不出现——此时月份根本没参与统计
    monthsCol.hidden = opts.withMonth === false;
    const months = months0 || (() => { const a = []; for (let i = 1; i <= 12; i++) a.push(i); return a; })();
    ymWheelFillList(monthsCol, months, '月', m);
    daysCol.hidden = !opts.withDay;
    if (opts.withDay) ymWheelFillCol(daysCol, 1, ymDaysInMonth(y, m), '日', d);
    clearRow.hidden = !opts.allowClear;
    if (opts.allowClear) clearRow.textContent = opts.clearLabel || '所有月份';
    ymWheelSyncScroll();
}

// 把三列的滚动位置对到当前选中项（_sync 期间忽略 scroll，防止自己触发的滚动又被当成手选）
function ymWheelSyncScroll() {
    const root = document.getElementById('ymWheelFixed');
    if (!root || !ymWheelState) return;
    const vals = [ymWheelState.y, ymWheelState.m, ymWheelState.d];
    ['#ymWheelYears', '#ymWheelMonths', '#ymWheelDays'].forEach((sel, i) => {
        const col = root.querySelector(sel);
        if (!col || col.hidden || !col.children.length) return;
        let idx = Array.prototype.findIndex.call(col.children, el => Number(el.dataset.v) === vals[i]);
        if (idx < 0) idx = 0;
        col._sync = true;
        col.scrollTop = idx * YM_WHEEL_ITEM_H;
    });
    setTimeout(() => {
        ['#ymWheelYears', '#ymWheelMonths', '#ymWheelDays'].forEach(sel => {
            const c = root.querySelector(sel); if (c) c._sync = false;
        });
    }, 80);
}

// v1.41.73：把某一列滚到「值 v 那一格在正中」。
// 桌面端以前只有 scroll 事件 —— 鼠标点某一格什么都不会发生（手指拖动才管用），
// 等于这个轮盘在 Mac 上只能靠滚轮。点击 / 方向键都走这里定位。
function ymWheelCenter(col, v) {
    if (!col || col.hidden || !col.children.length) return;
    let idx = Array.prototype.findIndex.call(col.children, el => Number(el.dataset.v) === v);
    if (idx < 0) idx = 0;
    col._sync = true;
    clearTimeout(col._syncT);
    col.scrollTop = idx * YM_WHEEL_ITEM_H;
    col._syncT = setTimeout(() => { col._sync = false; }, 120);
}

// 一列滚停了：正中那格就是选中值
function ymWheelSettle(col, kind) {
    if (col._sync) return;
    clearTimeout(col._t);
    col._t = setTimeout(() => {
        const items = col.children;
        if (!items.length) return;
        const idx = Math.max(0, Math.min(items.length - 1, Math.round(col.scrollTop / YM_WHEEL_ITEM_H)));
        ymWheelPick(kind, Number(items[idx].dataset.v));
    }, 130);
}

function ymWheelPick(kind, v) {
    if (!ymWheelState) return;
    const s = ymWheelState;
    if (!Number.isFinite(v)) return;
    if (kind === 'year') {
        if (v === s.y) return;
        s.y = v;
        if (s.d > ymDaysInMonth(s.y, s.m)) s.d = ymDaysInMonth(s.y, s.m);   // 2月29 → 平年变 28
        // 年份变了，这一年的「有哪些月」也变了（月份清单是按年给的）→ 重填月份列
        if (s.opts.monthsFor || s.opts.months) {
            const ml = ymWheelMonthList(s.opts, s.y);
            if (ml) {
                if (ml.indexOf(s.m) < 0) s.m = ml[ml.length - 1];
                ymWheelFillList(document.querySelector('#ymWheelMonths'), ml, '月', s.m);
            }
        }
    } else if (kind === 'month') {
        if (v === s.m) return;
        s.m = v;
        if (s.d > ymDaysInMonth(s.y, s.m)) s.d = ymDaysInMonth(s.y, s.m);
    } else {
        if (v === s.d) return;
        s.d = v;
    }
    if (s.opts.withDay && kind !== 'day') {
        ymWheelFillCol(document.querySelector('#ymWheelDays'), 1, ymDaysInMonth(s.y, s.m), '日', s.d);
    }
    ymWheelMarkActive();
    if (kind !== 'day' && (s.opts.withDay || (kind === 'year' && (s.opts.monthsFor || s.opts.months)))) ymWheelSyncScroll();
    if (s.opts.onPick) s.opts.onPick(s.y, s.m, s.opts.withDay ? s.d : null);
}

function ymWheelMarkActive() {
    const root = document.getElementById('ymWheelFixed');
    if (!root || !ymWheelState) return;
    const map = { '#ymWheelYears': ymWheelState.y, '#ymWheelMonths': ymWheelState.m, '#ymWheelDays': ymWheelState.d };
    Object.keys(map).forEach(sel => {
        const col = root.querySelector(sel);
        if (!col) return;
        Array.prototype.forEach.call(col.children, el => el.classList.toggle('active', Number(el.dataset.v) === map[sel]));
    });
}

function openYmWheel(anchorEl, opts) {
    const root = ensureYmWheelDom();
    // ⚠️ 必须先显示、再建列：display:none 的元素没有滚动区域，此时设 scrollTop 会被忽略（一直是 0），
    // 轮盘打开后就永远停在第一格（年份第一格还好是当年，月份第一格是「1月」）——
    // 表现为「点了日期，默认却不是当月 / 上个月」。v1.39.75 修的就是这个顺序。
    root.hidden = false;
    ymWheelBuild(opts);
    // 定位：锚点正下方居中，右边溢出就左移、下面放不下就翻到锚点上方
    const r = anchorEl.getBoundingClientRect();
    const w = root.offsetWidth || 240, h = root.offsetHeight || 200;
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, (window.innerWidth || 1024) - w - 8));
    let top = r.bottom + 6;
    if (top + h > (window.innerHeight || 768) - 8) top = Math.max(8, r.top - h - 6);
    root.style.left = left + 'px';
    root.style.top = top + 'px';
    root._anchor = anchorEl;
    [['#ymWheelYears', 'year'], ['#ymWheelMonths', 'month'], ['#ymWheelDays', 'day']].forEach(([sel, kind]) => {
        const col = root.querySelector(sel);
        if (!col || col.hidden) return;
        col._ymh = () => ymWheelSettle(col, kind);
        col.addEventListener('scroll', col._ymh);
        // v1.41.73：桌面端补上「点一下就直接选中」+ 方向键。
        // 之前这几列只有 scroll 监听，鼠标点某年某月完全没反应，只能滚轮一格格滚。
        col.setAttribute('tabindex', '0');
        col._ymclick = (e) => {
            const item = e.target && e.target.closest ? e.target.closest('[role="option"]') : null;
            if (!item || !col.contains(item)) return;
            const v = Number(item.dataset.v);
            if (!Number.isFinite(v)) return;
            ymWheelPick(kind, v);
            ymWheelCenter(col, v);            // 点完把这一格滚到正中，视觉上「选中了」
            if (kind === 'year' && col.hidden === false) {
                // 年份会重填月份列，月份列也要跟着归位
                ymWheelCenter(root.querySelector('#ymWheelMonths'), ymWheelState ? ymWheelState.m : null);
            }
            if (ymWheelState && ymWheelState.opts.withDay) {
                ymWheelCenter(root.querySelector('#ymWheelDays'), ymWheelState.d);
            }
        };
        col.addEventListener('click', col._ymclick);
        col._ymkey = (e) => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            const items = col.children;
            if (!items.length) return;
            if (e.key === 'Enter' || e.key === ' ') {
                const cur = ymWheelState && (kind === 'year' ? ymWheelState.y : kind === 'month' ? ymWheelState.m : ymWheelState.d);
                ymWheelPick(kind, Number(cur));
                return;
            }
            const sel = ymWheelState && (kind === 'year' ? ymWheelState.y : kind === 'month' ? ymWheelState.m : ymWheelState.d);
            let idx = Array.prototype.findIndex.call(items, el => Number(el.dataset.v) === Number(sel));
            if (idx < 0) idx = 0;
            idx = Math.max(0, Math.min(items.length - 1, idx + (e.key === 'ArrowUp' ? -1 : 1)));
            const v = Number(items[idx].dataset.v);
            ymWheelPick(kind, v);
            ymWheelCenter(col, v);
        };
        col.addEventListener('keydown', col._ymkey);
    });
    const clearRow = root.querySelector('#ymWheelClear');
    if (clearRow) {
        clearRow._ymc = () => { closeYmWheel(); if (opts.onClear) opts.onClear(); };
        clearRow.addEventListener('click', clearRow._ymc);
    }
    setTimeout(() => document.addEventListener('click', ymWheelOutsideClose, true), 0);
}

function ymWheelOutsideClose(e) {
    const root = document.getElementById('ymWheelFixed');
    if (!root || root.hidden) { document.removeEventListener('click', ymWheelOutsideClose, true); return; }
    const anchor = root._anchor;
    // 点锚点自己不算「点外面」——由锚点的 click 自己 toggle，避免开关打架
    if (anchor && (e.target === anchor || anchor.contains(e.target))) return;
    if (root.contains(e.target)) return;
    // v1.41.77：轮盘开在弹窗里时（回顾 / 记余额 / 记收益），点遮罩的本意是「收起轮盘」。
    // 遮罩自己的 click 在冒泡阶段统一关最上层弹窗，这里趁捕获阶段先把这一下吃掉，
    // 否则收个轮盘顺手把整个弹窗关了，用户还得重新点开。
    if (e.target && e.target.classList && e.target.classList.contains('modal-overlay')) {
        e.stopPropagation();
    }
    closeYmWheel();
}

function closeYmWheel() {
    const root = document.getElementById('ymWheelFixed');
    if (!root || root.hidden) return;
    root.hidden = true;
    ['#ymWheelYears', '#ymWheelMonths', '#ymWheelDays'].forEach(sel => {
        const col = root.querySelector(sel);
        if (!col) return;
        if (col._ymh) { col.removeEventListener('scroll', col._ymh); col._ymh = null; }
        if (col._ymclick) { col.removeEventListener('click', col._ymclick); col._ymclick = null; }
        if (col._ymkey) { col.removeEventListener('keydown', col._ymkey); col._ymkey = null; }
        clearTimeout(col._syncT);
    });
    const clearRow = root.querySelector('#ymWheelClear');
    if (clearRow && clearRow._ymc) { clearRow.removeEventListener('click', clearRow._ymc); clearRow._ymc = null; }
    document.removeEventListener('click', ymWheelOutsideClose, true);
}

function ymWheelIsOpen() {
    const root = document.getElementById('ymWheelFixed');
    return !!root && !root.hidden;
}

// 顶部「2026年10月」这类锚点按钮的统一接线：点开轮盘、选中即写回 state 并重绘该页。
// getCurrent() 返回当前年月给轮盘作初始值；onPick(y, m) 由调用方写回自己的 state。
// getOpts()（可选）每次点开时现算，典型用途：按年看时 withMonth:false（不出现月份列）、
// 以及只列账本里真有的年份 / 年份下的月份清单。
function bindYmAnchorBtn(btnId, getCurrent, onPick, getOpts) {
    const btn = document.getElementById(btnId);
    if (!btn || btn.dataset.ymBound) return;
    btn.dataset.ymBound = '1';
    btn.addEventListener('click', () => {
        if (ymWheelIsOpen()) { closeYmWheel(); return; }   // 再点一次收起
        const cur = getCurrent();
        const extra = typeof getOpts === 'function' ? (getOpts() || {}) : {};
        openYmWheel(btn, Object.assign({ year: cur.y, month: cur.m, onPick }, extra));
    });
}

// ---------------- 记余额弹窗 ----------------
// 月份工具：'YYYY-MM' 前进 / 后退一个月（余额是月末快照，缺月不能拿上期顶替）
function previousMonthOf(month) {
    if (!month) return null;
    const [y, m] = month.split('-').map(Number);
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

function nextMonthOf(month) {
    if (!month) return null;
    const [y, m] = month.split('-').map(Number);
    return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

// ==================== 月度盘点：余额 + 收益 + 净入金，按钱包分节 ====================
// 一个支付宝里同时有活期、基金、定期、花呗；以前要在「记余额」和「记收益」两个弹窗里
// 来回填，同一个账户填两遍。这里合成一屏：一行一个账户，横向把它的数一次填完。
// 「钱包」只是录入和显示时的分组，不是记账实体 —— 余额、收益仍然一条一个账户，
// 所以收益率、四笔钱、净资产桥的计算完全不变，也不可能重复计算。


// ---- 横轴的资产类别 ----
// 录账单时横着看的是"这个钱包里有哪些种类的钱"，不是"我开了几个账户"。
// 账户能随便增删，但现金 / 货币基金 / 定期存款 / 股票基金这四类是看资产配置时真正要盯的；
// 按账户名铺开的话，账户一多就是几十列，得一直左右拉着看，反而看不出钱压在哪。
// 归不进这四类的（房产、公积金、理财…）统一进「其他」，有这类账户才显示这一列。
const ASSET_CLASS_DEFS = [
    { key: 'cash',  name: '现金',     re: /现金|储蓄卡|借记卡|活期|零钱|银行卡|钱包|工资卡/ },
    { key: 'mmf',   name: '货币基金', re: /货币基金|余额宝|零钱通|活钱|现金管理|日日盈|天天利|朝朝宝|薪金宝/ },
    { key: 'fixed', name: '定期存款', re: /定期|定存|存单|大额存款|结构性|三年|五年|一年期/ },
    { key: 'gold',  name: '黄金',     re: /黄金|金条|贵金属|纸黄金|积存金|实物金/ },
    { key: 'stock', name: '股票基金', re: /股票|基金|指数|证券|ETF|QDII|纳斯达克|标普|权益|券商/ },
];
const ASSET_CLASS_OTHER = { key: 'other', name: '其他资产' };
const ASSET_CLASS_ORDER = ASSET_CLASS_DEFS.map(d => d.key).concat([ASSET_CLASS_OTHER.key]);

// 顺序有讲究：货币基金要先测，否则会被"基金"两个字抢走
function assetClassOf(a) {
    const n = String((a && a.name) || '');
    for (const d of ASSET_CLASS_DEFS) if (d.re.test(n)) return d.key;
    if (a && a.bucket === 'cash') return 'cash';
    return ASSET_CLASS_OTHER.key;
}
function assetClassName(key) {
    const d = ASSET_CLASS_DEFS.find(x => x.key === key);
    return (d || ASSET_CLASS_OTHER).name;
}

// ---- 余额的记账单位：账户 × 类别 ----
// 一条余额 =「某个账户在某一类资产/负债上有多少钱」，不再是一个账户一个月只有一个数。
// 负债只是类别之一（BAL_CAT_LIAB），跟现金、货币基金并列，不再当作账户的一种"类型"
// —— 因为一个账户本来就既可能有资产也可能有负债。
const BAL_CATS = ['cash', 'mmf', 'fixed', 'stock', 'gold', 'other'];
const BAL_CAT_LIAB = 'liab';
const BAL_CAT_NAMES = { cash: '现金', mmf: '货币基金', fixed: '定期存款', stock: '股票基金', gold: '黄金', other: '其他', liab: '负债' };
const BAL_CAT_ICONS = { cash: 'fa-wallet', mmf: 'fa-piggy-bank', fixed: 'fa-vault', stock: 'fa-chart-line', gold: 'fa-coins', other: 'fa-box-open', liab: 'fa-credit-card' };
const BAL_CAT_COLORS = { cash: '#34c759', mmf: '#007aff', fixed: '#5856d6', stock: '#ff9500', gold: '#ffcc00', other: '#8e8e93', liab: '#ff3b30' };
function balanceCatName(k) { return catLabel(k); }

// ---- 自定义列（sheetCols）统一数据源与辅助函数 ----
// 月度账单和资产负债页都从 state.sheetCols 读列，改名/删除/新增/拖拽只改这一个数组。
function getSheetCols() {
    return (state.sheetCols && state.sheetCols.length) ? state.sheetCols : DEFAULT_SHEET_COLS;
}
function sheetAssetCats(member) { return sheetColsFor(member).filter(c => c.kind === 'asset'); }
function sheetLiabCats(member) { return sheetColsFor(member).filter(c => c.kind === 'liab'); }
function sheetRetCol(member) { return sheetColsFor(member).find(c => c.kind === 'ret') || null; }
function sheetColByKey(k) { return getSheetCols().find(c => c.key === k) || null; }
// v1.39.95：行 / 列可以「先收起来，需要时再展开」——
//   隐藏是软的（只是不显示），数据一行都不动，随时能再打开。
//   而且是按【家庭成员】+【月份】分别记的：
//     · 「9 月工商有钱我填了，10 月起这个账户没数了」→ 只收 10 月，历史月份照旧显示；
//     · 本人收起的行，家人那边照旧显示（各记各的）。
// 数据结构：state.hiddenItems[成员][月份] = { cols:[列key], accounts:[账户id] }
// （本地 UI 状态，不进云同步 —— 跟 monthlyOpen 一样是「我自己想怎么看」）
function hiddenSlot(member, month, create) {
    if (!state.hiddenItems) state.hiddenItems = {};
    const m = member || 'all';
    if (!state.hiddenItems[m]) { if (!create) return null; state.hiddenItems[m] = {}; }
    const mo = month || '';
    if (!state.hiddenItems[m][mo]) { if (!create) return null; state.hiddenItems[m][mo] = { cols: [], accounts: [] }; }
    const slot = state.hiddenItems[m][mo];
    if (!Array.isArray(slot.cols)) slot.cols = [];
    if (!Array.isArray(slot.accounts)) slot.accounts = [];
    if (!Array.isArray(slot.rows)) slot.rows = [];   // v1.39.98：多资产账户里被收起的「某一行」
    return slot;
}
// v1.41.17：按成员长期收起的行/列，不带月份，跨月生效。
// 收起时两处都写、展开时两处都清，避免「点开这个月，下个月又冒出来」。
function hiddenForeverSlot(member, create) {
    if (!state.hiddenForever || typeof state.hiddenForever !== 'object') state.hiddenForever = {};
    const m = member || 'all';
    if (!state.hiddenForever[m]) {
        if (!create) return null;
        state.hiddenForever[m] = { cols: [], accounts: [], rows: [] };
    }
    const slot = state.hiddenForever[m];
    if (!Array.isArray(slot.cols)) slot.cols = [];
    if (!Array.isArray(slot.accounts)) slot.accounts = [];
    if (!Array.isArray(slot.rows)) slot.rows = [];
    return slot;
}
// 升级老数据：只接管「当前月已经收起的」，历史月份里当年只收一月的临时操作保持原样。
function migrateHiddenForever() {
    if (state.hiddenForeverMigrated) return;
    state.hiddenForeverMigrated = true;
    const cur = (typeof getModalMonth === 'function' ? getModalMonth('monthly') : '') || '';
    if (!cur) return;
    Object.keys(state.hiddenItems || {}).forEach(mb => {
        const src = (state.hiddenItems[mb] || {})[cur];
        if (!src) return;
        const dst = hiddenForeverSlot(mb, true);
        ['cols', 'accounts', 'rows'].forEach(k => (Array.isArray(src[k]) ? src[k] : [])
            .forEach(x => { if (dst[k].indexOf(x) < 0) dst[k].push(x); }));
    });
}
function hiddenField(kind) {
    return kind === 'cols' ? 'cols' : (kind === 'rows' ? 'rows' : 'accounts');
}
// 某成员某月收起了哪些 = 当月 ∪ 长期（去重）
function hiddenNow(kind, member, month) {
    migrateHiddenForever();
    const k = hiddenField(kind);
    const slot = hiddenSlot(member, month, false);
    const forever = hiddenForeverSlot(member, false);
    const out = [];
    [slot ? slot[k] : [], forever ? forever[k] : []].forEach(arr =>
        (arr || []).forEach(x => { if (out.indexOf(x) < 0) out.push(x); }));
    return out;
}
function setHiddenItem(kind, id, member, month, on) {
    const k = hiddenField(kind);
    const slot = hiddenSlot(member, month, true);
    const arr = slot[k];
    const i = arr.indexOf(id);
    if (on && i < 0) arr.push(id);
    if (!on && i >= 0) arr.splice(i, 1);
    const f = hiddenForeverSlot(member, true);
    const fi = f[k].indexOf(id);
    if (on && fi < 0) f[k].push(id);
    if (!on && fi >= 0) f[k].splice(fi, 1);
    saveState();
    renderMonthlyEntry();
}
// 月度账单这一页当前（成员 + 月份）能看到的列
function sheetVisibleAssetCats(member, month) {
    const otherUsed = state.balances.some(b => (b.cat || balanceCatOf(b)) === 'other');
    const hidden = hiddenNow('cols', member, month);
    return sheetAssetCats(member).filter(c => (c.key !== 'other' || otherUsed) && hidden.indexOf(c.key) < 0);
}
function sheetVisibleLiabCats(member, month) {
    const hidden = hiddenNow('cols', member, month);
    return sheetLiabCats(member).filter(c => hidden.indexOf(c.key) < 0);
}
function sheetVisibleRetCol(member, month) {
    const c = sheetRetCol();
    if (!c) return null;
    return hiddenNow('cols', member, month).indexOf(c.key) >= 0 ? null : c;
}
function hideSheetColumn(key) {
    const c = getSheetCols().find(x => x.key === key);
    if (!c) return;
    setHiddenItem('cols', key, monthlyMember(), getModalMonth('monthly'), true);
    showToast(`已收起「${c.label}」这一列（以后每个月都保持收起），需要时在「隐藏的」里打开`, 'info');
}
function unhideSheetColumn(key) {
    setHiddenItem('cols', key, monthlyMember(), getModalMonth('monthly'), false);
}
function hideMonthlyAccount(accountId) {
    const a = accountById(accountId);
    if (!a) return;
    setHiddenItem('accounts', accountId, monthlyMember(), getModalMonth('monthly'), true);
    showToast(`已收起「${a.name}」这一行（以后每个月都保持收起），需要时在「隐藏的」里打开`, 'info');
}
function unhideMonthlyAccount(accountId) {
    setHiddenItem('accounts', accountId, monthlyMember(), getModalMonth('monthly'), false);
}
// 收起多资产账户里的某一行（某个币种）；key = 账户id__币种
function hideMonthlyAccountRow(accountId, cur) {
    const a = accountById(accountId);
    if (!a || !cur) return;
    setHiddenItem('rows', acctCurKey(accountId, cur), monthlyMember(), getModalMonth('monthly'), true);
    showToast(`已收起「${a.name}」的${currencyLabel(cur)}这一行（以后每个月都保持收起，随时能打开）`, 'info');
}
function unhideMonthlyAccountRow(accountId, cur) {
    setHiddenItem('rows', acctCurKey(accountId, cur), monthlyMember(), getModalMonth('monthly'), false);
}
// 「隐藏的」按钮的菜单：列出当前成员、当前月份收起来的列 / 账户 / 行，点一下就展开
function openHiddenItemsMenu(anchor) {
    const member = monthlyMember();
    const month = getModalMonth('monthly');
    const cols = hiddenNow('cols', member, month);
    const accs = hiddenNow('accounts', member, month);
    const rows = hiddenNow('rows', member, month);
    const items = [];
    cols.forEach(key => {
        const c = getSheetCols().find(x => x.key === key);
        items.push({ label: '列：' + (c ? c.label : key), icon: 'fa-table-columns', onClick: () => unhideSheetColumn(key) });
    });
    accs.forEach(id => {
        const a = accountById(id);
        items.push({ label: '账户：' + (a ? a.name : id), icon: 'fa-wallet', onClick: () => unhideMonthlyAccount(id) });
    });
    rows.forEach(key => {
        const parts = String(key).split('__');
        const a = accountById(parts[0]);
        items.push({
            label: '行：' + (a ? a.name : parts[0]) + ' / ' + currencyLabel(parts[1] || 'CNY'),
            icon: 'fa-table-row', onClick: () => unhideMonthlyAccountRow(parts[0], parts[1] || 'CNY')
        });
    });
    if (!items.length) { showToast('现在没有收起来的列 / 账户 / 行', 'info'); return; }
    const r = anchor.getBoundingClientRect();
    openMwMenu(r.left, r.bottom + 4, items);
}
function catLabel(k) {
    const c = sheetColByKey(k);
    if (c) return c.label;
    return BAL_CAT_NAMES[k] || assetClassName(k);
}
// 余额 Excel 的「类型」列写的是列标签（现金/基金/负债…），导入时据此还原成 cat key
function catKeyFromLabel(label) {
    if (!label) return 'other';
    const col = getSheetCols().find(c => c.label === label);
    if (col) return col.key;
    if (label === '负债') return BAL_CAT_LIAB;   // 老导出兜底
    return 'other';
}
function catColor(k) {
    const c = sheetColByKey(k);
    if (c && c.color) return c.color;
    return BAL_CAT_COLORS[k] || '#8e8e93';
}

// 资产列里「其他」这一类平时没有就隐藏，免得白占一列宽度
// 判断某个 cat key 是否「负债」——自定义负债列的 key 不是 'liab'，必须按 sheetCols 的 kind 判
function isLiabCat(k) {
    const c = sheetColByKey(k);
    if (c) return c.kind === 'liab';
    return k === BAL_CAT_LIAB;   // 老数据兜底
}

// 老数据（还没有类别这一说的时候）一条账户一个月只有一个数，没有 cat 字段：
// 按账户名推断它属于哪一类，负债账户直接归到负债类 —— 历史记录一条不丢，也不用手工迁移
function balanceCatOf(b) {
    if (b && b.cat) return b.cat;
    const a = accountById(b && b.accountId);
    if (!a) return 'other';
    if (a.kind === 'liability') return BAL_CAT_LIAB;
    return assetClassOf(a);
}

// ---- 月度账单「账户 × 渠道」开关（v1.39.35，v1.39.58 改为按成员分别记录）----
// 以前这个开关是「全部成员共用」一个状态：本人记了某账户某渠道，另一个成员的同一格也跟着开了，容易混淆。
// 现在改成按家庭成员分别记录：每个成员的锁各自独立。
// 数据结构：monthlyOpen[member][accountId][cat]
//   · 不写（缺省）= 用「自动规则」：该成员在【上个月】记过这个账户×渠道，这月就自动开；否则锁住。
//   · true = 用户显式点开（强制开）；false = 用户显式锁定（强制锁）。
// 这样：本人上个月记了平安·负债 → 本人下个月那格自动开；另一个成员没记过 → 他的那格还是锁的。
// monthlyOpen 始终是「本地 UI 状态，不进 iCloud 同步」，按成员也只是本地各自记一份。

// 取某个成员的显式覆盖层（缺则建）
function monthlyOpenLayer(member) {
    if (!state.monthlyOpen) state.monthlyOpen = {};
    if (!state.monthlyOpen[member]) state.monthlyOpen[member] = {};
    return state.monthlyOpen[member];
}
// 自动规则：该成员在上个月是否记过这个账户×渠道×币种（余额 / 收益 / 净入金都算）
function memberChannelRecordedLastMonth(member, accountId, cat, month, cur) {
    if (!member || !month) return false;
    const prev = previousMonthOf(month);
    if (!prev) return false;
    const c = cur || 'CNY';
    if (cat === '__ret__') {
        return state.returns.some(r => r.member === member && r.accountId === accountId
            && (r.cur || 'CNY') === c
            && r.month === prev && r.amount !== undefined && r.amount !== null && r.amount !== '');
    }
    if (cat === '__flow__') {
        return state.returns.some(r => r.member === member && r.accountId === accountId
            && (r.cur || 'CNY') === c
            && r.month === prev && r.flow !== undefined && r.flow !== null && r.flow !== '');
    }
    return state.balances.some(b => b.member === member && b.accountId === accountId
        && (b.cur || 'CNY') === c
        && balanceCatOf(b) === cat && b.month === prev);
}
// 某格是否可填：先看该成员有没有显式覆盖，没有就走自动规则（上个月记过才开）
// v1.39.94：锁按【币种】分开 —— 多币种账户的几行要能各自锁、各自开
function isChannelOpen(member, accountId, cat, month, cur) {
    const layer = state.monthlyOpen && state.monthlyOpen[member];
    const c = cur || 'CNY';
    if (layer && layer[accountId]) {
        const perAcct = layer[accountId];
        if (perAcct[c] && Object.prototype.hasOwnProperty.call(perAcct[c], cat)) {
            return !!perAcct[c][cat];
        }
        // 还没迁移的旧结构（布尔值直接挂在账户下）：按老规矩走
        if (typeof perAcct[cat] === 'boolean') return !!perAcct[cat];
    }
    return memberChannelRecordedLastMonth(member, accountId, cat, month, c);
}
// 用户点锁：显式记录 true/false，盖过自动规则（之后这一格就听用户的，不被历史覆盖）
function setChannelOpen(member, accountId, cat, on, cur) {
    const layer = monthlyOpenLayer(member);
    const c = cur || 'CNY';
    if (!layer[accountId]) layer[accountId] = {};
    if (!layer[accountId][c] || typeof layer[accountId][c] !== 'object') layer[accountId][c] = {};
    layer[accountId][c][cat] = !!on;
}
// v1.39.94 升级迁移：旧的锁是一层（monthlyOpen[member][accountId][cat]=true/false），
// 现在多一层币种。旧值（用户手动锁过的那几格）复制到每个币种 —— 相当于保持老行为：
// 以前一个锁管所有币种，现在每个币种各自记住同样的开关。
function migrateMonthlyOpenCur() {
    if (!state.monthlyOpen) state.monthlyOpen = {};
    const curs = monthlyCurrencyRows();
    Object.keys(state.monthlyOpen).forEach(member => {
        const layer = state.monthlyOpen[member] || {};
        Object.keys(layer).forEach(acctId => {
            const perAcct = layer[acctId];
            if (!perAcct || typeof perAcct !== 'object') return;
            const keys = Object.keys(perAcct);
            if (!keys.length) return;
            if (typeof perAcct[keys[0]] !== 'boolean') return;   // 已经是新结构
            const conv = {};
            curs.forEach(c => {
                const sub = {};
                keys.forEach(k => { if (typeof perAcct[k] === 'boolean') sub[k] = perAcct[k]; });
                conv[c] = sub;
            });
            layer[acctId] = conv;
        });
    });
}
// v1.39.58 升级迁移：旧版 monthlyOpen 是「全成员共用」的 monthlyOpen[accountId][cat]=true（还可能带 __rfSeeded 标记）。
// 直接丢弃旧结构，改由自动规则（按成员、该成员上个月记过才开）驱动；用户之后手动点锁会落进新结构。
// 丢弃是安全的：旧结构里那些「开」本来就是根据历史自动推出来的，新规则下每个成员会按自己的历史重新算出来。
function migrateMonthlyOpen() {
    if (!state.monthlyOpen) state.monthlyOpen = {};
    const looksOld = Object.keys(state.monthlyOpen).some(k => k.indexOf('acc_') === 0);
    if (looksOld) state.monthlyOpen = {};
}


let monthlyFocus = '';                       // 'bal' | 'ret'：从哪个入口进来，决定滚到哪
const monthlyFlowOpen = new Set();           // 本次打开里展开过「净入金」的账户
// 展开「＋入金」、切换"显示收益列"都会重画整张表；不先把没保存的输入值收下来，
// 用户刚填的数就会被已保存的旧值冲掉（实测踩过）。
let monthlyInput = { bal: {}, ret: {}, flow: {}, wt: {} };
// v1.39.94：每个家庭成员一份草稿 —— 录入时切成员，各自填的数都留着，
// 不用每换一个成员就点一次「保存」（切过去的时候自动帮你存上一份）。
let monthlyDrafts = {};
let monthlyDraftMember = null;
// v1.41.12：这张表此刻是按哪个成员画出来的。切成员时下拉先变、表格还没重画，
// 中间那段「格子还是上一个人的」绝不能收进新成员的草稿（两人共用的账户会串账）。
let monthlyRenderedMember = null;
// v1.41.13：这张表还是按哪个月画出来的。草稿只按成员分，月份一变，
// 草稿里上个月的数就会被新月份读出来（3 月的数跑到 4 月），切月份要先把旧数收好再清草稿。
let monthlyRenderedMonth = null;
function monthlyDraftFor(member) {
    const m = member || monthlyMember();
    if (!monthlyDrafts[m]) monthlyDrafts[m] = { bal: {}, ret: {}, flow: {}, wt: {} };
    return monthlyDrafts[m];
}
// v1.41.13：这一份已经存进库了 —— 换一本干净草稿，并把「当前正在用的那本」一起拨过去。
// 只把 monthlyDrafts[成员] 换成新对象是**不够**的：切月份时成员没变，syncMonthlyDraftMember()
// 不会动 monthlyInput，它还指着写满上个月数字的那本旧草稿，新月份照样把旧数读出来。
function resetMonthlyDraft(member) {
    const m = member || monthlyMember();
    monthlyDrafts[m] = { bal: {}, ret: {}, flow: {}, wt: {} };
    monthlyInput = monthlyDrafts[m];
}
// 当前成员变了没？变了就把草稿切到那个成员的那一份
function syncMonthlyDraftMember() {
    const m = monthlyMember();
    if (monthlyDraftMember === m) return;
    monthlyInput = monthlyDraftFor(m);
    monthlyDraftMember = m;
}
let monthlyDirty = false;                    // 只有真敲过字才需要收草稿，否则会把上一次打开的旧 DOM 又捡回来

// ---- v1.39.33：「已核对」勾 ----
// 勾只在点过「沿用上期」之后才出现（核对模式），不点沿用上期就是原来那个样子，一格勾都没有。
// 勾是「这格我看过了、数填进去了」，不是「这格数是对的」—— 所以它只记状态、绝不参与任何计算。
// 勾记在一个独立的小本子里（草稿级），不进 state、不进同步文件：另一台机器不会因为勾而跟这边抢数据。
const MW_CHK_KEY = 'bookkeeping_app_mwchk';
let monthlyCheckMode = false;                // 本次打开里点过「沿用上期」= true
let monthlyChecked = {};                     // { 格子 key: 1 }
let monthlyUndo = null;                      // { month, member, snap }：撤销「上次修改」用
let monthlyViewMode = false;                 // v1.39.38：有数据的月份默认「查看模式」（只读防误触），点「编辑」才进编辑
let monthlyHasData = false;                  // 当前月份（含成员）是否已有保存数据 —— 决定要不要显示「编辑 / 完成」切换
// v1.42.6：区分「用户主动点编辑」和「因为新月份没数据而自动进的编辑态」。
// 只有主动点的才跨月份沿用；自动的切回有数据月份要恢复只读，否则 11月→12月→11月 会莫名留在乱糟糟的编辑态。
let monthlyUserEditing = false;

function mwChkRead() {
    try { return JSON.parse(localStorage.getItem(MW_CHK_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function mwChkPersist() {
    try {
        const all = mwChkRead();
        const k = monthlyMonthKey();
        if (!k) return;
        all[k] = monthlyChecked;
        localStorage.setItem(MW_CHK_KEY, JSON.stringify(all));
    } catch (e) { /* 存不下就算了：勾丢了不影响任何账 */ }
}
// 一格 = 一个 key：data-bal 是「账户__类别」，data-ret / data-flow-in 是账户 id
function mwCellKeyOf(inp) {
    if (inp.dataset.cell) return inp.dataset.cell;
    return inp.dataset.ret || inp.dataset.flowIn || '';
}
function monthlyMonthKey() {
    const m = getModalMonth('monthly');
    if (!m) return '';
    return m + '|' + monthlyMember();
}

function captureMonthlyInputs() {
    const list = document.getElementById('monthlyEntryList');
    if (!list) return;
    // 一格 = 账户 × 币种 × 类别，草稿也按这个存，
    // 否则同一账户几列的输入、或同一账户两种币的同一格，会互相覆盖。
    list.querySelectorAll('[data-bal]').forEach(el => { monthlyInput.bal[el.dataset.cell] = el.value; });
    list.querySelectorAll('[data-ret]').forEach(el => { monthlyInput.ret[el.dataset.cell] = el.value; });
    list.querySelectorAll('[data-flow-in]').forEach(el => { monthlyInput.flow[el.dataset.cell] = el.value; });
    list.querySelectorAll('[data-wallet-total]').forEach(el => { monthlyInput.wt[el.dataset.cell] = el.value; });
}


// 月度账单弹窗「默认打开的月份」= 今天的上个月。
// 日常节奏是月初填上月账单，打开就停在上一月最顺手；
// 之前默认「最后一个有余额的月份」（或当前月），没数据时曾被解析成 2015-01，用户看到的就是错月份。
function monthlyDefaultMonth() {
    const p = prevMonthYM();
    return `${p.y}-${String(p.m).padStart(2, '0')}`;
}

function monthlyMember() {
    const ms = document.getElementById('monthlyMemberSelect');
    return (ms && ms.value) || state.balanceMembers[0] || '本人';
}

// ---- v1.39.91：汇率输入条 + 币种增删 ----
// 每个币种一个小框（填一次，下面所有同币种的行都按它换算），后面跟一个「×」删掉这个币种。
// 人民币是固定的（汇率恒等于 1），不能删。

// 汇率口径（v1.39.94）：**「1 人民币 = ? 外币」** —— 所以换算是【除法】：
//     外币金额 ÷ 汇率 = 人民币金额
// （以前是「1 外币 = ? 人民币」，用乘法算的；用户明确要求改成除法。）
// 公式只写在这一处，别的地方都调它 —— 口径改一次就够了。
function fxToCNY(foreign, rate) {
    const r = Number(rate);
    if (!isFinite(r) || r <= 0) return 0;
    return Number(foreign) / r;
}

// 老口径（乘法：汇率 = 1 外币 = ? 人民币）→ 新口径（除法：汇率 = 1 人民币 = ? 外币）：
// 两者正好互为倒数，所以迁移就是把每个汇率取倒数。
// 只在本机做一次（本地标记，不进同步）—— 标记要是跟着同步走，
// 别的设备会把已经迁好的数又翻回去。
const FX_DIV_MARK = 'bookkeeping_fx_div_v1';
function migrateFxRatesToDiv() {
    try { if (localStorage.getItem(FX_DIV_MARK)) return; } catch (e) { /* 读不到就当没迁过 */ }
    const byMonth = state.fxRates || {};
    Object.keys(byMonth).forEach(m => {
        const r = byMonth[m] || {};
        Object.keys(r).forEach(cur => {
            const v = Number(r[cur]);
            if (v > 0) r[cur] = 1 / v;
        });
    });
    try { localStorage.setItem(FX_DIV_MARK, '1'); } catch (e) { /* 存不下就算了 */ }
}

// 这个币种到底有没有设过汇率。
// 没设过就不能换算 —— 绝不能悄悄按 1:1 算（那等于把 1000 美元当成 1000 人民币，
// 数字看着对、实际上错了一倍汇率，最容易坑人）。这种情况小计那儿会显示「缺汇率」。
function fxRateKnown(month, code) {
    if (!code || code === 'CNY') return true;
    const m = String(month || '');
    const v = Number(((state.fxRates || {})[m] || {})[code]);
    return v > 0;
}

// 正在编辑的币种（v1.39.94）：填过数据的币种默认是「预览模式」——
// 汇率框只读、点一下数字才进编辑态，才能改名 / 删除（跟账户行的做法一样）。
let fxEditCodes = new Set();
// 「正在编辑」的币种只对当前（成员 + 月份）有效 —— 换了月份或换了人，就重新是只读
let fxEditContext = '';

// 这个币种有没有记过数（余额 / 收益）
function fxHasRecords(code) {
    if (!code || code === 'CNY') return false;
    return state.balances.some(b => (b.cur || 'CNY') === code)
        || state.returns.some(r => (r.cur || 'CNY') === code);
}

// 汇率输入条：每个币种竖着一块 —— 名字在上、汇率框在下、下面一行实时换算。
// 交互跟账户行一样：鼠标移上去出现「⋯」→ 菜单（改名 / 删除）；长按/拖动可排序；
// 填过数据的币种是预览模式，点一下汇率数字才进编辑态。
function renderFxStrip() {
    const strip = document.getElementById('mwFxStrip');
    if (!strip) return;
    strip.classList.remove('hidden');
    const month = getModalMonth('monthly');
    // 换了月份 / 换了家庭成员 → 之前的「编辑中」状态作废，重新是只读
    const ctx = (monthlyMember() || '') + '|' + (month || '');
    if (ctx !== fxEditContext) { fxEditCodes.clear(); fxEditContext = ctx; }
    strip.innerHTML = monthlyCurrencyRows().map(c => {
        const fixed = c === 'CNY';
        const rate = fxRate(month, c);
        const known = fxRateKnown(month, c);
        const val = fixed ? '1' : (known ? rate : '');
        const hasData = fxHasRecords(c);
        // v1.39.97：只读规则跟页面其它格子一致 ——
        //   ① 页面在「查看模式」（这个月有数据时默认就是）→ 汇率框只读，点右上角「编辑」才改得了；
        //   ② 这个币种自己记过数 → 也是只读，点一下这个数字才进编辑态（跟账户一样防手滑）。
        const pageLocked = !!monthlyViewMode;
        const locked = pageLocked || (hasData && !fxEditCodes.has(c));
        const curTitle = `1 人民币 = ? ${currencyLabel(c)}；外币金额 ÷ 这个数 = 人民币`;
        return `<span class="mw-fx-grp" data-fx-item="${_esc(c)}" draggable="true">`
            + `<span class="mw-fx-item">`
            + `<span class="mw-fx-currow"><span class="mw-fx-cur" title="${_esc(locked ? '这个币种已经填了数据，点下面的数字才能改' : curTitle)}">${_esc(currencyLabel(c))}</span>`
            + (fixed ? '' : `<button type="button" class="mw-fx-more" data-fx-more="${_esc(c)}" draggable="false" title="改名 / 删除"><i class="fa-solid fa-ellipsis"></i></button>`)
            + `</span>`
            + `<input type="text" inputmode="decimal" class="text-input mw-fx-in" data-fx-cur="${_esc(c)}"`
            + ` value="${_esc(val)}" placeholder="${fixed ? '1' : '汇率'}" title="${_esc(curTitle)}"`
            + (fixed ? ' disabled' : (locked ? ' readonly' : '')) + `>`
            + `</span>`
            + `</span>`;
    }).join('')
        + '<button type="button" class="btn-mini" id="mwAddCurBtn" title="再加一个币种（默认已有美元、港币）">加币种</button>';

    strip.querySelectorAll('[data-fx-cur]').forEach(inp => {
        // 输入框跟「美元」两个字差不多宽就够了；字打多了自己变宽（0.13986 这种不能被截掉）
        const fit = () => {
            const len = Math.max(String(inp.value || '').length, 3);
            inp.style.width = Math.max(52, len * 9 + 16) + 'px';
        };
        fit();
        inp.addEventListener('click', () => {
            // 预览模式：点一下汇率数字才进编辑态
            const cur = inp.dataset.fxCur;
            if (cur === 'CNY' || !inp.readOnly) return;
            if (monthlyViewMode) {
                showToast('现在是查看模式，点右上角「编辑」才能改汇率', 'info');
                return;
            }
            fxEditCodes.add(cur);
            renderFxStrip();
        });
        inp.addEventListener('input', () => {
            const cur = inp.dataset.fxCur;
            const raw = String(inp.value).replace(/,/g, '').trim();
            const v = raw === '' ? 0 : parseFloat(raw);
            setFxRate(month, cur, isFinite(v) ? v : 0);
            fit();
            monthlyDirty = true;
            updateMonthlyDerived();
            saveState();
        });
        inp.addEventListener('blur', () => {
            const cur = inp.dataset.fxCur;
            const raw = String(inp.value).replace(/,/g, '').trim();
            const v = raw === '' ? 0 : parseFloat(raw);
            if (isFinite(v) && v > 0 && Math.abs(v - fxRate(month, cur)) > 1e-9) {
                inp.value = String(v);
                setFxRate(month, cur, v);
                monthlyDirty = true;
                updateMonthlyDerived();
                saveState();
            }
        });
    });
    const addBtn = document.getElementById('mwAddCurBtn');
    if (addBtn && !addBtn.dataset.bound) {
        addBtn.dataset.bound = '1';
        addBtn.addEventListener('click', addCurrency);
    }
    // 「⋯」菜单：改名 / 删除（填过数据的要先点汇率数字进编辑态）
    strip.querySelectorAll('[data-fx-more]').forEach(btn => {
        if (btn.dataset.bound) return;
        btn.dataset.bound = '1';
        btn.addEventListener('mousedown', e => { e.stopPropagation(); });
        btn.addEventListener('click', e => {
            e.stopPropagation();
            openFxMenu(btn.dataset.fxMore, btn);
        });
    });
    // 拖动排序（桌面）+ 长按排序（手机）
    strip.querySelectorAll('.mw-fx-grp').forEach(g => {
        g.addEventListener('dragstart', e => {
            if (g._suppressDrag) { e.preventDefault(); return; }
            try { e.dataTransfer.setData('text/plain', g.dataset.fxItem); } catch (_) {}
            g.classList.add('dragging');
        });
        g.addEventListener('dragend', () => {
            g.classList.remove('dragging');
            strip.querySelectorAll('.mw-fx-grp.drag-over').forEach(x => x.classList.remove('drag-over'));
        });
        g.addEventListener('dragover', e => { e.preventDefault(); g.classList.add('drag-over'); });
        g.addEventListener('dragleave', () => g.classList.remove('drag-over'));
        g.addEventListener('drop', e => {
            e.preventDefault();
            g.classList.remove('drag-over');
            let from = '';
            try { from = e.dataTransfer.getData('text/plain'); } catch (_) {}
            if (from && from !== g.dataset.fxItem) reorderCurrency(from, g.dataset.fxItem);
        });
    });
    bindTouchSort(strip, '.mw-fx-grp', el => el.dataset.fxItem, reorderCurrency);
}

// 币种菜单：改名 / 删除
function openFxMenu(code, anchor) {
    if (!code || code === 'CNY') return;
    const hasData = fxHasRecords(code);
    const editing = fxEditCodes.has(code);
    const r = anchor.getBoundingClientRect();
    const items = [];
    if (monthlyViewMode) {
        items.push({
            label: '查看模式，改不了', icon: 'fa-lock', onClick: () => {
                showToast('现在是查看模式，点右上角「编辑」才能改名 / 删除', 'info');
            }
        });
    } else if (hasData && !editing) {
        items.push({
            label: '先点汇率数字才能改名', icon: 'fa-lock', onClick: () => {
                showToast('这个币种已经填了数据：点一下上面的汇率数字进编辑，才能改名 / 删除', 'info');
            }
        });
    } else {
        items.push({ label: '改名', icon: 'fa-pen', onClick: () => renameCurrency(code) });
        items.push({ label: '删除', icon: 'fa-trash', danger: true, onClick: () => removeCurrency(code) });
    }
    openMwMenu(r.left, r.bottom + 4, items);
}

// 给币种改个名字
function renameCurrency(code) {
    const target = state.currencies.find(x => x && x.code === code);
    if (!target) return;
    const name = (window.prompt(`给这个币种改个名字（现在是「${target.label}」）`, target.label) || '').trim();
    if (!name || name === target.label) return;
    if (state.currencies.some(x => x && x.code !== code && x.label === name)) {
        showToast('已经有同名币种了', 'error'); return;
    }
    target.label = name;
    saveState();
    renderFxStrip();
    renderMonthlyEntry();
}

// 币种排序（拖动 / 长按）
function reorderCurrency(from, to) {
    const list = state.currencies;
    const fi = list.findIndex(c => c && c.code === from);
    const ti = list.findIndex(c => c && c.code === to);
    if (fi < 0 || ti < 0 || fi === ti) return;
    const [item] = list.splice(fi, 1);
    list.splice(ti, 0, item);
    saveState();
    renderFxStrip();
    renderMonthlyEntry();
}

// 自己加一个币种（默认已有美元、港币）
function addCurrency() {
    const name = (window.prompt('添加一个币种，名字写中文就行（如 欧元 / 日元 / 英镑）') || '').trim();
    if (!name) return;
    if (!state.currencies) state.currencies = [];
    const dup = state.currencies.some(c => c && (c.label === name || c.code === name));
    if (dup) { showToast('这个币种已经有了', 'error'); return; }
    // 之前删过同名币种的话（内置币种才有墓碑），把它复活 —— 用原来的代码，
    // 不然新代码和墓碑对不上，同一个币种会变成两个
    const builtin = Object.keys(CURRENCY_DEFS).map(k => CURRENCY_DEFS[k]).find(d => d.label === name);
    let code;
    if (builtin) {
        code = builtin.code;
        if (Array.isArray(state.deleted.currencies)) {
            state.deleted.currencies = state.deleted.currencies.filter(t => t.id !== code);
        }
    } else {
        code = 'C_' + uid();
    }
    state.currencies.push({ code, label: name, symbol: builtin ? builtin.symbol : '' });
    saveState();
    renderFxStrip();
    renderMonthlyEntry();
    showToast(`已添加币种「${name}」`, 'success');
}

// 删掉一个币种：清单里去掉，这个币种记过的余额 / 收益也一起删。
// ⚠️ 为什么连记录一起删（而不是只从清单里拿掉）：只拿掉的话，那些数就变成「看不见但还算在
// 资产负债里」的数据 —— 用户看不见、改不掉，账却算着，是最难查的那种坑。
// 删掉的记录会打墓碑（别的设备同步时不会再带回来），8 秒内可以撤销。
function removeCurrency(code) {
    if (!code || code === 'CNY') return;
    const def = currencyDef(code);
    const bals = state.balances.filter(b => (b.cur || 'CNY') === code);
    const rets = state.returns.filter(r => (r.cur || 'CNY') === code);
    if (bals.length || rets.length) {
        const msg = `删掉「${def.label}」这个币种？\n`
            + `这个币种记过的 ${bals.length} 条余额、${rets.length} 条收益会一起删掉（所有月份、所有成员）。\n`
            + `删掉后 8 秒内可以撤销。\n确定要删吗？`;
        if (!confirm(msg)) return;
    }
    const canUndo = pushUndo('币种「' + def.label + '」', {
        arraySnapshot: [
            { rows: state.balances.slice(), snapColl: 'balances' },
            { rows: state.returns.slice(), snapColl: 'returns' },
            { rows: state.currencies.slice(), snapColl: 'currencies' },
            { rows: JSON.parse(JSON.stringify(state.deleted || {})), snapColl: 'deleted' },
            // 汇率也要一起撤回来 —— 否则撤销后那个币种变成「缺汇率」，合计会莫名其妙少一块
            { rows: JSON.parse(JSON.stringify(state.fxRates || {})), snapColl: 'fxRates' },
        ]
    });
    state.balances.forEach(b => { if ((b.cur || 'CNY') === code) addTombstone('balances', b.id); });
    state.returns.forEach(r => { if ((r.cur || 'CNY') === code) addTombstone('returns', r.id); });
    // v1.39.92：币种本身也打墓碑 —— 少了这一步，云端那份「币种并集」会把删掉的币种搬回来
    addTombstone('currencies', code);
    state.balances = state.balances.filter(b => (b.cur || 'CNY') !== code);
    state.returns = state.returns.filter(r => (r.cur || 'CNY') !== code);
    state.currencies = state.currencies.filter(c => c && c.code !== code);
    // 这个币种的汇率也一起清掉（不然以后再加回来会带着一条旧汇率，看着像还在用）
    if (state.fxRates) Object.keys(state.fxRates).forEach(m => { if (state.fxRates[m]) delete state.fxRates[m][code]; });
    saveState();
    renderFxStrip();
    renderMonthlyEntry();
    if (state.currentView === 'balance') renderBalance();
    if (state.currentView === 'returns') renderReturns();
    showToast(`已删掉币种「${def.label}」`, 'success');
    if (canUndo) showUndoToast('币种「' + def.label + '」');
}

// 「月度盘点」默认打开的月份 = 当前页面正在看的那个月。
// 以前统一取「最后一个有余额的月份」，导致用户在资产负债页明明看的是 8 月、
// 点开弹窗却是 9 月，填的收益被存到了 9 月 —— 回到投资收益页点 8 月怎么点都找不到。
function balanceViewMonth() {
    const y = state.balanceYear, m = state.balanceMonth;
    if (y && m) return `${y}-${String(m).padStart(2, '0')}`;
    return monthlyDefaultMonth();
}
function returnViewMonth() {
    const y = state.returnYear, m = state.returnMonth;
    if (y && m) return `${y}-${String(m).padStart(2, '0')}`;
    return monthlyDefaultMonth();
}

function openMonthlyModal(month, focus) {
    const modal = document.getElementById('monthlyModal');
    if (!modal) return;
    monthlyFocus = focus || '';
    monthlyInput = { bal: {}, ret: {}, flow: {}, wt: {} };
    monthlyDrafts = {};            // v1.39.94：重开弹窗不继承上次的草稿
    monthlyDraftMember = null;
    monthlyRenderedMember = null;  // v1.41.12：重开弹窗，旧表格不算数
    monthlyRenderedMonth = null;   // v1.41.13：同上，旧月份也不算数
    monthlyFlowOpen.clear();
    monthlyDirty = false;
    monthlyCheckMode = false;   // v1.39.33：重开弹窗不继承上次的勾，要勾得再点一次「沿用上期」
    monthlyUserEditing = false; // v1.42.6：重开弹窗不继承「主动编辑」态，按各月份自身数据重新判定只读/编辑
    paintModalMonth('monthly', month || monthlyDefaultMonth());
    const ms = document.getElementById('monthlyMemberSelect');
    if (ms) ms.value = state.balanceOwner !== 'all' ? state.balanceOwner : (state.balanceMembers[0] || '本人');
    refreshMonthlyViewMode();   // v1.39.38：有数据的月份默认「查看模式」（只读防误触）
    modal.classList.remove('hidden');
    raiseOverlay('monthlyModal');
    renderMonthlyEntry();
    // v1.39.33：进这页先拍一张「进来时的样子」，给「撤销」留后路（撤销「改了没保存就全丢掉」）。
    // 真正撤「刚保存那一次」的快照是 saveMonthly 里拍的，那张会盖掉这张。
    snapshotMonthlyForUndo();
    updateUndoBtn();
    if (monthlyFocus === 'ret') {
        const first = document.querySelector('#monthlyEntryList [data-ret]');
        if (first) setTimeout(() => { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); first.focus(); }, 120);
    }
}

function closeMonthlyModal() {
    const modal = document.getElementById('monthlyModal');
    if (modal) modal.classList.add('hidden');
    // 关弹窗时把期间写回（v1.39.29）。以前只关窗口不回写，所以从别的页点进来时
    // 「弹窗停在 A 月、底层卡片还是 B 月」，关掉以后资产负债页就显示错月份了。
    const m = getModalMonth('monthly');
    if (!m) return;
    const [y, mo] = m.split('-').map(Number);
    if (state.balancePeriod === 'month' && state.balanceYear === y && state.balanceMonth === mo) return;
    state.balancePeriod = 'month'; state.balanceYear = y; state.balanceMonth = mo;
    try { renderBalance(); } catch (e) {}
}

// v1.39.38：月度账单「查看 / 编辑」模式
// 有数据的月份默认进「查看模式」：整张表只读、隐藏一切会改数据的按钮，只留一个「编辑」入口，
// 避免「只是想看一眼、手一抖点到格子改了数」这种误触。点「编辑」才解锁。
function monthHasSavedData(month, member) {
    if (!month) return false;
    if (member === 'all') {
        return state.balances.some(b => b.month === month) || state.returns.some(r => r.month === month);
    }
    return state.balances.some(b => b.month === month && b.member === member)
        || state.returns.some(r => r.month === month && r.member === member);
}
function refreshMonthlyViewMode(keepEditing) {
    monthlyHasData = monthHasSavedData(getModalMonth('monthly'), monthlyMember());
    // v1.41.13：切成员 / 切月份是「连着记」的动作，切换前在编辑、切换后继续让填。
    // v1.42.6：keepEditing 由调用方算好 —— 只有「切换前在编辑 且（用户主动点过编辑 或 切换前填了数）」才沿用，
    // 单纯因为新月份没数据自动进的编辑态（没填数）不沿用。否则 11月(只读)→12月(空→编辑)→11月 会
    // 莫名留在编辑态，露出「完成/沿用上期/清空/增加账户」一排，跟干净的只读页不符。
    monthlyViewMode = keepEditing ? false : monthlyHasData;
}
function applyMonthlyViewMode(list) {
    const modal = document.getElementById('monthlyModal');
    if (modal) modal.classList.toggle('mw-viewmode', monthlyViewMode);
    updateMonthlyEditBtn();
    if (!monthlyViewMode || !list) return;
    // 查看模式：所有输入框只读、隐藏单格小锁、去掉锁格斜纹，呈现一张干净的只读表
    list.querySelectorAll('.mw-lockbtn').forEach(b => b.remove());
    list.querySelectorAll('input[data-bal],input[data-ret],input[data-flow-in],input[data-wallet-total]')
        .forEach(inp => { inp.setAttribute('readonly', ''); inp.classList.remove('mw-locked'); });
    list.querySelectorAll('.mw-cell-locked').forEach(c => c.classList.remove('mw-cell-locked'));
}
function updateMonthlyEditBtn() {
    const btn = document.getElementById('mwEditBtn');
    const label = document.getElementById('mwEditBtnLabel');
    const tag = document.getElementById('mwViewTag');
    if (!btn) return;
    if (!monthlyHasData) { btn.style.display = 'none'; if (tag) tag.style.display = 'none'; return; }
    btn.style.display = '';
    if (label) label.textContent = monthlyViewMode ? '编辑' : '完成';
    const ic = btn.querySelector('i');
    if (ic) ic.className = monthlyViewMode ? 'fa-solid fa-pen' : 'fa-solid fa-check';
    if (tag) tag.style.display = monthlyViewMode ? '' : 'none';
}
function toggleMonthlyViewMode() {
    monthlyViewMode = !monthlyViewMode;
    // v1.42.6：只有用户亲手点这个按钮才算「主动编辑」，切月份/成员才沿用；
    // 切回查看模式要清掉，否则下次切到空月份还以为是用户要编辑。
    monthlyUserEditing = !monthlyViewMode;
    renderMonthlyEntry();
    showToast(monthlyViewMode ? '已切到查看模式（只读，防误触）' : '已进入编辑模式', 'info');
}

function renderMonthlyEntry() {
    // v1.41.12 / v1.41.13：只有「表格归属的成员 + 月份」和当前选择都一致时，
    // 格子里的值才属于当前草稿。刚切了成员或月份、还没重画时，格子仍是上一张表的，
    // 这时收草稿会把本人的数收给家人、把 3 月的数收给 4 月。
    const wantMember = monthlyMember();
    const month = getModalMonth('monthly');
    if (monthlyDirty && monthlyRenderedMember === wantMember && monthlyRenderedMonth === month) captureMonthlyInputs();
    monthlyRenderedMember = wantMember;
    monthlyRenderedMonth = month;
    const list = document.getElementById('monthlyEntryList');
    if (!list) return;
    const ms = document.getElementById('monthlyMemberSelect');
    if (ms) {
        const want = ms.value || state.balanceMembers[0] || '本人';
        ms.innerHTML = state.balanceMembers.map(m => `<option ${m === want ? 'selected' : ''}>${_esc(m)}</option>`).join('');
        // v1.39.97：下拉框宽度按最长的成员名字算（中文一个字 13px + 右侧箭头和留白），
        // 名字越长越宽，不再固定 128px 留一大片空。
        const mg = ms.closest('.mw-member-group');
        if (mg) {
            const maxLen = Math.max.apply(null, state.balanceMembers.map(m => String(m || '').length).concat([2]));
            mg.style.width = Math.min(190, Math.max(76, maxLen * 13 + 38)) + 'px';
        }
    }
    const member = monthlyMember();
    syncMonthlyDraftMember();      // v1.39.94：草稿跟着当前成员走
    // v1.39.91：不再有「币种」下拉 —— 页面固定就是多币种那套。
    // 哪些账户展开成几行，由账户自己的「多币种账户」开关决定（multiCur）；
    // 某一行的币种被删掉后，这个账户就不再显示那一行（skipCurrencies）。
    const curRowsOf = (a) => accountCurrencyRows(a);
    if (!state.accounts.length) {
        list.innerHTML = '<div class="breakdown-empty">还没有账户，先到「账户」里添加</div>';
        return;
    }
    if (!month) { list.innerHTML = ''; return; }
    ensureAccountOrder();
    renderFxStrip();      // v1.39.89：汇率输入条（只在「其他币种」口径下出现）

    // 横轴 = 资产类别（现金/货币基金/定期存款/股票基金）+ 负债 + 收益 + 净入金 + 小计对账
    // 竖轴 = 账户管理里的每一个账户，一个账户一行，**不再分资产账户还是负债账户**
    // —— 同一个账户本来就既可能有资产也可能有负债（支付宝里有余额也有花呗欠款），
    // 所以「负债」只是横轴上的一列，不是账户的属性。
    // v1.39.94：只列这个成员名下的账户（每个家庭成员的账户可以不一样），
    // 收起来的账户也不列。
    const rowsOf = state.accounts.filter(a => accountVisibleFor(a, member, month)).slice().sort((a, b) =>
        accountOrderIn(a, member) - accountOrderIn(b, member) || String(a.name).localeCompare(String(b.name)));
    // 取数按「账户 × 币种」：格子里显示的是原币真实数额，换算不在这里做
    const cellsByCur = balanceCellsByCurAtMonth(month, member);
    const retByCur = returnsByCurAtMonth(month, member);
    // 列由 state.sheetCols 驱动：资产列 + 负债列 + (收益列) + 净入金；「其他」这一类没数据就隐藏
    // v1.39.95：列的可见性按「当前成员 + 当前月份」算 —— 各人各月各收各的
    const assetCats = sheetVisibleAssetCats(member, month);
    const liabCats = sheetVisibleLiabCats(member, month);
    const retCol = sheetVisibleRetCol(member, month);
    const cats = assetCats.map(c => c.key);
    const cols = assetCats.length + liabCats.length + (retCol ? 1 : 0) + 1; // 资产+负债+(收益)+净入金；小计是固定末列
    const val = (key, id, saved) => {
        const typed = monthlyInput[key][id];
        if (typed === undefined) return saved === undefined || saved === null ? '' : saved;
        return String(typed).trim() === '' ? '' : typed;
    };
    const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };
    // 一格 = 账户 × 币种 × 类别（草稿 key 也带币种：两种币的同一格不会互相覆盖）
    const cellVal = (a, cur, cat) => val('bal', cellKey(a.id, cur, cat), ((cellsByCur[a.id] || {})[cur] || {})[cat]);
    const retCell = (a, cur) => {
        const c = (retByCur[a.id] || {})[cur];
        return val('ret', cellKey(a.id, cur, 'ret'), c ? c.foreign : undefined);
    };
    const flowCell = (a, cur) => {
        const c = (retByCur[a.id] || {})[cur];
        return val('flow', cellKey(a.id, cur, 'flow'), c ? c.flowForeign : undefined);
    };

    // 单格 = 账户 × 渠道。开了（默认有历史数据的组合已开）是普通输入框；
    // 锁了 = 输入框禁用 + 灰显 + 斜纹，右上角小锁按钮点一下就能打开。所有渠道都保留，不删。
    const balInput = (a, cur, cat, cls) => {
        const open = isChannelOpen(member, a.id, cat, month, cur);
        const lockBtn = `<button class="mw-lockbtn" type="button" data-lock-acct="${a.id}" data-lock-cat="${cat}" data-lock-cur="${cur}"
            title="${open ? '点一下锁定这一格（不再填写）' : '点开才能填写这一格'}" aria-label="${open ? '锁定' : '点开'}">${open ? '<i class="fa-solid fa-lock-open"></i>' : '<i class="fa-solid fa-lock"></i>'}</button>`;
        const inp = `<input type="text" inputmode="decimal" class="text-input be-field${cls || ''}${open ? '' : ' mw-locked'}"
             data-bal="${a.id}" data-cat="${cat}" data-cur="${cur}" data-cell="${cellKey(a.id, cur, cat)}"
             value="${_esc(cellVal(a, cur, cat))}" placeholder="—"
             title="${_esc(a.name)} · ${balanceCatName(cat)} · ${_esc(currencyLabel(cur))}"${open ? '' : ' disabled'}>`;
        // ⚠️ v1.39.89：格子只记原币真实数额，人民币换算不在格子里做（换算统一在右侧合计）。
        //    以前那个「汇率」按钮（v1.39.87：点开填外币数额+汇率 → 把人民币写进格子）已移除 ——
        //    它会把真实原币数盖成人民币，正好和用户要的「记真实数据、合计才换算」相反。
        return `<div class="mw-c${open ? '' : ' mw-cell-locked'}">${lockBtn}${inp}</div>`;
    };
    // 收益 / 净入金（v1.39.40）：和余额格一样，每个账户独立的小锁；默认只有历史上记过数的账户才开。
    // 锁 = 只读防误改，框里有数照样存照样算（语义同 v1.39.37）；空框按 0。收益、净入金分开锁。
    const retInput = (a, cur) => {
        const open = isChannelOpen(member, a.id, '__ret__', month, cur);
        const lockBtn = `<button class="mw-lockbtn" type="button" data-lock-acct="${a.id}" data-lock-cat="__ret__" data-lock-cur="${cur}"
            title="${open ? '点一下锁定收益这一格（不再填写）' : '点开才能填写收益'}" aria-label="${open ? '锁定' : '点开'}">${open ? '<i class="fa-solid fa-lock-open"></i>' : '<i class="fa-solid fa-lock"></i>'}</button>`;
        const inp = `<input type="text" inputmode="decimal" class="text-input be-field${open ? '' : ' mw-locked'}"
             data-ret="${a.id}" data-cur="${cur}" data-cell="${cellKey(a.id, cur, 'ret')}"
             value="${_esc(retCell(a, cur))}" placeholder="—"
             title="${_esc(a.name)} · ${_esc(retCol.label)} · ${_esc(currencyLabel(cur))}"${open ? '' : ' disabled'}>`;
        // 收益率角标：多币种账户不显示 —— 它的「期初本金」是按币种分开的，
        // 混在一起算出来的百分比是错的；宁可不给，也不能给一个看着精确的错数。
        // 只记人民币的普通账户照常显示（它的数全是人民币，算得对）。
        const badge = a.multiCur ? '' : `<span class="be-rate" data-rate-for="${a.id}"></span>`;
        return `<div class="mw-c mw-ret${open ? '' : ' mw-cell-locked'}">${lockBtn}${badge}${inp}</div>`;
    };
    const flowInput = (a, cur) => {
        const open = isChannelOpen(member, a.id, '__flow__', month, cur);
        const lockBtn = `<button class="mw-lockbtn" type="button" data-lock-acct="${a.id}" data-lock-cat="__flow__" data-lock-cur="${cur}"
            title="${open ? '点一下锁定净入金这一格（不再填写）' : '点开才能填写净入金'}" aria-label="${open ? '锁定' : '点开'}">${open ? '<i class="fa-solid fa-lock-open"></i>' : '<i class="fa-solid fa-lock"></i>'}</button>`;
        const inp = `<input type="text" inputmode="decimal" class="text-input be-flow${open ? '' : ' mw-locked'}"
             data-flow-in="${a.id}" data-cur="${cur}" data-cell="${cellKey(a.id, cur, 'flow')}"
             value="${_esc(flowCell(a, cur))}" placeholder="—"
             title="${_esc(a.name)} · 本月净入金（买进的钱）· ${_esc(currencyLabel(cur))}"${open ? '' : ' disabled'}>`;
        return `<div class="mw-c${open ? '' : ' mw-cell-locked'}">${lockBtn}${inp}</div>`;
    };

    // 行 = 账户 × 币种。勾了「多币种账户」的账户展开成几行，每行一个币种
    // （人民币 / 美元 / 港币…），行上标着这行记的是哪种币；
    // 没勾的还是原来的一行（人民币）。
    // v1.39.98：多资产账户里被收起的某一行（某个币种）不显示
    const hiddenRows = hiddenNow('rows', member, month);
    const rows = rowsOf.map(a => curRowsOf(a).filter(cur => hiddenRows.indexOf(acctCurKey(a.id, cur)) < 0).map(cur => {
        const rate = fxRate(month, cur);
        const known = fxRateKnown(month, cur);
        const raw = (cat) => num(cellVal(a, cur, cat));
        const netRaw = assetCats.reduce((t, c) => t + raw(c.key), 0)
            - liabCats.reduce((t, c) => t + raw(c.key), 0);
        const net = known ? fxToCNY(netRaw, rate) : 0;
        // 行上如果挂着「现金 / 货币基金 / 定期存款 / 股票基金」这种名字，跟横轴撞词 ——
        // v1.39.93：以前这里会挂一个「类别名」的小牌子提醒改名。
        // 用户反馈：账户叫「现金」本来就是实体现金的意思，其它账户的钱记在「现金」那一列，
        // 根本不是一回事，没必要再提醒分类 —— 牌子整个去掉，只保留点名字改名。
        // 币种角标保留：每行标出这行记的是哪种币（多币种账户几行一眼能分清）。
        const badge = `<span class="mw-cur-badge" title="这一行记的是${_esc(currencyLabel(cur))}">${_esc(currencySymbol(cur) || currencyLabel(cur))}</span>`;
        return `        <div class="mw-tr" data-mw-account="${a.id}" data-mw-cur="${cur}" style="--rowc:${_esc(a.color)}">
            <div class="mw-rowname" draggable="true" title="按住拖动可调整这一行（账户）的顺序">
                <span class="mw-acct-icon" style="color:${_esc(a.color)}"><i class="fa-solid ${_esc(a.icon || 'fa-wallet')}"></i></span>
                <span class="mw-name" data-rename="${a.id}"
                    title="点一下这里改名">${_esc(a.name)}</span>
                ${badge}
                <button class="mw-more" data-row-more="${a.id}" data-row-cur="${cur}" draggable="false" title="更多操作（修改 / 删除）"><i class="fa-solid fa-ellipsis"></i></button>
            </div>
            ${assetCats.map(c => balInput(a, cur, c.key)).join('')}
            ${liabCats.map(c => balInput(a, cur, c.key, ' mw-liab')).join('')}
            ${retCol ? retInput(a, cur) : ''}
            ${flowInput(a, cur)}
            <div class="mw-c mw-sumcol"><span class="mw-rownet">小计 <b data-wsum>${known ? formatCurrency(Math.round(net * 100) / 100) : '—'}</b></span>
                <input type="text" inputmode="decimal" class="text-input mw-total" placeholder="对账单总额"
                    data-wallet-total="${a.id}" data-cur="${cur}" data-cell="${cellKey(a.id, cur, 'wt')}"
                    value="${_esc(monthlyInput.wt[cellKey(a.id, cur, 'wt')] || '')}">
                <span class="mw-diff" data-wdiff></span></div>
        </div>`;
    }).join('')).join('');

    // 表头正下方的两行汇总：合计（逐列纵向汇总）+ 占比（该列合计 ÷ 净资产合计）。
    // 放在最上面而不是最底下 —— 录账户的时候抬头就能看到总数，不用滚到底。
    // 两行都只有静态骨架，数字由 updateMonthlyDerived() 实时填，
    // 和下面那些输入框共用同一批"还没保存的草稿值"，保证两边永远一致。
    const tcell = (key, extra) => `<div class="mw-c mw-tcell${extra || ''}" data-tcol="${key}"><b data-tval>—</b></div>`;
    const pcell = (key, extra) => `<div class="mw-c mw-tcell${extra || ''}" data-pcol="${key}"><b data-pval>—</b></div>`;
    const catKeys = [...assetCats, ...liabCats].map(c => 'cat:' + c.key);
    const summaryRows = `
        <div class="mw-tr mw-total-row">
            <div class="mw-rowname"><span class="mw-name">合计</span></div>
            ${catKeys.map(k => tcell(k)).join('')}
            ${retCol ? tcell('__ret') : ''}${tcell('__flow')}
            <div class="mw-c mw-tcell mw-sumcol" data-tcol="__net"><span class="mw-rownet">净资产 <b data-tval>—</b></span></div>
        </div>
        <div class="mw-tr mw-pct-row">
            <div class="mw-rowname"><span class="mw-name">占比</span></div>
            ${catKeys.map(k => pcell(k)).join('')}
            ${retCol ? pcell('__ret') : ''}${pcell('__flow')}
            ${pcell('__net', ' mw-sumcol')}
        </div>`;

    // v1.41.17：借出款只读行。数字来自台账在「这个月月末」的未还合计，
    // 不带 data-bal，草稿 / 保存 / 合计都不会把它当成手填的数 → 不会双算。
    const lendingRow = (() => {
        const active = lendingActiveAt(month);
        const v = active.reduce((s, l) => s + (Number(l.amount) || 0), 0);
        const blank = () => '<div class="mw-c"></div>';
        // v1.41.18：行名只留「借出款」三个字，说明挪到悬停提示里，免得窄列挤成一团；
        // 金额留在小计列、始终明文 —— 这个页面就是来看数填数的，不跟着小眼睛打码。
        return `<div class="mw-tr mw-lend-row" onclick="openLendingDetail('${_esc(month)}')"
            title="这个月未还 ${_esc(_fmtY(v))} · ${active.length} 笔；点这里看明细">
            <div class="mw-rowname"><span class="mw-name">借出款</span></div>
            ${assetCats.map(blank).join('')}${liabCats.map(blank).join('')}${retCol ? blank() : ''}${blank()}
            <div class="mw-c mw-sumcol"><span class="mw-rownet"><b>${_fmtY(v)}</b></span></div>
        </div>`;
    })();

    list.innerHTML = `<div class="mw-scroll"><div class="mw-grid" style="--mw-cols:${cols}">
        <div class="mw-h mw-corner">账户 / 类型</div>
        ${assetCats.map(c => colHeadHTML(c, '')).join('')}
        ${liabCats.map(c => colHeadHTML(c, ' mw-col-liab')).join('')}
        ${retCol ? colHeadHTML(retCol, ' mw-col-ret') : ''}
        <div class="mw-h mw-col">净入金</div><div class="mw-h mw-col mw-col-sum">小计 / 对账</div>
        ${summaryRows}
        ${rows}
        ${lendingRow}
    </div></div>`;
    bindMonthlyEntry();
    syncMwSticky(list);
    fitMonthlyColWidths();
    applyMonthlyViewMode(list);   // v1.39.38：查看模式要在重画后套只读 + 隐藏改数据按钮
}

// ============================================================
//  月度账单列宽自适应 —— 平时是固定宽，金额长到装不下才把那一列撑宽一点（v1.39.25）
// ============================================================
// 列宽默认由 CSS 定死（手机窄屏压到 66px、桌面等分），好处是整张表不会乱跳；
// 但录进去的金额一大（比如「1,447,000」）就会被输入框裁掉半截、看不全。
// 这里量一下每一列里最宽的那串字，比列宽大就把它撑开：
//   · 先吃「比下限还宽」的那些列富余出来的像素（桌面端 9 列每列能匀出 8px）；
//   · 还不够就整体等比缩到下限（下限 = CSS 里那一列的最小宽，桌面 72px / 手机 66px）；
//   · 再不够才让表格整体横向变长（手机上本来就要横滑，不拦；桌面几乎碰不到）。
// 每次输入都会跑一次，所以删掉大数之后列宽会自己收回去。
let _mwFitCtx = null;
function fitMonthlyColWidths() {
    const grid = document.querySelector('.mw-grid');
    if (!grid || !grid.children.length) return;
    // 基准列宽（样式表给的、没被撑宽之前那条）要缓存在元素上。
    // ⚠️ 不能每次先清空 inline 再读 getComputedStyle：实测清空后立刻读，
    // 读回来的还是上一次撑宽后的值（Chromium 这里不重新算），
    // 结果基准越来越宽、列宽一路老鼠塔式涨上去 —— 只在表格宽度变了时才重取。
    if (!grid.__mwBaseTracks || grid.__mwBaseW !== grid.clientWidth) {
        grid.style.gridTemplateColumns = '';
        grid.__mwBaseTracks = String(getComputedStyle(grid).gridTemplateColumns);
        grid.__mwBaseW = grid.clientWidth;
        // 手机端表格本来就比屏幕宽（最小宽度 max-content + 横向滚动），
        // 数字变长就该整体变长、允许再长一点；桌面端必须塞进弹窗，不准超出。
        // ⚠️ 用「格子本身比滚动容器宽」来判断，不能拿 grid.scrollWidth 比 grid.clientWidth：
        // 手机端 .mw-grid 是 min-width:max-content，它自己就已经比容器宽了，
        // 这时 scrollWidth === clientWidth，判出来永远是 false（v1.39.25 修）。
        const _sc = grid.parentElement;
        grid.__mwAllowGrow = !!(_sc && _sc !== grid
            && grid.getBoundingClientRect().width > _sc.clientWidth + 2);
    }
    const base = String(grid.__mwBaseTracks).split(' ').map(s => parseFloat(s) || 0);
    const cols = base.length;
    if (!cols) return;
    // ⚠️ 网格项是「表头那些格子 + 每一行里面的格子」，不能直接拿 grid.children：
    // .mw-tr 是 display:contents，它自己不产生盒子、只是路径，真正的格子在它里面。
    // 量出来的顺序是「先行后列」，第 p 个格子属于第 p % cols 列。
    const items = [];
    Array.prototype.forEach.call(grid.querySelectorAll('.mw-h'), x => items.push(x));
    Array.prototype.forEach.call(grid.children, tr => {
        if (tr.classList && tr.classList.contains('mw-tr')) Array.prototype.forEach.call(tr.children, x => items.push(x));
    });
    if (!items.length) return;
    const want = base.slice();
    // 上限只能取「容器能给出的宽度」：桌面端是 clientWidth（弹窗内宽），
    // 手机端是无限（本来就横滑，允许整体变长）。
    // ⚠️ 别用 grid.scrollWidth：表格一旦被撑宽，scrollWidth 会跟着变长，
    // 拿它当上限就成了自己骗自己，列宽会一路涨到出横向滚动条。
    const avail = grid.__mwAllowGrow ? Infinity : (grid.clientWidth || 1);
    if (!_mwFitCtx) _mwFitCtx = document.createElement('canvas').getContext('2d');
    const ctx = _mwFitCtx;
    // 同一列所有格子共用一套字号/内边距，各读一次就够，别每格都 getComputedStyle
    let fontIn = '', fontB = 0, padIn = 0, padB = 0;
    items.forEach((cell, p) => {
        if (!cell.classList || !cell.classList.contains('mw-c')) return;   // 表头不吃这条逻辑
        const i = p % cols;
        let measured = false;
        cell.querySelectorAll('input, b').forEach(el => {
            const isInp = el.tagName === 'INPUT';
            const txt = isInp ? el.value : (el.textContent || '');
            if (!txt) return;
            if (isInp) {
                if (!fontIn) {
                    const cs = getComputedStyle(el);
                    fontIn = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
                    padIn = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)
                          + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + 2;
                }
                ctx.font = fontIn;
                const w = ctx.measureText(String(txt)).width + padIn;
                if (w > want[i]) { want[i] = w; measured = true; }
            } else if (el.hasAttribute('data-tval') || el.hasAttribute('data-pval') || el.hasAttribute('data-wsum')) {
                if (!fontB) {
                    const cs = getComputedStyle(el);
                    fontB = parseFloat(cs.fontSize) || 12;
                    padB = 2;
                }
                // 等宽数字：字宽约等于字号 × 0.58，够准且不用再读一次样式
                const w = String(txt).length * fontB * 0.58 + padB;
                if (w > want[i]) { want[i] = w; measured = true; }
            }
        });
        void measured;
    });
    // 下限：非首尾列（金额列）最多收到 CSS 最小宽，首尾两列（账户名 / 小计）不让收
    const floorOf = i => (i > 0 && i < cols - 1) ? Math.min(72, base[i] || 72) : (base[i] || want[i]);
    const sum = a => a.reduce((x, y) => x + (y || 0), 0);
    const cs = getComputedStyle(grid);
    const gapTotal = (parseFloat(cs.columnGap) || 0) * (cols - 1);
    const total = () => sum(want) + gapTotal;
    let over = total() - avail;
    if (over > 2) {
        // 先让「不需要变宽」的列把富余让出来（收到 CSS 最小宽为止；
        // 已经撑宽的那些列一个像素都不缩，否则刚变宽又会被切掉）。
        for (let pass = 0; pass < 12 && over > 2; pass++) {
            let moved = 0;
            for (let i = 1; i < cols - 1; i++) {
                if (want[i] > base[i]) continue;
                const room = want[i] - floorOf(i);
                if (room <= 0) continue;
                const take = Math.min(room, over - moved);
                if (take <= 0) continue;
                want[i] -= take; moved += take; over -= take;
                if (over <= 2) break;
            }
            if (moved === 0) break;
        }
        // 让不动了就到此为止：宁可表格整体长一点、出个横向滚动条，
        // 也绝不把装着大数那一列压回原宽把数字切掉 —— 用户要的正是「数字要看得全」。
    }
    grid.style.gridTemplateColumns = want.map(w => Math.max(0, Math.ceil(w)) + 'px').join(' ');
}

// ---- 月度账单「列」管理：改名 / 删除 / 新增 / 拖拽排序 ----
function colHeadHTML(c, extraCls) {
    return `<div class="mw-h mw-col mw-manc${extraCls || ''}" data-col-key="${_esc(c.key)}" data-col-kind="${_esc(c.kind)}" draggable="true">
        <span class="mw-col-dot" style="background:${_esc(c.color)}"></span>
        <span class="mw-col-label" data-col-label="${_esc(c.key)}" title="按住拖动可调整列顺序；点 ⋯ 可改名 / 删除">${_esc(c.label)}</span>
        <button class="mw-col-more" data-col-more="${_esc(c.key)}" draggable="false" title="更多操作（改名 / 删除）"><i class="fa-solid fa-ellipsis"></i></button>
    </div>`;
}

// ============================================================
//  触屏长按排序 —— 手机端唯一的排序路子
// ============================================================
// iOS Safari **不支持 HTML5 drag**（桌面那套 draggable 在手机上完全不响应），
// 所以凡是用 HTML5 拖拽做的排序，都必须再补一条触屏路径，否则手机上就没有任何
// 办法调整顺序。这里把这条路径抽成一个通用引擎，各处只传选择器 + 回调。
//
// 行为：按住 0.4 秒（期间位移不超过 8px）即进入拖动 → 手指下的元素实时加
// `.drag-over`（高亮线），被拖元素加 `.dragging`（变淡）→ 松手调 onDrop(from, to)。
// 视觉类名与桌面拖拽完全复用，所以两边观感一致，不需要额外写样式。
//
// ⚠️ 新增任何「可排序列表」时，桌面 drag 和这里都要绑一次，别只绑桌面。
const TOUCH_SORT_PRESS_MS = 400;
const TOUCH_SORT_TOL = 8;
// 交互控件上不应该起拖：默认忽略下拉框 / 输入框 / 按钮（含标了 draggable="false" 的图标）
const TOUCH_SORT_IGNORE = 'select, input, textarea, button, [draggable="false"]';
let touchSortLastEndAt = 0;

function bindTouchSort(container, itemSel, keyOf, onDrop, ignoreSel) {
    if (!container || !itemSel) return;
    container.$touchSortSel = container.$touchSortSel || [];
    if (container.$touchSortSel.indexOf(itemSel) >= 0) return; // 同一容器 + 同一选择器只绑一次
    container.$touchSortSel.push(itemSel);
    const ignore = ignoreSel || TOUCH_SORT_IGNORE;
    let press = null; // { item, x, y, timer }
    let drag = null;  // { item, over }

    const itemOf = (node) => {
        const it = node && node.closest ? node.closest(itemSel) : null;
        return it && container.contains(it) ? it : null;
    };
    const clearOver = () => container.querySelectorAll('.drag-over').forEach(x => x.classList.remove('drag-over'));

    const finish = (doDrop) => {
        if (press) { clearTimeout(press.timer); press = null; }
        if (!drag) return;
        const src = drag.item, tgt = drag.over;
        src.classList.remove('dragging');
        clearOver();
        drag = null;
        touchSortLastEndAt = Date.now(); // 拖完浏览器会补一个 click，得让它别触发「点一下改名」之类
        const from = keyOf(src), to = tgt ? keyOf(tgt) : null;
        if (doDrop && from && to && from !== to) onDrop(from, to);
    };

    container.addEventListener('touchstart', e => {
        if (drag || press) return;
        if (ignore && e.target.closest && e.target.closest(ignore)) return;
        const item = itemOf(e.target);
        if (!item) return;
        const t = e.touches[0];
        press = {
            item, x: t.clientX, y: t.clientY,
            timer: setTimeout(() => {
                if (!press) return;
                const it = press.item; press = null;
                drag = { item: it, over: null };
                it.classList.add('dragging');
                if (navigator.vibrate) { try { navigator.vibrate(12); } catch (_) {} }
            }, TOUCH_SORT_PRESS_MS),
        };
    }, { passive: true });

    container.addEventListener('touchmove', e => {
        const t = e.touches[0];
        if (!drag) {
            // 还没进入拖动：手指挪开超过容差就取消长按（= 用户在滚动页面）
            if (press && (Math.abs(t.clientX - press.x) > TOUCH_SORT_TOL || Math.abs(t.clientY - press.y) > TOUCH_SORT_TOL)) {
                clearTimeout(press.timer); press = null;
            }
            return;
        }
        e.preventDefault(); // 拖动中别让页面跟着滚（监听器是 passive:false 才有用）
        const it = itemOf(document.elementFromPoint(t.clientX, t.clientY));
        if (it === drag.over) return;
        clearOver();
        drag.over = (it && it !== drag.item) ? it : null;
        if (drag.over) drag.over.classList.add('drag-over');
    }, { passive: false });

    container.addEventListener('touchend', () => finish(true));
    container.addEventListener('touchcancel', () => finish(false));

    // 拖完那一下浏览器会补发 click（比如账户名 = 点一下改名），全局吃掉它一次
    if (!window.$touchSortClickGuard) {
        window.$touchSortClickGuard = true;
        document.addEventListener('click', e => {
            if (Date.now() - touchSortLastEndAt < 600) {
                e.stopPropagation(); e.preventDefault(); touchSortLastEndAt = 0;
            }
        }, true);
    }
}

// 计算表头 / 合计两行的真实像素高度，写进 CSS 变量，
// 给「合计」「占比」两行设吸顶偏移 —— 只保留 modal-body 一条滚动条时，
// 占比行以上的内容（表头 + 合计）滚动时始终冻结不动。
function syncMwSticky(list) {
    if (!list) return;
    const head = list.querySelector('.mw-h.mw-corner');
    const total = list.querySelector('.mw-total-row .mw-rowname');
    const hh = head ? head.offsetHeight : 22;
    const th = total ? total.offsetHeight : 21;
    list.style.setProperty('--mw-head-h', hh + 'px');
    list.style.setProperty('--mw-sum-h', th + 'px');
}

// 用被拖元素的克隆做拖拽影像：避免 macOS / WKWebView 在无法为内联的账户名小元素
// 生成影像时，退化为一个带「0」的红色默认圆圈图标（用户看到的"红圈0"）。
// 改成本身整行 / 整列（含账户名 / 列名）作为拖拽影像，清晰跟着光标走，
// 体验接近任务列表那种拖拽。
function mwSetDragImage(e, srcEl, grabEl) {
    try {
        const ghost = srcEl.cloneNode(true);
        ghost.classList.add('mw-drag-ghost');
        ghost.classList.remove('dragging', 'drag-over');
        ghost.style.position = 'fixed';
        ghost.style.top = '-9999px';
        ghost.style.left = '0';
        ghost.style.margin = '0';
        ghost.style.width = srcEl.offsetWidth + 'px';
        document.body.appendChild(ghost);
        const r = (grabEl || srcEl).getBoundingClientRect();
        e.dataTransfer.setDragImage(ghost, e.clientX - r.left, e.clientY - r.top);
        setTimeout(() => ghost.remove(), 0);
    } catch (_) {}
}

// 月度账单的行是 .mw-tr{display:contents}，**没有自己的盒子** —— 直接克隆它得到的是空影像，
// 给它加 .dragging/.drag-over 也画不出来。所以这里把这一行的每个格子克隆进一个「同列宽的 grid」
// 里当拖拽影像，拖动时才看得到整行跟手。
function mwRowDragImage(e, tr, grid, grabEl) {
    try {
        const gridRect = grid.getBoundingClientRect();
        const grabRect = (grabEl || tr).getBoundingClientRect();
        const ghost = document.createElement('div');
        ghost.className = 'mw-drag-ghost mw-drag-ghost-row';
        ghost.style.position = 'fixed';
        ghost.style.top = '-9999px';
        ghost.style.left = '0';
        ghost.style.margin = '0';
        ghost.style.width = gridRect.width + 'px';
        ghost.style.display = 'grid';
        ghost.style.gridTemplateColumns = getComputedStyle(grid).gridTemplateColumns;
        Array.from(tr.children).forEach(c => {
            const clone = c.cloneNode(true);
            clone.classList.remove('dragging', 'drag-over');
            ghost.appendChild(clone);
        });
        document.body.appendChild(ghost);
        e.dataTransfer.setDragImage(ghost, e.clientX - gridRect.left, e.clientY - grabRect.top);
        setTimeout(() => ghost.remove(), 0);
    } catch (_) {}
}

function bindMonthlyColOps(list) {
    list.querySelectorAll('.mw-h.mw-manc').forEach(h => {
        // 桌面：列头默认即可拖（draggable 已在 HTML 里写死），不需要先长按
        h.addEventListener('dragstart', e => { if (list._suppressDrag) { e.preventDefault(); return; } e.dataTransfer.setData('text/plain', h.dataset.colKey); h.classList.add('dragging'); mwSetDragImage(e, h, h); });
        h.addEventListener('dragend', () => h.classList.remove('dragging'));
        h.addEventListener('dragover', e => { e.preventDefault(); h.classList.add('drag-over'); });
        h.addEventListener('dragleave', () => h.classList.remove('drag-over'));
        h.addEventListener('drop', e => {
            e.preventDefault(); h.classList.remove('drag-over');
            const from = e.dataTransfer.getData('text/plain');
            const to = h.dataset.colKey;
            if (from && to && from !== to) moveSheetColumn(from, to);
        });
    });
    // 「⋯ 更多」浮层菜单：改名 / 删除（或隐藏收益列）
    list.querySelectorAll('[data-col-more]').forEach(btn => {
        // 在 ⋯ 上按下时不要触发整列拖拽（否则点菜单会变成拖列），稍后自动解除
        btn.addEventListener('mousedown', e => { list._suppressDrag = true; setTimeout(() => { list._suppressDrag = false; }, 400); });
        btn.addEventListener('click', e => {
            e.stopPropagation();
            const key = btn.dataset.colMore;
            const c = sheetColByKey(key);
            if (!c) return;
            const r = btn.getBoundingClientRect();
            const items = [
                { label: '改名', icon: 'fa-pen', onClick: () => renameSheetColumn(key) },
            ];
            if (c.kind === 'ret') {
                items.push({ label: '隐藏此列', icon: 'fa-eye-slash', onClick: () => deleteSheetColumn(key) });
            } else {
                // v1.39.94：先「收起来」（数据不动，随时能再打开）；真要删掉再选删除
                items.push({ label: '隐藏此列', icon: 'fa-eye-slash', onClick: () => hideSheetColumn(key) });
                items.push({ label: '删除此列', icon: 'fa-trash', danger: true, onClick: () => deleteSheetColumn(key) });
            }
            openMwMenu(r.left, r.bottom + 4, items);
        });
    });
    // v1.39.74：「＋ 增加列」挪到顶部后成了静态 DOM（不再随表格重画），必须防重复绑定，
    // 否则每 renderMonthlyEntry 一次就叠一层监听，点一下会连着加出好几列。
    const addBtn = document.getElementById('mwAddColBtn');
    if (addBtn && !addBtn.dataset.bound) {
        addBtn.dataset.bound = '1';
        addBtn.addEventListener('click', addSheetColumn);
    }
    // v1.39.94：「隐藏的」按钮 —— 收起来的列 / 账户从这里再打开
    const hiddenBtn = document.getElementById('mwHiddenBtn');
    if (hiddenBtn) {
        const n = hiddenNow('cols', monthlyMember(), getModalMonth('monthly')).length
            + hiddenNow('accounts', monthlyMember(), getModalMonth('monthly')).length
            + hiddenNow('rows', monthlyMember(), getModalMonth('monthly')).length;
        hiddenBtn.classList.toggle('hidden', n === 0);
        hiddenBtn.textContent = n ? `隐藏的 ${n}` : '隐藏的';
        if (!hiddenBtn.dataset.bound) {
            hiddenBtn.dataset.bound = '1';
            hiddenBtn.addEventListener('click', () => openHiddenItemsMenu(hiddenBtn));
        }
    }
    // 手机端：长按列头也能拖动整列（列头里的 ⋯ 是按钮，会被默认忽略规则挡掉）
    bindTouchSort(list, '.mw-h.mw-manc', el => el.dataset.colKey, moveSheetColumn);
}

function renameSheetColumn(key) {
    const c = sheetColByKey(key);
    if (!c) return;
    const labelEl = document.querySelector(`.mw-col-label[data-col-label="${key}"]`);
    if (!labelEl || labelEl.parentNode.querySelector('input')) return;
    const inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'text-input mw-col-input'; inp.value = c.label; inp.maxLength = 12;
    labelEl.style.display = 'none';
    labelEl.parentNode.insertBefore(inp, labelEl);
    inp.focus(); inp.select();
    let done = false;
    const commit = () => {
        if (done) return; done = true;
        const v = inp.value.trim();
        if (v && v !== c.label) { c.label = v; saveState(); showToast(`已改名为「${v}」`, 'success'); }
        renderMonthlyEntry();
        if (state.currentView === 'balance') renderBalance();
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { done = true; renderMonthlyEntry(); } });
    inp.addEventListener('blur', commit);
}

function deleteSheetColumn(key) {
    const c = sheetColByKey(key);
    if (!c) return;
    const idx = state.sheetCols.findIndex(x => x.key === key);
    if (idx < 0) return;

    // 「收益」列只隐藏、不删数据；同样进撤销栈，8 秒内可恢复
    if (c.kind === 'ret') {
        const removed = state.sheetCols.splice(idx, 1)[0];
        if (state.balClassTags) delete state.balClassTags[key];
        addTombstone('cols', key);
        saveState();
        renderMonthlyEntry();
        const canUndo = pushUndo('列「' + c.label + '」', { sheetCols: [{ col: removed, index: idx }] });
        if (canUndo) showUndoToast(c.label);
        return;
    }

    // 资产 / 负债列：连同全部月份、全部成员的已记账数据一起删，并打墓碑（删完 8 秒内可撤销）
    if (!confirm(`删除「${c.label}」这一列？该列所有已记账的历史数据（全部月份、全部成员）会一起删掉，删掉后 8 秒内可以撤销。确定？`)) return;
    const removed = state.sheetCols.splice(idx, 1)[0];
    const removedBalances = [];
    state.balances = state.balances.filter(b => {
        if (b.cat !== key) return true;
        addTombstone('balances', b.id);
        removedBalances.push(Object.assign({}, b));
        return false;
    });
    if (state.balClassTags) delete state.balClassTags[key];
    addTombstone('cols', key);          // 列本身也打墓碑：删除标记能随同步走，不会被另一台设备带回来
    saveState();
    renderMonthlyEntry();
    if (state.currentView === 'balance') renderBalance();
    const canUndo = pushUndo('列「' + c.label + '」', { sheetCols: [{ col: removed, index: idx }], balances: removedBalances });
    if (canUndo) showUndoToast(c.label);
}

function addSheetColumn() {
    const name = (window.prompt('新列的名字（如「数字货币」「网贷」「公积金」）') || '').trim();
    if (!name) return;
    const t = (window.prompt('这一列是「资产」还是「负债」？（收益列不能新增，只能恢复）', '资产') || '').trim();
    const kind = (t === '负债' || t === 'liab') ? 'liab' : 'asset';
    const key = 'c_' + uid();
    const palette = { asset: '#30b0c7', liab: '#ff3b30' };
    state.sheetCols.push({ key, kind, label: name, icon: kind === 'liab' ? 'fa-credit-card' : 'fa-layer-group', color: palette[kind] });
    saveState();
    renderMonthlyEntry();
    if (state.currentView === 'balance') renderBalance();
    showToast(`已增加列「${name}」`, 'success');
}

function moveSheetColumn(from, to) {
    // v1.39.96：列的顺序按成员各排各的（拖的是这个成员看到的那一串）
    const member = monthlyMember();
    const arr = sheetColsFor(member);
    const fi = arr.findIndex(c => c.key === from);
    if (fi < 0) return;
    const [item] = arr.splice(fi, 1);
    const ti = arr.findIndex(c => c.key === to);
    if (ti < 0) arr.push(item); else arr.splice(ti, 0, item);
    if (!state.sheetColOrder) state.sheetColOrder = {};
    state.sheetColOrder[member] = arr.map(c => c.key);
    saveState();
    renderMonthlyEntry();
}

// 在月度账单里直接加一行（= 加一个账户），加完立刻出现在表格和「账户」页
// v1.39.93：不再弹那个只问名字的简陋输入框 —— 直接打开「编辑账户」那个完整窗口（新建模式），
// 名字、分类、币种、多币种账户都能一次设好，跟资产负债页点账户弹出来的是同一个窗口。
function mwAddAccount(raw) {
    openAccountEdit(null, String(raw || '').trim());
}

// v1.41.39：填月度盘点聚焦某格 → 从「账户名」横亮到该列、从「表头」竖亮到该行，都停在该格
// （不继续往后亮），形成指向输入格的「L」，直观看所在行列。淡黄底。
// 网格用 CSS grid + display:contents 的行；表头 .mw-h 与每行 .mw-c 同序，列用下标对齐。
function highlightMonthlyCell(input) {
    clearMonthlyCell();
    const grid = document.querySelector('.mw-grid');
    if (!grid) return;
    const cell = input.closest('.mw-c') || input.closest('.mw-rowname');
    const row = input.closest('.mw-tr');
    if (!cell || !row) return;
    const rows = Array.from(grid.querySelectorAll('.mw-tr'));
    const ri = rows.indexOf(row);
    const kids = Array.from(row.children);
    const ci = kids.indexOf(cell);
    if (ci < 0) return;
    const heads = Array.from(grid.querySelectorAll('.mw-h'));
    // 横：本行从账户名(下标0) 亮到聚焦列(含)，聚焦格单独标
    kids.forEach((k, kIdx) => {
        if (kIdx <= ci) k.classList.add(kIdx === ci ? 'mw-focus-hl' : 'mw-row-hl');
    });
    // 竖：本列从表头(顶) 亮到聚焦行(不含，聚焦格已由横亮标过)，
    //     经过所有行（含 合计 / 占比 汇总行），停在聚焦行上方。
    //     ⚠️ 不能用 r===0 去映射表头——rows[0] 就是「合计」汇总行，那样会跳过它导致合计格不亮。
    if (heads[ci]) heads[ci].classList.add('mw-col-hl');
    for (let r = 0; r < ri; r++) {
        const t = rows[r] && rows[r].children[ci];
        if (t) t.classList.add('mw-col-hl');
    }
}
function clearMonthlyCell() {
    document.querySelectorAll('.mw-row-hl, .mw-col-hl, .mw-focus-hl').forEach(el => {
        el.classList.remove('mw-row-hl', 'mw-col-hl', 'mw-focus-hl');
    });
}

function bindMonthlyEntry() {
    const list = document.getElementById('monthlyEntryList');
    if (!list) return;
    // v1.41.0：Tab / Shift+Tab 在月度账单里只跳「能填的格子」——
    // 锁住的、只读的全跳过，不然按几十次 Tab 才到下一格能填的。
    if (!list.dataset.tabBound) {
        list.dataset.tabBound = '1';
        // v1.41.39：聚焦格子 → 从账户名横亮到该列、从表头竖亮到该行（都停在该格，不继续往后）；失焦清除。用 focusin/out 冒泡，
        // 监听器只挂一次（list 元素稳定，内部 .mw-grid 每次重画也不影响）。
        if (!list.dataset.crosshairBound) {
            list.dataset.crosshairBound = '1';
            list.addEventListener('focusin', e => {
                if (e.target && e.target.tagName === 'INPUT') highlightMonthlyCell(e.target);
            });
            list.addEventListener('focusout', e => {
                if (e.target && e.target.tagName === 'INPUT') clearMonthlyCell();
            });
        }
        list.addEventListener('keydown', e => {
            if (e.key !== 'Tab') return;
            const cells = Array.prototype.filter.call(
                list.querySelectorAll('input[data-bal],input[data-ret],input[data-flow-in]'),
                i => !i.disabled && !i.readOnly
            );
            if (!cells.length) return;
            const idx = cells.indexOf(document.activeElement);
            if (idx < 0) return;                 // 焦点不在这些格子上 → 走浏览器默认
            e.preventDefault();
            const next = cells[(idx + (e.shiftKey ? -1 : 1) + cells.length) % cells.length];
            next.focus();
            if (typeof next.select === 'function') next.select();
        });
    }
    list.querySelectorAll('[data-bal],[data-ret],[data-flow-in]').forEach(inp => {
        inp.addEventListener('input', () => { monthlyDirty = true; updateMonthlyDerived(); });
        // v1.39.33：勾的来路和去路都挂在这两个事件上 ——
        // 敲完按 Tab / 点下一格（blur）= 这格看过了，勾上；回头点进这一格（focus）= 摘掉勾（表示又动它了），
        // 改完跳走再自动勾回来。核对模式下才生效，没点「沿用上期」时这两个监听什么也不做。
        inp.addEventListener('blur', () => {
            if (monthlyCheckMode) { toggleChk(inp, String(inp.value).trim() !== ''); return; }
            const raw = String(inp.value).trim();
            // 含千分位逗号或加减号时，失焦即规整成纯数字（与记账页一致：看到算好的结果）
            if (raw && /[,\+\-]/.test(raw)) {
                const v = parseMonthlyAmount(raw);
                if (v !== null && isFinite(v)) {
                    inp.value = String(Math.round(v * 100) / 100);
                    updateMonthlyDerived();
                }
            }
        });
    });
    // v1.39.35：「账户 × 渠道」开关：点小锁按钮锁住 / 打开这一格（锁住 = 不能填）
    // v1.39.58：开关按当前正在编辑的成员分别记录，不同成员互不干扰
    list.querySelectorAll('[data-lock-acct]').forEach(btn => {
        btn.addEventListener('click', e => {
            e.preventDefault(); e.stopPropagation();
            const accountId = btn.dataset.lockAcct;
            const cat = btn.dataset.lockCat;
            const cur = btn.dataset.lockCur || 'CNY';
            const member = monthlyMember();
            const month = getModalMonth('monthly');
            const opening = !isChannelOpen(member, accountId, cat, month, cur);
            setChannelOpen(member, accountId, cat, opening, cur);
            saveState();
            renderMonthlyEntry();
            showToast(opening ? '已打开这一格，可以填写了' : '已锁定这一格', 'info');
        });
    });
    // v1.39.89：格子里的「汇率」按钮已移除（原来点开会把人民币写进格子，
    // 和「记真实原币数、合计才换算」相反）。换算改成抬头那条汇率输入条统一管。
    list.querySelectorAll('[data-wallet-total]').forEach(inp =>
        inp.addEventListener('input', () => { monthlyDirty = true; updateMonthlyDerived(); }));
    bindMonthlyRowOps(list);
    bindMonthlyColOps(list);
    updateMonthlyDerived();
}

// 行头的就地改名 / 删除，和表格下方的「加一行」
function bindMonthlyRowOps(list) {
    list.querySelectorAll('[data-rename]').forEach(el => {
        el.addEventListener('click', () => {
            const id = el.dataset.rename;
            const a = accountById(id);
            if (!a) return;
            const nameEl = list.querySelector(`.mw-tr[data-mw-account="${id}"] .mw-name`);
            if (!nameEl || nameEl.parentNode.querySelector('input')) return;
            const inp = document.createElement('input');
            inp.type = 'text';
            inp.className = 'text-input mw-rename-input';
            inp.value = a.name;
            inp.placeholder = '放钱的地方，如 支付宝';
            nameEl.style.display = 'none';
            nameEl.parentNode.insertBefore(inp, nameEl);
            inp.focus(); inp.select();
            let done = false;
            const commit = () => {
                if (done) return;
                done = true;
                const v = inp.value.trim();
                if (v && v !== a.name) {
                    a.name = v;
                    a.updatedAt = Date.now();
                    saveState();
                    showToast(`已改名为「${v}」`, 'success');
                }
                renderMonthlyEntry();
                renderAccountManageList();
                if (state.currentView === 'balance') renderBalance();
            };
            inp.addEventListener('keydown', e => {
                if (e.key === 'Enter') { e.preventDefault(); commit(); }
                else if (e.key === 'Escape') { done = true; renderMonthlyEntry(); }
            });
            inp.addEventListener('blur', commit);
        });
    });

    list.querySelectorAll('[data-del-account]').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            deleteAccountFromList(btn.dataset.delAccount);
        });
    });

    // 整行拖拽重排：整条「账户」单元格都是拖动手柄（draggable 写在 .mw-rowname 上），
    // 不用去够那行小字，抓哪儿都能拖。真正的行只在 .mw-tr[data-mw-account] 上，跳过合计/占比行。
    list.querySelectorAll('.mw-tr[data-mw-account] .mw-rowname').forEach(n => {
        n.addEventListener('dragstart', e => {
            if (list._suppressDrag) { e.preventDefault(); return; }
            const tr = n.closest('.mw-tr');
            if (tr) tr.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
            try { e.dataTransfer.setData('text/plain', (tr && tr.dataset.mwAccount) || ''); } catch (_) {}
            const grid = list.querySelector('.mw-grid');
            if (tr && grid) mwRowDragImage(e, tr, grid, n);
        });
        n.addEventListener('dragend', () => {
            const tr = n.closest('.mw-tr');
            if (tr) tr.classList.remove('dragging');
            list.querySelectorAll('.mw-tr.drag-over').forEach(x => x.classList.remove('drag-over'));
        });
    });
    list.querySelectorAll('.mw-tr').forEach(tr => {
        tr.addEventListener('dragover', e => { e.preventDefault(); tr.classList.add('drag-over'); });
        tr.addEventListener('dragleave', e => { if (e.target === tr) tr.classList.remove('drag-over'); });
        tr.addEventListener('drop', e => {
            e.preventDefault(); tr.classList.remove('drag-over');
            const from = e.dataTransfer.getData('text/plain');
            const toId = tr.dataset.mwAccount;
            if (from && toId && from !== toId) reorderMonthlyAccount(from, toId);
        });
    });
    // 手机端：拖拽键只有「账户名」那一格（其余格子是输入框，长按应该聚焦而不是拖动）
    bindTouchSort(list, '.mw-tr[data-mw-account]', el => el.dataset.mwAccount, reorderMonthlyAccount);

    // 「⋯ 更多」浮层菜单：修改 / 删除（上移 / 下移已移到「拖动行名」完成，避免菜单太深；
    // 手机端那条路是长按账户名，见下面的 bindTouchSort）
    list.querySelectorAll('[data-row-more]').forEach(btn => {
        btn.addEventListener('mousedown', e => { list._suppressDrag = true; setTimeout(() => { list._suppressDrag = false; }, 400); });
        btn.addEventListener('click', e => {
            e.stopPropagation();
            const id = btn.dataset.rowMore;
            const a = accountById(id);
            if (!a) return;
            const r = btn.getBoundingClientRect();
            // v1.39.92：多币种账户的每一行都是「这个账户的这个币种」，
            // 菜单里要能只删掉这一行 —— 以前只有一个「删除」，点一下把整个账户都删了，
            // 用户想删的其实只是那个空着的「人民币」行。
            const cur = btn.dataset.rowCur || 'CNY';
            const items = [
                { label: (a.multiCur ? '✓ ' : '') + '多币种账户', icon: 'fa-layer-group', onClick: () => toggleAccountMultiCur(id) },
                { label: '修改', icon: 'fa-pen', onClick: () => openAccountEdit(id) },
            ];
            // v1.39.94：先把这一行收起来（数据不动，随时能再打开）
            items.push({ label: '隐藏这个账户', icon: 'fa-eye-slash', onClick: () => hideMonthlyAccount(id) });
            if (a.multiCur) {
                // v1.39.98：改成「隐藏这一行」—— 数据一行都不动，随时能从「隐藏的」里打开
                items.push({ label: '隐藏这一行（' + currencyLabel(cur) + '）', icon: 'fa-eye-slash', onClick: () => hideMonthlyAccountRow(id, cur) });
                items.push({ label: '删除这个账户', icon: 'fa-trash', danger: true, onClick: () => deleteAccountFromList(id) });
            } else {
                items.push({ label: '删除', icon: 'fa-trash', danger: true, onClick: () => deleteAccountFromList(id) });
            }
            openMwMenu(r.left, r.bottom + 4, items);
        });
    });

    // v1.39.74：同样挪到顶部变成静态 DOM，防重复绑定；输入框已删，
    // 不传名字调 mwAddAccount —— 由它自己弹窗问（常用渠道 chip 仍直接传名字）。
    const addBtn = document.getElementById('mwAddAccountBtn');
    if (addBtn && !addBtn.dataset.bound) {
        addBtn.dataset.bound = '1';
        addBtn.addEventListener('click', () => mwAddAccount());
    }
    list.querySelectorAll('[data-quick-add]').forEach(btn => {
        btn.addEventListener('click', () => mwAddAccount(btn.dataset.quickAdd));
    });
}

// 小计、差额、以及每行的实时收益率角标 —— 全部拿"还没保存的输入值"算
function monthlyDraftStats(month, member) {
    const list = document.getElementById('monthlyEntryList');
    const draft = {};
    if (!list) return draft;
    list.querySelectorAll('[data-ret]').forEach(inp => {
        const raw = String(inp.value).trim();
        if (raw === '') return;
        // v1.41.74：跟保存走同一套解析（去千分位、支持 3000+2000 表达式）。
        // 以前这里用裸 parseFloat，"1,200" 会被读成 1，角标当场算错。
        const v = parseMonthlyAmount(raw);
        if (v === null || !isFinite(v)) return;
        const id = inp.dataset.ret;
        draft[id] = draft[id] || {};
        draft[id].profit = v;
    });
    list.querySelectorAll('[data-flow-in]').forEach(inp => {
        const raw = String(inp.value).trim();
        const id = inp.dataset.flowIn;
        draft[id] = draft[id] || {};
        draft[id].flow = raw === '' ? '' : (parseMonthlyAmount(raw) || 0);
    });
    // 一个账户在好几列里都有数，收益率要拿它的净资产（各类资产 − 负债）去算
    list.querySelectorAll('[data-bal]').forEach(inp => {
        const raw = String(inp.value).trim();
        if (raw === '') return;
        const v = parseMonthlyAmount(raw);
        if (v === null || !isFinite(v)) return;
        const id = inp.dataset.bal;
        const isLiab = isLiabCat(inp.dataset.cat);
        draft[id] = draft[id] || {};
        draft[id].balance = (draft[id].balance || 0) + (isLiab ? -Math.abs(v) : Math.abs(v));
    });
    return draft;
}

function updateMonthlyDerived() {
    const month = getModalMonth('monthly');
    if (!month) return;
    const member = monthlyMember();
    const list = document.getElementById('monthlyEntryList');
    const draft = monthlyDraftStats(month, member);
    // 1) 每行的收益率角标（先清空所有角标，再只填「有收益记录」的账户，避免清空收益后旧角标残留）
    list.querySelectorAll('[data-rate-for]').forEach(b => { b.textContent = ''; b.className = 'be-rate'; });
    // 收益率角标只对「算收益率」范围内的账户有意义；
    // 普通账户（没勾会算收益）即使填了余额，也不该冒出"本金未知"这种收益率提示
    const investIds = new Set(investmentAccountIds());
    Object.keys(draft).forEach(id => {
        if (!investIds.has(id)) return;
        const badge = list.querySelector(`[data-rate-for="${id}"]`);
        if (!badge) return;
        const st = portfolioMonthStats(month, [id], draft[id] ? { [id]: draft[id] } : null, member);
        // 算不出率时必须说清原因，不能干脆不显示 —— 那是最容易让人以为没收益的错觉
        const noRate = st.rate === null
            ? (st.reason === 'no-capital' || (st.unknown && st.unknown.length)
                ? '本金未知'
                : st.reason === 'zero-opening' ? '期初0' : '')
            : pctText(st.rate);
        badge.textContent = noRate;
        badge.className = 'be-rate' + (st.rate === null ? ' unknown' : (st.rate > 0 ? ' up' : (st.rate < 0 ? ' down' : '')));
    });
    // 2) 每行的小计与对账差额（一个账户一行：各类资产相加 − 负债那一格）
    //    顺手把纵向合计收下来，给上面「合计」行和「占比」行用
    // v1.39.89：多币种时每一行有自己的币种 —— 原币数先按这行的汇率换算成人民币再进合计；
    //    格子里显示的仍是原币真实数额（换算只体现在小计/合计这些汇总上）。
    const catSum = {};
    let sumAsset = 0, sumLiab = 0, sumRet = 0, sumFlow = 0;
    const numOf = inp => {
        const raw = String(inp.value).trim();
        if (raw === '') return null;
        const v = parseMonthlyAmount(raw);
        return v;
    };
    list.querySelectorAll('.mw-tr[data-mw-account]').forEach(tr => {
        const cur = tr.dataset.mwCur || 'CNY';
        const rate = fxRate(month, cur);
        const known = fxRateKnown(month, cur);
        let net = 0, netRaw = 0, filled = 0;
        tr.querySelectorAll('[data-bal]').forEach(inp => {
            const v = numOf(inp);
            if (v === null) return;
            const cat = inp.dataset.cat || 'other';
            const cny = known ? fxToCNY(v, rate) : 0;
            catSum[cat] = (catSum[cat] || 0) + cny;
            if (isLiabCat(cat)) { sumLiab += cny; net -= cny; netRaw -= v; }
            else { sumAsset += cny; net += cny; netRaw += v; }
            filled++;
        });
        const sumEl = tr.querySelector('[data-wsum]');
        if (sumEl) {
            // 没填汇率就不给数 —— 宁可写着「缺汇率」，也不能给一个按 1:1 算出来的假数字
            sumEl.textContent = (filled && !known) ? '缺汇率' : formatCurrency(Math.round(net * 100) / 100);
        }
        const totalEl = tr.querySelector('[data-wallet-total]');
        const diffEl = tr.querySelector('[data-wdiff]');
        if (!totalEl || !diffEl) return;
        const tRaw = String(totalEl.value).trim();
        if (tRaw === '' || !filled) { diffEl.textContent = ''; diffEl.className = 'mw-diff'; return; }
        // v1.41.74：对账单总额也和保存走同一套解析。以前用裸 parseFloat，
        // 粘进来的 "120,444.00" 会被读成 120，于是报「差 ¥120,324，是不是漏了一项」的假警报。
        const t = parseMonthlyAmount(tRaw);
        if (t === null || !isFinite(t)) { diffEl.textContent = ''; return; }
        // 对账差额按这一行自己的币种比：对账单上写的就是美元/港币，不该拿人民币去比
        const diff = Math.round((netRaw - t) * 100) / 100;
        if (diff === 0) { diffEl.textContent = '对上了'; diffEl.className = 'mw-diff ok'; }
        else {
            diffEl.textContent = `差 ${formatCurrency(diff)}${Math.abs(diff) >= 1 ? '，是不是漏了一项' : ''}`;
            diffEl.className = 'mw-diff warn';
        }
    });
    // 收益 / 净入金的合计同样按各自币种换算成人民币
    const cnyOf = inp => {
        const v = numOf(inp);
        if (v === null) return null;
        const cur = inp.dataset.cur || 'CNY';
        if (!fxRateKnown(month, cur)) return 0;
        return fxToCNY(v, fxRate(month, cur));
    };
    list.querySelectorAll('[data-ret]').forEach(inp => { const v = cnyOf(inp); if (v !== null) sumRet += v; });
    list.querySelectorAll('[data-flow-in]').forEach(inp => { const v = cnyOf(inp); if (v !== null) sumFlow += v; });

    // 3) 「合计」行：逐列纵向汇总（放在表头正下方，抬头就能看到总数）
    const netTotal = sumAsset - sumLiab;
    const trow = list.querySelector('.mw-total-row');
    if (trow) {
        const show = v => v ? formatCurrency(Math.round(v * 100) / 100) : '—';
        trow.querySelectorAll('[data-tcol]').forEach(cell => {
            const b = cell.querySelector('[data-tval]');
            if (!b) return;
            const key = cell.dataset.tcol;
            if (key === '__net') { b.textContent = show(netTotal); return; }
            if (key === '__ret') { b.textContent = show(sumRet); return; }
            if (key === '__flow') { b.textContent = show(sumFlow); return; }
            if (key.indexOf('cat:') === 0) { b.textContent = show(catSum[key.slice(4)] || 0); return; }
            b.textContent = '—';
        });
    }

    // 4) 「占比」行：每一列的合计 ÷ 净资产合计，一眼看出钱压在哪一类资产上。
    //    净资产为 0 时不给百分比（分母为 0 的百分比看着就像错账）；
    //    收益/净入金是流水项、参照系和余额不一样，留「—」，免得被误读成"占净资产的比重"。
    const prow = list.querySelector('.mw-pct-row');
    if (prow) {
        prow.querySelectorAll('[data-pcol]').forEach(cell => {
            const b = cell.querySelector('[data-pval]');
            if (!b) return;
            const key = cell.dataset.pcol;
            if (key === '__net') { b.textContent = netTotal ? '100.0%' : '—'; return; }
            if (key === '__ret' || key === '__flow') { b.textContent = '—'; return; }
            if (!netTotal) { b.textContent = '—'; return; }
            const v = (key.indexOf('cat:') === 0) ? (catSum[key.slice(4)] || 0) : 0;
            b.textContent = v ? (v / netTotal * 100).toFixed(1) + '%' : '—';
        });
    }
    // 5) v1.39.98：填了外币但没填汇率 → 那个币种的汇率框变红（没填外币的不标）
    markMissingFxRates();
    // 6) 列宽自适应：合计/小计一旦算出大数，宽度跟着长一截，别把数字切掉
    fitMonthlyColWidths();
    // v1.39.33：核对模式下实时刷新「已核对 X / Y 格」（勾随敲随变）
    if (typeof syncChkCount === 'function') syncChkCount();
    // 录入自检面板（只读）：总资产/总负债/净资产 + 收益自洽 + 漏填提醒
    renderMonthlySelfCheck();
}

// v1.39.98：哪些币种「填了数但没填汇率」—— 这些币种的汇率框标红。
// 没填外币的不标（不需要汇率嘛，标了反而吓人）。
function markMissingFxRates() {
    const list = document.getElementById('monthlyEntryList');
    const strip = document.getElementById('mwFxStrip');
    if (!list || !strip) return;
    const month = getModalMonth('monthly');
    const used = {};
    list.querySelectorAll('[data-bal],[data-ret],[data-flow-in]').forEach(inp => {
        if (String(inp.value).trim() === '') return;
        const cur = inp.dataset.cur || 'CNY';
        if (cur === 'CNY') return;
        used[cur] = true;
    });
    strip.querySelectorAll('[data-fx-cur]').forEach(inp => {
        const cur = inp.dataset.fxCur;
        inp.classList.toggle('mw-fx-missing', !!used[cur] && !fxRateKnown(month, cur));
    });
}

// 月度账单"录入自检"（只读，绝不写任何数据）：把当前这页草稿实时算成
// 总资产/总负债/净资产，并做两件事——①收益自洽（收益应 = 期末−期初−净入金）；
// ②上月有资产、本月空白的漏填提醒。踩中"只核对不写数"铁律。
function renderMonthlySelfCheck() {
    const el = document.getElementById('monthlySelfCheck');
    if (!el) return;
    const month = getModalMonth('monthly');
    if (!month) { el.innerHTML = ''; el.classList.add('msc-empty'); return; }
    el.classList.remove('msc-empty');
    const member = monthlyMember();
    const list = document.getElementById('monthlyEntryList');
    if (!list) return;
    const numOf = inp => {
        const raw = String(inp.value).trim();
        if (raw === '') return null;
        const v = parseMonthlyAmount(raw);
        return v;
    };
    // 从草稿读：每账户净资产 + 收益 + 净入金
    // v1.39.89：多币种时每格按自己那行的币种换算成人民币再汇总（格子里的原币数不变）
    const curOf = inp => {
        const tr = inp.closest ? inp.closest('.mw-tr') : null;
        return (tr && tr.dataset.mwCur) || inp.dataset.cur || 'CNY';
    };
    const cnyOf = inp => {
        const v = numOf(inp); if (v === null) return null;
        const cur = curOf(inp);
        if (!fxRateKnown(month, cur)) return 0;
        return fxToCNY(v, fxRate(month, cur));
    };
    const acctNet = {}, retMap = {}, flowMap = {};
    list.querySelectorAll('[data-bal]').forEach(inp => {
        const v = cnyOf(inp); if (v === null) return;
        const id = inp.dataset.bal, cat = inp.dataset.cat || 'other';
        acctNet[id] = (acctNet[id] || 0) + (isLiabCat(cat) ? -Math.abs(v) : Math.abs(v));
    });
    list.querySelectorAll('[data-ret]').forEach(inp => { const v = numOf(inp); if (v !== null) retMap[inp.dataset.ret] = v; });
    list.querySelectorAll('[data-flow-in]').forEach(inp => { const v = numOf(inp); if (v !== null) flowMap[inp.dataset.flowIn] = v; });

    let sumAsset = 0, sumLiab = 0;
    list.querySelectorAll('[data-bal]').forEach(inp => {
        const v = cnyOf(inp); if (v === null) return;
        const cat = inp.dataset.cat || 'other';
        if (isLiabCat(cat)) sumLiab += v; else sumAsset += v;
    });
    const net = sumAsset - sumLiab;

    // 收益自洽：用草稿覆盖 portfolioMonthStats 的期末/收益/净入金，与上月已存余额对比
    // v1.39.91：只对「纯人民币」的账户做这个核对 —— 多币种账户的期初本金按币种分开，
    // 混在一起算「期末−期初−净入金」必然对不上，给出假警报比不给更糟。
    const draft = {};
    const plainIds = state.accounts.filter(a => !a.multiCur).map(a => a.id);
    const plainSet = new Set(plainIds);
    Object.keys(acctNet).forEach(id => { if (plainSet.has(id)) draft[id] = { balance: acctNet[id] }; });
    Object.keys(retMap).forEach(id => { if (plainSet.has(id)) draft[id] = Object.assign(draft[id] || {}, { profit: retMap[id] }); });
    Object.keys(flowMap).forEach(id => { if (plainSet.has(id)) draft[id] = Object.assign(draft[id] || {}, { flow: flowMap[id] }); });
    const ids = plainIds;
    const st = plainIds.length ? portfolioMonthStats(month, ids, draft, member) : { check: null, hasProfit: false, profit: 0 };

    // 上月有资产、本月空白的漏填提醒
    const prev = previousMonthOf(month);
    const prevMap = prev ? balancesAtMonth(prev, member) : {};
    const missing = [], maybeTopUp = [];
    Object.keys(prevMap).forEach(id => {
        if (id === LENDING_ACCOUNT_ID) return;   // 台账自动带出的资产，不是漏填
        const p = prevMap[id];
        if (!(p > 0)) return;
        const now = acctNet[id];
        if (now === undefined || now === 0) {
            const a = accountById(id);
            missing.push(a ? a.name : id);
        } else if (now - p > Math.max(1000, p * 0.1)
                   && retMap[id] === undefined && flowMap[id] === undefined) {
            // 只读提醒：余额明显多了、收益和净入金却都空着，多半是这个月往里加过钱
            const a = accountById(id);
            maybeTopUp.push(a ? a.name : id);
        }
    });

    const fmt = v => formatCurrency(Math.round(v * 100) / 100);
    // v1.41.30：桌面（宽屏）默认展开明细，填完一眼能看到核对结果；手机默认收起（省空间）。
    // 一旦用户手动点过收起/展开，记下来，之后重算不再强制改回，尊重他的选择。
    const userSet = el.classList.contains('msc-user-set');
    const open = userSet ? el.classList.contains('msc-open') : (window.innerWidth > 640);
    const hasIssue = !!(st.check || missing.length || maybeTopUp.length);
    // 紧凑一行：净资产 + 总资产/负债 + 状态旗标；点开才展开明细（默认收起，省空间、手机也清爽）
    let html = `<div class="msc-summary" onclick="toggleMonthlySelfCheck()">
        <span class="msc-net">净资产 <b>${fmt(net)}</b></span>
        <span class="msc-info">总资产 ${fmt(sumAsset)} · 负债 ${fmt(sumLiab)}</span>
        <span class="msc-flag ${hasIssue ? 'warn' : 'ok'}">${hasIssue ? '⚠ 需核对' : '✓ 没问题'}</span>
        <i class="fa-solid ${open ? 'fa-chevron-up' : 'fa-chevron-down'} msc-caret"></i>
    </div>`;
    const lines = [];
    if (st.check) {
        lines.push(`<div class="msc-line msc-warn"><i class="fa-solid fa-triangle-exclamation"></i> 收益对不上：应得 ${fmt(st.check.implied)}，填了 ${fmt(st.profit)}（差 ${fmt(st.check.gap)}）</div>`);
    } else if (st.hasProfit) {
        lines.push(`<div class="msc-line msc-ok"><i class="fa-solid fa-circle-check"></i> 收益自洽（收益 ${fmt(st.profit)} 与"期末−期初−净入金"一致）</div>`);
    }
    if (missing.length) {
        const shown = missing.slice(0, 5).join('、') + (missing.length > 5 ? ` 等 ${missing.length} 个` : '');
        lines.push(`<div class="msc-line msc-warn"><i class="fa-solid fa-triangle-exclamation"></i> 上月有数本月空白：${shown}</div>`);
    }
    if (maybeTopUp.length) {
        const shown = maybeTopUp.slice(0, 5).join('、') + (maybeTopUp.length > 5 ? ` 等 ${maybeTopUp.length} 个` : '');
        lines.push(`<div class="msc-line msc-hint"><i class="fa-solid fa-circle-info"></i> 余额多了、收益和净入金空着：${shown} —— 是不是往里加过钱？（只提醒，不改任何数）</div>`);
    }
    if (lines.length) {
        html += `<div class="msc-detail"${open ? '' : ' hidden'}>${lines.join('')}</div>`;
    }
    el.innerHTML = html;
}

// 录入自检明细：收起/展开（点顶部那一行触发）。展开状态存在容器 class 上，
// 每次输入重算时仍然保留，不会一改数就自动合上。
function toggleMonthlySelfCheck() {
    const el = document.getElementById('monthlySelfCheck');
    if (!el) return;
    el.classList.add('msc-user-set');
    el.classList.toggle('msc-open');
    renderMonthlySelfCheck();
}

function clearMonthlyInputs() {
    captureMonthlyInputs();
    resetMonthlyDraft(monthlyDraftMember);
    document.querySelectorAll('#monthlyEntryList input').forEach(i => {
        if (i.dataset.walletTotal !== undefined || i.dataset.bal !== undefined
            || i.dataset.ret !== undefined || i.dataset.flowIn !== undefined) i.value = '';
    });
    // v1.39.33：数都擦了，勾也跟着收 —— 不然「已核对 8 / 0 格」挂在那儿更让人糊涂
    monthlyChecked = {};
    document.querySelectorAll('#monthlyEntryList .mw-chk').forEach(i => i.classList.remove('mw-chk'));
    const k = monthlyMonthKey();
    if (k) { try { const all = mwChkRead(); delete all[k]; localStorage.setItem(MW_CHK_KEY, JSON.stringify(all)); } catch (e) {} }
    updateMonthlyDerived();
}

// ---- v1.39.33：核对模式（勾）的开关 ----
// 勾只在这几步里出现：点「沿用上期」进核对模式 → 敲完跳走自己勾 → 点保存收工。
function enterCheckMode() {
    const list = document.getElementById('monthlyEntryList');
    monthlyCheckMode = true;
    const k = monthlyMonthKey();
    monthlyChecked = k ? (mwChkRead()[k] || {}) : {};
    if (list) list.classList.remove('mw-checking');
    // 挂上 .mw-checking 之后重画一次，勾的样式才跟已有值一起出来
    if (list) list.classList.add('mw-checking');
    if (list) list.querySelectorAll('[data-bal],[data-ret],[data-flow-in]').forEach(inp => {
        if (monthlyChecked[mwCellKeyOf(inp)]) inp.classList.add('mw-chk');
    });
    updateMonthlyDerived();
    syncChkCount();
}
function leaveCheckMode() {
    const list = document.getElementById('monthlyEntryList');
    monthlyCheckMode = false;
    monthlyChecked = {};
    if (list) {
        list.classList.remove('mw-checking');
        list.querySelectorAll('.mw-chk').forEach(i => i.classList.remove('mw-chk'));
    }
    const k = monthlyMonthKey();
    if (k) { try { const all = mwChkRead(); delete all[k]; localStorage.setItem(MW_CHK_KEY, JSON.stringify(all)); } catch (e) {} }
    syncChkCount();
}
// 勾的两种来路：敲完跳走（blur，值非空就勾上）；回头改数（focus，先摘掉勾，改完跳走再回来）
function toggleChk(inp, on) {
    const key = mwCellKeyOf(inp);
    if (!key) return;
    if (on) monthlyChecked[key] = 1; else delete monthlyChecked[key];
    inp.classList.toggle('mw-chk', on);
    mwChkPersist();
    syncChkCount();
}
function syncChkCount() {
    const el = document.getElementById('mwChkCount');
    if (!el) return;
    if (!monthlyCheckMode) { el.hidden = true; return; }
    const list = document.getElementById('monthlyEntryList');
    const all = list ? list.querySelectorAll('[data-bal],[data-ret],[data-flow-in]') : [];
    let filled = 0;
    all.forEach(i => { if (String(i.value).trim() !== '') filled++; });
    let done = 0;
    Object.keys(monthlyChecked).forEach(k => { if (monthlyChecked[k]) done++; });
    el.hidden = false;
    el.textContent = `已核对 ${done} / ${filled}`;
}

// ---- v1.39.33：撤销「月度账单的一次保存」----
// 快照记的是「最近一次会动 state 之前的样子」，在两处拍：
//   ① 打开这页时 —— 撤销「进来了、填了一通、还没点保存就想全丢掉」
//   ② 每次点保存之前 —— 撤销「刚保存的那一次」，这才是防误触的主场（保存完弹窗就关了，
//      撤销入口得在弹窗外面，所以保存后给一条带「撤销」按钮的提示条，见 showMonthlyUndoToast）
// 原来只在打开时拍一张，导致「记了 → 保存 → 再打开 → 撤销」撤了个寂寞：
// 快照拍到的就是刚保存完的样子，撤回到等于没撤。
function snapshotMonthlyForUndo(memberOverride, monthOverride) {
    const month = monthOverride || getModalMonth('monthly');
    if (!month) return;
    const member = memberOverride || monthlyMember();
    const cp = arr => (arr || []).filter(x => x.month === month && x.member === member).map(x => Object.assign({}, x));
    monthlyUndo = { month, member, balances: cp(state.balances), returns: cp(state.returns) };
}
// 快照跟现在一模一样 = 白撤一场，直接明说，别让用户对着没变的数字发懵
function monthlySnapDiffers(snap) {
    if (!snap) return false;
    const { month, member } = snap;
    const curB = state.balances.filter(b => b.month === month && b.member === member);
    const curR = state.returns.filter(r => r.month === month && r.member === member);
    if (snap.balances.length !== curB.length) return true;
    if (snap.returns.length !== curR.length) return true;
    const mapB = new Map(curB.map(b => [b.id, b]));
    for (const a of snap.balances) {
        const c = mapB.get(a.id);
        if (!c || c.amount !== a.amount || c.updatedAt !== a.updatedAt) return true;
    }
    const mapR = new Map(curR.map(r => [r.id, r]));
    for (const a of snap.returns) {
        const c = mapR.get(a.id);
        if (!c || c.amount !== a.amount || c.updatedAt !== a.updatedAt) return true;
    }
    return false;
}
function updateUndoBtn() {
    const b = document.getElementById('mwUndoBtn');
    if (b) b.hidden = !monthlyUndo;
}
// 保存后弹窗会自动关掉，撤销按钮要能在弹窗外面点得到 —— 挂一条带「撤销」的提示条。
// 复用删除操作那套 .toast.undo 样式（它带 pointer-events:auto，不会穿透点到底下的列表）。
function showMonthlyUndoToast(snap) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast undo';
    toast.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> 已保存 ${_esc(snap.month)}｜${_esc(snap.member)} 的月度账单`
        + `<button class="toast-undo-btn" type="button">撤销这次保存</button>`;
    const btn = toast.querySelector('.toast-undo-btn');
    if (btn) btn.addEventListener('click', () => { toast.remove(); undoLastMonthlySave(); });
    container.appendChild(toast);
    setTimeout(() => { toast.classList.add('fade-out'); setTimeout(() => toast.remove(), 300); }, 20000);
}
function undoLastMonthlySave() {
    if (!monthlyUndo) { showToast('没有可以撤销的保存', 'info'); return; }
    const snap = monthlyUndo;
    if (!monthlySnapDiffers(snap)) {
        showToast(`${snap.month}｜${snap.member} 没改过什么，没什么可撤销的`, 'info');
        return;
    }
    if (!confirm(`撤销后，${snap.month}｜${snap.member} 的余额和收益会回到「上次点保存之前」的样子：\n`
        + `这次保存新记的数会退掉、改过的变回去、清空掉的会回来。\n要撤销吗？`)) return;
    const { month, member, balances, returns } = snap;
    const wantBal = new Set(balances.map(b => b.id));
    const wantRet = new Set(returns.map(r => r.id));
    // 快照里没有、现在还躺着的：先打墓碑再删，别的设备同步时才不会又把旧账并回来
    state.balances.forEach(b => { if (b.month === month && b.member === member && !wantBal.has(b.id)) addTombstone('balances', b.id); });
    state.returns.forEach(r => { if (r.month === month && r.member === member && !wantRet.has(r.id)) addTombstone('returns', r.id); });
    state.balances = state.balances.filter(b => !(b.month === month && b.member === member));
    state.returns = state.returns.filter(r => !(r.month === month && r.member === member));
    balances.forEach(b => state.balances.push(Object.assign({}, b)));
    returns.forEach(r => state.returns.push(Object.assign({}, r)));
    saveState();
    leaveCheckMode();
    renderMonthlyEntry();                    // 重画一次：弹窗开着，格子里的数立刻变回撤销后的值
    if (state.currentView === 'balance') renderBalance();     // 关着的话，当前页也得跟着变
    if (state.currentView === 'returns') renderReturns();
    monthlyUndo = null;
    updateUndoBtn();
    showToast(`已撤销：${month}｜${member} 回到上次保存前的样子`, 'success');
}

function copyLastMonthBalances() {
    const month = getModalMonth('monthly');
    if (!month) { showToast('请先选月份', 'error'); return; }
    const prev = previousMonthOf(month);
    if (!prev) { showToast('没有上个月的记录', 'info'); return; }
    const member = monthlyMember();
    // v1.39.89：按「账户 × 币种」取上期的数 —— 多币种时每行沿用自己那个币种的上期数，
    // 不能把美元和港币混在一起搬。
    const prevCells = balanceCellsByCurAtMonth(prev, member);
    // v1.39.33：这月已经有数了就先问一句。沿用上期本来就只填空着的格子（下面那个 if 兜着），
    // 但万一月份没切对、或者手快误触，一键下去会动到不该动的格子 —— 问了再填最稳。
    const exist = [...document.querySelectorAll('#monthlyEntryList [data-bal],[data-ret],[data-flow-in]')]
        .filter(i => String(i.value).trim() !== '').length;
    if (exist > 0
        && !confirm(`这个月已经填了 ${exist} 格了。\n继续「沿用上期」只会把空着的格子补上，已经填过的不会被覆盖。\n要继续吗？`)) return;
    let filled = 0;
    document.querySelectorAll('#monthlyEntryList [data-bal]').forEach(inp => {
        if (inp.disabled) return;   // 锁定的格不沿用上期，保持原样
        if (String(inp.value).trim() !== '') return;
        const cur = inp.dataset.cur || 'CNY';
        const v = ((prevCells[inp.dataset.bal] || {})[cur] || {})[inp.dataset.cat];
        if (v === undefined) return;
        inp.value = v; filled++;
    });
    if (!filled) { showToast('上个月也没有记余额', 'info'); return; }
    monthlyDirty = true;
    updateMonthlyDerived();
    enterCheckMode();   // v1.39.33：填完就进核对模式，格子开始长勾
    showToast(`已带入上期 ${filled} 格的数，改成这个月的数就行`, 'success');
}

function saveMonthly() {
    return saveMonthlyFor(monthlyMember(), { close: true });
}

// v1.39.94：保存【指定成员】这一份。
//   opts.close = 存完关掉弹窗（点「保存」时）
//   opts.quiet = 不弹提示、不动核对模式（切换家庭成员时自动存那一份时用）
function saveMonthlyFor(member, opts) {
    opts = opts || {};
    // v1.41.13：切月份时下拉已经是新月份了，表格却还是上个月的。
    // 这时自动存「上一份」必须显式传旧月份，否则会把 3 月的数写进 4 月。
    const month = opts.month || getModalMonth('monthly');
    if (!month) { if (!opts.quiet) showToast('请选择月份', 'error'); return false; }
    const list = document.getElementById('monthlyEntryList');
    if (!list) return false;
    let savedBal = 0, savedRet = 0, removed = 0;
    // v1.39.33 修掉的坑：撤销快照只在打开弹窗时拍，于是「记了 → 保存 → 再打开 → 撤销」撤了个寂寞
    // ——快照里装的就是刚保存完的样子。快照必须在动 state 之前拍，才撤得掉这次保存。
    // v1.41.74：移到校验之后（见下面的 v1.41.74 注释）——保存被拦下时不该把上一次的撤销机会顶掉。
    // 先把这个成员这个月、这些「账户 × 币种」的旧余额整批清掉，再按格子写回去。
    // 不清的话同一笔数会同时留着「老的一条（没有类别）」和「新的一条（有类别）」，
    // 下一次读出来直接翻倍 —— 这是改口径时最容易踩的坑。
    // v1.39.89：清的是「账户 × 币种」这一对 —— 切到人民币口径保存，不会把美元那几行一起抹掉。
    const touched = new Set();
    const entries = [];
    let missingRate = 0;
    let badCells = 0;
    list.querySelectorAll('[data-bal]').forEach(inp => {
        const accountId = inp.dataset.bal;
        const cur = inp.dataset.cur || 'CNY';
        const cat = inp.dataset.cat || 'other';
        const raw = String(inp.value).trim();
        // v1.41.74：touched.add 以前在解析之前就执行，于是敲了 abc / - / 全角数字这类解析不出来的
        // 内容时，这一格既进了 touched、又没进 willWrite → 被下面那段清理当成"用户清空了"→
        // 打墓碑删掉，然后弹"已保存"。现在：留空才算清空，解析不出来只报错、一格不动。
        if (raw === '') {
            touched.add(acctCurKey(accountId, cur));   // 留空 = 这格这个月没数（设计如此）
            return;
        }
        const foreign = parseMonthlyAmount(raw);
        if (foreign === null || foreign < 0) { badCells++; return; }
        const known = fxRateKnown(month, cur);
        if (!known) { missingRate++; return; }
        touched.add(acctCurKey(accountId, cur));
        const rate = fxRate(month, cur);
        const amount = Math.round(fxToCNY(foreign, rate) * 100) / 100;
        entries.push({ id: balanceRecordId(member, accountId, cur, cat, month), accountId, cur, cat, amount, foreign, rate });
    });
    // v1.41.74：收益格也在动 state 之前先扫一遍。
    // 以前这个检查写在收益写完之后（第二个 missingRate 判断），那时 state.balances 已经删过写过、
    // state.returns 也改了一半，然后 return —— 内存半改、界面没刷、磁盘没写，下一次任何存盘
    // 都会把这半套写进去。现在所有校验都在改数据之前一次做完。
    let badRet = 0;
    list.querySelectorAll('[data-ret]').forEach(inp => {
        const raw = String(inp.value).trim();
        if (raw === '') return;                     // 留空 = 清掉这条收益（原有设计）
        const foreign = parseMonthlyAmount(raw);
        if (foreign === null) { badRet++; return; }
        if (!fxRateKnown(month, inp.dataset.cur || 'CNY')) missingRate++;
    });
    // 有任何一格不合法就整批不保存：钱不能靠猜，更不能靠"悄悄删掉那格"蒙混过去
    if (badCells || badRet) {
        showToast(`有 ${badCells + badRet} 格填的内容看不懂（字母 / 减号 / 全角数字等）。没有保存，一格都没动 —— 请改成数字，或者清空那一格。`, 'error', 8000);
        return false;
    }
    // 没填汇率的格子不能替用户猜（1:1 换算等于把 1000 美元当成 1000 人民币）。
    // 直接拦下来让人先填汇率 —— 草稿还在弹窗里，填完再保存就行。
    if (missingRate) {
        showToast(`有 ${missingRate} 格里填了外币但没填汇率 —— 上面标红的那个汇率框，填了才能保存`, 'error');
        return false;
    }
    // v1.41.74：校验全过、确定要写了才拍撤销快照。放在校验之前的话，
    // 一次被拦下的保存会把上一次保存的撤销机会顶掉（快照等于当前状态，按钮点了没反应）。
    snapshotMonthlyForUndo(member, opts.month);
    // v1.39.37：锁 = 只读，不影响数据。框里显示什么数就存什么数、算什么数；
    // 锁住的格也照常走上面的写入逻辑（disabled 的 input 仍带着显示值）。只有框里是空的才按 0（这渠道这个月没数）。
    // 绝不因"锁"而把已填的数弄丢 / 漏算 —— 锁只是"防手滑改"，不是"不记"。
    const willWrite = new Set(entries.map(e => e.id));
    state.balances = state.balances.filter(b => {
        if (b.month !== month || b.member !== member) return true;
        if (!touched.has(acctCurKey(b.accountId, b.cur))) return true;
        if (willWrite.has(b.id)) return true;      // 这条马上就被覆盖，先留着
        addTombstone('balances', b.id);            // 留个删除标记，别处同步时这条才不会再被并回来
        removed++;
        return false;
    });
    // 1) 余额：一条一个「成员 + 账户 + 币种 + 类别 + 月份」，重记就是覆盖。
    //    清空一格 = 删掉这条记录，不然把数字擦了它还在，看着像改不动
    //    amount = 人民币口径（其它页面一直读它，不用改）；foreign = 你记的真实原币数
    entries.forEach(e => {
        const existing = state.balances.find(b => b.id === e.id);
        if (existing) {
            if (existing.amount === e.amount && existing.foreign === e.foreign) { savedBal++; return; }
            existing.amount = e.amount;
            existing.foreign = e.foreign;
            existing.rate = e.rate;
            existing.updatedAt = Date.now();
        } else {
            state.balances.push({
                id: e.id, member, accountId: e.accountId, cur: e.cur, cat: e.cat, month,
                amount: e.amount, foreign: e.foreign, rate: e.rate,
                createdAt: Date.now(), updatedAt: Date.now()
            });
        }
        savedBal++;
    });
    // 2) 收益 + 净入金
    // 收益也支持「清空 = 删除」：先把这次所有账户里清空了收益格、但库里还存在的旧记录删掉，
    // 否则把数字擦掉它还在，跟余额一样改不动。
    const retInputs = [...list.querySelectorAll('[data-ret]')];
    const willWriteRet = new Set(retInputs
        .filter(inp => String(inp.value).trim() !== '')
        .map(inp => _rebalanceId(member, inp.dataset.ret, month, null, inp.dataset.cur || 'CNY')));
    let removedRet = 0;
    state.returns = state.returns.filter(r => {
        if (r.month !== month || r.member !== member) return true;
        if (!touched.has(acctCurKey(r.accountId, r.cur))) return true;
        if (willWriteRet.has(r.id)) return true;
        addTombstone('returns', r.id);
        removedRet++;
        return false;
    });
    list.querySelectorAll('[data-ret]').forEach(inp => {
        const raw = String(inp.value).trim();
        if (raw === '') return;
        const foreign = parseMonthlyAmount(raw);
        if (foreign === null) return;
        const accountId = inp.dataset.ret;
        const cur = inp.dataset.cur || 'CNY';
        const rate = fxRate(month, cur);
        const known = fxRateKnown(month, cur);
        if (!known) { missingRate++; return; }
        const amount = Math.round(fxToCNY(foreign, rate) * 100) / 100;
        const id = _rebalanceId(member, accountId, month, null, cur);
        const flowEl = list.querySelector(`[data-flow-in="${accountId}"][data-cur="${cur}"]`);
        const flowRaw = flowEl ? String(flowEl.value).trim() : '';
        const flowForeign = flowRaw === '' ? null : (parseMonthlyAmount(flowRaw) || 0);
        const flow = flowForeign === null ? null : Math.round(fxToCNY(flowForeign, rate) * 100) / 100;
        const existing = state.returns.find(r => r.id === id);
        if (existing) {
            const sameAmount = existing.amount === amount;
            const sameFlow = (existing.flow === null || existing.flow === undefined)
                ? flow === null : Number(existing.flow) === flow;
            if (sameAmount && sameFlow) return;
            existing.amount = amount;
            existing.foreign = foreign;
            existing.rate = rate;
            if (flow !== null) { existing.flow = flow; existing.flowForeign = flowForeign; }
            else { delete existing.flow; delete existing.flowForeign; }
            existing.updatedAt = Date.now();
        } else {
            const rec = { id, member, accountId, cur, month, amount, foreign, rate, createdAt: Date.now(), updatedAt: Date.now() };
            if (flow !== null) { rec.flow = flow; rec.flowForeign = flowForeign; }
            state.returns.push(rec);
        }
        savedRet++;
    });
    if (!savedBal && !savedRet && !removed && !removedRet) { if (!opts.quiet) showToast('没有需要保存的数', 'error'); return true; }
    // 老数据（一个账户一个月只有一个数、没有类别）顺手升级成新口径，老的那条作废
    normalizeBalanceCats();
    saveState();
    if (!opts.quiet) {
        leaveCheckMode();      // v1.39.33：保存 = 这个月的账定稿了，勾收起来（下次重新走一遍）
        closeMonthlyModal();
    }
    const [y, m] = month.split('-').map(Number);
    state.balancePeriod = 'month'; state.balanceYear = y; state.balanceMonth = m;
    state.returnPeriod = 'month'; state.returnYear = y; state.returnMonth = m; state.returnGran = null;
    document.querySelectorAll('[data-bal-period]').forEach(b =>
        b.classList.toggle('active', b.dataset.balPeriod === 'month'));
    document.querySelectorAll('[data-ret-period]').forEach(b =>
        b.classList.toggle('active', b.dataset.retPeriod === 'month'));
    renderBalance();
    renderReturns();
    updateSidebarSummary();
    const parts = [];
    if (savedBal) parts.push(`${savedBal} 个账户的余额`);
    if (savedRet) parts.push(`${savedRet} 笔收益`);
    if (removedRet) parts.push(`删除 ${removedRet} 笔收益`);
    if (!opts.quiet) {
        showToast('已保存' + parts.join('、'), 'success');
        // 保存完弹窗就关了，撤销入口放这儿（弹窗里那个按钮跟着关窗一起没影了）
        if (monthlyUndo && monthlySnapDiffers(monthlyUndo)) showMonthlyUndoToast(monthlyUndo);
    }
    return true;
}

// 老口径的余额（一个账户一个月只有一个数、没有 cat 字段）升级成新口径：
// 补上 cat、id 里带上类别。万一同一个类别已经有规范记录了，老的那条直接作废，
// 免得一个数被算两遍。作废也要留墓碑，别的设备同步时才不会把它又并回来。
function normalizeBalanceCats() {
    if (!state.balances || !state.balances.length) return;
    const seen = {};
    state.balances.forEach(b => { if (b && b.id) seen[b.id] = true; });
    const out = [];
    state.balances.forEach(b => {
        if (!b) return;
        if (b.cat) { out.push(b); return; }
        const cat = balanceCatOf(b);
        const id = balanceRecordId(b.member, b.accountId, b.cur, cat, b.month);
        if (seen[id]) { addTombstone('balances', b.id); return; }
        seen[id] = true;
        b.id = id; b.cat = cat;
        if (b.foreign === undefined || b.foreign === null) b.foreign = b.amount;
        if (!b.rate) b.rate = 1;
        out.push(b);
    });
    state.balances = out;
}

// ---- 老入口全部指向同一个弹窗（结账清单、账户历史里的「修改」都还在调它们）----
function openBalanceModal(month) { return openMonthlyModal(month || balanceViewMonth(), 'bal'); }


function openReturnModal(month) { return openMonthlyModal(month || returnViewMonth(), 'ret'); }


// ---------------- 账户管理弹窗 ----------------
// v1.39.39：账户管理「查看 / 编辑」模式
// 账户和家庭成员都是「建好就不太动」的东西，平时打开账户管理多半只是想看看有哪些账户；
// 但这里的交互全是「一点就改」——点账户名就改名、拖一下就换顺序、成员旁边 ✕ 一点就删人（连带合并数据）。
// 所以默认进查看模式：已有的东西全锁住防误触；只有「新增账户」还留着（新增是主动加东西，不是误改）。
let accountsViewMode = false;
let accountsHasData = false;
let accountsMembersOpen = false;   // v1.41.23：家庭成员折叠状态，重画列表时别把它弹回去

// v1.41.24：「新增账户」改为直接打开 accountEditModal 的新增模式，
// 内嵌简易表单 / toggleAccountAdd / addAccount 一并移除，避免两套新增逻辑打架。

function toggleAccountMembers() {
    accountsMembersOpen = !accountsMembersOpen;
    const body = document.getElementById('acctMemberPanel');
    const head = document.getElementById('acctMemberHead');
    if (body) body.classList.toggle('hidden', !accountsMembersOpen);
    if (head) head.classList.toggle('open', accountsMembersOpen);
}

function refreshAccountsViewMode() {
    accountsHasData = state.accounts.length > 0;
    // v1.41.66：点「账户」进去就是要改，默认直接进编辑模式；想只看再点右上角切到查看。
    accountsViewMode = false;
}
function applyAccountsViewMode() {
    // v1.41.67：删掉了「完成/编辑」切换按钮，弹窗固定编辑态。保留 class toggle 仅为兼容只读 CSS，
    // accountsViewMode 恒为 false，不会再进只读；不再有按钮 DOM 需要同步。
    const modal = document.getElementById('accountsModal');
    if (modal) modal.classList.toggle('acc-viewmode', accountsViewMode);
}

function openAccountsModal() {
    refreshAccountsViewMode();   // v1.41.66 起固定编辑态（只读模式与切换按钮 v1.41.67 已移除）
    renderAccountManageList();
    // v1.41.24：新增按钮常驻可见，空账户也不会把唯一入口藏起来（v1.41.16 借出款踩过这个死锁）。
    document.getElementById('accountsModal').classList.remove('hidden');
    raiseOverlay('accountsModal');
}

function closeAccountsModal() { document.getElementById('accountsModal').classList.add('hidden'); }

function renderAccountManageList() {
    ensureAccountOrder();
    const box = document.getElementById('accountManageList');
    if (!box) return;
    const memberChips = state.balanceMembers.map(m =>
        `<span class="fam-chip">${_esc(m)}<i class="fa-solid fa-pen" data-act="rename" data-member="${_esc(m)}"></i><i class="fa-solid fa-xmark" data-act="del" data-member="${_esc(m)}"></i></span>`).join('');
    // 账户不再按「资产 / 负债」分成两堆 —— 一个账户（中国银行、支付宝）本来就同时装着
    // 活期、定期、货基、股基、黄金和信用卡欠款，负债只是记账时填的「负债」那一列，
    // 不是账户自己的属性。所以这里就是一条扁平的渠道清单。
    const rows = state.accounts.slice().sort((a, b) =>
        (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name)));
    // v1.41.24：家庭成员折叠区排到「新增账户」正下方、账户清单之上。
    // accountsMembersOpen 用变量记住，重画列表时不会把用户刚展开的面板弹回去。
    box.innerHTML = `
        <div class="acct-member-fold">
            <button class="acct-fold-head${accountsMembersOpen ? ' open' : ''}" id="acctMemberHead" onclick="toggleAccountMembers()">
                <span><i class="fa-solid fa-user-group"></i> 家庭成员（${state.balanceMembers.length}）</span>
                <i class="fa-solid fa-chevron-down acct-fold-caret"></i>
            </button>
            <div class="acct-member-panel${accountsMembersOpen ? '' : ' hidden'}" id="acctMemberPanel">
                <div class="fam-chips">${memberChips}<button class="fam-add" data-add="1"><i class="fa-solid fa-plus"></i> 添加</button></div>
            </div>
        </div>
        <div class="account-section-title">账户（${rows.length}）<span class="acct-order-hint hint-pointer">按住名字拖动可调顺序</span><span class="acct-order-hint hint-touch">长按账户名可拖动排序</span></div>
        <div class="acct-rows">${rows.map((a) => { const recN = accountRecordCounts(a.id); const n = recN.bal + recN.ret;
            // v1.39.94：标出这个账户属于哪些家庭成员 / 是否被收起来了
            const memberTag = (Array.isArray(a.members) && a.members.length) ? `<span class="be-kind">${_esc(a.members.join('、'))}</span>` : '';
            const groupTag = a.group ? `<span class="be-kind">${_esc(a.group)}</span>` : '';
            return `
                <div class="account-row" data-account-row="${a.id}">
                    <div class="breakdown-icon" style="background:${a.color}22;color:${a.color}"><i class="fa-solid ${a.icon}"></i></div>
                    <div class="ar-name" draggable="true" onclick="renameAccount('${a.id}')" title="按住拖动可调整账户顺序；点一下改名"><span class="ar-title">${_esc(a.name)}</span>${groupTag}${memberTag}</div>
                    <select class="acct-group-select" data-group-account="${a.id}" title="账户分类">
                        ${groupsForKind(a.kind).map(g => `<option value="${g}" ${a.group === g ? 'selected' : ''}>${g}</option>`).join('')}
                    </select>
                    <button class="bh-edit" onclick="openAccountEdit('${a.id}')" title="编辑账户"><i class="fa-solid fa-pen"></i></button>
                    <button class="bh-delete${n ? ' bh-blocked' : ''}" onclick="deleteAccountFromList('${a.id}')" title="${n ? '还有 ' + n + ' 条记录，得先清掉才能删' : '删除'}"><i class="fa-solid ${n ? 'fa-lock' : 'fa-trash'}"></i></button>
                </div>`; }).join('') || '<div class="breakdown-empty">暂无账户，点上面「＋ 新增账户」添加</div>'}</div>`;

    // 账户行拖拽排序：和「月度盘点」里的行拖拽同一套观感 —— 整行卡片跟手 + 落点高亮线。
    // 用账户名当拖动手柄；拖完调 reorderMonthlyAccount（它会重排 order 并重画两处列表）。
    box.querySelectorAll('.account-row').forEach(row => {
        const handle = row.querySelector('.ar-name');
        if (handle) {
            handle.addEventListener('dragstart', e => {
                row.classList.add('dragging');
                try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', row.dataset.accountRow || ''); } catch (_) {}
                mwSetDragImage(e, row, handle);
            });
            handle.addEventListener('dragend', () => {
                row.classList.remove('dragging');
                box.querySelectorAll('.account-row.drag-over').forEach(x => x.classList.remove('drag-over'));
            });
        }
        row.addEventListener('dragover', e => { e.preventDefault(); row.classList.add('drag-over'); });
        row.addEventListener('dragleave', e => { if (e.target === row) row.classList.remove('drag-over'); });
        row.addEventListener('drop', e => {
            e.preventDefault(); row.classList.remove('drag-over');
            const from = e.dataTransfer.getData('text/plain');
            const to = row.dataset.accountRow;
            if (from && to && from !== to) reorderMonthlyAccount(from, to);
        });
    });
    // 手机端：长按账户行也能拖动（行里的下拉框 / 编辑 / 删除按钮会被忽略规则挡掉）
    bindTouchSort(box, '.account-row', el => el.dataset.accountRow, reorderMonthlyAccount);

    if (!box.$acctWired) {
        box.$acctWired = true;
        box.addEventListener('change', e => {
            const kindSel = e.target.closest ? e.target.closest('[data-kind-account]') : null;
            if (kindSel) { changeAccountType(kindSel.dataset.kindAccount, kindSel.value); return; }
            const grpSel = e.target.closest ? e.target.closest('[data-group-account]') : null;
            if (grpSel) changeAccountGroup(grpSel.dataset.groupAccount, grpSel.value);
        });
        box.addEventListener('click', e => {
            const btn = e.target.closest ? e.target.closest('[data-move-account]') : null;
            if (!btn || btn.disabled) return;
            moveAccount(btn.dataset.moveAccount, Number(btn.dataset.dir));
        });
    }

    if (!box.$memberWired) {
        box.$memberWired = true;
        box.addEventListener('click', e => {
            const el = e.target.closest ? e.target.closest('[data-act],[data-add]') : null;
            if (!el) return;
            if (el.dataset.add) { addBalanceMember(); return; }
            const name = el.dataset.member;
            if (name === undefined) return;
            if (el.dataset.act === 'rename') renameBalanceMember(name);
            else if (el.dataset.act === 'del') deleteBalanceMember(name);
        });
    }

    applyAccountsViewMode();   // v1.39.39：查看模式要在重画后套只读 + 隐藏改数据的入口
}

// v1.41.24：旧的 addAccount()（只读名字 / 分类 / 币种的简易表单）已删除，
// 新增统一走 openAccountEdit(null) 的完整弹窗。
function renameAccount(id) {
    const a = accountById(id);
    if (!a) return;
    const name = prompt('账户名称', a.name);
    if (!name || !name.trim() || name.trim() === a.name) return;
    a.name = name.trim();
    a.updatedAt = Date.now();
    saveState();
    // 改名会牵动所有页面（排行、日历、预算…），统一走"开着的面板全部重画"
    refreshOpenSurfaces();
    showToast('已重命名', 'success');
}

function deleteAccountFromList(id) {
    const a = accountById(id);
    if (!a) return;
    if (guardAccountWithRecords(a)) return;
    if (!confirm(`确定删除「${a.name}」吗？它名下没有余额和收益记录，删掉不影响别的地方。`)) return;
    removeAccount(id);
    refreshAccountLists();
}

function refreshAccountLists() {
    if (state.currentView === 'balance') renderBalance();
    if (state.currentView === 'returns') renderReturns();
    // 记收益弹窗开着时，新增/删除账户要立刻反映到列表里
    const monthly = document.getElementById('monthlyModal');
    if (monthly && !monthly.classList.contains('hidden')) renderMonthlyEntry();
}

function initBalanceListeners() {
    // v1.41.92：家底变动的口径开关（含负债 / 扣负债）
    document.querySelectorAll('#fcCaliber [data-fc-caliber]').forEach(btn => {
        btn.addEventListener('click', () => setFcCaliber(btn.dataset.fcCaliber));
    });
    document.querySelectorAll('[data-bal-period]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.balancePeriod = btn.dataset.balPeriod;
            state.balanceGran = null;
            document.querySelectorAll('[data-bal-period]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderBalance();
        });
    });
    document.querySelectorAll('#view-balance [data-bal-chart]').forEach(btn => {
        btn.addEventListener('click', () => setBalanceChartType(btn.dataset.balChart, btn.dataset.balDim || 'cat'));
    });
    document.querySelectorAll('#view-balance [data-bal-gran]').forEach(btn => {
        btn.addEventListener('click', () => setBalanceGran(btn.dataset.balGran));
    });
    document.querySelectorAll('#view-balance .report-card.clickable').forEach(card => {
        card.addEventListener('click', () => setBalanceMetric(card.dataset.balMetric));
    });
    bindYmAnchorBtn('balanceYmBtn',
        () => ({ y: state.balanceYear || new Date().getFullYear(), m: state.balanceMonth || (new Date().getMonth() + 1) }),
        (y, m) => { state.balanceYear = y; state.balanceMonth = m; renderBalance(); },
        () => ({ withMonth: state.balancePeriod !== 'year' }));
    bindModalMonth('monthly', () => {
        // v1.41.13：月份控件已经指向新月份，表格里却还是上个月的格子，草稿本也还留着
        // 上个月的数。先把上个月收好、存进上个月、草稿清空，再按新月份重画 ——
        // 否则 3 月的数会被 4 月读出来，没法连着一个月一个月记下去。
        const oldMonth = monthlyRenderedMonth;
        const newMonth = getModalMonth('monthly');
        // v1.42.6：沿用编辑态的条件 = 切换前在编辑 且（用户主动点过编辑 或 切换前填了数）。
        // 注意 wasDirty 要在下面 resetMonthlyDraft 清掉之前取。
        const keepEditing = !monthlyViewMode && (monthlyUserEditing || monthlyDirty);
        if (oldMonth && oldMonth !== newMonth && monthlyDirty) {
            captureMonthlyInputs();
            if (!saveMonthlyFor(monthlyMember(), { quiet: true, month: oldMonth })) {
                paintModalMonth('monthly', oldMonth);   // 存失败（比如缺汇率）就别切
                renderMonthlyEntry();
                return;
            }
            resetMonthlyDraft(monthlyMember());
            monthlyDirty = false;
        }
        refreshMonthlyViewMode(keepEditing);
        renderMonthlyEntry();
    });
    const monthlyMemberSel = document.getElementById('monthlyMemberSelect');
    if (monthlyMemberSel) monthlyMemberSel.addEventListener('change', () => {
        // v1.39.94：切家庭成员时，先把上一个成员填的自动存下来 ——
        // 录入时来回切成员不用每换一个就点一次保存（也不会把上一个成员的数弄丢）。
        // v1.41.12：下拉已经指向新成员，但表格里还是旧成员的格子。收完、存完必须把
        // monthlyDirty 清掉，否则下面重画时又会收一次；那时草稿指针已拨到新成员，
        // 旧成员的数就被写进新成员的草稿里，共享账户（支付宝）上直接串成别人的账。
        // v1.41.13：切换属于连着记的动作，切换前在编辑，切换后也要继续能填。
        // v1.42.6：成员切换保持原语义（无条件沿用 wasEditing）——用户报的 bug 是「切月份」
        // 时因空月份自动进编辑态、切回有数据月份没恢复只读，跟成员切换无关。
        const wasEditing = !monthlyViewMode;
        const oldMember = monthlyDraftMember;
        if (oldMember && oldMember !== monthlyMemberSel.value && monthlyDirty) {
            captureMonthlyInputs();
            // 自动存失败（比如有格子没填汇率）就别切 —— 一重画用户刚填的数就没了
            if (!saveMonthlyFor(oldMember, { quiet: true })) {
                monthlyMemberSel.value = oldMember;   // 把下拉拨回去
                renderMonthlyEntry();
                return;
            }
            resetMonthlyDraft(oldMember);
            monthlyDirty = false;                     // 这份已存进库，重画时别再收一遍
        }
        syncMonthlyDraftMember();
        refreshMonthlyViewMode(wasEditing);
        renderMonthlyEntry();
    });
}

// 账户排序：order 决定「账户管理」里的显示顺序（新增的排最后）
function ensureAccountOrder() {
    let max = 0, changed = false;
    state.accounts.forEach(a => { if (typeof a.order === 'number' && a.order > max) max = a.order; });
    state.accounts.forEach(a => {
        if (typeof a.order !== 'number') {
            max += 1; a.order = max;
            // 时间戳必须一起刷：合并按 updatedAt 取新，否则这份 order 会被云端旧副本盖掉
            a.updatedAt = Date.now();
            changed = true;
        }
    });
    // 去重：两台设备各自分配过同号，合并后会出现并列。并列时排序退化到按名字，
    // 交换两个同号也等于没交换 —— 这就是"有时能调、有时调不动"的原因。
    const seen = new Set();
    let dup = false;
    state.accounts.forEach(a => { if (seen.has(a.order)) dup = true; else seen.add(a.order); });
    if (dup) {
        state.accounts.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name)))
            .forEach((a, i) => {
                const v = i + 1;
                if (a.order !== v) { a.order = v; a.updatedAt = Date.now(); changed = true; }
            });
    }
    return changed;
}

// 某类型下可选的分类
function groupsForKind(kind) { return kind === 'liability' ? LIABILITY_GROUPS : ASSET_GROUPS; }

// 修改账户的具体分类（流动资金 / 储蓄存款 / 投资理财 …）
function changeAccountGroup(id, group) {
    const a = accountById(id);
    if (!a || a.group === group) return;
    if (!groupsForKind(a.kind).includes(group)) { showToast('该分类不适用于此账户类型', 'error'); return; }
    a.group = group;
    a.updatedAt = Date.now();
    saveState();
    // 换分类会改变"哪些账户算投资"，收益页必须跟着重算
    refreshOpenSurfaces();
    showToast(`「${a.name}」已归到${group}`, 'success');
}

// 账户管理弹窗开着时，任何改动都要立刻重画列表
// （以前 removeAccount 只刷新了页面主体，弹窗里的行还留在原地）
function refreshAccountsModalIfOpen() {
    const m = document.getElementById('accountsModal');
    if (m && !m.classList.contains('hidden')) renderAccountManageList();
}


// 上移 / 下移：账户管理里所有账户是扁平混排的（不再按资产 / 负债分堆），
// 所以要在「全局顺序」里和相邻的那一行交换，而不是只在同类型里换 —— 否则
// 中间夹着别类型的账户时，一次点击会在视觉上"连跳好几行"。
// 交换后再把 order 重排成连续序号，顺便消除两台设备合并后出现的重复 order
// （并列 order 会让排序退化到按名字，交换两个同号等于没换 → "有时调不动"）。
function moveAccount(id, dir) {
    ensureAccountOrder();
    const ordered = state.accounts.slice().sort((a, b) =>
        (a.order ?? 0) - (b.order ?? 0) || String(a.name).localeCompare(String(b.name)));
    const idx = ordered.findIndex(a => a.id === id);
    const other = ordered[idx + dir];
    if (!other) return;
    const a = ordered[idx], b = other;
    const tmp = a.order; a.order = b.order; b.order = tmp;
    // 重排成连续序号，避免合并后重复 order 导致"调不动"
    const reSorted = state.accounts.slice().sort((x, y) =>
        (x.order ?? 0) - (y.order ?? 0) || String(x.name).localeCompare(String(y.name)));
    reSorted.forEach((ac, i) => { ac.order = i + 1; });
    a.updatedAt = b.updatedAt = Date.now();
    saveState();
    renderAccountManageList();
    refreshAccountsModalIfOpen();
    showToast('已调整顺序', 'success');
}


// 月度账单：拖拽整行（账户）重排——把 from 插到 to 之前（按全局 order）
function reorderMonthlyAccount(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    // v1.39.96：只重排「当前成员看得见的那几个账户」，次序只写进这个成员名下 ——
    // 我把本人的账户拖一下，家人那边不该跟着变。
    const member = monthlyMember();
    const month = getModalMonth('monthly');
    const ordered = state.accounts.filter(a => accountVisibleFor(a, member, month)).sort((a, b) =>
        accountOrderIn(a, member) - accountOrderIn(b, member) || String(a.name).localeCompare(String(b.name)));
    const fi = ordered.findIndex(a => a.id === fromId);
    if (fi < 0) return;
    const [moved] = ordered.splice(fi, 1);
    const ti = ordered.findIndex(a => a.id === toId);
    if (ti < 0) ordered.push(moved); else ordered.splice(ti, 0, moved);
    ordered.forEach((a, i) => {
        if (!a.orders || typeof a.orders !== 'object') a.orders = {};
        a.orders[member] = i + 1;
        a.updatedAt = Date.now();
    });
    saveState();
    renderMonthlyEntry();
    renderAccountManageList();
    if (state.currentView === 'balance') renderBalance();
}

// 月度账单里行/列的「⋯ 更多」浮层菜单
let _mwMenuEl = null;
function openMwMenu(x, y, items) {
    closeMwMenu();
    const el = document.createElement('div');
    el.className = 'mw-ctx-menu';
    items.forEach(it => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mw-ctx-item' + (it.danger ? ' danger' : '');
        b.innerHTML = (it.icon ? `<i class="fa-solid ${it.icon}"></i>` : '') + `<span>${_esc(it.label)}</span>`;
        b.addEventListener('click', () => { closeMwMenu(); if (it.onClick) it.onClick(); });
        el.appendChild(b);
    });
    document.body.appendChild(el);
    _mwMenuEl = el;
    const w = el.offsetWidth, h = el.offsetHeight;
    let px = x, py = y;
    if (px + w > window.innerWidth - 8) px = window.innerWidth - w - 8;
    if (py + h > window.innerHeight - 8) py = window.innerHeight - h - 8;
    if (px < 8) px = 8; if (py < 8) py = 8;
    el.style.left = px + 'px'; el.style.top = py + 'px';
    // 等本次 click 结束后再挂关闭监听，避免立刻把自己关掉
    setTimeout(() => {
        document.addEventListener('mousedown', _mwMenuOutside, true);
        document.addEventListener('keydown', _mwMenuEsc, true);
    }, 0);
}
function _mwMenuOutside(e) { if (_mwMenuEl && !_mwMenuEl.contains(e.target)) closeMwMenu(); }
function _mwMenuEsc(e) { if (e.key === 'Escape') closeMwMenu(); }
function closeMwMenu() {
    if (_mwMenuEl) { _mwMenuEl.remove(); _mwMenuEl = null; }
    document.removeEventListener('mousedown', _mwMenuOutside, true);
    document.removeEventListener('keydown', _mwMenuEsc, true);
}

// 修改账户类型：资产 <-> 负债（余额/收益记录不动，统计口径自动变）
function changeAccountType(id, kind) {
    const a = accountById(id);
    if (!a || a.kind === kind) return;
    a.kind = kind;
    // 原来挂在资产下的分类（如"流动资金"）对负债不成立，落到该类型的第一个分类
    if (!groupsForKind(kind).includes(a.group)) a.group = groupsForKind(kind)[0];
    a.updatedAt = Date.now();
    saveState();
    refreshOpenSurfaces();
    showToast(`「${a.name}」已改为${kind === 'asset' ? '资产' : '负债'}账户`, 'success');
}

// ==================== 四笔钱 ====================
// 三个资产桶（活钱/稳健/长期）按最新一期余额汇总，保险保障是配置清单，不占资产比例。

let fundEditMember = null;   // 保险清单当前编辑的成员

function fundLatestMonth() {
    const m = balanceMonths();
    return m[m.length - 1] || null;
}

function fundActualByBucket() {
    const month = fundLatestMonth();
    // 只累加「资产类」金额（各资产类别之和），不再用账户净值（资产−该账户负债）。
    // 否则支付宝同时有余额和花呗时，负债会被扣两次，和资产负债表总资产对不上。
    const cells = month ? balanceCellsAtMonth(month) : {};
    const out = { cash: 0, steady: 0, growth: 0, unassigned: 0 };
        state.accounts.filter(a => a.kind === 'asset').forEach(a => {
            const per = cells[a.id] || {};
            let v = 0;
            sheetAssetCats().forEach(c => { v += (per[c.key] || 0); });
            if (a.bucket && out[a.bucket] !== undefined) out[a.bucket] += v;
            else out.unassigned += v;
        });
    return out;
}

// 按指定成员口径算三桶实际金额。页面跟随当前筛选，导出固定用家庭口径。
function fundActualByBucketFor(member) {
    const month = fundLatestMonth();
    const cells = month ? balanceCellsAtMonth(month, member) : {};
    const out = { cash: 0, steady: 0, growth: 0, unassigned: 0 };
    state.accounts.filter(a => a.kind === 'asset').forEach(a => {
        const per = cells[a.id] || {};
        let v = 0;
        sheetAssetCats().forEach(c => { v += (per[c.key] || 0); });
        // ⚠️ 没归桶的账户必须归到 unassigned（v1.39.29）。原来是
        // `if (out[a.bucket] === undefined) return;` 整条丢掉：屏幕上的四笔钱走
        // fundActualByBucket()，那边没桶的进 unassigned 并加回总额，唯独这里漏，
        // 于是导出的「四笔钱」工作表会比屏幕上少一截。两个口径必须一致。
        if (a.bucket && out[a.bucket] !== undefined) out[a.bucket] += v;
        else out.unassigned += v;
    });
    return out;
}

function fundTotalAssets() {
    const b = fundActualByBucket();
    return b.cash + b.steady + b.growth + b.unassigned;
}

function fundLiabilities() {
    const month = fundLatestMonth();
    const cat = month ? balancesByCat(month) : {};
    return sheetLiabCats().reduce((s, c) => s + (cat[c.key] || 0), 0);
}

// 某类型（可含成员）是否已配置
function insPolicy(type, member) {
    return state.insurancePolicies.find(p => p.type === type && p.member === member);
}
function insTypeCovered(type) {
    return state.insurancePolicies.some(p => p.type === type && p.covered);
}
function insTypeAmount(type) {
    return state.insurancePolicies.filter(p => p.type === type && p.covered)
        .reduce((s, p) => s + (Number(p.amount) || 0), 0);
}
function insCoveredCount() {
    return state.insuranceTypes.filter(insTypeCovered).length;
}
function insTotalAmount() {
    return state.insuranceTypes.reduce((s, t) => s + insTypeAmount(t), 0);
}
// 某个成员名下的年保费（只算已配置的；没勾上的那份不算钱）
function memberPremium(member) {
    return state.insurancePolicies
        .filter(p => p.member === member && p.covered)
        .reduce((s, p) => s + (Number(p.premium) || 0), 0);
}
function memberPremiumText(member) {
    const n = memberPremium(member);
    return n ? maskMoney(n) : '—';
}

function insTotalPremium() {
    return state.insurancePolicies.filter(p => p.covered).reduce((s, p) => s + (Number(p.premium) || 0), 0);
}

function renderFourFunds() {
    if (!document.getElementById('view-funds')) return;
    moneyVisible = state.moneyVisibleByPage['funds'];  // 每页独立的眼睛：先按本页状态设定遮罩开关
    if (!fundEditMember || !state.insuranceMembers.includes(fundEditMember)) {
        fundEditMember = state.insuranceMembers[0] || '本人';
    }
    renderFundAsOf();
    renderFundQuadrant();
    renderFundDonut();
    renderInsuranceSection();
    renderFundDebt();
    renderFundUnassigned();
}

// ---- 顶部 2×2 象限 ----
function renderFundQuadrant() {
    const box = document.getElementById('fundQuadrant');
    if (!box) return;
    const actual = fundActualByBucket();
    const total = fundTotalAssets();
    const cells = FUND_BUCKETS.map(bk => {
        const act = actual[bk.key] || 0;
        const tgt = state.fundTargets[bk.key] || 0;
        // v1.41.77：没设目标就不画进度条。以前 `act > 0 ? 1 : 0` 会让"活钱 8 万、目标没填"
        // 画成满格，看着像已达成 —— 算不出就别给一个看似合理的数字，和全站口径一致。
        const pct = tgt > 0 ? Math.min(act / tgt, 1) : 0;
        const share = total > 0 ? Math.round(act / total * 100) : 0;
        return `
        <div class="fq-cell" style="--fq-color:${bk.color}">
            <div class="fq-fill" style="width:${(pct * 100).toFixed(0)}%"></div>
            <div class="fq-name"><i class="fa-solid ${bk.icon}"></i> ${bk.name}</div>
            <div class="fq-act">${maskMoney(act)}</div>
            <div class="fq-meta">目标 ${tgt > 0 ? maskMoney(tgt) : '—'} · 占 ${share}%</div>
        </div>`;
    });
    const insDone = insCoveredCount();
    cells.push(`
        <div class="fq-cell fq-ins" style="--fq-color:#af52de">
            <div class="fq-fill" style="width:${(insDone / state.insuranceTypes.length * 100).toFixed(0)}%"></div>
            <div class="fq-name"><i class="fa-solid fa-umbrella"></i> 保险保障</div>
            <div class="fq-act">${insDone}/${state.insuranceTypes.length} 已配</div>
            <div class="fq-meta">总保额 ${maskMoney(insTotalAmount())}</div>
        </div>`);
    box.innerHTML = cells.join('');
}


// 四笔钱「设置目标」：打开弹窗填三个桶的目标金额（保险保障是按"配置了几个"算的，不在这里设金额）
function openFundTargetModal() {
    const m = document.getElementById('fundTargetModal');
    if (!m) return;
    ['cash', 'steady', 'growth'].forEach(k => {
        const inp = document.getElementById('ft_' + k);
        if (inp) inp.value = state.fundTargets[k] || '';
    });
    m.classList.remove('hidden');
    raiseOverlay(m);
}
function closeFundTargetModal() {
    const m = document.getElementById('fundTargetModal');
    if (m) m.classList.add('hidden');
}
function saveFundTargetModal() {
    ['cash', 'steady', 'growth'].forEach(k => {
        const inp = document.getElementById('ft_' + k);
        if (inp) state.fundTargets[k] = Math.max(0, parseFloat(inp.value) || 0);
    });
    saveState();
    closeFundTargetModal();
    renderFourFunds();
}

// ---- 三桶实际配比环形图 ----
let fundChart = null;
function renderFundDonut() {
    const canvas = document.getElementById('fundDonut');
    if (!canvas) return;
    const draw = () => {
        const actual = fundActualByBucket();
        const labels = FUND_BUCKETS.map(b => b.name).concat(actual.unassigned > 0 ? ['未分配'] : []);
        const data = FUND_BUCKETS.map(b => Math.round((actual[b.key] || 0) * 100) / 100)
            .concat(actual.unassigned > 0 ? [Math.round(actual.unassigned * 100) / 100] : []);
        const colors = FUND_BUCKETS.map(b => b.color).concat(actual.unassigned > 0 ? ['#c7c7cc'] : []);
        if (typeof Chart === 'undefined') { loadChartLib().then(draw).catch(() => {}); return; }
        if (fundChart) fundChart.destroy();
        const empty = document.getElementById('fundDonutEmpty');
        const total = data.reduce((s, v) => s + v, 0);
        if (total <= 0) { if (empty) empty.classList.remove('hidden'); if (canvas) canvas.parentElement.classList.add('hidden'); fundChart = null; return; }
        if (empty) empty.classList.add('hidden');
        if (canvas) canvas.parentElement.classList.remove('hidden');
        fundChart = new Chart(canvas, {
            type: 'doughnut',
            data: { labels, datasets: [{ data, backgroundColor: colors, borderWidth: 0, hoverOffset: 8, radius: (canvas.parentElement.clientWidth < 520) ? '72%' : '100%' }] },
            plugins: [pieLabelPlugin, doughnutTotalPlugin],
            options: {
                responsive: true, maintainAspectRatio: false, cutout: '55%',
                layout: { padding: { left: 24, right: 24, top: 8, bottom: 8 } },
                plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.label}: ${maskMoney(c.raw)}` } } },
            },
        });
        fundChart.$centerText = { label: '', value: '' };
    };
    draw();
}

// ---- 负债单独一行 ----
function renderFundDebt() {
    const el = document.getElementById('fundDebtRow');
    if (!el) return;
    const liab = fundLiabilities();
    const assets = fundTotalAssets();
    // B10 修复：资产为 0、负债为正时，分母为零不能算 0%——那样会让人误以为没有负债。
    const ratio = assets > 0 ? (liab / assets * 100).toFixed(1) : (liab > 0 ? '—' : '0.0');
    el.innerHTML = `<span class="fd-label"><i class="fa-solid fa-credit-card"></i> 负债（不计入四笔钱）</span>
        <span class="fd-val">总负债 ${maskMoney(liab)} · 负债率 ${ratio}%</span>`;
}

// ---- 未分配账户提示 ----
function renderFundUnassigned() {
    const el = document.getElementById('fundUnassignedRow');
    if (!el) return;
    const un = state.accounts.filter(a => a.kind === 'asset' && !a.bucket);
    if (!un.length) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    // v1.42.3：账户名可能来自导入 / 同步，必须当文字转义，不能让尖括号变成可执行标签
    el.innerHTML = `<span class="fu-text"><i class="fa-solid fa-circle-exclamation"></i> 有 ${un.length} 个资产账户未归类：${un.map(a => _esc(a.name)).join('、')}</span>
        <button class="secondary-btn" onclick="openFundAccounts()">去归类</button>`;
}

// B09 修复：四笔钱页明确显示「截至月份」和「统计口径（全家/本人/某成员）」，
// 当所选成员在最新月份没有资产快照时，提示"不是真的没钱"，避免把缺记录显示成 0。
function renderFundAsOf() {
    const el = document.getElementById('fundAsOf');
    if (!el) return;
    el.style.cssText = 'font-size:13px;color:#8e8e93;margin:2px 0 12px;line-height:1.5;';
    const month = fundLatestMonth();
    const member = state.balanceOwner;
    const memberLabel = member === 'all' ? '全家' : member;
    let html = `截至 <b style="color:var(--text-primary)">${month || '—'}</b> · 统计口径：<b style="color:var(--text-primary)">${memberLabel}</b>`;
    if (month) {
        const own = balanceCellsAtMonth(month, member);
        const fam = balanceCellsAtMonth(month, 'all');
        const ownHas = Object.keys(own).some(k => own[k] && Object.values(own[k]).some(v => v));
        const famHas = Object.keys(fam).some(k => fam[k] && Object.values(fam[k]).some(v => v));
        if (!ownHas && famHas && member !== 'all') {
            html += ` <span style="color:var(--warning-text)">（「${memberLabel}」在 ${month} 无资产快照，下方 0 不是真的没钱；切到「全家」查看）</span>`;
        } else if (!ownHas && !famHas) {
            html += ` <span style="color:var(--warning-text)">（该月暂无资产记录）</span>`;
        }
    }
    el.innerHTML = html;
}

// 保险成员拖拽排序：把 from 移到 to 的位置（成员名即身份，只改显示次序）
function reorderInsuranceMember(from, to) {
    if (!from || !to || from === to) return;
    const arr = state.insuranceMembers.slice();
    const fi = arr.indexOf(from);
    if (fi < 0) return;
    arr.splice(fi, 1);
    const ti = arr.indexOf(to);
    if (ti < 0) arr.push(from); else arr.splice(ti, 0, from);
    state.insuranceMembers = arr;
    saveState();
    renderInsuranceSection();
}

// ---- 保险保障：成员 + 8 险种清单 ----
// 当前展开「改名 / 删除」图标的保险成员名（v1.39.30）。点成员 chip 才浮出那两个小图标，
// 点别处收起。这里存名字而不是事后补 class：renderInsuranceSection 每次重建 innerHTML，
// 用变量在渲染时带上 editing 才不会被重绘冲掉。
let insActionsFor = null;

function renderInsuranceSection() {
    const membersBox = document.getElementById('insMembers');
    const listBox = document.getElementById('insList');
    if (!membersBox || !listBox) return;
    membersBox.innerHTML = state.insuranceMembers.map(m =>
        `<span class="ins-member-wrap ${insActionsFor === m ? 'editing' : ''}" draggable="true" data-inswrap="${_esc(m)}" title="按住拖动可调整成员顺序"><button class="ins-member ${m === fundEditMember ? 'active' : ''}" data-insmember="${_esc(m)}" title="${_esc(m)} 的年保费">${_esc(m)}<span class="im-prem">${memberPremiumText(m)}</span></button>` +
        `<i class="fa-solid fa-pen" draggable="false" data-insact="rename" data-insmember="${_esc(m)}" title="改名"></i>` +
        `<i class="fa-solid fa-xmark" draggable="false" data-insact="del" data-insmember="${_esc(m)}" title="删除"></i></span>`
    ).join('') + `<button class="ins-member ins-add" data-insadd="1"><i class="fa-solid fa-plus"></i> 成员</button>`
        // 全家一年要交多少保费，以前得自己把每个人头上的数加起来
        + `<span class="ins-prem-total">全部保费 <b>${maskMoney(insTotalPremium())}</b>/年</span>`;

    // 保险成员横向拖拽排序：和账户 / 分类同一套观感（卡片跟手 + 落点高亮线）。
    // 成员名是身份（保单按 险种__成员 存），所以拖的是数组顺序，改的是显示次序。
    membersBox.querySelectorAll('.ins-member-wrap').forEach(wrap => {
        wrap.addEventListener('dragstart', e => {
            if (e.target.closest && e.target.closest('[draggable="false"]')) { e.preventDefault(); return; }
            wrap.classList.add('dragging');
            try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', wrap.dataset.inswrap || ''); } catch (_) {}
            mwSetDragImage(e, wrap, wrap);
        });
        wrap.addEventListener('dragend', () => {
            wrap.classList.remove('dragging');
            membersBox.querySelectorAll('.ins-member-wrap.drag-over').forEach(x => x.classList.remove('drag-over'));
        });
        wrap.addEventListener('dragover', e => { e.preventDefault(); wrap.classList.add('drag-over'); });
        wrap.addEventListener('dragleave', e => { if (e.target === wrap) wrap.classList.remove('drag-over'); });
        wrap.addEventListener('drop', e => {
            e.preventDefault(); wrap.classList.remove('drag-over');
            const from = e.dataTransfer.getData('text/plain');
            const to = wrap.dataset.inswrap;
            if (from && to && from !== to) reorderInsuranceMember(from, to);
        });
    });

    // 手机端：长按成员即可横拖重排。
    // ⚠️ 这里的成员名本身就是 <button>，所以不能套用默认忽略规则（默认会把 button 挡掉），
    //    只忽略改名 / 删除那两个图标。
    bindTouchSort(membersBox, '.ins-member-wrap', el => el.dataset.inswrap, reorderInsuranceMember, '[draggable="false"]');

    if (!membersBox.$wired) {
        membersBox.$wired = true;
        // 点保险区以外的地方就收起浮出来的图标（v1.39.30）。membersBox 自己的点击
        // 下一行还会冒泡上来，但那时 closest('.ins-member-wrap') 命中，会被下面的早退挡掉。
        document.addEventListener('click', e => {
            if (e.target.closest && e.target.closest('.ins-member-wrap')) return;
            if (insActionsFor === null) return;
            insActionsFor = null;
            membersBox.querySelectorAll('.ins-member-wrap.editing').forEach(w => w.classList.remove('editing'));
        });
        membersBox.addEventListener('click', e => {
            const el = e.target.closest ? e.target.closest('[data-insmember],[data-insadd]') : null;
            if (!el) return;
            if (el.dataset.insadd) { addInsMember(); return; }
            const name = el.dataset.insmember;
            if (name === undefined) return;
            if (el.tagName === 'BUTTON') {
                // 再点一下同一个成员就把图标收回去（v1.39.30）
                insActionsFor = (insActionsFor === name) ? null : name;
                setInsMember(name);
                return;
            }
            if (el.dataset.insact === 'rename') renameInsuranceMember(name);
            else if (el.dataset.insact === 'del') deleteInsuranceMember(name);
        });
    }

    listBox.innerHTML = state.insuranceTypes.map(type => {
        const p = insPolicy(type, fundEditMember);
        const covered = !!(p && p.covered);
        return `
        <div class="ins-row ${covered ? 'on' : ''}">
            <label class="ins-check">
                <input type="checkbox" data-type="${type}" ${covered ? 'checked' : ''}>
                <span class="ins-box"><i class="fa-solid fa-check"></i></span>
            </label>
            <span class="ins-name-wrap"><span class="ins-type">${type}</span><button class="ins-type-more" type="button" data-ins-more="${type}" title="更多操作"><i class="fa-solid fa-ellipsis"></i></button></span>
            <span class="ins-field"><em>保额</em><input type="number" class="ins-amt" data-type="${type}" value="${p && p.amount ? p.amount : ''}" placeholder="0" inputmode="decimal"></span>
            <span class="ins-field"><em>年保费</em><input type="number" class="ins-prem" data-type="${type}" value="${p && p.premium ? p.premium : ''}" placeholder="0" inputmode="decimal"></span>
            <span class="ins-field ins-renew"><em>下次缴费/到期</em><button type="button" class="ins-renew-at ${p && p.renewAt ? '' : 'empty'}" data-type="${type}"><i class="fa-regular fa-calendar"></i> ${p && p.renewAt ? p.renewAt : '设置日期'}</button></span>
            <button class="link-btn ins-claim-btn" type="button" data-claim="${type}">${claimSum(p)}${p && p.claims && p.claims.length ? `（${p.claims.length} 次）` : ''}</button>
        </div>`;
    }).join('') + `<button class="ins-type-add" data-ins-type-add="1"><i class="fa-solid fa-plus"></i> 险种</button>`;

    listBox.querySelectorAll('.ins-check input').forEach(cb => cb.addEventListener('change', () => upsertIns(cb.dataset.type, { covered: cb.checked })));
    listBox.querySelectorAll('.ins-amt').forEach(inp => inp.addEventListener('change', () => upsertIns(inp.dataset.type, { amount: parseFloat(inp.value) || 0 })));
    listBox.querySelectorAll('.ins-prem').forEach(inp => inp.addEventListener('change', () => upsertIns(inp.dataset.type, { premium: parseFloat(inp.value) || 0 })));
    // 缴费日期：点一下弹出自家的小日历窗口，日历下面就有「清除缴费日期」。
    // 原来用系统原生 <input type="date">，弹出的日历是 macOS 的窗口，网页没法往里加按钮。
    listBox.querySelectorAll('.ins-renew-at').forEach(btn => btn.addEventListener('click', e => {
        e.stopPropagation();
        if (_insDatePop && _insDateAnchor === btn) { closeInsDatePop(); return; }   // 再点一次收起
        openInsDatePop(btn, btn.dataset.type);
    }));
    listBox.querySelectorAll('[data-claim]').forEach(btn => btn.addEventListener('click', () => openInsClaims(btn.dataset.claim)));
    // 险种「⋯ 更多」浮层菜单：只放 修改名称 / 删除（清除缴费日期已挪到日期窗口里）。
    // 平时 ⋯ 是隐藏的，鼠标移到这一行才淡显，点一下才弹出菜单（和月度账单那一格同款交互）。
    listBox.querySelectorAll('[data-ins-more]').forEach(btn => btn.addEventListener('click', e => {
        e.stopPropagation();
        const type = btn.dataset.insMore;
        const r = btn.getBoundingClientRect();
        openMwMenu(r.left, r.bottom + 4, [
            { label: '修改名称', icon: 'fa-pen', onClick: () => renameInsuranceType(type) },
            { label: '删除', icon: 'fa-trash', danger: true, onClick: () => deleteInsuranceType(type) },
        ]);
    }));
    const addTypeBtn = listBox.querySelector('[data-ins-type-add]');
    if (addTypeBtn) addTypeBtn.addEventListener('click', () => addInsType());
    const banner = document.getElementById('insRenewBanner');
    if (banner) { banner.innerHTML = insRenewSummary(); banner.classList.toggle('hidden', !insUpcomingRenewals(30).length); }
    updateInsBadges();
}

// ---- 缴费日期弹层 ----------------------------------------------------------
// 系统原生 <input type="date"> 弹出的日历是 macOS 的窗口，网页没资格往里塞按钮；
// 所以这里换成软件自己的小日历：点日期框 → 月历网格 → 日历下面一行「清除缴费日期」。
// 一次点击全搞定，手机上也一样能点。
let _insDatePop = null, _insDateAnchor = null, _insDateCtx = null;

function insDateStr(y, m, d) {
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
function closeInsDatePop() {
    if (_insDatePop) { _insDatePop.remove(); _insDatePop = null; }
    _insDateAnchor = null;
    _insDateCtx = null;
    document.removeEventListener('mousedown', _insDatePopOutside, true);
    document.removeEventListener('keydown', _insDatePopEsc, true);
}
function _insDatePopOutside(e) {
    if (!_insDatePop) return;
    // 点自己这个日期框不算「点外面」——由日期框的 click 负责收起，避免开关打架
    if (_insDateAnchor && (e.target === _insDateAnchor || _insDateAnchor.contains(e.target))) return;
    if (!_insDatePop.contains(e.target)) closeInsDatePop();
}
function _insDatePopEsc(e) { if (e.key === 'Escape') closeInsDatePop(); }

function insDatePopRender() {
    if (!_insDatePop || !_insDateCtx) return;
    const { type, year: y, month: m, selected } = _insDateCtx;
    const now = new Date();
    const today = insDateStr(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const first = new Date(y, m - 1, 1).getDay();      // 0 = 周日
    const days = ymDaysInMonth(y, m);
    let cells = '';
    for (let i = 0; i < first; i++) cells += '<span class="idp-blank"></span>';
    for (let d = 1; d <= days; d++) {
        const v = insDateStr(y, m, d);
        const cls = ['idp-day', v === selected ? 'active' : '', v === today ? 'today' : ''].filter(Boolean).join(' ');
        cells += `<button type="button" class="${cls}" data-idp-day="${v}">${d}</button>`;
    }
    _insDatePop.innerHTML = `
        <div class="idp-head">
            <button type="button" class="idp-nav" data-idp-nav="-1" aria-label="上个月"><i class="fa-solid fa-chevron-left"></i></button>
            <span class="idp-title">${y}年${m}月</span>
            <button type="button" class="idp-nav" data-idp-nav="1" aria-label="下个月"><i class="fa-solid fa-chevron-right"></i></button>
        </div>
        <div class="idp-week">${['日', '一', '二', '三', '四', '五', '六'].map(w => `<span>${w}</span>`).join('')}</div>
        <div class="idp-grid">${cells}</div>
        <div class="idp-foot"><button type="button" class="idp-clear" data-idp-clear="1"><i class="fa-solid fa-calendar-xmark"></i> 清除缴费日期</button></div>`;
    _insDatePop.querySelectorAll('[data-idp-nav]').forEach(b => b.addEventListener('click', e => {
        e.stopPropagation();
        let ny = _insDateCtx.year, nm = _insDateCtx.month + Number(b.dataset.idpNav);
        if (nm < 1) { nm = 12; ny--; }
        if (nm > 12) { nm = 1; ny++; }
        _insDateCtx.year = ny; _insDateCtx.month = nm;
        insDatePopRender();
    }));
    _insDatePop.querySelectorAll('[data-idp-day]').forEach(b => b.addEventListener('click', e => {
        e.stopPropagation();
        const v = b.dataset.idpDay;
        closeInsDatePop();
        upsertIns(type, { renewAt: v });
    }));
    const clearBtn = _insDatePop.querySelector('[data-idp-clear]');
    if (clearBtn) clearBtn.addEventListener('click', e => {
        e.stopPropagation();
        closeInsDatePop();
        upsertIns(type, { renewAt: null });
    });
}

function openInsDatePop(anchorEl, type) {
    closeInsDatePop();
    const p = insPolicy(type, fundEditMember);
    const cur = (p && p.renewAt) ? String(p.renewAt) : '';
    const now = new Date();
    _insDateCtx = {
        type, selected: cur,
        year: cur ? Number(cur.slice(0, 4)) : now.getFullYear(),
        month: cur ? Number(cur.slice(5, 7)) : (now.getMonth() + 1),
    };
    const el = document.createElement('div');
    el.className = 'ins-date-pop';
    document.body.appendChild(el);
    _insDatePop = el;
    _insDateAnchor = anchorEl;
    insDatePopRender();
    // 定位：锚点正下方，右边溢出就左移、下面放不下就翻到上方
    const r = anchorEl.getBoundingClientRect();
    const w = el.offsetWidth || 252, h = el.offsetHeight || 268;
    let left = Math.max(8, Math.min(r.left, (window.innerWidth || 1024) - w - 8));
    let top = r.bottom + 6;
    if (top + h > (window.innerHeight || 768) - 8) top = Math.max(8, r.top - h - 6);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    // 等本次 click 结束再挂关闭监听，避免立刻把自己关掉；
    // 期间若窗口已经被关掉（清除 / 选日期），就别再挂了，免得留下空监听。
    setTimeout(() => {
        if (!_insDatePop) return;
        document.addEventListener('mousedown', _insDatePopOutside, true);
        document.addEventListener('keydown', _insDatePopEsc, true);
    }, 0);
}

// 理赔金额小计
function claimSum(p) {
    const sum = ((p && p.claims) || []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
    return sum ? `已赔 ${maskMoney(sum)}` : '理赔记录';
}

// 到期提醒扫全家，不是只扫当前看的那个人 —— 续保错过就白交了
function insUpcomingRenewals(days) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const limit = days === undefined ? 30 : days;
    return state.insurancePolicies.filter(p => p.covered && p.renewAt)
        .map(p => {
            const d = new Date(String(p.renewAt) + 'T00:00:00');
            if (isNaN(d.getTime())) return null;
            const diff = Math.round((d - today) / 86400000);
            return diff <= limit ? { p, diff } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.diff - b.diff);
}

function insRenewSummary() {
    const soon = insUpcomingRenewals(30);
    if (!soon.length) return '';
    const overdue = soon.filter(x => x.diff < 0);
    const txt = soon.slice(0, 4).map(x =>
        `${_esc(x.p.member)} 的 ${_esc(x.p.type)} ${x.diff < 0 ? `已过期 ${-x.diff} 天` : (x.diff === 0 ? '今天到期' : `还有 ${x.diff} 天`)}`
    ).join('；');
    const head = overdue.length === soon.length ? `${soon.length} 张保单都已过期`
        : (overdue.length ? `${soon.length} 张保单要处理（其中 ${overdue.length} 张已过期）`
            : `${soon.length} 张保单临近缴费/到期`);
    return `<i class="fa-solid fa-bell"></i> <b>${head}</b>`
        + `<span class="rb-hint">${txt}${soon.length > 4 ? ' …' : ''}</span>`;
}

function updateInsBadges() {
    const dot = document.getElementById('navDotFunds');
    if (!dot) return;
    const n = insUpcomingRenewals(30).length;
    dot.classList.toggle('hidden', n === 0);
    dot.title = n ? `${n} 张保单临近缴费/到期` : '';
}

// ---- 理赔记录 ----
let claimPolicyType = null;
function insPolicyFor(type) { return insPolicy(type, fundEditMember); }

function openInsClaims(type) {
    const p = insPolicyFor(type);
    if (!p) { showToast('先勾上这份保单再记理赔', 'info'); return; }
    claimPolicyType = type;
    const modal = document.getElementById('insClaimModal');
    document.getElementById('insClaimTitle').textContent = `${p.member} · ${type} 理赔`;
    renderInsClaims();
    modal.classList.remove('hidden');
    raiseOverlay(modal);
}

function closeInsClaims() {
    const modal = document.getElementById('insClaimModal');
    if (modal) modal.classList.add('hidden');
    claimPolicyType = null;
}

function renderInsClaims() {
    const p = insPolicyFor(claimPolicyType);
    if (!p) { closeInsClaims(); return; }
    const list = (p.claims || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    document.getElementById('insClaimSub').textContent =
        `保额 ${maskMoney(Number(p.amount) || 0)} · 已赔 ${maskMoney((p.claims || []).reduce((s, c) => s + (Number(c.amount) || 0), 0))}`;
    document.getElementById('insClaimList').innerHTML = list.length ? list.map(c => `
        <div class="claim-row">
            <span class="cr-date">${_esc(c.date || '')}</span>
            <span class="cr-amt">${maskMoney(Number(c.amount) || 0)}</span>
            <span class="cr-note">${_esc(c.note || '')}</span>
            <button class="bh-delete" type="button" data-claim-del="${_esc(c.id)}" title="删除"><i class="fa-solid fa-xmark"></i></button>
        </div>`).join('') : '<div class="breakdown-empty">还没有理赔记录</div>';
}

function addInsClaim() {
    const p = insPolicyFor(claimPolicyType);
    if (!p) return;
    const date = (document.getElementById('claimDate').value || '').trim();
    const amount = parseFloat(document.getElementById('claimAmount').value);
    if (!date) { showToast('选一下理赔日期', 'error'); return; }
    if (!(amount > 0)) { showToast('理赔金额要大于 0', 'error'); return; }
    const note = (document.getElementById('claimNote').value || '').trim();
    if (!Array.isArray(p.claims)) p.claims = [];
    const row = { id: `cl_${Date.now()}_${Math.floor(Math.random() * 1000)}`, date, amount, note, createdAt: Date.now() };
    p.claims.push(row);
    p.updatedAt = Date.now();
    const label = `${p.type} 理赔 ${maskMoney(amount)}`;
    const canUndo = pushUndo(label, { claimAdd: [{ policyId: p.id, claimId: row.id }] });
    saveState();
    ['claimDate', 'claimAmount', 'claimNote'].forEach(id => { document.getElementById(id).value = ''; });
    renderInsClaims();
    renderInsuranceSection();
    if (canUndo) showUndoToast(label);
}

function removeInsClaim(claimId) {
    const p = insPolicyFor(claimPolicyType);
    if (!p || !Array.isArray(p.claims)) return;
    const at = p.claims.findIndex(c => c.id === claimId);
    if (at < 0) return;
    const row = p.claims[at];
    p.claims.splice(at, 1);
    p.updatedAt = Date.now();
    const canUndo = pushUndo('删除的理赔记录', { claimDel: [{ policyId: p.id, claim: Object.assign({}, row) }] });
    saveState();
    renderInsClaims();
    renderInsuranceSection();
    if (canUndo) showUndoToast('删除的理赔记录');
}

function setInsMember(m) { fundEditMember = m; renderInsuranceSection(); }

// 保险成员改名：名单 + 该成员名下的保单都要跟着改（保单 id 是 险种__成员）
function renameInsuranceMember(old) {
    const name = prompt('修改保险成员姓名', old);
    if (!name || !name.trim() || name.trim() === old) return;
    const n = name.trim();
    if (state.insuranceMembers.includes(n)) { showToast('已有同名成员', 'error'); return; }
    state.insuranceMembers = state.insuranceMembers.map(m => m === old ? n : m);
    state.insurancePolicies.forEach(p => {
        if (p.member !== old) return;
        // v1.41.77：旧保单 id 必须打墓碑。保单 id 是「险种__成员」，改名后新 id 会被
        // 推给别的设备、按 id 并集合并，而旧 id 那份没有墓碑就永远留着 ——
        // 于是同一个人同一份保障变成两条，保费/保额算成两倍，而列表按险种只显示一行。
        addTombstone('insurance', p.id);
        p.member = n;
        p.id = insurancePolicyId(p.type, n);
        p.updatedAt = Date.now();
    });
    if (fundEditMember === old) fundEditMember = n;
    state.insuranceMemberAddedAt[n] = Date.now();
    addTombstone('insuranceMembers', old);   // 不留墓碑的话，并集合并会把旧名留在别的设备
    delete state.insuranceMemberAddedAt[old];
    saveState();
    renderFourFunds();
}

// 保险成员直接删：保单是"这个人的这份保障"，把人并到别人名下等于凭空造出一份不属于他的保障，
// 所以不并入、直接连人带保单一起删，删完给 8 秒撤销。
function deleteInsuranceMember(name) {
    if (state.insuranceMembers.length <= 1) { showToast('至少保留一个成员', 'error'); return; }
    const mine = state.insurancePolicies.filter(p => p.member === name);
    if (!confirm(`删除保险成员「${name}」？${mine.length ? `TA 名下的 ${mine.length} 份保单会一起删掉（8 秒内可撤销）。` : 'TA 名下没有保单。'}`)) return;
    mine.forEach(pc => addTombstone('insurance', pc.id));
    state.insurancePolicies = state.insurancePolicies.filter(pc => pc.member !== name);
    state.insuranceMembers = state.insuranceMembers.filter(m => m !== name);
    addTombstone('insuranceMembers', name);
    delete state.insuranceMemberAddedAt[name];
    const next = state.insuranceMembers[0] || '本人';
    if (fundEditMember === name) fundEditMember = next;
    const canUndo = pushUndo(`保险成员「${name}」`, { insuranceMembers: [name], insurancePolicies: mine });
    saveState();
    refreshOpenSurfaces();
    renderFourFunds();
    if (canUndo) showUndoToast(`保险成员「${name}」`);
    else showToast('成员已删除', 'success');
}

function addInsMember() {
    const name = prompt('成员姓名（如：配偶、父亲、儿子）');
    if (!name || !name.trim()) return;
    const n = name.trim();
    if (state.insuranceMembers.includes(n)) { showToast('已有该成员', 'error'); return; }
    state.insuranceMembers.push(n);
    state.insuranceMemberAddedAt[n] = Date.now();
    const oldMark = state.deleted.insuranceMembers.find(m => m.id === n);
    if (oldMark) oldMark.deletedAt = Math.min(oldMark.deletedAt, state.insuranceMemberAddedAt[n] - 1);
    fundEditMember = n;
    saveState();
    renderFourFunds();
}

// ---- 险种改名 / 删除 / 添加（名字即身份；删除按墓碑裁决，防云端把旧名搬回来）----
function renameInsuranceType(oldType) {
    const name = prompt('修改险种名称', oldType);
    if (!name || !name.trim() || name.trim() === oldType) return;
    const n = name.trim();
    if (state.insuranceTypes.includes(n)) { showToast('已有同名险种', 'error'); return; }
    state.insuranceTypes = state.insuranceTypes.map(t => t === oldType ? n : t);
    // 保单 id 是 险种__成员，改名要连保单一起改，否则旧 id 的保单会悬空。
    state.insurancePolicies.forEach(p => {
        if (p.type !== oldType) return;
        // v1.41.77：同成员改名——旧 id 一定要打墓碑，否则别的设备并集合并后
        // 同一份保障留下两条（旧 id + 新 id），保费算成两倍而列表只显示一行。
        addTombstone('insurance', p.id);
        p.type = n;
        p.id = insurancePolicyId(n, p.member);
        p.updatedAt = Date.now();
    });
    state.insuranceTypeAddedAt[n] = Date.now();
    addTombstone('insuranceTypes', oldType);   // 不留墓碑的话，并集合并会把旧名留在别的设备
    delete state.insuranceTypeAddedAt[oldType];
    saveState();
    renderFourFunds();
}

function deleteInsuranceType(type) {
    if (state.insuranceTypes.length <= 1) { showToast('至少保留一个险种', 'error'); return; }
    const mine = state.insurancePolicies.filter(p => p.type === type);
    if (!confirm(`删除险种「${type}」？${mine.length ? `它名下的 ${mine.length} 份保单会一起删掉（8 秒内可撤销）。` : '它名下没有保单。'}`)) return;
    mine.forEach(pc => addTombstone('insurance', pc.id));
    state.insurancePolicies = state.insurancePolicies.filter(pc => pc.type !== type);
    state.insuranceTypes = state.insuranceTypes.filter(t => t !== type);
    addTombstone('insuranceTypes', type);
    delete state.insuranceTypeAddedAt[type];
    const canUndo = pushUndo(`险种「${type}」`, { insuranceTypes: [type], insurancePolicies: mine });
    saveState();
    refreshOpenSurfaces();
    renderFourFunds();
    if (canUndo) showUndoToast(`险种「${type}」`);
    else showToast('险种已删除', 'success');
}

function addInsType() {
    const name = prompt('险种名称（如：旅行险、防癌险）');
    if (!name || !name.trim()) return;
    const n = name.trim();
    if (state.insuranceTypes.includes(n)) { showToast('已有该险种', 'error'); return; }
    state.insuranceTypes.push(n);
    state.insuranceTypeAddedAt[n] = Date.now();
    const oldMark = state.deleted.insuranceTypes.find(m => m.id === n);
    if (oldMark) oldMark.deletedAt = Math.min(oldMark.deletedAt, state.insuranceTypeAddedAt[n] - 1);
    saveState();
    renderFourFunds();
}

function upsertIns(type, patch) {
    const member = fundEditMember;
    let p = insPolicy(type, member);
    if (!p) {
        p = { id: insurancePolicyId(type, member), type, member, covered: false, amount: 0, premium: 0, createdAt: Date.now(), updatedAt: Date.now() };
        state.insurancePolicies.push(p);
    }
    Object.assign(p, patch, { updatedAt: Date.now() });
    saveState();
    renderFundQuadrant();
    renderInsuranceSection();
}

// ---- 账户归类管理 ----
function openFundAccounts() {
    renderFundAccountPicker();
    document.getElementById('fundAccountsModal').classList.remove('hidden');
    raiseOverlay('fundAccountsModal');
}
function closeFundAccountsModal() { document.getElementById('fundAccountsModal').classList.add('hidden'); }

function renderFundAccountPicker() {
    const box = document.getElementById('fundAccountList');
    if (!box) return;
    box.innerHTML = state.accounts.filter(a => a.kind === 'asset').map(a => `
        <div class="facct-row">
            <span class="facct-name"><i class="fa-solid ${a.icon}" style="color:${a.color}"></i> ${a.name}</span>
            <select class="facct-select" data-account="${a.id}">
                <option value="" ${!a.bucket ? 'selected' : ''}>未分配</option>
                ${FUND_BUCKETS.map(b => `<option value="${b.key}" ${a.bucket === b.key ? 'selected' : ''}>${b.name}</option>`).join('')}
            </select>
        </div>`).join('');
    box.querySelectorAll('.facct-select').forEach(sel => sel.addEventListener('change', () => {
        const a = accountById(sel.dataset.account);
        if (a) { a.bucket = sel.value; a.updatedAt = Date.now(); saveState(); renderFourFunds(); renderFundAccountPicker(); }
    }));
}

function initFundListeners() {
    const btn = document.getElementById('fundAccountsBtn');
    if (btn) btn.addEventListener('click', openFundAccounts);
    const tbtn = document.getElementById('fundTargetBtn');
    if (tbtn) tbtn.addEventListener('click', openFundTargetModal);
}

// ==================== 家庭资产负债表：成员切换 + 汇总 + 归属 ====================
function _esc(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }

function memberBarHTML() {
    // 成员名只作为属性值输出（_esc 已转义 & < > "），不再塞进 onclick 的 JS 字符串里。
    // 属性里的 HTML 实体解码不会破坏引号边界，所以改名成 `');…` 也无法逃逸。
    let html = `<button class="bm-chip ${state.balanceOwner === 'all' ? 'active' : ''}" data-owner="all">全部</button>`;
    html += state.balanceMembers.map(m =>
        `<button class="bm-chip ${state.balanceOwner === m ? 'active' : ''}" data-owner="${_esc(m)}">${_esc(m)}</button>`).join('');
    html += `<button class="bm-chip bm-add" data-add="1"><i class="fa-solid fa-user-plus"></i> 成员</button>`;
    return html;
}

// 画 + 挂监听。监听挂在容器上（innerHTML 换掉子节点不会丢），$wired 保证只挂一次。
// 以前监听是跟着 renderBalance() 顺带挂的，所以一开屏就停在投资收益页时
// 点「本人 / 家人」完全没反应 —— 得先去别的页面绕一圈把资产负债画出来才行。
function paintMemberBar(id) {
    const bar = document.getElementById(id);
    if (!bar) return;
    bar.innerHTML = memberBarHTML();
    if (bar.$wired) return;
    bar.$wired = true;
    bar.addEventListener('click', e => {
        const chip = e.target.closest ? e.target.closest('.bm-chip') : null;
        if (!chip) return;
        if (chip.dataset.add) { addBalanceMember(); return; }
        if (chip.dataset.owner !== undefined) setBalanceOwner(chip.dataset.owner);
    });
}

function renderBalanceMemberBar() {
    ['balMemberBar', 'retMemberBar'].forEach(paintMemberBar);
}

function renderFamilyBars() {
    renderBalance();
    renderReturns();
}

function setBalanceOwner(m) {
    state.balanceOwner = m;
    renderBalance();
    renderReturns();
}

function addBalanceMember() {
    const name = prompt('新成员姓名');
    if (!name || !name.trim()) return;
    const n = name.trim();
    if (state.balanceMembers.includes(n)) { showToast('已有该成员', 'error'); return; }
    state.balanceMembers.push(n);
    state.memberAddedAt[n] = Date.now();
    // 同名成员被删过又加回来：加的时间必须晚于删除标记，否则会被自己的墓碑吃掉
    const memMark = state.deleted.members.find(m => m.id === n);
    if (memMark) memMark.deletedAt = Math.min(memMark.deletedAt, state.memberAddedAt[n] - 1);
    saveState();
    renderFamilyBars();
    refreshAccountsModalIfOpen();
}

// 余额 id 要带类别（一格 = 成员 + 账户 + 类别 + 月份，同账户可以同时有现金和负债）；
// 收益一个账户一个月只有一条，不带类别。传了 cat 才是四段式 —— 千万别给余额少传 cat，
// 少一段就等于把这一格的 id 降级，会和删除墓碑撞上被误删（见 loadState 里的迁移注释）。
// 余额 id = 成员__账户__币种__类别__月份（五段）
// 收益 id = 成员__账户__币种__月份（四段）
// 币种段是 v1.39.89 加的：同一个账户、同一个月可能同时有美元、港币、人民币，
// 少了这一段，三种币会撞成同一个 id、互相覆盖成一个数。
// 老数据（没有币种段）一律当人民币，迁移在 normalizeBalanceIds / normalizeReturnIds 里做。
function _rebalanceId(member, accountId, month, cat, cur) {
    // 键的形状见「复合键层」注释；带 cat 的五段是余额口径，不带的是收益口径
    return cat ? balanceRecordId(member, accountId, cur, cat, month)
               : returnRecordId(member, accountId, cur, month);
}

// 把 state.balances 收一遍口：补 member / cat、把 id 统一成四段、同格只留一条。
//
// ⚠️ 三条必须一起做，单做任何一条都会出事（v1.39.25 把这整块抽出来，
//    loadState 和「导入 / 合并」都要走它）：
//   ① 老数据/旧备份里 id 可能是三段 `member__account__month`，不补齐类别就重写 id 会撞车；
//   ② 三段和四段若同时存在，同一格就变成两条记录，资产负债表会把这一格算两遍
//      （用户 2026-10-03 反馈的「东方资产翻倍」）；
//   ③ 只改 id 不去重也不行 —— 改写后两条的 id 相同，seen 去重会把后写的那条丢掉，
//      表现成「某月某一格的数莫名少了一条」。
function normalizeBalanceIds() {
    if (!Array.isArray(state.balances)) state.balances = [];
    const balBackup = state.balances.slice();      // 出事时要能整批还原
    const primary = (state.balanceMembers && state.balanceMembers[0]) || '本人';
    const seen = new Set();
    let changed = false;
    state.balances.forEach(b => {
        if (b.owner !== undefined) delete b.owner;
        if (!b.member) b.member = primary;
        const cat = b.cat || balanceCatOf(b);          // 老数据补上类别，id 才稳定
        b.cat = cat;
        // v1.39.89：币种。老数据没有这一段 → 一律当人民币；
        // 换算用的两样也补齐：foreign = 记下来那个真实数额（人民币行就是原数），rate = 当时的汇率。
        if (!b.cur) { b.cur = 'CNY'; changed = true; }
        if (b.foreign === undefined || b.foreign === null) { b.foreign = b.amount; changed = true; }
        if (!b.rate) { b.rate = 1; changed = true; }
        // ⚠️ 认不出类别时绝对不要去改 id（v1.39.27 防回归）：
        //   一旦把五段降级成三段 `member__account__month`，同一格（比如支付宝同时是
        //   货基 1674.82 和信用卡 30.35）就会撞成同一个 id，下面 seen 去重会把后一条
        //   当成"重复"**无声删掉**——不打墓碑、不留痕，用户只看到"8 月资产没了"。
        //   宁可留着这条格式奇怪的记录，也不能自己制造撞车。
        const segs = String(b.id == null ? '' : b.id).split('__');
        if (cat && segs.length < 5) {
            const newId = balanceRecordId(b.member, b.accountId, b.cur, cat, b.month);
            if (b.id !== newId) { b.id = newId; changed = true; }
        }
        if (cat && seen.has(b.id)) b.__dup = true; else seen.add(b.id);
    });
    // 去重前的守门绳：一次"整理"要是把余额一次性抹掉一大半，多半是逻辑写错了
    // （而不是用户真删了那么多）。这时候宁可整批回滚，保住数据再说。
    const balCountBefore = state.balances.length;
    if (state.balances.some(b => b.__dup)) changed = true;
    state.balances = state.balances.filter(b => !b.__dup);
    if (balCountBefore >= 8 && state.balances.length < balCountBefore * 0.5) {
        try { localStorage.setItem('bookkeeping_app_diag', 'bal-abort|' + balCountBefore + '->' + state.balances.length + '|' + Date.now()); } catch (e) {}
        state.balances = balBackup;   // 整批还原，一条都不能少
        return false;                 // 返回 false → 上层不会 saveState
    }
    // 三段「影子」清理：只删「同一格已经有一条五段记录」的那种老格式残留
    // （member__account__month），别的一律留着。删掉的要打墓碑，
    // 否则下次从别的设备合并时，这条影子又被搬回来、翻倍的老毛病再犯。
    const three = state.balances.filter(b => String(b.id).split('__').length === 3);
    if (three.length) {
        const dropIds = new Set();
        three.forEach(b => {
            const [m, acct, mo] = String(b.id).split('__');
            const hit = state.balances.some(x => {
                const q = String(x.id).split('__');
                return q.length === 5 && q[0] === m && q[1] === acct && q[4] === mo
                    && (x.cat || balanceCatOf(x)) === b.cat;
            });
            if (hit) dropIds.add(b.id);
        });
        if (dropIds.size) {
            state.balances = state.balances.filter(b => !dropIds.has(b.id));
            dropIds.forEach(id => { try { addTombstone('balances', id); } catch (e) { /* 墓碑不可用时就只本地删 */ } });
            changed = true;
        }
    }
    return changed;
}

// 收益 id 升级：老的是三段 `成员__账户__月份`，现在多一段币种（四段）。
// 和余额那边一样：老数据一律当人民币，foreign / rate 也补齐。
// 故意不去重：万一本来就有两条 id 相同的记录，那是老样子（都会被算进合计），
// 这里去重反而会把其中一条悄悄弄丢 —— 不动老行为最稳。
function normalizeReturnIds() {
    if (!Array.isArray(state.returns)) state.returns = [];
    let changed = false;
    state.returns.forEach(r => {
        if (!r) return;
        if (!r.cur) { r.cur = 'CNY'; changed = true; }
        if (r.foreign === undefined || r.foreign === null) { r.foreign = r.amount; changed = true; }
        if (!r.rate) { r.rate = 1; changed = true; }
        const segs = String(r.id == null ? '' : r.id).split('__');
        if (segs.length === 3) {
            const newId = returnRecordId(r.member, r.accountId, r.cur, r.month);
            if (r.id !== newId) { r.id = newId; changed = true; }
        }
    });
    return changed;
}

// 定点清掉「加载示例数据」留下来的痕迹（v1.39.26）。
// 示例数据和真实数据长得一模一样，用户根本分不出哪条能删，所以功能本身已经拿掉了；
// 已经混进账本的这次顺手动手清，只认两个死签名，别的记录一笔都不碰：
//  ① 2026-09-30 08:29:36 ~ 08:30:40 这一批（示例 131 笔挤在这 6 秒里，真实流水不可能这样）；
//  ② 4 条示例预算（e_food 2000 / e_transport 500 / e_shopping 1500 / e_entertain 800）。
// 跑过一次就写 state.purgeSampleDone = true，以后再也不会误删新记的账。
function purgeSampleData() {
    try {
        const hit = state.transactions.filter(t => t && t.createdAt >= 1790728170000 && t.createdAt <= 1790728250000).length;
        localStorage.setItem('bookkeeping_app_diag',
            'done=' + state.purgeSampleDone + ',tx=' + state.transactions.length + ',hit=' + hit + '|' + Date.now());
    } catch (e) { /* 诊断标记，失败无所谓 */ }
    if (state.purgeSampleDone) return 0;
    const SAMPLE_TX_WINDOW = [1790728170000, 1790728250000];   // 上面那 6 秒
    const SAMPLE_BUDGETS = { e_food: 2000, e_transport: 500, e_shopping: 1500, e_entertain: 800 };
    let n = 0;

    if (Array.isArray(state.transactions)) {
        const dropTx = state.transactions
            .filter(t => t && t.createdAt >= SAMPLE_TX_WINDOW[0] && t.createdAt <= SAMPLE_TX_WINDOW[1])
            .map(t => t.id);
        if (dropTx.length) {
            state.transactions = state.transactions.filter(t => dropTx.indexOf(t.id) < 0);
            // 打墓碑：别的设备 / 下次合并时别把示例又搬回来
            dropTx.forEach(id => { try { addTombstone('transactions', id); } catch (e) { /* 只本地删 */ } });
            n += dropTx.length;
        }
    }

    if (Array.isArray(state.budgets)) {
        const dropB = state.budgets.filter(b =>
            SAMPLE_BUDGETS[b.categoryId] !== undefined && Number(b.amount) === SAMPLE_BUDGETS[b.categoryId]
        ).map(b => b.id);
        if (dropB.length) {
            state.budgets = state.budgets.filter(b => dropB.indexOf(b.id) < 0);
            dropB.forEach(id => { try { addTombstone('budgets', id); } catch (e) { /* 只本地删 */ } });
            n += dropB.length;
        }
    }

    state.purgeSampleDone = true;
    try { localStorage.setItem('bookkeeping_app_diag', n + '|' + Date.now()); } catch (e) { /* 诊断标记，失败无所谓 */ }
    if (n) saveState();
    return n;
}

function renameBalanceMember(old) {
    const name = prompt('修改成员姓名', old);
    if (!name || !name.trim() || name.trim() === old) return;
    const n = name.trim();
    if (state.balanceMembers.includes(n)) { showToast('已有同名成员', 'error'); return; }
    state.balanceMembers = state.balanceMembers.map(m => m === old ? n : m);
    addTombstone('members', old);            // 改名 = 删旧名 + 加新名，否则旧名会被并集留在别的设备
    state.memberAddedAt[n] = Date.now();
    state.balances.forEach(b => {
        if (b.member !== old) return;
        b.member = n;
        b.id = _rebalanceId(n, b.accountId, b.month, b.cat || balanceCatOf(b), b.cur);
        b.updatedAt = Date.now();
    });
    state.returns.forEach(r => {
        if (r.member !== old) return;
        r.member = n;
        r.id = _rebalanceId(n, r.accountId, r.month, null, r.cur);
        r.updatedAt = Date.now();
    });
    if (state.balanceOwner === old) state.balanceOwner = n;
    saveState();
    renderFamilyBars();
    renderAccountManageList();
    refreshAccountsModalIfOpen();
}

// 把 from 成员的记录并入 to 成员：同账户同月已存在则金额相加，否则直接改归属
function _mergeMemberRows(list, from, to, kind) {
    const byId = {};
    list.forEach(r => { byId[r.id] = r; });
    const dropIds = [];
    list.forEach(r => {
        if (r.member !== from) return;
        // 余额带 cat（五段式）、收益不带（四段式）—— 由 _rebalanceId 自己判断
        const targetId = _rebalanceId(to, r.accountId, r.month, r.cat, r.cur);
        const tgt = byId[targetId];
        if (tgt && tgt !== r) {
            tgt.amount = (Number(tgt.amount) || 0) + (Number(r.amount) || 0);
            // 原币数额也要跟着加（同一币种才可能撞到一起，汇率相同，加起来才对）
            if (tgt.foreign !== undefined && r.foreign !== undefined) {
                tgt.foreign = (Number(tgt.foreign) || 0) + (Number(r.foreign) || 0);
            }
            tgt.updatedAt = Date.now();
            // ⚠️ 被吃掉的那条必须写墓碑（v1.39.28）。以前只是静默从数组里滤掉：
            //   本地看是"少了一条"，但墓碑不存在 → 别的设备一合并，这条又被搬回来，
            //   同月同账户同类别变成两条，那格金额直接翻倍。
            if (kind) addTombstone(kind, r.id);
            dropIds.push(r.id);
        } else {
            r.member = to;
            r.id = targetId;
            r.updatedAt = Date.now();
            byId[targetId] = r;
        }
    });
    return list.filter(r => dropIds.indexOf(r.id) < 0);
}

// 把某个成员名下的余额 / 收益记录整体挪到另一个成员名下（同月同账户撞车时以接手的那位为准）
function transferMemberRecords(from, to) {
    state.balances = _mergeMemberRows(state.balances, from, to, 'balances');
    state.returns = _mergeMemberRows(state.returns, from, to, 'returns');
}

// 真正移除一个"名下已经没有记录"的成员。删除和撤销都走这里，别处不要自己改数组。
// extraUndo：并入再删时把"哪些记录被搬走了"一起塞进撤销包，撤销才做得干净。
function removeEmptyMember(name, extraUndo) {
    state.balanceMembers = state.balanceMembers.filter(m => m !== name);
    delete state.memberAddedAt[name];
    addTombstone('members', name);          // 关键：不写墓碑的话，并集合并会把它带回来
    if (state.balanceOwner === name) state.balanceOwner = 'all';
    const canUndo = pushUndo(`成员「${name}」`, Object.assign({ members: [name] }, extraUndo || {}));
    saveState();
    renderFamilyBars();
    renderAccountManageList();
    refreshAccountsModalIfOpen();
    if (canUndo) showUndoToast(`成员「${name}」`);
    else showToast('成员已删除', 'success');
}

function deleteBalanceMember(name) {
    if (state.balanceMembers.length <= 1) { showToast('至少保留一个成员', 'error'); return; }
    const mineBal = state.balances.filter(b => b.member === name).length;
    const mineRet = state.returns.filter(r => r.member === name).length;
    if (mineBal + mineRet > 0) { guardMemberWithRecords(name, mineBal, mineRet); return; }
    if (!confirm(`删除成员「${name}」？TA 名下没有任何记录，删掉只是去掉这个选项。`)) return;
    removeEmptyMember(name);
}

// 和删账户同一套规矩：有记录就不给直接删，先说清有多少条、跳过去看，
// 想省事就显式点"并入再删"，不再把它做成删除的隐藏副作用。
function guardMemberWithRecords(name, mineBal, mineRet) {
    const fallback = state.balanceMembers.find(m => m !== name);
    const rows = [], actions = [];
    if (mineBal) rows.push({ k: '余额记录', v: mineBal + ' 期' });
    if (mineRet) rows.push({ k: '收益记录', v: mineRet + ' 条' });
    actions.push({ label: '去看 TA 名下的记录', fn: () => {
        state.balanceOwner = name;
        renderBalance(); renderReturns();
        switchView(mineBal ? 'balance' : 'returns');
    } });
    if (fallback) actions.push({ label: `并入「${fallback}」后再删`, primary: true, fn: () => mergeMemberAndDelete(name) });
    showDeleteGuard({
        title: `成员「${name}」名下还有 ${mineBal + mineRet} 条记录`,
        sub: fallback ? `可以一条条删掉，也可以整体并入「${fallback}」再删这个成员。` : '至少保留一个成员。',
        rows, actions,
    });
}

function mergeMemberAndDelete(name) {
    const fallback = state.balanceMembers.find(m => m !== name);
    if (!fallback) { showToast('至少保留一个成员', 'error'); return; }
    const n = state.balances.filter(b => b.member === name).length
        + state.returns.filter(r => r.member === name).length;
    if (!confirm(`把「${name}」名下的 ${n} 条记录并入「${fallback}」，然后删除这个成员？`)) return;
    // 记下搬走之前的原样：并入时如果和接手人同月同账户撞车，TA 那条会被直接吃掉，
    // 所以撤销不能只是"把 member 改回去"，得先按搬完的 id 删掉、再把原行塞回去。
    const before = {};
    const move = ['balances', 'returns'].map(coll => {
        const rows = state[coll].filter(r => r.member === name).map(r => Object.assign({}, r));
        before[coll] = rows;
        return { coll, rows, ids: [] };
    });
    transferMemberRecords(name, fallback);
    move.forEach(mv => {
        const mine = new Set(before[mv.coll].map(r => insuranceAccountKey(fallback, r.accountId, r.month)));
        mv.ids = state[mv.coll].filter(r => mine.has(r.id)).map(r => r.id);
    });
    removeEmptyMember(name, { memberMove: move });
}

function renderFamilySummary() {
    const body = document.getElementById('familySummaryBody');
    if (!body) return;
    const months = balanceMonths();
    const month = months[months.length - 1] || null;
    const sub = document.getElementById('familySummarySubtitle');
    if (sub) sub.textContent = month ? `截至 ${month.replace('-', '年')}月` : '';
    // 每个成员各记自己的余额，账户类型全家共用：按成员汇总其名下余额
    const rows = state.balanceMembers.map(mem => {
        const mt = totalsFromCat(balancesByCat(month, mem));
        return { mem, a: mt.asset, l: mt.liability, net: mt.net };
    });

    const tA = rows.reduce((s, r) => s + r.a, 0), tL = rows.reduce((s, r) => s + r.l, 0);
    const money = (v, cls) => `<span class="bs-num${v < 0 ? ' neg' : ''}${cls ? ' ' + cls : ''}">${maskMoney(v)}</span>`;
    body.innerHTML = rows.map(r => `
        <tr>
            <td class="bs-label">${_esc(r.mem)}</td>
            <td>${money(r.a, 'income')}</td>
            <td>${money(r.l, 'expense')}</td>
            <td>${money(r.net)}</td>
        </tr>`).join('') + `
        <tr class="bs-total">
            <td class="bs-label">家庭合计</td>
            <td>${money(tA)}</td>
            <td>${money(tL)}</td>
            <td>${money(tA - tL)}</td>
        </tr>`;
}

// ==================== 投资收益 ====================
// 与资产负债同一套成员维度：账户全家共用，收益记录落在「成员 + 账户 + 月份」上。
let returnRenderToken = 0;
let returnHistoryAccountId = null;

function returnMonths() { return [...new Set(state.returns.map(r => r.month))].sort(); }
function returnYears() { return [...new Set(returnMonths().map(m => m.slice(0, 4)))].sort(); }

// ==================== 收益率（组合口径，Modified Dietz）====================
// 数据结构为"以后按账户看收益率"预留：每条收益记录可带一个 flow（本月净入金），
// 留空表示未录。账户级收益率只是把这里的组合算法按 accountId 再切一刀，不必改结构。

// 哪些账户算"投资账户"：沿用四笔钱的归类（稳健理财 + 长期投资），
// 现金/房产/车辆/公积金算收益率没意义，还会被存取款严重扭曲。
// 默认按「四笔钱」归类自动选；用户在「口径」面板里手勾过之后走手动名单。
function investmentAccountIds() {
    const st = state.settings || {};
    if (st.returnAccountMode === 'manual') {
        const ids = Array.isArray(st.returnAccountIds) ? st.returnAccountIds : [];
        return state.accounts.filter(a => a.kind === 'asset' && ids.includes(a.id)).map(a => a.id);
    }
    const includeCash = !!(state.settings && state.settings.returnIncludeCash);
    const wanted = includeCash ? ['steady', 'growth', 'cash'] : ['steady', 'growth'];
    // 房产/车辆虽然归在"长期投资"，但市值几百万、收益基本不录，混进来只会把收益率摊平成 0
    const includeFixed = !!(state.settings && state.settings.returnIncludeFixed);
    return state.accounts.filter(a => a.kind === 'asset' && wanted.includes(a.bucket)
        && (includeFixed || a.group !== '固定资产')).map(a => a.id);
}

// 某月的组合三要素：期初市值、期末市值、本期收益、已录净入金。
// 铁律：只有"本金已知"的账户才进收益率。本金已知 = 上月记过余额，或本月录了净入金。
// 否则分子带着收益、分母却是 0，收益率会虚高到离谱：账户里本来有 10 万、只记了本月余额，
// 赚 5000 会被算成 9.5%。这类账户从分子和分母同时剔除（收益金额照记，只是不参与算率）。
function portfolioMonthStats(month, ids, draft, memberOverride) {
    const scope = ids || investmentAccountIds();
    const member = memberOverride || state.balanceOwner;
    const prev = previousMonthOf(month);
    const prevMap = prev ? balancesAtMonth(prev, member) : {};
    const curMap = balancesAtMonth(month, member);
    const retMap = returnsAtMonth(month, member);

    // 每个账户的净入金（留空 = 未录）
    const flowOf = {}, flowKnownOf = {};
    state.returns.forEach(r => {
        if (r.month !== month || !scope.includes(r.accountId)) return;
        if (member !== 'all' && r.member !== member) return;
        if (r.flow === undefined || r.flow === null || r.flow === '') return;
        flowOf[r.accountId] = (flowOf[r.accountId] || 0) + (Number(r.flow) || 0);
        flowKnownOf[r.accountId] = true;
    });

    // 弹窗实时预览：用未保存的草稿覆盖某个账户的收益 / 净入金
    if (draft) Object.keys(draft).forEach(id => {
        const d = draft[id] || {};
        if ('profit' in d) {
            if (d.profit === '' || d.profit === null || d.profit === undefined) delete retMap[id];
            else retMap[id] = Number(d.profit) || 0;
        }
        if ('flow' in d) {
            if (d.flow === '' || d.flow === null || d.flow === undefined) {
                delete flowOf[id]; delete flowKnownOf[id];
            } else {
                flowOf[id] = Number(d.flow) || 0; flowKnownOf[id] = true;
            }
        }
        // 「月度盘点」里余额和收益是同一屏填的，草稿也得能覆盖期末市值，
        // 否则刚改完余额、角标还按老余额算率，看着就是错的。
        if ('balance' in d && d.balance !== '' && d.balance !== null && d.balance !== undefined) {
            curMap[id] = Number(d.balance) || 0;
        }
    });

    const eligible = [], unknown = [], missingClosing = [];
    scope.forEach(id => {
        const capKnown = prevMap[id] !== undefined || flowKnownOf[id];
        const curKnown = curMap[id] !== undefined;
        // B07 修复：期末余额缺失时，期初期末平均口径（base=(v0+v1)/2）的分母 v1 拿不到，
        // 不能把"缺余额"当 0 算出一个虚高收益率。走了 Modified Dietz（录了净入金）才允许缺期末。
        const ok = capKnown && (flowKnownOf[id] || curKnown);
        if (ok) eligible.push(id);
        else {
            unknown.push(id);
            // v1.41.60：上月有余额、本月月末那格空着（清仓后常这样），
            // 缺的是「本月期末」不是「上月」，提示和跳转都得按这个月指。
            if (prevMap[id] !== undefined && !curKnown && !flowKnownOf[id]) missingClosing.push(id);
        }
    });
    const sum = (map) => eligible.reduce((s, id) => s + (Number(map[id]) || 0), 0);

    const v1 = sum(curMap);
    const v0 = sum(prevMap);
    const profit = sum(retMap);
    const hasProfit = eligible.some(id => retMap[id] !== undefined && retMap[id] !== null);
    const flowKnown = eligible.some(id => flowKnownOf[id]);
    const flow = sum(flowOf);

    // 分母：录了入金用 Modified Dietz（期初 + 入金的一半，当作月中进出）；
    // 没录就退化成"期初期末平均"。期初为 0 又没录入金时钱是本月才进来的，
    // 平均本金会凭空少一半，所以宁可不给数字，也绝不给一个假的高收益率。
    let rate = null, base = 0, reason = '';
    if (!scope.length) reason = 'no-account';
    else if (!eligible.length) reason = missingClosing.length ? 'no-closing' : 'no-capital';
    else if (!hasProfit) reason = 'no-profit';
    else if (v0 <= 0 && !flowKnown) reason = 'zero-opening';
    else {
        base = flowKnown ? (v0 + flow / 2) : ((v0 + v1) / 2);
        rate = base > 0 ? profit / base : null;
        if (rate === null) reason = 'zero-base';
    }

    // 自洽校验：收益理应等于 期末 − 期初 − 净入金。差得多说明余额或收益记错了。
    let check = null;
    if (flowKnown && v0 > 0) {
        const implied = v1 - v0 - flow;
        const gap = profit - implied;
        // 按"这个月真实动过多少钱"算容差（市值变化 + 进出账），
        // 不能按总市值算 —— 170 万市值按 0.5% 会放过 8500 元的错账
        const tol = reconTolerance(Math.abs(v1 - v0) + Math.abs(flow));
        if (Math.abs(gap) > tol) check = { implied, gap, tol };
    }

    return { v0, v1, profit, flow, flowKnown, base, rate, check, eligible, unknown, reason, hasProfit, missingClosing };
}

// 时间加权累计收益率：逐月 (1+r) 连乘。剔掉"什么时候加钱/取钱"的影响，
// 只留投资本身的表现，所以不同投入规模的账户可以横向比。
function portfolioCumulative(months, member) {
    const list = (months || returnMonths()).filter(m => m);
    let acc = 1, n = 0, best = null;
    const series = list.map(m => {
        const st = portfolioMonthStats(m, null, null, member);
        if (st.rate !== null && isFinite(st.rate)) { acc *= (1 + st.rate); n += 1; }
        return { month: m, ...st };
    });
    const cumulative = n > 0 ? acc - 1 : null;
    // 不做年化折算：把 1 个月的 3% 报成"年化 36%"只会误导人。
    // 想看某一年，就把那一年的月份传进来，得到的是逐月连乘的实际累计。
    return { series, months: n, cumulative };
}

function pctText(r, digits) {
    if (r === null || r === undefined || !isFinite(r)) return '—';
    return (r * 100).toFixed(digits === undefined ? 2 : digits) + '%';
}

// IRR 算不出来时的原因说明（v1.39.78）。
// 说人话：告诉用户"要补录什么"才能算出来，而不是干巴巴一个"—"。
function irrReasonText(reason) {
    switch (reason) {
        case 'no-flow': return '需录净入金';
        case 'no-opening': return '缺期初余额';
        case 'no-capital': return '本金未知';
        case 'too-short': return '至少要 2 个月';
        case 'no-root': return '无解';
        case 'no-account': return '无投资账户';
        case 'no-month': return '无记录';
        default: return '算不出';
    }
}

// IRR 缺失时补一句「怎么才能算出来」（只读提示，不替用户写数）
function irrHintText(reason) {
    if (reason === 'no-flow') return ' 资金加权要靠「净入金」算：在月度盘点时把净入金填上就能出数。';
    if (reason === 'no-opening') return ' 资金加权还需要上个月的余额。';
    return '';
}

// ==================== 收益率第二口径：资金加权（IRR）====================
// 为什么要有第二个口径（v1.39.78）：
// 现有的「逐月 (1+r) 连乘」是时间加权（TWR）—— 它把"你什么时候加钱进去"这件事
// 剔掉了，所以能公平比较两个规模不同的账户，代价是"你自己实际赚了多少"看不出来。
//
// IRR（资金加权）回答的是另一个问题：「我投进去的真金白银，最后拿回来多少」。
// 中途加钱越多，两者差得越远：加钱之前赚的会被后来的大本金摊薄，
// 所以 TWR 通常比 IRR 好看。行业里（Portfolio Performance / Wealthfolio / justETF）
// 都是两个口径并列给出，只报一个数等于只说了一半。
//
// ---------- 现金流怎么构造（这一步最容易错）----------
// 我们只有月度快照：每月的 v0(期初市值) / v1(期末市值) / flow(净入金) / profit(收益)，
// 且恒等式成立：v1 = v0 + flow + profit。
//
// 投资者视角的真实现金流（严格 IRR）：
//   t=0 : -(v0_1)      期初已持有的市值 = 一开始投进去的钱
//   t=i : -(flow_i)    第 i 期新投进去的钱（投入 = 负现金流）
//   t=n : +(v_n)       期末一次性把市值全部变现
//
// ⚠️ 两个必须记住的坑：
//  1) 中途【不能】再加 profit。期末的 v_n 已经包含了全部累计收益，
//     再逐月加一遍就是重复计算（我第一版就是这么写的，算出来差了一倍）。
//  2) 净入金是"把钱投进去"，在现金流里必须是【负数】。
//
// 验证（已知答案）：
//   本金 10000 放着不动，3 个月后 10300 → 月 IRR 0.990163%，3 月累计 3.000000% ✓
//   中途第 2 月加投 5000，3 月后共 16000 → 月 IRR 2.789811%
//     （均匀投入是 2.1746%，因这 5000 只投了 1 期所以 IRR 略高，符合直觉）✓
//
// 用二分法求根（-99% ~ +100%/期），不引入任何第三方库。
//
// ⚠️ 铁律：算不出就返回 null，绝不编一个数出来。
// 净入金没录（flow 为空）时无法构造现金流序列 → 直接给 null 并说明原因。
function irrMonthly(cashflows) {
    // cashflows: [{ period: n, amount: number }]，amount 为正=流入、负=流出
    // period = 距起点的期数（这里 1 期 = 1 个月）
    if (!cashflows || cashflows.length < 2) return null;
    const npv = (r) => cashflows.reduce((s, cf) => s + cf.amount / Math.pow(1 + r, cf.period), 0);
    let lo = -0.99, hi = 1.0;
    let fLo = npv(lo), fHi = npv(hi);
    if (!isFinite(fLo) || !isFinite(fHi)) return null;
    if (fLo * fHi > 0) return null;          // 区间内无根 → 算不出
    for (let i = 0; i < 80; i++) {
        const mid = (lo + hi) / 2;
        const fMid = npv(mid);
        if (fLo * fMid <= 0) { hi = mid; fHi = fMid; }
        else { lo = mid; fLo = fMid; }
    }
    const r = (lo + hi) / 2;
    return isFinite(r) ? r : null;
}

// 每期（1 个月）收益率 → 区间累计收益率，与 TWR 的口径对齐。
// 1 个月的期数直接就是它自己；n 个月则复利连乘 n 次。
// 注意：不能简单 ×n（算术平均），那在高波动时会低估复利。
function irrPeriodToCumulative(rPerPeriod, periods) {
    if (rPerPeriod === null || rPerPeriod === undefined || !isFinite(rPerPeriod)) return null;
    const n = Math.max(1, periods || 1);
    return Math.pow(1 + rPerPeriod, n) - 1;
}

// 月份 → 距起点的期数（用于 IRR 的折现指数）
function monthIndex(month, baseMonth) {
    const [y, m] = month.split('-').map(Number);
    const [by, bm] = baseMonth.split('-').map(Number);
    return (y - by) * 12 + (m - bm);
}

// 组合/账户的资金加权收益率（IRR）。
// 每个月需要：期初市值 v0、期末市值 v1、本月净入金 flow、本期收益 profit。
// 数据不足（净入金没录 / 期初市值未知）时返回 reason，让界面说明为什么没数字。
//
// ⚠️ 这里不直接用 portfolioMonthStats 的 eligible：
// 那个函数是给 TWR 用的，它会把「期初市值 = 0」的月份整个剔掉
//（分母算不出来 → 不给假的高收益率）。但 IRR 不一样 ——
// 期初为 0 恰恰说明「钱是这一个月里进来的」，那一期正是现金流的起点，必须留下。
// 所以下面自己取数，口径与 portfolioMonthStats 保持一致（同样的成员过滤、同样的净入金规则）。
function portfolioIrr(months, member, accountId) {
    const list = (months || returnMonths()).filter(Boolean).slice().sort();
    const res = { irr: null, months: 0, reason: '', series: [] };
    // member 为空时取当前查看的成员（与 portfolioMonthStats 的默认值一致）
    const who = member || state.balanceOwner || 'all';
    if (!list.length) { res.reason = 'no-month'; return res; }

    const scope = accountId ? [accountId] : investmentAccountIds();
    if (!scope.length) { res.reason = 'no-account'; return res; }

    // 逐月取三要素。缺净入金 → 整段不给数（现金流序列断了，算出来的不可信）
    const rows = [];
    let missingFlow = false;
    for (const month of list) {
        const prev = previousMonthOf(month);
        const prevMap = prev ? balancesAtMonth(prev, who) : {};
        const curMap = balancesAtMonth(month, who);
        const retMap = returnsAtMonth(month, who);

        // 本月净入金（留空 = 未录）
        let flow = 0, flowKnown = false;
        state.returns.forEach(r => {
            if (r.month !== month || !scope.includes(r.accountId)) return;
            if (who !== 'all' && r.member !== who) return;
            if (r.flow === undefined || r.flow === null || r.flow === '') return;
            flow += (Number(r.flow) || 0);
            flowKnown = true;
        });

        // 只统计"有余额或有收益"的账户；某个账户期初未知就不进这个月的合计
        let v0 = 0, v1 = 0, profit = 0, hasV1 = false, hasProfit = false, hasV0 = false;
        scope.forEach(id => {
            const p = prevMap[id], c = curMap[id], pft = retMap[id];
            if (p !== undefined) { v0 += (Number(p) || 0); hasV0 = true; }
            if (c !== undefined) { v1 += (Number(c) || 0); hasV1 = true; }
            if (pft !== undefined && pft !== null) { profit += (Number(pft) || 0); hasProfit = true; }
        });
        if (!hasV1 && !hasProfit) continue;      // 这一月完全没数据 → 跳过
        if (!flowKnown) { missingFlow = true; continue; }

        rows.push({ month, v0, v1, flow, profit, hasV1, hasProfit, hasV0 });
    }
    if (!rows.length) {
        res.reason = missingFlow ? 'no-flow' : 'no-capital';
        return res;
    }
    // 中途有任何一个月缺净入金，整段 IRR 就不准了（现金流序列断了）→ 不给数
    if (missingFlow) { res.reason = 'no-flow'; return res; }

    // ---- 从「期初市值已知」的那一行开始 ----
    // 期初未知 = 上一月的余额没记，现金流的起点无从谈起（起点为 0 会让 NPV 恒正、无根）。
    // 从有期初的那行往后算，v0 就是上月的 v1，是真实已知的，不算编数。
    // 之后若又出现期初未知的一行，说明中间断了一期 —— 同样从那里截断。
    let start = rows.findIndex(r => r.hasV0);
    if (start < 0) { res.reason = 'no-opening'; return res; }
    const usable = [];
    for (let i = start; i < rows.length; i++) {
        if (!rows[i].hasV0) break;     // 断了 → 截断
        usable.push(rows[i]);
    }
    if (usable.length < 2) { res.reason = usable.length ? 'too-short' : 'no-opening'; return res; }
    // 后续一律用 usable 这段（期初已知的连续月份）
    const rows2 = usable;

    const base = rows2[0].month;
    // 严格 IRR 的现金流构造（详见 irrMonthly 上方的注释）：
    //   t=0 : -(v0_1)    期初已持有的市值 = 一开始投进去的钱
    //   t=i : -(flow_i)  中途新投进去的钱（投入 = 负现金流）
    //   t=n : +(v_n)     期末一次性变现全部
    // ⚠️ 中途绝不能再加 profit —— 期末的 v_n 已经包含全部累计收益，加了就是重复计算。
    const cfs = [];
    cfs.push({ period: 0, amount: -rows2[0].v0 });
    rows2.forEach((r, i) => {
        const per = monthIndex(r.month, base) + 1;
        // 每一期都要扣掉当月净入金（最后一期同样要扣）——投入的钱不是收益
        cfs.push({ period: per, amount: -r.flow });
        // 最后一期再补上期末变现；它与上面那条同 period，靠 merged 合并
        if (i === rows2.length - 1) cfs.push({ period: per, amount: r.v1 });
    });
    // 合并同一期的现金流（上面会产生同 period 的两条）
    const merged = [];
    cfs.sort((a, b) => a.period - b.period);
    cfs.forEach(cf => {
        const last = merged[merged.length - 1];
        if (last && last.period === cf.period) last.amount += cf.amount;
        else merged.push({ ...cf });
    });

    const r = irrMonthly(merged);
    if (r === null) { res.reason = 'no-root'; return res; }
    // irrMonthly 解出的是「每期（1 个月）」收益率，这里换算成区间累计口径，
    // 与 TWR 的「逐月连乘」保持同一维度，两个数字才能并排比。
    const periods = monthIndex(rows2[rows2.length - 1].month, base) + 1;
    res.irr = irrPeriodToCumulative(r, periods);
    res.months = rows2.length;
    res.periods = periods;
    res.series = rows2.map(x => ({ month: x.month, profit: x.profit, flow: x.flow }));
    return res;
}

// 单账户收益率：把组合算法按 accountId 切一刀，再逐月连乘（时间加权）。
// 本金未知的月份（没记上月余额、也没录净入金）跳过并计数，绝不当成 0% 拖低结果。
function accountReturnRate(accountId, months, member) {
    const list = (months || []).filter(Boolean).slice().sort();
    const res = { rate: null, months: 0, skipped: 0, series: [], latest: null };
    if (!accountId || !list.length) return res;
    let acc = 1;
    list.forEach(m => {
        const st = portfolioMonthStats(m, [accountId], null, member);
        if (st.rate !== null && isFinite(st.rate)) {
            acc *= (1 + st.rate); res.months += 1;
            res.series.push({ month: m, rate: st.rate });
        } else if (st.reason === 'no-capital' || st.reason === 'zero-opening' || st.reason === 'zero-base') {
            res.skipped += 1;
        }
    });
    res.rate = res.months ? acc - 1 : null;
    res.latest = res.series.length ? res.series[res.series.length - 1].rate : null;
    return res;
}

// 某月各账户收益（按当前成员筛选；'all' = 全家相加）
function returnsAtMonth(month, member = state.balanceOwner) {
    const map = {};
    if (!month) return map;
    state.returns
        .filter(r => r.month === month && (member === 'all' || r.member === member))
        .forEach(r => { map[r.accountId] = (map[r.accountId] || 0) + (Number(r.amount) || 0); });
    return map;
}

function returnMonthHasRecords(month) {
    return !!month && state.returns.some(r => r.month === month);
}

// 只列用户真正持有的资产账户（记过余额/收益），但用户自己新建的账户一律列出——
// 否则刚加的账户还没有任何记录，出现在弹窗里的话会像是没生效。
// 这个账户会不会有收益。用户在「编辑账户 / 口径」里明确设过就听他的，
// 否则按分类推断：只有「储蓄存款」和「投资理财」默认会生收益 ——
// 现金、储蓄卡、应收借款（借出去的钱）、房产车辆这些，本来就不会"涨出收益"这一栏。
function accountEarnsReturn(a) {
    if (!a || a.kind !== 'asset') return false;
    if (a.earnsReturn === true || a.earnsReturn === false) return a.earnsReturn;
    return a.group === '储蓄存款' || a.group === '投资理财';
}
function setAccountEarnsReturn(a, on) {
    a.earnsReturn = !!on;
    a.updatedAt = Date.now();
}


function returnCandidateAccounts() {
    const defaultIds = new Set(DEFAULT_ACCOUNTS.map(a => a.id));
    const held = new Set();
    state.balances.forEach(b => held.add(b.accountId));
    state.returns.forEach(r => held.add(r.accountId));
    const assets = state.accounts.filter(a => a.kind === 'asset');
    const picked = assets.filter(a => held.has(a.id) || !defaultIds.has(a.id));
    return picked.length ? picked : assets;
}

// 期间内真正有收益的账户，一个都不能漏。
// returnCandidateAccounts() 只列 kind==='asset'，所以从「资产负债」页给非资产账户
// （如「借款」）记的收益会算进总额、却从饼图/排行/期间明细里整条消失，点哪都查不到。
// 这里把"在这一期里有收益、但不在候选名单里"的账户补上，保证记过的数一定能点到。
function returnAccountsWith(byAccount) {
    const list = returnCandidateAccounts().slice();
    const seen = new Set(list.map(a => a.id));
    Object.keys(byAccount || {}).forEach(id => {
        if (seen.has(id) || !byAccount[id]) return;
        const a = accountById(id);
        if (a) { list.push(a); seen.add(id); }
    });
    return list;
}

// 一段月份的合计 + 分账户明细
function returnSummary(months, member = state.balanceOwner) {
    const byAccount = {};
    let total = 0;
    (months || []).forEach(m => {
        const map = returnsAtMonth(m, member);
        Object.keys(map).forEach(id => {
            byAccount[id] = (byAccount[id] || 0) + map[id];
            total += map[id];
        });
    });
    return { total, byAccount };
}

function returnPeriodInfo() {
    const now = new Date();
    const months = returnMonths();
    const years = returnYears();
    const period = state.returnPeriod;
    const _pm = prevMonthYM();
    const selYear = state.returnYear || _pm.y;
    const selMonth = state.returnMonth || _pm.m;

    if (period === 'all') {
        return { period, title: '全部', months, month: months[months.length - 1] || null, year: years[years.length - 1] || null };
    }
    if (period === 'year') {
        return { period, title: `${selYear}年`, months: months.filter(m => m.slice(0, 4) === String(selYear)), year: selYear };
    }
    const key = `${selYear}-${String(selMonth).padStart(2, '0')}`;
    return { period, title: `${selYear}年${selMonth}月`, months: months.filter(m => m === key), month: key, selYear, selMonth };
}

function renderReturnSelectors() {
    const wrap = document.getElementById('returnYmWrap');
    const label = document.getElementById('returnYmLabel');
    const period = state.returnPeriod;
    if (wrap) wrap.classList.toggle('hidden', period === 'all');
    if (!label) return;

    // v1.39.75：和资产负债页同一口径——默认（以及「当月及以后」）一律停在「上个月」
    const now = new Date();
    let ry = Number(state.returnYear) || 0, rm = Number(state.returnMonth) || 0;
    if (!ry || !rm || ry > now.getFullYear() || (ry === now.getFullYear() && rm >= now.getMonth() + 1)) {
        const p = prevMonthYM();
        ry = p.y; rm = p.m;
    }
    state.returnYear = ry;
    state.returnMonth = rm;
    label.textContent = period === 'year' ? `${ry}年` : `${ry}年${rm}月`;
}

function renderReturnMemberBar() {
    paintMemberBar('retMemberBar');
}

function setReturnChartType(t) {
    state.returnChartType = t;
    document.querySelectorAll('#view-returns [data-ret-chart]').forEach(b =>
        b.classList.toggle('active', b.dataset.retChart === t));
    renderReturnChart();
}

function setReturnMetric(m) {
    // v1.41.84：累计金额 / 累计收益率也进主图，四个模式都归一到 white-list
    state.returnMetric = ['amount', 'rate', 'cumAmount', 'cumRate'].indexOf(m) >= 0 ? m : 'amount';
    // 收益率（单月或累计）没有"构成占比"可言，饼图无意义，退回折线（v1.42.0 默认折线）
    if (state.returnMetric !== 'amount' && state.returnChartType === 'pie') state.returnChartType = 'line';
    document.querySelectorAll('#retMetric [data-ret-metric]').forEach(b =>
        b.classList.toggle('active', b.dataset.retMetric === state.returnMetric));
    document.querySelectorAll('#view-returns [data-ret-chart]').forEach(b =>
        b.classList.toggle('active', b.dataset.retChart === state.returnChartType));
    renderReturnChart();
}

// v1.41.96：图彻底跟顶部时间走，删掉图内「按月/按年」开关。
//   月报 = 以所选月为中心、前后各两个月对比（折线不再是孤零零一个点）
//   年报 = 该年逐月
//   全部 = 按年汇总
function returnTrendBuckets() {
    const all = returnMonths();
    if (!all.length) return [];
    const info = returnPeriodInfo();
    const monthBucket = m => ({ key: m, label: m.replace('-', '年') + '月', months: [m] });
    if (info.period === 'all') {
        return returnYears().map(y => ({ key: y, label: `${y}年`, months: all.filter(m => m.slice(0, 4) === y) }));
    }
    if (info.period === 'year') {
        const y = String(info.year);
        return all.filter(m => m.slice(0, 4) === y).map(monthBucket);
    }
    // 月报：锚到选中月（没记录就锚到不晚于它的最后一个月），取前后各两个月
    const focus = info.month || all[all.length - 1];
    let idx = all.indexOf(focus);
    if (idx < 0) {
        idx = -1;
        for (let i = 0; i < all.length; i++) { if (all[i] <= focus) idx = i; else break; }
        if (idx < 0) idx = 0;
    }
    const lo = Math.max(0, idx - 2), hi = Math.min(all.length - 1, idx + 2);
    return all.slice(lo, hi + 1).map(monthBucket);
}

// 收益口径说明：一次性引导，关掉就不再打扰。
// 存独立键，不进 state.settings —— 那个会同步到别的设备，
// 一台设备上点掉，另一台就永远看不到这个提醒了。
const CALIBER_NOTE_KEY = 'bookkeeping_caliber_dismissed';
function renderCaliberNote() {
    const el = document.getElementById('caliberNote');
    if (!el) return;
    let off = false;
    try { off = localStorage.getItem(CALIBER_NOTE_KEY) === '1'; } catch (e) { /* 读不到就当没关过 */ }
    el.classList.toggle('hidden', off);
}
function dismissCaliberNote() {
    try { localStorage.setItem(CALIBER_NOTE_KEY, '1'); } catch (e) { /* 存不下也只是下次还显示 */ }
    renderCaliberNote();
    syncRetNoticeBar();   // v1.41.87：关掉一条后汇总条要跟着重数（条数变了 / 可能全没了）
}

// ---- v1.41.87：三条提醒收成一行折叠条 ----
// 三块提醒各自的显隐和文案一个字不改，这里只读它们的 hidden 来数条数、挑最要紧的那句。
// 展开状态放在容器 class 上，重渲染时保留，不会被 renderReturns 关掉。
function toggleRetNotices() {
    const box = document.getElementById('retNotices');
    if (!box) return;
    const open = box.classList.toggle('open');
    const body = document.getElementById('retNoticesBody');
    if (body) body.classList.toggle('hidden', !open);
    const btn = document.getElementById('retNoticesToggle');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}
function syncRetNoticeBar() {
    const box = document.getElementById('retNotices');
    if (!box) return;
    const warn = document.getElementById('retCheckWarn');
    const missing = document.getElementById('retMissingCard');
    const caliber = document.getElementById('caliberNote');
    // v1.41.95：口径那行（retScope）收进折叠区，但它是常驻说明、不算「提醒条数」，
    // 只在没有其它提醒时给一条中性入口文案，保证收进去后仍点得开。
    const scope = document.getElementById('retScope');
    const scopeShown = !!(scope && scope.textContent.trim());
    const shown = [warn, missing, caliber].filter(el => el && !el.classList.contains('hidden'));
    if (!shown.length && !scopeShown) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const hasWarn = warn && !warn.classList.contains('hidden');
    box.classList.toggle('has-warn', !!hasWarn);
    const text = document.getElementById('retNoticeText');
    if (text) {
        // 要紧的那条露一句原文，其余只报条数 —— 折叠后第一眼仍看得出轻重
        text.textContent = shown.length
            ? (hasWarn ? `收益和余额对不上 · ${shown.length} 条提醒，点开看`
                       : `有 ${shown.length} 条提醒要看，点开看`)
            : '口径说明，点开看';
    }
}

// ==================== 总资产变动 ====================
// v1.41.91：从收益页搬到资产负债页，时间跟随资产负债页的 月报 / 年报 / 全部。
// ⚠️ 月份形状必须与原来的 returnPeriodInfo 完全一致（month 单月 / year 当年 / all 全部），
// 否则 month 模式会把上月也算进来 → 投资收益、净入金都多算一个月。数据源换成余额月份。
function totalAssetChange() {
    const bInfo = balancePeriodInfo();
    const bMonths = balanceMonths();
    let months, title;
    if (bInfo.period === 'all') {
        months = bMonths.slice().sort();
        title = '全部';
    } else if (bInfo.period === 'year') {
        const y = state.balanceYear || new Date().getFullYear();
        months = bMonths.filter(m => m.slice(0, 4) === String(y));
        title = `${y}年`;
    } else {
        months = bInfo.month ? [bInfo.month] : [];
        title = bInfo.title;
    }
    const info = { period: bInfo.period, title, months };
    const member = state.balanceOwner;
    const assetAt = (m) => {
        if (!m) return null;
        const cat = balancesByCat(m, member);
        if (!Object.keys(cat).length) return null;
        return totalsFromCat(cat).asset;
    };
    const first = months[0] || null;
    const last = months[months.length - 1] || null;
    // 看"总"时，起点应该是"最早有余额记录的月份"本身 —— 余额可能比收益早好几个月，
    // 用最早有收益的月份当起点会把中间那段变化吞掉
    const balMs = balanceMonths();
    const openMonth = info.period === 'all'
        ? (balMs[0] || first)
        : previousMonthOf(first);
    const open = assetAt(openMonth);
    const close = assetAt(last);

    let flow = 0, flowKnown = false;
    state.returns.forEach(r => {
        if (!r.month || months.indexOf(r.month) < 0) return;
        if (member !== 'all' && r.member !== member) return;
        if (r.flow === undefined || r.flow === null || r.flow === '') return;
        flow += Number(r.flow) || 0; flowKnown = true;
    });
    const profit = months.length ? returnSummary(months, member).total : 0;
    const delta = (open === null || close === null) ? null : close - open;
    // 剩下那截主要是日常收支和非投资账户的变动，不是"算错了"
    const other = delta === null ? null : delta - flow - profit;
    return { info, months, openMonth, open, close, flow, flowKnown, profit, delta, other };
}

function setTacTab(t) {
    state.tacTab = t === 'trend' ? 'trend' : 'stats';
    document.querySelectorAll('#tacTabs [data-tac-tab]').forEach(b =>
        b.classList.toggle('active', b.dataset.tacTab === state.tacTab));
    renderAssetChange();
}

function renderAssetChange() {
    const card = document.getElementById('tacCard');
    if (!card) return;
    const t = totalAssetChange();
    if (!t.months.length) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');
    document.getElementById('tacPeriodLabel').textContent = `（${t.info.title}）`;

    const stats = document.getElementById('tacStats');
    const trendBox = document.querySelector('#tacCard .tac-trend');
    const showTrend = state.tacTab === 'trend';
    stats.classList.toggle('hidden', showTrend);
    trendBox.classList.toggle('hidden', !showTrend);

    const mLabel = m => m ? m.replace('-', '年') + '月' : '—';
    const signed = v => maskMoneySigned(v);
    const tiles = [
        { k: '期初总资产', v: t.open, sub: t.open === null ? `${mLabel(t.openMonth)}未记余额` : mLabel(t.openMonth), plain: true },
        { k: '净入金', v: t.flowKnown ? t.flow : null, sub: t.flowKnown ? '转入 − 转出（投资账户）' : '未录入' },
        { k: '投资收益', v: t.profit, sub: '区间内各账户合计' },
        { k: '其他资产变动', v: t.other, sub: '日常收支 / 还贷款 / 非投资账户' },
        { k: '期末总资产', v: t.close, sub: mLabel(t.months[t.months.length - 1]), plain: true },
    ];
    let html = tiles.map(tile => {
        const cls = tile.plain ? '' : (((tile.v || 0) > 0) ? ' up' : (((tile.v || 0) < 0) ? ' down' : ''));
        const val = (tile.v === null || tile.v === undefined)
            ? '<span class="tac-na">—</span>'
            : (tile.plain ? _esc(maskMoney(tile.v)) : _esc(signed(tile.v)));
        return `<div class="tac-tile${cls}"><span class="tt-k">${_esc(tile.k)}</span>`
            + `<span class="tt-v">${val}</span><span class="tt-s">${_esc(tile.sub)}</span></div>`;
    }).join('');
    const dCls = (t.delta || 0) > 0 ? ' up' : ((t.delta || 0) < 0 ? ' down' : '');
    html += `<div class="tac-tile total${dCls}"><span class="tt-k">总资产变动</span>`
        + `<span class="tt-v">${t.delta === null ? '<span class="tac-na">—</span>' : _esc(signed(t.delta))}</span>`
        + `<span class="tt-s">${t.delta !== null && t.open ? (t.delta / t.open * 100).toFixed(2) + '%' : ''}</span></div>`;
    stats.innerHTML = html;

    // ---- v1.39.78：净资产变动归因拆解（投入 / 收益 / 其他 三列并排）----
    // 为什么要有这个：原来「净入金 / 投资收益 / 其他资产变动」是混在 6 个瓦片里纵向排的，
    // 一眼看不出"总资产涨了 10 万里，多少是我自己存进去的、多少是市场涨的"。
    // 现在把三项单独拎出来并排成三列，各带一条占比条 —— 一眼就看清归因。
    // 口径与 Wealthfolio / nett.money 一致：把净资产变动拆成「新增储蓄 / 市场涨跌 / 其余」。
    // ⚠️ 只读展示：这三项本来就算好的（other = delta − flow − profit），软件不替用户写任何数。
    const attrBox = document.getElementById('tacAttr');
    if (attrBox) {
        if (t.delta === null) {
            attrBox.classList.add('hidden');
            attrBox.innerHTML = '';
        } else {
            attrBox.classList.remove('hidden');
            const items = [
                { k: '投入', v: t.flowKnown ? t.flow : null, sub: '自己存进去的钱', cls: 'attr-in' },
                { k: '收益', v: t.profit, sub: '市场涨跌赚的', cls: 'attr-earn' },
                { k: '其他', v: t.other, sub: '日常收支 / 还款 / 非投资账户', cls: 'attr-other' },
            ];
            // 占比：以「总变动」的绝对值为分母。变动很小或为 0 时不显示比例（算出来没意义）。
            const base = Math.abs(t.delta);
            const pctOf = (v) => (base > 0 && v !== null && v !== undefined && isFinite(v))
                ? Math.round(Math.abs(v) / base * 100) : null;
            const maxAbs = Math.max(...items.map(i => Math.abs(Number(i.v) || 0)), 1);
            attrBox.innerHTML = `
                <div class="tac-attr-head">总资产变动 ${t.delta >= 0 ? '怎么来的' : '怎么没的'}</div>
                <div class="tac-attr-row">
                    ${items.map(it => {
                        const na = it.v === null || it.v === undefined;
                        const val = na ? '<span class="tac-na">未录入</span>' : _esc(signed(it.v));
                        const p = pctOf(it.v);
                        const w = na ? 0 : Math.max(3, Math.round(Math.abs(Number(it.v) || 0) / maxAbs * 100));
                        const dir = na ? '' : ((it.v > 0) ? ' attr-up' : ((it.v < 0) ? ' attr-down' : ''));
                        return `<div class="tac-attr-col ${it.cls}${dir}">
                            <div class="ta-k">${_esc(it.k)}</div>
                            <div class="ta-v">${val}</div>
                            <div class="ta-bar"><i style="width:${w}%"></i></div>
                            <div class="ta-s">${p === null ? _esc(it.sub) : `占 ${p}% · ${_esc(it.sub)}`}</div>
                        </div>`;
                    }).join('')}
                </div>`;
        }
    }

    const note = document.getElementById('tacNote');
    note.innerHTML = (t.open === null
        ? `<i class="fa-solid fa-circle-info"></i> ${_esc(mLabel(t.openMonth))} 没记余额，期初取不到，"其他资产变动"也就算不出来 —— 补上那个月的余额这里才完整。`
        : `<i class="fa-solid fa-circle-info"></i> "其他资产变动" = 期末 − 期初 − 净入金 − 投资收益。`
          + `它通常不等于 0，因为总资产里还包含：日常收支让现金 / 储蓄卡增减、`
          + `<b>还房贷或信用卡</b>（现金减少但净资产不变，所以只体现在这里）、以及没录到收益的账户变动。`
          + `想看扣掉负债后的口径，看左边并排的「净资产变动」，那里的"待核对"才是严格对账。`)
        + `<span class="tac-note-line">「变动趋势」是三条线，都从起点 0 起：蓝＝家底一共涨了多少（总资产口径），橙＝其中投资赚的，灰＝其他（你自己挣来存进去的钱）。橙 + 灰 正好 = 蓝，三条共用一把尺子 —— 一眼看出涨的钱里多少是钱生钱、多少是自己弄来的。</span>`;

    if (showTrend) renderTacChart(t);
}

function renderTacChart(t) {
    const canvas = document.getElementById('tacChart');
    if (!canvas) return;
    bindChartTouchGuard(canvas);
    const draw = () => {
        // v1.41.91：这张图搬到资产负债页了，遮罩拨回 balance 页状态（原为 returns）
        const mm = chartMaskFor('balance');
        const member = state.balanceOwner;
        // 起点那个月也画进去，才看得出"从哪儿变到哪儿"
        const keys = (t.openMonth && t.months.indexOf(t.openMonth) < 0)
            ? [t.openMonth].concat(t.months) : t.months.slice();
        const series = keys.map(m => {
            const cat = balancesByCat(m, member);
            return Object.keys(cat).length ? Math.round(totalsFromCat(cat).asset * 100) / 100 : null;
        });
        // ---- v1.41.89：三条独立线，都从起点 0 起、共用一根 y 轴 ----
        // 蓝＝总资产累计变动（家底一共涨了多少）；橙＝累计投资收益；灰＝其他＝家底涨的 − 投资赚的。
        // 「其他」含用户自己存进去 / 投进去的钱（净入金本就属其他收入），故这里不再单独减 flow：
        // 填不填净入金都不影响这三条线，橙 + 灰恒等于蓝。总资产口径保持不变（不换净资产）。
        const monthSet = new Set(t.months);
        const base = series[0];
        let accProfit = 0;
        const totalCum = [], profitCum = [], otherCum = [];
        keys.forEach((m, i) => {
            if (i === 0) { totalCum.push(0); profitCum.push(0); otherCum.push(0); return; }
            if (monthSet.has(m)) accProfit += returnSummary([m], member).total;
            const cur = (base === null || series[i] === null) ? null
                : Math.round((series[i] - base) * 100) / 100;
            totalCum.push(cur);
            profitCum.push(Math.round(accProfit * 100) / 100);
            otherCum.push(cur === null ? null : Math.round((cur - accProfit) * 100) / 100);
        });
        const empty = document.getElementById('tacChartEmpty');
        if (series.filter(v => v !== null).length < 2) {
            if (empty) { empty.textContent = '这段时间只有不到两个月记了余额，看不出趋势'; empty.classList.remove('hidden'); }
            if (charts.assetChange) { charts.assetChange.destroy(); charts.assetChange = null; }
            return;
        }
        if (empty) empty.classList.add('hidden');
        if (charts.assetChange) { charts.assetChange.destroy(); charts.assetChange = null; }
        const palette = chartPalette();
        const wan = (v) => (Math.abs(v) >= 10000 ? (v / 10000).toFixed(1) + '万' : v);
        charts.assetChange = new Chart(canvas.getContext('2d'), {
            type: 'line',
            data: {
                labels: keys.map(m => m.replace('-', '年') + '月'),
                // 三条独立线：一根 y 轴，实线/虚线/点线区分（不只靠颜色）；橙 + 灰恒等于蓝
                datasets: [
                    { label: '家底涨了', data: totalCum, yAxisID: 'y',
                      borderColor: '#0a84ff', backgroundColor: 'rgba(10,132,255,0.08)',
                      borderWidth: 2.5, fill: false, tension: 0.3, spanGaps: true,
                      pointRadius: 0, pointHoverRadius: 5, pointBackgroundColor: '#0a84ff' },
                    { label: '投资赚的', data: profitCum, yAxisID: 'y',
                      borderColor: '#ff9f0a', backgroundColor: 'rgba(255,159,10,0.08)',
                      borderWidth: 2, borderDash: [6, 3], fill: false, tension: 0.3, spanGaps: true,
                      pointRadius: 0, pointHoverRadius: 5, pointBackgroundColor: '#ff9f0a' },
                    { label: '其他', data: otherCum, yAxisID: 'y',
                      borderColor: '#8e8e93', backgroundColor: 'rgba(142,142,147,0.08)',
                      borderWidth: 2, borderDash: [2, 3], fill: false, tension: 0.3, spanGaps: true,
                      pointRadius: 0, pointHoverRadius: 5, pointBackgroundColor: '#8e8e93' },
                ],
            },
            // 竖线准星 + 左右移动读数：三条线各报自己的累计值
            plugins: [chartCrosshairPlugin(entries => {
                const parts = [];
                entries.forEach(e => {
                    if (e.raw === null || e.raw === undefined) return;
                    parts.push(`${e.datasetLabel} ${mm(e.raw)}`);
                });
                if (!parts.length) return '';
                return `${entries[0].label}  ${parts.join(' · ')}`;
            })],
            options: {
                ...chartReadOptions(),
                responsive: true, maintainAspectRatio: false,
                plugins: {
                    legend: { display: true, position: 'bottom', labels: { color: palette.text, boxWidth: 12, font: { size: 10 } } },
                    tooltip: { callbacks: { label: (c) => {
                        if (c.raw === null || c.raw === undefined) return `${c.dataset.label}: 该月未记余额`;
                        return `${c.dataset.label}: ${mm(c.raw)}`;
                    } } },
                },
                scales: {
                    x: { grid: { display: false }, ticks: { color: palette.text, font: { size: 10 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } },
                    y: { position: 'left', grid: { color: palette.grid }, ticks: { color: palette.text, font: { size: 10 }, callback: wan } },
                },
            },
        });
    };
    if (typeof Chart === 'undefined') { loadChartLib().then(draw).catch(() => {}); return; }
    draw();
}

function renderReturns() {
    if (!document.getElementById('view-returns')) return;
    moneyVisible = state.moneyVisibleByPage['returns'];  // 每页独立的眼睛：先按本页状态设定遮罩开关
    renderReturnSelectors();
    renderCaliberNote();
    renderReturnCalendar();

    const info = returnPeriodInfo();

    // ---- 顶部四张卡：金额在上、同一区间的收益率在下；口径挪到卡片行下面 ----
    renderReturnSummary(info);
    renderReturnScope(info);

    renderReturnChart();
    renderReturnBreakdown(info);
    renderReturnMonthly();
    renderReturnMemberBar();
    renderReturnMissing(info);
    syncRetNoticeBar();   // v1.41.87：三块都渲染完了再数条数、定轻重
    updateReturnToggleStates();
}

// ==================== 投资收益顶部四张卡（金额 + 同区间收益率）====================
// 一张卡里"上面金额、下面同一区间的收益率"，四张卡随时间档换一套指标：
//   月报 = 本月 / 上月 / 当年 / 累计
//   年报 = 当年 / 上一年 / 当年月均 / 累计
//   总   = 月均 / 最新一个月 / 最后有记录的这一年 / 累计
// 这么挑是为了不出现两张一模一样的卡（以前年报下第 1、3 张都叫"本年收益"），
// 也不出现常年空白的卡（以前总览下"上月收益"没有上一期，一直是"—"）。
function renderReturnSummary(info) {
    const box = document.getElementById('retSummary');
    if (!box) return;
    const monthsAll = returnMonths();
    const nowYear = new Date().getFullYear();
    const viewYear = Number(info.selYear || info.year || nowYear);
    const monthsOf = y => monthsAll.filter(m => Number(m.slice(0, 4)) === Number(y));
    const sumOf = list => returnSummary(list).total;
    const namesOf = ids => ids.map(id => (accountById(id) || {}).name).filter(Boolean).join('、');
    // 月均收益率 = 累计率开 n 次方（几何平均）。不做年化折算，那只会把人吓一跳。
    const avgRateOf = list => {
        const c = portfolioCumulative(list);
        return c.cumulative !== null && c.months > 0 ? Math.pow(1 + c.cumulative, 1 / c.months) - 1 : null;
    };
    const ymd = m => m ? Number(m.slice(0, 4)) + '年' + Number(m.slice(5, 7)) + '月' : '';

    // 本月（月报是选中的那个月，总览是最后一个有记录的月）
    const mKey = info.month || monthsAll[monthsAll.length - 1] || null;
    const mStat = mKey ? portfolioMonthStats(mKey) : { rate: null, reason: 'no-account', unknown: [], missingClosing: [], base: 0, flowKnown: false, flow: 0 };
    const NO_RATE = {
        'no-account': '还没有归类为稳健理财 / 长期投资的账户',
        'no-capital': '本金未知：这些账户缺上月余额、也没填净入金，先去「资产负债」补上',
        'no-closing': '本金未知：这个月没填月末余额（清仓了就记一笔 0），去「资产负债」补上就能算',
        'no-profit': '这个月没有收益记录',
        'zero-opening': '上月余额记的是 0，本月进来的钱算新入金：填一下「净入金」才能算准',
        'zero-base': '本金为 0，算不出比率',
    };
    let monthHint;
    if (!mKey) monthHint = '还没有收益记录';
    else if (mStat.rate === null) monthHint = NO_RATE[mStat.reason] || '暂时算不出收益率';
    else if (mStat.unknown.length) monthHint = `本金 ${maskMoney(mStat.base)} · 未计入 ${namesOf(mStat.unknown)}（缺上月余额）`;
    else if (mStat.flowKnown) monthHint = `本金 ${maskMoney(mStat.base)} · 含净入金 ${maskMoney(mStat.flow)}`;
    else monthHint = `平均本金 ${maskMoney(mStat.base)} · 未录入金（近似）`;
    const monthCard = {
        label: mKey ? `${ymd(mKey)} 收益` : '本月收益',
        amount: mKey ? sumOf([mKey]) : null, rate: mStat.rate,
        amountId: 'retMonthAmount', rateId: 'retMonthRate', hintId: 'retMonthHint', hint: monthHint,
    };

    // v1.41.98：三张卡按"会变的在左、不变参照在右"重排——
    //   卡1 = 随顶部档位变的主指标（月报=本月收益 / 年报=今年月均 / 全部=月均收益）
    //   卡2 = 当前档的区间累计（月报=今年到本月 / 年报=今年全年 / 全部=今年收益）
    //   卡3 = 投资以来累计，固定不动，三档位置/口径/数值完全一致，用 retTotalAmount 锁定
    const cumAll = portfolioCumulative(monthsAll);
    const annual = (cumAll.cumulative !== null && cumAll.months > 0 && 1 + cumAll.cumulative > 0)
        ? Math.pow(1 + cumAll.cumulative, 12 / cumAll.months) - 1 : null;
    // 卡3：固定参照。年化是跨区间指标，只在这张"投资以来"上出现。
    const lifetimeCard = {
        label: '投资以来累计',
        big: monthsAll.length ? maskMoney(sumOf(monthsAll)) : '—',
        bigCls: rateClsOf(sumOf(monthsAll)),
        sub: cumAll.cumulative === null ? '还算不出' : pctText(cumAll.cumulative),
        subCls: rateClsOf(cumAll.cumulative),
        amountId: 'retTotalAmount', rateId: 'retTotalRate', hintId: 'retMonthsHint',
        hint: cumAll.cumulative === null
            ? (monthsAll.length ? '本金未知的月份跳过了，算不出累计率' : '还没有收益记录')
            : (cumAll.months >= 12 ? `年化 ${pctText(annual)} · 共 ${cumAll.months} 个月有记录`
                : (cumAll.months ? `年化 ${pctText(annual)} · 只有 ${cumAll.months} 个月，折算波动大` : '还没有收益记录')),
    };

    // 卡2（月报/年报）：今年累计 —— 只看所选年份，月报到所选月为止。
    const isAll = info.period === 'all';
    const uptoMonth = info.period === 'month' && info.month ? info.month : null;
    const scopeMonths = monthsAll.filter(m => Number(m.slice(0, 4)) === viewYear && (!uptoMonth || m <= uptoMonth));
    const cumScope = portfolioCumulative(scopeMonths);
    const scopeCard = {
        label: `${viewYear} 年累计`,
        big: scopeMonths.length ? maskMoney(sumOf(scopeMonths)) : '—',
        bigCls: rateClsOf(sumOf(scopeMonths)),
        sub: cumScope.cumulative === null ? '还算不出' : pctText(cumScope.cumulative),
        subCls: rateClsOf(cumScope.cumulative),
        amountId: 'retScopeAmount', rateId: 'retScopeRate', hintId: 'retScopeHint',
        hint: cumScope.cumulative === null
            ? (scopeMonths.length ? '本金未知的月份跳过了，算不出累计率' : '还没有收益记录')
            : `${viewYear} 年 ${cumScope.months} 个月连乘${uptoMonth ? ` · 至 ${ymd(uptoMonth)}` : ''}`,
    };

    const yMonths = monthsOf(viewYear);
    const yCum = portfolioCumulative(yMonths);
    const yearCard = {
        label: `${viewYear} 年收益`,
        amount: sumOf(yMonths), rate: yCum.cumulative,
        amountId: 'retYearAmount', rateId: 'retYearRate', hintId: 'retYearHint',
        hint: yCum.months ? `${yCum.months} 个月连乘${viewYear === nowYear ? '（至今）' : ''}`
            : (yMonths.length ? '这些月份本金未知（缺上月或月末余额），算不出率' : '这一年没有记录'),
    };

    const avgList = info.period === 'year' ? yMonths : monthsAll;
    const avgCum = portfolioCumulative(avgList);
    const avgCard = {
        label: info.period === 'year' ? `${viewYear} 年月均` : '月均收益',
        amount: avgList.length ? Math.round(sumOf(avgList) / avgList.length * 100) / 100 : 0,
        rate: avgRateOf(avgList),
        amountId: 'retAvgAmount', rateId: 'retAvgRate', hintId: 'retAvgHint',
        hint: avgList.length ? `按 ${avgList.length} 个月平均${avgCum.months < avgList.length ? `（${avgCum.months} 个月能算出率）` : ''}`
            : '还没有收益记录',
    };

    // v1.41.98：卡1随档位变、卡3恒为投资以来累计；全部档卡2用"今年收益"避免与固定卡撞车。
    const slots = info.period === 'year' ? [avgCard, scopeCard, lifetimeCard]
        : info.period === 'all' ? [avgCard, yearCard, lifetimeCard]
            : [monthCard, scopeCard, lifetimeCard];

    // 卡上不再写"XX收益率"：百分数跟在金额后面一眼就懂，省下来的一行留给小字说明
    box.innerHTML = slots.map(c => {
        const big = c.big !== undefined ? c.big
            : (c.amount === null || c.amount === undefined ? '—' : maskMoney(c.amount));
        const bigCls = c.big !== undefined ? (c.bigCls || '') : rateClsOf(c.amount);
        const small = c.sub !== undefined ? c.sub : pctText(c.rate);
        const smallCls = c.sub !== undefined ? (c.subCls || '') : rateClsOf(c.rate);
        return `<div class="report-card ret-sum-card">
            <div class="report-card-top"><span class="report-label">${_esc(c.label)}</span></div>
            <div class="ret-card-line">
                <span class="report-value${bigCls}" id="${c.amountId}">${_esc(big)}</span>
                <b class="rcr-v${smallCls}" id="${c.rateId}">${_esc(small)}</b>
            </div>
            <div class="bal-asof" id="${c.hintId}">${_esc(c.hint || '')}</div>
        </div>`;
    }).join('');
}

// 涨/跌用 .income / .expense 表意，具体红绿由投资收益页的配色规则决定
function rateClsOf(v) {
    return (v === null || v === undefined) ? '' : (v > 0 ? ' income' : (v < 0 ? ' expense' : ''));
}

// ---- 口径：卡片行下面的一行小字，默认只露账户名单，「详情」里放排除项和开关 ----
function renderReturnScope(info) {
    const box = document.getElementById('retScope');
    if (!box) return;
    const ids = investmentAccountIds();
    const incCash = !!(state.settings && state.settings.returnIncludeCash);
    const incFixed = !!(state.settings && state.settings.returnIncludeFixed);
    const names = ids.map(id => (accountById(id) || {}).name).filter(Boolean);
    const mKey = info.month || returnMonths()[returnMonths().length - 1] || null;
    const cur = mKey ? portfolioMonthStats(mKey) : { unknown: [], missingClosing: [] };
    const missing = (cur.unknown || []).map(id => (accountById(id) || {}).name).filter(Boolean);
    const outFixed = state.accounts.filter(a => a.kind === 'asset' && a.group === '固定资产'
        && (incCash ? ['steady', 'growth', 'cash'] : ['steady', 'growth']).includes(a.bucket)
        && !ids.includes(a.id)).map(a => a.name);
    const prevM = mKey ? previousMonthOf(mKey) : null;
    // v1.41.60：缺本月期末余额时别再引导去补上月（上月本来就有数），要打开的是当月。
    const lackClosing = (cur.missingClosing || []).length > 0;
    const targetM = lackClosing ? mKey : prevM;
    const open = !!state.returnScopeOpen;

    const manual = (state.settings || {}).returnAccountMode === 'manual';
    // 本金未知的账户是这一屏里唯一需要用户动手补的，所以留在折叠外面，不藏进详情
    const warnTxt = missing.length
        ? ` · <span class="rsl-warn">${_esc(missing.join('、'))} 本金未知，`
            + `<button class="link-btn" id="retGoBalance">去记 ${_esc(targetM ? targetM.replace('-', '年') + '月' : '')} 余额</button></span>`
        : '';
    const ruleTxt = manual
        ? `手动挑选 <b>${names.length}</b> 个账户`
        : `只统计<b>稳健理财 / 长期投资</b>${incCash ? ' + 活钱' : ''}${incFixed ? ' + 固定资产' : ''}`;
    const head = `<span class="rsl-tag">口径</span>`
        + `<span class="rsl-text" id="retScopeNote">${ruleTxt}：`
        + `${_esc(names.join('、') || '（还没有投资账户，去「四笔钱」归类）')}${warnTxt}</span>`;
    const toggles = `<span class="rsl-actions">`
        + `<button class="link-btn" id="retScopeOpen">调整</button>`
        + (manual ? '' : `<button class="link-btn" id="retScopeCash">${incCash ? '不含活钱' : '把活钱也算进来'}</button>`)
        + (!manual && (outFixed.length || incFixed) ? `<button class="link-btn" id="retScopeFixed">${incFixed ? '不含房产车辆' : '房产车辆也算进来'}</button>` : '')
        + `<button class="link-btn rsl-more" id="retScopeMore">${open ? '收起' : '详情'}</button>`
        + `</span>`;
    const detail = open
        ? `<div class="rsl-detail">`
            + (outFixed.length ? `<div class="ret-excluded">已排除固定资产：${_esc(outFixed.join('、'))}（市值大、一般不录收益）</div>` : '')
            + (missing.length ? `<div class="ret-excluded">上面标了"本金未知"的账户，${lackClosing
                    ? '本月月末余额没填（清仓归零也要记一笔 0，只删掉那一格不算数）'
                    : `缺 ${_esc(prevM ? prevM.replace('-', '年') + '月' : '上月')} 的余额`}，`
                + `本月只能算收益金额、算不出收益率。</div>` : '')
            + `<div class="ret-excluded">收益率只按"能算出本金"的月份逐月连乘（时间加权），本金未知的月份会被跳过，不会当成 0% 拖低结果；按月看那个月会留空，按年会跳过它，所以换个档位看着像"又好了"。</div>`
            + `</div>`
        : '';
    box.innerHTML = `<div class="rsl-head">${head}${toggles}</div>${detail}`;

    const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    bind('retScopeMore', () => { state.returnScopeOpen = !state.returnScopeOpen; saveState(); renderReturns(); });
    bind('retScopeOpen', () => openReturnScope());
    bind('retGoBalance', () => { switchView('balance'); openBalanceModal(targetM); });
    bind('retScopeCash', () => { state.settings.returnIncludeCash = !state.settings.returnIncludeCash; saveState(); renderReturns(); });
    bind('retScopeFixed', () => { state.settings.returnIncludeFixed = !state.settings.returnIncludeFixed; saveState(); renderReturns(); });

    // 本月录的收益和"期末−期初−净入金"对不上时，当场说一声
    const warn = document.getElementById('retCheckWarn');
    if (warn) {
        if (cur.check) {
            warn.classList.remove('hidden');
            warn.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i> `
                + `这个月对不上：你录的收益是 <b>${maskMoney(cur.profit)}</b>，`
                + `但按「期末 ${maskMoney(cur.v1)} − 期初 ${maskMoney(cur.v0)} − 净入金 ${maskMoney(cur.flow)}」`
                + `应该是 <b>${maskMoney(cur.check.implied)}</b>，差 <b>${maskMoney(cur.check.gap)}</b>。`
                + `可能是余额或收益记错了。`;
        } else {
            warn.classList.add('hidden'); warn.innerHTML = '';
        }
    }
}
function updateReturnToggleStates() {
    document.querySelectorAll('#view-returns [data-ret-chart]').forEach(b =>
        b.classList.toggle('active', b.dataset.retChart === state.returnChartType));
}

function returnShowEmpty(msg) {
    const empty = document.getElementById('returnChartEmpty');
    const canvas = document.getElementById('returnChart');
    if (empty) { empty.textContent = msg; empty.classList.remove('hidden'); }
    if (canvas) canvas.parentElement.classList.add('hidden');
    if (charts.returns) { charts.returns.destroy(); charts.returns = null; }
}

function returnHideEmpty() {
    const empty = document.getElementById('returnChartEmpty');
    const canvas = document.getElementById('returnChart');
    if (empty) empty.classList.add('hidden');
    if (canvas) canvas.parentElement.classList.remove('hidden');
}

function renderReturnChart() {
    const info = returnPeriodInfo();
    const chartType = state.returnChartType;
    // 收益率 / 累计额 / 累计率都没有"单期构成占比"可言，饼图在这三个模式下收起
    const pieBtn = document.querySelector('#view-returns [data-ret-chart="pie"]');
    if (pieBtn) pieBtn.classList.toggle('hidden', state.returnMetric !== 'amount');

    if (!returnMonths().length) {
        returnShowEmpty('还没有记录过收益，点右上角「记月度盘点」开始');
        return;
    }
    const token = ++returnRenderToken;
    requestAnimationFrame(() => {
        if (token !== returnRenderToken) return;
        chartMaskFor('returns');
        const ctx = document.getElementById('returnChart');
        if (!ctx) return;
        bindChartTouchGuard(ctx);
        if (chartType === 'pie') renderReturnPie(ctx, info);
        else renderReturnTrend(ctx, chartType);
    });
}

function renderReturnTrend(ctx, chartType) {
    if (typeof Chart === 'undefined') { loadChartLib().then(() => renderReturnTrend(ctx, chartType)).catch(() => {}); return; }
    if (charts.returns) { charts.returns.destroy(); charts.returns = null; }
    const buckets = returnTrendBuckets();
    const metric = state.returnMetric;
    const rate = metric === 'rate' || metric === 'cumRate';
    const cumulative = metric === 'cumAmount' || metric === 'cumRate';
    const metricName = metric === 'cumAmount' ? '累计金额' : metric === 'cumRate' ? '累计收益率' : rate ? '收益率' : '收益';
    // v1.41.97 累计口径：累计跟顶部时间档走——选了 2026 年就只看 2026 年的累计，
    // 不再把 2025 及更早的老账背进来。用一个统一的"累计起点月"驱动：
    //   全部 = 最早那个月（投资以来）；年报/月报 = 所选年份的 1 月（今年累计，月报到所选月为止）。
    // 起点之前的桶返回 null（不画点），折线自然从所选年份 1 月起步。
    // 金额用 returnSummary、累计率用 portfolioCumulative（本金未知月份内部跳过，不当 0%）。
    const allMonths = returnMonths();
    const info = returnPeriodInfo();
    const scopeStart = info.period === 'all'
        ? (allMonths[0] || '')
        : `${String(info.year || info.selYear || (info.month ? info.month.slice(0, 4) : '')).padStart(4, '0')}-01`;
    const values = buckets.map(b => {
        const bucketAmount = returnSummary(b.months).total;
        if (!cumulative) {
            if (!rate) return Math.round(bucketAmount * 100) / 100;
            if (b.months.length === 1) return portfolioMonthStats(b.months[0]).rate;
            return portfolioCumulative(b.months).cumulative;
        }
        const upto = b.months[b.months.length - 1];
        if (upto < scopeStart) return null;   // 所选年份之前的桶不参与今年累计
        const soFar = allMonths.filter(m => m >= scopeStart && m <= upto);
        if (metric === 'cumAmount') return Math.round(returnSummary(soFar).total * 100) / 100;
        return portfolioCumulative(soFar).cumulative;
    });
    // 百分比数值（null = 本金未知，留空不画）
    const plotted = values.map(v => (v === null || v === undefined) ? null : (rate ? Math.round(v * 10000) / 100 : v));
    const palette = chartPalette();
    if (!buckets.length) { returnShowEmpty('该期间没有收益记录'); return; }
    returnHideEmpty();
    if (rate && plotted.every(v => v === null)) {
        returnShowEmpty('这些月份本金未知：缺上月余额或当月月末余额（清仓请记 0），算不出收益率');
        return;
    }
    // 投资收益按 A 股习惯配色：盈利红、亏损绿
    const accent = plotted.map(v => v === null ? '#c7c7cc' : (v < 0 ? '#34c759' : '#ff3b30'));

    charts.returns = new Chart(ctx, {
        type: chartType,
        data: {
            labels: buckets.map(b => b.label),
            datasets: [{
                label: metricName,
                data: plotted,
                borderColor: '#ff3b30',
                backgroundColor: chartType === 'line' ? 'rgba(255,59,48,0.12)' : accent,
                borderWidth: chartType === 'line' ? 2 : 0,
                fill: chartType === 'line',
                tension: 0.3,
                pointRadius: buckets.length > 24 ? 0 : 3,
                pointHoverRadius: 6,
                pointBackgroundColor: '#ff3b30',
                borderRadius: 5,
                maxBarThickness: 40,
            }],
        },
        // 竖线准星 + 左右移动读数（v1.39.77）
        plugins: [chartCrosshairPlugin(entries => {
            const e0 = entries[0];
            if (!e0) return '';
            if (e0.raw === null || e0.raw === undefined) return `${e0.label}  本金未知，算不出收益率`;
            return rate
                ? `${e0.label}  ${metricName} ${e0.raw.toFixed(2)}%`
                : `${e0.label}  ${metricName} ${maskMoney(e0.raw)}`;
        })],
        options: {
            ...chartReadOptions(),
            responsive: true,
            maintainAspectRatio: false,
            onClick: (evt, elements) => {
                if (chartClickWasDrag(ctx)) return;
                if (!elements || !elements.length) return;
                const b = returnTrendBuckets()[elements[0].index];
                if (b) openReturnDetailForPeriod(b.months, b.label);
            },
            onHover: (evt, elements) => {
                const target = evt.native && evt.native.target;
                if (target) target.style.cursor = (elements && elements.length) ? 'pointer' : 'default';
            },
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: (c) => c.raw === null || c.raw === undefined
                    ? '本金未知，算不出收益率'
                    : (rate ? `${metricName}: ${c.raw.toFixed(2)}%` : `${metricName}: ${maskMoney(c.raw)}`) } },
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { color: palette.text, font: { size: 10, family: '-apple-system' }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 },
                },
                y: {
                    grid: { color: palette.grid },
                    ticks: { color: palette.text, font: { size: 10 }, callback: (v) => rate ? (v + '%') : (Math.abs(v) >= 10000 ? (v / 10000).toFixed(1) + '万' : v) },
                },
            },
        },
    });
}

function renderReturnPie(ctx, info) {
    if (typeof Chart === 'undefined') { loadChartLib().then(() => renderReturnPie(ctx, info)).catch(() => {}); return; }
    if (charts.returns) { charts.returns.destroy(); charts.returns = null; }
    const { byAccount } = returnSummary(info.months);
    const rows = returnAccountsWith(byAccount).map(a => ({
        id: a.id, name: a.name, color: a.color, amount: byAccount[a.id] || 0,
    })).filter(r => r.amount !== 0).map(r => ({ ...r, signed: Math.abs(r.amount) }));
    if (!rows.length) { returnShowEmpty('该期没有可统计的收益数据'); return; }
    rows.sort((x, y) => y.signed - x.signed);
    const entries = topPieEntries(rows);
    const gross = entries.reduce((s, e) => s + e.signed, 0);
    const net = entries.reduce((s, e) => s + e.amount, 0);
    returnHideEmpty();

    charts.returns = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: entries.map(e => e.name || accountById(e.id)?.name || '未知'),
            datasets: [{
                data: entries.map(e => e.signed),
                // 投资收益按 A 股习惯：盈利红、亏损绿
                backgroundColor: entries.map(e => e.id === '__others__' ? PIE_OTHERS_COLOR : (e.amount < 0 ? '#34c759' : (e.color || '#ff3b30'))),
                borderWidth: 0, hoverOffset: 10,
                radius: (ctx.parentElement ? ctx.parentElement.clientWidth : 999) < 520 ? '68%' : '100%',
            }],
        },
        plugins: [pieLabelPlugin, doughnutTotalPlugin],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '52%',
            layout: { padding: { left: 28, right: 28, top: 10, bottom: 10 } },
            onClick: (evt, elements) => {
                if (!elements || !elements.length) return;
                const e = entries[elements[0].index];
                if (!e) return;
                // 被合并进「其他」的那几账户没有单一账户可开，退回到这一期的明细，
                // 否则点上去什么反应都没有，看着就像"记了但查不到"。
                if (e.ids && e.ids.length === 1) openReturnHistoryForAccount(e.ids[0], e.name);
                else openReturnDetailForPeriod(info.months, info.title);
            },
            onHover: (evt, elements) => {
                const target = evt.native && evt.native.target;
                if (target) target.style.cursor = (elements && elements.length) ? 'pointer' : 'default';
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (c) => {
                            const e = entries[c.dataIndex];
                            const pct = gross ? ((c.raw / gross) * 100).toFixed(1) : '0.0';
                            return `${c.label}: ${maskMoney(e ? e.amount : c.raw)} (${pct}%)`;
                        },
                    },
                },
            },
        },
    });
    charts.returns.$centerText = { label: '', value: '' };
}

// ==================== v1.42.13：按资产种类统计（与按账户口径并列） ====================
// 用户诉求：一个账户里混着活期/货基/股基/股票/债券/黄金，按账户算收益率时本钱被现金类摊薄，
// 想只把"真正投资的那几类"算进本钱。老口径（investmentAccountIds / portfolioMonthStats）一行不动。
// 用用户自己在「资产归类」里打的 balClassTags 标签挑类别，软件不替他判断哪类算投资。
let retBreakdownMode = 'account';   // 临时展示态，不落盘不进同步（同 fcCaliber）

function setReturnBreakdownMode(m) {
    retBreakdownMode = m === 'cat' ? 'cat' : 'account';
    document.querySelectorAll('#retBreakdownMode [data-ret-breakdown]').forEach(b =>
        b.classList.toggle('active', b.dataset.retBreakdown === retBreakdownMode));
    renderReturnBreakdown(returnPeriodInfo());
}

// 算进本钱的资产类别：用户自己标的「长期投资 / 其他投资」。
function returnInvestCatKeys() {
    return sheetAssetCats().filter(c => {
        const t = state.balClassTags[c.key] || BAL_CLASS_TAG_DEFAULT[c.key] || '其他投资';
        return t === '长期投资' || t === '其他投资';
    }).map(c => c.key);
}

// 按类别收窄后的本钱：现有投资账户范围内，只累加中选类别的余额格子。
function catScopedBalance(month, ids, member) {
    if (!month) return { v: 0, has: false };
    const cells = balanceCellsAtMonth(month, member);
    const keys = returnInvestCatKeys();
    let v = 0, has = false;
    (ids || []).forEach(id => {
        const per = cells[id];
        if (!per) return;
        has = true;
        keys.forEach(k => { v += Number(per[k]) || 0; });
    });
    return { v, has };
}

// 新口径月度三要素：本钱按类别收窄，赚的钱仍是账户级收益额（收益只记到账户，没法按类别拆）。
function catPortfolioMonthStats(month, ids, member) {
    const scope = ids || investmentAccountIds();
    const who = member || state.balanceOwner;
    const prev = previousMonthOf(month);
    const p = prev ? catScopedBalance(prev, scope, who) : { v: 0, has: false };
    const c = catScopedBalance(month, scope, who);
    const retMap = returnsAtMonth(month, who);
    let profit = 0, flow = 0, flowKnown = false;
    scope.forEach(id => {
        if (retMap[id] !== undefined && retMap[id] !== null) profit += Number(retMap[id]) || 0;
    });
    state.returns.forEach(r => {
        if (r.month !== month || !scope.includes(r.accountId)) return;
        if (who !== 'all' && r.member !== who) return;
        if (r.flow === undefined || r.flow === null || r.flow === '') return;
        flow += Number(r.flow) || 0; flowKnown = true;
    });
    const v0 = p.v, v1 = c.v;
    const base = flowKnown ? v0 + flow / 2 : (v0 + v1) / 2;
    // 本金未知或本钱为 0 就不给数，绝不编一个看似合理的高收益率
    const rate = (base > 0 && c.has && (p.has || flowKnown)) ? profit / base : null;
    return { rate, base, profit, v0, v1, flow, flowKnown };
}

function renderReturnBreakdownByCat(info) {
    const container = document.getElementById('retBreakdownList');
    const title = document.getElementById('retBreakdownTitle');
    const hint = document.getElementById('retBreakdownHint');
    if (title) title.textContent = `资产种类统计 · ${info.title}`;
    if (hint) hint.textContent = '本钱只算标为长期投资 / 其他投资的类别';
    const scope = investmentAccountIds();
    const cats = sheetAssetCats().filter(c => returnInvestCatKeys().includes(c.key));
    const months = info.months || [];
    const lastMonth = months.length ? months[months.length - 1] : null;
    const cells = lastMonth ? balanceCellsAtMonth(lastMonth) : {};
    const byCat = {};
    cats.forEach(c => {
        let v = 0;
        scope.forEach(id => { v += Number((cells[id] || {})[c.key]) || 0; });
        byCat[c.key] = v;
    });
    const total = cats.reduce((s, c) => s + byCat[c.key], 0);

    // 区间收益率：逐月算率再连乘，算不出的月份跳过（与老口径 portfolioCumulative 同思路）
    let acc = 1, used = 0;
    months.forEach(m => {
        const st = catPortfolioMonthStats(m, scope);
        if (st.rate !== null && isFinite(st.rate)) { acc *= (1 + st.rate); used++; }
    });
    const cum = used ? acc - 1 : null;
    const head = `<div class="ret-cat-sum"><span>本钱 ${maskMoney(total)}</span>`
        + `<span>${_esc(info.title)} 收益率 ${cum === null ? '算不出' : pctText(cum)}</span></div>`;
    const rows = cats.filter(c => byCat[c.key] !== 0)
        .sort((a, b) => Math.abs(byCat[b.key]) - Math.abs(byCat[a.key]));
    if (!rows.length) {
        container.innerHTML = head + '<div class="breakdown-empty">该期这些类别还没有余额记录</div>';
        return;
    }
    const body = rows.map(c => {
        const v = byCat[c.key];
        const pct = total ? Math.abs(v / total) * 100 : 0;
        const tag = state.balClassTags[c.key] || BAL_CLASS_TAG_DEFAULT[c.key] || '其他投资';
        return `<div class="breakdown-item">
            <div class="breakdown-icon" style="background:${c.color}22;color:${c.color}"><i class="fa-solid ${c.icon}"></i></div>
            <div class="breakdown-main">
                <div class="breakdown-head">
                    <span class="breakdown-name">${_esc(c.label)} <span class="ret-cat-tag">${_esc(tag)}</span></span>
                    <span class="breakdown-amount income">${maskMoney(v)}</span>
                </div>
                <div class="breakdown-bar"><div class="breakdown-bar-fill" style="width:${Math.min(pct, 100).toFixed(1)}%;background:${c.color}"></div></div>
            </div>
        </div>`;
    }).join('');
    container.innerHTML = head + body
        + '<div class="ret-cat-note">赚的钱仍是按账户记的一个数；若这些账户里还有未计入的类别（现金、货币基金等）也产生了收益，收益率会略偏高。历史月份同样按此口径重算，但收益额无法追溯拆到类别。</div>';
}

function renderReturnBreakdown(info) {
    // v1.42.13：切到「按资产种类」走独立口径，下面按账户的老逻辑一行未动
    if (retBreakdownMode === 'cat') { renderReturnBreakdownByCat(info); return; }
    const container = document.getElementById('retBreakdownList');
    if (!container) return;
    const title = document.getElementById('retBreakdownTitle');
    if (title) title.textContent = `账户收益排行 · ${info.title}`;
    const { byAccount } = returnSummary(info.months);
    const rows = returnAccountsWith(byAccount).map(a => ({
        id: a.id, name: a.name, color: a.color, icon: a.icon, amount: byAccount[a.id] || 0,
    })).filter(r => r.amount !== 0).sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount));
    const total = rows.reduce((s, r) => s + r.amount, 0);
    if (!rows.length) {
        container.innerHTML = '<div class="breakdown-empty">该期还没有收益记录</div>';
        return;
    }
    container.innerHTML = rows.map(r => {
        const pct = total ? Math.abs(r.amount / total) * 100 : 0;
        const rr = accountReturnRate(r.id, info.months);
        const rateTxt = rr.rate !== null ? pctText(rr.rate)
            : (rr.skipped ? '<span class="breakdown-rate-unknown">本金未知</span>' : '');
        const rateCls = rr.rate === null ? '' : (rr.rate > 0 ? ' income' : (rr.rate < 0 ? ' expense' : ''));
        return `
        <div class="breakdown-item" onclick="openReturnHistoryForAccount('${r.id}')">
            <div class="breakdown-icon" style="background:${r.color}22;color:${r.color}"><i class="fa-solid ${r.icon}"></i></div>
            <div class="breakdown-main">
                <div class="breakdown-head">
                    <span class="breakdown-name">${r.name}</span>
                    <span class="breakdown-amount ${r.amount >= 0 ? 'income' : 'expense'}">${maskMoney(r.amount)}${rateTxt ? ` <span class="breakdown-rate${rateCls}">${rateTxt}</span>` : ''}</span>
                </div>
                <div class="breakdown-bar"><div class="breakdown-bar-fill" style="width:${Math.min(pct, 100).toFixed(1)}%;background:${r.amount < 0 ? '#34c759' : r.color}"></div></div>
            </div>
        </div>`;
    }).join('');
}

// ==================== 月度收益格子（日历图）====================
// 一年 12 格。投资收益整页按 A 股习惯上色：盈利红、亏损绿（css 里 #view-returns 覆盖了全局的 .income/.expense），
// 所以这里的格子、上面的图表和下面的排行是同一套颜色；交易记录、资产负债不受影响。
const CN_MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];

function returnCalYears() {
    return returnYears().map(Number).filter(Boolean);
}

// v1.41.96：年份跟随顶部时间档，不再有日历自己的年份下拉 / 模式开关。
function returnCalYear() {
    const ys = returnCalYears();
    const pageYear = Number(state.returnYear || returnPeriodInfo().year);
    if (pageYear && ys.indexOf(pageYear) >= 0) return pageYear;
    return ys[ys.length - 1] || new Date().getFullYear();
}

function setReturnCalMetric(m) {
    state.returnCalMetric = m === 'rate' ? 'rate' : 'amount';
    document.querySelectorAll('#retCalMetric [data-ret-cal-metric]').forEach(b =>
        b.classList.toggle('active', b.dataset.retCalMetric === state.returnCalMetric));
    renderReturnCalendar();
}

// 两种视图共用同一块格子，避免样式走偏
function calTile(cls, label, shown, attrs) {
    return `<div class="ret-cal-cell ${cls}"${attrs || ''}>
        <span class="rc-month">${_esc(label)}</span>
        <span class="rc-val">${_esc(shown || '')}</span>
    </div>`;
}

// 正负决定配色；val 为 null 表示"算不出"，用灰色 + —
function tileCls(val, has) {
    if (!has) return 'none';
    if (val === null || val === undefined) return 'unknown';
    return val > 0 ? 'up' : (val < 0 ? 'down' : 'flat');
}

function renderReturnCalendar() {
    const card = document.getElementById('retCalCard');
    if (!card) return;
    const months = returnMonths();
    const years = returnCalYears();
    if (!years.length) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');

    const rate = state.returnCalMetric === 'rate';
    // v1.41.96：跟随顶部 —— 全部=按年格子；年报/月报=所选年份 12 格，月报再高亮选中月
    const info = returnPeriodInfo();
    const byYear = info.period === 'all';
    const year = returnCalYear();
    const curMonthKey = info.period === 'month' ? info.month : null;

    const label = document.getElementById('retCalPeriod');
    if (label) label.textContent = byYear ? '全部 · 按年' : `${year} 年 · 逐月`;

    const cells = [];
    let amountTotal = 0, cum = null;

    if (byYear) {
        years.forEach(y => {
            const ms = months.filter(m => m.slice(0, 4) === String(y));
            const amount = returnSummary(ms).total;
            const r = portfolioCumulative(ms).cumulative;
            const val = rate ? r : amount;
            cells.push(calTile(tileCls(val, true), `${y} 年`,
                rate ? pctText(r) : maskMoney(amount),
                ` data-ret-cal-year="${y}" role="button" tabindex="0"`));
        });
        amountTotal = returnSummary(months).total;
        cum = portfolioCumulative(months);
    } else {
        for (let m = 1; m <= 12; m++) {
            const key = `${year}-${String(m).padStart(2, '0')}`;
            const has = months.indexOf(key) >= 0;
            const amount = has ? returnSummary([key]).total : 0;
            amountTotal += amount;
            const st = has ? portfolioMonthStats(key) : null;
            const r = st ? st.rate : null;
            const val = rate ? r : amount;
            // is-current 只加描边，不改背景，红绿格子都看得清
            const cur = key === curMonthKey ? ' is-current' : '';
            cells.push(calTile(tileCls(val, has) + cur, CN_MONTHS[m - 1],
                rate ? (has ? pctText(r) : '') : (has ? maskMoney(amount) : ''),
                has ? ` data-ret-cal-month="${key}" role="button" tabindex="0"` : ''));
        }
        cum = portfolioCumulative(months.filter(m => m.slice(0, 4) === String(year)));
    }

    document.getElementById('retCalGrid').innerHTML = cells.join('');

    const totalEl = document.getElementById('retCalTotal');
    if (rate) {
        const ok = (cum.cumulative || 0) >= 0;
        // v1.39.78：收益率并列给两个口径。
        //   时间加权（TWR）= 现有算法，剔掉「什么时候加钱」的影响 → 看投资本身表现
        //   资金加权（IRR）= 你的钱实际赚了多少，中途加钱越多差得越远
        // 行业惯例（Portfolio Performance / Wealthfolio / justETF）都是两个一起给。
        const irr = portfolioIrr(byYear ? months : months.filter(m => m.slice(0, 4) === String(year)));
        const twrHTML = `${byYear ? '全部累计收益率' : '本年累计收益率'} <b class="${ok ? 'income' : 'expense'}">${pctText(cum.cumulative)}</b>`;
        let irrHTML = '';
        if (irr.irr !== null) {
            const okI = irr.irr >= 0;
            irrHTML = ` · 资金加权 <b class="${okI ? 'income' : 'expense'}">${pctText(irr.irr)}</b>`;
        } else {
            irrHTML = ` · 资金加权 <b class="rc-muted">${irrReasonText(irr.reason)}</b>`;
        }
        totalEl.innerHTML = twrHTML + irrHTML;
    } else {
        totalEl.innerHTML = `${byYear ? '全部收益' : '当年收益'} <b class="${amountTotal >= 0 ? 'income' : 'expense'}">${maskMoney(amountTotal)}</b>`;
    }
    const note = document.getElementById('retCalNote');
    if (byYear) {
        note.textContent = rate
            ? '时间加权=剔掉加钱时点的影响；资金加权=你的钱实际赚了多少。' + irrHintText(portfolioIrr(months).reason)
            : '点年份看该年各月';
    } else {
        note.textContent = rate
            ? '空白 = 该月没记录；— = 缺上月或当月月末余额，本金未知算不出收益率。' + irrHintText(portfolioIrr(months.filter(m => m.slice(0, 4) === String(year))).reason)
            : '空白 = 该月没记录';
    }

    document.querySelectorAll('#retCalGrid [data-ret-cal-month]').forEach(cell => {
        const open = () => openReturnDetailForMonth(cell.dataset.retCalMonth);
        cell.addEventListener('click', open);
        cell.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
    document.querySelectorAll('#retCalGrid [data-ret-cal-year]').forEach(cell => {
        // v1.41.96：点年份 → 把顶部切到「年报 + 该年」，整页（图表/排行/明细）一起跟过去
        const open = () => {
            const y = Number(cell.dataset.retCalYear);
            state.returnPeriod = 'year'; state.returnYear = y; state.returnGran = null;
            document.querySelectorAll('[data-ret-period]').forEach(b =>
                b.classList.toggle('active', b.dataset.retPeriod === 'year'));
            renderReturns();
        };
        cell.addEventListener('click', open);
        cell.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
}

// v1.41.56：跟报表分析「账单统计」同一套样式 —— 合计 / 年均 / 月均 + 按年分组折叠 + 三档联动。
// ⚠️ 口径：只有「本期收益」是流量能加总、能平均；累计收益是跑动和、收益率要按月连乘、
//    环比是相邻两月差值，都不能相加或求算术平均。所以均值行这三列一律留「—」。
function renderReturnMonthly() {
    const body = document.getElementById('retMonthlyBody');
    if (!body) return;
    const info = returnPeriodInfo();
    const period = info.period;
    const scoped = info.months.slice();            // 正序，已按当前档位过滤
    if (!scoped.length) {
        const hint = document.getElementById('retMonthlyHint');
        if (hint) hint.textContent = period === 'month' ? '这一期还没有收益记录' : '点击月份查看各账户明细';
        body.innerHTML = '<tr><td colspan="5" class="breakdown-empty">该范围还没有收益记录</td></tr>';
        return;
    }
    const hint = document.getElementById('retMonthlyHint');
    if (hint) hint.textContent = period === 'all' ? '按年分组，点年份展开；点月份查看各账户明细'
        : period === 'year' ? `${info.year}年 · 逐月` : '点击月份查看各账户明细';

    // 累计要按「全部月份」正序累加，不能只累计当前档位那几期
    const ascAll = returnMonths();
    const running = {};
    let acc = 0;
    const rateByMonth = {};
    ascAll.forEach(m => {
        acc += returnSummary([m]).total;
        running[m] = acc;
        rateByMonth[m] = portfolioMonthStats(m).rate;
    });
    const amountOf = m => returnSummary([m]).total;
    const total = scoped.reduce((s, m) => s + amountOf(m), 0);
    const money = (v, cls) => `<span class="bs-num${v < 0 ? ' neg' : ''}${cls ? ' ' + cls : ''}">${maskMoney(v)}</span>`;
    const dash = '<span class="bs-num">—</span>';
    const rows = [];

    // 合计行：本期收益是加总，收益率是连乘（不是相加），环比没有意义
    rows.push(`<tr class="bs-total">
        <td class="bs-label">合计</td>
        <td>${money(total, total >= 0 ? 'income' : 'expense')}</td>
        <td>${money(running[scoped[scoped.length - 1]])}</td>
        <td><span class="bs-num">${pctText(portfolioCumulative(scoped).cumulative, 2)}</span></td>
        <td>${dash}</td>
    </tr>`);
    if (period === 'all') {
        const yearCount = new Set(scoped.map(m => m.slice(0, 4))).size;
        rows.push(`<tr class="bs-avg bs-avg-year">
            <td class="bs-label" title="按 ${yearCount} 个有记录年份平均；不足整年的年份也算一年">年均 · ${yearCount} 年</td>
            <td>${money(total / yearCount)}</td><td>${dash}</td><td>${dash}</td><td>${dash}</td>
        </tr>`);
    }
    rows.push(`<tr class="bs-avg">
        <td class="bs-label" title="按 ${scoped.length} 期平均，只平均「本期收益」">月均 · ${scoped.length} 期</td>
        <td>${money(total / scoped.length)}</td><td>${dash}</td><td>${dash}</td><td>${dash}</td>
    </tr>`);

    const rowHTML = (m, shortLabel) => {
        const cur = amountOf(m);
        const prevMonth = previousMonthOf(m);
        const prev = prevMonth && returnMonthHasRecords(prevMonth) ? amountOf(prevMonth) : null;
        const delta = prev === null ? null : cur - prev;
        const rev = reviewEntryHTML('month', m, `看 ${m} 的月报`, 'returns');
        const lbl = shortLabel || `${m.replace('-', '年')}月`;
        return `
        <tr class="bs-row${shortLabel ? ' bs-sub' : ''}" onclick="openReturnDetailForMonth('${m}')">
            <td class="bs-label">${lbl}${rev}</td>
            <td>${money(cur, cur >= 0 ? 'income' : 'expense')}</td>
            <td>${money(running[m])}</td>
            <td><span class="bs-num${(rateByMonth[m] || 0) > 0 ? ' income' : ((rateByMonth[m] || 0) < 0 ? ' expense' : '')}">${pctText(rateByMonth[m], 2)}</span></td>
            <td>${delta === null ? dash : money(delta, delta >= 0 ? 'income' : 'expense')}</td>
        </tr>`;
    };

    const desc = scoped.slice().reverse();
    if (period === 'all') {
        const byYear = new Map();
        desc.forEach(m => {
            const y = m.slice(0, 4);
            if (!byYear.has(y)) byYear.set(y, []);
            byYear.get(y).push(m);
        });
        byYear.forEach((list, y) => {
            const open = returnYearExpanded.has(y);
            const yAsc = list.slice().reverse();
            const yTotal = list.reduce((s, m) => s + amountOf(m), 0);
            const yRev = reviewEntryHTML('year', y, `看 ${y} 年的年报`, 'returns');
            rows.push(`<tr class="bs-year${open ? ' open' : ' collapsed'}" data-year="${y}" onclick="toggleReturnYear('${y}')">
                <td class="bs-label"><span class="bs-caret">${open ? '▾' : '▸'}</span>${y} 年${yRev}</td>
                <td>${money(yTotal, yTotal >= 0 ? 'income' : 'expense')}</td>
                <td>${money(running[yAsc[yAsc.length - 1]])}</td>
                <td><span class="bs-num">${pctText(portfolioCumulative(yAsc).cumulative, 2)}</span></td>
                <td>${dash}</td>
            </tr>`);
            if (open) list.forEach(m => rows.push(rowHTML(m, `${Number(m.slice(5, 7))}月`)));
        });
    } else {
        desc.forEach(m => rows.push(rowHTML(m, null)));
    }
    body.innerHTML = rows.join('');
}

// ---- 某期各账户明细（复用账户历史弹窗的 DOM）----
function openReturnDetailForPeriod(months, label) {
    if (!months || !months.length) return;
    returnHistoryAccountId = null;
    markHistoryModalReturnsTone(true);
    // 期间汇总也列出【全部成员】的收益，避免从资产负债页记的、归到默认成员的收益在这里消失
    const { byAccount } = returnSummary(months, 'all');
    const rows = returnAccountsWith(byAccount).map(a => ({
        id: a.id, name: a.name, color: a.color, icon: a.icon, amount: byAccount[a.id] || 0,
    })).filter(r => r.amount !== 0).sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount));
    const total = rows.reduce((s, r) => s + r.amount, 0);

    const iconEl = document.getElementById('acctHistIcon');
    if (iconEl) {
        iconEl.style.background = 'var(--accent-light)';
        iconEl.style.color = 'var(--accent)';
        iconEl.innerHTML = '<i class="fa-solid fa-arrow-trend-up"></i>';
    }
    const t = document.getElementById('acctHistTitle');
    if (t) t.textContent = `${label} 收益明细`;
    const s = document.getElementById('acctHistSub');
    if (s) s.textContent = '全家合计';
    const del = document.getElementById('acctHistDelete');
    if (del) del.style.display = 'none';
    // 这是"多个账户的期间汇总"，没有单一账户可编辑
    const editBtn = document.getElementById('acctHistEdit');
    if (editBtn) editBtn.style.display = 'none';
    const sum = document.getElementById('acctHistSummary');
    const portCum = portfolioCumulative(months, 'all');
    // v1.39.78：组合层面也给双口径
    const portIrr = portfolioIrr(months, 'all');
    const portIrrTxt = portIrr.irr !== null
        ? `<span class="${portIrr.irr >= 0 ? 'income' : 'expense'}">${pctText(portIrr.irr)}</span>`
        : `<span class="breakdown-rate-unknown">${irrReasonText(portIrr.reason)}</span>`;
    if (sum) sum.innerHTML = `<span class="cat-txn-summary-item ${total >= 0 ? 'income' : 'expense'}">净收益 <b>${maskMoney(total)}</b></span>
        <span class="cat-txn-summary-item" title="时间加权：剔掉「什么时候加钱」的影响">时间加权 <b>${pctText(portCum.cumulative)}</b></span>
        <span class="cat-txn-summary-item" title="资金加权：钱实际赚了多少">资金加权 <b>${portIrrTxt}</b></span>
        <span class="cat-txn-summary-item">涉及 <b>${rows.length}</b> 个账户</span>`;
    const list = document.getElementById('acctHistList');
    if (list) list.innerHTML = rows.length ? rows.map(r => {
        const rr = accountReturnRate(r.id, months, 'all');
        const rateTxt = rr.rate !== null ? pctText(rr.rate) : (rr.skipped ? '本金未知' : '');
        const rateCls = rr.rate === null ? 'breakdown-rate-unknown' : (rr.rate > 0 ? 'income' : (rr.rate < 0 ? 'expense' : ''));
        return `
        <div class="breakdown-item" onclick="closeAccountHistoryModal();openReturnHistoryForAccount('${r.id}')">
            <div class="breakdown-icon" style="background:${r.color}22;color:${r.color}"><i class="fa-solid ${r.icon}"></i></div>
            <div class="breakdown-main">
                <div class="breakdown-head">
                    <span class="breakdown-name">${r.name}</span>
                    <span class="breakdown-amount ${r.amount >= 0 ? 'income' : 'expense'}">${maskMoney(r.amount)}${rateTxt ? ` <span class="breakdown-rate ${rateCls}">${rateTxt}</span>` : ''}</span>
                </div>
            </div>
        </div>`;
    }).join('') : '<div class="breakdown-empty">该期没有收益记录</div>';
    const modal = document.getElementById('accountHistoryModal');
    if (modal) { modal.classList.remove('hidden'); raiseOverlay('accountHistoryModal'); }
}

function openReturnDetailForMonth(month) {
    openReturnDetailForPeriod([month], month.replace('-', '年') + '月');
}

// ---- 单账户收益历史 ----
function openReturnHistoryForAccount(accountId, label) {
    if (!accountId) return;
    const a = accountById(accountId);
    if (!a) return;
    returnHistoryAccountId = accountId;
    historyAccountId = null;
    markHistoryModalReturnsTone(true);
    const iconEl = document.getElementById('acctHistIcon');
    if (iconEl) {
        iconEl.style.background = `${a.color}22`;
        iconEl.style.color = a.color;
        iconEl.innerHTML = `<i class="fa-solid ${a.icon}"></i>`;
    }
    const t = document.getElementById('acctHistTitle');
    if (t) t.textContent = label || a.name;
    const s = document.getElementById('acctHistSub');
    if (s) s.textContent = '收益历史';
    const del = document.getElementById('acctHistDelete');
    if (del) del.style.display = 'none';
    const editBtn = document.getElementById('acctHistEdit');
    if (editBtn) { editBtn.style.display = 'flex'; editBtn.onclick = () => openAccountEdit(accountId); }
    renderReturnAccountHistory();
    const modal = document.getElementById('accountHistoryModal');
    if (modal) { modal.classList.remove('hidden'); raiseOverlay('accountHistoryModal'); }
}

function renderReturnAccountHistory() {
    // 账户收益历史：列出这个账户【全部成员】的记录，不再按当前查看成员过滤。
    // 否则从「资产负债」页记的、被归到默认成员（如本人）的收益，在投资收益页切到其它成员查看时会整条消失、改不了。
    const rows = state.returns
        .filter(r => r.accountId === returnHistoryAccountId)
        .slice()
        .sort((x, y) => y.month.localeCompare(x.month) || String(x.member).localeCompare(String(y.member)));
    const all = state.returns.filter(r => r.accountId === returnHistoryAccountId);
    const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    const monthsAll = [...new Set(rows.map(r => r.month))].sort();
    const rr = accountReturnRate(returnHistoryAccountId, monthsAll);
    const rateTxt = rr.rate !== null ? pctText(rr.rate) : (rr.skipped ? '本金未知' : '');
    // v1.39.78：账户级也给两个口径。
    //   时间加权 = 剔掉加钱时点，看投资本身表现
    //   资金加权 = 这个账户的钱实际赚了多少
    // 账户历史是跨成员的（见 renderReturnAccountHistory 注释），所以 member 传 'all'。
    // 传 null 会让 balancesAtMonth / returnsAtMonth 的成员过滤匹配不到任何数据。
    const irr = portfolioIrr(monthsAll, 'all', returnHistoryAccountId);
    const irrTxt = irr.irr !== null
        ? `<span class="${irr.irr >= 0 ? 'income' : 'expense'}">${pctText(irr.irr)}</span>`
        : `<span class="breakdown-rate-unknown">${irrReasonText(irr.reason)}</span>`;
    const sum = document.getElementById('acctHistSummary');
    if (sum) sum.innerHTML = `
        <span class="cat-txn-summary-item">共 <b>${monthsAll.length}</b> 期</span>
        <span class="cat-txn-summary-item ${total >= 0 ? 'income' : 'expense'}">累计 <b>${maskMoney(total)}</b></span>
        <span class="cat-txn-summary-item" title="时间加权：剔掉「什么时候加钱」的影响，看投资本身的表现">时间加权 <b>${rateTxt || '—'}</b></span>
        <span class="cat-txn-summary-item" title="资金加权：这个账户的钱实际赚了多少；中途加钱越多，与时间加权差得越远">资金加权 <b>${irrTxt}</b></span>
        <span class="cat-txn-summary-item">最新 <b>${rows.length ? maskMoney(rows[0].amount) : '—'}</b></span>`;
    const list = document.getElementById('acctHistList');
    if (list) list.innerHTML = rows.length ? rows.map(r => {
        const m = accountReturnRate(returnHistoryAccountId, [r.month], r.member);
        const mTxt = m.rate !== null ? pctText(m.rate) : (m.skipped ? '本金未知' : '—');
        const mCls = m.rate === null ? 'breakdown-rate-unknown' : (m.rate > 0 ? 'income' : (m.rate < 0 ? 'expense' : ''));
        return `
        <div class="bal-history-row">
            <span class="bh-month">${r.month.replace('-', '年')}月<span class="bh-member">${_esc(r.member || '')}</span></span>
            <span class="bh-amount ${r.amount >= 0 ? 'income' : 'expense'}">${maskMoney(r.amount)} <span class="breakdown-rate ${mCls}">${mTxt}</span></span>
            <button class="bh-edit" onclick="editReturnRecord('${r.id}')" title="修改这一期"><i class="fa-solid fa-pen"></i></button>
            <button class="bh-delete" onclick="deleteReturnSnapshot('${r.id}')" title="删除这一期"><i class="fa-solid fa-xmark"></i></button>
        </div>`;
    }).join('') : '<div class="breakdown-empty">该账户还没有记录过收益</div>';
}

function deleteReturnSnapshot(id) {
    if (!confirm('删除这一期的收益记录？')) return;
    const row = state.returns.find(r => r.id === id);
    addTombstone('returns', id);
    state.returns = state.returns.filter(r => r.id !== id);
    saveState();
    renderReturnAccountHistory();
    renderReturns();
    if (row && pushUndo('该期收益', { returns: [row] })) showUndoToast('该期收益');
    else showToast('已删除该期收益', 'success');
}

// ---------------- 记收益弹窗 ----------------
function initReturnListeners() {
    document.querySelectorAll('[data-ret-period]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.returnPeriod = btn.dataset.retPeriod;
            state.returnGran = null;
            document.querySelectorAll('[data-ret-period]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderReturns();
        });
    });
    document.querySelectorAll('#view-returns [data-ret-chart]').forEach(btn => {
        btn.addEventListener('click', () => setReturnChartType(btn.dataset.retChart));
    });
    document.querySelectorAll('#retCalMetric [data-ret-cal-metric]').forEach(btn => {
        btn.addEventListener('click', () => setReturnCalMetric(btn.dataset.retCalMetric));
    });
    document.querySelectorAll('#tacTabs [data-tac-tab]').forEach(btn => {
        btn.addEventListener('click', () => setTacTab(btn.dataset.tacTab));
    });
    document.querySelectorAll('#retMetric [data-ret-metric]').forEach(btn => {
        btn.addEventListener('click', () => setReturnMetric(btn.dataset.retMetric));
    });
    // v1.42.13：账户 / 资产种类两种统计口径并列切换，默认按账户
    document.querySelectorAll('#retBreakdownMode [data-ret-breakdown]').forEach(btn => {
        btn.addEventListener('click', () => setReturnBreakdownMode(btn.dataset.retBreakdown));
    });
    bindYmAnchorBtn('returnYmBtn',
        () => { const p = prevMonthYM(); return { y: state.returnYear || p.y, m: state.returnMonth || p.m }; },
        (y, m) => { state.returnYear = y; state.returnMonth = m; renderReturns(); },
        () => ({ withMonth: state.returnPeriod !== 'year' }));

}

// ---- Event Listeners ----
// 月份筛选：点按钮调出「年 + 月」双列轮盘（v1.39.73，替换 v1.39.69 的年份折叠面板）。
// 轮盘底下一行保留「所有月份」，点了就清掉筛选、回到全部；滚停即选中，点外面收起。
function initMonthFilterPanel() {
    const btn = document.getElementById('monthFilterBtn');
    if (!btn || btn.dataset.mfBound) return;
    btn.dataset.mfBound = '1';

    btn.addEventListener('click', () => {
        if (ymWheelIsOpen()) { closeYmWheel(); return; }   // 再点一次收起
        const cur = state.monthFilter;
        const now = new Date();
        openYmWheel(btn, {
            year: cur ? Number(cur.slice(0, 4)) : now.getFullYear(),
            month: cur ? Number(cur.slice(5, 7)) : (now.getMonth() + 1),
            allowClear: true,
            clearLabel: '所有月份',
            onPick: (y, m) => {
                state.monthFilter = `${y}-${String(m).padStart(2, '0')}`;
                txnAnomalyOnly = false;
                renderTransactions();
            },
            onClear: () => {
                state.monthFilter = '';
                txnAnomalyOnly = false;
                renderTransactions();
            }
        });
    });
}

function initEventListeners() {
    // Navigation
    document.querySelectorAll('.nav-item').forEach(item => {
        item.addEventListener('click', () => {
            switchView(item.dataset.view);
        });
    });
    // v1.41.68 两端通用：长按导航项 500ms 拖动排序。手机 / Mac 各存各的顺序，不进同步。
    // 横滑切页是另一套手势，绑在内容区 .main-content 上（见 bindSwipePages），两者互不干扰。
    (function bindNavReorder() {
        const bar = document.querySelector('.nav-menu');
        if (!bar) return;
        let sx = 0, sy = 0, holdTimer = null, dragging = false, dragEl = null, suppressed = false;
        const orderKey = () => 'bookkeeping_nav_order_' + (isElectron() ? 'desktop' : 'mobile');
        const cancelHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; } };
        const swallowClick = () => { suppressed = true; setTimeout(() => { suppressed = false; }, 400); };

        function startHold(target, x, y) {
            if (!target || dragging) return;
            // ⚠️ 必须归一到整个 .nav-item：手指常按在 <i> 图标或 <span> 文字上，
            // 直接拿 e.target 当拖动元素就会「只拖走图标、文字留在原地」。
            const el = target.closest ? target.closest('.nav-item') : target;
            if (!el || el.parentNode !== bar) return;
            sx = x; sy = y;
            cancelHold();
            holdTimer = setTimeout(() => {
                holdTimer = null;
                dragging = true; dragEl = el;
                el.classList.add('nav-dragging');
                if (navigator.vibrate) navigator.vibrate(20);
            }, 500);
        }
        function move(x, y, ev) {
            if (dragging && dragEl) {
                if (ev && ev.cancelable) ev.preventDefault();
                const under = document.elementFromPoint(x, y);
                const target = under && under.closest ? under.closest('.nav-item') : null;
                if (!target || target === dragEl || target.parentNode !== bar) return;
                const rect = target.getBoundingClientRect();
                const vertical = window.getComputedStyle(bar).flexDirection === 'column';
                const before = vertical ? y < rect.top + rect.height / 2 : x < rect.left + rect.width / 2;
                bar.insertBefore(dragEl, before ? target : target.nextSibling);
            } else if (holdTimer && (Math.abs(x - sx) > 10 || Math.abs(y - sy) > 10)) {
                cancelHold();     // 移动了 = 不是长按
            }
        }
        function end() {
            cancelHold();
            if (!dragging) return;
            dragging = false;
            if (dragEl) dragEl.classList.remove('nav-dragging');
            const order = Array.from(bar.querySelectorAll('.nav-item')).map(el => el.dataset.view);
            try { localStorage.setItem(orderKey(), JSON.stringify(order)); } catch (e) {}
            dragEl = null; swallowClick();
        }

        bar.addEventListener('touchstart', e => {
            const t = e.touches && e.touches[0];
            if (t) startHold(e.target, t.clientX, t.clientY);
        }, { passive: true });
        bar.addEventListener('touchmove', e => {
            const t = e.touches && e.touches[0];
            if (t) move(t.clientX, t.clientY, e);
        }, { passive: false });
        bar.addEventListener('touchend', end);
        bar.addEventListener('touchcancel', () => {
            cancelHold();
            if (dragging && dragEl) dragEl.classList.remove('nav-dragging');
            dragging = false; dragEl = null;
        });
        // Mac 鼠标长按拖动（按住 500ms 再移）
        bar.addEventListener('mousedown', e => {
            if (e.button === 0) startHold(e.target, e.clientX, e.clientY);
        });
        document.addEventListener('mousemove', e => { if (holdTimer || dragging) move(e.clientX, e.clientY, null); });
        document.addEventListener('mouseup', end);
        // 吞掉拖动后紧跟的那次 click，避免误切页
        bar.addEventListener('click', e => {
            if (suppressed) { e.stopPropagation(); e.preventDefault(); suppressed = false; }
        }, true);
    })();

    // v1.41.71 手机端跟手翻书：横滑时当前页与目标页并排，随手指实时移动，
    // 松手过半翻过去、不过半弹回。起点在图表上不触发（让给图表自身交互）。
    // 只绑内容区，导航条/弹窗都不碰；Mac 与窄窗口桌面端不生效。
    (function bindSwipePages() {
        const content = document.querySelector('.main-content');
        if (!content) return;
        const isMobile = () => window.innerWidth <= 640 && !document.documentElement.classList.contains('mac-app');
        const reduceMotion = () => {
            try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
        };
        let x0 = 0, y0 = 0, tracking = false, blocked = false, flipping = false, swiped = false;
        let curView = null, nextView = null, nextName = null, width = 0;
        // v1.41.82：边界橡皮筋（没有下一页时也要跟手）
        let edging = false, edgeSign = -1;
        // v1.41.82：收尾定时器。翻页动画没落地时又来了新手势，要先把它落地，否则两套状态互相踩。
        let settleTimer = null, settlePending = null;
        // v1.41.82：最近几次 touchmove 的采样，用来算松手速度。
        // 原来只按「拖了多远」决定翻不翻，甩一下也不动 —— 与 Apple 的手感差在这一处。
        const samples = [];
        const pushSample = (x, t) => { samples.push({ x, t }); if (samples.length > 5) samples.shift(); };
        // 松手速度（px/ms）：取最早和最晚两个采样点，比只看最后两点稳（末点常是一个静止帧）
        function releaseSpeed() {
            if (samples.length < 2) return 0;
            const a = samples[0], b = samples[samples.length - 1];
            const dt = b.t - a.t;
            if (dt <= 0) return 0;
            return (b.x - a.x) / dt;
        }
        // Apple 的惯性投影（Designing Fluid Interfaces 里的指数衰减式，不是物理课本的 v²/2a）
        function projectPx(v) {
            const d = 0.998;
            return ((v * 1000) / 1000) * d / (1 - d);
        }
        // 边界阻尼：越往外拖越难，手能感觉到「到头了」
        function rubberband(over, dim, constant = 0.55) {
            return (over * dim * constant) / (dim + constant * Math.abs(over));
        }

        function visibleItems() {
            const bar = document.querySelector('.nav-menu');
            if (!bar) return [];
            return Array.from(bar.querySelectorAll('.nav-item'))
                .filter(el => window.getComputedStyle(el).display !== 'none');   // 隐藏的预算管理不算
        }
        function activeView() {
            const items = visibleItems();
            const idx = items.findIndex(el => el.classList.contains('active'));
            if (idx < 0) return null;
            const el = document.getElementById('view-' + items[idx].dataset.view);
            return el ? { items, idx, el } : null;
        }
        function beginFlip(dx) {
            const items = visibleItems();
            const cur = items.findIndex(el => el.classList.contains('active'));
            if (cur < 0) return false;
            const next = cur + (dx < 0 ? 1 : -1);   // 手往左滑 → 翻到右边那页；往右滑 → 左边那页
            if (next < 0 || next >= items.length) return false;
            curView = document.getElementById('view-' + items[cur].dataset.view);
            nextView = document.getElementById('view-' + items[next].dataset.view);
            nextName = items[next].dataset.view;
            if (!curView || !nextView) return false;
            width = content.clientWidth || window.innerWidth;
            content.scrollTop = 0;                       // 翻页从两页顶部开始，避免定位错乱
            content.style.height = content.scrollHeight + 'px';   // 冻结高度，防两页 absolute 后塌陷
            content.classList.add('page-flipping');
            curView.classList.add('page-flip-layer');
            nextView.classList.add('page-flip-layer');
            nextView.style.display = 'block';
            curView.style.transition = 'none';
            nextView.style.transition = 'none';
            curView.style.transform = 'translateX(0)';
            nextView.style.transform = 'translateX(' + (dx < 0 ? width : -width) + 'px)';
            flipping = true;
            return true;
        }
        function moveFlip(dx) {
            if (!flipping) return;
            const d = Math.max(-width, Math.min(width, dx));
            curView.style.transform = 'translateX(' + d + 'px)';
            const from = dx < 0 ? width : -width;        // 目标页起始位置：左滑从右侧进
            nextView.style.transform = 'translateX(' + (from + d) + 'px)';
        }
        // 到底了：这一页跟着手指走一点，但越拖越难（不是硬停）
        function beginEdge(dx) {
            const a = activeView();
            if (!a) return false;
            const next = a.idx + (dx < 0 ? 1 : -1);
            if (next >= 0 && next < a.items.length) return false;   // 不是边界，交给 beginFlip
            curView = a.el;
            width = content.clientWidth || window.innerWidth;
            edgeSign = dx < 0 ? -1 : 1;
            curView.style.transition = 'none';
            edging = true;
            return true;
        }
        function moveEdge(dx) {
            if (!edging || !curView) return;
            const over = edgeSign < 0 ? Math.min(0, dx) : Math.max(0, dx);
            curView.style.transform = 'translateX(' + rubberband(over, width) + 'px)';
        }
        function endEdge() {
            if (!edging) return;
            edging = false;
            const v = curView;
            if (!v) return;
            const dur = reduceMotion() ? 0 : 200;
            v.style.transition = dur ? 'transform ' + dur + 'ms cubic-bezier(0.32, 0.72, 0, 1)' : 'none';
            v.style.transform = 'translateX(0)';
            setTimeout(() => {
                if (!v) return;
                v.style.transition = ''; v.style.transform = '';
                if (curView === v) curView = null;
            }, dur + 20);
        }
        function settleFlip(fromView, toView, toName, commit) {
            content.classList.remove('page-flipping');
            content.style.height = '';
            [fromView, toView].forEach(v => {
                if (!v) return;
                v.classList.remove('page-flip-layer');
                v.style.transition = ''; v.style.transform = ''; v.style.display = '';
            });
            if (commit) switchView(toName);              // 无动画落地（switchView 只切 active + 回顶）
            curView = nextView = null; nextName = null;
            settleTimer = null; settlePending = null;
        }
        function endFlip(dx, commit, v) {
            if (!flipping) return;
            flipping = false;
            const instant = reduceMotion();
            // 甩得越快收尾越短：CSS transition 没法直接接速度，用它做一个近似交接
            const speed = Math.min(Math.abs(v || 0), 3);
            const dur = instant ? 0 : Math.round(Math.max(140, Math.min(260, 260 - speed * 60)));
            [curView, nextView].forEach(el => {
                el.style.transition = dur ? 'transform ' + dur + 'ms cubic-bezier(0.32, 0.72, 0, 1)' : 'none';
            });
            if (commit) {
                curView.style.transform = 'translateX(' + (dx < 0 ? -width : width) + 'px)';
                nextView.style.transform = 'translateX(0)';
            } else {
                curView.style.transform = 'translateX(0)';
                nextView.style.transform = 'translateX(' + (dx < 0 ? width : -width) + 'px)';
            }
            const fromView = curView, toView = nextView, toName = nextName;
            settlePending = () => settleFlip(fromView, toView, toName, commit);
            if (dur === 0) { settleFlip(fromView, toView, toName, commit); return; }
            settleTimer = setTimeout(() => { const fn = settlePending; if (fn) fn(); }, dur + 20);
        }
        // 上一次收尾还没落地就来了新手势：先把它落地，避免两套状态互踩
        function settleNow() {
            if (!settlePending) return;
            if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
            const fn = settlePending; settlePending = null;
            fn();
        }

        content.addEventListener('touchstart', e => {
            if (!isMobile() || !e.touches || e.touches.length !== 1) { tracking = false; return; }
            settleNow();
            samples.length = 0;
            swiped = false;
            const t = e.touches[0];
            blocked = !!(e.target && e.target.closest && e.target.closest('canvas, .chart-container, .chart-card'));
            x0 = t.clientX; y0 = t.clientY; tracking = true;
            pushSample(t.clientX, e.timeStamp || performance.now());
        }, { passive: true });
        content.addEventListener('touchmove', e => {
            if (!tracking || blocked || !e.touches || !e.touches[0]) return;
            const t = e.touches[0];
            pushSample(t.clientX, e.timeStamp || performance.now());
            const dx = t.clientX - x0, dy = t.clientY - y0;
            if (!flipping && !edging) {
                if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;   // 竖滑/轻点不翻
                if (!beginFlip(dx)) beginEdge(dx);                                     // 边界页：改成阻尼跟手
            }
            if (e.cancelable) e.preventDefault();
            if (flipping) moveFlip(dx); else if (edging) moveEdge(dx);
        }, { passive: false });
        content.addEventListener('touchend', e => {
            if (!tracking) return;
            tracking = false;
            const t = e.changedTouches && e.changedTouches[0];
            const dx = t ? t.clientX - x0 : 0;
            if (t) pushSample(t.clientX, e.timeStamp || performance.now());
            // 这一次是真的滑动了：紧跟的 click 要挡一下（只挡 120ms，别把用户主动的点也吃掉）
            if (flipping || edging) {
                swiped = true;
                setTimeout(() => { swiped = false; }, 120);
            }
            if (edging) { samples.length = 0; endEdge(); return; }
            if (!flipping) { samples.length = 0; return; }
            const v = releaseSpeed();
            // 落点 = 当前位移 + 惯性投影。甩一下（v 大）即使只划了 100px 也能翻过去。
            const projected = dx + projectPx(v);
            samples.length = 0;
            endFlip(dx, Math.abs(projected) > width * 0.35, v);
        });
        content.addEventListener('touchcancel', () => {
            tracking = false;
            samples.length = 0;
            if (flipping) endFlip(0, false, 0);
            else if (edging) endEdge();
        });
        // 翻页后紧跟的 click 吞掉，防止误点开列表行/按钮（窗口已从 400ms 收到 120ms）
        content.addEventListener('click', e => {
            if (swiped) { e.stopPropagation(); e.preventDefault(); swiped = false; }
        }, true);
    })();

    // Link buttons
    document.querySelectorAll('[data-goto]').forEach(btn => {
        btn.addEventListener('click', () => switchView(btn.dataset.goto));
    });

    // Transaction type toggle
    document.querySelectorAll('#transactionModal .type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.selectedTransactionType = btn.dataset.type;
            state.selectedCategoryId = null;
            document.querySelectorAll('#transactionModal .type-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderCategoryPicker();
        });
    });

    // Category type toggle
    document.querySelectorAll('#categoryModal .type-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            // v1.41.53：编辑分类 / 编辑支付方式时类型是锁死的，整排已收起，这里再挡一道
            if (state.editingCategoryId || catEditingPaymentName || btn.disabled) return;
            const t = btn.dataset.catType;
            state.selectedCategoryType = t;
            document.querySelectorAll('#categoryModal .type-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            // v1.41.52：整套图标 + 默认颜色跟着类型换，收入不再顶着支出那个餐饮图标
            const d = CAT_TYPE_DEFAULTS[t] || CAT_TYPE_DEFAULTS.expense;
            state.selectedIcon = d.icon;
            state.selectedColor = d.color;
            renderIconPicker();
            renderColorPicker();
            const h = document.getElementById('categoryModalTitle');
            if (h && !state.editingCategoryId) h.textContent = t === 'payment' ? '新建支付方式' : '新建分类';
        });
    });

    // Filter tabs
    document.querySelectorAll('.filter-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            state.transactionFilter = tab.dataset.filter;
            txnAnomalyOnly = false;
            document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            renderTransactions();
        });
    });

    // Search
    document.getElementById('searchInput').addEventListener('input', (e) => {
        state.searchQuery = e.target.value;
        renderTransactions();
    });

    // 月份筛选：通用年月轮盘（v1.39.73）
    initMonthFilterPanel();

    // 金额显示屏：允许直接键入/粘贴（v1.39.69）
    initAmountInput();

    // Report period
    document.querySelectorAll('.period-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.reportPeriod = btn.dataset.period;
            state.reportGranularity = null; // fall back to the period's natural granularity
            document.querySelectorAll('.period-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderReports();
        });
    });

    // Transactions list: lazy chunked rendering
    initTxnInfiniteScroll();

    // Report drill-down (metric cards / chart type / granularity)
    initReportDrillListeners();

    // Balance sheet view
    initBalanceListeners();
    initAccountEditModal();
    initRecurQueueModal();
    initInsClaimModal();

    // 四笔钱
    initFundListeners();

    // 投资收益
    initReturnListeners();

    // v1.41.77：回顾弹窗的「2026 年 10 月」也能直接点了 —— 和报表分析同一个年月轮盘。
    // 以前只能一期期按「上一期 / 下一期」翻，想跳到半年前要点六下。
    // 年报档不给月份列（月份没参与统计），和报表那边同一条规则。
    bindYmAnchorBtn('reviewYmBtn',
        () => {
            const mm = reviewMonth || _monthKeyNow();
            return { y: Number(mm.slice(0, 4)), m: Number(mm.slice(5, 7)) };
        },
        (y, m) => {
            const mm = String(m || 1).padStart(2, '0');
            reviewMonth = `${y}-${mm}`;
            renderReviewModal();
        },
        () => ({ withMonth: reviewTab !== 'year' }));

    // Report year/month selectors
    bindYmAnchorBtn('reportYmBtn',
        () => ({ y: state.reportYear || new Date().getFullYear(), m: state.reportMonth || (new Date().getMonth() + 1) }),
        (y, m) => { state.reportYear = y; state.reportMonth = m; renderReports(); },
        // 按年报时整列月份不出现（月份根本没参与统计）；年份 / 月份只列真有记录的
        () => ({
            withMonth: state.reportPeriod !== 'year',
            years: reportWheelYears(),
            monthsFor: reportWheelMonths,
        }));

    // Currency
    document.getElementById('currencySelect').addEventListener('change', (e) => {
        state.settings.currency = e.target.value;
        saveState();
        renderView(state.currentView);
        showToast('货币已更新', 'success');
    });

    // Theme：三档（浅色 / 深色 / 跟随系统）。高亮与图表重画统一由 applyTheme 走一遍，
    // 别在这里手动切 class，否则「跟随系统」时会和实际主题对不上。
    document.querySelectorAll('.theme-btn').forEach(btn => {
        btn.addEventListener('click', () => applyTheme(btn.dataset.theme));
    });

    // v1.41.77：全站模态补上无障碍语义。以前一个 role="dialog" 都没有，
    // 读屏软件把弹窗内容当成普通正文念，也不会报"打开了一个对话框"。
    // 这里只补属性（零风险）；焦点陷阱要逐个弹窗改，另说。
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
        const panel = overlay.querySelector('.modal');
        if (!panel) return;
        if (!panel.getAttribute('role')) panel.setAttribute('role', 'dialog');
        if (!panel.hasAttribute('aria-modal')) panel.setAttribute('aria-modal', 'true');
        const title = panel.querySelector('.modal-header h2, .modal-header h3');
        if (title && title.id && !panel.getAttribute('aria-labelledby')) {
            panel.setAttribute('aria-labelledby', title.id);
        }
    });

    // Modal overlay click to close
    document.querySelectorAll('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target !== overlay) return;
            // v1.41.77：统一走「关最上层」，别再自己切 class。
            // 以前这里只特判 categoryTxnModal，其余一律 classList.add('hidden') ——
            // 而「记一笔」「月度盘点」都是普通 .modal-overlay，于是手机上点一下外面
            // 就把整屏没保存的草稿丢了，连问都不问，还跳过 closeMonthlyModal 的月份回写。
            // 上一轮修 Esc 时写的注释「鼠标点遮罩是走确认的」正好说反了，这里一并改掉。
            closeTopmostOverlay();
        });
    });

    // Custom number pad: numbers, decimal, operators, backspace
    // v1.41.80：输入改到「按下那一刻」。原来这里只等 click，而按键变灰走的是 touchstart ——
    // 两条通道互相独立，于是出现用户连报三次的症状：按键明明亮了（touchstart 执行过），
    // 数字却没进（click 没到）。根因是 iOS 在 touchend 之后要留一小段时间判断「这是不是
    // 双击的第一下」，这段时间里下一根手指落下，这次的 click 就被判成多击手势的一部分丢掉。
    // 所以输入越快丢得越多，按一下停一下反而不丢 —— 与启动时间、手指是否滑动都无关。
    // 现在：有 Pointer Events 就按下即输入（与变灰同一时刻）；click 只留给没有 Pointer
    // Events 的老环境。数字键不再绑 click，天然不会重复计数。
    // 桌面键盘输入的路径不受影响（下面 keydown 里对数字键另有处理）。
    const __padHasPointer = typeof window.PointerEvent === 'function';
    document.querySelectorAll('.numpad-num, .numpad-op').forEach(btn => {
        const key = btn.dataset.key;
        if (__padHasPointer) {
            btn.addEventListener('pointerdown', (e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;   // 只认鼠标左键
                numpadPress(key);
            });
        } else {
            btn.addEventListener('click', () => numpadPress(key));
        }
    });
    document.getElementById('numpadBack').addEventListener('click', numpadBack);

    // v1.39.81：日期改了就把「月.日」显示层同步上（原生日期选择器选完会触发 change）
    {
        const dateInp = document.getElementById('dateInput');
        if (dateInp) {
            dateInp.addEventListener('change', syncDateDisplay);
            dateInp.addEventListener('input', syncDateDisplay);
        }
    }

    // v1.39.78：数字键盘的按压反馈（JS 兜底）
    // 为什么不能只靠 CSS 的 :active —— iOS Safari 在触摸设备上，:active 的表现
    // 依赖浏览器实现，按下瞬间常常看不到颜色变化（用户反馈"按了没反应"）。
    // 这里用 touchstart / touchend 显式切 .is-pressed 类，CSS 里同时认
    // :active 和 .is-pressed，两条路一起走，桌面和手机都稳。
    bindNumpadPressFeedback();

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
        const mod = e.metaKey || e.ctrlKey;
        // Cmd+N / Ctrl+N: Quick add (jumps to transactions view)
        if (mod && e.key === 'n') {
            e.preventDefault();
            switchView('transactions');
            openTransactionModal();
        }
        // Cmd+S / Ctrl+S: 保存月度账单（弹窗开着才管用；别让浏览器弹"保存网页"）
        if (mod && e.key === 's') {
            e.preventDefault();
            const mm = document.getElementById('monthlyModal');
            if (mm && !mm.classList.contains('hidden')) saveMonthly();
            return;
        }
        // Cmd+K / Ctrl+K: 跳到搜索框
        if (mod && e.key === 'k') {
            e.preventDefault();
            switchView('transactions');
            const si = document.getElementById('searchInput');
            if (si) { si.focus(); si.select(); }
            return;
        }
        // Escape: close only the overlay on top, so a drill-down list stays open behind it
        if (e.key === 'Escape') {
            closeTopmostOverlay();
        }
        // Enter in note input: Save (works since amount input is now readonly)
        if (e.key === 'Enter' && document.activeElement?.id === 'noteInput') {
            saveTransaction();
        }
        // Numeric / operator keys when the transaction modal is open.
        // Skipped while the caret sits in an editable field, so typing a note or a
        // date goes to that field instead of the calculator (and Enter doesn't double-save).
        const ae = document.activeElement;
        const typingInField = !!(ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT') && !ae.readOnly);
        if (!typingInField && !document.getElementById('transactionModal').classList.contains('hidden')) {
            if (/^[0-9.+\-]$/.test(e.key)) {
                e.preventDefault();
                numpadPress(e.key);
            } else if (e.key === 'Backspace') {
                e.preventDefault();
                numpadBack();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                saveTransaction();
            }
        }
    });

    // Traffic lights (just for fun)
    document.querySelector('.traffic-light-red').addEventListener('click', () => {
        showToast('记账本保持运行中', 'info');
    });
    document.querySelector('.traffic-light-yellow').addEventListener('click', () => {
        showToast('最小化功能暂未启用', 'info');
    });
    document.querySelector('.traffic-light-green').addEventListener('click', () => {
        showToast('记账本已就绪', 'info');
    });
}

// ---- Init ----
// ============================================================
//  v1.39.90：弹窗可以拉大拉小（右下角拖手柄）
//  需求：以前每个弹窗都是写死的尺寸，想看宽一点只能改代码。
//  做法：给每个弹窗右下角加一个手柄，拖动改宽高；宽高记在本地（localStorage），
//  下次打开还是这个大小。
//  ⚠️ 默认外观一点没动：只有真的拖过的弹窗才加 .modal-resized 变成三段式布局
//  （头脚固定、中间自己滚动），平时看到的排版跟以前一模一样。
// ============================================================
const MODAL_SIZE_KEY = 'bookkeeping_app_modal_size';
function _loadModalSizes() {
    try { return JSON.parse(localStorage.getItem(MODAL_SIZE_KEY) || '{}') || {}; } catch (e) { return {}; }
}
function _saveModalSizes(o) {
    try { localStorage.setItem(MODAL_SIZE_KEY, JSON.stringify(o)); } catch (e) { /* 存不下就算了 */ }
}
// 恢复上次拖出来的尺寸（只记尺寸，不记位置：位置记了窗口变小就跑到屏幕外了）
function applyModalSize(modal) {
    if (!modal || !modal.id) return;
    const s = _loadModalSizes()[modal.id];
    if (!s || !s.w) return;
    modal.classList.add('modal-resized');
    modal.style.width = s.w + 'px';
    if (s.h) modal.style.height = s.h + 'px';
}
function initModalResize() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.modal-overlay > .modal').forEach(modal => {
        if (modal.dataset.resizable === '1') return;
        modal.dataset.resizable = '1';
        applyModalSize(modal);
        const grip = document.createElement('div');
        grip.className = 'modal-resize-grip';
        grip.title = '拖这里可以拉大拉小这个窗口';
        modal.appendChild(grip);
        grip.addEventListener('mousedown', _onModalGripDown);
        grip.addEventListener('touchstart', _onModalGripDown, { passive: false });
    });
}
function _onModalGripDown(e) {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    const grip = e.currentTarget;
    const modal = grip.closest ? grip.closest('.modal') : null;
    if (!modal) return;
    const pt = (ev) => ((ev.touches && ev.touches[0]) ? ev.touches[0] : ev);
    const rect = modal.getBoundingClientRect();
    const s0 = pt(e);
    const startX = s0.clientX, startY = s0.clientY;
    const startW = rect.width, startH = rect.height;
    // 改成绝对定位、锚在当前左上角：弹窗默认是居中的，不锚住的话一拉宽两头都往屏幕外跑
    const left = rect.left, top = rect.top;
    modal.style.position = 'absolute';
    modal.style.left = left + 'px';
    modal.style.top = top + 'px';
    modal.style.margin = '0';
    modal.classList.add('modal-resized');
    const vw = window.innerWidth, vh = window.innerHeight;
    const MINW = 320, MINH = 200;
    const move = (ev) => {
        if (ev.cancelable) ev.preventDefault();
        const p = pt(ev);
        const w = Math.max(MINW, Math.min(startW + (p.clientX - startX), vw - left - 8));
        const h = Math.max(MINH, Math.min(startH + (p.clientY - startY), vh - top - 8));
        modal.style.width = w + 'px';
        modal.style.height = h + 'px';
    };
    const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        document.removeEventListener('touchmove', move);
        document.removeEventListener('touchend', up);
        const r = modal.getBoundingClientRect();
        const sizes = _loadModalSizes();
        sizes[modal.id] = { w: Math.round(r.width), h: Math.round(r.height) };
        _saveModalSizes(sizes);
        // 表格类弹窗拉宽后列宽要重算，否则数字会被切掉
        if (typeof fitMonthlyColWidths === 'function') fitMonthlyColWidths();
        if (typeof updateMonthlyDerived === 'function') updateMonthlyDerived();
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up);
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', up);
}

// v1.41.82：跨天重画。
// 流水表头上的「今天 / 昨天」是画页面那一刻算出来的死字符串，App 一直不关就永远停在
// 打开那天（用户 12-03 反馈：昨天手机记的一笔，今天在 Mac 上还显示「今天」，退出重开才对）。
// 每分钟看一眼日期变没变，变了就重画当前页；正开着弹窗就先不打断，等关掉再补。
let __renderedDay = null;
function checkDayRollover() {
    const today = _ymd(Date.now());
    if (!__renderedDay) { __renderedDay = today; return; }
    if (today === __renderedDay) return;
    if (document.querySelector('.modal-overlay:not(.hidden)')) return;   // 正在填表，别打断
    __renderedDay = today;
    renderView(state.currentView);
    updateSidebarSummary();
}

async function init() {
    try { localStorage.setItem('bk_init', 'start|' + Date.now()); } catch (e) { /* 排障标记，失败无所谓 */ }
    loadRemoteSyncConfig();
    loadState();
    requestPersistentStorage();   // v1.41.74：跟系统申请"别自动回收这份数据"（不支持就静默跳过）
    // v1.41.64：每次冷启动（右键退出再开），资产负债页和投资收益页都回到「月档 + 上个月」。
    // 当月钱还没记、要下月才填，显示当月/今年意义不大；年月本来就不落盘（启动即 null），
    // 但「月/年/全部」档位是落盘的 —— 上次停在年档就会显示「2026年」。这里把两个档位归一到月，
    // 具体月份由各处 prevMonthYM() 兜底成上月。只在这里设一次，运行期手动选的月份照旧保留。
    state.balancePeriod = 'month';
    state.returnPeriod = 'month';
    state.balanceYear = null; state.balanceMonth = null;
    state.returnYear = null; state.returnMonth = null;
    applyNavOrder();   // v1.41.68：恢复本机导航顺序（手机/Mac 各自独立）
    // 原生 Mac 壳已有系统真标题栏(含红绿灯)，网页这套假的(含红绿灯)直接藏掉，避免两套并存
    if (isElectron()) document.body.classList.add('native-shell');
    // 兜底：老账本 / 旧备份里的余额 id 统一成四段并清掉重复格（已在 loadState 内处理，这里不重复跑）。
    // 顺手把「加载示例数据」留下的 131 笔假账 + 4 条示例预算清掉（只跑一次，见函数里的签名说明）
    const _purged = purgeSampleData();
    pruneTombstones();
    applyTombstones();
    if (_purged) showToast('已清掉 ' + _purged + ' 条示例数据', 'success');
    refreshAppliedTheme();   // 老备份/旧存档里的异常值在这里兜底成 light，绝不会把 system 写进 DOM
    watchSystemTheme();      // 选了「跟随系统」时，系统深浅色变了就自动跟着切
    initEventListeners();
    initCategoryInteractions();
    initModalResize();      // v1.39.90：给所有弹窗装上右下角缩放手柄
    switchView(state.settings.defaultView || 'transactions');
    // 启动骨架：第一屏渲染完立刻移除，避免白屏（B 优化）
    const _bl = document.getElementById('bootLoading'); if (_bl) _bl.remove();
    // v1.41.74：第一屏画完再问"账本不见了，要不要从本地副本恢复"，免得挡在加载动画前面
    setTimeout(maybeAskRestoreFromPrev, 500);

    // v1.41.82：跨天自动重画（实现见 checkDayRollover）。启动时先记住今天。
    __renderedDay = _ymd(Date.now());
    setInterval(checkDayRollover, 60000);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkDayRollover();
    });

    // v1.41.10：加密开着就先盖锁屏、只输一次口令，再往下跑同步。
    // 放在首屏渲染之后、任何同步链路之前：底下已经是完整的界面（会被糊掉），
    // 而 iCloud / Gist 都还没开始要钥匙，正好堵住「启动要输两次」。
    await startupUnlockGate();

    // 桌面版：先把 iCloud 上的账本拉下来合并，再决定要不要塞示例数据，
    // 否则新机器上示例数据会和真实数据混在一起。
    if (isElectron()) {
        await initICloudSync();
        normalizeBalanceIds();   // 同步拉下来的账本可能是老格式，收一遍口子再渲染
        normalizeReturnIds();
        const _p2 = purgeSampleData();   // iCloud 合并发来的账本里也可能带着示例残留
        if (_p2) showToast('已清掉 ' + _p2 + ' 条示例数据', 'success');
        applyTombstones();
        renderView(state.currentView);
        updateSidebarSummary();
    }

    // 关页面 / 切到后台时把待写入的数据立刻落盘
    window.addEventListener('pagehide', () => { __sessionSecret = ''; if (__saveTimer) flushState(); });
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && __saveTimer) flushState();
    });

    // 首访自动播种示例数据这条已经整个拿掉了（v1.39.26）：示例数据会和真实数据混在一起，
    // 用户根本分不清哪条是演示的、哪条是自己记的，清理还容易误删真数据。
    // 空账本就是空账本，想试软件直接自己记一笔即可。

    // 启动自动弹"记一笔"：本机偏好 autoOpenAdd 开启，或 URL 带 ?action=add（iOS 快捷指令"打开 URL"打开网站记账）时
    let _autoOpen = !!state.settings.autoOpenAdd;
    try {
        const _params = new URLSearchParams(location.search);
        if (_params.get('action') === 'add') _autoOpen = true;
    } catch (e) { /* 老浏览器无 URLSearchParams，忽略 */ }
    if (_autoOpen) {
        setTimeout(() => openTransactionModal(), 400);
    }

    // Warm up Chart.js in the background once the first screen is on screen
    setTimeout(() => { if (typeof Chart === 'undefined') loadChartLib().catch(() => {}); }, 1200);

    // Initialize iCloud sync (web/PWA has no native bridge, this just renders the manual UI)
    if (!isElectron()) setTimeout(() => initICloudSync(), 500);

    // 云同步（Gist）：iPhone / Mac / 浏览器共用同一本账
    startRemotePolling();                       // 未配置时内部直接跳过
    if (remoteSyncReady()) setTimeout(() => remoteSyncCycle('startup'), 1200);
    setTimeout(() => checkTokenExpiryReminder(false), 3000);   // 启动后顺带检查 Token 是否临近/已过期

    // 周期记账补记：放在 iCloud 拉取之后，避免拿旧副本重复生成
    setTimeout(() => { try { runRecurringRules(true); } catch (e) { console.error('recurring failed', e); } }, 2500);

    // 桌面版没法自己更新，启动时悄悄比一下线上版本，有新版就提示重装 dmg。
    if (isElectron()) setTimeout(() => { checkAppUpdate('startup').catch(() => {}); }, 4000);

    // 网页/PWA：改成缓存优先后，新版本会滞后一个版本才生效，所以启动时查一下
    // service worker 是否有待生效的更新，有就弹"新版本已就绪"提示（原逻辑已有，
    // 只是启动时不调）。不阻塞首屏。
    if (!isElectron()) setTimeout(() => { checkForUpdate().catch(() => {}); }, 5000);
}

// Mac 浏览器上，鼠标悬停在数字输入框上滚动滚轮会改值，录入时极易误触改了金额。
// 原生 app（WKWebView）没有这个行为，这里统一在网页里关掉：滚轮打到数字框时阻止默认改值。
document.addEventListener('wheel', function (e) {
    const t = e.target;
    if (t && t.tagName === 'INPUT' && t.type === 'number') {
        e.preventDefault();
    }
}, { passive: false });

// ⚠️ 致命坑（v1.39.26 修）：只挂 DOMContentLoaded 是不够的。
// 原生壳（WKWebView）在「会话恢复」场景下会把上一轮的页面文档直接还原 ——
// 那时 document 早已 readyState==='complete'、DOMContentLoaded 早就 fire 完了，
// 这个监听器永远等不到 → init() 一次都不跑 → 页面看着在、但所有数据逻辑全部没启动
// （连「清示例数据」这类启动时该做的事都跳过）。
// 所以必须补一次 readyState 判断：已经好了就直接动手，别再干等。
// ==================== v1.41.15：借出款台账 / 回顾报告 / 收益率缺料清单 ====================
function _todayISO() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function _monthKeyNow() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
}
function _fmtY(v) { return formatCurrency(Math.round((Number(v) || 0) * 100) / 100); }

// ---- 借出款：登记 / 修改 / 标记已还 / 删除 ----
let lendingEditingId = null;
function openLendingModal(id) {
    const m = document.getElementById('lendingModal');
    if (!m) return;
    const rec = id ? (state.lendings || []).find(l => l.id === id) : null;
    const gv = k => document.getElementById(k);
    lendingEditingId = rec ? rec.id : '';
    gv('lendingId').value = lendingEditingId;
    gv('lendingPerson').value = rec ? (rec.person || '') : '';
    gv('lendingAmount').value = rec ? rec.amount : '';
    gv('lendingDate').value = rec ? (rec.lendDate || '') : _todayISO();
    gv('lendingDue').value = rec ? (rec.dueDate || '') : '';
    gv('lendingModalTitle').textContent = rec ? '修改借出款' : '记一笔借出';
    m.classList.remove('hidden');
    raiseOverlay(m);
}
function closeLendingModal() {
    const m = document.getElementById('lendingModal');
    if (m) m.classList.add('hidden');
}
// v1.41.17：从月度账单那一行 / 资产构成那一行点进来，按「当前查看的月份」列明细。
// 纯只读，不写 state.balances —— 数字来源仍是台账，避免和余额格双算。
function openLendingDetail(month) {
    const box = document.getElementById('lendingDetailModal');
    if (!box) return;
    const m = month || (typeof getModalMonth === 'function' ? getModalMonth('monthly') : '') || _monthKeyNow();
    const list = lendingActiveAt(m);
    const total = list.reduce((s, l) => s + (Number(l.amount) || 0), 0);
    const title = document.getElementById('lendingDetailTitle');
    if (title) title.textContent = `${m.replace('-', '年')}月 · 借出款`;
    const rows = document.getElementById('lendingDetailList');
    if (rows) rows.innerHTML = list.length
        ? list.map(l => {
            const due = l.dueDate ? `说好 ${_esc(String(l.dueDate).slice(0, 10))} 还` : '没填预计还款时间';
            return `<div class="rr-row lend-detail-row">
                <span>借给 <b>${_esc(l.person || '未填')}</b> · ${_esc(String(l.lendDate || '').slice(0, 10))} 借出 · ${due}</span>
                <b>${_esc(_fmtY(l.amount))}</b></div>`;
        }).join('') + `<div class="rr-row lend-detail-row"><span>这个月未还合计</span><b>${_esc(_fmtY(total))}</b></div>`
        : '<div class="rr-row"><span>这个月没有还没还的借出款</span></div>';
    box.classList.remove('hidden');
    raiseOverlay(box);
}
function closeLendingDetail() {
    const box = document.getElementById('lendingDetailModal');
    if (box) box.classList.add('hidden');
}
// 台账一有变动，三处跟着重画：卡片、资产负债页、以及开着的月度账单那一行。
function refreshLendingViews() {
    renderLendingCard();
    if (typeof renderBalance === 'function') renderBalance();
    const mm = document.getElementById('monthlyModal');
    if (mm && !mm.classList.contains('hidden') && typeof renderMonthlyEntry === 'function') renderMonthlyEntry();
}
function saveLending() {
    const gv = k => document.getElementById(k);
    const person = String(gv('lendingPerson').value || '').trim();
    const amount = Number(gv('lendingAmount').value);
    const lendDate = String(gv('lendingDate').value || '');
    const dueDate = String(gv('lendingDue').value || '');
    if (!person) { showToast('请填谁借的', 'error'); return; }
    if (!(amount > 0)) { showToast('金额要大于 0', 'error'); return; }
    if (!lendDate) { showToast('请填借款时间', 'error'); return; }
    if (dueDate && dueDate < lendDate) { showToast('预计还款时间不能早于借款时间', 'error'); return; }
    if (!Array.isArray(state.lendings)) state.lendings = [];
    const now = Date.now();
    const id = String(gv('lendingId').value || '');
    const rec = id ? state.lendings.find(l => l.id === id) : null;
    if (rec) Object.assign(rec, { person, amount, lendDate, dueDate, updatedAt: now });
    else state.lendings.push({ id: 'lend_' + uid(), person, amount, lendDate, dueDate, repaidAt: '', createdAt: now, updatedAt: now });
    saveState();
    closeLendingModal();
    refreshLendingViews();
    showToast('记下了，这笔钱会自动出现在资产负债表里', 'success');
}
function toggleLendingRepaid(id) {
    const rec = (state.lendings || []).find(l => l.id === id);
    if (!rec) return;
    rec.repaidAt = rec.repaidAt ? '' : _todayISO();
    rec.updatedAt = Date.now();
    saveState();
    refreshLendingViews();
}
function deleteLending(id) {
    const rec = (state.lendings || []).find(l => l.id === id);
    if (!rec) return;
    if (!confirm('删掉这笔借出款记录？所有月份的资产负债表里它都会一起消失，8 秒内可以撤回。')) return;
    const snapshot = Object.assign({}, rec);   // 删之前的样子，撤销时整份写回
    rec.deletedAt = Date.now();
    rec.updatedAt = Date.now();
    saveState();
    refreshLendingViews();
    showLendingUndoToast(rec.person || '未填', snapshot);
}
// v1.41.18：8 秒撤回。删除是软删，记录还在 state.lendings 里，把快照写回、清掉 deletedAt 即可。
// 快照由每个 toast 的闭包自己拿着，连删几笔也能各撤各的，不会互相覆盖。
function undoLendingDelete(snapshot) {
    if (!snapshot || !snapshot.id) return;
    let rec = (state.lendings || []).find(l => l.id === snapshot.id);
    if (!rec) {
        if (!Array.isArray(state.lendings)) state.lendings = [];
        rec = Object.assign({}, snapshot);
        state.lendings.push(rec);
    } else Object.assign(rec, snapshot);
    delete rec.deletedAt;                 // 快照里没这个键，得显式清，否则还是被 lendingList 过滤掉
    rec.updatedAt = Date.now();           // 比云端的删除新，同步时不会被搬回来
    saveState();
    refreshLendingViews();
    showToast('已撤回，这笔借出款恢复了', 'success');
}
function showLendingUndoToast(name, snapshot) {
    const container = document.getElementById('toastContainer');
    if (!container) { showToast('已删除借出款', 'success'); return; }
    const toast = document.createElement('div');
    toast.className = 'toast undo lend-undo';
    toast.innerHTML = `<i class="fa-solid fa-trash-arrow-up"></i> 已删除「${_esc(name)}」的借出款`
        + `<button class="toast-undo-btn" type="button">撤销</button>`;
    const btn = toast.querySelector('.toast-undo-btn');
    if (btn) btn.addEventListener('click', () => { undoLendingDelete(snapshot); toast.remove(); });
    container.appendChild(toast);
    setTimeout(() => { toast.classList.add('fade-out'); setTimeout(() => toast.remove(), 300); }, 8000);
}
function renderLendingCard() {
    const card = document.getElementById('lendingCard');
    const box = document.getElementById('lendingList');
    if (!card || !box) return;
    // v1.41.16：入口必须常驻。空台账时整张卡片藏起来的话，唯一的「记一笔借出」
    // 按钮也跟着消失，第一笔永远登记不了（要有一笔记录才能看见入口的死锁）。
    card.classList.remove('hidden');
    const list = lendingList().slice().sort((a, b) => String(b.lendDate || '').localeCompare(String(a.lendDate || '')));
    const sub = document.getElementById('lendingSub');
    if (!list.length) {
        if (sub) sub.textContent = '';
        box.innerHTML = '<div class="lend-empty">还没有借出款。别人欠你的钱记在这里，填一次就每个月自动并进总资产，不用在「月度盘点」里重复填。</div>';
        return;
    }
    const open = list.filter(l => !l.repaidAt);
    const total = open.reduce((s, l) => s + (Number(l.amount) || 0), 0);
    if (sub) sub.textContent = `未还 ${open.length} 笔 · 合计 ${maskMoney(total)}（已自动计入总资产）`;
    box.innerHTML = list.map(l => {
        const due = l.dueDate ? `预计 ${_esc(l.dueDate)} 还` : '没填预计还款时间';
        const tag = l.repaidAt
            ? `<span class="lend-tag done">已于 ${_esc(l.repaidAt)} 归还</span>`
            : '<span class="lend-tag">未还</span>';
        return `<div class="lend-row">
            <span class="lend-who">${_esc(l.person || '未填')}</span>
            <span class="lend-amt">${maskMoney(Number(l.amount) || 0)}</span>
            <span class="lend-date">借于 ${_esc(l.lendDate || '—')} · ${due}</span>
            ${tag}
            <span class="lend-ops">
                <button class="link-btn" onclick="toggleLendingRepaid('${_esc(l.id)}')">${l.repaidAt ? '撤销已还' : '标记已还'}</button>
                <button class="link-btn" onclick="openLendingModal('${_esc(l.id)}')">修改</button>
                <button class="link-btn danger" onclick="deleteLending('${_esc(l.id)}')">删除</button>
            </span>
        </div>`;
    }).join('');
}

// ---- 月度 / 年度回顾：自动报告（只给事实）+ 自己写的一段话 ----
let reviewTab = 'month';
let reviewMonth = null;
// v1.41.57：从哪个页面点进来的，只决定「开场先看哪块」，不影响写在哪、存到哪。
let reviewFrom = '';   // '' | 'reports' | 'returns' | 'balance' 
// v1.41.56：可以带「哪一期 + 月报还是年报」打开。
// tab='month' 时 key 是 'YYYY-MM'，tab='year' 时 key 是 'YYYY'；
// 不传参数仍是老行为（停在原来那一期），回顾 / 月报按钮点开不受影响。
function openReviewModal(tab, key, from) {
    const m = document.getElementById('reviewModal');
    if (!m) return;
    if (from === 'reports' || from === 'returns' || from === 'balance') reviewFrom = from;
    else reviewFrom = '';   // 不传来源 = 老行为（顶部按钮 / 直接调用），用默认开场
    if (tab === 'month' || tab === 'year') reviewTab = tab;
    if (key) {
        reviewMonth = tab === 'year'
            ? `${String(key).slice(0, 4)}-01`
            : String(key).slice(0, 7);
    }
    if (!reviewMonth) reviewMonth = _monthKeyNow();
    m.classList.remove('hidden');
    raiseOverlay(m);
    renderReviewModal();
}
function closeReviewModal() {
    const m = document.getElementById('reviewModal');
    if (m) m.classList.add('hidden');
}
function setReviewTab(t) { reviewTab = (t === 'year') ? 'year' : 'month'; renderReviewModal(); }
function stepReviewMonth(delta) {
    const cur = reviewMonth || _monthKeyNow();
    const p = cur.split('-').map(Number);
    const step = (reviewTab === 'year' ? 12 : 1) * delta;
    const d = new Date(p[0], p[1] - 1 + step, 1);
    reviewMonth = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    renderReviewModal();
}
function renderReviewModal() {
    const auto = document.getElementById('reviewAuto');
    if (!auto) return;
    const month = reviewMonth || _monthKeyNow();
    const year = month.slice(0, 4);
    const gv = k => document.getElementById(k);
    if (gv('reviewPeriodLabel')) gv('reviewPeriodLabel').textContent = reviewTab === 'year'
        ? `${year} 年` : `${month.slice(0, 4)} 年 ${Number(month.slice(5, 7))} 月`;
    if (gv('reviewTabMonth')) gv('reviewTabMonth').classList.toggle('active', reviewTab === 'month');
    if (gv('reviewTabYear')) gv('reviewTabYear').classList.toggle('active', reviewTab === 'year');
    auto.innerHTML = reviewAutoHTML(month, year);
    const kind = reviewTab === 'year' ? 'yearly' : 'monthly';
    const key = reviewTab === 'year' ? year : month;
    const saved = (state.reviews && state.reviews[kind] && state.reviews[kind][key]) || null;
    const alive = saved && !saved.deletedAt ? saved : null;   // 墓碑只用来告诉另一台设备「这期删过了」
    if (gv('reviewText')) gv('reviewText').value = alive ? (alive.text || '') : '';
    if (gv('reviewTextLabel')) gv('reviewTextLabel').textContent = reviewTab === 'year' ? '这一年想记的话' : '这个月想记的话';
    if (gv('reviewSaved')) gv('reviewSaved').textContent = alive && alive.updatedAt ? '已保存过' : '';
    renderReviewHistory(kind);
}
function saveReviewText() {
    const month = reviewMonth || _monthKeyNow();
    const kind = reviewTab === 'year' ? 'yearly' : 'monthly';
    const key = reviewTab === 'year' ? month.slice(0, 4) : month;
    const text = String((document.getElementById('reviewText') || {}).value || '').trim();
    if (!state.reviews || typeof state.reviews !== 'object') state.reviews = { monthly: {}, yearly: {} };
    if (!state.reviews[kind] || typeof state.reviews[kind] !== 'object') state.reviews[kind] = {};
    const now = Date.now();
    if (!text) {
        // v1.41.44：本机也开始存回顾了，直接 delete 会让「已清空」在重启后复活，
        // 也传不到另一台设备。留一条带 deletedAt 的墓碑，同步按 updatedAt 较新胜自然覆盖。
        if (state.reviews[kind][key]) state.reviews[kind][key] = { text: '', updatedAt: now, deletedAt: now };
    } else {
        state.reviews[kind][key] = { text, updatedAt: now };
    }
    saveState();
    const hint = document.getElementById('reviewSaved');
    if (hint) hint.textContent = text ? '已保存' : '已清空';
    renderReviewHistory(kind);
}
function renderReviewHistory(kind) {
    const box = document.getElementById('reviewHistory');
    if (!box) return;
    const map = (state.reviews && state.reviews[kind]) || {};
    const keys = Object.keys(map).filter(k => map[k] && map[k].text).sort().reverse();
    if (!keys.length) { box.innerHTML = ''; return; }
    // v1.41.59：历史整段收进折叠，首屏留给「这一期的重点 + 一个输入框」；内容一条没删，点开照旧看。
    box.innerHTML = `<details class="rr-hist"><summary>以前写的 · ${keys.length} 期</summary>`
        + keys.slice(0, 24).map(k =>
            `<div class="review-hist-row"><b>${_esc(k)}</b><span>${_esc(map[k].text)}</span></div>`).join('')
        + '</details>';
}
// 一屏四行：收支结余（带近 6 个月均值）、分类前五、净资产与当月收益、习惯统计。
// 全部是已有数据的加减和排序，不写任何数、不给「应该花多少」这类判断。
function reviewMonthReportHTML(month) {
    // v1.41.77：口径跟随当前成员筛选，不再写死全家。
    // 以前收支按全家、家底也按 'all'，而旁边的净资产桥按 state.balanceOwner 过滤 ——
    // 家庭模式下从资产负债页点回顾，同一个月的净资产两个地方对不上。
    // 收支一起按成员过滤，不然报告内部就自相矛盾（收支全家、家底只有本人）。
    const owner = state.balanceOwner || 'all';
    const inScope = t => owner === 'all' || t.member === owner;
    const scopeTxt = owner === 'all' ? '全家' : `${owner}（当前筛选）`;
    const txns = state.transactions.filter(t => getMonthKey(t.date) === month && inScope(t));
    const sumOf = (rows) => rows.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const inc = sumOf(txns.filter(t => t.type === 'income'));
    const exp = sumOf(txns.filter(t => t.type === 'expense'));
    let cursor = month, sum6 = 0, n6 = 0;
    for (let i = 0; i < 6; i++) {
        cursor = previousMonthOf(cursor);
        if (!cursor) break;
        const rows = state.transactions.filter(t => t.type === 'expense' && getMonthKey(t.date) === cursor && inScope(t));
        if (rows.length) { sum6 += sumOf(rows); n6++; }
    }
    const avg6 = n6 ? sum6 / n6 : null;
    const byCat = {};
    txns.filter(t => t.type === 'expense').forEach(t => {
        const k = t.categoryId || 'other';
        byCat[k] = (byCat[k] || 0) + (Number(t.amount) || 0);
    });
    const catName = id => {
        const c = state.categories.find(x => x.id === id);
        return c ? (c.name || c.label || id) : id;
    };
    const top5 = Object.keys(byCat).sort((a, b) => byCat[b] - byCat[a]).slice(0, 5)
        .map(k => `${_esc(catName(k))} ${_fmtY(byCat[k])}（${exp > 0 ? (byCat[k] / exp * 100).toFixed(1) : '0.0'}%）`).join(' · ');
    const t = totalsFromCat(balancesByCat(month, owner));
    const rmap = returnsAtMonth(month, owner);
    const profit = Object.keys(rmap).reduce((s, k) => s + (Number(rmap[k]) || 0), 0);
    const days = new Set(txns.map(x => String(x.date).slice(0, 10))).size;
    const noNote = txns.filter(x => !String(x.note || '').trim()).length;
    return `<div class="review-report">
        <div class="rr-row"><span class="rr-k">收支结余</span><span class="rr-v">支出 ${_fmtY(exp)} · 收入 ${_fmtY(inc)} · 结余 ${_fmtY(inc - exp)}${avg6 !== null ? `<em>近 6 个月月均支出 ${_fmtY(avg6)}</em>` : ''}</span></div>
        <div class="rr-row"><span class="rr-k">分类前五</span><span class="rr-v">${top5 || '这个月没有支出记录'}</span></div>
        <div class="rr-row"><span class="rr-k">家底与投资</span><span class="rr-v">净资产 ${_fmtY(t.net)}（资产 ${_fmtY(t.asset)} / 负债 ${_fmtY(t.liability)}）· 当月投资收益 ${_fmtY(profit)}<em>${scopeTxt}口径</em></span></div>
        <div class="rr-row"><span class="rr-k">记账习惯</span><span class="rr-v">记了 ${days} 天 · 共 ${txns.length} 笔 · ${noNote} 笔没写备注</span></div>
    </div>`;
}
function reviewYearPageHTML(year) {
    const months = [];
    for (let i = 1; i <= 12; i++) months.push(year + '-' + String(i).padStart(2, '0'));
    // v1.41.77：同月报——口径跟随成员筛选，和净资产桥保持一致
    const ownerY = state.balanceOwner || 'all';
    const inScopeY = t => ownerY === 'all' || t.member === ownerY;
    let yearExp = 0, yearInc = 0, yearProfit = 0;
    months.forEach(m => {
        state.transactions.forEach(t => {
            if (getMonthKey(t.date) !== m || !inScopeY(t)) return;
            if (t.type === 'expense') yearExp += Number(t.amount) || 0;
            else if (t.type === 'income') yearInc += Number(t.amount) || 0;
        });
        const rm = returnsAtMonth(m, ownerY);
        Object.keys(rm).forEach(k => { yearProfit += Number(rm[k]) || 0; });
    });
    const withBal = months.filter(m => monthHasRecords(m));
    let delta = null;
    if (withBal.length > 1) {
        delta = totalsFromCat(balancesByCat(withBal[withBal.length - 1], ownerY)).net
              - totalsFromCat(balancesByCat(withBal[0], ownerY)).net;
    }
    const notes = months.filter(m => state.reviews && state.reviews.monthly && state.reviews.monthly[m] && state.reviews.monthly[m].text)
        .map(m => `<div class="review-hist-row"><b>${m}</b><span>${_esc(state.reviews.monthly[m].text)}</span></div>`).join('');
    return `<div class="review-report rr-year">
        <div class="rr-big"><span>一年总支出</span><b>${_fmtY(yearExp)}</b></div>
        <div class="rr-big"><span>一年净结余</span><b>${_fmtY(yearInc - yearExp)}</b></div>
        <div class="rr-big"><span>一年投资收益</span><b>${_fmtY(yearProfit)}</b></div>
        <div class="rr-big"><span>净资产增加</span><b>${delta === null ? '—' : _fmtY(delta)}</b></div>
        <div class="rr-foot">净资产增加按这一年内第一次与最后一次有余额记录的月份相减，不是预测。</div>
        <div class="rr-notes"><div class="review-history-title">这一年写过的月度备注</div>${notes || '<div class="review-empty">这一年还没写过月度备注</div>'}</div>
    </div>`;
}

// ---- v1.41.57：回顾页按「从哪来」换开场；填写仍只有一处，全程只读 ----
// 只拼 HTML，不写任何数；state.reviews / #reviewText / saveReviewText 一行不动。
function reviewScope(month, isYear) {
    const key = isYear ? month.slice(0, 4) : month;
    return state.transactions.filter(t => {
        const k = String(getMonthKey(t.date));
        return isYear ? k.slice(0, 4) === key : k === key;
    });
}
function reviewSum(rows, type) {
    return rows.filter(t => t.type === type).reduce((s, t) => s + (Number(t.amount) || 0), 0);
}
function reviewCatName(id) {
    const c = state.categories.find(x => x.id === id);
    return c ? (c.name || c.label || id) : id;
}
function reviewAvgExpense6(month) {
    let cursor = month, sum = 0, n = 0;
    for (let i = 0; i < 6; i++) {
        cursor = previousMonthOf(cursor);
        if (!cursor) break;
        const rows = state.transactions.filter(t => t.type === 'expense' && getMonthKey(t.date) === cursor);
        if (rows.length) { sum += reviewSum(rows, 'expense'); n++; }
    }
    return n ? sum / n : null;
}
function reviewCatTop(rows, type, limit) {
    const map = {};
    rows.filter(t => t.type === type).forEach(t => {
        const k = t.categoryId || 'other';
        map[k] = (map[k] || 0) + (Number(t.amount) || 0);
    });
    return Object.keys(map).sort((a, b) => map[b] - map[a]).slice(0, limit)
        .map(k => ({ name: reviewCatName(k), amount: map[k] }));
}
function reviewHeroHTML(exp, avg6, isYear, yearNet, yearExp, delta) {
    let cls = 'flat', val, sub;
    if (isYear) {
        cls = yearNet >= 0 ? 'good' : 'bad';
        val = `一年净结余 ${_fmtY(yearNet)}`;
        sub = `一年总支出 ${_fmtY(yearExp)} · 净资产增加 ${delta === null ? '—' : _fmtY(delta)}`;
    } else if (avg6 === null) {
        val = `这个月支出 ${_fmtY(exp)}`;
        sub = '还没有足够的历史月份可比';
    } else {
        const diff = exp - avg6;
        cls = diff > 0 ? 'bad' : (diff < 0 ? 'good' : 'flat');
        val = diff > 0 ? `比平时多花 ${_fmtY(diff)}`
            : (diff < 0 ? `比平时少花 ${_fmtY(-diff)}` : '和平时一样');
        sub = `这个月支出 ${_fmtY(exp)} · 前 6 个月平均 ${_fmtY(avg6)}`;
    }
    return reviewHeroShell(cls, val, sub);
}
// v1.41.58：三种开场共用同一层壳，整页始终只有一个彩色重点块。
function reviewHeroShell(cls, val, sub) {
    return `<div class="rr-hero ${cls}">
        <div class="rr-hero-val">${val}</div>
        <div class="rr-hero-sub">${sub}</div>
    </div>`;
}
// 资产负债来源：第一眼只看「净资产增减 + 跟去年比」。
function reviewBalanceHeroHTML(b, prev, isYear) {
    if (!reviewUsableBridge(b)) {
        return reviewHeroShell('flat', '净资产变动 —', '还没有足够的余额记录可对照');
    }
    const d = b.delta;
    const cls = d > 0 ? 'good' : (d < 0 ? 'bad' : 'flat');
    const val = d > 0 ? `净资产增加 ${_fmtY(d)}`
        : (d < 0 ? `净资产减少 ${_fmtY(-d)}` : '净资产没变');
    const period = isYear ? '去年' : '去年同月';
    let sub;
    if (!reviewUsableBridge(prev)) {
        sub = `${period}没有可对照的余额记录`;
    } else {
        const pd = prev.delta;
        const gap = d - pd;
        const cmp = gap > 0 ? `比${period}多 ${_fmtY(gap)}`
            : (gap < 0 ? `比${period}少 ${_fmtY(-gap)}` : `跟${period}一样`);
        sub = `${period}${pd > 0 ? '增加' : (pd < 0 ? '减少' : '没变')}${pd === 0 ? '' : ' ' + _fmtY(Math.abs(pd))} · ${cmp}`;
    }
    return reviewHeroShell(cls, val, sub);
}
// 投资收益来源：第一眼只看收益率，金额放下面。
function reviewReturnsHeroHTML(stats, isYear) {
    const rate = stats && stats.rate !== null && isFinite(stats.rate) ? stats.rate : null;
    const cls = rate === null ? 'flat' : (rate >= 0 ? 'good' : 'bad');
    const val = rate === null ? '投资收益率 —' : `投资收益率 ${pctText(rate)}`;
    const sub = isYear ? '这一年按每月连乘算出来的，没做年化折算' : '这个月的收益率，没做年化折算';
    return reviewHeroShell(cls, val, sub);
}
function reviewBarsHTML(top, total) {
    if (!top.length) return '<div class="rr-empty">这一期没有支出记录</div>';
    const max = top[0].amount || 1;
    return `<div class="rr-bars">${top.map(c => {
        const pct = total > 0 ? (c.amount / total * 100).toFixed(1) : '0.0';
        const w = Math.max(4, Math.round(c.amount / max * 100));
        return `<div class="rr-bar-row">
            <span class="rr-bar-name">${_esc(c.name)}</span>
            <span class="rr-bar-track"><span class="rr-bar-fill" style="width:${w}%"></span></span>
            <span class="rr-bar-val">${_fmtY(c.amount)} · ${pct}%</span>
        </div>`;
    }).join('')}</div>`;
}
function reviewIncomeHTML(rows, inc) {
    if (!inc) return '<div class="rr-empty">这一期没有收入记录</div>';
    const top = reviewCatTop(rows, 'income', 4);
    if (!top.length) return `<div class="rr-kv">收入 ${_fmtY(inc)}</div>`;
    return `<div class="rr-kv">${top.map(c => `${_esc(c.name)} ${_fmtY(c.amount)}`).join(' · ')}</div>`;
}
function reviewBridgeForMonth(m) {
    try { return netWorthBridge(m); } catch (e) { return null; }
}
function reviewBridgeForYear(y) {
    try {
        const all = balanceMonths();
        const inYear = all.filter(m => m.slice(0, 4) === String(y));
        if (inYear.length < 2) return null;
        const cur = inYear[inYear.length - 1];
        const prevYear = all.filter(m => m.slice(0, 4) === String(y - 1));
        const prev = prevYear.length ? prevYear[prevYear.length - 1] : previousMonthOf(inYear[0]);
        const range = prev ? monthsBetween(prev, cur) : [cur];
        return netWorthBridge(cur, prev, range.length ? range : [cur]);
    } catch (e) { return null; }
}
function reviewBridgeFor(month, isYear) {
    return isYear ? reviewBridgeForYear(Number(month.slice(0, 4))) : reviewBridgeForMonth(month);
}
// 去年同一期：月报档 = 去年同月，年报档 = 上一年整年。
function reviewPrevBridge(month, isYear) {
    if (isYear) return reviewBridgeForYear(Number(month.slice(0, 4)) - 1);
    const p = month.split('-');
    return reviewBridgeForMonth(`${Number(p[0]) - 1}-${p[1]}`);
}
function reviewUsableBridge(b) {
    return !!b && b.openKnown && b.closeKnown;
}
function reviewCompareHTML(b, prev, isYear) {
    if (!reviewUsableBridge(b) || !reviewUsableBridge(prev)) {
        return '<div class="rr-sec">跟去年比</div><div class="rr-empty">去年没有可对照的余额记录</div>';
    }
    const period = isYear ? '去年' : '去年同月';
    const items = [
        ['净结余', b.saved - prev.saved],
        ['投资收益', b.profit - prev.profit],
    ];
    return `<div class="rr-sec">跟去年比</div><div class="rr-compare">${items.map(([k, d]) => {
        const txt = d > 0 ? `比${period}多 ${_fmtY(d)}`
            : (d < 0 ? `比${period}少 ${_fmtY(-d)}` : `跟${period}一样`);
        return `<div class="rr-cmp-row"><span>${k}</span><b>${txt}</b></div>`;
    }).join('')}</div>`;
}
function reviewBridgeHTML(b, isYear, prev) {
    if (!b) return '<div class="rr-empty">还没有足够的余额记录可对照</div>';
    const lab = isYear ? '这一年' : '这个月';
    const rows = [
        ['期初净资产', b.open, true],
        [`＋ ${lab}结余（收入 ${_fmtY(b.income)} − 支出 ${_fmtY(b.expense)}）`, b.saved, false],
        ['＋ 投资收益', b.profit, false],
        ['＋ 固定资产变动', b.fixedMove, false],
        ['＝ 期末净资产', b.close, true],
        ['净资产变动', b.delta, false],
        ['待核对差额（只标出来，不猜是什么）', b.unexplained, false],
    ];
    return `<div class="rr-bridge">${rows.map(([k, v, total]) => {
        const diff = k === '净资产变动' || k.indexOf('待核对') === 0;
        return `<div class="rr-br-row${total ? ' total' : ''}${diff ? ' diff' : ''}"><span>${k}</span><b>${_fmtY(v)}</b></div>`;
    }).join('')}
        <div class="rr-foot">拆解跟着资产负债页当前选的家人走；对不上的那部分只标出来，不猜它是什么。</div>
    </div>` + (prev !== undefined ? reviewCompareHTML(b, prev, isYear) : '');
}
function reviewSavedNoteHTML(kind, key) {
    const rec = state.reviews && state.reviews[kind] && state.reviews[kind][key];
    const text = rec && !rec.deletedAt ? String(rec.text || '').trim() : '';
    return `<div class="rr-note"><div class="rr-note-t">这一期你写过的话</div>
        <div class="rr-note-b">${text ? _esc(text) : '这一期还没写过说明'}</div></div>`;
}
function reviewReturnMonths(month, isYear) {
    return isYear
        ? Array.from({ length: 12 }, (_, i) => `${month.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`)
        : [month];
}
function reviewReturnStats(months) {
    let profit = 0;
    (months || []).forEach(m => {
        const rm = returnsAtMonth(m, 'all');
        Object.keys(rm).forEach(k => { profit += Number(rm[k]) || 0; });
    });
    let rate = null;
    try { const c = portfolioCumulative(months || [], 'all'); rate = c.cumulative; } catch (e) {}
    return { profit, rate };
}
function reviewReturnsHTML(months, stats) {
    const st = stats || reviewReturnStats(months);
    return `<div class="rr-sec">这一期的投资收益金额</div>
        <div class="rr-kv">投资收益 ${_fmtY(st.profit)}</div>`;
}
function reviewFocusHTML(from, month, isYear, rows, exp, inc, bridge, prev, stats) {
    if (from === 'balance') {
        return `<div class="rr-sec">家底为什么变了</div>${reviewBridgeHTML(bridge, isYear, prev)}`;
    }
    if (from === 'returns') {
        const kind = isYear ? 'yearly' : 'monthly';
        const key = isYear ? month.slice(0, 4) : month;
        return reviewReturnsHTML(reviewReturnMonths(month, isYear), stats)
             + reviewSavedNoteHTML(kind, key);
    }
    // v1.41.59：支出 / 收入两栏并排，把原来上下两段压成一段高度（手机上仍回落单列）。
    return `<div class="rr-cols">
        <div class="rr-col"><div class="rr-sec">钱花在哪</div>${reviewBarsHTML(reviewCatTop(rows, 'expense', 5), exp)}</div>
        <div class="rr-col"><div class="rr-sec">赚在哪</div>${reviewIncomeHTML(rows, inc)}</div>
    </div>`;
}
function reviewAutoHTML(month, year) {
    const isYear = reviewTab === 'year';
    const from = ['reports', 'returns', 'balance'].indexOf(reviewFrom) >= 0 ? reviewFrom : 'reports';
    const rows = reviewScope(month, isYear);
    const exp = reviewSum(rows, 'expense');
    const inc = reviewSum(rows, 'income');
    const net = inc - exp;
    const avg6 = reviewAvgExpense6(month);
    const bridge = from === 'balance' ? reviewBridgeFor(month, isYear) : null;
    const prevBridge = from === 'balance' ? reviewPrevBridge(month, isYear) : null;
    const retStats = from === 'returns' ? reviewReturnStats(reviewReturnMonths(month, isYear)) : null;
    let delta = null;
    if (isYear) {
        const withBal = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
            .filter(m => monthHasRecords(m));
        if (withBal.length > 1) {
            delta = totalsFromCat(balancesByCat(withBal[withBal.length - 1], 'all')).net
                  - totalsFromCat(balancesByCat(withBal[0], 'all')).net;
        }
    }
    const hero = from === 'balance' ? reviewBalanceHeroHTML(bridge, prevBridge, isYear)
        : (from === 'returns' ? reviewReturnsHeroHTML(retStats, isYear)
            : reviewHeroHTML(exp, avg6, isYear, net, exp, delta));
    const focus = `<div class="rr-focus">${reviewFocusHTML(from, month, isYear, rows, exp, inc, bridge, prevBridge, retStats)}</div>`;
    const rmap = returnsAtMonth(month, 'all');
    const profit = Object.keys(rmap).reduce((s, k) => s + (Number(rmap[k]) || 0), 0);
    // v1.41.73：没记的东西不能显示成 ¥0。
    // 以前「没盘点家底」直接印「月末净资产 ¥0」、「没录收益」印「¥0」，
    // 读起来就像「这个月家底归零 / 一分没赚」——是结论，不是空白。
    const netText = rows.length ? _fmtY(net) : '没记流水';
    const balCat = balancesByCat(month, 'all');
    const balText = Object.keys(balCat).length ? _fmtY(totalsFromCat(balCat).net) : '未盘点';
    const profitText = Object.keys(rmap).length ? _fmtY(profit) : '未录入';
    const minor = isYear ? '' : `<div class="rr-minor">
        <div class="rr-mini"><span>这个月结余</span><b>${netText}</b></div>
        <div class="rr-mini"><span>月末净资产</span><b>${balText}</b></div>
        <div class="rr-mini"><span>当月投资收益</span><b>${profitText}</b></div>
    </div>`;
    // 老的一屏四行 / 年报四数原样保留，收进次要区，既不丢事实也不跟重点抢视线。
    const legacy = isYear ? reviewYearPageHTML(year) : reviewMonthReportHTML(month);
    const more = isYear ? `<div class="rr-legacy">${legacy}</div>`
        : `<details class="rr-more"><summary>更多事实（收支、分类、家底、记账习惯）</summary>${legacy}</details>`;
    return hero + focus + minor + more;
}

// ---- 收益率缺料清单（只读）：这个月的率到底算全了没有 ----
function renderReturnMissing(info) {
    const box = document.getElementById('retMissingCard');
    if (!box) return;
    const y = Number(state.returnYear) || new Date().getFullYear();
    const m = Number(state.returnMonth) || (new Date().getMonth() + 1);
    const month = (info && info.month) || (y + '-' + String(m).padStart(2, '0'));
    const member = state.balanceOwner;
    let st;
    try { st = portfolioMonthStats(month, null, null, member); }
    catch (e) { box.classList.add('hidden'); return; }
    const rmap = returnsAtMonth(month, member);
    const nameOf = id => { const a = accountById(id); return a ? a.name : id; };
    const unknown = (st.unknown || []).map(nameOf);
    const closing = (st.missingClosing || []).map(nameOf);
    const opening = unknown.filter(n => closing.indexOf(n) < 0);
    const noProfit = (st.eligible || []).filter(id => rmap[id] === undefined || rmap[id] === null).map(nameOf);
    if (!unknown.length && !noProfit.length) { box.classList.add('hidden'); return; }
    let html = '<div class="rm-head"><i class="fa-solid fa-circle-info"></i> <b>这个月的收益率可能没算全</b>（只提醒，不改任何数）</div><ul>';
    if (opening.length) html += `<li>缺上月余额、也没填净入金，已从这个月的率里剔除：<b>${_esc(opening.slice(0, 8).join('、'))}</b>${opening.length > 8 ? ` 等 ${opening.length} 个` : ''}</li>`;
    if (closing.length) html += `<li>本月月末余额没填（清仓了请记一笔 0），已从这个月的率里剔除：<b>${_esc(closing.slice(0, 8).join('、'))}</b>${closing.length > 8 ? ` 等 ${closing.length} 个` : ''}</li>`;
    if (noProfit.length) html += `<li>有余额但本月没录收益，只进了分母没进分子，会把整体率摊低：<b>${_esc(noProfit.slice(0, 8).join('、'))}</b>${noProfit.length > 8 ? ` 等 ${noProfit.length} 个` : ''}</li>`;
    html += '</ul>';
    box.innerHTML = html;
    box.classList.remove('hidden');
}

// ---- 手机端：左边缘滑动返回（v1.41.33） ----
// 微信式交互：从屏幕最左边按住往右滑，弹窗跟手平移，松手滑过阈值就关掉。
// 关闭一律走该弹窗自己的 .modal-close 按钮逻辑（= 和现在点 X 完全一样），不另写一套。
// v1.41.32：删除各弹窗「取消」按钮，只留 X。
// v1.41.33：
//   1) 翻书效果 —— 面板本身始终不透明，但拖动的"遮罩"随位移渐隐，面板滑走后露出下一层页面；
//      关掉时面板继续滑出右侧 + 遮罩淡出（不再整块淡出透出，也不会盖死底层）。
//   2) 记一笔 / 月度账单：滑掉前、点 X 关前，共用同一套「有无未保存内容」判断，有才 confirm
//      「放弃未保存的填写？」，没内容直接走（仅选分类不算有内容；月度需本会话真敲过字且某格非空）。
// 用 Pointer Events 实现：触屏和桌面鼠标都能触发（桌面用鼠标从最左边缘拖也能试），关闭逻辑不变。
(function bindEdgeSwipeBack() {
    const EDGE = 18;   // 起手点离左边缘 ≤ 此值才算「边缘手势」
    const DIST = 56;   // 松手时横向位移 ≥ 此值才提交关闭
    const MIN = 8;     // 先移动这么多 px 才判定方向
    let ctx = null;
    let baseRGB = '0,0,0', baseAlpha = 0.5;   // 遮罩底色，拖动时按位移淡出（翻书效果）

    function topModal() {
        // v1.41.77：别再按文档顺序取最后一个。从「分类明细」里点「记一笔」时，
        // 记一笔的 DOM 更靠前、层级更高，按文档顺序取的正好是身后那层 ——
        // 侧滑关掉了弹在下面的窗口，前台那个还留着。Esc 一直用的是 topmostOverlay()，这里跟它对齐。
        const el = topmostOverlay();
        return (el && el.classList.contains('modal-overlay')) ? el : null;
    }
    function panelOf(modal) {
        return modal.querySelector('.modal') || modal.firstElementChild || modal;
    }
    function closeOf(modal) {
        const btn = modal.querySelector('.modal-close');
        if (btn && typeof btn.onclick === 'function') return btn.onclick;
        return function () { modal.classList.add('hidden'); };
    }
    function modalHasInput(modal) {
        // 共用「有无未保存内容」判断（与点 X 走同一套），避免两套逻辑分叉
        if (modal.id === 'transactionModal') return transactionHasUnsavedContent();
        if (modal.id === 'monthlyModal') return monthlyHasUnsavedContent();
        return false;
    }
    function captureBaseDim(modal) {
        const bg = getComputedStyle(modal).backgroundColor || '';
        const m = /rgba?\(([^)]+)\)/.exec(bg);
        if (m) {
            const p = m[1].split(',').map(s => s.trim());
            baseRGB = p[0] + ',' + p[1] + ',' + p[2];
            baseAlpha = p.length > 3 ? parseFloat(p[3]) : 1;
        } else { baseRGB = '0,0,0'; baseAlpha = 0.5; }
    }
    function setDim(modal, fade) {
        // 只改遮罩（背景 + 模糊），面板本身始终不透明 —— 翻书效果：面板滑走后露出下一层页面
        const a = (baseAlpha * fade).toFixed(3);
        modal.style.background = 'rgba(' + baseRGB + ',' + a + ')';
        const blur = (4 * fade).toFixed(2);
        modal.style.backdropFilter = 'blur(' + blur + 'px)';
        modal.style.webkitBackdropFilter = 'blur(' + blur + 'px)';
    }
    function cleanupDim(panel, modal) {
        panel.style.transition = ''; panel.style.transform = '';
        modal.style.transition = ''; modal.style.background = ''; modal.style.backdropFilter = ''; modal.style.webkitBackdropFilter = '';
    }

    function onDown(e) {
        if (!e.isPrimary) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;   // 仅鼠标左键
        if (e.clientX > EDGE) return;                             // 必须从最左边缘起手
        const modal = topModal();
        if (!modal) return;
        captureBaseDim(modal);
        // 起手点落在可横向滚动的元素上（月度账单表格 / 图表）时不抢手势
        let n = e.target;
        while (n && n.nodeType === 1 && n !== modal) {
            const cs = getComputedStyle(n);
            if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && n.scrollWidth > n.clientWidth + 1) return;
            n = n.parentElement;
        }
        ctx = { x: e.clientX, y: e.clientY, modal: modal, started: false, dx: 0, id: e.pointerId };
        try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
    }

    function onMove(e) {
        if (!ctx || e.pointerId !== ctx.id) return;
        const dx = e.clientX - ctx.x;
        const dy = e.clientY - ctx.y;
        if (!ctx.started) {
            if (Math.abs(dx) < MIN && Math.abs(dy) < MIN) return;
            if (Math.abs(dy) > Math.abs(dx)) { ctx = null; return; }   // 纵向 -> 当普通滚动，放弃手势
            ctx.started = true;
        }
        if (dx <= 0) { ctx.dx = 0; return; }          // 只允许往右滑
        ctx.dx = dx;
        e.preventDefault();                           // 跟手期间锁掉纵向滚动 / 文本选择
        const p = panelOf(ctx.modal);
        p.style.transition = 'none';
        p.style.transform = 'translateX(' + dx + 'px)';
        // 遮罩随拖动渐隐：面板越往右，露出的下一层页面越多（翻书）
        setDim(ctx.modal, Math.max(0, 1 - dx / 260));
    }

    function onUp(e) {
        if (!ctx || e.pointerId !== ctx.id) return;
        const dx = ctx.dx;
        const modal = ctx.modal;
        const p = panelOf(modal);
        const commit = ctx.started && dx >= DIST;
        ctx = null;
        if (!commit) { animateBack(p, modal); return; }
        if (modalHasInput(modal) && !window.confirm('放弃未保存的填写？')) { animateBack(p, modal); return; }
        // 提交关闭：面板继续滑出右侧 + 遮罩淡出，露出下一层（翻书收尾）
        p.style.transition = 'transform .22s ease';
        p.style.transform = 'translateX(120%)';
        modal.style.transition = 'background .22s ease, backdrop-filter .22s ease, -webkit-backdrop-filter .22s ease';
        setDim(modal, 0);
        setTimeout(() => {
            if (modal.id === 'transactionModal') closeTransactionModal();
            else if (modal.id === 'monthlyModal') closeMonthlyModal();
            else closeOf(modal)();
            cleanupDim(p, modal);
        }, 240);
    }
    function animateBack(panel, modal) {
        panel.style.transition = 'transform .22s ease';
        panel.style.transform = '';
        modal.style.transition = 'background .22s ease, backdrop-filter .22s ease, -webkit-backdrop-filter .22s ease';
        setDim(modal, 1);
        setTimeout(() => cleanupDim(panel, modal), 240);
    }

    document.addEventListener('pointerdown', onDown, { passive: true });
    document.addEventListener('pointermove', onMove, { passive: false });
    document.addEventListener('pointerup', onUp, { passive: true });
    document.addEventListener('pointercancel', onUp, { passive: true });
})();

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
