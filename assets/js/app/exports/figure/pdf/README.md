# `app/exports/figure/pdf/`: a figure's PDF

Every figure the app saves is an SVG first (a view's, a plot's, a diagnostic's,
the figure page's). This writes the PDF of any of them, in a worker of its own.
`../figure-pdf.js` is the door: `pdfOfFigure(svg, { signal })` answers the file,
its page in points, and the characters its fonts do not have.

| Module | Owns |
| --- | --- |
| `figure-pdf-worker.js` | The worker: one figure, one answer. It loads a face of the fonts when a text is set in it |
| `svg-pdf.js` | The SVG read once from its start to its end, and drawn as it is read (`pdfOfSvg`): pages, groups, shapes, gradients, clips, images |
| `svg-values.js` | What an SVG's attributes say, as numbers, and what is not drawn (`NOT_DRAWN`) |
| `pdf-canvas.js` | What is drawn on: a mark's outline as curves (`Outline`), the content of a page or a form (`Canvas`) |
| `pdf-text.js` | A text's runs and where each stands (`TextRuns`), and the fonts they are set in (`PdfFonts`) |
| `true-type.js` | A TrueType font: a character's glyph, its width and kerning, and the part of the font a file needs |
| `run-picture.js` | A run the fonts have no glyphs for, drawn by the browser as a picture under its text |
| `png-picture.js` | A PNG as a PDF holds it, and a heatmap's cells as many pixels each |
| `pdf-objects.js` | The file: its numbered objects, packed streams, and the table that says where each lies |

## What holds

- **The page is the figure's size**, in points, at any size.
- **Text is text**: set in glyphs of a font that is in the file, each with the
  characters it is read as. A run without glyphs is a picture under blank
  glyphs that are read all the same.
- **Nothing is left out in silence.** A tag, a color, a unit or a property the
  writer does not draw fails with its name (code `figure-pdf-unread`). What the
  app's figures, Plotly and the figure page write is what is read: a new
  element of a figure that fails here is drawn here too, in the same change.
- **The same SVG gives the same bytes**, whatever order its images and fonts
  load in: objects are written in the order the SVG names them (`waitFor`).
- **No count refuses.** Marks go out as they are read, packed, never as one
  string. An edge that fades along itself is a few lines of even opacity
  (`evenPieces`), not a gradient and a mask.

The fonts are Liberation Sans and Liberation Serif 2.1.5, regular and bold
(`assets/external/liberation-fonts-2.1.5/`, unchanged, SIL Open Font License 1.1,
from github.com/liberationfonts/liberation-fonts): the widths of Arial and Times
New Roman, which the figures name.

## Tests

`tests/figure-pdf.test.mjs` reads each file back as numbers
(`tests/helpers/pdf-file.mjs`). The browser specs that save a figure hold its
PDF against its SVG (`tests/browser/helpers/figure-files.mjs`), and
`scripts/check-figure-pdf.mjs` opens those pairs in qpdf, Poppler, MuPDF and
Ghostscript and compares what they draw with the browser. Why the app writes
the file itself, and what was measured, is developer doc 36, "A figure's PDF".
