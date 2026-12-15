import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
} from "./_generated/server";
import { canAccessCategory, requireUserId } from "./authHelpers";
import { ensureBuiltInCategoriesHelper } from "./categories";

const sectionValidator = v.object({
  heading: v.string(),
  items: v.array(v.string()),
});

export function buildSearchableText(
  title: string,
  summary: string,
  sections: { heading: string; items: string[] }[],
  tags: string[]
): string {
  const sectionParts = sections.flatMap((section) => [
    section.heading,
    ...section.items,
  ]);
  return [title, summary, ...sectionParts, ...tags]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export const list = query({
  args: {
    categoryId: v.optional(v.id("categories")),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return [];
    }

    const categories = await ctx.db.query("categories").collect();
    const categoryById = new Map<Id<"categories">, Doc<"categories">>(
      categories
        .filter((cat) => canAccessCategory(cat, userId))
        .map((cat) => [cat._id, cat])
    );

    const searchQuery = args.search?.trim() ?? "";

    let items: Doc<"knowledgeItems">[];
    if (searchQuery.length > 0) {
      items = await ctx.db
        .query("knowledgeItems")
        .withSearchIndex("search_knowledge", (q) => {
          const base = q
            .search("searchableText", searchQuery)
            .eq("userId", userId);
          return args.categoryId
            ? base.eq("categoryId", args.categoryId)
            : base;
        })
        .take(500);
    } else if (args.categoryId) {
      const catId = args.categoryId;
      items = await ctx.db
        .query("knowledgeItems")
        .withIndex("by_user_category_created", (q) =>
          q.eq("userId", userId).eq("categoryId", catId)
        )
        .order("desc")
        .take(500);
    } else {
      items = await ctx.db
        .query("knowledgeItems")
        .withIndex("by_user_created", (q) => q.eq("userId", userId))
        .order("desc")
        .take(500);
    }

    return items.map((item) => {
      const category = categoryById.get(item.categoryId);
      return {
        _id: item._id,
        title: item.title,
        summary: item.summary,
        sections: item.sections,
        categoryId: item.categoryId,
        categorySlug: category?.slug ?? "Unsorted",
        categoryName: category?.name ?? "Unsorted",
        categoryEmoji: category?.emoji ?? "📥",
        tags: item.tags,
        extractionMethod: item.extractionMethod,
        verifiedAt: item.verifiedAt,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      };
    });
  },
});

export const getById = query({
  args: { id: v.id("knowledgeItems") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return null;
    }

    const item = await ctx.db.get(args.id);
    if (!item || item.userId !== userId) {
      return null;
    }

    const category = await ctx.db.get(item.categoryId);
    const validCategory =
      category && canAccessCategory(category, userId) ? category : null;

    return {
      ...item,
      categorySlug: validCategory?.slug ?? "Unsorted",
      categoryName: validCategory?.name ?? "Unsorted",
      categoryEmoji: validCategory?.emoji ?? "📥",
    };
  },
});

export const updateCategory = mutation({
  args: {
    id: v.id("knowledgeItems"),
    categoryId: v.id("categories"),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const item = await ctx.db.get(args.id);
    if (!item || item.userId !== userId) {
      throw new Error("Knowledge item not found.");
    }
    const category = await ctx.db.get(args.categoryId);
    if (!category || !canAccessCategory(category, userId)) {
      throw new Error("Target category not found.");
    }

    await ctx.db.patch(args.id, {
      categoryId: args.categoryId,
      updatedAt: Date.now(),
    });
  },
});

export const updateDetails = mutation({
  args: {
    id: v.id("knowledgeItems"),
    title: v.string(),
    summary: v.string(),
    sections: v.array(sectionValidator),
    tags: v.array(v.string()),
    categoryId: v.id("categories"),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const item = await ctx.db.get(args.id);
    if (!item || item.userId !== userId) {
      throw new Error("Knowledge item not found.");
    }
    const category = await ctx.db.get(args.categoryId);
    if (!category || !canAccessCategory(category, userId)) {
      throw new Error("Target category not found.");
    }

    const title = args.title.trim();
    const summary = args.summary.trim();
    if (!title || !summary) {
      throw new Error("Title and summary cannot be empty.");
    }

    const cleanedSections = args.sections
      .map((section) => ({
        heading: section.heading.trim(),
        items: section.items.map((entry) => entry.trim()).filter(Boolean),
      }))
      .filter((section) => section.heading.length > 0 && section.items.length > 0);

    const cleanedTags = Array.from(
      new Set(args.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))
    );

    await ctx.db.patch(args.id, {
      title,
      summary,
      sections: cleanedSections,
      tags: cleanedTags,
      categoryId: args.categoryId,
      searchableText: buildSearchableText(
        title,
        summary,
        cleanedSections,
        cleanedTags
      ),
      updatedAt: Date.now(),
    });
  },
});

export const remove = mutation({
  args: { id: v.id("knowledgeItems") },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const existing = await ctx.db.get(args.id);
    if (!existing || existing.userId !== userId) {
      return;
    }
    await ctx.db.delete(args.id);
  },
});

export const createVerifiedInternal = internalMutation({
  args: {
    userId: v.optional(v.id("users")),
    title: v.string(),
    summary: v.string(),
    sections: v.array(sectionValidator),
    categoryId: v.id("categories"),
    tags: v.array(v.string()),
    extractionMethod: v.union(
      v.literal("url_metadata"),
      v.literal("video_upload"),
      v.literal("migrated_local")
    ),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const cleanedTags = Array.from(
      new Set(args.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))
    );
    const cleanedSections = args.sections
      .map((section) => ({
        heading: section.heading.trim(),
        items: section.items.map((entry) => entry.trim()).filter(Boolean),
      }))
      .filter((section) => section.heading.length > 0 && section.items.length > 0);

    if (!args.title.trim() || !args.summary.trim() || cleanedSections.length === 0) {
      throw new Error("Extracted knowledge item failed completeness validation.");
    }

    const id = await ctx.db.insert("knowledgeItems", {
      userId: args.userId,
      title: args.title.trim(),
      summary: args.summary.trim(),
      sections: cleanedSections,
      categoryId: args.categoryId,
      tags: cleanedTags,
      searchableText: buildSearchableText(
        args.title.trim(),
        args.summary.trim(),
        cleanedSections,
        cleanedTags
      ),
      extractionMethod: args.extractionMethod,
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const verified = await ctx.db.get(id);
    if (!verified) {
      throw new Error("Failed to verify persisted knowledge item.");
    }

    return id;
  },
});

export const importMigratedKnowledge = mutation({
  args: {
    items: v.array(
      v.object({
        title: v.string(),
        description: v.string(),
        categorySlug: v.string(),
        createdAtMs: v.number(),
      })
    ),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const allCategories = await ensureBuiltInCategoriesHelper(ctx);
    const visibleCategories = allCategories.filter((c) =>
      canAccessCategory(c, userId)
    );
    const bySlug = new Map(visibleCategories.map((c) => [c.slug, c._id]));
    const fallbackCategoryId =
      bySlug.get("Unsorted") ?? visibleCategories[0]?._id;
    if (!fallbackCategoryId) {
      throw new Error("Categories not initialized.");
    }

    const insertedIds: Id<"knowledgeItems">[] = [];
    for (const item of args.items) {
      const categoryId = bySlug.get(item.categorySlug) ?? fallbackCategoryId;
      const sections = [
        {
          heading: "Notes",
          items: [item.description.trim() || item.title.trim()],
        },
      ];
      const title = item.title.trim() || "Saved Knowledge";
      const summary = item.description.trim() || title;
      const now = Date.now();
      const id = await ctx.db.insert("knowledgeItems", {
        userId,
        title,
        summary,
        sections,
        categoryId,
        tags: ["migrated"],
        searchableText: buildSearchableText(title, summary, sections, ["migrated"]),
        extractionMethod: "migrated_local",
        verifiedAt: now,
        createdAt: item.createdAtMs || now,
        updatedAt: now,
      });
      insertedIds.push(id);
    }

    return { importedCount: insertedIds.length };
  },
});
