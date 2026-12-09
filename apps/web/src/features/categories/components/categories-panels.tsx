import type { CategoryOutput, CreateCategoryInput } from "@openmonetis/validators/categories";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight, LockKeyhole, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { CardActionsMenu } from "@/components/card-actions-menu";
import { InfoTip } from "@/components/info-tip";
import { MoneyValue } from "@/components/money-value";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import {
  budgetProgressStyles,
  formatBudgetPercentage,
} from "@/features/budgets/budgets.presentation";
import { cn } from "@/lib/utils";
import {
  type CategoryMonthSummary,
  categoryGroupLabels,
  getCategoryGroups,
  getCategoryLabel,
  getSubcategoryCountLabel,
} from "../categories.presentation";
import { CategoryIcon } from "../category-icons";
import { SortableCategoryList } from "./sortable-category-list";
import { SubcategoryForm } from "./subcategory-form";

/** Categorias principais à esquerda; ao escolher uma, as subcategorias dela aparecem à direita. */
export function CategoriesPanels({
  categories,
  type,
  search = "",
  onEdit,
  onRemove,
  onCreateCategory,
  onCreateSubcategory,
  onMove,
  pendingId,
  monthLabel,
  monthSummaries,
}: {
  categories: CategoryOutput[];
  type: CategoryOutput["type"];
  search?: string;
  onEdit: (category: CategoryOutput) => void;
  onRemove: (category: CategoryOutput) => Promise<void>;
  onCreateCategory: () => void;
  onCreateSubcategory: (input: CreateCategoryInput) => Promise<void>;
  /** Drops `activeId` where `overId` is, within the same level. */
  onMove: (activeId: string, overId: string) => void;
  pendingId?: string | null;
  /** Heading of the month column, e.g. "Gasto em novembro de 2026"; omitted while it loads. */
  monthLabel?: string;
  /** Month totals by main category; omitted while they load. */
  monthSummaries?: ReadonlyMap<string, CategoryMonthSummary>;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addingParentId, setAddingParentId] = useState<string | null>(null);
  const subcategoriesRef = useRef<HTMLDivElement>(null);
  const searching = search.trim().length > 0;
  const groups = getCategoryGroups(categories, search);
  const selected =
    groups.find(({ parent }) => parent.id === selectedId) ??
    groups.find(({ parent }) => !parent.isSystem) ??
    groups[0];
  if (!selected) return null;
  const { parent, children } = selected;
  const adding = addingParentId === parent.id;

  function select(id: string) {
    setSelectedId(id);
    setAddingParentId(null);
    // Below `lg` the subcategories panel sits under the whole list, so bring it into view.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() =>
        subcategoriesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      );
    }
  }

  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
      <Card className="min-w-0 gap-0 p-3 sm:p-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2 px-2 pb-3">
          <h2 className="min-w-48 flex-1 break-words font-semibold">
            Categorias de {categoryGroupLabels[type]}
          </h2>
          <Button onClick={onCreateCategory} size="sm" variant="outline">
            <Plus aria-hidden="true" className="size-4" />
            Nova categoria
          </Button>
        </div>
        {monthLabel ? (
          <p className="mx-2 mb-2 border-b pb-2 text-right font-mono text-muted-foreground text-xs">
            {monthLabel}
          </p>
        ) : null}
        <SortableCategoryList
          ariaLabel={`Categorias de ${categoryGroupLabels[type]}`}
          disabled={searching}
          items={groups.map((group) => group.parent)}
          onMove={onMove}
          rowClassName={(category) =>
            cn(
              "flex min-w-0 items-center gap-2 rounded-md border-l-2 border-transparent bg-card px-2 hover:bg-muted/50 focus-within:bg-muted/50",
              category.id === parent.id && "border-brand-strong bg-muted/50",
            )
          }
          renderActions={(category) => (
            <CategoryActions
              category={category}
              onEdit={onEdit}
              onRemove={onRemove}
              pending={pendingId === category.id}
            />
          )}
          renderContent={(category) => {
            const group = groups.find((item) => item.parent.id === category.id);
            if (!group) return null;
            const active = group.parent.id === parent.id;
            return (
              <>
                <button
                  aria-pressed={active}
                  className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => select(group.parent.id)}
                  type="button"
                >
                  <span
                    className={cn(
                      "grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground",
                      active && "text-brand-strong",
                    )}
                  >
                    <CategoryIcon className="size-4" name={group.parent.icon} />
                  </span>
                  <span className="grid min-w-0">
                    <span className="truncate font-medium">{group.parent.name}</span>
                    <span className="text-muted-foreground text-xs">
                      {getSubcategoryCountLabel(group.children.length, searching)}
                    </span>
                  </span>
                </button>
                {monthSummaries ? (
                  <CategoryMonthValue
                    name={group.parent.name}
                    summary={monthSummaries.get(group.parent.id)}
                  />
                ) : null}
              </>
            );
          }}
        />
      </Card>
      <Card
        className="min-w-0 scroll-mt-4 gap-0 p-3 sm:p-4 lg:sticky lg:top-4"
        ref={subcategoriesRef}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2 px-2 pb-3">
          <h2 className="min-w-48 flex-1 break-words font-semibold">
            Subcategorias de {parent.name}
          </h2>
          <Link
            className={buttonVariants({ size: "sm", variant: "ghost" })}
            params={{ categoryId: parent.id }}
            to="/categories/$categoryId"
          >
            Lançamentos
            <ArrowUpRight aria-hidden="true" className="size-4" />
          </Link>
          {!parent.isSystem ? (
            <Button
              disabled={adding}
              onClick={() => setAddingParentId(parent.id)}
              size="sm"
              variant="outline"
            >
              <Plus aria-hidden="true" className="size-4" />
              Nova subcategoria
            </Button>
          ) : null}
        </div>
        {monthLabel && children.length ? (
          <p className="mx-2 mb-2 border-b pb-2 text-right font-mono text-muted-foreground text-xs">
            {monthLabel}
          </p>
        ) : null}
        {adding ? (
          <div className="px-2 pb-3">
            <SubcategoryForm
              key={parent.id}
              parent={parent}
              onCancel={() => setAddingParentId(null)}
              onSubmit={onCreateSubcategory}
            />
          </div>
        ) : null}
        {children.length ? (
          <SortableCategoryList
            ariaLabel={`Subcategorias de ${parent.name}`}
            className="[&_a]:no-underline"
            disabled={searching}
            items={children}
            onMove={onMove}
            rowClassName={() =>
              "flex min-w-0 items-center gap-2 rounded-md bg-card px-2 hover:bg-muted/50 focus-within:bg-muted/50"
            }
            renderActions={(child) => (
              <CategoryActions
                category={child}
                onEdit={onEdit}
                onRemove={onRemove}
                pending={pendingId === child.id}
              />
            )}
            renderContent={(child) => (
              <>
                <Link
                  className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-sm hover:text-brand-strong outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  params={{ categoryId: child.id }}
                  to="/categories/$categoryId"
                  aria-label={getCategoryLabel(child)}
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                    <CategoryIcon className="size-4" name={child.icon ?? parent.icon} />
                  </span>
                  <span className="min-w-0 break-words font-medium">{child.name}</span>
                </Link>
                {monthSummaries ? (
                  <CategoryMonthValue
                    name={getCategoryLabel(child)}
                    summary={monthSummaries.get(child.id)}
                  />
                ) : null}
              </>
            )}
          />
        ) : adding ? null : (
          <div className="grid min-h-40 place-items-center p-6 text-center">
            <p className="text-muted-foreground text-sm">
              {parent.isSystem
                ? "Categoria criada pelo sistema, sem subcategorias."
                : searching
                  ? "Nenhuma subcategoria encontrada nesta busca."
                  : "Nenhuma subcategoria cadastrada."}
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}

function CategoryMonthValue({
  name,
  summary,
}: {
  name: string;
  summary: CategoryMonthSummary | undefined;
}) {
  const budget = summary?.budget;
  if (budget)
    return (
      <div className="grid w-28 shrink-0 gap-1.5 text-right sm:w-36">
        <p className="text-sm tabular-nums">
          <MoneyValue amount={budget.committedAmount} />
          <span className="text-muted-foreground text-xs">
            {" "}
            de <MoneyValue amount={budget.amount} />
          </span>
        </p>
        <Progress
          aria-label={`${formatBudgetPercentage(budget.usagePercentage)}% do orçamento de ${name} comprometido`}
          indicatorClassName={budgetProgressStyles[budget.status]}
          value={Math.min(budget.usagePercentage, 100)}
        />
      </div>
    );
  return (
    <p className="w-24 shrink-0 text-right text-sm tabular-nums sm:w-32">
      {summary?.amount ? (
        <MoneyValue amount={summary.amount} />
      ) : (
        <span className="text-muted-foreground text-xs">Sem movimento</span>
      )}
    </p>
  );
}

function CategoryActions({
  category,
  onEdit,
  onRemove,
  pending,
}: {
  category: CategoryOutput;
  onEdit: (category: CategoryOutput) => void;
  onRemove: (category: CategoryOutput) => Promise<void>;
  pending: boolean;
}) {
  if (category.isSystem)
    return (
      <InfoTip
        align="end"
        label={`Por que ${category.name} é automática?`}
        render={<Button variant="ghost" size="icon" />}
        trigger={<LockKeyhole aria-hidden="true" className="size-4 text-muted-foreground" />}
      >
        Criada pelo sistema. Esta categoria não pode ser editada ou removida.
      </InfoTip>
    );
  return <EditableCategoryActions {...{ category, onEdit, onRemove, pending }} />;
}

function EditableCategoryActions({
  category,
  onEdit,
  onRemove,
  pending,
}: {
  category: CategoryOutput;
  onEdit: (category: CategoryOutput) => void;
  onRemove: (category: CategoryOutput) => Promise<void>;
  pending: boolean;
}) {
  const [removeOpen, setRemoveOpen] = useState(false);
  const label = getCategoryLabel(category);

  return (
    <>
      <CardActionsMenu className="ml-0" disabled={pending} label={`Mais ações para ${label}`}>
        <DropdownMenuItem onClick={() => onEdit(category)}>
          <Pencil aria-hidden="true" /> Editar
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => setRemoveOpen(true)} variant="destructive">
          <Trash2 aria-hidden="true" /> Remover
        </DropdownMenuItem>
      </CardActionsMenu>
      <RemoveCategoryDialog
        category={category}
        onOpenChange={setRemoveOpen}
        onRemove={onRemove}
        open={removeOpen}
        pending={pending}
      />
    </>
  );
}

function RemoveCategoryDialog({
  category,
  onOpenChange,
  onRemove,
  open,
  pending,
}: {
  category: CategoryOutput;
  onOpenChange: (open: boolean) => void;
  onRemove: (category: CategoryOutput) => Promise<void>;
  open: boolean;
  pending: boolean;
}) {
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {category.parentId ? "Remover subcategoria?" : "Remover categoria?"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            A categoria &quot;{category.name}&quot; será removida. Se ela estiver vinculada a
            lançamentos ou recorrências, altere a categoria desses registros antes de excluir.
            Orçamentos vinculados também precisam ser removidos primeiro. Categorias com
            subcategorias só podem ser removidas depois de mover ou excluir suas filhas.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={() => {
              void onRemove(category).then(() => onOpenChange(false));
            }}
            variant="destructive"
          >
            {pending ? "Removendo..." : "Remover"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
