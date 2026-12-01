import { ChevronDown, Download, FileDown, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { TransactionsScreenProps } from "./transactions-screen.types";

export function TransactionsExportMenu({
  onExport,
  onExportPdf,
  pending,
  disabled,
}: {
  onExport: NonNullable<TransactionsScreenProps["onExport"]>;
  onExportPdf?: TransactionsScreenProps["onExportPdf"];
  pending: boolean;
  disabled: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={disabled || pending} render={<Button variant="outline" />}>
        {pending ? (
          <Loader2 aria-hidden="true" className="animate-spin" />
        ) : (
          <Download aria-hidden="true" />
        )}
        {pending ? "Exportando…" : "Exportar"}
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64" align="start">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => onExport("csv")}>
            <FileText aria-hidden="true" />
            Exportar CSV
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onExport("xlsx")}>
            <FileSpreadsheet aria-hidden="true" />
            Exportar Excel (.xlsx)
          </DropdownMenuItem>
          {onExportPdf ? (
            <DropdownMenuItem onClick={onExportPdf}>
              <FileDown aria-hidden="true" />
              Exportar fatura em PDF
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
