import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { canAccessCategory, requireUserId } from "./authHelpers";

export const BUILT_IN_CATEGORIES = [
  {
    slug: "Recipes",
    name: "Recipes",
    emoji: "🍳",
    description: "Food worth making",
    sortOrder: 1,
  },
  {
    slug: "Fitness",
    name: "Fitness",
    emoji: "💪",
    description: "Move and feel better",
    sortOrder: 2,
  },
  {
    slug: "Travel",
    name: "Travel",
    emoji: "✈️",
    description: "Places worth visiting",
    sortOrder: 3,
  },
  {
    slug: "DIY",
    name: "DIY & Repairs",
    emoji: "🛠️",
    description: "Learn how things work",
    sortOrder: 4,
  },
  {
    slug: "Music",
    name: "Music",
    emoji: "🎸",
    description: "Learn, play and practise",
    sortOrder: 5,
  },
  {
    slug: "Study",
    name: "Study Material",
    emoji: "📚",
    description: "Learn something new",
    sortOrder: 6,
  },
  {
    slug: "Unsorted",
    name: "Unsorted",
    emoji: "📥",
    description: "Organise these later",
    sortOrder: 9999,
  },
] as const;

export async function ensureBuiltInCategoriesHelper(ctx: MutationCtx) {
  const now = Date.now();
  for (const cat of BUILT_IN_CATEGORIES) {
    const existing = await ctx.db
      .query("categories")
      .withIndex("by_slug", (q) => q.eq("slug", cat.slug))
      .unique();

    if (!existing) {
      await ctx.db.insert("categories", {
        slug: cat.slug,
        name: cat.name,
        emoji: cat.emoji,
        description: cat.description,
        isBuiltIn: true,
        sortOrder: cat.sortOrder,
        createdAt: now,
        updatedAt: now,
      });
    } else if (cat.slug === "Unsorted" && existing.sortOrder < 9999) {
      await ctx.db.patch(existing._id, {
        sortOrder: 9999,
        updatedAt: now,
      });
    }
  }

  return await ctx.db
    .query("categories")
    .withIndex("by_sort_order")
    .collect();
}

export async function ensureCategoriesExist(ctx: MutationCtx) {
  const first = await ctx.db.query("categories").first();
  if (!first) {
    return await ensureBuiltInCategoriesHelper(ctx);
  }
  return await ctx.db
    .query("categories")
    .withIndex("by_sort_order")
    .collect();
}

function slugifyCategoryName(name: string): string {
  const base = name
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "custom";
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return [];
    }

    const all = await ctx.db
      .query("categories")
      .withIndex("by_sort_order")
      .collect();

    return all.filter((cat) => canAccessCategory(cat, userId));
  },
});

export const ensureSeeded = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return [];
    }
    const all = await ensureBuiltInCategoriesHelper(ctx);
    return all.filter((cat) => canAccessCategory(cat, userId));
  },
});

export const ensureSeededInternal = internalMutation({
  args: {},
  handler: async (ctx) => {
    return await ensureBuiltInCategoriesHelper(ctx);
  },
});

export const listForUserInternal = internalQuery({
  args: { userId: v.optional(v.id("users")) },
  handler: async (ctx, args) => {
    const all = await ctx.db
      .query("categories")
      .withIndex("by_sort_order")
      .collect();

    return all.filter(
      (cat) =>
        cat.isBuiltIn || (args.userId !== undefined && cat.userId === args.userId)
    );
  },
});

export const create = mutation({
  args: {
    name: v.string(),
    emoji: v.string(),
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const all = await ensureBuiltInCategoriesHelper(ctx);
    const visibleCategories = all.filter((cat) =>
      canAccessCategory(cat, userId)
    );

    const trimmedName = args.name.trim();
    if (!trimmedName) {
      throw new Error("Category name cannot be empty.");
    }
    if (trimmedName.length > 40) {
      throw new Error("Category name must be 40 characters or less.");
    }

    const duplicate = visibleCategories.find(
      (cat) => cat.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`A category named "${duplicate.name}" already exists.`);
    }

    const baseSlug = slugifyCategoryName(trimmedName);
    let uniqueSlug = baseSlug;
    let suffix = 2;
    while (
      all.some((cat) => cat.slug.toLowerCase() === uniqueSlug.toLowerCase())
    ) {
      uniqueSlug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const maxCustomOrder = visibleCategories
      .filter((cat) => cat.slug !== "Unsorted")
      .reduce((max, cat) => Math.max(max, cat.sortOrder), 6);

    const now = Date.now();
    const emoji = args.emoji.trim() || "📁";
    const description = args.description.trim() || "Custom knowledge collection";

    return await ctx.db.insert("categories", {
      userId,
      slug: uniqueSlug,
      name: trimmedName,
      emoji,
      description,
      isBuiltIn: false,
      sortOrder: maxCustomOrder + 1,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const update = mutation({
  args: {
    id: v.id("categories"),
    name: v.string(),
    emoji: v.string(),
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const category = await ctx.db.get(args.id);
    if (!category || category.userId !== userId) {
      throw new Error("Category not found.");
    }
    if (category.isBuiltIn) {
      throw new Error("Built-in categories cannot be renamed.");
    }

    const trimmedName = args.name.trim();
    if (!trimmedName) {
      throw new Error("Category name cannot be empty.");
    }
    if (trimmedName.length > 40) {
      throw new Error("Category name must be 40 characters or less.");
    }

    const allCategories = await ctx.db.query("categories").collect();
    const duplicate = allCategories.find(
      (cat) =>
        cat._id !== args.id &&
        canAccessCategory(cat, userId) &&
        cat.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicate) {
      throw new Error(`A category named "${duplicate.name}" already exists.`);
    }

    await ctx.db.patch(args.id, {
      name: trimmedName,
      emoji: args.emoji.trim() || category.emoji,
      description:
        args.description.trim() || "Custom knowledge collection",
      updatedAt: Date.now(),
    });
  },
});

export const remove = mutation({
  args: {
    id: v.id("categories"),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const category = await ctx.db.get(args.id);
    if (!category || category.userId !== userId) {
      return { movedItemsCount: 0 };
    }
    if (category.isBuiltIn) {
      throw new Error("Built-in categories cannot be deleted.");
    }

    const categories = await ensureBuiltInCategoriesHelper(ctx);
    const unsorted = categories.find((cat) => cat.slug === "Unsorted");
    if (!unsorted) {
      throw new Error("Unsorted category could not be found for reassignment.");
    }

    const affectedItems = await ctx.db
      .query("knowledgeItems")
      .withIndex("by_user_category_created", (q) =>
        q.eq("userId", userId).eq("categoryId", args.id)
      )
      .collect();

    const now = Date.now();
    for (const item of affectedItems) {
      await ctx.db.patch(item._id, {
        categoryId: unsorted._id,
        updatedAt: now,
      });
    }

    await ctx.db.delete(args.id);

    return { movedItemsCount: affectedItems.length };
  },
});
