import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

export type RecallAlertTone = "default" | "success" | "warning" | "danger";

export interface RecallAlertButton {
  text: string;
  style?: "default" | "cancel" | "destructive";
  onPress?: () => void | Promise<void>;
}

export interface RecallAlertOptions {
  title: string;
  message?: string;
  buttons?: RecallAlertButton[];
  tone?: RecallAlertTone;
  eyebrow?: string;
  cancelable?: boolean;
}

type ShowAlertFn = {
  (
    title: string,
    message?: string,
    buttons?: RecallAlertButton[],
    options?: Pick<RecallAlertOptions, "tone" | "eyebrow" | "cancelable">
  ): void;
  (options: RecallAlertOptions): void;
};

interface RecallAlertContextValue {
  showAlert: ShowAlertFn;
}

const RecallAlertContext = createContext<RecallAlertContextValue | null>(null);

const TONE_META: Record<
  RecallAlertTone,
  { badgeBg: string; dotColor: string; label: string }
> = {
  default: {
    badgeBg: "#E9EDE5",
    dotColor: "#354A34",
    label: "recall.",
  },
  success: {
    badgeBg: "#E5EFE4",
    dotColor: "#2F6B3B",
    label: "recall. · done",
  },
  warning: {
    badgeBg: "#FBF3DE",
    dotColor: "#9A6700",
    label: "recall. · heads up",
  },
  danger: {
    badgeBg: "#F6ECEA",
    dotColor: "#9E2A2B",
    label: "recall. · confirm",
  },
};

function inferTone(
  explicitTone: RecallAlertTone | undefined,
  buttons: RecallAlertButton[]
): RecallAlertTone {
  if (explicitTone) {
    return explicitTone;
  }
  if (buttons.some((btn) => btn.style === "destructive")) {
    return "danger";
  }
  return "default";
}

function RecallAlertCard({
  alert,
  onSelectButton,
  onBackdropDismiss,
}: {
  alert: RecallAlertOptions;
  onSelectButton: (button?: RecallAlertButton) => void;
  onBackdropDismiss: () => void;
}) {
  const opacity = useRef(new Animated.Value(0)).current;
  const scale = useRef(new Animated.Value(0.95)).current;

  useEffect(() => {
    opacity.setValue(0);
    scale.setValue(0.95);
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        useNativeDriver: true,
      }),
      Animated.spring(scale, {
        toValue: 1,
        tension: 240,
        friction: 22,
        useNativeDriver: true,
      }),
    ]).start();
  }, [alert, opacity, scale]);

  const buttons: RecallAlertButton[] =
    alert.buttons && alert.buttons.length > 0
      ? alert.buttons
      : [{ text: "OK", style: "default" }];

  const tone = inferTone(alert.tone, buttons);
  const meta = TONE_META[tone];
  const eyebrow = alert.eyebrow ?? meta.label;
  const stacked =
    buttons.length > 2 || buttons.some((button) => button.text.length > 14);

  return (
    <Animated.View style={[styles.backdrop, { opacity }]}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onBackdropDismiss} />
      <Animated.View
        style={[
          styles.card,
          {
            transform: [{ scale }],
          },
        ]}
      >
        <View style={[styles.eyebrowPill, { backgroundColor: meta.badgeBg }]}>
          <View style={[styles.eyebrowDot, { backgroundColor: meta.dotColor }]} />
          <Text style={styles.eyebrowText}>{eyebrow}</Text>
        </View>

        <Text style={styles.title}>{alert.title}</Text>

        {alert.message ? (
          <Text style={styles.message}>{alert.message}</Text>
        ) : null}

        <View style={[styles.actions, stacked && styles.actionsStacked]}>
          {buttons.map((button, index) => {
            const isCancel = button.style === "cancel";
            const isDestructive = button.style === "destructive";
            const isLast = index === buttons.length - 1;
            const isPrimary = !isCancel && !isDestructive && (buttons.length === 1 || isLast);

            return (
              <Pressable
                key={`${button.text}-${index}`}
                style={({ pressed }) => [
                  styles.button,
                  !stacked && styles.buttonRowItem,
                  isCancel && styles.buttonCancel,
                  isDestructive && styles.buttonDestructive,
                  isPrimary && styles.buttonPrimary,
                  !isCancel && !isDestructive && !isPrimary && styles.buttonSecondary,
                  pressed && styles.buttonPressed,
                ]}
                onPress={() => onSelectButton(button)}
              >
                <Text
                  style={[
                    styles.buttonText,
                    isCancel && styles.buttonCancelText,
                    isDestructive && styles.buttonDestructiveText,
                    isPrimary && styles.buttonPrimaryText,
                    !isCancel &&
                      !isDestructive &&
                      !isPrimary &&
                      styles.buttonSecondaryText,
                  ]}
                >
                  {button.text}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * Provides a `recall.`-styled custom alert dialog.
 * Use `mode="modal"` at the app root and `mode="overlay"` inside native `<Modal>`
 * components so dialogs always render on top of open sheets/modals.
 */
export function RecallAlertProvider({
  children,
  mode = "modal",
}: {
  children: React.ReactNode;
  mode?: "modal" | "overlay";
}) {
  const [queue, setQueue] = useState<RecallAlertOptions[]>([]);
  const current = queue[0] ?? null;

  const showAlert = useCallback<ShowAlertFn>(
    (
      titleOrOptions: string | RecallAlertOptions,
      message?: string,
      buttons?: RecallAlertButton[],
      extraOptions?: Pick<RecallAlertOptions, "tone" | "eyebrow" | "cancelable">
    ) => {
      const normalized: RecallAlertOptions =
        typeof titleOrOptions === "string"
          ? {
              title: titleOrOptions,
              message,
              buttons,
              ...extraOptions,
            }
          : titleOrOptions;

      setQueue((prev) => [...prev, normalized]);
    },
    []
  );

  const dismissCurrent = useCallback((button?: RecallAlertButton) => {
    setQueue((prev) => prev.slice(1));
    if (button?.onPress) {
      Promise.resolve(button.onPress()).catch((err) => {
        console.error("RecallAlert button handler failed:", err);
      });
    }
  }, []);

  const handleBackdropDismiss = useCallback(() => {
    if (!current) {
      return;
    }
    const buttons = current.buttons ?? [];
    const cancelButton = buttons.find((btn) => btn.style === "cancel");
    if (current.cancelable === false) {
      return;
    }
    if (cancelButton) {
      dismissCurrent(cancelButton);
      return;
    }
    if (buttons.length <= 1) {
      dismissCurrent(buttons[0]);
    }
  }, [current, dismissCurrent]);

  const contextValue = useMemo(() => ({ showAlert }), [showAlert]);

  return (
    <RecallAlertContext.Provider value={contextValue}>
      {children}

      {mode === "overlay" ? (
        current ? (
          <View style={styles.overlayRoot} pointerEvents="box-none">
            <RecallAlertCard
              alert={current}
              onSelectButton={dismissCurrent}
              onBackdropDismiss={handleBackdropDismiss}
            />
          </View>
        ) : null
      ) : (
        <Modal
          visible={Boolean(current)}
          transparent
          animationType="none"
          statusBarTranslucent
          onRequestClose={handleBackdropDismiss}
        >
          {current ? (
            <RecallAlertCard
              alert={current}
              onSelectButton={dismissCurrent}
              onBackdropDismiss={handleBackdropDismiss}
            />
          ) : null}
        </Modal>
      )}
    </RecallAlertContext.Provider>
  );
}

/**
 * Returns the nearest `showAlert` helper for displaying a personalized `recall.` dialog.
 */
export function useRecallAlert(): RecallAlertContextValue {
  const ctx = useContext(RecallAlertContext);
  if (!ctx) {
    throw new Error("useRecallAlert must be used inside RecallAlertProvider");
  }
  return ctx;
}

const styles = StyleSheet.create({
  overlayRoot: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 999,
    elevation: 24,
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(32, 37, 31, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#FAFAF8",
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: "#E5E6DF",
    shadowColor: "#141813",
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.14,
    shadowRadius: 24,
    elevation: 12,
  },
  eyebrowPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    marginBottom: 12,
  },
  eyebrowDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  eyebrowText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#30352E",
    letterSpacing: 0.2,
  },
  title: {
    fontSize: 18,
    fontWeight: "700",
    color: "#20251F",
    letterSpacing: -0.3,
    marginBottom: 8,
  },
  message: {
    fontSize: 14,
    lineHeight: 21,
    color: "#555D54",
    marginBottom: 20,
  },
  actions: {
    flexDirection: "row",
    gap: 10,
  },
  actionsStacked: {
    flexDirection: "column-reverse",
  },
  button: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  buttonRowItem: {
    flex: 1,
  },
  buttonPrimary: {
    backgroundColor: "#354A34",
  },
  buttonSecondary: {
    backgroundColor: "#E9EDE5",
  },
  buttonCancel: {
    backgroundColor: "#F0F1EC",
  },
  buttonDestructive: {
    backgroundColor: "#9E2A2B",
  },
  buttonPressed: {
    opacity: 0.84,
  },
  buttonText: {
    fontSize: 14,
    fontWeight: "600",
  },
  buttonPrimaryText: {
    color: "#FFFFFF",
  },
  buttonSecondaryText: {
    color: "#354A34",
  },
  buttonCancelText: {
    color: "#434A42",
  },
  buttonDestructiveText: {
    color: "#FFFFFF",
  },
});
