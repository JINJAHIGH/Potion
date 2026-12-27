# 設計時の調査

0.1.34から、WinForms内に[Microsoft Edge WebView2](https://learn.microsoft.com/ja-jp/microsoft-edge/webview2/)を配置する。以前の方式ではWindowsの表示領域の検査に通っても、復元後に空白が見えるケースがあった。専用のフォームで枠を管理し、ブラウザのタイトルバーを切り取る必要をなくした。WebView2の[ユーザーデータフォルダー](https://learn.microsoft.com/ja-jp/microsoft-edge/webview2/concepts/user-data-folder)と[メッセージの送信元の確認](https://learn.microsoft.com/ja-jp/microsoft-edge/webview2/concepts/security)はMicrosoftの資料を参照した。

WebView2を起動できない場合は既存のMicrosoft Edgeをアプリモードで開く。どちらもPythonのループバックHTTPサーバーからローカル資材を配信し、ブラウザ本体は同梱しない。

既定のEdgeプロファイルと最小限の起動引数を使い、GPU・ブラウザ管理ポリシーは変更しない。Edge起動プロセスの終了はウィンドウ閉鎖を意味しないため、生存通知と終了要求を別に扱う。

Windows標準PowerShellを通じてファイルの存在・種類・一覧を取得する。本文の読書き・同期・置換はPythonが担当し、検査に失敗した状態を「ファイルなし」と誤認しない。

MITライセンスの旧NoteのTiptap実装を基にし、Qtのブリッジ・画像処理・ファイル操作を分離した。固定されたTiptap、lowlight、esbuildの版を維持し、必要な追加依存だけを固定して導入した。権利表記と由来は [ライセンスと素材](licenses.md) を参照。

今回の追加機能では、Tiptapのmount/unmountと固定版の実装を確認し、タブごとのEditorStateとUndo履歴を保持する。Workerで保存要求のJSON化と通信を行い、送信時点の変更番号だけを確定する。応答で本文を再設定しない。

日本語の絵文字データを同梱し、履歴はPython管理の設定ファイルへ保存する。ドラッグ中は編集DOMのコピーをプレビューし、ドロップ時だけ文書の順序を変更する。Markdownで表せない構造にはエスケープ済みHTMLを使う。

仕様はContext7の現行資料に加え、固定版のソースと動作試験を照合した。設計上の確認と実機での確認は [検証記録](verification.md) に分けて記録する。

MarkItDown 0.1.10とFont Awesome Free 7.3.1についてContext7と固定版のソースを確認した。変換器の明示選択、通信拒否、カテゴリ別絵文字配信、標準dropCursor無効化を採用した。


## 2026-12-22: 目次と図

Notion公式 [Columns, headings & dividers](https://www.notion.com/help/columns-headings-and-dividers) を確認。本文目次は見出しを変更すると追従し、H2/H3を字下げしてクリック移動する。右側のページ目次は見出し2つ以上で表示され、ホバーすると展開する。Potionはこの操作を参考にし、列・トグル内の見出しも対象とする（Notionとの相違）。

TiptapのカスタムNodeView、Mermaid 13.0.0のrender API、Highlight.jsのカスタム言語定義、Font Awesomeの個別アイコン読込みはContext7で確認。Mermaidは同梱したES moduleを遅延読込みし、SVGラベルとstrict設定を使用する。GUIの部品操作はフローチャート向けで、未解釈の構文はカスタムコードに保持する。
