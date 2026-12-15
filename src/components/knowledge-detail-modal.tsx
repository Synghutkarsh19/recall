import React, { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { Doc, Id } from "../../convex/_generated/dataModel";
import {
  RecallAlertProvider,
  useRecallAlert,
} from "./recall-alert";

export type KnowledgeItemView = {
  _id: Id<"knowledgeItems">;
  title: string;
  summary: string;
  sections: {
    heading: string;
    items: string[];
  }[];
  categoryId: Id<"categories">;
  categorySlug: string;
  categoryName: string;
  categoryEmoji: string;
  tags: string[];
  extractionMethod: "url_metadata" | "video_upload" | "migrated_local";
  verifiedAt: number;
  createdAt: number;
  updatedAt: number;
};

type Props = {
  item: KnowledgeItemView | null;
  categories: Doc<"categories">[];
  formattedDate: string;
  onClose: () => void;
  onSaveDetails: (params: {
    id: Id<"knowledgeItems">;
    title: string;
    summary: string;
    sections: { heading: string; items: string[] }[];
    tags: string[];
    categoryId: Id<"categories">;
  }) => Promise<void>;
  onDelete: (itemId: Id<"knowledgeItems">) => Promise<void>;
};

export function KnowledgeDetailModal({
  item,
  categories,
  formattedDate,
  onClose,
  onSaveDetails,
  onDelete,
}: Props) {
  if (!item) {
    return null;
  }

  return (
    <Modal
      visible={Boolean(item)}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <RecallAlertProvider mode="overlay">
        <KnowledgeDetailModalContent
          item={item}
          categories={categories}
          formattedDate={formattedDate}
          onClose={onClose}
          onSaveDetails={onSaveDetails}
          onDelete={onDelete}
        />
      </RecallAlertProvider>
    </Modal>
  );
}

function KnowledgeDetailModalContent({
  item,
  categories,
  formattedDate,
  onClose,
  onSaveDetails,
  onDelete,
}: Omit<Props, "item"> & { item: KnowledgeItemView }) {
  const { showAlert } = useRecallAlert();
  const [isEditing, setIsEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftSummary, setDraftSummary] = useState("");
  const [draftTags, setDraftTags] = useState("");
  const [draftCategoryId, setDraftCategoryId] = useState<Id<"categories"> | null>(
    null
  );
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setDraftTitle(item.title);
    setDraftSummary(item.summary);
    setDraftTags(item.tags.join(", "));
    setDraftCategoryId(item.categoryId);
    setIsEditing(false);
  }, [item]);

  const handleSave = async () => {
    if (!draftTitle.trim() || !draftSummary.trim()) {
      showAlert(
        "Missing details",
        "Title and summary cannot be empty.",
        undefined,
        { tone: "warning" }
      );
      return;
    }

    setIsSaving(true);
    try {
      const parsedTags = draftTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      await onSaveDetails({
        id: item._id,
        title: draftTitle.trim(),
        summary: draftSummary.trim(),
        sections: item.sections,
        tags: parsedTags,
        categoryId: draftCategoryId ?? item.categoryId,
      });
      setIsEditing(false);
    } catch (error) {
      showAlert(
        "Could not save changes",
        error instanceof Error ? error.message : "Please try again.",
        undefined,
        { tone: "danger" }
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeletePress = () => {
    showAlert(
      "Delete knowledge item?",
      `Remove "${item.title}" permanently from your library?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await onDelete(item._id);
              onClose();
            } catch (error) {
              showAlert(
                "Could not delete",
                error instanceof Error ? error.message : "Please try again.",
                undefined,
                { tone: "danger" }
              );
            }
          },
        },
      ],
      { tone: "danger" }
    );
  };

  const handleShareNote = async () => {
    const sectionsText = item.sections
      .map((section) => {
        const bullets = section.items.map((entry) => `• ${entry}`).join("\n");
        return `${section.heading}\n${bullets}`;
      })
      .join("\n\n");

    const tagsLine =
      item.tags.length > 0
        ? `\n\n${item.tags.map((tag) => `#${tag}`).join(" ")}`
        : "";

    const formatted = `${item.title}\n${item.categoryEmoji} ${item.categoryName}\n\n${item.summary}\n\n${sectionsText}${tagsLine}`;

    try {
      await Share.share({
        title: item.title,
        message: formatted,
      });
    } catch (error) {
      showAlert(
        "Could not share note",
        error instanceof Error ? error.message : "Please try again.",
        undefined,
        { tone: "warning" }
      );
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.safeArea}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={styles.header}>
          <Pressable onPress={onClose} style={styles.headerButton}>
            <Text style={styles.headerButtonText}>Close</Text>
          </Pressable>

          <View style={styles.headerActions}>
            {isEditing ? (
              <>
                <Pressable
                  onPress={() => {
                    setDraftTitle(item.title);
                    setDraftSummary(item.summary);
                    setDraftTags(item.tags.join(", "));
                    setDraftCategoryId(item.categoryId);
                    setIsEditing(false);
                  }}
                  style={styles.headerButton}
                >
                  <Text style={styles.headerButtonText}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={handleSave}
                  disabled={isSaving}
                  style={styles.saveButton}
                >
                  <Text style={styles.saveButtonText}>
                    {isSaving ? "Saving..." : "Save"}
                  </Text>
                </Pressable>
              </>
            ) : (
              <>
                <Pressable
                  onPress={handleShareNote}
                  style={styles.headerButton}
                >
                  <Text style={styles.headerButtonText}>Share</Text>
                </Pressable>
                <Pressable
                  onPress={() => setIsEditing(true)}
                  style={styles.headerButton}
                >
                  <Text style={styles.headerButtonText}>Edit</Text>
                </Pressable>
                <Pressable
                  onPress={handleDeletePress}
                  style={styles.headerButton}
                >
                  <Text style={styles.deleteText}>Delete</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.metaRow}>
            <Text style={styles.categoryPill}>
              {item.categoryEmoji} {item.categoryName.toUpperCase()}
            </Text>
            <Text style={styles.dateText}>{formattedDate}</Text>
          </View>

          {isEditing ? (
            <View style={styles.editGroup}>
              <Text style={styles.fieldLabel}>Title</Text>
              <TextInput
                style={styles.input}
                value={draftTitle}
                onChangeText={setDraftTitle}
                placeholder="Knowledge title"
              />

              <Text style={styles.fieldLabel}>Summary</Text>
              <TextInput
                style={[styles.input, styles.multilineInput]}
                value={draftSummary}
                onChangeText={setDraftSummary}
                placeholder="Concise summary"
                multiline
              />

              <Text style={styles.fieldLabel}>Tags (comma separated)</Text>
              <TextInput
                style={styles.input}
                value={draftTags}
                onChangeText={setDraftTags}
                placeholder="e.g. pasta, quick dinner, vegetarian"
              />

              <View style={styles.sectionBlock}>
                <Text style={styles.blockLabel}>CATEGORY</Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.categoryChips}
                >
                  {categories.map((cat) => {
                    const isSelected =
                      cat._id === (draftCategoryId ?? item.categoryId);
                    return (
                      <Pressable
                        key={cat._id}
                        style={[
                          styles.categoryChip,
                          isSelected && styles.categoryChipSelected,
                        ]}
                        onPress={() => setDraftCategoryId(cat._id)}
                      >
                        <Text
                          style={[
                            styles.categoryChipText,
                            isSelected && styles.categoryChipTextSelected,
                          ]}
                        >
                          {cat.emoji} {cat.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            </View>
          ) : (
            <>
              <Text selectable style={styles.title}>
                {item.title}
              </Text>
              <Text selectable style={styles.summary}>
                {item.summary}
              </Text>

              {item.tags.length > 0 ? (
                <View style={styles.tagsRow}>
                  {item.tags.map((tag) => (
                    <View key={tag} style={styles.tagPill}>
                      <Text style={styles.tagText}>#{tag}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </>
          )}

          {/* STRUCTURED KNOWLEDGE SECTIONS */}
          <View style={styles.sectionsList}>
            {item.sections.map((section, idx) => (
              <View key={`${section.heading}-${idx}`} style={styles.sectionCard}>
                <Text style={styles.sectionHeading}>{section.heading}</Text>
                <View style={styles.sectionItems}>
                  {section.items.map((bullet, bIdx) => (
                    <View key={bIdx} style={styles.bulletRow}>
                      <Text style={styles.bulletDot}>•</Text>
                      <Text selectable style={styles.bulletText}>
                        {bullet}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#FAFAF8",
  },
  header: {
    height: 56,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: "#EEEEEA",
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  headerButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#354A34",
  },
  deleteText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#9E2A2B",
  },
  saveButton: {
    backgroundColor: "#354A34",
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  saveButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  scrollContent: {
    padding: 22,
    paddingBottom: 40,
    maxWidth: 820,
    width: "100%",
    alignSelf: "center",
  },
  metaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  categoryPill: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.2,
    color: "#52664C",
  },
  dateText: {
    fontSize: 12,
    color: "#999990",
  },
  title: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: "700",
    color: "#20251F",
    letterSpacing: -0.8,
  },
  summary: {
    fontSize: 15,
    lineHeight: 23,
    color: "#5E6259",
    marginTop: 10,
  },
  tagsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 14,
  },
  tagPill: {
    backgroundColor: "#F0F1EC",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  tagText: {
    fontSize: 11,
    color: "#52664C",
    fontWeight: "600",
  },
  editGroup: {
    gap: 10,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: "#52664C",
    marginTop: 4,
  },
  input: {
    borderWidth: 1,
    borderColor: "#E0E2DA",
    backgroundColor: "#FFFFFF",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: "#20251F",
  },
  multilineInput: {
    minHeight: 88,
    textAlignVertical: "top",
  },
  sectionBlock: {
    marginTop: 24,
    marginBottom: 20,
  },
  blockLabel: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.5,
    color: "#78836F",
    marginBottom: 10,
  },
  categoryChips: {
    gap: 8,
  },
  categoryChip: {
    backgroundColor: "#F0F1EC",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "transparent",
  },
  categoryChipSelected: {
    backgroundColor: "#E8EDE4",
    borderColor: "#64785B",
  },
  categoryChipText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#30382D",
  },
  categoryChipTextSelected: {
    color: "#20251F",
  },
  sectionsList: {
    gap: 14,
    marginTop: 22,
  },
  sectionCard: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#EEEEEA",
    borderRadius: 12,
    padding: 17,
    gap: 10,
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: "700",
    color: "#20251F",
  },
  sectionItems: {
    gap: 8,
  },
  bulletRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  bulletDot: {
    fontSize: 14,
    lineHeight: 20,
    color: "#52664C",
    fontWeight: "700",
  },
  bulletText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: "#30352E",
  },
});
