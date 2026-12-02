// 年金の手取り（site/nenkin/nenkin.js）の計算を確かめる。答えは5つの市の公式の料率から手で計算した値。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const N = require("../site/nenkin/nenkin.js");

test("年金200万円・75歳以上・ひとり暮らしの、5つの市の天引きと振込額", () => {
  const want = {
    shinjuku: [91300, 87120, 31600, 1789980],
    osaka: [108200, 122087, 26700, 1743013],
    sapporo: [104900, 79661, 31000, 1784439],
    naha: [101800, 92424, 30000, 1775776],
    morioka: [81300, 90200, 33300, 1795200],
  };
  for (const [k, [iryo, kaigo, jumin, net]] of Object.entries(want)) {
    const r = N.calc({ pension: 2000000, city: k });
    assert.equal(r.complete, true, k);
    assert.deepEqual([r.iryo, r.kaigo, r.jumin, r.shotoku, r.net], [iryo, kaigo, jumin, 0, net], k);
    assert.equal(r.cut, 0.8, k); // 所得90万−15万＝75万は2割軽減
  }
});

test("振込は年6回。1回の額は1年の振込額の6分の1", () => {
  const r = N.calc({ pension: 2000000, city: "shinjuku" });
  assert.equal(r.perPay, Math.floor(1789980 / 6));
  assert.equal(r.deduct + r.net, 2000000);
});

test("公的年金等控除：330万円までは110万円、それを超えると25%＋27.5万円", () => {
  assert.equal(N.pensionIncome(2000000), 900000);
  assert.equal(N.pensionIncome(1000000), 0);
  assert.equal(N.pensionIncome(3500000), 3500000 - 1150000);
});

test("市の表の介護保険料が使えない年金額では、通知の額を求める。入れれば計算する", () => {
  const r = N.calc({ pension: 1500000, city: "shinjuku" });
  assert.equal(r.complete, false);
  assert.deepEqual(r.need, ["kaigo"]);
  assert.equal(r.cut, 0.3); // 所得40万−15万＝25万は7割軽減
  const r2 = N.calc({ pension: 1500000, city: "shinjuku", kaigo: 50000 });
  assert.equal(r2.complete, true);
  assert.equal(r2.juminStatus, "depends"); // 所得38万超45万以下は市の区分で変わる
});

test("そのほかの市は、医療と介護の両方の通知の額を求め、入れれば住民税と所得税を出す", () => {
  assert.deepEqual(N.calc({ pension: 2000000, city: "other" }).need, ["iryo", "kaigo"]);
  const r = N.calc({ pension: 2000000, city: "other", iryo: 91300, kaigo: 87120 });
  assert.equal(r.net, 1789980); // 新宿区と同じ額を入れれば、新宿区と同じ（東京都は上乗せなし）
});

test("所得税：年金350万円（所得235万円）なら基礎控除88万円で計算する", () => {
  const r = N.calc({ pension: 3500000, city: "osaka", kaigo: 150000 });
  assert.equal(r.iryo, 291900);
  assert.equal(r.shotoku, 52400); // (235万−88万−44.19万)→102.8万×5%×1.021＝52,479→100円未満切り捨て
  assert.equal(r.juminStatus, "taxed");
});

test("住民税：所得38万円以下はかからない", () => {
  assert.equal(N.juminTax(380000, 0, 0).total, 0);
  assert.equal(N.calc({ pension: 1400000, city: "naha", kaigo: 30000 }).jumin, 0);
});

test("次の見直しで介護保険料が上がった時の振込額", () => {
  const r = N.calc({ pension: 2000000, city: "shinjuku", raise: 0.1 });
  assert.equal(r.next.kaigoUp, 8712);
  assert.equal(r.next.netAfter, 1789980 - 8712);
});

test("介護保険料の全国平均は24年で2.1倍、前回の上がり幅は3.5%", () => {
  const g = N.kaigoGrowth();
  assert.equal(g.times.toFixed(1), "2.1");
  assert.equal((g.lastRaise * 100).toFixed(1), "3.5");
});

test("打ち間違いを止める", () => {
  assert.deepEqual(N.calc({ pension: "abc", city: "osaka" }).errors, ["pension"]);
  assert.deepEqual(N.calc({ pension: 5000000, city: "osaka" }).errors, ["pension"]);
  assert.deepEqual(N.calc({ pension: 2000000, city: "tokyo" }).errors, ["city"]);
  assert.equal(N.calc({ pension: "2,000,000円", city: "osaka" }).net, 1743013);
});

test("ページは計算を読み込み、外へ送らず、サイトマップと llms.txt と計算画面のメニューに載っている", () => {
  const site = (f) => fs.readFileSync(path.join(__dirname, "..", "site", f), "utf8");
  const page = site("nenkin/index.html");
  assert.match(page, /<script src="\/nenkin\/nenkin\.js"><\/script>/);
  assert.match(page, /<link rel="canonical" href="https:\/\/shohizei-check\.com\/nenkin\/">/);
  assert.doesNotMatch(page + site("nenkin/nenkin.js"), /fetch\(|XMLHttpRequest|sendBeacon|localStorage\.setItem/);
  assert.match(page, /2027年4月/);
  assert.ok(site("sitemap.xml").includes("<loc>https://shohizei-check.com/nenkin/</loc>"));
  assert.ok(site("llms.txt").includes("https://shohizei-check.com/nenkin/"));
  assert.ok(site("index.html").includes('href="/nenkin/"'));
});
