# 消費税1%チェッカー

令和9年4月〜令和11年3月の食料品の消費税1%に合わせて、飲食店と食品の仕入れ先が
本則課税・簡易課税・免税のどれが得かを試算し、届出と期限を出す静的サイト。
輸入利益チェッカー（yunyu-rieki）の姉妹サイト。

- `site/index.html` 画面（ビルドなし）、`site/calc.js` 計算（画面に依存しない純粋関数）
- テスト: `node --test tests/calc.test.js tests/seo.test.js tests/guides.test.js tests/csv.test.js tests/ics.test.js tests/year.test.js tests/plancsv.test.js tests/paid.test.mjs tests/pass.test.mjs tests/ads.test.mjs`（依存なし。国税庁パンフの計算例2つを答えに使う）
- 出典: 国税庁「飲食料品に係る2年間の消費税率引下げについて」（令和8年12月）。法律は令和8年12月14日に成立（衆議院 11月6日・参議院 12月14日に可決）
- 扱わないもの: 端数処理、簡易課税の75%ルール、インボイスの2割・3割特例、8%のまま残る定期便など
- 個別の税務相談にならないよう、結果は「目安」とし、最終判断は税理士・税務署へと出す

## 食材の仕入れ値が下がらなかったら（2026-12-02）

試算の結果の下に「1%分下がる・半分だけ・下がらない」の3つを選ぶ欄がある（`compare` の `foodPass`、1・0.5・0、省略時 1＝今までと同じ）。
下がらない時は、食材の税込の値段が今と同じとして、税抜を 1.08/1.01 倍にして計算する。
あわせて、納税・食材に払うお金・持ち帰りの売上（税抜はそのまま＝1%分値下げ）の増減と、手元に残るお金の増減（`handIfStay`）を出す。
店内の値段・ほかの経費・売れる量は今と同じとする目安。AI 向けの道具 `compare_tax_methods` も `foodPass`（'1'・'0.5'・'0'）を受け取り、`foodPurchasePrices` で同じ増減を返す。画面のリンク（`openInBrowser`・`screenLink`）にも入る。 リンクの `foodPass` が 1・0.5・0 以外なら 1 で計算し、画面は受け取った時に、道具は `fromScreenLink.ignored` で知らせる。AI の道具は2割・3割特例を計算しないので、特例を選んだ画面のリンクでは `fromScreenLink.warning`（`notes` の先頭にも）で伝え、特例を見る先は特例の残った元のリンク `fromScreenLink.specialRuleLink` を案内する（`openInBrowser` は特例なし。受け取った URL はそのまま返さず、公式の https のアドレスに画面の欄だけを載せて組み直す）。画面と同じく登録済み（`invoice`）として読み、画面の「AIに渡す」の下とコピーする文にも注意を出す。業種の無いリンクは画面と同じく飲食店の区分で読み、業種だけで区分の無いリンクは画面も道具もその業種の区分で読む。`current=tokurei` のリンク（または `usedTwentyPercentRuleLastPeriod`）は令和8年分に2割特例を使った個人として、簡易課税の届出の期限を画面と同じ申告期限（個人 令和10年3月31日、法人は前の事業年度に2割特例を使った時に事業年度の末日の翌日から2か月・休日は次の平日。`calc.js` の `corporateReturnDeadline`）にし、登録欄が無くても登録済みとして読み、個人（2割特例を使った方、または登録で課税になったチェックの方 `becameTaxableByInvoice`）には3割特例が画面で一番少ないかを `thirtyPercentRule2027` で添え（期限が延びるのは2割特例を使った方だけ）、2年間の見通し（`plan.mjs`）も同じ期限の判定を使い（登録で課税になったチェック `tokurei` の個人や2割特例の方は、登録欄が空でも登録済みとして免税をすすめない。画面から見通しと1年の比べへ渡す `ShohizeiInput` も同じ）、`openInBrowser` も「今は2割特例」で開く（2026-12-03）。

## 有料の機能（パス）

今までの試算・届出と期限・CSVの読み込みは無料のまま。有料は次の2画面で、計算はサーバー（`functions/`）でする。入力も結果も保存しない。AIは使わない。

- `#plan` 2年間の通しの見通し（`POST /api/v1/plan`・`functions/_lib/plan.mjs`）。1%が始まる期間から、1%の月が無くなる最初の期間までを並べ、「簡易課税と課税事業者の選択は2期間続ける」「期限が過ぎた届出は出せない」を守った道の中で、合計が一番少ない道・届出と期限・毎月の取り置きを出す
- `#price` 持ち帰り・店内の値付け（`POST /api/v1/pricing`・`functions/_lib/pricing.mjs`）
- パスが無い人には、見本の数字での結果（`{ sample: true }`）と、自分の数字での差額だけ（402 の `teaser`）を返す。道・届出・値段の表は返さない（`tests/paid.test.mjs` が固定）
- 画面は `site/planui.js`・`site/passui.js`。値段・パスの中身・販売者の表示は `site/shopinfo.js` の1か所（画面・支払い・特定商取引法の表記が同じ数字になる）
- 無料と有料の線、値段を変えるのは運営者だけ

### 売り出す（Stripe）

輸入利益チェッカーと同じ作り（Stripe Checkout・登録なし・データベースなし・Webhookなし）。`GET /api/v1/pass/status`・`POST /api/v1/pass/checkout`・`POST /api/v1/pass/claim`。

無料開放：`site/shopinfo.js` の `FREE_UNTIL`（いまは 2026-12-31。2027年1月1日から課金）の日の終わり（日本時間）まで、有料の機能をパスなしで通す。その間はパスを売らない（`checkout` は 503）。次の日から自動で有料に戻る。期間を決めるのは運営者だけ。

7日間のパスが使える間は、差額（30日間の値段から7日間の値段を引いた額）で30日間に切り替えられる。`POST /api/v1/pass/checkout` に `{ plan, upgrade: true }` といまのパス（`Authorization: Bearer`）を送る。期限は、最初のお支払いから30日間。パスの印には、パスの名前（`d7`・`d30`）が入る。決まりは `site/shopinfo.js` の `upgradeFrom`。

売り出しの扉は2つ。両方そろうまで、画面は「準備中」、サーバーは 503 を返す。

1. `site/shopinfo.js` の `OPERATOR.contact`（届いて返信できる連絡先。入れてある）
2. Cloudflare の Worker の Secret に `STRIPE_SECRET_KEY` と `PASS_SIGNING_SECRET`（運営者が自分で入れる。リポジトリにも会話にも書かない）

手元で有料の画面を試す時は `npx wrangler dev --port 8792 --var PAID_OPEN:1`（本番には入れない）。

## 減税が終わっても使えるようにする物

- `#year` 8%の年の申告方式（無料・`site/yearkit.js`・`site/yearui.js`）。食料品8%の1年分で方式を比べ、次の課税期間の届出の期限を出す。1%が終わったあとも毎年使える
- 届出の期限をカレンダーに入れる（`site/icskit.js`。ファイルは端末で作り、どこにも送らない）

## 帳簿から読み込む（CSV）

画面の「帳簿から読み込む（CSV）」（`#bulk`）で、会計ソフトの取引・仕訳のCSVから、8%と10%の売上・仕入れを1年分（税抜き）に集めて試算の欄に入れます。
ファイルはブラウザの中だけで読み、サーバーにもAIにも送りません（通信なし・保存なし）。

- `site/csvkit.js`・`site/csvui.js`・`site/csvkit.css` 読み込みの道具と画面の部品。輸入利益チェッカー・免税チェッカーと同じファイル（直す時は3つそろえる）
- `site/bulk.js` 税区分の読み方（freee の1列型、マネーフォワード・弥生の借方・貸方型）と集計。テストは `tests/csv.test.js`
- 形の違う明細は、お客様のAIに整えてもらうお願い文（`AI_PROMPT`）を画面に出している

## AI 向けの窓口（MCP と API）

輸入利益チェッカーと同じ作り。よその AI（Claude・ChatGPT など）から、画面の**無料の計算と同じ物だけ**を鍵なしで呼べる。入力も結果も保存しない。AI は使わない。

- `/mcp` MCP サーバー（Streamable HTTP・JSON 応答・認証なし）。道具: `compare_tax_methods`（`/api/v1/compare`・令和9年4月1日を含む期間の方式くらべと届出の期限）・`get_filing_period`（`/api/v1/period`・期間と期限だけ）・`compare_normal_year`（`/api/v1/normal-year`・8%の年）
- `/api/v1/*` は同じ道具をふつうの HTTP で（GET はクエリ、POST は JSON、引数なしの GET は入力の説明）。知らない項目や範囲外の値は、勝手に直さずに 400 を返す
- 道具の中身は `functions/_lib/tools.mjs`（計算は `site/calc.js` をそのまま使う）。受け答えは `functions/_lib/mcpserver.mjs`・`functions/_lib/open.mjs`（姉妹サイトと同じファイル）。テストは `tests/ai.test.mjs`
- 有料の2年間の通しの見通し（`/api/v1/plan`）と値付け（`/api/v1/pricing`）は道具に入れない（無料に広げない）。有料の窓口は今までどおりパス（`Authorization: Bearer`）が要る
- `server.json` は公式の MCP 一覧（registry.modelcontextprotocol.io）に載せるための説明。登録は運営者の一言のあとで
- `site/llms.txt` に AI 向けの使い方を書いている

## 公開（Cloudflare Workers）

輸入利益チェッカーと同じ形。正式なURLは https://shohizei-check.com （2026-11-08 Cloudflare で購入）。

- `wrangler.jsonc` 設定。`site/` をそのまま配る。`routes` で独自ドメインと www をつなぐ
- `src/worker.js` `/mcp` と `/api/v1/*` を `functions/` へ渡し、www を正式なURLへ転送し、仮URL（`*.workers.dev`）に noindex を付ける
- `site/_headers` CSP など全ページ共通の守り。`site/robots.txt`・`site/sitemap.xml`・`site/llms.txt`（AI 向けの説明）
- 検索向けの構造化データ（JSON-LD）は画面の「よくある質問」から `node scripts/seo-sync.js` で作る。Google・Bing への登録手順は `docs/search-registration.md`
- 最初の1回だけ人の作業: Cloudflare の Workers & Pages で「Import a repository」からこのリポジトリを選ぶ
  （ビルドコマンドは空、デプロイコマンドは `npx wrangler deploy`）。以後は main への push で自動公開

## 印刷とCSVの書き出し

- 印刷は全画面で無料。`site/print.css`・`site/print.js` は輸入利益チェッカー・免税チェッカーと同じファイル（直す時は3つそろえる）。いま開いている画面だけを、メニューとボタンを外して出し、紙の上に「どのサイトで・いつ作ったか・結果は目安」の1行を入れる。ボタンは `data-print` を付けるだけ。`details[data-print-open]` は紙では開いて出す
- CSVの書き出しは有料の画面だけ（`#plan` の見通し＝`site/plancsv.js`・`tests/plancsv.test.js`、`#price` の値付け）。どれもこの端末で作り、どこにも送らない。BOM 付き UTF-8 なので Excel と Google スプレッドシートでそのまま開ける


## 広告（Google アドセンス）

- `site/adsui.js` が広告の読み込みを決める（3つのチェッカーで同じファイル。直す時は3つそろえる。テストは `tests/ads.test.mjs`）。有料パスが使える間は、広告のスクリプトを読み込まない（広告も Cookie も出さない）。パスを受け取った直後は `AdsUI.hideAll()` で枠を閉じる。
- ページに `adsbygoogle.js` の `<script>` を直接書かない（パスの人にも読み込まれてしまう）。サイトの確認は `<meta name="google-adsense-account">` と `site/ads.txt` で行う
- 広告の場所は `<aside class="adslot" data-ad-slot="">` の2つ（試算・計算の結果の下と、ページの下）。アドセンスで作った広告ユニットの番号を `data-ad-slot` に入れると出る。空の枠は出さない
- 場所の確認は `?ads=preview`（点線の枠だけ出る。広告は読み込まない）
- 自動広告をオンにする場合は、画面の下に張り付く広告と全画面の広告（アンカー・モバイル全画面）はオフにする（入力の邪魔になるため）

## 解説ページ（site/guide/）

検索から直接たどり着けるページ。本文は `site/index.html` の各画面から `node scripts/build-guides.js` で作る（題名と説明は `scripts/guides.config.js`）。画面の説明を直したら流し直してコミットする。`tests/guides.test.js` が古いままを落とす。「年内に決めておくこと」の期限の表は `site/calc.js` から作り、過ぎた期限の判定は `guides.config.js` の `TODAY` で行う。

## 減ったお金を取り戻すには？（2026-12-18）

「食材の仕入れ値が下がらなかったら」の欄の下に、折りたたみで置く（`site/recover.js`・`site/recover.css`、テスト `tests/recover.test.mjs`）。
1年で減る額は、上の「減税前と比べた」表（`vsBase`）のうち1%が12か月の期間の「減税前との差」をそのまま使う（インボイスの無い仕入れの割合や高額特定資産の制限が期間で変わる分も、表と一致する）。選んだ下がり方で減らない時は、同じ期間を「下がらない」場合で計算し直し、結果の前にそう出す。営業日数は1〜366の整数だけ。本人が欄に打てばその額を使う。
営業日数・1日の客数・1人増えると残る金額で割り算するだけ（税の式は使わない）。空の欄は例（300日・100人・600円）で計算し、そのことを画面に出す。
リンクに `recover=1` を付けると開いた状態で出る。入力は保存しない・送らない。AI の窓口（API・MCP）にはまだ入れていない。
