import type { InvoiceStatementOutput } from "@openmonetis/validators/invoice-statements";
import {
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
  rgb,
  StandardFonts,
} from "pdf-lib";
import {
  buildStatementRows,
  formatStatementDayMonth,
  formatStatementGeneratedAt,
  formatStatementMoney,
  type StatementRow,
} from "./invoice-statements.presentation";

/** Images already as PNG bytes; a missing one is left out of the document. */
export type InvoiceStatementPdfAssets = {
  mark?: Uint8Array;
  wordmark?: Uint8Array;
  cardLogo?: Uint8Array;
  cardBrand?: Uint8Array;
  cardBrandLabel: string;
  /** Table header and card stripe, in 0–255 channels. */
  accent: { red: number; green: number; blue: number };
  accentText: "light" | "dark";
};

// A4 in points, with the positions of the printed report.
const page = { width: 595.28, height: 841.89 };
const left = 24;
const right = 571;
const tableTop = 134.5;
const tableHeaderHeight = 24;
const tableBottom = 790;
const rowHeight = 24;
const lineHeight = 10.2;
const fontSize = 8;

const columns = {
  date: { x: 29, width: 60 },
  name: { x: 93.5, width: 124 },
  category: { x: 222, width: 60 },
  subcategory: { x: 286.5, width: 60 },
  card: { x: 351, width: 58 },
  amount: { x: 469.5, width: 56 },
  tags: { x: 480, width: 87 },
} as const;

const ink = rgb(0.2, 0.25, 0.28);
const muted = rgb(0.42, 0.42, 0.42);
const strong = rgb(0.15, 0.15, 0.15);
const white = rgb(1, 1, 1);
const zebra = rgb(0.98, 0.98, 0.98);
const band = rgb(0.933, 0.933, 0.933);
const red = rgb(0.9, 0.2, 0.2);
const green = rgb(0.2, 0.63, 0.27);

// 24×24 outlines of the header labels.
const calendarPath =
  "M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z";
const dollarPath = "M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6";
const layersPath =
  "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2";
const squarePath = "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z";
const clockPath = "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0M12 6v6l4 2";

type Fonts = { regular: PDFFont; bold: PDFFont };
type Images = Partial<Record<"mark" | "wordmark" | "cardLogo" | "cardBrand", PDFImage>>;

/** The standard fonts only hold Latin characters; anything else (emoji) is dropped. */
function printable(font: PDFFont, value: string) {
  let text = "";
  for (const character of value.normalize("NFC").replace(/\s/g, " ")) {
    try {
      font.encodeText(character);
      text += character;
    } catch {}
  }
  return text.replace(/ {2,}/g, " ").trim();
}

function wrap(font: PDFFont, value: string, width: number, size = fontSize) {
  const fits = (text: string) => font.widthOfTextAtSize(text, size) <= width;
  const lines: string[] = [];
  let line = "";
  for (const word of printable(font, value).split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    while (!fits(line)) {
      let end = line.length - 1;
      while (end > 1 && !fits(line.slice(0, end))) end -= 1;
      lines.push(line.slice(0, end));
      line = line.slice(end);
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function createInvoiceStatementPdf(
  statement: InvoiceStatementOutput,
  assets: InvoiceStatementPdfAssets,
  generatedAt: Date,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Fatura ${statement.cardName} ${statement.period}`);
  pdf.setCreator("OpenMonetis");
  pdf.setProducer("OpenMonetis");
  const fonts: Fonts = {
    regular: await pdf.embedFont(StandardFonts.Helvetica),
    bold: await pdf.embedFont(StandardFonts.HelveticaBold),
  };
  const images: Images = {};
  for (const key of ["mark", "wordmark", "cardLogo", "cardBrand"] as const) {
    const bytes = assets[key];
    if (bytes) images[key] = await pdf.embedPng(bytes);
  }
  const accent = rgb(assets.accent.red / 255, assets.accent.green / 255, assets.accent.blue / 255);
  const accentInk = assets.accentText === "light" ? white : strong;

  let sheet = newPage();
  let y = tableTop + tableHeaderHeight;
  let striped = false;

  function newPage() {
    const current = pdf.addPage([page.width, page.height]);
    drawHeader(current, fonts, images, statement, generatedAt);
    drawCardBand(current, fonts, images, statement, assets.cardBrandLabel, accent);
    drawTableHeader(current, fonts, accent, accentInk);
    return current;
  }

  for (const block of buildStatementRows(statement)) {
    const rows = block.map((row) => layoutRow(row, fonts));
    const height = rows.reduce((total, row) => total + row.height, 0);
    if (y + height > tableBottom) {
      sheet = newPage();
      y = tableTop + tableHeaderHeight;
    }
    for (const row of rows) {
      const isSummary = row.kind !== "entry";
      const fill = isSummary ? band : striped ? zebra : null;
      if (fill) rectangle(sheet, left, y, right - left, row.height, fill);
      row.draw(sheet, y);
      if (!isSummary) striped = !striped;
      y += row.height;
    }
  }

  const pages = pdf.getPages();
  pages.forEach((current, index) => {
    textRight(current, `${index + 1}/${pages.length}`, right, 809, fonts.regular, 8, ink);
  });
  return pdf.save();
}

function layoutRow(row: StatementRow, fonts: Fonts) {
  if (row.kind !== "entry") {
    const total = row.kind === "total";
    const font = total ? fonts.bold : fonts.regular;
    const color = total ? strong : row.credit ? green : red;
    return {
      kind: row.kind,
      height: rowHeight,
      draw(sheet: PDFPage, y: number) {
        text(sheet, row.label, columns.name.x, y + rowHeight / 2, font, fontSize, strong);
        textRight(
          sheet,
          formatStatementMoney(row.amount),
          columns.amount.x,
          y + rowHeight / 2,
          fonts.bold,
          fontSize,
          color,
        );
      },
    };
  }
  const cells = (["date", "name", "category", "subcategory", "card", "tags"] as const).map(
    (key) => ({ key, lines: wrap(fonts.regular, row[key], columns[key].width) }),
  );
  const lineCount = Math.max(1, ...cells.map((cell) => cell.lines.length));
  const height = rowHeight + (lineCount - 1) * lineHeight;
  return {
    kind: row.kind,
    height,
    draw(sheet: PDFPage, y: number) {
      const middle = y + height / 2;
      for (const { key, lines } of cells) {
        lines.forEach((line, index) => {
          const offset = (index - (lines.length - 1) / 2) * lineHeight;
          text(sheet, line, columns[key].x, middle + offset, fonts.regular, fontSize, ink);
        });
      }
      textRight(
        sheet,
        formatStatementMoney(row.amount),
        columns.amount.x,
        middle,
        fonts.regular,
        fontSize,
        row.credit ? green : ink,
      );
    },
  };
}

function drawHeader(
  sheet: PDFPage,
  fonts: Fonts,
  images: Images,
  statement: InvoiceStatementOutput,
  generatedAt: Date,
) {
  let x = left;
  if (images.mark) x += drawImage(sheet, images.mark, x, 39, 24) + 4;
  if (images.wordmark) drawImage(sheet, images.wordmark, x, 39, 14, 100);
  const groups = [
    {
      x: 171,
      top: 29,
      rows: [
        [calendarPath, "Fechamento:", formatStatementDayMonth(statement.closingDate)],
        [calendarPath, "Vencimento:", formatStatementDayMonth(statement.dueDate)],
        [dollarPath, "Fatura:", formatStatementMoney(statement.totalAmount)],
      ],
    },
    {
      x: 317,
      top: 29,
      rows: [
        [calendarPath, "Fixas:", formatStatementMoney(statement.recurringAmount)],
        [layersPath, "Parceladas:", formatStatementMoney(statement.installmentAmount)],
        [squarePath, "Variáveis:", formatStatementMoney(statement.variableAmount)],
      ],
    },
    {
      x: 438,
      top: 39.2,
      rows: [[clockPath, "Gerado em:", formatStatementGeneratedAt(generatedAt)]],
    },
  ];
  for (const group of groups) {
    group.rows.forEach(([path, label, value], index) => {
      const middle = group.top + index * 10.2;
      sheet.drawSvgPath(path, {
        x: group.x,
        y: page.height - (middle - 3.6),
        scale: 0.3,
        borderColor: muted,
        borderWidth: 2,
      });
      const labelX = group.x + 11;
      text(sheet, label, labelX, middle, fonts.regular, 8, muted);
      const valueX = labelX + fonts.regular.widthOfTextAtSize(label, 8) + 3.5;
      text(sheet, value, valueX, middle, fonts.bold, 8, strong);
    });
  }
}

function drawCardBand(
  sheet: PDFPage,
  fonts: Fonts,
  images: Images,
  statement: InvoiceStatementOutput,
  brandLabel: string,
  accent: RGB,
) {
  const middle = 94.5;
  rectangle(sheet, left, 70.5, right - left, 48, zebra);
  rectangle(sheet, 40, middle - 12, 4, 24, accent);
  let x = 50;
  if (images.cardLogo) x += drawImage(sheet, images.cardLogo, x, middle, 24, 24) + 8;
  const owner = statement.ownerName
    ? `(perfil ${printable(fonts.regular, statement.ownerName)})`
    : "";
  const ownerWidth = owner ? fonts.regular.widthOfTextAtSize(owner, 10) + 4 : 0;
  const name = ellipsis(fonts.bold, statement.cardName, 14, 360 - x - ownerWidth);
  text(sheet, name, x, middle, fonts.bold, 14, strong);
  x += fonts.bold.widthOfTextAtSize(name, 14) + 4;
  if (owner) {
    text(sheet, owner, x, middle + 0.8, fonts.regular, 10, ink);
    x += ownerWidth;
  }
  x += 8;
  rectangle(sheet, x, middle - 12, 0.6, 24, rgb(0.6, 0.6, 0.6));
  x += 12;
  if (images.cardBrand) x += drawImage(sheet, images.cardBrand, x, middle, 12, 24) + 7;
  text(sheet, printable(fonts.regular, brandLabel), x, middle, fonts.regular, 10, ink);
}

function drawTableHeader(sheet: PDFPage, fonts: Fonts, accent: RGB, color: RGB) {
  const width = right - left;
  const radius = 2;
  sheet.drawSvgPath(
    `M${radius} 0H${width - radius}Q${width} 0 ${width} ${radius}V${tableHeaderHeight - radius}Q${width} ${tableHeaderHeight} ${width - radius} ${tableHeaderHeight}H${radius}Q0 ${tableHeaderHeight} 0 ${tableHeaderHeight - radius}V${radius}Q0 0 ${radius} 0Z`,
    { x: left, y: page.height - tableTop, color: accent },
  );
  const middle = tableTop + tableHeaderHeight / 2;
  for (const [key, label] of [
    ["date", "Lançamento"],
    ["name", "Descrição"],
    ["category", "Categoria"],
    ["subcategory", "Subcategoria"],
    ["card", "Conta"],
    ["tags", "Tags"],
  ] as const)
    text(sheet, label, columns[key].x, middle, fonts.bold, fontSize, color);
  textRight(sheet, "Valor", columns.amount.x, middle, fonts.bold, fontSize, color);
}

function ellipsis(font: PDFFont, value: string, size: number, width: number) {
  const full = printable(font, value);
  if (font.widthOfTextAtSize(full, size) <= width) return full;
  let end = full.length - 1;
  while (end > 1 && font.widthOfTextAtSize(`${full.slice(0, end)}…`, size) > width) end -= 1;
  return `${full.slice(0, end).trimEnd()}…`;
}

/** Draws with `y` as the vertical middle of the text, measured from the top of the page. */
function text(
  sheet: PDFPage,
  value: string,
  x: number,
  y: number,
  font: PDFFont,
  size: number,
  color: RGB,
) {
  sheet.drawText(value, { x, y: page.height - y - size * 0.35, font, size, color });
}

function textRight(
  sheet: PDFPage,
  value: string,
  x: number,
  y: number,
  font: PDFFont,
  size: number,
  color: RGB,
) {
  text(sheet, value, x - font.widthOfTextAtSize(value, size), y, font, size, color);
}

function rectangle(
  sheet: PDFPage,
  x: number,
  y: number,
  width: number,
  height: number,
  color: RGB,
) {
  sheet.drawRectangle({ x, y: page.height - y - height, width, height, color });
}

/** Fits the image in the box, vertically centred on `middle`, and returns the width it took. */
function drawImage(
  sheet: PDFPage,
  image: PDFImage,
  x: number,
  middle: number,
  maxHeight: number,
  maxWidth = Number.POSITIVE_INFINITY,
) {
  const scale = Math.min(maxHeight / image.height, maxWidth / image.width);
  const width = image.width * scale;
  const height = image.height * scale;
  sheet.drawImage(image, { x, y: page.height - middle - height / 2, width, height });
  return width;
}
