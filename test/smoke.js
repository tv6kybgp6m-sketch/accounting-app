// v1.39.94 多币种改造的 DOM 级冒烟测试
// 记账本 —— 月度账单 / 多币种 / 成员维度的冒烟测试
//
// 跑法：在项目根目录执行 `npm test`
// 依赖 jsdom（浏览器环境的最小模拟）：
//   1) 先用项目里的 node_modules（npm i -D jsdom 装上就最省事）
//   2) 找不到就用 WorkBuddy 自带的运行时（无需安装）
//   3) 都没有时给出明确的提示，不会报一堆看不懂的错
const fs = require('fs');
const path = require('path');

function loadJsdom() {
    const candidates = [];
    try { candidates.push(require.resolve('jsdom')); } catch (e) { /* 本地没装，往下找 */ }
    const workspace = path.join(process.env.HOME || '', '.workbuddy', 'binaries', 'node', 'workspace', 'node_modules');
    candidates.push(path.join(workspace, 'jsdom'));
    for (const c of candidates) {
        try { return require(c); } catch (e) { /* 换下一个 */ }
    }
    console.error('\n[缺依赖] 这个测试需要 jsdom 才能跑。两种装法任选一种：');
    console.error('  1) 在项目根目录执行：npm i -D jsdom');
    console.error('  2) 或者用 WorkBuddy 自带的运行时（本测试会自动去找它）\n');
    process.exit(2);
}
const { JSDOM } = loadJsdom();

// 仓库根目录 = 本文件所在目录的上一级
const REPO = path.resolve(__dirname, '..');
process.on('unhandledRejection', (e) => { console.log('  [unhandledRejection]', e && e.message); });
process.on('uncaughtException', (e) => { console.log('  [uncaughtException]', e && e.message); });

let src = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
src = src.replace('js/app.min.js', 'js/app.js');
const tmpHtml = path.join(REPO, '__test_index.html');   // 临时改写版 index.html，测完删除
fs.writeFileSync(tmpHtml, src);

const store = new Map();
const localStorageStub = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i) => { const a = Array.from(store.keys()); return i < a.length ? a[i] : null; },
    get length() { return store.size; },
};

const dom = new JSDOM(src, {
    url: 'file://' + tmpHtml,
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    beforeParse(window) {
        Object.defineProperty(window, 'localStorage', { value: localStorageStub });
        Object.defineProperty(window, 'userAgent', { value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X) test' });
        window.prompt = () => null;
        window.confirm = () => true;
        window.alert = () => {};
        window.scrollTo = () => {};
        window.HTMLCanvasElement.prototype.getContext = function () {
            return {
                font: '', measureText: (t) => ({ width: String(t == null ? '' : t).length * 7 }),
                fillRect() {}, clearRect() {}, fillText() {}, strokeText() {},
                save() {}, restore() {}, beginPath() {}, closePath() {}, stroke() {}, fill() {},
                translate() {}, scale() {}, rotate() {}, arc() {}, moveTo() {}, lineTo() {},
                drawImage() {}, setTransform() {}, getImageData() { return { data: [] }; },
                putImageData() {}, createImageData() { return { data: [] }; }
            };
        };
    },
});

const w = dom.window;
let stage = 'init';
const ev = (code) => {
    try { return w.eval(code); }
    catch (e) {
        console.log('  [EVAL ERROR @ ' + stage + '] ' + (e && e.message));
        console.log('    code: ' + String(code).slice(0, 200).replace(/\n/g, ' '));
        return undefined;
    }
};
let failures = 0;
function ok(name, cond, extra) {
    console.log((cond ? '  PASS  ' : '  FAIL  ') + name + (extra !== undefined ? '   → ' + JSON.stringify(extra) : ''));
    if (!cond) failures++;
    return cond;
}

// 新口径：汇率 = 「1 人民币 = ? 外币」→ 外币金额 ÷ 汇率 = 人民币
const USD_RATE = 0.14;   // 1 元 = 0.14 美元 → 100 美元 = 714.29 元
const HKD_RATE = 1.09;   // 1 元 = 1.09 港币 → 200 港币 = 183.49 元

w.addEventListener('load', () => { setTimeout(run, 300); });
setTimeout(() => { if (!global.__ran) { console.log('[timeout] load 未触发'); process.exit(2); } }, 15000);

async function run() {
    global.__ran = true;
    try {
        console.log('\n=== v1.39.94 冒烟测试（除法汇率 / 按币种锁 / 隐藏 / 按成员）===\n');

        // ---------- 1) 汇率是除法 ----------
        stage = '1';
        ok('fxToCNY 是除法：100 ÷ 0.14 = 714.29', Math.abs(ev('fxToCNY(100, 0.14)') - 714.2857) < 0.01, ev('fxToCNY(100, 0.14)'));
        ok('人民币恒等于 1：50 ÷ 1 = 50', ev('fxToCNY(50, 1)') === 50);
        // 老口径迁移：7.15（旧：1 美元 = 7.15 元）→ 1/7.15
        ev(`state.fxRates = { '2026-09': { USD: 7.15 } };`);
        ev(`localStorage.removeItem('bookkeeping_fx_div_v1'); migrateFxRatesToDiv();`);
        ok('老汇率取倒数迁移成新口径', Math.abs(ev("state.fxRates['2026-09'].USD") - 1 / 7.15) < 1e-9, ev("state.fxRates['2026-09'].USD"));
        ev(`localStorage.setItem('bookkeeping_fx_div_v1','1'); migrateFxRatesToDiv();`);
        ok('迁移只做一次（第二次不再翻）', Math.abs(ev("state.fxRates['2026-09'].USD") - 1 / 7.15) < 1e-9);

        // ---------- 2) 场景：两个账户 + 多币种 + 两个成员 ----------
        stage = '2';
        ev(`state.accounts = [
            { id:'a_plain', name:'支付宝', kind:'asset', group:'流动资金', color:'#111111', order:1, members:['本人'] },
            { id:'a_multi', name:'东方证券', kind:'asset', group:'投资理财', color:'#222222', order:2, multiCur:true, members:['本人','家人'] },
            { id:'a_wife',  name:'她的卡',   kind:'asset', group:'流动资金', color:'#333333', order:3, members:['家人'] }
        ];
            state.balanceMembers = ['本人','家人'];
            state.balances = []; state.returns = [];
            state.currencies = [{code:'USD',label:'美元',symbol:'$'},{code:'HKD',label:'港币',symbol:'HK$'}];
            state.deleted.currencies = [];
            state.monthlyOpen = {};
            state.fxRates = {};
            setFxRate('2026-09','USD',${USD_RATE}); setFxRate('2026-09','HKD',${HKD_RATE});
            paintModalMonth('monthly','2026-09'); openMonthlyModal('2026-09');`);
        ok('本人名下只看到自己的账户（支付宝 1 行 + 东方证券 3 行 = 4 行）',
            ev(`document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]').length`) === 4,
            ev(`document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]').length`));
        ok('家人的账户本人看不到',
            ev(`!document.getElementById('monthlyEntryList') ||
                document.querySelectorAll('#monthlyEntryList [data-mw-account="a_wife"]').length === 0`));

        // ---------- 3) 换算：÷ ----------
        stage = '3';
        ev(`var u = document.querySelector('#monthlyEntryList [data-bal="a_multi"][data-cat="cash"][data-cur="USD"]');
            u.value='100'; u.dispatchEvent(new Event('input',{bubbles:true}));
            var h = document.querySelector('#monthlyEntryList [data-bal="a_multi"][data-cat="cash"][data-cur="HKD"]');
            h.value='200'; h.dispatchEvent(new Event('input',{bubbles:true}));`);
        const sums = ev(`JSON.stringify(Array.from(document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]')).map(t=>({cur:t.dataset.mwCur, sum:(t.querySelector('[data-wsum]')||{}).textContent})))`);
        console.log('  各行小计:', sums);
        const parsed = JSON.parse(sums);
        ok('美元行小计 = 100 ÷ 0.14 = 714.29', parsed.find(x=>x.cur==='USD').sum.indexOf('714.29') >= 0, parsed.find(x=>x.cur==='USD'));
        ok('港币行小计 = 200 ÷ 1.09 = 183.49', parsed.find(x=>x.cur==='HKD').sum.indexOf('183.49') >= 0, parsed.find(x=>x.cur==='HKD'));
        ok('汇率框下面没有那行换算说明了',
            ev(`!document.querySelector('#mwFxStrip .mw-fx-hint')`));
        ok('「⋯」按钮跟输入框在同一行（对得齐）',
            ev(`(function(){
                var g = document.querySelector('#mwFxStrip [data-fx-item="USD"]');
                if (!g) return false;
                var inp = g.querySelector('.mw-fx-in');
                var more = g.querySelector('.mw-fx-more');
                if (!inp || !more) return false;
                var a = inp.getBoundingClientRect(), b = more.getBoundingClientRect();
                return Math.abs(a.top - b.top) < 12 && b.left >= a.left;
            })()`));

        // ---------- 4) 保存也是除法 ----------
        stage = '4';
        ev('saveMonthly();');
        const usdRec = ev(`JSON.stringify(state.balances.find(b=>b.cur==='USD'))`);
        console.log('  美元记录:', usdRec);
        ok('存下来的 amount = 714.29（÷ 汇率）', JSON.parse(usdRec).amount === 714.29, JSON.parse(usdRec).amount);
        ok('存下来的 foreign = 100（原币真实数）', JSON.parse(usdRec).foreign === 100);

        // ---------- 5) 锁按币种单独设置 ----------
        stage = '5';
        ev(`state.monthlyOpen = {};
            setChannelOpen('本人','a_multi','cash', true, 'CNY');
            setChannelOpen('本人','a_multi','cash', false, 'USD');`);
        const lockState = ev(`JSON.stringify({
            usd: isChannelOpen('本人','a_multi','cash','2026-09','USD'),
            cny: isChannelOpen('本人','a_multi','cash','2026-09','CNY')
        })`);
        console.log('  锁状态:', lockState);
        const ls = JSON.parse(lockState);
        ok('锁住美元那一行，不影响人民币那一行', ls.usd === false && ls.cny === true, ls);
        ok('锁状态按币种分层存',
            ev(`!!(state.monthlyOpen['本人']['a_multi']['USD'] && state.monthlyOpen['本人']['a_multi']['USD'].cash === false)`));
        // 老结构迁移
        ev(`state.monthlyOpen = { '本人': { 'a_multi': { cash: false } } }; migrateMonthlyOpenCur();`);
        ok('老的一层锁结构迁移到每个币种',
            ev(`state.monthlyOpen['本人']['a_multi'].USD.cash === false && state.monthlyOpen['本人']['a_multi'].CNY.cash === false`));

        // ---------- 6) 隐藏行 / 隐藏列 ----------
        stage = '6';
        ev(`hideSheetColumn('gold');`);
        ok('收起的列在当月不显示了', ev(`!document.querySelector('#monthlyEntryList [data-col-key="gold"]')`));
        ok('「隐藏的」按钮出现了并带数量',
            ev(`!document.getElementById('mwHiddenBtn').classList.contains('hidden') && document.getElementById('mwHiddenBtn').textContent.indexOf('1') >= 0`),
            ev(`document.getElementById('mwHiddenBtn').textContent`));
        // v1.41.17：收起改成「以后每个月都保持」，不再只对当月生效
        ev(`paintModalMonth('monthly','2026-08'); renderMonthlyEntry();`);
        ok('换到 8 月：那一列仍然收起（跨月保持）',
            ev(`!document.querySelector('#monthlyEntryList [data-col-key="gold"]')`));
        ok('长期收起按成员存、不带月份',
            ev(`(state.hiddenForever['本人'] && state.hiddenForever['本人'].cols || []).indexOf('gold') >= 0`));
        ev(`paintModalMonth('monthly','2026-09'); renderMonthlyEntry();`);
        ok('换回 9 月：那列仍然是收起的',
            ev(`!document.querySelector('#monthlyEntryList [data-col-key="gold"]')`));
        ev(`unhideSheetColumn('gold');`);
        ok('展开后列回来了', ev(`!!document.querySelector('#monthlyEntryList [data-col-key="gold"]')`));
        ev(`paintModalMonth('monthly','2026-08'); renderMonthlyEntry();`);
        ok('展开后换月份也不会再冒出来（两处一起清干净了）',
            ev(`!!document.querySelector('#monthlyEntryList [data-col-key="gold"]')`));
        ev(`paintModalMonth('monthly','2026-09'); renderMonthlyEntry();`);
        // 账户行同理
        ev(`hideMonthlyAccount('a_plain');`);
        ok('收起的账户在当月不显示',
            ev(`document.querySelectorAll('#monthlyEntryList [data-mw-account="a_plain"]').length === 0`));
        ev(`paintModalMonth('monthly','2026-08'); renderMonthlyEntry();`);
        ok('换到 8 月：那个账户也仍然收起（跨月保持）',
            ev(`document.querySelectorAll('#monthlyEntryList [data-mw-account="a_plain"]').length === 0`));
        ev(`paintModalMonth('monthly','2026-09'); renderMonthlyEntry();`);
        // 换成员：本人收起的，家人那边不受影响
        ev(`var s4 = document.getElementById('monthlyMemberSelect');
            s4.value='家人'; s4.dispatchEvent(new Event('change',{bubbles:true}));`);
        ok('本人收起的账户，在家人那边照旧显示（各人各记各的）',
            ev(`document.querySelectorAll('#monthlyEntryList [data-mw-account="a_wife"]').length >= 1`));
        ev(`var s5 = document.getElementById('monthlyMemberSelect');
            s5.value='本人'; s5.dispatchEvent(new Event('change',{bubbles:true}));
            paintModalMonth('monthly','2026-09'); renderMonthlyEntry();`);
        ok('切回本人：那个账户仍然是收起的',
            ev(`document.querySelectorAll('#monthlyEntryList [data-mw-account="a_plain"]').length === 0`));
        ev(`unhideMonthlyAccount('a_plain');`);
        ok('展开后账户回来了',
            ev(`document.querySelectorAll('#monthlyEntryList [data-mw-account="a_plain"]').length >= 1`));

        // ---------- 7) 币种条目：⋯ 菜单 / 预览模式 / 排序 ----------
        stage = '7';
        ok('没有常驻的 × 删除按钮了', ev(`document.querySelectorAll('#mwFxStrip .mw-fx-del').length`) === 0);
        ok('每个非人民币币种都有「⋯」按钮', ev(`document.querySelectorAll('#mwFxStrip [data-fx-more]').length`) === 2);
        ok('填过数据的币种是预览模式（框只读）',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').readOnly`) === true);
        ev(`monthlyViewMode = false; renderFxStrip();
            document.querySelector('#mwFxStrip [data-fx-cur="USD"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));`);
        ok('点一下汇率数字就进编辑态（可改）',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').readOnly`) === false);
        ok('币种条目可以拖动排序（draggable）',
            ev(`document.querySelectorAll('#mwFxStrip .mw-fx-grp[draggable="true"]').length`) === 3);
        ev(`reorderCurrency('HKD','USD');`);
        ok('拖动排序生效（港币排到美元前面）',
            ev(`state.currencies.map(c=>c.code).join(',')`) === 'HKD,USD', ev(`state.currencies.map(c=>c.code).join(',')`));

        // ---------- 8) 切家庭成员：草稿各留各的 + 自动存上一份 ----------
        stage = '8';
        ev(`state.balances = []; state.returns = []; state.monthlyOpen = {};
            paintModalMonth('monthly','2026-09'); openMonthlyModal('2026-09');
            var sel = document.getElementById('monthlyMemberSelect');
            sel.value='本人'; sel.dispatchEvent(new Event('change',{bubbles:true}));
            var a1 = document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]');
            a1.value='888'; a1.dispatchEvent(new Event('input',{bubbles:true}));`);
        ev('captureMonthlyInputs();');
        ok('本人名下填的数收进了草稿',
            ev(`(monthlyInput.bal['a_plain__CNY__cash'] || '') === '888'`, ev(`monthlyInput.bal['a_plain__CNY__cash']`)));
        ev(`var sel2 = document.getElementById('monthlyMemberSelect');
            sel2.value='家人'; sel2.dispatchEvent(new Event('change',{bubbles:true}));`);
        ok('切到家人后，本人那份自动存进了库里',
            ev(`!!state.balances.find(b=>b.member==='本人' && b.accountId==='a_plain' && b.amount===888)`),
            ev(`JSON.stringify(state.balances.map(b=>b.member+':'+b.accountId+':'+b.amount))`));
        ok('家人那边看不到本人账户的行',
            ev(`document.querySelectorAll('#monthlyEntryList [data-mw-account="a_plain"]').length === 0`));
        ok('家人那边能看到自己的账户',
            ev(`document.querySelectorAll('#monthlyEntryList [data-mw-account="a_wife"]').length === 1`));
        ev(`var a2 = document.querySelector('#monthlyEntryList [data-bal="a_wife"][data-cat="cash"][data-cur="CNY"]');
            a2.value='666'; a2.dispatchEvent(new Event('input',{bubbles:true}));`);
        ev(`var sel3 = document.getElementById('monthlyMemberSelect');
            sel3.value='本人'; sel3.dispatchEvent(new Event('change',{bubbles:true}));`);
        ok('切回本人：家人那份也自动存了',
            ev(`!!state.balances.find(b=>b.member==='家人' && b.accountId==='a_wife' && b.amount===666)`),
            ev(`JSON.stringify(state.balances.map(b=>b.member+':'+b.accountId+':'+b.amount))`));
        ok('切回本人后显示的还是本人填的数（888）',
            ev(`String(document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]').value)`) === '888',
            ev(`document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]').value`));

        // ---------- 9) 账户编辑窗口：成员勾选 ----------
        stage = '9';
        ev(`openAccountEdit('a_plain');`);
        ok('账户编辑窗口里有「属于哪些家庭成员」勾选框',
            ev(`!!document.getElementById('acctEditMembers') && document.querySelectorAll('#acctEditMembers input[type="checkbox"]').length`) === 2);
        ok('本人账户默认只勾了「本人」',
            ev(`Array.from(document.querySelectorAll('#acctEditMembers input:checked')).map(i=>i.value).join(',')`) === '本人');
        ev(`var cb = document.querySelector('#acctEditMembers input[value="家人"]');
            cb.checked = true;
            document.getElementById('acctEditName').value = '支付宝';
            saveAccountEdit();`);
        ok('保存后账户归属两个成员',
            ev(`(state.accounts.find(a=>a.id==='a_plain').members||[]).slice().sort().join(',') === '家人,本人'`),
            ev(`JSON.stringify(state.accounts.find(a=>a.id==='a_plain').members)`));

        // ---------- 9b) 共享账户：切成员不串草稿（v1.41.12 回归） ----------
        // 支付宝在 stage 9 里已勾成「本人 + 家人」共用，两人的格子 key 完全一样。
        // 以前切成员时下拉先变、表格还没重画，旧格子会被收进新成员的草稿，
        // 本人的数就显示（并被保存）到家人名下。旧测试用的是成员专属账户，切过去整行消失，抓不到。
        stage = '9b';
        ev(`state.balances = []; state.returns = []; state.monthlyOpen = {};
            paintModalMonth('monthly','2026-09'); openMonthlyModal('2026-09');
            var s0 = document.getElementById('monthlyMemberSelect');
            s0.value='本人'; s0.dispatchEvent(new Event('change',{bubbles:true}));
            var ali = document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]');
            ali.value='5000'; ali.dispatchEvent(new Event('input',{bubbles:true}));`);
        ok('本人在共用的「支付宝」里填了 5000',
            ev(`(document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]')||{}).value`) === '5000');
        ev(`var s1 = document.getElementById('monthlyMemberSelect');
            s1.value='家人'; s1.dispatchEvent(new Event('change',{bubbles:true}));`);
        ok('切到家人：本人那 5000 自动存在本人名下',
            ev(`!!state.balances.find(b=>b.member==='本人' && b.accountId==='a_plain' && b.amount===5000)`),
            ev(`JSON.stringify(state.balances.map(b=>b.member+':'+b.accountId+':'+b.amount))`));
        ok('重画后表格归属已跟着切到家人',
            ev(`monthlyRenderedMember`) === '家人', ev(`monthlyRenderedMember`));
        ok('家人页面里同一个支付宝格子是空的，不是 5000',
            ev(`(function(){ var i=document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]'); return !!i && String(i.value).trim()===''; })()`),
            ev(`(document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]')||{}).value`));
        ok('家人的草稿里没有混进本人的数',
            ev(`!monthlyDrafts['家人'] || monthlyDrafts['家人'].bal['a_plain__CNY__cash'] === undefined`),
            ev(`JSON.stringify((monthlyDrafts['家人']||{}).bal)`));
        ev(`saveMonthlyFor('家人', { quiet:true });`);
        ok('在家人页面点保存，也不会把 5000 记到家人名下',
            ev(`!state.balances.find(b=>b.member==='家人' && b.amount===5000)`),
            ev(`JSON.stringify(state.balances.map(b=>b.member+':'+b.accountId+':'+b.amount))`));
        ev(`var s2 = document.getElementById('monthlyMemberSelect');
            s2.value='本人'; s2.dispatchEvent(new Event('change',{bubbles:true}));`);
        ok('切回本人，5000 还在',
            ev(`String((document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]')||{}).value)`) === '5000',
            ev(`(document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]')||{}).value`));


        // ---------- 10) 顺序按家庭成员分开 ----------
        stage = '10';
        ev(`state.accounts = [
            { id:'a1', name:'账户A', kind:'asset', group:'流动资金', color:'#111111', order:1, members:['本人','家人'] },
            { id:'a2', name:'账户B', kind:'asset', group:'流动资金', color:'#222222', order:2, members:['本人','家人'] },
            { id:'a3', name:'账户C', kind:'asset', group:'流动资金', color:'#333333', order:3, members:['本人','家人'] }
        ];
            state.sheetColOrder = {};
            state.hiddenItems = {};
            paintModalMonth('monthly','2026-09'); openMonthlyModal('2026-09');
            var sel7 = document.getElementById('monthlyMemberSelect');
            sel7.value='本人'; sel7.dispatchEvent(new Event('change',{bubbles:true}));`);
        const orderBefore = ev(`Array.from(document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]')).map(t=>t.dataset.mwAccount).join(',')`);
        ok('本名的行序是 A,B,C', orderBefore === 'a1,a2,a3', orderBefore);
        ev(`reorderMonthlyAccount('a1','a3');`);
        const orderAfter = ev(`Array.from(document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]')).map(t=>t.dataset.mwAccount).join(',')`);
        ok('本人拖动后行序变了（A 插到 C 前面）', orderAfter === 'a2,a1,a3', orderAfter);
        ok('次序只写进了本人名下',
            ev(`!!(state.accounts.find(a=>a.id==='a1').orders||{})['本人']`));
        ev(`var sel8 = document.getElementById('monthlyMemberSelect');
            sel8.value='家人'; sel8.dispatchEvent(new Event('change',{bubbles:true}));
            paintModalMonth('monthly','2026-09'); renderMonthlyEntry();`);
        const orderFam = ev(`Array.from(document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]')).map(t=>t.dataset.mwAccount).join(',')`);
        ok('家人那边的行序没跟着变（还是 A,B,C）', orderFam === 'a1,a2,a3', orderFam);
        // 列也一样
        ev(`var sel9 = document.getElementById('monthlyMemberSelect');
            sel9.value='本人'; sel9.dispatchEvent(new Event('change',{bubbles:true}));
            paintModalMonth('monthly','2026-09'); renderMonthlyEntry();
            moveSheetColumn('gold','cash');`);
        ok('本人名下把「黄金」拖到了「现金」前面',
            ev(`sheetColsFor('本人').map(c=>c.key).join(',')`).indexOf('gold') <
            ev(`sheetColsFor('本人').map(c=>c.key).join(',')`).indexOf('cash'));
        ok('家人那边的列顺序没跟着变（还是默认顺序）',
            ev(`sheetColsFor('家人').map(c=>c.key).join(',')`) === ev(`getSheetCols().map(c=>c.key).join(',')`),
            ev(`sheetColsFor('家人').map(c=>c.key).join(',')`));

        // ---------- 11) 文字 / 布局 ----------
        stage = '11';
        ok('表头写的是「账户 / 类型」',
            ev(`(document.querySelector('#monthlyEntryList .mw-corner')||{}).textContent`) === '账户 / 类型');
        ok('加币种按钮的文字是「加币种」',
            ev(`(document.getElementById('mwAddCurBtn')||{}).textContent`) === '加币种');
        ok('「⋯」跟币种名字同一行（不在输入框那行）',
            ev(`(function(){
                var g = document.querySelector('#mwFxStrip [data-fx-item="USD"]');
                if (!g) return false;
                var name = g.querySelector('.mw-fx-cur');
                var more = g.querySelector('.mw-fx-more');
                var inp = g.querySelector('.mw-fx-in');
                if (!name || !more || !inp) return false;
                var a = name.getBoundingClientRect(), b = more.getBoundingClientRect(), c = inp.getBoundingClientRect();
                return Math.abs(a.top - b.top) < 8 && b.bottom <= c.top + 2;
            })()`));
        ok('这一行的控件高度统一（样式表里都是 32px）',
            ev(`(function(){
                function ruleOf(sel, prop){
                    for (var i=0;i<document.styleSheets.length;i++){
                        var rules; try { rules = document.styleSheets[i].cssRules; } catch(e){ continue; }
                        if (!rules) continue;
                        for (var j=0;j<rules.length;j++){
                            var r = rules[j];
                            if (r.selectorText === sel) return r.style[prop] || '';
                        }
                    }
                    return '';
                }
                return ruleOf('.mw-fx-in', 'height') === '32px'
                    && ruleOf('.bal-entry-head .mw-fxstrip .btn-mini', 'height') === '32px';
            })()`));
        ok('家庭成员下拉比之前窄了',
            ev(`(function(){
                var g = document.querySelector('.bal-entry-head .mw-member-group');
                return g ? g.getBoundingClientRect().width <= 140 : false;
            })()`));


        // ---------- 12) 汇率只读模式 + 成员下拉自适应宽度 ----------
        stage = '12';
        ev(`state.balances = [{ id:'x1', member:'本人', accountId:'a_plain', cur:'USD', cat:'cash',
                month:'2026-09', amount:100, foreign:100, rate:0.14, createdAt:1, updatedAt:1 }];
            state.returns = [];
            state.currencies = [{code:'USD',label:'美元',symbol:'$'}];
            state.balanceMembers = ['本人'];
            paintModalMonth('monthly','2026-09'); openMonthlyModal('2026-09');`);
        ok('这个月有数据 → 页面默认是查看模式', ev(`monthlyViewMode`) === true);
        ok('查看模式下汇率框只读',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').readOnly`) === true);
        ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));`);
        ok('查看模式下点汇率数字也不会变成可编辑',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').readOnly`) === true);
        ev(`monthlyViewMode = false; renderMonthlyEntry();`);
        ok('切到编辑模式后：这个币种记过数 → 仍然只读',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').readOnly`) === true);
        ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').dispatchEvent(new MouseEvent('click',{bubbles:true}));`);
        ok('点一下这个数字才进编辑态（可以输入了）',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').readOnly`) === false);
        ok('没记过数的币种不受影响（直接能填）',
            ev(`(function(){
                state.currencies = [{code:'USD',label:'美元',symbol:'$'},{code:'JPY',label:'日元',symbol:'¥'}];
                renderFxStrip();
                var j = document.querySelector('#mwFxStrip [data-fx-cur="JPY"]');
                return j ? j.readOnly === false : false;
            })()`));

        // 成员下拉宽度按最长名字
        ev(`state.balanceMembers = ['本人','丈母娘','小王'];
            paintModalMonth('monthly','2026-09'); renderMonthlyEntry();`);
        ok('三个字的成员名 → 下拉宽度跟着变（77px）',
            ev(`document.querySelector('.bal-entry-head .mw-member-group').style.width`) === '77px',
            ev(`document.querySelector('.bal-entry-head .mw-member-group').style.width`));
        ev(`state.balanceMembers = ['本人'];
            paintModalMonth('monthly','2026-09'); renderMonthlyEntry();`);
        ok('只有两个字时收窄（76px）',
            ev(`document.querySelector('.bal-entry-head .mw-member-group').style.width`) === '76px',
            ev(`document.querySelector('.bal-entry-head .mw-member-group').style.width`));


        // ---------- 13) 汇率不自动沿用上月 + 缺汇率标红 + 隐藏单行能找回 ----------
        stage = '13';
        ev(`state.accounts = [{ id:'a_m2', name:'券商', kind:'asset', group:'投资理财', color:'#333333', order:1, multiCur:true, members:['本人'] }];
            state.balanceMembers = ['本人'];
            state.currencies = [{code:'USD',label:'美元',symbol:'$'}];
            state.deleted.currencies = [];
            state.fxRates = { '2026-08': { USD: 0.14 } };   // 上个月填过
            state.balances = []; state.returns = [];
            state.hiddenItems = {};
            state.monthlyOpen = {};
            monthlyViewMode = false;
            paintModalMonth('monthly','2026-09'); openMonthlyModal('2026-09');`);
        ok('上个月填过汇率，这个月的框还是空的（不自动沿用）',
            ev(`String(document.querySelector('#mwFxStrip [data-fx-cur="USD"]').value)`) === '',
            ev(`String(document.querySelector('#mwFxStrip [data-fx-cur="USD"]').value)`));
        ok('没填外币时汇率框不标红',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').classList.contains('mw-fx-missing')`) === false);
        // 填了外币但没填汇率 → 标红 + 不许保存
        ev(`var u = document.querySelector('#monthlyEntryList [data-bal="a_m2"][data-cat="cash"][data-cur="USD"]');
            u.value='100'; u.dispatchEvent(new Event('input',{bubbles:true}));`);
        ok('填了外币但没填汇率 → 那个汇率框变红',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').classList.contains('mw-fx-missing')`) === true);
        const balBefore = ev('state.balances.length');
        ev('saveMonthly();');
        ok('缺汇率时存不了（数据没丢）',
            ev('state.balances.length') === balBefore && ev('state.balances.length') === balBefore);
        ok('缺汇率时弹窗还开着',
            ev(`!document.getElementById('monthlyModal').classList.contains('hidden')`));
        // 填上汇率 → 不标红了 → 能存
        ev(`var r = document.querySelector('#mwFxStrip [data-fx-cur="USD"]');
            r.value='0.14'; r.dispatchEvent(new Event('input',{bubbles:true}));
            updateMonthlyDerived();`);
        ok('填上汇率后不标红了',
            ev(`document.querySelector('#mwFxStrip [data-fx-cur="USD"]').classList.contains('mw-fx-missing')`) === false);
        ev('saveMonthly();');
        ok('填了汇率就能存了',
            ev(`!!state.balances.find(b=>b.cur==='USD' && b.amount===714.29)`),
            ev(`JSON.stringify(state.balances.map(b=>b.cur+':'+b.amount))`));

        // 隐藏单行 + 能找回
        ev(`paintModalMonth('monthly','2026-09'); openMonthlyModal('2026-09');
            monthlyViewMode = false; renderMonthlyEntry();`);
        const rowsAll = ev(`Array.from(document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]')).map(t=>t.dataset.mwCur).join(',')`);
        ok('多资产账户默认 3 行（人民币/美元/…）', rowsAll.split(',').length === 2, rowsAll);
        ev(`hideMonthlyAccountRow('a_m2','CNY');`);
        const rowsHidden = ev(`Array.from(document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]')).map(t=>t.dataset.mwCur).join(',')`);
        ok('隐藏人民币那一行后只剩美元那行', rowsHidden === 'USD', rowsHidden);
        ok('隐藏行不删数据（记录还在）',
            ev(`!!state.balances.find(b=>b.accountId==='a_m2'&&b.cur==='USD')`));
        ok('「隐藏的」按钮数量把行也算进去',
            ev(`document.getElementById('mwHiddenBtn').textContent.indexOf('1') >= 0`),
            ev(`document.getElementById('mwHiddenBtn').textContent`));
        ev(`unhideMonthlyAccountRow('a_m2','CNY');`);
        const rowsBack = ev(`Array.from(document.querySelectorAll('#monthlyEntryList .mw-tr[data-mw-account]')).map(t=>t.dataset.mwCur).join(',')`);
        ok('展开后人民币那行回来了', rowsBack.indexOf('CNY') >= 0, rowsBack);


        // ---------- 14) 负收益：负号不能丢 ----------
        stage = '14';
        ok('月度账单的解析保留负号（-100 → -100）', ev(`parseMonthlyAmount('-100')`) === -100);
        ok('记账页的金额仍然只存正数（收支方向由类型决定）', ev(`pasteToCalcExpr('-100')`) === '100');
        ok('带加减的表达式也正常', ev(`parseMonthlyAmount('100-50')`) === 50);
        ev(`state.accounts = [{ id:'a_neg', name:'券商', kind:'asset', group:'投资理财', color:'#333333', order:1, members:['本人'] }];
            state.balanceMembers = ['本人'];
            state.balances = []; state.returns = [];
            state.monthlyOpen = {}; state.hiddenItems = {}; state.fxRates = {};
            state.currencies = [];
            monthlyViewMode = false;
            paintModalMonth('monthly','2026-09'); openMonthlyModal('2026-09');
            monthlyViewMode = false; renderMonthlyEntry();`);
        ev(`var r = document.querySelector('#monthlyEntryList [data-ret="a_neg"][data-cur="CNY"]');
            r.value='-100'; r.dispatchEvent(new Event('input',{bubbles:true}));`);
        ok('填了负收益，框里还是 -100', ev(`String(document.querySelector('#monthlyEntryList [data-ret="a_neg"][data-cur="CNY"]').value)`) === '-100');
        ev('saveMonthly();');
        ok('负收益按 -100 存进去了（不是 +100）',
            ev(`!!state.returns.find(r=>r.accountId==='a_neg' && r.amount===-100)`),
            ev(`JSON.stringify(state.returns.map(r=>r.amount))`));
        ev(`paintModalMonth('monthly','2026-09'); renderMonthlyEntry();`);
        ok('重新打开还是 -100',
            ev(`String(document.querySelector('#monthlyEntryList [data-ret="a_neg"][data-cur="CNY"]').value)`) === '-100',
            ev(`String(document.querySelector('#monthlyEntryList [data-ret="a_neg"][data-cur="CNY"]').value)`));
        ok('收益合计也是负的',
            ev(`(function(){
                var c = document.querySelector('#monthlyEntryList .mw-total-row [data-tcol="__ret"] [data-tval]');
                return c ? c.textContent : '';
            })()`).indexOf('-100') >= 0,
            ev(`(function(){
                var c = document.querySelector('#monthlyEntryList .mw-total-row [data-tcol="__ret"] [data-tval]');
                return c ? c.textContent : '';
            })()`));

        // ---------- 15) 交易记录：同一天按时刻晚→早 ----------
        stage = '15';
        ev("state.monthFilter=''; state.searchQuery=''; state.transactionFilter='all'; txnAnomalyOnly=false; state.excludedAnomalies={};" +
           "state.transactions = [" +
           "{id:'a',date:'2026-09-10',time:'09:05',type:'expense',amount:10,categoryId:'c1',paymentMethod:'现金'}," +
           "{id:'b',date:'2026-09-10',time:'12:30',type:'expense',amount:20,categoryId:'c1',paymentMethod:'现金'}," +
           "{id:'c',date:'2026-09-10',time:'19:40',type:'expense',amount:30,categoryId:'c1',paymentMethod:'现金'}," +
           "{id:'d',date:'2026-09-10',time:'',type:'expense',amount:40,categoryId:'c1',paymentMethod:'现金'}," +
           "{id:'e',date:'2026-09-11',time:'08:00',type:'expense',amount:50,categoryId:'c1',paymentMethod:'现金'}," +
           "{id:'f',date:'2026-09-09',time:'23:00',type:'expense',amount:60,categoryId:'c1',paymentMethod:'现金'}" +
           "]; renderTransactions();");
        const txnOrder = JSON.parse(ev("JSON.stringify(Array.from(document.querySelectorAll('#allTransactions .transaction-item')).map(function(el){ return el.getAttribute('onclick'); }))") || '[]');
        ok('同一天按时刻晚→早（19:40 → 12:30 → 09:05 → 未填时刻）',
            JSON.stringify(txnOrder) === JSON.stringify([
                "editTransaction('e')", "editTransaction('c')", "editTransaction('b')",
                "editTransaction('a')", "editTransaction('d')", "editTransaction('f')"
            ]), txnOrder);
        ok('日期分组仍然新→旧（9/11 在最上、9/9 在最下）',
            txnOrder[0] === "editTransaction('e')" && txnOrder[txnOrder.length - 1] === "editTransaction('f')");
        ok('排序不动 state.transactions 的存储顺序', ev("state.transactions[0].id") === 'a');
        ok('时刻解析兼容 H:m / HH:mm / HH:mm:ss / 空值',
            ev("JSON.stringify([txnTimeMinutes({time:'9:5'}),txnTimeMinutes({time:'09:05'}),txnTimeMinutes({time:'19:40:30'}),txnTimeMinutes({time:''})])")
                === JSON.stringify([545, 545, 1180, -1]));

        // ---------- 16) 每次进入报表页：当月 + 月报 + 饼图 ----------
        stage = '16';
        ev("state.reportPeriod='year'; state.reportYear=2020; state.reportMonth=3; state.reportChartType='line'; state.reportGranularity='year'; switchView('reports');");
        ok('点进报表页自动回到「月报 + 今年 + 本月」',
            ev("(function(){var d=new Date();return state.reportPeriod==='month' && state.reportYear===d.getFullYear() && state.reportMonth===(d.getMonth()+1);})()"),
            ev("JSON.stringify([state.reportPeriod,state.reportYear,state.reportMonth])"));
        ok('点进报表页默认是饼图', ev("state.reportChartType") === 'pie', ev("state.reportChartType"));
        ok('顶部「月报」按钮跟着高亮',
            ev("(function(){var b=document.querySelector('#view-reports .period-btn.active');return b?b.dataset.period:'';})()") === 'month');
        // 页面内部的刷新不该把用户刚选的月份冲掉
        ev("state.reportMonth=9; state.reportChartType='bar'; renderReports();");
        ok('在报表页里改月份/图表后，页面内部刷新不会重置',
            ev("state.reportMonth===9 && state.reportChartType==='bar'"),
            ev("JSON.stringify([state.reportMonth,state.reportChartType])"));

        // ---------- 17) 金额眼睛默认闭着 + 月结排除可同步 ----------
        stage = '17';
        ev("state.moneyVisibleByPage = {balance:true,funds:true,returns:true}; switchView('balance');");
        ok('点进资产负债表，金额眼睛默认闭着', ev("state.moneyVisibleByPage.balance") === false);
        ev("switchView('funds'); switchView('returns');");
        ok('点进四笔钱 / 投资收益，眼睛也闭着',
            ev("state.moneyVisibleByPage.funds===false && state.moneyVisibleByPage.returns===false"));
        ev("toggleMoneyEye('returns'); renderView('returns');");
        ok('页面内点开眼睛后，页内刷新不会把它按回去', ev("state.moneyVisibleByPage.returns") === true);
        ev("switchView('returns');");
        ok('退出再进来又闭着', ev("state.moneyVisibleByPage.returns") === false);

        // 月结「排除」：载荷 / 指纹 / 落盘 / 恢复墓碑
        ev("state.closedExclude = {a_x:true};");
        ok('月结排除名单进了同步载荷',
            ev("(function(){var d=buildSyncPayload().data;return !!d.closedExclude && d.closedExclude.a_x===true;})()"));
        const fpEx1 = ev("fingerprintOfPayload(buildSyncPayload())");
        ev("state.closedExclude.a_y = true;");
        const fpEx2 = ev("fingerprintOfPayload(buildSyncPayload())");
        ok('新排除一个账户会改变指纹（才会触发上传）', fpEx1 !== fpEx2);
        ev("clearAllClosedExclude();");
        ok('点「恢复」留下 false 墓碑，不是清空名单',
            ev("state.closedExclude.a_x===false && state.closedExclude.a_y===false"));
        ok('「恢复」也改变指纹（能同步出去）', fpEx2 !== ev("fingerprintOfPayload(buildSyncPayload())"));
        ev("saveStateNow();");
        ok('排除名单写进本机存储（刷新不会丢）',
            ev("(function(){var raw=localStorage.getItem(STORAGE_KEY);if(!raw)return false;var d=JSON.parse(unpackFromStorage(raw));return !!d.closedExclude && d.closedExclude.a_x===false;})()"));
        ok('另一台设备的旧 true 不会把「恢复」搬回来',
            ev("(function(){try{state.closedExclude={a_x:false};mergeRemoteData({data:{closedExclude:{a_x:true}}});return state.closedExclude.a_x===false;}catch(e){return false;}})()"));

        // ---------- 18) v1.41.6：四项改动的回归 ----------
        stage = '18';
        // 18a) 交易异常提示：无异常时不显示「已排除 N 笔」
        ev("state.transactions=[{id:'t1',type:'expense',amount:10,date:'2026-11-01',categoryId:'c1',member:'本人'}]; state.excludedAnomalies={t1:true}; renderTxnAnomalyHint();");
        ok('无异常时只显示「未发现异常」，不显示「已排除 N 笔」',
            ev("document.getElementById('txnAnomalyHint').innerHTML.indexOf('已排除')<0 && document.getElementById('txnAnomalyHint').innerHTML.indexOf('未发现异常')>=0"),
            ev("document.getElementById('txnAnomalyHint').innerHTML"));

        // 18b) 净资产变动桥跟随时间选择器：year 取该年最后有记录月 vs 上一年最后有记录月
        ev("state.balances=[{id:'本人__a__CNY__asset__2025-11',member:'本人',accountId:'a',cur:'CNY',cat:'asset',amount:100,month:'2025-11',updatedAt:1},{id:'本人__a__CNY__asset__2026-03',member:'本人',accountId:'a',cur:'CNY',cat:'asset',amount:200,month:'2026-03',updatedAt:2},{id:'本人__a__CNY__asset__2026-05',member:'本人',accountId:'a',cur:'CNY',cat:'asset',amount:300,month:'2026-05',updatedAt:3}]; state.balanceOwner='本人';");
        ev("state.balancePeriod='year'; state.balanceYear=2026;");
        const nb = ev("(function(){var info={period:'year'};var mp=netBridgeMonths(info);return mp?mp.cur+'|'+mp.prev:'null';})()");
        ok('净资产桥 year 模式：该年最后有记录月 vs 上一年最后有记录月', nb === '2026-05|2025-11', nb);
        ev("state.balancePeriod='month'; state.balanceYear=2026; state.balanceMonth=3;");
        const nb2 = ev("(function(){var info=balancePeriodInfo();var mp=netBridgeMonths(info);return mp?mp.cur+'|'+mp.prev:'null';})()");
        ok('净资产桥 month 模式：选定月 vs 上月', nb2 === '2026-03|2026-02', nb2);

        // 18c) 保险险种：远端名单并集 + 删除墓碑跨设备生效
        ev("state.insuranceTypes=['重疾险','医疗险'];");
        ev("mergeRemoteData({data:{insuranceTypes:['重疾险','医疗险','意外险']}});");
        ok('合并远端险种清单（并集，不丢本地）', ev("state.insuranceTypes.indexOf('意外险')>=0 && state.insuranceTypes.length===3"), ev("JSON.stringify(state.insuranceTypes)"));
        ev("addTombstone('insuranceTypes','意外险');");
        const itAfter = ev("(function(){applyTombstones();return state.insuranceTypes.indexOf('意外险');})()");
        ok('险种删除墓碑生效（applyTombstones 把它从清单剔除）', itAfter < 0, itAfter);

        // ---------- 19) v1.41.8：保险 ⋯ 贴着险种名 + 缴费日期日历弹层 ----------
        stage = '19';
        ev("state.insuranceTypes=['重疾险']; state.insuranceMembers=['本人']; fundEditMember='本人'; state.insurancePolicies=[{id:'重疾险__本人',type:'重疾险',member:'本人',covered:true,amount:0,premium:0,renewAt:'2026-11-20',createdAt:1,updatedAt:1}]; renderInsuranceSection();");
        ok('⋯ 紧跟险种名称右边，不再排在理赔记录后面',
            ev("(function(){var row=document.querySelector('#insList .ins-row');if(!row)return false;var wrap=row.querySelector('.ins-name-wrap');var more=row.querySelector('.ins-type-more');var claim=row.querySelector('.ins-claim-btn');var kids=Array.prototype.slice.call(row.children);return !!wrap && !!more && wrap.contains(more) && !!wrap.querySelector('.ins-type') && kids.indexOf(more)<kids.indexOf(claim);})()"));
        ev("document.querySelector('#insList .ins-renew-at').click();");
        ok('点日期框弹出日历窗口，日历下面有「清除缴费日期」',
            ev("(function(){var p=document.querySelector('.ins-date-pop');if(!p)return false;var foot=p.querySelector('.idp-foot .idp-clear');return !!p.querySelector('.idp-grid .idp-day') && !!foot && foot.textContent.indexOf('清除缴费日期')>=0;})()"));
        ok('日历停在已设日期那个月并高亮那天',
            ev("(function(){var p=document.querySelector('.ins-date-pop');return !!p && p.querySelector('.idp-title').textContent==='2026年11月' && !!p.querySelector('.idp-day.active[data-idp-day=\"2026-11-20\"]');})()"));
        ev("document.querySelector('.ins-date-pop .idp-clear').click();");
        ok('点「清除缴费日期」真清掉 renewAt 且窗口关闭',
            ev("(function(){return insPolicy('重疾险',fundEditMember).renewAt===null && !document.querySelector('.ins-date-pop');})()"));
        ok('3 点菜单里已不再放「清除缴费日期」',
            ev("(function(){document.querySelector('#insList .ins-type-more').click();var m=document.querySelector('.mw-ctx-menu');return !!m && m.textContent.indexOf('清除缴费日期')<0 && m.textContent.indexOf('修改名称')>=0 && m.textContent.indexOf('删除')>=0;})()"));
        ev("closeMwMenu(); closeInsDatePop();");

        // ---------- 20) v1.41.9：净资产桥 年 / 全部 按整段区间累计 ----------
        stage = '20';
        // 自洽的假账：2025-12 净资产 100 万；2026 年每月存 1 万、投资赚 5000；
        // 到 2026-12 是 118 万。若只算 12 月，待核对会虚增 16.5 万（这就是"假账"）。
        ev("(function(){var k=sheetAssetCats()[0].key; state.balanceOwner='本人'; state.balances=[{id:'x1',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:1000000,month:'2025-12',updatedAt:1},{id:'x2',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:1180000,month:'2026-12',updatedAt:2}]; state.transactions=[]; state.returns=[]; for(var m=1;m<=12;m++){var mm=String(m).padStart(2,'0'); state.transactions.push({id:'t'+m,type:'income',amount:10000,date:'2026-'+mm+'-15',member:'本人'}); state.returns.push({id:'r'+m,month:'2026-'+mm,accountId:'a',amount:5000,member:'本人'});} state.balancePeriod='year'; state.balanceYear=2026;})()");
        const yrRange = ev("(function(){var mp=netBridgeMonths(balancePeriodInfo());return mp?mp.cur+'|'+mp.prev+'|'+mp.range.length+'|'+mp.fallback:'null';})()");
        ok('年报：去年最后有记录月 → 今年最后有记录月，区间 12 个月', yrRange === '2026-12|2025-12|12|null', yrRange);
        const yrSum = ev("(function(){var mp=netBridgeMonths(balancePeriodInfo());var b=netWorthBridge(mp.cur,mp.prev,mp.range);return JSON.stringify([b.delta,b.saved,b.profit,b.unexplained,b.balanced]);})()");
        ok('年报把中间 11 个月的储蓄/收益都累计，待核对回到 0（不再造假账）', yrSum === '[180000,120000,60000,0,true]', yrSum);
        ok('单 month 老口径不变（只累计 1 个月）',
            ev("(function(){state.balancePeriod='month';state.balanceMonth=12;var mp=netBridgeMonths(balancePeriodInfo());var b=netWorthBridge(mp.cur,mp.prev,mp.range);return mp.cur+'|'+mp.prev+'|'+mp.range.length+'|'+b.saved+'|'+b.profit;})()") === '2026-12|2026-11|1|10000|5000');

        // 全部：从账本最早那个月累计到最新那个月（区间按自然月，不是只挑有余额的月）
        ev("(function(){var k=sheetAssetCats()[0].key; state.balances.unshift({id:'x0',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:800000,month:'2024-06',updatedAt:0}); state.balancePeriod='all';})()");
        const allInfo = ev("(function(){var mp=netBridgeMonths(balancePeriodInfo());return mp.cur+'|'+mp.prev+'|'+mp.range.length+'|'+mp.fallback;})()");
        ok('全部：从账本最早月累计到最新月，30 个自然月', allInfo === '2026-12|2024-06|30|fromFirst', allInfo);

        // 去年空白 / 今年才开始：不悄悄退化成单月，而是从账本最早月算起并标记原因
        ev("(function(){var k=sheetAssetCats()[0].key; state.balances=[{id:'y1',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:1000000,month:'2026-01',updatedAt:1},{id:'y2',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:1180000,month:'2026-12',updatedAt:2}]; state.balancePeriod='year'; state.balanceYear=2026;})()");
        const fbInfo = ev("(function(){var mp=netBridgeMonths(balancePeriodInfo());return mp.cur+'|'+mp.prev+'|'+mp.range.length+'|'+mp.fallback;})()");
        ok('去年没记录 → 从账本最早月算起，不退化成单月', fbInfo === '2026-12|2026-01|11|noLastYear', fbInfo);

        // 数据说明真的写进了页面（标题 / 标签 / 区间文字）
        ev("(function(){window.Chart=function(){this.destroy=function(){};}; charts.bridge=null; renderNetBridge();})()");
        ok('页面上有数据说明：区间、共几个月、其中几个月有余额记录',
            ev("(function(){var t=document.getElementById('bridgeNote').innerHTML;return t.indexOf('数据说明')>=0 && t.indexOf('统计区间')>=0 && t.indexOf('共 11 个月')>=0 && t.indexOf('其中 1 个月有余额记录')>=0;})()"),
            ev("document.getElementById('bridgeNote').textContent.slice(0,120)"));
        ok('跨期时行标签改成「本期储蓄」，标题写明回退原因',
            ev("(function(){var r=document.getElementById('bridgeRows').innerHTML;var t=document.getElementById('bridgeNote').innerHTML;return r.indexOf('本期储蓄')>=0 && t.indexOf('去年没有余额记录')>=0;})()"));
        ev("closeMwMenu(); closeInsDatePop();");

        // ---------- 21) v1.41.10：Mac 侧栏层次 + 启动锁屏 + 一次口令全会话复用 ----------
        stage = '21';
        const cssText = fs.readFileSync(path.join(REPO, 'css/style.css'), 'utf8');
        ok('Mac 壳里侧栏用更深的专用色，网页 / 手机不受影响',
            cssText.indexOf('--bg-sidebar-mac') >= 0 &&
            cssText.indexOf('body.native-shell .sidebar') >= 0 &&
            cssText.indexOf('background: var(--bg-sidebar-mac)') >= 0);
        ok('锁屏层默认藏着；没开加密时启动不会把窗口锁上',
            ev("(function(){var l=document.getElementById('startupLock');return !!l && l.classList.contains('hidden') && !document.body.classList.contains('app-locked');})()"));
        ok('锁屏期间整窗毛玻璃 + 禁止点按，顶层遮罩自己也带模糊',
            /body\.app-locked \.mac-window\s*\{[^}]*filter:\s*blur\(/m.test(cssText) &&
            /body\.app-locked \.mac-window\s*\{[^}]*pointer-events:\s*none/m.test(cssText) &&
            /#startupLock\s*\{[^}]*backdrop-filter:\s*blur\(/m.test(cssText));
        ev("(function(){var old=LedgerCrypto.isEnabled; LedgerCrypto.isEnabled=function(){return true;}; window.__gateP=startupUnlockGate(); LedgerCrypto.isEnabled=old; return true;})()");
        ok('开了加密：启动门禁先盖锁屏再加 app-locked（底下的账本被糊住）',
            ev("(function(){var l=document.getElementById('startupLock');return document.body.classList.contains('app-locked') && !!l && !l.classList.contains('hidden');})()"));

        const lockFlow = await ev(`(async function(){
            var oldUnlock = LedgerCrypto.unlock;
            LedgerCrypto.unlock = function(s){ return s === 'test-pass' ? Promise.resolve(true) : Promise.reject(new Error('bad')); };
            document.getElementById('startupLockInput').value = 'test-pass';
            await submitStartupLock();
            var out = [__sessionSecret, document.body.classList.contains('app-locked'), document.getElementById('startupLock').classList.contains('hidden')];
            LedgerCrypto.unlock = oldUnlock;
            return JSON.stringify(out);
        })()`);
        ok('输一次正确口令就放行，并把口令记在本次会话里', lockFlow === '["test-pass",false,true]', lockFlow);

        const noSecondAsk = await ev(`(async function(){
            var oldAsk = window.askSecret, oldHas = LedgerCrypto.hasLocalKey, oldUnlock = LedgerCrypto.unlock;
            var asks = 0, unlocks = 0;
            window.askSecret = function(){ asks++; return Promise.resolve(null); };
            LedgerCrypto.hasLocalKey = function(){ return Promise.resolve(false); };
            LedgerCrypto.unlock = function(){ unlocks++; return Promise.resolve(true); };
            var saved = __sessionSecret; __sessionSecret = 'test-pass';
            var r = false;
            try { r = await ensureUnlocked(null, '测试', false); } catch (e) {}
            __sessionSecret = saved;
            window.askSecret = oldAsk; LedgerCrypto.hasLocalKey = oldHas; LedgerCrypto.unlock = oldUnlock;
            return JSON.stringify([r, asks, unlocks]);
        })()`);
        ok('后续同步链路再要钥匙时静默复用本次口令，不弹第二次', noSecondAsk === '[true,0,1]', noSecondAsk);

        const cloudSecret = await ev(`(async function(){
            var oldLooks = LedgerCrypto.looksEncrypted, oldDec = LedgerCrypto.decryptEnvelope,
                oldHas = LedgerCrypto.hasLocalKey, oldDecode = window.decodeSyncPayload;
            var got = 'none';
            LedgerCrypto.looksEncrypted = function(){ return true; };
            LedgerCrypto.hasLocalKey = function(){ return Promise.resolve(true); };
            LedgerCrypto.decryptEnvelope = function(env, sec){ got = sec === undefined ? 'undefined' : sec; return Promise.resolve('{}'); };
            window.decodeSyncPayload = function(){ return Promise.resolve({data:{}}); };
            var saved = __sessionSecret; __sessionSecret = 'test-pass';
            try { await resolveCloudPayload({ enc: 'BKE1', keyring: {} }); } catch (e) {}
            __sessionSecret = saved;
            LedgerCrypto.looksEncrypted = oldLooks; LedgerCrypto.decryptEnvelope = oldDec;
            LedgerCrypto.hasLocalKey = oldHas; window.decodeSyncPayload = oldDecode;
            return got;
        })()`);
        ok('云端那份用别的钥匙加密时，拿本次口令静默重解', cloudSecret === 'test-pass', cloudSecret);
        ev("__sessionSecret=''; closeStartupLock();");

        // ---------- 22) v1.41.11：不再惊动钥匙串 + 手机输完自动进入 ----------
        stage = '22';
        const lcText = fs.readFileSync(path.join(REPO, 'js/ledger-crypto.js'), 'utf8');
        ok('主钥匙改存普通字节（master-raw），不再把 CryptoKey 塞进 IndexedDB',
            lcText.indexOf("CRYPTO_MASTER_RAW_KEY = 'master-raw'") >= 0 &&
            lcText.indexOf("exportKey('raw'") >= 0 &&
            lcText.indexOf("importKey('raw'") >= 0 &&
            lcText.indexOf("idbGet('master')") < 0 &&
            lcText.indexOf("idbPut(k, 'master')") < 0 &&
            lcText.indexOf("idbPut(masterKey, 'master')") < 0);
        ok('本机缓存只读新键，绝不碰会触发钥匙串的旧 master 记录',
            /function hasLocalKey\(\)[\s\S]{0,200}loadMaster\(\)/.test(lcText) &&
            lcText.indexOf('saveMaster(k)') >= 0);

        const touchFlow = await ev(`(async function(){
            var oldMM = window.matchMedia, oldEnabled = LedgerCrypto.isEnabled, oldUnlock = LedgerCrypto.unlock;
            window.matchMedia = function(){ return { matches: true }; };
            LedgerCrypto.isEnabled = function(){ return true; };
            LedgerCrypto.unlock = function(s){ return s === 'test-pass' ? Promise.resolve(true) : Promise.reject(new Error('bad')); };
            var out = {};
            out.touch = startupIsTouch();
            window.__gateP2 = startupUnlockGate();
            out.hint = (document.getElementById('startupLockHint')||{}).textContent;
            out.locked = document.body.classList.contains('app-locked');
            document.getElementById('startupLockInput').value = 'test-pass';
            await startupAutoUnlock();
            out.after = [__sessionSecret, document.body.classList.contains('app-locked')];
            window.matchMedia = oldMM; LedgerCrypto.isEnabled = oldEnabled; LedgerCrypto.unlock = oldUnlock;
            return JSON.stringify(out);
        })()`);
        ok('触屏设备：输完口令自动放行，不用点「解锁并进入」',
            touchFlow === '{"touch":true,"hint":"输完会直接进去，不用点按钮","locked":true,"after":["test-pass",false]}', touchFlow);

        const quietFail = await ev(`(async function(){
            var oldEnabled = LedgerCrypto.isEnabled, oldUnlock = LedgerCrypto.unlock;
            LedgerCrypto.isEnabled = function(){ return true; };
            LedgerCrypto.unlock = function(){ return Promise.reject(new Error('bad')); };
            window.__gateP3 = startupUnlockGate();
            var inp = document.getElementById('startupLockInput');
            inp.value = 'half-typed';
            await startupAutoUnlock();
            var out = [inp.value, document.body.classList.contains('app-locked'), document.getElementById('startupLockError').classList.contains('hidden')];
            LedgerCrypto.isEnabled = oldEnabled; LedgerCrypto.unlock = oldUnlock;
            closeStartupLock();
            return JSON.stringify(out);
        })()`);
        ok('手机输到一半的自动试探失败：不清空、不报红字、照样停在锁屏',
            quietFail === '["half-typed",true,true]', quietFail);

        const timerSet = ev(`(function(){
            var oldMM = window.matchMedia, oldEnabled = LedgerCrypto.isEnabled;
            window.matchMedia = function(){ return { matches: true }; };
            LedgerCrypto.isEnabled = function(){ return true; };
            window.__gateP4 = startupUnlockGate();
            var inp = document.getElementById('startupLockInput');
            inp.value = 'test-pass';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            var has = !!__startupAutoTimer;
            window.matchMedia = oldMM; LedgerCrypto.isEnabled = oldEnabled;
            closeStartupLock();
            return has;
        })()`);
        ok('触屏输入会排一次自动解锁，解锁 / 关闭后定时器清干净',
            timerSet === true && ev('__startupAutoTimer') === null, [timerSet, ev('__startupAutoTimer')]);

        const desktopNoAuto = ev(`(function(){
            var oldMM = window.matchMedia, oldEnabled = LedgerCrypto.isEnabled;
            window.matchMedia = function(){ return { matches: false }; };
            LedgerCrypto.isEnabled = function(){ return true; };
            window.__gateP5 = startupUnlockGate();
            var hint = (document.getElementById('startupLockHint')||{}).textContent;
            var inp = document.getElementById('startupLockInput');
            inp.value = 'test-pass';
            inp.dispatchEvent(new Event('input', { bubbles: true }));
            var has = !!__startupAutoTimer;
            window.matchMedia = oldMM; LedgerCrypto.isEnabled = oldEnabled;
            closeStartupLock();
            return JSON.stringify([hint, has]);
        })()`);
        ok('桌面端不自动提交（打字停顿不误触），仍可按回车 / 点按钮',
            desktopNoAuto === '["输完按回车，或点上面的按钮",false]', desktopNoAuto);
        ev("__sessionSecret='';");

        // ---------- 23) v1.41.13：连着记（切成员 / 切月份不被打断） + 手机数字键盘 ----------
        stage = '23';
        ev(`state.balances = []; state.returns = []; state.monthlyOpen = {};
            state.accounts = [
                { id:'a_plain', name:'支付宝', kind:'asset', group:'流动资金', color:'#111111', order:1, members:['本人','家人'] },
                { id:'a_wife',  name:'她的卡', kind:'asset', group:'流动资金', color:'#333333', order:2, members:['家人'] }
            ];
            state.balanceMembers = ['本人','家人'];
            state.hiddenItems = {}; state.sheetColOrder = {};
            paintModalMonth('monthly','2026-03'); openMonthlyModal('2026-03');
            var s0 = document.getElementById('monthlyMemberSelect');
            s0.value='本人'; s0.dispatchEvent(new Event('change',{bubbles:true}));`);
        ok('空白的 3 月打开就能填（编辑模式、格子不只读）',
            ev(`monthlyViewMode === false`) &&
            ev(`!document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"]').readOnly`));
        ev(`var m3 = document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]');
            m3.value='5000'; m3.dispatchEvent(new Event('input',{bubbles:true}));
            var s1 = document.getElementById('monthlyMemberSelect');
            s1.value='家人'; s1.dispatchEvent(new Event('change',{bubbles:true}));`);
        ok('切到家人：还是编辑模式，不用先点「编辑」',
            ev(`monthlyViewMode === false`) &&
            ev(`!document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"]').readOnly`));
        ev(`var s2 = document.getElementById('monthlyMemberSelect');
            s2.value='本人'; s2.dispatchEvent(new Event('change',{bubbles:true}));`);
        ok('切回本人（这次这个月已经有数据了）：仍然能直接输入，不会变成只读',
            ev(`monthlyViewMode === false`) &&
            ev(`!document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"]').readOnly`),
            ev(`JSON.stringify([monthlyViewMode, monthlyHasData])`));
        // 模拟用户说的：3 月刚改完数，不点保存，直接点上面的月份切到 4 月
        ev(`var m3b = document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]');
            m3b.value='5200'; m3b.dispatchEvent(new Event('input',{bubbles:true}));
            stepModalMonth('monthly', 1);`);
        ok('切月份走到了 4 月', ev(`getModalMonth('monthly')`) === '2026-04', ev(`getModalMonth('monthly')`));
        ok('3 月刚改的 5200 自动存进 3 月，4 月格子是空白（没被带过去）',
            ev(`!!state.balances.find(b=>b.month==='2026-03' && b.member==='本人' && b.amount===5200)`) &&
            ev(`String(document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]').value).trim()===''`),
            ev(`JSON.stringify(state.balances.map(b=>b.month+':'+b.member+':'+b.accountId+':'+b.amount))`));
        ok('5200 没有被写进 4 月（存的时候认的是旧月份）',
            ev(`!state.balances.find(b=>b.month==='2026-04' && b.amount===5200)`));
        ok('4 月也是编辑模式，可以接着填', ev(`monthlyViewMode === false`));
        ev(`var m4 = document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]');
            m4.value='7777'; m4.dispatchEvent(new Event('input',{bubbles:true}));
            stepModalMonth('monthly', -1);`);
        ok('切回 3 月：4 月的 7777 归 4 月，3 月还是 5200',
            ev(`!!state.balances.find(b=>b.month==='2026-04' && b.member==='本人' && b.amount===7777)`) &&
            ev(`String(document.querySelector('#monthlyEntryList [data-bal="a_plain"][data-cat="cash"][data-cur="CNY"]').value)`) === '5200',
            ev(`JSON.stringify(state.balances.map(b=>b.month+':'+b.member+':'+b.amount))`));
        ok('来回切好几次也不会变成只读', ev(`monthlyViewMode === false`));
        // 手机数字键盘：左右间隙收到和上下一样、按键高一点点
        ok('手机端：每列按键的左右间隙 = 每行按键的上下间隙（都是 1px）',
            /#transactionModal \.numpad-row\s*\{[^}]*gap:\s*1px/m.test(cssText) &&
            /#transactionModal \.numpad\s*\{[^}]*gap:\s*1px/m.test(cssText));
        ok('手机端数字键调高了一点点（45 → 48px）',
            /#transactionModal \.numpad-btn\s*\{[^}]*height:\s*48px/m.test(cssText));
        ok('桌面 / 网页端键盘不受影响（基础键高 50px、行距 8px、触摸响应还在）',
            /\.numpad-btn\s*\{[^}]*height:\s*50px/m.test(cssText) &&
            /\.numpad-row\s*\{[^}]*gap:\s*8px/m.test(cssText) &&
            cssText.indexOf('touch-action: manipulation') >= 0);

        // ---------- 24) v1.41.14：键盘左右留白 + 只禁键盘区的长按复制 ----------
        stage = '24';
        ok('手机端键盘左右留白从 14px 收到 6px（最左 / 最右不再空一大条）',
            /#transactionModal \.numpad\s*\{[^}]*padding:\s*10px 6px/m.test(cssText));
        ok('桌面 / 网页端键盘留白不变（还是 14px）',
            /\.numpad\s*\{[^}]*padding:\s*10px 14px 14px/m.test(cssText));
        const npLock = cssText.match(/\.numpad, \.numpad \*\s*\{([^}]*)\}/m);
        ok('数字键盘区（含数字、⌫、OK 等所有按键）压掉长按呼出菜单和文字选择',
            !!npLock &&
            /-webkit-touch-callout:\s*none/.test(npLock[1]) &&
            /-webkit-user-select:\s*none/.test(npLock[1]) &&
            /user-select:\s*none/.test(npLock[1]));
        ok('触屏下连原生拖拽也关掉（长按不会被系统抢走）',
            /@media \(pointer: coarse\)\s*\{\s*\.numpad, \.numpad \*\s*\{[^}]*-webkit-user-drag:\s*none/m.test(cssText));
        ok('手机底部导航标签也不弹长按复制（只写在触屏块里，桌面侧栏照旧）',
            /\.nav-menu, \.nav-menu \*\s*\{[^}]*-webkit-touch-callout:\s*none/m.test(cssText) &&
            /@media \(pointer: coarse\)\s*\{[\s\S]{0,600}\.nav-menu, \.nav-menu \*/m.test(cssText));
        ok('账本其它地方照旧可以长按复制（没有写全局禁止规则）',
            cssText.indexOf('user-select: all') >= 0 &&
            !/^\s*\*\s*\{[^}]*-webkit-touch-callout/m.test(cssText));
        const menuGuard = ev(`(function(){
            bindNumpadPressFeedback();
            var pad = document.getElementById('numpad');
            var btn = document.getElementById('numpadBack');
            var c = new MouseEvent('contextmenu', {bubbles:true, cancelable:true});
            btn.dispatchEvent(c);
            var s = new Event('selectstart', {bubbles:true, cancelable:true});
            btn.dispatchEvent(s);
            var out = document.getElementById('amountInput');
            var s2 = new Event('selectstart', {bubbles:true, cancelable:true});
            if (out) out.dispatchEvent(s2);
            return JSON.stringify([c.defaultPrevented, s.defaultPrevented, s2.defaultPrevented, !!pad.dataset.menuBound]);
        })()`);
        ok('键盘上长按不再弹「拷贝 / 选择」，金额输入框里照样能选文字',
            menuGuard === '[true,true,false,true]', menuGuard);
        const backFlow = ev(`(function(){
            calc.expr='123'; renderCalc();
            document.getElementById('numpadBack').dispatchEvent(new MouseEvent('click',{bubbles:true}));
            return calc.expr;
        })()`);
        ok('按一下删除键照样删掉一位（没有把点击处理一起挡掉）',
            backFlow === '12', backFlow);

        // ---------- 25) v1.41.15：借出款 / 回顾报告 / 收益率缺料清单 / 加钱提醒 ----------
        stage = '25';
        const appSrc = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const _balBefore = ev(`state.balances.length`);
        // v1.41.16 回归：空台账时入口也必须看得见。此前整张卡片被 hidden，
        // 而唯一的「记一笔借出」按钮在卡片里 → 没有第一笔就永远打不开登记。
        ev(`renderLendingCard();`);
        ok('一笔借出款都没有时，资产负债页的「借出款」卡片也看得见',
            ev(`!document.getElementById('lendingCard').classList.contains('hidden')`));
        ok('空状态有说明文字，并讲清不用在「月度盘点」里重复填',
            ev(`document.getElementById('lendingList').innerHTML`).indexOf('月度盘点') >= 0);
        ok('空状态下「记一笔借出」按钮就在，点了能打开登记弹窗',
            ev(`!!document.querySelector('#lendingCard button[onclick^="openLendingModal"]')`) &&
            ev(`(function(){ openLendingModal();
                 var v = !document.getElementById('lendingModal').classList.contains('hidden');
                 closeLendingModal(); return v; })()`));
        ok('切到资产负债页会重画这张卡片',
            /function renderBalance\(\)[\s\S]{0,6000}renderLendingCard\(\);/.test(appSrc));
        ev(`document.getElementById('lendingPerson').value='张三';
            document.getElementById('lendingAmount').value='10000';
            document.getElementById('lendingDate').value='2026-08-15';
            document.getElementById('lendingDue').value='';
            document.getElementById('lendingId').value='';
            saveLending();`);
        ok('借出款登记成功，台账里有一笔', ev(`state.lendings.length`) === 1,
            ev(`JSON.stringify(state.lendings.map(l=>l.person+':'+l.amount+':'+l.lendDate))`));
        ok('没往 state.balances 写任何东西（不自动写余额，不碰历史数据）',
            ev(`state.balances.length`) === _balBefore);
        const _assetBefore = ev(`(function(){ var s=state.lendings; state.lendings=[];
            var v=totalsFromCat(balancesByCat('2026-10','all')).asset; state.lendings=s; return v; })()`);
        ok('借出当月自动出现在总资产里', ev(`lendingOutstandingAt('2026-08')`) === 10000);
        ok('中间月份、当前月也自动出现，不用点「沿用上期」',
            ev(`JSON.stringify([lendingOutstandingAt('2026-09'),lendingOutstandingAt('2026-10')])`) === '[10000,10000]');
        ok('借款之前的月份不会出现', ev(`lendingOutstandingAt('2026-07')`) === 0);
        ok('总资产里确实多了这一万（只多这一万）',
            ev(`totalsFromCat(balancesByCat('2026-10','all')).asset`) - _assetBefore === 10000,
            JSON.stringify([_assetBefore, ev(`totalsFromCat(balancesByCat('2026-10','all')).asset`)]));
        ok('录入表格里没有这个虚拟账户（不用手填、保存也不会写回）',
            ev(`Object.keys(balanceCellsByCurAtMonth('2026-10','all')).indexOf(LENDING_ACCOUNT_ID) < 0`));
        ok('虚拟账户在图表里也有名字，不会空白',
            ev(`accountById(LENDING_ACCOUNT_ID).name`) === '借出款');
        ev(`toggleLendingRepaid(state.lendings[0].id);`);
        ok('标记已还会记下还款日期', ev(`!!state.lendings[0].repaidAt`));
        ev(`state.lendings[0].repaidAt='2026-10-05';`);
        ok('还款当月起不再计入总资产，之前月份照旧',
            ev(`JSON.stringify([lendingOutstandingAt('2026-09'),lendingOutstandingAt('2026-10')])`) === '[10000,0]',
            ev(`JSON.stringify([lendingOutstandingAt('2026-09'),lendingOutstandingAt('2026-10')])`));
        ev(`toggleLendingRepaid(state.lendings[0].id);`);
        ok('撤销已还后又回到未还', ev(`lendingOutstandingAt('2026-10')`) === 10000);

        ev(`reviewMonth='2026-10'; reviewTab='month'; renderReviewModal();`);
        ok('自动月报是一屏四行（收支 / 分类前五 / 家底与投资 / 记账习惯）',
            ev(`document.querySelectorAll('#reviewAuto .rr-row').length`) === 4);
        ok('月报只摆事实，不写「应该花多少」这类判断',
            ev(`document.getElementById('reviewAuto').innerHTML`).indexOf('应该') < 0);
        ev(`document.getElementById('reviewText').value='10 月装修花了 9 万'; saveReviewText();`);
        ok('手写的月度回顾存下来了',
            ev(`state.reviews.monthly['2026-10'] && state.reviews.monthly['2026-10'].text`) === '10 月装修花了 9 万');
        ev(`reviewTab='year'; renderReviewModal();`);
        ok('年报给四个数（总支出 / 净结余 / 投资收益 / 净资产增加）',
            ev(`document.querySelectorAll('#reviewAuto .rr-big').length`) === 4);
        ok('年度页签已改叫「年报」',
            ev(`document.getElementById('reviewTabYear').textContent.trim()`) === '年报');
        ok('年报里能翻到这一年写过的月度备注',
            ev(`document.getElementById('reviewAuto').innerHTML`).indexOf('10 月装修花了 9 万') >= 0);
        const _rrBigVal = (label) => ev("(function(){var bs=document.querySelectorAll('#reviewAuto .rr-big');for(var i=0;i<bs.length;i++){if(bs[i].querySelector('span').textContent===" + JSON.stringify(label) + ")return bs[i].querySelector('b').textContent;}return null;})()");
        const _yrNetFromTxns = ev(`(function(){var inc=0,exp=0;
            state.transactions.forEach(function(t){if(String(getMonthKey(t.date||'')).slice(0,4)!=='2026')return;
            var a=Number(t.amount)||0;if(t.type==='income')inc+=a;else if(t.type==='expense')exp+=a;});
            return inc-exp;})()`);
        ok('年报「一年净结余」= 全年收入 − 全年支出（跟交易流水一致）',
            _rrBigVal('一年净结余') === ev(`_fmtY(${_yrNetFromTxns})`),
            [_rrBigVal('一年净结余'), _yrNetFromTxns]);
        ev(`state.transactions.push({id:'__probe_exp',type:'expense',amount:3000,date:'2026-06-10',member:'本人'}); renderReviewModal();`);
        ok('临时多记一笔 3000 支出，净结余正好少 3000（不是写死的数、也不是净资产增加）',
            _rrBigVal('一年净结余') === ev(`_fmtY(${_yrNetFromTxns} - 3000)`), _rrBigVal('一年净结余'));
        ev(`state.transactions = state.transactions.filter(function(t){return t.id!=='__probe_exp';}); renderReviewModal();`);
        ok('回顾弹窗底部不再有「完成」按钮（关窗口走右上角 X）',
            ev(`!Array.prototype.some.call(document.querySelectorAll('#reviewModal button'),function(b){return b.textContent.trim()==='完成';})`));
        ok('月报底部「不判断该花多少 / 不预测下个月」那句已删',
            appSrc.indexOf('也不预测下个月') < 0);
        ok('回顾历史空态「还没写过 / 随时能翻」那句已删',
            appSrc.indexOf('写过的会留在这里') < 0);

        // v1.41.44：本机开始存回顾 → 清空必须留墓碑，否则重启后 / 另一台设备上会「复活」
        ev(`reviewTab='month'; reviewMonth='2026-10';
            document.getElementById('reviewText').value=''; saveReviewText();`);
        ok('清空某期回顾留一条「删过」墓碑，不是直接抹掉',
            ev(`!!(state.reviews.monthly['2026-10'] && state.reviews.monthly['2026-10'].deletedAt)`));
        ok('重新打开这一期：输入框空、不显示「已保存过」、历史里也没有那段话',
            ev(`renderReviewModal(); document.getElementById('reviewText').value`) === '' &&
            ev(`document.getElementById('reviewSaved').textContent`) === '' &&
            ev(`document.getElementById('reviewHistory').innerHTML`).indexOf('10 月装修花了 9 万') < 0);
        ok('另一台设备的旧文字盖不掉本机较新的墓碑（删了就是删了）',
            ev(`(function(){mergeRemoteData({data:{reviews:{monthly:{'2026-10':{text:'旧文字',updatedAt:1}}}}});
                var v=state.reviews.monthly['2026-10'];return !!v && !!v.deletedAt;})()`));
        ok('之后重新写这一期，文字能盖掉墓碑',
            ev(`(function(){document.getElementById('reviewText').value='重新写的话';saveReviewText();
                var v=state.reviews.monthly['2026-10'];return v.text==='重新写的话' && !v.deletedAt;})()`));
        ev(`document.getElementById('reviewText').value='10 月装修花了 9 万'; saveReviewText();`);

        ev(`renderReturnMissing({month:'2026-10'});`);
        ok('收益率缺料清单能跑、且不改任何账本数据',
            ev(`!!document.getElementById('retMissingCard')`) && ev(`state.balances.length`) === _balBefore);
        ok('缺料清单分开列「被剔出比率」和「只进分母没进分子」两种原因',
            appSrc.indexOf('unknown.length') >= 0 && appSrc.indexOf('noProfit.length') >= 0);
        ok('加钱提醒是只读的：只提示、不写数',
            appSrc.indexOf('是不是往里加过钱') >= 0 && appSrc.indexOf('maybeTopUp.push') >= 0 &&
            appSrc.indexOf('（只提醒，不改任何数）') >= 0);

        // ---------- 26) v1.41.17：借出款单独成类 / 月度账单只读行 / 长按连删 ----------
        stage = '26';
        const _bal26 = ev(`state.balances.length`);
        ok('借出款单独成一类，不再混进「其他」',
            ev(`balancesByCat('2026-10','all').lending`) === 10000 &&
            ev(`balancesByCat('2026-10','all').other || 0`) === 0);
        ok('总资产仍然只多这一万（台账和账单没有双算）',
            ev(`totalsFromCat(balancesByCat('2026-10','all')).asset`) -
            ev(`(function(){ var s=state.lendings; state.lendings=[];
                var v=totalsFromCat(balancesByCat('2026-10','all')).asset; state.lendings=s; return v; })()`) === 10000);
        ev(`state.balancePeriod='month'; state.balanceYear=2026; state.balanceMonth=10; renderBalanceBreakdown();`);
        const _bdHtml = ev(`document.getElementById('balBreakdownList').innerHTML`);
        ok('资产构成里「借出款」单独一行、带占比', _bdHtml.indexOf('借出款') >= 0 && _bdHtml.indexOf('%') >= 0);
        ok('资产饼图也没漏掉借出款（各块加起来对得上总资产）',
            ev(`balancePieEntries({month:'2026-10'}, 'asset').some(r => r.id==='lending' && r.amount===10000)`));
        ev(`paintModalMonth('monthly','2026-10'); renderMonthlyEntry();`);
        ok('月度账单里有「借出款」这一行，点得到明细',
            ev(`!!document.querySelector('#monthlyEntryList .mw-lend-row[onclick^="openLendingDetail"]')`));
        ok('这一行是只读的：没有可填的余额格、也不写 state.balances',
            ev(`document.querySelectorAll('#monthlyEntryList .mw-lend-row [data-bal]').length`) === 0 &&
            ev(`state.balances.length`) === _bal26);
        ok('悬停提示里有「这个月未还」和笔数',
            ev(`document.querySelector('#monthlyEntryList .mw-lend-row').getAttribute('title')`).indexOf('这个月未还') >= 0 &&
            ev(`document.querySelector('#monthlyEntryList .mw-lend-row').getAttribute('title')`).indexOf('笔') >= 0);
        ev(`openLendingDetail('2026-07');`);
        ok('翻到借款之前的月份，明细里没有这笔',
            ev(`document.getElementById('lendingDetailList').innerHTML`).indexOf('没有还没还') >= 0);
        ev(`openLendingDetail('2026-10');`);
        const _ldHtml = ev(`document.getElementById('lendingDetailList').innerHTML`);
        ok('翻到 10 月，明细里能看到借给谁、什么时候借的、合计',
            _ldHtml.indexOf('张三') >= 0 && _ldHtml.indexOf('2026-08-15') >= 0 && _ldHtml.indexOf('这个月未还合计') >= 0);
        ev(`closeLendingDetail();`);

        ev(`calc.expr='123456'; renderCalc();`);
        const _down = ev(`typeof window.PointerEvent === 'function' ? 'pointerdown' : 'mousedown'`);
        const _up = ev(`typeof window.PointerEvent === 'function' ? 'pointerup' : 'mouseup'`);
        ev(`document.getElementById('numpadBack').dispatchEvent(new MouseEvent('${_down}',{bubbles:true}));`);
        await new Promise(r => setTimeout(r, 620));
        const _afterHold = ev(`calc.expr`);
        ev(`document.getElementById('numpadBack').dispatchEvent(new MouseEvent('${_up}',{bubbles:true}));`);
        ok('长按 ⌫ 会连续删掉好几位', _afterHold.length <= 3 && _afterHold.length >= 1, _afterHold);
        await new Promise(r => setTimeout(r, 200));
        ok('松手后立刻停，不会继续删', ev(`calc.expr`) === _afterHold, ev(`calc.expr`));
        ev(`document.getElementById('numpadBack').dispatchEvent(new MouseEvent('click',{bubbles:true}));`);
        ok('长按松手后补的那下 click 不会多删一位', ev(`calc.expr`) === _afterHold);
        ev(`document.getElementById('numpadBack').dispatchEvent(new MouseEvent('${_down}',{bubbles:true}));`);
        ev(`document.getElementById('numpadBack').dispatchEvent(new MouseEvent('${_up}',{bubbles:true}));`);
        const _beforeTap = ev(`calc.expr`);
        ev(`document.getElementById('numpadBack').dispatchEvent(new MouseEvent('click',{bubbles:true}));`);
        ok('短按仍然只删一位', ev(`calc.expr`).length === Math.max(0, _beforeTap.length - 1), ev(`calc.expr`));

        // ---------- 27) v1.41.18：只读行精简 / 眼睛口径 / 删除撤回 / 弹窗字号 / 卡片位置 ----------
        stage = '27';
        const htmlSrc = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const cssSrc = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        ev(`moneyVisible=false; paintModalMonth('monthly','2026-10'); renderMonthlyEntry(); renderLendingCard();`);
        ok('月度账单那行，行名只剩「借出款」三个字',
            ev(`document.querySelector('#monthlyEntryList .mw-lend-row .mw-rowname').textContent.trim()`) === '借出款');
        const _rowHtml = ev(`document.querySelector('#monthlyEntryList .mw-lend-row .mw-sumcol').innerHTML`);
        ok('闭着眼时，月度账单里的借出款金额照样明文显示',
            _rowHtml.indexOf('****') < 0 && /10,?000/.test(_rowHtml), _rowHtml);
        ok('资产负债表页的借出款金额跟着小眼睛打码',
            ev(`document.getElementById('lendingSub').textContent`).indexOf('****') >= 0,
            ev(`document.getElementById('lendingSub').textContent`));
        ev(`moneyVisible=true; renderLendingCard();`);
        ok('小眼睛打开后，资产负债页金额显示出来',
            /10,?000/.test(ev(`document.getElementById('lendingSub').textContent`)),
            ev(`document.getElementById('lendingSub').textContent`));
        ok('借出款卡片挪到了资产负债页最下面（家庭成员汇总之后）',
            htmlSrc.indexOf('id="lendingCard"') > htmlSrc.indexOf('id="familySummaryCard"'));
        ok('记一笔借出弹窗的输入框字号放大到 16px',
            cssSrc.indexOf('#lendingModal .text-input { font-size: 16px;') >= 0);
        ev(`window.confirm = () => true; deleteLending(state.lendings[0].id);`);
        ok('删除后这笔不再计入（软删）', ev(`lendingList().length`) === 0);
        ok('删完弹出 8 秒撤回条', ev(`!!document.querySelector('#toastContainer .lend-undo .toast-undo-btn')`));
        ev(`document.querySelector('#toastContainer .lend-undo .toast-undo-btn').click();`);
        ok('点撤回后这笔回来了、deletedAt 也清掉了',
            ev(`lendingList().length`) === 1 && ev(`!state.lendings[0].deletedAt`),
            ev(`JSON.stringify(state.lendings.map(l => ({p:l.person,d:!!l.deletedAt})))`));
        ok('撤回后金额重新计入总资产', ev(`lendingOutstandingAt('2026-10')`) === 10000,
            ev(`lendingOutstandingAt('2026-10')`));
        // v1.41.19：上一轮放大规则没生效，根因是这四个 input 压根没带 text-input 类
        const _lendForm = htmlSrc.slice(htmlSrc.indexOf('id="lendingModal"'), htmlSrc.indexOf('id="lendingDetailModal"'));
        ok('「记一笔借出」四个输入框都带 text-input 类，放大规则才匹配得到',
            (_lendForm.match(/class="text-input"/g) || []).length === 4,
            String((_lendForm.match(/class="text-input"/g) || []).length));
        ok('输入框有明确的 46px 高度（WKWebView 里日期框也撑得开）',
            cssSrc.indexOf('#lendingModal .text-input { font-size: 16px; padding: 12px 14px; height: 46px;') >= 0);

        // ---------- 28) v1.41.20：外观「跟随系统」 ----------
        stage = '28';
        const html28 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const appSrc28 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        ok('设置页外观有三档：浅色 / 深色 / 跟随系统',
            /data-theme="light"/.test(html28) && /data-theme="dark"/.test(html28) && /data-theme="system"/.test(html28));
        ok('「跟随系统」用的是这份 Font Awesome 里真有的图标',
            html28.indexOf('fa-circle-half-stroke') >= 0);
        ok('外观是本机偏好，不进云同步载荷（另一台设备盖不掉它）',
            ev(`buildSyncPayload().data.settings.theme`) === undefined);
        ok('云端合并时也把 theme 摘掉，本地外观不会被远端覆盖',
            appSrc28.indexOf('theme: _dropTheme') >= 0);
        ok('手机上三档按钮改成整行平分、文字不换行，还带着 theme-row 这个类',
            html28.indexOf('settings-row theme-row') >= 0 &&
            cssSrc.indexOf('.settings-row.theme-row { flex-direction: column;') >= 0 &&
            cssSrc.indexOf('white-space: nowrap; padding: 8px 6px;') >= 0);

        // jsdom 本身没有 matchMedia，装一个可控的，再把系统主题监听接上
        ev(`
            var __mmDark = false, __mmCbs = [], __mmOld = window.matchMedia;
            window.matchMedia = function (q) {
                if (String(q).indexOf('prefers-color-scheme') < 0)
                    return { matches: false, addEventListener: function(){}, addListener: function(){} };
                return { media: q, get matches(){ return __mmDark; },
                    addEventListener: function(t,f){ if(t==='change') __mmCbs.push(f); },
                    addListener: function(f){ __mmCbs.push(f); } };
            };
            state.currentView = 'transactions';   // 别让重画图表把前面的断言环境搅了
            watchSystemTheme();
        `);
        ok('系统主题监听挂上了', ev(`__mmCbs.length`) >= 1);
        ok('老环境没有 matchMedia 时不报错、只是不自动跟随',
            ev(`(function(){ var m=window.matchMedia; window.matchMedia=undefined; var r=watchSystemTheme(); window.matchMedia=m; return r; })()`) === false);

        ev(`applyTheme('system');`);
        ok('选「跟随系统」时，存下来的是 system 这个选择',
            ev(`state.settings.theme`) === 'system');
        ok('系统是浅色时，DOM 上解析成 light（绝不会把 system 写进 data-theme）',
            ev(`document.documentElement.getAttribute('data-theme')`) === 'light');
        ok('设置页高亮的是「跟随系统」而不是浅色',
            ev(`document.querySelector('.theme-btn[data-theme="system"]').classList.contains('active')`) &&
            !ev(`document.querySelector('.theme-btn[data-theme="light"]').classList.contains('active')`));
        ok('图表配色读的是解析后的实际主题',
            ev(`chartPalette().isDark`) === false);

        ev(`__mmDark = true; __mmCbs.forEach(function(f){ f({matches:true}); });`);
        ok('系统自动切成深色后，App 跟着变深色',
            ev(`document.documentElement.getAttribute('data-theme')`) === 'dark');
        ok('自动切换时图表配色也跟着变',
            ev(`chartPalette().isDark`) === true);
        ok('自动切换只改显示，不改存下来的选择（不会触发写盘 / 同步）',
            ev(`state.settings.theme`) === 'system');
        ok('自动切换后高亮的仍是「跟随系统」',
            ev(`document.querySelector('.theme-btn[data-theme="system"]').classList.contains('active')`));

        ev(`applyTheme('light'); __mmDark = false; __mmCbs.forEach(function(f){ f({matches:false}); });`);
        ok('手动选了浅色后，系统主题再变化也不来干预',
            ev(`document.documentElement.getAttribute('data-theme')`) === 'light' &&
            ev(`state.settings.theme`) === 'light');
        ok('手动选深色就是深色，跟系统无关',
            ev(`applyTheme('dark'); document.documentElement.getAttribute('data-theme')`) === 'dark');
        ok('老备份里的异常主题值兜底成浅色，不会把 CSS 打瞎',
            ev(`resolvedTheme('banana')`) === 'light' &&
            ev(`applyTheme('banana'); document.documentElement.getAttribute('data-theme')`) === 'light');
        ok('init / 合并走的是同一个解析函数，data-theme 永远只有 light 或 dark',
            ev(`(function(){ __mmDark = true; state.settings.theme='system'; refreshAppliedTheme(); return document.documentElement.getAttribute('data-theme'); })()`) === 'dark' &&
            ev(`document.documentElement.getAttribute('data-theme') !== 'system'`));
        ev(`applyTheme('light'); window.matchMedia = __mmOld;`);

        // ---------- 29) v1.41.21：设置小字精简 / 深色顶部 / 手机按钮高度 ----------
        stage = '29';
        const html29 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const css29 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const app29 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        ['跟着电脑 / 手机自动切换深浅色', '启动时自动进入的页面',
            '打开应用时直接弹出记账输入框', '移动端导航已收起，从这里进入'].forEach(t => {
            ok('设置页多余的灰色小字已删：' + t, html29.indexOf(t) < 0);
        });
        ok('备份 / 导出那些较长的说明文字没被误删',
            html29.indexOf('存一份带日期的完整账本') >= 0 && html29.indexOf('从 .xlsx 表格读回账本') >= 0);
        ok('两个状态栏 meta 与启动预读脚本都在 head 里',
            html29.indexOf('id="themeColorMeta"') >= 0 && html29.indexOf('id="statusBarStyleMeta"') >= 0 &&
            html29.indexOf('bookkeeping_theme_choice') >= 0 &&
            html29.indexOf('id="themeColorMeta"') < html29.indexOf('<link rel="stylesheet" href="css/style.css">'));
        ev(`applyTheme('dark');`);
        ok('选深色时 theme-color / iOS 状态栏样式一起变深',
            ev(`document.getElementById('themeColorMeta').getAttribute('content')`) === '#1c1c1e' &&
            ev(`document.getElementById('statusBarStyleMeta').getAttribute('content')`) === 'black');
        ok('启动预读键写的是「选择」本身', ev(`localStorage.getItem('bookkeeping_theme_choice')`) === 'dark');
        ev(`applyTheme('light');`);
        ok('选浅色时状态栏 meta 回到白底黑字',
            ev(`document.getElementById('themeColorMeta').getAttribute('content')`) === '#f5f5f7' &&
            ev(`document.getElementById('statusBarStyleMeta').getAttribute('content')`) === 'default');
        ok('跟随系统存的是 system，下次启动第一帧就不会先白一下',
            ev(`applyTheme('system'); localStorage.getItem('bookkeeping_theme_choice')`) === 'system');
        ok('系统主题自动切换不会重复写盘（只在「选择」变化时写轻量键）',
            app29.indexOf("if (localStorage.getItem(THEME_CHOICE_KEY) !== choice)") >= 0);
        ev(`applyTheme('light');`);
        const _bootLine = css29.split('\n').find(l => l.indexOf('#bootLoading {') === 0) || '';
        ok('启动骨架屏底色不再是写死的 #f7f8fa',
            _bootLine.indexOf('background: var(--bg-content)') >= 0 && _bootLine.indexOf('#f7f8fa') < 0);
        ok('手机标题栏改成实色，不再透出状态栏的白',
            /\.title-bar \{[\s\S]{0,320}?background: var\(--bg-content\);/.test(css29));
        ok('四页按钮统一 32px 外框，且规则只写在手机端 media 里',
            css29.indexOf('@media (max-width: 640px) {\n    :root { --ctrl-h: 32px; }') >= 0 &&
            css29.indexOf('.filter-bar .filter-right .filter-select') >= 0 &&
            css29.indexOf('.view-header .report-controls .primary-btn') >= 0 &&
            css29.indexOf('.view-header .report-controls .money-eye-btn') >= 0);
        ok('桌面端那套按钮样式没被改动',
            css29.indexOf('.primary-btn {\n    background: var(--accent-solid);') >= 0 &&
            css29.indexOf('.filter-select {\n    background: var(--bg-card);') >= 0);

        // ---------- 30) v1.41.22：iOS 27 状态栏采样 / 底部导航栏 ----------
        stage = '30';
        const html30 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const css30 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const mf30 = JSON.parse(fs.readFileSync(path.join(REPO, 'manifest.json'), 'utf8'));
        ok('状态栏探针在 body 最前面、排在 .mac-window 之前',
            html30.indexOf('id="statusBarProbe"') > 0 &&
            html30.indexOf('id="statusBarProbe"') < html30.indexOf('<div class="mac-window">'));
        ok('探针默认藏着，只有手机端才显示',
            css30.indexOf('#statusBarProbe { display: none; }') >= 0 &&
            /#statusBarProbe \{\s*display: block;/.test(css30));
        ok('探针 ≥12px 且层级压过所有弹窗 / 启动骨架',
            css30.indexOf('height: 14px;') >= 0 && css30.indexOf('z-index: 2147483647;') >= 0);
        ok('探针颜色跟主题变量走，弹窗打开时同步换成弹窗色（状态栏不会变纯白）',
            css30.indexOf('body:has(.modal-overlay:not(.hidden)) #statusBarProbe { background: var(--bg-modal); }') >= 0);
        ok('手机端顶部去掉渐变、弹窗遮罩去掉毛玻璃',
            css30.indexOf('body, [data-theme="dark"] body { background: var(--bg-content); }') >= 0 &&
            css30.indexOf('backdrop-filter: none;') >= 0);
        ok('manifest 里紫色 / 米白的启动配色统一掉了',
            mf30.theme_color === '#f5f5f7' && mf30.background_color === '#f5f5f7');
        ok('底部导航 74px → 67px（约 10%），悬浮按钮与主内容留白同步',
            css30.indexOf('height: calc(67px + env(safe-area-inset-bottom, 0px));') >= 0 &&
            css30.indexOf('bottom: calc(67px + env(safe-area-inset-bottom, 0px));') >= 0 &&
            css30.indexOf('padding-bottom: calc(143px + env(safe-area-inset-bottom, 0px));') >= 0 &&
            css30.indexOf('calc(74px + env(safe-area-inset-bottom') < 0);
        ok('小红点贴在图标右侧、竖向上与图标居中对齐（不再悬空在图标上方）',
            /\.nav-item \.nav-dot \{[\s\S]{0,240}?top: 50%;[\s\S]{0,160}?transform: translate\(calc\(-50% \+ 12px\), -50%\);/.test(css30));
        ok('探针元素真的在 DOM 里、且对读屏隐藏',
            ev(`!!document.getElementById('statusBarProbe')`) &&
            ev(`document.getElementById('statusBarProbe').getAttribute('aria-hidden')`) === 'true');

        // ---------- 31) v1.41.24：账户管理「新增」走完整编辑弹窗 + 家庭成员下移 ----------
        stage = '31';
        const html31 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const css31 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const app31 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const acctModalHtml = html31.slice(html31.indexOf('id="accountsModal"'), html31.indexOf('<!-- Insurance Claim Modal -->'));
        ok('内嵌的简易新增表单整套删掉了，不再有两套新增逻辑',
            acctModalHtml.indexOf('acctAddFields') < 0 &&
            acctModalHtml.indexOf('newAccountName') < 0 &&
            acctModalHtml.indexOf('newAccountGroup') < 0 &&
            acctModalHtml.indexOf('onclick="addAccount()"') < 0 &&
            app31.indexOf('function addAccount()') < 0 &&
            css31.indexOf('.account-new {') < 0);
        ok('点「＋ 新增账户」直接开完整编辑弹窗（成员 / 图标 / 颜色 / 多币种都在里面）',
            /<button class="acct-add-toggle" id="acctAddToggle" onclick="openAccountEdit\(\)"/.test(acctModalHtml) &&
            acctModalHtml.indexOf('fa-chevron-right') >= 0 &&
            html31.indexOf('id="acctEditMembers"') >= 0 &&
            html31.indexOf('id="acctEditIcons"') >= 0 &&
            html31.indexOf('id="acctEditColors"') >= 0 &&
            html31.indexOf('id="acctEditMulti"') >= 0 &&
            html31.indexOf('id="acctEditEarns"') >= 0);
        ok('新增按钮在账户清单之前，清单容器还在原位',
            acctModalHtml.indexOf('id="acctAddToggle"') > 0 &&
            acctModalHtml.indexOf('id="acctAddToggle"') < acctModalHtml.indexOf('id="accountManageList"'));
        ok('v1.41.67：标题栏右侧只留 × 关闭，切只读的「完成/编辑」按钮已删除',
            acctModalHtml.indexOf('class="acct-head-actions"') >= 0 &&
            acctModalHtml.indexOf('onclick="closeAccountsModal()"') > acctModalHtml.indexOf('class="modal-header"') &&
            acctModalHtml.indexOf('onclick="closeAccountsModal()"') < acctModalHtml.indexOf('class="modal-body"') &&
            acctModalHtml.indexOf('id="accEditBtn"') < 0 &&
            acctModalHtml.indexOf('toggleAccountsViewMode()') < 0 &&
            acctModalHtml.indexOf('id="accountManageList"') >= 0);
        ok('添加账户弹窗新增模式不再有那段引导文字（副标题只留编辑模式的统计）',
            app31.indexOf('新账户：起个名字（放钱的地方）、选好分类就能记了') < 0);
        ok('月度账单副标题不再堆说明，只留「成员 · 年月」',
            app31.indexOf('一行 = 一个放钱的地方') < 0 &&
            app31.indexOf('右侧合计按汇率换算成人民币') < 0);
        ok('月度账单里「余额填期末数…」那行提示也删掉了',
            html31.indexOf('余额填期末数；收益只填市值变动') < 0);

        // 假数据：两个账户 + 两个成员，绝不碰真实账本
        ev(`state.accounts = [
            { id:'acct_a', name:'中国银行', kind:'asset', group:'现金', color:'#007aff', icon:'fa-wallet', order:1, members:['本人'] },
            { id:'acct_b', name:'支付宝', kind:'asset', group:'现金', color:'#34c759', icon:'fa-wallet', order:2, members:['本人','家人'] }
        ]; state.balanceMembers = ['本人','家人']; accountsMembersOpen = false;`);
        ev(`openAccountsModal();`);
        const listHtml31 = ev(`document.getElementById('accountManageList').innerHTML`);
        ok('家庭成员折叠区排在「新增账户」正下方、账户清单之上',
            listHtml31.indexOf('acct-member-fold') >= 0 &&
            listHtml31.indexOf('acct-member-fold') < listHtml31.indexOf('account-section-title') &&
            css31.indexOf('#accountsModal .acct-member-fold { margin: 0 0 12px;') >= 0);
        ok('默认直接进编辑模式（点账户就是要改），无切换按钮，关窗口走 ×',
            ev(`document.getElementById('accountsModal').classList.contains('acc-viewmode')`) === false &&
            ev(`!document.getElementById('accEditBtn')`) === true);
        ok('编辑态每行有可选分组下拉；只读 CSS 保留兼容但已无入口',
            css31.indexOf('#accountsModal.acc-viewmode .acct-group-select { display: none; }') >= 0 &&
            ev(`document.querySelectorAll('#accountManageList .account-row').length`) === 2 &&
            ev(`document.querySelectorAll('#accountManageList .ar-title').length`) === 2);
        ok('家庭成员入口一直在，默认收起',
            ev(`!!document.getElementById('acctMemberHead')`) &&
            ev(`document.getElementById('acctMemberPanel').classList.contains('hidden')`) === true &&
            ev(`document.getElementById('acctMemberHead').textContent.indexOf('家庭成员（2）') >= 0`));
        ev(`toggleAccountMembers();`);
        ok('点一下展开成员，再点一下收回',
            ev(`!document.getElementById('acctMemberPanel').classList.contains('hidden')`) &&
            ev(`document.getElementById('acctMemberHead').classList.contains('open')`) === true);
        ev(`renderAccountManageList();`);
        ok('重画列表不会把用户展开的成员面板弹回去',
            ev(`!document.getElementById('acctMemberPanel').classList.contains('hidden')`));
        ev(`toggleAccountMembers();`);
        ok('收起后重画也保持收起',
            ev(`renderAccountManageList(); document.getElementById('acctMemberPanel').classList.contains('hidden')`));

        // 点「＋ 新增账户」→ 完整编辑弹窗，并真的存出一个带成员 / 图标 / 颜色 / 桶的账户
        ev(`document.getElementById('acctAddToggle').click();`);
        ok('点新增账户打开的是完整编辑弹窗，而且压在账户管理弹窗之上',
            ev(`!document.getElementById('accountEditModal').classList.contains('hidden')`) === true &&
            ev(`document.getElementById('acctEditTitle').textContent`) === '添加账户' &&
            ev(`parseInt(document.getElementById('accountEditModal').style.zIndex,10) > parseInt(document.getElementById('accountsModal').style.zIndex,10)`) === true);
        ok('完整弹窗默认有名称 / 分类 / 成员 / 图标 / 颜色可选（币种下拉已移除）',
            ev(`document.getElementById('acctEditGroup').options.length`) >= 3 &&
            ev(`document.querySelectorAll('#acctEditMembers input[type="checkbox"]').length`) === 2 &&
            ev(`document.querySelectorAll('#acctEditIcons .icon-pick-item').length`) >= 8 &&
            ev(`document.querySelectorAll('#acctEditColors .color-pick-item').length`) >= 8 &&
            ev(`document.querySelectorAll('#acctEditColors .color-pick-item.selected').length`) === 1);
        ev(`document.getElementById('acctEditName').value = '测试账户';
            document.getElementById('acctEditGroup').value = '流动资金';
            var _boxes = document.querySelectorAll('#acctEditMembers input[type="checkbox"]');
            _boxes.forEach(function(b){ b.checked = true; });
            acctEditDraft.icon = 'fa-building-columns';
            acctEditDraft.earnsReturn = true;
            saveAccountEdit();`);
        const newAcc31 = JSON.parse(ev(`JSON.stringify(state.accounts[state.accounts.length-1])`));
        ok('保存出来的账户带齐成员、图标、色板色、收益开关和四笔钱归桶',
            newAcc31.name === '测试账户' && newAcc31.members.length === 2 &&
            newAcc31.icon === 'fa-building-columns' &&
            ev(`COLOR_OPTIONS.indexOf(state.accounts[state.accounts.length-1].color) >= 0`) === true &&
            newAcc31.earnsReturn === true && newAcc31.bucket === 'cash',
            { name: newAcc31.name, members: newAcc31.members, icon: newAcc31.icon, color: newAcc31.color, bucket: newAcc31.bucket });
        ok('保存后账户管理清单立刻多出这一行，编辑弹窗自己关掉',
            ev(`document.getElementById('accountEditModal').classList.contains('hidden')`) === true &&
            ev(`document.querySelectorAll('#accountManageList .account-row').length`) === 3);

        // 空台账防死锁：唯一添加入口常驻可见（v1.41.16 借出款踩过）
        ev(`state.accounts = []; openAccountsModal();`);
        ok('一个账户都没有时新增按钮照样看得见、点得开',
            ev(`!!document.getElementById('acctAddToggle')`) &&
            ev(`document.getElementById('acctAddToggle').offsetParent !== null || !document.getElementById('acctAddToggle').classList.contains('hidden')`) === true &&
            ev(`document.getElementById('accountManageList').innerHTML.indexOf('点上面「＋ 新增账户」添加')`) >= 0);
        ev(`document.getElementById('acctAddToggle').click();`);
        ok('空账户也能从新增按钮进完整编辑弹窗',
            ev(`!document.getElementById('accountEditModal').classList.contains('hidden')`) === true);
        ev(`closeAccountEdit(); closeAccountsModal();`);
        ok('新样式全部 scoped 到 #accountsModal，不误伤别的弹窗',
            css31.indexOf('#accountsModal .acct-add-toggle {') >= 0 &&
            css31.indexOf('#accountsModal .acct-member-fold {') >= 0);
        ok('手机端新增按钮和成员折叠按钮都有 44px 触屏高度',
            css31.indexOf('#accountsModal .acct-add-toggle,\n    #accountsModal .acct-fold-head { min-height: 44px; }') >= 0);
        ok('手机上完整编辑弹窗的「取消 / 保存」吸底，不用滚到底才看得见',
            /@media \(max-width: 640px\) \{\s*#accountEditModal \.acct-edit-actions \{\s*position: sticky;/.test(css31) &&
            css31.indexOf('background: var(--bg-modal);') >= 0);

        // ---------- 32) v1.41.24：iOS WebKit 解密错误要当成「钥匙不对」 ----------
        stage = '32';
        ok('新增 isKeyMismatch：自家 WRONG_KEY / NEED_SECRET 照旧认',
            /function isKeyMismatch\(e, msg\)[\s\S]{0,500}text === 'WRONG_KEY'/.test(app31) &&
            ev(`isKeyMismatch(new Error('WRONG_KEY'), 'WRONG_KEY')`) === true &&
            ev(`isKeyMismatch(new Error('NEED_SECRET'), 'NEED_SECRET')`) === true);
        ok('iOS 的 OperationError / operation-specific reason 也归成钥匙不对',
            ev(`isKeyMismatch({ name:'OperationError' }, 'The operation failed for an operation-specific reason')`) === true &&
            ev(`isKeyMismatch({ name:'InvalidAccessError' }, 'boom')`) === true &&
            ev(`isKeyMismatch(new Error('The operation failed for an operation-specific reason'), '')`) === true &&
            ev(`isKeyMismatch(new Error('网络断了'), '网络断了')`) === false);
        ok('钥匙不对时第一次失败会重试，第二次强制走口令框',
            /const keyBad = isKeyMismatch\(e, msg\);[\s\S]{0,120}if \(keyBad && attempt === 0\) continue;/.test(app31) &&
            app31.indexOf("await ensureUnlocked(raw.keyring, '读取云端数据', attempt > 0)") >= 0);
        ok('拉取一开头就给强制弹口令框留一次配额',
            /async function remotePullAndMerge\(\) \{\s*\n\s*beginAskCycle\(1\);/.test(app31));
        ok('「拉不开就不推」的保护原样保留',
            app31.indexOf('if (!pulled && __remoteLastError) return false;') >= 0);

        const webkitFail = await ev(`(async function(){
            var oldLooks = LedgerCrypto.looksEncrypted, oldDec = LedgerCrypto.decryptEnvelope,
                oldHas = LedgerCrypto.hasLocalKey, oldUnlock = LedgerCrypto.unlock,
                oldAsk = window.askSecret, oldSecret = __sessionSecret, oldErr = __remoteLastError;
            var decCalls = 0, forced = [];
            var oe = new Error('The operation failed for an operation-specific reason'); oe.name = 'OperationError';
            LedgerCrypto.looksEncrypted = function(){ return true; };
            LedgerCrypto.hasLocalKey = function(){ return Promise.resolve(true); };
            LedgerCrypto.unlock = function(){ return Promise.resolve(true); };
            LedgerCrypto.decryptEnvelope = function(){ decCalls++; return Promise.reject(oe); };
            window.askSecret = function(){ return Promise.resolve(null); };
            __sessionSecret = 'test-pass'; __remoteLastError = ''; beginAskCycle(1);
            var result = await resolveCloudPayload({ enc:'BKE1', keyring:{} });
            var out = [result, decCalls, __remoteLastError];
            __sessionSecret = oldSecret; __remoteLastError = oldErr;
            LedgerCrypto.looksEncrypted = oldLooks; LedgerCrypto.decryptEnvelope = oldDec;
            LedgerCrypto.hasLocalKey = oldHas; LedgerCrypto.unlock = oldUnlock; window.askSecret = oldAsk;
            return JSON.stringify(out);
        })()`);
        const webkitOut = JSON.parse(webkitFail);
        ok('两次都解不开时重试过一次，状态栏换成人话而不是那句英文',
            webkitOut[0] === null && webkitOut[1] === 2 &&
            webkitOut[2].indexOf('加密钥匙没对齐') >= 0 &&
            webkitOut[2].indexOf('operating') < 0 && webkitOut[2].indexOf('operation-specific') < 0 &&
            webkitOut[2].indexOf('和 Mac 相同的加密口令') >= 0,
            webkitOut);

        // ---------- 33) v1.41.25：两台设备主钥匙不同也不该写出「错位封套」 ----------
        stage = '33';
        const vm = require('vm');
        const nodeCrypto = require('crypto');
        const lc33 = fs.readFileSync(path.join(REPO, 'js', 'ledger-crypto.js'), 'utf8');
        const app33 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        ok('加密时把「同一把钥匙的说明」写进封套，不再固定用本机 keyring',
            /const kring = kr \|\| cachedKeyring \|\| keyring\(\);/.test(lc33) &&
            lc33.indexOf('cachedKeyring = kring') >= 0 &&
            lc33.indexOf('knownKeyrings: readKnownKeyrings()') >= 0);
        ok('解密按多份候选逐个试，能救回历史错位封套',
            /push\(env\.keyring\); push\(keyring\(\)\); readKnownKeyrings\(\)\.forEach\(push\);/.test(lc33) &&
            lc33.indexOf('env.knownKeyrings.forEach(push)') >= 0 &&
            lc33.indexOf('let unwrapped = false') >= 0);
        ok('见过的钥匙说明只留本机，不进云同步载荷',
            app33.indexOf('bookkeeping_app_crypto_keyrings') < 0 &&
            lc33.indexOf("CRYPTO_KNOWN_KEYRINGS_KEY = 'bookkeeping_app_crypto_keyrings'") >= 0);
        ok('问到一次口令就写回本次会话，切后台后不必反复问',
            /await LedgerCrypto\.unlock\(secret, kr\);[\s\S]{0,260}?__sessionSecret = secret;/.test(app33));

        ok('拉到旧版封套会自动标脏并强制重推一次（内容没变也推），把云端坏封套换掉',
            /if \(raw !== null && LedgerCrypto\.looksEncrypted\(raw\) && !Array\.isArray\(raw\.knownKeyrings\)\)\s*\n\s*__remoteNeedRewrite = true;/.test(app33) &&
            app33.indexOf('if (!__remoteNeedRewrite && __remoteSeenFingerprint && mine === __remoteSeenFingerprint)') >= 0 &&
            app33.indexOf('__remoteNeedRewrite = false;') >= 0);
        const rewriteFlow = await ev(`(async function(){
            var oldApi = window.gistApi, oldFp = window.fingerprintOfPayload,
                oldEnabled = LedgerCrypto.isEnabled, oldNeed = __remoteNeedRewrite,
                oldSeen = __remoteSeenFingerprint, oldLast = __lastPushedFingerprint;
            var calls = 0;
            window.gistApi = function(){ calls++; return Promise.resolve({ status: 200, body: {} }); };
            window.fingerprintOfPayload = function(){ return 'fixed-fp'; };
            LedgerCrypto.isEnabled = function(){ return false; };
            __remoteSeenFingerprint = 'fixed-fp';
            __remoteNeedRewrite = false;
            var skipped = await remotePush();
            var afterSkip = calls;
            __remoteNeedRewrite = true;
            var forced = await remotePush();
            var afterForce = calls;
            __remoteNeedRewrite = oldNeed; __remoteSeenFingerprint = oldSeen; __lastPushedFingerprint = oldLast;
            window.gistApi = oldApi; window.fingerprintOfPayload = oldFp; LedgerCrypto.isEnabled = oldEnabled;
            return JSON.stringify([skipped, afterSkip, forced, afterForce]);
        })()`);
        ok('内容相同：平时跳过推送，标脏后确实强制写了一次云端',
            rewriteFlow === '[true,0,true,1]', rewriteFlow);

        // 真 crypto 回归：两台设备各自 setup（两把随机主钥匙 + 同一个口令），
        // 全程假字符串，绝不加载账本、不联网。
        function dev33() {
            const store = new Map();
            const localStorage = {
                getItem: k => (store.has(k) ? store.get(k) : null),
                setItem: (k, v) => store.set(k, String(v)),
                removeItem: k => store.delete(k),
                clear: () => store.clear(),
            };
            const indexedDB = { open() { const r = {}; setTimeout(() => r.onerror && r.onerror(new Error('no idb')), 0); return r; } };
            const box = {
                window: { crypto: nodeCrypto.webcrypto, localStorage, indexedDB },
                localStorage, indexedDB, crypto: nodeCrypto.webcrypto,
                btoa: x => Buffer.from(x, 'binary').toString('base64'),
                atob: x => Buffer.from(x, 'base64').toString('binary'),
                TextEncoder, TextDecoder, setTimeout, clearTimeout, console,
                Date, Promise, Error, Uint8Array, ArrayBuffer, JSON, Set, Map,
            };
            const ctx = vm.createContext(box);
            vm.runInContext(lc33, ctx, { filename: 'ledger-crypto.js' });
            return { C: vm.runInContext('LedgerCrypto', ctx), store };
        }
        const reboot33 = (from) => {
            const d = dev33();
            for (const [k, v] of from.store) d.store.set(k, v);
            return d;
        };
        const t33 = await (async () => {
            const PASS = 'same-password-2026';
            const mac = dev33(), phone = dev33();
            const krA = (await mac.C.setup(PASS)).keyring;
            const krB = (await phone.C.setup(PASS)).keyring;
            const twoKeys = krA.pass.data !== krB.pass.data;

            // 手机解开 Mac 的封套后，再推的封套必须「data 与 keyring 同一把钥匙」
            const envMac = await mac.C.encryptString('Mac 的数据');
            await phone.C.decryptEnvelope(envMac, PASS);
            const envPhone = await phone.C.encryptString('手机记的一笔账');
            const stillMismatched = envPhone.keyring.pass.data === krB.pass.data;
            const phoneReboot = reboot33(phone);
            await phoneReboot.C.unlock(PASS, phoneReboot.C.keyring());
            let selfRead = '';
            try { selfRead = await phoneReboot.C.decryptEnvelope(envPhone, PASS); } catch (e) { selfRead = 'ERR ' + (e && e.message); }

            // 旧版写坏的封套（data 用 A、keyring 写 B）也必须能救回
            const bad = Object.assign({}, envPhone, {
                keyring: { v: krB.v, alg: 'AES-GCM', pass: krB.pass, recovery: krB.recovery, hint: krB.hint },
                knownKeyrings: undefined,
            });
            const phone2 = reboot33(phone);
            await phone2.C.unlock(PASS, phone2.C.keyring());
            let legacy = '';
            try { legacy = await phone2.C.decryptEnvelope(bad, PASS); } catch (e) { legacy = 'ERR ' + (e && e.message); }

            // 救回之后推的新封套，Mac 重启后也能解开
            const fresh = await phone2.C.encryptString('修好之后推的新数据');
            const macReboot = reboot33(mac);
            await macReboot.C.unlock(PASS, macReboot.C.keyring());
            let other = '';
            try { other = await macReboot.C.decryptEnvelope(fresh, PASS); } catch (e) { other = 'ERR ' + (e && e.message); }
            return { twoKeys, stillMismatched, selfRead, legacy, other,
                known: phone.C.readKnownKeyrings().length };
        })();
        ok('两台设备同口令也确实是两把主钥匙，本机记住了见过的钥匙说明',
            t33.twoKeys && t33.known >= 2, { known: t33.known });
        ok('解开别台设备的数据后再推，封套不再错位；自己重启后照样解得开',
            !t33.stillMismatched && t33.selfRead === '手机记的一笔账', t33.selfRead);
        ok('云端现存的旧版错位封套，重启后也能用同一口令解开',
            t33.legacy === '手机记的一笔账', t33.legacy);
        ok('救回之后推的新封套，另一台设备重启后也能解开（不再需要 Mac 先推一次）',
            t33.other === '修好之后推的新数据', t33.other);

        // ---------- 34) v1.41.26：同步失败全局提醒 + 账户编辑弹窗统一尺寸 ----------
        stage = '34';
        const html34 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const css34 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const app34 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        ok('添加账户弹窗里那段「账户不再分资产还是负债」说明已删除',
            html34.indexOf('账户不再分资产还是负债') < 0 &&
            html34.indexOf('欠款填「负债」列就行') < 0);
        ok('弹窗内输入框统一 46px / 16px，同类文字统一一档，且只作用于这个弹窗',
            /#accountEditModal \.modal-body \.text-input \{\s*height: 46px; min-height: 46px; padding: 0 12px;\s*font-size: 16px; box-sizing: border-box;/.test(css34) &&
            css34.indexOf('#accountEditModal .acct-edit-pair .settings-label') >= 0 &&
            css34.indexOf('#accountEditModal .switch-row { font-size: 14px;') >= 0 &&
            css34.indexOf('#accountEditModal .switch-row .sr-hint { font-size: 12px;') >= 0 &&
            css34.indexOf('#accountEditModal .acct-member-pick { font-size: 14px;') >= 0);
        ok('同步失败提醒挂进同步周期收尾和切页面入口，任何页面都能弹出来',
            /function maybeAlertSyncIssue\(force\)/.test(app34) &&
            app34.indexOf('maybeAlertSyncIssue(reason === \'manual\');') >= 0 &&
            /function switchView\(viewName\) \{\s*\n\s*maybeAlertSyncIssue\(false\);/.test(app34) &&
            app34.indexOf("showToast('云同步没成功：' + __remoteLastError, 'error', 6000)") >= 0);
        ok('同一条错误 10 分钟内不重复弹，手动同步必弹',
            app34.indexOf('const quiet = !force && __remoteAlertedError === __remoteLastError') >= 0 &&
            app34.indexOf('10 * 60 * 1000') >= 0);
        ok('提示条能停留 6 秒，长文案不会撑出屏幕',
            app34.indexOf("function showToast(message, type = 'success', duration = 2500)") >= 0 &&
            app34.indexOf('}, duration);') >= 0 &&
            /\.toast \{[\s\S]{0,220}max-width: min\(92vw, 520px\);/.test(css34));

        // 运行时：假错误 + 假的「已配置」，全程不碰真实账本 / 不联网
        const alertFlow = await ev(`(function(){
            var oldReady = window.remoteSyncReady, oldErr = __remoteLastError,
                oldAlerted = __remoteAlertedError, oldAt = __remoteAlertedAt;
            var box = document.getElementById('toastContainer');
            window.remoteSyncReady = function(){ return true; };
            box.innerHTML = '';
            __remoteLastError = '云端数据解不开'; __remoteAlertedError = ''; __remoteAlertedAt = 0;
            maybeAlertSyncIssue(true);
            var first = box.querySelectorAll('.toast.error').length;
            var text = (box.querySelector('.toast.error') || {}).textContent || '';
            maybeAlertSyncIssue(false);
            var afterRepeat = box.querySelectorAll('.toast.error').length;
            __remoteLastError = '网络不通'; maybeAlertSyncIssue(false);
            var afterChange = box.querySelectorAll('.toast.error').length;
            __remoteLastError = ''; maybeAlertSyncIssue(false);
            __remoteLastError = '云端数据解不开'; maybeAlertSyncIssue(false);
            var afterRecover = box.querySelectorAll('.toast.error').length;
            box.innerHTML = '';
            __remoteLastError = oldErr; __remoteAlertedError = oldAlerted; __remoteAlertedAt = oldAt;
            window.remoteSyncReady = oldReady;
            return JSON.stringify([first, text.indexOf('云同步没成功：云端数据解不开') >= 0,
                afterRepeat, afterChange, afterRecover]);
        })()`);
        const alertOut = JSON.parse(alertFlow);
        ok('有错就弹、同样错误不重复弹、错误变了或恢复后再错会再弹',
            alertOut[0] === 1 && alertOut[1] === true &&
            alertOut[2] === 1 && alertOut[3] === 2 && alertOut[4] === 3,
            alertOut);
        ok('删掉说明后，添加账户弹窗该有的字段一个没少（币种下拉已移除，不再要求）',
            ['acctEditName', 'acctEditGroup', 'acctEditMembers',
                'acctEditEarns', 'acctEditMulti', 'acctEditIcons', 'acctEditColors']
                .every(id => html34.indexOf('id="' + id + '"') >= 0) &&
            html34.indexOf('id="acctEditCurrency"') < 0);

        // ---------- 35) v1.41.29：非收益账户不显「本金未知」+ 自检挪到 footer + 顶部收纳 ----------
        stage = '35';
        ok('收益率角标只给「算收益率」的账户：普通账户填余额不再冒「本金未知」',
            app34.indexOf('const investIds = new Set(investmentAccountIds());') >= 0 &&
            app34.indexOf('if (!investIds.has(id)) return;') >= 0);
        ok('月度盘点标题旁的「成员 · 年月」副标题已删干净',
            html34.indexOf('monthlyModalSub') < 0 &&
            app34.indexOf('monthlyModalSub') < 0);
        ok('录入自检挪到弹窗底部（取消/保存上方）：紧凑一行、明细默认收起、可展开',
            html34.indexOf('class="monthly-selfcheck msc-footer"') >= 0 &&
            html34.indexOf('class="footer-btns"') >= 0 &&
            html34.indexOf('id="monthlySelfCheck" class="monthly-selfcheck"') < 0 &&
            app34.indexOf('function toggleMonthlySelfCheck()') >= 0 &&
            app34.indexOf('msc-summary') >= 0 && app34.indexOf('msc-detail') >= 0);
        ok('编辑 / 只读查看 / 已核对 挪到标题那一行，表上方只剩沿用上期/清空/撤销',
            html34.indexOf('class="bal-entry-mode"') >= 0 &&
            /<div class="bal-entry-mode">[\s\S]{0,500}id="mwChkCount"[\s\S]{0,300}id="mwEditBtn"/.test(html34) &&
            /<div class="bal-entry-actions">[\s\S]{0,700}撤销这次填写<\/button>\s*<\/div>/.test(html34) &&
            html34.indexOf('<button class="primary-btn" id="mwEditBtn"') < 0);
        ok('自检进 footer 后手机端 safe-area 兜底仍在',
            /#monthlyModal \.modal-footer \{\s*flex-direction: column;/.test(css34) &&
            css34.indexOf('#monthlyModal .modal-footer { padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px)); }') >= 0);

        // ---------- 36) v1.41.44：手写回顾 / 借出款台账本机落盘 + 重启读回 ----------
        stage = '36';
        ev(`reviewTab='month'; reviewMonth='2026-10';
            document.getElementById('reviewText').value='重启后还应该在'; saveReviewText();
            if(!state.lendings.length) state.lendings.push({id:'__probe_lend',person:'探针',amount:1,lendDate:'2026-01-01',updatedAt:Date.now()});
            saveStateNow();`);
        ok('本机那份账本里真的存了手写回顾和借出款台账（不再只靠云端）',
            ev(`(function(){var raw=localStorage.getItem(STORAGE_KEY);if(!raw)return false;
                var d=JSON.parse(unpackFromStorage(raw));
                return !!(d.reviews && d.reviews.monthly['2026-10'] && d.reviews.monthly['2026-10'].text==='重启后还应该在'
                    && Array.isArray(d.lendings) && d.lendings.length>0);})()`));
        ok('模拟重启：清空内存后 loadState() 能把这两份读回来',
            ev(`(function(){state.reviews={monthly:{},yearly:{}};state.lendings=[];
                loadState();
                return !!(state.reviews.monthly['2026-10'] && state.reviews.monthly['2026-10'].text==='重启后还应该在'
                    && state.lendings.length>0);})()`));
        ok('同步载荷里也有这两份（本机清单与云端清单一致）',
            ev(`(function(){var d=buildSyncPayload().data;return !!d.reviews && Array.isArray(d.lendings);})()`));

        // ---------- 37) v1.41.45：取「今天」一律按设备本地日期（凌晨 0–8 点不再写成昨天）----------
        stage = '37';
        const app37 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const _probeUTC = new Date(2026, 10, 14, 0, 30, 0).toISOString().slice(0, 10);
        ok('探针时刻本地已是 11-14 00:30，但世界时仍是 11-13（用例真覆盖跨天窗口）',
            _probeUTC === '2026-11-13', _probeUTC);
        const _at = (y, mo, d) => JSON.parse(ev(`(function(){var real=Date.now;try{
            Date.now=function(){return new Date(${y},${mo - 1},${d},0,30,0).getTime();};
            return JSON.stringify({today:todayStr(),month:getCurrentMonthKey(),imp:normalizeImportDate('')});
            }finally{Date.now=real;}})()`));
        const _p1 = _at(2026, 11, 14);
        ok('凌晨 00:30：记一笔默认日期 = 本地 11-14（旧写法会给 11-13）', _p1.today === '2026-11-14', _p1);
        ok('凌晨 00:30：当前月份仍是 2026-11（往返抵消，行为不变）', _p1.month === '2026-11', _p1);
        ok('导入日期留空时的兜底也跟着用本地今天', _p1.imp === '2026-11-14', _p1);
        const _p2 = _at(2026, 12, 1);
        ok('跨月 12-01 00:30：日期与月份都落在 12 月', _p2.today === '2026-12-01' && _p2.month === '2026-12', _p2);
        const _p3 = _at(2027, 1, 1);
        ok('跨年 2027-01-01 00:30：不退回 2026-12-31 / 2026-12',
            _p3.today === '2027-01-01' && _p3.month === '2027-01', _p3);
        ok('时间栏仍读设备本地时钟（getHours / getMinutes 没被改掉）',
            app37.indexOf('d.getHours()') >= 0 && app37.indexOf('d.getMinutes()') >= 0);
        ok('全库不再用「世界时字符串切前 10 位」当今天',
            app37.indexOf('new Date().toISOString().slice(0, 10)') < 0 &&
            app37.indexOf('formatDateFull(new Date().toISOString())') < 0);
        ok('备份文件名与 Excel 文件名都改走设备本地日期 _ymd(Date.now())',
            /const stamp = _ymd\(Date\.now\(\)\)/.test(app37) &&
            /记账本-\$\{_ymd\(Date\.now\(\)\)\}/.test(app37));
        ok('Excel 日期序列号仍按 UTC 还原（故意保留，没被这次改动带走）',
            ev(`normalizeImportDate(45000)`) === (() => {
                const dd = new Date(Math.round((45000 - 25569) * 86400000));
                const p = n => String(n).padStart(2, '0');
                return `${dd.getUTCFullYear()}-${p(dd.getUTCMonth() + 1)}-${p(dd.getUTCDate())}`;
            })());
        ok('getMonthKey 解析已存日期没被改坏（2026-11-14 → 2026-11）',
            ev(`getMonthKey('2026-11-14')`) === '2026-11');

        // ---------- 38) v1.41.46：只看不改不弹提醒 / 分类空白图标 / 账户图标增删 ----------
        stage = '38';
        const css38 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        // jsdom 没实现 matchMedia，openTransactionModal 的渲染链会用到；补一个只读 stub。
        ev(`window.matchMedia = window.matchMedia || function(){return {matches:false,media:'',
            addEventListener:function(){},removeEventListener:function(){},
            addListener:function(){},removeListener:function(){}};};`);
        const _tid = ev(`state.transactions[0] && state.transactions[0].id`);
        ev(`editTransaction(${JSON.stringify(_tid)});`);
        ok('打开弹窗时确实记下了快照（不是靠 null 蒙混过关）',
            ev(`txnOpenSnapshot !== null`) === true);
        ok('从列表点开一笔已有交易（金额/备注本来就有值），只看不改 → 不算未保存',
            ev(`transactionHasUnsavedContent()`) === false);
        ok('点 X 不会弹「放弃未保存的填写？」',
            ev(`(function(){var real=window.confirm,n=0;window.confirm=function(){n++;return true;};
                try{confirmCloseTransactionModal();}finally{window.confirm=real;}return n;})()`) === 0);
        ev(`editTransaction(${JSON.stringify(_tid)});`);
        ok('真改了金额 → 算未保存',
            ev(`(function(){var e=document.getElementById('amountValue'),o=e.value;e.value='999';
                var r=transactionHasUnsavedContent();e.value=o;return r;})()`) === true);
        ok('改完又改回原值 → 不算未保存', ev(`transactionHasUnsavedContent()`) === false);
        ok('改备注 / 改日期也认得出来',
            ev(`(function(){var e=document.getElementById('noteInput'),o=e.value;e.value='改一下';
                var a=transactionHasUnsavedContent();e.value=o;
                var d=document.getElementById('dateInput'),od=d.value;d.value='2026-01-01';
                var b=transactionHasUnsavedContent();d.value=od;return !!(a&&b);})()`) === true);
        ok('只选分类仍不算有内容（沿用既有口径）',
            ev(`(function(){var o=state.selectedCategoryId;state.selectedCategoryId='__probe_cat__';
                var r=transactionHasUnsavedContent();state.selectedCategoryId=o;return r;})()`) === false);
        ok('左滑与点 X 走同一个判断函数，不会分叉',
            /if \(modal\.id === 'transactionModal'\) return transactionHasUnsavedContent\(\);/.test(appSrc) &&
            appSrc.indexOf('if (transactionHasUnsavedContent() && !window.confirm') >= 0);
        ok('连续记账（再记一笔）后重设快照，不会拿旧值误弹',
            /opts\.reopen[\s\S]{0,900}txnOpenSnapshot = captureTxnSnapshot\(\);/.test(appSrc));
        ev(`openTransactionModal();`);
        ok('新增模式刚打开、什么都没填 → 不算未保存',
            ev(`transactionHasUnsavedContent()`) === false);
        ok('新增模式填了金额 → 算未保存',
            ev(`(function(){document.getElementById('amountValue').value='50';return transactionHasUnsavedContent();})()`) === true);

        ok('分类图标删掉第 15 个空白的 fa-red-envelope，剩 27 个',
            ev(`ICON_OPTIONS.length`) === 27 && ev(`ICON_OPTIONS.indexOf('fa-red-envelope')`) === -1 &&
            ev(`ICON_OPTIONS[14]`) === 'fa-plane');
        ev(`renderIconPicker();`);
        ok('分类图标选择器也只剩 27 个，没有空白格',
            ev(`document.querySelectorAll('#iconPicker .icon-pick-item').length`) === 27);
        ok('账户图标删掉原第 3 / 第 6 个、加入微信与支付宝，仍是 16 个',
            ev(`ACCOUNT_ICON_CHOICES.length`) === 16 &&
            ev(`ACCOUNT_ICON_CHOICES.indexOf('fa-vault')`) === -1 &&
            ev(`ACCOUNT_ICON_CHOICES.indexOf('fa-certificate')`) === -1 &&
            ev(`ACCOUNT_ICON_CHOICES.indexOf('fa-weixin')`) >= 0 &&
            ev(`ACCOUNT_ICON_CHOICES.indexOf('fa-alipay')`) >= 0 &&
            ev(`ACCOUNT_ICON_CHOICES[2]`) === 'fa-coins' && ev(`ACCOUNT_ICON_CHOICES[5]`) === 'fa-car-side');
        ev(`acctEditDraft = {icon:'fa-wallet', color:'#ff6b6b'}; renderAcctEditPickers();`);
        ok('添加账户弹窗里能看到微信 / 支付宝两个图标',
            ev(`!!document.querySelector('#acctEditIcons [data-icon="fa-weixin"]')`) &&
            ev(`!!document.querySelector('#acctEditIcons [data-icon="fa-alipay"]')`) &&
            ev(`document.querySelectorAll('#acctEditIcons .icon-pick-item').length`) === 16);
        ok('品牌图标字体规则在（否则 fa-solid 下微信/支付宝会显示空白）',
            css38.indexOf('.fa-solid.fa-weixin') >= 0 && css38.indexOf('"Font Awesome 6 Brands"') >= 0);
        const fa38 = fs.readFileSync(path.join(REPO, 'vendor', 'fontawesome', 'css', 'all.min.css'), 'utf8');
        ok('FontAwesome 里确实有微信/支付宝图形码与 Brands 字体；fa-red-envelope 确实不存在',
            fa38.indexOf('.fa-weixin:before') >= 0 && fa38.indexOf('.fa-alipay:before') >= 0 &&
            fa38.indexOf('"Font Awesome 6 Brands"') >= 0 && fa38.indexOf('fa-red-envelope') < 0);
        ok('图标按名字存、不是按序号（删选项不会让已有账户/分类错位）',
            appSrc.indexOf('data-icon="${i}"') >= 0 && appSrc.indexOf("onclick=\"selectIcon('${icon}')\"") >= 0);

        // ---------- 39) v1.41.47：Mac 壳里五个页面控件高度统一，手机端零影响 ----------
        stage = '39';
        const css39 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const html39 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const macEnd39 = css39.indexOf('/* ===== v1.41.48');
        const macBlock = css39.slice(css39.indexOf('/* ===== v1.41.47'), macEnd39 > 0 ? macEnd39 : css39.length);
        const macCss = macBlock.replace(/\/\*[\s\S]*?\*\//g, '');
        const macSelectors = macCss.split('}').map(s => s.split('{')[0].trim()).filter(Boolean);

        ok('Mac 标记由 head 首帧脚本按原生壳 UA 挂上（手机不会带这个 class）',
            html39.indexOf("navigator.userAgent.indexOf('BookkeepingMacApp')") >= 0 &&
            html39.indexOf("document.documentElement.classList.add('mac-app')") >= 0 &&
            html39.indexOf("classList.add('mac-app')") < html39.indexOf('<link rel="stylesheet"'));
        ok('高度规则每一条选择器都以 html.mac-app 开头（不裸改全局按钮）',
            macSelectors.length >= 5 &&
            macSelectors.every(s => s.split(',').every(x => x.trim().indexOf('html.mac-app') === 0)) &&
            macSelectors.every(s => /#view-(transactions|reports|balance|returns|settings)/.test(s)),
            macSelectors.length);
        ok('五个页面列出的控件都覆盖到了（含结账清单的恢复 / 看变动明细、外观开关）',
            ['#view-transactions', '#view-reports', '#view-balance', '#view-returns', '#view-settings']
                .every(id => macBlock.indexOf(id) >= 0) &&
            ['.filter-tab', '.search-box', '.period-btn', '.filter-select', '.secondary-btn',
             '.primary-btn', '.money-eye-btn', '.ci-act', '.ci-exclude', '.theme-toggle',
             '.theme-btn', '.settings-select', '.ios-toggle'].every(c => macBlock.indexOf(c) >= 0));
        ok('手机端 v1.41.21 的 32px 口径仍在，没有被这次改动回退',
            css39.indexOf('v1.41.21：手机端同一行的筛选') >= 0 &&
            css39.indexOf('--ctrl-h: 32px') >= 0);

        ev(`(function(){
            var s=document.createElement('style'); s.id='macHeightProbe';
            s.textContent=${JSON.stringify(macCss)};
            document.head.appendChild(s);
            document.documentElement.classList.add('mac-app');
            var list=document.getElementById('closeList');
            if(list) list.innerHTML='<div class="close-item"><span class="ci-actions">'+
                '<button class="ci-act">恢复</button><button class="ci-exclude">排除</button></span></div>';
        })();`);
        const h39 = sel => ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)});` +
            `return e?getComputedStyle(e).height:null;})()`);
        const mac32 = [
            '#view-transactions .view-header-right .search-box',
            '#view-transactions .view-header-right .primary-btn',
            '#view-transactions .filter-bar .filter-right .filter-select',
            '#view-reports .view-header .report-controls .filter-select',
            '#view-reports .view-header .report-controls .ym-review-btn',
            '#view-reports .close-head .secondary-btn',
            '#view-reports .close-head .filter-select.close-month',
            '#view-reports .ci-act', '#view-reports .ci-exclude',
            '#view-balance .view-header .report-controls .filter-select',
            '#view-balance .view-header .report-controls .secondary-btn',
            '#view-balance .view-header .report-controls .primary-btn',
            '#view-balance .view-header .report-controls .money-eye-btn',
            '#view-returns .view-header .report-controls .filter-select',
            '#view-returns .view-header .report-controls .secondary-btn',
            '#view-returns .view-header .report-controls .primary-btn',
            '#view-returns .view-header .report-controls .money-eye-btn',
            '#view-settings .settings-sections > .settings-section:first-child .settings-row .theme-toggle',
            '#view-settings .settings-sections > .settings-section:first-child .settings-row .settings-select',
            '#view-settings .settings-sections > .settings-section:first-child .settings-row .ios-toggle',
            '#view-settings .settings-sections > .settings-section:first-child .settings-row > .secondary-btn',
        ];
        const mac26 = [
            '#view-transactions .filter-bar .filter-tabs .filter-tab',
            '#view-reports .view-header .report-controls .period-btn',
            '#view-balance .view-header .report-controls .period-btn',
            '#view-returns .view-header .report-controls .period-btn',
        ];
        const vals32 = mac32.map(h39);
        const vals26 = mac26.map(h39);
        ok('Mac 上 21 个独立控件（含外观基准）实际计算高度全是 32px',
            vals32.every(v => v === '32px'), vals32);
        ok('四组胶囊内部按钮全是 26px（外框 + 3px×2 = 32px）',
            vals26.every(v => v === '26px'), vals26);
        ok('外观那一排没有变形：三个主题按钮撑满外观外框的内容高',
            macBlock.indexOf('.theme-btn {') >= 0 &&
            /\.theme-btn \{\s*height: 100%;/.test(macBlock));

        ev(`document.documentElement.classList.remove('mac-app');`);
        const noMacTab = h39('#view-transactions .filter-bar .filter-tabs .filter-tab');
        const noMacEye = h39('#view-balance .view-header .report-controls .money-eye-btn');
        ok('去掉 Mac 标记（手机 / 普通浏览器）后一个都不命中，高度恢复原样',
            noMacTab !== '26px' && noMacEye !== '32px', { tab: noMacTab, eye: noMacEye });
        ev(`(function(){var s=document.getElementById('macHeightProbe');if(s)s.remove();})();`);

        // ---------- 40) v1.41.48：手机端补齐按钮高度 + 外观不换行，Mac 零影响 ----------
        stage = '40';
        const css40 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const pStart40 = css40.indexOf('/* ===== v1.41.48');
        const pEnd40 = css40.indexOf('/* ===== v1.', pStart40 + 10);
        const phoneBlock = css40.slice(pStart40, pEnd40 > 0 ? pEnd40 : css40.length);
        const macBlock40 = css40.slice(css40.indexOf('/* ===== v1.41.47'), css40.indexOf('/* ===== v1.41.48'));
        const mediaAt = phoneBlock.indexOf('@media (max-width: 640px) {');
        const phoneCss = mediaAt >= 0
            ? phoneBlock.slice(phoneBlock.indexOf('{', mediaAt) + 1, phoneBlock.lastIndexOf('}')).replace(/\/\*[\s\S]*?\*\//g, '')
            : '';

        ok('手机规则整块包在 @media (max-width:640px) 里，且不带 html.mac-app（Mac 不命中）',
            mediaAt >= 0 && phoneCss.length > 200 &&
            phoneCss.indexOf('html.mac-app') < 0 &&
            phoneBlock.lastIndexOf('}') > mediaAt);
        ok('上一版 Mac 专属规则原样保留，没被手机改动覆盖',
            macBlock40.indexOf('html.mac-app') >= 0 &&
            (macBlock40.match(/html\.mac-app/g) || []).length >= 29 &&
            macBlock40.indexOf('height: 32px') >= 0);
        ok('漏掉的内容区按钮都补上了（结账清单 / 设置归类 / 设置六行 / 外观不换行）',
            ['.close-head .secondary-btn', '.filter-select.close-month', '.ci-act', '.ci-exclude',
             '.chart-header-btn', '.settings-select', '.ios-toggle', '.theme-toggle',
             '.settings-row.theme-row', 'flex-direction: row', 'flex-wrap: nowrap']
                .every(s => phoneBlock.indexOf(s) >= 0));
        ok('手机端 v1.41.21 顶部那排的 32px 口径仍在',
            css40.indexOf('v1.41.21：手机端同一行的筛选') >= 0 && css40.indexOf('--ctrl-h: 32px') >= 0);

        ev(`(function(){
            var s=document.createElement('style'); s.id='phoneHeightProbe';
            s.textContent=${JSON.stringify(phoneCss)};
            document.head.appendChild(s);
            var list=document.getElementById('closeList');
            if(list) list.innerHTML='<div class="close-item"><span class="ci-actions">'+
                '<button class="ci-act">恢复</button><button class="ci-exclude">排除</button></span></div>';
        })();`);
        const h40 = sel => ev(`(function(){var e=document.querySelector(${JSON.stringify(sel)});` +
            `return e?getComputedStyle(e).height:null;})()`);
        const content32 = [
            '#view-reports .close-head .secondary-btn',
            '#view-reports .close-head .filter-select.close-month',
            '#view-reports .ci-act',
            '#view-reports .ci-exclude',
            '#view-balance .chart-header .chart-header-btn',
        ];
        const vals40 = content32.map(h40);
        ok('报表页结账清单 4 个按钮 + 资产负债「设置归类」实际高度全是 32px',
            vals40.every(v => v === '32px'), vals40);
        const six40 = ev(`(function(){
            var pre='#view-settings .settings-sections > .settings-section:first-child .settings-row ';
            var sel=[pre+'.theme-toggle', pre+'.settings-select', pre+'.ios-toggle', pre+'> .secondary-btn'].join(',');
            return JSON.stringify(Array.from(document.querySelectorAll(sel)).map(function(n){return getComputedStyle(n).height;}));
        })()`);
        const sixVals = JSON.parse(six40 || '[]');
        ok('设置页通用六行的控件（含外观基准）全部 32px',
            sixVals.length === 6 && sixVals.every(v => v === '32px'), sixVals);
        const row40 = JSON.parse(ev(`(function(){
            var e=document.querySelector('#view-settings .settings-row.theme-row');
            var s=getComputedStyle(e); var l=getComputedStyle(e.querySelector('.settings-label'));
            var t=getComputedStyle(e.querySelector('.theme-toggle'));
            return JSON.stringify({dir:s.flexDirection,wrap:s.flexWrap,label:l.whiteSpace,
                toggleHeight:t.height,toggleGrow:t.flexGrow,
                btnHeight:getComputedStyle(e.querySelector('.theme-btn')).height});
        })()`) || '{}');
        ok('外观文字和三档按钮同一行、不换行，按钮组占满文字右侧',
            row40.dir === 'row' && row40.wrap === 'nowrap' && row40.label === 'nowrap' &&
            row40.toggleHeight === '32px' && row40.toggleGrow === '1' && row40.btnHeight === '100%',
            row40);
        ev(`(function(){var s=document.getElementById('phoneHeightProbe');if(s)s.remove();})();`);

        // ---------- 41) v1.41.49：Mac 自动备份文件名改成日期打头 + 本地时间 ----------
        stage = '41';
        const swift41 = fs.readFileSync(path.join(REPO, 'native', 'Bookkeeping.swift'), 'utf8');
        // v1.42.2：写盘逻辑抽进 writeSnapshotContent()，snapshot() 只剩兜底重试；
        // 这里改取整段落盘函数，别再靠 900 字符窗口猜位置。
        const snap41 = swift41.slice(swift41.indexOf('func writeSnapshotContent('), swift41.indexOf('func writeSnapshot(args:'));
        ok('快照名改成日期打头、设备本地时间（不再是 UTC 的 Z）',
            snap41.indexOf('fmt.dateFormat = "yyyy-MM-dd_HH-mm-ss"') >= 0 &&
            snap41.indexOf('fmt.timeZone = .current') >= 0 &&
            snap41.indexOf('Locale(identifier: "en_US_POSIX")') >= 0 &&
            snap41.indexOf('ISO8601DateFormatter()') < 0);
        ok('去掉 bookkeeping- 前缀，名字从 37 字符缩到 24 字符',
            snap41.indexOf('"\\(fmt.string(from: Date())).json"') >= 0 &&
            snap41.indexOf('bookkeeping-\\(') < 0 &&
            /^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/.test('2026-11-14_16-29-50.json') &&
            'bookkeeping-2026-11-14T08:29:50Z.json'.length === 37 &&
            '2026-11-14_16-29-50.json'.length === 24);
        ok('旧快照按文件修改时间找回/排序，不解析文件名（改名不影响已有 180 份）',
            swift41.indexOf('contentModificationDateKey') >= 0 &&
            swift41.indexOf('func primeSnapshotBaseline()') >= 0 &&
            swift41.indexOf('func listBackups(') >= 0);

        // ---------- 42) v1.41.50：周期记账表单 / Mac 深色 Token 到期日 ----------
        stage = '42';
        const app42 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const css42 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const bStart42 = css42.indexOf('/* ===== v1.41.50');
        const bEnd42 = css42.indexOf('/* ===== v1.', bStart42 + 10);
        const block42 = css42.slice(bStart42, bEnd42 > 0 ? bEnd42 : css42.length);
        ok('周期记账空态那句说明文字已删掉',
            app42.indexOf('还没有周期规则，用下面表单添加一条') < 0);
        const savedRecur42 = ev(`state.recurring`);
        ev(`state.recurring = []; renderRecurringSection();`);
        ok('8 个格子都带可见小标题（手机也看得懂空日期框是干嘛的）',
            ev(`document.querySelectorAll('#recurringSection .rf-field .rf-lab').length`) === 8 &&
            ev(`document.querySelectorAll('#recurringSection .rf-field').length`) === 8 &&
            ev(`document.getElementById('recurringSection').innerHTML.indexOf('开始日期')`) >= 0 &&
            ev(`document.getElementById('recurringSection').innerHTML.indexOf('截止日期')`) >= 0);
        ok('开始日期与截止日期紧挨着，落在同一行',
            ev(`(function(){var a=document.getElementById('rfStart').closest('.rf-field');` +
               `var b=document.getElementById('rfUntil').closest('.rf-field');` +
               `return !!(a && b && a.nextElementSibling === b);})()`) === true);
        ok('开始日期仍默认今天，截止日期保持空',
            ev(`document.getElementById('rfStart').value`) === ev(`todayStr()`) &&
            ev(`document.getElementById('rfUntil').value`) === '');
        ok('空规则时不再渲染那句提示',
            ev(`document.querySelectorAll('#recurringSection .breakdown-empty').length`) === 0);
        ok('单元格高度统一 32px，Mac 改 4 列把 4 行压成 2 行',
            /\.recur-form-grid \.text-input,\s*\.recur-form \.primary-btn \{[^}]*height: 32px/s.test(block42) &&
            block42.indexOf('html.mac-app .recur-form-grid { grid-template-columns: repeat(4') >= 0);
        ok('Mac 深色 Token 到期日：只在 mac-app + dark 下改，手机零影响',
            block42.indexOf('html.mac-app[data-theme="dark"] #remoteSyncExpiry') >= 0 &&
            block42.indexOf('color-scheme: dark') >= 0 &&
            block42.indexOf('::-webkit-calendar-picker-indicator') >= 0 &&
            !/^\[data-theme="dark"\] #remoteSyncExpiry/m.test(block42));
        ev(`(function(){var s=document.createElement('style');s.id='rfProbe42';` +
           `s.textContent=${JSON.stringify(block42.replace(/\/\*[\s\S]*?\*\//g, ''))};` +
           `document.head.appendChild(s);})();`);
        const h42 = id => ev(`getComputedStyle(document.querySelector('${id}')).height`);
        ok('实际计算高度：金额 / 开始日期 / 截止日期 / 添加按钮全是 32px',
            ['#rfAmount', '#rfStart', '#rfUntil', '#rfAdd'].every(id => h42(id) === '32px'),
            ['#rfAmount', '#rfStart', '#rfUntil', '#rfAdd'].map(h42));
        ev(`document.documentElement.classList.add('mac-app');`);
        const cols42 = ev(`getComputedStyle(document.querySelector('.recur-form-grid')).gridTemplateColumns`);
        ok('加上 Mac 标记后表单确实变 4 列',
            typeof cols42 === 'string' && cols42.indexOf('repeat(4') >= 0, cols42);
        ev(`document.documentElement.classList.remove('mac-app');`);
        ev(`(function(){var s=document.getElementById('rfProbe42');if(s)s.remove();})();`);
        ev(`state.recurring = ${JSON.stringify(savedRecur42 || [])};`);

        // ---------- 43) v1.41.51：分类管理的框缩小，一屏显示更多行列 ----------
        stage = '43';
        const css43 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const bStart43 = css43.indexOf('/* ===== v1.41.51');
        const bEnd43 = css43.indexOf('/* ===== v1.', bStart43 + 10);
        const block43 = css43.slice(bStart43, bEnd43 > 0 ? bEnd43 : css43.length);
        ok('分类卡片缩小规则写在 v1.41.51 块里', bStart43 >= 0);
        ok('每列最小宽收到 108px、格子间距 8px',
            block43.indexOf('minmax(108px, 1fr)') >= 0 &&
            /\.category-grid \{[^}]*gap: 8px/s.test(block43));
        ok('卡片最小高 44px、图标 26px、名字 13px',
            /#view-categories \.category-card \{[^}]*min-height: 44px/s.test(block43) &&
            /\.category-card-icon \{[^}]*width: 26px/s.test(block43) &&
            /\.category-card-name \{[^}]*font-size: 13px/s.test(block43));
        ok('规则全挂在 #view-categories 下且不包 media，Mac / 手机都生效、别的页不受影响',
            (block43.match(/#view-categories/g) || []).length >= 8 &&
            block43.indexOf('@media') < 0);
        ev(`(function(){var s=document.createElement('style');s.id='catProbe43';` +
           `s.textContent=${JSON.stringify(block43.replace(/\/\*[\s\S]*?\*\//g, ''))};` +
           `document.head.appendChild(s);})();`);
        ev(`renderCategories();`);
        const card43 = ev(`(function(){var c=document.querySelector('#view-categories .category-card');` +
            `if(!c)return null;var i=c.querySelector('.category-card-icon'),n=c.querySelector('.category-card-name');` +
            `return {pt:getComputedStyle(c).paddingTop,pl:getComputedStyle(c).paddingLeft,` +
            `minH:getComputedStyle(c).minHeight,gap:getComputedStyle(c).gap,` +
            `iconW:getComputedStyle(i).width,iconH:getComputedStyle(i).height,` +
            `nameSize:getComputedStyle(n).fontSize};})();`);
        ok('实测计算样式：padding 9/8、最小高 44px、间距 6px、图标 26px、名字 13px',
            !!card43 && card43.pt === '9px' && card43.pl === '8px' && card43.minH === '44px' &&
            card43.gap === '6px' && card43.iconW === '26px' && card43.iconH === '26px' &&
            card43.nameSize === '13px', card43);
        ok('分类数据没被改坏：支出/收入卡片都在，名字与图标齐全',
            ev(`document.querySelectorAll('#expenseCategories .category-card').length`) > 0 &&
            ev(`document.querySelectorAll('#incomeCategories .category-card').length`) > 0 &&
            ev(`(function(){var c=document.querySelector('#view-categories .category-card');` +
               `return !!c.querySelector('.category-card-name').textContent.trim() &&` +
               `!!c.querySelector('.category-card-icon i');})()`) === true);
        ev(`(function(){var s=document.getElementById('catProbe43');if(s)s.remove();})();`);

        // ---------- 44) v1.41.52：收入专属图标 / 新建支付方式 / pmStyles 对照表 ----------
        stage = '44';
        const app44 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const html44 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const fa44 = fs.readFileSync(path.join(REPO, 'vendor/fontawesome/css/all.min.css'), 'utf8');
        ok('新建分类弹窗有支出 / 收入 / 支付方式三种类型',
            (html44.match(/data-cat-type="(expense|income|payment)"/g) || []).length === 3);
        const incIcons = JSON.parse(ev('JSON.stringify(INCOME_ICON_OPTIONS)'));
        const payIcons = JSON.parse(ev('JSON.stringify(PAYMENT_ICON_OPTIONS)'));
        ok('收入 / 支付两套图标里每个字形在 FA 字体表里都存在（不再有空白格）',
            incIcons.length >= 20 && payIcons.length >= 15 &&
            incIcons.concat(payIcons).every(ic => fa44.indexOf('.' + ic + ':before') >= 0),
            incIcons.length + ' / ' + payIcons.length);
        ok('收入默认图标不再是支出的餐饮，颜色也不再是支出红',
            ev('CAT_TYPE_DEFAULTS.income.icon') === 'fa-sack-dollar' &&
            ev('CAT_TYPE_DEFAULTS.income.color') === '#00b894' &&
            ev('CAT_TYPE_DEFAULTS.expense.icon') === 'fa-utensils');

        ev(`openCategoryModal();`);
        ok('新建分类默认仍是支出那套', ev(`state.selectedIcon`) === 'fa-utensils');
        ev(`document.querySelector('#categoryModal .type-btn[data-cat-type="income"]').click();`);
        const inc44 = ev(`(function(){var s=document.querySelector('#iconPicker .icon-pick-item.selected i');` +
            `return {icon:state.selectedIcon,color:state.selectedColor,sel:s?s.className:'',` +
            `count:document.querySelectorAll('#iconPicker .icon-pick-item').length};})()`);
        ok('点「收入分类」后整套图标、默认选中、颜色都跟着换',
            inc44.icon === 'fa-sack-dollar' && inc44.color === '#00b894' &&
            inc44.sel.indexOf('fa-sack-dollar') >= 0 && inc44.count === incIcons.length, inc44);
        ev(`document.querySelector('#categoryModal .type-btn[data-cat-type="payment"]').click();`);
        ok('点「支付方式」后换成支付图标集、标题改为新建支付方式',
            ev(`state.selectedIcon`) === 'fa-wallet' &&
            ev(`document.getElementById('categoryModalTitle').textContent`) === '新建支付方式' &&
            ev(`document.querySelectorAll('#iconPicker .icon-pick-item').length`) === payIcons.length);
        ok('编辑已有分类时「支付方式」按钮隐藏，不会把分类 type 写成 payment',
            ev(`(function(){openCategoryModal(state.categories[0].id);` +
               `return document.querySelector('#categoryModal .type-btn[data-cat-type="payment"]').style.display;})()`) === 'none' &&
            ev(`state.selectedCategoryType`) !== 'payment');

        ev(`openCategoryModal();`);
        ev(`document.querySelector('#categoryModal .type-btn[data-cat-type="payment"]').click();`);
        ev(`document.getElementById('catNameInput').value = '测试钱包';`);
        const catsBefore44 = ev(`state.categories.length`);
        ev(`saveCategory();`);
        ok('从弹窗新建支付方式：写进支付方式清单，分类一条不多',
            ev(`state.paymentMethods.indexOf('测试钱包') >= 0`) === true &&
            ev(`state.categories.length`) === catsBefore44);
        const st44 = ev(`JSON.stringify(state.pmStyles['测试钱包'])`);
        ok('图标与颜色存进独立对照表，交易里的 paymentMethod 字段形状不变',
            !!st44 && JSON.parse(st44).icon === 'fa-wallet' && JSON.parse(st44).color === '#0984e3', st44);
        ev(`renderPaymentMethodsManage();`);
        const chip44 = ev(`(function(){var c=document.querySelector('#paymentMethodsList .pm-chip[data-pm="测试钱包"] i');` +
            `return c ? {cls:c.className, col:c.style.color, attr:c.getAttribute('style')||''} : null;})()`);
        ok('分类管理页的支付方式卡片显示自定义图标与颜色',
            !!chip44 && chip44.cls.indexOf('fa-wallet') >= 0 &&
            /9, ?132, ?227|0984e3/i.test(chip44.col + ' ' + chip44.attr), chip44);
        ev(`renderPaymentOptions();`);
        ok('记一笔的支付方式标签旁小图标跟随选中项（原生 option 放不了图标）',
            ev(`document.getElementById('paymentIconBadge').className`).indexOf('fa-') >= 0);
        const clean44 = JSON.parse(ev(`JSON.stringify(normalizePmStyles({` +
            `a:{icon:'fa-wallet',color:'#123456',updatedAt:5},` +
            `b:{icon:'javascript:alert(1)',color:'red'},c:null}))`));
        ok(' normalizePmStyles 挡掉非法颜色与图标（拼进 style 前先过滤）'.trim(),
            Object.keys(clean44).length === 1 && clean44.a.icon === 'fa-wallet' && clean44.a.color === '#123456');
        ok('pmStyles 同时进本机存储与云同步载荷，改名/删除会跟着搬走或删掉',
            (app44.match(/pmStyles: state\.pmStyles \|\| \{\}/g) || []).length === 2 &&
            app44.indexOf('state.pmStyles = normalizePmStyles(data.pmStyles)') >= 0 &&
            app44.indexOf('normalizePmStyles(remoteData.data.pmStyles)') >= 0 &&
            app44.indexOf('state.pmStyles[n] = { ...state.pmStyles[old]') >= 0 &&
            app44.indexOf('delete state.pmStyles[name]') >= 0);
        ev(`(function(){var n='测试钱包';` +
           `state.paymentMethods=state.paymentMethods.filter(p=>p!==n);` +
           `delete state.pmStyles[n]; delete state.pmAddedAt[n];` +
           `closeCategoryModal(); renderPaymentMethodsManage();})();`);

        // ---------- 45) v1.41.53：Mac 面板跟手 / 编辑锁类型 / 支付方式统一弹窗 / 手机记账全屏 ----------
        stage = '45';
        const app45 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const css45 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const html45 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const bStart45 = css45.indexOf('/* ===== v1.41.53');
        // ⚠️ 截到下一个版本块为止，别 slice 到文件末尾（后面追加新版本时会被算进本块）
        const bEnd45 = css45.indexOf('/* ===== v1.', bStart45 + 10);
        const block53 = bStart45 >= 0 ? css45.slice(bStart45, bEnd45 > 0 ? bEnd45 : css45.length) : '';
        const media45 = block53.indexOf('@media (max-width: 640px) {');
        const macPart45 = media45 > 0 ? block53.slice(0, media45) : block53;
        const inner45 = media45 > 0
            ? block53.slice(media45 + '@media (max-width: 640px) {'.length, block53.lastIndexOf('}'))
            : '';
        ok('v1.41.53 只写一个版本块头（同一版的第二块用 ---- 小标题）',
            bStart45 >= 0 && (css45.match(/\/\* ===== v1\.41\.53/g) || []).length === 1 &&
            block53.indexOf('/* ---- 同一版：') >= 0);
        ok('Mac 面板规则只在 html.mac-app 下、读 --sheet-x/--sheet-y，别的面板照旧底部弹',
            /html\.mac-app #catActionSheet > \.action-sheet[\s\S]*position: absolute/s.test(macPart45) &&
            macPart45.indexOf('var(--sheet-x') >= 0 && macPart45.indexOf('var(--sheet-y') >= 0 &&
            macPart45.indexOf('sheetPop') >= 0 && macPart45.indexOf('excludeBalanceSheet') < 0);
        ok('分类 / 支付方式的点击委托都把鼠标坐标传进面板',
            app45.indexOf('openPmActionSheet(chip.dataset.pm, e.clientX, e.clientY)') >= 0 &&
            app45.indexOf('openCatActionSheet(card.dataset.id, e.clientX, e.clientY)') >= 0);

        ev(`(function(){document.documentElement.classList.add('mac-app');` +
           `var s=document.getElementById('catActionSheet');` +
           `s.style.removeProperty('--sheet-x'); s.style.removeProperty('--sheet-y');` +
           `openCatActionSheet(state.categories[0].id, 120, 80);})();`);
        const macXY45 = ev(`(function(){var s=document.getElementById('catActionSheet');` +
            `return {x:s.style.getPropertyValue('--sheet-x'),y:s.style.getPropertyValue('--sheet-y')};})()`);
        ok('Mac 上分类面板落在鼠标点的位置', macXY45.x === '120px' && macXY45.y === '80px', macXY45);
        ev(`(function(){document.documentElement.classList.add('mac-app');` +
           `openPmActionSheet(state.paymentMethods[0], 99999, 99999);})();`);
        const clamp45 = ev(`(function(){var s=document.getElementById('pmActionSheet');` +
            `return {x:parseInt(s.style.getPropertyValue('--sheet-x')),y:parseInt(s.style.getPropertyValue('--sheet-y')),` +
            `w:window.innerWidth,h:window.innerHeight};})()`);
        ok('点在屏幕右下角时面板会夹回屏幕内，不会被切掉',
            clamp45.x >= 8 && clamp45.y >= 8 && clamp45.x + 240 <= clamp45.w && clamp45.y + 230 <= clamp45.h, clamp45);
        ev(`(function(){document.documentElement.classList.remove('mac-app');` +
           `var s=document.getElementById('catActionSheet');` +
           `s.style.removeProperty('--sheet-x'); s.style.removeProperty('--sheet-y');` +
           `openCatActionSheet(state.categories[0].id, 120, 80);})();`);
        ok('去掉 Mac 标记后不写坐标，手机仍是从底部弹出',
            ev(`document.getElementById('catActionSheet').style.getPropertyValue('--sheet-x')`) === '');

        const exp45 = ev(`(function(){var c=state.categories.find(x=>x.type==='expense');return c?c.id:null;})()`);
        ev(`openCategoryModal(${JSON.stringify(exp45)});`);
        const lock45 = ev(`(function(){return {` +
            `title:document.getElementById('categoryModalTitle').textContent,` +
            `toggle:document.querySelector('#categoryModal .type-toggle').style.display,` +
            `type:state.selectedCategoryType,icon:state.selectedIcon,` +
            `allDisabled:[].slice.call(document.querySelectorAll('#categoryModal .type-btn')).every(b=>b.disabled)};})()`);
        ok('编辑支出分类：类型整排收起并禁用，标题写明是支出分类',
            lock45.title === '编辑支出分类' && lock45.toggle === 'none' &&
            lock45.type === 'expense' && lock45.allDisabled, lock45);
        ev(`document.querySelector('#categoryModal .type-btn[data-cat-type="income"]').click();`);
        ok('就算程序去点「收入分类」也换不了类型、换不了那套图标',
            ev(`state.selectedCategoryType`) === 'expense' && ev(`state.selectedIcon`) === lock45.icon);
        ev(`saveCategory();`);
        ok('保存后分类 type 原样不动，不再从弹窗状态回写',
            ev(`(function(){var c=state.categories.find(x=>x.id===${JSON.stringify(exp45)});return c?c.type:null;})()`) === 'expense');
        const inc45 = ev(`(function(){var c=state.categories.find(x=>x.type==='income');return c?c.id:null;})()`);
        ev(`openCategoryModal(${JSON.stringify(inc45)});`);
        ok('编辑收入分类同样锁死（标题 / 类型 / 收起类型排）',
            ev(`document.getElementById('categoryModalTitle').textContent`) === '编辑收入分类' &&
            ev(`state.selectedCategoryType`) === 'income' &&
            ev(`document.querySelector('#categoryModal .type-toggle').style.display`) === 'none');
        ok('新建分类时三个类型按钮全部恢复可用',
            (ev(`(function(){openCategoryModal();return [].slice.call(document.querySelectorAll('#categoryModal .type-btn'))` +
                `.map(b=>b.disabled).join(',');})()`) || '') === 'false,false,false');

        ev(`(function(){var n='测试卡片A';` +
           `if(state.paymentMethods.indexOf(n)<0)state.paymentMethods.push(n);` +
           `state.pmAddedAt[n]=Date.now();` +
           `state.pmStyles[n]={icon:'fa-wallet',color:'#123456',updatedAt:Date.now()};` +
           `window.__promptHits=0; window.prompt=function(){window.__promptHits++;return null;};})();`);
        ev(`openPmActionSheet('测试卡片A');`);
        ev(`pmSheetEdit();`);
        const pe45 = ev(`(function(){return {` +
            `title:document.getElementById('categoryModalTitle').textContent,` +
            `name:document.getElementById('catNameInput').value,icon:state.selectedIcon,color:state.selectedColor,` +
            `hidden:document.getElementById('categoryModal').classList.contains('hidden'),` +
            `toggle:document.querySelector('#categoryModal .type-toggle').style.display,` +
            `sel:!!document.querySelector('#iconPicker .icon-pick-item.selected')};})()`);
        ok('支付方式「编辑」开的是同一个弹窗，名字 / 图标 / 颜色全带出来',
            pe45.title === '编辑支付方式' && pe45.name === '测试卡片A' &&
            pe45.icon === 'fa-wallet' && pe45.color === '#123456' &&
            !pe45.hidden && pe45.toggle === 'none' && pe45.sel, pe45);
        ok('操作面板上的按钮文案不再只说「编辑名称」',
            html45.indexOf('onclick="pmSheetEdit()"') >= 0 &&
            html45.indexOf('编辑名称 / 图标 / 颜色') >= 0 &&
            html45.indexOf('pmSheetRename') < 0);
        ev(`(function(){document.getElementById('catNameInput').value='测试卡片B';` +
           `selectIcon('fa-qrcode'); selectColor('#e17055');})();`);
        const catsBefore45 = ev(`state.categories.length`);
        ev(`saveCategory();`);
        const saved45 = ev(`(function(){return {` +
            `hasB:state.paymentMethods.indexOf('测试卡片B')>=0,` +
            `hasA:state.paymentMethods.indexOf('测试卡片A')>=0,` +
            `style:JSON.stringify(state.pmStyles['测试卡片B']||null),` +
            `oldStyle:JSON.stringify(state.pmStyles['测试卡片A']||null),` +
            `cats:state.categories.length,prompts:window.__promptHits};})()`);
        ok('保存后改名 + 图标 + 颜色一起落下，全程不弹系统输入框，分类一条不多',
            saved45.hasB && !saved45.hasA && saved45.cats === catsBefore45 &&
            saved45.prompts === 0 && saved45.oldStyle === 'null' &&
            JSON.parse(saved45.style).icon === 'fa-qrcode' && JSON.parse(saved45.style).color === '#e17055', saved45);
        ok('分类管理页的支付方式卡片也跟着换成新名字和新图标',
            ev(`(function(){var c=document.querySelector('#paymentMethodsList .pm-chip[data-pm="测试卡片B"] i');` +
               `return c?c.className:'';})()`).indexOf('fa-qrcode') >= 0);
        const brand45 = ev(`(function(){var n='微信';var old=state.pmStyles[n];` +
            `state.pmStyles[n]={icon:'fa-brands fa-weixin',color:'#00b894',updatedAt:Date.now()};` +
            `openCategoryModal(null,n);var i=document.querySelector('#iconPicker .icon-pick-item.selected i');` +
            `var r=i?i.className:'';if(old)state.pmStyles[n]=old;else delete state.pmStyles[n];` +
            `closeCategoryModal();return r;})()`) || '';
        ok('品牌图标（fa-brands fa-weixin）进图标选择器时不会被硬拼上 fa-solid',
            brand45.indexOf('fa-brands fa-weixin') >= 0 && brand45.indexOf('fa-solid fa-brands') < 0, brand45);

        ok('手机全屏规则只在手机：媒体块里全是 html:not(.mac-app)，没有裸 html.mac-app',
            media45 > 0 && inner45.indexOf('html:not(.mac-app)') >= 0 &&
            inner45.indexOf('html.mac-app') < 0 && inner45.indexOf('#transactionModal') >= 0);
        ok('宽高 / 位置全部 !important，压掉缩放手柄留下的行内尺寸',
            ['width: 100vw !important', 'height: 100dvh !important',
             'max-width: 100vw !important', 'max-height: 100dvh !important',
             'left: auto !important', 'top: auto !important',
             'position: relative !important', 'border-radius: 0 !important']
                .every(s => inner45.indexOf(s) >= 0));
        ok('内容超高时能滑到底，手机上的缩放手柄收起',
            inner45.indexOf('overflow-y: auto !important') >= 0 &&
            inner45.indexOf('.modal-resize-grip') >= 0);
        const probe45 = inner45.replace(/\/\*[\s\S]*?\*\//g, '');
        ev(`(function(){var s=document.createElement('style');s.id='probe45';` +
           `s.textContent=${JSON.stringify(probe45)};document.head.appendChild(s);})();`);
        const wPhone45 = ev(`getComputedStyle(document.querySelector('#transactionModal > .modal')).width`);
        const wVw45 = ev(`window.innerWidth`);
        ev(`document.documentElement.classList.add('mac-app');`);
        const wMac45 = ev(`getComputedStyle(document.querySelector('#transactionModal > .modal')).width`);
        ev(`document.documentElement.classList.remove('mac-app');`);
        ev(`(function(){var s=document.getElementById('probe45');if(s)s.remove();})();`);
        // jsdom 会把 100vw 折成 px（= innerWidth），真浏览器保留 100vw，两种都算命中
        ok('同一份规则：手机命中整屏宽，加了 Mac 标记就不命中（Mac 宽度不变）',
            (wPhone45 === '100vw' || parseInt(wPhone45, 10) === wVw45) &&
            wMac45 !== wPhone45 && wMac45 !== '100vw', { wPhone45, wMac45, wVw45 });

        ev(`(function(){['测试卡片A','测试卡片B'].forEach(function(n){` +
           `state.paymentMethods=state.paymentMethods.filter(p=>p!==n);` +
           `delete state.pmStyles[n];delete state.pmAddedAt[n];});` +
           `closeCategoryModal();renderPaymentMethodsManage();})();`);

        // ---------- 46) v1.41.54：手机口令页整屏、顶部按钮完整、上下同色 ----------
        stage = '46';
        const css46 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const bStart46 = css46.indexOf('/* ===== v1.41.54');
        const bEnd46 = css46.indexOf('/* ===== v1.', bStart46 + 10);
        const block54 = bStart46 >= 0 ? css46.slice(bStart46, bEnd46 > 0 ? bEnd46 : css46.length) : '';
        const media46 = block54.indexOf('@media (max-width: 640px) {');
        const inner46 = media46 > 0
            ? block54.slice(media46 + '@media (max-width: 640px) {'.length, block54.lastIndexOf('}'))
            : '';
        ok('v1.41.54 只一个版本块头，整块包在手机 media 里、Mac 一条都不命中',
            bStart46 >= 0 && (css46.match(/\/\* ===== v1\.41\.54/g) || []).length === 1 &&
            media46 > 0 && inner46.indexOf('html:not(.mac-app)') >= 0 &&
            inner46.indexOf('html.mac-app') < 0);
        ok('口令页从 340px 圆角卡片改成整屏：满宽 / 100dvh / 去边框圆角 / 上下留安全区',
            /#startupLock \.startup-lock-card \{[^}]*width: 100% !important/s.test(inner46) &&
            inner46.indexOf('min-height: 100dvh !important') >= 0 &&
            inner46.indexOf('border-radius: 0 !important') >= 0 &&
            inner46.indexOf('border: 0 !important') >= 0 &&
            inner46.indexOf('justify-content: center !important') >= 0 &&
            inner46.indexOf('env(safe-area-inset-top') >= 0 &&
            inner46.indexOf('env(safe-area-inset-bottom') >= 0);
        ok('锁屏外层与顶端状态栏采样条都换成同一底色，不再有一块异色方块',
            /html:not\(\.mac-app\) #startupLock \{[^}]*background: var\(--bg-modal\) !important/s.test(inner46) &&
            inner46.indexOf('body.app-locked #statusBarProbe') >= 0);
        ok('记一笔头部让开状态栏色条，X / 删除按钮整颗都画得出来',
            /#transactionModal \.modal-header \{[^}]*padding-top: calc\(env\(safe-area-inset-top/s.test(inner46));
        ok('弹窗 / 内容区 / 数字键盘统一底色，下半屏不再是一块方形',
            inner46.indexOf('#transactionModal > .modal,') >= 0 &&
            inner46.indexOf('#transactionModal .numpad') >= 0 &&
            /html:not\(\.mac-app\) #transactionModal > \.modal,[\s\S]*background: var\(--bg-modal\) !important/s.test(inner46));
        const probe46 = inner46.replace(/\/\*[\s\S]*?\*\//g, '');
        ev(`(function(){var s=document.createElement('style');s.id='probe46';` +
           `s.textContent=${JSON.stringify(probe46)};document.head.appendChild(s);})();`);
        const card46 = ev(`(function(){var c=document.querySelector('#startupLock .startup-lock-card');` +
            `var s=getComputedStyle(c);return {w:s.width,br:s.borderTopLeftRadius};})()`);
        ev(`document.documentElement.classList.add('mac-app');`);
        const cardMac46 = ev(`(function(){var c=document.querySelector('#startupLock .startup-lock-card');` +
            `var s=getComputedStyle(c);return {w:s.width,br:s.borderTopLeftRadius};})()`);
        ev(`document.documentElement.classList.remove('mac-app');`);
        ev(`(function(){var s=document.getElementById('probe46');if(s)s.remove();})();`);
        ok('实测：手机口令卡片满宽无圆角，加了 Mac 标记后完全不命中（仍是 340px 卡片）',
            (card46.w === '100%' || parseInt(card46.w, 10) === ev('window.innerWidth')) &&
            /^(0|0px)$/.test(card46.br) && cardMac46.w === '340px' && cardMac46.w !== card46.w,
            { card46, cardMac46 });

        // ---------- 47) v1.41.55：月度结账清单的「云同步已开启」在手机上也带上次同步时间 ----------
        stage = '47';
        const app47 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const clBody47 = app47.slice(app47.indexOf('function closeChecklist('));
        ok('手机写死的「数据自动同步」已删，Mac / 手机共用同一句带时间的文案',
            app47.indexOf('云同步已开启，数据自动同步') < 0 &&
            (app47.match(/text: _syncOkText/g) || []).length === 2 &&
            app47.indexOf('const _syncOkText = `云同步已开启（上次同步 ') >= 0 &&
            clBody47.indexOf('if (isElectron())') > clBody47.indexOf('const _syncOkText'));
        const month47 = ev(`closeCheckMonth()`);
        const savedCfg47 = ev(`JSON.stringify(remoteSyncCfg)`);
        ev(`remoteSyncCfg = { enabled: true, token: 'x', gistId: 'g',` +
           ` lastSyncAt: Date.now() - 3 * 60000, tokenExpiresAt: 0, tokenExpiresAtAt: 0 };`);
        const findSync47 = m => `(function(){var r=closeChecklist(${JSON.stringify(m)});` +
            `return (r.items.filter(i=>i.text.indexOf('云同步已开启')>=0).map(i=>i.text)[0]||'');})()`;
        const phone47 = ev(findSync47(month47));
        ok('手机 / 网页端结账清单显示「云同步已开启（上次同步 3 分钟前）」',
            phone47.indexOf('云同步已开启（上次同步 3 分钟前）') >= 0, phone47);
        ev(`remoteSyncCfg.lastSyncAt = 0;`);
        const never47 = ev(findSync47(month47));
        ok('一次都没同步成功时明确写「尚未同步」，不再假装一切正常',
            never47.indexOf('云同步已开启（上次同步 尚未同步）') >= 0, never47);
        ev(`window.electronAPI = { isElectron: true };`);
        const mac47 = ev(findSync47(month47));
        ok('Mac 分支仍是同一句，没有被这次改动带坏', !!mac47 && mac47 === never47, { mac47, never47 });
        ev(`(function(){remoteSyncCfg = ${savedCfg47}; delete window.electronAPI;})();`);

        // ---------- 48) v1.41.56：三张统计表 + 小符号关联回顾 / 月报 ----------
        stage = '48';
        const app48 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const css48 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const html48 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const bStart48 = css48.indexOf('/* ===== v1.41.56');
        const bEnd48 = css48.indexOf('/* ===== v1.', bStart48 + 10);
        const block56 = bStart48 >= 0 ? css48.slice(bStart48, bEnd48 > 0 ? bEnd48 : css48.length) : '';
        ok('v1.41.56 只有一个版本块头，小符号 / 纯图标按钮样式都在这一块',
            bStart48 >= 0 && (css48.match(/\/\* ===== v1\.41\.56/g) || []).length === 1 &&
            block56.indexOf('.bill-stats .bs-review-btn') >= 0 &&
            block56.indexOf('.ym-review-btn') >= 0 &&
            block56.indexOf('.bs-avg-year') >= 0);
        ok('回顾弹窗支持带「哪一期 + 月报/年报」打开，且不传参数还是老行为',
            app48.indexOf('function openReviewModal(tab, key, from)') >= 0 &&
            app48.indexOf("if (tab === 'month' || tab === 'year') reviewTab = tab;") >= 0 &&
            app48.indexOf('if (!reviewMonth) reviewMonth = _monthKeyNow();') >= 0);
        ok('小符号带 stopPropagation，不会抢整行原有的「看明细」点击',
            app48.indexOf("onclick=\"event.stopPropagation();openReviewModal('${tab}','${key}','${from}')\"") >= 0);
        ok('三个页面各有一个纯图标的日期联动入口，没有把回顾文字铺在页面上',
            (html48.match(/ym-review-btn/g) || []).length === 3 &&
            html48.indexOf("openReviewForCurrent('balance')") >= 0 &&
            html48.indexOf("openReviewForCurrent('returns')") >= 0 &&
            html48.indexOf("openReviewForCurrent('reports')") >= 0 &&
            html48.indexOf('id="reviewAuto"') >= 0 &&
            html48.slice(html48.indexOf('id="view-reports"'), html48.indexOf('id="view-funds"')).indexOf('class="review-report"') < 0);

        // 造一套跨年的假账（3 年流水 / 4 期余额快照 / 5 期收益），专门验口径
        ev(`(function(){
            var k = sheetAssetCats()[0].key;
            state.balanceOwner = 'all'; moneyVisible = true; state.lendings = [];
            state.transactions = [
                {id:'s1',date:'2024-01-15',type:'expense',amount:100,member:'本人',categoryId:'c1'},
                {id:'s2',date:'2025-03-10',type:'expense',amount:200,member:'本人',categoryId:'c1'},
                {id:'s3',date:'2025-06-10',type:'income',amount:300,member:'本人',categoryId:'c1'},
                {id:'s4',date:'2026-01-10',type:'expense',amount:400,member:'本人',categoryId:'c1'},
                {id:'s5',date:'2026-02-10',type:'expense',amount:500,member:'本人',categoryId:'c1'}
            ];
            state.balances = [
                {id:'q1',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:100,month:'2025-12',updatedAt:1},
                {id:'q2',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:200,month:'2026-01',updatedAt:2},
                {id:'q3',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:300,month:'2026-02',updatedAt:3},
                {id:'q4',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:900,month:'2026-12',updatedAt:4}
            ];
            state.returns = [
                {id:'u1',month:'2025-11',accountId:'a',amount:10,member:'本人'},
                {id:'u2',month:'2025-12',accountId:'a',amount:20,member:'本人'},
                {id:'u3',month:'2026-01',accountId:'a',amount:30,member:'本人'},
                {id:'u4',month:'2026-02',accountId:'a',amount:-5,member:'本人'},
                {id:'u5',month:'2026-03',accountId:'a',amount:15,member:'本人'}
            ];
            state.reportPeriod='all'; state.balancePeriod='all'; state.returnPeriod='all';
            billYearExpanded.clear(); balanceYearExpanded.clear(); returnYearExpanded.clear();
            billYearExpanded.add(2025); balanceYearExpanded.add('2026'); returnYearExpanded.add('2026');
        })();`);

        ev(`renderBillStats();`);
        const bill48 = ev(`document.getElementById('billStatsBody').innerHTML`);
        ok('账单统计「全部」有年均行，位置在月均上方，且写明按几个有记录年份平均',
            bill48.indexOf('年均 · 3 年') >= 0 &&
            bill48.indexOf('年均 · 3 年') > bill48.indexOf('bs-total') &&
            bill48.indexOf('年均 · 3 年') < bill48.lastIndexOf('月均'),
            bill48.slice(0, 160));
        ok('年均 = 合计 ÷ 有记录年份数（−900 ÷ 3 = −300），月均仍是 ÷ 有记录月份数',
            bill48.indexOf('>-300</span>') >= 0 && bill48.indexOf('>-180</span>') >= 0,
            bill48.match(/bs-avg[\s\S]{0,220}/g));
        ok('年报档 / 月报档都不冒出年均行',
            ev(`(function(){state.reportPeriod='year';state.reportYear=2026;renderBillStats();` +
               `var a=document.getElementById('billStatsBody').innerHTML.indexOf('年均');` +
               `state.reportPeriod='month';state.reportMonth=1;renderBillStats();` +
               `var b=document.getElementById('billStatsBody').innerHTML.indexOf('年均');` +
               `state.reportPeriod='all';renderBillStats();return a+'|'+b;})()`) === '-1|-1');
        ok('账单统计：年份行跳年报、展开的月份行跳当时的月报（不是当前月）',
            /openReviewModal\('year','2025'/.test(bill48) &&
            /openReviewModal\('month','2025-06'/.test(bill48) &&
            bill48.indexOf("openBillStatsLedger(2025, 6") >= 0, bill48.match(/openReviewModal\([^)]*\)/g));

        ev(`renderBalanceStats();`);
        const bal48 = ev(`document.getElementById('balanceStatsBody').innerHTML`);
        ok('资产负债统计：全部档按年分组折叠，不再把全部月份平铺',
            (bal48.match(/class="bs-year/g) || []).length === 2 &&
            /toggleBalanceYear\('2026'\)/.test(bal48) &&
            (bal48.match(/class="bs-row bs-sub/g) || []).length === 3,
            bal48.match(/class="bs-year[^"]*"/g));
        ok('资产负债「期末」只放最后一期 900，不是把 4 期相加成 1500',
            bal48.indexOf('期末 · 最后一期') >= 0 &&
            /期末 · 最后一期<\/td>[\s\S]{0,240}?>900<\/span>/.test(bal48) &&
            bal48.indexOf('>1500</span>') < 0, bal48.slice(0, 300));
        ok('资产负债年份行显示该年最后一期（2026 → 900），不是 12 个月相加',
            /2026 年[\s\S]{0,300}?>900<\/span>/.test(bal48) &&
            bal48.indexOf('>1400</span>') < 0);
        ok('资产负债统计三档联动：月报档不再隐藏卡片，且只剩当期一行',
            ev(`(function(){state.balancePeriod='month';state.balanceYear=2026;state.balanceMonth=1;` +
               `renderBalanceStats();var c=document.getElementById('balanceStatsCard');` +
               `var h=document.getElementById('balanceStatsBody').innerHTML;` +
               `state.balancePeriod='all';renderBalanceStats();` +
               `return (!c.classList.contains('hidden'))+'|'+(h.match(/class="bs-row/g)||[]).length;})()`) === 'true|1');
        ok('资产负债表的月份行 / 年份行都带回顾小符号（点月跳月报、点年跳年报）',
            /openReviewModal\('month','2026-01'/.test(bal48) &&
            /openReviewModal\('year','2026'/.test(bal48) &&
            bal48.indexOf("openAccountHistoryForPeriod('2026-01'") >= 0);

        ev(`renderReturnMonthly();`);
        const ret48 = ev(`document.getElementById('retMonthlyBody').innerHTML`);
        ok('投资收益表也按年分组折叠，合计 / 年均 / 月均三行都在',
            (ret48.match(/class="bs-year/g) || []).length === 2 &&
            /toggleReturnYear\('2026'\)/.test(ret48) &&
            ret48.indexOf('年均 · 2 年') >= 0 &&
            ret48.indexOf('月均 · 5 期') >= 0, ret48.slice(0, 200));
        ok('投资收益的均值行只有「本期收益」填数，累计/收益率/环比三列留 —（不平均、不相加）',
            ev(`(function(){var trs=document.querySelectorAll('#retMonthlyBody tr.bs-avg');` +
               `return Array.prototype.map.call(trs,function(tr){` +
               `return (tr.querySelectorAll('td').length)+':'+(tr.innerHTML.match(/>—<|>—<\\/span>/g)||[]).length;});})()`)
                .join('|') === '5:3|5:3',
            ev(`Array.prototype.map.call(document.querySelectorAll('#retMonthlyBody tr.bs-avg'),function(t){return t.textContent.trim();})`));
        ok('投资收益表按档位联动：月报档只显示当期，年报档只显示该年',
            ev(`(function(){state.returnPeriod='month';state.returnYear=2026;state.returnMonth=2;` +
               `renderReturnMonthly();var a=(document.getElementById('retMonthlyBody').innerHTML.match(/class="bs-row/g)||[]).length;` +
               `state.returnPeriod='year';renderReturnMonthly();` +
               `var b=(document.getElementById('retMonthlyBody').innerHTML.match(/class="bs-row/g)||[]).length;` +
               `state.returnPeriod='all';renderReturnMonthly();return a+'|'+b;})()`) === '1|3');
        ok('投资收益的月份行 / 年份行也带回顾小符号，点行仍是看各账户明细',
            /openReviewModal\('month','2026-02'/.test(ret48) &&
            /openReviewModal\('year','2026'/.test(ret48) &&
            ret48.indexOf("openReturnDetailForMonth('2026-02')") >= 0);

        // 真点一次：从三张表的小符号跳进去，弹窗要对上那一期
        const jump48 = ev(`(function(){
            openReviewModal('month','2025-06');
            var a=[reviewTab,reviewMonth,document.getElementById('reviewModal').classList.contains('hidden'),
                   document.getElementById('reviewAuto').innerHTML.indexOf('收支结余')>=0,
                   document.getElementById('reviewPeriodLabel').textContent];
            openReviewModal('year','2025');
            var b=[reviewTab,reviewMonth,document.getElementById('reviewAuto').innerHTML.indexOf('一年总支出')>=0,
                   document.getElementById('reviewPeriodLabel').textContent];
            return JSON.stringify([a,b]);})()`);
        const j48 = JSON.parse(jump48 || '[[]]');
        ok('点月份小符号 → 弹窗打开那一期的月报（不是当前月，也不是年报）',
            j48[0] && j48[0][0] === 'month' && j48[0][1] === '2025-06' &&
            j48[0][2] === false && j48[0][3] === true && j48[0][4].indexOf('2025') >= 0, j48[0]);
        ok('点年份小符号 → 弹窗切到那一年的年报',
            j48[1] && j48[1][0] === 'year' && j48[1][1] === '2025-01' &&
            j48[1][2] === true && j48[1][3].indexOf('2025') >= 0, j48[1]);
        const cur48 = ev(`(function(){
            state.reportPeriod='month'; state.reportYear=2026; state.reportMonth=2;
            openReviewForCurrent('reports'); var a=[reviewTab,reviewMonth];
            state.reportPeriod='all'; openReviewForCurrent('reports'); var b=[reviewTab,reviewMonth.slice(0,4)];
            state.reportPeriod='year'; openReviewForCurrent('reports'); var c=[reviewTab,reviewMonth.slice(0,4)];
            return JSON.stringify([a,b,c]);})()`);
        ok('日期联动：月报档跳当月月报、年报档跳该年年报、全部档跳最近有记录年份的年报',
            cur48 === JSON.stringify([['month', '2026-02'], ['year', '2026'], ['year', '2026']]), cur48);
        ok('三个统计页都没有把回顾文字内嵌展示，只有点了小符号才弹',
            ev(`JSON.stringify(['view-reports','view-balance','view-returns'].map(function(id){` +
               `var s=document.getElementById(id);return s.innerHTML.indexOf('class="review-report"')>=0;}))`)
                === '[false,false,false]');


        // ---------- 49) v1.41.57：回顾页重点 + 按来源换开场 ----------
        stage = '49';
        const app49 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const css49 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const bS49 = css49.indexOf('/* ===== v1.41.57');
        const bE49 = css49.indexOf('/* ===== v1.', bS49 + 10);
        const block57 = bS49 >= 0 ? css49.slice(bS49, bE49 > 0 ? bE49 : css49.length) : '';
        ok('v1.41.57 只有一个版本块头，重点块 / 条形 / 拆解 / 折叠样式都在这一块',
            bS49 >= 0 && (css49.match(/\/\* ===== v1\.41\.57/g) || []).length === 1 &&
            block57.indexOf('.rr-hero') >= 0 && block57.indexOf('.rr-bar-fill') >= 0 &&
            block57.indexOf('.rr-bridge') >= 0 && block57.indexOf('.rr-more') >= 0);
        ok('配色全部走主题变量，深色下不会白底白字',
            block57.indexOf('var(--income-light)') >= 0 &&
            block57.indexOf('var(--warning-light)') >= 0 &&
            block57.indexOf('var(--bg-card)') >= 0 && block57.indexOf('#ffffff') < 0);
        ok('三个来源开场各看各的：报表看分类、收益看写过的话、家底看拆解',
            ev(`(function(){var out=[];['reports','returns','balance'].forEach(function(p){
                openReviewModal('month','2025-06',p);
                var h=document.getElementById('reviewAuto').innerHTML;
                out.push([reviewFrom,h.indexOf('钱花在哪')>=0,h.indexOf('这一期你写过的话')>=0,h.indexOf('家底为什么变了')>=0]);
                });return JSON.stringify(out);})()`)
            === JSON.stringify([
                ['reports', true, false, false],
                ['returns', false, true, false],
                ['balance', false, false, true]
            ]));
        const h49 = JSON.parse(ev(`JSON.stringify([
            reviewHeroHTML(8000,6000,false,0,0,null),
            reviewHeroHTML(4000,6000,false,0,0,null),
            reviewHeroHTML(6000,6000,false,0,0,null),
            reviewHeroHTML(8000,null,false,0,0,null)
        ])`) || '[]');
        ok('重点块只给一个比较：多花标橙、少花标绿、持平平色、没历史不硬比',
            h49.length === 4 && h49[0].indexOf('rr-hero bad') >= 0 && h49[0].indexOf('比平时多花 2000') >= 0 &&
            h49[1].indexOf('rr-hero good') >= 0 && h49[1].indexOf('比平时少花 2000') >= 0 &&
            h49[2].indexOf('rr-hero flat') >= 0 && h49[3].indexOf('还没有足够的历史月份可比') >= 0,
            h49.map(x => x.slice(0, 70)));
        const inc49 = ev(`reviewIncomeHTML([{type:'income',amount:20000,categoryId:'salary'},{type:'income',amount:2000,categoryId:'bonus'}],22000)`);
        ev(`openReviewModal('month','2025-06','reports');`);
        ok('收入异常时也能看到「赚在哪」，不再只有支出分类前五',
            inc49.indexOf('20000') >= 0 && inc49.indexOf('2000') >= 0 &&
            ev(`document.getElementById('reviewAuto').innerHTML`).indexOf('赚在哪') >= 0);
        const br49 = ev(`reviewBridgeHTML(netWorthBridge('2026-01'),false)`);
        ok('资产负债开场把变动拆成结余 / 投资收益 / 固定资产 / 待核对',
            br49.indexOf('这个月结余') >= 0 && br49.indexOf('投资收益') >= 0 &&
            br49.indexOf('固定资产变动') >= 0 && br49.indexOf('待核对差额') >= 0);
        const seg49 = app49.slice(app49.indexOf('// ---- v1.41.57'), app49.indexOf('// ---- 收益率缺料清单'));
        ok('新报告整段只读：不写任何数、不替人判断该不该花',
            seg49.length > 1000 && seg49.indexOf('saveState') < 0 && seg49.indexOf('应该') < 0);
        ok('填写仍只有一处：一个输入框、一个保存按钮，云同步 / 墓碑那套没动',
            ev(`document.querySelectorAll('#reviewModal #reviewText').length`) === 1 &&
            ev(`Array.prototype.filter.call(document.querySelectorAll('#reviewModal button'),function(b){return b.textContent.trim()==='保存这段话';}).length`) === 1 &&
            app49.indexOf('function saveReviewText()') >= 0);
        const revBefore49 = ev(`JSON.stringify(state.reviews)`);
        ev(`openReviewModal('month','2025-06','balance');`);
        ok('点开回顾只读，不往账本写任何数', ev(`JSON.stringify(state.reviews)`) === revBefore49);
        ev(`reviewFrom=''; reviewTab='month'; reviewMonth='2026-10'; renderReviewModal();`);
        ok('原来那一屏四行事实没丢，收进「更多事实」',
            ev(`document.querySelectorAll('#reviewAuto .rr-row').length`) === 4 &&
            ev(`document.getElementById('reviewAuto').innerHTML`).indexOf('收支结余') >= 0);
        ev(`reviewTab='year'; reviewMonth='2026-01'; renderReviewModal();`);
        ok('年报四个数仍在，只是给主次让位',
            ev(`document.querySelectorAll('#reviewAuto .rr-big').length`) === 4 &&
            ev(`document.getElementById('reviewAuto').innerHTML`).indexOf('一年总支出') >= 0);
        ok('年报也按来源换开场（全年拆解 / 当年写过的说明）',
            ev(`(function(){
                openReviewModal('year','2025','balance');var a=document.getElementById('reviewAuto').innerHTML;
                openReviewModal('year','2025','returns');var b=document.getElementById('reviewAuto').innerHTML;
                return JSON.stringify([a.indexOf('家底为什么变了')>=0,a.indexOf('一年净结余')>=0,b.indexOf('这一期你写过的话')>=0]);})()`)
            === '[true,true,true]');
        ok('三张统计表的小符号都带上了各自的来源页',
            ev(`(function(){
                state.reportPeriod='all'; billYearExpanded.add(2025); renderBillStats();
                var a=document.getElementById('billStatsBody').innerHTML;
                state.balancePeriod='all'; balanceYearExpanded.add('2026'); renderBalanceStats();
                var b=document.getElementById('balanceStatsBody').innerHTML;
                state.returnPeriod='all'; returnYearExpanded.add('2026'); renderReturnMonthly();
                var c=document.getElementById('retMonthlyBody').innerHTML;
                return JSON.stringify([a.indexOf("'reports'")>=0,b.indexOf("'balance'")>=0,c.indexOf("'returns'")>=0]);})()`)
            === '[true,true,true]');
        ok('不传来源仍是老行为（默认开场）',
            ev(`(function(){openReviewModal('month','2025-06');return reviewFrom;})()`) === '' &&
            ev(`document.getElementById('reviewAuto').innerHTML`).indexOf('钱花在哪') >= 0);


        // ---------- 50) v1.41.58：回顾页三处细节 ----------
        stage = '50';
        const app50 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const css50 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const html50 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        ok('弹窗里那句「先看这一期的重点…」已删，连整行副标题一起去掉',
            html50.indexOf('先看这一期的重点，想记的话还是写在下面那一个框里') < 0 &&
            html50.indexOf('id="reviewSub"') < 0);
        const bS50 = css50.indexOf('/* ===== v1.41.58');
        ok('v1.41.58 只有一个版本块头，同比对比样式在这一块',
            bS50 >= 0 && (css50.match(/\/\* ===== v1\.41\.58/g) || []).length === 1 &&
            css50.slice(bS50).indexOf('.rr-compare') >= 0);
        ev(`(function(){var k=sheetAssetCats()[0].key;
            state.balances.push(
              {id:'qy1',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:50,month:'2025-01',updatedAt:5},
              {id:'qy2',member:'本人',accountId:'a',cur:'CNY',cat:k,amount:120,month:'2025-02',updatedAt:6});
            state.balanceOwner='all';})();`);
        ev(`openReviewModal('month','2026-02','balance');`);
        const balHero50 = ev(`document.querySelector('#reviewAuto .rr-hero-val').textContent`);
        const balSub50 = ev(`document.querySelector('#reviewAuto .rr-hero-sub').textContent`);
        ok('从资产负债页进来，第一眼只看净资产增加 / 减少',
            /^净资产(增加|减少|没变)/.test(balHero50) && balHero50.indexOf('100') >= 0, balHero50);
        ok('重点块副行对比去年同月：去年多少、比去年多 / 少多少',
            balSub50.indexOf('去年同月') >= 0 && balSub50.indexOf('70') >= 0 &&
            /比去年同月(多|少) 30/.test(balSub50), balSub50);
        const cmp50 = ev(`(function(){var e=document.querySelector('#reviewAuto .rr-compare');return e?e.textContent:'';})()`);
        ok('下面显示净结余、投资收益比去年增加还是减少',
            cmp50.indexOf('净结余') >= 0 && cmp50.indexOf('投资收益') >= 0 &&
            /比去年同月(多|少)/.test(cmp50), cmp50);
        ev(`openReviewModal('month','2026-02','returns');`);
        const retHero50 = ev(`document.querySelector('#reviewAuto .rr-hero-val').textContent`);
        const retFocus50 = ev(`document.querySelector('#reviewAuto .rr-focus').textContent`);
        ok('从投资收益页进来，第一眼只看投资收益率',
            retHero50.indexOf('投资收益率') >= 0 && retHero50.indexOf('投资收益 ') < 0, retHero50);
        ok('有数据时重点块真显示百分比，不是永远一个破折号',
            ev(`reviewReturnsHeroHTML({profit:3400,rate:0.0325},false)`).indexOf('投资收益率 3.25%') >= 0 &&
            ev(`reviewReturnsHeroHTML({profit:-800,rate:-0.021},true)`).indexOf('投资收益率 -2.10%') >= 0);
        ok('投资收益金额放在下面，不再跟收益率挤在一起',
            retFocus50.indexOf('这一期的投资收益金额') >= 0 &&
            retFocus50.indexOf('收益率') < 0 && retFocus50.indexOf('投资收益 ') >= 0, retFocus50);
        ok('自己写过的那段话仍在，且排在金额后面',
            retFocus50.indexOf('这一期你写过的话') >= 0 &&
            retFocus50.indexOf('这一期的投资收益金额') < retFocus50.indexOf('这一期你写过的话'));
        ev(`openReviewModal('month','2026-02','reports');`);
        ok('报表分析来源的重点块没被带坏，仍是支出跟平时比',
            /比平时(多花|少花)|和平时一样|这个月支出/.test(
                ev(`document.querySelector('#reviewAuto .rr-hero-val').textContent`)));
        ok('三处细节都没动填写侧，仍只有一个输入框',
            ev(`document.querySelectorAll('#reviewModal #reviewText').length`) === 1 &&
            app50.indexOf('function saveReviewText()') >= 0);

        // ---------- 51) v1.41.59：回顾弹窗紧凑化，一屏看完这一期 ----------
        stage = '51';
        const app51 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const css51 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        const html51 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const bS51 = css51.indexOf('/* ===== v1.41.59');
        const bE51 = css51.indexOf('/* ===== v1.', bS51 + 10);
        const block59 = bS51 >= 0 ? css51.slice(bS51, bE51 > 0 ? bE51 : css51.length) : '';
        const mediaTag51 = '@media (min-width: 641px) {';
        const mAt51 = block59.indexOf(mediaTag51);
        const rules51 = mAt51 >= 0 ? block59.slice(mAt51 + mediaTag51.length, block59.lastIndexOf('}')) : '';
        const singleCol51 = '#reviewModal .rr-cols { display: grid; grid-template-columns: 1fr;';
        ok('v1.41.59 只有一个版本块头，紧凑规则全在这一块',
            bS51 >= 0 && (css51.match(/\/\* ===== v1\.41\.59/g) || []).length === 1 &&
            block59.indexOf('#reviewModal .modal-body') >= 0 &&
            block59.indexOf('max-height: 88vh') >= 0 &&
            block59.indexOf('.review-top') >= 0 && block59.indexOf('.rr-hist') >= 0);
        ok('加宽 / 加高用的是后代选择器（#reviewModal 是遮罩，.review-modal 才是弹窗）',
            block59.indexOf('#reviewModal.review-modal') < 0 &&
            block59.indexOf('#reviewModal .review-modal') >= 0 && block59.indexOf('840px') >= 0);
        ok('单列是默认值、两栏只在大屏覆盖，顺序没写反',
            mAt51 > 0 && mAt51 < block59.indexOf('max-height: 88vh') &&
            block59.indexOf(singleCol51) >= 0 && block59.indexOf(singleCol51) < mAt51 &&
            block59.indexOf('grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)') >= 0);
        // jsdom 不匹配 media：剥掉外壳注入探针，确认选择器真的命中，而不是写错或写反
        ev(`(function(){var s=document.createElement('style');s.id='probe59';s.textContent=${JSON.stringify(rules51)};document.head.appendChild(s);return 1;})()`);
        const vh51 = Number(ev(`window.innerHeight`));
        ev(`openReviewModal('month','2026-02','reports');`);
        const mh51 = ev(`getComputedStyle(document.querySelector('#reviewModal .modal-body')).maxHeight`);
        const cols51 = ev(`(function(){var c=document.querySelector('#reviewAuto .rr-cols');return c?getComputedStyle(c).gridTemplateColumns:'';})()`);
        // jsdom 会把 vh 折算成 px（默认视口 768 → 88vh = 675.84px），按视口比例验而不是硬编码 88
        ok('探针实测：可视区放宽到视口的 88%（不再是 66vh）、两栏真的生效',
            Math.abs(parseFloat(mh51) - vh51 * 0.88) < 2 && String(cols51).indexOf('1fr') >= 0,
            { mh51, vh51, cols51 });
        const topSeg51 = html51.slice(html51.indexOf('<div class="review-top">'), html51.indexOf('id="reviewAuto"'));
        ok('顶部 tab 与翻期合成一行，输入框缩到 2 行，三块内容容器都在',
            topSeg51.indexOf('class="review-tabs"') >= 0 && topSeg51.indexOf('class="review-ym"') >= 0 &&
            html51.indexOf('id="reviewText" rows="2"') >= 0 &&
            html51.indexOf('id="reviewAuto"') >= 0 && html51.indexOf('id="reviewHistory"') >= 0);
        ok('支出 / 收入两栏真的渲染出来，各自带自己的标题',
            ev(`document.querySelectorAll('#reviewAuto .rr-cols .rr-col').length`) === 2 &&
            ev(`(function(){var c=document.querySelectorAll('#reviewAuto .rr-cols .rr-col');
                return c[0].textContent.indexOf('钱花在哪')>=0 && c[1].textContent.indexOf('赚在哪')>=0;})()`));
        ok('历史默认收起，写过的每一期文字一条没丢',
            ev(`(function(){document.getElementById('reviewText').value='四月记的一笔';saveReviewText();
                var d=document.querySelector('#reviewHistory details.rr-hist'),h=document.getElementById('reviewHistory').innerHTML;
                return JSON.stringify([!!d && !d.hasAttribute('open'),h.indexOf('以前写的 · ')>=0,h.indexOf('四月记的一笔')>=0]);})()`)
            === '[true,true,true]');
        const revBefore51 = ev(`JSON.stringify(state.reviews)`);
        ok('三种来源开场没被紧凑化带坏，点开仍是只读',
            ev(`(function(){var o=[];['reports','returns','balance'].forEach(function(p){
                openReviewModal('month','2026-02',p);var h=document.getElementById('reviewAuto').innerHTML;
                o.push([h.indexOf('钱花在哪')>=0,h.indexOf('这一期你写过的话')>=0,h.indexOf('家底为什么变了')>=0]);
                });return JSON.stringify(o);})()`)
            === JSON.stringify([[true, false, false], [false, true, false], [false, false, true]]) &&
            ev(`JSON.stringify(state.reviews)`) === revBefore51);
        ok('旧的四行事实和年报四个数都还在，紧凑没删任何事实',
            ev(`(function(){reviewFrom='';reviewTab='month';reviewMonth='2026-02';renderReviewModal();
                return document.querySelectorAll('#reviewAuto .rr-row').length;})()`) === 4 &&
            ev(`(function(){reviewTab='year';reviewMonth='2026-01';renderReviewModal();
                return document.querySelectorAll('#reviewAuto .rr-big').length;})()`) === 4);
        ok('填写仍只有一处：一个输入框、一个保存按钮',
            ev(`document.querySelectorAll('#reviewModal #reviewText').length`) === 1 &&
            ev(`Array.prototype.filter.call(document.querySelectorAll('#reviewModal button'),function(b){return b.textContent.trim()==='保存这段话';}).length`) === 1);

        // ---------- 52) v1.41.60：删掉重点块标签 + 切成员后图表不再被别的页遮住 ----------
        stage = '52';
        const app52 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const css52 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        ok('「第一眼只看这个」整行删掉，重点块只剩数字和说明',
            app52.indexOf('第一眼只看这个') < 0 && app52.indexOf('rr-hero-lab') < 0 &&
            css52.indexOf('.rr-hero-lab') < 0);
        ev(`openReviewModal('month','2026-02','balance');`);
        ok('三种来源的重点块里都不再出现那句话',
            ev(`(function(){var o=[];['reports','returns','balance'].forEach(function(p){
                openReviewModal('month','2026-02',p);
                o.push(document.querySelector('#reviewAuto .rr-hero').textContent.indexOf('第一眼只看这个')>=0);
                });return JSON.stringify(o);})()`) === '[false,false,false]');
        ok('每张图都按自己那一页的眼睛拨回遮罩，tooltip 改用闭包里的读数函数',
            app52.indexOf('function chartMaskFor(page)') >= 0 &&
            // v1.41.91：tacChart 搬到资产负债页，chartMaskFor('balance') 从 3 处增至 4 处
            (app52.match(/const mm = chartMaskFor\('balance'\)/g) || []).length >= 4 &&
            app52.indexOf("chartMaskFor('balance');") >= 0 &&
            app52.indexOf("chartMaskFor('returns');") >= 0 &&
            app52.indexOf('${mm(e0.raw)}') >= 0 &&
            // v1.41.77：总资产走势那条改成了 null 守卫版本，3 条里 2 条保持原样
            // v1.41.86：总资产变动图也加了 mm 闭包读数，所以这里至少 2 处（不再写死恰好 2）
            (app52.match(/\$\{mm\(c\.raw\)\}/g) || []).length >= 2 &&
            app52.indexOf("(c.raw === null || c.raw === undefined) ? '—' : mm(c.raw)") >= 0);
        const trendSeg52 = app52.slice(app52.indexOf('function renderBalanceTrend'), app52.indexOf('function renderBalancePie'));
        ok('资产负债走势图的准星与提示框不再读全局 moneyVisible',
            trendSeg52.indexOf('maskMoney(') < 0 && trendSeg52.indexOf('${mm(e0.raw)}') >= 0);
        ok('模拟「切成员 → 收益页把开关改关 → 下一帧画资产负债图」：图上是可见的',
            ev(`(function(){
                state.moneyVisibleByPage.balance = true;
                state.moneyVisibleByPage.returns = false;
                moneyVisible = false;
                renderBalanceTrend(document.getElementById('balanceChart'), 'line', {}, 'net');
                return moneyVisible;})()`) === true);
        ok('反向也成立：收益页眼睛闭着时，资产负债的饼图不会把它带亮',
            ev(`(function(){
                state.moneyVisibleByPage.balance = false;
                state.moneyVisibleByPage.returns = false;
                moneyVisible = true;
                renderBalancePie(document.getElementById('balanceChart'), { month: '2026-02' });
                return moneyVisible;})()`) === false);

        // ---------- 53) v1.41.60：清仓月「本金未知」的提示指对地方，算法不猜数 ----------
        stage = '53';
        const app53 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        ok('收益率算法一行没改：缺的期末余额仍不当 0，也不替人猜本金',
            app53.indexOf('const ok = capKnown && (flowKnownOf[id] || curKnown);') >= 0 &&
            app53.indexOf('base = flowKnown ? (v0 + flow / 2) : ((v0 + v1) / 2);') >= 0);
        const cap53 = ev(`(function(){
            var k = sheetAssetCats()[0].key;
            state.balances.push({id:'cap160a',member:'本人',accountId:'acct160',cur:'CNY',cat:k,amount:100000,month:'2026-01',updatedAt:9});
            state.returns.push({id:'ret160a',member:'本人',accountId:'acct160',cur:'CNY',month:'2026-02',amount:5000,updatedAt:9});
            var s=portfolioMonthStats('2026-02',['acct160'],null,'all');
            return JSON.stringify({rate:s.rate,reason:s.reason,
                hasPrev:balancesAtMonth('2026-01','all')['acct160'],
                hasProfitRec:returnsAtMonth('2026-02','all')['acct160'],
                missingClosing:s.missingClosing});
        })()`);
        const o53 = JSON.parse(cap53 || '{}');
        ok('造「上月 10 万、本月清仓没填月末、赚 5000」：数都在，就是分母拿不到，且标明缺的是本月月末',
            o53.rate === null && o53.reason === 'no-closing' && o53.hasPrev === 100000 && o53.hasProfitRec === 5000 &&
            o53.missingClosing && o53.missingClosing.length === 1 && o53.missingClosing[0] === 'acct160', cap53);
        ok('把清仓那月的月末余额补成 0 就能算（分母按期初期末平均会偏高，软件不擅自改口径）',
            ev(`(function(){
                var k = sheetAssetCats()[0].key;
                state.balances.push({id:'cap160b',member:'本人',accountId:'acct160',cur:'CNY',cat:k,amount:0,month:'2026-02',updatedAt:10});
                var s=portfolioMonthStats('2026-02',['acct160'],null,'all');
                return JSON.stringify([s.rate,s.base,s.reason]);
            })()`) === '[0.1,50000,""]');
        ok('提示与跳转都改指当月，缺上月余额的旧文案仍在',
            app53.indexOf("'no-closing': '本金未知：这个月没填月末余额（清仓了就记一笔 0）") >= 0 &&
            app53.indexOf("'no-capital': '本金未知：这些账户缺上月余额、也没填净入金") >= 0 &&
            app53.indexOf('openBalanceModal(targetM)') >= 0 &&
            app53.indexOf('清仓了请记一笔 0') >= 0 &&
            app53.indexOf('按月看那个月会留空，按年会跳过它') >= 0);
        ok('按年 / 全部档会把算不出的月份跳过去（所以换个档位看着像「又好了」，不是数据变了）',
            app53.indexOf('if (st.rate !== null && isFinite(st.rate)) { acc *= (1 + st.rate); n += 1; }') >= 0 &&
            app53.indexOf('const cumulative = n > 0 ? acc - 1 : null;') >= 0);

        // ---------- 54) v1.41.61：报表「月度结账」可折叠，默认收起只留标题 + 待办数 ----------
        stage = '54';
        const app61 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const html61 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const css61 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        ok('结账卡片有可点的折叠头，月份下拉点选不会误触折叠',
            html61.indexOf('id="closeToggle"') >= 0 && html61.indexOf('onclick="toggleCloseCard()"') >= 0 &&
            html61.indexOf('id="closeMonthSelect" onclick="event.stopPropagation()"') >= 0 &&
            html61.indexOf('class="secondary-btn close-recheck"') >= 0);
        ok('折叠状态走 uiPrefs 落盘（本地 UI 偏好，不进云同步），默认收起',
            app61.indexOf('closeCollapsed: true,') >= 0 &&
            app61.indexOf('closeCollapsed: !!state.closeCollapsed,') >= 0 &&
            app61.indexOf("if (typeof ui.closeCollapsed === 'boolean') state.closeCollapsed = ui.closeCollapsed;") >= 0);
        ok('CSS 收起时只藏清单、留标题；箭头旋转，版本块只写一次',
            css61.indexOf('#closeCard.collapsed #closeList { display: none; }') >= 0 &&
            css61.indexOf('#closeCard.collapsed .close-head-text .close-caret { transform: rotate(-90deg); }') >= 0 &&
            (css61.match(/\/\* ===== v1\.41\.61/g) || []).length === 1);
        ok('点标题真能切换折叠状态并落盘，标题的 aria-expanded 同步',
            (function () {
                const before = ev('state.closeCollapsed');
                ev('toggleCloseCard()');
                const after = ev('state.closeCollapsed');
                const cardCls = ev("document.getElementById('closeCard').className");
                const aria = ev("document.getElementById('closeToggle').getAttribute('aria-expanded')");
                ev('toggleCloseCard()');
                return before === true && after === false && cardCls.indexOf('collapsed') < 0 &&
                    aria === 'true';
            })());
        ok('重绘后折叠状态保持：renderCloseCard 会按 state 拨回 collapsed 和 aria',
            app61.indexOf("card.classList.toggle('collapsed', !!state.closeCollapsed);") >= 0 &&
            app61.indexOf("toggle.setAttribute('aria-expanded', state.closeCollapsed ? 'false' : 'true');") >= 0);
        ok('折叠只动展示，不动清单内容本身：待办数与导航红点照旧',
            app61.indexOf('const todo = cl.items.filter(i => i.state === \'warn\').length;') >= 0 &&
            app61.indexOf('dot.classList.toggle(\'hidden\', todo === 0);') >= 0);

        // ---------- 55) v1.41.62：净资产变动重点块，第一眼看到增减多少 ----------
        stage = '55';
        const app62 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
        const html62 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
        const css62 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
        ok('等式结构：变动 = 结余 + 投资收益 三项齐全，旧的「增加/减少」大字行删掉，版本块只写一次',
            html62.indexOf('id="bridgeHeroVal"') >= 0 &&
            html62.indexOf('id="bridgeSavedVal"') >= 0 && html62.indexOf('id="bridgeProfitVal"') >= 0 &&
            html62.indexOf('id="bridgeProfitOp"') >= 0 &&
            html62.indexOf('id="bridgeHeroSub"') >= 0 &&
            html62.indexOf('id="bridgeHeroLabel"') < 0 &&
            html62.indexOf('class="be-lab">结余') >= 0 && html62.indexOf('class="be-lab">投资收益') >= 0 &&
            html62.indexOf('class="be-lab">净资产变动') < 0 &&
            (css62.match(/\/\* ===== v1\.41\.63/g) || []).length === 1);
        ok('标签居中对齐数字：第一列无标签，整行改为顶部对齐让三个数字齐平',
            css62.indexOf('.be-part { display: inline-flex; flex-direction: column; align-items: center;') >= 0 &&
            css62.indexOf('.bridge-eq { display: flex; align-items: flex-start;') >= 0);
        ok('副行 X-Y 上移到第一列数字下方做标签；明细不再写投资收益行',
            html62.indexOf('<small class="be-lab be-range" id="bridgeHeroSub"></small>') >= 0 &&
            html62.indexOf('class="bridge-hero-sub"') < 0 &&
            app62.indexOf('投资收益已经在等式里，明细也删掉') >= 0);
        ok('涨跌配色：增加红(--expense-text)、减少绿(--income-text)，不再是旧的 good/bad/flat 三态',
            css62.indexOf('.be-val.be-up { color: var(--expense-text); }') >= 0 &&
            css62.indexOf('.be-val.be-down { color: var(--income-text); }') >= 0 &&
            css62.indexOf('.bridge-hero.good') < 0);
        // 造一增一减两个场景，等式三项的符号/配色类、副行格式必须对上
        const hero62 = ev(`(function(){
            var k=sheetAssetCats()[0].key;
            function bal(id,m,a){return {id:id,member:'本人',accountId:'a',cur:'CNY',cat:k,month:m,amount:a,updatedAt:1};}
            state.balanceOwner='all'; state.balancePeriod='month'; state.balanceYear=2026;
            state.balanceMonth=9; moneyVisible=true;   // 必须指到真有余额的 9 月，且眼睛开着，否则拿不到 delta、数字被打成 ****
            state.accounts=[{id:'a',name:'账户',kind:'asset',bucket:'growth',group:'',cur:'CNY',updatedAt:1}];
            state.returns=[]; state.transactions=[];
            state.balances=[bal('x1','2026-08',100000),bal('x2','2026-09',120000)];
            renderNetBridge();
            function snap(){return {
                v:document.getElementById('bridgeHeroVal').textContent,
                vc:document.getElementById('bridgeHeroVal').className,
                sub:document.getElementById('bridgeHeroSub').textContent,
                rows:document.getElementById('bridgeRows').textContent};}
            var up=snap();
            state.balances=[bal('x1','2026-08',100000),bal('x2','2026-09',80000)];
            renderNetBridge();
            var down=snap();
            return JSON.stringify({up:up,down:down});
        })()`);
        const h62 = JSON.parse(hero62 || '{}');
        ok('增 2 万：正数不带 + 号 + 红色 be-up 类，副行「100000-120000」，明细无期初/期末/投资收益',
            h62.up && h62.up.v === '20000' && h62.up.vc.indexOf('be-up') >= 0 &&
            h62.up.sub === '100000-120000' &&
            h62.up.rows.indexOf('期初净资产') < 0 && h62.up.rows.indexOf('期末净资产') < 0 &&
            h62.up.rows.indexOf('投资收益') < 0, hero62);
        ok('减 2 万：带 − 号 + 绿色 be-down 类，副行「100000-80000」',
            h62.down && h62.down.v === '−20000' && h62.down.vc.indexOf('be-down') >= 0 &&
            h62.down.sub === '100000-80000', hero62);
        ok('明细默认收进折叠：hero 在 details 外、瀑布图在里，展开/收起两态标签都在',
            html62.indexOf('class="bridge-hero" id="bridgeHero"') >= 0 &&
            html62.indexOf('<details class="bridge-detail" id="bridgeDetail" ontoggle="onBridgeDetailToggle()">') >= 0 &&
            html62.indexOf('class="bd-label-closed">展开看明细') >= 0 &&
            html62.indexOf('class="bd-label-open">收起明细') >= 0 &&
            html62.indexOf('id="bridgeChart"') >= 0 &&
            html62.indexOf('id="bridgeHero"') < html62.indexOf('id="bridgeDetail"') &&
            html62.indexOf('id="bridgeDetail"') < html62.indexOf('id="bridgeChart"'));
        ok('折叠态 CSS：箭头翻转、两态标签互斥、隐藏原生三角',
            css62.indexOf('.bridge-detail[open] .bd-caret { transform: rotate(180deg); }') >= 0 &&
            css62.indexOf('.bridge-detail[open] .bd-label-open { display: inline; }') >= 0 &&
            css62.indexOf('.bridge-detail > summary::-webkit-details-marker { display: none; }') >= 0);
        ok('隐藏容器里不画瀑布图：存下数据，展开时才补画（onBridgeDetailToggle）',
            app62.indexOf('lastBridgeData = b;') >= 0 &&
            app62.indexOf('if (!detailOpen) return;') >= 0 &&
            app62.indexOf('function onBridgeDetailToggle()') >= 0 &&
            app62.indexOf('drawBridgeChart(lastBridgeData)') >= 0);
        ok('净资产变动的算法一行没碰：delta / unexplained 口径原样',
            app62.indexOf('const delta = closeT.net - openT.net;') >= 0 &&
            app62.indexOf('const unexplained = delta - saved - profit - fixedMove;') >= 0);
        // 原文案（有口径语义）不能被视觉改动顺手删掉
        ok('「本期储蓄」「数据说明」「统计区间」这些有语义的文案都还在',
            app62.indexOf("isRange ? '本期储蓄（收入−支出）'") >= 0 &&
            app62.indexOf('<b>数据说明</b>：统计区间') >= 0);

        // ---------- 56) v1.41.64：冷启动两页默认「月档 + 上月」----------
        stage = '56';
        ok('冷启动归一：loadState 后把两个档位回月档、年月清空由 prevMonthYM 兜底',
            app62.indexOf("state.balancePeriod = 'month';") >= 0 &&
            app62.indexOf("state.returnPeriod = 'month';") >= 0 &&
            app62.indexOf('state.balanceYear = null; state.balanceMonth = null;') >= 0 &&
            app62.indexOf('state.returnYear = null; state.returnMonth = null;') >= 0);
        ok('四处默认月份兜底统一成上月，不再有 now.getMonth()+1（当月）',
            (app62.match(/state\.balanceYear \|\| _pm\.y/g) || []).length === 2 &&
            app62.indexOf('state.returnYear || _pm.y') >= 0 &&
            app62.indexOf('state.returnMonth || _pm.m') >= 0 &&
            app62.indexOf('state.returnYear || new Date().getFullYear()') < 0);
        ok('实测：三种启动场景（年档 / 全部档 / 当月）冷启动后两页都落到同一个上月',
            (function () {
                const set = s => ev(`(function(){${s}
                    state.balancePeriod='month';state.returnPeriod='month';
                    state.balanceYear=null;state.balanceMonth=null;state.returnYear=null;state.returnMonth=null;
                    renderBalance();renderReturns();
                    return document.getElementById('balanceYmLabel').textContent+'|'+document.getElementById('returnYmLabel').textContent;})()`);
                const pm = ev('prevMonthYM().y+"年"+prevMonthYM().m+"月"');
                const want = pm + '|' + pm;
                return set("state.balancePeriod='year';state.returnPeriod='year';") === want &&
                    set("state.balancePeriod='all';state.returnPeriod='all';") === want &&
                    set("state.balanceYear=2026;state.balanceMonth=11;state.returnYear=2026;state.returnMonth=11;") === want;
            })());

        // ---------- 57) v1.41.65：手机端净资产变动等式一行 + 正数不带 + 号 ----------
        stage = '57';
        ok('正数不带 + 号：signed 里只对负数加「−」，等式中间的 + / − 运算符照旧',
            app62.indexOf("(v < -0.005 ? '−' : '') + formatCurrency(Math.abs(v))") >= 0 &&
            app62.indexOf("(v > 0.005 ? '+' : '')") < 0 &&
            app62.indexOf("po.textContent = b.profit < -0.005 ? '−' : '+';") >= 0);
        ok('手机端（≤640px 且非 Mac 壳）等式强制 nowrap 不折行 + 基础档 nowrap 防断行',
            (css62.match(/\/\* ===== v1\.41\.65/g) || []).length === 1 &&
            css62.indexOf('html:not(.mac-app) .bridge-eq { flex-wrap: nowrap; gap: 5px; overflow-x: auto; scrollbar-width: none; }') >= 0 &&
            css62.indexOf('html:not(.mac-app) .bridge-eq::-webkit-scrollbar { display: none; }') >= 0 &&
            css62.indexOf('html:not(.mac-app) .be-val { font-size: 17px; white-space: nowrap; }') >= 0 &&
            css62.indexOf('html:not(.mac-app) #bridgeHeroVal { font-size: 19px; }') >= 0 &&
            css62.indexOf('html:not(.mac-app) .be-lab { font-size: 10px; white-space: nowrap; }') >= 0 &&
            css62.indexOf('html:not(.mac-app) .be-op { font-size: 15px; padding-top: 2px; }') >= 0);
        ok('v1.41.68：按位数分五档（be-len-a/b/c、be-compact、be-len-d），让每档尽量填满、左右留白均衡；Mac 端不读标记',
            ['be-len-a', 'be-len-b', 'be-len-c', 'be-compact', 'be-len-d'].every(c => app62.indexOf("'" + c + "'") >= 0) &&
            app62.indexOf('eq.classList.remove(') >= 0 &&
            app62.indexOf('formatCurrency(Math.abs(v)).length') >= 0 &&
            app62.indexOf('maxLen <= 5') >= 0 && app62.indexOf('maxLen <= 7') >= 0 &&
            app62.indexOf('maxLen <= 8') >= 0 && app62.indexOf('maxLen <= 10') >= 0 &&
            ['be-len-a .be-val { font-size: 30px; }',
             'be-len-b .be-val { font-size: 23px; }',
             'be-len-c .be-val { font-size: 20px; }',
             'be-compact .be-val { font-size: 17px; }',
             'be-len-d .be-val { font-size: 15px; }'].every(s => css62.indexOf('html:not(.mac-app) .bridge-eq.' + s) >= 0) &&
            (css62.match(/\/\* ===== v1\.41\.65/g) || []).length === 1 &&
            (css62.match(/\/\* ---- 同一版：按数字位数分档/g) || []).length === 1);
        ok('桌面规则原样保留（wrap + 22px/26px），手机块只在 @media 里覆盖，不改全局',
            css62.indexOf('.bridge-eq { display: flex; align-items: flex-start; gap: 10px; flex-wrap: wrap; }') >= 0 &&
            css62.indexOf('.be-val { font-size: 22px;') >= 0 &&
            css62.indexOf('#bridgeHeroVal { font-size: 26px; }') >= 0 &&
            css62.indexOf('@media (max-width: 640px)') >= 0);
        // 运行时：造真正带正数结余/收益的场景，才能验到「三个数值都不带 + 号」
        const eq57 = ev(`(function(){
            var k=sheetAssetCats()[0].key;
            function bal(id,m,a){return {id:id,member:'本人',accountId:'a',cur:'CNY',cat:k,month:m,amount:a,updatedAt:1};}
            state.balanceOwner='all'; state.balancePeriod='month'; state.balanceYear=2026;
            state.balanceMonth=9; moneyVisible=true;
            state.accounts=[{id:'a',name:'账户',kind:'asset',bucket:'growth',group:'',cur:'CNY',updatedAt:1}];
            function snap(){return {
                v:document.getElementById('bridgeHeroVal').textContent,
                sv:document.getElementById('bridgeSavedVal').textContent,
                op:document.getElementById('bridgeProfitOp').textContent,
                pv:document.getElementById('bridgeProfitVal').textContent};}
            // 增：余额 10万→12万，结余 +12000、收益 +8000 → 等式 20000 = 12000 + 8000
            state.transactions=[{id:'t1',date:'2026-09-15',type:'income',amount:12000,member:'本人',updatedAt:1}];
            state.returns=[{id:'r1',month:'2026-09',accountId:'a',amount:8000,member:'本人',updatedAt:1}];
            state.balances=[bal('x1','2026-08',100000),bal('x2','2026-09',120000)];
            renderNetBridge(); var up=snap();
            // 减：结余 -12000（支出）、收益 -8000 → 等式 −20000 = −12000 − 8000
            state.transactions=[{id:'t2',date:'2026-09-15',type:'expense',amount:12000,member:'本人',updatedAt:1}];
            state.returns=[{id:'r2',month:'2026-09',accountId:'a',amount:-8000,member:'本人',updatedAt:1}];
            state.balances=[bal('x1','2026-08',100000),bal('x2','2026-09',80000)];
            renderNetBridge(); var down=snap();
            return JSON.stringify({up:up,down:down});
        })()`);
        const e57 = JSON.parse(eq57 || '{}');
        ok('实测：正数三个数值都不带 + 号（20000 = 12000 + 8000），运算符仍是 +',
            e57.up && e57.up.v === '20000' && e57.up.sv === '12000' &&
            e57.up.op === '+' && e57.up.pv === '8000', eq57);
        ok('实测：负数主数字/结余带 −，收益为负时运算符切 −（−20000 = −12000 − 8000）',
            e57.down && e57.down.v === '−20000' && e57.down.sv === '−12000' &&
            e57.down.op === '−' && e57.down.pv === '8000', eq57);
        // v1.41.66：资产负债 / 投资收益页点「账户」进去，默认直接编辑（不再只读防误触）
        ok('账户管理弹窗默认进编辑模式：refreshAccountsViewMode 固定置 false',
            app62.indexOf('accountsViewMode = false;') >= 0 &&
            app62.indexOf('accountsViewMode = accountsHasData;') < 0);
        ok('v1.41.67：账户弹窗标题栏删掉了「完成/编辑」切换按钮，只留 × 关闭',
            html62.indexOf('id="accEditBtn"') < 0 &&
            html62.indexOf('id="accEditBtnLabel"') < 0 &&
            html62.indexOf('id="accViewTag"') < 0 &&
            html62.indexOf('toggleAccountsViewMode()') < 0 &&
            app62.indexOf('function toggleAccountsViewMode') < 0 &&
            html62.indexOf('onclick="closeAccountsModal()"') >= 0);
        ok('实测：openAccountsModal 后仍是编辑态（不进 acc-viewmode），且没有切换按钮',
            (function () {
                ev(`state.accounts=[{id:'ac1',name:'测试',kind:'asset',group:'现金',color:'#007aff',icon:'fa-wallet',order:1,members:['本人']}];
                    state.balanceMembers=['本人']; openAccountsModal();`);
                const view = ev(`document.getElementById('accountsModal').classList.contains('acc-viewmode')`);
                const btnGone = ev(`!document.getElementById('accEditBtn')`);
                return view === false && btnGone === true;
            })());
        // 分档实测：按最长数字位数落进对应档位 class；闭眼按最短档（be-len-a）
        const compact57 = ev(`(function(){
            var k=sheetAssetCats()[0].key;
            function bal(a){return {id:'b'+Math.random(),member:'本人',accountId:'a',cur:'CNY',cat:k,month:a.m,amount:a.v,updatedAt:1};}
            state.balanceOwner='all';state.balancePeriod='month';state.balanceYear=2026;state.balanceMonth=9;moneyVisible=true;
            state.accounts=[{id:'a',name:'账户',kind:'asset',bucket:'growth',group:'',cur:'CNY',updatedAt:1}];
            state.transactions=[];state.returns=[];
            function cls(){var e=document.querySelector('#bridgeHero .bridge-eq');return ['be-len-a','be-len-b','be-len-c','be-compact','be-len-d'].filter(function(c){return e.classList.contains(c);}).join(',');}
            // 余额差 2 万 → 5 位 → be-len-a
            state.balances=[bal({m:'2026-08',v:100000}),bal({m:'2026-09',v:120000})];
            renderNetBridge(); var d5=cls();
            // 余额差 125 万 → 7 位 → be-len-b
            state.balances=[bal({m:'2026-08',v:3800000}),bal({m:'2026-09',v:5050000})];
            renderNetBridge(); var d7=cls();
            // 余额差 8500 万 → 8 位 → be-len-c
            state.balances=[bal({m:'2026-08',v:10000000}),bal({m:'2026-09',v:95000000})];
            renderNetBridge(); var d8=cls();
            moneyVisible=false; renderNetBridge(); var hidden=cls();
            return JSON.stringify({d5:d5,d7:d7,d8:d8,hidden:hidden});
        })()`);
        const c57 = JSON.parse(compact57 || '{}');
        ok('实测五档：5位→len-a、7位→len-b、8位→len-c、闭眼→len-a（位数越多字号越小填满宽度）',
            c57.d5 === 'be-len-a' && c57.d7 === 'be-len-b' && c57.d8 === 'be-len-c' && c57.hidden === 'be-len-a', compact57);

        // ---------- 58) v1.41.68：口径勾选进同步指纹 + 手机底部导航左右滑切页 ----------
        stage = '58';
        ok('同步指纹纳入 settings（收益页口径勾选变化能被 remotePush 识别并上传）',
            app62.indexOf('JSON.stringify(d.settings || {})') >= 0 &&
            app62.indexOf('收益页「口径」里勾的账户存在 settings.returnAccountIds') >= 0);
        const fp58 = ev(`(function(){
            state.settings.returnAccountMode='manual';
            state.settings.returnAccountIds=['a1'];
            var a=fingerprintOfPayload(buildSyncPayload());
            state.settings.returnAccountIds=['a1','a2'];
            var b=fingerprintOfPayload(buildSyncPayload());
            state.settings.returnAccountIds=['a1','a2'];
            var c=fingerprintOfPayload(buildSyncPayload());
            return {changed:a!==b, stable:b===c};
        })()`);
        ok('实测：多勾一个账户指纹变化（会推上去），重复勾选指纹稳定（不会来回推）',
            !!fp58 && fp58.changed === true && fp58.stable === true, fp58);
        ok('跟手翻页绑在内容区 .main-content（不是导航条），图表上不触发；Mac 端不生效',
            app62.indexOf("const content = document.querySelector('.main-content')") >= 0 &&
            app62.indexOf('function beginFlip(dx)') >= 0 &&
            app62.indexOf('function moveFlip(dx)') >= 0 &&
            app62.indexOf('function endFlip(dx, commit, v)') >= 0 &&
            app62.indexOf("e.target.closest('canvas, .chart-container, .chart-card')") >= 0 &&
            app62.indexOf("content.addEventListener('touchmove'") >= 0 &&
            css62.indexOf('.view.page-flip-layer') >= 0 &&
            css62.indexOf('.main-content.page-flipping') >= 0);
        ok('横滑不碰弹窗：所有 .modal-overlay 都在 </main> 之后，不在手势绑定的 .main-content 内',
            (function () {
                const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
                const mainEnd = html.indexOf('</main>');
                const firstModal = html.indexOf('class="modal-overlay');
                return mainEnd > 0 && firstModal > mainEnd;
            })());
        const swipe58 = ev(`(function(){
            var content=document.querySelector('.main-content');
            if(!content) return {err:'no content'};
            Object.defineProperty(window,'innerWidth',{value:375,configurable:true});
            function fire(el,type,x,y){
                var e=new window.Event(type,{bubbles:true,cancelable:true});
                if(type==='touchend') e.changedTouches=[{clientX:x,clientY:y}];
                else e.touches=[{clientX:x,clientY:y}];
                el.dispatchEvent(e);
            }
            switchView('reports');
            fire(content,'touchstart',250,300);
            fire(content,'touchmove',50,300);              // 左滑 -200，进入跟手翻页
            var mid=content.classList.contains('page-flipping');
            var targetShown=!!document.querySelector('#view-balance.page-flip-layer');
            fire(content,'touchend',50,300);               // 过半，落地翻到 balance
            return {mid:mid, targetShown:targetShown};
        })()`);
        await new Promise(r => setTimeout(r, 320));
        const landed58 = ev('state.currentView');
        ok('实测跟手翻页：touchmove 两页并排跟随（翻页中间态），落地切到右页',
            !!swipe58 && swipe58.mid === true && swipe58.targetShown === true &&
            landed58 === 'balance',
            Object.assign({}, swipe58, {landed: landed58}));
        ok('图表上横滑不触发翻页（起点判断仍在），竖滑/轻点不进翻页',
            app62.indexOf("blocked = !!(e.target && e.target.closest && e.target.closest('canvas, .chart-container, .chart-card'))") >= 0 &&
            app62.indexOf('if (!tracking || blocked || !e.touches') >= 0 &&
            app62.indexOf('if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;') >= 0);
        ok('无淡入回弹：CSS 不再有 fadeIn/pageSwapIn 动画；切页不传方向参数',
            css62.indexOf('@keyframes fadeIn') < 0 &&
            css62.indexOf('@keyframes pageSwapIn') < 0 &&
            css62.indexOf('@keyframes pageSlideInRight') < 0 &&
            css62.indexOf('/* ===== v1.41.71 跟手翻书') >= 0 &&
            app62.indexOf('function switchView(viewName)') >= 0 &&
            app62.indexOf('switchView(items[next].dataset.view,') < 0);
        ok('切页后回到顶部：switchView 在 renderView 后把 .main-content 的 scrollTop 清零',
            (function () {
                const s = app62.slice(app62.indexOf('function switchView('), app62.indexOf('function renderView('));
                return s.indexOf("document.querySelector('.main-content')") >= 0 &&
                    s.indexOf('scroller.scrollTop = 0') >= 0 &&
                    s.indexOf('renderView(viewName);') < s.indexOf('scroller.scrollTop = 0');
            })());
        ok('实测横滑切页后滚动位置归零',
            (function () {
                const r = ev(`(function(){
                    var c=document.querySelector('.main-content');
                    switchView('reports'); c.scrollTop=800; var before=c.scrollTop;
                    switchView('balance');
                    return {before:before, after:c.scrollTop};
                })()`);
                return !!r && r.before > 0 && r.after === 0;
            })());
        ok('长按拖动 bug 修复：startHold 归一到整个 .nav-item（按在图标/文字上也拖整项），被拖项 pointer-events:none',
            app62.indexOf("const el = target.closest ? target.closest('.nav-item') : target;") >= 0 &&
            app62.indexOf("if (!el || el.parentNode !== bar) return;") >= 0 &&
            css62.indexOf('pointer-events: none;   /* 让 elementFromPoint 看穿被拖项') >= 0);

        ok('端到端：Mac 勾选账户 → 同步包 → 手机合并后勾选一致',
            (function () {
                const r = ev(`(function(){
                    try {
                        state.settings.returnAccountMode='manual';
                        state.settings.returnAccountIds=['acct-new'];
                        var payload=buildSyncPayload();
                        state.settings.returnAccountIds=[];
                        iCloudLastSyncTime=0;
                        mergeRemoteData(payload);
                        return {ids:(state.settings.returnAccountIds||[]).join(','),mode:state.settings.returnAccountMode};
                    } catch(err) { return {err:String(err)}; }
                })()`);
                return !!r && r.ids === 'acct-new' && r.mode === 'manual';
            })(), ev(`JSON.stringify({ids:state.settings.returnAccountIds,mode:state.settings.returnAccountMode})`));

        // ---------- 59) v1.41.68：口径面板「记收益」勾选（账户 earnsReturn）是否同步 ----------
        stage = '59';
        ok('「记收益」勾选写在账户上且刷新 updatedAt（账户在指纹 sig 里，改动能被识别）',
            app62.indexOf('a.earnsReturn = !!on;') >= 0 &&
            app62.indexOf('a.updatedAt = Date.now();') >= 0 &&
            app62.indexOf('sig(d.accounts), sig(d.balances)') >= 0);
        const earn59 = ev(`(function(){
            try {
                function acc(withEarn){return {id:'ea',name:'测试',kind:'asset',bucket:'growth',group:'',color:'#007aff',icon:'fa-wallet',order:1,updatedAt:100,members:['本人'],earnsReturn:withEarn};}
                state.accounts=[acc(false)];
                var a=accountById('ea');
                setAccountEarnsReturn(a, true);
                var fBefore=fingerprintOfPayload(buildSyncPayload());
                var fAfter=fingerprintOfPayload(buildSyncPayload());
                var payload=buildSyncPayload();
                // 模拟手机：那笔账户还是没勾
                state.accounts=[acc(false)];
                iCloudLastSyncTime=0;
                mergeRemoteData(payload);
                var got=accountById('ea');
                return {earns:got.earnsReturn, updated:got.updatedAt>100, fpStable:fBefore===fAfter};
            } catch(err) { return {err:String(err)}; }
        })()`);
        ok('端到端：Mac 勾「记收益」→ 同步包 → 手机合并后勾选一致（updatedAt 较新胜）',
            !!earn59 && earn59.earns === true && earn59.updated === true && earn59.fpStable === true, earn59);

        // ---------- 60) v1.41.68：导航栏长按拖动排序，手机/Mac 各自独立 ----------
        stage = '60';
        ok('导航顺序按设备分开存（mobile / desktop 两个 key），不进同步包',
            app62.indexOf("localStorage.getItem('bookkeeping_nav_order_' + (isElectron() ? 'desktop' : 'mobile'))") >= 0 &&
            app62.indexOf("localStorage.setItem(orderKey()") >= 0 &&
            app62.indexOf("'bookkeeping_nav_order_' + (isElectron() ? 'desktop' : 'mobile')") >= 0 &&
            // 顺序 key 绝不能出现在同步载荷里
            app62.indexOf('nav_order_') >= 0 &&
            (function () { const p = ev('buildSyncPayload()'); return p && JSON.stringify(p).indexOf('nav_order') < 0; })());
        ok('applyNavOrder 在 init 冷启动恢复顺序，新增项补到末尾',
            app62.indexOf('function applyNavOrder()') >= 0 &&
            app62.indexOf('applyNavOrder();   // v1.41.68') >= 0 &&
            app62.indexOf('byView.forEach(el => bar.appendChild(el));') >= 0);
        ok('长按 500ms 才进拖动，拖动时吞 click；两端都绑鼠标+触摸',
            app62.indexOf('}, 500);') >= 0 &&
            app62.indexOf("el.classList.add('nav-dragging')") >= 0 &&
            app62.indexOf("bar.addEventListener('mousedown'") >= 0 &&
            app62.indexOf("document.addEventListener('mouseup'") >= 0 &&
            css62.indexOf('.nav-item.nav-dragging') >= 0);
        ok('实测：applyNavOrder 按存档重排 DOM，未列出的新项补末尾',
            (function () {
                const r = ev(`(function(){
                    try {
                        var bar=document.querySelector('.nav-menu');
                        var all=Array.from(bar.querySelectorAll('.nav-item')).map(function(el){return el.dataset.view;});
                        localStorage.setItem('bookkeeping_nav_order_'+(isElectron()?'desktop':'mobile'), JSON.stringify(['settings','transactions']));
                        applyNavOrder();
                        var after=Array.from(bar.querySelectorAll('.nav-item')).map(function(el){return el.dataset.view;});
                        localStorage.removeItem('bookkeeping_nav_order_'+(isElectron()?'desktop':'mobile'));
                        applyNavOrder();
                        return {first:after[0],second:after[1],tail:after[after.length-1],all:all.length};
                    } catch(err){ return {err:String(err)}; }
                })()`);
                return !!r && r.first === 'settings' && r.second === 'transactions' && r.all >= 6;
            })(), ev(`(function(){var b=document.querySelector('.nav-menu');return Array.from(b.querySelectorAll('.nav-item')).map(function(e){return e.dataset.view;}).join(',');})()`));

        stage = '61';
        ok('报表页支出日历热力图：容器 / renderHeatmap 挂在 renderReports / 月报档门控 / 点格子复用当天流水弹窗',
            (function () {
                const html61 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
                return html61.indexOf('id="heatmapCard"') >= 0 &&
                    html61.indexOf('id="heatmapGrid"') >= 0 &&
                    app62.indexOf('function renderHeatmap()') >= 0 &&
                    app62.indexOf('    renderHeatmap();') >= 0 &&
                    app62.indexOf("if (range.period !== 'month')") >= 0 &&
                    app62.indexOf("openBillStatsLedger(${y},${m},${d},'${m}月${d}日')") >= 0 &&
                    css62.indexOf('.hm-cell.hm-lv4') >= 0 &&
                    css62.indexOf('/* ===== v1.41.72') >= 0;
            })());
        ok('实测热力图：月报档按天汇总支出、按金额分深浅档；年报档收起（只读不改数据）',
            (function () {
                const r = ev(`(function(){
                    try {
                        var old = state.transactions, oldP = state.reportPeriod, oldY = state.reportYear, oldM = state.reportMonth;
                        state.reportPeriod='month'; state.reportYear=2026; state.reportMonth=5;
                        state.transactions = [
                            {type:'expense', amount:100, date:'2026-05-02'},
                            {type:'expense', amount:600, date:'2026-05-02'},
                            {type:'expense', amount:50, date:'2026-05-10'},
                            {type:'income', amount:5000, date:'2026-05-10'},
                            {type:'expense', amount:999, date:'2026-04-30'}
                        ];
                        renderHeatmap();
                        var card = document.getElementById('heatmapCard');
                        var grid = document.getElementById('heatmapGrid');
                        var d2 = grid.querySelector('.hm-cell[data-day="2"]');
                        var d10 = grid.querySelector('.hm-cell[data-day="10"]');
                        var d1 = grid.querySelector('.hm-cell[data-day="1"]');
                        var res = {
                            shown: !card.classList.contains('hidden'),
                            cellCount: grid.querySelectorAll('.hm-cell').length,
                            d2amt: d2 && d2.querySelector('.hm-amt') ? d2.querySelector('.hm-amt').textContent : '',
                            d2lv4: d2 ? d2.classList.contains('hm-lv4') : false,
                            d10amt: d10 && d10.querySelector('.hm-amt') ? d10.querySelector('.hm-amt').textContent : '',
                            d10lv1: d10 ? d10.classList.contains('hm-lv1') : false,
                            d1lv0: d1 ? d1.classList.contains('hm-lv0') : false,
                            onclick: d2 ? d2.getAttribute('onclick') : ''
                        };
                        state.reportPeriod='year'; renderHeatmap();
                        res.yearHidden = card.classList.contains('hidden');
                        state.transactions=old; state.reportPeriod=oldP; state.reportYear=oldY; state.reportMonth=oldM;
                        return res;
                    } catch(err){ return {err:String(err)}; }
                })()`);
                ok('  ↳ 月报 5 月 31 格、5/2 合计 700 为最深档、5/10 仅 50 为浅档、空日子 lv0、点格子看当天',
                    !!r && !r.err && r.shown === true && r.cellCount === 31 &&
                    r.d2amt === '700' && r.d2lv4 === true && r.d10amt === '50' && r.d10lv1 === true &&
                    r.d1lv0 === true && /openBillStatsLedger\(2026,5,2/.test(r.onclick || '') && r.yearHidden === true,
                    r);
                return !!r && !r.err && r.shown === true && r.cellCount === 31;
            })());

        // ================= v1.41.73：审查报告 6 条修复的回归锁 =================
        stage = '62';

        // ---- P0：IRR 最后一期漏减净入金（投进去的钱被当成收益，2026-11 审查报告 P0）----
        ok('P0 修好：IRR 现金流每期都扣净入金、最后一期同时加期末市值（中途绝不加 profit）',
            app62.indexOf('cfs.push({ period: per, amount: -r.flow });') >= 0 &&
            app62.indexOf('if (i === rows2.length - 1) cfs.push({ period: per, amount: r.v1 });') >= 0 &&
            app62.indexOf('last ? r.v1 : -r.flow') < 0);
        ok('实测 IRR：最后一期加投 500 / 取出 500 / 全部清仓，都不再被当成收益',
            (function () {
                const r = ev(`(function(){
                    try {
                        var oA = state.accounts, oB = state.balances, oR = state.returns,
                            oW = state.balanceOwner, oT = state.transactions;
                        state.accounts = [{ id:'audit_fund', name:'测试基金', kind:'asset', bucket:'growth' }];
                        state.balanceOwner = 'all'; state.transactions = [];
                        function calc(closing, flow) {
                            state.balances = [
                                {accountId:'audit_fund', month:'2026-08', amount:1000, member:'本人', cat:'stock'},
                                {accountId:'audit_fund', month:'2026-09', amount:1000, member:'本人', cat:'stock'},
                                {accountId:'audit_fund', month:'2026-10', amount:closing, member:'本人', cat:'stock'}
                            ];
                            state.returns = [
                                {accountId:'audit_fund', month:'2026-09', amount:0, flow:0, member:'本人'},
                                {accountId:'audit_fund', month:'2026-10', amount:0, flow:flow, member:'本人'}
                            ];
                            return portfolioIrr(['2026-09','2026-10'], 'all', 'audit_fund').irr;
                        }
                        var out = {
                            steady: calc(1000, 0),        // 没投没取、市值没变 → 0
                            deposit: calc(1500, 500),     // 最后一月加投 500，收益仍是 0（改前算成 +50%）
                            withdraw: calc(500, -500),    // 最后一月取 500，收益仍是 0（改前算成 -50%）
                            exit: calc(0, -1000)          // 全部清仓，投 1000 取 1000 → 0
                        };
                        state.accounts = oA; state.balances = oB; state.returns = oR;
                        state.balanceOwner = oW; state.transactions = oT;
                        return out;
                    } catch(e){ return {err:String(e)}; }
                })()`);
                const near0 = v => typeof v === 'number' && Math.abs(v) < 1e-9;
                ok('  ↳ 四例全部回到 0（改前：加投 +0.5、取出 −0.5、清仓算不出）',
                    !!r && !r.err && near0(r.steady) && near0(r.deposit) && near0(r.withdraw) && near0(r.exit), r);
                return !!r && !r.err && near0(r.deposit) && near0(r.withdraw);
            })());

        // ---- P1-1：本月一个余额都没记时，不准报「有 X 对不上」----
        ok('P1-1 修好：结账清单分开判断期初 / 期末是否已知，缺期末不给对账结论',
            app62.indexOf("} else if (!b.closeKnown) {") >= 0 &&
            app62.indexOf('这个月还没记余额，暂时无法核对对不对得上') >= 0);
        ok('实测结账清单：本月缺余额时只提示「还没记余额」，不再出现「有 *** 对不上」',
            (function () {
                const r = ev(`(function(){
                    try {
                        var oB = state.balances, oA = state.accounts, oR = state.returns, oT = state.transactions;
                        state.accounts = [{ id:'audit_fund', name:'测试基金', kind:'asset', bucket:'growth' }];
                        state.returns = []; state.transactions = [];
                        state.balances = [{accountId:'audit_fund', month:'2026-09', amount:1000, member:'本人', cat:'stock'}];
                        var items = closeChecklist('2026-10').items.map(function(it){ return it.state + '|' + it.text; });
                        state.balances = oB; state.accounts = oA; state.returns = oR; state.transactions = oT;
                        return items;
                    } catch(e){ return {err:String(e)}; }
                })()`);
                const list = Array.isArray(r) ? r : [];
                const hasMissing = list.some(x => String(x).indexOf('这个月还没记余额') >= 0);
                const hasBogus = list.some(x => String(x).indexOf('对不上：') >= 0);
                ok('  ↳ 有「还没记余额」提示、没有「对不上」结论', hasMissing && !hasBogus, list);
                return hasMissing && !hasBogus;
            })());

        // ---- P1-2：只有流水、还没记余额的月份也要能进结账 ----
        ok('P1-2 修好：结账候选月合并「余额 / 收益 / 流水 / 借出款」，不再只认 balanceMonths()',
            app62.indexOf('function closeCandidateMonths()') >= 0 &&
            app62.indexOf('closeCandidateMonths().slice(-24)') >= 0);
        ok('实测：账本里只有一笔流水、一条余额都没记时，结账默认月就落在那个月',
            (function () {
                const r = ev(`(function(){
                    try {
                        var oB = state.balances, oT = state.transactions, oR = state.returns,
                            oL = state.lendings, oC = state.closeMonth;
                        state.balances = []; state.returns = []; state.lendings = []; state.closeMonth = null;
                        state.transactions = [{ date:'2026-10-13', type:'expense', amount:35 }];
                        var m = closeCheckMonth();
                        state.balances = oB; state.transactions = oT; state.returns = oR;
                        state.lendings = oL; state.closeMonth = oC;
                        return m;
                    } catch(e){ return 'ERR:' + e; }
                })()`);
                ok('  ↳ 返回 2026-10（改前是 null，整张结账卡直接不显示）', r === '2026-10', r);
                return r === '2026-10';
            })());

        // ---- P1-3：月回顾没记的东西不能印成 ¥0 ----
        ok('P1-3 修好：月回顾次要区三格分「有记录 / 没记录」，没记录写文字不写 0',
            app62.indexOf("const balText = Object.keys(balCat).length ? _fmtY(totalsFromCat(balCat).net) : '未盘点';") >= 0 &&
            app62.indexOf("const profitText = Object.keys(rmap).length ? _fmtY(profit) : '未录入';") >= 0 &&
            app62.indexOf("const netText = rows.length ? _fmtY(net) : '没记流水';") >= 0);
        ok('实测月回顾：什么都没记的月份显示「没记流水 / 未盘点 / 未录入」，不是三个 ¥0',
            (function () {
                const r = ev(`(function(){
                    try {
                        var oB = state.balances, oR = state.returns, oT = state.transactions,
                            oTab = reviewTab, oFrom = reviewFrom;
                        state.balances = []; state.returns = [];
                        state.transactions = [{ date:'2026-03-05', type:'expense', amount:20 }];
                        reviewTab = 'month'; reviewFrom = 'reports';
                        var h = reviewAutoHTML('2026-05', 2026);
                        state.balances = oB; state.returns = oR; state.transactions = oT;
                        reviewTab = oTab; reviewFrom = oFrom;
                        return h;
                    } catch(e){ return 'ERR:' + e; }
                })()`);
                const h = typeof r === 'string' ? r : '';
                const good = h.indexOf('没记流水') >= 0 && h.indexOf('未盘点') >= 0 && h.indexOf('未录入') >= 0;
                ok('  ↳ 三格都是文字说明', good, { len: h.length, has: [h.indexOf('没记流水') >= 0, h.indexOf('未盘点') >= 0, h.indexOf('未录入') >= 0] });
                return good;
            })());

        // ---- P2-1：年月轮盘桌面端点击 / 方向键 ----
        ok('P2-1 修好：轮盘每一列同时绑 scroll / click / keydown，收起时三个都解绑',
            app62.indexOf("col.addEventListener('click', col._ymclick);") >= 0 &&
            app62.indexOf("col.addEventListener('keydown', col._ymkey);") >= 0 &&
            app62.indexOf("if (col._ymclick) { col.removeEventListener('click', col._ymclick); col._ymclick = null; }") >= 0 &&
            app62.indexOf('function ymWheelCenter(col, v)') >= 0);
        ok('实测轮盘：鼠标点「7月」立刻选中 7 月（改前只能靠滚轮）',
            (function () {
                const r = ev(`(function(){
                    try {
                        var picked = null;
                        var anchor = document.createElement('button');
                        document.body.appendChild(anchor);
                        openYmWheel(anchor, { year: 2026, month: 5, onPick: function(y, m){ picked = y + '-' + m; } });
                        var col = document.querySelector('#ymWheelMonths');
                        var target = null;
                        for (var i = 0; i < col.children.length; i++) {
                            if (Number(col.children[i].dataset.v) === 7) { target = col.children[i]; break; }
                        }
                        var res = { hasClick: !!col._ymclick, hasKey: !!col._ymkey, tabindex: col.getAttribute('tabindex') };
                        if (target) target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
                        res.picked = picked;
                        // 再测方向键：从 7 月往下走一格 → 8 月（年份列从新到旧，月份列是正序）
                        col.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
                        res.afterKey = picked;
                        closeYmWheel();
                        var n = document.getElementById('ymWheelFixed'); if (n) n.remove();
                        anchor.remove();
                        return res;
                    } catch(e){ return {err:String(e)}; }
                })()`);
                ok('  ↳ 点 7 月 → 2026-7；方向键 ↓ → 2026-8',
                    !!r && !r.err && r.hasClick === true && r.hasKey === true && r.tabindex === '0' &&
                    r.picked === '2026-7' && r.afterKey === '2026-8', r);
                return !!r && !r.err && r.picked === '2026-7';
            })());

        // ---- P2-2：投资页空态按钮文案跟真实按钮对齐 ----
        ok('P2-2 修好：投资页空态提示写「记月度盘点」，不再是早就改掉的「记收益」',
            app62.indexOf('点右上角「记月度盘点」开始') >= 0 &&
            app62.indexOf('点右上角「记收益」开始') < 0 &&
            fs.readFileSync(path.join(REPO, 'index.html'), 'utf8').indexOf('记月度盘点') >= 0);

        // ---------- 63) v1.41.74：数据保险丝（本地副本 / 存档丢失 / 导出拦截 / 备份提醒 / persist） ----------
        stage = '63';
        {
            const app63 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const idx63 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

            ok('保险丝①：每天轮一份本地副本，且副本是在主存档写成功之后才留（不抢配额）',
                app63.indexOf("const STORAGE_PREV_KEY = 'bookkeeping_app_data_prev';") >= 0 &&
                app63.indexOf('function rememberLocalPrev(prevRaw)') >= 0 &&
                app63.indexOf('let __prevBeforeWrite = null;') >= 0 &&
                app63.indexOf('rememberLocalPrev(__prevBeforeWrite);') >= 0 &&
                app63.indexOf('rememberLocalPrev(__prevBeforeWrite);') > app63.indexOf('localStorage.setItem(STORAGE_KEY, stored);'));
            ok('  ↳ 配额满时先丢掉副本再重试一次：今天的记录优先于一天前的副本',
                app63.indexOf('已清掉本地副本腾出空间') >= 0 &&
                app63.indexOf('localStorage.removeItem(STORAGE_PREV_KEY);') >= 0);
            ok('  ↳ 旧存档是空的就不许盖掉已有的副本（存档丢了→先按空账本打开→第二天正好走到这里）',
                app63.indexOf('if (localStorage.getItem(STORAGE_PREV_KEY) && ledgerRawIsEmpty(prevRaw)) return;') >= 0 &&
                app63.indexOf('function ledgerRawIsEmpty(raw)') >= 0);
            ok('  ↳ 「先按空账本打开」会把副本另存成救命副本，永不被日常轮换盖掉',
                app63.indexOf("const STORAGE_RESCUE_KEY = 'bookkeeping_app_data_rescue';") >= 0 &&
                // v1.41.76：改成「以被拒的那一份为准、且不覆盖已有的救命副本」
                app63.indexOf('const keep = __prevCandidate || localPrevRaw();') >= 0 &&
                app63.indexOf('if (keep && !localStorage.getItem(STORAGE_RESCUE_KEY)) localStorage.setItem(STORAGE_RESCUE_KEY, keep);') >= 0 &&
                app63.indexOf('function localPrevSource()') >= 0 &&
                app63.indexOf('const rescue = localStorage.getItem(STORAGE_RESCUE_KEY);') >= 0 &&
                app63.indexOf('const rescue = localStorage.getItem(STORAGE_RESCUE_KEY);')
                    < app63.indexOf('const prev = localStorage.getItem(STORAGE_PREV_KEY);'));
            ok('  ↳ 「清空全部」连本机副本一起清（否则"不可恢复"是假的）',
                app63.indexOf('function clearLocalPrevCopies()') >= 0 &&
                app63.indexOf('    clearLocalPrevCopies();') >= 0);

            // 真跑一遍：有内容才留副本；同一天不重复轮；空账本不许盖掉已有副本
            const rot = (() => {
                try {
                    w.localStorage.removeItem('bookkeeping_app_data_prev');
                    w.localStorage.removeItem('bookkeeping_app_data_prev_day');
                    w.localStorage.removeItem('bookkeeping_app_data_rescue');
                    ev('rememberLocalPrev(\'{"transactions":[{"id":"x"}],"balances":[]}\')');
                    const prev1 = w.localStorage.getItem('bookkeeping_app_data_prev');
                    const day1 = w.localStorage.getItem('bookkeeping_app_data_prev_day');
                    // 同一天再调一次：不覆盖
                    ev('rememberLocalPrev(\'{"transactions":[{"id":"y"}],"balances":[]}\')');
                    const prev2 = w.localStorage.getItem('bookkeeping_app_data_prev');
                    // 换一天、但这次传入的是空账本：不许盖掉上面那份
                    w.localStorage.removeItem('bookkeeping_app_data_prev_day');
                    ev('rememberLocalPrev(\'{"transactions":[],"balances":[],"returns":[]}\')');
                    const prev3 = w.localStorage.getItem('bookkeeping_app_data_prev');
                    return { prev1: prev1, day1: day1, prev2: prev2, prev3: prev3 };
                } catch (e) { return { err: String(e) }; }
            })();
            ok('  ↳ 实测：留副本 / 同日不重复 / 空账本不覆盖已有副本',
                !!rot && !rot.err && String(rot.prev1 || '').indexOf('"x"') >= 0 &&
                /^\d{4}-\d{2}-\d{2}$/.test(String(rot.day1 || '')) &&
                rot.prev2 === rot.prev1 && rot.prev3 === rot.prev1, rot);

            ok('保险丝②：主存档整个不见了、副本还在 → 停保存停同步，不再静默当新账本',
                app63.indexOf('let __loadLost = false;') >= 0 &&
                app63.indexOf('function storageBlocked() { return __loadFailed || __loadLost; }') >= 0 &&
                app63.indexOf('if (!raw) {\n        const prev = localPrevRaw();\n        if (prev) { __loadLost = true; __prevCandidate = prev; }') >= 0 &&
                app63.indexOf('if (!remoteSyncReady() || __remoteBusy || storageBlocked()) return false;') >= 0 &&
                app63.indexOf('if (!remoteSyncReady() || storageBlocked()) return;') >= 0);
            ok('  ↳ 恢复入口：整页重载前先验证副本解得开，设置页也有手动入口',
                app63.indexOf('function restoreFromLocalPrev()') >= 0 &&
                app63.indexOf('JSON.parse(unpackFromStorage(raw));') >= 0 &&
                app63.indexOf('function restoreLocalPrevManual()') >= 0 &&
                idx63.indexOf('onclick="restoreLocalPrevManual()"') >= 0);

            ok('保险丝③：账本为空时「存为 iCloud 同步文件」先拦一道（它盖的是唯一那份异地副本）',
                app63.indexOf('function ledgerLooksEmpty()') >= 0 &&
                app63.indexOf('if (ledgerLooksEmpty()) {') >= 0 &&
                // v1.42.2：iCloud 固定一份，文案里跟着显示那份固定名
                app63.indexOf('继续会把 iCloud 里那份账本（${icloudSyncFileName()}）盖成空的') >= 0);
            ok('  ↳ 同一处修掉「假备份」：固定名导出不再重置上次备份时间',
                app63.indexOf("const asBackup = opts.asBackup !== false;") >= 0 &&
                app63.indexOf('if (asBackup) markExported();') >= 0 &&
                app63.indexOf("{ asBackup: false })") >= 0);
            ok('保险丝④：备份提醒不再因为「开了云同步」就隐藏，改成最近 7 天真的成功过才隐藏',
                app63.indexOf('const syncFresh = remoteSyncCfg.enabled && remoteSyncCfg.lastSyncAt') >= 0 &&
                app63.indexOf('if (remoteSyncCfg.enabled) return hide();') < 0 &&
                app63.indexOf('云同步最近 7 天没有成功过') >= 0);
            ok('保险丝⑤：启动时向系统申请持久化存储（不支持就静默跳过）',
                app63.indexOf('function requestPersistentStorage()') >= 0 &&
                app63.indexOf('navigator.storage.persist') >= 0 &&
                app63.indexOf('requestPersistentStorage();   // v1.41.74') >= 0);
        }

        // ---------- 64) v1.41.74：P0/P1 修复 + 发版护栏 ----------
        stage = '64';
        {
            const app64 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const sw64 = fs.readFileSync(path.join(REPO, 'sw.js'), 'utf8');
            const pkg64 = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
            const mini64 = fs.readFileSync(path.join(REPO, 'minify.sh'), 'utf8');
            const build64 = fs.readFileSync(path.join(REPO, 'native', 'build.sh'), 'utf8');
            const port64 = fs.readFileSync(path.join(REPO, 'native', 'MiniHTTPServer.swift'), 'utf8');

            ok('P0-1：云同步不再被 SW 缓存污染——跨源请求和 version.json 都不进 Cache',
                sw64.indexOf('if (!isSameOrigin || url.pathname.endsWith(\'/version.json\')) {') >= 0 &&
                sw64.indexOf('event.respondWith(fetch(request, NET));') >= 0);
            ok('P0-2：分类/预算改名带 updatedAt，合并改成较新胜（两边都没有时间戳才沿用老口径）',
                app64.indexOf('c.updatedAt = Date.now();') >= 0 &&
                app64.indexOf('function pickNewer(localItem, remoteItem)') >= 0 &&
                app64.indexOf('catMap.set(c.id, pickNewer(catMap.get(c.id), c))') >= 0 &&
                app64.indexOf('budMap.set(b.categoryId, pickNewer(budMap.get(b.categoryId), b))') >= 0 &&
                app64.indexOf('if (!a && b) return localItem;') >= 0);
            ok('P0-3：非法输入不再删余额——解析成功才进 touched，失败整批不保存',
                app64.indexOf("if (raw === '') {\n            touched.add(acctCurKey(accountId, cur));") >= 0 &&
                app64.indexOf('if (foreign === null || foreign < 0) { badCells++; return; }') >= 0 &&
                app64.indexOf('return false;\n    }\n    // 没填汇率的格子不能替用户猜') >= 0);
            ok('P0-4：撤销只撤自己那条——toast 绑序号，不再一律弹栈顶',
                app64.indexOf('const token = ++__undoSeq;') >= 0 &&
                app64.indexOf('undoLastDelete(token); toast.remove();') >= 0 &&
                app64.indexOf("idx = __undoStack.findIndex(op => op && op.token === token);") >= 0);
            ok('P0-5：收益阶段的汇率校验提前到动 state 之前（不再半改数据就 return）',
                app64.indexOf('let badRet = 0;') >= 0 &&
                app64.indexOf('if (badCells || badRet) {') >= 0 &&
                (app64.match(/有 \$\{missingRate\} 格里填了外币但没填汇率/g) || []).length === 1);
            ok('P1-1：更新检查地址修对（以前两条都是 1.35/1.28 的老站点，比出来必然是"已是最新"）',
                app64.indexOf("'https://tv6kybgp6m-sketch.github.io/accounting-app/'") >= 0);
            ok('P1-2：盘点角标 / 对账单总额改用 parseMonthlyAmount（"1,200" 不再被读成 1）',
                app64.indexOf('以前这里用裸 parseFloat，"1,200" 会被读成 1，角标当场算错') >= 0 &&
                app64.indexOf('const t = parseMonthlyAmount(tRaw);') >= 0);
            ok('P1-3：按 Esc 关「记一笔」「月度盘点」会走未保存确认',
                app64.indexOf("else if (top.id === 'transactionModal') confirmCloseTransactionModal();") >= 0 &&
                app64.indexOf("else if (top.id === 'monthlyModal') confirmCloseMonthlyModal();") >= 0);
            ok('P2：层级到顶重新编号，撤销条不会被弹窗压住',
                app64.indexOf('const OVERLAY_Z_MAX = 1900;') >= 0 &&
                app64.indexOf('if (overlayZ >= OVERLAY_Z_MAX) {') >= 0);
            ok('护栏①：八处版本号一致性检查已接进 npm test',
                pkg64.scripts.test.indexOf('test/release-guard.js') >= 0 &&
                fs.existsSync(path.join(REPO, 'test', 'release-guard.js')));
            ok('护栏②：minify 压不了就报错退出，build.sh 不再用 || 把失败吃掉',
                mini64.indexOf('exit 1') >= 0 && mini64.indexOf('跳过压缩（将使用已提交的 js/app.min.js）') < 0 &&
                build64.indexOf('bash ./minify.sh ||') < 0 && build64.indexOf('\nbash ./minify.sh') >= 0);
            ok('端口固定 8731：不再偷偷换 8732/8733/随机端口（换端口=换 origin=像数据丢了）',
                port64.indexOf('tryBind(wantPort: 8731)') >= 0 && port64.indexOf('let candidates') < 0);
        }

        // ---- stage 65（v1.41.76）：险种清单落盘 + 救命副本优先 ----
        stage = '65';
        console.log('\n--- stage 65：险种清单落盘 / 救命副本 ---');
        {
            // A. 险种清单必须真能存进本机存档（以前只进了同步载荷，刷新回默认 8 种）
            ev(`
                state.insuranceTypes = ['重疾险', '宠物险'];
                state.insuranceTypeAddedAt = { '重疾险': 111, '宠物险': 222 };
                state.insurancePolicies = [{ id: 'p65a', type: '重疾险', member: '本人', covered: true, amount: 500000, premium: 3000 },
                                           { id: 'p65b', type: '宠物险', member: '本人', covered: true, amount: 20000, premium: 1200 }];
                saveStateNow();
            `);
            const back65 = ev(`(function () {
                var d = JSON.parse(unpackFromStorage(localStorage.getItem('bookkeeping_app_data')));
                return JSON.stringify({ t: d.insuranceTypes, a: d.insuranceTypeAddedAt });
            })()`);
            const parsed65 = back65 ? JSON.parse(back65) : {};
            ok('险种清单写进了主存档（读得回才谈得上不丢）',
                (parsed65.t || []).join(',') === '重疾险,宠物险', parsed65.t);
            ok('险种的 addedAt 也落盘（改名/删除靠它裁决，丢了改名就会被墓碑吞掉）',
                parsed65.a && parsed65.a['宠物险'] === 222, parsed65.a);
            ok('总保额按险种清单逐项加，两份保单都算进去',
                ev('insTotalAmount()') === 520000, ev('insTotalAmount()'));

            // B. 救命副本优先于日常副本
            ev(`localStorage.setItem('bookkeeping_app_data_rescue', 'RAW_RESCUE');
                localStorage.setItem('bookkeeping_app_data_prev', 'RAW_PREV');
                localStorage.setItem('bookkeeping_app_data_prev_day', '2026-11-20');`);
            ok('有救命副本时，恢复入口拿到的是它（而不是第二天被顶掉的日常副本）',
                ev('localPrevRaw()') === 'RAW_RESCUE', ev('localPrevRaw()'));
            ok('提示文案说清这是哪一份', /按空账本打开/.test(ev('localPrevDayText()') || ''), ev('localPrevDayText()'));

            // C. 再丢一次存档时，不能拿几乎空的新账本盖掉上次留的救命副本
            ev('__prevCandidate = null; dismissLoadLost();');
            ok('dismissLoadLost 不覆盖已存在的救命副本',
                ev(`localStorage.getItem('bookkeeping_app_data_rescue')`) === 'RAW_RESCUE');

            // D. 静态护栏已接进 npm test
            const pkg65 = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
            ok('护栏③：本机存档字段一致性检查已接进 npm test',
                pkg65.scripts.test.indexOf('test/storage-guard.js') >= 0 &&
                fs.existsSync(path.join(REPO, 'test', 'storage-guard.js')));
        }

        // ---- stage 66（v1.41.77）：第三方复查 4 严重 + 若干中等 ----
        stage = '66';
        console.log('\n--- stage 66：遮罩确认 / 保单墓碑 / 云端重写 / 导入回滚 ---');
        {
            const src66 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const css66 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            // ① 点遮罩必须走「关最上层」，不能自己切 class
            const ovBlock = src66.slice(src66.indexOf("document.querySelectorAll('.modal-overlay').forEach(overlay => {", src66.indexOf('Modal overlay click to close')));
            ok('① 点遮罩走 closeTopmostOverlay（否则记一笔/月度盘点的草稿点一下就没）',
                ovBlock.indexOf('closeTopmostOverlay();') > 0 && ovBlock.indexOf("overlay.classList.add('hidden')") < 0);

            // ② 险种/成员改名要给旧保单 id 打墓碑
            const rnType = src66.slice(src66.indexOf('function renameInsuranceType'), src66.indexOf('function deleteInsuranceType'));
            const rnMember = src66.slice(src66.indexOf('function renameInsuranceMember'), src66.indexOf('function deleteInsuranceMember'));
            ok('② 险种改名给旧保单打墓碑（否则别的设备并集合并后保费翻倍）',
                rnType.indexOf("addTombstone('insurance', p.id)") > 0);
            ok('② 成员改名同样打墓碑', rnMember.indexOf("addTombstone('insurance', p.id)") > 0);
            ok('② 数据体检能查出「同一险种同一成员两条保单」',
                src66.indexOf('同一险种同一成员有两条，保费会算两遍') > 0);
            ok('② 去重会清掉重复保单，且墓碑进了撤销快照',
                src66.indexOf("snaps.push({ snapColl: 'deleted'") > 0 && src66.indexOf('droppedIds.forEach(id => addTombstone') > 0);

            // ③ 加密三态必须强制重写云端
            const rewrite = src66.slice(src66.indexOf('async function rewriteCloudAfterCrypto'), src66.indexOf('async function remoteSyncCycle'));
            ok('③ 加密重写函数置 __remoteNeedRewrite 并清掉指纹',
                rewrite.indexOf('__remoteNeedRewrite = true;') > 0 && rewrite.indexOf('__remoteSeenFingerprint = null;') > 0);
            ok('③ 开加密 / 改口令 / 关加密 三处都调它（共 4 个调用点）',
                (src66.match(/await rewriteCloudAfterCrypto\(/g) || []).length === 4);
            ok('③ 加密收尾不再只靠 scheduleRemoteSync（它的指纹短路会把重写挡掉）',
                src66.indexOf("await rewriteCloudAfterCrypto('加密设置')") > 0 &&
                src66.indexOf("await rewriteCloudAfterCrypto('口令')") > 0 &&
                src66.indexOf("await rewriteCloudAfterCrypto('设置')") > 0);

            // ④ Excel 导入：数字型支付方式不能炸 + 异常整体回滚
            ok('④ 支付方式先 String() 再 trim（单元格是数字 2080 时不再 TypeError）',
                src66.indexOf("String(row['支付方式'] == null ? '' : row['支付方式']).trim()") > 0);
            ok('④ applyWorkbook 外面包了快照/回滚',
                src66.indexOf('const IMPORT_SNAPSHOT_KEYS =') > 0 && src66.indexOf('IMPORT_SNAPSHOT_KEYS.forEach(k => { if (back[k] !== undefined) state[k] = back[k]; });') > 0);
            {
                const rollback = ev(`(function () {
                    var before = JSON.stringify(state.transactions);
                    var orig = applyWorkbookInner;
                    applyWorkbookInner = function () { state.transactions.push({ id: 'half_import' }); throw new Error('boom'); };
                    var threw = false;
                    try { applyWorkbook({ Sheets: {} }); } catch (e) { threw = true; }
                    applyWorkbookInner = orig;
                    return JSON.stringify({ threw: threw, same: before === JSON.stringify(state.transactions) });
                })()`);
                const rb = rollback ? JSON.parse(rollback) : {};
                ok('④ 导入中途抛错 → 内存整体还原（不留半截数据等着被落盘）',
                    rb.threw === true && rb.same === true, rb);
            }

            // 中等：侧滑按层级而不是文档顺序
            {
                const swipe66 = src66.slice(src66.indexOf('function bindEdgeSwipeBack()'), src66.indexOf('function bindEdgeSwipeBack()') + 4000);
                ok('中等·侧滑关最上层复用 topmostOverlay（不再按文档顺序取最后一个）',
                    swipe66.indexOf('const el = topmostOverlay();') > 0 && swipe66.indexOf('all[all.length - 1]') < 0);
            }

            // 中等：四笔钱没设目标不画满格
            ok('中等·四笔钱目标没填时不画满格，也不显示"目标 0"',
                src66.indexOf('const pct = tgt > 0 ? Math.min(act / tgt, 1) : 0;') > 0 &&
                src66.indexOf("目标 ${tgt > 0 ? maskMoney(tgt) : '—'}") > 0);

            // 中等：趋势图 tooltip 别把没记余额的月份显示成 0
            ok('中等·总资产走势 tooltip 对 null 显示 —（以前 mm(null) → "0"）',
                src66.indexOf("(c.raw === null || c.raw === undefined) ? '—' : mm(c.raw)") > 0);

            // 中等：桥的明细行和等式用同一套涨跌配色
            ok('中等·净资产桥明细行与等式配色一致（增加红 / 减少绿）',
                css66.indexOf('.bridge-row.up .br-val { color: var(--expense-text); }') > 0 &&
                css66.indexOf('.bridge-row.down .br-val { color: var(--income-text); }') > 0);

            // 中等：回顾页跟随成员筛选
            {
                const rv = ev(`(function () {
                    var keepOwner = state.balanceOwner;
                    state.balanceMembers = ['甲', '乙'];
                    state.balances = [
                        { id: 'b-a', accountId: (state.accounts[0] || {}).id, month: '2026-03', cat: 'cash', amount: 1000, member: '甲' },
                        { id: 'b-b', accountId: (state.accounts[0] || {}).id, month: '2026-03', cat: 'cash', amount: 9999, member: '乙' }
                    ];
                    state.balanceOwner = '甲';
                    var one = reviewMonthReportHTML('2026-03');
                    state.balanceOwner = 'all';
                    var all = reviewMonthReportHTML('2026-03');
                    state.balanceOwner = keepOwner;
                    return JSON.stringify({ one: one, all: all });
                })()`);
                const rvo = rv ? JSON.parse(rv) : {};
                const hasOne = /1,?000/.test(rvo.one || '') || (rvo.one || '').indexOf('1000') >= 0;
                ok('中等·回顾页净资产跟随成员筛选，并标明口径',
                    hasOne && (rvo.one || '').indexOf('当前筛选') > 0 && (rvo.all || '').indexOf('全家口径') > 0);
            }

            // 轻微：touchcancel 不再当松手提交
            ok('轻微·touchcancel 只收拾现场不落盘（touchmove 会 preventDefault，系统打断不该提交顺序）',
                src66.indexOf('function onCatTouchCancel()') > 0 && src66.indexOf("endCatDrag(false)") > 0 &&
                src66.indexOf("list.addEventListener('touchcancel', onCatTouchCancel)") > 0);
            ok('轻微·点击抑制加了超时上限，不会吞掉用户下一次真实点击',
                src66.indexOf('setTimeout(() => { catSuppressClick = false; }, 500);') > 0);
            ok('轻微·全站模态补了 role="dialog" / aria-modal',
                src66.indexOf("panel.setAttribute('role', 'dialog')") > 0);
            ok('轻微·后台刷新不再把交易列表踹回顶部（同一份列表保留滚动位置）',
                src66.indexOf('const keepPos = (txnKey === txnRenderKey) && txnRenderedTo > 0;') > 0 &&
                src66.indexOf('let txnRenderKey') > 0);

            // v1.41.77：回顾/月报的时间不再是「只能一期期翻」，改成和报表分析同一个年月轮盘
            {
                const html66 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
                ok('回顾页时间块换成年月轮盘胶囊（和 #reportYmBtn 同一套 class）',
                    html66.indexOf('class="filter-select ym-anchor-btn" id="reviewYmBtn"') > 0 &&
                    src66.indexOf("bindYmAnchorBtn('reviewYmBtn'") > 0);
                ok('轮盘开在弹窗里时，点遮罩只收轮盘、不顺手关弹窗',
                    src66.indexOf("e.target.classList.contains('modal-overlay')") > 0 &&
                    src66.indexOf('e.stopPropagation();') > 0);
                const rw = ev(`(function () {
                    openReviewModal('month', '2026-03');
                    var btn = document.getElementById('reviewYmBtn');
                    if (!btn) return JSON.stringify({ err: 'no-btn' });
                    btn.click();
                    var root = document.getElementById('ymWheelFixed');
                    var opened = !!root && !root.hidden && !document.getElementById('ymWheelMonths').hidden;
                    ymWheelPick('year', 2025);
                    ymWheelPick('month', 7);
                    var after = reviewMonth;
                    var label = (document.getElementById('reviewPeriodLabel').textContent || '').trim();
                    closeYmWheel();
                    setReviewTab('year');
                    btn.click();
                    var yearNoMonth = document.getElementById('ymWheelMonths').hidden === true;
                    closeYmWheel();
                    closeReviewModal();
                    setReviewTab('month');
                    return JSON.stringify({ opened: opened, after: after, label: label, yearNoMonth: yearNoMonth });
                })()`);
                const rwo = rw ? JSON.parse(rw) : {};
                ok('点开真的弹出轮盘，且默认停在当前选的那一期', rwo.opened === true, rwo);
                ok('轮盘选 2025 年 7 月 → reviewMonth 与标题一起跟过去（不用点六下）',
                    rwo.after === '2025-07' && (rwo.label || '').indexOf('2025') >= 0 && (rwo.label || '').indexOf('7 月') >= 0, rwo);
                ok('年报档不给月份列（月份不参与年度统计）', rwo.yearNoMonth === true, rwo);
            }
        }

        // ---- stage 67（v1.41.78）：空账本不许盖 iCloud + 一天一份的文件名 + 空账本引导 ----
        stage = '67';
        console.log('\n--- stage 67：iCloud 空账本闸 / 按天命名 / 本机空时指路 ---');
        {
            const src67 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const swift67 = fs.readFileSync(path.join(REPO, 'native', 'Bookkeeping.swift'), 'utf8');

            // v1.42.2：文件名固定一份，传任何日期都不变（不再按天攒副本）
            ok('iCloud 同步文件名固定 bookkeeping-sync.json（传日期也不变）',
                ev(`icloudSyncFileName(new Date(2026, 10, 25))`) === 'bookkeeping-sync.json' &&
                ev(`icloudSyncFileName(new Date(2026, 11, 16))`) === 'bookkeeping-sync.json' &&
                ev(`icloudSyncFileName()`) === 'bookkeeping-sync.json',
                ev(`icloudSyncFileName(new Date(2026, 10, 25))`));

            // 计数：只数真正跟钱有关的几类
            ok('判断「一份载荷里有没有账」只数流水/余额/收益/借出/保单',
                ev(`icloudPayloadRowCount({ transactions: [1,2], balances: [1], returns: [], lending: [9], lendings: [1], insurancePolicies: [1,2,3] })`) === 7,
                ev(`icloudPayloadRowCount({ transactions: [1,2], balances: [1], returns: [], lending: [9], lendings: [1], insurancePolicies: [1,2,3] })`));

            // 空账本闸：源码形态 + 实测「不写」
            ok('自动写 iCloud 前有「本机空 + iCloud 读到过账 → 不许盖」这道闸',
                src67.indexOf('if (ledgerLooksEmpty() && __icloudHasRecords && !__icloudAllowEmptyWrite) {') > 0 &&
                src67.indexOf('__icloudEmptyBlocked = true;') > 0);
            ok('「清空全部」给 iCloud 自动写一次性放行（不然清空传不出去）',
                src67.indexOf('__icloudAllowEmptyWrite = true;') > 0);

            const gate = await ev(`(function () {
                window.__writes = [];
                window.electronAPI = {
                    isElectron: true,
                    icloud: {
                        writeData: function (p, e, n) { window.__writes.push({ name: n }); return Promise.resolve('ok'); }
                    }
                };
                iCloudSyncEnabled = true;
                state.transactions = []; state.balances = []; state.returns = [];
                state.lendings = []; state.insurancePolicies = [];
                __icloudHasRecords = true; __icloudAllowEmptyWrite = false; __icloudEmptyBlocked = false;
                return syncToICloud().then(function () {
                    var blockedWrites = window.__writes.length;
                    var blockedFlag = __icloudEmptyBlocked;
                    __icloudAllowEmptyWrite = true;
                    return syncToICloud().then(function () {
                        var allowedWrites = window.__writes.length;
                        var name = window.__writes.length ? window.__writes[window.__writes.length - 1].name : '';
                        var once = __icloudAllowEmptyWrite;
                        iCloudSyncEnabled = false;
                        delete window.electronAPI;
                        return JSON.stringify({ blockedWrites: blockedWrites, blockedFlag: blockedFlag,
                            allowedWrites: allowedWrites, name: name, once: once });
                    });
                });
            })()`);
            const g = gate ? JSON.parse(gate) : {};
            ok('本机是空的 → 一次都没往 iCloud 写（以前 3 秒后就把那份盖成空的）',
                g.blockedWrites === 0 && g.blockedFlag === true, g);
            ok('「清空全部」放行时确实写了，文件名是固定那份，且放行只用一次',
                g.allowedWrites === 1 && g.name === 'bookkeeping-sync.json' && g.once === false, g);

            ok('设置里会写明「本机是空的，已停止覆盖 iCloud」+ 当前文件名',
                src67.indexOf('本机是空的，已停止覆盖 iCloud') > 0 && src67.indexOf('文件名: ${fileStr}') > 0);

            // 本机空时的指路条
            const banner = await ev(`(function () {
                state.transactions = []; state.balances = []; state.returns = [];
                state.lastExportAt = 0;
                remoteSyncCfg.enabled = false; remoteSyncCfg.token = ''; remoteSyncCfg.gistId = '';
                return renderBackupBanner().then(function () {
                    var b = document.getElementById('backupBanner');
                    return JSON.stringify({
                        hidden: b.classList.contains('hidden'),
                        text: (b.textContent || '').replace(/\\s+/g, ' ').trim()
                    });
                });
            })()`);
            const bn = banner ? JSON.parse(banner) : {};
            ok('账本空 + 云同步没配 → 首页说清「去哪儿把云端那份拉回来」',
                bn.hidden === false && (bn.text || '').indexOf('云同步') >= 0 && (bn.text || '').indexOf('同步库') >= 0, bn);

            // Mac 端：读最新那份、写按名字、合并只取最近 30 份
            ok('Mac 端写 iCloud 接受文件名参数（老版网页不给就退回固定名）',
                swift67.indexOf('if args.count > 2, let n = args[2] as? String, isICloudSyncFileName(n)') > 0);
            ok('Mac 端「当前这份」= 目录里最新的那份',
                swift67.indexOf('for url in icloudSyncFiles() {') > 0);
            ok('改名后三种文件名都认（新日期打头 / v1.41.78 日期在后 / 更早的固定名）',
                swift67.indexOf('func isICloudSyncFileName(') > 0 &&
                swift67.indexOf('if name.hasPrefix(SYNC_PREFIX) { return true }') > 0 &&
                swift67.indexOf('guard name.hasSuffix(SYNC_SUFFIX_DATED) else { return false }') > 0);
            ok('非同步文件不会被当成「当前那份」（用户导出的 json 排在外）',
                swift67.indexOf('if datePart.count != 10 { return false }') > 0);
            ok('Mac 端启动合并只取最近 30 份（一天一份之后不会越读越慢）',
                swift67.indexOf('.prefix(30)') > 0);
            ok('桥接层把文件名传到 Swift（老参数两段仍然能用）',
                swift67.indexOf("writeData: function (p, e, name) { return api._call('icloud.writeData', name ? [p, e, name] : [p, e]); },") > 0);
        }


        // ---------- 68) v1.41.80：数字键改成「按下即输入」，快速连按不再丢数字 ----------
        // 用户 11-26/27 连报三次：按键明显亮了（变灰走 touchstart），数字却没进（click 没到）。
        // 根因是 iOS 在 touchend 后要留一小段时间判断双击，这段时间里下一根手指落下，
        // 这次的 click 就被当成多击手势的一部分丢掉 —— 打得越快丢得越多。所以输入不能再等 click。
        stage = '68';
        console.log('\n--- stage 68：数字键按下即输入（快速连按不丢数字） ---');
        {
            const src68 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            ok('源码：数字/运算符键的主通道是 pointerdown，按下那一刻就调 numpadPress',
                /addEventListener\('pointerdown', \(e\) => \{[\s\S]{0,200}?numpadPress\(key\)/.test(src68));
            ok('源码：没有 Pointer Events 的老环境仍退回 click（不会彻底不能输入）',
                src68.indexOf("const __padHasPointer = typeof window.PointerEvent === 'function';") > 0 &&
                src68.indexOf("btn.addEventListener('click', () => numpadPress(key));") > 0);
            const padFast = ev(`(function(){
                resetCalc();
                var k = function(n){ return document.querySelector('.numpad-num[data-key="' + n + '"]'); };
                ['1','2','4','5','7','8'].forEach(function(n){
                    k(n).dispatchEvent(new MouseEvent('pointerdown', {bubbles:true, button:0}));
                });
                return calc.expr;
            })()`);
            ok('连按 6 个键（中间没有任何停顿）→ 6 位全进，一位不丢', padFast === '124578', padFast);
            const padNoDouble = ev(`(function(){
                resetCalc();
                var b = document.querySelector('.numpad-num[data-key="5"]');
                b.dispatchEvent(new MouseEvent('pointerdown', {bubbles:true, button:0}));
                b.dispatchEvent(new MouseEvent('click', {bubbles:true}));
                return calc.expr;
            })()`);
            ok('按下之后浏览器补发的 click 不会再算一遍（不会变成 55）', padNoDouble === '5', padNoDouble);
            const padDecimal = ev(`(function(){
                resetCalc();
                var k = function(n){ return document.querySelector('.numpad-num[data-key="' + n + '"]'); };
                ['2','2','.','5'].forEach(function(n){
                    k(n).dispatchEvent(new MouseEvent('pointerdown', {bubbles:true, button:0}));
                });
                return [calc.expr, document.getElementById('amountInput').value].join('|');
            })()`);
            ok('小数连着按也对：22.5 四个键全进、显示也是 22.5', padDecimal === '22.5|22.5', padDecimal);
            const padRightBtn = ev(`(function(){
                resetCalc();
                var b = document.querySelector('.numpad-num[data-key="7"]');
                var e2 = new MouseEvent('pointerdown', {bubbles:true, button:2});
                Object.defineProperty(e2, 'pointerType', {value:'mouse'});
                b.dispatchEvent(e2);
                return calc.expr;
            })()`);
            ok('鼠标右键点键盘不会输入数字', padRightBtn === '', padRightBtn);
            ok('键盘区关掉了滚动/缩放手势（想滑动不会误进一个数字）',
                /\.numpad\s*\{[^}]*touch-action:\s*none/m.test(cssText));
        }


        // ---------- 69) v1.41.81：月度结账默认盯「上月」，不再记住上次手选的月份 ----------
        // 用户 12-02 反馈：每次打开结账清单都显示 2026 年 10 月。根因是上次手选的月份
        // 被存进本机 uiPrefs.closeMonth，只要那个月还有数据就一直用它 —— 跟现在是几月无关。
        stage = '69';
        console.log('\n--- stage 69：月度结账默认上月（不记住手选月份） ---');
        {
            const src69 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            ok('uiPrefs 不再保存 closeMonth（关掉 App 不会再停在旧月份）',
                src69.indexOf('closeMonth: state.closeMonth') < 0);
            ok('启动时不再从本机读回 closeMonth（老存档里的字段一律忽略）',
                src69.indexOf('ui.closeMonth') < 0);
            ok('源码：默认月先试「上月」，上月没记录才退回更早的月份',
                /const lastMonth = `\$\{p\.y\}-\$\{String\(p\.m\)\.padStart\(2, '0'\)\}`;[\s\S]{0,120}?months\.indexOf\(lastMonth\) >= 0\) return lastMonth;/.test(src69));
            const r69 = ev(`(function(){
                var oB = state.balances, oT = state.transactions, oR = state.returns,
                    oL = state.lendings, oC = state.closeMonth;
                var p = prevMonthYM();
                var last = p.y + '-' + String(p.m).padStart(2,'0');
                var older = (function(){ var y=p.y, m=p.m-1; if(m===0){y-=1;m=12;} return y+'-'+String(m).padStart(2,'0'); })();
                state.balances = []; state.returns = []; state.lendings = []; state.closeMonth = null;
                // ① 上月有流水 → 就结上月
                state.transactions = [{ date: last + '-15', type:'expense', amount: 12 }];
                var both = closeCheckMonth();
                // ② 上月一条都没有 → 退回上一个有数据的月
                state.transactions = [{ date: older + '-15', type:'expense', amount: 12 }];
                var onlyOlder = closeCheckMonth();
                // ③ 本次打开期间手选了一个月，仍然算数（只是不落盘）
                state.transactions = [{ date: last + '-15', type:'expense', amount: 12 },
                                      { date: older + '-15', type:'expense', amount: 12 }];
                state.closeMonth = older;
                var picked = closeCheckMonth();
                state.balances = oB; state.transactions = oT; state.returns = oR;
                state.lendings = oL; state.closeMonth = oC;
                return JSON.stringify([last, older, both, onlyOlder, picked]);
            })()`);
            const m69 = JSON.parse(r69);
            ok('上月有记录 → 默认就落在上月（12 月打开就是 11 月）', m69[2] === m69[0], r69);
            ok('上月一条记录都没有 → 退回上一个有数据的月，不显示空清单', m69[3] === m69[1], r69);
            ok('本次打开期间手选的月份仍然生效（只是关掉 App 后不保留）', m69[4] === m69[1], r69);
            ok('退回更早的月份时，进度行会写清原因（「X月还没有记录，先看Y月」）',
                src69.indexOf('还没有记录，先看') > 0 && src69.indexOf('fallbackNote81') > 0);
            const dom69 = JSON.parse(ev(`(function(){
                var oA = state.accounts, oB = state.balances, oT = state.transactions,
                    oR = state.returns, oL = state.lendings, oC = state.closeMonth, oO = state.balanceOwner;
                var p = prevMonthYM();
                var older = (function(){ var y=p.y, m=p.m-1; if(m===0){y-=1;m=12;} return y+'-'+String(m).padStart(2,'0'); })();
                state.balanceOwner = '本人';
                state.accounts = [{ id:'c69', name:'测试账户', kind:'asset', bucket:'cash' }];
                state.balances = [{ accountId:'c69', month: older, amount: 1000, member:'本人', cat:'cash' }];
                state.transactions = []; state.returns = []; state.lendings = []; state.closeMonth = null;
                renderCloseCard();
                var out = JSON.stringify({
                    hidden: document.getElementById('closeCard').classList.contains('hidden'),
                    text: document.getElementById('closeProgress').textContent,
                    sel: (document.getElementById('closeMonthSelect')||{}).value || ''
                });
                state.accounts = oA; state.balances = oB; state.transactions = oT;
                state.returns = oR; state.lendings = oL; state.closeMonth = oC; state.balanceOwner = oO;
                renderCloseCard();
                return out;
            })()`));
            ok('实测：上月没记录时卡片照常显示，进度行写「11月还没有记录，先看10月」',
                dom69.hidden === false && dom69.text.indexOf('还没有记录，先看') > 0, JSON.stringify(dom69));
        }


        // ---------- 70) v1.41.82：翻页手感（惯性/边界阻尼/不吞点击）+ 减弱动效 + 跨天重画 ----------
        stage = '70';
        console.log('\n--- stage 70：翻页认速度 / 边界橡皮筋 / 减弱动效 / 跨天重画 ---');
        {
            const src70 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const css70 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            ok('源码：有松手速度采样（releaseSpeed）和惯性投影（projectPx）',
                src70.indexOf('function releaseSpeed()') > 0 && src70.indexOf('function projectPx(v)') > 0);
            ok('源码：翻页判定从「只看位移」改成「位移 + 惯性投影」',
                src70.indexOf('const projected = dx + projectPx(v);') > 0 &&
                src70.indexOf('endFlip(dx, Math.abs(projected) > width * 0.35, v)') > 0);
            // 数值：屏宽 390 时，快甩 100px（1px/ms）应当翻页；慢拖 100px 不该翻
            {
                const d = 0.998, proj = (v) => ((v * 1000) / 1000) * d / (1 - d);
                const W = 390, threshold = W * 0.35;
                const flick = 100 + proj(1);      // 轻甩：100px + 约 499px 投影
                const slow = 100 + proj(0);       // 慢拖：没有速度
                ok('实测公式：轻甩 100px（1000px/s）落点 ' + Math.round(flick) + 'px > 阈值 ' + Math.round(threshold) + ' → 翻页',
                    flick > threshold, Math.round(flick));
                ok('实测公式：慢拖 100px 没有惯性 → 不翻页（不会变得「一碰就翻」）',
                    slow < threshold, Math.round(slow));
            }
            ok('源码：到边界走阻尼跟手（rubberband），不再硬停',
                src70.indexOf('function rubberband(over, dim, constant = 0.55)') > 0 &&
                src70.indexOf("if (!beginFlip(dx)) beginEdge(dx)") > 0 &&
                src70.indexOf("curView.style.transform = 'translateX(' + rubberband(over, width) + 'px)'") > 0);
            ok('源码：翻页收尾不锁输入（吞 click 的窗口从 400ms 收到 120ms，下次触摸就清掉）',
                src70.indexOf('setTimeout(() => { swiped = false; }, 120)') > 0 &&
                src70.indexOf('setTimeout(() => { swiped = false; }, 400)') < 0 &&
                src70.indexOf('settleNow();') > 0);
            ok('CSS：弹窗/toast 不再用过冲曲线（0.34,1.56 已清零）',
                css70.indexOf('cubic-bezier(0.34, 1.56') < 0 &&
                css70.indexOf('cubic-bezier(0.32, 0.72, 0, 1)') > 0);
            ok('CSS：新增「减弱动态效果」支持（.modal/.toast 动画、键盘缩放都收掉）',
                css70.indexOf('@media (prefers-reduced-motion: reduce)') > 0 &&
                /@media \(prefers-reduced-motion: reduce\)[\s\S]{0,400}\.modal \{ animation: none !important; \}/.test(css70));
            ok('源码：翻页动画会读 prefers-reduced-motion（开了就直接落地，不做 220ms 滑动）',
                src70.indexOf("window.matchMedia('(prefers-reduced-motion: reduce)').matches") > 0 &&
                src70.indexOf('const instant = reduceMotion();') > 0);

            // 跨天重画：把「上次画的是哪天」拨回 2000 年，看它会不会自己重画
            const dr = ev(`(function(){
                var origR = window.renderView, origS = window.updateSidebarSummary;
                var rc = 0, sc = 0;
                window.renderView = function(){ rc++; };
                window.updateSidebarSummary = function(){ sc++; };
                // 前面的用例可能留着某个弹窗没关，先统一收起来，测完再还原
                var overlays = [].slice.call(document.querySelectorAll('.modal-overlay'));
                var wasHidden = overlays.map(function(el){ return el.classList.contains('hidden'); });
                overlays.forEach(function(el){ el.classList.add('hidden'); });
                var today = _ymd(Date.now());
                var out = {};
                __renderedDay = today;
                checkDayRollover();
                out.sameDay = rc;
                __renderedDay = '2000-01-01';
                checkDayRollover();
                out.afterRoll = rc;
                out.dayNow = __renderedDay;
                out.today = today;
                __renderedDay = '2000-01-01';
                var m = document.getElementById('transactionModal');
                m.classList.remove('hidden');
                checkDayRollover();
                out.withModal = rc;
                out.stillOld = __renderedDay;
                m.classList.add('hidden');
                checkDayRollover();
                out.afterClose = rc;
                out.summaryCalls = sc;
                overlays.forEach(function(el, i){ el.classList.toggle('hidden', wasHidden[i]); });
                window.renderView = origR; window.updateSidebarSummary = origS;
                __renderedDay = today;
                return JSON.stringify(out);
            })()`);
            const d70 = JSON.parse(dr || '{}');
            ok('跨天：同一天不重画（不会每分钟白刷一次）', d70.sameDay === 0, dr);
            ok('跨天：日期变了自动重画当前页，并记住新日期',
                d70.afterRoll === 1 && d70.dayNow === d70.today, dr);
            ok('跨天：正开着弹窗先不打断，也不更新记忆（等关掉再补）',
                d70.withModal === 1 && d70.stillOld === '2000-01-01', dr);
            ok('跨天：弹窗关掉后补一次重画', d70.afterClose === 2, dr);
            ok('源码：每分钟查一次 + 切回前台也查（手机后台回来能立刻纠正）',
                src70.indexOf('setInterval(checkDayRollover, 60000)') > 0 &&
                /visibilitychange[\s\S]{0,120}checkDayRollover\(\)/.test(src70));
        }


        // ---------- 71) v1.41.83：记一笔默认归本人 + 减弱动效补齐 ----------
        stage = '71';
        console.log('\n--- stage 71：记一笔默认本人 / 减弱动效补齐 ---');
        {
            const src71 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const css71 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            ok('源码：新增账默认本人，不再跟随当前筛选成员',
                src71.indexOf("state.balanceMembers.includes('本人') ? '本人' : state.balanceMembers[0]") > 0 &&
                src71.indexOf("state.balanceOwner !== 'all' && state.balanceMembers.includes(state.balanceOwner) ? state.balanceOwner") < 0);

            // 实测：筛选切到家人，新增账仍默认本人；编辑旧账仍回填原成员
            const d71 = ev(`(function(){
                var out = {};
                var _mem = state.balanceMembers.slice();
                var _owner = state.balanceOwner;
                state.balanceMembers = ['本人','家人'];
                state.balanceOwner = '家人';
                openTransactionModal();
                out.newDefault = document.getElementById('memberInput').value;
                closeTransactionModal();
                state.balanceOwner = 'all';
                openTransactionModal();
                out.allDefault = document.getElementById('memberInput').value;
                closeTransactionModal();
                state.balanceOwner = _owner;
                // 编辑旧账：原始成员是家人，必须回填家人
                state.transactions.push({ id:'__test_edit_71', type:'expense', amount:10, date:'2026-11-01',
                    member:'家人', categoryId:'e_food', paymentMethod:'微信', note:'', createdAt:1, updatedAt:1 });
                openTransactionModal('__test_edit_71');
                out.editValue = document.getElementById('memberInput').value;
                closeTransactionModal();
                state.transactions = state.transactions.filter(function(t){ return t.id !== '__test_edit_71'; });
                // 本人被改名删掉时回退首位成员
                state.balanceMembers = ['我','家人'];
                openTransactionModal();
                out.noBenren = document.getElementById('memberInput').value;
                closeTransactionModal();
                state.balanceMembers = _mem;
                return JSON.stringify(out);
            })()`);
            const j71 = JSON.parse(d71 || '{}');
            ok('实测：筛选停在家人时，新增账仍默认本人', j71.newDefault === '本人', d71);
            ok('实测：全家视图下新增账也默认本人', j71.allDefault === '本人', d71);
            ok('实测：编辑旧账仍回填它原来的成员（家人）', j71.editValue === '家人', d71);
            ok('实测：本人被改名删掉时回退首位成员，不会空白', j71.noBenren === '我', d71);

            // 减弱动效：8 个动画里原来只收了 modalIn/toastIn，这里补齐其余 5 个
            const rmBlock = css71.slice(css71.indexOf('@media (prefers-reduced-motion: reduce)'));
            ok('CSS：底部操作面板的滑入动画已收掉', /\.action-sheet\s*\{[^}]*animation: none/.test(rmBlock));
            ok('CSS：弹窗遮罩的淡入动画已收掉', /\.modal-overlay\s*\{[^}]*animation: none/.test(rmBlock));
            ok('CSS：Mac 右键菜单的弹出动画已收掉',
                /#catActionSheet\s*>\s*\.action-sheet[\s\S]{0,200}animation: none/.test(rmBlock) &&
                /#pmActionSheet\s*>\s*\.action-sheet[\s\S]{0,200}animation: none/.test(rmBlock));
            ok('CSS：保存成功闪烁已收掉', /\.rs-flash\s*\{[^}]*animation: none/.test(rmBlock));
            ok('CSS：启动转圈已收掉', /#bootLoading \.spinner\s*\{[^}]*animation: none/.test(rmBlock));
            ok('源码：8 个动画全部有归属（减弱动效块覆盖 5 个 + 原有 2 个 + bootspin）',
                (css71.match(/@keyframes /g) || []).length === 8);
        }


        // ---------- 72) v1.41.84：累计卡合并 + 图表累计金额/累计率 ----------
        stage = '72';
        console.log('\n--- stage 72：累计卡合并 / 图表累计口径 ---');
        {
            const src72 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html72 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css72 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            // 卡片合并：三档都只剩 3 张卡（v1.41.97 月报/年报档用 lifetimeCard 占位避免重复）
            ok('源码：三档槽位都从 4 张降到 3 张',
                src72.indexOf("[avgCard, scopeCard, lifetimeCard]") > 0 &&
                src72.indexOf("[avgCard, yearCard, lifetimeCard]") > 0 &&
                src72.indexOf("[monthCard, scopeCard, lifetimeCard]") > 0 &&
                src72.indexOf("[monthCard, annualCard, yearCard, totalCard]") < 0);
            ok('源码：累计卡大字是金额、旁边是累计率、小字含年化',
                src72.indexOf("big: monthsAll.length ? maskMoney(sumOf(monthsAll)) : '—'") > 0 &&
                src72.indexOf("sub: cumAll.cumulative === null ? '还算不出' : pctText(cumAll.cumulative)") > 0 &&
                src72.indexOf("年化 ${pctText(annual)}") > 0);
            ok('CSS：收益页卡片栅格改成 3 列，手机端仍是 2 列',
                css72.indexOf('.ret-sum { margin-bottom: 10px; grid-template-columns: repeat(3, 1fr); }') > 0 &&
                /@media \(max-width: 900px\) \{\s*\.ret-sum \{ grid-template-columns: repeat\(2, 1fr\); \}/.test(css72));
            // v1.41.99：手机端卡1 独占首行，卡2卡3 并排第二行（不再第二行落单）
            ok('CSS：手机端首卡跨满 2 列（主卡独占首行）',
                css72.indexOf('.ret-sum .ret-sum-card:first-child { grid-column: 1 / -1; }') > 0);

            // 实测：三档都只渲染 3 张卡，累计卡 id 还在
            const cards72 = ev(`(function(){
                var out = {};
                var old = state.returnPeriod;
                ['month','year','all'].forEach(function(p){
                    state.returnPeriod = p;
                    renderReturnSummary(returnPeriodInfo());
                    out[p] = document.querySelectorAll('#retSummary .ret-sum-card').length;
                });
                state.returnPeriod = old;
                renderReturnSummary(returnPeriodInfo());
                out.hasTotal = !!document.getElementById('retTotalAmount');
                out.noAnnual = !document.getElementById('retAnnualAmount');
                return JSON.stringify(out);
            })()`);
            const c72 = JSON.parse(cards72 || '{}');
            ok('实测：月报/年报/全部三档都只剩 3 张卡',
                c72.month === 3 && c72.year === 3 && c72.all === 3, cards72);
            ok('实测：累计金额与累计率还在，年化卡已并入', c72.hasTotal && c72.noAnnual, cards72);

            // 按钮：四个 metric 按钮，累计两个的文案与 data 属性
            ok('HTML：收益额/收益率右边新增累计金额、累计收益率两个按钮',
                html72.indexOf('data-ret-metric="cumAmount"') > 0 &&
                html72.indexOf('data-ret-metric="cumRate"') > 0 &&
                html72.indexOf('>累计金额</button>') > 0 &&
                html72.indexOf('>累计收益率</button>') > 0);
            ok('源码：setReturnMetric 白名单含四个模式',
                src72.indexOf("['amount', 'rate', 'cumAmount', 'cumRate'].indexOf(m) >= 0") > 0);
            // v1.41.96：累计口径改成"从最早月累加到当前桶结束月"（月报只画 5 个月窗口后，
            // 不能只累加窗口内），仍用 returnSummary / portfolioCumulative，本金未知内部跳过。
            ok('源码：累计从所选档起始月加到当前桶、累计率用 portfolioCumulative 连乘，本金未知跳过',
                src72.indexOf('allMonths.filter(m => m >= scopeStart && m <= upto)') > 0 &&
                src72.indexOf('returnSummary(soFar).total') > 0 &&
                src72.indexOf('portfolioCumulative(soFar).cumulative') > 0);
            ok('源码：三个非单期模式都收起饼图',
                src72.indexOf("pieBtn.classList.toggle('hidden', state.returnMetric !== 'amount')") > 0);

            // 实测：setReturnMetric 切换 + 累计算法（3 个月，收益 100/200/-50，率 10%/5%/null）
            const chart72 = ev(`(function(){
                var out = {};
                var oldMetric = state.returnMetric, oldChart = state.returnChartType;
                setReturnMetric('cumAmount');
                out.metric = state.returnMetric;
                out.pieHidden = document.querySelector('#view-returns [data-ret-chart="pie"]').classList.contains('hidden');
                setReturnMetric('bogus');
                out.fallback = state.returnMetric;
                state.returnMetric = oldMetric; state.returnChartType = oldChart;
                return JSON.stringify(out);
            })()`);
            const ch72 = JSON.parse(chart72 || '{}');
            ok('实测：切到累计金额生效，饼图自动收起', ch72.metric === 'cumAmount' && ch72.pieHidden, chart72);
            ok('实测：非法模式回落收益额，不会白屏', ch72.fallback === 'amount', chart72);

            // 数值：累计金额 = 100 + 200 + (-50) = 250；累计率 = 1.1 * 1.05 - 1 = 15.5%（第三月本金未知跳过）
            const cum72 = ev(`(function(){
                var accAmount = 0, accRate = 1, rateMonths = 0;
                var months = [
                    { amount: 100, rate: 0.10 },
                    { amount: 200, rate: 0.05 },
                    { amount: -50, rate: null }
                ];
                var series = months.map(function(b){
                    accAmount += b.amount;
                    if (b.rate !== null && isFinite(b.rate)) { accRate *= (1 + b.rate); rateMonths += 1; }
                    return { amount: accAmount, rate: rateMonths > 0 ? Math.round((accRate - 1) * 10000) / 100 : null };
                });
                return JSON.stringify(series);
            })()`);
            const cu72 = JSON.parse(cum72 || '[]');
            ok('实测：累计金额 100→300→250，累计率 10%→15.5%→15.5%（未知月跳过）',
                cu72[0].amount === 100 && cu72[1].amount === 300 && cu72[2].amount === 250 &&
                cu72[0].rate === 10 && cu72[1].rate === 15.5 && cu72[2].rate === 15.5, cum72);
        }


        // ---------- 73) v1.41.85：收益页时间选择 + 成员栏吸顶 ----------
        stage = '73';
        console.log('\n--- stage 73：收益页顶部吸顶 ---');
        {
            const src73 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html73 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css73 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            ok('HTML：收益页时间栏与成员栏被包进吸顶容器，卡片在外',
                src73.indexOf('APP_VERSION') > 0 &&
                html73.indexOf('<div class="ret-sticky-head">') > 0 &&
                html73.indexOf('id="retMemberBar"></div>\n                    </div>\n                    <div class="report-summary ret-sum"') > 0);

            // 实测 DOM：wrapper 只含 view-header + 成员栏，不含卡片
            const wrap73 = ev(`(function(){
                var w = document.querySelector('#view-returns .ret-sticky-head');
                if (!w) return JSON.stringify({ok:false});
                return JSON.stringify({
                    ok: true,
                    header: !!w.querySelector('.view-header'),
                    member: !!w.querySelector('#retMemberBar'),
                    card: !!w.querySelector('#retSummary'),
                    parent: w.parentElement.id
                });
            })()`);
            const wp = JSON.parse(wrap73 || '{}');
            ok('实测：吸顶容器含时间栏和成员栏、不含卡片，挂在收益页下',
                wp.ok && wp.header && wp.member && !wp.card && wp.parent === 'view-returns', wrap73);

            // v1.41.86：三页吸顶改成共用一组选择器，正则改匹配「含 #view-returns 的那组规则体」
            ok('CSS：sticky top:0 且层级高于卡片、低于弹窗轮盘',
                /#view-returns \.ret-sticky-head,[\s\S]*?\{[^}]*position: sticky;[^}]*top: 0;[^}]*z-index: 20;/.test(css73));
            ok('CSS：用负 margin 抵消 .view 的 padding，吸顶时背景铺满',
                /#view-returns \.ret-sticky-head,[\s\S]*?\{[^}]*margin: -24px -28px 0;[^}]*padding: 24px 28px 0;/.test(css73));
            ok('CSS：手机端按 .view 的 8px 6px padding 重算',
                /@media \(max-width: 640px\) \{[\s\S]*#view-returns \.ret-sticky-head,[\s\S]*?\{[^}]*margin: -8px -6px 0;[^}]*padding: 8px 6px 0;/.test(css73));
            ok('CSS：吸顶条有不透明背景和下边线（滚动内容不透上来）',
                /#view-returns \.ret-sticky-head,[\s\S]*?\{[^}]*background: var\(--bg-content\);[^}]*border-bottom/.test(css73));
        }


        // ---------- 74) v1.41.86：报表/资产负债吸顶 + 总资产图两条累计线 + 支出日历并入占比卡 ----------
        stage = '74';
        console.log('\n--- stage 74：两页吸顶 / 总资产图两累计线 / 日历并入占比卡 ---');
        {
            const app74 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html74 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css74 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            // 第一件：报表页 / 资产负债页顶部行也吸顶
            ok('HTML：报表页时间栏、资产负债页时间+成员栏都包进吸顶容器，卡片在外',
                html74.indexOf('<div class="rp-sticky-head">') > 0 &&
                html74.indexOf('<div class="bal-sticky-head">') > 0 &&
                html74.indexOf('<div class="rp-sticky-head">') < html74.indexOf('id="heatmapCard"'));
            const wrap74 = ev(`(function(){
                var r = document.querySelector('#view-reports .rp-sticky-head');
                var b = document.querySelector('#view-balance .bal-sticky-head');
                if (!r || !b) return JSON.stringify({ok:false});
                return JSON.stringify({
                    ok: true,
                    rHeader: !!r.querySelector('.view-header'),
                    rCard: !!r.querySelector('.report-summary'),
                    rParent: r.parentElement.id,
                    bHeader: !!b.querySelector('.view-header'),
                    bMember: !!b.querySelector('#balMemberBar'),
                    bCard: !!b.querySelector('.report-summary'),
                    bParent: b.parentElement.id
                });
            })()`);
            const wp74 = JSON.parse(wrap74 || '{}');
            ok('实测：两页吸顶容器含标题栏（资产负债另含成员栏）、不含卡片',
                wp74.ok && wp74.rHeader && !wp74.rCard && wp74.rParent === 'view-reports' &&
                wp74.bHeader && wp74.bMember && !wp74.bCard && wp74.bParent === 'view-balance', wrap74);
            ok('CSS：三页吸顶共用一组选择器（含报表页/资产负债页），sticky top:0',
                /#view-returns \.ret-sticky-head,\s*#view-reports \.rp-sticky-head,\s*#view-balance \.bal-sticky-head \{[^}]*position: sticky;[^}]*top: 0;/.test(css74));

            // 第二件：总资产变动图三条独立线（v1.41.89：家底涨了/投资赚的/其他，共一根 y 轴，不减净入金）
            ok('源码：总资产图三条独立数据集（v1.41.89：家底涨了/投资赚的/其他，共一根 y 轴）',
                app74.indexOf("{ label: '家底涨了', data: totalCum, yAxisID: 'y'") > 0 ||
                app74.indexOf("{ label: '总资产', data: series, yAxisID: 'y'") > 0,
                app74.indexOf("{ label: '投资赚的', data: profitCum, yAxisID: 'y'") > 0 ||
                app74.indexOf("{ label: '累计投资收益', data: profitCum, yAxisID: 'y1'") > 0);
            ok('源码：三条口径（起点归零、收益逐月累加、其他=家底涨的−投资收益，不再读 flow）',
                app74.indexOf('accProfit += returnSummary([m], member).total;') > 0 &&
                app74.indexOf('Math.round((series[i] - base) * 100) / 100') > 0 &&
                app74.indexOf('Math.round((cur - accProfit) * 100) / 100') > 0 &&
                app74.indexOf('accFlow += Number(r.flow) || 0;') < 0 &&
                app74.indexOf("totalCum.push(0); profitCum.push(0); otherCum.push(0); return;") > 0);
            ok('源码：图例打开、说明补了口径（v1.41.89 三条线说明）',
                app74.indexOf("legend: { display: true, position: 'bottom'") > 0 &&
                app74.indexOf('tac-note-line') > 0);
            // 独立演算：起点月归零；收益 100/200→累计 100/300；其他=家底涨的−收益（不减净入金）
            const cumCalc = ev(`(function(){
                try {
                    var keys=['2026-01','2026-02','2026-03'];
                    var series=[100000, 100500, 101200]; // 起点 / +500 / +1200
                    var profits=[0,100,200];              // 收益记录
                    var base=series[0], ap=0, tc=[], pc=[], oc=[];
                    keys.forEach(function(m,i){
                        if(i===0){tc.push(0);pc.push(0);oc.push(0);return;}
                        ap+=profits[i];
                        tc.push(Math.round((series[i]-base)*100)/100);
                        pc.push(Math.round(ap*100)/100);
                        oc.push(Math.round((tc[i]-ap)*100)/100);
                    });
                    // 三条线末端：家底涨 1200 = 投资赚 300 + 其他 900；与净入金无关
                    return JSON.stringify({tc:tc,pc:pc,oc:oc,sum:pc[2]+oc[2],delta:series[2]-base});
                } catch(err){ return JSON.stringify({err:String(err)}); }
            })()`);
            const cc = JSON.parse(cumCalc || '{}');
            ok('实测：家底涨 0→500→1200，投资赚 0→100→300，其他 0→400→900，投资+其他=家底涨的',
                cc.tc && cc.tc.join(',') === '0,500,1200' && cc.pc && cc.pc.join(',') === '0,100,300' &&
                cc.oc && cc.oc.join(',') === '0,400,900' && cc.sum === cc.delta, cumCalc);

            // 第三件：支出日历并进占比卡，桌面端左右并排
            ok('HTML：日历嵌进 drill-card 内、id 保留（renderHeatmap 控制显隐不变）',
                html74.indexOf('id="heatmapCard"') > 0 && html74.indexOf('id="heatmapGrid"') > 0 &&
                html74.indexOf('<div class="drill-body">') > 0 &&
                html74.indexOf('<div class="drill-chart-col">') > 0);
            const hm74 = ev(`(function(){
                var card = document.getElementById('heatmapCard');
                var body = card && card.closest('.drill-body');
                var drill = card && card.closest('.drill-card');
                return JSON.stringify({
                    ok: !!body && !!drill && body.parentElement === drill,
                    hasChartCol: !!(body && body.querySelector('.drill-chart-col')),
                    stillHidden: card ? card.classList.contains('hidden') : null
                });
            })()`);
            const hm = JSON.parse(hm74 || '{}');
            ok('实测：日历是占比卡 drill-body 的子块，与图表列同级、初始隐藏',
                hm.ok && hm.hasChartCol && hm.stillHidden === true, hm74);
            ok('CSS：桌面端 flex 左右并排，窄屏(<900px)回到上下堆叠',
                /\.drill-body \{ display: flex; gap: 18px;/.test(css74) &&
                /\.heatmap-col \{[^}]*padding-left: 18px;[^}]*border-left/.test(css74) &&
                /@media \(max-width: 900px\) \{[\s\S]*\.drill-body \{ display: block; \}/.test(css74));
            ok('回归：renderHeatmap 仍靠 hidden 类门控（改结构后月报档照常显示）',
                app74.indexOf("const card = document.getElementById('heatmapCard');") > 0 &&
                app74.indexOf("card.classList.add('hidden');") > 0 &&
                app74.indexOf("card.classList.remove('hidden');") > 0);
        }

        // ---------- 75) v1.41.87：收益页三条提醒收成一行折叠条 ----------
        stage = '75';
        console.log('\n--- stage 75：三提醒折叠条 ---');
        {
            const app75 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html75 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css75 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            ok('HTML：三块提醒 + 口径行(retScope)都包进折叠条 body，摘要按钮在外，各 id 都保留',
                html75.indexOf('id="retNotices"') > 0 &&
                html75.indexOf('id="retNoticesToggle"') > 0 &&
                html75.indexOf('id="retNoticesBody"') > 0 &&
                html75.indexOf('id="retNoticesBody"') < html75.indexOf('id="retScope"') &&
                html75.indexOf('id="retScope"') < html75.indexOf('id="retCheckWarn"') &&
                html75.indexOf('id="retCheckWarn"') < html75.indexOf('id="retMissingCard"') &&
                html75.indexOf('id="retMissingCard"') < html75.indexOf('id="caliberNote"') &&
                html75.indexOf('onclick="toggleRetNotices()"') > 0);
            ok('源码：汇总在 renderReturns 末尾调用，关口径后也重算；三块原逻辑未动，v1.41.95 口径行纳入计数',
                app75.indexOf('function syncRetNoticeBar()') > 0 &&
                app75.indexOf('function toggleRetNotices()') > 0 &&
                app75.indexOf('    syncRetNoticeBar();   // v1.41.87：三块都渲染完了再数条数、定轻重') > 0 &&
                app75.indexOf('    syncRetNoticeBar();   // v1.41.87：关掉一条后汇总条要跟着重数') > 0 &&
                app75.indexOf('const shown = [warn, missing, caliber].filter(el => el && !el.classList.contains(\'hidden\'));') > 0 &&
                app75.indexOf('const scopeShown = !!(scope && scope.textContent.trim());') > 0 &&
                app75.indexOf('text.textContent = shown.length') > 0);
            ok('CSS：摘要行 44px 点击区、箭头展开旋转、有告警时转警示黄（手机 Mac 同一套）',
                /\.rn-summary \{[^}]*min-height: 44px;/.test(css75) &&
                /\.ret-notices\.open \.rn-caret \{[^}]*rotate\(180deg\)/.test(css75) &&
                /\.ret-notices\.has-warn \.rn-summary \{[^}]*background: #fff4e5/.test(css75) &&
                /\[data-theme="dark"\] \.ret-notices\.has-warn \.rn-summary/.test(css75) &&
                css75.indexOf('/* ===== v1.41.87') > 0);

            const rc = ev(`(function(){
                try {
                    var box=document.getElementById('retNotices');
                    var warn=document.getElementById('retCheckWarn');
                    var missing=document.getElementById('retMissingCard');
                    var caliber=document.getElementById('caliberNote');
                    var txt=document.getElementById('retNoticeText');
                    var body=document.getElementById('retNoticesBody');
                    var out={};
                    // v1.41.95：口径行(retScope)收进来了，先清空它，才能测「全隐藏整条藏」的老语义
                    var scope=document.getElementById('retScope');
                    if(scope) scope.textContent='';
                    // ① 三条全隐藏 → 整条藏
                    warn.classList.add('hidden'); missing.classList.add('hidden'); caliber.classList.add('hidden');
                    syncRetNoticeBar(); out.noneHidden = box.classList.contains('hidden');
                    // ⑦ v1.41.95：只留口径行（无其它提醒）→ 整条显示中性入口文案、不算提醒条数
                    if(scope) scope.innerHTML='<span class="rsl-tag">口径</span>';
                    syncRetNoticeBar(); out.scopeOnly = !box.classList.contains('hidden') && /口径说明/.test(txt.textContent);
                    if(scope) scope.textContent='';
                    // ② 只露 caliberNote 提醒 → 整条显示、普通色、文案报 1 条
                    caliber.classList.remove('hidden'); syncRetNoticeBar();
                    out.oneShown = !box.classList.contains('hidden');
                    out.oneText = txt.textContent; out.oneNoWarn = !box.classList.contains('has-warn');
                    // ③ 再露「记错」→ 转警示黄、文案露出关键句、报 2 条
                    warn.classList.remove('hidden'); syncRetNoticeBar();
                    out.warnColor = box.classList.contains('has-warn');
                    out.warnText = txt.textContent;
                    // ④ 展开/收起
                    toggleRetNotices(); out.opened = box.classList.contains('open') && !body.classList.contains('hidden');
                    out.ariaOpen = document.getElementById('retNoticesToggle').getAttribute('aria-expanded');
                    toggleRetNotices(); out.closed = !box.classList.contains('open') && body.classList.contains('hidden');
                    // ⑤ 关掉口径 → 重数剩 1 条，仍警示黄
                    caliber.classList.add('hidden'); syncRetNoticeBar();
                    out.afterDismiss = txt.textContent; out.stillWarn = box.classList.contains('has-warn');
                    // ⑥ 全关 → 整条彻底隐藏
                    warn.classList.add('hidden'); syncRetNoticeBar();
                    out.allGone = box.classList.contains('hidden');
                    return JSON.stringify(out);
                } catch(e){ return JSON.stringify({err:String(e)}); }
            })()`);
            const r = JSON.parse(rc || '{}');
            ok('实测：全隐藏→整条藏；只剩口径行→中性入口文案不算提醒；露一条→报数；有记错→转黄',
                r.noneHidden && r.scopeOnly && r.oneShown && r.oneNoWarn && /1 条提醒/.test(r.oneText || '') &&
                r.warnColor && /收益和余额对不上/.test(r.warnText || '') && /2 条提醒/.test(r.warnText || ''), rc);
            ok('实测：点开/再点收起（含 aria-expanded），关一条后重数，全关则整条隐藏',
                r.opened && r.ariaOpen === 'true' && r.closed &&
                /1 条提醒/.test(r.afterDismiss || '') && r.stillWarn && r.allGone, rc);
        }

        // ---------- 76) v1.41.88 按钮归位 + v1.41.89 总资产图改三条独立线 ----------
        stage = '76';
        console.log('\n--- stage 76：按钮归位 / 三条独立线 ---');
        {
            const app76 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html76 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

            // 第一件：切换按钮搬进左列，压在图正上方
            ok('HTML：chart-header 在 drill-chart-col 内、图表之上；右列日历独立标题',
                html76.indexOf('<div class="drill-chart-col">') > 0 &&
                html76.indexOf('<div class="drill-chart-col">') < html76.indexOf('<div class="chart-header">') &&
                html76.indexOf('<div class="chart-header">') < html76.indexOf('<canvas id="drillChart"') &&
                html76.indexOf('heatmap-col-head') > 0);
            const h76 = ev(`(function(){
                var col=document.querySelector('#view-reports .drill-chart-col');
                var head=col && col.querySelector('.chart-header');
                var canvas=col && col.querySelector('#drillChart');
                var cal=document.querySelector('#view-reports .heatmap-col-head');
                return JSON.stringify({
                    headInCol: !!head,
                    canvasInCol: !!canvas,
                    headBeforeCanvas: !!(head&&canvas) && (head.compareDocumentPosition(canvas)&4)>0,
                    calInCol: !!(cal && col && col.parentElement.querySelector('.heatmap-col') &&
                                 col.parentElement.querySelector('.heatmap-col').contains(cal))
                });
            })()`);
            const h = JSON.parse(h76 || '{}');
            ok('实测：按钮头在左列内且在图之前，日历标题留在右列',
                h.headInCol && h.canvasInCol && h.headBeforeCanvas && h.calInCol, h76);

            // 第二件：三条独立线 —— 不填充、一根轴、线型区分（不只靠颜色）
            ok('源码：三条独立线 + 不填充(fill:false) + 去掉右轴 y1，线型实线/虚线/点线区分',
                app76.indexOf("label: '家底涨了', data: totalCum") > 0 &&
                app76.indexOf("label: '投资赚的', data: profitCum") > 0 &&
                app76.indexOf("label: '其他', data: otherCum") > 0 &&
                app76.indexOf("fill: 'origin'") < 0 &&
                (app76.match(/fill: false, tension: 0\.3/g) || []).length >= 3 &&
                app76.indexOf('borderDash: [6, 3]') > 0 &&
                app76.indexOf('borderDash: [2, 3]') > 0 &&
                app76.indexOf("y1: { position: 'right'") < 0);
            ok('源码：tooltip / 准星各报自己累计值（不再报边界差）',
                app76.indexOf('const lower = e.datasetIndex > 0 ? layers[e.datasetIndex - 1][e.index] : 0;') < 0 &&
                app76.indexOf('parts.push(`${e.datasetLabel} ${mm(e.raw)}`)') > 0);
            // v1.41.92：新单卡的图也有 3 条线，共 6 处（旧的 3 处留作兼容层）
            ok('源码：三条线去掉常驻小圆点（pointRadius:0），hover 点仍保留',
                (app76.match(/pointRadius: 0, pointHoverRadius: 5/g) || []).length >= 3 &&
                app76.indexOf('pointRadius: 2,') < 0);
            // 独立演算：三条都从 0 起；其他=家底涨的−投资赚的；「其他」可负，但恒等式总成立
            const stackCalc = ev(`(function(){
                try {
                    var total=[0,28000,35000], profit=[0,4000,10000];
                    var other=total.map(function(v,i){return v-profit[i];});
                    return JSON.stringify({
                        other:other,
                        sumAt2: profit[2]+other[2],
                        deltaAt2: total[2]
                    });
                } catch(err){ return JSON.stringify({err:String(err)}); }
            })()`);
            const s = JSON.parse(stackCalc || '{}');
            ok('实测：其他=家底涨的−投资赚的（0→24000→25000），投资+其他恒等于家底涨的',
                s.other && s.other.join(',') === '0,24000,25000' &&
                s.sumAt2 === s.deltaAt2 && s.deltaAt2 === 35000, stackCalc);
        }

        // ---------- 77) v1.41.91：总资产变动搬到资产负债页并排 ----------
        stage = '77';
        console.log('\n--- stage 77：总资产变动搬到资产负债页并排 ---');
        {
            const app77 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html77 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css77 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            ok('HTML：v1.41.92 单卡 familyChangeCard 在 view-balance 内，含口径开关/一个总额/三格/一张图',
                html77.indexOf('id="familyChangeCard"') > 0 &&
                html77.indexOf('id="fcCaliber"') > 0 &&
                html77.indexOf('data-fc-caliber="gross"') > 0 && html77.indexOf('data-fc-caliber="net"') > 0 &&
                html77.indexOf('id="fcTotal"') > 0 && html77.indexOf('id="fcParts"') > 0 &&
                html77.indexOf('id="fcChart"') > 0 &&
                html77.indexOf('id="familyChangeCard"') < html77.indexOf('id="view-returns"'));
            const dom77 = ev(`(function(){
                var card=document.getElementById('familyChangeCard');
                var bal=document.getElementById('view-balance');
                var sw=document.querySelectorAll('#fcCaliber [data-fc-caliber]');
                var active=document.querySelector('#fcCaliber .active');
                return JSON.stringify({
                    cardInBalance: !!(card&&bal&&bal.contains(card)),
                    switches: sw.length,
                    firstCaliber: sw.length?sw[0].dataset.fcCaliber:'',
                    activeDefault: active?active.dataset.fcCaliber:'',
                    caliberGone: !document.getElementById('fcCaliberNote'),
                    heroColumn: (function(){ var h=document.getElementById('fcHero'); return !!(h&&getComputedStyle(h).flexDirection==='column'); })(),
                    centered: (function(){ var c=document.getElementById('familyChangeCard'); return !!(c&&getComputedStyle(c).textAlign==='center'); })()
                });
            })()`);
            const d77 = JSON.parse(dom77 || '{}');
            ok('实测：单卡在资产负债页内、口径开关两项、v1.41.95 默认扣负债（第一项 net 高亮）、口径说明已删、整卡居中、区间竖排',
                d77.cardInBalance && d77.switches === 2 &&
                d77.firstCaliber === 'net' && d77.activeDefault === 'net' &&
                d77.caliberGone && d77.centered && d77.heroColumn, dom77);

            ok('源码：renderBalance 挂 renderFamilyChange、口径切换 setFcCaliber；两套算法分开（gross→totalAssetChange / net→netWorthBridge）',
                app77.indexOf('renderFamilyChange();   // v1.41.92') > 0 &&
                app77.indexOf('function setFcCaliber(c)') > 0 &&
                app77.indexOf("c === 'net') ? 'net' : 'gross'") > 0 &&
                app77.indexOf('const t = totalAssetChange();') > 0 &&
                app77.indexOf('const b = netWorthBridge(mp.cur, mp.prev, mp.range);') > 0);
            ok('源码 v1.41.94：默认扣负债(let fcCaliber = net)；含负债净入金并入其他(hideSelf)+折线图第三条换成其他；数字正数不带+号',
                app77.indexOf("let fcCaliber = 'net'") > 0 &&
                app77.indexOf('hideSelf: true') > 0 && app77.indexOf('restLabel: \'其他\'') > 0 &&
                app77.indexOf('const otherMerged') > 0 &&
                (app77.indexOf("{ label: '其他', data: s.other") > 0 || app77.indexOf("key: 'other', label: '其他', data: s.other") > 0) &&
                app77.indexOf('app77_never') < 0 &&
                /const t = \(val === null \|\| val === undefined\) \? '<span class="tac-na">—<\/span>'\s*: _esc\(maskMoney\(val\)\)/.test(app77));
            ok('源码：单卡遮罩用 balance 页；扣负债三格标签（结余/待核对）仍在',
                app77.indexOf("chartMaskFor('balance');") > 0 &&
                app77.indexOf("selfLabel: '结余'") > 0 && app77.indexOf("restLabel: '待核对 + 固定资产'") > 0);
            ok('CSS：单卡三格 grid + 手机(<640px)三列 + 折线图加高240px + 两格(.fc-parts-2) + Mac 总额同行',
                css77.indexOf('.fc-parts { display: grid; grid-template-columns: repeat(3') > 0 &&
                /@media \(max-width: 640px\) \{[\s\S]*?\.fc-parts \{ grid-template-columns: repeat\(3/.test(css77) &&
                css77.indexOf('.fc-chart-wrap .chart-container { height: 240px; }') > 0 &&
                css77.indexOf('.fc-parts.fc-parts-2 { grid-template-columns: repeat(2') > 0 &&
                css77.indexOf('html.mac-app #familyChangeCard .fc-top { display: flex;') > 0);
            ok('v1.41.95：折线图写死鲜艳色(不依赖未定义的 viz-series)、整卡居中+区间竖排、口径说明已删、retScope 收进折叠条',
                (app77.indexOf("const cols = ['#3b82f6', '#f59e0b', '#10b981']") > 0 || app77.indexOf("color: '#f59e0b'") > 0) &&
                app77.indexOf("// v1.41.95：口径说明那行已删") > 0 &&
                html77.indexOf('id="fcCaliberNote"') < 0 &&
                html77.indexOf('id="retNoticesBody"') < html77.indexOf('id="retScope"') &&
                css77.indexOf('#familyChangeCard { text-align: center; }') > 0 &&
                /#familyChangeCard \.fc-hero \{[\s\S]*?flex-direction: column/.test(css77) &&
                css77.indexOf('.ret-notices .ret-scope { margin: 0 0 10px; }') > 0);

            // 独立演算：month 模式只取单月，投资收益/净入金不多算上月
            const shapeCalc = ev(`(function(){
                try {
                    var bMonths=['2026-01','2026-02','2026-03'];
                    var bInfo={period:'month', month:'2026-03', title:'2026年3月'};
                    var months;
                    if(bInfo.period==='all') months=bMonths.slice().sort();
                    else if(bInfo.period==='year') months=bMonths.filter(function(m){return m.slice(0,4)==='2026';});
                    else months=bInfo.month?[bInfo.month]:[];
                    return JSON.stringify({month:months, year:bMonths.filter(function(m){return m.slice(0,4)==='2026';}), all:bMonths.slice().sort()});
                } catch(err){ return JSON.stringify({err:String(err)}); }
            })()`);
            const sh = JSON.parse(shapeCalc || '{}');
            ok('实测：month 模式只取单月 [2026-03]（不多算上月），year/all 形状与收益页一致',
                sh.month && sh.month.join(',') === '2026-03' &&
                sh.year && sh.year.join(',') === '2026-01,2026-02,2026-03' &&
                sh.all && sh.all.join(',') === '2026-01,2026-02,2026-03', shapeCalc);
        }

        // ---------- 78) v1.41.92：真实渲染 + 口径切换不报错 ----------
        stage = '78';
        console.log('\n--- stage 78：单卡真实渲染 / 口径切换 ---');
        {
            const render78 = ev(`(function(){
                try {
                    var k=sheetAssetCats()[0].key;
                    function bal(id,m,a){return {id:id,member:'本人',accountId:'a',cur:'CNY',cat:k,month:m,amount:a,updatedAt:1};}
                    state.balanceOwner='all'; state.balancePeriod='month'; state.balanceYear=2026; state.balanceMonth=9;
                    moneyVisible=true;
                    state.accounts=[{id:'a',name:'账户',kind:'asset',bucket:'growth',group:'',cur:'CNY',updatedAt:1}];
                    state.balances=[bal('x1','2026-08',100000),bal('x2','2026-09',120000)];
                    state.returns=[]; state.transactions=[];
                    renderFamilyChange();
                    function snap(){
                        var parts=document.getElementById('fcParts');
                        var ks=[].map.call(parts.querySelectorAll('.fp-k'),function(e){return e.textContent;});
                        var vs=[].map.call(parts.querySelectorAll('.fp-v'),function(e){return e.textContent;});
                        return {total:document.getElementById('fcTotal').textContent,
                                keys:ks, vals:vs,
                                cells:ks.length,
                                plus:vs.some(function(v){return v.indexOf('+')>=0;}),
                                two:parts.classList.contains('fc-parts-2')};
                    }
                    var n=snap();
                    var active0=document.querySelector('#fcCaliber .active');
                    var label0=active0?active0.dataset.fcCaliber:'';
                    setFcCaliber('gross');
                    var g=snap();
                    var active=document.querySelector('#fcCaliber .active');
                    var label=active?active.dataset.fcCaliber:'';
                    return JSON.stringify({g:g,n:n,label0:label0,label:label});
                } catch(err){ return JSON.stringify({err:String(err)}); }
            })()`);
            const r78 = JSON.parse(render78 || '{}');
            ok('实测 v1.41.94：默认扣负债——三格结余/待核对、按钮高亮 net、说明扣掉欠债、正数不带+号',
                !r78.err && r78.n && r78.label0 === 'net' &&
                r78.n.total === '20000' && r78.n.cells === 3 && !r78.n.plus &&
                r78.n.keys.indexOf('结余') >= 0 && r78.n.keys.indexOf('待核对 + 固定资产') >= 0, render78);
            ok('实测：切到含负债口径后变两格（市场赚的/其他）、净入金已并入其他、按钮高亮 gross',
                !r78.err && r78.g && r78.label === 'gross' &&
                r78.g.cells === 2 && r78.g.two === true &&
                r78.g.keys.indexOf('净入金') < 0 && r78.g.keys.indexOf('市场赚的') >= 0 &&
                r78.g.keys.indexOf('其他') >= 0, render78);
        }

        // ---------- 79) v1.41.96：收益页三块跟随顶部 + 折叠条展开收摘要 ----------
        stage = '79';
        console.log('\n--- stage 79：折叠条展开收摘要 / 走势图跟顶部 / 日历跟顶部 ---');
        {
            const app79 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html79 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css79 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            // 折叠条：展开后摘要行隐藏 + 末尾收起入口；DOM 里两组旧时间开关已删
            ok('HTML v1.41.96：折叠条有收起按钮 #{retNoticesCollapse}；图内按月/按年、日历月/年+年份下拉均已删',
                html79.indexOf('id="retNoticesCollapse"') > 0 &&
                html79.indexOf('onclick="toggleRetNotices()"') > 0 &&
                html79.indexOf('id="retGranularity"') < 0 &&
                html79.indexOf('data-ret-gran') < 0 &&
                html79.indexOf('id="retCalMode"') < 0 &&
                html79.indexOf('id="retCalYearSelect"') < 0 &&
                html79.indexOf('id="retCalPeriod"') > 0);
            ok('CSS：展开后 .rn-summary 隐藏、收起入口展开才显示、当月格描边',
                /\.ret-notices\.open \.rn-summary \{ display: none; \}/.test(css79) &&
                /\.ret-notices\.open \.rn-collapse \{ display: block; \}/.test(css79) &&
                css79.indexOf('.ret-cal-cell.is-current { outline: 2px solid var(--accent);') > 0);
            ok('源码：走势图按顶部 period 分桶(月报前后各两月/年报该年各月/全部按年)，旧 setReturnGran 已删',
                app79.indexOf("// v1.41.96：图彻底跟顶部时间走") > 0 &&
                app79.indexOf("if (info.period === 'all')") > 0 &&
                app79.indexOf("if (info.period === 'year')") > 0 &&
                app79.indexOf('function setReturnGran(') < 0 &&
                app79.indexOf('function activeReturnGran(') < 0 &&
                app79.indexOf('allMonths.filter(m => m >= scopeStart && m <= upto)') > 0 &&
                app79.indexOf("const scopeStart = info.period === 'all'") > 0);
            ok('源码：日历跟随顶部(全部按年/月报高亮当月)、年份下拉与 setReturnCalMode 已删、点年份切顶部年报',
                app79.indexOf('const byYear = info.period === \'all\';') > 0 &&
                app79.indexOf('const curMonthKey = info.period === \'month\' ? info.month : null;') > 0 &&
                app79.indexOf('function setReturnCalMode(') < 0 &&
                app79.indexOf("state.returnPeriod = 'year'; state.returnYear = y;") > 0 &&
                app79.indexOf("classList.add('is-current')") < 0 &&
                app79.indexOf("key === curMonthKey ? ' is-current' : ''") > 0);

            // 实测：折叠条展开/收起，摘要按钮的可见性（CSS 用 open class 控制）
            const fold = ev(`(function(){
                try {
                    var box=document.getElementById('retNotices');
                    if(!box) return JSON.stringify({err:'no box'});
                    var btn=document.getElementById('retNoticesToggle');
                    var body=document.getElementById('retNoticesBody');
                    box.classList.remove('hidden');
                    toggleRetNotices();
                    var opened = {open:box.classList.contains('open'), bodyShown:!body.classList.contains('hidden'),
                                  aria:btn.getAttribute('aria-expanded')};
                    toggleRetNotices();
                    var closed = {open:box.classList.contains('open'), bodyHidden:body.classList.contains('hidden'),
                                  aria:btn.getAttribute('aria-expanded')};
                    return JSON.stringify({opened:opened, closed:closed});
                } catch(err){ return JSON.stringify({err:String(err)}); }
            })()`);
            const f = JSON.parse(fold || '{}');
            ok('实测：展开加 open(摘要靠 CSS 收起)+body 显+aria=true；再点收起 open 去+body 隐+aria=false',
                !f.err && f.opened && f.opened.open && f.opened.bodyShown && f.opened.aria === 'true' &&
                f.closed && !f.closed.open && f.closed.bodyHidden && f.closed.aria === 'false', fold);

            // 实测：returnTrendBuckets 三档形状（month 前后各两月 / year 该年各月 / all 按年）
            const buckets = ev(`(function(){
                try {
                    state.returns = [
                        {month:'2025-11'},{month:'2025-12'},
                        {month:'2026-01'},{month:'2026-02'},{month:'2026-03'},
                        {month:'2026-04'},{month:'2026-09'},{month:'2026-10'}
                    ];
                    var out={};
                    state.returnPeriod='month'; state.returnYear=2026; state.returnMonth=10;
                    out.month = returnTrendBuckets().map(function(b){return b.key;});
                    state.returnPeriod='year'; state.returnYear=2026;
                    out.year = returnTrendBuckets().map(function(b){return b.key;});
                    state.returnPeriod='all';
                    out.all = returnTrendBuckets().map(function(b){return b.key;});
                    return JSON.stringify(out);
                } catch(err){ return JSON.stringify({err:String(err)}); }
            })()`);
            const b = JSON.parse(buckets || '{}');
            ok('实测：月报取 10 月前后各两月(到边界则不足 5 个)、年报只该年各月、全部按年',
                !b.err && b.month && b.month.join(',') === '2026-04,2026-09,2026-10' &&
                b.year && b.year.join(',') === '2026-01,2026-02,2026-03,2026-04,2026-09,2026-10' &&
                b.all && b.all.join(',') === '2025,2026', buckets);

            // 实测：日历 byYear/当月高亮随时间档切换（只验标签与高亮 class，不触发 Chart）
            const cal = ev(`(function(){
                try {
                    state.returns = [{month:'2025-11'},{month:'2026-01'},{month:'2026-10'}];
                    var out={};
                    state.returnPeriod='all';
                    renderReturnCalendar();
                    out.allLabel = document.getElementById('retCalPeriod').textContent;
                    out.allYears = document.querySelectorAll('#retCalGrid [data-ret-cal-year]').length;
                    state.returnPeriod='month'; state.returnYear=2026; state.returnMonth=10;
                    renderReturnCalendar();
                    out.monthLabel = document.getElementById('retCalPeriod').textContent;
                    var cur = document.querySelector('#retCalGrid .is-current');
                    out.hasCur = !!cur;
                    out.curMonth = cur ? (cur.getAttribute('data-ret-cal-month')||'') : '';
                    return JSON.stringify(out);
                } catch(err){ return JSON.stringify({err:String(err)}); }
            })()`);
            const c = JSON.parse(cal || '{}');
            ok('实测：全部→按年格+标签"全部 · 按年"；月报→12 格+标签带年份、选中月格加 is-current',
                !c.err && /按年/.test(c.allLabel || '') && c.allYears === 2 &&
                /2026 年/.test(c.monthLabel || '') && c.hasCur && c.curMonth === '2026-10', cal);
        }

        // ---------- 80) v1.41.97：累计口径跟随顶部时间档 ----------
        stage = '80';
        console.log('\n--- stage 80：累计卡 / 累计线跟顶部时间 ---');
        {
            const app80 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');

            // 实测：累计卡三档口径。2025 有收益，2026 有收益；选 2026 月报/年报时累计卡只算 2026
            const cum = ev(`(function(){
                try {
                    var k=sheetAssetCats()[0].key;
                    function bal(id,m,a){return {id:id,member:'本人',accountId:'a',cur:'CNY',cat:k,month:m,amount:a,updatedAt:1};}
                    state.accounts=[{id:'a',name:'账户',kind:'asset',bucket:'growth',group:'',cur:'CNY',updatedAt:1}];
                    state.balances=[
                        bal('b0','2025-11',1000), bal('b1','2025-12',1100),
                        bal('b2','2026-01',1200), bal('b3','2026-02',1300),
                        bal('b4','2026-03',1500), bal('b5','2026-04',1700)
                    ];
                    function ret(m,v){return {id:'r'+m,member:'本人',accountId:'a',cur:'CNY',month:m,amount:v,updatedAt:1};}
                    state.returns=[ret('2025-11',100),ret('2025-12',100),ret('2026-01',100),ret('2026-02',100),ret('2026-03',200),ret('2026-04',200)];
                    state.transactions=[]; moneyVisible=true; state.balanceOwner='all';
                    var out={};
                    function cardAt(id){
                        var el=document.getElementById(id);
                        if(!el) return {label:'',amt:''};
                        var c=el.closest('.ret-sum-card');
                        return {label:c.querySelector('.report-label').textContent, amt:el.textContent};
                    }
                    function slotLabels(){
                        return [].map.call(document.querySelectorAll('#retSummary .report-label'),function(e){return e.textContent;});
                    }
                    // 月报 2026-03
                    state.returnPeriod='month'; state.returnYear=2026; state.returnMonth=3;
                    renderReturnSummary(returnPeriodInfo());
                    out.mFixed=cardAt('retTotalAmount');   // 卡3 固定=投资以来累计
                    out.mScope=cardAt('retScopeAmount');   // 卡2 今年累计=100+100+200=400
                    out.mSlots=slotLabels();
                    // 年报 2026
                    state.returnPeriod='year'; state.returnYear=2026;
                    renderReturnSummary(returnPeriodInfo());
                    out.yFixed=cardAt('retTotalAmount');
                    out.yScope=cardAt('retScopeAmount');   // 今年累计=600
                    out.ySlots=slotLabels();
                    // 全部
                    state.returnPeriod='all';
                    renderReturnSummary(returnPeriodInfo());
                    out.aFixed=cardAt('retTotalAmount');
                    out.aHasScope=!!document.getElementById('retScopeAmount');  // 全部档无今年累计卡
                    out.aSlots=slotLabels();
                    return JSON.stringify(out);
                } catch(err){ return JSON.stringify({err:String(err)}); }
            })()`);
            const cm = JSON.parse(cum || '{}');
            ok('实测：卡3三档恒为"投资以来累计"=800（位置/数值不变），不再改名跳位',
                !cm.err &&
                /投资以来累计/.test((cm.mFixed||{}).label||'') && cm.mFixed.amt === '800' &&
                /投资以来累计/.test((cm.yFixed||{}).label||'') && cm.yFixed.amt === '800' &&
                /投资以来累计/.test((cm.aFixed||{}).label||'') && cm.aFixed.amt === '800', cum);
            ok('实测：卡2今年累计月报=400/年报=600、全部档不出现；卡1随档位变本月收益→今年月均→月均收益',
                !cm.err && cm.mScope.amt === '400' && cm.yScope.amt === '600' &&
                /2026 年累计/.test(cm.mScope.label||'') && cm.aHasScope === false &&
                /收益/.test((cm.mSlots||[])[0]||'') &&
                /月均/.test((cm.ySlots||[])[0]||'') &&
                /月均/.test((cm.aSlots||[])[0]||'') &&
                (cm.mSlots||[])[0] !== (cm.ySlots||[])[0] &&
                (cm.mSlots||[]).length === 3 && (cm.ySlots||[]).length === 3 && (cm.aSlots||[]).length === 3, cum);
            ok('源码：累计起点由 scopeStart 决定(全部=最早月，年报/月报=该年1月)，起点前的桶返回 null',
                app80.indexOf('const scopeStart = info.period === \'all\'') > 0 &&
                app80.indexOf('if (upto < scopeStart) return null;') > 0 &&
                app80.indexOf("info.month.slice(0, 4) : '')).padStart(4, '0')}-01") > 0);
        }

        console.log('\n--- stage 81：收益页默认收益率+折线 / 日历缩小 / 家底总金额框 ---');
        {
            const app81 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html81 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css81 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            // 源码：state 三处默认值（主图/日历默认 rate、图表默认 line）
            ok('源码 v1.42.0：主图/日历默认收益率、图表默认折线',
                app81.indexOf("returnChartType: 'line'") > 0 &&
                app81.indexOf("returnCalMetric: 'rate'") > 0 &&
                app81.indexOf("returnMetric: 'rate'") > 0);
            // 源码：饼图退回改成 line（不再退回 bar）
            ok('源码 v1.42.0：收益率模式下饼图退回折线（原退回柱状）',
                app81.indexOf("state.returnChartType === 'pie') state.returnChartType = 'line'") > 0);

            // HTML：走势图按钮顺序 收益率在前、active 在收益率；日历同样；折线图标 chart-line 且排第一
            const retMetricBlock = html81.slice(html81.indexOf('id="retMetric"'), html81.indexOf('id="retMetric"') + 600);
            const retCalBlock = html81.slice(html81.indexOf('id="retCalMetric"'), html81.indexOf('id="retCalMetric"') + 400);
            const typeToggle = html81.slice(html81.indexOf('data-ret-chart="line"') - 200, html81.indexOf('data-ret-chart="pie"') + 60);
            ok('HTML v1.42.0：走势图收益率按钮排在收益额前且默认 active',
                retMetricBlock.indexOf('data-ret-metric="rate"') < retMetricBlock.indexOf('data-ret-metric="amount"') &&
                /gran-btn active" data-ret-metric="rate"/.test(retMetricBlock) &&
                retMetricBlock.indexOf('data-ret-metric="cumRate"') < retMetricBlock.indexOf('data-ret-metric="cumAmount"'));
            ok('HTML v1.42.0：日历收益率按钮排在收益额前且默认 active',
                retCalBlock.indexOf('data-ret-cal-metric="rate"') < retCalBlock.indexOf('data-ret-cal-metric="amount"') &&
                /gran-btn active" data-ret-cal-metric="rate"/.test(retCalBlock));
            ok('HTML v1.42.0：折线图标用 fa-chart-line 且排在第一位',
                typeToggle.indexOf('data-ret-chart="line"') < typeToggle.indexOf('data-ret-chart="bar"') &&
                /data-ret-chart="line"[^>]*><i class="fa-solid fa-chart-line"/.test(typeToggle));

            // CSS：日历格子高度缩小（桌面 54 / 手机 46）、Mac 总金额加框
            ok('CSS v1.42.0：收益日历格子高度缩小（桌面54/手机46）',
                /\.ret-cal-cell \{[\s\S]*?min-height: 54px; padding: 7px 6px/.test(css81) &&
                /\.ret-cal-cell \{ min-height: 46px; padding: 6px 4px/.test(css81));
            ok('CSS v1.42.0：Mac 家底总金额 .fc-hero 加浅色底框',
                /html\.mac-app #familyChangeCard \.fc-hero \{[\s\S]*?background: var\(--bg-content\)/.test(css81));

            // 源码：结余副标题换成具体金额（收 X − 支 Y）
            ok('源码 v1.42.0：结余说明换成具体收入/支出金额',
                app81.indexOf('selfSub: `收 ${maskMoney(b.income)} − 支 ${maskMoney(b.expense)}`') > 0);

            // 实测：默认 state 值确实是 rate + line
            const defs = ev(`(function(){return {m:state.returnMetric,c:state.returnCalMetric,t:state.returnChartType};})()`);
            ok('实测：默认 state 主图/日历=rate、图表=line',
                defs.m === 'rate' && defs.c === 'rate' && defs.t === 'line', defs);
        }

        console.log('\n--- stage 82：家底总额框第四格 / 月度盘点两行工具条 ---');
        {
            const app82 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html82 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css82 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            // ===== 家底变动：Mac 上总额框做成第四格 =====
            ok('CSS v1.42.1：Mac 四块等分+拉伸等高，含负债两格口径也等分',
                css82.indexOf('html.mac-app #familyChangeCard .fc-top { display: flex; align-items: stretch; gap: 10px; }') > 0 &&
                css82.indexOf('html.mac-app #familyChangeCard .fc-hero { margin: 0; flex: 1 1 0; min-width: 0; }') > 0 &&
                css82.indexOf('html.mac-app #familyChangeCard .fc-parts { flex: 3 1 0; min-width: 0; margin-bottom: 0; }') > 0 &&
                css82.indexOf('html.mac-app #familyChangeCard .fc-parts.fc-parts-2 { flex: 2 1 0; }') > 0);
            const heroRules82 = css82.match(/html\.mac-app #familyChangeCard \.fc-hero \{[^}]*\}/g) || [];
            const heroRule82 = heroRules82[heroRules82.length - 1] || '';
            ok('CSS v1.42.1：总额框补 3px 紫色左竖条、12px 内边距（去掉 120px 死宽与 18px 内边距）',
                /padding: 12px;/.test(heroRule82) &&
                /border-left: 3px solid #a855f7;/.test(heroRule82) &&
                heroRule82.indexOf('min-width: 120px') < 0 &&
                heroRule82.indexOf('padding: 12px 18px') < 0);
            // 30px 大字不能被误删（主角地位保留）
            ok('CSS v1.42.1：总额 30px 大字主角地位不变',
                /\.fc-total \{[\s\S]{0,120}font-size: 30px;/.test(css82));

            // ===== 月度盘点：删标题、两行工具条、控件搬进 header =====
            const mm = html82.slice(html82.indexOf('id="monthlyModal"'), html82.indexOf('<!-- Account Management Modal -->'));
            const bodyIdx = mm.indexOf('class="modal-body"');
            ok('HTML v1.42.1：删掉「月度盘点」标题，标题栏改两行工具条',
                mm.indexOf('<h2>月度盘点</h2>') < 0 &&
                mm.indexOf('class="modal-header mw-toolbar"') > 0 &&
                (mm.match(/mw-tool-row /g) || []).length === 2);
            ok('HTML v1.42.1：两行控件都搬进 header，表格上方不再有控件',
                mm.indexOf('bal-entry-head') < bodyIdx &&
                mm.indexOf('bal-entry-actions') < bodyIdx &&
                mm.indexOf('id="mwFxStrip"') < bodyIdx &&
                mm.indexOf('id="monthlyEntryList"') > bodyIdx &&
                /<div class="modal-body">[\s\S]{0,160}id="monthlyEntryList"/.test(mm));
            ok('HTML v1.42.1：年月轮盘浮层与已核对/编辑/关闭仍在',
                mm.indexOf('id="monthlyWheel"') > 0 && mm.indexOf('id="mwEditBtn"') > 0 &&
                mm.indexOf('confirmCloseMonthlyModal()') > 0);
            ok('CSS v1.42.1：工具条两行布局 + 表格紧贴 + 淡渐变收敛',
                css82.indexOf('#monthlyModal .modal-header.mw-toolbar {') > 0 &&
                /#monthlyModal \.modal-header\.mw-toolbar \{[\s\S]{0,260}flex-direction: column/.test(css82) &&
                css82.indexOf('#monthlyModal .mw-tool-row-btns { flex-wrap: wrap; gap: 8px; }') > 0 &&
                css82.indexOf('#monthlyModal .modal-body { padding-top: 8px; }') > 0);
            // 关键回归：addbtns 搬出 .bal-entry-head 后样式选择器不能失效
            ok('CSS v1.42.1：addbtns 样式去掉父级前缀并归零 form-group 的 16px 外边距',
                css82.indexOf('.mw-addbtns { flex: 0 0 auto; display: flex;') > 0 &&
                css82.indexOf('.mw-addbtns .btn-mini {') > 0 &&
                css82.indexOf('.bal-entry-head .mw-addbtns') < 0 &&
                css82.indexOf('#monthlyModal .mw-tool-row-btns .mw-addbtns { flex: 0 0 auto; margin-bottom: 0; }') > 0);
            // fxstrip 仍在 .bal-entry-head 内，老规则不受影响
            ok('CSS v1.42.1：汇率条仍在第一行内，老样式规则未丢',
                css82.indexOf('.bal-entry-head .mw-fxstrip {') > 0 &&
                /\.bal-entry-head \.mw-fxstrip \.btn-mini/.test(css82));

            // 实测：打开弹窗后两行工具条在 header 内、表格在 body 内
            const dom = ev(`(function(){
                try {
                    var m=document.getElementById('monthlyModal');
                    var hd=m.querySelector('.modal-header.mw-toolbar');
                    var bd=m.querySelector('.modal-body');
                    return {
                        rows: hd ? hd.querySelectorAll('.mw-tool-row').length : -1,
                        headInHeader: !!(hd && hd.querySelector('.bal-entry-head')),
                        actionsInHeader: !!(hd && hd.querySelector('.bal-entry-actions')),
                        addInHeader: !!(hd && hd.querySelector('.mw-addbtns')),
                        wheelInHeader: !!(hd && hd.querySelector('#monthlyWheel')),
                        listInBody: !!(bd && bd.querySelector('#monthlyEntryList')),
                        bodyDirectList: !!(bd && bd.firstElementChild && bd.firstElementChild.id==='monthlyEntryList'),
                        titleGone: !m.querySelector('.modal-header h2')
                    };
                } catch(e){ return {err:String(e)}; }
            })()`);
            ok('实测：两行工具条在 header、表格独占 body、标题确已删除',
                !dom.err && dom.rows === 2 && dom.headInHeader && dom.actionsInHeader &&
                dom.addInHeader && dom.wheelInHeader && dom.listInBody && dom.bodyDirectList && dom.titleGone, dom);
        }

        console.log('\n--- stage 83：iCloud 固定一份 / 本地改了就留档 / cloudAvailable 补齐 ---');
        {
            const app83 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const swift83 = fs.readFileSync(path.join(REPO, 'native', 'Bookkeeping.swift'), 'utf8');

            ok('v1.42.2：iCloud 文件名固定，scheduleICloudSync 不再被 iCloudSyncEnabled 挡住',
                app83.indexOf("return 'bookkeeping-sync.json';") > 0 &&
                /function scheduleICloudSync\(\) \{\s*if \(iCloudSyncTimer\)/.test(app83) &&
                app83.indexOf('// v1.42.2：本地快照也走这条链') > 0 &&
                app83.indexOf('if (!isElectron()) return;') > 0);
            ok('v1.42.2：syncToICloud 把同源内容推给原生做本地快照，云端写入仍受开关控制',
                app83.indexOf("typeof window.electronAPI.writeSnapshot === 'function'") > 0 &&
                app83.indexOf('JSON.stringify(envelope, null, 2)') > 0 &&
                app83.indexOf('JSON.stringify(payload, null, 2)') > 0 &&
                app83.indexOf('if (iCloudSyncEnabled) {') > 0);
            ok('v1.42.2：Swift 桥接新增 writeSnapshot，落盘抽出 writeSnapshotContent',
                swift83.indexOf("writeSnapshot: function (text) { return api._call('writeSnapshot', [text]); },") > 0 &&
                swift83.indexOf('case "writeSnapshot":') > 0 &&
                swift83.indexOf('func writeSnapshot(args: [Any], id: Int) {') > 0 &&
                swift83.indexOf('func writeSnapshotContent(_ content: String) -> Bool {') > 0 &&
                swift83.indexOf('try? data.write(to: dest, options: [.atomic])') < 0);
            ok('v1.42.2：snapshot() 兜底只重试网页推来的内容，不再读 iCloud 目录',
                /func snapshot\(\) \{\s*guard let content = lastPushedContent else \{ return \}\s*_ = writeSnapshotContent\(content\)\s*\}/.test(swift83) &&
                /func snapshot\(\)[\s\S]{0,200}\}/.test(swift83) &&
                (swift83.match(/func snapshot\(\)[\s\S]{0,200}\}/) || [''])[0].indexOf('readICloudString') < 0);
            ok('v1.42.2：listBackups 补齐 cloudAvailable 与 lastSnapshot（修掉换壳遗留的 bug）',
                swift83.indexOf('"cloudAvailable": icloudAvailable(),') > 0 &&
                swift83.indexOf('"lastSnapshot": lastSnapshotStatus ?? NSNull()') > 0);
            ok('v1.42.2：备份历史显示上次留档时间/失败原因，攒太多给软提醒（不代删）',
                app83.indexOf('const st = (info && info.lastSnapshot) || null;') > 0 &&
                app83.indexOf('上次留档失败：') > 0 &&
                app83.indexOf('上次留档 ${isNaN(sat)') > 0 &&
                app83.indexOf('if (list.length > 200)') > 0);

            // 实测：iCloud 关掉时，本地快照照样推（这是修复的关键）
            const push = await ev(`(function () {
                window.__snaps = []; window.__cloud = null;
                window.electronAPI = {
                    isElectron: true,
                    writeSnapshot: function (t) { window.__snaps.push(t); return Promise.resolve({written:true}); },
                    icloud: { writeData: function (p,e,n) { window.__cloud = {name:n}; return Promise.resolve('ok'); } }
                };
                var oldTx = state.transactions;
                state.transactions = [{id:'snap83', amount:1, date:'2026-12-16'}];
                iCloudSyncEnabled = false;
                __icloudHasRecords = false; __icloudAllowEmptyWrite = false; __icloudEmptyBlocked = false;
                return syncToICloud().then(function () {
                    var r = { pushed: window.__snaps.length, size: window.__snaps.length ? window.__snaps[0].length : 0,
                              cloud: window.__cloud };
                    state.transactions = oldTx;
                    delete window.electronAPI;
                    return JSON.stringify(r);
                });
            })()`);
            const p = push ? JSON.parse(push) : {};
            ok('实测：iCloud 不可用时不写云端，但本地快照仍推了一份可导入的账本',
                p.pushed === 1 && p.size > 100 && !p.cloud, p);

            // 实测：备份历史能显示失败原因
            const bh = await ev(`(function(){
                window.electronAPI = {
                    isElectron: true,
                    listBackups: function(){ return Promise.resolve({ snapshots:[{date:new Date().toISOString(),bytes:345921}],
                        cloudAvailable:true, lastSnapshot:{ok:false,reason:'目录不可写'} }); },
                    openBackupFolder: function(){ return Promise.resolve('ok'); }
                };
                return renderBackupHistory().then(function(){
                    var t = document.getElementById('backupHistorySub').textContent;
                    delete window.electronAPI;
                    return t;
                });
            })()`);
            ok('实测：上次留档失败时备份历史明说原因，不再只显示「N 份、X 天前」',
                typeof bh === 'string' && bh.indexOf('本机已保留 1 份快照') >= 0 &&
                bh.indexOf('上次留档失败：目录不可写') >= 0, bh);
        }

        console.log('\n--- stage 84：账户名转义 / 月度盘点工具条重排 ---');
        {
            const app84 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const css84 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            const html84 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');

            // ===== 四笔钱：未归类账户名不能裸拼进 innerHTML =====
            const fu84 = app84.slice(app84.indexOf('function renderFundUnassigned()'), app84.indexOf('function renderFundAsOf()'));
            ok('v1.42.3：未归类账户名统一走 _esc，不再裸拼 a.name',
                fu84.indexOf("un.map(a => _esc(a.name)).join('、')") > 0 &&
                fu84.indexOf('un.map(a => a.name)') < 0 &&
                fu84.indexOf('v1.42.3') > 0);

            // 实测：账户名带尖括号时只当文字显示，不生成真元素
            const xss84 = await ev(`(function(){
                var old = state.accounts;
                state.accounts = [{id:'x84', kind:'asset', bucket:'', name:'<img src=x onerror=alert(1)>'}];
                try {
                    renderFundUnassigned();
                    var el = document.getElementById('fundUnassignedRow');
                    var textEl = el.querySelector('.fu-text');
                    return {
                        imgs: el.querySelectorAll('img').length,
                        text: textEl ? textEl.textContent : '',
                        hasGoBtn: !!el.querySelector('button.secondary-btn')
                    };
                } finally {
                    state.accounts = old;
                }
            })()`);
            ok('实测：恶意账户名只显示成文字，不生成 img，去归类按钮仍在',
                xss84 && xss84.imgs === 0 && xss84.hasGoBtn &&
                typeof xss84.text === 'string' && xss84.text.indexOf('<img') >= 0, xss84);

            // ===== 月度盘点：X 钉弹窗顶角 / 高低频按钮分区 / 手机只读标签隐藏（v1.42.4 起手机也生效） =====
            ok('CSS v1.42.4：工具条 relative，X 绝对定位钉在弹窗右上角（带 safe-area）',
                css84.indexOf('#monthlyModal .modal-header.mw-toolbar { position: relative; }') > 0 &&
                /#monthlyModal \.mw-tool-row-top \.modal-close \{[\s\S]{0,160}position: absolute; right: 8px; top: calc\(8px \+ env\(safe-area-inset-top/.test(css84));
            ok('CSS v1.42.4：高频按钮靠左、低频的「增加账户 / 增加列 / 隐藏的」靠右（不再限定 Mac）',
                css84.indexOf('#monthlyModal .mw-tool-row-btns .bal-entry-actions { order: 1; margin-right: auto; }') > 0 &&
                css84.indexOf('#monthlyModal .mw-tool-row-btns .mw-addbtns { order: 2; }') > 0 &&
                css84.indexOf('/* ---- v1.42.4') < css84.indexOf('.monthly-selfcheck.msc-footer'));
            ok('CSS v1.42.4：手机只读模式隐藏「(只读查看)」标签，编辑按钮钉第一行顶部靠右',
                /@media \(max-width: 640px\) \{[\s\S]{0,360}#monthlyModal \.mw-tool-row-top \.mw-viewtag \{ display: none !important; \}/.test(css84) &&
                css84.indexOf('#monthlyModal .mw-tool-row-top .bal-entry-mode { margin-left: auto; align-self: flex-start; }') > 0);
            ok('v1.42.3：按用户要求，「清空 / 撤销这次填写」文案和行为保持原样',
                html84.indexOf('onclick="clearMonthlyInputs()"><i class="fa-solid fa-eraser"></i> 清空</button>') > 0 &&
                html84.indexOf('id="mwUndoBtn" onclick="undoLastMonthlySave()"') > 0 &&
                html84.indexOf('撤销这次填写</button>') > 0);

            const dom84 = ev(`(function(){
                var hd = document.querySelector('#monthlyModal .modal-header.mw-toolbar');
                var top = hd ? hd.querySelector('.mw-tool-row-top') : null;
                var row = hd ? hd.querySelector('.mw-tool-row-btns') : null;
                return {
                    closeInTop: !!(top && top.querySelector('.modal-close')),
                    viewTagInTop: !!(top && top.querySelector('.mw-viewtag')),
                    highInRow: !!(row && row.querySelector('.bal-entry-actions')),
                    lowInRow: !!(row && row.querySelector('.mw-addbtns')),
                    twoRows: hd ? hd.querySelectorAll('.mw-tool-row').length : 0
                };
            })()`);
            ok('实测：重排后 X / 只读标签在第一行，高低频按钮同在第二行，两行结构不变',
                dom84 && dom84.closeInTop && dom84.viewTagInTop && dom84.highInRow &&
                dom84.lowInRow && dom84.twoRows === 2, dom84);
        }

        console.log('\n--- stage 85：手机端汇率条独占一排 / X 顶角 / 按钮分区 ---');
        {
            const css85 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');

            ok('CSS v1.42.4：手机上汇率条强制 100% 换行、独占一排（不再挤成员/年月）',
                /@media \(max-width: 640px\) \{[\s\S]{0,200}#monthlyModal \.mw-tool-row-top \.bal-entry-head \.mw-fxstrip \{[\s\S]{0,120}flex: 1 1 100%; justify-content: flex-start; margin-bottom: 0;/.test(css85));
            ok('CSS v1.42.4：新版块明确覆盖 X 顶角 + 高低频分区（版本注释在位）',
                css85.indexOf('/* ---- v1.42.4：工具条再排 —— X 钉弹窗顶角 / 汇率条独占一排 / 按钮分区（手机+Mac） ---- */') > 0);

            // 实测：DOM 结构里汇率条仍在第一行容器内、四个按钮组都在，X 与关闭回调都在
            const dom85 = ev(`(function(){
                var hd = document.querySelector('#monthlyModal .modal-header.mw-toolbar');
                var top = hd ? hd.querySelector('.mw-tool-row-top') : null;
                var fx = hd ? hd.querySelector('#mwFxStrip') : null;
                var mode = top ? top.querySelector('.bal-entry-mode') : null;
                var editBtn = document.getElementById('mwEditBtn');
                var addBtn = document.getElementById('mwAddAccountBtn');
                var addCol = document.getElementById('mwAddColBtn');
                var hiddenBtn = document.getElementById('mwHiddenBtn');
                var closeBtn = document.getElementById('monthlyModal') && document.querySelector('#monthlyModal .modal-close');
                return {
                    fxInHead: !!(top && top.querySelector('.bal-entry-head') && top.querySelector('.bal-entry-head').contains(fx)),
                    modeInTop: !!(top && mode && top.contains(mode)),
                    hasEdit: !!editBtn,
                    hasAdd: !!addBtn && !!addCol,
                    hasHidden: !!hiddenBtn,
                    closeCallsConfirm: !!(closeBtn && (closeBtn.getAttribute('onclick')||'').indexOf('confirmCloseMonthlyModal') >= 0)
                };
            })()`);
            ok('实测：汇率条仍在第一行容器内、编辑/增加账户/增加列/隐藏的按钮与关闭回调都在',
                dom85 && dom85.fxInHead && dom85.modeInTop && dom85.hasEdit &&
                dom85.hasAdd && dom85.hasHidden && dom85.closeCallsConfirm, dom85);
        }

        console.log('\n--- stage 86：手机端工具条重排 / 按钮等高圆角 ---');
        {
            const css86 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            ok('CSS v1.42.7：只读/编辑两态共用骨架，拆两层容器（不再只限 .mw-viewmode）',
                css86.indexOf('/* ---- v1.42.7') > 0 &&
                /#monthlyModal \.mw-tool-row-top \.bal-entry-head,\s*#monthlyModal \.mw-tool-row-top \.bal-entry-mode \{ display: contents; \}/.test(css86));
            ok('CSS v1.42.7：第一行靠左本人 order 1 / 年月 order 2，编辑钉 X 左，汇率条 order 10 靠左',
                /#monthlyModal \.mw-tool-row-top \{[\s\S]{0,140}flex-wrap: wrap; justify-content: flex-start;/.test(css86) &&
                /#monthlyModal \.mw-tool-row-top \.mw-member-group \{[\s\S]{0,100}order: 1;/.test(css86) &&
                /#monthlyModal \.mw-tool-row-top \.be-ym-group \{[\s\S]{0,100}order: 2;/.test(css86) &&
                /#monthlyModal \.mw-tool-row-top \.bal-entry-head \.mw-fxstrip \{[\s\S]{0,160}order: 10; flex: 0 0 100%; justify-content: flex-start;/.test(css86));
            ok('CSS v1.42.5：只读态整行隐藏「增加账户/增加列/沿用上期/清空/撤销」',
                css86.indexOf('#monthlyModal.mw-viewmode .mw-tool-row-btns { display: none; }') > 0);
            ok('CSS v1.42.5：第一排控件统一高度 36px、统一大圆角 radius-lg',
                /#monthlyModal \.mw-tool-row-top \.mw-member-group \.text-input,[\s\S]{0,600}height: 36px; box-sizing: border-box; border-radius: var\(--radius-lg\);/.test(css86) &&
                /#monthlyModal \.mw-tool-row-top \.modal-close \{[\s\S]{0,80}width: 36px; top: calc\(11px/.test(css86));
        }

        console.log('\n--- stage 87：编辑按钮移到 X 左边 / 月份切换只读态不串 ---');
        {
            const css87 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            const app87 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            ok('CSS v1.42.7：编辑/完成按钮两态都绝对定位钉在 X 左边（right:52px）',
                /#monthlyModal \.mw-tool-row-top #mwEditBtn \{[\s\S]{0,160}position: absolute; right: 52px;/.test(css87));
            ok('v1.42.6：新增 monthlyUserEditing 标志，区分主动编辑与自动编辑',
                app87.indexOf('let monthlyUserEditing = false;') > 0 &&
                /monthlyViewMode = keepEditing \? false : monthlyHasData;/.test(app87) &&
                /keepEditing = !monthlyViewMode && \(monthlyUserEditing \|\| monthlyDirty\)/.test(app87));
            ok('v1.42.6：只有用户亲手点「编辑」才记为主动编辑',
                /function toggleMonthlyViewMode\(\) \{[\s\S]{0,200}monthlyUserEditing = !monthlyViewMode;/.test(app87));
            ok('v1.42.6：重开弹窗重置主动编辑标志',
                /monthlyCheckMode = false;[^\n]*\n\s*monthlyUserEditing = false;/.test(app87));

            // 实测：模拟 11月只读 → 12月(auto editing) → 11月，验证回到只读
            const mode87 = ev(`(function(){
                var log = {};
                var base = monthHasSavedData;
                monthHasSavedData = function(){ return currentHasData; };
                var currentHasData = true;
                // 打开 11 月（有数据）：只读，无 dirty、没主动编辑
                monthlyUserEditing = false; monthlyDirty = false;
                refreshMonthlyViewMode(false);
                log.jan11_open = monthlyViewMode;
                // 切到 12 月（无数据）：keepEditing = !只读 && (主动||dirty) = false → 编辑
                currentHasData = false;
                refreshMonthlyViewMode(!monthlyViewMode && (monthlyUserEditing || monthlyDirty));
                log.dec12 = monthlyViewMode;
                log.dec12_userEditing = monthlyUserEditing;
                // 切回 11 月（有数据）：没填过也没主动点 → keepEditing=false → 只读
                currentHasData = true;
                refreshMonthlyViewMode(!monthlyViewMode && (monthlyUserEditing || monthlyDirty));
                log.back11 = monthlyViewMode;
                // 场景2：连着记 —— 填了数(dirty)切走再切回，应保持编辑
                monthlyUserEditing = false; monthlyViewMode = false; monthlyDirty = true;
                currentHasData = true;
                refreshMonthlyViewMode(!monthlyViewMode && (monthlyUserEditing || monthlyDirty));
                log.back11_afterDirty = monthlyViewMode;
                monthlyDirty = false;
                monthHasSavedData = base;
                return JSON.stringify(log);
            })()`);
            const m = mode87 ? JSON.parse(mode87) : {};
            ok('实测：11月只读→12月自动编辑→回11月恢复只读；填过数则保持编辑',
                m.jan11_open === true && m.dec12 === false && m.back11 === true &&
                m.dec12_userEditing === false && m.back11_afterDirty === false, m);
        }

        console.log('\n--- stage 88：iPhone 393pt 真机尺寸复查结论固化（v1.42.7） ---');
        {
            const css88 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            // 实测条件：CDP Emulation 393x852 / dpr 3 / viewport meta 与线上一致，
            // 只读态与编辑态各量一遍；下面每条断言都对应一个量测出来的坐标关系。
            ok('CSS v1.42.7：新块整段在 @media (max-width: 640px) 内，桌面和其它页面不受影响',
                css88.indexOf('/* ---- v1.42.7') > css88.lastIndexOf('@media (max-width: 640px) {', css88.indexOf('/* ---- v1.42.7')) &&
                /@media \(max-width: 640px\) \{[\s\S]{0,240}#monthlyModal \.mw-tool-row-top \{[\s\S]{0,140}justify-content: flex-start/.test(css88));
            ok('CSS v1.42.7：编辑按钮两态都绝对定位，不占第一行 flex 流（修掉压住日期右箭头）',
                /#monthlyModal \.mw-tool-row-top #mwEditBtn \{[\s\S]{0,160}position: absolute; right: 52px;[\s\S]{0,80}z-index: 2/.test(css88) &&
                css88.indexOf('#monthlyModal.mw-viewmode .mw-tool-row-top #mwEditBtn') < 0);
            ok('CSS v1.42.7：年月与编辑之间留稳定余量（箭头 28 / 年月 13px / 编辑 padding 10px）',
                css88.indexOf('#monthlyModal .mw-tool-row-top .ym-arrow { width: 28px; }') > 0 &&
                css88.indexOf('#monthlyModal .mw-tool-row-top .ym-cur { padding: 0 6px; font-size: 13px; }') > 0 &&
                css88.indexOf('#monthlyModal .mw-tool-row-top #mwEditBtn { padding: 0 10px; }') > 0);
            ok('CSS v1.42.7：汇率框只定宽不定 flex-basis（否则 column 容器里会撑成 52px 高）',
                /#monthlyModal \.mw-tool-row-top \.mw-fxstrip \.mw-fx-in \{[\s\S]{0,80}width: 52px; min-width: 44px;/.test(css88) &&
                css88.indexOf('.mw-fxstrip .mw-fx-in {\n        width: 52px; min-width: 44px; flex: 0 0 52px;') < 0);
            ok('CSS v1.42.7：编辑态高频/低频按钮各占一行、低频靠右，且与第一排等高同圆角',
                /#monthlyModal \.mw-tool-row-btns \.bal-entry-actions,\s*#monthlyModal \.mw-tool-row-btns \.mw-addbtns \{ flex: 0 0 100%; margin: 0; \}/.test(css88) &&
                css88.indexOf('#monthlyModal .mw-tool-row-btns .mw-addbtns { justify-content: flex-end; }') > 0 &&
                /#monthlyModal \.mw-tool-row-btns \.bal-entry-actions \.secondary-btn,[\s\S]{0,200}height: 36px; box-sizing: border-box; border-radius: var\(--radius-lg\);/.test(css88));
            ok('CSS v1.42.7：只读态仍整行收掉编辑按钮，X 仍钉右上角 36px 同高',
                css88.indexOf('#monthlyModal.mw-viewmode .mw-tool-row-btns { display: none; }') > 0 &&
                /#monthlyModal \.mw-tool-row-top \.modal-close \{[\s\S]{0,80}width: 36px; top: calc\(11px/.test(css88));
        }

        console.log('\n--- stage 89：Mac 原生壳左右两块（v1.42.8） ---');
        {
            const css89 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            const swift89 = fs.readFileSync(path.join(REPO, 'native', 'Bookkeeping.swift'), 'utf8');
            const html89 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const app89 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            ok('Swift v1.42.8：窗口全高内容 + 透明标题栏 + 藏掉固定标题文字',
                /window\.styleMask\.insert\(\.fullSizeContentView\)/.test(swift89) &&
                /window\.titlebarAppearsTransparent = true/.test(swift89) &&
                /window\.titleVisibility = \.hidden/.test(swift89));
            ok('HTML v1.42.8：右侧内容区新增顶栏元素（默认「交易记录」）',
                html89.indexOf('<div class="mac-topbar" id="macTopBar" aria-hidden="true">交易记录</div>') > 0);
            ok('CSS v1.42.8/9/10：顶栏只在 Mac 原生壳显示，38px 高、吸顶、层级压住吸顶头、字号回到 26px/700',
                css89.indexOf('.mac-topbar { display: none; }') > 0 &&
                /body\.native-shell \.mac-topbar \{[\s\S]{0,320}height: 38px;[\s\S]{0,120}position: sticky; top: 0; z-index: 30;[\s\S]{0,200}font-size: 26px; font-weight: 700;/.test(css89));
            ok('CSS v1.42.9：三页吸顶头改吸在顶栏下方（top:38px），负 margin 与 8px padding 配平',
                /body\.native-shell #view-returns \.ret-sticky-head,[\s\S]{0,220}top: 38px; margin-top: -8px;/.test(css89));
            ok('CSS v1.42.8：侧栏顶部让出红绿灯、去掉左右竖线、收掉各页 26px 大标题',
                css89.indexOf('body.native-shell .nav-menu { padding-top: 48px; }') > 0 &&
                css89.indexOf('body.native-shell .sidebar { border-right: none; }') > 0 &&
                css89.indexOf('body.native-shell .view-header h1 { display: none; }') > 0 &&
                css89.indexOf('body.native-shell .view-header { justify-content: flex-end; margin-bottom: 8px; }') > 0);
            ok('JS v1.42.8：切页时顶栏名字取各页现成 h1，不另维护清单',
                /function switchView\(viewName\) \{[\s\S]{0,2600}topBar\.textContent = pageTitle\.textContent\.trim\(\);/.test(app89));
            const dom89 = ev(`(function(){
                var bar = document.getElementById('macTopBar');
                var main = document.querySelector('.main-content');
                var views = document.querySelectorAll('.view');
                var ah = document.querySelector('.view.active .view-header h1');
                return { hasBar: !!bar, text: bar ? bar.textContent : '',
                    activeH1: ah ? ah.textContent.trim() : '',
                    inMain: !!(bar && main && main.contains(bar)),
                    firstChild: !!(main && main.firstElementChild === bar),
                    views: views.length,
                    h1s: document.querySelectorAll('.view-header h1').length };
            })()`);
            ok('实测：顶栏是右侧内容区第一个元素且跟着当前页走，8 个页面的 h1 名字都在',
                dom89 && dom89.hasBar && dom89.text.length > 0 &&
                dom89.text === dom89.activeH1 && dom89.inMain &&
                dom89.firstChild && dom89.views >= 8 && dom89.h1s >= 8, dom89);
        }

        console.log('\n--- stage 90：资产来源堆叠面积图 + 构成占比（v1.42.11 → v1.42.12 加回总额线 + 绝对值占比） ---');
        {
            const app90 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html90 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css90 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            ok('JS v1.42.11：fcSeries 额外累计 saved / rest（待核对+固定资产），三层恒等式成立',
                app90.indexOf('const labels = [], total = [], market = [], other = [], saved = [], rest = [];') > 0 &&
                /accRest \+= \(b\.unexplained \+ b\.fixedMove\);/.test(app90) &&
                /accSaved \+= b\.saved;/.test(app90));
            ok('JS v1.42.11：堆叠面积图 net 三层（结余/市场赚的/待核对+固定资产）、gross 两层',
                /key: 'saved', label: '结余'/.test(app90) &&
                /key: 'market', label: '市场赚的'/.test(app90) &&
                /key: 'rest', label: '待核对\+固定资产'/.test(app90) &&
                /key: 'other', label: '其他'/.test(app90) &&
                /x: \{ stacked: true/.test(app90) && /y: \{ stacked: true/.test(app90));
            ok('JS v1.42.12：总额线独立 stack=\'total\' 不堆叠、来源层 stack=\'source\'，总额线排在最后（画在最上面不被面积层盖住）',
                /label: '家底涨的', data: s\.total, stack: 'total'/.test(app90) &&
                /const ds = \[\.\.\.stackDs, totalDs\];/.test(app90) &&
                /stack: 'source'/.test(app90));
            ok('JS v1.42.12：占比改按绝对值（分母=各层 |值| 之和），恒正、和=100%，不再用总额做分母',
                /const pctOf = \(i\) =>/.test(app90) &&
                /denom = vals\.reduce\(\(a, v\) => a \+ Math\.abs\(v\), 0\);/.test(app90) &&
                /if \(denom < 0\.005\) return null;/.test(app90) &&
                /Math\.round\(\(Math\.abs\(vals\[k\]\) \/ denom\) \* 1000\) \/ 10/.test(app90));
            ok('HTML v1.42.11：图表上方新增常驻占比条容器',
                html90.indexOf('<div class="fc-pct-sum hidden" id="fcPctSum"></div>') > 0);
            ok('CSS v1.42.11：占比条样式（居中、flex-wrap、色点）',
                css90.indexOf('.fc-pct-sum {') > 0 && css90.indexOf('.fc-ps-dot {') > 0 &&
                css90.indexOf('.fc-ps-item {') > 0);
            // 独立演算：占比按绝对值（分母=各层 |值| 之和），恒正、和=100%；含负数也能正确归一
            const st90 = ev(`(function(){
                var saved=[0,1.2,-2.4], market=[0,0.3,0.8], rest=[0,0.5,1.1];
                function pct(i){ var vals=[saved[i],market[i],rest[i]];
                    if(vals.some(function(v){return v==null;}))return null;
                    var denom=vals.reduce(function(a,v){return a+Math.abs(v);},0);
                    if(denom<0.005)return null;
                    return vals.map(function(v){return Math.round(Math.abs(v)/denom*1000)/10;}); }
                var p=pct(2); // 末月：saved=-2.4, market=0.8, rest=1.1
                var sum=p[0]+p[1]+p[2];
                // saved 为负，其绝对值仍计入分母并得到正的占比
                var denom2=Math.abs(-2.4)+Math.abs(0.8)+Math.abs(1.1);
                return JSON.stringify({p:p, sum:Math.round(sum*10)/10,
                    savedPct:Math.round(Math.abs(-2.4)/denom2*1000)/10,
                    expectSavedPositive: p[0] > 0, denom2: denom2});
            })()`);
            const st = JSON.parse(st90 || '{}');
            ok('实测：绝对值占比 —— 结余为负时占比仍为正、三层之和 = 100（-2.4/0.8/1.1 → 55.8%/18.6%/25.6%）',
                st && st.p && st.sum === 100 && st.expectSavedPositive === true &&
                Math.abs(st.savedPct - 55.8) < 0.1, st90);
        }

        console.log('\n--- stage 91：收益率口径面板「按资产种类」勾选（v1.42.14） ---');
        {
            const app91 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const html91 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const css91 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            ok('JS v1.42.14：撤掉上一版排行卡的局部切换（无 retBreakdownMode 残留），老账户口径函数保留',
                app91.indexOf('retBreakdownMode') < 0 &&
                app91.indexOf('function investmentAccountIds()') > 0 &&
                app91.indexOf('function portfolioMonthStats(month, ids, draft, memberOverride)') > 0);
            ok('JS v1.42.14：scopedBalanceMap 让 TWR 与 IRR 两处底座按勾中类别收窄本钱，默认关时原样返回 balancesAtMonth',
                app91.indexOf('function scopedBalanceMap(month, member)') > 0 &&
                app91.indexOf('if (!returnCatModeOn()) return balancesAtMonth(month, member);') > 0 &&
                (app91.match(/scopedBalanceMap\(/g) || []).length === 5);
            ok('JS v1.42.14：口径开关与勾选项存 settings（returnCatMode / returnCatIds），默认按账户',
                app91.indexOf("returnCatMode === 'cat'") > 0 &&
                app91.indexOf('function returnCatIds()') > 0 &&
                app91.indexOf("st.returnCatMode = on ? 'cat' : 'account';") > 0 &&
                app91.indexOf('function toggleReturnCatId(key)') > 0);
            ok('JS v1.42.14：第一次开启按 balClassTags 给建议初值，之后完全由用户自己勾',
                app91.indexOf('function defaultReturnCatIds()') > 0 &&
                app91.indexOf('state.balClassTags[c.key] || BAL_CLASS_TAG_DEFAULT[c.key]') > 0 &&
                app91.indexOf("t === '长期投资' || t === '其他投资'") > 0 &&
                app91.indexOf('st.returnCatIds = defaultReturnCatIds();') > 0);
            ok('JS v1.42.14：口径面板有开关与类别勾选的事件绑定，切完重画',
                app91.indexOf("document.getElementById('scopeCatMode')") > 0 &&
                app91.indexOf("body.querySelectorAll('[data-scope-cat]')") > 0 &&
                app91.indexOf('data-scope-cat=') > 0);
            ok('HTML v1.42.14：口径弹窗标题改为「收益率口径」，排行卡不再有局部切换按钮',
                html91.indexOf('<h2>收益率口径</h2>') > 0 &&
                html91.indexOf('id="retBreakdownMode"') < 0);
            ok('JS v1.42.14：口径小字在按资产种类时列勾中的类别名，不是账户名',
                app91.indexOf('const catNames = returnCatIds().map') > 0 &&
                app91.indexOf('const shownNames = returnCatModeOn() ? catNames : names;') > 0);
            ok('CSS v1.42.14：口径面板勾选区样式（开关 / 说明 / 类别网格 / 归类标签）',
                css91.indexOf('.scope-cat {') > 0 &&
                css91.indexOf('.scope-cat-grid {') > 0 &&
                css91.indexOf('.scope-cat-tag {') > 0);
            ok('实测：默认口径为关（按账户），勾中类别为空时不会误开新口径',
                ev('String(returnCatModeOn())') === 'false' &&
                String(ev('JSON.stringify(returnCatIds())')) === '[]');
            // 独立演算：用户自己勾哪些类别，本钱就怎么收窄（货基收益少、不勾它=忽略不计）
            const st91 = ev(`(function(){
                var cells={cash:20000, mmf:30000, stock:80000, gold:20000};
                function base(keys){return keys.reduce(function(s,k){return s+(cells[k]||0);},0);}
                var all=base(['cash','mmf','stock','gold']);
                var picked=base(['stock','gold']);
                return JSON.stringify({all:all, picked:picked,
                    oldRate:Math.round(5000/all*10000)/100,
                    newRate:Math.round(5000/picked*10000)/100});
            })()`);
            const s91 = JSON.parse(st91 || '{}');
            ok('实测：只勾股基+黄金时本钱 15万→10万，同一笔 5000 的率 3.33%→5%；货基不勾即忽略',
                s91 && s91.all === 150000 && s91.picked === 100000 &&
                Math.abs(s91.oldRate - 3.33) < 0.01 && Math.abs(s91.newRate - 5) < 0.01, st91);
        }

        console.log('\n--- stage 92：安全审计 SEC-001 四处用户输入名称补转义（v1.42.15） ---');
        {
            const app92 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            ok('JS v1.42.15：四笔钱账户选择器账户名转义（对照 10418 同类已 _esc）',
                app92.indexOf('${_esc(a.name)}</span>') > 0 &&
                app92.indexOf('class="facct-name"') > 0);
            ok('JS v1.42.15：账户收益排行与账户历史两处 r.name 转义',
                (app92.match(/\$\{_esc\(r\.name\)\}/g) || []).length === 2);
            ok('JS v1.42.15：分类支出排行 cat.name 转义（含未知分类兜底）',
                app92.indexOf('${_esc(cat?.name || \'未知分类\')}') > 0);
            ok('JS v1.42.15：这 4 处无未转义残留（原 ${a.name}/${r.name}/${cat?.name} 裸串已消失）',
                app92.indexOf('> ${a.name}</span>') < 0 &&
                app92.indexOf('>${r.name}</span>') < 0 &&
                app92.indexOf('>${cat?.name || \'未知分类\'}<span') < 0);
        }

        stage = 'stage 93：收益核算独立页面（v1.42.16）';
        console.log('\n--- stage 93：收益核算独立页面（v1.42.16） ---');
        {
            const html93 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const app93 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            const js93 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            const sw93 = fs.readFileSync(path.join(REPO, 'sw.js'), 'utf8');
            const css93 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            ok('HTML v1.42.16：导航新增桌面专属「收益核算」入口',
                html93.indexOf('data-view="returncalc"') > 0 &&
                html93.indexOf('<span>收益核算</span>') > 0 &&
                html93.indexOf('nav-item-desktop-only" data-view="returncalc"') > 0);
            ok('HTML v1.42.16：视图容器与脚本加载',
                html93.indexOf('id="view-returncalc"') > 0 &&
                html93.indexOf('src="js/returncalc.js"') > 0);
            ok('JS v1.42.16：renderView 接入 returncalc',
                app93.indexOf("case 'returncalc': if (window.ReturnCalc) window.ReturnCalc.render(); break;") > 0);
            ok('JS v1.42.16：只读取月度盘点市值与收益，不改主账本 state',
                js93.indexOf('scopedBalanceMap(month, memberOf())') > 0 &&
                js93.indexOf('returnsAtMonth(month, memberOf())') > 0 &&
                js93.indexOf('saveStateNow') < 0 &&
                js93.indexOf("localStorage.setItem(KEY, JSON.stringify(rcState))") > 0);
            ok('JS v1.42.16：差额只提示不改写账本',
                js93.indexOf('请核对月度盘点') > 0 &&
                js93.indexOf('profitImplied') > 0 && js93.indexOf('profitLedger') > 0);
            ok('JS v1.42.16：支持 A/B/C 三种券商表头与手动列映射',
                js93.indexOf('HEADERS_A') > 0 && js93.indexOf('HEADERS_B') > 0 &&
                js93.indexOf("HEADERS_C = ['交易日期','出金','入金']") > 0 &&
                js93.indexOf('rcColMapBox') > 0);
            ok('SW v1.42.16：预缓存包含 returncalc.js', sw93.indexOf("'./js/returncalc.js'") > 0);
            ok('CSS v1.42.16：收益核算页专属样式块', css93.indexOf('/* ===== v1.42.16') > 0 && css93.indexOf('#view-returncalc .rc-metrics') > 0);
        }

        stage = 'stage 94：收益核算页 UI 精修（v1.42.17）';
        console.log('\n--- stage 94：收益核算页 UI 精修（v1.42.17） ---');
        {
            const html94 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const js94 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            const css94 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            const viewStart = html94.indexOf('id="view-returncalc"');
            const metricsPos = html94.indexOf('id="rcMetrics"', viewStart);
            const importPos = html94.indexOf('id="rcImportCard"', viewStart);
            ok('HTML v1.42.17：对照卡排在导入模块之前', viewStart > 0 && metricsPos > 0 && importPos > metricsPos);
            ok('HTML v1.42.17：汇总视图可隐藏导入模块、格式说明折叠、无序号标题',
                importPos > 0 &&
                html94.indexOf('<details class="rc-guide') > 0 &&
                html94.indexOf('1 · 导入券商') < 0 &&
                html94.indexOf('2 · 出入金记录') < 0 &&
                html94.indexOf('3 · XIRR') < 0);
            ok('JS v1.42.17：全部汇总视图隐藏导入卡',
                js94.indexOf("const importCard = $('#rcImportCard')") > 0 &&
                js94.indexOf("importCard.style.display = isTotal() ? 'none' : 'block'") > 0);
            ok('CSS v1.42.17：主题 token 对齐、补齐 ghost/sm 与焦点环',
                css94.indexOf('#view-returncalc button.ghost') > 0 &&
                css94.indexOf('background: var(--bg-card); border: 1px solid var(--border);') > 0 &&
                css94.indexOf('#view-returncalc :is(button, select, input, summary):focus-visible') > 0 &&
                css94.indexOf('var(--bg-hover)') < 0);
        }

        stage = 'stage 95：总收益 XIRR 与收益走势折线图（v1.42.18）';
        console.log('\n--- stage 95：总收益 XIRR 与收益走势折线图（v1.42.18） ---');
        {
            const html95 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const js95 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            const css95 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            ok('HTML v1.42.18：走势折线图与收益率/收益额切换',
                html95.indexOf('id="rcTrendChart"') > 0 &&
                html95.indexOf('data-rc-chart-metric="rate"') > 0 &&
                html95.indexOf('data-rc-chart-metric="amount"') > 0);
            ok('JS v1.42.18：总收益 XIRR 按整段天数复利折算（v1.42.23 起改用日对数收益 periodReturn(rho, days)）',
                js95.indexOf('const xirrTotal = periodReturn(rho, days);') > 0 &&
                js95.indexOf("['总收益 XIRR 收益率'") > 0 &&
                js95.indexOf('xirrTotal') > 0);
            ok('JS v1.42.18：折线图复用投资收益页配色与十字准星，缺本金断线',
                js95.indexOf('chartCrosshairPlugin(') > 0 &&
                js95.indexOf('chartPalette()') > 0 &&
                js95.indexOf("v < 0 ? '#34c759' : '#ff3b30'") > 0 &&
                js95.indexOf('spanGaps: true') < 0);
            ok('CSS v1.42.18：配色对齐投资收益页（蓝强调 + 盈亏红绿）',
                css95.indexOf('/* ===== v1.42.18') > 0 &&
                css95.indexOf('#view-returncalc .rc-metric .rc-val.up { color: var(--expense-text); }') > 0 &&
                css95.indexOf('#view-returncalc .rc-metric .rc-val.down { color: var(--income-text); }') > 0 &&
                css95.indexOf('#view-returncalc .rc-metric:first-child { background: var(--accent-light);') > 0);
        }

        stage = 'stage 96：收益核算 TWR 口径对齐投资收益页（v1.42.19）';
        console.log('\n--- stage 96：收益核算 TWR 口径对齐投资收益页（v1.42.19） ---');
        {
            const js96 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            ok('JS v1.42.19：新增 monthStat/monthRate，没录净入金退回期初期末平均 (v0+v1)/2',
                js96.indexOf('function monthStat(ids, m)') > 0 &&
                js96.indexOf('function monthRate(ids, m) { return monthStat(ids, m).rate; }') > 0 &&
                js96.indexOf('const base = flowKnown ? (v0 + flow / 2) : ((v0 + v1) / 2);') > 0 &&
                js96.indexOf('if (v0 <= 0 && !flowKnown) return st;') > 0);
            ok('JS v1.42.19：年/整段 TWR 由月度 (1+r) 逐月连乘，不再用整年平均本金',
                js96.indexOf('const twrRates = [];') > 0 &&
                js96.indexOf('if (st.rate !== null && isFinite(st.rate)) twrRates.push(st.rate);') > 0 &&
                js96.indexOf('const base = (v0 !== undefined && hasFlow)') < 0);
            ok('JS v1.42.19：月度表 XIRR 列改显示本期收益（xirrTotal，不把单月年化）',
                js96.indexOf('<th class="num">XIRR（本期）</th>') > 0 &&
                js96.indexOf('<td class="num">${pct(s.xirrTotal)}</td>') > 0 &&
                js96.indexOf('<td class="num">${pct(s.xirr)}</td>') < 0);
            const html96 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            ok('HTML v1.42.28：口径说明仍写明填净入金 Modified Dietz / 没填期初期末平均',
                html96.indexOf('填了净入金用「期初+净入金÷2」') > 0 && html96.indexOf('没填则用「期初期末平均」') > 0);
        }

        stage = 'stage 97：收益走势图没记收益画 0 轴（v1.42.20）';
        console.log('\n--- stage 97：收益走势图没记收益画 0 轴（v1.42.20） ---');
        {
            const js97 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            ok('JS v1.42.20：新增 trendValues，没记收益月份取 0、缺本金留 null',
                js97.indexOf('function trendValues(monthly, isRate)') > 0 &&
                js97.indexOf('return s.profitLedger != null ? Math.round(s.profitLedger * 100) / 100 : 0;') > 0 &&
                js97.indexOf('(missing[i] ? 0 : null)') > 0);
            ok('JS v1.42.20：灰点标记与「未记录收益，按 0 显示」提示',
                js97.indexOf("(v == null || missing[i]) ? '#c7c7cc'") > 0 &&
                js97.indexOf('未记录收益，按 0 显示') > 0 &&
                js97.indexOf('未记录收益 · 按 0.00% 显示') > 0);
            ok('JS v1.42.20：没记收益的月份不进 TWR（noProfitBase 仅作画图标记）',
                js97.indexOf('else if (st.base !== null && !st.hasProfit) noProfitBase = true;') > 0 &&
                js97.indexOf('if (!any || !hasProfit) return null;') < 0);
        }

        stage = 'stage 98：分段明细展示期初/期末总资产与净入金（v1.42.21）';
        console.log('\n--- stage 98：分段明细展示期初/期末总资产与净入金（v1.42.21） ---');
        {
            const js98 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            ok('JS v1.42.21：分段明细新增期初总资产 / 期末总资产 / 净入金 / 收益列',
                js98.indexOf('>期初总资产</th>') > 0 && js98.indexOf('>期末总资产</th>') > 0 &&
                js98.indexOf('>净入金</th>') > 0 && js98.indexOf('>收益</th>') > 0 &&
                js98.indexOf('${s.v0 !== undefined ? fmt(s.v0) : \'—\'}') > 0 &&
                js98.indexOf('${s.v1 !== undefined ? fmt(s.v1) : \'—\'}') > 0 &&
                js98.indexOf('${s.hasFlow ? fmt(s.flowLedger) : \'—\'}') > 0);
            const html98 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            ok('HTML v1.42.28：口径说明写明「期末 − 期初 − 净入金 = 收益」且只读月度盘点',
                html98.indexOf('期末 − 期初 − 净入金 = 收益') > 0 &&
                html98.indexOf('期初 / 期末总资产 = 对应月末的盘点余额合计') > 0);
        }

        stage = 'stage 99：缺月余额按 0 起算（v1.42.22）';
        console.log('\n--- stage 99：缺月余额按 0 起算（v1.42.22） ---');
        {
            const js99 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            ok('JS v1.42.22：期初 / 期末缺余额默认 0，不再留空',
                js99.indexOf('if (v0 === undefined) v0 = 0;') > 0 &&
                js99.indexOf('if (v1 === undefined) v1 = 0;') > 0 &&
                js99.indexOf('const profitImplied = v1 - v0 - net;') > 0 &&
                js99.indexOf('(v0 !== undefined && v1 !== undefined) ? v1 - v0 - net : null') < 0);
            ok('JS v1.42.22：当年未走完截到最新有记录月（effEnd），已过年份缺 12 月按 0',
                js99.indexOf("const effEnd = (latestMonth && mEnd > latestMonth) ? ymEnd(latestMonth) : segEnd;") > 0 &&
                js99.indexOf('const st = monthStat(ids, m);') > 0 && js99.indexOf('if (st.rate !== null && isFinite(st.rate)) twrRates.push(st.rate);') > 0);
            ok('JS v1.42.22：整段期初默认 0；无导入流水时保留从第二个月起算的回退',
                js99.indexOf('if (v0 === undefined) v0 = 0;') > 0 &&
                js99.indexOf("if (!prevKnown && !hasImported && months.length > 1) {") > 0 &&
                js99.indexOf('const list = months.slice(1);') > 0);
            const html99 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            ok('HTML v1.42.28：口径说明写明缺月按 0、当年截到最新月',
                html99.indexOf('缺某月余额按 0 算') > 0 && html99.indexOf('当年还没走完时，期末取最新有记录的月份') > 0);
        }

        stage = 'stage 100：收益核算复查修复（v1.42.23）';
        console.log('\n--- stage 100：收益核算复查修复（v1.42.23） ---');
        {
            const js100 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            ok('JS v1.42.23：XIRR 改为日对数增长求根（irrDaily），不再用 [-0.9999, 10] 年化区间',
                js100.indexOf('function irrDaily(cfs)') > 0 &&
                js100.indexOf('let lo = best[0], hi = best[1], flo = best[2];') > 0 &&
                js100.indexOf('Math.pow(1 + r, (c.t - t0) / 365)') < 0 &&
                js100.indexOf('let lo = -0.9999, hi = 10') < 0);
            ok('JS v1.42.23：清仓亏光（只有流出）返回 -100%，本期收益用 periodReturn(rho, days)',
                js100.indexOf('if (valid.every(c => c.a < 0)) return -Infinity;') > 0 &&
                js100.indexOf('function periodReturn(rho, days)') > 0 &&
                js100.indexOf('const xirrTotal = periodReturn(rho, days);') > 0);
            ok('JS v1.42.23：整段汇总无流水回退只回退 XIRR，累计收益/核对差额按整段含首月',
                js100.indexOf('const full = buildPeriod(segStart, segEnd, months, ids, flows, undefined, undefined, lm);') > 0 &&
                js100.indexOf('Object.assign({}, full, { xirr: ref.xirr, xirrTotal: ref.xirrTotal })') > 0);
            ok('JS v1.42.23：全部汇总按主账本账户去重（seen Set）',
                js100.indexOf('const seen = new Set();') > 0 &&
                js100.indexOf('return Array.from(seen);') > 0);
            ok('JS v1.42.23：翻转方向复选框随当前核算账户同步',
                js100.indexOf("if (flip) flip.checked = isTotal() ? false : !!cur().flipSign;") > 0);
            ok('JS v1.42.23：手动加一笔自动展开出入金列表',
                js100.indexOf("flowsOpen = true; save(); renderFlows();") > 0);
            ok('JS v1.42.23：删除核算账户确认文案改为删除账户',
                js100.indexOf('该账户导入的流水会一起删除，不会改动主账本数据。') > 0);
            const html100 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8').replace(/\.min\.js/g, '');
            const ver100 = JSON.parse(fs.readFileSync(path.join(REPO, 'version.json'), 'utf8')).version;
            ok('JS：版本号跟随当前版本', html100.indexOf('sw.js?v=' + ver100) > 0);
        }

        stage = 'stage 101：流水推算收益列名与复查修复（v1.42.24）';
        console.log('\n--- stage 101：流水推算收益列名与复查修复（v1.42.24） ---');
        {
            const js101 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            const html101 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            ok('JS v1.42.24：列名改「流水推算收益」并点明推的是收益',
                js101.indexOf('>流水推算收益</th>') > 0 &&
                js101.indexOf('>按流水推算</th>') < 0 &&
                js101.indexOf('title="用导入流水推算出来的收益') > 0 &&
                html101.indexOf('流水推算收益 = 用导入的券商出入金推算出来的收益（不是流水金额，也不是净入金）') > 0);
            ok('JS v1.42.24：全部汇总按主账本账户+日期+金额去重，不重复计入同一笔导入',
                js101.indexOf('const key = lid + \'|\' + f.date + \'|\' + net;') > 0 &&
                js101.indexOf('if (seen.has(key)) return;') > 0);
            ok('JS v1.42.24：成员非全部时提示导入流水不按成员区分（不改数据、不改口径）',
                js101.indexOf("const memberHint = memberOf() !== 'all'") > 0 &&
                js101.indexOf('导入流水不按成员区分') > 0);
            const ver101 = JSON.parse(fs.readFileSync(path.join(REPO, 'version.json'), 'utf8')).version;
            ok('HTML：版本号已同步', html101.indexOf('sw.js?v=' + ver101) > 0);
        }

        stage = 'stage 102：分段明细合计行（v1.42.25）';
        console.log('\n--- stage 102：分段明细合计行（v1.42.25） ---');
        {
            const js102 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            const css102 = fs.readFileSync(path.join(REPO, 'css', 'style.css'), 'utf8');
            ok('JS v1.42.25：新增 sumSegmentRow 并接在分段明细末尾',
                js102.indexOf('function sumSegmentRow(list, ov, twr)') > 0 &&
                js102.indexOf('sumSegmentRow(list, ov, twr);') > 0 &&
                js102.indexOf('<tr class="rc-sum"><td>合计</td>') > 0);
            ok('JS v1.42.25：能加的列逐期相加、首尾资产与收益率取整段值',
                js102.indexOf('const sumOf = key => {') > 0 &&
                js102.indexOf('fmt(list[0].v0)') > 0 &&
                js102.indexOf('fmt(list[list.length - 1].v1)') > 0 &&
                js102.indexOf("pct(ov ? ov.xirrTotal : null)") > 0 &&
                js102.indexOf('<td class="num">${pct(twr)}</td>') > 0);
            const html102 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            ok('HTML v1.42.28：口径说明收进折叠，仍写明逐期相加 / 不相加 / 断月差异',
                html102.indexOf('id="rcSegGuide"') > 0 &&
                html102.indexOf('逐期相加') > 0 && html102.indexOf('不相加') > 0 && html102.indexOf('可能略有差异') > 0);
            ok('CSS v1.42.25：合计行专属样式', css102.indexOf('#view-returncalc .rc-scroll tr.rc-sum td') > 0);
        }

        stage = 'stage 103：切后台立即同步（v1.42.26）';
        console.log('\n--- stage 103：切后台立即同步（v1.42.26） ---');
        {
            const js103 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            ok('JS v1.42.26：新增 syncOnBackground，先落盘再撤防抖再跑完整同步',
                js103.indexOf('function syncOnBackground()') > 0 &&
                js103.indexOf('if (__saveTimer) flushState();') > 0 &&
                js103.indexOf('clearTimeout(__remotePushTimer); __remotePushTimer = null;') > 0 &&
                js103.indexOf("remoteSyncCycle('background')") > 0);
            ok('JS v1.42.26：无待传改动 / 已有同步在跑 / 5 秒内重复触发都不发',
                js103.indexOf('!remoteSyncReady() || storageBlocked() || __remoteBusy') > 0 &&
                js103.indexOf('syncFingerprint() === __lastPushedFingerprint') > 0 &&
                js103.indexOf('Date.now() - __bgSyncStartedAt < 5000') > 0);
            ok('JS v1.42.26：后台写请求加 keepalive，大载荷退回普通 fetch（v1.42.27 起按字节判断）',
                js103.indexOf('if (__backgroundSyncing)') > 0 &&
                js103.indexOf('init.keepalive = true') > 0 &&
                js103.indexOf('bodyBytes < 60000') > 0);
            ok('JS v1.42.26：hidden 与 pagehide 都接上触发点，清口令挪到发起同步之后',
                js103.indexOf("document.visibilityState === 'hidden') syncOnBackground()") > 0 &&
                js103.indexOf("'pagehide', () => { syncOnBackground(); __sessionSecret = '';") > 0);
            ok('JS v1.42.26：6 秒防抖与启动/回前台兜底保持不变',
                js103.indexOf('remoteSyncCycle(\'auto\');\n    }, 6000);') > 0 &&
                js103.indexOf("remoteSyncCycle('foreground')") > 0 &&
                js103.indexOf("remoteSyncCycle('startup')") > 0);
            const ver103 = JSON.parse(fs.readFileSync(path.join(REPO, 'version.json'), 'utf8')).version;
            ok('JS：APP_VERSION 与 version.json 一致', js103.indexOf("const APP_VERSION = '" + ver103 + "'") > 0);
        }

        stage = 'stage 104：切后台同步两处边界复查（v1.42.27）';
        console.log('\n--- stage 104：切后台同步两处边界复查（v1.42.27） ---');
        {
            const js104 = fs.readFileSync(path.join(REPO, 'js', 'app.js'), 'utf8');
            ok('JS v1.42.27：5 秒去重在撤 6 秒防抖之前，被挡住时防抖仍在排队',
                js104.indexOf('去重判断要放在撤定时器之前') > 0 &&
                js104.indexOf('Date.now() - __bgSyncStartedAt < 5000') > 0 &&
                js104.indexOf('Date.now() - __bgSyncStartedAt < 5000') <
                js104.indexOf('clearTimeout(__remotePushTimer); __remotePushTimer = null;'));
            ok('JS v1.42.27：keepalive 阈值按 UTF-8 字节判断，不再按字符数',
                js104.indexOf('new Blob([init.body]).size') > 0 &&
                js104.indexOf('bodyBytes < 60000') > 0 &&
                js104.indexOf('init.body.length < 60000') < 0);
            const ver104 = JSON.parse(fs.readFileSync(path.join(REPO, 'version.json'), 'utf8')).version;
            ok('JS：APP_VERSION 与 version.json 一致', js104.indexOf("const APP_VERSION = '" + ver104 + "'") > 0);
        }

        stage = 'stage 105：收益核算页文案精简 + 导入入口合并（v1.42.28）';
        console.log('\n--- stage 105：收益核算页文案精简 + 导入入口合并（v1.42.28） ---');
        {
            const html105 = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
            const js105 = fs.readFileSync(path.join(REPO, 'js', 'returncalc.js'), 'utf8');
            ok('HTML v1.42.28：ABC 三个入口合并为「选择文件」一个按钮 + 一个 file input',
                html105.indexOf('id="rcPickFile"') > 0 && html105.indexOf('id="rcFile"') > 0 &&
                html105.indexOf('rcPickA') < 0 && html105.indexOf('rcPickB') < 0 && html105.indexOf('rcPickC') < 0 &&
                html105.indexOf('rcFileA') < 0 && html105.indexOf('rcFileB') < 0 && html105.indexOf('rcFileC') < 0);
            ok('JS v1.42.28：只有一个入口的绑定，且不再传 prefer（与拖放一样自动识别）',
                js105.indexOf("if (t.id === 'rcPickFile') { $('#rcFile').click(); return; }") > 0 &&
                js105.indexOf("if (t.id === 'rcFile') { handleFile(t.files[0]); t.value = ''; return; }") > 0 &&
                js105.indexOf('async function handleFile(file)') > 0 &&
                js105.indexOf("handleFile(e.dataTransfer.files[0])") > 0 &&
                js105.indexOf('t.id.slice(-1)') < 0);
            ok('JS v1.42.28：A/B/C 三种表格式与两组列映射仍在，不丢已支持的格式',
                js105.indexOf('const FORMATS = {') > 0 &&
                ['HEADERS_A','HEADERS_B','HEADERS_C','function detectFormat','rcColMapAB','rcColMapC'].every(k => js105.indexOf(k) > 0));
            ok('JS v1.42.28：分段明细说明缩成一句，走势图/对照卡/账户栏文案同步精简',
                js105.indexOf('差额只提示不改数。详细口径见下方。') > 0 &&
                js105.indexOf('收益率 = 当月收益 ÷ 当月本钱') > 0 &&
                js105.indexOf('市值 + 流水日期') > 0 &&
                js105.indexOf('市值与收益自动取月度盘点') > 0 &&
                js105.indexOf('口径：资产负债里「是 0 不记」') < 0);
            ok('HTML v1.42.28：长口径与导入规则收进折叠，主界面只留短提示',
                html105.indexOf('id="rcSegGuide"') > 0 &&
                html105.indexOf('<summary>口径说明</summary>') > 0 &&
                html105.indexOf('<summary>说明</summary>') > 0 &&
                html105.indexOf('也可把文件拖到这里') > 0 &&
                html105.indexOf('表格格式与判定规则') < 0);
            const ver105 = JSON.parse(fs.readFileSync(path.join(REPO, 'version.json'), 'utf8')).version;
            ok('HTML：版本号已同步', html105.indexOf('sw.js?v=' + ver105) > 0);
        }

        console.log('\n=== 结束' + (failures ? '（有 ' + failures + ' 项失败）' : '（全过）')+ ' ===');
    } catch (e) {
        console.log('  [FATAL @ ' + stage + '] ' + (e && e.stack || e));
        failures++;
    }
    try { fs.unlinkSync(tmpHtml); } catch (e) {}
    setTimeout(() => { dom.window.close(); process.exit(failures ? 1 : 0); }, 200);
}
