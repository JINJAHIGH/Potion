/* Read-only smoke test against the built DLL. Does not install a package or open a document. */
#define UNICODE
#define _UNICODE
#define COBJMACROS
#include <windows.h>
#include <shlobj.h>
#include <stdio.h>

#define CHECK(expr) do { if (!(expr)) { fprintf(stderr, "Failed line %d: %s\n", __LINE__, #expr); return 1; } } while (0)
typedef HRESULT (WINAPI *GetFactory)(REFCLSID, REFIID, void **);
typedef HRESULT (WINAPI *CanUnload)(void);

int main(void) {
    CHECK(SUCCEEDED(CoInitializeEx(NULL, COINIT_APARTMENTTHREADED)));
    WCHAR path[MAX_PATH];
    CHECK(GetFullPathNameW(L"PotionMenu.dll", MAX_PATH, path, NULL));
    HMODULE dll = LoadLibraryW(path);
    CHECK(dll);
    GetFactory get = (GetFactory)GetProcAddress(dll,"DllGetClassObject");
    CanUnload unload = (CanUnload)GetProcAddress(dll,"DllCanUnloadNow");
    CHECK(get && unload && unload() == S_OK);
    CLSID id;
    CHECK(SUCCEEDED(CLSIDFromString(L"{B34EA0E6-D3AA-4FD1-90E6-4169E290DCAE}", &id)));
    IClassFactory *factory;
    CHECK(SUCCEEDED(get(&id, &IID_IClassFactory, (void **)&factory)));
    IExplorerCommand *command;
    CHECK(SUCCEEDED(IClassFactory_CreateInstance(factory,NULL,&IID_IExplorerCommand,(void **)&command)));
    IClassFactory_Release(factory);
    CHECK(unload() == S_FALSE);
    PWSTR title;
    CHECK(SUCCEEDED(IExplorerCommand_GetTitle(command, NULL, &title)));
    CHECK(!lstrcmpW(title,L"Potionで開く"));
    CoTaskMemFree(title);
    EXPCMDSTATE state;
    CHECK(SUCCEEDED(IExplorerCommand_GetState(command, NULL, FALSE, &state)) && state == ECS_HIDDEN);
    CHECK(IExplorerCommand_Invoke(command, NULL, NULL)==E_INVALIDARG);
    IShellItem *item;
    IShellItemArray *items;
    CHECK(SUCCEEDED(SHCreateItemFromParsingName(path, NULL, &IID_IShellItem, (void **)&item)));
    CHECK(SUCCEEDED(SHCreateShellItemArrayFromShellItem(item, &IID_IShellItemArray, (void **)&items)));
    CHECK(SUCCEEDED(IExplorerCommand_GetState(command, items, FALSE, &state)));
    PWSTR location;
    HRESULT hr = IExplorerCommand_GetIcon(command,items,&location);
    if (state == ECS_ENABLED) {
        CHECK(SUCCEEDED(hr) && location && wcsstr(location,L".exe\",0"));
        CoTaskMemFree(location);
        puts("PASS: existing Potion target found, state enabled and icon resolved");
    } else {
        CHECK(state == ECS_HIDDEN && hr == E_NOTIMPL);
        puts("No registered target, command hidden");
    }
    IShellItemArray_Release(items);
    IShellItem_Release(item);
    IExplorerCommand_Release(command);
    CHECK(unload()==S_OK);
    FreeLibrary(dll);
    CoUninitialize();
    puts("PASS: COM factory, command title, selection and unload");
    return 0;
}
