import {
  endMarkedContent, PDFHexString, PDFName, PDFOperator, PDFOperatorNames,
  type PDFDocument, type PDFFont, type PDFPage, type RGB,
} from "pdf-lib";

export type TextStyle = { font: PDFFont; size: number; color: RGB; leading: number };
export type TextLine = TextStyle & { value: string; native: boolean };

/**
 * PDF's standard fonts cover Western European text. Let the browser shape
 * other scripts (and emoji) as complete lines, keeping the original Unicode
 * in ActualText so readers can still copy and search for a place name.
 */
export function pdfText(pdf: PDFDocument, regular: PDFFont, bold: PDFFont) {
  const codes = new Set(regular.getCharacterSet());
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  const scale = 4;
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

  function browserFont({ font, size }: TextStyle) {
    return `${font === bold ? 700 : 400} ${size * scale}px Arial, sans-serif`;
  }

  function lines(value: string, style: TextStyle, width: number): TextLine[] {
    const result: TextLine[] = [];
    for (const row of value.split(/\r\n?|[\n\u2028\u2029]/)) {
      const text = row.replace(/\p{Cc}/gu, " ");
      const native = Array.from(text).every(c => codes.has(c.codePointAt(0)!));
      const push = (value: string) => result.push({ ...style, value, native });
      if (!native) context.font = browserFont(style);
      // PDF draws the glyphs without kerning. Measure them the same way.
      const measure = (s: string) => native
        ? Array.from(s).reduce((n, c) => n + style.font.widthOfTextAtSize(c, style.size), 0)
        : context.measureText(s).width / scale;
      let line = "";
      let used = 0;
      for (const word of text.match(/\s+|\S+/gu) ?? []) {
        const w = measure(word);
        if (used + w > width && line) {
          push(line.trimEnd());
          line = "";
          used = 0;
        }
        if (!line && !word.trim()) continue;
        if (w <= width) {
          line += word;
          used += w;
          continue;
        }
        // A URL or a script without spaces can be longer than the column.
        for (const { segment } of graphemes.segment(word)) {
          const part = measure(segment);
          if (line && used + part > width) {
            push(line);
            line = "";
            used = 0;
          }
          line += segment;
          used += part;
        }
      }
      push(line.trimEnd());
    }
    return result;
  }

  async function draw(page: PDFPage, line: TextLine, x: number, baseline: number) {
    const { value, size, font, color } = line;
    if (!value) return;
    const y = page.getHeight() - baseline;
    if (line.native) {
      page.drawText(value, { x, y, size, font, color });
      return;
    }
    context.font = browserFont(line);
    const width = Math.ceil(context.measureText(value).width / scale) + 4;
    canvas.width = width * scale;
    canvas.height = Math.ceil(2 * size * scale);
    context.font = browserFont(line);
    context.fillStyle = `rgb(${[color.red, color.green, color.blue].map(v => Math.round(v * 255))})`;
    context.fillText(value, 2 * scale, 1.4 * size * scale);
    const image = await pdf.embedPng(canvas.toDataURL("image/png"));
    const height = canvas.height / scale;
    page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
      PDFName.of("Span"), `<< /ActualText ${PDFHexString.fromText(value)} >>`,
    ]));
    page.drawText(" ", { x, y, size, font, opacity: 0 });
    page.drawImage(image, { x: x - 2, y: y - height + 1.4 * size, width, height });
    page.pushOperators(endMarkedContent());
  }

  return { lines, draw };
}
