// AI の答えから、人が同じ条件を画面で開いて直せること（2026-11-30）
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL } from '../functions/_lib/tools.mjs';

const SAMPLE = { preset: 'restaurant', eatIn: 30000000, foodSales: 8000000, foodBuy: 9000000, otherBuy: 6000000, baseSales: 38000000, current: 'general' };
const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const list = (name) => JSON.parse(html.match(new RegExp('var ' + name + ' = (\\[[^\\]]+\\])'))[1].replace(/'/g, '"'));
const FIELDS = list('MONEY').concat(['kind', 'current', 'who', 'endMonth', 'per', 'tax', 'foodKubun', 'eatInKubun', 'otherKubun']).concat(list('CHECKS'));

test('答えに画面で開くリンクと使った条件が付き、リンクは画面が読む欄の名前だけを使う', () => {
  for (const [name, hash] of [['compare_tax_methods', ''], ['compare_normal_year', '#year']]) {
    const r = TOOL[name].run({ ...SAMPLE, amountsIncludeTax: true });
    const u = new URL(r.openInBrowser);
    assert.equal(u.origin, 'https://shohizei-check.com');
    assert.equal(u.hash, hash);
    for (const k of u.searchParams.keys()) assert.ok(FIELDS.includes(k), k);
    assert.equal(u.searchParams.get('kind'), 'restaurant');
    assert.equal(u.searchParams.get('tax'), 'incl');
    assert.equal(u.searchParams.get('per'), 'year');
    assert.equal(u.searchParams.get('eatIn'), '30000000');
    assert.equal(u.searchParams.get('otherSales'), '');
    assert.equal(u.searchParams.get('foodKubun'), String(r.inputsUsed.foodKubun));
    assert.equal(r.inputsUsed.amountsIncludeTax, true);
    assert.ok(r.inputsUsed.defaulted.includes('who'));
    assert.ok(!r.inputsUsed.defaulted.includes('current'));
  }
});

test('2年前の売上を渡さない時は、リンクでも空欄（画面も同じく免税を選べない扱い）', () => {
  const { baseSales, ...rest } = SAMPLE;
  const r = TOOL.compare_tax_methods.run(rest);
  assert.equal(new URL(r.openInBrowser).searchParams.get('baseSales'), '');
  assert.ok(r.inputsUsed.defaulted.includes('baseSales'));
});
