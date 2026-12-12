import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { ensureBuiltInCategoriesHelper } from "./categories";

function normalizeSourceUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Please share a valid http or https URL.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http and https URLs are supported.");
  }

  return parsed.toString();
}

export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    return await ctx.storage.generateUploadUrl();
  },
});

export const listActiveJobs = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("ingestionJobs")
      .withIndex("by_created")
      .order("desc")
      .take(50);
  },
});

export const enqueueUrl = mutation({
  args: {
    url: v.string(),
  },
  handler: async (ctx, args): Promise<{ jobId: Id<"ingestionJobs">; deduplicated: boolean }> => {
    await ensureBuiltInCategoriesHelper(ctx);
    const sourceUrl = normalizeSourceUrl(args.url);
    const now = Date.now();

    const existing = await ctx.db
      .query("ingestionJobs")
      .withIndex("by_source_url", (q) => q.eq("sourceUrl", sourceUrl))
      .first();

    if (existing) {
      if (existing.status === "pending" || existing.status === "processing") {
        return { jobId: existing._id, deduplicated: true };
      }

      await ctx.db.patch(existing._id, {
        status: "pending",
        statusMessage: "Queued for extraction",
        errorMessage: undefined,
        retryCount: existing.retryCount + 1,
        updatedAt: now,
      });

      await ctx.scheduler.runAfter(0, internal.extract.processJob, {
        jobId: existing._id,
      });

      return { jobId: existing._id, deduplicated: true };
    }

    const jobId = await ctx.db.insert("ingestionJobs", {
      sourceUrl,
      status: "pending",
      statusMessage: "Queued for extraction",
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.scheduler.runAfter(0, internal.extract.processJob, {
      jobId,
    });

    return { jobId, deduplicated: false };
  },
});

export const enqueueBatchUrls = mutation({
  args: {
    urls: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    await ensureBuiltInCategoriesHelper(ctx);
    const now = Date.now();
    let queuedCount = 0;

    for (const rawUrl of args.urls) {
      let sourceUrl: string;
      try {
        sourceUrl = normalizeSourceUrl(rawUrl);
      } catch {
        continue;
      }

      const existing = await ctx.db
        .query("ingestionJobs")
        .withIndex("by_source_url", (q) => q.eq("sourceUrl", sourceUrl))
        .first();

      if (existing) {
        continue;
      }

      const jobId = await ctx.db.insert("ingestionJobs", {
        sourceUrl,
        status: "pending",
        statusMessage: "Migrated from local queue",
        retryCount: 0,
        createdAt: now,
        updatedAt: now,
      });

      await ctx.scheduler.runAfter(0, internal.extract.processJob, {
        jobId,
      });
      queuedCount += 1;
    }

    return { queuedCount };
  },
});

export const attachUploadedVideo = mutation({
  args: {
    storageId: v.id("_storage"),
    mimeType: v.optional(v.string()),
    jobId: v.optional(v.id("ingestionJobs")),
  },
  handler: async (ctx, args): Promise<Id<"ingestionJobs">> => {
    await ensureBuiltInCategoriesHelper(ctx);
    const now = Date.now();
    const mimeType = args.mimeType?.trim() || "video/mp4";

    if (args.jobId) {
      const job = await ctx.db.get(args.jobId);
      if (!job) {
        await ctx.storage.delete(args.storageId);
        throw new Error("Ingestion job no longer exists.");
      }

      if (job.storageId && job.storageId !== args.storageId) {
        await ctx.storage.delete(job.storageId);
      }

      await ctx.db.patch(args.jobId, {
        storageId: args.storageId,
        mimeType,
        status: "pending",
        statusMessage: "Uploaded video queued for Gemini analysis",
        errorMessage: undefined,
        updatedAt: now,
      });

      await ctx.scheduler.runAfter(0, internal.extract.processJob, {
        jobId: args.jobId,
      });

      return args.jobId;
    }

    const jobId = await ctx.db.insert("ingestionJobs", {
      storageId: args.storageId,
      mimeType,
      status: "pending",
      statusMessage: "Uploaded video queued for Gemini analysis",
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.scheduler.runAfter(0, internal.extract.processJob, {
      jobId,
    });

    return jobId;
  },
});

export const retryJob = mutation({
  args: { jobId: v.id("ingestionJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) {
      throw new Error("Job not found.");
    }

    await ctx.db.patch(args.jobId, {
      status: "pending",
      statusMessage: "Retrying extraction",
      errorMessage: undefined,
      retryCount: job.retryCount + 1,
      updatedAt: Date.now(),
    });

    await ctx.scheduler.runAfter(0, internal.extract.processJob, {
      jobId: args.jobId,
    });
  },
});

export const discardJob = mutation({
  args: { jobId: v.id("ingestionJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) {
      return;
    }

    if (job.storageId) {
      await ctx.storage.delete(job.storageId);
    }

    await ctx.db.delete(args.jobId);
  },
});

export const getJobInternal = internalQuery({
  args: { jobId: v.id("ingestionJobs") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.jobId);
  },
});

export const updateJobStatusInternal = internalMutation({
  args: {
    jobId: v.id("ingestionJobs"),
    status: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("needs_video"),
      v.literal("failed")
    ),
    statusMessage: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job) {
      return;
    }

    await ctx.db.patch(args.jobId, {
      status: args.status,
      statusMessage: args.statusMessage,
      errorMessage: args.errorMessage,
      updatedAt: Date.now(),
    });
  },
});

export const completeAndCleanupInternal = internalMutation({
  args: {
    jobId: v.id("ingestionJobs"),
    knowledgeItemId: v.id("knowledgeItems"),
  },
  handler: async (ctx, args) => {
    // Verify the permanent Knowledge Item is safely persisted before discarding source data.
    const savedItem = await ctx.db.get(args.knowledgeItemId);
    if (!savedItem) {
      throw new Error(
        "Cannot discard temporary Reel data: permanent knowledge item could not be verified."
      );
    }

    const job = await ctx.db.get(args.jobId);
    if (!job) {
      return;
    }

    if (job.storageId) {
      await ctx.storage.delete(job.storageId);
    }

    await ctx.db.delete(args.jobId);
  },
});
