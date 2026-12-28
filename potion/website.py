"""利用者が指定した公開URLを1件取得する。付随リソースは取得しない。"""
import http.client
import ipaddress
import socket
import ssl
import time
from urllib.parse import urlsplit,urljoin


def resolve_public(url):
    if not isinstance(url,str) or len(url)>4096 or any(ord(c)<32 for c in url):raise ValueError('URLを確認してください。')
    parts=urlsplit(url)
    if parts.scheme not in ('https','http') or not parts.hostname or parts.username or parts.password or parts.port not in (None,80,443):raise ValueError('認証情報を含まないhttp/httpsのURLを指定してください。')
    host=parts.hostname.encode('idna').decode('ascii');port=parts.port or (443 if parts.scheme=='https' else 80)
    addresses={item[4][0] for item in socket.getaddrinfo(host,port,type=socket.SOCK_STREAM)}
    if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):raise ValueError('ウェブ取込は公開サイトのURLに対応しています。ローカル・内部アドレスは取得しません。')
    return parts,host,port,sorted(addresses)[0]


def fetch_document(url):
    deadline=time.monotonic()+20
    for _ in range(4):
        parts,host,port,address=resolve_public(url)
        connection=http.client.HTTPConnection(host,port,timeout=10)
        try:
            connection.sock=socket.create_connection((address,port),timeout=10)
            if parts.scheme=='https':connection.sock=ssl.create_default_context().wrap_socket(connection.sock,server_hostname=host)
            connection.request('GET',(parts.path or '/')+('?' + parts.query if parts.query else ''),headers={'Host':host+(':'+str(port) if parts.port else ''),'User-Agent':'Potion/1.0','Accept':'text/html,text/plain','Accept-Encoding':'identity'})
            response=connection.getresponse()
            if response.status in (301,302,303,307,308):
                location=response.getheader('Location')
                if not location:raise ValueError('移動先を取得できません。')
                url=urljoin(url,location);continue
            if response.status!=200:raise ValueError('サイトを取得できません。ログインやアクセス許可が必要なサイトは対象外です。')
            kind=response.getheader('Content-Type','').lower()
            if not any(item in kind for item in ('text/html','text/plain','application/xhtml+xml')):raise ValueError('ウェブ取込はHTML・テキストのページに対応しています。')
            chunks=[];size=0
            while True:
                if time.monotonic()>deadline:raise ValueError('サイトの応答が時間内に完了しませんでした。')
                chunk=response.read(65536)
                if not chunk:break
                size+=len(chunk)
                if size>4*1024*1024:raise ValueError('ウェブページは4MB以下にしてください。')
                chunks.append(chunk)
            return b''.join(chunks),'website.html' if 'html' in kind else 'website.txt'
        finally:connection.close()
    raise ValueError('移動が多すぎるため取得を中止しました。')

def bookmark(url):
    """指定されたページの見出しだけを取得。画像・スクリプトは読み込まない。"""
    from html.parser import HTMLParser

    class Metadata(HTMLParser):
        in_title = False
        title = ''
        description = ''
        og = ''

        def handle_starttag(self, tag, attrs):
            if tag == 'title':
                self.in_title = True
            if tag == 'meta':
                fields = dict(attrs)
                key = fields.get('property') or fields.get('name')
                value = fields.get('content') or ''
                if key == 'og:title':
                    self.og = value
                if key in ('og:description', 'description'):
                    self.description = value

        def handle_endtag(self, tag):
            if tag == 'title':
                self.in_title = False

        def handle_data(self, data):
            if self.in_title:
                self.title += data[:300]

    raw, _ = fetch_document(url)
    parser = Metadata()
    parser.feed(raw.decode('utf-8', 'replace'))
    return {'title': (parser.og or parser.title).strip()[:300], 'description': parser.description.strip()[:800]}
