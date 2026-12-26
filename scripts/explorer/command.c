/* Explorer runs the command in a COM surrogate. Never pass a filename through a shell. */
#define UNICODE
#define _UNICODE
#define COBJMACROS
#include <windows.h>
#include <shobjidl.h>
#include <shlwapi.h>
#include <strsafe.h>

#define CAP 32768
static const WCHAR key[] = L"Software\\Classes\\*\\shell\\Jinjahigh.Potion.Open";

static BOOL target(WCHAR *exe) {
    WCHAR owner[64], value[CAP];
    DWORD size = sizeof(owner);
    if (RegGetValueW(HKEY_CURRENT_USER, key, L"Owner", RRF_RT_REG_SZ, NULL, owner, &size)
        || lstrcmpW(owner, L"Jinjahigh.Potion")) return FALSE;
    size = sizeof(value);
    if (RegGetValueW(HKEY_CURRENT_USER, L"Software\\Classes\\*\\shell\\Jinjahigh.Potion.Open\\command",
                     NULL, RRF_RT_REG_SZ, NULL, value, &size) || value[0] != L'"') return FALSE;
    WCHAR *end = wcschr(value + 1, L'"');
    if (!end || lstrcmpW(end, L"\" -- \"%1\"")) return FALSE;
    *end = 0;
    if (PathIsRelativeW(value + 1) || lstrcmpiW(PathFindExtensionW(value + 1), L".exe")) return FALSE;
    return SUCCEEDED(StringCchCopyW(exe, CAP, value + 1));
}

static HRESULT launch(PCWSTR path) {
    WCHAR exe[CAP], args[CAP];
    if (!target(exe)) return HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND);
    if (path && (!*path || wcschr(path, L'"') || PathIsRelativeW(path))) return E_INVALIDARG;
    HRESULT hr = path ? StringCchPrintfW(args, CAP, L"\"%ls\" -- \"%ls\"", exe, path)
                      : StringCchPrintfW(args, CAP, L"\"%ls\"", exe);
    if (FAILED(hr)) return hr;
    STARTUPINFOW si = {sizeof(si)};
    PROCESS_INFORMATION pi;
    if (!CreateProcessW(exe, args, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi))
        return HRESULT_FROM_WIN32(GetLastError());
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return S_OK;
}

#ifdef MENU_LAUNCHER
int WINAPI WinMain(HINSTANCE app, HINSTANCE prev, LPSTR args, int show) {
    return FAILED(launch(NULL));
}
#else
static const CLSID clsid = {0xb34ea0e6,0xd3aa,0x4fd1,{0x90,0xe6,0x41,0x69,0xe2,0x90,0xdc,0xae}};
static LONG references;
static ULONG WINAPI retain(IExplorerCommand *self) { return InterlockedIncrement(&references); }
static ULONG WINAPI release(IExplorerCommand *self) { return InterlockedDecrement(&references); }
static HRESULT WINAPI query(IExplorerCommand *self, REFIID iid, void **out) {
    if (!out) return E_POINTER;
    *out = NULL;
    if (!IsEqualIID(iid,&IID_IUnknown) && !IsEqualIID(iid,&IID_IExplorerCommand)) return E_NOINTERFACE;
    *out = self;
    retain(self);
    return S_OK;
}
static HRESULT WINAPI title(IExplorerCommand *self, IShellItemArray *items, PWSTR *out) {
    return SHStrDupW(L"Potionで開く", out);
}
static HRESULT WINAPI icon(IExplorerCommand *self, IShellItemArray *items, PWSTR *out) {
    WCHAR exe[CAP], location[CAP];
    *out = NULL;
    if (!target(exe) || FAILED(StringCchPrintfW(location, CAP, L"\"%ls\",0", exe))) return E_NOTIMPL;
    return SHStrDupW(location, out);
}
static HRESULT WINAPI tip(IExplorerCommand *self, IShellItemArray *items, PWSTR *out) {
    *out = NULL;
    return E_NOTIMPL;
}
static HRESULT WINAPI canonical(IExplorerCommand *self, GUID *out) { *out = clsid; return S_OK; }
static HRESULT WINAPI state(IExplorerCommand *self, IShellItemArray *items, BOOL slow, EXPCMDSTATE *out) {
    DWORD count = 0;
    WCHAR exe[CAP];
    *out = items && SUCCEEDED(IShellItemArray_GetCount(items,&count)) && count == 1 && target(exe)
         ? ECS_ENABLED : ECS_HIDDEN;
    return S_OK;
}
static HRESULT WINAPI invoke(IExplorerCommand *self, IShellItemArray *items, IBindCtx *ctx) {
    IShellItem *item;
    DWORD count;
    if (!items || FAILED(IShellItemArray_GetCount(items,&count)) || count != 1) return E_INVALIDARG;
    HRESULT hr = IShellItemArray_GetItemAt(items,0,&item);
    if (FAILED(hr)) return hr;
    PWSTR path = NULL;
    hr = IShellItem_GetDisplayName(item,SIGDN_FILESYSPATH,&path);
    IShellItem_Release(item);
    if (SUCCEEDED(hr)) hr = launch(path);
    CoTaskMemFree(path);
    return hr;
}
static HRESULT WINAPI flags(IExplorerCommand *self, EXPCMDFLAGS *out) { *out = ECF_DEFAULT; return S_OK; }
static HRESULT WINAPI children(IExplorerCommand *self, IEnumExplorerCommand **out) { *out = NULL; return E_NOTIMPL; }

/* Both objects are stateless singletons. Keep the DLL loaded while either has clients. */
static IExplorerCommandVtbl methods = {query,retain,release,title,icon,tip,canonical,state,invoke,flags,children};
static IExplorerCommand command = {&methods};
static ULONG WINAPI factory_add(IClassFactory *self) { return InterlockedIncrement(&references); }
static ULONG WINAPI factory_release(IClassFactory *self) { return InterlockedDecrement(&references); }
static HRESULT WINAPI factory_query(IClassFactory *self, REFIID iid, void **out) {
    if (!out) return E_POINTER;
    *out = NULL;
    if (!IsEqualIID(iid,&IID_IUnknown) && !IsEqualIID(iid,&IID_IClassFactory)) return E_NOINTERFACE;
    factory_add(self);
    *out = self;
    return S_OK;
}
static HRESULT WINAPI create(IClassFactory *self, IUnknown *outer, REFIID iid, void **out) {
    if (outer) return CLASS_E_NOAGGREGATION;
    return query(&command,iid,out);
}
static HRESULT WINAPI lock_server(IClassFactory *self, BOOL lock) {
    if (lock) factory_add(self); else factory_release(self);
    return S_OK;
}
static IClassFactoryVtbl factory_methods = {factory_query,factory_add,factory_release,create,lock_server};
static IClassFactory factory = {&factory_methods};

HRESULT WINAPI DllGetClassObject(REFCLSID id, REFIID iid, void **out) {
    if (!IsEqualCLSID(id,&clsid)) return CLASS_E_CLASSNOTAVAILABLE;
    return factory_query(&factory,iid,out);
}
HRESULT WINAPI DllCanUnloadNow(void) {
    return InterlockedCompareExchange(&references,0,0) ? S_FALSE : S_OK;
}
#endif
