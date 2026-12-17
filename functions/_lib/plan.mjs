// 2年間の通しの見通し（有料）。計算だけ・保存しない・AIは使わない。
//
// 無料の試算は「令和9年4月1日を含む課税期間」の1つだけを比べる。
// ここでは、1%が始まる期間から、1%が終わったあとの最初の期間までを並べ、
// 方式を変えた時の「2年は続ける決まり」と届出の期限を守った上で、通しで一番少ない道を出す。
//
// 前提（画面にも出す）:
// - 売上と仕入れは毎年同じ。2年前の売上の判定（1,000万円・5,000万円）も毎年同じ。
// - 課税期間は1年。各期間は、1%の月と8%の月を月数で按分する（無料の試算と同じ）。
// - 簡易課税を新しく選ぶと、2つの課税期間は続ける。免税から課税事業者を選んだ時も同じ。
// - 特例（期間の中に出せる届出）は、令和9年4月1日を含む期間に、飲食料品を売っている事業者が
//   「簡易→本則」「免税→課税」へ移る時だけ。簡易→本則の特例には、2年続ける決まりがかからない。
// - インボイスの無い仕入れは、本則課税で引ける割合を期間ごと（1%の月と8%の月それぞれ）に、仕入れの月の割合（80%→70%→50%→30%）の平均で決める。
// - 高額特定資産の制限は、買った月（highAssetDate）から期間ごとに判定する。月が無ければ、どの期間も本則課税だけ。
// - インボイスの2割・3割特例、75%ルール、端数は入れない。
import S from '../../site/calc.js';

export const PLAN_LIMIT = { amount: 1e12 };
const KEYS = ['general', 'simple', 'exempt'];
const LABEL = { general: '本則課税', simple: '簡易課税', exempt: '免税事業者' };
const SINCE = ['old', 'last', 'this'];
const ELECTED = ['unknown', 'yes', 'no'];

const iso = (d) => d.toISOString().slice(0, 10);
const dayBefore = (s) => iso(new Date(Date.parse(s + 'T00:00:00Z') - 86400000));
const dayAfter = (s) => iso(new Date(Date.parse(s + 'T00:00:00Z') + 86400000));
function yearEndFrom(start) { // start の1年後の前日
  const d = new Date(start + 'T00:00:00Z');
  return dayBefore(iso(new Date(Date.UTC(d.getUTCFullYear() + 1, d.getUTCMonth(), d.getUTCDate()))));
}

/** 1%が始まる期間から、1%の月が無くなる最初の期間まで（最大5つ）。 */
export function periods(who, endMonth) {
  const out = [];
  let p = S.period(who === 'corporate' ? 'corporate' : 'individual', endMonth);
  let start = p.start, end = p.end;
  for (let i = 0; i < 5; i++) {
    const cut = S.cutMonths(start, end);
    out.push({ start, end, cutMonths: cut, share: cut / 12 });
    if (cut === 0) break;
    start = dayAfter(end);
    end = yearEndFrom(start);
  }
  return out;
}

/** 食材の仕入れ値の下がり方（1・0.5・0）。それ以外・未指定は 1（税抜の値段そのまま）。 */
export function foodPassOf(v) { const x = String(v); return x === '0' || x === '0.5' ? Number(x) : 1; }
/**
 * 1%の月の食材の仕入れ（税抜・1年分）。8%の月は今のまま。
 * 1 ＝ 税抜はそのまま／0 ＝ 税込を据え置く（税抜は ×1.08÷1.01）。calc.js の compare と同じ式（二重にかけないよう、元の額にだけかける）
 */
export function foodBuyAtCut(foodBuy, pass) { return foodBuy * (1 + S.RATE.foodNow - (S.RATE.foodNow - S.RATE.foodCut) * pass) / (1 + S.RATE.foodCut); }

function num(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(n, PLAN_LIMIT.amount) : 0; }

/** 入力を数字にそろえる。おかしな形は { error }。 */
export function cleanPlan(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'bad_input' };
  const base = b.baseSales === '' || b.baseSales === undefined || b.baseSales === null ? '' : num(b.baseSales);
  const kub = (v, d) => (S.KUBUN[Number(v)] ? Number(v) : d);
  const m = Math.floor(Number(b.endMonth));
  const who = b.who === 'corporate' ? 'corporate' : 'individual';
  const endMonth = m >= 1 && m <= 12 ? m : 3;
  // 前の課税期間に2割特例を実際に使った（個人は令和8年分・法人は前の事業年度）。最初の期間の簡易課税の届出の期限が、
  // その期間の申告期限まで延びる（単年の試算・AI の窓口と同じ calc.js の判定）。インボイス登録の経緯の欄だけでは延びない
  const tokureiDeadline = S.simpleDeadlineAfterTokurei(b.current, who, endMonth);
  const input = {
    eatIn: num(b.eatIn), foodSales: num(b.foodSales), otherSales: num(b.otherSales),
    foodBuy: num(b.foodBuy), otherBuy: num(b.otherBuy), baseSales: base,
    // 出前アプリの手数料（10%の経費・本則だけ引ける）と、店の売上になる配達料（10%の売上・区分は deliveryKubun）
    appFee: num(b.appFee), deliveryFee: num(b.deliveryFee),
    foodKubun: kub(b.foodKubun, 2), eatInKubun: kub(b.eatInKubun, 4), otherKubun: kub(b.otherKubun, 2), deliveryKubun: kub(b.deliveryKubun, 4),
    // 2割特例を使ったなら、インボイスの登録を受けている
    // 「インボイスの登録をきっかけに課税になった」個人（画面のチェック・tokurei）も登録済み。ただし届出の期限は延ばさない（延びるのは実際に2割特例を使った時だけ）
    invoice: b.invoice === true || b.invoice === '1' || b.invoice === 1 || !!tokureiDeadline || b.current === 'tokurei'
      || (who === 'individual' && (b.tokurei === true || b.tokurei === '1' || b.tokurei === 1)),
    specifiedOver: b.specifiedOver === true || b.specifiedOver === '1' || b.specifiedOver === 1,
    // インボイスの無い仕入れの割合（食材と10%の経費で別々。古い noInvoicePct は両方に使う）と、高額特定資産（本則だけの期間）
    noInvoiceFoodPct: Math.min(num(b.noInvoiceFoodPct !== undefined && b.noInvoiceFoodPct !== '' ? b.noInvoiceFoodPct : b.noInvoicePct), 100),
    noInvoiceOtherPct: Math.min(num(b.noInvoiceOtherPct !== undefined && b.noInvoiceOtherPct !== '' ? b.noInvoiceOtherPct : b.noInvoicePct), 100),
    highAsset: b.highAsset === true || b.highAsset === '1' || b.highAsset === 1,
    highAssetDate: /^\d{4}-(0[1-9]|1[0-2])$/.test(String(b.highAssetDate || '')) ? String(b.highAssetDate) : '',
    current: KEYS.includes(b.current) ? b.current : 'general',
    tokurei: !!tokureiDeadline,
    tokureiDeadline: tokureiDeadline || null,
    who,
    endMonth,
    // 今の方式（簡易課税、または届出で選んだ課税事業者）を始めた時期。2年続ける決まりが残っているかを決める
    //  'this' 令和9年4月1日を含む課税期間から / 'last' その1つ前の課税期間から / 'old' それより前から
    since: SINCE.includes(b.since) ? b.since : 'old',
    // 課税事業者選択届出書を出しているか。'yes' 出している / 'no' 出していない / 'unknown' わからない（両方の道を見せる）
    elected: ELECTED.includes(b.elected) ? b.elected : 'unknown',
    // 1%になった時、仕入れ先が食材の値段をどれだけ下げるか（単年の試算の「食材の仕入れ値が下がらなかったら」と同じ。1・0.5・0、ほかは 1）
    foodPass: foodPassOf(b.foodPass),
  };
  if (!(input.eatIn + input.foodSales + input.otherSales + input.foodBuy + input.otherBuy + input.appFee + input.deliveryFee > 0)) return { error: 'empty' };
  return { input };
}

/** 見本（無料の試算の「計算例」と同じ飲食店。今は本則課税） */
export const SAMPLE = {
  eatIn: 36000000, foodSales: 4000000, otherSales: 0, foodBuy: 12000000, otherBuy: 9000000, baseSales: 38000000,
  foodKubun: 3, eatInKubun: 4, otherKubun: 4, invoice: false, specifiedOver: false,
  current: 'general', who: 'individual', endMonth: 12,
};

// 方式を変える時の届出と期限。出せない移り方は null。
function filing(from, to, i, per, sellsFood, tokureiDeadline) {
  const before = dayBefore(per.start);
  const special = i === 0 && sellsFood;
  if (from === 'simple' && to === 'general') {
    return special
      ? { form: '簡易課税制度選択不適用届出書', deadline: per.end, special: true }
      : { form: '簡易課税制度選択不適用届出書', deadline: before, special: false };
  }
  if (from === 'general' && to === 'simple') {
    // 2割特例を受けた次の課税期間から簡易課税にする時は、その期間の申告期限まで出せる（個人は令和10年3月31日、法人は末日の翌日から2か月・休日は次の平日）
    if (i === 0 && tokureiDeadline) return { form: '簡易課税制度選択届出書', deadline: tokureiDeadline, special: false, tokurei: true };
    return { form: '簡易課税制度選択届出書', deadline: before, special: false };
  }
  if (from === 'exempt' && to === 'general') {
    return special
      ? { form: '課税事業者選択届出書', deadline: per.end, special: true }
      : { form: '課税事業者選択届出書', deadline: before, special: false };
  }
  // 届出で課税事業者を選んでいる人が免税に戻る: 課税事業者選択不適用届出書。戻りたい期間の初日の前日まで（国税庁 No.6629）
  // （売上が1,000万円を超えて課税事業者になった人は、出発点を免税として計算するので、ここには来ない）
  if ((from === 'general' || from === 'simple') && to === 'exempt') return { form: '課税事業者選択不適用届出書', deadline: before, special: false };
  // 免税⇄簡易は、免税（納税なし）より少なくならないので道に入れない
  return null;
}

/**
 * 通しの見通し。
 * @param input cleanPlan の結果
 * @param today きょう（YYYY-MM-DD）。期限が過ぎた届出の道は選ばない。
 */
export function plan(input, today) {
  // 選択届を出したか「わからない」人には、出していない場合（主）と出している場合（ifElected）を、
  // それぞれ「出していない」「出している」と答えた時と同じ計算で出す（Codex 39回目）
  if (input.elected === 'unknown') {
    const no = planOne({ ...input, elected: 'no' }, today);
    const yes = planOne({ ...input, elected: 'yes' }, today);
    const sig = (r) => r.best.path.join() + '|' + Math.round(r.best.total) + '|' + r.best.filings.map((f) => f.form + ':' + (f.deadline || f.when) + ':' + f.index).join(',');
    if (sig(no) === sig(yes)) return { ...yes, currentInput: input.current, electedSame: true, notes: yes.notes.concat(['課税事業者選択届出書を出していても出していなくても、最も少ない道と要る届出は同じです。']) };
    return {
      ...no,
      mainNotElected: true,
      ifElected: { path: yes.best.path, taxes: yes.best.taxes, total: yes.best.total, filings: yes.best.filings, bound: yes.best.bound, saving: yes.saving, same: yes.best.path.join() === no.best.path.join() },
      // 「始めた時期の欄は計算に使っておりません」は出していない場合だけの話。下の欄では使うので外す
      notes: no.notes.filter((n) => !n.includes('始めた時期の欄は計算に使っておりません')).concat(['課税事業者選択届出書をすでに出している方は、下の「すでに課税事業者選択届出書を提出している場合」をご覧ください（出してから2年を過ぎていない場合は、その間は課税事業者のままとして計算しております）。']),
    };
  }
  return planOne(input, today);
}

function planOne(input, today) {
  const pers = periods(input.who, input.endMonth);
  const sellsFood = input.foodSales > 0;
  const pick = (r, k) => r.options.find((o) => o.key === k);
  const rateOr = (r) => (r === null ? S.NO_INVOICE_RATE : r);
  // 期間ごとに、インボイスの無い仕入れの割合（1%の月と8%の月）と、高額特定資産の制限を決めて計算する
  // 高額特定資産を買う期間が見通しの中にある時（これから買う）は、その期間は制限なし。
  // 決まりは本則課税の期間に買った時だけなので、その期間を本則課税にした道だけ、後の期間に制限をかける（check の中）
  const acqDay = input.highAsset && input.highAssetDate ? input.highAssetDate + '-01' : null;
  const acqIdx = acqDay ? pers.findIndex((p) => p.start <= acqDay && acqDay <= p.end) : -1;
  // 1%の月の食材の仕入れ（税抜）。8%の月の計算（now）は元の額のまま
  const foodPass = foodPassOf(input.foodPass);
  const cutFoodBuy = foodBuyAtCut(input.foodBuy, foodPass);
  const table = pers.map((p, i) => {
    const bound = S.highAssetBound(input, p.start, p.end) && i !== acqIdx;
    const calc = (b) => {
      const now = S.compute({ ...input, foodRate: S.RATE.foodNow, highAsset: b, noInvoiceRate: rateOr(S.noInvoiceRateAvg(p.start, p.end, 'now')) });
      const cut = S.compute({ ...input, foodBuy: cutFoodBuy, foodRate: S.RATE.foodCut, highAsset: b, noInvoiceRate: rateOr(S.noInvoiceRateAvg(p.start, p.end, 'cut')) });
      return { now, cut };
    };
    const { now, cut } = calc(bound);
    const free = bound ? calc(false).cut : cut;
    const tax = {}, ok = {}, okFree = {};
    KEYS.forEach((k) => {
      tax[k] = Math.round(p.share * pick(cut, k).tax + (1 - p.share) * pick(now, k).tax);
      ok[k] = pick(cut, k).allowed;
      okFree[k] = pick(free, k).allowed;
    });
    return { ...p, tax, ok, okFree, bound };
  });
  // その道での高額特定資産の制限（買う期間を本則課税にしなかった道には、後の期間にも制限がかからない）
  const boundsFor = (seq) => table.map((t, i) => t.bound && !(acqIdx >= 0 && seq[acqIdx] !== 'general'));
  // 方式ごとに「どこかの期間で選べるか」。今の方式は、最初の期間で選べるか
  const allowed = {}; KEYS.forEach((k) => { allowed[k] = table.some((t) => t.okFree[k]); });
  const current = table[0].ok[input.current] ? input.current : 'general';

  // すべての道（方式の並び）を作り、決まりに合う物だけ残す
  const n = table.length;
  const usable = KEYS.filter((k) => allowed[k]);
  const paths = [];
  (function walk(i, seq) {
    if (i === n) { paths.push(seq); return; }
    usable.forEach((k) => walk(i + 1, seq.concat(k)));
  })(0, []);

  // 2つの出発点（国税庁 No.6501・No.6629）
  //  新たに選ぶ人（主の結果）: 基準期間の売上が1,000万円以下で、課税事業者選択届出書を出していない人。届出をしなければ免税になるので、
  //    出発点を免税として道を作る。課税で申告する期間には選択届が要り、選んだら2期間は課税のまま（免税に戻るのは不適用届）。
  //    1つ目の期間が免税なら「消費税の納税義務者でなくなった旨の届出書」を速やかに出す（期限ではない）
  //  選択済みの人（ifElected）: 選択届をすでに出していて、2年の継続期間を終えた人。今の方式から出発し、免税へは不適用届
  // 売上が1,000万円を超える人・インボイス登録の人は、免税を選べないので、今の方式からの道だけ
  // 始めた時期を選んだ人（since が old 以外）は、今の方式をすでに始めている＝出発点は今の方式だけ（2年の決まりを主の結果にも入れる）
  //  選択届を「出している」人は今の方式から、「出していない」人は免税から。わからない人は始めた時期で決め、両方の道を見せる
  // 高額特定資産の制限が明けた期間。制限で課税事業者になっていた人は、選択届を出していなければ、ここから免税に戻る
  //（国税庁 No.6502・No.6501）。売上で課税事業者になる人（免税を選べない人）には関係しない
  const resetAt = (i, bnd) => i > 0 && (bnd || table.map((t) => t.bound))[i - 1] && !(bnd || table.map((t) => t.bound))[i] && table[i].okFree.exempt;
  // 最初の期間に制限がかかっている（制限のために課税事業者になっている）人だけ、明けた後に選択届の有無で道が分かれる。
  // 最初の期間に制限が無く免税も選べるのに課税事業者の人は、選択届を出している（twoStarts の考え方と同じ）
  const hasReset = table[0].bound && table.some((t, i) => resetAt(i));
  const canExempt = current !== 'exempt' && table[0].ok.exempt;
  const twoStarts = canExempt && (input.elected === 'no' || (input.elected === 'unknown' && input.since === 'old'));
  const showElected = (twoStarts || hasReset) && input.elected === 'unknown';
  // 主の結果を「選択届を出していない人」として作るか。わからない人は、出していない方を主にして、出している方を ifElected に出す
  const mainNotElected = input.elected === 'no' || (input.elected === 'unknown' && (twoStarts || hasReset));
  // notElected: 課税事業者選択届出書を出していない人として道を作る（制限が明けた期間に、免税に戻るか選択届を出すかを分ける）
  function check(seq, start, notElected) {
    const filings = [];
    const bnd = boundsFor(seq);
    const okAt = (i, m) => (bnd[i] ? table[i].ok[m] : table[i].okFree[m]);
    let prev = start, lockSimple = 0, lockTaxable = 0, electedInPath = false;
    // 今の方式から出発する道では、始めた時期による2年の決まりの残りを引き継ぐ（新たに選ぶ人の出発点＝免税には無い）
    if (start === current && input.since !== 'old') {
      const left = input.since === 'this' ? 2 : 1;
      if (current === 'simple') lockSimple = left;
      // 簡易課税を始めた時に課税事業者も選んでいたかもしれない人（出していない、と答えた人以外）は、課税事業者の2年も残す。
      // 選んだのがもっと前なら抜けられる道を1つ隠すだけで、出せない届出を示すことはない
      // 課税事業者を選んだ2年の決まりは、選択届を出した人だけ（国税庁 No.6501）。出していない人の道には掛けない
      if (current === 'simple' && !notElected && allowed.exempt) lockTaxable = left;
      if (current === 'general' && !notElected) lockTaxable = left;
    }
    if (start === 'exempt' && current !== 'exempt' && seq[0] === 'exempt') {
      filings.push({ index: 0, from: current, to: 'exempt', form: '消費税の納税義務者でなくなった旨の届出書', deadline: null, when: '速やかに', special: false, info: true });
    }
    for (let i = 0; i < n; i++) {
      const m = seq[i];
      if (!okAt(i, m)) return null;                            // その期間に選べない方式（高額特定資産の制限など）
      // 令和9年4月1日を含む期間の特例で簡易→本則へ移る時は、2年続ける決まりがかからない
      const specialOut = i === 0 && prev === 'simple' && m === 'general' && sellsFood;
      if (specialOut) lockSimple = 0;
      if (lockSimple > 0 && m !== 'simple') return null;      // 簡易を選んだら2期間は続ける
      if (lockTaxable > 0 && m === 'exempt') return null;      // 課税事業者を選んだら2期間は続ける
      if (lockSimple > 0) lockSimple--;
      if (lockTaxable > 0) lockTaxable--;
      if (notElected && !electedInPath && resetAt(i, bnd) && prev !== 'exempt') {
        if (m === 'exempt') {
          // 届出をしなくても免税になる。「消費税の納税義務者でなくなった旨の届出書」を速やかに（期限ではない）
          filings.push({ index: i, from: prev, to: 'exempt', form: '消費税の納税義務者でなくなった旨の届出書', deadline: null, when: '速やかに', special: false, info: true, highAssetEnd: true });
          prev = m;
          continue;
        }
        // 課税事業者のまま（本則・簡易）でいるには、課税事業者選択届出書をこの期間が始まる前日までに。選んだら2期間は課税事業者
        const before = dayBefore(table[i].start);
        if (before < today) return null;
        filings.push({ index: i, from: 'exempt', to: m, form: '課税事業者選択届出書', deadline: before, special: false, elect: true, highAssetEnd: true });
        lockTaxable = 1;
        electedInPath = true;
      }
      if (m !== prev) {
        const f = filing(prev, m, i, table[i], sellsFood, input.tokureiDeadline);
        if (!f) return null;
        if (f.deadline < today) return null;                   // 期限が過ぎた届出は出せない
        // 高額特定資産の制限が明けた期間から簡易課税にする届出は、制限の最後の期間の初日より前には出せない（国税庁 No.6502）
        if (m === 'simple' && i > 0 && bnd[i - 1]) f.notBefore = table[i - 1].start;
        filings.push({ index: i, from: prev, to: m, ...f, ...(prev === 'exempt' && current !== 'exempt' ? { elect: true } : {}) });
        if (m === 'simple') lockSimple = 1;                    // この期間と次の期間
        if (prev === 'exempt') { lockTaxable = 1; electedInPath = true; }
      }
      prev = m;
    }
    const taxes = seq.map((m, i) => table[i].tax[m]);
    return { path: seq, taxes, total: taxes.reduce((a, b) => a + b, 0), filings, bound: bnd };
  }

  // 一番少ない道。同じ額なら、届出の少ない道（今のままを優先）
  const pickBest = (list) => {
    const keep = list.find((v) => v.path.every((m) => m === current));
    return list.reduce((a, b) => (!a || b.total < a.total - 0.5 || (Math.abs(b.total - a.total) <= 0.5 && b.filings.length < a.filings.length) ? b : a), keep || null);
  };
  const valid = paths.map((q) => check(q, twoStarts ? 'exempt' : current, mainNotElected)).filter(Boolean);
  const best = pickBest(valid);
  // 今のまま（比べる相手）: 方式を変えなかった時の合計。届出の有無は問わない
  const stayTaxes = table.map((t) => t.tax[current]);
  const stay = { taxes: stayTaxes, total: stayTaxes.reduce((a, b) => a + b, 0) };
  let ifElected = null;
  if (showElected) {
    const e = pickBest(paths.map((q) => check(q, current, false)).filter(Boolean));
    if (e) ifElected = { path: e.path, taxes: e.taxes, total: e.total, filings: e.filings, bound: e.bound, saving: Math.round(stay.total - e.total), same: e.path.join() === best.path.join() };
  }

  // 1年目だけで選んだ時（無料の試算と同じ見方）: 1年目に一番少ない方式を選び、あとは決まりの中で一番少ない道
  const firstBest = usable.filter((k) => table[0].ok[k]).reduce((a, b) => (table[0].tax[b] < table[0].tax[a] ? b : a), current);
  const firstOnly = valid.filter((v) => v.path[0] === firstBest).reduce((a, b) => (!a || b.total < a.total ? b : a), null);

  const constant = usable.map((k) => {
    const v = valid.find((x) => x.path.every((m) => m === k));
    return { key: k, total: table.reduce((a, t) => a + t.tax[k], 0), reachable: !!v };
  });

  const notes = [];
  if (!table[0].ok[input.current]) notes.push(`${LABEL[input.current]}は現在の条件では選択できないため、本則課税を現在の方式とみなして計算しております。`);
  if (current === 'simple' && input.since === 'old') notes.push('簡易課税を始めてから2年が経過していない場合、通常の届出では本則課税に戻れません。始めた時期を選び直すと、その決まりを入れて計算いたします。令和9年4月1日を含む期間の特例でご提出いただく場合は、この決まりは適用されません。');
  if (current === 'simple' && input.since !== 'old' && !mainNotElected && allowed.exempt) notes.push('課税事業者選択届出書も簡易課税と同じ時期に出したものとして、その2年間は免税事業者に戻らない道で計算しております。選択届をもっと前に出している場合は、免税に戻れる時期が早まることがございます。');
  if (current === 'simple' && input.since !== 'old') notes.push('簡易課税を始めてから2年間は、通常の届出では本則課税に戻れないため、その決まりを入れて計算しております。令和9年4月1日を含む期間の特例でご提出いただく場合は、この決まりは適用されません。');
  if (current === 'general' && input.since !== 'old' && input.current === 'general' && input.elected === 'no') notes.push('課税事業者選択届出書を出していない方は、本則課税を始めた時期による2年の決まりはかからないため、始めた時期の欄は計算に使っておりません。');
  if (current === 'general' && input.since !== 'old' && input.current === 'general' && !mainNotElected) notes.push('届出で課税事業者を選んでから2年間は、免税事業者に戻れないため、その決まりを入れて計算しております（売上が1,000万円を超えて課税事業者になった方には関係ございません）。');
  if (twoStarts && !showElected) notes.push('この見通しは、課税事業者選択届出書を出していない方の結果です。基準期間の売上が1,000万円以下のため、届出をしなければ免税事業者になります。課税事業者として申告する期間には選択届が必要で、選んだら2年間は課税事業者のままとなります。');
  if (showElected && twoStarts) notes.push('この見通しは、課税事業者選択届出書をまだ出していない方の結果です。基準期間の売上が1,000万円以下のため、届出をしなければ免税事業者になります。課税事業者として申告する期間には選択届が必要で、選んだら2年間は課税事業者のままとなります。課税事業者選択届出書をすでに出している方は、「すでに課税事業者選択届出書を提出している場合」をご覧ください。');
  if (best.path.includes('exempt') && current !== 'exempt') notes.push('免税事業者になるには、その期間の基準期間（個人は2年前、法人は2期前）の課税売上高が1,000万円以下で、特定期間（前年の1〜6月など）の判定でも免税の要件を満たし（売上に代えて給与等の支払額で判定することもできます）、インボイスの登録を受けていないことが必要です。取引先が事業者の場合は、取引先が仕入れの税を控除できなくなります。');
  if (best.path.includes('exempt') && current === 'exempt') notes.push('免税のままであれば納税はございません。取引先が事業者の場合は、値下げを求められることがございます。');
  if (input.tokurei) notes.push(input.who === 'corporate'
    ? '前の事業年度で2割特例を受けた法人として、最初の期間から簡易課税にする届出の期限を、その期間の申告期限（' + input.tokureiDeadline + '）にしております。申告期限を延ばす特例を受けている法人は、延ばした期限までです。2割特例そのものの税額は、この見通しには入れておりません。'
    : '令和8年分で2割特例を受けた方として、令和9年分から簡易課税にする届出の期限を、令和9年分の申告期限（令和10年3月31日）にしております。2割・3割特例そのものの税額は、この見通しには入れておりません。');
  else if (input.who !== 'corporate' && input.invoice) notes.push('インボイスの登録をきっかけに免税事業者から課税事業者になった個人の方は、この見通しに含めていない2割・3割特例（令和9年分・10年分は売上の税の3割を納める。1%の食料品の売上の税は全額引ける。届出は不要）を使える場合があります。2割・3割特例を受けた次の年から簡易課税にする届出は、その年の申告期限まで出せます。申告方式の試算の画面でお確かめください。');
  if (input.highAsset) {
    // 制限のかかる期間を、実際の日付で書く（はじめの○つ、とは限らない。これから買う時は後の期間になる）
    const ymText = (d) => Number(d.slice(0, 4)) + '年' + Number(d.slice(5, 7)) + '月';
    const idx = best.bound.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);
    const acqText = input.highAssetDate ? ymText(input.highAssetDate + '-01') : '';
    const future = acqIdx >= 0;
    notes.push(input.highAssetDate
      ? '税抜1,000万円以上の資産（高額特定資産）を' + acqText + 'に本則課税で取得' + (future ? 'する' : 'した') + '場合、取得した課税期間の次の期間から制限がかかります。'
        + (idx.length
          ? ymText(table[idx[0]].start) + 'から' + ymText(table[idx[idx.length - 1]].end) + 'までの期間は、本則課税だけで比べております' + (idx[idx.length - 1] < n - 1 ? '（その後の期間は、ほかの方式とも比べております）' : '') + '。'
          : future && best.path[acqIdx] !== 'general'
            ? 'この道では、取得する期間を本則課税にしないため、制限はかかりません。'
            : 'この見通しの期間には、制限はかかりません。')
        + '（国税庁 No.6502）'
      : '税抜1,000万円以上の資産（高額特定資産）の取得の月が分からないため、どの期間も本則課税だけで計算しております。制限が終わった後に選べる方式は入っていないため、通しの一番少ない道とは言い切れません。取得の月を入れると、期間ごとに判定いたします。');
  }
  if (hasReset && input.elected !== 'yes') {
    const j = table.findIndex((t, i) => resetAt(i));
    notes.push('高額特定資産の決まりで課税事業者になっていた期間が終わる' + table[j].start.slice(0, 4) + '年' + Number(table[j].start.slice(5, 7)) + '月からは、課税事業者選択届出書を出していなければ、届出をしなくても免税事業者になります（基準期間の売上が1,000万円以下などの場合）。'
      + 'その期間も課税事業者（本則課税・簡易課税）で申告して還付などを受けるには、その期間が始まる前日までに課税事業者選択届出書が要り、選んだら2年間は課税事業者のままとなります。この見通しは、選択届を出していない方として計算しております。'
      + (input.elected === 'unknown' ? '選択届をすでに出している方は、「すでに課税事業者選択届出書を提出している場合」をご覧ください（免税に戻るには課税事業者選択不適用届出書が要ります）。' : ''));
  }
  if (input.noInvoiceFoodPct > 0 || input.noInvoiceOtherPct > 0) notes.push('インボイスの無い相手からの仕入れの税は、本則課税では仕入れの時期の割合（令和8年9月まで80%、令和10年9月まで70%、令和12年9月まで50%、令和13年9月まで30%）しか引けないため、期間ごとにその割合で計算しております。1万円未満の少額特例の分と、1つの相手からの年1億円を超える分は入れておりません。');
  if (best.taxes.some((t) => t < 0)) notes.push('マイナスの期間は還付（納めた税金が戻ること）となります。還付金は申告の後に振り込まれます。');

  return {
    today, current, currentInput: input.current, sellsFood,
    // この見通しで使った食材の仕入れ値の前提（1%の月の食材の仕入れ・税抜・1年あたり）
    foodPass, foodBuy: input.foodBuy, foodBuyCut: cutFoodBuy,
    periods: table.map((t, i) => ({ start: t.start, end: t.end, cutMonths: t.cutMonths, tax: t.tax, allowed: best.bound[i] ? t.ok : t.okFree, highAssetBound: best.bound[i] })),
    allowed,
    stay: { method: current, taxes: stay.taxes, total: stay.total },
    twoStarts, mainNotElected,
    best: {
      path: best.path, taxes: best.taxes, total: best.total, filings: best.filings, bound: best.bound,
      monthly: best.taxes.map((t) => (t > 0 ? Math.ceil(t / 12 / 100) * 100 : 0)), // 毎月の取り置き（100円単位に切り上げ）
    },
    ifElected,
    saving: Math.round(stay.total - best.total),
    shouldSwitch: stay.total - best.total >= 1 && best.filings.length > 0,
    firstYear: firstOnly ? { method: firstBest, total: firstOnly.total, differs: firstBest !== best.path[0], loss: Math.round(firstOnly.total - best.total) } : null,
    constant,
    notes,
  };
}

/** パスが無い人に見せる分（道と届出は出さない） */
export function teaser(result) {
  return {
    periods: result.periods.length,
    from: result.periods[0].start,
    to: result.periods[result.periods.length - 1].end,
    saving: result.saving,
    shouldSwitch: result.shouldSwitch,
    firstYearDiffers: !!(result.firstYear && result.firstYear.differs && result.firstYear.loss >= 1),
  };
}
