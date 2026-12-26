"""フォルダの競合、メタデータ、外部変換を使わない取込の試験。"""
import base64
import io
import json
import socket
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch
from potion.storage import Store, blank, ConflictError
from potion.tree import PageTree
from potion.importing import convert_request
from potion.website import resolve_public, fetch_document

class TreeTests(unittest.TestCase):
    def test_move_cycle_conflict_and_reload(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Store(folder);page=store.create();before=store.path(page['id']).read_bytes();tree=PageTree(store);pages=store.list()
            first=tree.update(None,{'operation':'folder','name':'資料'},pages);parent=first['id']
            second=tree.update(first['revision'],{'operation':'folder','name':'子','parent':parent},pages)
            moved=tree.update(second['revision'],{'operation':'move','id':page['id'],'parent':parent,'index':0},pages)
            with self.assertRaises(ValueError):tree.update(moved['revision'],{'operation':'move','id':parent,'parent':second['id'],'index':0},pages)
            with self.assertRaises(ConflictError):tree.update(None,{'operation':'folder','name':'競合'},pages)
            self.assertEqual(PageTree(store).read(pages)['nodes'],moved['nodes'])
            self.assertEqual(store.path(page['id']).read_bytes(),before)
            tree.path.write_text('{"version":999,"nodes":[]}')
            with self.assertRaises(ValueError):tree.read(pages)
            self.assertIn('999',tree.path.read_text())

    def test_metadata_migration_and_exports(self):
        with tempfile.TemporaryDirectory() as folder:
            store=Store(folder,'作成者テスト');page=store.create();path=store.path(page['id'])
            legacy={'format':'potion','version':1,'document':blank(),'assets':{}}
            path.write_text(json.dumps(legacy));loaded=store.read(page['id'])
            document=blank();document['content'][1]={'type':'paragraph','content':[{'type':'text','text':'公開本文'}]}
            saved=store.save(page['id'],loaded['revision'],document,{})
            self.assertEqual(store.read(page['id'])['version'],2)
            self.assertEqual(saved['metadata']['updatedBy'],'作成者テスト')
            for format in ['markdown','html','text']:
                exported=Path(store.export(page['id'],format)['path']).read_text(encoding='utf-8')
                self.assertIn('公開本文',exported);self.assertNotIn('作成者テスト',exported);self.assertNotIn('updatedAt',exported)

class ImportTests(unittest.TestCase):
    def convert(self,data,name,mode='file'):
        return convert_request({'data':base64.b64encode(data).decode(),'name':name,'mode':mode})

    def test_html_has_no_network_and_disabled_media(self):
        listener=socket.socket();listener.bind(('127.0.0.1',0));listener.listen();listener.settimeout(.1)
        try:
            port=listener.getsockname()[1]
            data=f'<h1>取込</h1><p>本文</p><img src="http://127.0.0.1:{port}/image"><script src="http://127.0.0.1:{port}/script"></script>'.encode()
            self.assertIn('本文',self.convert(data,'sample.html')['text'])
            with self.assertRaises(TimeoutError):listener.accept()
        finally:listener.close()
        for name in ['audio.wav','caption.png','movie.mp4']:
            with self.subTest(name=name),self.assertRaises(ValueError):self.convert(b'disabled',name)

    def test_worker_rejects_python_network_and_subprocess(self):
        script='''import sys,socket,subprocess
from potion.conversion_worker import deny_network
sys.addaudithook(deny_network)
for action in [lambda:socket.getaddrinfo('example.com',443),lambda:socket.socket().connect(('127.0.0.1',9)),lambda:socket.socket(socket.AF_INET,socket.SOCK_DGRAM).sendto(b'x',('127.0.0.1',9)),lambda:subprocess.run([sys.executable,'-V'])]:
 try:action()
 except PermissionError:pass
 else:raise AssertionError('external operation was allowed')
print('blocked')'''
        result=subprocess.run([sys.executable,'-c',script],capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr);self.assertIn('blocked',result.stdout)

    def test_text_office_and_archive(self):
        self.assertEqual(self.convert('日本語'.encode('cp932'),'local.txt')['text'],'日本語')
        self.assertEqual(self.convert(b'', 'empty.txt', 'text')['text'], '')
        self.assertEqual(self.convert(b'a\tb', 'columns.tsv')['kind'], 'text')
        self.assertEqual(self.convert(b'flowchart TD\nA-->B', 'flow.MMD')['text'], '```mermaid\nflowchart TD\nA-->B\n```')
        data=io.BytesIO()
        with zipfile.ZipFile(data,'w') as z:
            z.writestr('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
            z.writestr('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
            z.writestr('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>ローカルOffice</w:t></w:r></w:p></w:body></w:document>')
        self.assertIn('ローカルOffice',self.convert(data.getvalue(),'local.docx')['text'])
        archive=io.BytesIO()
        with zipfile.ZipFile(archive,'w') as z:z.writestr('note.md','# ローカルZIP')
        self.assertIn('ローカルZIP',self.convert(archive.getvalue(),'local.zip')['text'])
        self.assertIn('A',self.convert(b'A,B\n1,2','local.csv')['text'])

    def test_website_private_and_redirect_rejected(self):
        for url in ['file:///local','http://user:secret@example.com','http://127.0.0.1','http://[::1]']:
            with self.subTest(url=url),self.assertRaises(ValueError):resolve_public(url)
        with patch('potion.website.socket.getaddrinfo',return_value=[(2,1,6,'',('10.0.0.1',80))]):
            with self.assertRaises(ValueError):resolve_public('http://example.com')
        class Response:
            status=302
            def getheader(self,name,default=None):return 'http://127.0.0.1/private'
        with patch('potion.website.socket.getaddrinfo',side_effect=[[(2,1,6,'',('93.184.216.34',80))],[(2,1,6,'',('127.0.0.1',80))]]),patch('potion.website.socket.create_connection'),patch('potion.website.http.client.HTTPConnection') as connection:
            connection.return_value.getresponse.return_value=Response()
            with self.assertRaises(ValueError):fetch_document('http://example.com')
            connection.return_value.close.assert_called()
