# 第六階段發布與復原驗收

## P5-27 至 P5-31 正式發布

[第六階段結案審查](phase-six-review.md)記錄 PR #375 的雙重簽證、正式站回讀、隔離復原、回歸結果與待改善事項。

## P5-24 至 P5-26 正式發布

[PR #374](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/374) 的[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50309564608)與 [PR 驗證](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50309626329) 各 14 項工作通過，Windows 兩輪各 782 項，無略過。工作區下載截圖壓縮檔失敗，改用工作註記核對兩輪各 13 張核准摘要，含來源頁與部署頁的成對版本。Chromium、Firefox、WebKit 兩輪各自匯出的 7,227,902 位元組完整報告 SHA-256 相同。

[正式部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50310277594) 的提交為 `119f61fb985082a00e938524ac2d735584af4b79`。首次回讀 40 個檔案，含 9 個 ZIP。兩份簽證及重建的 CycloneDX 1.6 摘要均符合。GitHub 執行器已重新下載核對三份證據，保存至 2027-03-18。[手動巡檢](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50310503092) 已在隔離目錄成功復原含控制檔的 41 個檔案。

## P5-19 至 P5-23 正式發布

[PR #373](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/373) 首次執行發現瀏覽器報告未同步。更新檢查名稱、124 項報告與網站複本後，[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50306262894)與 [PR 驗證](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50306274075) 各 14 項成功。Windows 各 778 項通過，無略過。透過檢查註記核對兩輪各 13 張正式視覺基準，來源與部署頁採核准的成對版本。三種瀏覽器兩輪匯出的 6,423,306 位元組完整報告摘要相同。

[正式部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50306861622) 合併提交為 `018aaf214a5e0cead49c4b14e03d1e470be2cc95`。兩份簽證均與提交及建置身分一致。首次回讀成功，40 個檔案含 9 個 ZIP，3 份證據重新下載比對成功。GitHub 保存至 2027-03-18。[手動巡檢](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50307202975) 另行回讀並在隔離目錄復原含控制檔的 41 個檔案。

## P5-10 至 P5-14 正式發布

[PR #371](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/371) 兩輪各 14 項工作成功，Windows 各 771 項通過。兩輪各 13 張截圖符合核准基準。三個瀏覽器的完整報告摘要相同。兩輪均有 supply-chain / audit，主分支規則仍缺四項直接必要檢查。Dependabot 警示及安全更新的管理權限另列管。

[正式部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50278760743) 的合併提交為 `c2bdb976d247bf66bb1281c50229c6382b1590b6`。兩份簽證與 verify-live 第一次回讀成功，40 個檔案含 9 個 ZIP。按合併提交重建的 SBOM 通過 CycloneDX 1.6 且摘要相同。三份證據已由 GitHub 執行器重新下載比對，該次保存期限仍為 2027-01-17。

## P5-15 至 P5-18 正式發布

[PR #372](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/372) 兩輪各 14 項工作成功，Windows 各 776 項無略過。PR 首次 WebKit 等待下載核對按鈕穩定超時，同一提交重跑成功。兩輪各 13 張截圖的摘要符合核准基準，含來源與部署頁的成對版本。三個瀏覽器完整報告摘要一致。

[正式部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50294627521) 第一次回讀 40 個檔案，含 9 個 ZIP。兩份簽證對應同一提交及執行編號。三份證據回讀成功，GitHub 標示到期日為 2027-03-18。[手動巡檢](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50294899424) 回讀相同版本，在隔離目錄復原 41 個檔案，含控制檔。這次未切換正式站版本，未驗證每日排程觸發。[發布索引](release-history.json)只保留查驗紀錄，證據原件仍須另行長期保存。

## P5-15 至 P5-18 本機驗收

- P5-15 使用完整 Git 歷史，依[部署指南](../docs/guides/deployment.md)對 #370 與 #371 兩版各復原 39 個網站檔案（含控制檔與九個 ZIP）。僅讀取歷史提交的檔案物件，未執行舊版程式。比較結果顯示首頁時間戳記、指南與資料摘要不同，SBOM 亦已更新。
- P5-16 [發布索引](release-history.json)保存兩次 GitHub 正式查驗紀錄。已向 GitHub 核對兩筆部署身分及驗收註記。工作區下載原始證據包遭拒（HTTP 403），沒有將兩次正式簽證原件另存。後續版本設定 90 天，實際期限與長期站外保存須分開確認。
- P5-17 使用 #371 的公開檔案與已核對摘要的 SBOM，在隔離環境產生測試用 Ed25519 簽章，模擬網路與 GitHub CLI。回讀 40 個檔案、保存三份證據、復原 41 個檔案（含控制檔）並逐一核對。此測試未核發正式簽證。首次發布新版後，須在 main 手動執行 Published site integrity，再追蹤每日排程。
- P5-18 驗證失敗、混用版本、重複紀錄、資料竄改、缺少簽證工作及覆蓋目錄均有攔截。建置、簽證、部署與正式站驗證提供個別處理指引。未改動正式站做故障演練。

八種突變均由測試偵測，包括忽略穩定性、失敗部署、執行編號、重複查驗紀錄、檔案數量、SBOM 竄改、重複索引及同版比較。Node.js 22、24 各 769 項通過、7 項 Windows 專屬略過。Python 3.11、3.12 各 254 項通過。靜態 46 項、Chromium 121 項通過。13 張截圖與前批本機結果相同。新版遠端 Windows、Firefox、WebKit、正式視覺基準及定期工作仍待驗收。

## 下一批分析品質基準

執行 `node tests/path-review.mjs`，12 個合成案例中真陽性 4、真陰性 4、誤判及漏判各 1、證據不足 2。測試中的「直接關係有效」和「關係已失效但清冊未更新」給引擎的資料相同。合法平行連線缺代碼與無法解釋的平行描述亦相同。不得以案例名稱或隱藏標記調整分數。

| 待驗收決策 | 下一批應提供的判定依據 |
|---|---|
| 路徑是否成立 | 對照最後觀測時間、有效期限、獨立連線識別與信任類型。資料相同時輸出應一致，資料不足時提示需補查的證據。 |
| 評分是否可靠 | 分開呈現風險與證據可信度。固定其他條件逐一改變權重、清冊完整度與門檻，核對優先級跳動原因，對照 Python 與瀏覽器輸出。 |
| 建議是否能執行 | 每項高優先建議應能追溯到發現項目，列出負責角色、前置條件、時程、驗收證據與殘餘風險。缺證據時不得把預估改善算成已完成。 |

真實付費模型驗收及 P2-01 繼續獨立列管。
