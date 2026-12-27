# 構成とデータ保護

## 境界

`potion.py → potion/app.py → potion/server.py → potion/storage.py` が起動・通信・保存を担当する。ブラウザの `editor.js` はTiptapの文書編集だけ、`app.js` はページ管理と通信を担当する。Qt/QWebChannel、WebView2、SQL設定への依存はない。

### アプリ画面のタブバー

Edgeのアプリモードでのみ、`window-bar.js` が認可付きの `/api/window` を使って画面を登録する。`potion/window_bar.py` は一時的な照合用タイトルとEdgeの実行パス、ウィンドウクラス、描画領域を確認する。候補が一つに絞れない場合や既存の表示領域が設定されている場合は標準枠を残す。登録後の操作はクライアントごとのウィンドウ属性で照合し、ブラウザから任意のウィンドウ番号やWindowsメッセージを指定することはできない。

Edgeが描画するタイトル部分だけをWindowsの表示領域から外す。最大化は本文領域をモニターの作業領域に合わせ、復元用に直前の位置とサイズを保持する。閉じる操作はその画面の通常の閉鎖要求として扱い、未保存の確認と下書き保護を通す。画面の離脱時とサーバー終了時に登録と表示領域の指定を解除する。

### ファイル操作

Windows環境でのファイル確認を統一するため、`potion/filesystem.py` へ存在・種類・サイズ・一覧・reparse point判定を集約した。Windows標準PowerShellの `Test-Path -LiteralPath` / `Get-Item` / `Get-ChildItem` で実行する。日本語・空白・角括弧・引用符・ドル記号を含むパスも、JSON環境変数からデータとして渡し、コマンドに展開しない。非表示・非対話・NoProfile、15秒の上限。ExecutionPolicy変更やBypassは付けない。失敗を不存在へ読み替えない。

一覧取得はまとめて行い、その結果のメタデータを読込に使う。静的資材は存在判定を先に置かず直接読む。文書の書込み・同期・置換はPythonのまま。ログの世代判定もPowerShellを使い、Pythonで存在確認するRotatingFileHandlerには依存しない。

参考コードは読み取り専用で調査した。旧NoteのMIT実装のうちエディタとMarkdown書出し関数を再利用し、pdftosvgは挙動を読み取って独立した小さな関数へ書き直した。短い日本語docstring、処理の理由だけをコメントするPythonの書き方はVBA2SRCを参考にした。

## 起動と通信

| 対象 | Potionでの扱い |
| --- | --- |
| Edge探索 | App Paths HKLM/HKCU → ProgramFiles(x86)/ProgramFiles/LOCALAPPDATA |
| 起動引数 | `--app=URL --no-first-run --no-default-browser-check` |
| 管理プロファイル | 既定のまま。GPU、プロファイル、管理ポリシーを変更しない |
| HTTP | ループバック、空きポート、HTTP/1.0、資材の同梱 |
| 同時接続 | 32接続、待受キュー32、受付前に枠を取得 |
| 切断 | 応答後、最大2秒クライアントのFINを待つ。参照元のVDI/Windows再接続対策 |
| Edgeプロセス | 終了をウィンドウ閉鎖とみなさない。terminateもしない |

即時quitと60秒のidle timeoutは、ノートの保存・再読込・スリープと衝突するため変更した。3秒のping、20秒の閉鎖猶予、通知なしでは10分、監視間隔が15秒超開いた際の復帰猶予を使用する。別ウィンドウが残っていれば終了しない。閉鎖通知の不達や長時間のタブ凍結などは完全には識別できない。

## 保存プロトコル

1. フロントが文書と参照中の画像、読込時のファイル指紋を送る。
2. Pythonが形式・画像・サイズを検査し、ウィンドウとページの組合せごとの保護コピーを作る。
3. 保存先全体はOSのファイルロック、プロセス内はRLockで排他する。
4. 現ファイルの内容指紋が読込時と一致しない場合は409で中止する。
5. 旧内容を `.bak` へ保存し、直前にも外部変更を再検査する。
6. 同じフォルダーの一時ファイルへ書き、flush/fsync後にos.replaceする。
7. 成功後に保護コピーを消し、新しい指紋を返す。
8. フロントは応答を受けたスナップショットだけを保存済み扱いにする。送信中の追加編集は次の保存対象にする。

保護コピーの削除に失敗した場合も成功表示をせず、再起動後に復元候補が残りうる。復元は必ず別ページ。原本不明の回復データを正本へ自動上書きしない。各ウィンドウ・各ページの保護コピーは最新1件、総数128件まで。バックアップは各ページの直前1世代。画像は正本へ埋込み、ハッシュ参照で文書から結び付ける。

1.5秒の入力休止または10秒の連続入力による自動保存待ち・通信中の強制終了、ディスク障害、電源断についてゼロ損失を保証しない。beforeunloadで警告し、pagehideでは合計54KB未満の未保存スナップショットを終了通知に添付するが、ブラウザのbeacon到達は保証されない。大きな文書は閉じる前に保存完了を待つ。スリープ復帰後に接続できなければ明示表示し、再読込して内容を捨てる操作を誘導しない。

任意の外部アプリが最終比較と置換の間に変更する競合は、協調しないアプリとの完全なCASを提供しないため残る。共有フォルダーのロック・置換・同期の保証はサーバー実装に依存する。ローカル試験の成功を共有フォルダーの保証に流用しない。

## 通信の上限と検査

- 本文を読むAPIを含め全APIに起動トークン。通常はヘッダー、終了通知のみボディ。URLフラグメントから起動時に渡し、履歴URLから除去する。
- Hostは実待受アドレスと完全一致、POSTはOriginも完全一致。重複Host/Originを拒否。CORSは提供しない。
- 静的ファイル名は許可リスト。汎用ファイルパスAPIはない。APIはIDを受け、Pythonが固定保存先のパスを構築する。
- POST本文は約24MBまで、同時POST処理4件、総接続32件、ソケット無通信10秒。
- 画像はPNG/JPEGのみ、8MB/1600万画素、文書深さ48、ノード30000、画像100枚。
- CSPはscript/connect/fontをselfに限定。画像はself/data、外部HTML貼付はテキスト化。Markdownの生HTMLは無効。文書リンクは明示Ctrl+クリックで開く。
- トークンはアクセス制御であり、同じWindowsユーザー権限の悪意あるプロセスから守る境界ではない。文書やセッショントークンをアクセスログへ出さない。

## 仕様参照

Context7で設計・実装時に確認した一次資料：

- [Python HTTP server](https://docs.python.org/3/library/http.server.html)、[socketserver.shutdown](https://docs.python.org/3/library/socketserver.html#socketserver.BaseServer.shutdown)
- [PowerShell Test-Path](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/test-path)、[Get-ChildItem](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.management/get-childitem)
- [os.fsync / os.replace](https://docs.python.org/3/library/os.html)、[msvcrt.locking](https://docs.python.org/3/library/msvcrt.html)
- [Tiptap JSON](https://tiptap.dev/docs/guides/output-json-html)、[setContent](https://tiptap.dev/docs/editor/api/commands/content/set-content)、[schema](https://tiptap.dev/docs/editor/core-concepts/schema)
- [markdown-it](https://github.com/markdown-it/markdown-it)、[Pillow ICO](https://pillow.readthedocs.io/en/stable/handbook/image-file-formats.html#ico)
- [PyInstaller data files](https://pyinstaller.org/en/stable/spec-files.html#adding-data-files)、[Playwright browsers](https://playwright.dev/docs/browsers)

旧Noteの固定バージョンは維持し、Context7が提供する現行説明だけを根拠に既存APIを置換していない。実際の固定版のソースと実行試験も併用した。

## 0.1.4の常駐・配布運用

通常の×はEdgeウィンドウだけを閉じ、Pythonサーバーと通知領域を残す。通知領域の再表示・同じ保存先への再起動は、保存先別のWindowsイベントで既存の常駐プロセスへ知らせる。再表示対象のEdgeウィンドウは起動前後の差分から保持し、無関係なEdgeを終了しない。

明示的な終了は認可された終了要求として各画面へ伝え、画面は編集を一時停止して保存し、対応する要求IDで応答する。保存失敗・変換中・取込中は終了を中止する。応答しない画面を勝手に破棄しないため、通知も閉鎖通知も戻らない画面が残ると終了待ちになる。この場合はその画面を再表示・閉鎖してからやり直す。OS強制終了では未送信変更を保証しない。

Windows標準PowerShell 5.1上の.NET Framework/WinFormsを使う。新たなランタイムは同梱・導入しないが、PowerShell・Add-Type・通知領域が制限された環境での動作は未確認。実行ポリシーは変更しない。通知領域の起動失敗時は保存領域を解放し、説明と診断ログを残す。

既定設定はコードとして実行せずASTで読み、ビルド時にEXEへ含める。リリースは完成済みEXEを版名へ公開後、固定名ランチャーを置き換える。旧版は消さない。設定された配布先だけを名前の一覧で更新確認し、読めないときに個々のEXEへ探索を広げない。

0.1.5では、応答しない画面による終了待ちの間に通知領域の「終了」を再度選んだときだけ、明示的な警告と既定「いいえ」の確認を出す。本人が「はい」を選ぶと終了するが、進行中のHTTP保存処理はserver_closeで完了を待つ。未送信の変更が失われる可能性は残る。

## タブ・自動保存・画面設定

最大12枚のタブはEditorを破棄せずmount/unmountで切り替え、文書・Undo履歴・スクロール位置を個別に保持する。各タブの変更番号と保存確認済み番号で未保存を判定する。保存は全タブで直列化し、送信中の編集を妨げない。保存応答でsetContentは呼ばない。

新規ページはブラウザーでIDを確保して空のタブを先に開き、既存の保存キューでPythonへ初回保存する。ファイル作成中の追記も変更番号で追跡し、Pythonの応答前には保存済みと表示しない。初回保存後のフォルダー配置は順番に行い、利用者が折りたたんだフォルダーを再展開しない。

入力休止1.5秒、連続入力10秒を目安に保存する。IME変換中は確定まで待つ。文書JSONの取得は保存時だけ、JSON文字列化と通信は専用Workerで行う。画像はWorkerへ初回だけ渡し、タブを閉じるとWorkerの画像キャッシュも解放する。保存失敗後は自動再試行を止め、利用者に復旧操作を提示する。

保存直後に応答だけを失った場合は、同じ内容の再送を成功として扱う。保存中に閉鎖通知が新しい保護データを送った場合、その新しい内容を古い保存応答の後処理で消さない。

画面設定は認可済みAPIから固定名のpreferences.jsonへ原子的に保存する。未知のバージョンや設定を上書きしない。設定には表示状態とページID・絵文字履歴のみを入れ、本文はページファイルに保存する。


## フォルダ・取込・更新情報（0.1.8）

`tree.json` はフォルダID、親ID、名前、並び順を保持する。本文ファイルは移動しない。ハッシュの一致を確認して置換し、循環参照・16段超の階層・未知形式は拒否する。文書の形式2では更新情報を本文と分離して格納し、書出しには含めない。

文書変換は最大1つの子プロセスで実行し、保存処理のロックを保持しない。MarkItDownの自動検出やプラグイン登録を呼ばず、許可した形式の変換器を直接使う。LLM・音声・YouTube・クラウド変換器は選択肢に含めない。Pythonの監査フックで変換中のsocket通信と外部プロセス起動を拒否する。これは使用する変換器の誤接続を防ぐ補助策で、悪意あるネイティブコードを隔離するOSサンドボックスではない。

ウェブ取込のみ公開アドレスを名前解決し、検証済みIPに接続する。HTTPSはホスト名付きで証明書を検証する。転送先も再検証し、本文取得後に変換時の通信拒否を適用する。HTML内の付随資材は取得しない。APIキー、ブラウザCookie、ログイン情報は渡さない。


## コピー・画像参照・列（0.1.9）

コピーは選択SliceをHTMLとMarkdownへ変換する。埋込み画像を代替テキストへ置換し、参照画像はパスを保つ。コピーには起動トークンやプレビュー用base64を含めない。列はcolumns/columnノードとして本文に保存する。

外部画像は認可済みAPIからWindowsの画像選択ダイアログを開き、そこで選択したPNG/JPEGだけを登録する。ブラウザから任意のパスは受け取らない。参照一覧は固定名image-references.jsonで管理し、画像IDから選択済みパスを解決する。存在・サイズ・reparse判定はPowerShell、画像検証と本文読込みはPython。プレビューは読込み応答にだけ付け、文書のassetsへ保存しない。参照先の欠落では本文を保持する。

出力後の起動はプロセス内に登録した出力IDで対象を決める。パス・コマンドをAPIから受け取らず、出力形式・元の保存先・現在の内容を検査する。ファイルはWindowsの関連付け、フォルダはExplorerを起動する。

## 個人設定

`preferences.json` は型と範囲を検査してPythonが原子的に保存する。未知のバージョン・設定項目は保持してエラーにする。設定ダイアログのプレビューは本文を書き換えず、保存確認後だけ個人設定を更新する。移行用JSONは選択可能な設定項目だけを含み、パス・本文・履歴を除く。設定の出力にも通常の出力と同じ識別子付きの開く操作を使用する。常駐・演出は次回起動、更新確認の有効化は次回周期から反映する。

ノートは利用PCのLOCALAPPDATA/Potionへ保存する。個人用Python構成ファイルは読み込まない。旧構成ファイルや旧保存先のノートを自動削除・移動しない。書出しは毎回Windowsの保存ダイアログを開き、選ばれた場所へだけ保存する。設定JSONの書出しも同じ方式とし、キャンセル時はファイルを作らない。

## Node.jsを使わないビルド（0.1.12）

固定依存のブラウザー用ES moduleをeditor/vendorへ同梱し、画面ソースと一緒にPythonでpotion/webへ配置する。通常の編集・ビルド・回帰試験にNode.js/npmは使用しない。Python試験は通常ビルドで実行する。Seleniumと既存Edgeによる画面試験は-BrowserTests指定時だけ実行し、WebDriverはその開発環境だけに必要。省略した画面試験はbuild-verification.jsonにnot_runとして記録する。配布EXEはこれらの開発用依存を必要としない。

設定タブは[Animate UIのTabs](https://animate-ui.com/docs/primitives/animate-ui/tabs)の選択背景移動と内容切替を参考に、同梱CSSとJavaScriptで実装した。矢印・Home・Endキーに対応し、非表示パネルはhidden/inertにする。アニメーション無効設定・OSの動きを減らす設定では即時に切り替える。
