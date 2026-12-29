# ライセンス・素材・固定バージョン

Potionのソースと自作アイコンはリポジトリのMIT Licenseで提供する。

## Excelの図形データ

標準図形の数式と輪郭は、[Apache POI 5.5.1 の DrawingML 定義](https://raw.githubusercontent.com/apache/poi/REL_5_5_1/poi/src/main/resources/org/apache/poi/sl/draw/geom/presetShapeDefinitions.xml)から抽出し、描画に不要な要素を除いて `potion/excel_presets.json` に変換したものです。描画処理はPotionで実装しています。原本のXMLを指定して `python scripts/excel_presets.py build/presetShapeDefinitions.xml` で再生成できます。ツールが原本のSHA-256を照合します。Apache-2.0とECMA-376の記載、著作権通知は `licenses/Apache-POI-LICENSE.txt` と `licenses/Apache-POI-NOTICE.txt` に保管しています。

## 数式・PDFの同梱資材

- KaTeX 0.19.4（MIT）のMathML出力を使います。通知は `licenses/KaTeX.txt` にあります。
- Mozilla PDF.js 6.5.438（Apache-2.0）の本体とワーカーをローカルで実行します。通知は licenses/PDFjs.txt と各配布ファイルの先頭にあります。

## 再利用した実装

VBA2SRC（Copyright 2026 JINJAHIGH、MIT）の `549b63b9601cdf154666e7ac03c939147daa0a24` にあった `note_editor/src/`、ビルドスクリプトとパッケージ固定、および `vba2src_app/note_web.py` のMarkdown書出し関数を基にしている。元のMIT通知は `LICENSE` に維持する。Qtブリッジ、旧保存形式、SQL設定、版管理規則は持ち込んでいない。

起動と終了管理は参考実装の動作を調査し、Potion向けに独立して記述した。参考プロジェクトのソースを転載していない。今回の文書取込には別途MarkItDownを導入した。

## 同梱ライブラリ

| 対象 | 固定版 | 主なライセンス・用途 |
| --- | --- | --- |
| Tiptap群 | 3.35.3 | MIT、文書編集。旧Noteの固定維持 |
| lowlight | 3.3.0 | MIT、コード表示。旧Noteの固定維持 |
| highlight.js | package-lock参照 | BSD-3-Clause、言語ハイライト |
| markdown-it | 14.3.4 | MIT、Markdown取込 |
| emoji-picker-element-data | 1.9.0 | Apache-2.0、日本語の絵文字一覧 |
| Font Awesome Free | 7.3.1 | アイコンCC BY 4.0、コードMIT。ローカルSVGのUIアイコン |
| MarkItDown | 0.1.10 | MIT、形式別のローカル文書変換 |
| Pillow | 13.0.0 | HPND等、PNG/JPEGの検査 |
| CPython | 3.12.10 | PSF等、EXEにランタイムを同梱 |
| PyInstaller | 6.22.3 | GPL＋bootloader例外、配布用の束ね処理 |
| Microsoft.Web.WebView2 SDK | 1.0.4402.50 | MicrosoftのBSD 3条項、WinForms画面への埋め込みとx64ローダー |
| esbuild | 0.28.2 | MIT、開発時のJSビルド |
| Playwright | 1.58.2 | Apache-2.0、開発時のみの隔離Edge試験 |

依存の全文通知は `potion/web/THIRD_PARTY_LICENSES.txt` と `licenses/` に保持する。0.1.49以降、これらとルートの `LICENSE` はビルド時に検査・同梱しない。配布時に別途添える。PyInstallerがPythonパッケージの一部として取り込む `.dist-info` 内の通知や、コード中の著作権表示はそのまま残す。

正確なJS依存とバージョンは `editor/package-lock.json`。Pythonビルド環境は `requirements-build.txt`、任意の画面試験用依存は `requirements-test.txt` に固定。

markdown-itは新規追加時に監査で既知の問題が報告された14.1.0を採用せず、同じメジャー版の修正版14.3.4へ固定した。`npm audit` は今回の固定依存で指摘0件。これを将来の脆弱性がない保証とはしない。PillowはQt画像処理を置換するため新規導入し、導入時に取得できた13.0.0を固定した。

## WebView2

開発時に `python scripts/build_webview.py` で、Windowsの .NET Framework 64ビット版C#コンパイラを使って表示ホストを作成する。通常の配布ビルドでも同じ処理を行う。[NuGet公式のMicrosoft.Web.WebView2 1.0.4402.50](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4402.50) を `scripts/nuget/microsoft.web.webview2.1.0.4402.50.nupkg` に同梱する。同梱ファイルがない場合のみ、従来の `build/nuget/` にある同名ファイルを使用する。自動ダウンロードは行わない。いずれもSHA-256を `ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b` と照合する。

SDKからは .NET Framework 4.6.2 用のCoreとWinForms、x64のWebView2Loaderの3つのDLLを同梱する。SDKの使用条件は [LICENSE](../licenses/WebView2-LICENSE.txt)、第三者の通知は [NOTICE](../licenses/WebView2-NOTICE.txt) に収録した。配布先ではPCの[WebView2 Runtime](https://learn.microsoft.com/ja-jp/microsoft-edge/webview2/concepts/distribution)を使用する。ランタイム本体やインストーラーは同梱しない。

## アイコン

`scripts/icon.py` に独自の16×16ピクセル配置と配色を定義した。ゲームの画像・テクスチャ、外部フォント、外部アイコンセット、画像生成サービスは使用していない。瓶・栓・液体という一般的なモチーフのみを参考にしたオリジナル。

紫と青緑の2案を作成し、`assets/comparison.png` で明るい背景と暗い背景、16/32/48/64pxを確認した。紫を採用。`assets/potion.ico` は16/32/48/64/128/256px入り。各サイズの透明PNGと青緑案も `assets/` に残している。大きいサイズはNearest-neighborで拡大し、ピクセルの輪郭を維持する。

画面はWindowsの既存フォント（Segoe UI / Yu Gothic UI / Meiryo）を使う。フォントファイルは再配布せず、外部フォント配信にも接続しない。

0.1.4のランチャーはVBA2SRCの起動完了イベント・独立ウィンドウ方式を参考にし、PotionのC#描画を新規作成（MIT）。VBA2SRCの外部アニメーション素材・ロゴは転載していない。Animate UIは動きの参考とし、ソースの転載・パッケージ追加はしていない。


絵文字は `emoji-picker-element-data` の `ja/emojibase/data.json`（1,932項目）をローカルに同梱する。描画はOSの絵文字フォントを使用し、画像を外部から取得しない。絵文字の内容は変更せずカテゴリ別JSONへ分割し、選択したカテゴリだけ読み込む。元データのEmojibaseのMIT通知も `licenses/Emojibase.txt` に保持する。

MarkItDownの推移依存もrequirements.txtへ固定し、通知は `licenses/python-dependencies.txt` に収録する。画像キャプション・音声・クラウド用の追加依存は採用していない。Font AwesomeのSVGは `editor/src/icons.js` で必要なものだけ選び、アプリの瓶アイコンとは区別する。


### 0.1.16: 起動演出とMermaid

旧ランチャーの起動演出はVBA2SRCのMIT実装を再利用し、アイコンと表示名をPotionへ変更しました。水中描画の元実装はOpenAI Codex (rust-v0.179.0) / Apache-2.0です。著作権・上流NOTICE・ライセンス全文を `licenses/animation-NOTICE.txt` に保持しています。現行のランチャーには描画処理がありません。参照元のリポジトリは変更していません。

Mermaid 13.0.0はMIT。依存を含むバンドルは `editor/vendor/mermaid.js` としてローカル同梱し、通知を `potion/web/THIRD_PARTY_LICENSES.txt` に収録しています。Font Awesome Freeのcubes / eye / highlighterアイコンを使用します。各依存の版はeditor/package-lock.jsonに固定しています。
