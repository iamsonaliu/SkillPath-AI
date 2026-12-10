"""Document upload validation, page-aware PDF/TXT/MD text extraction, and cleaning."""

from __future__ import annotations

import io
import re
from dataclasses import dataclass
from pathlib import Path

from pypdf import PdfReader
from pypdf.errors import PdfReadError

SUPPORTED_EXTENSIONS: dict[str, str] = {
    ".pdf": "pdf",
    ".txt": "txt",
    ".md": "md",
    ".markdown": "md",
}


class DocumentValidationError(ValueError):
    """Raised when an uploaded file fails validation checks."""


class DocumentExtractionError(RuntimeError):
    """Raised when text cannot be extracted from a validated document."""


@dataclass(frozen=True)
class PageContent:
    """Extracted and cleaned text for a single document page (or whole text file)."""

    page_number: int | None
    text: str


def clean_text(raw: str) -> str:
    """Normalize whitespace and strip control bytes while preserving paragraph/code structure."""
    if not raw:
        return ""
    cleaned = raw.replace("\x00", "")
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    # Remove non-printable control chars except newline and tab
    cleaned = re.sub(r"[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]", "", cleaned)
    # Trim trailing spaces on each line
    cleaned = "\n".join(line.rstrip() for line in cleaned.split("\n"))
    # Collapse 3+ consecutive blank lines into a single blank line
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def validate_upload(
    filename: str | None,
    content: bytes,
    max_size_bytes: int,
) -> tuple[str, str]:
    """Validate uploaded filename, extension, non-empty payload, and size limit.

    Returns ``(safe_filename, normalized_file_type)``.
    """
    if not filename or not filename.strip():
        raise DocumentValidationError("Uploaded file must have a valid filename.")

    safe_name = Path(filename.strip()).name
    ext = Path(safe_name).suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        allowed = ", ".join(sorted(SUPPORTED_EXTENSIONS.keys()))
        raise DocumentValidationError(
            f"Unsupported file type '{ext or 'none'}'. Allowed extensions: {allowed}."
        )

    if not content:
        raise DocumentValidationError("Uploaded file is empty.")

    if len(content) > max_size_bytes:
        limit_mb = max_size_bytes / (1024 * 1024)
        raise DocumentValidationError(
            f"File exceeds maximum allowed size of {limit_mb:.1f} MB."
        )

    return safe_name, SUPPORTED_EXTENSIONS[ext]


def derive_title(filename: str, explicit_title: str | None = None) -> str:
    """Return explicit title when supplied, otherwise preserve the clean filename."""
    if explicit_title and explicit_title.strip():
        return explicit_title.strip()
    return Path(filename).name


def _decode_text_bytes(content: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            return content.decode(encoding)
        except UnicodeDecodeError:
            continue
    return content.decode("utf-8", errors="replace")


def extract_pages(content: bytes, file_type: str) -> list[PageContent]:
    """Extract cleaned text from PDF (page-aware), TXT, or Markdown bytes."""
    if file_type == "pdf":
        return _extract_pdf_pages(content)
    if file_type in {"txt", "md"}:
        decoded = clean_text(_decode_text_bytes(content))
        if not decoded:
            raise DocumentExtractionError("The uploaded text/markdown file contains no readable text.")
        return [PageContent(page_number=None, text=decoded)]
    raise DocumentValidationError(f"Unsupported file type: {file_type}")


def _extract_pdf_pages(content: bytes) -> list[PageContent]:
    try:
        reader = PdfReader(io.BytesIO(content))
    except (PdfReadError, Exception) as exc:
        raise DocumentExtractionError(f"Failed to parse PDF file: {exc}") from exc

    if getattr(reader, "is_encrypted", False):
        try:
            decrypt_result = reader.decrypt("")
            if not decrypt_result:
                raise DocumentExtractionError("PDF is password-protected and cannot be ingested.")
        except DocumentExtractionError:
            raise
        except Exception as exc:
            raise DocumentExtractionError("PDF is encrypted and could not be decrypted.") from exc

    pages: list[PageContent] = []
    for idx, page in enumerate(reader.pages, start=1):
        try:
            raw_page_text = page.extract_text() or ""
        except Exception as exc:
            raise DocumentExtractionError(f"Failed to extract text from PDF page {idx}: {exc}") from exc
        cleaned = clean_text(raw_page_text)
        if cleaned:
            pages.append(PageContent(page_number=idx, text=cleaned))

    if not pages:
        raise DocumentExtractionError(
            "No extractable text was found in this PDF. Scanned image-only PDFs require OCR before upload."
        )
    return pages
