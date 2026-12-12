import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  Alert,
  AppState,
  DeviceEventEmitter,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { SafeAreaView } from "react-native-safe-area-context";
import { useMutation, useQuery } from "convex/react";

import { IngestionJobsSection } from "@/components/ingestion-jobs-section";
import {
  KnowledgeDetailModal,
  type KnowledgeItemView,
} from "@/components/knowledge-detail-modal";
import { convex } from "@/lib/convex";
import {
  getSavedReels,
  migrateLocalReelsToConvex,
  type SavedReel,
} from "@/lib/saved-items";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

// ----------------------------------
// FALLBACK CATEGORIES (PRE-SEED RENDER)
// ----------------------------------

const FALLBACK_CATEGORIES = [
  {
    slug: "Recipes",
    emoji: "🍳",
    name: "Recipes",
    description: "Food worth making",
  },
  {
    slug: "Fitness",
    emoji: "💪",
    name: "Fitness",
    description: "Move and feel better",
  },
  {
    slug: "Travel",
    emoji: "✈️",
    name: "Travel",
    description: "Places worth visiting",
  },
  {
    slug: "DIY",
    emoji: "🛠️",
    name: "DIY & Repairs",
    description: "Learn how things work",
  },
  {
    slug: "Music",
    emoji: "🎸",
    name: "Music",
    description: "Learn, play and practise",
  },
  {
    slug: "Study",
    emoji: "📚",
    name: "Study Material",
    description: "Learn something new",
  },
  {
    slug: "Unsorted",
    emoji: "📥",
    name: "Unsorted",
    description: "Organise these later",
  },
];

// ----------------------------------
// DATE FORMATTER
// ----------------------------------

function formatSavedTime(dateValue: string | number): string {
  const date = new Date(dateValue);

  if (Number.isNaN(date.getTime())) {
    return "Recently";
  }

  const today = new Date();
  const yesterday = new Date();

  yesterday.setDate(yesterday.getDate() - 1);

  const isSameDay = (first: Date, second: Date) =>
    first.getDate() === second.getDate() &&
    first.getMonth() === second.getMonth() &&
    first.getFullYear() === second.getFullYear();

  if (isSameDay(date, today)) {
    return "Today";
  }

  if (isSameDay(date, yesterday)) {
    return "Yesterday";
  }

  return date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: date.getFullYear() !== today.getFullYear() ? "numeric" : undefined,
  });
}

// ----------------------------------
// CONNECTED HOME SCREEN
// ----------------------------------

function HomeScreenWithConvex() {
  const [search, setSearch] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<
    Id<"categories"> | undefined
  >(undefined);
  const [activeTab, setActiveTab] = useState("Home");
  const [selectedItemId, setSelectedItemId] =
    useState<Id<"knowledgeItems"> | null>(null);
  const [uploadingJobId, setUploadingJobId] =
    useState<Id<"ingestionJobs"> | null>(null);
  const [offlineReels, setOfflineReels] = useState<SavedReel[]>([]);
  const [isSyncingOffline, setIsSyncingOffline] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const searchInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const categoriesQuery = useQuery(api.categories.list);
  // Keep a single live subscription and filter locally so category taps & search are instant.
  const knowledgeItemsQuery = useQuery(api.knowledge.list, {});
  const activeJobsQuery = useQuery(api.ingestion.listActiveJobs);

  const ensureSeeded = useMutation(api.categories.ensureSeeded);
  const retryJob = useMutation(api.ingestion.retryJob).withOptimisticUpdate(
    (localStore, args) => {
      const currentJobs = localStore.getQuery(api.ingestion.listActiveJobs, {});
      if (!currentJobs) {
        return;
      }
      localStore.setQuery(
        api.ingestion.listActiveJobs,
        {},
        currentJobs.map((job) =>
          job._id === args.jobId
            ? {
                ...job,
                status: "pending",
                statusMessage: "Retrying extraction",
                errorMessage: undefined,
                retryCount: job.retryCount + 1,
                updatedAt: Date.now(),
              }
            : job
        )
      );
    }
  );

  const discardJob = useMutation(api.ingestion.discardJob).withOptimisticUpdate(
    (localStore, args) => {
      const currentJobs = localStore.getQuery(api.ingestion.listActiveJobs, {});
      if (!currentJobs) {
        return;
      }
      localStore.setQuery(
        api.ingestion.listActiveJobs,
        {},
        currentJobs.filter((job) => job._id !== args.jobId)
      );
    }
  );

  const generateUploadUrl = useMutation(api.ingestion.generateUploadUrl);
  const attachUploadedVideo = useMutation(api.ingestion.attachUploadedVideo);
  const enqueueBatchUrls = useMutation(api.ingestion.enqueueBatchUrls);
  const importMigratedKnowledge = useMutation(
    api.knowledge.importMigratedKnowledge
  );

  const updateDetails = useMutation(
    api.knowledge.updateDetails
  ).withOptimisticUpdate((localStore, args) => {
    const currentItems = localStore.getQuery(api.knowledge.list, {});
    const currentCategories = localStore.getQuery(api.categories.list, {});
    if (!currentItems) {
      return;
    }
    const targetCategory = currentCategories?.find(
      (cat) => cat._id === args.categoryId
    );
    localStore.setQuery(
      api.knowledge.list,
      {},
      currentItems.map((item) =>
        item._id === args.id
          ? {
              ...item,
              title: args.title,
              summary: args.summary,
              sections: args.sections,
              tags: args.tags,
              categoryId: args.categoryId,
              categorySlug: targetCategory?.slug ?? item.categorySlug,
              categoryName: targetCategory?.name ?? item.categoryName,
              categoryEmoji: targetCategory?.emoji ?? item.categoryEmoji,
              updatedAt: Date.now(),
            }
          : item
      )
    );
  });

  const removeKnowledgeItem = useMutation(
    api.knowledge.remove
  ).withOptimisticUpdate((localStore, args) => {
    const currentItems = localStore.getQuery(api.knowledge.list, {});
    if (!currentItems) {
      return;
    }
    localStore.setQuery(
      api.knowledge.list,
      {},
      currentItems.filter((item) => item._id !== args.id)
    );
  });

  const categories = useMemo(
    () => categoriesQuery ?? [],
    [categoriesQuery]
  );

  const allKnowledgeItems = useMemo(
    () => (knowledgeItemsQuery ?? []) as KnowledgeItemView[],
    [knowledgeItemsQuery]
  );

  const categoryItems = useMemo(() => {
    if (!selectedCategoryId) {
      return [];
    }
    return allKnowledgeItems
      .filter((item) => item.categoryId === selectedCategoryId)
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [allKnowledgeItems, selectedCategoryId]);

  const isTagSearch = search.trim().startsWith("#");

  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of allKnowledgeItems) {
      for (const rawTag of item.tags) {
        const tag = rawTag.trim().toLowerCase();
        if (tag) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([tag]) => tag);
  }, [allKnowledgeItems]);

  const searchResults = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) {
      return [];
    }

    if (query.startsWith("#")) {
      const tagTerms = query
        .slice(1)
        .trim()
        .split(/\s+/)
        .map((term) => term.replace(/^#/, ""))
        .filter(Boolean);

      if (tagTerms.length === 0) {
        return [];
      }

      return allKnowledgeItems
        .filter((item) =>
          tagTerms.every((term) =>
            item.tags.some((tag) => tag.toLowerCase().includes(term))
          )
        )
        .sort((a, b) => b.createdAt - a.createdAt);
    }

    return allKnowledgeItems
      .filter((item) => {
        const inSections = item.sections.some(
          (section) =>
            section.heading.toLowerCase().includes(query) ||
            section.items.some((entry) => entry.toLowerCase().includes(query))
        );

        return (
          item.title.toLowerCase().includes(query) ||
          item.summary.toLowerCase().includes(query) ||
          item.categoryName.toLowerCase().includes(query) ||
          inSections
        );
      })
      .sort((a, b) => b.createdAt - a.createdAt);
  }, [allKnowledgeItems, search]);

  const activeJobs = useMemo(
    () => activeJobsQuery ?? [],
    [activeJobsQuery]
  );

  const selectedItem = useMemo(
    () =>
      selectedItemId
        ? allKnowledgeItems.find((item) => item._id === selectedItemId) ?? null
        : null,
    [allKnowledgeItems, selectedItemId]
  );

  const isLoading =
    categoriesQuery === undefined || knowledgeItemsQuery === undefined;

  useEffect(() => {
    if (categoriesQuery && categoriesQuery.length === 0) {
      ensureSeeded({}).catch((err) =>
        console.warn("Failed to seed built-in categories:", err)
      );
    }
  }, [categoriesQuery, ensureSeeded]);

  const loadOfflineQueue = useCallback(async () => {
    const items = await getSavedReels();
    setOfflineReels(items);
  }, []);

  useEffect(() => {
    loadOfflineQueue();

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        loadOfflineQueue();
      }
    });
    const eventSub = DeviceEventEmitter.addListener(
      "recall:saved-reels-updated",
      loadOfflineQueue
    );

    return () => {
      appStateSub.remove();
      eventSub.remove();
    };
  }, [loadOfflineQueue]);

  // ----------------------------------
  // ACTIONS
  // ----------------------------------

  const handleShare = async () => {
    try {
      await Linking.openURL("instagram://");
    } catch {
      try {
        await Linking.openURL("https://www.instagram.com/reels/");
      } catch {
        Alert.alert(
          "Unable to open Instagram",
          "Open Instagram, find a Reel and use its Share button to send it to recall."
        );
      }
    }
  };

  const handleSyncOffline = async () => {
    if (isSyncingOffline) {
      return;
    }
    setIsSyncingOffline(true);
    try {
      const result = await migrateLocalReelsToConvex({
        enqueueUrls: async (urls) => {
          await enqueueBatchUrls({ urls });
        },
        importKnowledge: async (items) => {
          await importMigratedKnowledge({ items });
        },
      });
      await loadOfflineQueue();
      Alert.alert(
        "Synced",
        `Queued ${result.queuedUrls} Reel(s) for extraction and imported ${result.importedKnowledge} item(s).`
      );
    } catch (error) {
      Alert.alert(
        "Sync failed",
        error instanceof Error ? error.message : "Could not reach recall backend."
      );
    } finally {
      setIsSyncingOffline(false);
    }
  };

  const handleUploadVideo = async (jobId?: Id<"ingestionJobs">) => {
    try {
      const DocumentPicker = await import("expo-document-picker");
      const result = await DocumentPicker.getDocumentAsync({
        type: "video/*",
        copyToCacheDirectory: true,
        multiple: false,
      });

      if (result.canceled || !result.assets?.[0]) {
        return;
      }

      const asset = result.assets[0];
      const mimeType = asset.mimeType || "video/mp4";

      if (jobId) {
        setUploadingJobId(jobId);
      }

      const uploadUrl = await generateUploadUrl({});
      const bodyPayload =
        Platform.OS === "web" && asset.file
          ? asset.file
          : await (await fetch(asset.uri)).blob();

      const uploadResponse = await fetch(uploadUrl, {
        method: "POST",
        headers: {
          "Content-Type": mimeType,
        },
        body: bodyPayload,
      });

      if (!uploadResponse.ok) {
        throw new Error("Video upload failed.");
      }

      const { storageId } = (await uploadResponse.json()) as {
        storageId: Id<"_storage">;
      };

      await attachUploadedVideo({
        jobId,
        storageId,
        mimeType,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not upload video.";
      if (message.includes("ExpoDocumentPicker")) {
        Alert.alert(
          "Development build update needed",
          "Your installed APK does not include ExpoDocumentPicker yet. Build and install a new EAS dev APK first:\nnpx eas-cli@latest build --profile development --platform android"
        );
      } else {
        Alert.alert("Upload failed", message);
      }
    } finally {
      setUploadingJobId(null);
    }
  };

  const handleRetryJob = async (jobId: Id<"ingestionJobs">) => {
    try {
      await retryJob({ jobId });
    } catch (err) {
      Alert.alert(
        "Retry failed",
        err instanceof Error ? err.message : "Please try again."
      );
    }
  };

  const handleDiscardJob = (jobId: Id<"ingestionJobs">) => {
    Alert.alert(
      "Discard pending item?",
      "This removes the temporary Reel link and any uploaded video for this job.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Discard",
          style: "destructive",
          onPress: async () => {
            try {
              await discardJob({ jobId });
            } catch (err) {
              Alert.alert(
                "Discard failed",
                err instanceof Error ? err.message : "Please try again."
              );
            }
          },
        },
      ]
    );
  };

  const handleTabPress = (tab: string) => {
    if (tab === "Profile") {
      setShowProfileModal(true);
      return;
    }

    setActiveTab(tab);

    if (tab === "Home") {
      setTimeout(() => scrollRef.current?.scrollTo({ y: 0, animated: true }), 50);
      return;
    }

    if (tab === "Search") {
      setTimeout(() => {
        scrollRef.current?.scrollTo({ y: 0, animated: false });
        searchInputRef.current?.focus();
      }, 80);
    }
  };

  const renderKnowledgeCard = (item: KnowledgeItemView) => (
    <Pressable
      key={item._id}
      style={styles.itemCard}
      onPress={() => setSelectedItemId(item._id)}
    >
      <View style={styles.itemContent}>
        <Text style={styles.itemCategory}>
          {item.categoryEmoji} {item.categoryName.toUpperCase()}
        </Text>

        <Text style={styles.itemTitle}>{item.title}</Text>

        <Text style={styles.itemDescription} numberOfLines={2}>
          {item.summary}
        </Text>

        <View style={styles.itemFooterRow}>
          <Text style={styles.itemMeta}>
            {item.sections.length} section
            {item.sections.length === 1 ? "" : "s"}  ·{" "}
            {formatSavedTime(item.createdAt)}
          </Text>
        </View>
      </View>

      <Text style={styles.itemArrow}>↗</Text>
    </Pressable>
  );

  // ----------------------------------
  // SCREEN UI
  // ----------------------------------

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <StatusBar barStyle="dark-content" />

      <View style={styles.screen}>
        {/* HEADER */}
        <View style={styles.header}>
          <Text style={styles.logo}>recall.</Text>

          <Pressable
            style={styles.profileButton}
            onPress={() => handleTabPress("Profile")}
          >
            <Text style={styles.profileInitial}>U</Text>
          </Pressable>
        </View>

        <ScrollView
          ref={scrollRef}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {activeTab === "Search" ? (
            <View style={styles.searchScreen}>
              <View style={styles.searchScreenHeader}>
                <Text style={styles.searchScreenTitle}>Search</Text>
                <Text style={styles.searchScreenSubtitle}>
                  Search notes across every category, or start with # to search
                  by tag.
                </Text>
              </View>

              <View style={styles.searchInputWrapper}>
                <TextInput
                  ref={searchInputRef}
                  style={styles.searchInputWithClear}
                  placeholder="Search notes, or #tag to filter by tag..."
                  placeholderTextColor="#999990"
                  value={search}
                  onChangeText={setSearch}
                  returnKeyType="search"
                  autoCapitalize="none"
                />
                {search.length > 0 ? (
                  <Pressable
                    style={styles.searchClearButton}
                    onPress={() => setSearch("")}
                  >
                    <Text style={styles.searchClearText}>Clear</Text>
                  </Pressable>
                ) : null}
              </View>

              {(search.trim() === "" || search.trim() === "#") &&
              availableTags.length > 0 ? (
                <View style={styles.tagSuggestionsWrap}>
                  <Text style={styles.tagSuggestionsLabel}>POPULAR TAGS</Text>
                  <View style={styles.tagSuggestionsRow}>
                    {availableTags.map((tag) => (
                      <Pressable
                        key={tag}
                        style={styles.tagSuggestionChip}
                        onPress={() => setSearch(`#${tag}`)}
                      >
                        <Text style={styles.tagSuggestionText}>#{tag}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : null}

              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>
                  {isTagSearch
                    ? "Tag results"
                    : search.trim()
                      ? "Results"
                      : "All categories"}
                </Text>
                <Text style={styles.itemCount}>
                  {search.trim() && search.trim() !== "#"
                    ? `${searchResults.length} item${searchResults.length === 1 ? "" : "s"}`
                    : `${allKnowledgeItems.length} total`}
                </Text>
              </View>

              {isLoading ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>Loading your library...</Text>
                </View>
              ) : !search.trim() ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>Search your library</Text>
                  <Text style={styles.emptyDescription}>
                    Type a keyword to search notes, or start with # (e.g.
                    #pasta) to search exclusively by tags.
                  </Text>
                </View>
              ) : search.trim() === "#" ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>Type a tag after #</Text>
                  <Text style={styles.emptyDescription}>
                    Enter a tag name or tap one of the #tags above.
                  </Text>
                </View>
              ) : searchResults.length > 0 ? (
                <View style={styles.itemsContainer}>
                  {searchResults.map(renderKnowledgeCard)}
                </View>
              ) : (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>Nothing found</Text>
                  <Text style={styles.emptyDescription}>
                    No knowledge items match &ldquo;{search.trim()}&rdquo;.
                  </Text>
                  <Pressable onPress={() => setSearch("")}>
                    <Text style={styles.clearFilters}>Clear search</Text>
                  </Pressable>
                </View>
              )}
            </View>
          ) : (
            <>
              {/* HERO SECTION */}
              <View style={styles.hero}>
                <Text style={styles.eyebrow}>
                  YOUR PERSONAL KNOWLEDGE LIBRARY
                </Text>

                <Text style={styles.heroTitle}>
                  Save what{"\n"}inspires you.
                </Text>

                <Text style={styles.heroDescription}>
                  Turn the things you discover into structured knowledge you
                  can actually find and use.
                </Text>

                <View style={styles.heroActions}>
                  <Pressable style={styles.shareButton} onPress={handleShare}>
                    <Text style={styles.shareButtonText}>
                      +  Share a Reel to save
                    </Text>
                  </Pressable>

                  <Pressable
                    style={styles.uploadFallbackButton}
                    onPress={() => handleUploadVideo()}
                  >
                    <Text style={styles.uploadFallbackButtonText}>
                      Upload video
                    </Text>
                  </Pressable>
                </View>

                <Text style={styles.shareHint}>
                  Share from Instagram. Extracted notes stay; Reel links are
                  discarded once saved.
                </Text>
              </View>

              {/* OFFLINE SYNC BANNER (IF ANY LOCAL ITEMS REMAIN) */}
              {offlineReels.length > 0 ? (
                <Pressable
                  style={styles.offlineBanner}
                  onPress={handleSyncOffline}
                  disabled={isSyncingOffline}
                >
                  <View style={styles.offlineBannerTextWrap}>
                    <Text style={styles.offlineBannerTitle}>
                      {offlineReels.length} local item
                      {offlineReels.length === 1 ? "" : "s"} waiting to sync
                    </Text>
                    <Text style={styles.offlineBannerSubtitle}>
                      Tap to queue for Gemini extraction and migrate safely.
                    </Text>
                  </View>
                  <Text style={styles.offlineBannerAction}>
                    {isSyncingOffline ? "Syncing..." : "Sync"}
                  </Text>
                </Pressable>
              ) : null}

              {/* PROCESSING QUEUE */}
              <IngestionJobsSection
                jobs={activeJobs}
                uploadingJobId={uploadingJobId}
                onRetry={handleRetryJob}
                onUploadVideo={handleUploadVideo}
                onDiscard={handleDiscardJob}
              />

              {/* CATEGORIES */}
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Explore categories</Text>

                {selectedCategoryId ? (
                  <Pressable onPress={() => setSelectedCategoryId(undefined)}>
                    <Text style={styles.viewAll}>Clear selection</Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.categoryGrid}>
                {categories.length > 0
                  ? categories.map((category) => {
                      const isSelected = selectedCategoryId === category._id;

                      return (
                        <Pressable
                          key={category._id}
                          style={[
                            styles.categoryCard,
                            isSelected && styles.categoryCardSelected,
                          ]}
                          onPress={() => {
                            setSelectedCategoryId(
                              isSelected ? undefined : category._id
                            );
                          }}
                        >
                          <Text style={styles.categoryEmoji}>
                            {category.emoji}
                          </Text>

                          <Text style={styles.categoryTitle}>
                            {category.name}
                          </Text>

                          <Text style={styles.categoryDescription}>
                            {category.description}
                          </Text>
                        </Pressable>
                      );
                    })
                  : FALLBACK_CATEGORIES.map((category) => (
                      <View key={category.slug} style={styles.categoryCard}>
                        <Text style={styles.categoryEmoji}>
                          {category.emoji}
                        </Text>
                        <Text style={styles.categoryTitle}>
                          {category.name}
                        </Text>
                        <Text style={styles.categoryDescription}>
                          {category.description}
                        </Text>
                      </View>
                    ))}
              </View>

              {/* KNOWLEDGE LIBRARY */}
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Knowledge library</Text>

                <Text style={styles.itemCount}>
                  {selectedCategoryId
                    ? `${categoryItems.length} item${categoryItems.length === 1 ? "" : "s"}`
                    : "Select a category"}
                </Text>
              </View>

              {isLoading ? (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>Loading your library...</Text>
                </View>
              ) : categoryItems.length > 0 ? (
                <View style={styles.itemsContainer}>
                  {categoryItems.map(renderKnowledgeCard)}
                </View>
              ) : (
                <View style={styles.emptyState}>
                  <Text style={styles.emptyTitle}>
                    {selectedCategoryId
                      ? "Nothing in this category"
                      : allKnowledgeItems.length === 0
                        ? "Your knowledge library is empty"
                        : "Select a category"}
                  </Text>

                  <Text style={styles.emptyDescription}>
                    {selectedCategoryId
                      ? "No saved knowledge items in this category yet."
                      : allKnowledgeItems.length === 0
                        ? "Share your first Instagram Reel with recall to turn it into permanent structured notes."
                        : "Tap any category above to view its saved knowledge, or use the Search tab."}
                  </Text>

                  {selectedCategoryId ? (
                    <Pressable
                      onPress={() => setSelectedCategoryId(undefined)}
                    >
                      <Text style={styles.clearFilters}>Clear selection</Text>
                    </Pressable>
                  ) : null}
                </View>
              )}
            </>
          )}

          {/* BOTTOM SPACE */}
          <View style={styles.bottomSpace} />
        </ScrollView>

        {/* BOTTOM NAVIGATION */}
        <View style={styles.bottomNavigation}>
          {["Home", "Search", "Profile"].map((tab) => {
            const isActive = activeTab === tab;

            return (
              <Pressable
                key={tab}
                style={styles.navItem}
                onPress={() => handleTabPress(tab)}
              >
                <Text
                  style={[styles.navText, isActive && styles.navTextActive]}
                >
                  {tab}
                </Text>

                {isActive && <View style={styles.navIndicator} />}
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* KNOWLEDGE ITEM DETAIL / ORGANISATION MODAL */}
      <KnowledgeDetailModal
        item={selectedItem}
        categories={categories}
        formattedDate={
          selectedItem ? formatSavedTime(selectedItem.createdAt) : ""
        }
        onClose={() => setSelectedItemId(null)}
        onSaveDetails={async (params) => {
          await updateDetails(params);
        }}
        onDelete={async (itemId) => {
          await removeKnowledgeItem({ id: itemId });
        }}
      />

      {/* LIBRARY OVERVIEW MODAL */}
      <Modal
        visible={showProfileModal}
        animationType="fade"
        transparent
        onRequestClose={() => setShowProfileModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.profileModalCard}>
            <Text style={styles.profileModalTitle}>recall. library</Text>
            <Text style={styles.profileModalBody}>
              Knowledge items saved: {allKnowledgeItems.length}
              {"\n"}
              Active extraction jobs: {activeJobs.length}
              {"\n"}
              Categories available: {categories.length}
            </Text>
            <Text style={styles.profilePrivacyNote}>
              Original Reel URLs and temporary uploaded videos are discarded
              automatically as soon as your Knowledge Item is saved and
              verified.
            </Text>
            <Pressable
              style={styles.profileModalClose}
              onPress={() => setShowProfileModal(false)}
            >
              <Text style={styles.profileModalCloseText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// ----------------------------------
// OFFLINE / UNCONFIGURED FALLBACK
// ----------------------------------

function HomeScreenOffline() {
  const [localReels, setLocalReels] = useState<SavedReel[]>([]);

  useEffect(() => {
    getSavedReels().then(setLocalReels);
  }, []);

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "left", "right"]}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.screen}>
        <View style={styles.header}>
          <Text style={styles.logo}>recall.</Text>
        </View>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.emptyState}>
            <Text style={styles.emptyTitle}>Backend URL not configured</Text>
            <Text style={styles.emptyDescription}>
              Set EXPO_PUBLIC_CONVEX_URL in .env.local to connect your Convex
              backend. Local items stored safely: {localReels.length}.
            </Text>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

export default function HomeScreen() {
  if (!convex) {
    return <HomeScreenOffline />;
  }
  return <HomeScreenWithConvex />;
}

// ----------------------------------
// STYLES
// ----------------------------------

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#FAFAF8",
  },

  screen: {
    flex: 1,
    backgroundColor: "#FAFAF8",
  },

  scrollContent: {
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 20,
    width: "100%",
    maxWidth: 900,
    alignSelf: "center",
  },

  // HEADER

  header: {
    height: 64,
    paddingHorizontal: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: "#EEEEEA",
  },

  logo: {
    fontSize: 27,
    fontWeight: "800",
    color: "#20251F",
    letterSpacing: -1.5,
  },

  profileButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "#E9EDE5",
    alignItems: "center",
    justifyContent: "center",
  },

  profileInitial: {
    color: "#52664C",
    fontSize: 15,
    fontWeight: "700",
  },

  // HERO

  hero: {
    paddingTop: 38,
    paddingBottom: 32,
  },

  eyebrow: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 2,
    color: "#78836F",
    marginBottom: 18,
  },

  heroTitle: {
    fontSize: 43,
    lineHeight: 49,
    fontWeight: "700",
    letterSpacing: -1.8,
    color: "#20251F",
  },

  heroDescription: {
    fontSize: 15,
    lineHeight: 24,
    color: "#777A72",
    maxWidth: 390,
    marginTop: 14,
  },

  heroActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 10,
    marginTop: 25,
  },

  shareButton: {
    backgroundColor: "#354A34",
    paddingHorizontal: 22,
    paddingVertical: 16,
    borderRadius: 10,
    alignSelf: "flex-start",
  },

  shareButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },

  uploadFallbackButton: {
    backgroundColor: "#F0F1EC",
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E0E2DA",
  },

  uploadFallbackButtonText: {
    color: "#30382D",
    fontSize: 14,
    fontWeight: "600",
  },

  shareHint: {
    color: "#999990",
    fontSize: 11,
    lineHeight: 17,
    marginTop: 12,
  },

  // OFFLINE BANNER

  offlineBanner: {
    backgroundColor: "#E8EDE4",
    borderColor: "#64785B",
    borderWidth: 1,
    borderRadius: 11,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 20,
    gap: 12,
  },

  offlineBannerTextWrap: {
    flex: 1,
    gap: 3,
  },

  offlineBannerTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: "#20251F",
  },

  offlineBannerSubtitle: {
    fontSize: 11,
    color: "#52664C",
  },

  offlineBannerAction: {
    fontSize: 13,
    fontWeight: "700",
    color: "#354A34",
  },

  // SEARCH

  searchScreen: {
    paddingTop: 22,
  },

  searchScreenHeader: {
    marginBottom: 18,
    gap: 6,
  },

  searchScreenTitle: {
    fontSize: 30,
    fontWeight: "700",
    letterSpacing: -1,
    color: "#20251F",
  },

  searchScreenSubtitle: {
    fontSize: 13,
    lineHeight: 20,
    color: "#777A72",
  },

  searchInputWrapper: {
    flexDirection: "row",
    alignItems: "center",
    height: 52,
    borderWidth: 1,
    borderColor: "#E8E8E2",
    borderRadius: 10,
    backgroundColor: "#FFFFFF",
    paddingHorizontal: 16,
    marginBottom: 24,
  },

  searchInputWithClear: {
    flex: 1,
    fontSize: 14,
    color: "#20251F",
    height: "100%",
  },

  searchClearButton: {
    paddingLeft: 12,
    paddingVertical: 6,
  },

  searchClearText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#52664C",
  },

  tagSuggestionsWrap: {
    marginBottom: 24,
    gap: 10,
  },

  tagSuggestionsLabel: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.5,
    color: "#78836F",
  },

  tagSuggestionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },

  tagSuggestionChip: {
    backgroundColor: "#F0F1EC",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#E0E2DA",
  },

  tagSuggestionText: {
    fontSize: 12,
    fontWeight: "600",
    color: "#354A34",
  },

  // SECTION HEADERS

  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },

  sectionTitle: {
    fontSize: 19,
    fontWeight: "700",
    color: "#20251F",
    letterSpacing: -0.5,
  },

  viewAll: {
    fontSize: 12,
    color: "#687B60",
    fontWeight: "600",
  },

  itemCount: {
    fontSize: 12,
    color: "#999990",
  },

  // CATEGORIES

  categoryGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 12,
    marginBottom: 36,
  },

  categoryCard: {
    flexGrow: 1,
    flexBasis: "45%",
    minWidth: 130,
    backgroundColor: "#F0F1EC",
    borderRadius: 12,
    padding: 17,
    minHeight: 132,
    borderWidth: 1,
    borderColor: "transparent",
  },

  categoryCardSelected: {
    borderColor: "#64785B",
    backgroundColor: "#E8EDE4",
  },

  categoryEmoji: {
    fontSize: 23,
    marginBottom: 13,
  },

  categoryTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#30382D",
  },

  categoryDescription: {
    fontSize: 11,
    color: "#85877F",
    marginTop: 5,
  },

  // KNOWLEDGE ITEMS

  itemsContainer: {
    gap: 10,
  },

  itemCard: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#EEEEEA",
    borderRadius: 11,
    padding: 17,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  itemContent: {
    flex: 1,
    gap: 5,
  },

  itemCategory: {
    fontSize: 9,
    fontWeight: "700",
    letterSpacing: 1.5,
    color: "#78836F",
  },

  itemTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: "#30352E",
  },

  itemDescription: {
    fontSize: 12,
    lineHeight: 18,
    color: "#85877F",
  },

  itemFooterRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 4,
  },

  itemMeta: {
    fontSize: 10,
    color: "#A0A198",
  },

  itemArrow: {
    fontSize: 19,
    color: "#78836F",
    paddingLeft: 12,
  },

  // EMPTY STATE

  emptyState: {
    padding: 30,
    alignItems: "center",
    backgroundColor: "#F0F1EC",
    borderRadius: 12,
  },

  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#30352E",
  },

  emptyDescription: {
    fontSize: 12,
    lineHeight: 18,
    color: "#85877F",
    marginTop: 7,
    textAlign: "center",
  },

  clearFilters: {
    fontSize: 13,
    fontWeight: "600",
    color: "#52664C",
    marginTop: 15,
  },

  bottomSpace: {
    height: 25,
  },

  // BOTTOM NAVIGATION

  bottomNavigation: {
    height: 65,
    borderTopWidth: 1,
    borderTopColor: "#EEEEEA",
    backgroundColor: "#FFFFFF",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
  },

  navItem: {
    height: "100%",
    minWidth: 60,
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },

  navText: {
    fontSize: 11,
    color: "#999990",
    fontWeight: "500",
  },

  navTextActive: {
    color: "#354A34",
    fontWeight: "700",
  },

  navIndicator: {
    height: 3,
    width: 16,
    borderRadius: 2,
    backgroundColor: "#52664C",
  },

  // PROFILE MODAL

  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(32, 37, 31, 0.35)",
    justifyContent: "center",
    padding: 24,
  },

  profileModalCard: {
    backgroundColor: "#FAFAF8",
    borderRadius: 14,
    padding: 22,
    gap: 12,
    maxWidth: 420,
    width: "100%",
    alignSelf: "center",
  },

  profileModalTitle: {
    fontSize: 22,
    fontWeight: "800",
    color: "#20251F",
    letterSpacing: -0.8,
  },

  profileModalBody: {
    fontSize: 14,
    lineHeight: 22,
    color: "#30352E",
  },

  profilePrivacyNote: {
    fontSize: 12,
    lineHeight: 18,
    color: "#687B60",
    backgroundColor: "#E9EDE5",
    padding: 12,
    borderRadius: 10,
  },

  profileModalClose: {
    backgroundColor: "#354A34",
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 4,
  },

  profileModalCloseText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
});
