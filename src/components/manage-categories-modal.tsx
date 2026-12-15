import React, { useMemo, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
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

const SUGGESTED_EMOJIS = [
  "💡",
  "💻",
  "💰",
  "🎨",
  "📖",
  "🎬",
  "🌱",
  "📷",
  "🧠",
  "🏡",
  "⚽",
  "📁",
];

type Props = {
  visible: boolean;
  categories: Doc<"categories">[];
  itemCountsByCategory: Record<string, number>;
  onClose: () => void;
  onCreate: (params: {
    name: string;
    emoji: string;
    description: string;
  }) => Promise<void>;
  onUpdate: (params: {
    id: Id<"categories">;
    name: string;
    emoji: string;
    description: string;
  }) => Promise<void>;
  onDelete: (id: Id<"categories">) => Promise<{ movedItemsCount: number }>;
};

export function ManageCategoriesModal(props: Props) {
  return (
    <Modal
      visible={props.visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={props.onClose}
    >
      <RecallAlertProvider mode="overlay">
        <ManageCategoriesModalContent {...props} />
      </RecallAlertProvider>
    </Modal>
  );
}

function ManageCategoriesModalContent({
  categories,
  itemCountsByCategory,
  onClose,
  onCreate,
  onUpdate,
  onDelete,
}: Props) {
  const { showAlert } = useRecallAlert();
  const [newName, setNewName] = useState("");
  const [newEmoji, setNewEmoji] = useState("💡");
  const [newDescription, setNewDescription] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const [editingId, setEditingId] = useState<Id<"categories"> | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmoji, setEditEmoji] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const customCategories = useMemo(
    () => categories.filter((cat) => !cat.isBuiltIn),
    [categories]
  );

  const builtInCategories = useMemo(
    () => categories.filter((cat) => cat.isBuiltIn),
    [categories]
  );

  const handleCreate = async () => {
    if (!newName.trim()) {
      showAlert("Name required", "Please enter a category name.", undefined, {
        tone: "warning",
      });
      return;
    }

    setIsCreating(true);
    try {
      await onCreate({
        name: newName.trim(),
        emoji: newEmoji.trim() || "📁",
        description: newDescription.trim(),
      });
      setNewName("");
      setNewDescription("");
      setNewEmoji("💡");
    } catch (error) {
      showAlert(
        "Could not create category",
        error instanceof Error ? error.message : "Please try again.",
        undefined,
        { tone: "danger" }
      );
    } finally {
      setIsCreating(false);
    }
  };

  const startEditing = (cat: Doc<"categories">) => {
    setEditingId(cat._id);
    setEditName(cat.name);
    setEditEmoji(cat.emoji);
    setEditDescription(cat.description);
  };

  const handleSaveEdit = async () => {
    if (!editingId) {
      return;
    }
    if (!editName.trim()) {
      showAlert(
        "Name required",
        "Category name cannot be empty.",
        undefined,
        { tone: "warning" }
      );
      return;
    }

    setIsSavingEdit(true);
    try {
      await onUpdate({
        id: editingId,
        name: editName.trim(),
        emoji: editEmoji.trim() || "📁",
        description: editDescription.trim(),
      });
      setEditingId(null);
    } catch (error) {
      showAlert(
        "Could not update category",
        error instanceof Error ? error.message : "Please try again.",
        undefined,
        { tone: "danger" }
      );
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDelete = (cat: Doc<"categories">) => {
    const count = itemCountsByCategory[cat._id] ?? 0;
    const message =
      count > 0
        ? `Delete "${cat.name}"? Its ${count} knowledge item${count === 1 ? "" : "s"} will be safely moved to Unsorted.`
        : `Delete "${cat.name}"?`;

    showAlert(
      "Delete category?",
      message,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              if (editingId === cat._id) {
                setEditingId(null);
              }
              await onDelete(cat._id);
            } catch (error) {
              showAlert(
                "Could not delete category",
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

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        style={styles.safeArea}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Manage categories</Text>
          <Pressable onPress={onClose} style={styles.closeButton}>
            <Text style={styles.closeButtonText}>Done</Text>
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* CREATE NEW CATEGORY */}
          <View style={styles.createCard}>
            <Text style={styles.cardHeading}>NEW CUSTOM CATEGORY</Text>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.emojiStrip}
            >
              {SUGGESTED_EMOJIS.map((emoji) => {
                const isSelected = newEmoji === emoji;
                return (
                  <Pressable
                    key={emoji}
                    style={[
                      styles.emojiChip,
                      isSelected && styles.emojiChipSelected,
                    ]}
                    onPress={() => setNewEmoji(emoji)}
                  >
                    <Text style={styles.emojiChipText}>{emoji}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.nameRow}>
              <TextInput
                style={styles.emojiInput}
                value={newEmoji}
                onChangeText={setNewEmoji}
                maxLength={8}
                placeholder="📁"
              />
              <TextInput
                style={[styles.input, styles.nameInput]}
                value={newName}
                onChangeText={setNewName}
                placeholder="Category name (e.g. Finance, Coding)"
                placeholderTextColor="#999990"
                maxLength={40}
              />
            </View>

            <TextInput
              style={styles.input}
              value={newDescription}
              onChangeText={setNewDescription}
              placeholder="Short description (optional)"
              placeholderTextColor="#999990"
              maxLength={80}
            />

            <Pressable
              style={[
                styles.createButton,
                isCreating && styles.buttonDisabled,
              ]}
              onPress={handleCreate}
              disabled={isCreating}
            >
              <Text style={styles.createButtonText}>
                {isCreating ? "Creating..." : "+ Create category"}
              </Text>
            </Pressable>
          </View>

          {/* CUSTOM CATEGORIES */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>
              CUSTOM CATEGORIES ({customCategories.length})
            </Text>

            {customCategories.length === 0 ? (
              <View style={styles.emptyCard}>
                <Text style={styles.emptyText}>
                  No custom categories yet. Create one above to organise
                  knowledge beyond the built-in topics.
                </Text>
              </View>
            ) : (
              <View style={styles.list}>
                {customCategories.map((cat) => {
                  const count = itemCountsByCategory[cat._id] ?? 0;
                  const isEditingThis = editingId === cat._id;

                  if (isEditingThis) {
                    return (
                      <View key={cat._id} style={styles.rowCard}>
                        <View style={styles.nameRow}>
                          <TextInput
                            style={styles.emojiInput}
                            value={editEmoji}
                            onChangeText={setEditEmoji}
                            maxLength={8}
                          />
                          <TextInput
                            style={[styles.input, styles.nameInput]}
                            value={editName}
                            onChangeText={setEditName}
                            placeholder="Category name"
                            maxLength={40}
                          />
                        </View>

                        <TextInput
                          style={styles.input}
                          value={editDescription}
                          onChangeText={setEditDescription}
                          placeholder="Description"
                          maxLength={80}
                        />

                        <View style={styles.editActions}>
                          <Pressable
                            style={styles.cancelEditButton}
                            onPress={() => setEditingId(null)}
                          >
                            <Text style={styles.cancelEditText}>Cancel</Text>
                          </Pressable>

                          <Pressable
                            style={styles.saveEditButton}
                            onPress={handleSaveEdit}
                            disabled={isSavingEdit}
                          >
                            <Text style={styles.saveEditText}>
                              {isSavingEdit ? "Saving..." : "Save"}
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  }

                  return (
                    <View key={cat._id} style={styles.rowCard}>
                      <View style={styles.rowHeader}>
                        <View style={styles.rowInfo}>
                          <Text style={styles.rowTitle}>
                            {cat.emoji} {cat.name}
                          </Text>
                          <Text style={styles.rowDescription}>
                            {cat.description} · {count} item
                            {count === 1 ? "" : "s"}
                          </Text>
                        </View>

                        <View style={styles.rowActions}>
                          <Pressable
                            onPress={() => startEditing(cat)}
                            style={styles.inlineAction}
                          >
                            <Text style={styles.editActionText}>Rename</Text>
                          </Pressable>

                          <Pressable
                            onPress={() => handleDelete(cat)}
                            style={styles.inlineAction}
                          >
                            <Text style={styles.deleteActionText}>Delete</Text>
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* BUILT-IN CATEGORIES */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>
              BUILT-IN CATEGORIES ({builtInCategories.length})
            </Text>

            <View style={styles.list}>
              {builtInCategories.map((cat) => {
                const count = itemCountsByCategory[cat._id] ?? 0;
                return (
                  <View key={cat._id} style={styles.builtInCard}>
                    <View style={styles.rowInfo}>
                      <Text style={styles.rowTitle}>
                        {cat.emoji} {cat.name}
                      </Text>
                      <Text style={styles.rowDescription}>
                        {cat.description} · {count} item
                        {count === 1 ? "" : "s"}
                      </Text>
                    </View>
                    <View style={styles.builtInBadge}>
                      <Text style={styles.builtInBadgeText}>Built-in</Text>
                    </View>
                  </View>
                );
              })}
            </View>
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
    height: 58,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: "#EEEEEA",
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: "700",
    color: "#20251F",
  },
  closeButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  closeButtonText: {
    fontSize: 15,
    fontWeight: "700",
    color: "#354A34",
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
    gap: 24,
    maxWidth: 760,
    width: "100%",
    alignSelf: "center",
  },
  createCard: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E8E8E2",
    borderRadius: 12,
    padding: 16,
    gap: 12,
  },
  cardHeading: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.5,
    color: "#78836F",
  },
  emojiStrip: {
    gap: 8,
  },
  emojiChip: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: "#F0F1EC",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "transparent",
  },
  emojiChipSelected: {
    backgroundColor: "#E8EDE4",
    borderColor: "#64785B",
  },
  emojiChipText: {
    fontSize: 18,
  },
  nameRow: {
    flexDirection: "row",
    gap: 10,
  },
  emojiInput: {
    width: 50,
    height: 46,
    borderWidth: 1,
    borderColor: "#E0E2DA",
    backgroundColor: "#FAFAF8",
    borderRadius: 10,
    textAlign: "center",
    fontSize: 20,
  },
  nameInput: {
    flex: 1,
  },
  input: {
    height: 46,
    borderWidth: 1,
    borderColor: "#E0E2DA",
    backgroundColor: "#FAFAF8",
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 14,
    color: "#20251F",
  },
  createButton: {
    backgroundColor: "#354A34",
    paddingVertical: 13,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 2,
  },
  buttonDisabled: {
    opacity: 0.65,
  },
  createButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
  section: {
    gap: 10,
  },
  sectionLabel: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.5,
    color: "#78836F",
  },
  emptyCard: {
    backgroundColor: "#F0F1EC",
    borderRadius: 12,
    padding: 18,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 19,
    color: "#687066",
  },
  list: {
    gap: 10,
  },
  rowCard: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#EEEEEA",
    borderRadius: 12,
    padding: 15,
    gap: 10,
  },
  rowHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  rowInfo: {
    flex: 1,
    gap: 4,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#20251F",
  },
  rowDescription: {
    fontSize: 12,
    color: "#777A72",
  },
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  inlineAction: {
    paddingVertical: 4,
  },
  editActionText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#354A34",
  },
  deleteActionText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#9E2A2B",
  },
  editActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
  },
  cancelEditButton: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: "#F0F1EC",
  },
  cancelEditText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#30382D",
  },
  saveEditButton: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
    backgroundColor: "#354A34",
  },
  saveEditText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  builtInCard: {
    backgroundColor: "#F0F1EC",
    borderRadius: 12,
    padding: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  builtInBadge: {
    backgroundColor: "#E3E7DE",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  builtInBadgeText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#52664C",
  },
});
