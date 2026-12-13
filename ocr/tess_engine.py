"""The two pytesseract calls schedule_ocr.py uses, answered by tesserocr: a pip package with Tesseract inside it.
The online reader (Vercel) has no Tesseract program to start, and on a laptop this is about three times faster than starting one per cell.
schedule_ocr.py falls back to pytesseract where tesserocr is not installed. English data: tessdata/eng.traineddata (tessdata_fast, Apache-2.0)."""
import os, re, threading

os.environ.setdefault('OMP_THREAD_LIMIT', '1')   # read when Tesseract loads; more threads are slower on cells this small
import tesserocr
from PIL import Image

TESSDATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tessdata')
COLUMNS = ['level', 'page_num', 'block_num', 'par_num', 'line_num', 'word_num', 'left', 'top', 'width', 'height', 'conf', 'text']
_lock = threading.Lock()   # one server process can get two PDFs at once, and they share the engine
_api = None


class Output:
    DICT = 'dict'


def _read(img, config, answer):
    global _api
    allowed = re.search(r'tessedit_char_whitelist=(\S+)', config)
    with _lock:
        if _api is None:
            _api = tesserocr.PyTessBaseAPI(path=TESSDATA, lang='eng')
        _api.SetVariable('tessedit_char_whitelist', allowed.group(1) if allowed else '')
        _api.SetPageSegMode(int(re.search(r'--psm (\d+)', config).group(1)))
        _api.ClearAdaptiveClassifier()   # every cell is read on its own, as a new Tesseract process would
        _api.SetImage(Image.fromarray(img))
        return answer(_api)


def image_to_string(img, config=''):
    return _read(img, config, lambda api: api.GetUTF8Text())


def image_to_data(img, config='', output_type=Output.DICT):
    out = {name: [] for name in COLUMNS}
    for line in _read(img, config, lambda api: api.GetTSVText(0)).splitlines():
        values = line.split('\t')
        values += [''] * (len(COLUMNS) - len(values))
        for name, value in zip(COLUMNS, values):
            out[name].append(value if name == 'text' else float(value) if name == 'conf' else int(value))
    return out
