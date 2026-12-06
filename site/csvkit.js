/*
 * CSV 読み込みの道具（3サイト共通・画面に依存しない）
 *
 * ファイルはブラウザの中だけで読む。サーバーにもAIにも送らない。
 * 輸入利益チェッカー・消費税1%チェッカー・免税チェッカーで同じファイルを使う
 * （直す時は3つのリポジトリをそろえる）。
 *
 *   decode(bytes)            UTF-8・Shift_JIS（Excel の既定）・EUC-JP を見分けて文字にする
 *   parse(text)              CSV・タブ区切りを行の配列にする（"..." の中の改行・カンマも読む）
 *   findHeader(rows, fields) 見出しの行を探す（上に題名の行があっても飛ばす）
 *   guess(headers, fields)   見出しの言葉から「どの列が何か」を当てる
 *   num(s) / date(s)         「¥1,200」「1,200円」「1.5万」「2026/11/1」「令和8年11月1日」などを読む
 *   dateIssue(s)             読めない日付の理由（'ambiguous'＝月と日の順が分からない など）
 *   table(text, fields)      上の一式。囲まれていない「1,000」で列がずれた行も直す
 *   setWide(on, rows) / limits()  読み込める大きさの上限（ふだんの上限と、広い上限）
 *   toCsv(rows)              結果を CSV の文字にする（Excel で文字化けしないよう BOM は呼ぶ側で付ける）
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CsvKit = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 読み込める大きさ。端末の中で読むので、大きすぎると画面が固まる。
  // 広い上限は、パソコンとスマホのブラウザで実際に読ませて、固まらなかった所まで（2026-12 に計測）。
  var SMALL = { rows: 5000, bytes: 5 * 1024 * 1024 };
  var WIDE = { rows: 100000, bytes: 30 * 1024 * 1024 };
  var cur = SMALL;
  var api = {};

  // rows を渡すと、広い上限の行数をそれより小さくできる（1行ごとの計算が重い画面のため）
  function wideFor(rows) { return { rows: rows > 0 ? Math.min(Math.floor(rows), WIDE.rows) : WIDE.rows, bytes: WIDE.bytes }; }
  function setWide(on, rows) {
    cur = on ? wideFor(rows) : SMALL;
    api.MAX_ROWS = cur.rows;
    api.MAX_BYTES = cur.bytes;
    return limits();
  }
  function limits() { return { rows: cur.rows, bytes: cur.bytes, wide: cur !== SMALL }; }

  // 日本語らしさの点数（ひらがな・カタカナ・漢字は＋、半角カナと置き換え文字は－）
  function jpScore(t) {
    var good = (t.match(/[぀-ヿ一-鿿]/g) || []).length;
    var bad = (t.match(/[｡-ﾟ�]/g) || []).length;
    return good - bad * 3;
  }
  function tryDecode(name, u8) {
    try { return new TextDecoder(name, { fatal: true }).decode(u8); } catch (e) { return null; }
  }

  function decode(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
      return { text: new TextDecoder('utf-8').decode(u8.subarray(3)), encoding: 'UTF-8' };
    }
    if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
      return { text: new TextDecoder('utf-16le').decode(u8.subarray(2)), encoding: 'UTF-16' };
    }
    var utf8 = tryDecode('utf-8', u8);
    if (utf8 !== null) return { text: utf8, encoding: 'UTF-8' };
    // UTF-8 でなければ、Shift_JIS と EUC-JP の両方で読んでみて、日本語らしい方を選ぶ
    var sample = u8.subarray(0, Math.min(u8.length, 65536));
    var cands = [['shift_jis', 'Shift_JIS'], ['euc-jp', 'EUC-JP']].map(function (c) {
      var t = tryDecode(c[0], sample);
      return { name: c[0], label: c[1], score: t === null ? -Infinity : jpScore(t) };
    });
    var best = cands[1].score > cands[0].score ? cands[1] : cands[0];
    try {
      return { text: new TextDecoder(best.name).decode(u8), encoding: best.label };
    } catch (e2) {
      return { text: new TextDecoder('utf-8').decode(u8), encoding: 'UTF-8' };
    }
  }

  // 区切り文字: 最初の数行で、カンマ・タブ・セミコロンのどれが一番多いか
  function sniff(text) {
    var head = String(text || '').split(/\r\n|\n|\r/).slice(0, 5).join('\n');
    var best = ',', bestN = 0;
    [',', '\t', ';'].forEach(function (d) {
      var n = head.split(d).length - 1;
      if (n > bestN) { best = d; bestN = n; }
    });
    return best;
  }

  // 行に印を付ける（数えたり比べたりする時に邪魔をしないよう、見えない印にする）
  function mark(r, k, v) { Object.defineProperty(r, k, { value: v, enumerable: false, configurable: true, writable: true }); return r; }

  // 戻り値: 行の配列。各行には見えない印が2つ付く。
  //   row.q＝"" で囲まれていたセル（true/false の配列）、row.line＝元のファイルの何行目から始まる行か（1から・空の行も数える）
  // 空の行は数えずに読み進める（空の行が多くても、中身のある行を上限まで読む）
  function parse(text, delim) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var d = delim || sniff(text);
    var rows = [], row = [], qs = [], cell = '', cq = false, q = false, i = 0, c;
    var line = 1, start = 1, filled = 0, keep = true;
    function endCell() { row.push(cell); qs.push(cq); cell = ''; cq = false; }
    function endRow() {
      var r = mark(row, 'q', qs);
      mark(r, 'line', start);
      if (r.some(function (v) { return v.trim() !== ''; })) { if (keep) rows.push(r); filled++; }
      row = []; qs = [];
    }
    while (i < text.length) {
      c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
          q = false; i++; continue;
        }
        if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++; // 改行が CR だけのファイルも数える
        cell += c; i++; continue;
      }
      if (c === '"' && cell === '') { q = true; cq = true; i++; continue; }
      if (c === d) { endCell(); i++; continue; }
      if (c === '\r' || c === '\n') {
        endCell(); endRow();
        if (c === '\r' && text[i + 1] === '\n') i++;
        i++; line++; start = line;
        // 上限を超えたら、それより後の行はしまわずに数だけ数える（残りの行数を知らせるため）
        if (filled > cur.rows + 50) keep = false;
        continue;
      }
      cell += c; i++;
    }
    if (cell !== '' || row.length) { endCell(); endRow(); }
    // 前後の空白を落とす。rows.total＝中身のある行の数（しまわなかった行も含む・見えない印）
    return mark(rows.map(function (r) { return mark(mark(r.map(function (s) { return s.trim(); }), 'q', r.q), 'line', r.line); }), 'total', filled);
  }

  // 見出しの言葉をそろえる（全角→半角、大文字→小文字、空白・記号を落とす）
  function norm(s) {
    s = String(s || '');
    if (s.normalize) s = s.normalize('NFKC');
    return s.toLowerCase().replace(/[\s_\-・:：/／|()（）\[\]［］「」【】<>＜＞"'`]/g, '');
  }

  /*
   * fields = [{ key: 'qty', words: ['数量', '個数', 'qty'], not: ['単位'] }, ...]
   * 見出しが言葉と同じなら 3 点、言葉を含むなら 2 点（長い言葉ほど少し上）。
   * not の言葉を含む見出しは選ばない。1つの列は1つの項目にだけ使う。
   * 戻り値: { qty: 2, price: 5, ... }（列の番号。見つからない項目は入れない）
   */
  function guess(headers, fields) {
    var hs = headers.map(norm);
    var cands = [];
    fields.forEach(function (f, fi) {
      hs.forEach(function (h, ci) {
        if (!h) return;
        if ((f.not || []).some(function (w) { return h.indexOf(norm(w)) !== -1; })) return;
        var best = 0;
        (f.words || []).forEach(function (w, wi) {
          var nw = norm(w);
          if (!nw) return;
          var s = 0;
          if (h === nw) s = 3;
          else if (h.indexOf(nw) !== -1) s = 2 + Math.min(nw.length, 8) / 100;
          if (s) s -= wi / 1000; // 先に書いた言葉を少し優先
          if (s > best) best = s;
        });
        if (best) cands.push({ key: f.key, col: ci, score: best, order: fi });
      });
    });
    cands.sort(function (a, b) { return b.score - a.score || a.order - b.order || a.col - b.col; });
    var map = {}, used = {};
    cands.forEach(function (c) {
      if (map[c.key] !== undefined || used[c.col]) return;
      map[c.key] = c.col; used[c.col] = true;
    });
    return map;
  }

  // 上から10行のうち、項目の言葉に一番多く当たる行を見出しとみなす（無ければ1行目）
  function headerScan(rows, fields) {
    var best = 0, bestN = -1;
    for (var i = 0; i < Math.min(rows.length, 10); i++) {
      var n = Object.keys(guess(rows[i], fields)).length;
      if (n > bestN) { best = i; bestN = n; }
    }
    return { row: best, hits: Math.max(bestN, 0) };
  }
  function findHeader(rows, fields) { return headerScan(rows, fields).row; }

  // 「1.5万」「3億2000万」「2千」を数にする（中は半角の数字と小数点だけ）
  function kanjiUnits(s) {
    var m = /^(?:(\d*\.?\d+)億)?(?:(\d*\.?\d+)万)?(?:(\d*\.?\d+)千)?(\d*\.?\d+)?$/.exec(s);
    if (!m || !(m[1] || m[2] || m[3])) return NaN;
    return (Number(m[1] || 0) * 1e8) + (Number(m[2] || 0) * 1e4) + (Number(m[3] || 0) * 1e3) + Number(m[4] || 0);
  }

  function num(s) {
    if (typeof s === 'number') return isFinite(s) ? s : NaN;
    s = String(s === undefined || s === null ? '' : s);
    if (s.normalize) s = s.normalize('NFKC');
    s = s.trim();
    if (!s) return NaN;
    // 数字の入らない かっこ書き（「(税込)」「（参考）」）と、税込・税抜などの言葉は読み飛ばす
    s = s.replace(/[(（][^0-9()（）]*[)）]/g, '').replace(/税込み?|税抜き?|税別|内税|外税/g, '').trim();
    if (!s) return NaN;
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    if (/^[△▲]/.test(s)) { neg = true; s = s.slice(1); }
    s = s.replace(/[¥\\$€£\s円元%]|ドル|ウォン|ユーロ|ポンド|jpy|usd|cny|rmb|krw|eur/gi, '');
    if (/^[-−]/.test(s)) { neg = !neg; s = s.slice(1); }
    if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); // 1.234,5（ヨーロッパの書き方）
    else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.'); // 12,5（小数点がカンマ）
    else s = s.replace(/,/g, '');
    var v;
    if (/[億万千]/.test(s)) v = kanjiUnits(s);
    else v = /^\d*\.?\d+$/.test(s) ? Number(s) : NaN;
    if (!isFinite(v)) return NaN;
    return neg ? -v : v;
  }

  var ERA = { '令和': 2018, 'r': 2018, '平成': 1988, 'h': 1988 };
  function iso(y, m, d) {
    y = Number(y); m = Number(m); d = Number(d);
    var t = new Date(Date.UTC(y, m - 1, d));
    if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
    return t.toISOString().slice(0, 10);
  }
  function dclean(s) {
    s = String(s === undefined || s === null ? '' : s);
    if (s.normalize) s = s.normalize('NFKC');
    return s.trim().toLowerCase();
  }
  // 戻り値: 'YYYY-MM-DD'、読めなければ ''。月と日の順が決まらない日付（4/1/2026 など）は当てずに '' を返す
  function date(s) {
    s = dclean(s);
    var m;
    if ((m = /^(\d{4})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?(?=$|[\st])/.exec(s))) return iso(m[1], m[2], m[3]);
    if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return iso(m[1], m[2], m[3]);
    if ((m = /^(令和|平成|r|h)\s*(\d{1,2}|元)[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})日?(?=$|[\st])/.exec(s))) {
      return iso(ERA[m[1]] + (m[2] === '元' ? 1 : Number(m[2])), m[3], m[4]);
    }
    // 日/月/年 か 月/日/年（年が後ろ・4けた）。片方が13以上なら順が決まる
    if ((m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(\D|$)/.exec(s))) {
      var a = Number(m[1]), b = Number(m[2]);
      if (a > 12 && b <= 12) return iso(m[3], b, a);
      if (b > 12 && a <= 12) return iso(m[3], a, b);
      if (a === b) return iso(m[3], a, b);
      return '';
    }
    // Excel の日付の通し番号（46113 など）。日付の列にだけ使うので、5けたの数は日付と読む
    if ((m = /^(\d{5})(\.\d+)?$/.exec(s))) {
      var n = Number(m[1]);
      if (n >= 20000 && n <= 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
    }
    return '';
  }
  // 読めなかった日付の理由。'ambiguous'＝月と日の順が分からない、'shortYear'＝年が2けた、'unknown'＝そのほか、''＝読める・空
  function dateIssue(s) {
    var t = dclean(s);
    if (!t || date(t)) return '';
    if (/^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}(\D|$)/.test(t)) return 'ambiguous';
    if (/^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{1,2}(\D|$)/.test(t)) return 'shortYear';
    return 'unknown';
  }

  function cell(v) {
    v = v === undefined || v === null ? '' : String(v);
    // 表計算ソフトで式として動かないように、= + - @ で始まる文字は ' を付ける（数字は除く）
    if (/^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v)) v = "'" + v;
    return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function toCsv(rows) {
    return rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n') + '\r\n';
  }

  /*
   * カンマ区切りで「1,000」が "" で囲まれていないと、1 と 000 の2つに分かれて列がずれる。
   * 見出しより列が多い行だけ、「1〜3けたの数」＋「ちょうど3けたの数」の並びをつなぎ直す。
   * "" で囲まれたセルはつながない。つなぎ方を全部試し、見出しと同じ数になる読み方が
   * ちょうど1つの時だけ直す（2つ以上あれば、どれが正しいか分からないので直さない＝null）。
   */
  var LEFT_NUM = /^[(（\-−△▲¥$￥]*\d{1,3}(,\d{3})*$/;
  var RIGHT_NUM = /^\d{3}(\.\d+)?(円|元|[)）])*$/;
  function joinThousands(row, want) {
    if (row.length <= want) return null;
    var found = {}, first = null, n = 0, steps = 0;
    function go(r, q, i) {
      if (n > 1 || ++steps > 5000) return;
      if (r.length === want) {
        var key = r.join('\u0001');
        if (!found[key]) { found[key] = true; n++; first = r; }
        return;
      }
      if (i >= r.length - 1) return;
      go(r, q, i + 1);
      if (!q[i] && !q[i + 1] && LEFT_NUM.test(r[i]) && RIGHT_NUM.test(r[i + 1])) {
        var r2 = r.slice(), q2 = q.slice();
        r2.splice(i, 2, r[i] + ',' + r[i + 1]);
        q2.splice(i, 2, false);
        go(r2, q2, i);
      }
    }
    go(row.slice(), (row.q || []).slice(), 0);
    return n === 1 && steps <= 5000 ? first : null;
  }

  function hasValue(r) { return r.some(function (s) { return isFinite(num(s)) || date(s); }); }

  /*
   * 表を読む一式: 見出しの行を探し、列を当て、データの行を返す。
   * 戻り値: { headers, map, rows, headerRow, truncated, read }
   *   read = { noHeader, subHeader, joined, ragged }（読み方で気をつけた所。画面の知らせに使う）
   *   noHeader＝見出しの行が見つからず、1行目から中身として読んだ（headerRow は -1）
   *   subHeader＝見出しが2行あったので、下の行の言葉も見出しに足した
   *   joined＝囲まれていない「1,000」をつなぎ直した行の数、ragged＝それでも列の数が合わない行の数
   *   held＝ragged と同じ行の、元のファイルの行番号（はじめの10件・空の行も数える）。この行は rows に残すが、
   *   row.held（見えない印）が付く。計算では使わず「確認待ち」として見せる
   *   rest＝上限を超えて読み込まなかった行の数（空の行は数えない）
   *   各行の row.line（見えない印）は元のファイルの行番号。画面の「◯行目」はこれを使う
   */
  function table(text, fields) {
    var read = { noHeader: false, subHeader: false, joined: 0, ragged: 0, held: [] };
    var all = parse(text);
    if (!all.length) return { headers: [], map: {}, rows: [], headerRow: 0, truncated: false, read: read };
    var scan = headerScan(all, fields);
    var h = scan.row, headers, body;
    if (scan.hits === 0) {
      // 見出しらしい行が無い: 1行目から中身として読み、列は画面で選んでもらう
      read.noHeader = true;
      var width = all.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
      headers = [];
      for (var c = 0; c < width; c++) headers.push((c + 1) + '列目');
      h = -1;
      body = all;
    } else {
      headers = all[h].slice();
      body = all.slice(h + 1);
      // 見出しが2行（例: 上に「金額」、下に「税込」「税抜」）。数も日付も無い行が見出しのすぐ下にあれば見出しに足す
      var k = 0;
      while (k < 2 && body.length && !hasValue(body[0])) {
        var sub = body[0], merged = headers.map(function (top, ci) { return (top || '') + (sub[ci] || ''); });
        for (var x = headers.length; x < sub.length; x++) merged.push(sub[x]);
        if (Object.keys(guess(merged, fields)).length >= Object.keys(guess(headers, fields)).length) headers = merged;
        body = body.slice(1); h++; k++; read.subHeader = true;
      }
    }
    var want = headers.length;
    if (!read.noHeader && sniff(text) === ',') {
      body = body.map(function (r, bi) {
        if (r.length <= want) return r;
        var extra = r.slice(want);
        if (extra.every(function (v) { return v === ''; })) return mark(r.slice(0, want), 'line', r.line); // 行の終わりの余分なカンマ
        // "" で囲んだセルがある行は、書き出した側が囲み方を守っている。囲まれていない所をつなぐと別の列を混ぜるので、つながない
        var j = r.q && r.q.some(Boolean) ? null : joinThousands(r, want);
        if (j) { read.joined++; return mark(j, 'line', r.line); }
        read.ragged++;
        if (bi < cur.rows && read.held.length < 10) read.held.push(r.line);
        return mark(mark(r.slice(), 'held', true), 'line', r.line);
      });
    }
    var truncated = body.length > cur.rows;
    // 読み込まなかった行の数（空の行は数えない）
    if (truncated) read.rest = Math.max(0, all.total - (all.length - body.length) - cur.rows);
    return { headers: headers, map: read.noHeader ? {} : guess(headers, fields), rows: body.slice(0, cur.rows), headerRow: h, truncated: truncated, read: read };
  }

  api.MAX_BYTES = cur.bytes;
  api.MAX_ROWS = cur.rows;
  api.SMALL = SMALL;
  api.WIDE = WIDE;
  api.setWide = setWide;
  api.wideFor = wideFor;
  api.limits = limits;
  api.decode = decode;
  api.parse = parse;
  api.sniff = sniff;
  api.norm = norm;
  api.guess = guess;
  api.findHeader = findHeader;
  api.num = num;
  api.date = date;
  api.dateIssue = dateIssue;
  api.toCsv = toCsv;
  api.table = table;
  return api;
});
