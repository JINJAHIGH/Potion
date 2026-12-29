"""ファイルのオフライン変換だけを実行する専用プロセス。"""
import base64
import io
import json
import re
import sys
import zipfile
from pathlib import PurePosixPath

MAX_INPUT=16*1024*1024
MAX_OUTPUT=1024*1024


def deny_network(event,args):
    if event in {'socket.connect','socket.getaddrinfo','socket.gethostbyname','socket.gethostbyaddr','socket.sendto','socket.sendmsg'}:
        raise PermissionError('ファイル変換中の外部通信は禁止されています。')
    if event in {'subprocess.Popen','os.system','os.posix_spawn','os.spawn'}:
        raise PermissionError('外部プログラムは起動しません。')


def check_archive(data):
    if not data.startswith(b'PK'): return
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries=archive.infolist()
        if len(entries)>1000 or sum(item.file_size for item in entries)>128*1024*1024: raise ValueError('展開後のサイズまたはファイル数が上限を超えています。')
        if any(item.flag_bits & 1 for item in entries): raise ValueError('暗号化されたアーカイブは取り込めません。')


def convert_bytes(data,name,mode='file', *, extra=None, sheets=None):
    if len(data)>MAX_INPUT: raise ValueError('取込ファイルは16MB以下にしてください。')
    extension=PurePosixPath(name.replace('\\','/')).suffix.lower()
    if mode in {'html','text','markdown'} and (data.startswith(b'%PDF-') or data.startswith(b'PK') or b'\x00' in data[:1024]):
        raise ValueError('ファイルの拡張子と内容が一致しません。元の形式を確認してください。')
    if mode=='text' or extension in {'.md','.markdown','.txt','.tsv','.mmd','.mermaid'}:
        try: text=data.decode('utf-8-sig')
        except UnicodeDecodeError:
            try:text=data.decode('cp932')
            except UnicodeDecodeError:raise ValueError('UTF-8またはShift_JISのテキストを選んでください。') from None
        if extension in {'.mmd', '.mermaid'}:
            fence = '`' * (1 + max((len(m[0]) for m in re.finditer(r'`{3,}', text)), default=2))
            return fence + 'mermaid\n' + text + '\n' + fence, 'markdown'
        return text,'text' if mode=='text' or extension in {'.txt','.tsv'} else 'markdown'
    check_archive(data)
    if extension == '.xls' and (mode == 'sheets' or sheets is not None):
        from .excel import legacy_workbook
        return legacy_workbook(data, PurePosixPath(name).stem, sheets, mode == 'sheets'), 'markdown'
    if extension == '.xlsx':
        from .excel import workbook_markdown
        if not data.startswith(b'PK'):
            raise ValueError('Excelのファイル形式を確認してください。')
        if extra is None:
            extra = {}
        text = workbook_markdown(data, PurePosixPath(name).stem, extra.setdefault('assets', {}),
                                 extra.setdefault('excelWidths', {}), sheets, mode == 'sheets')
        return text, 'markdown'
    if extension in {'.docx', '.pptx'}:
        from .office import office_markdown
        if not data.startswith(b'PK'):
            raise ValueError('Officeのファイル形式を確認してください。')
        text = office_markdown(data, PurePosixPath(name).name, extra if extra is not None else {},
                               sheets, mode == 'sheets')
        return text, 'markdown'
    # 自動判定、外部プラグイン、画像説明、音声、YouTube、クラウド変換器を登録しない。
    from markitdown import StreamInfo
    from markitdown.converters import HtmlConverter,XlsConverter,PdfConverter,OutlookMsgConverter,EpubConverter,CsvConverter,IpynbConverter
    converters={'.html':HtmlConverter,'.htm':HtmlConverter,'.xls':XlsConverter,'.pdf':PdfConverter,'.msg':OutlookMsgConverter,'.epub':EpubConverter,'.csv':CsvConverter,'.ipynb':IpynbConverter}
    if extension=='.zip':
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            parts=[]
            entries=[item for item in archive.infolist() if not item.is_dir()]
            if len(entries)>30:raise ValueError('ZIP内のファイルは30個以下にしてください。')
            for item in entries:
                if PurePosixPath(item.filename).suffix.lower()=='.zip':raise ValueError('入れ子のZIPは取り込めません。')
                text,_=convert_bytes(archive.read(item),item.filename,extra=extra)
                parts.append('# '+PurePosixPath(item.filename).name+'\n\n'+text)
                if sum(len(part.encode('utf-8')) for part in parts)>MAX_OUTPUT:raise ValueError('変換後の本文は1MB以下にしてください。')
            return '\n\n'.join(parts),'markdown'
    if extension in {'.json','.xml','.yaml','.yml','.log'}:
        return '```'+extension[1:]+'\n'+data.decode('utf-8-sig')+'\n```','markdown'
    if mode=='html':extension='.html'
    if extension not in converters:raise ValueError('この形式のローカル変換には対応していません。PDF・Office・HTML・テキスト・CSV・EPUB・ZIPなどを選んでください。画像説明・音声・動画の文字起こしは無効です。')
    result=converters[extension]().convert(io.BytesIO(data),StreamInfo(extension=extension),keep_data_uris=False)
    return result.markdown,'markdown'


def main():
    try:
        raw=sys.stdin.buffer.read(24*1024*1024+1)
        if len(raw)>24*1024*1024:raise ValueError('送信サイズが大きすぎます。')
        request=json.loads(raw);mode=request.get('mode','file')
        if mode=='website':
            from .website import fetch_document
            data,name=fetch_document(request.get('url',''))
            mode='html'
        else:
            name=str(request.get('name','document'))[:240];data=base64.b64decode(request.get('data',''),validate=True)
        # サイト取得を終えた後は、そのHTML内の画像等も含めて通信を拒否する。
        sys.addaudithook(deny_network)
        extra={}
        text,kind=convert_bytes(data,name,'sheets' if mode == 'choose' else mode,extra=extra,sheets=request.get('sheets'))
        # 候補が1件だけなら選択画面もワーカーの再起動も不要。
        if mode == 'choose' and isinstance(text, list) and len(text) == 1:
            text,kind=convert_bytes(data,name,extra=extra,sheets=text)
        if mode in ('choose', 'sheets') and isinstance(text,list):
            sys.stdout.buffer.write(json.dumps({'sheetNames':text}).encode())
            return 0
        if not text.strip() and mode not in {'text', 'markdown'}:raise ValueError('開ける本文が見つかりません。スキャン画像のOCRやログインが必要なサイトには対応していません。')
        if len(text.encode('utf-8'))>MAX_OUTPUT:raise ValueError('変換後の本文は1MB以下にしてください。')
        value={'text':text,'kind':kind,'name':PurePosixPath(name.replace('\\','/')).stem or '取込ページ',**extra}
    except ValueError as error:value={'error':str(error)}
    except Exception:value={'error':'変換できませんでした。形式・破損・アクセス制限を確認してください。'}
    sys.stdout.buffer.write(json.dumps(value,ensure_ascii=False).encode('utf-8'))
    return 1 if 'error' in value else 0
