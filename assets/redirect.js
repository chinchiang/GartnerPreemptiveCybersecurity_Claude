// 以這支腳本的網址定位首頁，保留頁內路由，忽略錯誤路徑與查詢字串。
const home = new URL('../index.html', document.currentScript.src);
home.hash = location.hash;
location.replace(home.href);
