/**
 * M09 (B-P3-2): PDF text extraction via a Python `pypdf` subprocess.
 *
 * Config-gated: only invoked when `NLO_PDF_EXTRACTION=true` (which also adds
 * `pdf` to the allowed document extensions). The Python interpreter is the
 * same one used by the live worker (`NLO_PYTHON_BIN`, default `python3`).
 *
 * `pypdf` is a pure-Python, zero-native-dependency PDF text extractor. It is
 * NOT in the server's own Python worker requirements (that's for live
 * NotebookLM ops); the operator must install it separately:
 *
 *   pip install pypdf
 *
 * The extraction is best-effort: a scanned/image-only PDF will yield empty
 * text, which the caller treats as "document contains no text" (400).
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PYTHON_SNIPPET = `
import sys
from pypdf import PdfReader
reader = PdfReader(sys.argv[1])
parts = []
for page in reader.pages:
    t = page.extract_text()
    if t:
        parts.append(t)
sys.stdout.write("\\n\\n".join(parts))
`;

/**
 * Extract plain text from a PDF file. Returns the concatenated text of all
 * pages (newline-separated). Throws on extraction failure (corrupt PDF,
 * missing `pypdf`, non-zero exit).
 */
export async function extractPdfText(filePath: string, pythonBin: string): Promise<string> {
  const { stdout } = await execFileAsync(
    pythonBin,
    ["-c", PYTHON_SNIPPET, filePath],
    { timeout: 30_000, maxBuffer: 10 * 1024 * 1024 },
  );
  return stdout;
}
