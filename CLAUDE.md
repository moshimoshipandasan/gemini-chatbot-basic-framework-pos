# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Google Apps Script (GAS) web app implementing a chatbot with Gemini AI API integration. The app serves as a POS (point-of-sale) cashier assistant with customizable system prompts and conversation logging.

## Architecture

**Entry Point Flow:**
- `doGet()` in コード.js → serves index.html → includes style.css.html + script.html
- Client-side JS calls `google.script.run.processMessage()` → server-side コード.js processes

**Key Components:**
1. **コード.js** (server-side): Main backend logic
   - `doGet()`: Web app entry point, returns HTML template
   - `processMessage()`: Main message handler, orchestrates API calls and logging
   - `callGeminiAPI()`: Direct HTTP call to Gemini API with UrlFetchApp
   - `getSystemPrompt()`: Reads from "プロンプトシート" spreadsheet, falls back to default
   - `logToSheet()`: Writes conversation history to "ログシート" spreadsheet

2. **index.html**: Main HTML structure with templating includes

3. **script.html**: Client-side JavaScript
   - Module pattern with `elements` object minimizing globals
   - `google.script.run` async calls to server-side functions
   - Loading states and error handling

4. **style.css.html**: CSS with mobile-responsive design

**Data Flow:**
```
User Input → script.html:sendMessage()
→ google.script.run.processMessage(text)
→ コード.js:processMessage()
→ getSystemPrompt() from spreadsheet
→ callGeminiAPI()
→ logToSheet()
→ return response
→ script.html displays
```

**External Dependencies:**
- Gemini API (gemini-2.5-flash-lite model via REST)
- Google Spreadsheet (active spreadsheet with "プロンプトシート" and "ログシート" sheets)
- Script Properties (stores GEMINI_API_KEY)

## Development Commands

**Deploy:**
```bash
clasp push          # Upload local changes to GAS
clasp deploy        # Create new deployment version
```

**Local Development:**
```bash
clasp pull          # Download changes from GAS to local
clasp open          # Open script in browser editor
```

**Configuration:**
- API key: Set via Apps Script UI → Project Settings → Script Properties → `GEMINI_API_KEY`
- Spreadsheet setup: Create sheets named "プロンプトシート" (cell A1 for system prompt) and "ログシート" (auto-logging)
- Script ID in `.clasp.json` links to specific GAS project

## Code Conventions

**File Structure:**
- Japanese filenames (コード.js) for server-side code
- HTML includes use `<?!= include('filename'); ?>` syntax (no .html extension for style.css/script)
- HTML files with embedded CSS/JS use `.css.html` and `.html` extensions

**Error Handling Pattern:**
- Try-catch with fallbacks (e.g., getSystemPrompt() returns default on error)
- Logging errors continue execution (`logToSheet()` wrapped in try-catch)
- User-facing error messages in Japanese

**API Configuration:**
- Gemini API endpoint includes key in URL parameter
- `muteHttpExceptions: true` for manual error handling
- Temperature: 0.7, Max tokens: 1024

**Spreadsheet Integration:**
- `SpreadsheetApp.getActiveSpreadsheet()` assumes deployment linked to specific spreadsheet
- Sheet names are hardcoded in Japanese ("プロンプトシート", "ログシート")
- Missing sheets fail gracefully (return null checks)

## Testing Approach

Manual testing required (GAS has no standard test framework):
1. Deploy as web app with test execution permissions
2. Test message flow with valid/invalid inputs
3. Verify spreadsheet logging in "ログシート"
4. Test prompt override from "プロンプトシート"
5. Test API key missing scenario
6. Verify mobile responsiveness

## Important Notes

- No package.json or build system (pure GAS runtime)
- Time zone set to Asia/Tokyo in appsscript.json
- Web app access: ANYONE_ANONYMOUS (public deployment)
- Runtime: V8 engine
- Client-server communication via `google.script.run` (asynchronous)
