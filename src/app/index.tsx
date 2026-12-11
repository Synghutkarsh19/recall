
import React, { useCallback, useEffect, useMemo, useState } from "react";

import {
  Alert,
  AppState,
  DeviceEventEmitter,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { SafeAreaView } from "react-native-safe-area-context";

import {
  getSavedReels,
  type SavedCategory,
  type SavedReel,
} from "@/lib/saved-items";

// ----------------------------------
// TYPES
// ----------------------------------

type Category = "All" | SavedCategory;

type SavedItem = SavedReel & {
  time: string;
};

// ----------------------------------
// CATEGORY DATA
// ----------------------------------

const categories: {
  id: SavedCategory;
  emoji: string;
  title: string;
  description: string;
}[] = [
  {
    id: "Recipes",
    emoji: "🍳",
    title: "Recipes",
    description: "Food worth making",
  },
  {
    id: "Fitness",
    emoji: "💪",
    title: "Fitness",
    description: "Move and feel better",
  },
  {
    id: "Travel",
    emoji: "✈️",
    title: "Travel",
    description: "Places worth visiting",
  },
  {
    id: "DIY",
    emoji: "🛠️",
    title: "DIY & Repairs",
    description: "Learn how things work",
  },
  {
    id: "Music",
    emoji: "🎸",
    title: "Music",
    description: "Learn, play and practise",
  },
  {
    id: "Study",
    emoji: "📚",
    title: "Study Material",
    description: "Learn something new",
  },
  {
    id: "Unsorted",
    emoji: "📥",
    title: "Unsorted",
    description: "Organise these later",
  },
];

// ----------------------------------
// DATE FORMATTER
// ----------------------------------

function formatSavedTime(dateString: string): string {
  const date = new Date(dateString);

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
// MAIN SCREEN
// ----------------------------------

export default function HomeScreen() {
  const [search, setSearch] = useState("");

  const [selectedCategory, setSelectedCategory] =
    useState<Category>("All");

  const [activeTab, setActiveTab] = useState("Home");

  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);

  const [isLoading, setIsLoading] = useState(true);

  // ----------------------------------
  // LOAD SAVED REELS
  // ----------------------------------

  const loadSavedItems = useCallback(async () => {
    try {
      const reels = await getSavedReels();

      const formattedItems: SavedItem[] = reels.map((reel: SavedReel) => ({
        ...reel,
        time: formatSavedTime(reel.createdAt),
      }));

      setSavedItems(formattedItems);
    } catch (error) {
      console.error("Failed to load saved Reels:", error);

      Alert.alert(
        "Unable to load saved Reels",
        "Please close and reopen recall to try again."
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Load when Home mounts and refresh whenever the app becomes active.

  useEffect(() => {
    loadSavedItems();

    const subscription = AppState.addEventListener(
      "change",
      (nextAppState) => {
        if (nextAppState === "active") {
          loadSavedItems();
        }
      }
    );
    const savedReelsSubscription = DeviceEventEmitter.addListener(
      "recall:saved-reels-updated",
      loadSavedItems
    );

    return () => {
      subscription.remove();
      savedReelsSubscription.remove();
    };
  }, [loadSavedItems]);

  // ----------------------------------
  // FILTER SAVED REELS
  // ----------------------------------

  const filteredItems = useMemo(() => {
    const searchQuery = search.trim().toLowerCase();

    return savedItems.filter((item) => {
      const matchesCategory =
        selectedCategory === "All" ||
        item.category === selectedCategory;

      const matchesSearch =
        item.title.toLowerCase().includes(searchQuery) ||
        item.description.toLowerCase().includes(searchQuery) ||
        item.url.toLowerCase().includes(searchQuery);

      return matchesCategory && matchesSearch;
    });
  }, [savedItems, search, selectedCategory]);

  // ----------------------------------
  // ACTIONS
  // ----------------------------------

  const handleShare = () => {
    Alert.alert(
      "Save a Reel",
      "Open Instagram, find a Reel and use its Share button to send it to recall."
    );
  };

  const handleTabPress = (tab: string) => {
    setActiveTab(tab);

    if (tab !== "Home") {
      Alert.alert(
        tab,
        `${tab} will be available in an upcoming development step.`
      );
    }
  };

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
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >

          {/* HERO SECTION */}

          <View style={styles.hero}>
            <Text style={styles.eyebrow}>
              YOUR PERSONAL KNOWLEDGE LIBRARY
            </Text>

            <Text style={styles.heroTitle}>
              Save what{"\n"}inspires you.
            </Text>

            <Text style={styles.heroDescription}>
              Turn the things you discover into knowledge
              you can actually find and use.
            </Text>

            <Pressable
              style={styles.shareButton}
              onPress={handleShare}
            >
              <Text style={styles.shareButtonText}>
                +  Share a Reel to save
              </Text>
            </Pressable>

            <Text style={styles.shareHint}>
              Find something interesting on Instagram? Share it with recall.
            </Text>
          </View>

          {/* SEARCH */}

          <View style={styles.searchSection}>
            <TextInput
              style={styles.searchInput}
              placeholder="Search your saved knowledge..."
              placeholderTextColor="#999990"
              value={search}
              onChangeText={setSearch}
              returnKeyType="search"
            />
          </View>

          {/* CATEGORIES */}

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Explore categories</Text>

            <Pressable onPress={() => setSelectedCategory("All")}>
              <Text style={styles.viewAll}>View all</Text>
            </Pressable>
          </View>

          <View style={styles.categoryGrid}>
            {categories.map((category) => {
              const isSelected =
                selectedCategory === category.id;

              return (
                <Pressable
                  key={category.id}
                  style={[
                    styles.categoryCard,
                    isSelected && styles.categoryCardSelected,
                  ]}
                  onPress={() => {
                    setSelectedCategory(
                      isSelected ? "All" : category.id
                    );
                  }}
                >
                  <Text style={styles.categoryEmoji}>
                    {category.emoji}
                  </Text>

                  <Text style={styles.categoryTitle}>
                    {category.title}
                  </Text>

                  <Text style={styles.categoryDescription}>
                    {category.description}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* RECENTLY SAVED */}

          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>
              Recently saved
            </Text>

            <Text style={styles.itemCount}>
              {filteredItems.length} items
            </Text>
          </View>

          {isLoading ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>
                Loading your library...
              </Text>
            </View>
          ) : filteredItems.length > 0 ? (
            <View style={styles.itemsContainer}>
              {filteredItems.map((item) => (
                <Pressable
                  key={item.id}
                  style={styles.itemCard}
                  onPress={() =>
                    Alert.alert(
                      item.title,
                      `${item.description}\n\n${item.url}`
                    )
                  }
                >
                  <View style={styles.itemContent}>
                    <Text style={styles.itemCategory}>
                      {item.category.toUpperCase()}
                    </Text>

                    <Text style={styles.itemTitle}>
                      {item.title}
                    </Text>

                    <Text style={styles.itemDescription}>
                      {item.description}
                    </Text>

                    <Text style={styles.itemMeta}>
                      {item.source}  ·  {item.time}
                    </Text>
                  </View>

                  <Text style={styles.itemArrow}>↗</Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>
                {savedItems.length === 0
                  ? "Your library is empty"
                  : "Nothing found"}
              </Text>

              <Text style={styles.emptyDescription}>
                {savedItems.length === 0
                  ? "Share your first Instagram Reel with recall to get started."
                  : "Try another search or category."}
              </Text>

              <Pressable
                onPress={() => {
                  setSearch("");
                  setSelectedCategory("All");
                }}
              >
                <Text style={styles.clearFilters}>
                  Clear filters
                </Text>
              </Pressable>
            </View>
          )}

          {/* BOTTOM SPACE */}

          <View style={styles.bottomSpace} />

        </ScrollView>

        {/* BOTTOM NAVIGATION */}

        <View style={styles.bottomNavigation}>
          {["Home", "Search", "Saved", "Profile"].map((tab) => {
            const isActive = activeTab === tab;

            return (
              <Pressable
                key={tab}
                style={styles.navItem}
                onPress={() => handleTabPress(tab)}
              >
                <Text
                  style={[
                    styles.navText,
                    isActive && styles.navTextActive,
                  ]}
                >
                  {tab}
                </Text>

                {isActive && (
                  <View style={styles.navIndicator} />
                )}
              </Pressable>
            );
          })}
        </View>

      </View>
    </SafeAreaView>
  );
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

  shareButton: {
    backgroundColor: "#354A34",
    paddingHorizontal: 22,
    paddingVertical: 16,
    borderRadius: 10,
    alignSelf: "flex-start",
    marginTop: 25,
  },

  shareButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },

  shareHint: {
    color: "#999990",
    fontSize: 11,
    lineHeight: 17,
    marginTop: 12,
  },

  // SEARCH

  searchSection: {
    marginBottom: 32,
  },

  searchInput: {
    height: 52,
    borderWidth: 1,
    borderColor: "#E8E8E2",
    borderRadius: 10,
    paddingHorizontal: 16,
    backgroundColor: "#FFFFFF",
    fontSize: 14,
    color: "#20251F",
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

  // SAVED ITEMS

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
    color: "#85877F",
  },

  itemMeta: {
    fontSize: 10,
    color: "#A0A198",
    marginTop: 4,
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
});
