import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const TENANT_SCOPED_MODELS = new Set<string>([
  "User",
  "Mail",
  "MailVersion",
  "MailNote",
  "ApprovalEvent",
  "Recipient",
  "MailTypeRule",
  "Template",
  "Automation",
  "SuppressionEntry",
  "Announcement",
  "LeaveRequest",
  "ChangeRequest",
  "ReportShare",
  "CompanySettings",
  "AuditLog",
  "ApprovalDelegation",
  "MailReply",
  "ManagerAlert",
  "AnnouncementRead",
  "AutomationRun",
  "CompanyWebhookKey",
]);

export class TenantScopeError extends Error {
  readonly statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = "TenantScopeError";
  }
}

function withTenantWhere(where: unknown, companyId: string): Record<string, unknown> {
  if (!where || (typeof where === "object" && Object.keys(where).length === 0)) {
    return { companyId };
  }
  return {
    AND: [where, { companyId }],
  };
}

function enforceCreateCompanyId(data: Record<string, unknown>, companyId: string) {
  if ("companyId" in data && data.companyId !== undefined && data.companyId !== companyId) {
    throw new TenantScopeError(
      `Tenant mismatch: attempted to write companyId=${String(data.companyId)} inside tenant=${companyId}`,
    );
  }
  const { company: _companyRelation, ...rest } = data;
  if (_companyRelation !== undefined) {
    return {
      ...rest,
      company: { connect: { id: companyId } },
    };
  }
  return {
    ...rest,
    companyId,
  };
}

/**
 * Returns a tenant-scoped Prisma client where every query on a company-owned model
 * is strictly isolated to `companyId`. Company A can never read, modify, or delete Company B's rows.
 */
export function forTenant(companyId: string, client: PrismaClient = prisma) {
  if (!companyId || typeof companyId !== "string" || !companyId.trim()) {
    throw new TenantScopeError("A valid companyId is required for tenant-scoped queries.");
  }

  return client.$extends({
    name: `tenant-scope:${companyId}`,
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!model || !TENANT_SCOPED_MODELS.has(model)) {
            return query(args);
          }

          const typedArgs = (args ?? {}) as Record<string, unknown>;

          switch (operation) {
            case "findMany":
            case "findFirst":
            case "findFirstOrThrow":
            case "count":
            case "aggregate":
            case "groupBy":
            case "updateMany":
            case "deleteMany": {
              typedArgs.where = withTenantWhere(typedArgs.where, companyId);
              return query(typedArgs);
            }

            case "findUnique":
            case "findUniqueOrThrow": {
              const selectObj =
                typedArgs.select && typeof typedArgs.select === "object"
                  ? (typedArgs.select as Record<string, unknown>)
                  : null;
              const hadCompanyId = selectObj ? Boolean(selectObj.companyId) : true;
              if (selectObj && !hadCompanyId) {
                typedArgs.select = { ...selectObj, companyId: true };
              }
              const result = (await query(typedArgs)) as Record<string, unknown> | null;
              if (!result || result.companyId !== companyId) {
                if (operation === "findUniqueOrThrow") {
                  throw new TenantScopeError(`Record not found in tenant ${companyId}`);
                }
                return null;
              }
              if (selectObj && !hadCompanyId) {
                delete result.companyId;
              }
              return result;
            }

            case "create": {
              const data = (typedArgs.data ?? {}) as Record<string, unknown>;
              typedArgs.data = enforceCreateCompanyId(data, companyId);
              return query(typedArgs);
            }

            case "createMany":
            case "createManyAndReturn": {
              const rawData = typedArgs.data;
              if (Array.isArray(rawData)) {
                typedArgs.data = rawData.map((row) =>
                  enforceCreateCompanyId(row as Record<string, unknown>, companyId),
                );
              } else if (rawData && typeof rawData === "object") {
                typedArgs.data = enforceCreateCompanyId(
                  rawData as Record<string, unknown>,
                  companyId,
                );
              }
              return query(typedArgs);
            }

            case "update":
            case "delete": {
              const delegateKey = (model.charAt(0).toLowerCase() +
                model.slice(1)) as keyof PrismaClient;
              const delegate = client[delegateKey] as unknown as {
                findUnique: (arg: {
                  where: unknown;
                  select: { companyId: true };
                }) => Promise<{ companyId: string | null } | null>;
              };
              const existing = await delegate.findUnique({
                where: typedArgs.where,
                select: { companyId: true },
              });
              if (!existing || existing.companyId !== companyId) {
                throw new TenantScopeError(
                  `Cross-tenant ${operation} blocked for ${model} in tenant ${companyId}`,
                );
              }
              if (operation === "update" && typedArgs.data && typeof typedArgs.data === "object") {
                const data = typedArgs.data as Record<string, unknown>;
                if (
                  "companyId" in data &&
                  data.companyId !== undefined &&
                  data.companyId !== companyId
                ) {
                  throw new TenantScopeError(
                    `Cannot reassign ${model} to another companyId=${String(data.companyId)}`,
                  );
                }
              }
              return query(typedArgs);
            }

            case "upsert": {
              const createData = (typedArgs.create ?? {}) as Record<string, unknown>;
              typedArgs.create = enforceCreateCompanyId(createData, companyId);
              if (typedArgs.update && typeof typedArgs.update === "object") {
                const updateData = typedArgs.update as Record<string, unknown>;
                if (
                  "companyId" in updateData &&
                  updateData.companyId !== undefined &&
                  updateData.companyId !== companyId
                ) {
                  throw new TenantScopeError(
                    `Cannot reassign ${model} to another companyId=${String(updateData.companyId)}`,
                  );
                }
              }
              const delegateKey = (model.charAt(0).toLowerCase() +
                model.slice(1)) as keyof PrismaClient;
              const delegate = client[delegateKey] as unknown as {
                findUnique: (arg: {
                  where: unknown;
                  select: { companyId: true };
                }) => Promise<{ companyId: string | null } | null>;
              };
              const existing = await delegate.findUnique({
                where: typedArgs.where,
                select: { companyId: true },
              });
              if (existing && existing.companyId !== companyId) {
                throw new TenantScopeError(
                  `Cross-tenant upsert blocked for ${model} in tenant ${companyId}`,
                );
              }
              return query(typedArgs);
            }

            default:
              return query(args);
          }
        },
      },
    },
  });
}

export type TenantPrismaClient = ReturnType<typeof forTenant>;

export function assertSameTenant(
  actor: { role: string; companyId: string | null },
  targetCompanyId: string | null | undefined,
): asserts actor is { role: string; companyId: string } {
  if (!actor.companyId || !targetCompanyId || actor.companyId !== targetCompanyId) {
    throw new TenantScopeError("Access denied: cross-company operation is not permitted.");
  }
}

export function getPrismaErrorCode(err: unknown): string | undefined {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return err.code;
  }
  return undefined;
}
