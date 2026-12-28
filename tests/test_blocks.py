"""追加ブロックの保存検査と出力。"""
import unittest
from unittest.mock import patch

from potion.blocks import export_breadcrumbs
from potion.storage import blank, validate
from potion.html_export import render_html
from potion.markdown import markdown
from potion.website import bookmark


class BlockTests(unittest.TestCase):
    def test_reject_invalid_data(self):
        for kind, attrs in [
            ('bookmark', dict(url='javascript:alert(1)', title='', description='', caption='')),
            ('attachment', dict(data='QUJD', filename='../test', caption='')),
            ('pdf', dict(data='QUJD', filename='a.pdf', caption='')),
            ('equation', dict(formula='$$', mathml='')),
            ('detailsSummary', dict(level=4)),
        ]:
            with self.subTest(kind=kind), self.assertRaises(ValueError):
                doc = blank()
                doc['content'].append(dict(type=kind, attrs=attrs))
                validate(doc, {})

    def test_safe_math_and_breadcrumb(self):
        doc = blank()
        doc['content'] += [dict(type='breadcrumb'), dict(type='equation', attrs={
            'formula': 'a<b', 'mathml': '<math><script>text</script></math>'})]
        validate(doc, {})
        copy = export_breadcrumbs(dict(document=doc, folders=['A&B']))['document']
        for output in (render_html(copy, {}), markdown(copy, {})):
            self.assertIn('A&amp;B / 無題', output)
            self.assertNotIn('<script', output)
            self.assertIn('a&lt;b', output)
        validate(doc, {})

    def test_bookmark(self):
        source = b'<title>test</title><meta property="og:title" content="A &amp; B"><meta name="description" content="Summary"><img src="/extra">'
        with patch('potion.website.fetch_document', return_value=(source, 'website.html')) as get:
            self.assertEqual(bookmark('https://example.org'), {'title':'A & B', 'description':'Summary'})
            get.assert_called_once_with('https://example.org')
