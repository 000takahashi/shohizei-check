// 年金の手取り（site/nenkin/nenkin.js）の計算を確かめる。答えは5つの市の公式の料率から手で計算した値。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const N = require("../site/nenkin/nenkin.js");

test("年金200万円・75歳以上・ひとり暮らしの、5つの市の天引きと振込額", () => {
  const want = {
    shinjuku: [91200, 87120, 31600, 1790080],
    osaka: [108267, 122087, 26700, 1742946],
    sapporo: [104900, 79661, 31000, 1784439],
    naha: [101861, 92424, 30000, 1775715],
    morioka: [81200, 90200, 33300, 1795300],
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
  assert.equal(r.perPay, Math.floor(1790080 / 6));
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
  assert.equal(r2.jumin, 0); // 新宿区は所得45万円以下なら住民税がかからない（点検で見つかった誤り）
});

test("そのほかの市は、医療と介護の両方の通知の額を求め、入れれば住民税と所得税を出す", () => {
  assert.deepEqual(N.calc({ pension: 2000000, city: "other" }).need, ["iryo", "kaigo"]);
  const r = N.calc({ pension: 2000000, city: "other", iryo: 91200, kaigo: 87120 });
  assert.equal(r.net, 1790080); // 新宿区と同じ額を入れれば、新宿区と同じ（東京都は上乗せなし）
});

test("所得税：令和8年分の改正後の基礎控除104万円で計算する（年金350万円・所得235万円）", () => {
  const r = N.calc({ pension: 3500000, city: "osaka", kaigo: 150000 });
  assert.equal(r.iryo, 291904); // 大阪府の公式の試算と同じ
  assert.equal(r.shotoku, 44300); // (235万−104万−44.19万)→86.8万×5%×1.021＝44,311→100円未満切り捨て
  assert.equal(r.juminStatus, "taxed");
});

test("住民税：所得38万円以下はかからない", () => {
  assert.equal(N.juminTax(380000, 0, 0).total, 0);
  assert.equal(N.calc({ pension: 1400000, city: "naha", kaigo: 30000 }).jumin, 0);
});

test("次の見直しで介護保険料が上がった時の振込額", () => {
  const r = N.calc({ pension: 2000000, city: "shinjuku", raise: 0.1 });
  assert.equal(r.next.kaigoUp, 8712);
  assert.equal(r.next.netAfter, 1790080 - 8712);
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
  assert.equal(N.calc({ pension: "2,000,000円", city: "osaka" }).net, 1742946);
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

test("所得税：点検の例（年金250万円・医療7万円・介護9万円）は10,200円", () => {
  assert.equal(N.calc({ pension: 2500000, city: "other", iryo: 70000, kaigo: 90000 }).shotoku, 10200);
  assert.equal(N.incomeTax(1400000, 160000), 10200);
});

test("東京都の後期高齢者医療の保険料は、広域連合の公式の試算シートと一致する", () => {
  // 東京都後期高齢者医療広域連合「保険料試算用シート（令和8年度分）」で 80歳・ひとり暮らし・年金だけ を入れた答え（2026-12-03）
  const official = {
    1000000: 15200, 1300000: 15200, 1500000: 15200, 1530000: 15200, 1550000: 16300,
    1680000: 22800, 1681000: 38700, 1700000: 40100, 1730000: 42400, 1731000: 47600,
    1740000: 48400, 1800000: 54600, 1880000: 62700, 1900000: 64800, 1950000: 69800,
    2000000: 91200, 2500000: 152900, 3500000: 249100,
  };
  for (const [p, want] of Object.entries(official)) {
    assert.equal(N.iryoPremium(N.pensionIncome(Number(p)), N.CITIES.shinjuku).total, want, p);
  }
});

test("7割の区分は医療分だけ7.2割軽く、軽減後の均等割は1円未満を切り捨てる", () => {
  const r = N.iryoPremium(0, N.CITIES.osaka); // 大阪は100円単位にしない
  assert.equal(r.iryo, Math.floor(64931 * 0.28));
  assert.equal(r.kodomo, Math.floor(1373 * 0.3));
  assert.equal(N.iryoPremium(0, N.CITIES.morioka).kodomo, 400); // 1,366×0.3＝409.8→409円→100円未満切り捨て
});

const officialCheck = (city, table) => {
  for (const [p, want] of Object.entries(table)) {
    const r = N.iryoPremium(N.pensionIncome(Number(p)), N.CITIES[city]);
    assert.deepEqual([r.total, r.iryo, r.kodomo], want, `${city} ${p}`);
  }
};

test("大阪府：均等割と所得割を1円未満で切り捨てて足し、100円単位にしない（大阪府後期高齢者医療広域連合の保険料試算と一致）", () => {
  officialCheck("osaka", {
    0: [18591, 18180, 411], 1530090: [18601, 18190, 411], 1555555: [21593, 21121, 472],
    1564693: [22667, 22173, 494], 1600001: [26816, 26237, 579], 1650777: [32781, 32081, 700],
    1680000: [36216, 35445, 771], 1680473: [50831, 49784, 1047], 1712345: [54575, 53452, 1123],
    1729999: [56649, 55484, 1165], 1800000: [64876, 63542, 1334], 1950000: [82501, 80807, 1694],
    2000000: [108267, 106041, 2226], 2222222: [134377, 131618, 2759], 2500000: [180279, 176578, 3701],
    3000000: [239029, 234128, 4901], 3333333: [277215, 271535, 5680], 3500000: [291904, 285923, 5981],
  });
});

test("北海道：軽減後の均等割を円単位にしてから、医療分・子ども分を100円未満切り捨て（北海道後期高齢者医療広域連合の保険料試算と一致）", () => {
  officialCheck("sapporo", {
    0: [17100, 16700, 400], 1530090: [17100, 16700, 400], 1555555: [20100, 19700, 400],
    1564693: [21300, 20800, 500], 1600001: [25500, 24900, 600], 1650777: [31500, 30800, 700],
    1680000: [35000, 34200, 800], 1680473: [48500, 47400, 1100], 1712345: [52200, 51100, 1100],
    1729999: [54400, 53200, 1200], 1800000: [62700, 61300, 1400], 1950000: [80500, 78700, 1800],
    2000000: [104900, 102500, 2400], 2222222: [131300, 128300, 3000], 2500000: [176500, 172500, 4000],
    3000000: [236000, 230600, 5400], 3333333: [274600, 268300, 6300], 3500000: [289500, 282800, 6700],
  });
});

test("沖縄県：100円単位にしない（沖縄県後期高齢者医療広域連合の単身のモデルケースと一致）", () => {
  officialCheck("naha", {
    1680000: [34072, 33295, 777], 1990000: [82067, 80226, 1841],
    2250000: [129536, 126632, 2904], 2300000: [147529, 144237, 3292],
  });
});

test("岩手県：子ども分の軽減後の均等割を409円にしてから100円未満切り捨て（岩手県後期高齢者医療広域連合の具体例と一致）", () => {
  officialCheck("morioka", {
    1530000: [14000, 13600, 400], 1680000: [27100, 26400, 700], 1990000: [65300, 63500, 1800],
    2250000: [103100, 100200, 2900], 3000000: [178800, 173700, 5100],
    1564693: [17000, 16600, 400], // 409円＋90.20円→400円（2回目の点検の例）
  });
});

test("東京都：円未満を途中で落とさず、均等割と所得割を足してから切り捨てる（公式の試算と一致・2回目の点検の例）", () => {
  const official = {
    1680473: 38700, 1680100: 38600, 1679999: 22800, 1729999: 42400,
    1650777: 21300, 1712345: 41100, 1600001: 18700, 1555555: 16500,
  };
  for (const [p, want] of Object.entries(official)) {
    assert.equal(N.iryoPremium(N.pensionIncome(Number(p)), N.CITIES.shinjuku).total, want, p);
  }
});

test("全角の数字とカンマも半角と同じに読む", () => {
  const half = N.calc({ pension: "2,000,000", city: "shinjuku" });
  const full = N.calc({ pension: "２，０００，０００", city: "shinjuku" });
  assert.equal(full.ok, true);
  assert.equal(full.net, half.net);
  assert.equal(N.calc({ pension: "２００００００円", city: "osaka", kaigo: "１２２，０８７" }).kaigo, 122087);
});

test("ページの説明：7.2割は広域連合が採用した仕組み、所得税は12月の支払いで精算されることがある", () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "../site/nenkin/index.html"), "utf8");
  assert.match(html, /広域連合が採用/);
  assert.match(html, /子ども・子育て支援金の分は7割のまま/);
  assert.match(html, /対象となる公的年金に12月の支払いがある場合/);
  assert.match(html, /大阪府と沖縄県は、1円未満を切り捨てるだけ/);
  assert.match(html, /0026005-024\.pdf/);
  assert.doesNotMatch(html, /国の決まり（7\.2割/);
});

test("住民税の均等割がかからない線は市ごと（新宿45万・那覇42万・盛岡41.5万）", () => {
  assert.equal(N.juminTax(450000, 0, 0, 450000).total, 0);
  assert.equal(N.juminTax(450000, 0, 0, 420000).total, 5000);
  assert.equal(N.juminTax(415000, 0, 1000, 415000).total, 0);
  assert.equal(N.juminTax(416000, 0, 1000, 415000).total, 6000);
  assert.equal(N.juminTax(420000, 0, 0, null).status, "depends"); // そのほかの市は分からない
});

test("介護保険料の段階の上限は市ごと（新宿125万未満・大阪125万以下・札幌135万未満）", () => {
  const C = N.CITIES;
  assert.equal(N.kaigoAuto(1249999, C.shinjuku), true);
  assert.equal(N.kaigoAuto(1250000, C.shinjuku), false);
  assert.equal(N.kaigoAuto(1250000, C.osaka), true);
  assert.equal(N.kaigoAuto(1250001, C.osaka), false);
  assert.equal(N.kaigoAuto(1349999, C.sapporo), true);
  assert.equal(N.kaigoAuto(1200000, C.morioka), false);
  assert.equal(N.kaigoAuto(450000, C.shinjuku), false); // 住民税がかからない人は別の段階
  assert.equal(N.kaigoAuto(416000, C.morioka), true);
  assert.equal(N.calc({ pension: 2400000, city: "sapporo" }).complete, true);
  assert.equal(N.calc({ pension: 2400000, city: "shinjuku" }).complete, false);
});

test("画面は、1回の額を平均の目安と書き、医療の全国平均を見込みと書く", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "site", "nenkin", "index.html"), "utf8");
  assert.match(page, /年6回で割った平均/);
  assert.match(page, /全国平均の見込み/);
  assert.match(page, /104万円/);
  assert.doesNotMatch(page, /所得が120万円未満」の段階/);
});
