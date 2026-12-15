import React, { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  useOauth,
  useSignInWithGoogle,
  type OauthFlowError,
} from "@convex-dev/auth/methods/google/react";
import { DEFAULT_MIN_PASSWORD_LENGTH } from "@convex-dev/auth/methods/username-password";
import {
  useSignInWithUsernamePassword,
  useSignUpWithUsernamePassword,
} from "@convex-dev/auth/methods/username-password/react";

import { api } from "../../convex/_generated/api";

function formatOauthError(flowError: OauthFlowError): string {
  switch (flowError.error) {
    case "ACCESS_DENIED":
      return "Google sign-in was cancelled.";
    case "EXPIRED":
      return "That sign-in attempt expired. Please try again.";
    case "INVALID_FLOW":
      return "This sign-in session could not be completed. Please try again.";
    case "OTHER_ERROR":
      console.error("Google sign-in error:", flowError.cause);
      return "Something went wrong during Google sign-in. Please try again.";
    default: {
      flowError satisfies never;
      return "Something went wrong during Google sign-in. Please try again.";
    }
  }
}

export function AuthScreen() {
  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [googlePending, setGooglePending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const { signIn, pending: signingIn } = useSignInWithUsernamePassword(
    api.auth
  );
  const { signUp, pending: signingUp } = useSignUpWithUsernamePassword(
    api.auth
  );
  const { signIn: signInWithGoogle } = useSignInWithGoogle(api.auth);
  const { flowError } = useOauth();

  const pending = signingIn || signingUp || googlePending;
  const visibleError =
    error ?? (flowError !== null ? formatOauthError(flowError) : null);

  useEffect(() => {
    const showSub = Keyboard.addListener("keyboardDidShow", (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const handleGoogleSignIn = async () => {
    setError(null);
    setGooglePending(true);

    let callbackPromise: Promise<void> | null = null;
    let cleanupUrlListener: (() => void) | null = null;

    const completeFromCallbackUrl = (rawUrl: string): Promise<void> => {
      if (!rawUrl.startsWith("reeltoknowledge://")) {
        return Promise.resolve();
      }
      if (callbackPromise) {
        return callbackPromise;
      }

      callbackPromise = (async () => {
        const callbackUrl = new URL(rawUrl);
        const callbackError =
          callbackUrl.searchParams.get("convexAuthError") ??
          callbackUrl.searchParams.get("error");
        if (callbackError) {
          setError(
            callbackError === "access_denied"
              ? "Google sign-in was cancelled."
              : callbackError === "expired"
                ? "That sign-in attempt expired. Please try again."
                : "Something went wrong during Google sign-in. Please try again."
          );
          return;
        }

        const code =
          callbackUrl.searchParams.get("convexAuthCode") ??
          callbackUrl.searchParams.get("code");
        if (!code) {
          setError("Google sign-in did not return an authorization code.");
          return;
        }

        const completeResult = await signInWithGoogle({ code });
        if (completeResult.status === "error") {
          setError(formatOauthError(completeResult.userError));
        }
      })();

      return callbackPromise;
    };

    try {
      if (Platform.OS === "web") {
        const result = await signInWithGoogle();
        if (result.status === "redirect") {
          return;
        }
        switch (result.userError.error) {
          case "OTHER_ERROR":
            console.error(
              "Google sign-in failed to start:",
              result.userError.cause
            );
            setError("Couldn't start Google sign-in. Please try again.");
            return;
          default: {
            result.userError.error satisfies never;
            setError("Couldn't start Google sign-in. Please try again.");
            return;
          }
        }
      }

      const convexSiteUrl = process.env.EXPO_PUBLIC_CONVEX_SITE_URL;
      if (!convexSiteUrl) {
        setError("EXPO_PUBLIC_CONVEX_SITE_URL is not configured.");
        return;
      }

      // Use the root path ("/") so Expo Router never hits an unmatched route on callback.
      const appReturnUrl = "reeltoknowledge:///";
      const redirectTo = `${convexSiteUrl}/oauth/mobile-return?returnTo=${encodeURIComponent(appReturnUrl)}`;

      const startResult = await signInWithGoogle({ redirectTo });
      if (startResult.status !== "redirect") {
        switch (startResult.userError.error) {
          case "OTHER_ERROR":
            console.error(
              "Google sign-in failed to start:",
              startResult.userError.cause
            );
            setError("Couldn't start Google sign-in. Please try again.");
            return;
          default: {
            startResult.userError.error satisfies never;
            setError("Couldn't start Google sign-in. Please try again.");
            return;
          }
        }
      }

      const pendingLinkPromise = new Promise<void>((resolve) => {
        const subscription = Linking.addEventListener("url", (event) => {
          completeFromCallbackUrl(event.url)
            .catch((err) => {
              console.error("Google OAuth callback error:", err);
              setError("Couldn't complete Google sign-in. Please try again.");
            })
            .finally(resolve);
        });
        cleanupUrlListener = () => subscription.remove();
      });

      const browserResult = await WebBrowser.openAuthSessionAsync(
        startResult.redirect.toString(),
        appReturnUrl
      );

      if (browserResult.type === "success") {
        await completeFromCallbackUrl(browserResult.url);
      } else {
        // On Android, AppState can resume slightly before the Linking 'url' event arrives.
        await Promise.race([
          pendingLinkPromise,
          new Promise<void>((resolve) => setTimeout(resolve, 450)),
        ]);
      }
    } catch (err) {
      console.error("Google OAuth error:", err);
      setError("Couldn't complete Google sign-in. Please try again.");
    } finally {
      if (cleanupUrlListener) {
        (cleanupUrlListener as () => void)();
      }
      setGooglePending(false);
    }
  };

  const handleSubmit = async () => {
    setError(null);

    if (!username.trim() || !password) {
      setError("Please enter both a username and password.");
      return;
    }

    if (mode === "signIn") {
      const result = await signIn({ username, password });
      if (result.status === "complete") {
        return;
      }

      switch (result.userError.error) {
        case "USER_NOT_FOUND":
          setError("No account exists with that username.");
          return;
        case "INVALID_CREDENTIALS":
          setError("Incorrect username or password.");
          return;
        case "PASSWORD_TOO_SHORT":
          setError(
            `Password must be at least ${result.userError.minimumLength} characters.`
          );
          return;
        case "PASSWORD_TOO_LONG":
          setError(
            `Password must be at most ${result.userError.maximumLength} characters.`
          );
          return;
        case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
          setError("Password can't start or end with spaces.");
          return;
        case "RATE_LIMITED":
          setError(
            `Too many attempts. Try again in ${Math.ceil(result.userError.retryAfterMs / 1000)} seconds.`
          );
          return;
        case "OTHER_ERROR":
          console.error("Sign-in failed:", result.userError.cause);
          setError("Something went wrong. Please try again.");
          return;
        default: {
          result.userError satisfies never;
          setError("Something went wrong. Please try again.");
          return;
        }
      }
    }

    const result = await signUp({ username, password });
    if (result.status === "complete") {
      return;
    }

    switch (result.userError.error) {
      case "USERNAME_TAKEN":
        setError("That username is already taken.");
        return;
      case "USERNAME_TOO_SHORT":
        setError(
          `Username must be at least ${result.userError.minimumLength} characters.`
        );
        return;
      case "USERNAME_TOO_LONG":
        setError(
          `Username must be at most ${result.userError.maximumLength} characters.`
        );
        return;
      case "USERNAME_HAS_SURROUNDING_WHITESPACE":
        setError("Username can't start or end with spaces.");
        return;
      case "USERNAME_HAS_INVALID_CHARACTERS":
        setError("Username contains characters that aren't allowed.");
        return;
      case "PASSWORD_TOO_SHORT":
        setError(
          `Password must be at least ${result.userError.minimumLength} characters.`
        );
        return;
      case "PASSWORD_TOO_LONG":
        setError(
          `Password must be at most ${result.userError.maximumLength} characters.`
        );
        return;
      case "PASSWORD_HAS_SURROUNDING_WHITESPACE":
        setError("Password can't start or end with spaces.");
        return;
      case "PASSWORD_TOO_COMMON":
        setError(
          "This password is too common. Please choose a stronger password."
        );
        return;
      case "OTHER_ERROR":
        console.error("Sign-up failed:", result.userError.cause);
        setError("Something went wrong. Please try again.");
        return;
      default: {
        result.userError satisfies never;
        setError("Something went wrong. Please try again.");
        return;
      }
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[
            styles.scrollContent,
            keyboardHeight > 0 && {
              justifyContent: "flex-start",
              paddingBottom: keyboardHeight + 36,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.brandBlock}>
            <Text style={styles.logo}>recall.</Text>
            <Text style={styles.eyebrow}>PERSONAL KNOWLEDGE LIBRARY</Text>
            <Text style={styles.title}>
              {mode === "signIn"
                ? "Welcome back."
                : "Create your library."}
            </Text>
            <Text style={styles.subtitle}>
              {mode === "signIn"
                ? "Sign in with Google or your username to access your saved knowledge."
                : "Your saved knowledge stays isolated and private to your account."}
            </Text>
          </View>

          <View style={styles.card}>
            <Pressable
              style={[styles.googleButton, pending && styles.submitDisabled]}
              onPress={handleGoogleSignIn}
              disabled={pending}
            >
              <View style={styles.googleBadge}>
                <Text style={styles.googleBadgeText}>G</Text>
              </View>
              <Text style={styles.googleButtonText}>
                {googlePending ? "Connecting to Google..." : "Continue with Google"}
              </Text>
            </Pressable>

            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>or use username</Text>
              <View style={styles.dividerLine} />
            </View>

            <View style={styles.modeToggle}>
              <Pressable
                style={[
                  styles.modeButton,
                  mode === "signIn" && styles.modeButtonActive,
                ]}
                onPress={() => {
                  setMode("signIn");
                  setError(null);
                }}
                disabled={pending}
              >
                <Text
                  style={[
                    styles.modeButtonText,
                    mode === "signIn" && styles.modeButtonTextActive,
                  ]}
                >
                  Log in
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.modeButton,
                  mode === "signUp" && styles.modeButtonActive,
                ]}
                onPress={() => {
                  setMode("signUp");
                  setError(null);
                }}
                disabled={pending}
              >
                <Text
                  style={[
                    styles.modeButtonText,
                    mode === "signUp" && styles.modeButtonTextActive,
                  ]}
                >
                  Sign up
                </Text>
              </Pressable>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Username</Text>
              <TextInput
                style={styles.input}
                value={username}
                onChangeText={setUsername}
                placeholder="e.g. utkarsh"
                placeholderTextColor="#999990"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                returnKeyType="next"
                editable={!pending}
                onSubmitEditing={() => passwordInputRef.current?.focus()}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.label}>Password</Text>
              <View style={styles.passwordInputRow}>
                <TextInput
                  ref={passwordInputRef}
                  style={styles.passwordInput}
                  value={password}
                  onChangeText={setPassword}
                  placeholder={
                    mode === "signUp"
                      ? `At least ${DEFAULT_MIN_PASSWORD_LENGTH} characters`
                      : "Enter your password"
                  }
                  placeholderTextColor="#999990"
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete={
                    mode === "signUp" ? "new-password" : "current-password"
                  }
                  returnKeyType="done"
                  editable={!pending}
                  onFocus={() => {
                    setTimeout(
                      () => scrollRef.current?.scrollToEnd({ animated: true }),
                      120
                    );
                  }}
                  onSubmitEditing={handleSubmit}
                />
                <Pressable
                  style={styles.togglePasswordButton}
                  onPress={() => setShowPassword((prev) => !prev)}
                  hitSlop={8}
                >
                  <Text style={styles.togglePasswordText}>
                    {showPassword ? "Hide" : "Show"}
                  </Text>
                </Pressable>
              </View>
            </View>

            {visibleError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{visibleError}</Text>
              </View>
            ) : null}

            <Pressable
              style={[styles.submitButton, pending && styles.submitDisabled]}
              onPress={handleSubmit}
              disabled={pending}
            >
              <Text style={styles.submitText}>
                {signingIn || signingUp
                  ? mode === "signIn"
                    ? "Signing in..."
                    : "Creating account..."
                  : mode === "signIn"
                    ? "Sign in"
                    : "Create account"}
              </Text>
            </Pressable>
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
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 32,
    maxWidth: 460,
    width: "100%",
    alignSelf: "center",
  },
  brandBlock: {
    marginBottom: 24,
  },
  logo: {
    fontSize: 30,
    fontWeight: "800",
    color: "#20251F",
    letterSpacing: -1.5,
    marginBottom: 14,
  },
  eyebrow: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 2,
    color: "#78836F",
    marginBottom: 8,
  },
  title: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: "700",
    letterSpacing: -1.2,
    color: "#20251F",
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 21,
    color: "#777A72",
    marginTop: 8,
  },
  card: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#EEEEEA",
    borderRadius: 14,
    padding: 20,
    gap: 16,
  },
  googleButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#FAFAF8",
    borderWidth: 1,
    borderColor: "#D9DDD3",
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
  },
  googleBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#E9EDE5",
    alignItems: "center",
    justifyContent: "center",
  },
  googleBadgeText: {
    fontSize: 13,
    fontWeight: "800",
    color: "#354A34",
  },
  googleButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: "#20251F",
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: "#EEEEEA",
  },
  dividerText: {
    fontSize: 11,
    fontWeight: "600",
    color: "#999990",
  },
  modeToggle: {
    flexDirection: "row",
    backgroundColor: "#F0F1EC",
    borderRadius: 10,
    padding: 4,
    gap: 4,
  },
  modeButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
  },
  modeButtonActive: {
    backgroundColor: "#FFFFFF",
  },
  modeButtonText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#777A72",
  },
  modeButtonTextActive: {
    color: "#20251F",
  },
  fieldGroup: {
    gap: 6,
  },
  label: {
    fontSize: 12,
    fontWeight: "700",
    color: "#52664C",
  },
  input: {
    height: 48,
    borderWidth: 1,
    borderColor: "#E0E2DA",
    backgroundColor: "#FAFAF8",
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 14,
    color: "#20251F",
  },
  passwordInputRow: {
    height: 48,
    borderWidth: 1,
    borderColor: "#E0E2DA",
    backgroundColor: "#FAFAF8",
    borderRadius: 10,
    paddingLeft: 14,
    paddingRight: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  passwordInput: {
    flex: 1,
    height: "100%",
    fontSize: 14,
    color: "#20251F",
  },
  togglePasswordButton: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  togglePasswordText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#52664C",
  },
  errorBox: {
    backgroundColor: "#FCEAEA",
    borderRadius: 10,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    color: "#9E2A2B",
    fontWeight: "600",
  },
  submitButton: {
    backgroundColor: "#354A34",
    paddingVertical: 15,
    borderRadius: 10,
    alignItems: "center",
    marginTop: 4,
  },
  submitDisabled: {
    opacity: 0.65,
  },
  submitText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
});
