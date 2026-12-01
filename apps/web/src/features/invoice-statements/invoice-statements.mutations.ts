import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { getCardBrandAsset } from "@/features/cards/card-brand-assets";
import { cardBrandLabels } from "@/features/cards/cards.presentation";
import { loadLogoColors } from "@/hooks/useLogoColors";
import { getInvoiceStatement } from "./invoice-statements.api";
import { getStatementFileName } from "./invoice-statements.presentation";

const defaultAccent = { red: 64, green: 64, blue: 72 };

/** Any image the browser can show, as PNG; undefined when it cannot be loaded. */
async function loadPng(src: string | null, height: number, { round = false } = {}) {
  if (!src) return undefined;
  try {
    const image = new window.Image();
    image.crossOrigin = "anonymous";
    image.src = src;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.height = height;
    canvas.width = Math.max(1, Math.round((image.naturalWidth / image.naturalHeight) * height));
    const context = canvas.getContext("2d");
    if (round && context) {
      context.beginPath();
      context.ellipse(
        canvas.width / 2,
        height / 2,
        canvas.width / 2,
        height / 2,
        0,
        0,
        2 * Math.PI,
      );
      context.clip();
    }
    context?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
  } catch {
    return undefined;
  }
}

async function loadAccent(logo: string | null) {
  const colors = logo ? await loadLogoColors(logo) : null;
  const channels = /^rgb\((\d+) (\d+) (\d+)\)$/.exec(colors?.backgroundColor ?? "");
  if (!channels) return { accent: defaultAccent, accentText: "light" as const };
  const [red, green, blue] = channels.slice(1).map(Number);
  return {
    accent: { red, green, blue },
    accentText: colors?.foregroundColor === "#ffffff" ? ("light" as const) : ("dark" as const),
  };
}

function downloadPdf(content: Uint8Array, fileName: string) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(content)], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function useExportInvoicePdfMutation() {
  return useMutation({
    mutationFn: async ({ cardId, period }: { cardId: string; period: string }) => {
      // The PDF library is only downloaded by who exports an invoice.
      const [statement, { createInvoiceStatementPdf }] = await Promise.all([
        getInvoiceStatement(cardId, period),
        import("./invoice-statements.pdf"),
      ]);
      const [mark, wordmark, cardLogo, cardBrand, accent] = await Promise.all([
        loadPng("/images/openmonetis-mark.svg", 120),
        loadPng("/images/openmonetis-wordmark.svg", 80),
        loadPng(statement.cardLogo, 144, { round: true }),
        loadPng(getCardBrandAsset(statement.cardBrand), 72),
        loadAccent(statement.cardLogo),
      ]);
      const content = await createInvoiceStatementPdf(
        statement,
        {
          mark,
          wordmark,
          cardLogo,
          cardBrand,
          cardBrandLabel: cardBrandLabels[statement.cardBrand],
          ...accent,
        },
        new Date(),
      );
      downloadPdf(content, getStatementFileName(statement));
    },
    onSuccess: () => toast.success("Fatura exportada em PDF"),
    onError: () => toast.error("Não foi possível exportar a fatura. Tente novamente."),
  });
}
