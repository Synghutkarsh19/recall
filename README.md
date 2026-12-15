<div align="center">

# recall.

**Turn short-form Reels, video tutorials, and slide decks into permanent, searchable knowledge.**

*Built under **bed1am** · Expo SDK 58 · React Native · Convex · Google Gemini*

</div>

---

## ✨ Why `recall.`?

Most people bookmark hundreds of Instagram Reels—recipes, workout cues, study guides, DIY fixes, YouTube resource lists—and never open them again.

`recall.` replaces raw Reel bookmarks with **clean, structured reference notes**:

- 📲 **Share directly from Instagram** — Send Reel URLs, video files, or slide images straight to `recall.` via the native Android Share Sheet.
- 🧠 **Multimodal AI extraction** — Analyzes spoken audio, on-screen text, rapid video slides, screenshots, and accessible metadata with Google Gemini.
- 🎞️ **All-slides inclusive** — Samples slideshow videos at higher FPS (`3 fps`) and supports multi-image slide uploads (`image/*`) so middle slides and screenshot lists aren't missed.
- 🧹 **Zero-bookmark privacy cleanup** — Once a permanent Knowledge Item is persisted and verified, the original Reel URL and temporary uploaded media are automatically deleted from storage.
- 🔍 **Instant search & `#tag` discovery** — Dedicated Search tab with live filtering across titles, summaries, sections, categories, and `#tag` chips.
- 🗂️ **Dynamic categories** — 7 built-in categories plus custom category creation, renaming, emoji icons, and safe reassignment to `📥 Unsorted` on delete.
- 🔐 **Google OAuth + Username/Password auth** — Powered by `@convex-dev/auth` v2, including an in-app **Import from Username account** flow with automatic source-account cleanup.
- 📤 **Export anywhere** — Selectable note text and one-tap **Share** to Notes, Notion, WhatsApp, or clipboard.

---

## 🧭 How It Works

```mermaid
flowchart LR
    A["📱 Share Reel / Upload Video or Slides"] --> B["⏳ Temporary Ingestion Job"]
    B --> C{"URL metadata readable?"}
    C -- Yes --> D["🤖 Gemini Extraction"]
    C -- No --> E["📎 Upload Video / Slide Images"]
    E --> D
    D --> F["✅ Save & Verify Knowledge Item"]
    F --> G["🗑️ Auto-delete Source URL & Media"]
```

1. **Share or Upload:** Share a Reel link from Instagram, share media files, or pick videos/slide screenshots via **Upload media**.
2. **Process & Extract:** Convex schedules `extract.processJob`, reading permitted metadata or analyzing uploaded video/slide frames with Gemini (`gemini-3.8-flash` → `gemini-3.5-flash-lite` → dynamic live `models.list()` fallback + automatic delayed retries on transient 503/429 spikes).
3. **Organize & Retain:** Notes are saved into `knowledgeItems` with structured sections, tags, and an auto-matched category.
4. **Clean Up:** `completeAndCleanupInternal` verifies the saved item and deletes temporary Convex storage blobs, Gemini File API uploads, and the temporary job record.

---

## 🛠️ Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Mobile App** | [Expo](https://expo.dev) (`~58.1.2`), React Native (`0.88.2`), React (`19.3.0`), TypeScript |
| **Navigation** | [Expo Router](https://docs.expo.dev/router/introduction/) (`~58.0.35`, rooted in `src/app/`) |
| **Native Sharing & Files** | `expo-share-intent` (`^9.0.0`), `expo-document-picker` (`~58.0.5`), `expo-web-browser`, `expo-linking` |
| **Backend & Database** | [Convex](https://www.convex.dev/) (`^1.51.2`) — reactive queries, mutations, file storage & scheduled actions |
| **Authentication** | `@convex-dev/auth` (`^2.1.0`) — Google OAuth + Username/Password + rate limiting |
| **AI Extraction** | `@google/genai` (`^3.9.0`) — structured JSON schema output & multimodal video/image analysis |
| **Builds & OTA Updates** | EAS Build & `expo-updates` (`~58.0.23`) |

---

## 🗄️ Data Model (`convex/schema.ts`)

| Table | Purpose |
| :--- | :--- |
| `users` | Authenticated user profiles (`name`, `email`, `picture`) |
| `categories` | Built-in global categories + per-user custom categories (`slug`, `name`, `emoji`, `description`, `sortOrder`) |
| `knowledgeItems` | Permanent structured notes (`title`, `summary`, `sections[]`, `tags[]`, `searchableText`, `categoryId`, `extractionMethod`) with full-text search index |
| `ingestionJobs` | Temporary queue state (`pending`, `processing`, `needs_video`, `failed`) holding `sourceUrl` or temporary `storageId` / `mediaItems` until extraction succeeds or is discarded |

---

## 📁 Project Structure

```text
reel-to-knowledge/
├── app.json                            # Expo config, scheme ("reeltoknowledge"), share-intent filters & updates URL
├── eas.json                            # EAS Build profiles (development, preview APK, production) & channels
├── convex/
│   ├── schema.ts                       # Database tables & search indexes
│   ├── auth.ts                         # @convex-dev/auth v2 setup (Google + Username/Password)
│   ├── auth.config.ts                  # Auth issuer configuration
│   ├── authHelpers.ts                  # requireUserId & category access guards
│   ├── http.ts                         # Mobile OAuth deep-link redirect handler (/oauth/mobile-return)
│   ├── users.ts                        # User profile, legacy adoption, account import & cleanup
│   ├── categories.ts                   # Built-in seeding & custom category CRUD
│   ├── ingestion.ts                    # Queue jobs, upload URLs, retry, discard & verified cleanup
│   ├── extract.ts                      # Gemini multimodal extraction, 3 fps slides & live model fallback
│   └── knowledge.ts                    # Permanent knowledge CRUD, search & offline migration
└── src/
    ├── app/
    │   ├── _layout.tsx                 # ConvexAuthProvider, RecallAlertProvider & Share Intent ingestion
    │   └── index.tsx                   # Home library, Explore categories with item counts, Search tab
    ├── components/
    │   ├── auth-screen.tsx             # Google OAuth & Username/Password sign-in/up UI
    │   ├── ingestion-jobs-section.tsx  # Live Processing queue cards (Retry, Upload media, Discard)
    │   ├── knowledge-detail-modal.tsx  # Structured note viewer, editor, selectable text & Share export
    │   ├── manage-categories-modal.tsx # Create, rename, pick emojis & delete custom categories
    │   ├── profile-modal.tsx           # Library stats, Sign out & Username account import/deletion
    │   └── recall-alert.tsx            # Personalized recall.-themed modal & overlay alert dialogs
    └── lib/
        ├── convex.ts                   # ConvexReactClient & AsyncStorage token adapter
        ├── saved-items.ts              # Offline AsyncStorage queue & migration helpers
        └── video-upload.ts             # Native XHR URI streaming upload helper for Android/iOS
```

---

## 🚀 Getting Started

### 1. Install dependencies

```bash
npm install
```

### 2. Configure Convex backend & secrets

Start and sync Convex locally:

```bash
npx convex dev
```

Set the required server environment variables in your Convex deployment (Dashboard or CLI):

| Variable | Description |
| :--- | :--- |
| `GEMINI_API_KEY` | Google AI Studio API key for multimodal extraction |
| `GEMINI_MODEL` | *(Optional)* Override default primary model (`gemini-3.8-flash`) |
| `AUTH_GOOGLE_CLIENT_ID` | Google OAuth Web Client ID |
| `AUTH_GOOGLE_CLIENT_SECRET` | Google OAuth Client Secret |

Ensure `.env.local` has your `EXPO_PUBLIC_CONVEX_URL` and `EXPO_PUBLIC_CONVEX_SITE_URL` (automatically populated by `npx convex dev`).

### 3. Run in development (with Dev Client)

```bash
npx expo start --dev-client --tunnel
```

### 4. Standalone Android APK & OTA Updates (no Metro required)

Set `EXPO_PUBLIC_CONVEX_URL` and `EXPO_PUBLIC_CONVEX_SITE_URL` in EAS for the `preview` environment, then build a standalone APK:

```bash
npx eas-cli@latest build --profile preview --platform android
```

For future JS/UI updates without reinstalling the APK:

```bash
npx eas-cli@latest update --channel preview --environment preview --message "Describe your update"
```

---

## 🧪 Checks

```bash
npx tsc --noEmit
```

---

<div align="center">

Built with 💚 for distraction-free learning · **bed1am** · See [`LICENSE`](./LICENSE)

</div>
