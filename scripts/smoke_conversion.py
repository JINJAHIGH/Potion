"""配布EXEの変換器がネットワーク機能なしで起動することを確認する。"""
import base64
import io
import json
import subprocess
import sys
import zipfile
from openpyxl import Workbook
from openpyxl.drawing.image import Image
from openpyxl.styles import Font


def main():
    executable=sys.argv[1]
    book = Workbook()
    sheet = book.active
    sheet['A1'] = '持ち出し手順'
    sheet['A1'].font = Font(size=18, bold=True)
    sheet['A3'] = '■ 受付'
    sheet['A4'] = '・申請書を用意'
    sheet.add_image(Image('assets/potion-purple-48.png'), 'B5')
    excel = io.BytesIO()
    book.save(excel)
    archive=io.BytesIO()
    with zipfile.ZipFile(archive,'w') as stream:stream.writestr('note.md','# Archive import\n\nLocal text')
    office=io.BytesIO()
    with zipfile.ZipFile(office,'w') as stream:
        stream.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
        stream.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        stream.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Local Office text</w:t></w:r></w:p></w:body></w:document>')
    cases=[('sample.docx',office.getvalue(),'Local Office text'),('sample.html',b'<h1>Local import</h1><p>Local text</p>','Local text'),('sample.csv',b'A,B\n1,2','A'),('sample.zip',archive.getvalue(),'Local text'),('sample.wav',b'disabled',None),('sample.png',b'disabled',None)]
    cases.append(('sample.xlsx', excel.getvalue(), '# 持ち出し手順\n\n## 受付\n\n- 申請書を用意'))
    for name,data,expected in cases:
        result=subprocess.run([executable,'--convert-worker'],input=json.dumps({'mode':'file','name':name,'data':base64.b64encode(data).decode()}).encode(),capture_output=True,timeout=50,creationflags=subprocess.CREATE_NO_WINDOW)
        try:value=json.loads(result.stdout)
        except ValueError:
            detail=result.stderr.decode('utf-8',errors='replace')[:2000]
            raise RuntimeError(f'配布EXEの変換器が正常応答しません: {name}; 終了コード={result.returncode} (0x{result.returncode & 0xffffffff:08X}); stderr={detail or chr(45)}') from None
        if expected is None:assert result.returncode==1 and 'error' in value, name
        else:assert result.returncode==0 and expected in value.get('text',''), name
        if name == 'sample.xlsx':
            assert len(value['assets']) == 1
            key = next(iter(value['assets']))
            assert key in value['text'] and value['excelWidths'][key] == 48
    print('配布EXE: XLSX/DOCX/HTML/CSV/ZIP変換と単体の画像・音声変換の無効化を確認')

if __name__=='__main__':main()
