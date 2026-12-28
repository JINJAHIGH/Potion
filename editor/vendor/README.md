# 同梱エディター依存

vendor.jsは既存の固定依存から作成したブラウザー用ES moduleです。entry.jsに公開するシンボルを、../package-lock.jsonに元の依存の版を保持します。ライセンス全文は../../potion/web/THIRD_PARTY_LICENSES.txtです。既存のMIT等の通知を保持しています。

通常のソース編集と配布ビルドはPythonだけで行います。このファイルを更新する場合は保守環境で固定依存の資材を用意し、esbuildのWindowsネイティブ実行ファイルでentry.jsをbundle/minify/format=esm/target=chrome120/legal-comments=eofとして生成できます。Node.jsランタイムは不要です。依存の更新は別途ライセンス確認と回帰試験を行ってください。

mermaid-entry.js → mermaid.js はMermaid 13.0.0の別バンドルです。図が必要な場合だけローカルから読み込みます。生成条件はvendor.jsと同じです。

数式は KaTeX 0.19.4 の MathML 出力を使います。katex.js は editor ディレクトリで固定依存の esbuild に node_modules/katex/dist/katex.mjs --minify --format=esm --outfile=vendor/katex.js を渡して生成します。PDF.js 6.5.438 は pdfjs-dist/build の pdf.min.mjs と pdf.worker.min.mjs をそれぞれ pdf.js と pdf.worker.js にして同梱します。通知は licenses/KaTeX.txt と licenses/PDFjs.txt にあります。
