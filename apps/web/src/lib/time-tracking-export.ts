import { formatDate } from "@/lib/utils";

export type TimeTrackingExportRow = {
  date: string;
  logIn: string;
  logOut: string;
};

function saveBlob(bytes: BlobPart, filename: string, type: string) {
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Standard PDF fonts cannot draw an em dash. */
function pdfSafe(value: string) {
  const text = value.replaceAll("—", "-").replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "");
  return text.trim() || "-";
}

function wrapPdfText(
  text: string,
  widthOf: (value: string) => number,
  maxWidth: number
) {
  const words = pdfSafe(text).split(/\s+/);
  const lines: string[] = [];
  let line = "";

  const splitLong = (word: string) => {
    let rest = word;
    while (widthOf(rest) > maxWidth && rest.length > 1) {
      let cut = rest.length;
      while (cut > 1 && widthOf(rest.slice(0, cut)) > maxWidth) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    return rest;
  };

  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (widthOf(next) <= maxWidth) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = splitLong(word);
  }
  if (line) lines.push(line);
  return lines.length ? lines : ["-"];
}

function fileSafeName(name: string) {
  const cleaned = name
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return cleaned || "member";
}

export async function downloadTimeTrackingPdf(
  memberName: string,
  rows: TimeTrackingExportRow[]
) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pageWidth = 595.28;
  const pageHeight = 841.89;
  const margin = 40;
  const columns = ["Date", "Log In", "Log Out"] as const;
  const columnWidths = [180, 150, 150];
  const scale =
    (pageWidth - margin * 2) / columnWidths.reduce((sum, width) => sum + width, 0);
  const widths = columnWidths.map((width) => width * scale);
  const fontSize = 10;
  const lineHeight = 13;
  const pad = 6;
  const ink = rgb(21 / 255, 26 / 255, 24 / 255);
  const muted = rgb(92 / 255, 102 / 255, 99 / 255);
  const headerFill = rgb(24 / 255, 90 / 255, 61 / 255);
  const lineColor = rgb(217 / 255, 221 / 255, 220 / 255);
  const white = rgb(1, 1, 1);

  let page = pdf.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const drawHeader = () => {
    const height = 22;
    page.drawRectangle({
      x: margin,
      y: y - height,
      width: pageWidth - margin * 2,
      height,
      color: headerFill,
    });
    let x = margin;
    columns.forEach((label, index) => {
      page.drawText(label, {
        x: x + pad,
        y: y - 15,
        size: fontSize,
        font: bold,
        color: white,
      });
      x += widths[index];
    });
    y -= height;
  };

  const title = pdfSafe(memberName);
  page.drawText(title, {
    x: margin,
    y: y - 20,
    size: 18,
    font: bold,
    color: ink,
  });
  y -= 28;
  page.drawText(`Time tracking - ${formatDate(new Date().toISOString())}`, {
    x: margin,
    y: y - 12,
    size: 10,
    font,
    color: muted,
  });
  y -= 24;
  drawHeader();

  const nextPage = () => {
    page = pdf.addPage([pageWidth, pageHeight]);
    y = pageHeight - margin;
    drawHeader();
  };

  for (const row of rows) {
    const cells = [
      wrapPdfText(formatDate(row.date), (value) => font.widthOfTextAtSize(value, fontSize), widths[0] - pad * 2),
      wrapPdfText(row.logIn, (value) => font.widthOfTextAtSize(value, fontSize), widths[1] - pad * 2),
      wrapPdfText(row.logOut, (value) => font.widthOfTextAtSize(value, fontSize), widths[2] - pad * 2),
    ];
    const lineCount = Math.max(...cells.map((cell) => cell.length), 1);
    const height = lineCount * lineHeight + pad * 2;
    if (y - height < margin) nextPage();

    page.drawRectangle({
      x: margin,
      y: y - height,
      width: pageWidth - margin * 2,
      height,
      borderColor: lineColor,
      borderWidth: 0.5,
    });

    let x = margin;
    cells.forEach((cellLines, index) => {
      cellLines.forEach((text, lineIndex) => {
        page.drawText(text, {
          x: x + pad,
          y: y - pad - fontSize - lineIndex * lineHeight,
          size: fontSize,
          font,
          color: ink,
        });
      });
      x += widths[index];
    });
    y -= height;
  }

  const bytes = await pdf.save();
  saveBlob(
    bytes.slice().buffer,
    `${fileSafeName(memberName)}-time-tracking.pdf`,
    "application/pdf"
  );
}
