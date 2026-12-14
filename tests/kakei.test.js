// 家計の消費税（site/kakei/kakei.js）の計算を確かめる。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const K = require("../site/kakei/kakei.js");

test("税込み10,800円の食料品には800円、11,000円のそのほかには1,000円の消費税が入っている", () => {
  const r = K.calc({ food: 10800, other: 11000 });
  assert.equal(r.now.food, 800 * 12);
  assert.equal(r.now.other, 1000 * 12);
  assert.equal(r.now.total, 1800 * 12);
  assert.equal(r.now.month, 1800);
});

test("1%になり値段が税率どおり下がると、10,800円の食料品は10,100円になる", () => {
  const r = K.calc({ food: 10800, pass: 1 });
  assert.equal(r.after.foodMonth, 10100);
  assert.equal(r.after.food, 100 * 12);
  assert.equal(r.save.month, 700);
  assert.equal(r.save.year, 8400);
  assert.equal(r.save.period, 16800); // 2年間
  assert.equal(r.save.notPassedYear, 0);
});

test("値段がまったく下がらないと、家計の支払いは変わらず、全額下がった時より年8,400円多い", () => {
  const r = K.calc({ food: 10800, pass: 0 });
  assert.equal(r.save.year, 0);
  assert.equal(r.after.foodMonth, 10800);
  assert.equal(r.save.notPassedYear, 8400);
});

test("半分だけ下がると、差も半分", () => {
  const r = K.calc({ food: 10800, pass: 0.5 });
  assert.equal(r.save.month, 350);
  assert.equal(r.after.foodMonth, 10450);
});

test("外食・お酒とそのほかは10%のまま変わらない", () => {
  const r = K.calc({ out: 22000, other: 11000, pass: 1 });
  assert.equal(r.now.total, r.after.total);
  assert.equal(r.save.year, 0);
});

test("消費税のかからない支払いは、税に入らず、支出に占める割合の分母にだけ入る", () => {
  const r = K.calc({ food: 10800, nontax: 10800 });
  assert.equal(r.now.total, 9600);
  assert.ok(Math.abs(r.now.shareOfSpend - 9600 / (21600 * 12)) < 1e-12);
});

test("手取りを入れると、手取りに占める割合を出す。入れないと出さない", () => {
  assert.equal(K.calc({ food: 10800 }).now.shareOfIncome, null);
  const r = K.calc({ food: 10800, income: 960000 });
  assert.ok(Math.abs(r.now.shareOfIncome - 0.01) < 1e-12);
});

test("カンマや「円」付きの数字も読む。マイナスや文字は止める", () => {
  assert.equal(K.calc({ food: "10,800円" }).now.food, 9600);
  assert.deepEqual(K.calc({ food: -1 }).errors, ["food"]);
  assert.deepEqual(K.calc({ other: "abc" }).errors, ["other"]);
  assert.deepEqual(K.calc({ food: 1, pass: 2 }).errors, ["pass"]);
});

test("空なら0円として計算する", () => {
  const r = K.calc({});
  assert.equal(r.ok, true);
  assert.equal(r.now.total, 0);
  assert.equal(r.now.shareOfSpend, null);
});

test("ページは計算を読み込み、外へ送らず、サイトマップと llms.txt と計算画面のメニューに載っている", () => {
  const site = (f) => fs.readFileSync(path.join(__dirname, "..", "site", f), "utf8");
  const page = site("kakei/index.html");
  assert.match(page, /<script src="\/kakei\/kakei\.js"><\/script>/);
  assert.match(page, /<link rel="canonical" href="https:\/\/shohizei-check\.com\/kakei\/">/);
  assert.doesNotMatch(page + site("kakei/kakei.js"), /fetch\(|XMLHttpRequest|sendBeacon|localStorage\.setItem/);
  assert.match(page, /12月14日に成立/);
  assert.ok(site("sitemap.xml").includes("<loc>https://shohizei-check.com/kakei/</loc>"));
  assert.ok(site("llms.txt").includes("https://shohizei-check.com/kakei/"));
  assert.ok(site("index.html").includes('href="/kakei/"'));
});

test("値下げしない時の文は「お店側に残る」と言い切らず、家計の支払いの差として書く", () => {
  const page = fs.readFileSync(path.join(__dirname, "..", "site", "kakei", "index.html"), "utf8");
  assert.doesNotMatch(page, /お店側に残る/);
  assert.match(page, /値下げに全額反映された場合と比べ、家計の支払いは年/);
});

// Codex 12回目（2026-12-09）：お客さんが払うのは代金。「消費税を払っている」とは書かず、代金に含まれる消費税相当額として書く
test("家計と年金のページは「払っている消費税」と書かず、消費税相当額として書く", () => {
  const site = (f) => fs.readFileSync(path.join(__dirname, "..", "site", f), "utf8");
  const pages = site("kakei/index.html") + site("nenkin/index.html") + site("llms.txt");
  assert.doesNotMatch(pages, /払っている消費税|消費税で払って|が消費税です/);
  assert.match(site("kakei/index.html"), /消費税相当額は、1年の手取りの/);
  // 値段が据え置かれても消費税相当額の数字は小さくなる、と結果の近くで知らせる
  assert.match(site("kakei/index.html"), /据え置かれても、値段に含まれる消費税相当額は小さくなります/);
});
