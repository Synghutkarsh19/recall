import { getAuthUserId } from "@convex-dev/auth/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

export async function requireUserId(
  ctx: QueryCtx | MutationCtx
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new Error("Sign in required.");
  }
  return userId;
}

export function canAccessCategory(
  category: Doc<"categories">,
  userId: Id<"users">
): boolean {
  return category.isBuiltIn || category.userId === userId;
}
