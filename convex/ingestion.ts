import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { requireUserId } from "./authHelpers";
import { ensureCategoriesExist } from "./categories";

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
    await requireUserId(ctx);
    return await ctx.storage.generateUploadUrl();
  },
});

export const listActiveJobs = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return [];
    }

    return await ctx.db
      .query("ingestionJobs")
      .withIndex("by_user_created", (q) => q.eq("userId", userId))
      .order("desc")
      .take(50);
  },
});

export const enqueueUrl = mutation({
  args: {
    url: v.string(),
  },
  handler: async (
    ctx,
    args
  ): Promise<{ jobId: Id<"ingestionJobs">; deduplicated: boolean }> => {
    const userId = await requireUserId(ctx);
    await ensureCategoriesExist(ctx);
    const sourceUrl = normalizeSourceUrl(args.url);
    const now = Date.now();

    const existing = await ctx.db
      .query("ingestionJobs")
      .withIndex("by_user_source_url", (q) =>
        q.eq("userId", userId).eq("sourceUrl", sourceUrl)
      )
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
      userId,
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
    const userId = await requireUserId(ctx);
    await ensureCategoriesExist(ctx);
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
        .withIndex("by_user_source_url", (q) =>
          q.eq("userId", userId).eq("sourceUrl", sourceUrl)
        )
        .first();

      if (existing) {
        continue;
      }

      const jobId = await ctx.db.insert("ingestionJobs", {
        userId,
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

const mediaItemValidator = v.object({
  storageId: v.id("_storage"),
  mimeType: v.string(),
});

async function deleteJobStorageFiles(
  ctx: { storage: { delete: (id: Id<"_storage">) => Promise<void> } },
  job: {
    storageId?: Id<"_storage">;
    mediaItems?: { storageId: Id<"_storage">; mimeType: string }[];
  }
) {
  const idsToDelete = new Set<Id<"_storage">>();
  if (job.storageId) {
    idsToDelete.add(job.storageId);
  }
  for (const item of job.mediaItems ?? []) {
    idsToDelete.add(item.storageId);
  }
  for (const storageId of idsToDelete) {
    try {
      await ctx.storage.delete(storageId);
    } catch {
      // Ignore already-deleted storage blobs during cleanup.
    }
  }
}

export const attachUploadedVideo = mutation({
  args: {
    storageId: v.optional(v.id("_storage")),
    mimeType: v.optional(v.string()),
    mediaItems: v.optional(v.array(mediaItemValidator)),
    jobId: v.optional(v.id("ingestionJobs")),
  },
  handler: async (ctx, args): Promise<Id<"ingestionJobs">> => {
    const userId = await requireUserId(ctx);
    await ensureCategoriesExist(ctx);
    const now = Date.now();

    const normalizedMediaItems =
      args.mediaItems && args.mediaItems.length > 0
        ? args.mediaItems.map((item) => ({
            storageId: item.storageId,
            mimeType: item.mimeType.trim() || "video/mp4",
          }))
        : args.storageId
          ? [
              {
                storageId: args.storageId,
                mimeType: args.mimeType?.trim() || "video/mp4",
              },
            ]
          : [];

    if (normalizedMediaItems.length === 0) {
      throw new Error("Please select at least one video or slide image.");
    }

    const primaryItem = normalizedMediaItems[0];
    const hasImages = normalizedMediaItems.some((item) =>
      item.mimeType.startsWith("image/")
    );
    const queuedStatusMessage =
      normalizedMediaItems.length > 1
        ? `Uploaded ${normalizedMediaItems.length} slides queued for Gemini analysis`
        : hasImages
          ? "Uploaded slide image queued for Gemini analysis"
          : "Uploaded video queued for Gemini analysis";

    if (args.jobId) {
      const job = await ctx.db.get(args.jobId);
      if (!job || job.userId !== userId) {
        await deleteJobStorageFiles(ctx, { mediaItems: normalizedMediaItems });
        throw new Error("Ingestion job not found.");
      }

      const incomingIds = new Set(
        normalizedMediaItems.map((item) => item.storageId)
      );
      const previousIds = new Set<Id<"_storage">>([
        ...(job.storageId ? [job.storageId] : []),
        ...(job.mediaItems ?? []).map((item) => item.storageId),
      ]);
      for (const oldId of previousIds) {
        if (!incomingIds.has(oldId)) {
          try {
            await ctx.storage.delete(oldId);
          } catch {
            // Ignore missing old blobs.
          }
        }
      }

      await ctx.db.patch(args.jobId, {
        storageId: primaryItem.storageId,
        mimeType: primaryItem.mimeType,
        mediaItems: normalizedMediaItems,
        status: "pending",
        statusMessage: queuedStatusMessage,
        errorMessage: undefined,
        updatedAt: now,
      });

      await ctx.scheduler.runAfter(0, internal.extract.processJob, {
        jobId: args.jobId,
      });

      return args.jobId;
    }

    const jobId = await ctx.db.insert("ingestionJobs", {
      userId,
      storageId: primaryItem.storageId,
      mimeType: primaryItem.mimeType,
      mediaItems: normalizedMediaItems,
      status: "pending",
      statusMessage: queuedStatusMessage,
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
    const userId = await requireUserId(ctx);
    const job = await ctx.db.get(args.jobId);
    if (!job || job.userId !== userId) {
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
    const userId = await requireUserId(ctx);
    const job = await ctx.db.get(args.jobId);
    if (!job || job.userId !== userId) {
      return;
    }

    await deleteJobStorageFiles(ctx, job);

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

    await deleteJobStorageFiles(ctx, job);

    await ctx.db.delete(args.jobId);
  },
});
