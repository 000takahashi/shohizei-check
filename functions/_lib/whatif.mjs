// 「ここが変わったら、どうなるか」を、同じ計算で並べる（AI 向けの道具の共通部品）。
// 3つのチェッカー（輸入利益・消費税・免税）で同じ形にしてある。直す時はそろえる。
// 計算は各サイトの道具の run をそのまま呼ぶだけ。数字を作り変えない。入力も結果も保存しない。

export const MAX_VALUES = 15;
export const DEFAULT_CHANGE_PCT = [-20, -10, -5, 5, 10, 20];

/** 道具の入力に足す3つの欄。fields は動かしてよい欄の名前。 */
export function whatIfProps(fields) {
  return {
    vary: { type: 'string', enum: fields, description: 'The one input to vary. Other inputs stay as given.' },
    values: {
      type: 'array', items: { type: 'number' }, maxItems: MAX_VALUES,
      description: `Values to try for the varied input (up to ${MAX_VALUES}). Over GET, a comma-separated list. Use either values or changePct.`,
    },
    changePct: {
      type: 'array', items: { type: 'number' }, maxItems: MAX_VALUES,
      description: `Percent changes from the current value to try, e.g. [-10, -5, 5, 10]. Default ${JSON.stringify(DEFAULT_CHANGE_PCT)} when neither values nor changePct is given.`,
    },
  };
}

function list(v) {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v === 'string') v = v.split(',').map((s) => s.trim()).filter(Boolean).map(Number);
  if (!Array.isArray(v)) return null;
  return v;
}

/**
 * opts = { run(args) → 道具の答え, pick(答え) → 比べる数字だけ, base(args, 答え) → 動かす欄の今の値, min?: 欄ごとの下限, round?: 欄ごとの丸め }
 * 答え: { vary, baseValue, baseline, rows: [{ value, changePct, ...pick, openInBrowser }], openInBrowser }
 */
export function runWhatIf(a, opts) {
  const { vary, values, changePct, ...base } = a;
  const problems = [];
  const vs = list(values);
  const cs = list(changePct);
  if (!vary) problems.push({ field: 'vary', message: 'vary (the input to change) is required.' });
  if (vs === null) problems.push({ field: 'values', message: 'values must be an array of numbers.' });
  if (cs === null) problems.push({ field: 'changePct', message: 'changePct must be an array of numbers.' });
  if (vs && cs) problems.push({ field: 'values', message: 'Use either values or changePct, not both.' });
  for (const [field, arr] of [['values', vs], ['changePct', cs]]) {
    if (!arr) continue;
    if (arr.length === 0) problems.push({ field, message: `${field} must not be empty.` });
    if (arr.length > MAX_VALUES) problems.push({ field, message: `${field} can have up to ${MAX_VALUES} entries.` });
    if (arr.some((x) => typeof x !== 'number' || !Number.isFinite(x))) problems.push({ field, message: `${field} must contain numbers only.` });
  }
  if (cs && cs.some((p) => p <= -100)) problems.push({ field: 'changePct', message: 'changePct must be more than -100.' });
  if (problems.length) return { error: 'invalid_input', code: 'invalid_input', details: problems.map((p) => p.message), problems };

  const baseline = opts.run(base);
  if (baseline && baseline.error) return baseline;
  const x0 = opts.base(base, baseline);
  const round = (opts.round && opts.round[vary]) || ((x) => Math.round(x * 100) / 100);
  const min = opts.min && opts.min[vary] !== undefined ? opts.min[vary] : 0;
  const tries = vs
    ? vs.map((v) => ({ value: v, changePct: x0 ? Math.round(((v - x0) / x0) * 1000) / 10 : null }))
    : (cs || DEFAULT_CHANGE_PCT).map((p) => ({ value: Math.max(min, round(x0 * (1 + p / 100))), changePct: p }));
  const rows = tries.map((t) => {
    const r = opts.run({ ...base, [vary]: t.value });
    if (r && r.error) return { value: t.value, changePct: t.changePct, error: r.error, details: r.details || r.problems || null };
    return { value: t.value, changePct: t.changePct, ...opts.pick(r), openInBrowser: r.openInBrowser || null };
  });
  return {
    vary, baseValue: x0,
    baseline: { ...opts.pick(baseline), openInBrowser: baseline.openInBrowser || null },
    rows,
    note: 'Each row changes only the varied input; everything else is the same as the baseline. Each openInBrowser opens that row on the site so a person can check and change it.',
    inputsUsed: baseline.inputsUsed,
  };
}
