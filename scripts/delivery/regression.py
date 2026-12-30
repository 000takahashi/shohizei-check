"""Offline synthetic and local release checks; only temporary fixtures are edited."""
import hashlib
from pathlib import Path
import tempfile
import unittest
from check import HERE, ROOT, load, verify


class PublicFiles(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.site = Path(tmp.name).resolve() / 'site'
        self.site.mkdir()
        self.write('index.html', 'example')
        self.write('_headers', 'demo')
        self.policy = {'weekly': False, 'static': {
            f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in self.site.iterdir()
        }}

    def write(self, name, text):
        path = self.site / name
        path.parent.mkdir(exist_ok=True)
        path.write_text(text, encoding='utf-8')
        return path

    def reject(self):
        with self.assertRaises(ValueError):
            verify(self.site, self.policy)

    def test_actual(self):
        self.assertGreater(verify(ROOT / 'site', load(HERE / 'public.json')), 0)

    def test_allowed(self):
        self.assertEqual(verify(self.site, self.policy), 2)

    def test_additions(self):
        for name in ('extra.js', '.env', 'dev.log', 'demo.zip', 'app.js.map',
                     'data/latest.json', 'demo.csv', 'demo.db', 'backup.html'):
            with self.subTest(name=name):
                f = self.write(name, 'demo')
                with self.assertRaisesRegex(ValueError, "file list mismatch"):
                    verify(self.site, self.policy)
                f.unlink()
                if f.parent != self.site:
                    f.parent.rmdir()

    def test_missing(self):
        (self.site / 'index.html').unlink()
        self.reject()

    def test_same_length_edit(self):
        self.write('index.html', 'changed')
        self.reject()

    def test_link(self):
        (self.site / 'link.html').symlink_to('index.html')
        self.reject()

    def test_disallowed_even_if_listed(self):
        for name, text in (('sample.log', 'demo'), ('demo.js', 'api_key="synthetic-example"')):
            f = self.write(name, text)
            self.policy['static'][name] = hashlib.sha256(f.read_bytes()).hexdigest()
            self.reject()
            del self.policy['static'][name]
            f.unlink()

    def test_named_static_assets(self):
        for name in ('icon.ico', 'photo.jpg', 'demo.woff2', 'config.json', 'password-guide.html'):
            path = self.write(name, '{}')
            self.reject()
            self.policy['static'][name] = hashlib.sha256(path.read_bytes()).hexdigest()
            verify(self.site, self.policy)

    def test_duplicate_key(self):
        p = self.write('x.json', '{"key":1,"key":2}')
        with self.assertRaises(ValueError):
            load(p)

    def test_wrong_policy(self):
        self.policy['weekly'] = 'false'
        self.reject()

    def test_missing_weekly(self):
        self.policy['weekly'] = True
        self.reject()


if __name__ == '__main__':
    unittest.main()
