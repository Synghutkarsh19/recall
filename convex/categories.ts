import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";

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
    sortOrder: 7,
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
    }
  }

  return await ctx.db
    .query("categories")
    .withIndex("by_sort_order")
    .collect();
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("categories")
      .withIndex("by_sort_order")
      .collect();
  },
});

export const ensureSeeded = mutation({
  args: {},
  handler: async (ctx) => {
    return await ensureBuiltInCategoriesHelper(ctx);
  },
});

export const ensureSeededInternal = internalMutation({
  args: {},
  handler: async (ctx) => {
    return await ensureBuiltInCategoriesHelper(ctx);
  },
});

export const listInternal = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("categories")
      .withIndex("by_sort_order")
      .collect();
  },
});

export const getBySlugInternal = internalQuery({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("categories")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .unique();
  },
});
