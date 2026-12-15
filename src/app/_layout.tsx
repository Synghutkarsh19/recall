import { useEffect, useRef } from 'react';
import {
  DeviceEventEmitter,
  useColorScheme,
} from 'react-native';
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider,
} from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useShareIntent } from 'expo-share-intent';
import { ConvexAuthProvider } from '@convex-dev/auth/react';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import {
  RecallAlertProvider,
  useRecallAlert,
} from '@/components/recall-alert';
import { authStorage, convex } from '@/lib/convex';
import {
  migrateLocalReelsToConvex,
  saveReel,
} from '@/lib/saved-items';
import { uploadMediaAssetsToConvexStorage } from '@/lib/video-upload';
import { api } from '../../convex/_generated/api';

SplashScreen.preventAutoHideAsync();

function AppShellWithConvex() {
  const colorScheme = useColorScheme();
  const { showAlert } = useRecallAlert();
  const { isAuthenticated, isLoading: isAuthLoading } = useConvexAuth();
  const hasLiveSession = useQuery(
    api.auth.isAuthenticated,
    isAuthenticated ? {} : 'skip'
  );

  const ensureSeeded = useMutation(api.categories.ensureSeeded);
  const enqueueUrl = useMutation(api.ingestion.enqueueUrl);
  const enqueueBatchUrls = useMutation(api.ingestion.enqueueBatchUrls);
  const generateUploadUrl = useMutation(api.ingestion.generateUploadUrl);
  const attachUploadedVideo = useMutation(api.ingestion.attachUploadedVideo);
  const importMigratedKnowledge = useMutation(
    api.knowledge.importMigratedKnowledge
  );

  const hasBootstrappedRef = useRef(false);

  const {
    isReady,
    hasShareIntent,
    shareIntent,
    resetShareIntent,
    error,
  } = useShareIntent({
    debug: true,
    resetOnBackground: false,
  });

  const resetShareIntentRef = useRef(resetShareIntent);
  const isProcessingShareRef = useRef(false);

  useEffect(() => {
    resetShareIntentRef.current = resetShareIntent;
  }, [resetShareIntent]);

  useEffect(() => {
    if (!isAuthenticated || hasLiveSession !== true) {
      hasBootstrappedRef.current = false;
      return;
    }

    if (hasBootstrappedRef.current) {
      return;
    }
    hasBootstrappedRef.current = true;

    const bootstrap = async () => {
      try {
        await ensureSeeded({});
        const migrated = await migrateLocalReelsToConvex({
          enqueueUrls: async (urls) => {
            await enqueueBatchUrls({ urls });
          },
          importKnowledge: async (items) => {
            await importMigratedKnowledge({ items });
          },
        });
        if (migrated.queuedUrls > 0 || migrated.importedKnowledge > 0) {
          DeviceEventEmitter.emit('recall:saved-reels-updated');
        }
      } catch (err) {
        console.warn('Bootstrap/migration skipped or deferred:', err);
      }
    };

    bootstrap();
  }, [
    isAuthenticated,
    hasLiveSession,
    ensureSeeded,
    enqueueBatchUrls,
    importMigratedKnowledge,
  ]);

  useEffect(() => {
    if (
      !isReady ||
      !hasShareIntent ||
      isAuthLoading ||
      isProcessingShareRef.current
    ) {
      return;
    }

    const receivedUrl = shareIntent.webUrl?.trim() || null;
    const sharedMediaFiles = (shareIntent.files ?? []).filter(
      (file) =>
        Boolean(file.path) &&
        (file.mimeType?.startsWith('video/') ||
          file.mimeType?.startsWith('image/'))
    );

    if (!receivedUrl && sharedMediaFiles.length === 0) {
      showAlert(
        'Unable to process share',
        'No Reel URL or video file was received. Please try sharing again.',
        [
          {
            text: 'OK',
            onPress: () => resetShareIntentRef.current(),
          },
        ],
        { tone: 'warning' }
      );
      return;
    }

    isProcessingShareRef.current = true;

    const processShare = async () => {
      try {
        if (!isAuthenticated) {
          if (receivedUrl) {
            await saveReel(receivedUrl);
            DeviceEventEmitter.emit('recall:saved-reels-updated');
            showAlert(
              'Sign in to extract',
              'This Reel URL was saved locally. Sign in to recall to extract it automatically.',
              [
                {
                  text: 'OK',
                  onPress: () => {
                    resetShareIntentRef.current();
                    isProcessingShareRef.current = false;
                  },
                },
              ]
            );
          } else {
            showAlert(
              'Sign in required',
              'Please sign in to recall first, then share or upload the video file.',
              [
                {
                  text: 'OK',
                  onPress: () => {
                    resetShareIntentRef.current();
                    isProcessingShareRef.current = false;
                  },
                },
              ],
              { tone: 'warning' }
            );
          }
          return;
        }

        if (sharedMediaFiles.length > 0) {
          const uploadedItems = await uploadMediaAssetsToConvexStorage({
            assets: sharedMediaFiles.map((file) => ({
              uri: file.path,
              mimeType: file.mimeType || 'video/mp4',
            })),
            generateUploadUrl: () => generateUploadUrl({}),
          });

          const mediaItems = uploadedItems.map((item) => ({
            storageId: item.storageId as never,
            mimeType: item.mimeType,
          }));

          await attachUploadedVideo({
            storageId: mediaItems[0].storageId,
            mimeType: mediaItems[0].mimeType,
            mediaItems,
          });

          resetShareIntentRef.current();
          isProcessingShareRef.current = false;
          return;
        }

        if (receivedUrl) {
          try {
            await enqueueUrl({ url: receivedUrl });
            resetShareIntentRef.current();
            isProcessingShareRef.current = false;
          } catch (queueError) {
            // Preserve the shared URL locally if the backend is unreachable (e.g. offline).
            console.warn(
              'Backend queue failed, preserving locally for later sync:',
              queueError
            );
            await saveReel(receivedUrl);
            DeviceEventEmitter.emit('recall:saved-reels-updated');
            showAlert(
              'Saved offline',
              'Could not reach recall backend right now. Saved locally and will sync when back online.',
              [
                {
                  text: 'OK',
                  onPress: () => {
                    resetShareIntentRef.current();
                    isProcessingShareRef.current = false;
                  },
                },
              ],
              { tone: 'warning' }
            );
          }
        }
      } catch (saveError) {
        console.error('Failed to process shared item:', saveError);
        showAlert(
          'Could not process share',
          'Something went wrong while queuing this item. Please try again.',
          [
            {
              text: 'OK',
              onPress: () => {
                resetShareIntentRef.current();
                isProcessingShareRef.current = false;
              },
            },
          ],
          { tone: 'danger' }
        );
      }
    };

    processShare();
  }, [
    isReady,
    hasShareIntent,
    isAuthLoading,
    isAuthenticated,
    shareIntent,
    enqueueUrl,
    generateUploadUrl,
    attachUploadedVideo,
    showAlert,
  ]);

  useEffect(() => {
    if (error) {
      showAlert('Share Intent Error', error, undefined, { tone: 'danger' });
    }
  }, [error, showAlert]);

  return (
    <ThemeProvider
      value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}
    >
      <AnimatedSplashOverlay />
      <AppTabs />
    </ThemeProvider>
  );
}

function OfflineFallbackShell() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider
      value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}
    >
      <AnimatedSplashOverlay />
      <AppTabs />
    </ThemeProvider>
  );
}

export default function TabLayout() {
  if (!convex) {
    return (
      <RecallAlertProvider>
        <OfflineFallbackShell />
      </RecallAlertProvider>
    );
  }

  return (
    <RecallAlertProvider>
      <ConvexAuthProvider
        client={convex}
        storage={authStorage}
        api={{
          refreshSession: api.auth.refreshSession,
          signOut: api.auth.signOut,
          isAuthenticated: api.auth.isAuthenticated,
        }}
      >
        <AppShellWithConvex />
      </ConvexAuthProvider>
    </RecallAlertProvider>
  );
}
