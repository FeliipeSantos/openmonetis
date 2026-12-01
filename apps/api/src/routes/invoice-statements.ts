import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ok } from "@openmonetis/shared/api";
import {
  InvoiceStatementOutputSchema,
  InvoiceStatementParamsSchema,
} from "@openmonetis/validators/invoice-statements";
import type { InvoiceStatementsService } from "../services/invoice-statements.service";
import type { ApiVariables } from "../types/context";
import { errorResponse as error, validationHook } from "../utils/openapi";

export function createInvoiceStatementsRoute(service: InvoiceStatementsService) {
  const route = new OpenAPIHono<{ Variables: ApiVariables }>({ defaultHook: validationHook });
  route.openapi(
    createRoute({
      method: "get",
      path: "/{cardId}/{period}",
      tags: ["Invoices"],
      request: { params: InvoiceStatementParamsSchema },
      responses: {
        200: {
          description: "A card invoice as a day by day statement, ready to be printed",
          content: {
            "application/json": {
              schema: z.object({ data: InvoiceStatementOutputSchema, error: z.null() }),
            },
          },
        },
        400: error("Invalid card or period"),
        401: error("Authentication required"),
        404: error("Card not found"),
      },
    }),
    async (context) => {
      const { cardId, period } = context.req.valid("param");
      return context.json(ok(await service.get(cardId, period, context.get("userId"))), 200);
    },
  );
  return route;
}
