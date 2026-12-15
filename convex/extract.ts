"use node";

import {
  FileState,
  GoogleGenAI,
  type Part,
  Type,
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
const FALLBACK_MODELS = ["gemini-3.5-flash-lite"];
const MAX_AUTO_RETRIES = 2;
const AUTO_RETRY_DELAY_MS = 25_000;

const EXCLUDED_MODEL_KEYWORDS = [
  "embedding",
  "imagen",
  "veo",
  "-tts",
  "tts-",
  "native-audio",
  "audio",
  "-image",
  "image-generation",
  "robotics",
  "computer-use",
  "deep-research",
  "aqa",
  "bisect",
  "customtools",
  "live",
];

function isModelUnavailableError(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : String(error ?? "");
  const lower = message.toLowerCase();
  return (
    message.includes("404") ||
    message.includes("NOT_FOUND") ||
    lower.includes("no longer available") ||
    lower.includes("is not found") ||
    lower.includes("not supported for generatecontent") ||
    lower.includes("deprecated")
  );
}

function isTransientGeminiError(error: unknown): boolean {
  const message =
    error instanceof Error ? error.message : String(error ?? "");
  const lower = message.toLowerCase();
  return (
    message.includes("503") ||
    message.includes("429") ||
    message.includes("500") ||
    message.includes("UNAVAILABLE") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    lower.includes("high demand") ||
    lower.includes("overloaded") ||
    lower.includes("rate limit") ||
    lower.includes("quota") ||
    lower.includes("timed out")
  );
}

function isRetryableWithAnotherModel(error: unknown): boolean {
  return isModelUnavailableError(error) || isTransientGeminiError(error);
}

function scoreGeminiModel(modelId: string): number {
  const lower = modelId.toLowerCase();
  const versionMatch = lower.match(/gemini-(\d+(?:\.\d+)?)/);
  const version = versionMatch ? Number.parseFloat(versionMatch[1]) : 1;

  let tierScore = 500;
  if (lower.includes("flash") && !lower.includes("lite")) {
    tierScore = 3000;
  } else if (lower.includes("lite")) {
    tierScore = 2000;
  } else if (lower.includes("pro")) {
    tierScore = 1000;
  }

  let stabilityPenalty = 0;
  if (lower.includes("-exp") || lower.includes("experimental")) {
    stabilityPenalty = 50;
  } else if (lower.includes("-preview")) {
    stabilityPenalty = 10;
  }

  return tierScore + Math.round(version * 100) - stabilityPenalty;
}

async function discoverAvailableGeminiModels(
  ai: GoogleGenAI
): Promise<string[]> {
  try {
    const pager = await ai.models.list({ config: { pageSize: 100 } });
    const discovered: string[] = [];

    for await (const model of pager) {
      const id = (model.name ?? "").replace(/^models\//, "").trim();
      const lower = id.toLowerCase();
      if (!lower.startsWith("gemini-")) {
        continue;
      }
      if (
        Array.isArray(model.supportedActions) &&
        !model.supportedActions.includes("generateContent")
      ) {
        continue;
      }
      if (EXCLUDED_MODEL_KEYWORDS.some((kw) => lower.includes(kw))) {
        continue;
      }
      discovered.push(id);
    }

    return Array.from(new Set(discovered)).sort(
      (a, b) => scoreGeminiModel(b) - scoreGeminiModel(a)
    );
  } catch (listError) {
    console.warn("Could not dynamically list Gemini models:", listError);
    return [];
  }
}

function formatExtractionError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : "Unexpected error during knowledge extraction.";

  try {
    const parsed = JSON.parse(raw) as {
      error?: { code?: number; message?: string; status?: string };
    };
    if (parsed?.error) {
      if (
        parsed.error.code === 503 ||
        parsed.error.status === "UNAVAILABLE"
      ) {
        return "Gemini is temporarily experiencing high demand across models. Tap Retry to try again.";
      }
      if (
        parsed.error.code === 429 ||
        parsed.error.status === "RESOURCE_EXHAUSTED"
      ) {
        return "Gemini rate limit reached temporarily across models. Wait a moment and tap Retry.";
      }
      if (parsed.error.message) {
        return parsed.error.message;
      }
    }
  } catch {
    // Not raw JSON; return readable error string below.
  }

  return raw;
}

async function generateStructuredExtraction(
  ai: GoogleGenAI,
  primaryModel: string,
  contents: Parameters<GoogleGenAI["models"]["generateContent"]>[0]["contents"]
): Promise<string | undefined> {
  const tried = new Set<string>();
  let lastError: unknown;

  const tryCandidateList = async (
    candidates: string[]
  ): Promise<string | undefined> => {
    for (const candidateModel of candidates) {
      if (!candidateModel || tried.has(candidateModel)) {
        continue;
      }
      tried.add(candidateModel);

      try {
        const response = await ai.models.generateContent({
          model: candidateModel,
          contents,
          config: {
            responseMimeType: "application/json",
            responseSchema: EXTRACTION_RESPONSE_SCHEMA,
          },
        });
        return response.text;
      } catch (err) {
        lastError = err;
        if (!isRetryableWithAnotherModel(err)) {
          throw err;
        }
        console.warn(
          `Gemini model "${candidateModel}" failed (${err instanceof Error ? err.message : String(err)}); falling back to next available model.`
        );
      }
    }
    return undefined;
  };

  // Phase 1: Try configured preferred + fast fallback models (zero extra list call on happy path).
  const initialModels = Array.from(new Set([primaryModel, ...FALLBACK_MODELS]));
  const initialResult = await tryCandidateList(initialModels);
  if (initialResult !== undefined) {
    return initialResult;
  }

  // Phase 2: Dynamically discover all currently active Gemini models for this API key and cascade.
  const liveModels = (await discoverAvailableGeminiModels(ai))
    .filter((id) => !tried.has(id))
    .slice(0, 6);

  if (liveModels.length > 0) {
    const liveResult = await tryCandidateList(liveModels);
    if (liveResult !== undefined) {
      return liveResult;
    }
  }

  throw lastError ?? new Error("All available Gemini models failed to extract content.");
}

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
  sourceKind: "video" | "slides" | "metadata"
): string {
  const categoryList = categories
    .map((c) => `- "${c.slug}": ${c.name} (${c.description})`)
    .join("\n");

  const inputDescription =
    sourceKind === "video"
      ? "video (spoken audio, every slide/scene transition, on-screen text, screenshots/thumbnails, and visual demonstrations)"
      : sourceKind === "slides"
        ? "slide images (all uploaded slides/screenshots in sequential order from Slide 1 through the final slide)"
        : "accessible caption/metadata text";

  return [
    "You are recall's knowledge extraction engine.",
    `Analyze the provided ${inputDescription} and convert genuinely useful, factual, actionable knowledge—including curated resource lists and multi-slide decks—into a clean permanent Knowledge Item.`,
    "",
    "Strict rules:",
    "1. NEVER invent, guess, or pad missing steps, ingredients, timings, titles, or facts.",
    "2. Extract ALL slides inclusively: if the video or image set contains multiple slides, frames, or numbered points, inspect the entire sequence from start to finish and include the complete information from EVERY slide without skipping middle slides, summarizing away details, or truncating the list.",
    "3. Curated lists and visual screenshots ARE valuable knowledge: if the material shows or names specific items (such as YouTube video titles, channel names, books, tools, apps, courses, places, songs, exercises, or key takeaways shown in screenshots or on-screen text), extract that full list cleanly even if the speaker also asks viewers to comment/DM for links. Omit any 'comment for link' call-to-action from your notes and keep only the actual items and visible details.",
    "4. Set isExtractableKnowledge to false ONLY if no concrete items, titles, steps, facts, or named resources appear in the audio, captions, or visuals (e.g., pure teaser/promo that only says 'comment below' without showing or naming the items, a login prompt, or empty caption).",
    "5. Write permanent reference notes: do NOT mention 'Instagram', 'Reel', 'this video', or include URLs unless factually essential to the subject matter.",
    "6. Organize sections logically for the topic (e.g., by slide/topic when extracting a slide deck, or Recommended Videos / Resources; Ingredients + Preparation + Tips; Exercises + Form Cues; Tools + Steps; Key Concepts + Examples).",
    "7. Choose the single best matching categorySlug from this list:",
    categoryList,
  ].join("\n");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const processJob = internalAction({
  args: {
    jobId: v.id("ingestionJobs"),
    autoRetryAttempt: v.optional(v.number()),
  },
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

    let categories = await ctx.runQuery(
      internal.categories.listForUserInternal,
      { userId: job.userId }
    );
    if (categories.length === 0) {
      categories = await ctx.runMutation(
        internal.categories.ensureSeededInternal,
        {}
      );
    }

    const ai = new GoogleGenAI({ apiKey });
    const model = process.env.GEMINI_MODEL ?? DEFAULT_MODEL;

    const uploadedGeminiFileNames: string[] = [];

    try {
      let rawJsonText: string | undefined;
      let extractionMethod: "video_upload" | "url_metadata";

      const mediaList =
        job.mediaItems && job.mediaItems.length > 0
          ? job.mediaItems
          : job.storageId
            ? [
                {
                  storageId: job.storageId,
                  mimeType: job.mimeType || "video/mp4",
                },
              ]
            : [];

      if (mediaList.length > 0) {
        extractionMethod = "video_upload";
        const hasImagesOnly = mediaList.every((m) =>
          m.mimeType.startsWith("image/")
        );

        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: "processing",
          statusMessage:
            mediaList.length > 1
              ? `Uploading ${mediaList.length} slides to Gemini for analysis...`
              : hasImagesOnly
                ? "Uploading slide image to Gemini for analysis..."
                : "Uploading video to Gemini for multimodal analysis...",
        });

        const mediaParts: Part[] = [];
        for (let index = 0; index < mediaList.length; index += 1) {
          const item = mediaList[index];
          const blob = await ctx.storage.get(item.storageId);
          if (!blob) {
            await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
              jobId: args.jobId,
              status: "failed",
              statusMessage: "Uploaded media missing",
              errorMessage:
                "Temporary media file could not be read from storage. Please upload it again.",
            });
            return;
          }

          const mimeType = item.mimeType || blob.type || "video/mp4";
          const uploaded = await ai.files.upload({
            file: blob,
            config: { mimeType },
          });

          if (!uploaded.name) {
            throw new Error(
              "Gemini Files API did not return a file resource name."
            );
          }
          uploadedGeminiFileNames.push(uploaded.name);

          let activeFile = uploaded;
          for (let attempt = 0; attempt < 45; attempt += 1) {
            if (activeFile.state === FileState.ACTIVE) {
              break;
            }
            if (activeFile.state === FileState.FAILED) {
              throw new Error(
                activeFile.error?.message ||
                  "Gemini failed to process the uploaded media file."
              );
            }
            await sleep(2000);
            activeFile = await ai.files.get({ name: uploaded.name });
          }

          if (activeFile.state !== FileState.ACTIVE || !activeFile.uri) {
            throw new Error(
              "Timed out waiting for Gemini to finish processing the uploaded media."
            );
          }

          if (mediaList.length > 1) {
            mediaParts.push({ text: `Slide ${index + 1} of ${mediaList.length}:` });
          }

          const resolvedMime = activeFile.mimeType ?? mimeType;
          const filePart: Part = {
            fileData: {
              fileUri: activeFile.uri,
              mimeType: resolvedMime,
            },
          };

          // Sample video at 3 fps (1.5 fps for huge files) so rapid slideshow cuts aren't skipped between 1s frames.
          if (resolvedMime.startsWith("video/")) {
            filePart.videoMetadata = {
              fps: blob.size > 40 * 1024 * 1024 ? 1.5 : 3,
            };
          }

          mediaParts.push(filePart);
        }

        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: "processing",
          statusMessage: "Extracting structured knowledge with Gemini...",
        });

        rawJsonText = await generateStructuredExtraction(
          ai,
          model,
          createUserContent([
            ...mediaParts,
            buildExtractionPrompt(
              categories,
              hasImagesOnly ? "slides" : "video"
            ),
          ])
        );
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

        rawJsonText = await generateStructuredExtraction(
          ai,
          model,
          [
            buildExtractionPrompt(categories, "metadata"),
            "",
            "Accessible content:",
            accessibleText,
          ].join("\n")
        );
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

      const targetCategoryKey = (parsed.categorySlug ?? "").trim().toLowerCase();
      const matchedCategory =
        categories.find(
          (cat) =>
            cat.slug.toLowerCase() === targetCategoryKey ||
            cat.name.toLowerCase() === targetCategoryKey
        ) ??
        categories.find((cat) => cat.slug === "Unsorted") ??
        categories[0];

      if (!matchedCategory) {
        throw new Error("No categories found to assign knowledge item.");
      }

      const knowledgeItemId = await ctx.runMutation(
        internal.knowledge.createVerifiedInternal,
        {
          userId: job.userId,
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
      const attempt = args.autoRetryAttempt ?? 0;
      if (isTransientGeminiError(error) && attempt < MAX_AUTO_RETRIES) {
        await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
          jobId: args.jobId,
          status: "pending",
          statusMessage: `AI models are busy — retrying automatically (${attempt + 1}/${MAX_AUTO_RETRIES})...`,
          errorMessage: undefined,
        });
        await ctx.scheduler.runAfter(
          AUTO_RETRY_DELAY_MS,
          internal.extract.processJob,
          {
            jobId: args.jobId,
            autoRetryAttempt: attempt + 1,
          }
        );
        return;
      }

      const errorMessage = formatExtractionError(error);
      await ctx.runMutation(internal.ingestion.updateJobStatusInternal, {
        jobId: args.jobId,
        status: "failed",
        statusMessage: "Extraction failed",
        errorMessage,
      });
    } finally {
      for (const fileName of uploadedGeminiFileNames) {
        try {
          await ai.files.delete({ name: fileName });
        } catch {
          // Best-effort cleanup of Gemini temporary files.
        }
      }
    }
  },
});
