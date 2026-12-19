#!/usr/bin/env python3
"""Build the demo corpus: three PDFs and one DOCX, plus public/corpus/manifest.json.

Run from the repository root:  python3 scripts/make-corpus.py
Requires reportlab and python-docx (pip install reportlab python-docx).
"""

import json
import pathlib
import sys

from reportlab.lib.enums import TA_JUSTIFY, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    PageTemplate,
    Paragraph,
    Spacer,
    KeepTogether,
)

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from corpus_text import EVALUATION, FIELD_NOTES, PARSING, RETRIEVAL  # noqa: E402

OUT = pathlib.Path(__file__).resolve().parent.parent / "public" / "corpus"
OUT.mkdir(parents=True, exist_ok=True)

INK = "#1a1a1a"
MUTED = "#6b6b6b"
RULE = "#c9c9c9"

BODY = ParagraphStyle(
    "body", fontName="Times-Roman", fontSize=10.5, leading=15.2, alignment=TA_JUSTIFY,
    textColor=INK, spaceAfter=6,
)
H1 = ParagraphStyle(
    "h1", fontName="Helvetica-Bold", fontSize=21, leading=25, textColor=INK, spaceAfter=6,
)
SUB = ParagraphStyle(
    "sub", fontName="Times-Italic", fontSize=12, leading=16, textColor=MUTED, spaceAfter=16,
)
H2 = ParagraphStyle(
    "h2", fontName="Helvetica-Bold", fontSize=12.5, leading=16, textColor=INK,
    spaceBefore=12, spaceAfter=4,
)


def header_footer(doc, title):
    def draw(canvas, _doc):
        canvas.saveState()
        width, height = A4
        canvas.setFont("Helvetica", 7.5)
        canvas.setFillColor(MUTED)
        canvas.drawString(22 * mm, height - 14 * mm, title.upper())
        canvas.setStrokeColor(RULE)
        canvas.setLineWidth(0.4)
        canvas.line(22 * mm, height - 16 * mm, width - 22 * mm, height - 16 * mm)
        canvas.drawRightString(width - 22 * mm, 14 * mm, f"page {doc.page}")
        canvas.restoreState()

    return draw


def build_pdf(filename, title, blocks):
    path = OUT / filename
    doc = BaseDocTemplate(
        str(path), pagesize=A4,
        leftMargin=22 * mm, rightMargin=22 * mm, topMargin=22 * mm, bottomMargin=20 * mm,
        title=title, author="DocuMind demo corpus",
    )
    frame = Frame(doc.leftMargin, doc.bottomMargin, doc.width, doc.height, id="body")
    doc.addPageTemplates([PageTemplate(id="page", frames=[frame], onPage=header_footer(doc, title))])

    story = []
    for kind, text in blocks:
        if kind == "h1":
            story.append(Paragraph(text, H1))
        elif kind == "sub":
            story.append(Paragraph(text, SUB))
        elif kind == "h2":
            story.append(KeepTogether([Spacer(1, 2), Paragraph(text, H2)]))
        else:
            story.append(Paragraph(text, BODY))
    doc.build(story)
    return path


def build_docx(filename, blocks):
    from docx import Document
    from docx.shared import Pt

    document = Document()
    style = document.styles["Normal"]
    style.font.name = "Calibri"
    style.font.size = Pt(11)
    for kind, text in blocks:
        if kind == "h1":
            document.add_heading(text, level=0)
        elif kind == "h2":
            document.add_heading(text, level=1)
        else:
            paragraph = document.add_paragraph(text)
            paragraph.paragraph_format.space_after = Pt(8)
    path = OUT / filename
    document.save(str(path))
    return path


def main():
    built = []
    built.append(("retrieval-in-practice", "Vector Retrieval in Practice", "pdf",
                  build_pdf("retrieval-in-practice.pdf", "Vector Retrieval in Practice", RETRIEVAL),
                  "Chunking, embeddings, indexes, fusion and reranking, with the failure modes that survive all of them."))
    built.append(("measuring-retrieval", "Measuring Retrieval Quality", "pdf",
                  build_pdf("measuring-retrieval.pdf", "Measuring Retrieval Quality", EVALUATION),
                  "Precision, recall, MRR, nDCG, and what RAG evaluation adds on top of them."))
    built.append(("getting-text-out", "Getting Text Out", "pdf",
                  build_pdf("getting-text-out.pdf", "Getting Text Out", PARSING),
                  "What breaks between a PDF or DOCX file and a string you can index."))
    built.append(("chunking-field-notes", "Field Notes: Chunking Comparison", "docx",
                  build_docx("chunking-field-notes.docx", FIELD_NOTES),
                  "A checklist for comparing chunking strategies without fooling yourself."))

    from pypdf import PdfReader  # optional: page counts

    manifest = []
    for doc_id, title, kind, path, blurb in built:
        pages = None
        if kind == "pdf":
            try:
                pages = len(PdfReader(str(path)).pages)
            except Exception:
                pages = None
        manifest.append({
            "id": doc_id,
            "title": title,
            "file": path.name,
            "kind": kind,
            "pages": pages,
            "blurb": blurb,
        })
        print(f"{path.name:32} {path.stat().st_size / 1024:6.1f} kB  pages={pages}")

    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {OUT / 'manifest.json'}")


if __name__ == "__main__":
    main()
