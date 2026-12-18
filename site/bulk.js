/*
 * 帳簿のCSVから、1年分の売上・仕入れを税率ごとに集める（画面に依存しない）
 * 会計ソフト（freee・マネーフォワード・弥生など）の取引や仕訳の書き出しを想定。
 * ファイルはブラウザの中だけで読み、どこにも送らない。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./csvkit.js'));
  else root.ShokuhinBulk = factory(root.CsvKit);
})(typeof self !== 'undefined' ? self : this, function (K) {
  'use strict';

  var SIDES = ['借方', '貸方'];
  // 消費税ではない税額の列（源泉所得税・控除の額など）を、消費税額の列として選ばない
  var TAX_NOT = ['源泉', '所得税', '住民税', '控除', '対象外', '印紙', '法人税', '事業税', '固定資産税', '自動車税', '関税', '差引', '納付', '還付'];
  var FIELDS = [
    { key: 'date', label: '日付', words: ['取引日', '発生日', '伝票日付', '計上日', '日付', '年月日', 'date'] },
    { key: 'taxCat', label: '税区分', words: ['税区分', '消費税区分', '課税区分', '税率'], not: SIDES.concat(['税額', '金額']) },
    { key: 'amount', label: '金額', words: ['税込金額', '金額', '取引金額', '支払金額', '本体金額', '税抜金額', 'amount'], not: SIDES.concat(['税額']) },
    { key: 'tax', label: '税額（金額が税込みの時）', words: ['消費税額', '税額'], not: SIDES.concat(TAX_NOT) },
    { key: 'dir', label: '収入・支出', words: ['収支区分', '収支', '入出金', '取引区分', '区分'], not: SIDES.concat(['税']) },
    { key: 'account', label: '勘定科目', words: ['勘定科目', '科目'], not: SIDES.concat(['補助']) },
    { key: 'debitAccount', label: '借方の勘定科目', words: ['借方勘定科目', '借方科目'] },
    { key: 'debitCat', label: '借方の税区分', words: ['借方税区分', '借方消費税区分', '借方税率'] },
    { key: 'debitAmount', label: '借方の金額', words: ['借方金額', '借方金額(円)'], not: ['税額'] },
    { key: 'creditAccount', label: '貸方の勘定科目', words: ['貸方勘定科目', '貸方科目'] },
    { key: 'creditCat', label: '貸方の税区分', words: ['貸方税区分', '貸方消費税区分', '貸方税率'] },
    { key: 'creditAmount', label: '貸方の金額', words: ['貸方金額', '貸方金額(円)'], not: ['税額'] }
  ];

  function nk(s) { s = String(s || ''); return s.normalize ? s.normalize('NFKC') : s; }

  /*
   * 税区分などの文字から、売上か仕入れか・1%か8%か10%かを読む。
   * 戻り値: { side: 'sale'|'buy'|null, rate: 'c'|'r'|'s'|null, skip: 理由|null, back: 返品・値引きか }
   *   c = 食料品の1%（令和9年4月〜令和11年3月）、r = 軽減税率8%、s = 標準税率10%。
   *   1%と8%はどちらも食料品として同じ欄（saleR・buyR）に集め、税込みから戻す時だけ税率を分ける。
   */
  function classify(cat, dir, account) {
    var t = nk(cat), d = nk(dir), a = nk(account);
    if (/非課税|不課税|対象外|免税|輸出|不明|対象外/.test(t)) return { skip: '税のかからない取引（非課税・不課税・免税など）' };
    if (/輸入/.test(t)) return { skip: '輸入の消費税（税関で払う分）' };
    if (/仮[払受]消費税|未払消費税/.test(a)) return { skip: '消費税の仕訳（仮払・仮受消費税）' };
    if (/旧|3%|5%/.test(t) && !/10%/.test(t)) return { skip: '古い税率の取引' };
    // 「1%」があれば食料品の1%（「軽」が付いていてもいなくても）。
    // 次に「軽」があれば軽減税率8%。無ければ 10 を先に見る（「10% 区分80%」を8%と読まない）
    var rate = /(^|[^\d.])1(\.0+)?\s*%/.test(t) ? 'c' : /軽/.test(t) ? 'r' : (/(^|\D)10(\D|$)/.test(t) ? 's' : (/(^|\D)8(\D|$)/.test(t) ? 'r' : null));
    var side = null;
    if (/売|課売/.test(t)) side = 'sale';
    else if (/仕入|課仕|課対|経費|購入/.test(t)) side = 'buy';
    else if (/収入|入金|売上/.test(d)) side = 'sale';
    else if (/支出|出金|仕入|経費/.test(d)) side = 'buy';
    else if (/売上/.test(a)) side = 'sale';
    if (!t.trim()) return { skip: '税区分が空' };
    if (!rate) return { skip: '税率が読めない' };
    if (!side) return { skip: '売上か仕入れか分からない' };
    return { side: side, rate: rate, skip: null, back: /返還|返品|値引|戻り|割戻/.test(t) };
  }

  // 金額が税込みか税抜きか。税区分に「込」「内税」があれば込み、「抜」「外税」があれば抜き。どちらも無ければ込み
  function guessIncluded(cats) {
    var inc = 0, exc = 0;
    cats.forEach(function (c) { c = nk(c); if (/込|内税/.test(c)) inc++; if (/抜|外税|別/.test(c)) exc++; });
    return exc > inc ? false : true;
  }

  /*
   * 弥生会計の「インポート形式」の仕訳（見出しの行が無い25列）。
   * freee の仕訳帳を「弥生会計」の形式で書き出した表も同じ並び（freee ヘルプ「仕訳帳を出力して弥生会計に取り込む」）。
   * 弥生の「仕訳データの項目と記述形式」による決まり:
   *   1列目＝識別フラグ（1行の伝票は2000か2111、複数行の伝票は2110で始まり2100が続き2101で終わる）
   *   4列目＝取引日付（複数行の伝票は1行目だけ必須。2行目からは1行目の日付になる）
   *   5・8・9・10列目＝借方の勘定科目・税区分・金額・税金額、11・14・15・16列目＝貸方の同じ項目
   *   金額は税込みで書き、外税・別記などの税額は税金額の列に書く。
   */
  var YAYOI_HEADERS = ['識別フラグ', '伝票No', '決算', '取引日付', '借方勘定科目', '借方補助科目', '借方部門', '借方税区分', '借方金額', '借方税金額',
    '貸方勘定科目', '貸方補助科目', '貸方部門', '貸方税区分', '貸方金額', '貸方税金額', '摘要', '番号', '期日', 'タイプ', '生成元', '仕訳メモ', '付箋1', '付箋2', '調整'];
  var YAYOI_MAP = { date: 3, debitAccount: 4, debitCat: 7, debitAmount: 8, debitTax: 9, creditAccount: 10, creditCat: 13, creditAmount: 14, creditTax: 15 };
  var YAYOI_FLAG = /^2(000|1[01][01])$/;
  function blank(r) { return !r.some(function (v) { return String(v || '').trim(); }); }
  function cell(r, i) { return String(r[i] === undefined ? '' : r[i]).trim(); }
  function numOrEmpty(v) { return v === '' || isFinite(K.num(v)); }
  // ファイルの頭が識別フラグで始まる時だけ、弥生の形式かを細かく調べる（ふつうの表を二度読まない）
  function looksYayoi(text) { return /^\uFEFF?\s*"?2(000|1[01][01])"?\s*[,\t]/.test(String(text || '')); }
  /*
   * 弥生の形式として読む。全部の行の1列目が識別フラグで、並びの正しい行が1行以上ある時だけ弥生とみなす。
   * 並びのおかしい行（列の数・金額・税金額・調整の列が合わない、日付が無い）は金額を決めず、確認待ちにする。
   * 複数行の伝票では、日付の無い行に、同じ伝票の1行目の日付を入れる（次の伝票には引き継がない）。
   */
  function readYayoi(text) {
    var t = K.table(text, []);
    if (!t.read.noHeader) return null;
    var rows = t.rows.filter(function (r) { return !blank(r); });
    if (!rows.length || !rows.every(function (r) { return YAYOI_FLAG.test(cell(r, 0)); })) return null;
    var ok = 0, shaped = 0, held = [], moved = [], noHead = [], start = '', inSlip = false;
    // 金額の欄と消費税額の欄の組（借方・貸方）。消費税額が金額を超える行は、入力の誤りとして確認待ちにする
    // 金額と消費税額の符号が逆（どちらも0でない）の行も、入力の誤りとみなす
    function taxWhy(a, x) {
      if (a === '' || x === '') return '';
      var n = K.num(a), v = K.num(x);
      if (n * v < 0) return 'sign';
      return Math.abs(v) > Math.abs(n) ? 'over' : '';
    }
    var out = rows.map(function (r) {
      var flag = cell(r, 0), row = r.slice();
      row.line = r.line;
      var shape = r.length >= 25 && r.slice(25).every(function (v) { return !String(v || '').trim(); }) &&
        // 弥生の決まり：借方・貸方の金額（I・O列）はいつも数字（科目が無い側は0）、取引タイプ（T列）は0〜3。税金額（J・P列）は空でもよい
        cell(r, 8) !== '' && cell(r, 14) !== '' && numOrEmpty(cell(r, 8)) && numOrEmpty(cell(r, 14)) &&
        numOrEmpty(cell(r, 9)) && numOrEmpty(cell(r, 15)) && /^[0-3]$/.test(cell(r, 19));
      // 調整の欄（Y列）は、チェックなしなら どんな文字でもよい決まりなので、見分けには使わない
      var taxBad = shape ? (taxWhy(cell(r, 8), cell(r, 9)) || taxWhy(cell(r, 14), cell(r, 15))) : '';
      var d = cell(r, 3);
      if (flag === '2110') { start = d; inSlip = true; }
      else if ((flag === '2100' || flag === '2101') && inSlip) {
        // 弥生の決まり：複数行の伝票の2行目からは、1行目の日付が使われる。違う日付が書かれていたら知らせる
        if (d && (K.date(d) || d) !== (K.date(start) || start)) moved.push(r.line);
        d = start;
      } else if (flag === '2100' || flag === '2101') noHead.push(r.line); // 先頭（2110）が無い：その行の日付で数える
      row[3] = d;
      if (flag === '2000' || flag === '2111' || flag === '2101') { start = ''; inSlip = false; }
      // 並びが合わない行と、消費税額が金額を超える行は読まずに確認待ち。日付だけが無い・読めない行は、ほかの表と同じく「日付の読めない行」として数える
      if (shape) shaped++;
      if (!shape || taxBad) { row.yheld = true; held.push(r.line); if (taxBad) row.ytax = taxBad; }
      else if (d && K.date(d)) ok++;
      return row;
    });
    // 並びの合う行が1つも無ければ弥生の形式とみなさない（消費税額の誤りだけで全部が確認待ちの時は、弥生の形式として理由を出す）
    // 並びの合う行が1つも無ければ弥生の形式とみなさない。並びの合う行があって全部が25列以上なら、全部が確認待ちでも弥生の形式として理由と行番号を出す
    if (!ok && !(shaped && rows.every(function (r) { return r.length >= 25; }))) return null;
    var width = out.reduce(function (n, r) { return Math.max(n, r.length); }, 0), headers = [];
    for (var c = 0; c < width; c++) headers.push(YAYOI_HEADERS[c] || (c + 1) + '列目');
    var map = {};
    Object.keys(YAYOI_MAP).forEach(function (k) { map[k] = YAYOI_MAP[k]; });
    var read = Object.assign({}, t.read, { noHeader: false, yayoi: true, yayoiHeld: held, yayoiDateMoved: moved, yayoiNoHead: noHead });
    return { headers: headers, map: map, rows: out, headerRow: -1, truncated: t.truncated, read: read };
  }

  function get(raw, map, key) { return map[key] === undefined ? '' : (raw[map[key]] === undefined ? '' : raw[map[key]]); }
  function has(v) { return typeof v === 'number' && isFinite(v); }
  var RATE = { c: 0.01, r: 0.08, s: 0.10 };
  // 境目の比べ方は、税率を整数（%）にして掛け算でそろえる（小数の誤差で境目がずれない）
  var PCT = { c: 1, r: 8, s: 10 };

  /*
   * opt = { included: true|false|'auto' }
   * 戻り値: { totals: { saleR, saleS, buyR, buyS }（税抜き）, byMonth: { 'YYYY-MM': 同じ形 }（日付の読めた行だけ）,
   *          used, skipped: {理由: 件数}, from, to, months, map, ... }
   */
  function run(text, opt, mapOverride) {
    opt = opt || {};
    // 弥生の形式は、見出しを探す前に並びで見分ける（摘要に「消費税」とあっても見出しと取り違えない）
    var t = (looksYayoi(text) && readYayoi(text)) || K.table(text, FIELDS);
    var yayoi = !!t.read.yayoi;
    var map = mapOverride || t.map, taxColDropped = '';
    // 税額の列を自動で選ぶのは、見出しが消費税の額と分かる時だけ（源泉徴収税額などを取り違えない）。
    // 「消費税」「内消費税」「消費税（円）」のように見出しがそれだけの列も、税区分に使っていなければ税額の列とみなす
    // 列の決め方の順番：1 はっきりした見出し → 2 値の特徴（税率・コード・金額） → 3 決められなければ選ばずに知らせる → 4 利用者が選んだ列を優先
    var colUnsure = [];
    var hk = function (i) { return nk(t.headers[i]).replace(/[\s()（）\[\]［］「」【】]/g, ''); };
    var usedCols = function () { return Object.keys(map).map(function (k) { return map[k]; }); };
    var notTax = new RegExp(TAX_NOT.join('|'));
    // 値の種類：空（「-」「－」などの記号だけも空とみなす）・税率（10% など）・数字・文字
    var kindOf = function (v) {
      v = nk(String(v === undefined ? '' : v)).trim();
      if (!v || /^[-‐−–—―ー─]+$/.test(v)) return '';
      if (/^\d+(\.\d+)?\s*%$/.test(v)) return 'rate';
      return isFinite(K.num(v)) ? 'num' : 'text';
    };
    // 上から200行の空でない値の種類を数える
    var kinds = function (ci) {
      var k = { rate: 0, num: 0, text: 0, n: 0 };
      for (var ri = 0; ri < t.rows.length && k.n < 200; ri++) { var x = kindOf(t.rows[ri][ci]); if (x) { k[x]++; k.n++; } }
      return k;
    };
    var allNum = function (ci) { var k = kinds(ci); return k.n > 0 && k.num === k.n; };
    var allCat = function (ci) { var k = kinds(ci); return k.n > 0 && k.num === 0; };
    // 金額を表さない見出し（コード・区分・税率など）は、数字が並んでいても税額にしない
    var notAmountHead = /コード|区分|率|番号|code|no$|id$/i;
    // 見出しが「消費税額」「…円」のように額と分かる列はそのまま候補。「消費税」「内消費税」のように額か分からない見出しは、
    // 値が税区分の税率から出る額の半分〜1.5倍に収まる行が8割以上の時だけ候補にする（コードの数字を税額と取り違えない）
    var looksTax = function (c, tc) {
      if (tc === undefined || map.amount === undefined) return false;
      var n = 0, ok = 0;
      for (var ri = 0; ri < t.rows.length && n < 200; ri++) {
        var row = t.rows[ri], v = K.num(row[c]), a = K.num(row[map.amount]);
        // 空・「-」・0の行は数えない（0の行は、集計の時にその行だけ税率から計算する）
        if (!kindOf(row[c]) || !isFinite(v) || !v || !isFinite(a) || !a) continue;
        var cl = classify(row[tc], get(row, map, 'dir'), get(row, map, 'account'));
        if (cl.skip) continue;
        n++;
        // 税率から出る額 want = |a|×P/(100+P) の半分〜1.5倍：2×|v|×(100+P) が |a|×P 以上、3×|a|×P 以下
        var p = PCT[cl.rate], lhs = 2 * Math.abs(v) * (100 + p), base = Math.abs(a) * p;
        if (lhs >= base && lhs <= 3 * base) ok++;
      }
      return n > 0 && ok * 5 >= n * 4;
    };
    if (!mapOverride && !yayoi) {
      // 見出しで選んだ税額の列も、値が全部数字（空と「-」を除く）の時だけ使う
      if (map.tax !== undefined) {
        var th = hk(map.tax);
        if (!((/消費税/.test(th) && !notTax.test(th)) || /^(内|うち)?税額円?$/.test(th)) || notAmountHead.test(th) || !allNum(map.tax)) {
          taxColDropped = t.headers[map.tax];
          map = Object.assign({}, map); delete map.tax;
        }
      }
      // 見出しに「消費税」を含む残りの列は、値で振り分ける。どの値も数字でない列は税区分の候補、
      // 全部が数字で見出しがコード・区分・率でない列は税額の候補。どちらでもない列や、候補が2つ以上の時は選ばない
      var cand = [];
      for (var ci = 0; ci < t.headers.length; ci++) {
        if (usedCols().indexOf(ci) === -1 && /消費税/.test(hk(ci)) && !notTax.test(hk(ci)) && kinds(ci).n > 0) cand.push(ci);
      }
      var catC = cand.filter(allCat);
      var taxC = cand.filter(function (c) {
        return allNum(c) && !notAmountHead.test(hk(c)) && (/額|円$/.test(hk(c)) || looksTax(c, map.taxCat !== undefined ? map.taxCat : catC.length === 1 ? catC[0] : undefined));
      });
      var odd = cand.filter(function (c) { return catC.indexOf(c) === -1 && taxC.indexOf(c) === -1; });
      if (map.taxCat === undefined) {
        if (catC.length === 1) map = Object.assign({}, map, { taxCat: catC[0] });
        else if (catC.length > 1) colUnsure.push('税区分');
      }
      if (map.tax === undefined) {
        if (taxC.length === 1) { map = Object.assign({}, map, { tax: taxC[0] }); taxColDropped = ''; }
        else if (taxC.length > 1) colUnsure.push('税額');
      }
      // 値の種類が混ざっていて決められなかった列（税額の列に文字が混ざるなど）は、使わなかった事を知らせる
      if (!taxColDropped && odd.length) taxColDropped = t.headers[odd[0]];
    }
    // 手で選んだ税額の列の見出しが、消費税ではない税の名前を含む時は知らせる（計算はそのまま）
    var taxColSuspect = mapOverride && map.tax !== undefined && t.headers[map.tax] !== undefined &&
      new RegExp(TAX_NOT.join('|')).test(nk(t.headers[map.tax])) ? t.headers[map.tax] : '';
    // 税率から計算し直す（書かれた税額を使わない）。弥生の形式では税額の列を画面で外せないので、この選択で切り替える
    var fromRate = !!opt.taxFromRate;
    var amountHead = map.amount === undefined ? '' : nk(t.headers[map.amount]);
    var journal = map.debitCat !== undefined || map.creditCat !== undefined;
    var cats = t.rows.map(function (r) { return journal ? get(r, map, 'debitCat') + ' ' + get(r, map, 'creditCat') : get(r, map, 'taxCat'); });
    // 弥生の形式の金額は、決まりで税込み（外税・別記の税額は税金額の列）
    // 金額の列の見出しに「税抜」「税込」があれば、それに従う
    var included = opt.included === undefined || opt.included === 'auto'
      ? (yayoi || (/税抜|本体/.test(amountHead) ? false : /税込/.test(amountHead) ? true : guessIncluded(cats)))
      : !!opt.included;

    // 使っていない列で、税額らしい列（見出しに「消費税」か「税額」・値が全部数字・コードや区分でない）。
    // 税区分が決まっていれば、額か分からない見出しは税率から出る額と照らす。決まっていなければ照らせないので候補に残す
    function taxLeft() {
      var used = Object.keys(map).map(function (k) { return map[k]; });
      var out = [];
      for (var ci = 0; ci < t.headers.length; ci++) {
        var h = hk(ci);
        if (used.indexOf(ci) !== -1 || !(/消費税/.test(h) || /^(内|うち)?税額円?$/.test(h)) || notTax.test(h) || notAmountHead.test(h) || !allNum(ci)) continue;
        if (/額|円$/.test(h) || map.taxCat === undefined || looksTax(ci, map.taxCat)) out.push(ci);
      }
      return out;
    }
    // まだ決まっていない列（税区分が無い・自動で決められなかった列）。決まるまで結果は仮の集計
    var unresolved = [], noCatSide = [];
    if (!journal && map.taxCat === undefined) unresolved.push('税区分');
    // 税額の列は、列を選び直すたびに今の当てはめから判定し直す（前の状態を持ち越さない）。
    // 金額が税込みで、税額の列も「税率から計算し直す」も選ばれておらず、使っていない列に税額らしい列が残っている間は仮の集計
    if (!journal && !yayoi && included && map.tax === undefined && !fromRate && taxLeft().length) unresolved.push('税額');
    // 金額の列が無い時も仮の集計（0円で試算を上書きしない）
    if (!journal) { if (map.amount === undefined) unresolved.push('金額'); }
    else {
      // 仕訳の形は、借方と貸方を分けて確かめる。集計する行がある側に金額の列が無いと、その側の売上や仕入れが丸ごと抜ける
      var needD = false, needC = false;
      for (var ji = 0; ji < t.rows.length && !(needD && needC); ji++) {
        var jr = t.rows[ji];
        if (!needD && map.debitCat !== undefined && !classify(get(jr, map, 'debitCat'), '', get(jr, map, 'debitAccount')).skip) needD = true;
        if (!needC && map.creditCat !== undefined && !classify(get(jr, map, 'creditCat'), '', get(jr, map, 'creditAccount')).skip) needC = true;
      }
      // 元の表に借方・貸方の税区分があるのに、片方を外した時も決まっていない扱い（片側だけの表は止めない）
      if (t.map.debitCat !== undefined && map.debitCat === undefined) unresolved.push('借方の税区分');
      if (t.map.creditCat !== undefined && map.creditCat === undefined) unresolved.push('貸方の税区分');
      // 片方の税区分の列が最初から無い時は、その側の勘定科目を見る。売上・仕入れ・経費らしい科目があれば、課税かどうか分からないので確かめを求める
      // （現金・預金・売掛金などの側は今までどおり止めない。税率は推し量らない）
      var plWord = /売上|仕入|収入|収益|費|料|代|損|購入/, bsWord = /売掛|買掛|未払|未収|前払|前受|預|現金|借入|貸付|事業主|仮[払受]|立替|源泉/;
      // 「売上」「仕入」を含む科目は、「現金売上」「仕入高（買掛）」のように資産・負債の言葉が付いていても売上・仕入れとみなす
      var looksPL = function (acct, amt) { acct = nk(acct); return !!acct && (/売上|仕入/.test(acct) || (plWord.test(acct) && !bsWord.test(acct))) && (amt === null || (has(K.num(amt)) && K.num(amt) !== 0)); };
      // 勘定科目と金額の列は、選び直しで外されても、元の表で見つかった列で確かめる（外しただけで確かめが消えない）
      var keep = function (k) { return map[k] !== undefined ? map[k] : t.map[k]; };
      ['debit', 'credit'].forEach(function (sd) {
        var label = sd === 'debit' ? '借方の税区分' : '貸方の税区分';
        var ac = keep(sd + 'Account'), am = keep(sd + 'Amount');
        if (map[sd + 'Cat'] !== undefined || t.map[sd + 'Cat'] !== undefined || ac === undefined) return;
        for (var pi = 0; pi < t.rows.length; pi++) {
          var pr = t.rows[pi];
          if (looksPL(pr[ac], am === undefined ? null : pr[am])) { unresolved.push(label); noCatSide.push(label); return; }
        }
      });
      if (needD && map.debitAmount === undefined) unresolved.push('借方の金額');
      if (needC && map.creditAmount === undefined) unresolved.push('貸方の金額');
    }
    var totals = { saleR: 0, saleS: 0, buyR: 0, buyS: 0 };
    var counts = { saleR: 0, saleS: 0, buyR: 0, buyS: 0 };
    var byMonth = {}, rowYm = '', rowLine = 0, cut = 0, rateOdd = {}, taxOdd = [], taxOddCount = 0, lastOdd = -1;
    function noteOdd() { if (rowLine === lastOdd) return; lastOdd = rowLine; taxOddCount++; if (taxOdd.length < 1000) taxOdd.push(rowLine); }
    var skipped = {}, used = 0, from = '', to = '', dateIssues = {}, undated = 0, undatedLines = [];
    function skip(reason) { skipped[reason] = (skipped[reason] || 0) + 1; }
    function add(c, amount, taxV, sign) {
      if (!has(amount)) { skip('金額が読めない'); return false; }
      // 金額を決める：書かれた税額があれば、それを引く（返品などマイナスの行は、マイナスの税額をそのまま）。
      // 税額が空か0の時、税額が金額より大きいか符号が逆の時だけ、税区分の税率で割り戻す。
      if (fromRate) taxV = NaN;
      var ex = amount, wrote = included && has(taxV) && taxV !== 0;
      if (included) {
        var usable = wrote && taxV * amount > 0 && Math.abs(taxV) <= Math.abs(amount);
        ex = usable ? amount - taxV : amount / (1 + RATE[c.rate]);
        // 気づく：書かれた税額が、税率から出る額と5%（少なくとも2円）より離れている行は知らせるだけ（金額は変えない）。
        // 「税率から計算し直す」（opt.taxFromRate）を選べば、税率から計算し直せる
        if (wrote) {
          // 税率から出る額との差が5%（少なくとも2円）より大きいか：|税額×(100+P) − 金額×P|×20 と max(40×(100+P), |金額×P|) を比べる
          var p2 = PCT[c.rate], diff20 = Math.abs(taxV * (100 + p2) - amount * p2) * 20, lim20 = Math.max(40 * (100 + p2), Math.abs(amount * p2));
          if (!usable || diff20 > lim20) noteOdd();
        }
      }
      var k = c.side + (c.rate === 's' ? 'S' : 'R');
      totals[k] += ex * sign;
      counts[k]++;
      if (c.rate === 'c') cut++;
      // 食料品の行の税率が、その月のふつうの税率（令和9年4月〜令和11年3月は1%、ほかは8%）と違う月を覚える
      if (rowYm && c.rate !== 's') {
        var yv = Number(rowYm.slice(0, 4)) * 100 + Number(rowYm.slice(5, 7));
        if ((c.rate === 'c') !== (yv >= 202704 && yv <= 202903)) rateOdd[rowYm] = (rateOdd[rowYm] || 0) + 1;
      }
      // 月ごと（前年とくらべる見通しに使う）。日付の読めない行は入れない
      if (rowYm) {
        var b = byMonth[rowYm] || (byMonth[rowYm] = { saleR: 0, saleS: 0, buyR: 0, buyS: 0 });
        b[k] += ex * sign;
      }
      return true;
    }

    t.rows.forEach(function (raw, i) {
      // 列の数が見出しと合わず、どの数字がどの列か決まらない行（確認待ち）は集めない
      if (raw.held) { skip('確認待ち（列の数が見出しと合わない）'); return; }
      if (raw.yheld) { skip(raw.ytax === 'sign' ? '確認待ち（金額と消費税額のプラス・マイナスが合わない）' : raw.ytax ? '確認待ち（消費税額が金額より大きい）' : '確認待ち（弥生の形式の並びと合わない）'); return; }
      var ok = false;
      rowLine = raw.line || t.headerRow + i + 2;
      var d0 = K.date(get(raw, map, 'date'));
      rowYm = d0 ? d0.slice(0, 7) : '';
      if (journal) {
        var dc = classify(get(raw, map, 'debitCat'), '', get(raw, map, 'debitAccount'));
        var cc = classify(get(raw, map, 'creditCat'), '', get(raw, map, 'creditAccount'));
        // 借方の売上は返品・値引き、貸方の仕入れは仕入れの返品
        if (!dc.skip) ok = add(dc, K.num(get(raw, map, 'debitAmount')), K.num(get(raw, map, 'debitTax')), dc.side === 'sale' ? -1 : 1) || ok;
        if (!cc.skip) ok = add(cc, K.num(get(raw, map, 'creditAmount')), K.num(get(raw, map, 'creditTax')), cc.side === 'buy' ? -1 : 1) || ok;
        if (dc.skip && cc.skip) skip(get(raw, map, 'debitCat') || get(raw, map, 'creditCat') ? dc.skip : '税区分が空');
      } else {
        var c = classify(get(raw, map, 'taxCat'), get(raw, map, 'dir'), get(raw, map, 'account'));
        if (c.skip) skip(c.skip);
        else ok = add(c, K.num(get(raw, map, 'amount')), K.num(get(raw, map, 'tax')), c.back ? -1 : 1);
      }
      if (ok) {
        used++;
        var dv = get(raw, map, 'date'), d = K.date(dv);
        if (d) { if (!from || d < from) from = d; if (!to || d > to) to = d; }
        else {
          var why = K.dateIssue(dv); if (why) dateIssues[why] = (dateIssues[why] || 0) + 1;
          // 日付の列があるのに読めない行。この行の時期が分からないので、期間を1年分に直す計算はしない
          if (map.date !== undefined) { undated++; if (undatedLines.length < 10) undatedLines.push(raw.line || t.headerRow + i + 2); }
        }
      }
    });
    var months = 0;
    if (from && to) months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    Object.keys(totals).forEach(function (k) { totals[k] = Math.round(totals[k]); });
    Object.keys(byMonth).forEach(function (ym) { Object.keys(byMonth[ym]).forEach(function (k) { byMonth[ym][k] = Math.round(byMonth[ym][k]); }); });
    return { headers: t.headers, map: map, journal: journal, included: included, totals: totals, byMonth: byMonth, counts: counts, used: used, rows: t.rows.length, skipped: skipped, from: from, to: to, months: months, truncated: t.truncated, read: t.read, dateIssues: dateIssues, undated: undated, undatedLines: undatedLines, cut: cut, rateOdd: rateOdd, taxOdd: taxOdd, taxOddCount: taxOddCount, taxColDropped: taxColDropped, taxColSuspect: taxColSuspect, taxFromRate: fromRate, colUnsure: colUnsure, unresolved: unresolved, noCatSide: noCatSide };
  }

  /*
   * 試算の画面に入れる値（1年分・税抜き）。
   * where10 = 'eatIn'（10%の売上を店内飲食に）か 'otherSales'。scale = 12か月に直す倍率
   */
  // 1年分に直せるか。日付の読めない行が残っている間は、期間が分からないので直さない
  function canScale(res) { return res.months > 0 && res.months < 12 && !res.undated; }
  function toForm(res, where10, scale) {
    var m = canScale(res) ? scale || 1 : 1, t = res.totals;
    var out = { eatIn: 0, foodSales: Math.max(0, Math.round(t.saleR * m)), otherSales: 0, foodBuy: Math.max(0, Math.round(t.buyR * m)), otherBuy: Math.max(0, Math.round(t.buyS * m)) };
    out[where10 === 'otherSales' ? 'otherSales' : 'eatIn'] = Math.max(0, Math.round(t.saleS * m));
    return out;
  }

  var SAMPLE = '日付,収支区分,勘定科目,税区分,金額\r\n' +
    '2026/04/01,収入,売上高,課税売上10%,1100000\r\n' +
    '2026/04/01,収入,売上高,課税売上8%（軽）,216000\r\n' +
    '2026/04/03,支出,仕入高,課対仕入8%（軽）,432000\r\n' +
    '2026/04/05,支出,消耗品費,課対仕入10%,55000\r\n' +
    '2026/04/25,支出,地代家賃,課対仕入10%,220000\r\n' +
    '2026/04/25,支出,給料手当,対象外,600000\r\n' +
    '2026/04/28,支出,租税公課,対象外,30000\r\n';

  var AI_PROMPT = 'これから貼る表（会計ソフトや家計簿・レジから出した明細）を、次の列だけのCSVに変換してください。\n' +
    '列：日付,収支区分,勘定科目,税区分,金額\n' +
    '・1行目は上の列名のまま。1行に1取引。\n' +
    '・日付は 2026/04/01 の形。\n' +
    '・収支区分は「収入」か「支出」。\n' +
    '・税区分は「課税売上10%」「課税売上8%（軽）」「課対仕入10%」「課対仕入8%（軽）」「対象外」のどれか。\n' +
    '　食料品（お酒を除く）の売り買いは8%（軽）、店内での飲食・お酒・家賃などは10%、給料・税金・保険は対象外。\n' +
    '　令和9年4月から令和11年3月までの食料品で、明細に1%と書かれている物は「課税売上1%（軽）」「課対仕入1%（軽）」。\n' +
    '・金額は税込みの円（数字だけ）。\n' +
    '・名前・口座番号などの個人情報は入れないでください。説明の文章は付けず、CSVだけを出してください。';

  // 集計の結果を外へ渡してよいか（試算・月ごとの見通し・AI の答えの比較とリンク）。ここ1か所で決める
  function isFinal(res) { return !!res && !(res.unresolved && res.unresolved.length) && res.used > 0; }

  return { isFinal: isFinal, FIELDS: FIELDS, classify: classify, guessIncluded: guessIncluded, run: run, canScale: canScale, toForm: toForm, SAMPLE: SAMPLE, AI_PROMPT: AI_PROMPT };
});
