// AI 向けの道具（MCP と /api/v1/* で同じ物を出す）。どれも鍵なし・無料で、画面の無料の試算と同じ計算をそのまま使う。
// 有料の計算（2年間の通しの見通し /api/v1/plan・値付け /api/v1/pricing）はここに入れない＝無料に広げない。
// 計算はサーバーでして、入力も結果も保存しない。AI は使わない。
import S from '../../site/calc.js';
import Y from '../../site/yearkit.js';
import B from '../../site/bulk.js';
import { whatIfProps, runWhatIf } from './whatif.mjs';

export const SITE = 'https://shohizei-check.com';
export const DISCLAIMER =
  'Estimates only, not individual tax advice. The 1% rate (April 1, 2027 to March 31, 2029) is set by the law enacted on December 14, 2026. ' +
  'Confirm filings with a tax accountant or the tax office. ' +
  '結果は目安でございます（令和8年12月14日に成立した法律にもとづきます）。個別の税務相談ではございません。届出と申告につきましては、税理士または税務署にご確認ください。';
const SOURCE = 'National Tax Agency pamphlet 「飲食料品に係る2年間の消費税率引下げについて」 (September 2026)';
const LABEL = { general: '本則課税', simple: '簡易課税', exempt: '免税事業者' };
const LABEL_EN = { general: 'standard taxation', simple: 'simplified taxation', exempt: 'tax-exempt' };
const yen = (n) => Math.round(n);

const money = (d) => ({ type: 'number', minimum: 0, maximum: 1e12, description: d });
const kubun = (d) => ({ type: 'integer', minimum: 1, maximum: 6, description: d + ' Simplified-taxation business type 1-6 (1 wholesale 90%, 2 retail 80%, 3 manufacturing/takeout cooked food 70%, 4 eat-in restaurant 60%, 5 services 50%, 6 real estate 40%).' });
const WHO = {
  who: { type: 'string', enum: ['individual', 'corporate'], description: 'individual (taxable period = calendar year) or corporate. Default individual.' },
  endMonth: { type: 'integer', minimum: 1, maximum: 12, description: 'Corporate fiscal year-end month (1-12). Default 3. Ignored for individuals.' },
};
const BUSINESS = {
  eatIn: money('Annual eat-in and catering sales, excluding tax, in yen (stays at 10%).'),
  foodSales: money('Annual sales of food and non-alcoholic drinks (takeout, delivery, wholesale, retail), excluding tax, in yen (8% now, 1% during the cut).'),
  otherSales: money('Annual other sales at 10% (alcohol, goods), excluding tax, in yen.'),
  foodBuy: money('Annual purchases of food at the reduced rate, excluding tax, in yen.'),
  otherBuy: money('Annual purchases and expenses at 10% (alcohol, supplies, rent, utilities, equipment), excluding tax, in yen. Include payment fees (card, e-money, QR) and bank transfer fees only when the statement, invoice or contract confirms they are subject to 10% consumption tax; some card fees are not taxable depending on the contract. Do not include delivery app commissions (use appFee).'),
  appFee: money('Annual commissions paid to food delivery apps (Uber Eats, Demae-can, Wolt, etc.), excluding tax, in yen. Taxed at 10%; deductible only under standard taxation. Do not also include them in otherBuy. The food sold through the apps goes in foodSales (before commissions).'),
  deliveryFee: money('Annual delivery charges the shop itself collects separately from the food price, excluding tax, in yen. They stay at 10% (not food). Include the shop\'s own delivery fees even when the app collects them on the shop\'s behalf; exclude delivery fees that belong to the app or the courier.'),
  deliveryKubun: kubun('Type for the shop\'s delivery fees. Decided per transaction; a restaurant delivering its own food is usually 4. Default 4.'),
  baseSales: money('Taxable sales in the base period (two years before), in yen. Needed to judge whether tax-exempt status (10 million yen or less) or simplified taxation (50 million yen or less) is allowed. If omitted, tax-exempt status is treated as not allowed.'),
  current: { type: 'string', enum: ['general', 'simple', 'exempt'], description: 'Current filing method: general (standard), simple (simplified) or exempt. Default general.' },
  preset: { type: 'string', enum: Object.keys(S.PRESETS), description: 'Business type used for default simplified-taxation types: ' + Object.entries(S.PRESETS).map(([k, v]) => `${k} (${v.label})`).join(', ') + '.' },
  foodKubun: kubun('Type for food sales. Default from preset, else 2. Delivery of the same cooked dishes a restaurant serves in-store is 4; selling takeout food the shop makes, or food made and sold only by delivery by a shop with no eating facilities, is 3. One field cannot split a mix; run both 3 and 4 and show the difference.'),
  eatInKubun: kubun('Type for eat-in sales. Default 4.'),
  otherKubun: kubun('Type for other sales. Default from preset, else 2.'),
  amountsIncludeTax: { type: 'boolean', description: 'true if the sales and purchase amounts include tax (food at 8%, others at 10%), as on the site\'s 税込 input. Default false (excluding tax).' },
  invoice: { type: 'boolean', description: 'Registered as a qualified invoice issuer (then tax-exempt status is not allowed). Default false.' },
  noInvoiceFoodPct: { type: 'number', minimum: 0, maximum: 100, description: 'Percent of foodBuy bought from sellers who give no qualified invoice (tax-exempt suppliers, many small farmers and individuals). Under standard taxation only part of their tax is deductible, by the month of purchase: 80% until September 2026, 70% October 2026 to September 2028, 50% to September 2030, 30% to September 2031, then 0% (National Tax Agency, 2026 tax reform). Exclude purchases under 10,000 yen covered by the small-amount rule. Ask the user; the standard-taxation figure is too low (too favorable) if you leave this out and such purchases exist. Default 0.' },
  noInvoiceOtherPct: { type: 'number', minimum: 0, maximum: 100, description: 'Same as noInvoiceFoodPct, for otherBuy (10% purchases and expenses). Give the two separately: food and other costs have different tax rates, so one combined percent gives the wrong tax. Default 0.' },
  noInvoicePct: { type: 'number', minimum: 0, maximum: 100, description: 'Older single field: used for both noInvoiceFoodPct and noInvoiceOtherPct when those are not given. Prefer the two separate fields.' },
  highAsset: { type: 'boolean', description: 'The business bought or built an asset of 10 million yen or more excluding tax (高額特定資産: equipment, buildings, and also inventory) during a period under standard taxation. From the period of acquisition until the period that includes the day three years after that period started, simplified taxation, tax-exempt status and the 20%/30% rules are not allowed. Give highAssetDate too. Ask the user if they bought expensive equipment, a building or large stock recently. Default false.' },
  highAssetDate: { type: 'string', pattern: '^\\d{4}-(0[1-9]|1[0-2])$', description: 'Month of acquisition (YYYY-MM); for a self-built asset, the month it was completed. With it, the restriction is checked period by period. Without it (highAsset true), every period is treated as restricted and the result says the end of the restriction is unknown.' },
  specifiedOver: { type: 'boolean', description: 'In the specified period (e.g. January-June of the previous year) both sales and salaries exceeded 10 million yen. Default false.' },
  usedTwentyPercentRuleLastPeriod: { type: 'boolean', description: 'compare_tax_methods (and the filing deadline of compare_normal_year and summarize_ledger_csv): the business actually used the 20% special rule (2割特例) in the taxable period just before the one that includes April 1, 2027 (individuals: 2026; corporations: the previous fiscal year). Using it requires invoice registration, so invoice is treated as true. It moves the deadline for switching to simplified taxation to the return deadline of the period that includes April 1, 2027 (individuals 2028-03-31; corporations two months after the period ends, moved to the next business day). The 30% rule for 2027 is not in methods or best; it is calculated separately in thirtyPercentRule2027. Default false. Set automatically when a screenLink has current=tokurei.' },
  becameTaxableByInvoice: { type: 'boolean', description: 'compare_tax_methods only: an individual who went from tax-exempt to taxable by registering for the invoice system (the site\'s 2割・3割特例 checkbox). invoice is then treated as true, and thirtyPercentRule2027 tells whether the 30% rule for 2027 is allowed and cheapest on the site (it is not added to methods). Default false. Set automatically when a screenLink has tokurei=1.' },
  foodPass: { type: 'string', enum: ['1', '0.5', '0'], description: 'compare_tax_methods only: how much suppliers lower food purchase prices when the rate drops to 1%. "1" = by the full tax cut (tax-excluded price unchanged), "0.5" = half, "0" = not at all (tax-included price stays the same as today). Default "1". The site\'s 「食材の仕入れ値が下がらなかったら」 choice.' },
  ...WHO,
  screenLink: {
    type: 'string', maxLength: 4000,
    description: 'A shohizei-check.com link with numbers in it (from openInBrowser, or a person\'s 「数字ごとURLで渡す」/「AIに渡す」 copy). Its numbers are used as the inputs; any field you also pass overrides the link. Use this when a person changed the numbers on the site and gives you the link back.',
  },
};
const FLOWS = ['eatIn', 'foodSales', 'otherSales', 'foodBuy', 'otherBuy', 'appFee', 'deliveryFee'];

// 税込みで入れた時に、税抜きへ戻す率（画面の TAXR と同じ。食料品は今の8%で入れる前提）
const TAXR = { eatIn: 1.10, foodSales: 1.08, otherSales: 1.10, foodBuy: 1.08, otherBuy: 1.10, appFee: 1.10, deliveryFee: 1.10 };
function toInput(a) {
  const pre = a.preset ? S.PRESETS[a.preset] : null;
  const f = (k) => (a.amountsIncludeTax ? Math.round((a[k] || 0) / TAXR[k]) : a[k] || 0);
  return {
    eatIn: f('eatIn'), foodSales: f('foodSales'), otherSales: f('otherSales'), foodBuy: f('foodBuy'), otherBuy: f('otherBuy'),
    appFee: f('appFee'), deliveryFee: f('deliveryFee'),
    baseSales: a.baseSales === undefined ? undefined : a.baseSales,
    current: a.current || 'general',
    foodKubun: a.foodKubun || (pre ? pre.foodKubun : 2),
    eatInKubun: a.eatInKubun || 4,
    otherKubun: a.otherKubun || (pre ? pre.otherKubun : 2),
    deliveryKubun: a.deliveryKubun || 4,
    // 2割特例を使ったなら、インボイスの登録を受けている（画面と同じ）
    invoice: !!a.invoice || !!a.usedTwentyPercentRuleLastPeriod || !!a.becameTaxableByInvoice, specifiedOver: !!a.specifiedOver,
    noInvoiceFoodPct: a.noInvoiceFoodPct !== undefined ? a.noInvoiceFoodPct : a.noInvoicePct || 0,
    noInvoiceOtherPct: a.noInvoiceOtherPct !== undefined ? a.noInvoiceOtherPct : a.noInvoicePct || 0,
    highAsset: !!a.highAsset, highAssetDate: a.highAsset && a.highAssetDate ? String(a.highAssetDate) : '',
    who: who(a), endMonth: endMonth(a),
    foodPass: a.foodPass === undefined ? 1 : Number(a.foodPass),
    usedTokurei: !!a.usedTwentyPercentRuleLastPeriod,
    byInvoice: !!a.becameTaxableByInvoice && who(a) !== 'corporate',
  };
}
const blank = (a) => FLOWS.every((k) => !a[k]);
const BLANK_ERROR = { error: 'no_amounts', message: 'Enter at least one annual sales or purchase amount (eatIn, foodSales, otherSales, foodBuy, otherBuy).' };
const who = (a) => (a.who === 'corporate' ? 'corporate' : 'individual');
const endMonth = (a) => a.endMonth || 3;
const method = (o) => ({ key: o.key, label: LABEL[o.key], labelEn: LABEL_EN[o.key], allowed: o.allowed, taxYen: o.allowed ? yen(o.tax) : null });


// 計算に使った条件の一覧（defaulted は、呼んだ側が渡さず、こちらが既定の値で埋めた項目）
const DEFAULTS = { becameTaxableByInvoice: false, usedTwentyPercentRuleLastPeriod: false, foodPass: '1', current: 'general', who: 'individual', endMonth: 3, foodKubun: null, eatInKubun: 4, otherKubun: null, deliveryKubun: 4, amountsIncludeTax: false, invoice: false, specifiedOver: false, noInvoiceFoodPct: 0, noInvoiceOtherPct: 0, highAsset: false, highAssetDate: null };
function inputsUsed(a, p) {
  const used = {
    eatIn: a.eatIn || 0, foodSales: a.foodSales || 0, otherSales: a.otherSales || 0, foodBuy: a.foodBuy || 0, otherBuy: a.otherBuy || 0,
    appFee: a.appFee || 0, deliveryFee: a.deliveryFee || 0,
    amountsIncludeTax: !!a.amountsIncludeTax, baseSales: a.baseSales === undefined ? null : a.baseSales,
    current: p.current, preset: a.preset || null, foodKubun: p.foodKubun, eatInKubun: p.eatInKubun, otherKubun: p.otherKubun, deliveryKubun: p.deliveryKubun,
    invoice: p.invoice, specifiedOver: p.specifiedOver, noInvoiceFoodPct: p.noInvoiceFoodPct, noInvoiceOtherPct: p.noInvoiceOtherPct, highAsset: p.highAsset, highAssetDate: p.highAssetDate || null, foodPass: String(p.foodPass), usedTwentyPercentRuleLastPeriod: p.usedTokurei, becameTaxableByInvoice: p.byInvoice, who: who(a), endMonth: who(a) === 'corporate' ? endMonth(a) : null,
  };
  // 古い noInvoicePct を渡した時は、食材・経費の2つはそこから引き継いだ値（既定の値ではない）
  const fromOld = (k) => (k === 'noInvoiceFoodPct' || k === 'noInvoiceOtherPct') && a.noInvoicePct !== undefined;
  const defaulted = Object.keys(DEFAULTS).filter((k) => a[k] === undefined && !fromOld(k) && !(k === 'endMonth' && who(a) !== 'corporate'));
  if (a.baseSales === undefined) defaulted.push('baseSales');
  return { ...used, defaulted };
}
// 同じ条件で画面を開くリンク。人が数字を見て、直して、計算し直せる（画面はリンクの数字を保存しない）。
// 画面の欄の名前：業種は kind、税込は tax=incl、1年分は per=year。
function screenLink(a, p, hash) {
  const q = new URLSearchParams();
  for (const k of FLOWS) q.set(k, a[k] ? String(a[k]) : '');
  q.set('baseSales', a.baseSales === undefined ? '' : String(a.baseSales));
  q.set('tax', a.amountsIncludeTax ? 'incl' : 'excl');
  q.set('per', 'year');
  if (a.preset) q.set('kind', a.preset);
  // 令和8年分に2割特例を使った方は、画面でも「今は2割特例」で開く（届出の期限が画面とそろう）
  q.set('current', p.usedTokurei ? 'tokurei' : p.current);
  q.set('who', who(a));
  q.set('endMonth', String(endMonth(a)));
  q.set('foodKubun', String(p.foodKubun));
  q.set('eatInKubun', String(p.eatInKubun));
  q.set('otherKubun', String(p.otherKubun));
  q.set('deliveryKubun', String(p.deliveryKubun));
  q.set('invoice', p.invoice ? '1' : '');
  q.set('specifiedOver', p.specifiedOver ? '1' : '');
  q.set('noInvoiceFoodPct', p.noInvoiceFoodPct ? String(p.noInvoiceFoodPct) : '');
  q.set('noInvoiceOtherPct', p.noInvoiceOtherPct ? String(p.noInvoiceOtherPct) : '');
  q.set('highAsset', p.highAsset ? '1' : '');
  q.set('highAssetDate', p.highAssetDate || '');
  q.set('tokurei', p.byInvoice ? '1' : '');
  q.set('foodPass', String(p.foodPass));
  return SITE + '/?' + q.toString() + (hash || '');
}
const HUMAN = 'inputsUsed lists every value used (defaulted = values you did not pass that this tool filled in). openInBrowser opens the same numbers on the site (Japanese) so a person can check and change them; show it to the user. ';

export const TOOLS = [
  {
    name: 'compare_tax_methods',
    title: 'Food consumption tax 1%: compare filing methods',
    description:
      'For a restaurant or food seller in Japan, compare the consumption tax payable under standard taxation (本則課税), simplified taxation (簡易課税) ' +
      'and tax-exempt status (免税) for the taxable period that includes April 1, 2027, when the tax on food drops from 8% to 1% under the law enacted on December 14, 2026 ' +
      '(the period is prorated by month between 8% and 1%). Returns the cheapest allowed method, the change from today, and the notification to file with its deadline. ' +
      'Amounts are annual and exclude tax unless amountsIncludeTax is true. Negative tax means a refund. ' + HUMAN + DISCLAIMER,
    inputSchema: { type: 'object', properties: BUSINESS, additionalProperties: false },
    run(a) {
      if (blank(a)) return BLANK_ERROR;
      const p = toInput(a);
      const pr = S.period(who(a), endMonth(a));
      const months = S.cutMonths(pr.start, pr.end);
      const c = S.compare({ ...p, share: months / 12, start: pr.start, end: pr.end });
      // 令和8年分に2割特例を使った個人は、画面と同じく「今は2割特例」として届出の要否と期限を決める（簡易課税へは令和10年3月31日まで）
      const st = p.usedTokurei
        ? S.steps(who(a) === 'corporate' ? c.current : 'tokurei', c.bestKey, who(a), endMonth(a), p.foodSales > 0, c.cut.canExempt, 'tokurei')
        : S.steps(c.current, c.bestKey, who(a), endMonth(a), p.foodSales > 0, c.cut.canExempt, c.currentInput);
      // 令和8年分に2割特例を使った個人は、画面では令和9年分の3割特例も比べる。そちらが一番少ない時は届出が要らないので、
      // 簡易課税の届出は「3割特例を使わず簡易課税にする場合」の話だと分かるように添える（画面と答えが食い違わないように）
      let thirty = null;
      // 比べる条件は画面と同じ：2割特例を使った個人は「今は2割特例」、登録で課税になった個人（チェックだけ）は今の方式のまま3割特例も比べる
      if (who(a) !== 'corporate' && (p.usedTokurei || p.byInvoice)) {
        const c3 = S.compare({ ...p, share: months / 12, start: pr.start, end: pr.end, tokurei: true, current: p.usedTokurei ? 'tokurei' : p.current });
        const o3 = c3.options.find((o) => o.key === 'tokurei');
        if (o3) thirty = {
          allowed: !!o3.allowed, taxYen: o3.allowed ? yen(o3.tax) : null, cheapestOnSite: c3.bestKey === 'tokurei',
          note: c3.bestKey === 'tokurei'
            ? 'On the site, the 30% special rule (3割特例) for 2027 comes out cheapest and needs no notification (it is chosen on the return). So shouldSwitch is false and no filing is needed; filing.ifSimplifiedInstead applies only if the person uses simplified taxation instead. The 30% rule is not included in methods or best here (see cheapestOnSite).'
            : o3.allowed ? 'The 30% special rule (3割特例) is also allowed for 2027 but is not the cheapest on the site.' : 'The 30% special rule (3割特例) is not allowed for 2027 under these conditions.',
        };
      }
      // 3割特例が一番少ない時は、画面と同じく「届出は要らない」を結論にする（Codex 12回目・2026-12-09）。
      // 簡易課税へ切り替える届出は、3割特例を使わずに簡易課税にする場合の参考として ifSimplifiedInstead に残す
      const hold = !!(thirty && thirty.cheapestOnSite);
      const filing = hold
        ? { needed: false, form: null, deadline: null, specialRule: false,
          note: 'On the site, the 30% special rule (3割特例) is cheapest for this period. It is chosen on the return and needs no notification, so no switch is recommended. Check the result on the site (openInBrowser).',
          ifSimplifiedInstead: { needed: !!st.need, form: st.form || null, deadline: st.deadline || null, specialRule: !!st.special, note: st.text } }
        : { needed: !!st.need, form: st.form || null, deadline: st.deadline || null, specialRule: !!st.special, note: st.text };
      return {
        taxablePeriod: { start: pr.start, end: pr.end, monthsAt1Percent: months },
        currentMethod: c.current, currentMethodInput: c.currentInput, currentMethodAllowed: c.currentAllowed,
        methods: c.options.map(method),
        best: { key: c.bestKey, label: LABEL[c.bestKey], labelEn: LABEL_EN[c.bestKey], taxYen: yen(c.bestTax) },
        nowMethod: c.nowKey, nowTaxYen: yen(c.nowTax),
        stayTaxYen: yen(c.stayTax),
        changeIfStayYen: yen(c.changeIfStay),
        saveBySwitchYen: yen(c.saveBySwitch),
        shouldSwitch: hold ? false : c.shouldSwitch,
        ...(hold ? { cheapestOnSite: { key: 'tokurei', label: '3割特例', labelEn: '30% special rule', taxYen: thirty.taxYen } } : {}),
        foodPurchasePrices: {
          foodPass: String(c.foodPass),
          foodCostChangeYen: yen(c.foodCostChange),
          foodSalesCashChangeYen: yen(c.foodSalesCashChange),
          cashChangeIfStayYen: yen(c.handIfStay),
          note: 'Change for this period compared with one year today, keeping the current method. foodCost = what the business pays for food (tax included); foodSalesCash = takeout and other food sales received (tax included, takeout prices lowered by the cut); cashChange = money left in hand (sales cash minus tax and food cost). Eat-in prices, other costs and volumes are assumed unchanged.',
        },
        fullYearAt1Percent: { bestKey: c.full.bestKey, bestTaxYen: yen(c.full.bestTax), stayTaxYen: yen(c.full.stayTax) },
        filing,
        ...(thirty ? { thirtyPercentRule2027: thirty } : {}),
        notes: thirty && thirty.cheapestOnSite ? [thirty.note].concat(c.notes) : c.notes,
        assumptions: [
          'Sales and purchases occur evenly through the year (the period is prorated by month).',
          'Rounding and the 75% rule of simplified taxation are not included.',
          (p.noInvoiceFoodPct > 0 || p.noInvoiceOtherPct > 0)
            ? `Standard taxation deducts only part of the tax on purchases with no qualified invoice (food ${p.noInvoiceFoodPct}%, other costs ${p.noInvoiceOtherPct}% of purchases): ${Math.round(c.noInvoiceRate.cut * 1000) / 10}% in the 1% months and ${Math.round(c.noInvoiceRate.mix * 1000) / 10}% in the 8% months of this period, by the month of purchase. The small-amount rule and the 100-million-yen cap per supplier are not included.`
            : 'Standard taxation assumes the full consumption tax on food purchases and other costs can be deducted (noInvoiceFoodPct and noInvoiceOtherPct are 0). If some purchases have no qualified invoice (for example from tax-exempt suppliers), only part can be deducted and the real tax is higher; ask the user and pass those percents.',
          p.highAsset && !p.highAssetDate ? 'highAsset is true without highAssetDate, so every period is treated as restricted to standard taxation. When the restriction ends is unknown.' : null,
          'foodPass changes only the food purchase prices. Takeout and other food sale prices are assumed to fall by the full tax cut (tax-excluded price unchanged).',
          who(a) === 'corporate'
            ? 'The 30% special rule is available only to eligible individual businesses. Eligible corporations may have used the 20% special rule in the previous fiscal year; this tool does not calculate a corporation\'s 20% special-rule tax, and that previous use is taken into account only when setting the deadline to switch to simplified taxation.'
            : 'The 20%/30% special rules are not included in methods or best (when they apply, the 30% rule for 2027 is calculated separately in thirtyPercentRule2027; under the enacted law, Article 7, the tax on 1% food sales is deducted in full, so only the remaining output tax is multiplied by 30%): individuals who became taxable by registering for the invoice system, with base-period sales of 10 million yen or less, may pay 30% of the output tax for 2027 and 2028 (no notification needed). Those who used the 20%/30% rule can file for simplified taxation until the tax return deadline of the next year (for 2027, by March 31, 2028).',
        ].filter(Boolean),
        inputsUsed: inputsUsed(a, p),
        openInBrowser: screenLink(a, p, ''),
        paidFeatures: 'A multi-year plan across all periods of the cut (POST /api/v1/plan) and takeout/eat-in pricing (POST /api/v1/pricing) are free until 2027-03-31; after that they may need a paid pass (Authorization: Bearer). See ' + SITE + '/llms.txt',
        source: SOURCE, page: SITE + '/', disclaimer: DISCLAIMER,
      };
    },
  },
  {
    name: 'get_filing_period',
    title: 'Taxable period that includes April 1, 2027 and filing deadlines',
    description:
      'From individual/corporate and the fiscal year-end month, return the taxable period that includes April 1, 2027, how many months of it are at the 1% food rate, ' +
      'the deadline for the special-rule notifications (simplified→standard, exempt→taxable: within that period) and the deadline for switching to simplified taxation (the day before the period starts). ' + DISCLAIMER,
    inputSchema: { type: 'object', properties: WHO, additionalProperties: false },
    run(a) {
      const pr = S.period(who(a), endMonth(a));
      const before = new Date(Date.parse(pr.start + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
      return {
        cut: { from: S.CUT_START, to: S.CUT_END, foodRatePercent: 1 },
        taxablePeriod: { start: pr.start, end: pr.end, monthsAt1Percent: S.cutMonths(pr.start, pr.end) },
        deadlines: [
          { form: '簡易課税制度選択不適用届出書', move: 'simplified → standard', deadline: pr.deadline, specialRule: true, condition: 'Only for businesses that sell food. Otherwise the day before the period starts: ' + before + '.' },
          { form: '課税事業者選択届出書', move: 'tax-exempt → taxable (standard)', deadline: pr.deadline, specialRule: true, condition: 'Only for businesses that sell food. Otherwise the day before the period starts: ' + before + '.' },
          { form: '簡易課税制度選択届出書', move: 'standard → simplified', deadline: before, specialRule: false, condition: 'No special rule. Must be kept for 2 years. Exception: a business that used the 20% special rule in the previous period can file by the return deadline of this period: individuals (used it for 2026) by ' + S.SIMPLE_AFTER_TOKUREI.individual + '; corporations by ' + (who(a) === 'corporate' ? S.corporateReturnDeadline(pr.end) : 'two months after the period ends (next business day)') + ' (later if the return deadline is extended).' },
        ],
        page: SITE + '/#deadline', disclaimer: DISCLAIMER,
      };
    },
  },
  {
    name: 'compare_normal_year',
    title: 'Filing method for a year with food at 8%',
    description:
      'Compare standard taxation, simplified taxation and tax-exempt status for one year with food at the normal 8% rate (before or after the 1% period), ' +
      'and return the next taxable period that starts after today with the deadline to file a change (the day before it starts). Same inputs as compare_tax_methods. ' + HUMAN + DISCLAIMER,
    inputSchema: { type: 'object', properties: BUSINESS, additionalProperties: false },
    run(a) {
      if (blank(a)) return BLANK_ERROR;
      const p = toInput(a);
      const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      const np = Y.nextPeriod(who(a), endMonth(a), today);
      // インボイスの無い仕入れの割合と高額特定資産の制限は、比べる期間（次の課税期間）で決める
      const r = Y.normalYear({ ...p, start: np.start, end: np.end });
      const notes = [];
      if (!r.currentAllowed) notes.push('The current method is not allowed under these conditions; standard taxation is treated as the current method.');
      if (r.highAsset) notes.push(p.highAssetDate ? 'Because of the 10-million-yen asset (高額特定資産) bought in ' + p.highAssetDate + ', only standard taxation is allowed in this period.' : 'highAsset is true without highAssetDate, so only standard taxation is shown; when the restriction ends is unknown.');
      if (p.noInvoiceFoodPct > 0 || p.noInvoiceOtherPct > 0) notes.push('Purchases with no qualified invoice: under standard taxation ' + Math.round(r.noInvoiceRate * 1000) / 10 + '% of their tax is deductible on average in this period (by the month of purchase: 80% until 2026-09, 70% to 2028-09, 50% to 2030-09, 30% to 2031-09, then 0%).');
      if (np.cutMonths > 0) notes.push(`The next taxable period includes ${np.cutMonths} month(s) at 1%. Use compare_tax_methods for that period.`);
      if (r.shouldSwitch && r.bestKey === 'simple') notes.push('Simplified taxation must be kept for 2 years once chosen.');
      if (r.bestKey === 'exempt' && r.shouldSwitch) notes.push('How to return to tax-exempt status depends on why the business became taxable; invoice registration must also be cancelled.');
      // 2割特例を使った次の課税期間（個人は令和9年分・法人は令和9年4月1日を含む事業年度）から簡易課税にする届出は、その期間の申告期限まで（Codex 28回目・2026-12-14）
      const sp = p.usedTokurei ? S.simpleDeadlineAfterTokurei('tokurei', who(a), endMonth(a)) : null;
      const spApplies = !!sp && np.start === S.period(who(a), endMonth(a)).start;
      const toSimple = r.shouldSwitch && r.bestKey === 'simple';
      if (spApplies) notes.push(`Because the 20% special rule was used in the previous period, the notification to switch to simplified taxation for this period can be filed until ${sp} (the return deadline of this period). Other changes keep the usual deadline ${np.deadline}. deadlineToChange shows the one that applies to the recommended change.`);
      return {
        foodRatePercent: 8,
        currentMethod: r.current, currentMethodAllowed: r.currentAllowed,
        methods: r.options.map(method),
        best: { key: r.bestKey, label: LABEL[r.bestKey], labelEn: LABEL_EN[r.bestKey], taxYen: yen(r.bestTax) },
        stayTaxYen: yen(r.stayTax), savingYen: yen(r.saving), shouldSwitch: r.shouldSwitch,
        form: r.form,
        nextTaxablePeriod: {
          start: np.start, end: np.end,
          deadlineToChange: spApplies && toSimple ? sp : np.deadline,
          ...(spApplies ? { usualDeadline: np.deadline, deadlineToSwitchToSimplified: sp } : {}),
          monthsAt1Percent: np.cutMonths,
        },
        notes,
        inputsUsed: inputsUsed(a, p),
        openInBrowser: screenLink(a, p, '#year'),
        page: SITE + '/#year', disclaimer: DISCLAIMER,
      };
    },
  },
];

// ---- 画面のリンクを、道具の入力に戻す（人が画面で直した条件を AI に返すため） ----
// 画面の欄：金額6つ・kind・current・who・endMonth・per（year/month）・tax（excl/incl）・区分3つ・invoice/specifiedOver/tokurei（'1'）
const SCREEN_KEYS = FLOWS.concat(['baseSales', 'kind', 'current', 'who', 'endMonth', 'per', 'tax', 'foodKubun', 'eatInKubun', 'otherKubun', 'deliveryKubun', 'foodPass', 'invoice', 'specifiedOver', 'tokurei', 'noInvoicePct', 'noInvoiceFoodPct', 'noInvoiceOtherPct', 'highAsset', 'highAssetDate']);
export function fromScreenLink(link) {
  let u;
  try { u = new URL(String(link)); } catch { return { error: 'invalid_input', code: 'invalid_link', details: ['screenLink is not a valid URL.'], problems: [{ field: 'screenLink', message: 'screenLink is not a valid URL.' }] }; }
  if (u.hostname !== new URL(SITE).hostname) return { error: 'invalid_input', code: 'invalid_link', details: [`screenLink must be a ${SITE} link.`], problems: [{ field: 'screenLink', message: `screenLink must be a ${SITE} link.` }] };
  const q = u.searchParams;
  const args = {};
  const ignored = [];
  const n = (k) => { const v = q.get(k); if (v === null || v.trim() === '') return undefined; const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : undefined; };
  const monthly = q.get('per') === 'month';
  for (const k of FLOWS) { const x = n(k); if (x !== undefined) args[k] = monthly ? x * 12 : x; }
  if (n('baseSales') !== undefined) args.baseSales = n('baseSales');
  if (q.get('tax') === 'incl') args.amountsIncludeTax = true;
  // 業種が無い・読めないリンクは、画面と同じく飲食店として読む（区分の既定が画面とそろう）
  args.preset = q.get('kind') && S.PRESETS[q.get('kind')] ? q.get('kind') : 'restaurant';
  const tokureiOnScreen = q.get('who') !== 'corporate' && (q.get('current') === 'tokurei' || q.get('tokurei') === '1');
  if (['general', 'simple', 'exempt'].includes(q.get('current'))) args.current = q.get('current');
  else if (q.get('current') === 'tokurei') {
    ignored.push(q.get('who') === 'corporate'
      ? 'current=tokurei (a corporation\'s 20% special-rule tax is not calculated by these tools; its use in the previous fiscal year is taken into account only for the deadline to switch to simplified taxation. Standard taxation is used as the current method for the tax amounts)'
      : 'current=tokurei (the current tax under the 20% special rule is not calculated by these tools; standard taxation is used as the current method for the tax amounts)');
    args.usedTwentyPercentRuleLastPeriod = true; // 法人は前の事業年度に2割特例を使った（3割特例は無いが、届出の期限は延びる）
  }
  else if (q.get('current')) ignored.push('current=' + q.get('current') + ' (not supported here)');
  if (q.get('who') === 'corporate') args.who = 'corporate';
  else if (q.get('who') === 'individual') args.who = 'individual';
  const em = n('endMonth'); if (em >= 1 && em <= 12 && Number.isInteger(em)) args.endMonth = em;
  for (const k of ['foodKubun', 'eatInKubun', 'otherKubun', 'deliveryKubun']) { const x = n(k); if (Number.isInteger(x) && x >= 1 && x <= 6) args[k] = x; }
  // 画面は、2割・3割特例を選んだ個人をインボイス登録済みとして計算する（特例の税額は外しても、登録は引き継ぐ）
  if (q.get('invoice') === '1' || tokureiOnScreen || q.get('current') === 'tokurei') args.invoice = true;
  if (q.get('specifiedOver') === '1') args.specifiedOver = true;
  if (q.get('highAsset') === '1') args.highAsset = true;
  { const x = n('noInvoicePct'); if (x !== undefined && x <= 100) args.noInvoicePct = x; }
  { const x = n('noInvoiceFoodPct'); if (x !== undefined && x <= 100) args.noInvoiceFoodPct = x; }
  { const x = n('noInvoiceOtherPct'); if (x !== undefined && x <= 100) args.noInvoiceOtherPct = x; }
  if (args.highAsset && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get('highAssetDate') || '')) args.highAssetDate = q.get('highAssetDate');
  if (['1', '0.5', '0'].includes(q.get('foodPass'))) args.foodPass = q.get('foodPass');
  else if (q.get('foodPass') !== null && q.get('foodPass').trim() !== '') ignored.push('foodPass=' + q.get('foodPass') + ' (allowed values are 1, 0.5 and 0; the default 1 was used)');
  if (q.get('tokurei') === '1') {
    ignored.push('tokurei (the 20%/30% special rule is not in methods or best)');
    if (q.get('who') !== 'corporate') args.becameTaxableByInvoice = true;
  }
  const warning = tokureiOnScreen
    ? 'On the site this person chose the 20%/30% special rule (2割・3割特例). methods and best (and the current tax) cover only standard taxation, simplified taxation and tax-exempt status, so they can differ from the site. Tell the person. To see the special rule, send them fromScreenLink.specialRuleLink (their own link, which keeps the special rule). The filing deadline already follows the site (an individual who used the 20% rule for 2026 can file to switch to simplified taxation for 2027 until 2028-03-31).'
    : null;
  // 特例の残った元のリンク。受け取った URL をそのまま返さず、公式の https・ホスト名・ポートなし・画面の欄だけで組み直す
  let specialRuleLink = null;
  if (tokureiOnScreen) {
    const keep = new URLSearchParams();
    for (const k of SCREEN_KEYS) if (q.has(k)) keep.set(k, q.get(k));
    specialRuleLink = SITE + '/?' + keep.toString();
  }
  return { args, ignored, warning, specialRuleLink, monthly, hash: u.hash || '' };
}
// 注意文の最後に、この答えに3割特例の結果が入っているかどうかを足す（入っていない道具で「別に計算している」と言わない）
const THIRTY_IN = ' The 30% rule for 2027 is calculated separately in thirtyPercentRule2027 (the tax on 1% food sales is deducted in full); if thirtyPercentRule2027.cheapestOnSite is true, it is the cheapest method on the site.';
const THIRTY_OUT = ' This answer does not include the 30% special rule; check it on the site with specialRuleLink.';
function warningFor(warning, hasThirty) { return warning ? warning + (hasThirty ? THIRTY_IN : THIRTY_OUT) : null; }
// screenLink を受け取れる道具は、リンクの数字を土台にして、渡された欄で上書きする
function withLink(run) {
  return function (a, ctx) {
    if (!a || !a.screenLink) return run(a, ctx);
    const { screenLink, ...rest } = a;
    const L = fromScreenLink(screenLink);
    if (L.error) return L;
    const out = run({ ...L.args, ...rest }, ctx);
    if (out && !out.error) {
      out.fromScreenLink = { used: L.args, ignored: L.ignored, overriddenByArguments: Object.keys(rest) };
      const w = warningFor(L.warning, !!out.thirtyPercentRule2027);
      if (w) { out.fromScreenLink.warning = w; out.fromScreenLink.specialRuleLink = L.specialRuleLink; if (Array.isArray(out.notes)) out.notes.unshift(w); }
    }
    return out;
  };
}
for (const t of TOOLS) if (t.inputSchema.properties.screenLink) t.run = withLink(t.run);

// ---- 「ここが変わったら」 ----
// 3割特例の結果（thirtyPercentRule2027・cheapestOnSite）も、各行に引き継ぐ（compare_tax_methods と答えが食い違わないように）
const pickMethods = (r) => ({
  bestKey: r.best.key, bestLabel: r.best.label, bestTaxYen: r.best.taxYen,
  stayTaxYen: r.stayTaxYen, shouldSwitch: r.shouldSwitch,
  taxByMethod: Object.fromEntries(r.methods.map((m) => [m.key, m.taxYen])),
  ...(r.thirtyPercentRule2027 ? { thirtyPercentRule2027: { allowed: r.thirtyPercentRule2027.allowed, taxYen: r.thirtyPercentRule2027.taxYen, cheapestOnSite: r.thirtyPercentRule2027.cheapestOnSite } } : {}),
  ...(r.cheapestOnSite ? { cheapestOnSite: r.cheapestOnSite } : {}),
});
const VARY = FLOWS.concat(['baseSales']);
TOOLS.push({
  name: 'what_if_tax_methods',
  title: 'Food consumption tax 1%: what if one amount changes',
  description:
    'Run compare_tax_methods (the period that includes April 1, 2027) several times, changing only one amount (vary) to the given values or by the given percent changes, ' +
    'and return the cheapest method and the tax for each method for every row. For an individual who used the 20% rule or became taxable by invoice registration, each row also has thirtyPercentRule2027, and cheapestOnSite when the 30% rule for 2027 is cheaper than every method in taxByMethod (then use cheapestOnSite, not bestKey, as the cheapest). Use it to answer "what if takeout sales grow 20%?" or "at what purchase level does simplified taxation stop paying off?". ' +
    'Every row has its own openInBrowser link. Same inputs as compare_tax_methods plus vary, values and changePct. ' + DISCLAIMER,
  inputSchema: { type: 'object', properties: { ...BUSINESS, ...whatIfProps(VARY) }, required: ['vary'], additionalProperties: false },
  run(a, ctx) {
    let base = a;
    let fromLink = null;
    if (a.screenLink) {
      const { screenLink, ...rest } = a;
      const L = fromScreenLink(screenLink);
      if (L.error) return L;
      base = { ...L.args, ...rest };
      fromLink = { used: L.args, ignored: L.ignored };
    }
    const r = runWhatIf(base, {
      run: (x) => TOOL.compare_tax_methods.run(x, ctx),
      pick: pickMethods,
      base: (x, b) => (x[a.vary] !== undefined ? x[a.vary] : b.inputsUsed[a.vary] || 0),
      round: Object.fromEntries(VARY.map((k) => [k, (v) => Math.round(v)])),
    });
    if (fromLink && !r.error) {
      r.fromScreenLink = fromLink;
      const L = fromScreenLink(a.screenLink);
      const w = warningFor(L.warning, !!(r.baseline && r.baseline.thirtyPercentRule2027));
      if (w) { fromLink.warning = w; fromLink.specialRuleLink = L.specialRuleLink; }
    }
    if (!r.error) { r.page = SITE + '/'; r.disclaimer = DISCLAIMER; }
    return r;
  },
});

// ---- 帳簿の CSV をまとめて読む（画面の「帳簿のCSVから入れる」と同じ読み方） ----
const CSV_MAX = 100_000; // 文字数（1行40字で約2,500行）。大きい帳簿は画面で読む
TOOLS.push({
  name: 'summarize_ledger_csv',
  title: 'Read a bookkeeping CSV and compare filing methods',
  description:
    'Read transactions or journal entries exported from accounting software (freee, Money Forward, Yayoi, etc.) as CSV text, total sales and purchases by tax rate ' +
    '(the same reader as the site\'s 「帳簿のCSVから入れる」), scale them to one year, and run compare_tax_methods on the totals. ' +
    'Columns are found from their headers (date, tax category, amount, income/expense, account; or debit/credit columns for journals). Yayoi\'s import format (25 columns with no header row, first column 2000/2110/2100/2101; also freee\'s "弥生会計" journal export) is recognized without headers. Rows without tax (salaries, taxes, non-taxable) are skipped and counted by reason. In Yayoi\'s format amounts are tax-included and the tax columns are subtracted; rows whose columns do not line up, or whose tax is larger than the amount, are held and listed in read.heldLines (1-based); in multi-line slips (2110-2101) every row takes the first row\'s date, and rows that had another date are in read.dateMovedLines; 2100/2101 rows without a 2110 head use their own date and are in read.noSlipHeadLines (part of a slip may be missing). Rows without a readable date are in the totals but not in the months. If any row has no readable date, the totals are not scaled to one year. A tax column is picked automatically only when its header names the consumption tax (消費税額, 消費税, 内消費税) or is just 税額. The written tax is subtracted as it is; only when it is empty or 0, larger than the amount, or of the opposite sign is the amount converted from the rate of the tax category. Rows whose written tax is more than 5% away from the rate are only flagged (read.taxMismatchCount, read.taxMismatchLines); check them with the person. Columns such as 源泉徴収税額 are ignored (read.taxColumnIgnored). Other columns whose header contains 消費税 are sorted by their values (text or rates like 10% = tax category; numbers = tax, but only if the header says it is an amount or the numbers look like tax for the rate; never columns named コード・区分・率). When a column cannot be decided, it is not used: read.columnsUndecided says which and read.provisional is true. Then ask the person which column is which instead of relying on the totals. ' +
    'Returns the totals, what was skipped, the comparison, and openInBrowser to check the totals on the site. Do not include names or account numbers in the CSV. ' + DISCLAIMER,
  inputSchema: {
    type: 'object',
    properties: {
      csv: { type: 'string', maxLength: CSV_MAX, description: 'The CSV text, first line = headers (or Yayoi\'s import format with no header row). Example header: 日付,収支区分,勘定科目,税区分,金額' },
      amountsIncludeTax: { type: 'string', enum: ['auto', 'yes', 'no'], description: 'Whether amounts in the CSV include tax. Default auto (guessed from the tax categories, as on the site).' },
      tenPercentSalesAre: { type: 'string', enum: ['eatIn', 'otherSales'], description: 'Where to put 10% sales: eatIn (eat-in, default) or otherSales (alcohol, goods).' },
      annualize: { type: 'boolean', description: 'If the CSV covers fewer than 12 months, scale the totals to one year (default true).' },
      taxFromRate: { type: 'boolean', description: 'Ignore the tax amounts written in the CSV and convert tax-included amounts with the rate of each tax category (default false: use the written tax). Use it only when the person asks, e.g. after read.taxMismatchLines.' },
      preset: BUSINESS.preset, current: BUSINESS.current, baseSales: BUSINESS.baseSales, invoice: BUSINESS.invoice, specifiedOver: BUSINESS.specifiedOver, noInvoiceFoodPct: BUSINESS.noInvoiceFoodPct, noInvoiceOtherPct: BUSINESS.noInvoiceOtherPct, noInvoicePct: BUSINESS.noInvoicePct, highAsset: BUSINESS.highAsset, highAssetDate: BUSINESS.highAssetDate,
      foodKubun: BUSINESS.foodKubun, eatInKubun: BUSINESS.eatInKubun, otherKubun: BUSINESS.otherKubun, ...WHO,
      usedTwentyPercentRuleLastPeriod: BUSINESS.usedTwentyPercentRuleLastPeriod, becameTaxableByInvoice: BUSINESS.becameTaxableByInvoice,
    },
    required: ['csv'], additionalProperties: false,
  },
  run(a, ctx) {
    const res = B.run(a.csv, { included: a.amountsIncludeTax === 'yes' ? true : a.amountsIncludeTax === 'no' ? false : 'auto', taxFromRate: a.taxFromRate === true });
    if (!res.used) {
      return {
        error: 'invalid_input', code: 'no_rows',
        details: ['No taxable rows could be read. Check the header row (date, tax category, amount) and the tax categories.'],
        problems: [{ field: 'csv', message: 'No taxable rows could be read.' }],
        columnsFound: Object.fromEntries(Object.entries(res.map || {}).map(([k, i]) => [k, res.headers[i]])),
        skipped: res.skipped, rows: res.rows,
        columnsUndecided: res.unresolved || [],
        provisional: !!(res.unresolved && res.unresolved.length),
        ...(res.read && res.read.yayoi ? { yayoiFormat: true, heldLines: res.read.yayoiHeld || [] } : {}),
      };
    }
    // Columns the tool could not decide: no totals, no comparison and no link leave this tool (same single check as the site, B.isFinal).
    if (!B.isFinal(res)) {
      const undecided = res.unresolved || [];
      return {
        read: {
          rows: res.rows, used: res.used, skipped: res.skipped, truncated: !!res.truncated,
          ...(res.read && res.read.yayoi ? { yayoiFormat: true } : {}),
          taxColumnIgnored: res.taxColDropped || null,
          columnsUndecided: undecided, provisional: true,
          columnsFound: Object.fromEntries(Object.entries(res.map || {}).map(([k, i]) => [k, res.headers[i]])),
        },
        totalsExcludingTax: null, annualScale: null, annualAmounts: null, comparison: null, openInBrowser: null,
        note: 'The columns for ' + undecided.join(' and ') + ' could not be decided, so no totals are returned. ' +
          (undecided.some((u) => /金額/.test(u)) ? 'An amount column (' + undecided.filter((u) => /金額/.test(u)).join(', ') + ') is missing: ask the person to check that the CSV export includes it, or to re-export the ledger with it. taxFromRate and amountsIncludeTax do not fix this. ' : '') +
          (undecided.some((u) => /税区分/.test(u)) ? 'A tax category column (' + undecided.filter((u) => /税区分/.test(u)).join(', ') + ') is missing or unclear: ask the person which column holds it, name it 税区分 (or 借方税区分 / 貸方税区分 for journals) and call again. Do not guess the rates. ' : '') +
          (undecided.indexOf('税額') !== -1 ? 'The tax amount column is unclear: ask the person which column holds the consumption tax, or call again with taxFromRate: true to compute it from each tax category\'s rate; if the amounts exclude tax, call again with amountsIncludeTax: \'no\'. ' : '') +
          'The person can also choose the columns on the site (' + SITE + '/#bulk).',
        page: SITE + '/', disclaimer: DISCLAIMER,
      };
    }
    // Rows without a readable date make the period unknown, so the totals are not scaled (same rule as the site).
    const scale = a.annualize !== false && B.canScale(res) ? 12 / res.months : 1;
    const form = B.toForm(res, a.tenPercentSalesAre, scale);
    const { csv, amountsIncludeTax, tenPercentSalesAre, annualize, taxFromRate, ...rest } = a;
    const compare = TOOL.compare_tax_methods.run({ ...rest, ...form }, ctx);
    return {
      read: {
        rows: res.rows, used: res.used, skipped: res.skipped, truncated: !!res.truncated,
        journal: res.journal, amountsIncludedTax: res.included,
        from: res.from || null, to: res.to || null, months: res.months,
        undatedRows: res.undated || 0,
        ...(res.read && res.read.yayoi ? { yayoiFormat: true, heldLines: res.read.yayoiHeld || [], dateMovedLines: res.read.yayoiDateMoved || [], noSlipHeadLines: res.read.yayoiNoHead || [] } : {}),
        taxColumnIgnored: res.taxColDropped || null,
        taxMismatchLines: (res.taxOdd || []).slice(0, 50),
        taxMismatchCount: res.taxOddCount || 0,
        columnsUndecided: res.unresolved || [],
        provisional: !!(res.unresolved && res.unresolved.length),
        columnsFound: Object.fromEntries(Object.entries(res.map).map(([k, i]) => [k, res.headers[i]])),
      },
      totalsExcludingTax: { sales8: res.totals.saleR, sales10: res.totals.saleS, purchases8: res.totals.buyR, purchases10: res.totals.buyS },
      annualScale: Math.round(scale * 1000) / 1000,
      annualAmounts: form,
      comparison: compare,
      openInBrowser: compare.openInBrowser || null,
      note: '8% purchases are treated as food purchases. Sales and purchases are assumed to be even through the year. The 20%/30% special rules are not in comparison.methods; for an individual who used the 20% rule or became taxable by invoice registration, pass usedTwentyPercentRuleLastPeriod or becameTaxableByInvoice and see comparison.thirtyPercentRule2027. Check the totals on the site (openInBrowser) before relying on them.',
      page: SITE + '/', disclaimer: DISCLAIMER,
    };
  },
});

export const TOOL = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
