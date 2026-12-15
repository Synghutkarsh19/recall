import { getAuthUserId } from "@convex-dev/auth/server";
import { vGoogleProfile } from "@convex-dev/auth/methods/google/server";
import { v } from "convex/values";
import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  type MutationCtx,
  query,
} from "./_generated/server";
import { requireUserId } from "./authHelpers";

/**
 * Revokes all sessions, removes the username mapping, and deletes the `users`
 * row for an account whose app data has already been emptied/transferred.
 */
async function deleteEmptyUsernameAccount(
  ctx: MutationCtx,
  userId: Id<"users">,
  rawUserId: string
): Promise<void> {
  const sessions = await ctx.runQuery(components.auth.public.listSessions, {
    userId: rawUserId,
  });
  if (sessions.length > 0) {
    await ctx.runMutation(components.auth.public.revokeSessions, {
      sessionIds: sessions.map((session) => session.sessionId),
    });
  }

  await ctx.runMutation(components.authUsername.public.deleteUsername, {
    userId: rawUserId,
  });

  await ctx.db.delete(userId);
}

export const createUser = internalMutation({
  args: {
    method: v.union(
      v.object({
        name: v.literal("usernamePassword"),
        profile: v.object({}),
      }),
      v.object({
        name: v.literal("google"),
        profile: vGoogleProfile,
      })
    ),
  },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    const existingUser = await ctx.db.query("users").first();

    const profileFields =
      args.method.name === "google"
        ? {
            name: args.method.profile.name,
            email: args.method.profile.email,
            picture: args.method.profile.picture,
          }
        : {};

    const userId = await ctx.db.insert("users", profileFields);

    // Preserve any pre-auth dev items by assigning unowned records to the very first account.
    if (!existingUser) {
      const legacyCategories = await ctx.db.query("categories").collect();
      for (const cat of legacyCategories) {
        if (!cat.isBuiltIn && !cat.userId) {
          await ctx.db.patch(cat._id, { userId });
        }
      }

      const legacyKnowledge = await ctx.db.query("knowledgeItems").collect();
      for (const item of legacyKnowledge) {
        if (!item.userId) {
          await ctx.db.patch(item._id, { userId });
        }
      }

      const legacyJobs = await ctx.db.query("ingestionJobs").collect();
      for (const job of legacyJobs) {
        if (!job.userId) {
          await ctx.db.patch(job._id, { userId });
        }
      }
    }

    return userId;
  },
});

export const loggedInUser = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return null;
    }

    const user = await ctx.db.get("users", userId);
    if (user === null) {
      return null;
    }

    const username = await ctx.runQuery(
      components.authUsername.public.getUsername,
      { userId }
    );

    const displayName = username
      ? `@${username}`
      : user.name || user.email || "Signed-in user";

    return {
      id: user._id,
      username,
      name: user.name,
      email: user.email,
      displayName,
    };
  },
});

export const importFromUsernameAccount = mutation({
  args: {
    username: v.string(),
    password: v.string(),
    deleteSourceAccount: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const targetUserId = await requireUserId(ctx);
    const trimmedUsername = args.username.trim();
    if (!trimmedUsername || !args.password) {
      throw new Error("Please enter both your username and password.");
    }

    const sourceUserIdRaw = await ctx.runQuery(
      components.authUsername.public.getUserIdByUsername,
      { username: trimmedUsername }
    );
    if (sourceUserIdRaw === null) {
      throw new Error("No account exists with that username.");
    }

    const sourceUserId = ctx.db.normalizeId("users", sourceUserIdRaw);
    if (!sourceUserId) {
      throw new Error("Source account record could not be resolved.");
    }
    if (sourceUserId === targetUserId) {
      throw new Error("You are already signed into that account.");
    }

    const verifyResult = await ctx.runMutation(
      components.authPassword.public.verifyPassword,
      { userId: sourceUserIdRaw, password: args.password }
    );

    if (!verifyResult.success) {
      switch (verifyResult.userError.error) {
        case "INVALID_CREDENTIALS":
          throw new Error("Incorrect password for that username.");
        case "RATE_LIMITED":
          throw new Error(
            `Too many attempts. Try again in ${Math.ceil(verifyResult.userError.retryAfterMs / 1000)} seconds.`
          );
        case "PASSWORD_TOO_SHORT":
        case "PASSWORD_TOO_LONG":
        case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
          throw new Error("Incorrect password for that username.");
        default:
          verifyResult.userError satisfies never;
          throw new Error("Could not verify username and password.");
      }
    }

    const now = Date.now();

    // Transfer custom categories (merging by name if target already created the same name).
    const targetCustomCategories = await ctx.db
      .query("categories")
      .withIndex("by_user", (q) => q.eq("userId", targetUserId))
      .collect();
    const targetByLowerName = new Map(
      targetCustomCategories
        .filter((cat) => !cat.isBuiltIn)
        .map((cat) => [cat.name.trim().toLowerCase(), cat._id])
    );

    const sourceCustomCategories = await ctx.db
      .query("categories")
      .withIndex("by_user", (q) => q.eq("userId", sourceUserId))
      .collect();

    const remappedCategoryIds = new Map<Id<"categories">, Id<"categories">>();
    let movedCategoriesCount = 0;

    for (const cat of sourceCustomCategories) {
      if (cat.isBuiltIn) {
        continue;
      }
      const existingTargetCatId = targetByLowerName.get(
        cat.name.trim().toLowerCase()
      );
      if (existingTargetCatId) {
        remappedCategoryIds.set(cat._id, existingTargetCatId);
        await ctx.db.delete(cat._id);
      } else {
        await ctx.db.patch(cat._id, {
          userId: targetUserId,
          updatedAt: now,
        });
        movedCategoriesCount += 1;
      }
    }

    // Transfer knowledge items.
    const sourceItems = await ctx.db
      .query("knowledgeItems")
      .withIndex("by_user_created", (q) => q.eq("userId", sourceUserId))
      .collect();

    for (const item of sourceItems) {
      const remappedCatId = remappedCategoryIds.get(item.categoryId);
      await ctx.db.patch(item._id, {
        userId: targetUserId,
        ...(remappedCatId ? { categoryId: remappedCatId } : {}),
        updatedAt: now,
      });
    }

    // Transfer active ingestion jobs.
    const sourceJobs = await ctx.db
      .query("ingestionJobs")
      .withIndex("by_user_created", (q) => q.eq("userId", sourceUserId))
      .collect();

    for (const job of sourceJobs) {
      await ctx.db.patch(job._id, {
        userId: targetUserId,
        updatedAt: now,
      });
    }

    const deletedSourceAccount = Boolean(args.deleteSourceAccount);
    if (deletedSourceAccount) {
      await deleteEmptyUsernameAccount(ctx, sourceUserId, sourceUserIdRaw);
    }

    return {
      movedKnowledgeCount: sourceItems.length,
      movedCategoriesCount,
      movedJobsCount: sourceJobs.length,
      deletedSourceAccount,
    };
  },
});

export const cleanupEmptyUsernameAccount = internalMutation({
  args: {
    username: v.string(),
  },
  handler: async (ctx, args) => {
    const rawUserId = await ctx.runQuery(
      components.authUsername.public.getUserIdByUsername,
      { username: args.username.trim() }
    );
    if (rawUserId === null) {
      return { deleted: false, reason: "Username not found." };
    }

    const userId = ctx.db.normalizeId("users", rawUserId);
    if (!userId) {
      return { deleted: false, reason: "User record could not be resolved." };
    }

    const hasItems = await ctx.db
      .query("knowledgeItems")
      .withIndex("by_user_created", (q) => q.eq("userId", userId))
      .first();
    const hasCustomCategory = (
      await ctx.db
        .query("categories")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
    ).some((cat) => !cat.isBuiltIn);
    const hasJobs = await ctx.db
      .query("ingestionJobs")
      .withIndex("by_user_created", (q) => q.eq("userId", userId))
      .first();

    if (hasItems || hasCustomCategory || hasJobs) {
      throw new Error(
        "Refusing to delete account because it still owns app records."
      );
    }

    await deleteEmptyUsernameAccount(ctx, userId, rawUserId);
    return { deleted: true, reason: null };
  },
});
