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
        let saved;
        try {
            saved = await request(fields + ",LinkingUri,LinkingUrl");
        } catch (error) {
            // リンク用プロパティが未対応の場合も、書き込みは繰り返さない。
            if (error.message !== "HTTP 400") throw error;
            saved = await request(fields);
        }
        const path = saved.ServerRelativePath?.DecodedUrl;
        if (path !== full || saved.Length == null || Number(saved.Length) !== size ||
            (written.UniqueId && written.UniqueId !== saved.UniqueId) ||
            (written.ETag && written.ETag !== saved.ETag)) throw new Error();
        return JSON.stringify({
            Path: path, Length: Number(saved.Length), UniqueId: saved.UniqueId,
            Created: saved.TimeCreated, Modified: saved.TimeLastModified,
            Version: saved.UIVersionLabel, ETag: saved.ETag,
            Link: saved.LinkingUri?.DecodedUrl || saved.LinkingUri?.Url ||
                (typeof saved.LinkingUri === "string" && saved.LinkingUri) || saved.LinkingUrl || null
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
