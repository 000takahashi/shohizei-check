// ホーム画面に置いた時に、電波が無くても開けるようにする仕組み（sw.js）を登録する。
// 使えないブラウザでは何もしない。失敗しても画面は今までどおり動く。
(function () {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () {});
  });
})();
