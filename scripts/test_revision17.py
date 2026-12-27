"""0.1.17の即時操作と保護ページを隔離Edgeで検証する。"""
import sys
import json
import tempfile
import threading
import time
from pathlib import Path
ROOT=Path(__file__).absolute().parents[1];sys.path.insert(0,str(ROOT))
from potion.storage import Store,blank
from potion.server import Server
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.common.action_chains import ActionChains
from selenium.webdriver.common.keys import Keys

with tempfile.TemporaryDirectory(prefix='potion-17-') as folder:
 store=Store(folder);server=Server(store)
 # ページ切替時に空のタブが片付けられないよう、両方にタイトルを入れておく。
 doc=blank();doc['content'][0]['content']=[{'type':'text','text':'開始ページ'}];a=store.create(doc)
 doc=blank();doc['content'][0]['content']=[{'type':'text','text':'読込試験'}];b=store.create(doc)
 thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
 options=webdriver.EdgeOptions();options.add_argument('--headless=new');options.add_argument('--window-size=1280,900')
 driver=webdriver.Edge(options=options);wait=WebDriverWait(driver,40);js=driver.execute_script
 def saved():wait.until(lambda d:d.find_element(By.ID,'status').text=='保存済み')
 def click(selector):
  element=driver.find_element(By.CSS_SELECTOR,selector)
  if selector.endswith('.tab-close'):ActionChains(driver).move_to_element(element).perform()
  element.click()
 def current():return js("return document.querySelector('.tab-select[aria-selected=true]').id.slice(4)")
 try:
  driver.get(server.origin+'/#'+server.token);saved()
  click('#recent-label');assert not driver.find_element(By.ID,'recent-pages').is_displayed();click('#recent-label')
  click('#pages-label');assert not driver.find_element(By.ID,'pages').is_displayed();click('#pages-label')
  target=b['id'] if current()!=b['id'] else a['id']
  original_read=store.read;gate=threading.Event()
  def slow_read(key,*args,**kwargs):
   if key==target:gate.wait(10)
   return original_read(key,*args,**kwargs)
  store.read=slow_read
  click('#pages .page-row[data-id="'+target+'"]')
  WebDriverWait(driver,2).until(lambda d:d.find_element(By.ID,'page-loading').is_displayed())
  assert current()==target
  gate.set();store.read=original_read;saved()
  print('PASS immediate tab and loading overlay; collapsible sections',flush=True)
  original_save=store.save;gate=threading.Event()
  def slow_save(*args):gate.wait(10);return original_save(*args)
  store.save=slow_save
  js("noteEditor.commands.insertContentAt(noteEditor.state.doc.content.size,{type:'paragraph',content:[{type:'text',text:'閉じても保持する'}]})")
  closing=current();click('.document-tab[data-id="'+closing+'"] .tab-close')
  WebDriverWait(driver,2).until(lambda d:not d.find_elements(By.ID,'tab-'+closing))
  gate.set();store.save=original_save
  wait.until(lambda d:'閉じても保持する' in json.dumps(store.read(closing)['document'],ensure_ascii=False))
  print('PASS immediate close and background persistence',flush=True)
  saved();failing=current()
  def fail_save(*args):raise OSError('模擬失敗')
  store.save=fail_save
  js("noteEditor.commands.insertContentAt(noteEditor.state.doc.content.size,{type:'paragraph',content:[{type:'text',text:'失敗から戻す'}]})")
  click('.document-tab[data-id="'+failing+'"] .tab-close')
  wait.until(lambda d:d.find_elements(By.ID,'tab-'+failing) and '戻しました' in d.find_element(By.ID,'notice').text)
  assert '失敗から戻す' in driver.find_element(By.ID,'editor').text
  store.save=original_save;click('#retry');saved()
  print('PASS failed close restores tab and content',flush=True)
  # Folder creation is visible before the server mutation completes.
  original_update=server.tree.update;gate=threading.Event()
  def slow_update(*args):gate.wait(10);return original_update(*args)
  server.tree.update=slow_update
  ActionChains(driver).context_click(driver.find_element(By.ID,'pages')).perform()
  driver.find_element(By.XPATH,"//button[contains(.,'フォルダ作成')]").click();driver.switch_to.alert.send_keys('即時フォルダ');driver.switch_to.alert.accept()
  WebDriverWait(driver,2).until(lambda d:'即時フォルダ' in d.find_element(By.ID,'pages').text)
  gate.set();server.tree.update=original_update
  wait.until(lambda d:any(n.get('name')=='即時フォルダ' for n in server.tree.read(store.names())['nodes']))
  folder_id=next(n['id'] for n in server.tree.read(store.names())['nodes'] if n.get('name')=='即時フォルダ')
  ActionChains(driver).context_click(driver.find_element(By.CSS_SELECTOR,'.tree-row[data-id="'+folder_id+'"]')).perform()
  driver.find_element(By.XPATH,"//button[contains(.,'フォルダの色を変更')]").click()
  assert len(driver.find_elements(By.CSS_SELECTOR,'.color-dialog button[aria-label]'))==7
  click('.color-dialog [aria-label="青"]')
  wait.until(lambda d:any(n.get('color')=='#458bc4' for n in server.tree.read(store.names())['nodes']))
  print('PASS immediate folder creation and seven color choices',flush=True)
  # Failed drag/drop is reverted while the server request is delayed.
  move_id=current();gate=threading.Event();entered=threading.Event()
  def failed_update(*args):entered.set();gate.wait(10);raise OSError('模擬移動失敗')
  server.tree.update=failed_update
  source=driver.find_element(By.CSS_SELECTOR,'.tree-row[data-id="'+move_id+'"]')
  target_row=driver.find_element(By.CSS_SELECTOR,'.tree-row[data-id="'+folder_id+'"]')
  ActionChains(driver).drag_and_drop(source,target_row).perform()
  WebDriverWait(driver,3).until(lambda d:d.find_element(By.CSS_SELECTOR,'.tree-row[data-id="'+move_id+'"]').get_attribute('style').find('--depth: 1')>=0)
  assert entered.wait(5)
  gate.set()
  wait.until(lambda d:d.find_element(By.CSS_SELECTOR,'.tree-row[data-id="'+move_id+'"]').get_attribute('style').find('--depth: 0')>=0)
  server.tree.update=original_update
  original_delete=server.tree.delete;gate=threading.Event()
  def failed_delete(*args):gate.wait(10);raise OSError('模擬削除失敗')
  server.tree.delete=failed_delete
  ActionChains(driver).context_click(driver.find_element(By.CSS_SELECTOR,'.tree-row[data-id="'+folder_id+'"]')).perform()
  driver.find_element(By.XPATH,"//button[contains(.,'フォルダを削除')]").click();driver.switch_to.alert.accept()
  WebDriverWait(driver,2).until(lambda d:not d.find_elements(By.CSS_SELECTOR,'.tree-row[data-id="'+folder_id+'"]'))
  gate.set()
  wait.until(lambda d:d.find_elements(By.CSS_SELECTOR,'.tree-row[data-id="'+folder_id+'"]'))
  server.tree.delete=original_delete
  print('PASS immediate move/delete and failure rollback',flush=True)
  # Protection, close, password prompt, wrong password, and restored content.
  saved();protected=current()
  js("window.dispatchEvent(new CustomEvent('potion-action',{detail:'password'}))")
  wait.until(lambda d:d.find_elements(By.CSS_SELECTOR,'.password-dialog'))
  fields=driver.find_elements(By.CSS_SELECTOR,'.password-dialog input');fields[0].send_keys('試験パスワード');fields[1].send_keys('試験パスワード')
  driver.find_element(By.XPATH,"//dialog//button[text()='保護する']").click()
  wait.until(lambda d:json.loads(store.path(protected).read_bytes()).get('format')=='potion-locked')
  wait.until(lambda d:js("return document.getElementById('tab-'+arguments[0])?.textContent.includes('🔒')",protected))
  click('.document-tab[data-id="'+protected+'"] .tab-close')
  wait.until(lambda d:not d.find_elements(By.ID,'tab-'+protected))
  click('#pages .page-row[data-id="'+protected+'"]')
  wait.until(lambda d:d.find_elements(By.CSS_SELECTOR,'.password-dialog input'))
  driver.find_element(By.CSS_SELECTOR,'.password-dialog input').send_keys('wrong')
  driver.find_element(By.XPATH,"//dialog//button[text()='開く']").click()
  wait.until(lambda d:d.find_elements(By.CSS_SELECTOR,'.password-dialog input'))
  driver.find_element(By.CSS_SELECTOR,'.password-dialog input').send_keys('試験パスワード')
  driver.find_element(By.XPATH,"//dialog//button[text()='開く']").click();saved()
  assert '失敗から戻す' in driver.find_element(By.ID,'editor').text
  assert driver.find_element(By.ID,'updated-at').text.startswith('最終更新：')
  assert driver.find_element(By.ID,'updated-at').get_attribute('title')
  print('PASS password protection, wrong-password retry, reopen and timestamp',flush=True)
  for seconds,expected in [(59,'たった今'),(60,'1分前'),(3599,'59分前'),(3600,'1時間前'),(86399,'23時間前'),(86400,'1日前'),(172799,'1日前')]:
   js("window.realNow ||= Date.now;Date.now=()=>new Date(Note.pageMetadata().updatedAt).getTime()+arguments[0]*1000;dispatchEvent(new Event('resize'))",seconds)
   assert driver.find_element(By.ID,'updated-at').text=='最終更新：'+expected
  js("Date.now=()=>new Date(Note.pageMetadata().updatedAt).getTime()+172800000;dispatchEvent(new Event('resize'))")
  assert driver.find_element(By.ID,'updated-at').text=='最終更新：'+driver.find_element(By.ID,'updated-at').get_attribute('title')
  js("Date.now=window.realNow;dispatchEvent(new Event('resize'))")
  print('PASS relative timestamp boundaries and exact hover',flush=True)
  # PDF command invokes browser printing; actual OS picker is checked separately.
  js("window.print=()=>window.printCalled=true;window.dispatchEvent(new CustomEvent('potion-action',{detail:'print'}))")
  wait.until(lambda d:js('return window.printCalled===true'))
  driver.set_window_size(500,900)
  # 折り返しは厳密に2行で止まり、幅が足りなければ横方向にスクロールする。
  target=js("return 1+Math.max(1,Math.floor((document.getElementById('tabs').offsetWidth+3)/115))*5")
  while len(driver.find_elements(By.CSS_SELECTOR,'.document-tab'))<target:
   before=len(driver.find_elements(By.CSS_SELECTOR,'.document-tab'));click('#new-tab')
   WebDriverWait(driver,3).until(lambda d:len(d.find_elements(By.CSS_SELECTOR,'.document-tab'))>before)
   js("noteEditor.commands.insertContent('タブ行数の検証')")
  wait.until(lambda d:js("const tabs=document.getElementById('tabs');return tabs.clientHeight===71 && tabs.scrollHeight===71 && tabs.scrollWidth>tabs.clientWidth && tabs.scrollLeft>0"))
  driver.set_window_size(1280,900)
  print('PASS exactly two tab rows and horizontal overflow',flush=True)
  (ROOT/'output').mkdir(exist_ok=True);driver.save_screenshot(str(ROOT/'output/revision17.png'))
  print('PASS PDF print command',flush=True)
 finally:
  gate.set();driver.quit();server.shutdown();thread.join();server.server_close()
