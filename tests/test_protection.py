import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from potion.storage import Store, blank, ConflictError
from potion import protection

class ProtectionTests(unittest.TestCase):
 def setUp(self):
  self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
  self.store=Store(self.temp.name)
  token=protection.credentials.set({});self.addCleanup(protection.credentials.reset,token)
  self.doc=blank();self.doc['content'][0]['content']=[{'type':'text','text':'秘密のページ'}]
  self.page=self.store.create(self.doc)
 def protect(self):
  return self.store.protect(self.page['id'],self.page['revision'],'テストのパスワード')
 def test_save_restart_password_backup_and_recovery(self):
  key=self.page['id'];changed=blank();changed['content'][0]['content']=[{'type':'text','text':'更新した秘密'}]
  self.store.draft('client',{**self.page,'document':self.doc,'assets':{}})
  result=self.protect()
  self.assertEqual(self.store.read(key)['document'],self.doc)
  saved=self.store.save(key,result['revision'],changed,{})
  self.store.draft('client',{'id':key,'revision':saved['revision'],'document':changed,'assets':{}})
  for path in [*self.store.pages.glob('*'),*(self.store.root/'recovery').glob('*')]:
   self.assertTrue(protection.locked(json.loads(path.read_bytes())))
   self.assertNotIn('秘密',path.read_text())
  protection.credentials.set({});fresh=Store(self.temp.name)
  self.assertTrue(fresh.list()[0]['protected'])
  with self.assertRaises(protection.PasswordRequired):fresh.read(key)
  with self.assertRaises(protection.PasswordRequired):fresh.unlock(key,'違うパスワード')
  fresh.unlock(key,'テストのパスワード')
  self.assertEqual(fresh.read(key)['document'],changed)
  self.assertEqual(fresh.read(key)['revision'],saved['revision'])
  restored=fresh.restore(fresh.recoveries()[0]['id'])
  self.assertTrue(fresh.read(restored['id'])['protected'])
  self.assertEqual(fresh.read(restored['id'])['document'],changed)
 def test_conflict_failure_and_session_isolation(self):
  key=self.page['id'];raw=self.store.path(key).read_bytes()
  with self.assertRaises(ConflictError):self.store.protect(key,'wrong','password')
  with patch('potion.storage.atomic_write',side_effect=OSError('failure')):
   with self.assertRaises(OSError):self.protect()
  self.assertEqual(self.store.path(key).read_bytes(),raw)
  result=self.protect();token=protection.credentials.set({})
  try:
   with self.assertRaises(protection.PasswordRequired):self.store.read(key)
   with self.assertRaises(protection.PasswordRequired):self.store.draft('other',{'id':key,'document':self.doc,'assets':{}})
  finally:protection.credentials.reset(token)
  self.assertEqual(self.store.read(key)['revision'],result['revision'])
