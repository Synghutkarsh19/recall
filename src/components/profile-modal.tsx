import React, { useState } from "react";
import {
  ActivityIndicator,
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

import { RecallAlertProvider, useRecallAlert } from "./recall-alert";

export interface ImportFromUsernameResult {
  movedKnowledgeCount: number;
  movedCategoriesCount: number;
  movedJobsCount: number;
  deletedSourceAccount?: boolean;
}

interface ProfileModalProps {
  visible: boolean;
  onClose: () => void;
  currentUser?: {
    displayName?: string;
    name?: string;
    email?: string;
  } | null;
  knowledgeCount: number;
  activeJobsCount: number;
  categoriesCount: number;
  onSignOut: () => Promise<void>;
  onImportFromUsername: (args: {
    username: string;
    password: string;
    deleteSourceAccount?: boolean;
  }) => Promise<ImportFromUsernameResult>;
}

/**
 * Profile and library overview modal, including an authenticated transfer
 * flow to pull saved data from an existing Username/Password account.
 */
export function ProfileModal(props: ProfileModalProps) {
  const [isImporting, setIsImporting] = useState(false);

  return (
    <Modal
      visible={props.visible}
      animationType="fade"
      transparent
      onRequestClose={() => {
        if (!isImporting) {
          props.onClose();
        }
      }}
    >
      <RecallAlertProvider mode="overlay">
        <ProfileModalContent
          {...props}
          isImporting={isImporting}
          setIsImporting={setIsImporting}
        />
      </RecallAlertProvider>
    </Modal>
  );
}

function ProfileModalContent({
  onClose,
  currentUser,
  knowledgeCount,
  activeJobsCount,
  categoriesCount,
  onSignOut,
  onImportFromUsername,
  isImporting,
  setIsImporting,
}: ProfileModalProps & {
  isImporting: boolean;
  setIsImporting: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const { showAlert } = useRecallAlert();
  const [showImportForm, setShowImportForm] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [deleteAfterImport, setDeleteAfterImport] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const resetImportForm = () => {
    setShowImportForm(false);
    setUsername("");
    setPassword("");
    setShowPassword(false);
    setDeleteAfterImport(true);
    setErrorMessage(null);
  };

  const handleClose = () => {
    if (isImporting) return;
    resetImportForm();
    onClose();
  };

  const handleImport = async () => {
    const trimmedUsername = username.trim();
    if (!trimmedUsername) {
      setErrorMessage("Enter the username of the account to import from.");
      return;
    }
    if (!password) {
      setErrorMessage("Enter the password for that username.");
      return;
    }

    setErrorMessage(null);
    setIsImporting(true);
    try {
      const result = await onImportFromUsername({
        username: trimmedUsername,
        password,
        deleteSourceAccount: deleteAfterImport,
      });

      const totalMoved =
        result.movedKnowledgeCount +
        result.movedCategoriesCount +
        result.movedJobsCount;

      const deletionNote = result.deletedSourceAccount
        ? " The old username account has been deleted."
        : "";

      resetImportForm();
      showAlert(
        totalMoved > 0 ? "Import complete" : "Account verified",
        totalMoved > 0
          ? `Moved ${result.movedKnowledgeCount} knowledge item(s), ${result.movedCategoriesCount} custom category(ies), and ${result.movedJobsCount} queue job(s) into your current account.${deletionNote}`
          : `Credentials verified, and that username account had no remaining items or custom categories to move.${deletionNote}`,
        undefined,
        { tone: "success" }
      );
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message.replace(/^Uncaught Error:\s*/i, "")
          : "Could not import from that account.";
      setErrorMessage(message);
    } finally {
      setIsImporting(false);
    }
  };

  return (
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.modalBackdrop}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.profileModalCard}>
            <Text style={styles.profileModalTitle}>recall. library</Text>
            {currentUser?.displayName ? (
              <Text style={styles.profileUsername}>
                Signed in as {currentUser.displayName}
                {currentUser.email && currentUser.name
                  ? ` (${currentUser.email})`
                  : ""}
              </Text>
            ) : null}
            <Text style={styles.profileModalBody}>
              Knowledge items saved: {knowledgeCount}
              {"\n"}
              Active extraction jobs: {activeJobsCount}
              {"\n"}
              Categories available: {categoriesCount}
            </Text>
            <Text style={styles.profilePrivacyNote}>
              Original Reel URLs and temporary uploaded videos are discarded
              automatically as soon as your Knowledge Item is saved and
              verified.
            </Text>

            {!showImportForm ? (
              <Pressable
                style={styles.importToggleButton}
                onPress={() => {
                  setErrorMessage(null);
                  setShowImportForm(true);
                }}
              >
                <Text style={styles.importToggleText}>
                  Import from Username account
                </Text>
                <Text style={styles.importToggleSubtext}>
                  Move saved items and custom categories from an older username
                  login into this account.
                </Text>
              </Pressable>
            ) : (
              <View style={styles.importCard}>
                <Text style={styles.importCardTitle}>
                  Import from Username account
                </Text>
                <Text style={styles.importCardSubtitle}>
                  Enter your old username and password to transfer its saved
                  items, custom categories, and queue jobs here.
                </Text>

                <Text style={styles.inputLabel}>Old Username</Text>
                <TextInput
                  style={styles.input}
                  value={username}
                  onChangeText={setUsername}
                  placeholder="Enter username"
                  placeholderTextColor="#9CA39B"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!isImporting}
                />

                <Text style={styles.inputLabel}>Password</Text>
                <View style={styles.passwordRow}>
                  <TextInput
                    style={styles.passwordInput}
                    value={password}
                    onChangeText={setPassword}
                    placeholder="Enter password"
                    placeholderTextColor="#9CA39B"
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!isImporting}
                  />
                  <Pressable
                    onPress={() => setShowPassword((prev) => !prev)}
                    style={styles.showPasswordButton}
                    hitSlop={8}
                    disabled={isImporting}
                  >
                    <Text style={styles.showPasswordText}>
                      {showPassword ? "Hide" : "Show"}
                    </Text>
                  </Pressable>
                </View>

                <Pressable
                  style={styles.deleteOptionRow}
                  onPress={() => setDeleteAfterImport((prev) => !prev)}
                  disabled={isImporting}
                >
                  <View
                    style={[
                      styles.checkbox,
                      deleteAfterImport && styles.checkboxChecked,
                    ]}
                  >
                    {deleteAfterImport ? (
                      <Text style={styles.checkboxMark}>✓</Text>
                    ) : null}
                  </View>
                  <View style={styles.deleteOptionTextWrap}>
                    <Text style={styles.deleteOptionTitle}>
                      Delete old username account after import
                    </Text>
                    <Text style={styles.deleteOptionSubtitle}>
                      Removes its user record, username, and old sessions once
                      everything is moved.
                    </Text>
                  </View>
                </Pressable>

                {errorMessage ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorText}>{errorMessage}</Text>
                  </View>
                ) : null}

                <View style={styles.importFormActions}>
                  <Pressable
                    style={styles.importCancelButton}
                    onPress={resetImportForm}
                    disabled={isImporting}
                  >
                    <Text style={styles.importCancelText}>Cancel</Text>
                  </Pressable>

                  <Pressable
                    style={[
                      styles.importSubmitButton,
                      isImporting && styles.buttonDisabled,
                    ]}
                    onPress={() => void handleImport()}
                    disabled={isImporting}
                  >
                    {isImporting ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.importSubmitText}>Import data</Text>
                    )}
                  </Pressable>
                </View>
              </View>
            )}

            <View style={styles.profileModalActions}>
              <Pressable
                style={styles.profileSignOutButton}
                disabled={isImporting}
                onPress={async () => {
                  resetImportForm();
                  onClose();
                  await onSignOut();
                }}
              >
                <Text style={styles.profileSignOutText}>Sign out</Text>
              </Pressable>

              <Pressable
                style={styles.profileModalClose}
                disabled={isImporting}
                onPress={handleClose}
              >
                <Text style={styles.profileModalCloseText}>Done</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(32, 37, 31, 0.45)",
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 24,
  },
  profileModalCard: {
    backgroundColor: "#FAFAF8",
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: "#EEEEEA",
  },
  profileModalTitle: {
    fontSize: 20,
    fontWeight: "700",
    color: "#20251F",
    marginBottom: 8,
  },
  profileUsername: {
    fontSize: 13,
    fontWeight: "600",
    color: "#354A34",
    marginBottom: 10,
  },
  profileModalBody: {
    fontSize: 14,
    lineHeight: 22,
    color: "#434A42",
    marginBottom: 12,
  },
  profilePrivacyNote: {
    fontSize: 12,
    lineHeight: 18,
    color: "#6C736B",
    backgroundColor: "#F0F1EC",
    padding: 12,
    borderRadius: 12,
    marginBottom: 14,
  },
  importToggleButton: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E0E2DA",
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  importToggleText: {
    fontSize: 14,
    fontWeight: "700",
    color: "#20251F",
    marginBottom: 3,
  },
  importToggleSubtext: {
    fontSize: 12,
    lineHeight: 17,
    color: "#6C736B",
  },
  importCard: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E0E2DA",
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  importCardTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: "#20251F",
    marginBottom: 4,
  },
  importCardSubtitle: {
    fontSize: 12,
    lineHeight: 17,
    color: "#6C736B",
    marginBottom: 12,
  },
  inputLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: "#434A42",
    marginBottom: 6,
  },
  input: {
    backgroundColor: "#FAFAF8",
    borderWidth: 1,
    borderColor: "#E0E2DA",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#20251F",
    marginBottom: 10,
  },
  passwordRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FAFAF8",
    borderWidth: 1,
    borderColor: "#E0E2DA",
    borderRadius: 10,
    marginBottom: 12,
  },
  passwordInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#20251F",
  },
  showPasswordButton: {
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  showPasswordText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#52664C",
  },
  deleteOptionRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: "#FAFAF8",
    borderWidth: 1,
    borderColor: "#E0E2DA",
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: "#8A9287",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
    backgroundColor: "#FFFFFF",
  },
  checkboxChecked: {
    backgroundColor: "#354A34",
    borderColor: "#354A34",
  },
  checkboxMark: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  deleteOptionTextWrap: {
    flex: 1,
  },
  deleteOptionTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: "#20251F",
    marginBottom: 2,
  },
  deleteOptionSubtitle: {
    fontSize: 11,
    lineHeight: 16,
    color: "#6C736B",
  },
  errorBox: {
    backgroundColor: "#FBF0EE",
    borderWidth: 1,
    borderColor: "#F0CFC9",
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  errorText: {
    fontSize: 12,
    color: "#9A342B",
    lineHeight: 17,
  },
  importFormActions: {
    flexDirection: "row",
    gap: 8,
  },
  importCancelButton: {
    flex: 1,
    backgroundColor: "#F0F1EC",
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  importCancelText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#434A42",
  },
  importSubmitButton: {
    flex: 1.4,
    backgroundColor: "#354A34",
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  importSubmitText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#FFFFFF",
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  profileModalActions: {
    flexDirection: "row",
    gap: 10,
  },
  profileSignOutButton: {
    flex: 1,
    backgroundColor: "#F6ECEA",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  profileSignOutText: {
    color: "#8D352C",
    fontSize: 15,
    fontWeight: "600",
  },
  profileModalClose: {
    flex: 1,
    backgroundColor: "#354A34",
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: "center",
  },
  profileModalCloseText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "600",
  },
});
