// 家計の消費税（ご家庭向け）。毎月の支払い（税込み）から、1年に払っている消費税と、
// 食料品が8%から1%になった時に変わる額を出す。画面に依存しない純粋関数（tests/kakei.test.js）。
// 入力はブラウザの中だけで計算し、どこにも送らない・保存しない。
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Kakei = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // 食料品1%の期間（令和8年12月14日に成立した法律。令和9年4月1日〜令和11年3月31日の2年間）
  const PERIOD = { start: "2027-04-01", end: "2029-03-31", months: 24 };
  const FIELDS = ["food", "out", "other", "nontax"];
  const LIMIT = 100000000; // 1か月1億円まで（打ち間違いを止める）

  function num(v) {
    if (v === "" || v === null || v === undefined) return 0;
    const n = typeof v === "number" ? v : Number(String(v).replace(/[,，\s円]/g, ""));
    return n;
  }

  // in: food（食料品・飲み物の買い物 8%）, out（外食・お酒 10%）, other（そのほかの買い物・電気・通信など 10%）,
  //     nontax（消費税のかからない支払い：家賃・保険の医療・授業料・保険料など）…すべて1か月の税込みの円
  //     pass（値下がりの度合い 0〜1。1＝税率の差のとおり下がる）, income（1年の手取り・円・任意）
  function calc(input) {
    const i = input || {};
    const errors = [];
    const v = {};
    for (const k of FIELDS) {
      const n = num(i[k]);
      if (!Number.isFinite(n) || n < 0) errors.push(k);
      else if (n > LIMIT) errors.push(k);
      v[k] = Number.isFinite(n) ? n : 0;
    }
    let pass = i.pass === undefined || i.pass === "" ? 1 : Number(i.pass);
    if (!Number.isFinite(pass) || pass < 0 || pass > 1) { errors.push("pass"); pass = 1; }
    const income = num(i.income);
    if (!Number.isFinite(income) || income < 0) errors.push("income");
    if (errors.length) return { ok: false, errors };

    const year = (m) => m * 12;
    // いまの消費税（税込みの支払いの中に入っている分）
    const taxFood = year(v.food) * 8 / 108;
    const taxOut = year(v.out) * 10 / 110;
    const taxOther = year(v.other) * 10 / 110;
    const taxNow = taxFood + taxOut + taxOther;
    const spendMonth = v.food + v.out + v.other + v.nontax;

    // 1%の時：税抜きの値段がそのままなら、税込みは 101/108 になる。pass でどこまで下がるかを決める
    const fullFood = v.food * 101 / 108;
    const foodAfter = v.food - (v.food - fullFood) * pass;
    const taxFoodAfter = year(foodAfter) * 1 / 101;
    const taxAfter = taxFoodAfter + taxOut + taxOther;
    const saveYear = year(v.food - foodAfter);

    const r = Math.round;
    return {
      ok: true,
      period: PERIOD,
      now: {
        food: r(taxFood), out: r(taxOut), other: r(taxOther),
        total: r(taxNow), month: r(taxNow / 12),
        shareOfSpend: spendMonth > 0 ? taxNow / year(spendMonth) : null,
        shareOfIncome: income > 0 ? taxNow / income : null,
      },
      after: {
        food: r(taxFoodAfter), total: r(taxAfter), month: r(taxAfter / 12),
        foodMonth: r(foodAfter),
      },
      save: {
        month: r(v.food - foodAfter), year: r(saveYear), period: r(saveYear / 12 * PERIOD.months),
        // 値下げに全額反映された場合と比べて、家計の支払いが多くなる分（その差がどこへ行くかは、ここでは計算しない）
        notPassedYear: r(year(v.food - fullFood) * (1 - pass)),
      },
      pass,
    };
  }

  return { calc, PERIOD, FIELDS };
});
