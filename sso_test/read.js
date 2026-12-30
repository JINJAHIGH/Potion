// 共有リンク自体の HTML ではなく、解決したファイルの本文だけを取得する。
function beginRead(key, link) {
    const task = {state:"pending"};
    Object.defineProperty(window, key, {value:task, configurable:true});
    const limit = 10 * 1024 * 1024;
    const quote = s => "'" + encodeURIComponent(s.replaceAll("'", "''")) + "'";
    const siteOf = path => (path.match(/^\/(sites|teams|personal)\/[^/]+/i)?.[0] || "")
        .split("/").map(encodeURIComponent).join("/");
    let step = "共有リンクの解決";
    async function get(path, binary = false) {
        const response = await fetch(location.origin + path, {
            mode:"same-origin", redirect:"error", credentials:"same-origin", cache:"no-store",
            headers:{Accept:binary ? "*/*" : "application/json;odata=verbose"}
        });
        if (!response.ok) throw Error("HTTP " + response.status);
        if (binary) return response;
        const item = (await response.json()).d;
        return item?.GetFileByUrl ?? item;
    }
    async function read() {
        const input = new URL(link);
        if (input.origin !== location.origin) throw Error();
        const raw = decodeURIComponent(input.pathname);
        const here = siteOf(decodeURIComponent(location.pathname));
        let path;
        // 通常のファイル URL と /:t:/r/ 形式には実体パスが含まれる。
        const direct = raw.replace(/^\/:[a-z]:\/r\//i, "/");
        if (!/^\/:[a-z]:\//i.test(direct) && /\.(md|markdown|txt|csv|json|xml|log|tsv|yaml|yml|ini|sql)$/i.test(direct))
            path = direct;
        else {
            const lookup = "/web/GetFileByUrl(@url)?@url=" + quote(link);
            let item;
            try { item = await get("/_api/SP.RemoteWeb(@url)" + lookup); }
            catch (err) {
                if (/^HTTP (401|403|429)$/.test(err.message)) throw err;
                item = await get(here + "/_api" + lookup);
            }
            path = item?.ServerRelativePath?.DecodedUrl ?? item?.ServerRelativeUrl;
        }
        if (!path?.startsWith("/") || path.includes("//") || /\/\.{1,2}(\/|$)/.test(path)) throw Error();
        const endpoint = siteOf(path) + "/_api/web/GetFileByServerRelativePath(decodedUrl=" + quote(path) + ")";
        step = "ファイル情報取得";
        const info = await get(endpoint + "?$select=ServerRelativePath,Name,Length");
        const size = Number(info.Length);
        if (info.ServerRelativePath?.DecodedUrl !== path || info.Length == null ||
            !Number.isSafeInteger(size) || size < 0 || !info.Name) throw Error();
        if (size > limit) return "10 MiB を超えるファイルは表示できません。";
        step = "本文取得";
        const response = await get(endpoint + "/$value", true);
        if (/text\/html/i.test(response.headers.get("content-type") || "")) throw Error();
        const bytes = new Uint8Array(size);
        const stream = response.body.getReader();
        let offset = 0;
        while (true) {
            const {value,done} = await stream.read();
            if (done) break;
            if (offset + value.length > size) { await stream.cancel(); throw Error(); }
            bytes.set(value, offset);
            offset += value.length;
        }
        if (offset !== size) throw Error();
        task.chunk = (pos, count) => btoa(String.fromCharCode(...bytes.subarray(pos,pos+count)));
        return JSON.stringify({Name:info.Name, Length:size});
    }
    read().then(state => task.state = state).catch(error => {
        task.state = step + "に失敗しました。" + (/^HTTP [0-9]{3}$/.test(error.message) ? " " + error.message : "");
    });
    return "started";
}
