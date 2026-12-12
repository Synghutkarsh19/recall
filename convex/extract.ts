"use node";

import {
  FileState,
  GoogleGenAI,
  Type,
  createPartFromUri,
  createUserContent,
} from "@google/genai";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalAction } from "./_generated/server";

type ExtractionPayload = {
  isExtractableKnowledge: boolean;
  rejectionReason?: string;
  title: string;
  summary: string;
  categorySlug: string;
  tags: string[];
  sections: {
    heading: string;
    items: string[];
  }[];
};

const DEFAULT_MODEL = "gemini-3.8-flash";

const EXTRACTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    isExtractableKnowledge: {
      type: Type.BOOLEAN,
      description:
        "True only if the provided material contains enough concrete, factual, actionable knowledge to build accurate notes without guessing.",
    },
    rejectionReason: {
      type: Type.STRING,
      description:
        "If isExtractableKnowledge is false, explain briefly why the material was insufficient.",
    },
    title: {
      type: Type.STRING,
      description: "Concise, clear title of the permanent knowledge item.",
    },
    summary: {
      type: Type.STRING,
      description: "1-2 sentence summary of the practical takeaway.",
    },
    categorySlug: {
      type: Type.STRING,
      description:
        "Exact category slug from the provided list (fallback to Unsorted).",
    },
    tags: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "3 to 6 short lowercase topic tags.",
    },
    sections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          heading: { type: Type.STRING },
          items: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["heading", "items"],
      },
      description:
        "Structured, practical sections (e.g. Ingredients, Steps, Tips, Key Takeaways).",
    },
  },
  required: [
    "isExtractableKnowledge",
    "title",
    "summary",
    "categorySlug",
    "tags",
    "sections",
  ],
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&#x2F;/gi, "/")
    .replace(/&nbsp;/g, " ");
}

function extractMetaContent(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']*)["']`,
      "i"
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["']`,
      "i"
    ),
  ];

  for (const regex of patterns) {
    const match = html.match(regex);
    if (match?.[1]) {
      return decodeHtmlEntities(match[1]).trim();
    }
  }
  return null;
}

function isBoilerplateOnly(text: string): boolean {
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length < 80) {
    return true;
  }

  const boilerplateSnippets = [
    "create an account or log in to instagram",
    "welcome back to instagram",
    "sign in to check out what your friends",
    "see instagram photos and videos from",
    "login • instagram",
    "log in to instagram",
    "page isn't available",
    "sorry, this page isn't available",
  ];

  if (boilerplateSnippets.some((snippet) => normalized.includes(snippet))) {
    // Only allow if there is substantial extra content beyond the generic prefix.
    const wordCount = normalized.split(" ").filter(Boolean).length;
    if (wordCount < 28) {
      return true;
    }
  }

  const words = normalized.split(" ").filter((word) => word.length > 1);
  return words.length < 14;
}

async function fetchPermittedUrlMetadata(sourceUrl: string): Promise<{
  accessibleText: string | null;
  reasonIfUnavailable: string;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);

  try {
    const response = await fetch(sourceUrl, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": "recall-knowledge-extractor/1.0 (+https://bed1am.com)",
      },
    });

    if (!response.ok) {
      return {
        accessibleText: null,
        reasonIfUnavailable: `The shared link returned HTTP ${response.status}. Upload the Reel video file so Gemini can extract its audio and visuals.`,
      };
    }

    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.includes("text/html") && !contentType.includes("text/plain")) {
      return {
        accessibleText: null,
        reasonIfUnavailable:
          "The shared link did not expose readable page metadata. Upload the Reel video file to extract knowledge.",
      };
    }

    const html = (await response.text()).slice(0, 250000);
    const ogTitle = extractMetaContent(html, "og:title");
    const ogDescription = extractMetaContent(html, "og:description");
    const metaDescription = extractMetaContent(html, "description");
    const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    const pageTitle = titleMatch?.[1]
      ? decodeHtmlEntities(titleMatch[1]).trim()
      : null;

    const candidateParts = Array.from(
      new Set(
        [ogTitle, ogDescription, metaDescription, pageTitle].filter(
          (part): part is string => Boolean(part && part.trim().length > 0)
        )
      )
    );

    const combined = candidateParts.join("\n\n").trim();

    if (isBoilerplateOnly(combined)) {
      return {
        accessibleText: null,
        reasonIfUnavailable:
          "Instagram didn't expose enough Reel caption or content from the link alone. Upload the Reel video file so Gemini can extract speech, visuals, and on-screen text.",
      };
    }

    return {
      accessibleText: combined,
      reasonIfUnavailable: "",
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Network request failed";
    return {
      accessibleText: null,
      reasonIfUnavailable: `Could not read accessible details from the link (${message}). You can retry or upload the Reel video file instead.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function buildExtractionPrompt(
  categories: Doc<"categories">[],
  sourceKind: "video" | "metadata"
): string {
  const categoryList = categories
    .map((c) => `- "${c.slug}": ${c.name} (${c.description})`)
    .join("\n");

  return [
    "You are recall's knowledge extraction engine.",
    `Analyze the provided ${sourceKind === "video" ? "video (spoken audio, on-screen text, and visual demonstrations)" : "accessible caption/metadata text"} and convert ONLY genuinely useful, factual, actionable knowledge into a clean permanent Knowledge Item.`,
    "",
    "Strict rules:",
    "1. NEVER invent, guess, or pad missing steps, ingredients, timings, or facts.",
    "2. If there is not enough concrete, actionable material to create a useful reference note (e.g. a generic promo, vague clip, login prompt, or empty caption), set isExtractableKnowledge to false and explain why in rejectionReason.",
    "3. Write permanent reference notes: do NOT mention 'Instagram', 'Reel', 'this video', or include any URLs or creator handles unless factually essential to the subject matter.",
    "4. Organize sections logically for the topic (e.g., Ingredients + Preparation + Tips; Exercises + Form Cues; Itinerary + Budget + Best Season; Tools + Steps; Chords + Practice Drills; Key Concepts + Examples).",
    "5. Choose the single best matching categorySlug from this list:",
    categoryList,
  ].join("\n");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const processJob = internalAction({
  args: { jobId: v.id("ingestionJobs") },
  handler: async (ctx, args): Promise<void> => {
    const job = await ctx.runQuery(internal.ingestion.getJobInternal, {
      jobId: args.jobId,
    });

    if (!job) {
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
        jobId: args.jobId,
        status: "failed",
        statusMessage: "Gemini API key not configured",
        errorMessage:
          "Set GEMINI_API_KEY in your Convex deployment environment variables to enable AI extraction.",
      });
      return;
    }

    let categories = await ctx.runQuery(internal.categories.listInternal, {});
    if (categories.length === 0) {
      categories = await ctx.runMutation(
        internal.categories.ensureSeededInternal,
        {}
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const model = process.env.GEMINI_MODEL ?? DEFAULT_MODEL;

    let uploadedGeminiFileName: string | null = null;

    try {
      let rawJsonText: string | undefined;
      let extractionMethod: "video_upload" | "url_metadata";

      if (job.storageId) {
        extractionMethod = "video_upload";
        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: "processing",
          statusMessage: "Uploading video to Gemini for multimodal analysis...",
        });

        const blob = await ctx.storage.get(job.storageId);
        if (!blob) {
          await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
            jobId: args.jobId,
            status: "failed",
            statusMessage: "Uploaded video missing",
            errorMessage:
              "Temporary video file could not be read from storage. Please upload it again.",
          });
          return;
        }

        const mimeType = job.mimeType || blob.type || "video/mp4";
        const uploaded = await ai.files.upload({
          file: blob,
          config: { mimeType },
        });

        if (!uploaded.name) {
          throw new Error("Gemini Files API did not return a file resource name.");
        }
        uploadedGeminiFileName = uploaded.name;

        let activeFile = uploaded;
        for (let attempt = 0; attempt < 45; attempt += 1) {
          if (activeFile.state === FileState.ACTIVE) {
            break;
          }
          if (activeFile.state === FileState.FAILED) {
            throw new Error(
              activeFile.error?.message ||
                "Gemini failed to process the uploaded video file."
            );
          }
          await sleep(2000);
          activeFile = await ai.files.get({ name: uploadedGeminiFileName });
        }

        if (activeFile.state !== FileState.ACTIVE || !activeFile.uri) {
          throw new Error(
            "Timed out waiting for Gemini to finish processing the uploaded video."
          );
        }

        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: "processing",
          statusMessage: "Extracting structured knowledge with Gemini...",
        });

        const response = await ai.models.generateContent({
          model,
          contents: createUserContent([
            createPartFromUri(
              activeFile.uri,
              activeFile.mimeType ?? mimeType
            ),
            buildExtractionPrompt(categories, "video"),
          ]),
          config: {
            responseMimeType: "application/json",
            responseSchema: EXTRACTION_RESPONSE_SCHEMA,
          },
        });

        rawJsonText = response.text;
      } else if (job.sourceUrl) {
        extractionMethod = "url_metadata";
        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: "processing",
          statusMessage: "Checking accessible Reel metadata...",
        });

        const { accessibleText, reasonIfUnavailable } =
          await fetchPermittedUrlMetadata(job.sourceUrl);

        if (!accessibleText) {
          await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
            jobId: args.jobId,
            status: "needs_video",
            statusMessage: "Video upload needed for full extraction",
            errorMessage: reasonIfUnavailable,
          });
          return;
        }

        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: "processing",
          statusMessage: "Extracting structured knowledge with Gemini...",
        });

        const response = await ai.models.generateContent({
          model,
          contents: [
            buildExtractionPrompt(categories, "metadata"),
            "",
            "Accessible content:",
            accessibleText,
          ].join("\n"),
          config: {
            responseMimeType: "application/json",
            responseSchema: EXTRACTION_RESPONSE_SCHEMA,
          },
        });

        rawJsonText = response.text;
      } else {
        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: "failed",
          statusMessage: "Missing source input",
          errorMessage: "Job had neither a source URL nor an uploaded video.",
        });
        return;
      }

      if (!rawJsonText) {
        throw new Error("Gemini returned an empty response.");
      }

      const parsed = JSON.parse(rawJsonText) as ExtractionPayload;

      if (!parsed.isExtractableKnowledge) {
        const reason =
          parsed.rejectionReason?.trim() ||
          "Not enough actionable information was available to build reliable notes.";

        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: extractionMethod === "url_metadata" ? "needs_video" : "failed",
          statusMessage:
            extractionMethod === "url_metadata"
              ? "Video upload needed for full extraction"
              : "Insufficient content in video",
          errorMessage: reason,
        });
        return;
      }

      const validSections = (parsed.sections ?? [])
        .map((section) => ({
          heading: String(section.heading ?? "").trim(),
          items: (section.items ?? [])
            .map((entry) => String(entry ?? "").trim())
            .filter(Boolean),
        }))
        .filter((section) => section.heading.length > 0 && section.items.length > 0);

      if (
        !parsed.title?.trim() ||
        !parsed.summary?.trim() ||
        validSections.length === 0
      ) {
        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: extractionMethod === "url_metadata" ? "needs_video" : "failed",
          statusMessage: "Incomplete extraction result",
          errorMessage:
            "The extracted notes did not contain enough structured detail. Try uploading the video file or retrying.",
        });
        return;
      }

      const matchedCategory =
        categories.find(
          (cat) =>
            cat.slug.toLowerCase() ===
            (parsed.categorySlug ?? "").trim().toLowerCase()
        ) ??
        categories.find((cat) => cat.slug === "Unsorted") ??
        categories[0];

      if (!matchedCategory) {
        throw new Error("No categories found to assign knowledge item.");
      }

      const knowledgeItemId = await ctx.runMutation(
        internal.knowledge.createVerifiedInternal,
        {
          title: parsed.title.trim(),
          summary: parsed.summary.trim(),
          sections: validSections,
          categoryId: matchedCategory._id,
          tags: Array.isArray(parsed.tags) ? parsed.tags : [],
          extractionMethod,
        }
      );

      // Persist & verify succeeded; now discard original Reel URL and temporary video storage.
      await ctx.runMutation(internal.ingestion.completeAndCleanupInternal, {
        jobId: args.jobId,
        knowledgeItemId,
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : "Unexpected error during knowledge extraction.";
      await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
        jobId: args.jobId,
        status: "failed",
        statusMessage: "Extraction failed",
        errorMessage,
      });
    } finally {
      if (uploadedGeminiFileName) {
        try {
          await ai.files.delete({ name: uploadedGeminiFileName });
        } catch {
          // Best-effort cleanup of Gemini temporary file.
        }
      }
    }
  },
});
