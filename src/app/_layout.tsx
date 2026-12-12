import { useEffect, useRef } from 'react';
import {
  Alert,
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
import { ConvexProvider, useMutation } from 'convex/react';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { convex } from '@/lib/convex';
import {
  migrateLocalReelsToConvex,
  saveReel,
} from '@/lib/saved-items';
import { api } from '../../convex/_generated/api';

SplashScreen.preventAutoHideAsync();

function AppShellWithConvex() {
  const colorScheme = useColorScheme();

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
  }, [ensureSeeded, enqueueBatchUrls, importMigratedKnowledge]);

  useEffect(() => {
    if (!isReady || !hasShareIntent || isProcessingShareRef.current) {
      return;
    }

    const receivedUrl = shareIntent.webUrl?.trim() || null;
    const sharedVideo = shareIntent.files?.find((file) =>
      file.mimeType?.startsWith('video/')
    );

    if (!receivedUrl && !sharedVideo) {
      Alert.alert(
        'Unable to process share',
        'No Reel URL or video file was received. Please try sharing again.',
        [
          {
            text: 'OK',
            onPress: () => resetShareIntentRef.current(),
          },
        ]
      );
      return;
    }

    isProcessingShareRef.current = true;

    const processShare = async () => {
      try {
        if (sharedVideo?.path) {
          const uploadUrl = await generateUploadUrl({});
          const fileResponse = await fetch(sharedVideo.path);
          const videoBlob = await fileResponse.blob();
          const uploadResponse = await fetch(uploadUrl, {
            method: 'POST',
            headers: {
              'Content-Type': sharedVideo.mimeType || 'video/mp4',
            },
            body: videoBlob,
          });

          if (!uploadResponse.ok) {
            throw new Error('Failed to upload shared video to storage.');
          }

          const { storageId } = (await uploadResponse.json()) as {
            storageId: string;
          };

          await attachUploadedVideo({
            storageId: storageId as never,
            mimeType: sharedVideo.mimeType || 'video/mp4',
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
            Alert.alert(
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
              ]
            );
          }
        }
      } catch (saveError) {
        console.error('Failed to process shared item:', saveError);
        Alert.alert(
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
          ]
        );
      }
    };

    processShare();
  }, [
    isReady,
    hasShareIntent,
    shareIntent,
    enqueueUrl,
    generateUploadUrl,
    attachUploadedVideo,
  ]);

  useEffect(() => {
    if (error) {
      Alert.alert('Share Intent Error', error);
    }
  }, [error]);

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
    return <OfflineFallbackShell />;
  }

  return (
    <ConvexProvider client={convex}>
      <AppShellWithConvex />
    </ConvexProvider>
  );
}
