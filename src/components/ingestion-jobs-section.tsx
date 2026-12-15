import React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import type { Doc, Id } from "../../convex/_generated/dataModel";

type IngestionJob = Doc<"ingestionJobs">;

type Props = {
  jobs: IngestionJob[];
  uploadingJobId: Id<"ingestionJobs"> | null;
  onRetry: (jobId: Id<"ingestionJobs">) => void;
  onUploadVideo: (jobId: Id<"ingestionJobs">) => void;
  onDiscard: (jobId: Id<"ingestionJobs">) => void;
};

function formatJobSourceLabel(job: IngestionJob): string {
  if (job.sourceUrl) {
    try {
      const parsed = new URL(job.sourceUrl);
      const shortPath =
        parsed.pathname.length > 26
          ? `${parsed.pathname.slice(0, 26)}...`
          : parsed.pathname;
      return `${parsed.hostname.replace(/^www\./, "")}${shortPath}`;
    } catch {
      return "Shared link";
    }
  }

  const count = job.mediaItems?.length ?? 0;
  if (count > 1) {
    return `${count} slides`;
  }
  if (job.mimeType?.startsWith("image/")) {
    return "Uploaded slide";
  }
  return "Uploaded video";
}

function getStatusBadge(status: IngestionJob["status"]) {
  switch (status) {
    case "pending":
      return { label: "QUEUED", bg: "#E9EDE5", text: "#354A34" };
    case "processing":
      return { label: "EXTRACTING", bg: "#E9EDE5", text: "#354A34" };
    case "needs_video":
      return { label: "NEEDS VIDEO", bg: "#FFF4DC", text: "#8A5A00" };
    case "failed":
      return { label: "FAILED", bg: "#FCEAEA", text: "#9E2A2B" };
  }
}

export function IngestionJobsSection({
  jobs,
  uploadingJobId,
  onRetry,
  onUploadVideo,
  onDiscard,
}: Props) {
  if (jobs.length === 0) {
    return null;
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.sectionTitle}>Processing queue</Text>
        <Text style={styles.countText}>{jobs.length} active</Text>
      </View>

      <View style={styles.list}>
        {jobs.map((job) => {
          const badge = getStatusBadge(job.status);
          const hasUploadedMedia = Boolean(
            job.storageId || (job.mediaItems && job.mediaItems.length > 0)
          );
          const isBusy =
            job.status === "pending" ||
            job.status === "processing" ||
            uploadingJobId === job._id;

          return (
            <View key={job._id} style={styles.card}>
              <View style={styles.topRow}>
                <View
                  style={[styles.badge, { backgroundColor: badge.bg }]}
                >
                  <Text style={[styles.badgeText, { color: badge.text }]}>
                    {badge.label}
                  </Text>
                </View>

                <Text style={styles.sourceLabel} numberOfLines={1}>
                  {formatJobSourceLabel(job)}
                </Text>
              </View>

              <View style={styles.messageRow}>
                {isBusy && (
                  <ActivityIndicator
                    size="small"
                    color="#354A34"
                    style={styles.spinner}
                  />
                )}
                <Text style={styles.statusMessage}>
                  {uploadingJobId === job._id
                    ? "Uploading media to temporary storage..."
                    : job.statusMessage || "Waiting to process..."}
                </Text>
              </View>

              {job.errorMessage ? (
                <Text style={styles.errorText}>{job.errorMessage}</Text>
              ) : null}

              {(job.status === "needs_video" || job.status === "failed") && (
                <View style={styles.actionsRow}>
                  <Pressable
                    style={styles.primaryAction}
                    onPress={() => onUploadVideo(job._id)}
                    disabled={uploadingJobId === job._id}
                  >
                    <Text style={styles.primaryActionText}>
                      Upload video / slides
                    </Text>
                  </Pressable>

                  {(job.sourceUrl || hasUploadedMedia) ? (
                    <Pressable
                      style={styles.secondaryAction}
                      onPress={() => onRetry(job._id)}
                    >
                      <Text style={styles.secondaryActionText}>Retry</Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    style={styles.discardAction}
                    onPress={() => onDiscard(job._id)}
                  >
                    <Text style={styles.discardActionText}>Discard</Text>
                  </Pressable>
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 30,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 19,
    fontWeight: "700",
    color: "#20251F",
    letterSpacing: -0.5,
  },
  countText: {
    fontSize: 12,
    color: "#999990",
  },
  list: {
    gap: 10,
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E8E8E2",
    borderRadius: 12,
    padding: 15,
    gap: 8,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  sourceLabel: {
    flex: 1,
    textAlign: "right",
    fontSize: 11,
    color: "#85877F",
  },
  messageRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  spinner: {
    marginRight: 8,
  },
  statusMessage: {
    flex: 1,
    fontSize: 13,
    fontWeight: "600",
    color: "#30352E",
  },
  errorText: {
    fontSize: 12,
    lineHeight: 18,
    color: "#73766E",
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 4,
  },
  primaryAction: {
    backgroundColor: "#354A34",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  primaryActionText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  secondaryAction: {
    backgroundColor: "#F0F1EC",
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
  },
  secondaryActionText: {
    color: "#30382D",
    fontSize: 12,
    fontWeight: "600",
  },
  discardAction: {
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 8,
  },
  discardActionText: {
    color: "#9E2A2B",
    fontSize: 12,
    fontWeight: "600",
  },
});
