// 帳簿のCSVから売上・仕入れを集める（site/csvkit.js・site/bulk.js）のテスト
const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../site/csvkit.js");
const B = require("../site/bulk.js");

test("CSVの分解と文字コード（Shift_JIS も読む）", () => {
  assert.deepEqual(K.parse('a,b\r\n"x, y","1\n2"\r\n'), [["a", "b"], ["x, y", "1\n2"]]);
  const sjis = Uint8Array.from([0x8b, 0xe0, 0x8a, 0x7a]); // 「金額」
  assert.deepEqual(K.decode(sjis), { text: "金額", encoding: "Shift_JIS" });
  assert.equal(K.num("¥1,100"), 1100);
  assert.equal(K.num("△500"), -500);
  assert.equal(K.date("令和8年4月1日"), "2026-04-01");
});

test("税区分の読み方（freee・マネーフォワード・弥生の書き方）", () => {
  assert.deepEqual(B.classify("課税売上8%（軽）"), { side: "sale", rate: "r", skip: null, back: false });
  assert.equal(B.classify("課税売上10%").rate, "s");
  assert.equal(B.classify("課対仕入8%（軽）").side, "buy");
  assert.equal(B.classify("課税仕入 10%").side, "buy");
  assert.equal(B.classify("課対仕入込軽減8%").rate, "r");
  assert.equal(B.classify("課税仕入 10% 区分80%").rate, "s"); // 経過措置の80%を8%と読まない
  assert.equal(B.classify("課税売上返還10%").back, true);
  assert.ok(B.classify("対象外").skip);
  assert.ok(B.classify("非課税売上").skip);
  assert.ok(B.classify("輸出売上").skip);
  assert.ok(B.classify("").skip);
  // 税区分が「10%」だけの時は、収支区分や科目で売上か仕入れかを決める
  assert.equal(B.classify("10%", "収入").side, "sale");
  assert.equal(B.classify("8%", "", "仕入高").skip, "売上か仕入れか分からない");
});

test("1列型（収支区分・税区分・金額）：税込みの金額を税抜きにして税率ごとに集める", () => {
  const r = B.run(B.SAMPLE, {});
  assert.equal(r.included, true);
  assert.deepEqual(r.totals, { saleR: 200000, saleS: 1000000, buyR: 400000, buyS: 250000 });
  assert.equal(r.skipped["税のかからない取引（非課税・不課税・免税など）"], 2);
  assert.equal(r.from, "2026-04-01");
  assert.equal(r.months, 1);
});

test("税額の列があれば、割り算ではなく金額−税額で税抜きにする", () => {
  const r = B.run("日付,税区分,金額,税額\n2026/4/1,課税売上10%,1100,99\n", {});
  assert.equal(r.totals.saleS, 1001);
});

test("税抜きの帳簿・返品はマイナス", () => {
  const r = B.run("税区分,金額\n課税売上10%,1000\n課税売上返還10%,100\n", { included: false });
  assert.equal(r.totals.saleS, 900);
});

test("仕訳型（借方・貸方）：貸方の売上・借方の仕入れを拾い、逆側は返品として引く", () => {
  const csv = "日付,借方勘定科目,借方税区分,借方金額(円),貸方勘定科目,貸方税区分,貸方金額(円)\n" +
    "2026/05/01,現金,対象外,108000,売上高,課税売上 8%(軽),108000\n" +
    "2026/05/02,仕入高,課税仕入 10%,11000,現金,対象外,11000\n" +
    "2026/05/03,売上高,課税売上 8%(軽),1080,現金,対象外,1080\n" +
    "2026/05/04,給料手当,対象外,200000,普通預金,対象外,200000\n";
  const r = B.run(csv, {});
  assert.equal(r.journal, true);
  assert.deepEqual(r.totals, { saleR: 99000, saleS: 0, buyR: 0, buyS: 10000 });
  assert.equal(r.used, 3);
});

test("試算の画面へ：10%の売上の入れ先と、1年分への換算", () => {
  const r = B.run(B.SAMPLE, {});
  assert.deepEqual(B.toForm(r, "eatIn", 12), { eatIn: 12000000, foodSales: 2400000, otherSales: 0, foodBuy: 4800000, otherBuy: 3000000 });
  assert.equal(B.toForm(r, "otherSales").otherSales, 1000000);
});

// 2026-12 読み込みの直し（3サイト共通の部品）
test('読み込みの直し：言葉の混ざった金額・万の単位・ヨーロッパの書き方', () => {
  assert.equal(K.num('1万'), 10000);
  assert.equal(K.num('1.5万'), 15000);
  assert.equal(K.num('1万2000'), 12000);
  assert.equal(K.num('3億2000万円'), 320000000);
  assert.equal(K.num('1,000円(税込)'), 1000);
  assert.equal(K.num('1,000円（税抜）'), 1000);
  assert.equal(K.num('(1,000)'), -1000);
  assert.equal(K.num('1.234,5'), 1234.5);
  assert.equal(K.num('12,5'), 12.5);
  assert.ok(Number.isNaN(K.num('約30')));
  assert.ok(Number.isNaN(K.num('-')));
});

test('読み込みの直し：日付は順が決まる物だけ読み、あいまいな物は理由を返す', () => {
  assert.equal(K.date('13/4/2026'), '2026-04-13');
  assert.equal(K.date('4/13/2026'), '2026-04-13');
  assert.equal(K.date('5/5/2026'), '2026-05-05');
  assert.equal(K.date('4/1/2026'), '');
  assert.equal(K.dateIssue('4/1/2026'), 'ambiguous');
  assert.equal(K.dateIssue('26/4/1'), 'shortYear');
  assert.equal(K.dateIssue('あした'), 'unknown');
  assert.equal(K.dateIssue('2026/4/1'), '');
  assert.equal(K.dateIssue(''), '');
  assert.equal(K.date('46113'), '2026-04-01'); // Excel の日付の通し番号
});

test('読み込みの直し：囲まれていない 1,000 をつなぎ直す・見出しなし・見出し2行', () => {
  const F = [{ key: 'name', words: ['商品名'] }, { key: 'price', words: ['金額', '税込'] }, { key: 'qty', words: ['数量'] }];
  let t = K.table('商品名,金額,数量\nA,1,000,3\nB,"2,500",1\nC,1,234,567,2\nD,5,6,7,8\nE,100,2,\n', F);
  assert.deepEqual(t.rows, [['A', '1,000', '3'], ['B', '2,500', '1'], ['C', '1,234,567', '2'], ['D', '5', '6', '7', '8'], ['E', '100', '2']]);
  assert.equal(t.read.joined, 2);
  assert.equal(t.read.ragged, 1);
  t = K.table('A,1000,3\nB,2500,1', F);
  assert.equal(t.read.noHeader, true);
  assert.equal(t.headerRow, -1);
  assert.deepEqual(t.headers, ['1列目', '2列目', '3列目']);
  assert.equal(t.rows.length, 2);
  assert.deepEqual(t.map, {});
  t = K.table('商品名,金額,数量\n,税込,\nA,1000,3', F);
  assert.equal(t.read.subHeader, true);
  assert.equal(t.headers[1], '金額税込');
  assert.deepEqual(t.rows, [['A', '1000', '3']]);
  t = K.table('商品名\t金額\t数量\nA\t1,000\t3', F); // タブ区切りではカンマをつながない（もともと1つ）
  assert.deepEqual(t.rows, [['A', '1,000', '3']]);
  assert.equal(t.read.joined, 0);
});

test('読み込みの直し：EUC-JP も見分ける', () => {
  const euc = Uint8Array.from([0xb6, 0xe2, 0xb3, 0xdb]); // 「金額」
  assert.deepEqual(K.decode(euc), { text: '金額', encoding: 'EUC-JP' });
  const sjis = Uint8Array.from([0x8b, 0xe0, 0x8a, 0x7a]);
  assert.equal(K.decode(sjis).encoding, 'Shift_JIS');
});

test('読み込める大きさ：ふだんは5,000行・5MB、広い上限は画面ごとに行数を下げられる', () => {
  K.setWide(false);
  assert.deepEqual(K.limits(), { rows: 5000, bytes: 5 * 1024 * 1024, wide: false });
  assert.equal(K.MAX_ROWS, 5000);
  K.setWide(true);
  assert.deepEqual(K.limits(), { rows: 100000, bytes: 30 * 1024 * 1024, wide: true });
  K.setWide(true, 20000);
  assert.equal(K.MAX_ROWS, 20000);
  const many = 'a,b\n' + Array.from({ length: 20005 }, (_, i) => 'x' + i + ',' + i).join('\n');
  const t = K.table(many, [{ key: 'a', words: ['a'] }, { key: 'b', words: ['b'] }]);
  assert.equal(t.rows.length, 20000);
  assert.equal(t.truncated, true);
  K.setWide(false);
});

test('画面の部品：上限の説明と、読み方の知らせ', () => {
  globalThis.self = globalThis;
  globalThis.CsvKit = K;
  require('../site/csvui.js');
  const U = globalThis.CsvUI;
  globalThis.ShopInfo = { freeOpen: () => false };
  U.applyLimits('', 20000);
  assert.match(U.limitText(), /5,000行・5MBまで.*パスをお持ちの間は、2万行・30MBまで広がります/);
  globalThis.ShopInfo = { freeOpen: () => true };
  U.applyLimits('', 0);
  assert.match(U.limitText(), /^1回に読み込めるのは、10万行・30MBまでです。/);
  assert.match(U.readNote({ noHeader: true }), /見出しの行が見つからなかった/);
  assert.match(U.readNote({ joined: 2, ragged: 1, held: [5] }), /つなぎ直して読みました.*決まらない行が1行あります（5行目）.*確認待ち/);
  assert.match(U.dateNote({ ambiguous: 3 }), /月と日の順が分からない行が3行/);
  assert.equal(U.dateNote({}), '');
  delete globalThis.ShopInfo;
  K.setWide(false);
});

test("日付が読めない行は数えたうえで、理由ごとの件数を返す", () => {
  const res = B.run("日付,収支区分,勘定科目,税区分,金額\n4/1/2026,収入,売上高,課税売上10%,1100\n2026/5/1,収入,売上高,課税売上10%,1100\n", {});
  assert.equal(res.used, 2);
  assert.equal(res.from, "2026-05-01");
  assert.deepEqual(res.dateIssues, { ambiguous: 1 });
});

test("Codex の指摘（12/3）：別の列の数字をつながない・どちらにも読める行は確認待ち", () => {
  const F = [{ key: 'name', words: ['商品名'] }, { key: 'qty', words: ['数量'] }, { key: 'unit', words: ['仕入れ単価'] }];
  // "" で囲んだ 2 の後ろの 300 と 500 は、つなげない（数量が 2,300 にならない）
  let t = K.table('商品名,数量,仕入れ単価\nA,"2",300,500\n', F);
  assert.deepEqual(t.rows, [['A', '2', '300', '500']]);
  assert.equal(t.rows[0].held, true);
  assert.deepEqual(t.read.held, [2]);
  // 囲みが無くても、2,300|500 と 2|300,500 の2通りに読めるので、当てずに確認待ち
  t = K.table('商品名,数量,仕入れ単価\nA,2,300,500\nB,1,000,3\n', F);
  assert.equal(t.rows[0].held, true);
  assert.deepEqual(t.rows[1], ['B', '1,000', '3']);
  assert.ok(!t.rows[1].held);
  assert.equal(t.read.joined, 1);
  // 日付は終わりまで確かめる
  assert.equal(K.date('2026/11/130'), '');
  assert.equal(K.date('2026年11月130日'), '');
  assert.equal(K.date('2026/11/13 10:00'), '2026-11-13');
  assert.equal(K.date('2026-11-13T10:00:00'), '2026-11-13');
  assert.equal(K.date('令和8年11月13日'), '2026-11-13');
  // 貼り付けの大きさは文字の数でなく UTF-8 のバイト数で数える
  globalThis.self = globalThis;
  globalThis.CsvKit = K;
  require('../site/csvui.js');
  assert.equal(globalThis.CsvUI.byteSize('あいう'), 9);
  assert.equal(globalThis.CsvUI.byteSize('abc'), 3);
  assert.equal(globalThis.CsvUI.byteSize('😀'), 4);
});

test("Codex の指摘（12/3）：日付の読めない行があれば1年分に直さない・確認待ちの行は集めない", () => {
  const csv = "日付,収支区分,勘定科目,税区分,金額\n2026/01/10,収入,売上高,課税売上10%,100000\n4/1/2026,収入,売上高,課税売上10%,200000\n";
  const res = B.run(csv, { included: false });
  assert.equal(res.totals.saleS, 300000);
  assert.equal(res.undated, 1);
  assert.deepEqual(res.undatedLines, [3]);
  assert.equal(B.canScale(res), false);
  assert.equal(B.toForm(res, "otherSales", 12).otherSales, 300000); // 360万円にしない
  const ok = B.run("日付,収支区分,勘定科目,税区分,金額\n2026/01/10,収入,売上高,課税売上10%,100000\n", { included: false });
  assert.equal(B.canScale(ok), true);
  assert.equal(B.toForm(ok, "otherSales", 12).otherSales, 1200000);
  const held = B.run('日付,収支区分,勘定科目,税区分,金額\n2026/01/10,収入,売上高,課税売上10%,100,000,5\n2026/01/11,収入,売上高,課税売上10%,"2,000"\n', { included: false });
  assert.equal(held.totals.saleS, 2000);
  assert.equal(held.skipped["確認待ち（列の数が見出しと合わない）"], 1);
});

test("Codex の指摘（12/3・2回目）：空の行があっても上限まで読み、行番号は元のファイルのまま", () => {
  const F = [{ key: "name", words: ["商品名"] }, { key: "qty", words: ["数量"] }, { key: "unit", words: ["仕入れ単価"] }];
  let s = "商品名,数量,仕入れ単価\n";
  for (let i = 0; i < 6000; i++) s += "A" + i + ",1,100\n\n";
  const t = K.table(s, F);
  assert.equal(t.rows.length, K.MAX_ROWS);
  assert.equal(t.truncated, true);
  assert.equal(t.rows[1].line, 4);
  const u = K.table('商品名,数量,仕入れ単価\nA,1,100\n\nB,2,300,500\n"C\nx",1,2\nD,1,000,5\n', F);
  assert.deepEqual(u.read.held, [4]);
  assert.deepEqual(u.rows.map((r) => r.line), [2, 4, 5, 7]);
});

test("日付の読めない行：元の行番号を返す", () => {
  const res = B.run("日付,収支区分,勘定科目,税区分,金額\n2026/01/10,収入,売上高,課税売上10%,100000\n\n4/1/2026,収入,売上高,課税売上10%,200000\n", { included: false });
  assert.deepEqual(res.undatedLines, [4]);
});

test("Codex の指摘（12/3・3回目）：改行が CR だけでも行番号が合う・残りの行数を知らせる", () => {
  const F = [{ key: "a", words: ["a"] }, { key: "b", words: ["b"] }, { key: "c", words: ["c"] }];
  const t = K.table('a,b,c\r"x\ry",1,2\rD,1,2,3\r', F);
  assert.deepEqual(t.rows.map((r) => r.line), [2, 4]);
  assert.deepEqual(t.read.held, [4]);
  let s = "a,b,c\n";
  for (let i = 0; i < 6000; i++) s += "A" + i + ",1,100\n\n";
  const u = K.table(s, F);
  assert.equal(u.truncated, true);
  assert.equal(u.read.rest, 6000 - K.MAX_ROWS);
  globalThis.self = globalThis;
  globalThis.CsvKit = K;
  require("../site/csvui.js");
  assert.match(globalThis.CsvUI.readNote(u.read), /残りの1,000行は読み込んでいません/);
});

test("上限を広げるのは、本物と確かめたパスだけ（2026-12-03 決定 B）", async () => {
  globalThis.self = globalThis;
  globalThis.CsvKit = K;
  require("../site/csvui.js");
  const U = globalThis.CsvUI;
  const mem = (o = {}) => ({ getItem: (k) => (k in o ? o[k] : null), setItem: (k, v) => { o[k] = String(v); } });
  const token = "v1." + Math.floor(Date.now() / 1000 + 86400) + ".abc.xxxxxxxxxxxxxxxxxxxxxxxx";
  const saved = { ls: globalThis.localStorage, ss: globalThis.sessionStorage, f: globalThis.fetch };
  Object.defineProperty(globalThis, "localStorage", { value: mem({ test_pass: token }), configurable: true, writable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: mem(), configurable: true, writable: true });
  globalThis.ShopInfo = { freeOpen: () => false };
  try {
    // まだ確かめていないパスでは広げない
    assert.equal(U.applyLimits("test_pass", 0).wide, false);
    // 偽のパス（サーバーが 401）では広げない。送るのはパスの印だけ
    let sent = null;
    globalThis.fetch = (url, o) => { sent = { url, o }; return Promise.resolve({ status: 401, json: () => Promise.resolve({ ok: false }) }); };
    await new Promise((done) => U.checkPass("test_pass", done));
    assert.equal(sent.url, "/api/v1/pass/check");
    assert.equal(sent.o.headers.Authorization, "Bearer " + token);
    assert.equal(sent.o.body, "{}");
    assert.equal(U.applyLimits("test_pass", 0).wide, false);
    // 確かめられなかった直後は、すぐには確かめ直さない（何度も通信しない）
    let calls = 0;
    globalThis.fetch = () => { calls++; return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true }) }); };
    U.checkPass("test_pass", () => {});
    assert.equal(calls, 0);
    // 本物（200・ok）なら、このタブの間は広げる
    localStorage.setItem("test_pass2", token);
    await new Promise((done) => U.checkPass("test_pass2", done));
    assert.equal(U.applyLimits("test_pass2", 0).wide, true);
    assert.equal(sessionStorage.getItem("test_pass2_ok"), token);
  } finally {
    Object.defineProperty(globalThis, "localStorage", { value: saved.ls, configurable: true, writable: true });
    Object.defineProperty(globalThis, "sessionStorage", { value: saved.ss, configurable: true, writable: true });
    globalThis.fetch = saved.f;
    delete globalThis.ShopInfo;
    K.setWide(false);
  }
});

test("パスの確かめ（Codex 12/3）：保存できない設定でも繰り返さない・失敗の時は確かめ中と言わない", async () => {
  globalThis.self = globalThis;
  globalThis.CsvKit = K;
  require("../site/csvui.js");
  const U = globalThis.CsvUI;
  const token = "v1." + Math.floor(Date.now() / 1000 + 86400) + ".abc.xxxxxxxxxxxxxxxxxxxxxxxx";
  const saved = { ls: globalThis.localStorage, ss: globalThis.sessionStorage, f: globalThis.fetch };
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  const el = () => { const h = {}; return { h, value: "", textContent: "", addEventListener: (e, fn) => { h[e] = fn; }, classList: { add() {}, remove() {} } }; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.ShopInfo = { freeOpen: () => false };
  try {
    // タブに保存できない設定（sessionStorage が書けない）でも、確かめの通信は1回だけ
    setG("localStorage", { getItem: (k) => (k === "pa" ? token : null) });
    setG("sessionStorage", { getItem: () => null, setItem: () => { throw new Error("blocked"); } });
    let n = 0;
    globalThis.fetch = () => { n++; return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true }) }); };
    const lim = el();
    U.setupInput({ zone: el(), input: el(), onText() {}, onError() {}, passKey: "pa", limitEl: lim });
    await wait(50);
    assert.equal(n, 1);
    assert.match(lim.textContent, /30MBまで/);
    // 通信に失敗した後に大きな表を貼ると「確かめられなかった」と、ふつうの上限で読める事を伝える
    setG("localStorage", { getItem: (k) => (k === "pb" ? token : null) });
    globalThis.fetch = () => Promise.reject(new Error("offline"));
    const paste = el(), btn = el(), errs = [];
    U.setupInput({ zone: el(), input: el(), paste, pasteBtn: btn, onText() {}, onError: (m) => errs.push(m), passKey: "pb", limitEl: el() });
    await wait(50);
    paste.value = "a".repeat(5 * 1024 * 1024 + 1);
    btn.h.click();
    assert.match(errs[0], /確かめられなかった.*5MBまで/);
    assert.doesNotMatch(errs[0], /確かめています/);
  } finally {
    setG("localStorage", saved.ls);
    setG("sessionStorage", saved.ss);
    globalThis.fetch = saved.f;
    delete globalThis.ShopInfo;
    K.setWide(false);
  }
});

test("パスの確かめ（Codex 12/3・4回目）：読む大きさと計算の行数は同じ結果に従う・通信は1回", async () => {
  globalThis.self = globalThis;
  globalThis.CsvKit = K;
  require("../site/csvui.js");
  const U = globalThis.CsvUI;
  const token = "v1." + Math.floor(Date.now() / 1000 + 86400) + ".abc.xxxxxxxxxxxxxxxxxxxxxxxx";
  const saved = { ls: globalThis.localStorage, ss: globalThis.sessionStorage, f: globalThis.fetch };
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  globalThis.ShopInfo = { freeOpen: () => false };
  try {
    setG("localStorage", { getItem: (k) => (k === "pq" ? token : null) });
    setG("sessionStorage", { getItem: () => null, setItem: () => { throw new Error("blocked"); } });
    // 1回目は通信に失敗。読む側・計算の側・案内の側が同時に聞いても通信は1回で、3つとも同じ答え
    let n = 0, release;
    globalThis.fetch = () => { n++; return new Promise((r, j) => { release = () => j(new Error("offline")); }); };
    const got = [];
    U.checkPass("pq", (ok) => got.push(ok));
    U.checkPass("pq", (ok) => got.push(ok));
    U.checkPass("pq", (ok) => got.push(ok));
    assert.equal(n, 1);
    release();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(got, [false, false, false]);
    assert.equal(U.applyLimits("pq").wide, false);
    assert.equal(K.limits().wide, false);
    // 失敗の直後に聞かれても、通信せずにすぐ「いいえ」と答える（待たせたままにしない）
    let quick = null;
    U.checkPass("pq", (ok) => { quick = ok; });
    assert.equal(quick, false);
    assert.equal(n, 1);
    // 回復して確かめられたら、読む大きさと計算の行数の両方が同じ判断で広がる
    globalThis.fetch = () => { n++; return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true }) }); };
    setG("localStorage", { getItem: (k) => (k === "pr" ? token : null) });
    const both = [];
    U.checkPass("pr", (ok) => both.push(ok));
    U.checkPass("pr", (ok) => both.push(ok));
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(both, [true, true]);
    assert.equal(n, 2);
    assert.equal(U.applyLimits("pr").wide, true);
    assert.equal(K.limits().wide, true);
    // 確かめ済みなら、聞かれてもすぐ「はい」で、通信しない
    let again = null;
    U.checkPass("pr", (ok) => { again = ok; });
    assert.equal(again, true);
    assert.equal(n, 2);
  } finally {
    setG("localStorage", saved.ls);
    setG("sessionStorage", saved.ss);
    globalThis.fetch = saved.f;
    delete globalThis.ShopInfo;
    K.setWide(false);
  }
});


// 弥生会計の「インポート形式」（見出しの行が無い25列）。freee の「弥生会計」形式の書き出しも同じ並び
const YAYOI = [
  '2000,,,2026/04/01,現金,,,対象外,1100000,0,売上高,,,課税売上込10%,1100000,100000,店内,,,0,,,0,0,no',
  '2000,,,2026/04/01,現金,,,対象外,216000,0,売上高,,,課税売上込軽減8%,216000,16000,持ち帰り,,,0,,,0,0,no',
  '2110,,,2026/04/03,仕入高,,,課対仕入込軽減8%,432000,32000,買掛金,,,対象外,432000,0,食材,,,3,,,0,0,no',
  '2101,,,2026/04/03,消耗品費,,,課対仕入込10%,55000,5000,買掛金,,,対象外,55000,0,洗剤,,,3,,,0,0,no',
  '2000,,,2026/04/25,給料手当,,,対象外,600000,0,現金,,,対象外,600000,0,,,,0,,,0,0,no',
].join('\r\n') + '\r\n';

test("弥生の取り込み用の形式（見出しなし）は、列を自動で当てはめて読む", () => {
  const r = B.run(YAYOI, {});
  assert.equal(r.read.yayoi, true);
  assert.equal(r.read.noHeader, false);
  assert.equal(r.journal, true);
  assert.equal(r.headers[7], "借方税区分");
  assert.equal(r.included, true);
  assert.deepEqual(r.totals, { saleR: 200000, saleS: 1000000, buyR: 400000, buyS: 50000 });
  assert.equal(r.used, 4);
  assert.equal(r.from, "2026-04-01");
  // freee の書き出し（税区分に「軽」が無く、税金額が空）も読める
  const f = '2000,,,2026/05/02,仕入高,,,課対仕入8%,10800,,現金,,,対象外,10800,,,,,0,,,0,0,no\r\n';
  assert.deepEqual(B.run(f, {}).totals, { saleR: 0, saleS: 0, buyR: 10000, buyS: 0 });
  // 外税・別記でも、弥生の形式の金額は税込み。消費税の列（J・P）を引いて税抜きにする
  const out = '2000,,,2026/04/01,現金,,,対象外,216000,0,売上高,,,課税売上外軽減8%,216000,16000,,,,0,,,0,0,no\r\n';
  const o = B.run(out, {});
  assert.equal(o.included, true);
  assert.equal(o.totals.saleR, 200000);
  // 1行の伝票（2111）も読む
  const one = '2111,,,2026/04/02,仕入高,,,課対仕入込10%,11000,1000,現金,,,対象外,11000,0,,,,0,,,0,0,no\r\n';
  assert.equal(B.run(one, {}).totals.buyS, 10000);
});

test("弥生の形式: 摘要に「消費税」があっても、見出しの行と取り違えない", () => {
  const t = '2000,,,2026/04/01,租税公課,,,対象外,50000,0,現金,,,対象外,50000,0,消費税 中間納付,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/02,現金,,,対象外,110000,10000,売上高,,,課税売上込10%,110000,10000,税区分 金額 日付,,,0,,,0,0,no\r\n';
  const r = B.run(t, {});
  assert.equal(r.read.yayoi, true);
  assert.equal(r.used, 1);
  assert.equal(r.totals.saleS, 100000);
});

test("弥生の形式: 複数行の伝票は、同じ伝票の中だけ日付を引き継ぐ", () => {
  const t = [
    '2110,,,2026/04/03,仕入高,,,課対仕入込10%,11000,1000,買掛金,,,対象外,11000,0,,,,0,,,0,0,no',
    '2100,,,,消耗品費,,,課対仕入込10%,22000,2000,買掛金,,,対象外,22000,0,,,,0,,,0,0,no',
    '2101,,,,仕入高,,,課対仕入込軽減8%,10800,800,買掛金,,,対象外,10800,0,,,,0,,,0,0,no',
    // 次の伝票の先頭に日付が無い時は、前の伝票の日付を使わない
    '2110,,,,仕入高,,,課対仕入込10%,5500,500,買掛金,,,対象外,5500,0,,,,0,,,0,0,no',
    '2101,,,,仕入高,,,課対仕入込10%,5500,500,買掛金,,,対象外,5500,0,,,,0,,,0,0,no',
  ].join('\r\n') + '\r\n';
  const r = B.run(t, {});
  assert.equal(r.read.yayoi, true);
  assert.equal(r.used, 5);
  assert.equal(r.undated, 2);
  assert.deepEqual(r.undatedLines, [4, 5]);
  assert.deepEqual(r.byMonth['2026-04'].buyS, 30000);
  assert.equal(B.canScale(r), false);
});

test("弥生の形式: 50行より後の伝票の日付も引き継いで月ごとに数える", () => {
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push('2000,,,2026/04/01,現金,,,対象外,1100,100,売上高,,,課税売上込10%,1100,100,,,,0,,,0,0,no');
  rows.push('2110,,,2026/06/10,現金,,,対象外,2200,200,売上高,,,課税売上込10%,2200,200,,,,0,,,0,0,no');
  rows.push('2101,,,,現金,,,対象外,3300,300,売上高,,,課税売上込10%,3300,300,,,,0,,,0,0,no');
  const r = B.run(rows.join('\r\n') + '\r\n', {});
  assert.equal(r.used, 62);
  assert.equal(r.to, "2026-06-10");
  assert.equal(r.totals.saleS, 60000 + 2000 + 3000);
});

test("弥生の形式: 囲まれていない 110,000 で列がずれた行は読まずに確認待ちにする", () => {
  const t = '2000,,,2026/04/01,現金,,,対象外,110,000,10000,売上高,,,課税売上込10%,110,000,10000,,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/02,現金,,,対象外,1100,100,売上高,,,課税売上込10%,1100,100,,,,0,,,0,0,no\r\n';
  const r = B.run(t, {});
  assert.equal(r.read.yayoi, true);
  assert.equal(r.used, 1);
  assert.equal(r.totals.saleS, 1000);
  assert.deepEqual(r.read.yayoiHeld, [1]);
});

test("弥生の形式: 調整の欄はどんな値でも読む（チェックなしは指定の値以外の文字でもよい）", () => {
  const row = (adj) => '2000,,,2026/04/01,仕入高,,,課対仕入込10%,110000,10000,現金,,,対象外,110000,0,,,,0,,,0,0,' + adj;
  const vals = ['yes', 'no', 'true', 'on', '1', '-1', '0', 'false', 'TRUE', '', 'off', 'なし'];
  const r = B.run(vals.map(row).join('\r\n') + '\r\n', {});
  assert.equal(r.read.yayoi, true);
  assert.equal(r.used, vals.length);
  assert.equal(r.totals.buyS, 100000 * vals.length);
  assert.deepEqual(r.read.yayoiHeld, []);
});

test("弥生の形式: 返品のマイナスの行は、書かれたマイナスの消費税額を使う", () => {
  const t = '2000,,,2026/04/01,仕入高,,,課対仕入込10%,110000,10000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/02,仕入高,,,課対仕入込10%,-108,-9,現金,,,対象外,-108,0,,,,0,,,0,0,no\r\n';
  const r = B.run(t, {});
  assert.equal(r.totals.buyS, 99901);
  // 符号が逆の消費税額は入力の誤りとして確認待ち
  const w = B.run('2000,,,2026/04/01,仕入高,,,課対仕入込10%,110000,10000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/02,仕入高,,,課対仕入込10%,-108,9,現金,,,対象外,-108,0,,,,0,,,0,0,no\r\n', {});
  assert.deepEqual(w.read.yayoiHeld, [2]);
  assert.equal(w.totals.buyS, 100000);
});

test("見出しのある表でも、返品のマイナスの税額の列をそのまま使う", () => {
  const t = '日付,税区分,金額,税額\r\n2026-04-01,課対仕入10%,110000,10000\r\n2026-04-02,課対仕入10%,-108,-9\r\n';
  const r = B.run(t, { included: true });
  assert.equal(r.totals.buyS, 99901);
});

test("弥生の形式: 同じ日付の書き方の違いは知らせない・先頭の無い伝票の行は知らせる", () => {
  const t = '2110,,,2026/04/01,仕入高,,,課対仕入込10%,110000,10000,買掛金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2101,,,2026/4/1,仕入高,,,課対仕入込10%,110000,10000,買掛金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2100,,,2026/04/05,仕入高,,,課対仕入込10%,11000,1000,買掛金,,,対象外,11000,0,,,,0,,,0,0,no\r\n'
    + '2101,,,2026/04/05,仕入高,,,課対仕入込10%,11000,1000,買掛金,,,対象外,11000,0,,,,0,,,0,0,no\r\n';
  const r = B.run(t, {});
  assert.deepEqual(r.read.yayoiDateMoved, []);
  assert.deepEqual(r.read.yayoiNoHead, [3, 4]);
  assert.equal(r.totals.buyS, 220000);
});

test("弥生の形式: 全部の行の消費税額が誤りでも、弥生の形式として理由と行番号を出す", () => {
  const r = B.run('2000,,,2026/04/02,仕入高,,,課対仕入込10%,110000,1000000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n', {});
  assert.equal(r.read.yayoi, true);
  assert.equal(r.used, 0);
  assert.deepEqual(r.read.yayoiHeld, [1]);
  assert.equal(r.skipped['確認待ち（消費税額が金額より大きい）'], 1);
});

test("弥生の形式: 複数行の伝票は2行目に別の日付があっても1行目の日付で数え、知らせる", () => {
  const t = '2110,,,2026/04/01,仕入高,,,課対仕入込10%,110000,10000,買掛金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2101,,,2026/05/01,仕入高,,,課対仕入込10%,110000,10000,買掛金,,,対象外,110000,0,,,,0,,,0,0,no\r\n';
  const r = B.run(t, {});
  assert.equal(r.totals.buyS, 200000);
  assert.equal(r.months, 1);
  assert.equal(r.from, "2026-04-01");
  assert.equal(r.to, "2026-04-01");
  assert.deepEqual(r.read.yayoiDateMoved, [2]);
  assert.equal(B.toForm(r, 'otherSales', 12).otherBuy, 2400000);
});

test("弥生の形式: 消費税額が金額より大きい行は確認待ちにし、ほかの行の合計は変えない", () => {
  const t = '2000,,,2026/04/01,仕入高,,,課対仕入込10%,110000,10000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/02,仕入高,,,課対仕入込10%,110000,1000000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    // 返品（マイナス）の行はふつうに読む
    + '2000,,,2026/04/03,仕入高,,,課対仕入込10%,-11000,-1000,現金,,,対象外,-11000,0,,,,0,,,0,0,no\r\n';
  const r = B.run(t, {});
  assert.equal(r.used, 2);
  assert.equal(r.totals.buyS, 90000);
  assert.deepEqual(r.read.yayoiHeld, [2]);
  assert.equal(r.skipped['確認待ち（消費税額が金額より大きい）'], 1);
});

test("源泉徴収税額などは消費税額の列として選ばない（見出しの見分け）", () => {
  const t = '日付,収支区分,勘定科目,税区分,金額,源泉徴収税額\r\n2026/04/01,支出,外注費,課対仕入10%,110000,0\r\n2026/04/02,支出,外注費,課対仕入10%,-11000,-3000\r\n';
  const r = B.run(t, {});
  assert.equal(r.map.tax, undefined);
  assert.equal(r.totals.buyS, 90000);
  for (const h of ['源泉所得税額', '控除対象外消費税額', '税額控除額', '差引税額', '納付税額']) {
    const x = B.run('日付,税区分,金額,' + h + '\r\n2026/04/01,課対仕入10%,110000,10000\r\n', { included: true });
    assert.equal(x.map.tax, undefined, h);
  }
  for (const h of ['消費税額', '消費税額（円）', '税額', '内税額']) {
    const x = B.run('日付,税区分,金額,' + h + '\r\n2026/04/01,課対仕入10%,110000,10000\r\n', { included: true });
    assert.equal(x.map.tax, 3, h);
    assert.equal(x.totals.buyS, 100000, h);
  }
});

test("書かれた税額はそのまま使い、税率と離れている行は知らせるだけ（列を手で選んだ時も）", () => {
  const t = '日付,税区分,金額,源泉徴収税額\r\n2026/04/01,課対仕入10%,110000,11231\r\n2026/04/02,課対仕入10%,11000,1000\r\n2026/04/03,課対仕入10%,-108,-9\r\n';
  const r = B.run(t, { included: true }, { date: 0, taxCat: 1, amount: 2, tax: 3 });
  assert.equal(r.totals.buyS, (110000 - 11231) + 10000 - 99);
  assert.deepEqual(r.taxOdd, [2]);
  assert.equal(r.taxOddCount, 1);
  // 税額の列を外せば、税率から計算する
  assert.equal(B.run(t, { included: true }, { date: 0, taxCat: 1, amount: 2 }).totals.buyS, 100000 + 10000 - 98);
  // 金額より大きい・符号が逆の税額は使わず、税率で割り戻して知らせる
  const w = B.run('日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,1100,5000\r\n2026/04/02,課対仕入10%,-1100,100\r\n', { included: true });
  assert.equal(w.totals.buyS, 0);
  assert.deepEqual(w.taxOdd, [2, 3]);
});

test("複数の明細をまとめた行の税額（端数を切り捨てた合計）も、書かれたとおりに使う", () => {
  const r = B.run('日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,10800,900\r\n', { included: true });
  assert.equal(r.totals.buyS, 9900);
  assert.deepEqual(r.taxOdd, [2]);
});

test("知らせの境目：税込1,100円は 95〜105円を税率どおり、94・106円を知らせる（どれも書かれた額を使う）", () => {
  const one = (x) => B.run('日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,1100,' + x + '\r\n', { included: true });
  for (const x of [95, 100, 105]) { assert.deepEqual(one(x).taxOdd, [], String(x)); assert.equal(one(x).totals.buyS, 1100 - x); }
  for (const x of [94, 106]) { assert.deepEqual(one(x).taxOdd, [2], String(x)); assert.equal(one(x).totals.buyS, 1100 - x); }
});

test("税額が0や空の行は、税率から計算する", () => {
  const r = B.run('日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,900,0\r\n2026/04/02,課対仕入10%,1100,\r\n', { included: true });
  assert.equal(r.totals.buyS, 818 + 1000);
  assert.deepEqual(r.taxOdd, []);
});

test("「消費税」「内消費税」「消費税（円）」だけの見出しの列も税額の列として使う（税区分の列は別にある時）", () => {
  for (const h of ['消費税（円）', '消費税', '内消費税']) {
    const x = B.run('日付,収支区分,勘定科目,税区分,金額,' + h + '\r\n2026/04/01,支出,仕入高,課対仕入10%,108,9\r\n', {});
    assert.equal(x.map.tax, 5, h);
    assert.equal(x.totals.buyS, 99, h);
  }
  // 消費税区分・消費税率は税額の列にしない
  const y = B.run('日付,金額,消費税区分\r\n2026/04/01,1100,課対仕入10%\r\n', {});
  assert.equal(y.map.tax, undefined);
  assert.equal(y.map.taxCat, 2);
});

test("「本体金額」だけの表は税抜きとして読み、「税込金額」と両方ある時は税込金額だけを使う", () => {
  const r = B.run('日付,収支区分,勘定科目,税区分,本体金額,消費税額\r\n2026/04/01,支出,仕入高,課対仕入10%,99,9\r\n', {});
  assert.equal(r.included, false);
  assert.equal(r.totals.buyS, 99);
  const b = B.run('日付,税区分,税込金額,本体金額,消費税額\r\n2026/04/01,課対仕入10%,108,99,9\r\n', {});
  assert.equal(b.map.amount, 2);
  assert.equal(b.totals.buyS, 99);
});

test("税率と離れた行が1,000行を超えても、件数は全部数える", () => {
  let t = '日付,税区分,金額,消費税額\r\n';
  for (let i = 0; i < 1001; i++) t += '2026/04/01,課対仕入10%,1100,50\r\n';
  const r = B.run(t, { included: true });
  assert.equal(r.taxOdd.length, 1000);
  assert.equal(r.taxOddCount, 1001);
});

test("金額の列の見出しが「税抜金額」なら、税抜きとして読む", () => {
  const r = B.run('日付,税区分,税抜金額\r\n2026/04/01,課税売上込10%,100000\r\n', {});
  assert.equal(r.included, false);
  assert.equal(r.totals.saleS, 100000);
});

test("弥生ではない25列の表（貸方金額なし・取引タイプが数字でない）は、弥生の形式とみなさない", () => {
  const c = new Array(25).fill('');
  c[0] = '2000'; c[1] = '店舗A'; c[3] = '2026/04/01'; c[4] = '食費'; c[7] = '仕入10%'; c[8] = '110000'; c[16] = '食材'; c[19] = '配送'; c[24] = '完了';
  const r = B.run(c.join(',') + '\r\n' + c.join(',') + '\r\n', {});
  assert.equal(r.read.yayoi, undefined);
});

test("弥生の形式: 符号が逆の消費税額は、理由を分けて確認待ちにする", () => {
  const t = '2000,,,2026/04/01,仕入高,,,課対仕入込10%,110000,10000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/02,仕入高,,,課対仕入込10%,-11000,1000,現金,,,対象外,-11000,0,,,,0,,,0,0,no\r\n';
  const r = B.run(t, {});
  assert.deepEqual(r.read.yayoiHeld, [2]);
  assert.equal(r.skipped['確認待ち（金額と消費税額のプラス・マイナスが合わない）'], 1);
  assert.equal(r.skipped['確認待ち（消費税額が金額より大きい）'], undefined);
});

test("弥生の形式: 確認待ちの理由が混ざって全部の行が確認待ちでも、弥生の形式として行番号を出す", () => {
  const t = '2000,,,2026/04/02,仕入高,,,課対仕入込10%,110000,1000000,現金,,,対象外,110000,0,,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/03,仕入高,,,課対仕入込10%,110,000,10000,現金,,,対象外,110,000,0,,,,0,,,0,0,no\r\n';
  const r = B.run(t, {});
  assert.equal(r.read.yayoi, true);
  assert.deepEqual(r.read.yayoiHeld, [1, 2]);
  assert.equal(r.used, 0);
});

test("税区分と税額の見出しの組み合わせ（11×8通り・列の順番の両方）で、税区分の列と税額の列を取り違えない", () => {
  const cats = ['税区分', '税区分名', '税区分（名称）', '消費税区分', '消費税区分名', '課税区分', '税率（%）', '税率', '消費税コード', '消費税の区分', '消費税'];
  const taxes = ['消費税', '消費税（円）', '内消費税', '消費税等', '消費税額', '税額', '税額（円）', 'うち税額'];
  let n = 0;
  for (const c of cats) for (const x of taxes) {
    if (c === x) continue;
    for (const rev of [false, true]) {
      const head = rev ? `日付,収支区分,勘定科目,${x},金額,${c}` : `日付,収支区分,勘定科目,${c},金額,${x}`;
      const row = (a, v) => rev ? `2026/04/01,支出,仕入高,${v},${a},課対仕入10%` : `2026/04/01,支出,仕入高,課対仕入10%,${a},${v}`;
      const r = B.run(head + '\r\n' + row(10800, 900) + '\r\n' + row(110, 10) + '\r\n', {});
      const why = (rev ? '逆 ' : '') + c + '/' + x;
      assert.equal(r.map.taxCat, rev ? 5 : 3, why);
      assert.equal(r.map.tax, rev ? 3 : 5, why);
      assert.equal(r.used, 2, why);
      assert.equal(r.totals.buyS, 10000, why);
      n++;
    }
  }
  assert.equal(n, 174);
  // 「消費税」の見出ししか税区分の候補が無い表は、その列を税区分にする
  const only = B.run('日付,金額,消費税\r\n2026/04/01,1100,課対仕入10%\r\n', {});
  assert.equal(only.map.taxCat, 2);
  assert.equal(only.totals.buyS, 1000);
});

test("「消費税」を含む文字の列が2つあって税区分を決められない時は、選ばずに知らせる", () => {
  const r = B.run('日付,金額,消費税コード,消費税の区分\r\n2026/04/01,1100,課対仕入10%,課対仕入10%\r\n', {});
  assert.equal(r.map.taxCat, undefined);
  assert.deepEqual(r.colUnsure, ['税区分']);
  const m = B.run('日付,税区分,金額,消費税,内消費税\r\n2026/04/01,課対仕入10%,1100,100,100\r\n', {});
  assert.equal(m.map.tax, undefined);
  assert.deepEqual(m.colUnsure, ['税額']);
});

test("弥生の形式：「税率から計算し直す」を選ぶと、借方・貸方の消費税額を使わない", () => {
  const t = '2000,,,2026/04/01,仕入高,,,課対仕入込10%,10800,900,現金,,,対象外,10800,0,,,,0,,,0,0,no\r\n'
    + '2000,,,2026/04/02,現金,,,対象外,10800,0,売上高,,,課税売上込10%,10800,900,,,,0,,,0,0,no\r\n';
  const w = B.run(t, {});
  assert.deepEqual([w.totals.buyS, w.totals.saleS], [9900, 9900]);
  const r = B.run(t, { taxFromRate: true });
  assert.deepEqual([r.totals.buyS, r.totals.saleS], [9818, 9818]);
  assert.deepEqual(r.taxOdd, []);
});

test("手で選んだ税額の列の見出しが消費税ではない税の名前なら知らせる（計算はそのまま）", () => {
  const t = '日付,税区分,金額,源泉徴収税額\r\n2026/04/01,課対仕入10%,11000,1000\r\n';
  const r = B.run(t, { included: true }, { date: 0, taxCat: 1, amount: 2, tax: 3 });
  assert.equal(r.taxColSuspect, '源泉徴収税額');
  assert.equal(r.totals.buyS, 10000);
  assert.equal(B.run(t, { included: true }).taxColSuspect, '');
});

// Codex のレビュー（依頼文83〜93）で出た再現の表を、そのまま並べて確かめる
test("Codex の再現の表：見出しのある表（依頼文89〜93）", () => {
  const cases = [
    // [CSV, 期待する税抜仕入額, 期待する件数]
    ['日付,収支区分,勘定科目,税区分,金額,源泉徴収税額\n2026/04/01,支出,外注費,課対仕入10%,110000,0\n2026/04/02,支出,外注費,課対仕入10%,-11000,-3000', 90000, 2],
    ['日付,収支区分,勘定科目,税区分,金額,消費税（円）\n2026/04/01,支出,仕入高,課対仕入10%,108,9', 99, 1],
    ['日付,収支区分,勘定科目,税区分,金額,消費税\n2026/04/01,支出,仕入高,課対仕入10%,108,9', 99, 1],
    ['日付,収支区分,勘定科目,税区分,金額,内消費税\n2026/04/01,支出,仕入高,課対仕入10%,108,9', 99, 1],
    ['日付,収支区分,勘定科目,税区分,本体金額,消費税額\n2026/04/01,支出,仕入高,課対仕入10%,99,9', 99, 1],
    ['日付,収支区分,勘定科目,税区分名,金額,消費税\n2026/04/01,支出,仕入高,課対仕入10%,10800,900\n2026/04/02,支出,仕入高,課対仕入10%,110,10', 10000, 2],
    ['日付,収支区分,勘定科目,消費税,金額,消費税コード\n2026/04/01,支出,仕入高,900,10800,課対仕入10%\n2026/04/02,支出,仕入高,10,110,課対仕入10%', 10000, 2],
    // 依頼文93：「10%」だけの税区分・税額欄の「-」・数字の消費税コード
    ['日付,収支区分,勘定科目,消費税,金額,消費税額\n2026/04/01,支出,仕入高,10%,10800,900', 9900, 1],
    ['日付,収支区分,勘定科目,消費税,金額,消費税額\n2026/04/01,支出,仕入高,１０％,10800,900', 9900, 1],
    ['日付,収支区分,勘定科目,税区分,金額,消費税\n2026/04/01,支出,仕入高,課対仕入10%,10800,900\n2026/04/02,支出,仕入高,課対仕入10%,110,-', 10000, 2],
    ['日付,収支区分,勘定科目,税区分,金額,消費税\n2026/04/01,支出,仕入高,課対仕入10%,10800,900\n2026/04/02,支出,仕入高,課対仕入10%,110,－', 10000, 2],
    ['日付,収支区分,勘定科目,税区分,金額,消費税コード\n2026/04/01,支出,仕入高,課対仕入10%,11000,10', 10000, 1],
    ['日付,収支区分,勘定科目,消費税コード,金額,消費税\n2026/04/01,支出,仕入高,10%,10800,900', 9900, 1],
  ];
  for (const [csv, buy, used] of cases) {
    const r = B.run(csv.replace(/\n/g, '\r\n') + '\r\n', {});
    assert.equal(r.totals.buyS, buy, csv);
    assert.equal(r.used, used, csv);
    assert.deepEqual(r.unresolved, [], csv);
  }
  // 201行：最初の200行の税額が「-」でも、201行目の書かれた税額を使う
  let t = '日付,収支区分,勘定科目,税区分,金額,消費税\r\n';
  for (let i = 0; i < 200; i++) t += '2026/04/01,支出,仕入高,課対仕入10%,110,-\r\n';
  t += '2026/04/02,支出,仕入高,課対仕入10%,10800,900\r\n';
  assert.equal(B.run(t, {}).totals.buyS, 29900);
});

test("値の書き方の組み合わせ（税区分の書き方×税額の書き方×空・「-」）で列を取り違えない", () => {
  const catHeads = ['税区分', '消費税', '消費税コード', '消費税の区分'];
  const taxHeads = ['消費税額', '消費税', '内消費税', '税額'];
  const catVals = ['課対仕入10%', '10%', '１０％', '課税仕入 10%', '課対仕入１０％'];
  const taxVals = ['900', '９００', '¥900'];
  let n = 0;
  for (const ch of catHeads) for (const th of taxHeads) for (const cv of catVals) for (const tv of taxVals) for (const second of ['10', '', '-', '－']) {
    if (ch === th) continue;
    const r = B.run(`日付,収支区分,勘定科目,${ch},金額,${th}\r\n2026/04/01,支出,仕入高,${cv},10800,${tv}\r\n2026/04/02,支出,仕入高,${cv},110,${second}\r\n`, {});
    const why = [ch, th, cv, tv, second].join('/');
    assert.equal(r.map.taxCat, 3, why);
    assert.equal(r.map.tax, 5, why);
    assert.equal(r.totals.buyS, 10000, why);
    n++;
  }
  assert.equal(n, 900);
});

test("「消費税」の見出しにコードの数字が並ぶ表は、税額として引かない", () => {
  const r = B.run('日付,収支区分,勘定科目,税区分,金額,消費税\r\n2026/04/01,支出,仕入高,課対仕入10%,11000,21\r\n2026/04/02,支出,仕入高,課対仕入10%,5500,21\r\n', {});
  assert.equal(r.map.tax, undefined);
  assert.equal(r.totals.buyS, 15000);
  // 使わなかった事を知らせる
  assert.equal(r.taxColDropped, '消費税');
});

test("税区分が決まらない間は、仮の集計として unresolved に残る（税額だけ選んでも消えない）", () => {
  const t = '日付,金額,消費税コード,消費税の区分,消費税額\r\n2026/04/01,10800,課対仕入10%,課対仕入10%,900\r\n';
  const r = B.run(t, {});
  assert.deepEqual(r.unresolved, ['税区分']);
  const m = B.run(t, {}, { date: 0, amount: 1, tax: 4 });
  assert.deepEqual(m.unresolved, ['税区分']);
  const ok = B.run(t, {}, { date: 0, amount: 1, taxCat: 2, tax: 4 });
  assert.deepEqual(ok.unresolved, []);
  assert.equal(ok.totals.buyS, 9900);
});

test("税額の列に文字が混ざる時は使わず、使わなかった事を知らせる", () => {
  const r = B.run('日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,10800,900\r\n2026/04/02,課対仕入10%,1100,不明\r\n', { included: true });
  assert.equal(r.map.tax, undefined);
  assert.equal(r.taxColDropped, '消費税額');
  assert.equal(r.totals.buyS, 9818 + 1000);
});

test("1列目が2000の15列の家計簿は、弥生の形式とみなさない", () => {
  const t = '2000,4,2026/04/01,食費,スーパー,,,,,,,,,,3000\r\n2000,4,2026/04/02,交通,電車,,,,,,,,,,500\r\n';
  const r = B.run(t, {});
  assert.equal(r.read.yayoi, undefined);
});

test("識別フラグや日付が並ばない見出しなしの表は、弥生の形式とみなさない", () => {
  const r = B.run('2000,,,2026/04/01,現金,,,対象外,100,0,売上高,,,課税売上込10%,100,9\r\n1,2,3\r\n', {});
  assert.equal(r.read.yayoi, undefined);
  assert.equal(r.read.noHeader, true);
  assert.deepEqual(r.map, {});
  // 列を選び直した時は、選んだ列を使う
  const m = B.run(YAYOI, {}, { date: 3, taxCat: 13, amount: 14 });
  assert.deepEqual(m.map, { date: 3, taxCat: 13, amount: 14 });
});

test("依頼文94：決まらなかった税額の列は、ほかの列を選び直しても仮のまま（税額の列か税率を選ぶと確定）", () => {
  // 税額らしい列が2つあり、どちらか決まらない表
  const t = '日付,税区分,金額,消費税,内消費税\r\n2026/04/01,課対仕入10%,11000,1000,1000\r\n2026/04/02,課対仕入10%,11000,1000,1000\r\n';
  const r = B.run(t, {});
  assert.deepEqual(r.colUnsure, ['税額']);
  assert.ok(!B.isFinal(r));
  const moved = B.run(t, {}, Object.assign({}, r.map, { amount: 2 }));
  assert.ok(moved.unresolved.indexOf('税額') !== -1);
  assert.ok(!B.isFinal(moved));
  assert.ok(B.isFinal(B.run(t, {}, Object.assign({}, r.map, { tax: 3 }))));
  assert.ok(B.isFinal(B.run(t, { taxFromRate: true }, r.map)));
});

test("依頼文94：税額らしい列が残る間は、ほかの列を選んだ後も unresolved に残る", () => {
  const t = '日付,税区分,金額,消費税\r\n2026/04/01,課対仕入10%,11000,1000\r\n';
  const map = { date: 0, taxCat: 1, amount: 2 };
  assert.deepEqual(B.run(t, {}, map).unresolved, ['税額']);
  assert.deepEqual(B.run(t, {}, Object.assign({ tax: 3 }, map)).unresolved, []);
  assert.deepEqual(B.run(t, { taxFromRate: true }, map).unresolved, []);
  assert.equal(B.isFinal(null), false);
});

test("依頼文94：税額0円の行があっても、税額の列を外さない", () => {
  const r = B.run('日付,収支区分,勘定科目,税区分,金額,消費税\r\n2026/04/01,支出,仕入高,課対仕入10%,10800,900\r\n2026/04/02,支出,仕入高,課対仕入10%,0,0\r\n', {});
  assert.equal(r.map.tax, 5);
  assert.equal(r.totals.buyS, 9900);
  assert.deepEqual(r.unresolved, []);
});

test("依頼文94：0.5倍・1.5倍の境目は整数で比べる（小数の誤差で外さない）", () => {
  // 税込み1,100円の10%の税額は100円。1.5倍の150円、0.5倍の50円はちょうど境目で、使う
  for (const [amt, tax] of [[110, 15], [1100, 150], [11000, 1500], [110000, 15000], [1100, 50], [11000, 500]]) {
    const r = B.run(`日付,収支区分,勘定科目,税区分,金額,内消費税\r\n2026/04/01,支出,仕入高,課対仕入10%,${amt},${tax}\r\n`, {});
    assert.equal(r.map.tax, 5, amt + '/' + tax);
    assert.deepEqual(r.unresolved, [], amt + '/' + tax);
  }
  // 境目の外（151円・49円）は、税額の列とは決めない
  for (const [amt, tax] of [[1100, 151], [1100, 49]]) {
    const r = B.run(`日付,収支区分,勘定科目,税区分,金額,内消費税\r\n2026/04/01,支出,仕入高,課対仕入10%,${amt},${tax}\r\n`, {});
    assert.equal(r.map.tax, undefined, amt + '/' + tax);
  }
});

test("依頼文94：5%の境目も整数で比べる（1,100円の税額94〜106円）", () => {
  const odd = (tax) => B.run(`日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,1100,${tax}\r\n`, {}).taxOddCount;
  assert.equal(odd(100), 0);
  assert.equal(odd(95), 0);
  assert.equal(odd(105), 0);
  assert.equal(odd(94), 1);
  assert.equal(odd(106), 1);
});

test("依頼文95 A-1：税区分と税額が両方決まらない表は、税区分だけ選んでも税額が仮のまま", () => {
  const t = '日付,消費税コード,消費税の区分,金額,消費税,内消費税\r\n2026/04/01,課対仕入10%,課対仕入10%,10800,900,980\r\n';
  assert.deepEqual(B.run(t, {}).unresolved, ['税区分', '税額']);
  const cat = { date: 0, taxCat: 1, amount: 3 };
  const r = B.run(t, {}, cat);
  assert.deepEqual(r.unresolved, ['税額']);
  assert.ok(!B.isFinal(r));
  // 順番を変えて、税額を先に選んでも、税区分が決まるまで仮のまま
  assert.deepEqual(B.run(t, {}, { date: 0, amount: 3, tax: 4 }).unresolved, ['税区分']);
  const a = B.run(t, {}, Object.assign({ tax: 4 }, cat));
  assert.ok(B.isFinal(a));
  assert.equal(a.totals.buyS, 9900);
  const b = B.run(t, {}, Object.assign({ tax: 5 }, cat));
  assert.ok(B.isFinal(b));
  assert.equal(b.totals.buyS, 9820);
  const c = B.run(t, { taxFromRate: true }, cat);
  assert.ok(B.isFinal(c));
  assert.equal(c.totals.buyS, 9818);
  // 選んだ税額の列を外すと、また仮に戻る
  assert.ok(!B.isFinal(B.run(t, {}, cat)));
});

test("依頼文95 A-2：金額の列を外した時・集計できた取引が0件の時は確定しない", () => {
  const t = '日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,10800,900\r\n';
  assert.ok(B.isFinal(B.run(t, {})));
  const r = B.run(t, {}, { date: 0, taxCat: 1, tax: 3 });
  assert.deepEqual(r.unresolved, ['金額']);
  assert.ok(!B.isFinal(r));
  // 列はそろっていても、集計できた取引が0件なら確定しない
  const z = B.run('日付,税区分,金額\r\n2026/04/01,対象外,1000\r\n', {});
  assert.equal(z.used, 0);
  assert.ok(!B.isFinal(z));
  // 返品で合計が0円でも、取引があれば確定する
  const back = B.run('日付,税区分,金額,消費税額\r\n2026/04/01,課対仕入10%,11000,1000\r\n2026/04/02,課対仕入10%,-11000,-1000\r\n', {});
  assert.equal(back.totals.buyS, 0);
  assert.ok(B.isFinal(back));
});

test("依頼文95 B-1：税抜きの金額なら、税額の列が決まらなくても止めない（税込みに戻すと仮に戻る）", () => {
  for (const head of ['税抜金額', '本体金額']) {
    const t = `日付,税区分,${head},消費税,内消費税\r\n2026/04/01,課対仕入10%,10800,900,980\r\n`;
    const r = B.run(t, {});
    assert.equal(r.included, false, head);
    assert.deepEqual(r.unresolved, [], head);
    assert.equal(r.totals.buyS, 10800, head);
    assert.deepEqual(B.run(t, { included: true }).unresolved, ['税額'], head);
    assert.deepEqual(B.run(t, { included: false }, r.map).unresolved, [], head);
  }
});

test("依頼文96：借方・貸方の仕訳で、片方の金額・税区分の列を外すと確定しない", () => {
  const t = '日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方税区分,貸方金額\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,対象外,11000\r\n2026/04/02,現金,対象外,22000,売上高,課税売上10%,22000\r\n';
  const r = B.run(t, {});
  assert.ok(B.isFinal(r));
  assert.equal(r.totals.saleS, 20000);
  assert.equal(r.totals.buyS, 10000);
  const drop = (k) => { const m = Object.assign({}, r.map); delete m[k]; return B.run(t, {}, m); };
  assert.deepEqual(drop('debitAmount').unresolved, ['借方の金額']);
  assert.deepEqual(drop('creditAmount').unresolved, ['貸方の金額']);
  assert.deepEqual(drop('debitCat').unresolved, ['借方の税区分']);
  assert.deepEqual(drop('creditCat').unresolved, ['貸方の税区分']);
  for (const k of ['debitAmount', 'creditAmount', 'debitCat', 'creditCat']) assert.ok(!B.isFinal(drop(k)), k);
  // 片方の金額の列が最初から無い表も確定しない
  const noCredit = B.run('日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方税区分\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,対象外\r\n2026/04/02,現金,対象外,22000,売上高,課税売上10%\r\n', {});
  assert.deepEqual(noCredit.unresolved, ['貸方の金額']);
  // 片側だけで成り立つ表（貸方に集計する行が無い）は止めない
  const oneSide = B.run('日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方税区分\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,対象外\r\n', {});
  assert.ok(B.isFinal(oneSide));
  assert.equal(oneSide.totals.buyS, 10000);
});

test("依頼文96：弥生の形式でも、片方の金額の列を外すと確定しない", () => {
  const y = '2000,,,2026/04/02,仕入高,,,課対仕入込10%,11000,1000,現金,,,対象外,11000,0,,,,0,,,0,0,no\r\n2000,,,2026/04/03,現金,,,対象外,22000,0,売上高,,,課税売上込10%,22000,2000,,,,0,,,0,0,no\r\n';
  const r = B.run(y, {});
  assert.ok(B.isFinal(r));
  const m = Object.assign({}, r.map); delete m.creditAmount;
  assert.deepEqual(B.run(y, {}, m).unresolved, ['貸方の金額']);
});

test("依頼文97：片方の税区分の列が最初から無く、その側に売上・仕入れの科目がある時は確定しない", () => {
  const noCredit = B.run('日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方金額\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,11000\r\n2026/04/02,現金,対象外,22000,売上高,22000\r\n', {});
  assert.deepEqual(noCredit.unresolved, ['貸方の税区分']);
  assert.ok(!B.isFinal(noCredit));
  const noDebit = B.run('日付,借方勘定科目,借方金額,貸方勘定科目,貸方税区分,貸方金額\r\n2026/04/01,仕入高,11000,現金,対象外,11000\r\n2026/04/02,現金,22000,売上高,課税売上10%,22000\r\n', {});
  assert.deepEqual(noDebit.unresolved, ['借方の税区分']);
  // 税区分の無い側が現金・預金・売掛金などだけなら、今までどおり確定する
  for (const acct of ['現金', '普通預金', '売掛金', '買掛金', '未払金', '事業主貸']) {
    const ok = B.run(`日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方金額\r\n2026/04/01,仕入高,課対仕入10%,11000,${acct},11000\r\n`, {});
    assert.ok(B.isFinal(ok), acct);
    assert.equal(ok.totals.buyS, 10000, acct);
  }
});

test("依頼文98 A-1：「現金売上」「仕入高（買掛）」なども売上・仕入れの科目とみなす", () => {
  for (const acct of ['売上高', '現金売上', '現金売上高', '売上高（現金）', '売掛売上', '売上高（売掛）']) {
    const r = B.run(`日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方金額\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,11000\r\n2026/04/02,現金,対象外,22000,${acct},22000\r\n`, {});
    assert.deepEqual(r.unresolved, ['貸方の税区分'], acct);
  }
  for (const acct of ['仕入高', '現金仕入', '仕入高（現金）', '仕入高（買掛）']) {
    const r = B.run(`日付,借方勘定科目,借方金額,貸方勘定科目,貸方税区分,貸方金額\r\n2026/04/01,${acct},11000,現金,対象外,11000\r\n2026/04/02,現金,22000,売上高,課税売上10%,22000\r\n`, {});
    assert.deepEqual(r.unresolved, ['借方の税区分'], acct);
  }
  // 相手科目だけの側は、今までどおり止めない
  for (const acct of ['現金', '普通預金', '売掛金', '買掛金', '未払金', '事業主貸']) {
    assert.ok(B.isFinal(B.run(`日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方金額\r\n2026/04/01,仕入高,課対仕入10%,11000,${acct},11000\r\n`, {})), acct);
  }
});

test("依頼文98 A-2：税区分が無い側の勘定科目・金額の列を外しても、確かめは消えない", () => {
  const credit = '日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目,貸方金額\r\n2026/04/01,仕入高,課対仕入10%,11000,現金,11000\r\n2026/04/02,現金,対象外,22000,売上高,22000\r\n';
  const debit = '日付,借方勘定科目,借方金額,貸方勘定科目,貸方税区分,貸方金額\r\n2026/04/01,仕入高,11000,現金,対象外,11000\r\n2026/04/02,現金,22000,売上高,課税売上10%,22000\r\n';
  for (const [t, sd, label] of [[credit, 'credit', '貸方の税区分'], [debit, 'debit', '借方の税区分']]) {
    const r = B.run(t, {});
    for (const k of [sd + 'Account', sd + 'Amount']) {
      const m = Object.assign({}, r.map); delete m[k];
      const x = B.run(t, {}, m);
      assert.ok(x.unresolved.indexOf(label) !== -1, k);
      assert.ok(!B.isFinal(x), k);
    }
  }
  // 金額の列が表に無くても、売上の科目があれば止める
  const noAmt = B.run('日付,借方勘定科目,借方税区分,借方金額,貸方勘定科目\r\n2026/04/01,仕入高,課対仕入10%,11000,現金\r\n2026/04/02,現金,対象外,22000,売上高\r\n', {});
  assert.deepEqual(noAmt.unresolved, ['貸方の税区分']);
});

test("空のファイルは「中身が空です」と知らせる（読み込み中の表示のまま止まらない）", async () => {
  const kept = { CsvKit: globalThis.CsvKit, FileReader: globalThis.FileReader };
  try {
    globalThis.CsvKit = K;
    globalThis.FileReader = class { readAsArrayBuffer(f) { this.result = f.bytes; this.onload(); } };
    globalThis.self = globalThis;
    delete require.cache[require.resolve("../site/csvui.js")];
    require("../site/csvui.js");
    const on = {}, got = [];
    const el = () => ({ addEventListener(ev, fn) { on[ev] = fn; }, classList: { add() {}, remove() {} } });
    const input = Object.assign(el(), { files: [], value: "" });
    globalThis.CsvUI.setupInput({ zone: el(), input, onText: (t) => got.push("読めた:" + t), onError: (m) => got.push(m) });
    for (const bytes of [new Uint8Array(0), new TextEncoder().encode("\ufeff \r\n"), new TextEncoder().encode("a,b")]) {
      input.files = [{ name: "a.csv", size: bytes.length, bytes }];
      on.change();
    }
    assert.match(got[0], /中身が空です/);
    assert.match(got[1], /中身が空です/);
    assert.equal(got[2], "読めた:a,b");
  } finally { Object.assign(globalThis, kept); }
});
