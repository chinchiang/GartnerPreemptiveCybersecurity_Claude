# 工作流程：測試、建置、驗證與 PR

這份是本 repo 環境裡查不到、卻會讓結果出錯的做法。指令本身以 `package.json` 的 `scripts` 與 `.github/workflows/` 為準。

## CI 單元測試證據

各系統執行 node scripts/ci-unit.mjs，以 TAP 計數並記錄略過原因。檢查註記可讀到各環境計數，完整內容見工作摘要或 unit-results.json。Windows 測試若因檔案系統不支援而略過，須保留該原因。工作成功不代表沒有略過。

## 執行測試與建置：直接用 `node`／`python3`

在 WSL 下，`npm` 會解析到 Windows 版，`npm test` 會顯示 0 個測試、看起來像通過。所以一律直接呼叫，與 `package.json` 的 scripts 和 CI 的步驟等價：

| 用途 | 指令 |
|---|---|
| JS 單元測試 | `node --test scripts/*.test.mjs` |
| Python 測試 | `python3 -m unittest discover -s tests/python` |
| 建置 | `node scripts/build-data.mjs` |
| 靜態驗證 | `node scripts/verify.mjs --static`（只印結果，不寫檔） |
| 全套檢查 | `node scripts/full-check.mjs --out scratch/<n>/full-1 [--browser] [--node22 <路徑>] [--timeout <秒>]`（在 WSL 的 bash 執行） |

**全套檢查**（PR 的 Evidence 用）：`scripts/full-check.mjs` 依序跑本機 `node`、Node 22、`node.exe`（Windows）三個環境的單元測試、Python 測試、靜態驗證與重建，`--browser` 另外用 `node.exe` 跑完整的瀏覽器檢查（跑完把報告與截圖還原）。摘要寫到 `<前綴>.txt`、每一步的完整輸出寫到 `<前綴>-<步驟>.log`；前綴用掉了會自動換下一個號碼。結束碼 0 全過、1 有失敗（含讀不到摘要、逾時、重建改動了工作樹）、2 參數有誤、3 只有略過。PR 說明的 Evidence 引用摘要檔的內容，並註明那是哪個 commit 跑的（摘要第一行有 HEAD 的 SHA）。只支援 Linux／macOS，在 Windows 那一側執行會以 2 結束。

**在 repo 外驗證目前的修改**：`d=$(mktemp -d); git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - | tar -x -C "$d"`，在 `"$d"` 裡跑。它帶上未提交的修改與新檔，不帶 `.gitignore` 排除的 `scratch/` 和 `.git`。這台的 stash hook 會擋下 stash 的大多數子指令（見下一段），所以用這個做法複製工作樹（#322）。有刪了還沒提交的檔案時，第一個 `tar` 找不到它（英文環境的訊息是 `Cannot stat`），其他檔案照樣複製，但整條管線的結束碼是最後一個 `tar` 的 0：先 `set -o pipefail` 再跑，或看 stderr；要完整複製，就先提交或還原那個刪除。

**這台的 stash hook**：`~/.claude/hooks/block-bare-git-stash.py`（使用者層級的設定，不在 repo 裡；規則以它的檔頭為準）把整段 Bash 指令依換行與 `;`、`|`、`&&`、`||` 切成多段，再逐段切成詞；某一段的 `git` 後面接 `stash`，子指令又不在允許清單（`list`、`show`、`apply <SHA>`、`drop stash@{n}`、`push … -m <訊息>`）裡，就擋下整個指令。切段在切詞之前，所以引號擋不住換行與這些符號：heredoc、多行的 `-m '…'` 與 `--body "…"` 都會逐行檢查，只有單行、引號裡也沒有 `;`、`|`、`&&` 的參數（例如 `grep` 的樣式）才整個算一個詞。#322 的 commit 訊息用 heredoc 寫，其中一行提到了被擋的子指令，commit 因此被擋。commit 訊息與 PR 說明要提到被擋的子指令時，把 `git` 與 `stash` 分開寫（例如只寫「stash create」），或用 Write 寫成檔案，再用 `-F`／`--body-file` 傳入。

測試裡以子行程執行 `node --test` 時，env 要拿掉 `NODE_TEST_CONTEXT`：外層的 `node --test` 會設它，內層繼承之後改用子行程模式，測試失敗也以 0 結束。

CI 的 Python 測試在 verify job，不在 unit job：Python 版本與步驟以 `ci.yml` 為準，寫 CI 的事實之前先看它或 job log。行為依 Python 版本而異時，CI 有的版本都要跑；Windows 本機有 `py -3.12`、`py -3.13`，沒有 3.11。遞迴上限就依版本而異（實測）：`json.loads` 在 3.12、3.13 約 3000 層；`json.dumps(indent=2)` 在 3.12 約 1000 層就超過，3.13 到 2500 層仍寫得出來。深層巢狀的測試案例用字串拼接，或用共用案例的 `nest` 欄位產生，不要經過測試自己的序列化。

先用 `node --version` 看 PATH 上的版本，再決定另外要補跑哪一版。改到依 Node 版本而異的行為時（例如 `node --test` 在非 TTY 時的預設輸出：22 是 TAP、24 是 spec），22 與 24 都要跑：CI 的 unit job 以 matrix 跑 22 與 24。本機就是 22 時，24 交給 CI（WSL 上先看 `node.exe --version`，它可能就是 24）；全套檢查加上 `--node22 "$(command -v node)"`，Node 22 那一步才不會因為找不到 `scratch/node22/` 而略過。本機不是 22 時，從 nodejs.org 下載 22 的官方 tarball、核對 SHA256，解壓到 `scratch/node22/`（例如 `scratch/node22/node-v22.23.4-linux-x64/bin/node`）；全套檢查沒給 `--node22` 時會自動找那裡，有多個版本取最新的：

```bash
mkdir -p scratch/node22 && cd scratch/node22
curl -fsSLO https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt
f=$(grep -o 'node-v22[^ ]*-linux-x64.tar.xz' SHASUMS256.txt | head -1)
curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$f" && grep " $f\$" SHASUMS256.txt | sha256sum -c - && tar -xJf "$f"
```

改到行程、路徑、shell 相關的行為時，Windows 也要跑：CI 的 unit job 另以 `windows-latest` 跑 Node 24。在 WSL 本機可以直接用 Windows 版的 `node.exe`（WSL 的 PATH 上就有）執行 `node.exe --test scripts/*.test.mjs`；repo 是以 `\\wsl.localhost\…` 的 UNC 路徑開啟的，測試的暫存目錄在 Windows 的 `%TEMP%`。


完整的瀏覽器檢查不要跟完整的 Python 測試同時跑：資源不夠時，會在關閉瀏覽器那一步逾時。JS 單元測試可以跟 Python 同時跑。完整的 Python 測試單獨跑約 140～600 秒，跟其他工作同時跑時曾經跑到 1020 秒，背景執行時要等它結束，再跑瀏覽器檢查。
完整的瀏覽器檢查（`node scripts/verify.mjs`）在 Windows 這一側可以本機執行，不必 push 之後等 CI：

| 環境 | 狀態 |
|---|---|
| Windows（Git Bash、PowerShell） | 可用。`node_modules/` 要有 `npm ci` 裝的 `playwright@1.65.0`（clone 之後沒有，要先裝；它是純 JS，見下段），`%LOCALAPPDATA%\ms-playwright\` 有它要的 chromium 1254。換了 lockfile 的版本就重跑 `npm ci` 與 `npx playwright install chromium`。升級前的版本實測過，結果和 CI 一致（報告除了執行時間逐行相同）；1.65.0 尚未在 Windows 實測（#312） |
| WSL（Ubuntu 26.04） | 尚未實測（#73）。Playwright 1.61.0 起支援 Ubuntu 26.04（#312 查過 npm 上各版的 `playwright-core`），1.65.0 也支援；PATH 上的 `npm` 是 Windows 版，要改用 Linux 版 node 同目錄的 npm（例如 `~/.local/opt/node-v24.19.0-linux-x64/bin/npm`） |

只改到部分情境時，可以先用 `node.exe scripts/verify.mjs --only <情境>[,<情境>]` 在本機迭代：只跑指定的瀏覽器情境（名稱見 `scripts/verify.mjs` 的 `SCENARIOS`，有空白的名稱要加引號），不跑靜態檢查、不寫報告。PR 之前仍要跑完整驗證。

`playwright` 套件是純 JS，兩側共用同一份 `node_modules/`；瀏覽器各自裝在各自的快取。

完整模式每次先將報告與截圖寫入獨立的 `scratch/verification-runs/run-*/`，並更新 `verify-report.md`；全部通過才更新 `verify-screenshots/`。失敗時查終端機印出的本次目錄，CI 也只上傳這個目錄的產物，避免混入舊截圖。情境中斷保留失敗結果並繼續其他獨立情境；資源初始化或骨架執行例外標示未完成，資源關閉錯誤也會列入報告；靜態模式仍只輸出至終端機。截圖的字型與 CI 不同，跑完一律還原：`git checkout -- verify-screenshots/`。報告要和已提交的一致（CI 的 browser job 會比對，只忽略執行時間那一行）：檢查結果沒變就還原；變了就提交，並執行 `node scripts/build-data.mjs`，`data/extra.js` 一起提交（報告嵌入網站附錄）。報告裡不要寫進會隨環境或內容而變的值（例如捲動位置：它取決於字型與版面，本機與 CI 可能不同，上方內容一改也跟著變），否則比對會失敗。

瀏覽器檢查的每個 context 都開 reduced motion（`scripts/browser-checks.mjs` 的 `opener`），網站的 `prefers-reduced-motion` 樣式會關掉 smooth scroll、transition 和 animation，所以同一個 commit 在 CI 上的截圖幾乎每次都位元組相同。偶爾還是會有零星的反鋸齒像素差異：#115 統計了 12 次執行、156 張截圖，有 1 張差 2 個像素，每個色彩通道差 1～2 個色階。要檢查動畫或 smooth scroll 本身的情境，得自己另開 context，不能用 `open`。

### 截圖交叉比對

若無法下載產物，在儲存庫根目錄以 `node tests/visual-annotations.mjs <PR head 完整 SHA> <推送 run ID> <PR run ID>` 讀取兩組 GitHub 工作註記。工具要求同一提交且兩種事件皆成功，並複核檔名、尺寸一致性、基準提交與完整雜湊。若要納入新畫面，仍須另行複核原圖或依下列程序檢查差異。工具不改寫基準。

PR #365 曾採用 PR #360 記錄的來源與部署畫面組合。兩頁有實質變更後，更新正式基準時應移除舊版 `pairedVariant`。若有另外經兩次複核的成對版本，僅允許兩張同時符合該組完整雜湊，單張混搭或未知版本仍須擋下。每張 screenshots 註記的 reference 表示實際採用的基準提交。

CI 的 browser 工作先以 `scripts/screenshot-diff.mjs --annotate` 保留與已提交 PNG 的像素差異、尺寸、摘要與工作註記，避免重複警告。接著由 `tests/visual-review.mjs` 核對 13 張實際 PNG、visual-results.json 和 tests/fixtures/visual-reference.json。每張圖的 SHA-256 都須與基準兩次紀錄相符，增減、換圖或紀錄不符都會失敗。失敗仍會上傳本次產物。

更新基準前，先確認同一提交的推送及 PR 兩次 CI 工作註記中 screenshots 均一致，下載差異圖複核。若無法下載，須以相同本機環境比較前後版本畫面、核對遠端雜湊與尺寸，仍無法判斷的差異保留待查。記錄實際提交、兩次執行編號與逐圖雜湊，另行提交後重跑。不得自動採納新雜湊或關閉檢查。下列舊版雜訊紀錄供調查用，不直接放行。

**改寫基準的步驟**（PR #429、#430 換 `deploy.png` 時都照這樣做）：看圖確認差異就是 PR 改的內容之後，在 `scratch/<n>/` 寫一支腳本改寫 `tests/fixtures/visual-reference.json`，不要手抄雜湊：

1. 輸入是 PR head 那個 commit 的兩次執行（push 與 pull_request）下載下來的 `verify-screenshots/`。`screenshot-crosscheck.mjs` 下載的在 `scratch/screenshot-crosscheck/pr-<n>-<sha7>/<event>-<run id>-<第幾次執行>/`，直接沿用。
2. 逐張算兩邊 PNG 的 SHA-256（不是 `noise.json` 用的 md5），每張都要 `assert`：
   - 兩次執行相同。
   - 這次沒換的截圖，跟舊基準記的兩個雜湊都相同。
   - 檔名集合跟舊基準一樣，而且舊基準沒有 `pairedVariant`（有的話照上面的規則移除）。
3. 整份改寫成 `{ "commit": "<兩次執行跑的完整 SHA>", "runs": ["<push run id>", "<PR run id>"], "files": { "<檔名>": ["<push 的雜湊>", "<PR 的雜湊>"] } }`，結尾留一個換行。要換的截圖從 artifact 複製到 `verify-screenshots/`，其餘的不動。
4. 換掉的截圖如果在 `noise.json` 裡，把它的清單重設成只有新版本（見下面 `noise.json` 那段）。
5. 另開一個 commit，內文寫 commit、兩次 run id、哪幾張換了，以及看圖確認的差異。push 後等 CI 跑完，再跑一次 `--pr <n>`，確認新的兩次執行都分到「不用動」。

`assert` 一失敗就停下回報，不要放寬條件讓它通過。

改了部署指南（`docs/guides/deployment.md`）時，先看改到的行在不在 `deploy.png` 的範圍內，再寫 PR 說明的 Merge Danger：截圖是 1280×900 視窗的 `#/deploy`，只拍到第 1 節的上半部。改到範圍內的行，兩次 `browser` 都會因正式基準不符而失敗，要照上一段更新基準（PR #429 改了第 1 節的檔案清單、PR #430 改了 ruleset 與 CODEOWNERS 兩行，都換了 `deploy.png`）；範圍外的行截圖不變（PR #431 改了第 1 節 `.github/dependabot.yml` 那一行，沒有換截圖）。看不出來時寫「預期不變，以 CI 的截圖交叉比對確認」。

網站畫面有變時，用 PR 最後一個 commit 的兩次 CI 執行（push 與 pull_request）交叉比對，把雜訊排除掉，再決定要換哪些截圖（本機的截圖字型不同，照舊一律還原）。pull_request 那次跑的是 PR 跟 `main` 合併後的結果（`refs/pull/<n>/merge`），不是 commit 本身；比對之前，分支要先跟上 `main`（例如 `git merge main` 後再 push），否則兩次執行的差異可能是真的內容不同，不是雜訊：

| 兩次執行彼此 | 跟已提交的比 | 結論 |
| --- | --- | --- |
| 相同 | 相同 | 不用動 |
| 相同 | 不同，或還沒提交過 | 畫面有變，換成 artifact 的版本並提交 |
| 不同 | 其中一次跟已提交的相同 | 雜訊，保留已提交的版本 |
| 不同 | 兩次都跟已提交的不同 | 無法自動判斷：可能畫面有變又剛好碰上雜訊，要看圖，或重跑 CI（對外動作，先取得同意） |

CI 跑完之後，用 `scripts/screenshot-crosscheck.mjs` 照上表分類：

```bash
node scripts/screenshot-crosscheck.mjs --pr <n>                  # PR head
node scripts/screenshot-crosscheck.mjs --pr <n> --sha <commit>   # PR 裡較早的 commit
```

它會找出那個 commit 在 PR 分支上的 push 與 pull_request 兩次 `ci.yml` 執行，兩次都要已經跑完、而且通過；接著下載 artifact 到 `scratch/screenshot-crosscheck/pr-<n>-<sha7>/`，每次執行一個子目錄（含重跑的次數，已經下載過就沿用），再跟那個 commit 已提交的截圖比對。比對用 `git show`，不看工作樹，所以不必先 checkout。`head_sha` 篩選偶爾會回傳空的結果、不報錯（#118），它會自動重試。stdout 印出的 markdown 直接貼進 PR 說明的 Merge Danger，內容有：
- 依結論分組的截圖，以及三邊檔名的差異：只有一次執行產生、已提交但這次沒有產生。
- 「畫面有變」的截圖各自列出 PR 改到的來源。
- 每張不是「不用動」的截圖，跟已提交版本的像素差異。

「PR 改到的來源」算到那個 commit 為止（`git diff <base>...<commit>`）。它只報告，不換截圖也不 commit。只有一次執行可用時（例如只 push、沒開 PR，或一次的 artifact 過了保留期限），它會寫明缺哪一次，退回單次比對；跟已提交的不同的截圖，換之前要先看圖，確認不是零星的像素差異。

雜訊不是每次都不同，而是在少數幾個固定版本之間輪流出現：`io.png`（`#/io` 頁）在 PR #173 與 #174 的六次執行裡只出現過兩個版本，彼此只差 2 個像素。兩次執行剛好拿到同一個雜訊版本時，照上表會分到「畫面有變」；各拿到一個、都跟已提交的不同時，會分到「無法自動判斷」。其實畫面都沒變。所以工具另外讀 `verify-screenshots/noise.json`，記錄每張截圖的已知版本：

- **格式**：`{ "<截圖名，不含 .png>": ["<32 位 md5>", …] }`。每張列出已提交的版本，加上確認過的雜訊版本。沒觀察到雜訊的截圖可以不列；只列了已提交版本的（例如 `io`）不會判出雜訊，看到雜訊版本時直接補上。
- **判成雜訊的條件**：PR 沒改到那一頁的來源，而且已提交的與兩次執行的版本都在清單裡。這時工具分到「雜訊，保留已提交的版本」，並標明「已知雜訊版本」。
  - 「來源」依 `scripts/screenshot-crosscheck.mjs` 的 `SCREENSHOT_SOURCES`（每張截圖讀哪些 `data/*.js`）；改了 `assets/` 或 `index.html` 算影響每一頁。
  - PR 改到來源時不用清單。
- **讀工作樹的版本**，不是 PR 的 commit：已知雜訊是累積下來的認識，對舊的 PR 也適用。

分到「畫面有變，但 PR 沒改到那一頁的來源，要比對以前的 run」或「無法自動判斷」的截圖，版本不在清單裡。換之前，下載之前幾次 CI 執行的 artifact，用 `md5sum` 對照這個版本以前出現過沒有：

```bash
D=scratch/<目錄>
gh run list --workflow=ci.yml --limit 10 --json databaseId,event,headSha --jq '.[] | "\(.databaseId) \(.event) \(.headSha[0:7])"'
gh run download <之前的 run-id> -n verify-report-and-screenshots -D "$D/<之前的 run-id>"
md5sum "$D"/*/verify-screenshots/<截圖>.png verify-screenshots/<截圖>.png
```

- **以前出現過，而且 PR 沒改到來源**：是雜訊。保留已提交的版本，把這個版本的 md5 補進 `noise.json`，跟 PR 一起提交，並在 PR 說明寫出對照的 run id。看圖確認是雜訊時也一樣補進去。
- **有一個不成立**：照上表的「無法自動判斷」處理，看圖，或重跑 CI（對外動作，先取得同意）。以前的 artifact 可能已過了保留期限；`gh run download` 也可能回 `HTTP 503: Egress is over the account limit`（帳號的傳出流量超過上限），這時同樣照「無法自動判斷」處理，先回報，不要合併。

換了某張截圖時，把它在 `noise.json` 的清單重設成只有新的版本：舊畫面的雜訊版本不適用新的畫面。沒有重設，一致性測試會失敗。

換了截圖之後（另一個 commit），等 CI 跑完再執行一次 `--pr <n>`，確認新的兩次執行都分到「不用動」。

### 預設畫面應該不變：跟 `origin/main` 逐字比對

介面改動照理不影響預設畫面時，截圖只拍得到每頁的第一個視窗，也看不到 `aria-label`、`placeholder`。例如加了英文模式，中文模式要跟原本一模一樣（#420–#423）。這時另外用 Playwright 開新舊兩版網站，逐字比對 DOM 的內容：

1. 準備兩個根目錄：
   - 舊版：`d=$(mktemp -d); git archive origin/main | tar -x -C "$d"`。`data/*.js` 等建置產物都已提交，不必重建。
   - 新版：先 `node scripts/build-data.mjs`，再用上面「在 repo 外驗證目前的修改」的做法複製工作樹。
2. 在 `scratch/<n>/` 寫一支 `.mjs`，接收兩個根目錄當參數。每個根目錄用 `createWebsiteServer(root)`（`scripts/website-server.mjs`）在 `127.0.0.1` 的隨機埠開伺服器，用 1280×900 的視窗走過要比的畫面。腳本放在 repo 裡的 `scratch/`，`import 'playwright'` 才找得到 repo 的 `node_modules/`。
3. 要比什麼依改動決定：
   - **整站外框與文字**：走過 `scripts/verify.mjs` 用到的每個路由，加一個不存在的路由（例如 `#/nope`）。每個路由取 `document.title`、`<html lang>`、外框各區塊（`.topbar`、`.sidebar`、`#mobile-dock`、`.site-footer`）與 `main` 的 `innerText`，以及所有 `aria-label`、`placeholder`、`title` 屬性。
   - **互動頁**：比 `main.innerHTML`，抓得到結構與屬性的差異。在初始畫面與每個互動狀態都取一次，例如案例頁的調整權重、勾選改善項目並填入試算、展開決策依據。每一步都要等畫面算完（例如 `#case-output` 的 `aria-busy` 變成 `false`）再取。
   - 刻意新增的元素（例如語言鈕 `#lang-btn`），取內容前先從 DOM 移除，並在腳本開頭的註解寫明排除了什麼。
4. 每個狀態印出「相同」或差異：`innerHTML` 印出第一個不同字元前後的片段；`innerText` 照行拆開，印出只在舊版或只在新版的行。最後印總計。
5. PR 說明的 Evidence 寫比對了哪些路由與狀態、排除了什麼，貼上輸出。有差異時，逐一說明是不是預期的改動。

瀏覽器的環境照上面「完整的瀏覽器檢查」那張表。

## Windows 本機（Git Bash）

直接在 Windows 那一側操作時（不經 WSL）：

- **`curl` 連 HTTPS 失敗，出現 `CRYPT_E_REVOCATION_OFFLINE`**：Schannel 連不到憑證撤銷伺服器。讀公開文件時加 `--ssl-no-revoke`，憑證照常驗證，只略過撤銷檢查。WebFetch 回的是小模型的摘要，逐字引文要用 `curl` 下載的原始 HTML 核對（#289 的「SpaceXSI」就是這樣確認的）。
- **`python3 skills/<平臺>/api-workflow.py --dry-run` 以結束碼 1 結束**：cp950 的主控台印不出輸出。指令前面加 `PYTHONIOENCODING=utf-8`；`main` 上也一樣，不是改動造成的。
- **node 讀不到 Git Bash 的 `/tmp` 路徑**：用 `cygpath -m <路徑>` 轉成 Windows 路徑再傳給 node，或把暫存檔放在 `scratch/`。
- **`run_in_background` 跑 `python3 -m unittest …` 會提早回報「已結束」**：Python 還在跑、log 還沒寫完，通知就到了（`until grep …; do sleep; done` 的迴圈也一樣）。指令寫成 `python3 … > <log> 2>&1; echo "exit=$?" >> <log>`，以 log 裡出現 `exit=` 那一行為準，不看通知；前景等用 `until grep -q '^exit=' <log>; do sleep 10; done`。要確認行程還在，用 `powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='python3.exe'\" | Select-Object ProcessId,CreationDate"`；`tasklist` 在背景迴圈裡會讓迴圈提早結束，不可靠。

## 搜尋：用 `rg`

搜尋用 `rg`（ripgrep），它會套用 `.ignore`，略過建置產生的檔案（`data/` 裡建置寫入的六個、`downloads/`、各平臺 `references/` 的複本、Claude 與 Gemini 技能 `scripts/` 的複本）；要改的是母本或來源。這裡的 `grep` 是 ugrep，和 `git grep` 一樣不讀 `.ignore`，會被內嵌整份文件的 `data/*.js` 淹沒。新增生成檔時，把它加進 `.ignore`，搜尋與對整個 repo 的檢查（`scripts/repo-files.mjs` 的 `handwrittenTextFiles`）都會跟著略過。

`rg` 預設不搜隱藏目錄：`.out-of-scope/`、`.github/` 要加 `rg --hidden`，或改用 `git grep`。驗收條件寫成 `rg` 時要注意這一點。

## 改檔案：用 Edit／Write，不用 heredoc

多行的修改，或內容含 `\`、反引號、`${…}`、`$`、大量引號時，用 Edit 或 Write，不用 heredoc、`node -e` 或 `python3 -c`：heredoc 會吃掉行尾的反斜線，長腳本可能整段解析失敗；`node -e` 裡含 `\r\n` 或正規表示式反斜線的字串很容易寫錯；在 node 的模板字串裡插入含反引號的文字也要跳脫。一次改很多處時，把修改寫成 `scratch/` 裡的腳本，每筆原文必須恰好出現一處。突變清單的原文也用腳本從檔案裡取，不要手抄。

## 突變測試：`scripts/mutate.mjs`

確認測試真的守得住：把要改壞的地方寫成一份臨時的 JSON 清單（`[{ "file", "from", "to", "note", "expect" }]`，`expect` 是跑之前寫下的預測：`"caught"` 或 `"survives"`），放在 `scratch/`（`.gitignore` 已排除，不會提交；`/tmp` 在 WSL 重開機時會被清空），執行 `node scripts/mutate.mjs <清單> [--test "<測試指令>"] [--timeout <秒>] [--json | --markdown]`。工具會先確認每筆都寫了預測、測試在突變前通過、每筆原文恰好一處，逐一改壞、跑測試，最後一定還原，並把結果跟預測比對（逾時一律算不符預測）；抓到時會列出是哪些 `node:test` 測試失敗（名稱與檔名，`--json` 是每筆的 `failed`），寫突變紀錄時不必再手動套一次突變找出紅的是誰。每次跑測試各自計時，預設 600 秒，可以用 `--timeout` 調整（`0` 表示不限時）：超過時間就結束整個測試行程、還原檔案，這一筆記成「逾時」，再跑下一筆。突變可能讓 handle 一直開著時（例如伺服器沒關），測試指令也可以加上 `--test-force-exit`，讓測試跑完就結束，不必等到逾時。每一筆都符合預測時以 0 結束（預測存活而存活也算），有不符預測就以 1 結束，不符的另外列出（`--json` 是每筆的 `asExpected` 與頂層的 `unexpected`）。參數或清單有誤（讀不到、不是 JSON、缺少 `expect` 或值不對、檔案不存在、原文不是恰好一處、`--timeout` 不是 0 或正數），或測試在突變前就失敗或逾時，以結束碼 2 結束，一個檔案都不改。PR 說明的突變紀錄用 `--markdown`：輸出總計一行（含不符預測的筆數）加「突變｜預測｜結果｜紅的測試」表格，直接貼上；要另外處理結果時用 `--json`。PR 說明怎麼交代突變的結果，照 CODING_STANDARDS §5；驗收條件寫「每一筆都要抓到」時，清單裡每一筆都寫 `caught`，額外加的也算（#138 自己加的一筆預測存活卻照跑，審查才發現跟驗收條件衝突）。

Windows 上測試指令由 `cmd.exe` 執行，主流程（抓到／存活／逾時、預測、紅的測試、`--json`／`--markdown`）與 Linux 相同，逾時與中斷（Ctrl+C）時都用 `taskkill /T` 結束整棵行程樹；終端機 SIGINT 與 IPC cancel 支援還原；Windows 外部強制終止（SIGTERM、taskkill）不會執行收尾。從 WSL 用 `node.exe` 跑時，`cmd.exe` 不接受 UNC 路徑當目前目錄（會改到 `C:\Windows`），而 `node --test` 的參數是 glob，寫成 UNC 路徑也找不到，所以測試指令要先 `pushd` 到 repo 的 Windows 路徑。在 repo 根目錄、WSL 的 bash 裡，`mutate.mjs` 本身也交給 `node.exe` 執行，替換清單與測試檔即可執行：

```bash
node.exe scripts/mutate.mjs scratch/<清單>.json --test "pushd $(wslpath -w .) && node.exe --test scripts/x.test.mjs" --markdown
```

檢查寫在測試裡時（例如測試自己比對資料檔跟已提交的檔案一致），突變只能改測試檔，改完測試照樣通過。把判定抽成實作的純函式，測試用手寫的資料呼叫它，讀工作樹的那個測試只斷言它回傳沒有問題；突變改的是那個純函式。#321 的 `noiseListProblems` 就是這樣做的。

**Python 的突變要列出紅的測試**：`mutate.mjs` 加上 `--test "python3 -m unittest discover -s tests/python -p <檔案>"` 一樣能判斷抓到／存活、比對預測，但它只讀得懂 `node:test` 的輸出，「紅的測試」那欄會寫「（沒有 node:test 的名稱）」。要列出是哪些 unittest 轉紅（#417、#425），先用 `mutate.mjs` 跑完、確認結果符合預測，再在 `scratch/<n>/` 寫一支 Python 腳本，讀同一份清單裡的 `.py` 項目，逐筆處理：

1. 先讀出每個檔案的原文，`assert` 每筆的 `from` 恰好出現一次。
2. 套用這一筆，跑測試指令。要跑好幾個測試檔時，每個檔各跑一次，結果取聯集。`-k <名稱>` 可以縮小範圍。
3. 用 `re.findall(r"^(?:FAIL|ERROR): (test_\w+)", stderr, re.M)` 取出測試名稱。unittest 把結果寫在 stderr，不在 stdout。
4. 每筆跑完馬上還原那個檔案，整個迴圈包在 `try`／`finally` 裡，`finally` 再把所有檔案還原一次。
5. 逐筆印出 `| <note> | <紅的測試，用頓號分隔，沒有就寫（無）> |`，跟 `mutate.mjs --markdown` 的表格一起貼進 PR 說明。

跑完用 `git status` 確認被突變的檔案都還原了。

## 共用內容維護

修改共用內容時，編輯 `skills/shared/` 的母本，再依下一節重建複本與嵌入區塊；這兩類建置產物由建置更新，手寫檔案的其餘部分照常編輯。

規則說明行也由建置更新，即使位於母本中仍以 `skills/shared/input-schema.json` 的 `properties.scope` 為來源。修改授權範圍規則時，依 ADR 0005 更新規則描述能力並重建。複本的提交決策見 ADR 0001。

## 改了來源就重建，產物一起提交

改了什麼來源要重建、要一起提交哪些產物，以部署指南第 5 節的維護表為準（`docs/guides/deployment.md`）。原則是：改完來源，先執行 `node scripts/build-data.mjs`，再跑 `node --test scripts/*.test.mjs`，把產生的變動一起提交；CI 建置後會檢查整份工作樹必須沒有變動（生成檔為什麼要提交，見 ADR 0001）。順序反了時，「已提交的建置產物……跟用 repo 的來源重新建置的結果逐位元組相同」那一條會失敗，原因是產物還沒重建，不是程式壞了。

合併衝突若發生在生成檔（`data/*.js`、ZIP、複本），以重建解決：`git checkout --theirs <檔>`，重建，再 `git add`。手寫檔照實解。

## Commit 與 PR

- **開工**：跑 `node scripts/issue-start.mjs --issue <n> --slug <slug>`，可以先加 `--dry-run`。它確認議題還沒做、工作樹乾淨，都通過才用 `--no-track` 從 `origin/main` 開 `<n>-<slug>`（檢查的項目見 `--help`）；不通過時以 3 結束、列出原因，停下來回報。PR #305 就是在 2026-11-13 從 10-31 的 `main` 開分支，重做了 2026-11-05 已由 #191 完成的 #164。只有「origin/main 上已經有提到 #<n> 的 commit」這一項不通過時，先用 `git show <短 SHA>` 讀列出的 commit，判斷是實作還是只是提到，問使用者要不要開工；同意後加 `--acknowledge <短 SHA>[,<短 SHA>…]` 重跑，不手動開分支（#445：#420 的 commit 內文寫了「#421–#423 之前」，2026-12-23 開 #421 與 #423 時都被擋）。commit 訊息要提到還沒做的議題時，寫議題的標題，不寫 `#<n>`。
  - 議題分好幾次做（例如 #8），`main` 上本來就有前幾次的 commit 時，工具一樣會停下，照上一點問使用者；要繼續就加 `--acknowledge` 放行那些 commit。工具因為 `gh` 失敗而無法執行時，才手動開分支，`git fetch origin && git switch -c <n>-<slug> --no-track origin/main`，並先手動確認議題是 `OPEN`。
- **Commit 訊息**：正體中文標題，下面條列說明，結尾附 `Co-Authored-By` 行；關閉 issue 時寫 `Closes #<n>`。
- **push 被 GitHub push protection 擋下**：被擋的是測試用的假金鑰時，在 JSON 檔裡把那個值的一個字元改寫成 `\u` 跳脫（例如用 `\u0078` 代替 `x`），讀進來的值不變；改完重跑讀這個檔的測試，再 push。PR #424 的 `tests/fixtures/secret-cases.json` 裡的假 Slack 權杖就是這樣處理的。
- **PR 說明**：照 `pr` 技能的 Summary／Evidence／Merge Danger 格式；草稿與規格一樣放在 `scratch/`。
- **PR 說明的 Before**：把舊版的腳本解到暫存目錄，`d=$(mktemp -d); git archive <rev> scripts | tar -x -C "$d"`，在 repo 根目錄執行 `node "$d/scripts/<腳本>"`。#321 就是這樣用 `main` 的 `screenshot-crosscheck.mjs` 跑 `--pr 314`。腳本用 cwd 讀檔、跑 `git` 時，讀到的是工作樹；用 `import.meta.url` 算 repo 根目錄的腳本（例如 `verify.mjs`），根目錄會變成 `"$d"`，這類腳本的 Before 改成把整份 `git archive <rev>` 解到 `"$d"`，在 `"$d"` 裡跑（`node_modules/` 不在裡面；`verify.mjs --static` 不需要它）。
- **每一步都等使用者明說**：push、開 PR、在議題或 PR 留言、合併，都要使用者明說才做。合併時 CI 還沒跑完，就先等，不要合併。
- **PR 的驗證表寫最終工作樹的結果**：改完 code-review 的修正之後，對最終的工作樹重跑完整的 JS、Python 與突變測試，再單獨跑 `verify.mjs`。修正前那一輪的結果另外註明。
- **code-review 的發現要抽查**：有些要換環境才重現得了（#278 的第 1 項要用 `py -3.12`），有些會推翻原本的設計（#281 的第 8 項讓修法整個換掉）；要換設計之前，先問使用者。技能可能回來兩份審查（#158 一次回來 3 項與 9 項，內容不重複），兩份都要處理，PR 說明分開列。
- **存下 code-review 的輸出**：審查回來後，把兩份報告原樣存到 `scratch/<n>/code-review-<輪次>.md`；使用者決定不改的項目，在同一份檔案寫上使用者給的理由。PR 說明的 code-review 一節與交接檔都照這份檔案寫（#423 的交接檔只寫了「建議不改」，換 session 後 PR 說明的理由只能另外補寫）。
- **只改說明文字的 PR**：可以不跑 code-review，但 PR 說明要照實寫明沒跑。Python 測試也可以不重跑，條件是先用 `rg` 確認 `tests/python/` 沒有測試讀到改過的檔案，並在 PR 說明寫明；其他驗證照樣跑。
- **更新 PR 說明**：用 `gh api -X PATCH repos/<owner>/<repo>/pulls/<n> -F body=@<檔>`。`gh pr edit` 在本 repo 會因 Projects classic 的 GraphQL 錯誤而失敗。
- **確認會關閉哪些 issue**：用 GraphQL 查 `pullRequest.closingIssuesReferences`。它只認 PR 說明裡的 `Closes #<n>`，不認 commit 訊息裡的（commit 訊息的 `Closes` 合併後仍會關閉 issue，只是合併前查不到），所以 PR 說明也要寫 `Closes #<n>`。開 PR 或更新說明後要等幾秒再查，馬上查可能還是空的。
- **分支保護**：規則、套用方式與狀態以部署指南第 3 節為準（設定檔 `.github/rulesets/main.json`），`gh pr merge --admin` 也不能略過。每次 push 之後請使用者找作者以外的協作者核准，再跑 `pr-status.mjs`。`mergeStateStatus` 是 `BEHIND` 時，先 `git merge main` 再 push，等 CI 重跑。
- **Dependabot 改了 `.github/model-acceptance/` 的鎖定檔**：CI 會因建置產物不一致而失敗，照部署指南第 5 節「升級 CI 相依」一列重建並提交。`real-sdk` 報「SDK 型別裡的結束原因……不在共用案例的 incomplete 或 pass 裡」時，照同一節「模型 adapter」一列，依 SDK 的說明把新的結束原因分類進 `INCOMPLETE` 與共用案例（#433 的 `schema_enforcement_failed`）。幾個 PR 改到同一份生成檔時一次合併一個，後面的再合併 `main` 並重建（生成檔衝突的解法見「改了來源就重建」一節）。
- **在 Dependabot 的 PR 分支上補 commit**（例如上一條的重建）：push 前先 `git fetch origin <分支>`，確認 `origin/<分支>` 還是本機分支的祖先。分支上只有 Dependabot 自己的 commit 時，別的 PR 合併進 `main` 後，它會自動把這個 PR rebase 到新的 `main`，原本的 head 就不在分支上了。遠端變了時，用 `git reset --hard origin/<分支>` 把本機分支改到遠端的 head，重做重建與複查，再一般 push；強制 push 會蓋掉 Dependabot 的 rebase，所以不用。2026-12-24 的 #435 在 #433、#434 合併後各被 rebase 一次，push 被拒兩次。
- **同時處理好幾個 PR**：每個 PR 各開一個 worktree，`git worktree add -b <分支> scratch/wt/<n> origin/<分支>`，在裡面 `ln -s ../../../node_modules node_modules` 才能建置；這個連結是未追蹤檔，提交用 `git add -u`。背景的 `pr-status` 可以照跑：`screenshot-crosscheck.mjs` 比對的是 commit 裡的截圖，只有 `noise.json` 讀工作樹。合併後先 `rm scratch/wt/<n>/node_modules && git worktree remove scratch/wt/<n>`，再到主工作目錄跑 `pr-cleanup`：分支還在 worktree 裡時，`git branch -d` 會失敗（#433–#435）。
- **合併前的確認**：跑 `node scripts/pr-status.mjs --pr <n>`。它一次印出這些狀態：
  - `state`、`mergeStateStatus`、head 的完整 SHA、`closingIssuesReferences`。
  - checks 的摘要，以及每次 `browser` 的 run 與 runner image。
  - 截圖交叉比對的結果。

  條件都滿足時才印出合併指令，以 0 結束；還不能合併時列出原因，以 3 結束。CI 還沒跑完時，用 `run_in_background` 跑 `--wait`：它會等到沒有 pending，而且 `browser` 出現 2 次，完成時會收到通知。`--wait` 只等 CI，不等核准：核准還沒記上時，它會回報 `mergeStateStatus` 是 `BLOCKED`、以 3 結束（PR #452 就是在核准前跑完）。這時先用 `gh pr view <n> --json reviewDecision` 確認是 `APPROVED`，再不加 `--wait` 重跑一次 `pr-status.mjs`。`browser` 是 `needs: [unit, verify]`，會晚出現，`gh pr checks --watch` 可能在它出現前就結束，所以要靠 `--wait` 等。正式基準不符會讓 browser 失敗。工具另列的舊版像素差異依上面「截圖交叉比對」一節判斷。合併指令的格式（工具照這個組）：
  ```
  gh pr merge <n> --merge --subject "Merge pull request #<n>: <標題>" --body "<標題>" --match-head-commit <完整 40 碼 SHA>
  ```
  `--match-head-commit` 只接受完整的 SHA，短 SHA 會被拒。

- **合併後的收尾**：跑 `node scripts/pr-cleanup.mjs --pr <n>`，先加 `--dry-run` 看會做什麼。它在 PR 的 `state` 是 `MERGED`、工作樹乾淨時，才依序刪遠端的 head 分支、`git checkout main`、`git pull --ff-only`、`git branch -d`。PR 還開著時刪掉 head 分支，PR 會自動關閉，修改不會進 `main`，所以一定要先確認合併。

  工具失敗時，例如 `gh` 版本不同，改用 `gh pr checks <n> --json name,bucket,link,event` 與 `gh pr view <n> --json state,mergeStateStatus,headRefOid` 手動確認同樣的條件。

  CI 看起來卡住時：
  - **check 一直停在 pending**：`gh pr checks` 的狀態會落後，job 早就完成了還顯示 pending。用 jobs API 看實際的狀態和每個步驟；job id 是 `gh pr checks` 連結裡 `/job/` 後面那段數字。如果所有步驟都已經 `completed`，就是狀態還沒更新，等一下再查。`gh run view <run-id>` 也可能先回報完成、個別 job 卻還在跑，一樣以 jobs API 為準。
    ```
    gh api repos/<owner>/<repo>/actions/jobs/<job-id> --jq '"\(.status) \(.conclusion)", (.steps[] | "  \(.status) \(.conclusion) \(.name)")'
    ```
  - **要看卡住的 job 停在哪個指令**：job 還在跑時拿不到 log，`gh api repos/<owner>/<repo>/actions/jobs/<job-id>/logs` 回 404（`BlobNotFound`）。先用上一條的 jobs API 看停在哪一步；job 結束後（逾時、失敗或取消；取消是對外動作，要先取得同意）才讀得到 log。log 含終端跳脫碼，要加 `--allow-escape-sequences`，例如 PR #430 的 webkit 就是這樣看出停在 `playwright install --with-deps` 的 apt 下載（#436）。
    ```
    gh api repos/<owner>/<repo>/actions/jobs/<job-id>/logs --allow-escape-sequences | tail -40
    ```
  - **要判斷某一步是不是比平常慢，或要訂它的 `timeout-minutes`**：量最近幾次成功執行的耗時，用 jobs API 的 `started_at`、`completed_at` 相減（#436 用這個量出 compatibility 的安裝加檢查正常不到 80 秒）。把 `<job 名稱開頭>`、`<步驟名稱>` 換成要量的 job 與步驟，例如 `compatibility`、`Install Playwright (from package-lock.json) and webkit`。
    ```
    for r in $(gh run list --workflow ci.yml --limit 20 --json databaseId,conclusion --jq '.[]|select(.conclusion=="success")|.databaseId'); do
      gh api "repos/<owner>/<repo>/actions/runs/$r/jobs?per_page=50" --jq '.jobs[]|select(.name|startswith("<job 名稱開頭>"))|.name as $n|.steps[]|select(.name=="<步驟名稱>")|"\($n)\t\((.completed_at|fromdate)-(.started_at|fromdate))"'
    done
    ```
  - **Install Playwright 那一步逾時失敗**：browser job 的「Install Playwright (from package-lock.json) and Chromium」與 compatibility job 的「Install Playwright (from package-lock.json) and `<engine>`」（`<engine>` 是 matrix 的 `firefox` 或 `webkit`）都設了 20 分鐘逾時（整個 browser job 正常不到 6 分鐘，慢但成功的最久約 11 分鐘；compatibility 的安裝加檢查正常不到 80 秒，#436）。卡住時多半停在 `--with-deps` 用 apt 下載系統套件。逾時通常是 runner 的套件來源太慢，跟改動無關，只重跑失敗的 job；run id 是連結裡 `/runs/` 後面那段數字。重跑是對外動作，要先取得同意。
    ```
    gh run rerun <run-id> --failed
    ```
  - **Install Playwright 那一步幾秒內就失敗**：browser 與 compatibility 兩個 job 的安裝步驟都可能出現，訊息是 `Playwright does not support <browser> on ubuntu<版本>`（`<browser>` 是 `chromium`、`firefox` 或 `webkit`），代表 runner image 換了 Playwright 不支援的版本，不是逾時，不要重跑。用下面的指令比對失敗的 run 與上一次通過的 run 的 runner image（每個 job 印一行），把 `ci.yml` 裡失敗的 job（browser、compatibility，或兩者）的 `runs-on` 釘在通過的那個版本，再開 issue 追蹤升級 Playwright，升級之後都改回 `ubuntu-latest`。
    ```
    gh run view <run-id> --log | grep -E '^(browser|compatibility \([a-z]+\))[[:space:]].*Image: '
    ```

## Triage

issue 與留言開頭附 AI 產生的聲明，依情境寫：triage 時（例如開 issue、寫 brief、追問、wontfix 的說明）用 `> *This was generated by AI during triage.*`；實作途中（例如補記 brief 沒料到、實作時才定的決定）用 `> *This was generated by AI during implementation.*`。標籤對應見 `docs/agents/triage-labels.md`；`needs-info` 在 repo 裡還沒建立，第一次用到時要先建立。

brief 與驗收條件裡的預期值（報告某一列的說明、計數、突變抓不抓得到）要從實際輸出取得：已提交的 `verify-report.md`，或實際跑一次 `node.exe scripts/verify.mjs --only <情境>`、`node scripts/mutate.mjs`，並寫明來源；只能推算的值標成「預測」。推算的算法常和檢查實際數的東西不同（#104 因此差了一倍）。

brief 的 Current behavior 引用過去的議題或 PR 時（誰的 brief 寫了什麼、審查抓到什麼、哪個 PR 改了什麼），先用 `gh issue view`、`gh pr view` 讀原文再寫，例子見 CODING_STANDARDS §8 的「引用屬實」。

驗收條件引用具體的 run、commit 或 artifact 時，先確認用 brief 規定的介面拿得到，並寫明它什麼時候會失效（例如 artifact 的保留期限）。#292 的驗收條件要用 `--pr 290` 看到兩次指定的 run，但那兩次屬於 PR 較早的 commit，`--pr` 只會比對 PR head，實作時只好另外加 `--sha`。

brief 要求的行為，先對照被改 module 檔頭寫的契約（例如輸入的換行、由誰讀檔）。兩者衝突時，在 brief 裡一起決定是改契約還是改要求。#135 的 brief 要求 CRLF 的測試，卻沒對照技能包組裝器 #135 之前的檔頭寫的「所有輸入只認 LF」，實作途中才補留言決定。

brief 的 Desired behavior 每一條都要有對應的驗收條件，文件同步那幾條也算，寫成可以用 `grep` 或 `sed -n` 確認的形式，用樣式而不是行號，例如 `sed -n '/<樣式>/p'`。#138 的 brief 要求「`mutate.mjs` 檔頭若提到逾時與中斷的實作方式，改成指向共用 module」，驗收條件沒有對應的一條，實作時漏改了逾時那一行，兩軸審查才抓到。

開 issue 前，把每一條 `grep`／`sed` 驗收指令對現在的檔案試跑一次，確認兩件事：樣式抓得到要改的那幾行；改之前應該失敗的條件現在真的失敗，沒有因為檔案裡已經有同一個字而先通過，先通過就換成那一節還沒有的字。#298 的驗收條件用 `sed -n '/取得相關 ticket/,/^$/p'` 抓那一節，範圍碰到標題下的第一個空行就停了，抓不到底下那行指令。

開 issue 前也要逐條比對 Desired behavior 與驗收條件有沒有互相衝突，例如一邊要求寫出某個字、另一邊禁止它出現。衝突在 brief 裡就解決：改寫要求，或放寬驗收條件。#298 的 Desired behavior 要求寫出 `gh` 的留言選項名稱，驗收條件卻禁止檔案裡出現那個選項，實作時只好改寫成「`gh` 的留言選項」，那段說明就用 `grep` 搜不到了。

議題要改給代理看的文件（CODING_STANDARDS §8 的範圍）時，驗收條件也用 §8 檢查一次：只檢查有寫到那個概念，不指定會跟其他文件重複的字串。#322 的驗收第 8 條指定 `AGENTS.md` 要出現 `gh pr view`，PR #324 的審查因此質疑這句跟 `docs/agents/issue-tracker.md` 的查法重複；那次判斷兩者用途不同而保留，但要不要那幾個字，應該交給實作與審查判斷，不由驗收條件指定。
