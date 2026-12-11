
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

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { saveReel } from '@/lib/saved-items';

SplashScreen.preventAutoHideAsync();

export default function TabLayout() {
  const colorScheme = useColorScheme();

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
    if (!isReady || !hasShareIntent || isProcessingShareRef.current) {
      return;
    }

    const receivedUrl = shareIntent.webUrl;

    if (!receivedUrl) {
      Alert.alert(
        'Unable to save Reel',
        'No Reel URL was received. Please try sharing the Reel again.',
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

    const processSharedReel = async () => {
      try {
        await saveReel(receivedUrl);
        DeviceEventEmitter.emit('recall:saved-reels-updated');
        Alert.alert(
          'Reel saved!',
          'Your Instagram Reel has been added to recall. You can organise it later.',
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
      } catch (saveError) {
        console.error('Failed to save shared Reel:', saveError);

        Alert.alert(
          'Could not save Reel',
          'Something went wrong while saving this Reel. Please try again.',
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

    processSharedReel();
  }, [isReady, hasShareIntent, shareIntent]);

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
