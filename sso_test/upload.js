async function upload({site, folder, name, size}, read) {
    const quote = s => "'" + encodeURIComponent(s.replaceAll("'", "''")) + "'";
    const api = location.origin + site.split("/").map(encodeURIComponent).join("/") + "/_api/";
    const dir = "web/GetFolderByServerRelativePath(decodedUrl=" + quote(folder) + ")";
    const full = folder + "/" + name;
    const file = "web/GetFileByServerRelativePath(decodedUrl=" + quote(full) + ")";
    let phase = "認証確認", sent = false;
    async function request(path, options = {}) {
        const response = await fetch(api + path, {
            mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store",
            ...options, headers: {Accept: "application/json;odata=verbose", ...options.headers}
        });
        if (!response.ok) throw new Error("HTTP " + response.status);
        const data = (await response.json()).d;
        if (!data) throw new Error();
        return data;
    }
    try {
        const user = await request("web/currentuser?$select=Id");
        if (!(user.Id > 0)) throw new Error();
        phase = "フォルダ確認";
        const dest = await request(dir + "?$select=ServerRelativePath,Exists");
        if (!dest.Exists || dest.ServerRelativePath?.DecodedUrl !== folder) throw new Error();
        phase = "書き込み準備";
        const digest = (await request("contextinfo", {method:"POST"})).GetContextWebInformation.FormDigestValue;
        if (!digest) throw new Error();

        const bytes = await read();
        if (bytes.length !== size) throw new Error();
        phase = "アップロード（同名は上書き）";
        sent = true;
        const written = await request(dir + "/Files/AddUsingPath(decodedUrl=" + quote(name) + ",overwrite=true)", {
            method: "POST", body: bytes,
            headers: {"Content-Type":"application/octet-stream", "X-RequestDigest":digest}
        });
        phase = "保存結果の確認";
        const fields = file + "?$select=ServerRelativePath,Length,Name,UniqueId,TimeCreated,TimeLastModified,ETag,UIVersionLabel";
        const saved = await request(fields);
        const path = saved.ServerRelativePath?.DecodedUrl;
        if (path !== full || saved.Length == null || Number(saved.Length) !== size ||
            (written.UniqueId && written.UniqueId !== saved.UniqueId) ||
            (written.ETag && written.ETag !== saved.ETag)) throw new Error();
        // 保存確認とは別に、既存のアクセス権を使うリンク (Direct) だけを要求する。
        let Link = null, LinkError = null;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        try {
            const options = {
                method: "POST", signal: controller.signal,
                headers: {"Content-Type":"application/json;odata=nometadata", "X-RequestDigest":digest},
                body: JSON.stringify({request:{createLink:true, settings:{linkKind:1}}})
            };
            let result;
            try {
                result = await request(file + "/ListItemAllFields/ShareLink", options);
            } catch (err) {
                if (!/^HTTP (400|404|405)$/.test(err.message)) throw err;
                const item = await request(file + "/ListItemAllFields?$select=Id,ParentList/Id&$expand=ParentList", {signal: controller.signal});
                const list = item.ParentList?.Id;
                if (!/^[a-f0-9-]{36}$/i.test(list) || !Number.isSafeInteger(item.Id)) throw err;
                result = await request("web/lists(guid'" + list + "')/items(" + item.Id + ")/ShareLink", options);
            }
            const shared = result.ShareLink ?? result;
            const info = shared.sharingLinkInfo ?? shared.SharingLinkInfo;
            const kind = info?.LinkKind ?? info?.linkKind;
            if (kind != null && ![1,"1","Direct"].includes(kind)) LinkError = "共有範囲が異なります";
            else if (typeof info?.Url === "string" && info.Url) Link = info.Url;
            else LinkError = "ShareLink 応答に URL がありません";
        } catch (error) {
            LinkError = /^HTTP [0-9]{3}$/.test(error.message) ? error.message :
                controller.signal.aborted ? "タイムアウト" : "ShareLink 通信または応答エラー";
        } finally { clearTimeout(timeout); }
        return JSON.stringify({
            Path: path, Length: Number(saved.Length), UniqueId: saved.UniqueId,
            Created: saved.TimeCreated, Modified: saved.TimeLastModified,
            Version: saved.UIVersionLabel, ETag: saved.ETag, Link, LinkError
        });
    } catch (error) {
        const http = /^HTTP [0-9]{3}$/.test(error.message) ? " " + error.message : "";
        return phase + "に失敗しました。" + http + (sent ? " 再試行前に送信先を確認してください。" : " ファイルは送信していません。");
    }
}

function start(key, args) {
    const task = {state: "pending"};
    Object.defineProperty(window, key, {value:task, configurable:true});
    upload(args, () => new Promise(resolve => {
        const bytes = new Uint8Array(args.size);
        let offset = 0;
        task.append = chunk => {
            const raw = atob(chunk);
            if (offset + raw.length > bytes.length) return "overflow";
            for (let i = 0; i < raw.length; i++) bytes[offset++] = raw.charCodeAt(i);
            return "ok";
        };
        task.send = () => {
            if (offset !== bytes.length) return "short";
            task.state = "pending";
            delete task.append;
            delete task.send;
            resolve(bytes);
            return "ok";
        };
        task.state = "ready";
    })).then(result => { task.state = result; });
    return "started";
}
