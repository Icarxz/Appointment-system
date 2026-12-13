"""The schedule reader online: a Vercel Python function (project root: ocr/). The backend checks who is asking, then sends the PDF here
(backend/utils/ocrRunner.js). The answer is the draft JSON of schedule_ocr.py; nothing is stored.

  POST /api/read   Authorization: Bearer <key>, body = the PDF   -> 200 draft, or 200 {"status": "FAILED", "error"} when the sheet cannot be read
  GET  /api/read   -> 200 {"ready": true}, or 503 when OCR_KEY_SHA256 is not set

OCR_KEY_SHA256 is the SHA-256 of the key, so the key itself is only kept on the backend (OCR_KEY)."""
import hashlib, hmac, json, os, sys, tempfile
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import schedule_ocr

MAX_BYTES = 4_500_000   # Vercel refuses larger requests; the same limit as backend/utils/pdfUpload.js


class handler(BaseHTTPRequestHandler):   # Vercel looks for this name
    def answer(self, status, body):
        raw = json.dumps(body, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        ready = bool(os.environ.get('OCR_KEY_SHA256'))
        self.answer(200 if ready else 503, {'ready': ready})

    def do_POST(self):
        size = int(self.headers.get('Content-Length') or 0)
        pdf_bytes = self.rfile.read(min(size, MAX_BYTES))   # read first: answering with the upload still coming in can break the connection
        expected = os.environ.get('OCR_KEY_SHA256', '').strip().lower()
        if not expected:
            return self.answer(503, {'error': 'OCR_KEY_SHA256 is not set.'})
        key = self.headers.get('Authorization', '').removeprefix('Bearer ')
        if not hmac.compare_digest(hashlib.sha256(key.encode('utf-8')).hexdigest(), expected):
            return self.answer(401, {'error': 'Wrong key.'})
        if size > MAX_BYTES:
            return self.answer(413, {'error': 'The PDF is too large.'})
        with tempfile.TemporaryDirectory() as folder:
            pdf = os.path.join(folder, 'upload.pdf')
            with open(pdf, 'wb') as f:
                f.write(pdf_bytes)
            try:
                draft = schedule_ocr.extract(pdf)
            except Exception as e:   # an unsupported layout is an explicit failure, as in schedule_ocr.main()
                draft = {'parserVersion': schedule_ocr.PARSER_VERSION, 'status': 'FAILED', 'error': str(e)}
        self.answer(200, draft)
