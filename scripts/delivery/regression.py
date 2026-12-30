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

    def reject(self, reason):
        with self.assertRaisesRegex(ValueError, reason):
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
        self.reject('file list mismatch')

    def test_same_length_edit(self):
        self.write('index.html', 'changed')
        self.reject('static content changed')

    def test_link(self):
        (self.site / 'link.html').symlink_to('index.html')
        self.reject('special file')

    def test_disallowed_even_if_listed(self):
        for name, text in (('sample.log', 'demo'), ('demo.js', 'api_key="synthetic-example"')):
            f = self.write(name, text)
            self.policy['static'][name] = hashlib.sha256(f.read_bytes()).hexdigest()
            self.reject('restricted file or content')
            del self.policy['static'][name]
            f.unlink()

    def test_named_static_assets(self):
        for name in ('icon.ico', 'photo.jpg', 'demo.woff2', 'config.json', 'password-guide.html'):
            path = self.write(name, '{}')
            self.reject('file list mismatch')
            self.policy['static'][name] = hashlib.sha256(path.read_bytes()).hexdigest()
            verify(self.site, self.policy)

    def test_duplicate_key(self):
        p = self.write('x.json', '{"key":1,"key":2}')
        with self.assertRaisesRegex(ValueError, 'duplicate JSON key'):
            load(p)

    def test_wrong_policy(self):
        self.policy['weekly'] = 'false'
        self.reject('invalid weekly policy')

    def test_missing_weekly(self):
        self.policy['weekly'] = True
        self.reject('file list mismatch')


    def test_empty_subfolder(self):
        (self.site / 'empty').mkdir()
        self.reject('empty folder')

    def test_synthetic_credentials(self):
        for sample in ('access_token=' + 'x' * 18, 'ghp_' + 'x' * 36,
                       'github_pat_' + 'x' * 66, 'sk_live_' + 'x' * 24):
            path = self.write('sample.txt', sample)
            self.policy['static'][path.name] = hashlib.sha256(path.read_bytes()).hexdigest()
            self.reject('restricted file or content')

    def test_json_constants(self):
        for constant in ('NaN', 'Infinity', '-Infinity'):
            with self.assertRaisesRegex(ValueError, 'non-finite JSON number'):
                load(self.write('sample.json', '{"x":' + constant + '}'))

    def test_common_revision(self):
        expected = load(HERE / 'common.json')
        names = {'check.py', 'guard.py', 'regression.py'}
        self.assertEqual(set(expected), names)
        for name in names:
            self.assertEqual(hashlib.sha256((HERE / name).read_bytes()).hexdigest(),
                             expected[name], name)


if __name__ == '__main__':
    weekly = load(HERE / 'public.json')['weekly']
    if weekly:
        from weekly_tests import WeeklyData
    unittest.main()
