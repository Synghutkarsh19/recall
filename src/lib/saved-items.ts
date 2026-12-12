import AsyncStorage from '@react-native-async-storage/async-storage';

export type SavedCategory =
  | 'Unsorted'
  | 'Recipes'
  | 'Fitness'
  | 'Travel'
  | 'DIY'
  | 'Music'
  | 'Study';

export type SavedReel = {
  id: string;
  url: string;
  title: string;
  description: string;
  category: SavedCategory;
  source: 'Instagram Reel';
  createdAt: string;
};

const STORAGE_KEY = '@recall/saved-reels';
const BACKUP_STORAGE_KEY = '@recall/saved-reels-backup-v1';

export async function getSavedReels(): Promise<SavedReel[]> {
  try {
    const storedData = await AsyncStorage.getItem(STORAGE_KEY);

    if (!storedData) {
      return [];
    }

    return JSON.parse(storedData) as SavedReel[];
  } catch (error) {
    console.error('Failed to retrieve saved Reels:', error);
    return [];
  }
}

export async function saveReel(url: string): Promise<SavedReel> {
  const existingReels = await getSavedReels();

  const existingReel = existingReels.find((reel) => reel.url === url);

  if (existingReel) {
    return existingReel;
  }

  const newReel: SavedReel = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    url,
    title: 'Instagram Reel',
    description: 'Saved from Instagram. Ready to organise.',
    category: 'Unsorted',
    source: 'Instagram Reel',
    createdAt: new Date().toISOString(),
  };

  await AsyncStorage.setItem(
    STORAGE_KEY,
    JSON.stringify([newReel, ...existingReels])
  );

  return newReel;
}

export async function updateReelCategory(
  id: string,
  category: SavedCategory
): Promise<void> {
  const existingReels = await getSavedReels();

  const updatedReels = existingReels.map((reel) =>
    reel.id === id ? { ...reel, category } : reel
  );

  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updatedReels));
}

export async function deleteReel(id: string): Promise<void> {
  const existingReels = await getSavedReels();

  const updatedReels = existingReels.filter((reel) => reel.id !== id);

  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updatedReels));
}

export type LocalMigrationCallbacks = {
  enqueueUrls: (urls: string[]) => Promise<void>;
  importKnowledge: (
    items: {
      title: string;
      description: string;
      categorySlug: string;
      createdAtMs: number;
    }[]
  ) => Promise<void>;
};

export async function migrateLocalReelsToConvex(
  callbacks: LocalMigrationCallbacks
): Promise<{ queuedUrls: number; importedKnowledge: number }> {
  const localReels = await getSavedReels();

  if (localReels.length === 0) {
    return { queuedUrls: 0, importedKnowledge: 0 };
  }

  // Keep a non-destructive backup before migrating so local Phase 1 records are never lost.
  await AsyncStorage.setItem(BACKUP_STORAGE_KEY, JSON.stringify(localReels));

  const urlsToExtract: string[] = [];
  const customKnowledge: {
    title: string;
    description: string;
    categorySlug: string;
    createdAtMs: number;
  }[] = [];

  for (const reel of localReels) {
    const isPlaceholderReel =
      reel.title === 'Instagram Reel' &&
      reel.url.trim().toLowerCase().startsWith('http');

    if (isPlaceholderReel) {
      urlsToExtract.push(reel.url);
    } else {
      const parsedDate = Date.parse(reel.createdAt);
      customKnowledge.push({
        title: reel.title,
        description: reel.description,
        categorySlug: reel.category,
        createdAtMs: Number.isNaN(parsedDate) ? Date.now() : parsedDate,
      });
    }
  }

  if (urlsToExtract.length > 0) {
    await callbacks.enqueueUrls(urlsToExtract);
  }

  if (customKnowledge.length > 0) {
    await callbacks.importKnowledge(customKnowledge);
  }

  // Only clear the active queue key after Convex has acknowledged both operations.
  await AsyncStorage.removeItem(STORAGE_KEY);

  return {
    queuedUrls: urlsToExtract.length,
    importedKnowledge: customKnowledge.length,
  };
}
