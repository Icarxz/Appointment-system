"""Tests for the online reader (ocr/api/read.py). Run: python -m unittest discover -s ocr
No PDF is read here: extract() is replaced. The real scans are checked with check_sheets.py."""
import hashlib, http.client, json, os, sys, threading, unittest
from http.server import ThreadingHTTPServer
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'api'))
import read

KEY = 'test-key'
HASH = hashlib.sha256(KEY.encode()).hexdigest()
PDF = b'%PDF-1.4 test'


class ReadTest(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), read.handler)
        threading.Thread(target=self.server.serve_forever, args=(0.02,), daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        env = mock.patch.dict(os.environ, {'OCR_KEY_SHA256': HASH})
        env.start(); self.addCleanup(env.stop)
        log = mock.patch.object(read.handler, 'log_message', lambda *a: None)
        log.start(); self.addCleanup(log.stop)

    def send(self, method='POST', body=PDF, key=KEY):
        c = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        c.request(method, '/api/read', body if method == 'POST' else None, {'Authorization': f'Bearer {key}'} if key else {})
        r = c.getresponse()
        return r.status, json.loads(r.read())

    def test_right_key_reads_the_pdf_and_leaves_no_file(self):
        seen = {}
        def fake(path):
            with open(path, 'rb') as f: seen['raw'] = f.read()
            seen['path'] = path
            return {'status': 'DRAFT_NEEDS_REVIEW', 'name': 'Pe\u00f1a'}
        with mock.patch.object(read.schedule_ocr, 'extract', fake):
            self.assertEqual(self.send(), (200, {'status': 'DRAFT_NEEDS_REVIEW', 'name': 'Pe\u00f1a'}))
        self.assertEqual(seen['raw'], PDF)
        self.assertFalse(os.path.exists(seen['path']))

    def test_wrong_or_missing_key_is_refused_before_reading(self):
        with mock.patch.object(read.schedule_ocr, 'extract', side_effect=AssertionError('must not run')):
            self.assertEqual(self.send(key='other')[0], 401)
            self.assertEqual(self.send(key=None)[0], 401)
            self.assertEqual(self.send(key=HASH)[0], 401)          # the stored hash itself is not the key

    def test_no_key_set_means_closed(self):
        with mock.patch.dict(os.environ, {'OCR_KEY_SHA256': ''}):
            self.assertEqual(self.send()[0], 503)
            self.assertEqual(self.send(key='')[0], 503)

    def test_unsupported_sheet_is_a_failed_draft(self):
        with mock.patch.object(read.schedule_ocr, 'extract', side_effect=ValueError('found 2 lines')):
            status, body = self.send()
        self.assertEqual((status, body['status'], body['error']), (200, 'FAILED', 'found 2 lines'))

    def test_too_large_is_refused(self):
        with mock.patch.object(read, 'MAX_BYTES', 5):
            self.assertEqual(self.send()[0], 413)

    def test_get_says_if_it_is_ready_and_nothing_else(self):
        self.assertEqual(self.send('GET', key=None), (200, {'ready': True}))
        with mock.patch.dict(os.environ, {'OCR_KEY_SHA256': ''}):
            self.assertEqual(self.send('GET', key=None), (503, {'ready': False}))


if __name__ == '__main__':
    unittest.main()
