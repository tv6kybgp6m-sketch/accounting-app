/* ============================================================
   收益核算（v1.42.16）
   独立视图，只读取主账本的月度盘点市值与收益，不改写 state。
   市值 / 收益额 = 月度盘点；每笔进出的日期精度 = 导入的券商流水。
   数据存 bk_xirr_lab_v1，与主账本 bookkeeping_app_data 分开。
   ============================================================ */
(function () {
'use strict';

const KEY = 'bk_xirr_lab_v1';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toHalf = s => String(s).replace(/[\uFF10-\uFF19]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
const num = s => {
    let t = toHalf(s == null ? '' : s).replace(/[－—–−]/g, '-').replace(/[,，\s¥￥元]/g, '');
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    const n = parseFloat(t);
    if (!isFinite(n)) return NaN;
    return neg ? -Math.abs(n) : n;
};
const fmt = (n, d = 2) => (n == null || !isFinite(n)) ? '—' : n.toLocaleString('zh-CN', {minimumFractionDigits:d, maximumFractionDigits:d});
const pct = n => (n == null || !isFinite(n)) ? '—' : (n * 100).toFixed(2) + '%';
const todayYMD = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const ym = d => String(d || '').slice(0, 7);
const yr = d => String(d || '').slice(0, 4);
const ymEnd = m => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10); };
const yrEnd = y => y + '-12-31';
const prevMonth = m => {
    const [y, mo] = String(m || '').split('-').map(Number);
    if (!y || !mo) return '';
    return mo === 1 ? `${y-1}-12` : `${y}-${String(mo-1).padStart(2,'0')}`;
};
const FIELDS = ['startDate','startVal','endDate','endVal','flows','snapshots','ratesText','flipSign','ledgerAccountId'];

/* ---------- 状态（与试验页同源，老数据自动迁移） ---------- */
const newAcc = name => ({
    name: name || '新账户', ledgerAccountId: '',
    startDate:'', startVal: 0, endDate: todayYMD(), endVal: '',
    flows: [], snapshots: [], ratesText: '', flipSign: false
});
function migrate(raw) {
    raw = raw || {};
    if (raw.accounts && Object.keys(raw.accounts).length) {
        const accounts = {};
        Object.keys(raw.accounts).forEach(k => {
            accounts[k] = Object.assign(newAcc(), raw.accounts[k] || {});
            if (!Array.isArray(accounts[k].flows)) accounts[k].flows = [];
            if (!Array.isArray(accounts[k].snapshots)) accounts[k].snapshots = [];
        });
        const active = raw.active === '__total__' || accounts[raw.active] ? raw.active : Object.keys(accounts)[0];
        return { accounts, active, view: raw.view || 'all' };
    }
    const a = newAcc(raw.name || '账户 1');
    FIELDS.forEach(k => { if (raw[k] !== undefined) a[k] = raw[k]; });
    if (!Array.isArray(a.flows)) a.flows = [];
    if (!Array.isArray(a.snapshots)) a.snapshots = [];
    return { accounts: { a1: a }, active: 'a1', view: raw.view || 'all' };
}
let rcState;
try { rcState = migrate(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch(e) { rcState = migrate(null); }
const cur = () => rcState.accounts[rcState.active];
const isTotal = () => rcState.active === '__total__';
function save() { try { localStorage.setItem(KEY, JSON.stringify(rcState)); } catch(e) {} }

/* ---------- XIRR / 连乘 / 最大成本 ---------- */
// 解「日对数增长率」rho：NPV(rho) = Σ 金额 × e^(-rho·天数) = 0。
// 不直接在年化速率上二分：一个月 +30% 年化就超过 1000%、-60% 年化早跌破 -100%，
// 旧区间 [-0.9999, 10] 会把这种月份误判成无解，XIRR（本期）显示 —。
function irrDaily(cfs) {
    const valid = cfs.filter(c => c.date && isFinite(c.amount) && c.amount !== 0)
        .map(c => ({ t: Date.parse(c.date + 'T00:00:00Z') / 86400000, a: c.amount }))
        .sort((x, y) => x.t - y.t);
    if (!valid.length || valid.every(c => c.a > 0)) return null;
    if (valid.every(c => c.a < 0)) return -Infinity;   // 只投进、没有期末收回 → 本金亏光 -100%
    const t0 = valid[0].t;
    const npv = rho => {
        let emax = -Infinity;
        const exps = valid.map(c => -rho * (c.t - t0));
        for (const e of exps) if (e > emax) emax = e;
        let s = 0;
        for (let i = 0; i < valid.length; i++) s += valid[i].a * Math.exp(exps[i] - emax);
        return s;   // 与真实 NPV 同号（已按最大指数缩放，不会上溢/下溢）
    };
    // rho ∈ [-10, 10] 覆盖一天跌 99.995% 到一天涨 2 万倍的任意期间收益；
    // 多解时取离 0 最近的变号区间（常规现金流只有一个解）
    let best = null;
    for (let k = -40; k < 40; k++) {
        const a = k * 0.25, b = a + 0.25, fa = npv(a), fb = npv(b);
        if (!isFinite(fa) || !isFinite(fb)) continue;
        if (fa === 0) return a;
        if (fa * fb < 0 && (!best || Math.abs(a + b) < Math.abs(best[0] + best[1]))) best = [a, b, fa];
    }
    if (!best) return null;
    let lo = best[0], hi = best[1], flo = best[2];
    for (let i = 0; i < 120; i++) {
        const mid = (lo + hi) / 2, fm = npv(mid);
        if (mid === lo || mid === hi) break;
        if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
}
function periodReturn(rho, days) {
    if (rho == null || rho === null || !(days > 0)) return null;
    if (rho === -Infinity) return -1;
    const v = Math.exp(rho * days) - 1;
    return isFinite(v) ? v : null;
}
function xirr(cfs) {
    const rho = irrDaily(cfs);
    if (rho == null) return null;
    if (rho === -Infinity) return -1;
    const x = Math.exp(rho * 365) - 1;
    return isFinite(x) ? x : null;
}
function chainLinked(rates) {
    if (!rates.length) return null;
    return rates.reduce((acc, r) => acc * (1 + r), 1) - 1;
}
function maxCostBasis(v0, flows) {
    let peak = isFinite(v0) ? v0 : 0, cum = isFinite(v0) ? v0 : 0;
    flows.slice().sort((a, b) => a.date.localeCompare(b.date)).forEach(f => { cum += f.net; if (cum > peak) peak = cum; });
    return peak;
}
function maxCostRate(v0, v1, flows) {
    if (!isFinite(v0) || !isFinite(v1)) return null;
    const peak = maxCostBasis(v0, flows);
    const profit = v1 - v0 - flows.reduce((s, f) => s + f.net, 0);
    return peak > 0 ? profit / peak : null;
}

/* ---------- 主账本只读取数 ---------- */
function ledger() { return typeof state === 'undefined' ? null : state; }
function ledgerAccounts() {
    const st = ledger();
    return (st && Array.isArray(st.accounts)) ? st.accounts.filter(a => a.kind === 'asset') : [];
}
function ledgerIdOf(a) {
    if (a.ledgerAccountId && ledgerAccounts().some(x => x.id === a.ledgerAccountId)) return a.ledgerAccountId;
    const hit = ledgerAccounts().find(x => x.name === a.name);
    return hit ? hit.id : '';
}
function ledgerNameOf(id) {
    const hit = ledgerAccounts().find(x => x.id === id);
    return hit ? hit.name : id;
}
function memberOf() { const st = ledger(); return st ? st.balanceOwner : 'all'; }
function monthValue(id, month) {
    if (!id || !month || typeof scopedBalanceMap !== 'function') return undefined;
    const map = scopedBalanceMap(month, memberOf());
    return map && map[id] !== undefined ? Number(map[id]) || 0 : undefined;
}
function monthProfit(id, month) {
    if (!id || !month || typeof returnsAtMonth !== 'function') return undefined;
    const map = returnsAtMonth(month, memberOf());
    return map && map[id] !== undefined ? Number(map[id]) || 0 : undefined;
}
function monthFlow(id, month) {
    const st = ledger();
    if (!st || !id || !month) return undefined;
    const who = memberOf();
    let sum = 0, known = false;
    (st.returns || []).forEach(r => {
        if (r.month !== month || r.accountId !== id) return;
        if (who !== 'all' && r.member !== who) return;
        if (r.flow === undefined || r.flow === null || r.flow === '') return;
        sum += Number(r.flow) || 0; known = true;
    });
    return known ? sum : undefined;
}
function allLedgerMonths() {
    const st = ledger();
    const set = new Set();
    if (st) {
        (st.balances || []).forEach(b => { if (b.month) set.add(b.month); });
        (st.returns || []).forEach(r => { if (r.month) set.add(r.month); });
    }
    return Array.from(set).sort();
}
function selectedIds() {
    if (isTotal()) {
        // 两个核算账户可能关联到同一个主账本账户：汇总时去重，避免余额和收益被算两遍
        const seen = new Set();
        Object.keys(rcState.accounts).forEach(k => { const id = ledgerIdOf(rcState.accounts[k]); if (id) seen.add(id); });
        return Array.from(seen);
    }
    const id = ledgerIdOf(cur());
    return id ? [id] : [];
}
function selectedFlows() {
    if (isTotal()) {
        // 两个核算账户关联同一主账本账户时（selectedIds 已去重），同一笔导入会被收两遍，
        // 让「流水推算收益」凭空少一截；按「主账本账户 + 日期 + 金额方向」去掉完全重复的记录。
        const out = [], seen = new Set();
        Object.keys(rcState.accounts).forEach(k => {
            const a = rcState.accounts[k];
            const lid = ledgerIdOf(a);
            if (!lid) return;
            a.flows.forEach(f => {
                const net = num(f.amt) * (f.dir === 'out' ? -1 : 1);
                if (f.date && isFinite(net) && net !== 0) {
                    const key = lid + '|' + f.date + '|' + net;
                    if (seen.has(key)) return;
                    seen.add(key);
                    out.push({ date: f.date, net });
                }
            });
        });
        return out.sort((a, b) => a.date.localeCompare(b.date));
    }
    return (cur().flows || []).map(f => ({ date: f.date, net: num(f.amt) * (f.dir === 'out' ? -1 : 1) }))
        .filter(f => f.date && isFinite(f.net) && f.net !== 0)
        .sort((a, b) => a.date.localeCompare(b.date));
}
function sumMonth(ids, month, fn) {
    let sum = 0, known = false;
    ids.forEach(id => {
        const v = fn(id, month);
        if (v !== undefined) { sum += v; known = true; }
    });
    return known ? sum : undefined;
}
function tolOf(movement) {
    if (typeof reconTolerance === 'function') return reconTolerance(Math.abs(movement));
    return Math.max(50, Math.abs(movement) * 0.01);
}

/* ---------- 导入解析（A/B/C 三种券商表格） ---------- */
const HEADERS_A = ['序号','交收日期','发生日期','证券代码','证券名称','交易类别','成交数量','成交均价','成交金额','发生金额','佣金','交易规费','印花税','过户费','交易市场'];
const HEADERS_B = ['证券代码','成交日期','成交价格','成交数量','发生金额','资金余额','剩余数量','合同编号','业务名称','印花税','佣金','经手费','证管费','结算费','过户费','其他费用','币种'];
const HEADERS_C = ['交易日期','出金','入金'];
const FORMATS = {
    A: { headers: HEADERS_A, label: 'A 类（15 列）', dateKeys: ['发生日期','交收日期'], catKeys: ['交易类别'], amtKeys: ['发生金额','成交金额'], nameKeys: ['证券名称','证券代码'], keyCols: ['发生日期','交易类别'] },
    B: { headers: HEADERS_B, label: 'B 类（17 列）', dateKeys: ['成交日期'], catKeys: ['业务名称'], amtKeys: ['发生金额'], nameKeys: ['证券代码'], keyCols: ['成交日期','业务名称'] },
    C: { headers: HEADERS_C, label: 'C 类（出入金分列）', dateKeys: ['交易日期'], catKeys: [], amtKeys: ['入金','出金'], nameKeys: [], keyCols: ['出金','入金'] }
};
const EXT_IN = /银证转入|银行转证券|银行转存|银证转存|转入|入金|存管转入|资金转入|银证转账.*入|转存/;
const EXT_OUT = /银证转出|证券转银行|银行转取|银证转取|转出|出金|存管转出|资金转出|银证转账.*出|转取/;
const EXT_ANY = /银证|银行转|转银行|转入|转出|入金|出金|转存|转取|资金划转|三方存管/;
const normCell = c => String(c || '').replace(/\s/g, '').replace(/[*▲▼]/g, '');
function headerHits(row, headers) { return headers.filter(h => (row || []).some(c => normCell(c) === h)).length; }
function detectFormat(rows, prefer) {
    let best = null, bestScore = -1, bestRow = 0;
    for (let i = 0; i < Math.min(rows.length, 30); i++) {
        const raw = rows[i] || [], cells = raw.map(normCell);
        ['A','B','C'].forEach(f => {
            const spec = FORMATS[f], other = FORMATS[f === 'A' ? 'B' : 'A'];
            const hit = headerHits(raw, spec.headers);
            const unique = spec.headers.filter(h => !other.headers.includes(h) && cells.includes(h)).length;
            const keyHit = spec.keyCols.filter(k => cells.includes(k)).length;
            const score = unique * 3 + keyHit * 4 + hit + (prefer === f ? 0.5 : 0);
            if ((unique >= 1 || hit >= 3) && score > bestScore) { bestScore = score; best = f; bestRow = i; }
        });
    }
    return best ? { fmt: best, h: bestRow, hits: headerHits(rows[bestRow], FORMATS[best].headers) }
                : { fmt: prefer || 'A', h: 0, hits: 0 };
}
function colMap(header, headers) {
    const map = {};
    (header || []).forEach((c, i) => { const k = normCell(c); if (k) map[k] = i; });
    return map;
}
function pickCol(map, exact, fuzzy) {
    for (const k of exact) if (map[k] !== undefined) return k;
    const keys = Object.keys(map);
    for (const p of fuzzy) { const hit = keys.find(k => p.test(k)); if (hit) return hit; }
    return '';
}
function classify(cat, amount, flip) {
    const c = String(cat || '').trim(), sign = flip ? -1 : 1;
    if (EXT_IN.test(c) || EXT_OUT.test(c) || EXT_ANY.test(c)) return { ext: true, amount: amount * sign };
    return { ext: false, amount: 0 };
}
function decodeBytes(buf) {
    for (const enc of ['utf-8', 'gbk']) {
        try { return new TextDecoder(enc, {fatal: enc === 'gbk'}).decode(buf); } catch(e) {}
    }
    return new TextDecoder('utf-8').decode(buf);
}
function parseCSV(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
    const sep = (lines[0] || '').includes('\t') ? '\t' : ',';
    const rows = [];
    for (const line of lines) {
        const row = []; let cell = '', quoted = false;
        for (let i = 0; i < line.length; i++) {
            const c = line[i];
            if (c === '"') { if (quoted && line[i+1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
            else if (c === sep && !quoted) { row.push(cell.trim()); cell = ''; }
            else cell += c;
        }
        row.push(cell.trim()); rows.push(row);
    }
    return rows;
}
function parseHtmlTable(text) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    return Array.from(doc.getElementsByTagName('tr')).map(tr =>
        Array.from(tr.children).map(td => (td.textContent || '').trim()));
}
async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('当前浏览器不支持解压 xlsx，请另存为 CSV 再导入');
    const ds = new DecompressionStream('deflate-raw');
    const src = new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } });
    return new Uint8Array(await new Response(src.pipeThrough(ds)).arrayBuffer());
}
async function readXlsx(buf) {
    const b = new Uint8Array(buf), dv = new DataView(buf);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
        if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 xlsx 文件');
    const cnt = dv.getUint16(eocd + 10, true), cdOff = dv.getUint32(eocd + 16, true);
    const entries = {}; let p = cdOff;
    for (let i = 0; i < cnt; i++) {
        if (dv.getUint32(p, true) !== 0x02014b50) break;
        const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
        const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
        const loff = dv.getUint32(p + 42, true);
        const name = decodeBytes(b.slice(p + 46, p + 46 + nlen)).replace(/\uFEFF/, '');
        const lname = dv.getUint16(loff + 26, true), lextra = dv.getUint16(loff + 28, true);
        const start = loff + 30 + lname + lextra;
        const raw = b.slice(start, start + csize);
        entries[name] = method === 0 ? raw : await inflateRaw(raw);
        p += 46 + nlen + elen + clen;
    }
    const parser = new DOMParser();
    const xml = name => parser.parseFromString(decodeBytes(entries[name]), 'application/xml');
    let shared = [];
    if (entries['xl/sharedStrings.xml']) {
        shared = Array.from(xml('xl/sharedStrings.xml').getElementsByTagName('si')).map(si =>
            Array.from(si.getElementsByTagName('t')).map(t => t.textContent || '').join(''));
    }
    let sheetName = 'xl/worksheets/sheet1.xml';
    if (entries['xl/workbook.xml']) {
        const wb = xml('xl/workbook.xml');
        const rels = entries['xl/_rels/workbook.xml.rels'] ? xml('xl/_rels/workbook.xml.rels') : null;
        const first = wb.getElementsByTagName('sheet')[0];
        if (rels && first) {
            const rel = Array.from(rels.getElementsByTagName('Relationship')).find(r => r.getAttribute('Id') === first.getAttribute('r:id'));
            if (rel) { const t = rel.getAttribute('Target').replace(/^\/?xl\//, ''); sheetName = 'xl/' + t.replace(/^\//, ''); }
        }
    }
    if (!entries[sheetName]) throw new Error('找不到工作表 ' + sheetName);
    const doc = xml(sheetName), out = [];
    const colIdx = ref => { const m = /^([A-Z]+)/.exec(ref || ''); if (!m) return 0; let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
    for (const row of Array.from(doc.getElementsByTagName('row'))) {
        const arr = [];
        for (const c of Array.from(row.getElementsByTagName('c'))) {
            const idx = colIdx(c.getAttribute('r')), t = c.getAttribute('t');
            let val = '';
            if (t === 's') { const v = c.getElementsByTagName('v')[0]; val = shared[Number(v && v.textContent)] || ''; }
            else if (t === 'inlineStr') val = Array.from(c.getElementsByTagName('t')).map(x => x.textContent || '').join('');
            else { const v = c.getElementsByTagName('v')[0]; val = v ? v.textContent : ''; }
            arr[idx] = val;
        }
        out.push(arr);
    }
    return out;
}
function excelDate(v) {
    if (v == null || v === '') return '';
    const s = toHalf(String(v).trim());
    if (/^\d{4}[-/年.]\d{1,2}[-/月.]\d{1,2}/.test(s)) {
        const m = s.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
        return `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
    }
    if (/^\d{8}$/.test(s)) return `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}`;
    if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(s)) {
        const m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
        return `${m[3]}-${m[1].padStart(2,'0')}-${m[2].padStart(2,'0')}`;
    }
    if (/^\d{5}(\.\d+)?$/.test(s)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000).toISOString().slice(0, 10);
    return '';
}
function parseRows(rows, prefer, overrides) {
    overrides = overrides || {};
    const det = detectFormat(rows, prefer), spec = FORMATS[det.fmt];
    const map = colMap(rows[det.h], spec.headers);
    const get = (r, col) => col && map[col] !== undefined && r[map[col]] !== undefined ? String(r[map[col]]).trim() : '';
    if (det.fmt === 'C') {
        const dateCol = overrides.date || pickCol(map, spec.dateKeys, [/日期/, /时间/]);
        const outCol = overrides.out || pickCol(map, ['出金'], [/出金/, /转出/, /取款/]);
        const inCol = overrides.in || pickCol(map, ['入金'], [/入金/, /转入/, /存款/]);
        const out = [];
        for (let i = det.h + 1; i < rows.length; i++) {
            const r = rows[i] || [];
            if (!r.some(c => String(c || '').trim())) continue;
            const date = excelDate(get(r, dateCol));
            if (!date) continue;
            const inRaw = inCol ? num(get(r, inCol)) : NaN, outRaw = outCol ? num(get(r, outCol)) : NaN;
            if (isFinite(inRaw) && inRaw !== 0) { const amount = Math.abs(inRaw); out.push({ date, cat: '入金', name: '', amount, ext: true, signed: amount, checked: true, fmt: 'C' }); }
            if (isFinite(outRaw) && outRaw !== 0) { const amount = -Math.abs(outRaw); out.push({ date, cat: '出金', name: '', amount, ext: true, signed: amount, checked: true, fmt: 'C' }); }
        }
        out.fmt = 'C'; out.h = det.h;
        out.header = (rows[det.h] || []).map(normCell).filter(Boolean);
        out.cols = { dateCol, outCol, inCol };
        out.cats = Array.from(new Set(out.map(r => r.cat).filter(Boolean)));
        return out;
    }
    const dateCol = overrides.date || pickCol(map, spec.dateKeys, [/日期/, /时间/]);
    const catCol = overrides.cat || pickCol(map, spec.catKeys, [/业务/, /类别/, /摘要/, /交易类型/, /备注/]);
    const amtCol = overrides.amt || pickCol(map, spec.amtKeys, [/发生金额/, /金额/]);
    const nameCol = pickCol(map, spec.nameKeys, [/证券名称/, /证券代码/, /名称/]);
    const flip = !!cur().flipSign, out = [];
    for (let i = det.h + 1; i < rows.length; i++) {
        const r = rows[i] || [];
        if (!r.some(c => String(c || '').trim())) continue;
        const date = excelDate(get(r, dateCol)), cat = get(r, catCol), amt = num(get(r, amtCol));
        if (!date || !isFinite(amt)) continue;
        const j = classify(cat, amt, flip);
        out.push({ date, cat, name: get(r, nameCol), amount: amt, ext: j.ext, signed: j.amount, checked: j.ext, fmt: det.fmt });
    }
    out.fmt = det.fmt; out.h = det.h;
    out.header = (rows[det.h] || []).map(normCell).filter(Boolean);
    out.cols = { dateCol, catCol, amtCol, nameCol };
    out.cats = Array.from(new Set(out.map(r => r.cat).filter(Boolean)));
    return out;
}

/* ---------- 月度收益率：与投资收益页 portfolioMonthStats 同口径 ---------- */
// 铁律：只有「本金已知」的账户（上月记过余额，或本月录了净入金）才进收益率。
// 有录净入金 → Modified Dietz：base = 期初 + 净入金 / 2；
// 没录净入金 → 退化成期初期末平均 (v0 + v1) / 2（不再因为某月没填净入金就把整月丢掉）。
function monthStat(ids, m) {
    const prev = prevMonth(m);
    let v0 = 0, v1 = 0, profit = 0, flow = 0;
    let hasProfit = false, flowKnown = false, any = false;
    ids.forEach(id => {
        const pv = monthValue(id, prev), cv = monthValue(id, m), fv = monthFlow(id, m);
        const fk = fv !== undefined, curKnown = cv !== undefined;
        const capKnown = pv !== undefined || fk;
        if (!(capKnown && (fk || curKnown))) return;   // 本金未知的账户从分子分母同时剔除
        any = true;
        if (pv !== undefined) v0 += pv;
        if (curKnown) v1 += cv;
        const p = monthProfit(id, m);
        if (p !== undefined) { profit += p; hasProfit = true; }
        if (fk) { flow += fv; flowKnown = true; }
    });
    const st = { rate: null, base: null, hasProfit };
    if (!any) return st;
    if (v0 <= 0 && !flowKnown) return st;              // 期初 0 又没录净入金：宁可不给数
    const base = flowKnown ? (v0 + flow / 2) : ((v0 + v1) / 2);
    if (!(base > 0)) return st;
    st.base = base;
    if (hasProfit) st.rate = profit / base;            // 没记收益 → rate 仍为 null（不伪造 0% 进账本口径）
    return st;
}
function monthRate(ids, m) { return monthStat(ids, m).rate; }

/* ---------- 分段计算：市值与收益取月度盘点，进出日期取导入流水 ---------- */
// 余额口径：用户在资产负债里「是 0 就不记」→ 月度盘点里没有某个月的余额 = 那月为 0。
//  · 期初缺（账户首月、清仓后重新入金）：默认按 0 起算，不必手填起始资金；
//  · 期末缺：月份已过去（≤ 最新有数据的月份）也按 0；但「当年还没走完」不能当 0，
//    截到最新有记录的月份为止，免得把进行中的一年算成暴跌。
function buildPeriod(segStart, segEnd, monthsInSeg, ids, flows, fallbackStart, fallbackEnd, latestMonth) {
    const mStart = ym(segStart), mEnd = ym(segEnd);
    const prevM = prevMonth(mStart);
    let v0 = sumMonth(ids, prevM, monthValue);
    if (v0 === undefined && fallbackStart !== undefined && mStart === ym(fallbackStart.date || '')) v0 = fallbackStart.value;
    if (v0 === undefined) v0 = 0;
    const effEnd = (latestMonth && mEnd > latestMonth) ? ymEnd(latestMonth) : segEnd;
    const mEndEff = ym(effEnd);
    let v1 = sumMonth(ids, mEndEff, monthValue);
    if (v1 === undefined && fallbackEnd !== undefined && mEndEff === ym(fallbackEnd.date || '')) v1 = fallbackEnd.value;
    if (v1 === undefined) v1 = 0;
    const sf = flows.filter(f => f.date >= segStart && f.date <= effEnd);
    const net = sf.reduce((s, f) => s + f.net, 0);
    let profitLedger = 0, hasProfit = false, flowLedger = 0, hasFlow = false;
    monthsInSeg.forEach(m => {
        ids.forEach(id => {
            const p = monthProfit(id, m);
            if (p !== undefined) { profitLedger += p; hasProfit = true; }
            const f = monthFlow(id, m);
            if (f !== undefined) { flowLedger += f; hasFlow = true; }
        });
    });
    const profitImplied = v1 - v0 - net;
    const diff = hasProfit ? profitImplied - profitLedger : null;
    const cfs = [];
    if (v0 !== 0) cfs.push({ date: segStart, amount: -v0 });
    sf.forEach(f => cfs.push({ date: f.date, amount: -f.net }));
    if (v1 !== 0) cfs.push({ date: effEnd, amount: v1 });
    const rho = irrDaily(cfs);
    const xRaw = rho == null ? null : (rho === -Infinity ? -1 : Math.exp(rho * 365) - 1);
    const x = (xRaw != null && isFinite(xRaw)) ? xRaw : null;
    // 总收益 XIRR 收益率：把年化按整段实际天数复利折算，不年化（用日对数收益直接算，避免年化中间值溢出/精度丢失）
    const days = (Date.parse(effEnd + 'T00:00:00Z') - Date.parse(segStart + 'T00:00:00Z')) / 86400000;
    const xirrTotal = periodReturn(rho, days);
    // TWR：逐月 (1+r) 连乘（与投资收益页「今年累计 / 投资以来累计」同口径）。
    // 月 / 年 / 整段都用连乘，不再拿「整段利润 ÷ 整段平均本金」糊一个年度数，
    // 那样大额进出会把年度 TWR 拉成负数甚至超过 -100%。
    const twrRates = [];
    let noProfitBase = false;   // 有本金但没记收益：图里画在 0 轴，不算进 TWR
    monthsInSeg.forEach(m => {
        const st = monthStat(ids, m);
        if (st.rate !== null && isFinite(st.rate)) twrRates.push(st.rate);
        else if (st.base !== null && !st.hasProfit) noProfitBase = true;
    });
    const twr = chainLinked(twrRates);
    return {
        label: segStart === segEnd ? segStart : (mStart === mEnd ? mStart : segStart.slice(0,4)),
        v0, v1, net, flowLedger, hasFlow,
        profitLedger: hasProfit ? profitLedger : null,
        profitImplied, diff, xirr: x, xirrTotal, twr, twrMonths: twrRates.length, noProfitBase,
        source: (!hasProfit ? '缺月度盘点收益' : '月度盘点 + 导入流水')
    };
}
function periodsOf(gran, months, ids, flows, latestMonth) {
    const keys = [];
    if (gran === 'year') {
        months.forEach(m => { const y = yr(m); if (!keys.includes(y)) keys.push(y); });
    } else {
        months.forEach(m => { if (!keys.includes(m)) keys.push(m); });
    }
    const lm = latestMonth || months[months.length - 1] || '';
    return keys.map(k => {
        const segStart = gran === 'year' ? k + '-01-01' : k + '-01';
        const segEnd = gran === 'year' ? yrEnd(k) : ymEnd(k);
        const inSeg = months.filter(m => (gran === 'year' ? yr(m) === k : m === k));
        return buildPeriod(segStart, segEnd, inSeg, ids, flows, undefined, undefined, lm);
    });
}
function overall(months, ids, flows, latestMonth) {
    if (!months.length) return null;
    const lm = latestMonth || months[months.length - 1] || '';
    const prevKnown = sumMonth(ids, prevMonth(months[0]), monthValue) !== undefined;
    const segLo = months[0] + '-01', segHi = ymEnd(months[months.length - 1]);
    const hasImported = flows.some(f => f.date >= segLo && f.date <= segHi);
    const segStart = months[0] + '-01', segEnd = ymEnd(months[months.length - 1]);
    const full = buildPeriod(segStart, segEnd, months, ids, flows, undefined, undefined, lm);
    // 还没导入任何流水、又没有上月末余额时：0 起点只有一笔期末流入，XIRR 无解。
    // 这时 XIRR 仍沿用「从第二个月起算、以首月末余额为期初」的老办法给个参考；
    // 但累计收益 / 核对差额 / 期初期末仍按整段（含首月）算，不能被 XIRR 的回退带着丢一个月。
    if (!prevKnown && !hasImported && months.length > 1) {
        const list = months.slice(1);
        const ref = buildPeriod(list[0] + '-01', ymEnd(list[list.length - 1]), list, ids, flows, undefined, undefined, lm);
        return Object.assign({}, full, { xirr: ref.xirr, xirrTotal: ref.xirrTotal });
    }
    return full;
}

/* ---------- 渲染 ---------- */
let previewRows = [], previewMeta = null, flowsOpen = false, built = false;
let rcChart = null, rcChartMetric = 'rate';
function renderAcctBar() {
    const ids = Object.keys(rcState.accounts);
    let html = `<button type="button" class="rc-acctbtn total ${isTotal() ? 'on' : ''}" data-rc-acct="__total__">全部汇总</button>`;
    ids.forEach(id => {
        const a = rcState.accounts[id];
        html += `<button type="button" class="rc-acctbtn ${rcState.active === id ? 'on' : ''}" data-rc-acct="${esc(id)}">${esc(a.name)}</button>`;
    });
    $('#rcAcctTabs').innerHTML = html;
    $('#rcAcctOps').style.display = isTotal() ? 'none' : 'inline-flex';
    // 全部汇总是「看结果」的视图，导入入口只属于单个核算账户
    const importCard = $('#rcImportCard');
    if (importCard) importCard.style.display = isTotal() ? 'none' : 'block';
    const who = memberOf();
    $('#rcBarNote').textContent = isTotal()
        ? `汇总视图：合并 ${ids.length} 个核算账户的导入流水，市值与收益额取月度盘点（成员：${who}）。`
        : `核算账户「${cur().name}」→ 关联主账本账户「${ledgerIdOf(cur()) ? ledgerNameOf(ledgerIdOf(cur())) : '未关联'}」；市值与收益额自动取月度盘点，导入流水只提供进出日期。`;
    // 翻转方向是每个核算账户各自保存的：切账户 / 重新进入时同步复选框，免得显示和实际导入方向相反
    const flip = $('#rcFlipSign');
    if (flip) flip.checked = isTotal() ? false : !!cur().flipSign;
}
function renderLedgerSelect() {
    const sel = $('#rcLedgerAccount');
    const opts = ledgerAccounts().map(a => `<option value="${esc(a.id)}">${esc(a.name)}（${esc(a.group || '')}）</option>`).join('');
    cur().ledgerAccountId = ledgerIdOf(cur());
    sel.innerHTML = `<option value="">（按同名自动匹配）</option>` + opts;
    sel.value = cur().ledgerAccountId || '';
}
function syncFlowFold() {
    const a = isTotal() ? null : cur();
    const flows = a ? (a.flows || []) : selectedFlows();
    const tin = flows.reduce((s, f) => s + (f.dir === 'out' ? 0 : (num(f.amt) || 0)), 0);
    const tout = flows.reduce((s, f) => s + (f.dir === 'out' ? (num(f.amt) || 0) : 0), 0);
    $('#rcToggleFlows').textContent = `出入金记录（${flows.length} 笔） ${flowsOpen ? '▾ 收起' : '▸ 展开'}`;
    $('#rcFlowSummary').textContent = flows.length ? `转入 ${fmt(tin)} · 转出 ${fmt(tout)} · 净转入 ${fmt(tin - tout)}` : '暂无记录';
    $('#rcFlowListBox').style.display = flowsOpen ? 'block' : 'none';
    $('#rcAddFlow').style.display = isTotal() ? 'none' : 'inline-block';
}
function renderFlows() {
    if (!isTotal()) {
        const a = cur();
        $('#rcFlowBody').innerHTML = a.flows.length ? a.flows.map((f, i) => `<tr>
            <td><input type="date" data-i="${i}" data-k="date" value="${esc(f.date)}"></td>
            <td><select data-i="${i}" data-k="dir"><option value="in" ${f.dir === 'in' ? 'selected' : ''}>转入（钱进账户）</option><option value="out" ${f.dir === 'out' ? 'selected' : ''}>转出（钱回银行卡）</option></select></td>
            <td><input class="num" style="width:140px;text-align:right" data-i="${i}" data-k="amt" value="${esc(f.amt)}"></td>
            <td><input style="width:100%" data-i="${i}" data-k="note" value="${esc(f.note || '')}" placeholder="可选"></td>
            <td><button type="button" class="ghost sm" data-del="${i}">删</button></td>
        </tr>`).join('') : '<tr><td colspan="5" class="rc-muted">还没有导入流水，可导入券商表格或点「手动加一笔」</td></tr>';
    } else {
        $('#rcFlowBody').innerHTML = selectedFlows().length ? selectedFlows().map(f => `<tr>
            <td>${esc(f.date)}</td><td>${f.net > 0 ? '转入' : '转出'}</td><td class="num">${fmt(Math.abs(f.net))}</td><td colspan="2" class="rc-muted">汇总视图（只读）</td>
        </tr>`).join('') : '<tr><td colspan="5" class="rc-muted">汇总视图暂无导入流水</td></tr>';
    }
    syncFlowFold();
    calc();
}
function renderPreview() {
    const hasMeta = !!(previewMeta && previewMeta.header.length);
    $('#rcPreviewBox').style.display = (previewRows.length || hasMeta) ? 'block' : 'none';
    $('#rcPreviewTitle').textContent = `交割单预览 · ${FORMATS[previewRows.fmt || 'A'].label} · 共 ${previewRows.length} 行`;
    if (hasMeta) {
        const used = previewRows.cols || {};
        const opts = sel => `<option value="">（自动）</option>` + previewMeta.header.map(h =>
            `<option value="${esc(h)}" ${sel === h ? 'selected' : ''}>${esc(h)}</option>`).join('');
        const isC = previewRows.fmt === 'C';
        $('#rcColMapAB').style.display = isC ? 'none' : 'flex';
        $('#rcColMapC').style.display = isC ? 'flex' : 'none';
        if (isC) {
            $('#rcColDateC').innerHTML = opts(used.dateCol);
            $('#rcColOutC').innerHTML = opts(used.outCol);
            $('#rcColInC').innerHTML = opts(used.inCol);
        } else {
            $('#rcColDate').innerHTML = opts(used.dateCol);
            $('#rcColCat').innerHTML = opts(used.catCol);
            $('#rcColAmt').innerHTML = opts(used.amtCol);
        }
        $('#rcColMapBox').style.display = 'flex';
    } else $('#rcColMapBox').style.display = 'none';
    $('#rcPreviewBody').innerHTML = previewRows.length ? previewRows.map((r, i) => `<tr>
        <td><input type="checkbox" data-p="${i}" ${r.checked ? 'checked' : ''}></td>
        <td>${esc(r.date)}</td><td>${esc(r.cat)}</td><td>${esc(r.name)}</td>
        <td class="num">${fmt(r.amount)}</td>
        <td><span class="rc-tag ${r.checked ? 'in' : ''}">${r.checked ? '计入现金流' : '账户内/忽略'}</span></td>
    </tr>`).join('') : '<tr><td colspan="6" class="rc-muted">没有解析出有效记录：检查下方「列映射」是否指对了日期 / 业务类别 / 金额列</td></tr>';
    const n = previewRows.filter(r => r.checked).length;
    const all = $('#rcCheckAll');
    all.checked = n === previewRows.length && n > 0;
    all.indeterminate = n > 0 && n < previewRows.length;
    $('#rcToggleAll').textContent = n === previewRows.length && n > 0 ? '全不选' : '全选';
    $('#rcPreviewFoot').textContent = `已勾选 ${n} 笔外部现金流；其余为账户内买卖/分红/费用，不计入。`;
}
function renderMetrics(cards) {
    $('#rcMetrics').innerHTML = cards.map(([lab, val, note, v, tone = true]) =>
        `<div class="rc-metric"><div class="rc-lab">${esc(lab)}</div><div class="rc-val ${v != null && isFinite(v) && tone ? (v >= 0 ? 'up' : 'down') : ''}">${esc(val)}</div><div class="rc-note">${esc(note)}</div></div>`
    ).join('');
}
/* 折线图取值：没记收益画在 0 轴（灰点）；收益率只有在缺上月余额/本金未知时才留 null 断线 */
function trendValues(monthly, isRate) {
    const missing = monthly.map(s => isRate ? (s.twr == null && !!s.noProfitBase) : s.profitLedger == null);
    const values = monthly.map((s, i) => {
        if (isRate) return (s.twr != null && isFinite(s.twr)) ? Math.round(s.twr * 10000) / 100 : (missing[i] ? 0 : null);
        return s.profitLedger != null ? Math.round(s.profitLedger * 100) / 100 : 0;
    });
    return { values, missing };
}
/* 折线图：跟投资收益页同款配色（盈利红、亏损绿）与十字准星读数，数据取自月度盘点 */
function renderTrend(monthly) {
    const canvas = $('#rcTrendChart');
    if (!canvas) return;
    if (typeof Chart === 'undefined') {
        loadChartLib().then(() => renderTrend(monthly)).catch(() => {});
        return;
    }
    if (rcChart) { rcChart.destroy(); rcChart = null; }
    const isRate = rcChartMetric === 'rate';
    const { values, missing } = trendValues(monthly, isRate);
    document.querySelectorAll('#view-returncalc [data-rc-chart-metric]').forEach(b =>
        b.classList.toggle('active', b.dataset.rcChartMetric === rcChartMetric));
    const note = $('#rcChartNote');
    if (!monthly.length || values.every(v => v == null)) {
        note.textContent = isRate ? '这些月份缺上月余额（本金未知），暂画不出收益率折线' : '暂无月度盘点数据，折线图将在记录余额或收益后显示';
        return;
    }
    note.textContent = isRate
        ? '月度收益率 = 本月月度盘点收益 ÷ 本月本钱（填了净入金用「期初+净入金÷2」，没填用「期初期末平均」，与投资收益页一致）；没记收益的月份画在 0%（灰点），只有缺上月余额的月份才断线'
        : '月度收益额 = 月度盘点每月收益；没记收益的月份画在 0 轴（灰点），红为盈利、绿为亏损（与投资收益页一致）';
    const palette = chartPalette();
    const colors = values.map((v, i) => (v == null || missing[i]) ? '#c7c7cc' : (v < 0 ? '#34c759' : '#ff3b30'));
    const pointRadii = monthly.map((s, i) => missing[i] ? (monthly.length > 24 ? 2 : 4) : (monthly.length > 24 ? 0 : 3));
    rcChart = new Chart(canvas.getContext('2d'), {
        type: 'line',
        data: {
            labels: monthly.map(s => s.label),
            datasets: [{
                label: isRate ? '月度收益率（%）' : '月度收益额（¥）',
                data: values,
                borderColor: '#ff3b30',
                backgroundColor: 'rgba(255,59,48,0.12)',
                borderWidth: 2,
                fill: true,
                tension: 0.3,
                pointRadius: pointRadii,
                pointHoverRadius: 6,
                pointBackgroundColor: colors,
            }],
        },
        plugins: [chartCrosshairPlugin(entries => {
            const e0 = entries[0];
            if (!e0) return '';
            if (e0.raw == null || e0.raw === undefined) return `${e0.label}  缺上月余额，算不出收益率`;
            if (missing[e0.index]) return `${e0.label}  未记录收益，按 0 显示`;
            return isRate ? `${e0.label}  收益率 ${e0.raw.toFixed(2)}%` : `${e0.label}  收益额 ¥${fmt(e0.raw)}`;
        })],
        options: {
            ...chartReadOptions(),
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: c => {
                    if (c.raw == null || c.raw === undefined) return '缺上月余额，算不出收益率';
                    if (missing[c.dataIndex]) return isRate ? '未记录收益 · 按 0.00% 显示' : '未记录收益 · 按 ¥0.00 显示';
                    return isRate ? `收益率: ${c.raw.toFixed(2)}%` : `收益额: ¥${fmt(c.raw)}`;
                } } },
            },
            scales: {
                x: {
                    grid: { display: false },
                    ticks: { color: palette.text, font: { size: 10, family: '-apple-system' }, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 },
                },
                y: {
                    grid: { color: palette.grid },
                    ticks: { color: palette.text, font: { size: 10 }, callback: v => isRate ? (v + '%') : (Math.abs(v) >= 10000 ? (v / 10000).toFixed(1) + '万' : v) },
                },
            },
        },
    });
}
/* 分段明细合计行：能加的列逐期相加，期初/期末取首尾，收益率取整段值（不相加） */
function sumSegmentRow(list, ov, twr) {
    if (!list.length) return '';
    const sumOf = key => {
        const vals = list.map(s => s[key]).filter(v => v != null);
        return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
    };
    const sumFlow = list.some(s => s.hasFlow)
        ? list.reduce((a, s) => a + (s.hasFlow ? s.flowLedger : 0), 0) : null;
    return `<tr class="rc-sum"><td>合计</td>
        <td class="num">${fmt(list[0].v0)}</td>
        <td class="num">${fmt(list[list.length - 1].v1)}</td>
        <td class="num">${sumFlow != null ? fmt(sumFlow) : '—'}</td>
        <td class="num">${fmt(sumOf('profitLedger'))}</td>
        <td class="num">${fmt(sumOf('profitImplied'))}</td>
        <td class="num">${fmt(sumOf('diff'))}</td>
        <td class="num">${pct(ov ? ov.xirrTotal : null)}</td>
        <td class="num">${pct(twr)}</td>
        <td></td></tr>`;
}
function calc() {
    renderAcctBar();
    if (!isTotal()) renderLedgerSelect();
    const ids = selectedIds(), flows = selectedFlows(), months = allLedgerMonths();
    const filteredMonths = months.filter(m => ids.some(id =>
        monthValue(id, m) !== undefined || monthProfit(id, m) !== undefined || monthFlow(id, m) !== undefined));
    const latestMonth = filteredMonths.length ? filteredMonths[filteredMonths.length - 1] : '';
    const ov = overall(filteredMonths, ids, flows, latestMonth);
    const yearly = periodsOf('year', filteredMonths, ids, flows, latestMonth);
    const monthly = periodsOf('month', filteredMonths, ids, flows, latestMonth);
    const twrRates = monthly.map(s => s.twr).filter(v => v != null && isFinite(v));
    const twr = chainLinked(twrRates);
    const profitLedger = ov && ov.profitLedger != null ? ov.profitLedger : null;
    const diff = ov && ov.diff != null ? ov.diff : null;
    const tol = ov ? tolOf(Math.abs(ov.v1 || 0) + Math.abs(ov.v0 || 0) + Math.abs(ov.net || 0)) : 0;
    const aligned = diff != null && Math.abs(diff) <= tol;
    const diffNote = diff == null ? '需同时有月度盘点收益与余额'
        : (aligned ? '已对齐（容差内）' : '请到月度盘点核对');
    renderMetrics([
        ['XIRR 年化（整段）', pct(ov ? ov.xirr : null), '月度盘点市值 + 流水日期', ov ? ov.xirr : null],
        ['总收益 XIRR 收益率', pct(ov ? ov.xirrTotal : null), '按整段天数复利，不年化', ov ? ov.xirrTotal : null],
        ['TWR 时间加权', pct(twr), `月度盘点逐月连乘 ${twrRates.length} 期`, twr],
        ['累计收益（月度盘点）', profitLedger != null ? '¥ ' + fmt(profitLedger) : '—', '与资产负债月度盘点一致', profitLedger],
        ['核对差额', diff != null ? '¥ ' + fmt(diff) : '—', diffNote, diff, false]
    ]);
    renderTrend(monthly);
    const scopeTxt = ids.length ? ids.map(ledgerNameOf).join('、') : '未关联主账本账户';
    const memberHint = memberOf() !== 'all' ? ' 注意：导入流水不按成员区分，对照流水类数字请切到「全部成员」。' : '';
    $('#rcCalcNote').textContent = `关联账户：${scopeTxt}｜成员：${memberOf()}｜区间：${filteredMonths.length ? filteredMonths[0] + ' ~ ' + filteredMonths[filteredMonths.length - 1] : '无'}。市值与收益额取自月度盘点，导入流水只提供每笔进出的准确日期；差额只提示，不改写账本。${memberHint}`;

    document.querySelectorAll('#view-returncalc [data-rc-view]').forEach(b => b.classList.toggle('on', b.dataset.rcView === rcState.view));
    const body = $('#rcSegBody');
    if (rcState.view === 'all') {
        const rows = Object.keys(rcState.accounts).map(k => {
            const a = rcState.accounts[k], lid = ledgerIdOf(a);
            return `<tr><td>${esc(a.name)}</td><td>${esc(lid ? ledgerNameOf(lid) : '未关联')}</td>
                <td class="num">${a.flows.length}</td><td class="num">${lid ? fmt(monthValue(lid, filteredMonths[filteredMonths.length - 1] || '')) : '—'}</td>
                <td>${esc(lid ? '自动读取月度盘点' : '请在上方选择关联账户')}</td></tr>`;
        }).join('');
        body.innerHTML = `<tr><th>核算账户</th><th>关联主账本账户</th><th class="num">导入笔数</th><th class="num">最近月末市值</th><th>数据来源</th></tr>` + rows;
        $('#rcSegNote').textContent = '点「按年 / 按月」查看每月、每年的 XIRR 与月度盘点收益对照。';
        return;
    }
    const list = rcState.view === 'year' ? yearly : monthly;
    body.innerHTML = '<tr><th>期间</th><th class="num" title="该期初的上月末总资产（月度盘点余额）">期初总资产</th><th class="num" title="该期末的总资产（月度盘点余额）">期末总资产</th><th class="num" title="月度盘点里填的净入金；没填显示 —">净入金</th><th class="num" title="月度盘点里每月收益的合计">收益</th><th class="num" title="用导入流水推算出来的收益：本期末市值 − 上期末市值 − 段内导入净转入">流水推算收益</th><th class="num">差额</th><th class="num">XIRR（本期）</th><th class="num">TWR（本期）</th><th>数据来源</th></tr>' +
        list.map(s => `<tr><td>${esc(s.label)}</td>
            <td class="num">${s.v0 !== undefined ? fmt(s.v0) : '—'}</td>
            <td class="num">${s.v1 !== undefined ? fmt(s.v1) : '—'}</td>
            <td class="num">${s.hasFlow ? fmt(s.flowLedger) : '—'}</td>
            <td class="num">${fmt(s.profitLedger)}</td>
            <td class="num">${fmt(s.profitImplied)}</td><td class="num">${s.diff != null ? fmt(s.diff) : '—'}</td>
            <td class="num">${pct(s.xirrTotal)}</td><td class="num">${pct(s.twr)}</td><td>${esc(s.source)}</td></tr>`).join('') +
        sumSegmentRow(list, ov, twr);
    $('#rcSegNote').textContent = '口径：资产负债里「是 0 不记」→ 月度盘点缺某月余额按 0 算，所以期初缺（首月、清仓后重新入金）默认 0 起算、不再出现横线；当年还没走完时，期末取最新有记录的月份。期初 / 期末总资产 = 对应月末的盘点余额合计；净入金 = 月度盘点里填的（没填显示 —），可核对「期末 − 期初 − 净入金 = 收益」。流水推算收益 = 用导入的券商出入金推算出来的收益（不是流水金额，也不是净入金）：本期末市值 − 上期末市值 − 段内导入净转入；差额只提示，不自动改数。TWR 与投资收益页同口径：逐月连乘，填了净入金用「期初 + 净入金÷2」，没填则用「期初期末平均」。XIRR（本期）是资金加权收益折回本期，和 TWR 同量级；顶部卡片才是年化。合计行：净入金 / 收益 / 流水推算收益 / 差额逐期相加，期初总资产取第一期、期末总资产取最后一期（不相加）；XIRR（本期）/ TWR（本期）放整段值，不相加。中间有整月没记录或还没导入流水时，顶部整段卡片与合计行可能略有差异。';
}

/* ---------- 事件 ---------- */
function switchTo(id) {
    if (id !== '__total__' && !rcState.accounts[id]) return;
    rcState.active = id;
    previewRows = []; previewMeta = null; renderPreview();
    save(); renderFlows();
}
async function handleFile(file, prefer) {
    if (!file) return;
    try {
        const buf = await file.arrayBuffer();
        const head = decodeBytes(buf.slice(0, 256));
        let rows;
        if (/^\s*<|<!doctype|<html|<table/i.test(head)) rows = parseHtmlTable(decodeBytes(buf));
        else if (/\.csv$|\.txt$/i.test(file.name)) rows = parseCSV(decodeBytes(buf));
        else if (/\.xlsx$/i.test(file.name)) rows = await readXlsx(buf);
        else throw new Error('暂不支持 .xls 二进制格式，请在券商导出时选 .xlsx 或 .csv');
        previewMeta = { rawRows: rows, prefer, header: (rows[detectFormat(rows, prefer).h] || []).map(normCell).filter(Boolean), overrides: {} };
        previewRows = parseRows(rows, prefer, previewMeta.overrides);
        const label = FORMATS[previewRows.fmt || 'A'].label;
        const mismatch = prefer && previewRows.fmt && previewRows.fmt !== prefer;
        const checked = previewRows.filter(r => r.checked).length;
        let diag = `将导入到核算账户「${esc(cur().name)}」。`;
        if (!previewRows.length) diag = `<span class="up">没有解析出有效记录</span>。识别到的表头：${esc(previewMeta.header.join(' / '))}；可在下方「列映射」手动指定列。`;
        else if (!checked) diag = `<span class="up">没有自动勾选到外部现金流</span>。识别到的类别：${esc(previewRows.cats.slice(0, 15).join('、') || '无')}。`;
        $('#rcImportMsg').innerHTML = `已读取 <b>${esc(file.name)}</b>（${mismatch ? '按实际表头识别为 ' : ''}${label}），共 ${rows.length} 行，识别 ${previewRows.length} 条，默认勾选 ${checked} 笔。${diag}`;
        renderPreview();
    } catch(e) {
        $('#rcImportMsg').innerHTML = `<span class="up">导入失败：${esc(e.message || e)}</span>`;
        previewRows = []; previewMeta = null; renderPreview();
    }
}
function bind() {
    const root = $('#view-returncalc');
    root.addEventListener('click', e => {
        const t = e.target;
        const acct = t.closest('[data-rc-acct]');
        if (acct) { switchTo(acct.dataset.rcAcct); return; }
        const view = t.closest('[data-rc-view]');
        if (view) { rcState.view = view.dataset.rcView; save(); calc(); return; }
        const chartMetric = t.closest('[data-rc-chart-metric]');
        if (chartMetric) { rcChartMetric = chartMetric.dataset.rcChartMetric; calc(); return; }
        if (t.id === 'rcNewAcct') {
            const name = prompt('新核算账户名称', '账户 ' + (Object.keys(rcState.accounts).length + 1));
            if (name == null) return;
            const id = 'a' + Date.now().toString(36);
            rcState.accounts[id] = newAcc(String(name).trim() || '新账户');
            switchTo(id); return;
        }
        if (t.id === 'rcRenameAcct') {
            if (isTotal()) return;
            const name = prompt('修改核算账户名称', cur().name);
            if (name == null) return;
            cur().name = String(name).trim() || cur().name;
            save(); renderFlows(); return;
        }
        if (t.id === 'rcDelAcct') {
            if (isTotal()) return;
            if (!confirm(`删除核算账户「${cur().name}」？该账户导入的流水会一起删除，不会改动主账本数据。`)) return;
            delete rcState.accounts[rcState.active];
            if (!Object.keys(rcState.accounts).length) rcState.accounts.a1 = newAcc('账户 1');
            rcState.active = Object.keys(rcState.accounts)[0];
            previewRows = []; previewMeta = null; renderPreview();
            save(); renderFlows(); return;
        }
        if (t.id === 'rcToggleFlows') { flowsOpen = !flowsOpen; syncFlowFold(); return; }
        if (t.id === 'rcAddFlow') { if (!isTotal()) { cur().flows.push({ date: todayYMD(), dir: 'in', amt: '', note: '' }); flowsOpen = true; save(); renderFlows(); } return; }
        if (t.dataset.del !== undefined) { cur().flows.splice(Number(t.dataset.del), 1); save(); renderFlows(); return; }
        if (t.id === 'rcPickA') { $('#rcFileA').click(); return; }
        if (t.id === 'rcPickB') { $('#rcFileB').click(); return; }
        if (t.id === 'rcPickC') { $('#rcFileC').click(); return; }
        if (t.id === 'rcToggleAll') { setAllPreview(!previewRows.every(r => r.checked)); return; }
        if (t.id === 'rcApplyImport') {
            const chosen = previewRows.filter(r => r.checked);
            if (!chosen.length) { $('#rcImportMsg').textContent = '没有勾选任何行。'; return; }
            const a = cur();
            chosen.forEach(r => {
                const amt = classify(r.cat, r.amount, a.flipSign).amount;
                if (amt === 0) return;
                a.flows.push({ date: r.date, dir: amt > 0 ? 'in' : 'out', amt: Math.abs(amt), note: r.cat || '导入' });
            });
            a.flows.sort((x, y) => x.date.localeCompare(y.date));
            save(); renderFlows();
            $('#rcImportMsg').textContent = `已向「${a.name}」加入 ${chosen.length} 笔外部现金流。`;
            previewRows = []; previewMeta = null; renderPreview(); return;
        }
        if (t.id === 'rcClearPreview') { previewRows = []; previewMeta = null; renderPreview(); $('#rcImportMsg').textContent = ''; return; }
    });
    root.addEventListener('change', e => {
        const t = e.target;
        if (t.id === 'rcFileA' || t.id === 'rcFileB' || t.id === 'rcFileC') {
            handleFile(t.files[0], t.id.slice(-1)); t.value = ''; return;
        }
        if (t.id === 'rcLedgerAccount') { if (!isTotal()) { cur().ledgerAccountId = t.value; save(); calc(); } return; }
        if (t.id === 'rcFlipSign') { if (!isTotal()) { cur().flipSign = t.checked; save(); } return; }
        if (t.dataset.p !== undefined && t.type === 'checkbox') { previewRows[Number(t.dataset.p)].checked = t.checked; renderPreview(); return; }
        if (t.id === 'rcCheckAll') { setAllPreview(!previewRows.every(r => r.checked)); return; }
        if (['rcColDate','rcColCat','rcColAmt','rcColDateC','rcColOutC','rcColInC'].includes(t.id)) {
            if (!previewMeta) return;
            const k = (t.id === 'rcColDate' || t.id === 'rcColDateC') ? 'date'
                : t.id === 'rcColCat' ? 'cat' : t.id === 'rcColAmt' ? 'amt'
                : t.id === 'rcColOutC' ? 'out' : 'in';
            previewMeta.overrides[k] = t.value;
            previewRows = parseRows(previewMeta.rawRows, previewMeta.prefer, previewMeta.overrides);
            renderPreview(); return;
        }
        if (t.dataset.i !== undefined && t.dataset.k) {
            cur().flows[Number(t.dataset.i)][t.dataset.k] = t.value; save(); renderFlows();
        }
    });
    root.addEventListener('input', e => {
        const t = e.target;
        if (t.dataset.i !== undefined && t.dataset.k) {
            cur().flows[Number(t.dataset.i)][t.dataset.k] = t.value; save(); calc();
        }
    });
    const drop = $('#rcDrop');
    drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('over'); handleFile(e.dataTransfer.files[0]); });
}
function setAllPreview(checked) { previewRows.forEach(r => { r.checked = checked; }); renderPreview(); }
function render() {
    if (!built) { bind(); built = true; }
    renderFlows();
}

window.ReturnCalc = {
    render,
    // 供自动化测试用（不暴露真实账本数据）
    __test: { xirr, parseRows, detectFormat, parseCSV, calc, getState: () => rcState, periodsOf, overall, buildPeriod, monthRate, trendValues }
};
})();
