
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

  const existingReel = existingReels.find(
    (reel) => reel.url === url
  );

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

  await AsyncStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(updatedReels)
  );
}

export async function deleteReel(id: string): Promise<void> {
  const existingReels = await getSavedReels();

  const updatedReels = existingReels.filter(
    (reel) => reel.id !== id
  );

  await AsyncStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(updatedReels)
  );
}
