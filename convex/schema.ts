import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  users: defineTable({
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    picture: v.optional(v.string()),
  }),

  categories: defineTable({
    userId: v.optional(v.id("users")),
    slug: v.string(),
    name: v.string(),
    emoji: v.string(),
    description: v.string(),
    isBuiltIn: v.boolean(),
    sortOrder: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_sort_order", ["sortOrder"])
    .index("by_user", ["userId"]),

  knowledgeItems: defineTable({
    userId: v.optional(v.id("users")),
    title: v.string(),
    summary: v.string(),
    sections: v.array(
      v.object({
        heading: v.string(),
        items: v.array(v.string()),
      })
    ),
    categoryId: v.id("categories"),
    tags: v.array(v.string()),
    searchableText: v.string(),
    extractionMethod: v.union(
      v.literal("url_metadata"),
      v.literal("video_upload"),
      v.literal("migrated_local")
    ),
    verifiedAt: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_category_created", ["categoryId", "createdAt"])
    .index("by_created", ["createdAt"])
    .index("by_user_created", ["userId", "createdAt"])
    .index("by_user_category_created", ["userId", "categoryId", "createdAt"])
    .searchIndex("search_knowledge", {
      searchField: "searchableText",
      filterFields: ["categoryId", "userId"],
    }),

  ingestionJobs: defineTable({
    userId: v.optional(v.id("users")),
    sourceUrl: v.optional(v.string()),
    storageId: v.optional(v.id("_storage")),
    mimeType: v.optional(v.string()),
    mediaItems: v.optional(
      v.array(
        v.object({
          storageId: v.id("_storage"),
          mimeType: v.string(),
        })
      )
    ),
    status: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("needs_video"),
      v.literal("failed")
    ),
    statusMessage: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    retryCount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status", ["status"])
    .index("by_source_url", ["sourceUrl"])
    .index("by_created", ["createdAt"])
    .index("by_user_created", ["userId", "createdAt"])
    .index("by_user_source_url", ["userId", "sourceUrl"]),
});
