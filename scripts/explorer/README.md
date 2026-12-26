# Potion 右クリックメニュー（Windows 11 x64）

通常の右クリックメニュー向けの拡張です。Potion本体とは別の、組織の署名・配布担当者向けの資材です。未署名のままでは利用できません。端末の証明書、開発者モード、管理ポリシー、レジストリを変更する手順は含みません。

## 対象と制約

- すでに「その他のオプションを確認」に「Potionで開く」が登録され、配布EXEに紐付いている利用者が対象です。その登録を読み取って同じ実行先を使います。既存の登録がない場合や所有者・コマンド形式が異なる場合、項目は表示されません。
- 対象は単一のファイルです。拡張は別プロセスで動くCOMサーバーです。ファイル名はシェルを経由せず、Potion本体へ引数として渡します。既定のアプリは変更しません。
- 管理された端末では、許可済みの配布経路がある場合だけ利用してください。署名や配布の許可がない間は従来メニューを使用します。

## 署名と配布を担当する方へ

Windows SDKのMakeAppxとSignToolを用意してください。組織で信頼済みのコード署名証明書を使い、承認された署名環境で作業します。秘密鍵やパスワードは資材に入れません。

1. 未署名版を展開します。以下は新しい作業フォルダーで実行する例です。

        MakeAppx.exe unpack /p PotionMenu-unsigned.msix /d layout

2. layoutのAppxManifest.xmlでIdentityのPublisherを、使用する証明書のSubjectと完全に一致させます。XMLの特殊文字はエスケープします。更新時は既存のパッケージ名と発行者を維持し、Versionを上げます。
3. 展開時に生成されるブロックマップなどを含めないよう、下記のペイロードだけを空のpayloadフォルダーへコピーし、署名します。既に署名済みの版を受け取った場合は、再作成せず署名の検証に進みます。

        New-Item -ItemType Directory -Path payload
        foreach ($name in 'AppxManifest.xml','PotionMenu.dll','PotionMenu.exe','Logo.png','Tile.png','Icon.png','LICENSE.txt','MinGW-LICENSE.txt','Zig-LICENSE.txt') {
            Copy-Item -LiteralPath (Join-Path layout $name) -Destination payload
        }
        MakeAppx.exe pack /d payload /p PotionMenu.msix
        SignTool.exe sign /fd SHA256 /sha1 <証明書の拇印> PotionMenu.msix
        SignTool.exe verify /pa PotionMenu.msix

4. 署名が検証できたパッケージを組織の承認済みの方法で対象ユーザーに配布します。個別インストールが許可された環境でのみ、対象ユーザーのPowerShellで Add-AppxPackage -Path .\PotionMenu.msix を実行します。失敗した場合は端末の設定を変更せず、配布担当者に確認してください。
5. 次回のサインイン後、試験用の.mdファイルを1つ選び、通常の右クリックで「Potionで開く」が表示され、ファイルが開くか確認します。
6. 解除するときは組織の配布手順でこの拡張だけを削除します。個別削除が許可されている場合は Get-AppxPackage -Name Jinjahigh.Potion.Menu で発行者とパッケージ名を確認し、Remove-AppxPackage -Package <確認したPackageFullName> を使います。本体と従来の右クリック登録は残ります。

## 開発用ビルド

Potionリポジトリ直下で Python 3.12、ziglang 0.14.1、Windows SDK x64（検証時はMicrosoft.Windows.SDK.BuildTools 10.0.26100.8249）を使います。本体のビルドにこのツールチェーンは不要です。sourceフォルダーには拡張のソースを参考用に収録しています。ビルドにはリポジトリのassetsとLICENSEも必要です。

    python -m pip install -r scripts/explorer/requirements.txt
    python scripts/explorer/build_menu.py --sdk "<MakeAppx.exe のフォルダー>"

署名用の環境では --publisher と --thumbprint で証明書のSubjectと拇印を指定できます。署名しないビルドは署名前の資材を出力します。

[Microsoftの拡張仕様](https://learn.microsoft.com/windows/apps/desktop/modernize/integrate-packaged-app-with-file-explorer)
