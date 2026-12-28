"""隔離Edgeで実施するPythonのブラウザ試験。Node.js不要。"""
import sys
import json
import tempfile
import threading
from pathlib import Path
ROOT=Path(__file__).absolute().parents[1]
sys.path.insert(0,str(ROOT))
from potion.storage import Store,blank
from potion.server import Server
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.common.action_chains import ActionChains
from unittest.mock import patch
from selenium.webdriver.support.ui import WebDriverWait

def main():
 with tempfile.TemporaryDirectory(prefix='potion-edge-') as folder:
  store=Store(Path(folder));server=Server(store)
  thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
  options=webdriver.EdgeOptions();options.add_argument('--headless=new');options.add_argument('--window-size=1280,900')
  driver=None
  try:
   driver=webdriver.Edge(options=options);wait=WebDriverWait(driver,30)
   driver.get(server.origin+'/#'+server.token)
   js=driver.execute_script
   wait.until(lambda d:d.find_element(By.ID,'status').text=='未入力')
   assert not driver.find_elements(By.ID,'storage')
   assert 'MY WORKSPACE' not in driver.find_element(By.TAG_NAME,'body').text
   assert driver.find_element(By.ID,'version').text.startswith('0.1.')
   js("noteEditor.commands.insertContent('日本語テスト');")
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   driver.refresh();wait.until(lambda d:'日本語テスト' in d.find_element(By.ID,'editor').text)
   print('次の検証へ',flush=True)
   # 初回保存を遅らせてもタブと編集が先に使える。
   original=store.save
   gate=threading.Event()
   def slow(*args,**kwargs):
    gate.wait(8);return original(*args,**kwargs)
   store.save=slow
   count=len(driver.find_elements(By.CSS_SELECTOR,'.document-tab'))
   driver.find_element(By.ID,'new-tab').click()
   WebDriverWait(driver,2).until(lambda d:len(d.find_elements(By.CSS_SELECTOR,'.document-tab'))==count+1)
   js("noteEditor.commands.insertContent('初回保存中の追記');")
   assert driver.find_element(By.ID,'status').text!='保存済み'
   gate.set();store.save=original
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   driver.refresh();wait.until(lambda d:'初回保存中の追記' in d.find_element(By.ID,'editor').text)
   print('次の検証へ',flush=True)
   # 書式の保存・復元、Undo/Redo。
   js("noteEditor.commands.setContent({type:'doc',attrs:{icon:'🌟'},content:[{type:'pageTitle',content:[{type:'text',text:'書式試験'}]},{type:'paragraph',content:[{type:'text',text:'色と強調',marks:[{type:'textColor',attrs:{color:'#7952dc'}},{type:'highlight'}]}]}]});")
   js("noteEditor.view.dispatch(noteEditor.state.tr.setDocAttribute('icon','🌟'))")
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   driver.refresh();wait.until(lambda d:d.find_elements(By.CSS_SELECTOR,'mark'))
   assert driver.find_element(By.CSS_SELECTOR,'mark').text=='色と強調'
   wait.until(lambda d:'🌟' in d.find_element(By.ID,'pages').text)
   # 範囲選択から実際の文字色メニューとハイライトを操作。
   js("const from=noteEditor.state.doc.firstChild.nodeSize+1;noteEditor.commands.setTextSelection({from,to:from+4})")
   driver.find_element(By.CSS_SELECTOR,'[data-format="color"]').click()
   driver.find_element(By.XPATH,"//button[.//strong[text()='赤']]").click()
   assert js("return noteEditor.getJSON().content[1].content[0].marks.some(m=>m.type==='textColor'&&m.attrs.color==='#d44c47')")
   assert js("return getComputedStyle(document.querySelector('.tiptap mark')).color")=='rgb(212, 76, 71)'
   # 画像・表・列、Undo/Redoの保存と復元。
   driver.find_element(By.ID,'image-file').send_keys(str(ROOT/'assets/potion-purple-48.png'))
   wait.until(lambda d:d.find_elements(By.CSS_SELECTOR,'.image-block img'))
   js("noteEditor.commands.insertContentAt(noteEditor.state.doc.content.size,[{type:'columns',content:[{type:'column',content:[{type:'paragraph',content:[{type:'text',text:'左列'}]}]},{type:'column',content:[{type:'paragraph',content:[{type:'text',text:'右列'}]}]}]}])")
   js("noteEditor.chain().focus('end').insertTable({rows:2,cols:2,withHeaderRow:true}).run()")
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   driver.refresh();wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   assert driver.find_elements(By.CSS_SELECTOR,'.image-block img') and driver.find_elements(By.CSS_SELECTOR,'table') and len(driver.find_elements(By.CSS_SELECTOR,'.potion-column'))==2
   js("noteEditor.chain().focus('end').insertContent('Undo試験').run();noteEditor.commands.undo()")
   assert 'Undo試験' not in driver.find_element(By.ID,'editor').text
   js("noteEditor.commands.redo()")
   assert 'Undo試験' in driver.find_element(By.ID,'editor').text
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   # 複数行のブロックとハンドルの中心を、実際の文字の矩形で比較。
   js("noteEditor.commands.insertContentAt(noteEditor.state.doc.content.size,{type:'paragraph',content:[{type:'text',text:'複数行の位置確認 '.repeat(30)}]})")
   paragraph=next(e for e in driver.find_elements(By.CSS_SELECTOR,'.tiptap p') if '複数行の位置確認' in e.text)
   ActionChains(driver).move_to_element(paragraph).perform()
   positions=js("const p=arguments[0],walker=document.createTreeWalker(p,NodeFilter.SHOW_TEXT);const text=walker.nextNode();const range=document.createRange();range.setStart(text,0);range.setEnd(text,1);const a=p.getBoundingClientRect(),b=document.getElementById('drag-block').getBoundingClientRect();return [a.top+a.height/2,b.top+b.height/2,b.height]",paragraph)
   assert abs(positions[0]-positions[1])<6,positions
   assert 12<=positions[2]<=24,positions
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   (ROOT/'output').mkdir(exist_ok=True)
   driver.save_screenshot(str(ROOT/'output/revision-editor.png'))
   print('次の検証へ',flush=True)
   # 保存失敗時は編集を保持し、同じIDへ再試行する。
   def fail(*args,**kwargs):raise OSError('模擬保存失敗')
   store.save=fail
   driver.find_element(By.ID,'new-tab').click()
   js("noteEditor.commands.insertContent('初回入力の保存失敗')")
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存できていません')
   js("noteEditor.commands.insertContent('失敗後も保持する本文')")
   store.save=original
   driver.find_element(By.ID,'retry').click()
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   assert '失敗後も保持する本文' in driver.find_element(By.ID,'editor').text
   print('次の検証へ',flush=True)
   # フォルダー折りたたみ、検索中の折りたたみ、色の変更と再読込み。
   child=store.create();state=server.tree.read(store.list())
   state=server.tree.update(state['revision'],{'operation':'folder','name':'検証フォルダ','parent':None},store.list());folder_id=state['id']
   server.tree.update(state['revision'],{'operation':'move','id':child['id'],'parent':folder_id},store.list())
   driver.refresh();wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
   folder_selector='.folder-row[data-id="'+folder_id+'"]';child_selector='.page-row[data-id="'+child['id']+'"]'
   driver.find_element(By.CSS_SELECTOR,folder_selector).click()
   wait.until(lambda d:not d.find_elements(By.CSS_SELECTOR,child_selector))
   driver.find_element(By.CSS_SELECTOR,folder_selector).click()
   assert driver.find_elements(By.CSS_SELECTOR,child_selector)
   ActionChains(driver).context_click(driver.find_element(By.CSS_SELECTOR,folder_selector)).perform()
   driver.find_element(By.XPATH,"//button[contains(.,'フォルダの色を変更')]").click()
   driver.find_element(By.CSS_SELECTOR,'.color-dialog [aria-label="緑"]').click()
   wait.until(lambda d:'#4a996b' in str(server.tree.read(store.list())))
   print('次の検証へ',flush=True)
   # 閉じた直後と、再進入して0.1秒後の一時表示を区別する。
   driver.find_element(By.ID,'sidebar-pin').click()
   assert 'sidebar-collapsed' in driver.find_element(By.ID,'workspace').get_attribute('class')
   ActionChains(driver).move_to_element(driver.find_element(By.ID,'editor')).perform()
   ActionChains(driver).move_to_element(driver.find_element(By.CSS_SELECTOR,'.brand img')).perform()
   wait.until(lambda d:'sidebar-preview' in d.find_element(By.ID,'workspace').get_attribute('class'))
   js("document.getElementById('sidebar').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))")
   assert 'sidebar-pinned' in driver.find_element(By.ID,'workspace').get_attribute('class')
   print('次の検証へ',flush=True)
   # 書出しの選択・キャンセル（OSダイアログの応答だけを模擬）。
   chosen=Path(folder)/'chosen.md'
   with patch('potion.export_dialog.choose_export',return_value=str(chosen)), patch.object(store,'open_export',return_value={'ok': True}) as opened:
    js("window.dispatchEvent(new CustomEvent('potion-action',{detail:{format:'markdown'}}))")
    wait.until(lambda d:chosen.is_file() and opened.called)
    assert opened.call_args.args[1]=='folder'
   with patch('potion.export_dialog.choose_export',return_value=None) as picker:
    js("window.dispatchEvent(new CustomEvent('potion-action',{detail:{format:'markdown'}}))")
    wait.until(lambda d:picker.called)
   print('外観と設定',flush=True)
   assert not driver.find_elements(By.ID,'theme')
   driver.find_element(By.ID,'settings').click();wait.until(lambda d:d.find_elements(By.CSS_SELECTOR,'.settings-dialog'))
   driver.find_element(By.ID,'settings-tab-2').click()
   driver.find_element(By.ID,'settings-tab-2').send_keys(Keys.HOME)
   assert driver.find_element(By.ID,'settings-tab-0').get_attribute('aria-selected')=='true'
   driver.find_element(By.ID,'settings-tab-0').send_keys(Keys.ARROW_RIGHT)
   assert driver.find_element(By.ID,'settings-tab-1').get_attribute('aria-selected')=='true'
   assert js("return document.querySelector('[name=theme]').value")=='system'
   js("const theme=document.querySelector('[name=theme]');theme.value='dark';theme.dispatchEvent(new Event('input',{bubbles:true}))")
   wait.until(lambda d:'dark' in d.find_element(By.TAG_NAME,'body').get_attribute('class'))
   driver.find_element(By.ID,'settings-tab-1').send_keys(Keys.END)
   wait.until(lambda d:js("return !document.querySelector('#settings-panel-2').getAnimations().some(a=>a.playState==='running')"))
   assert js("return [...document.querySelectorAll('.settings-panel')].filter(p=>!p.hidden&&!p.inert).length")==1
   assert js("const p=document.querySelector('#settings-panel-2'),r=p.getBoundingClientRect(),center=r.left+r.width/2;return [...p.children].every(e=>{const b=e.getBoundingClientRect();return Math.abs(b.left+b.width/2-center)<2})")
   js("document.body.classList.add('no-motion')")
   assert js("return getComputedStyle(document.querySelector('.settings-tabs'),'::before').transitionDuration")=='0s'
   js("document.body.classList.remove('no-motion')")
   wait.until(lambda d:js("return !document.querySelector('#settings-panel-2').getAnimations().some(a=>a.playState==='running')"))
   info=driver.find_element(By.ID,'settings-panel-2').text
   assert 'Potion' in info and 'アップデートを確認' in info and 'ノートの保存先' not in info and '個人設定' not in info
   assert js("return getComputedStyle(document.querySelector('.update-check')).backgroundColor")!='rgba(0, 0, 0, 0)'
   driver.save_screenshot(str(ROOT/'output/revision-settings.png'))
   driver.find_element(By.CSS_SELECTOR,'.settings-footer button:nth-child(2)').click()
   print('競合・保護・終了時保存',flush=True)
   # 外部変更を保持し、競合した本文を別ページに救出。
   active_id=driver.find_element(By.CSS_SELECTOR,'.tab-select[aria-selected="true"]').get_attribute('id')[4:]
   path=store.root/'pages'/(active_id+'.potion.json')
   payload=json.loads(path.read_text(encoding='utf-8'))
   payload['document']['content'][0]['content']=[{'type':'text','text':'外部変更を保持'}]
   path.write_text(json.dumps(payload,ensure_ascii=False),encoding='utf-8')
   js("noteEditor.chain().focus('end').insertContent('競合本文の救出').run()")
   wait.until(lambda d:d.find_element(By.ID,'status').text=='保存できていません')
   assert '外部変更を保持' in path.read_text(encoding='utf-8')
   assert list((store.root/'recovery').glob('*.json'))
   driver.find_element(By.ID,'protect').click()
   wait.until(lambda d:d.find_element(By.ID,'status').text=='別ページに保存済み')
   assert '競合本文の救出' in driver.find_element(By.ID,'editor').text
   # 実IMEではなく、変換中ショートカット抑止のイベント試験。
   assert js("window.compositionActions=0;addEventListener('potion-action',()=>window.compositionActions++);document.dispatchEvent(new KeyboardEvent('keydown',{key:'n',ctrlKey:true,isComposing:true,bubbles:true}));return window.compositionActions") == 0
   # 終了要求は本文を保存してから画面を閉じる（window.closeのみ置換）。
   js("window.close=()=>{window.testClosed=true};noteEditor.chain().focus('end').insertContent('終了時保存を確認').run();window.dispatchEvent(new CustomEvent('potion-action',{detail:'exit'}))")
   wait.until(lambda d:js('return window.testClosed===true'))
   assert driver.find_element(By.ID,'status').text=='終了しました'
   assert any('終了時保存を確認' in p.read_text(encoding='utf-8') for p in (store.root/'pages').glob('*.potion.json'))
   print('PASS: Node不要Edge試験（起動・日本語保存復元・遅延初回保存・書式・絵文字・外観・情報）')
  except Exception:
   if driver:
    print(driver.find_element(By.ID,'status').text,flush=True)
    print(driver.find_element(By.ID,'notice').text,flush=True)
   raise
  finally:
   if driver:driver.quit()
   server.shutdown();server.server_close();thread.join()
if __name__=='__main__':main()
