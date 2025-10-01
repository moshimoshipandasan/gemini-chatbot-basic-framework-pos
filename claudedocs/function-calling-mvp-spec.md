# Function Calling MVP Implementation Specification

## Overview
Integrate Gemini API function calling to automatically extract product names and quantities from conversation, recording transactions to a spreadsheet.

## Requirements

### Functional Requirements
1. Extract product name and quantity from natural Japanese conversation
2. Record to "取引履歴シート" with schema: [タイムスタンプ, 商品名, 個数]
3. Auto-record without user confirmation
4. Default quantity to 1 if not specified
5. Support multiple products in single message (separate rows, same timestamp)
6. Maintain existing conversation logging to "ログシート"

### Non-Functional Requirements
- No client-side changes required
- Backward compatible with existing functionality
- Graceful error handling and fallbacks
- Auto-create sheet on first use

## Architecture Design

### System Flow
```
User Input
    ↓
google.script.run.processMessage(text)
    ↓
callGeminiAPI(apiKey, systemPrompt, userMessage)
    ↓
API Request 1 (with tools parameter)
    ↓
API Response Analysis:
    ├─ Contains functionCall?
    │   ↓ YES
    │   recordTransaction(products)
    │   ↓
    │   Write to 取引履歴シート
    │   ↓
    │   API Request 2 (with function result)
    │   ↓
    │   Return natural language response
    │
    └─ Contains text only?
        ↓ YES
        Return text directly
    ↓
Display to user
```

### Data Flow
1. User message → Server-side processing
2. Gemini API call with function definition
3. If function triggered → Execute recordTransaction()
4. Write transaction rows to spreadsheet
5. Send function result back to API
6. Return natural response to client

## Spreadsheet Schema

### Sheet: "取引履歴シート"
| Column | Name | Type | Description |
|--------|------|------|-------------|
| A | タイムスタンプ | Date/Time | Transaction timestamp (auto-generated) |
| B | 商品名 | String | Product name (UTF-8 Japanese) |
| C | 個数 | Number | Quantity (positive integer, default 1) |

**Header Row:** Row 1 contains column names
**Data Rows:** Start from row 2
**Auto-Creation:** Sheet created automatically on first transaction

### Example Data
```
| タイムスタンプ        | 商品名 | 個数 |
|---------------------|--------|------|
| 2025-10-01 14:30:15 | コーラ  | 2    |
| 2025-10-01 14:30:15 | ポテチ  | 1    |
| 2025-10-01 14:35:20 | お茶   | 1    |
```

## Function Calling Definition

### Function Schema
```javascript
{
  function_declarations: [{
    name: "record_transaction",
    description: "ユーザーが商品の購入を希望している場合、会話から商品名と個数を抽出して取引履歴に記録します。商品名と個数が明確に含まれている場合のみ呼び出してください。",
    parameters: {
      type: "OBJECT",
      properties: {
        products: {
          type: "ARRAY",
          description: "購入する商品のリスト",
          items: {
            type: "OBJECT",
            properties: {
              name: {
                type: "STRING",
                description: "商品名"
              },
              quantity: {
                type: "INTEGER",
                description: "個数（指定がない場合は1）"
              }
            },
            required: ["name", "quantity"]
          }
        }
      },
      required: ["products"]
    }
  }]
}
```

## Code Modifications

### File: コード.js

#### 1. Function: callGeminiAPI() - MAJOR REFACTOR
**Current Behavior:** Single API call, returns text response
**New Behavior:** Handle function calling with up to 2 API calls

**Changes:**
- Add `tools` parameter to API request payload
- Check response type (functionCall vs text)
- If functionCall: execute recordTransaction() → make second API call with result
- Return final text response

**Signature:** No change (maintains backward compatibility)

#### 2. Function: recordTransaction() - NEW
**Purpose:** Execute transaction recording to spreadsheet

```javascript
function recordTransaction(products) {
  try {
    // Validate products array
    if (!products || !Array.isArray(products) || products.length === 0) {
      return {success: false, error: "商品データが不正です"};
    }

    // Get or create transaction sheet
    const sheet = getOrCreateTransactionSheet();

    // Record timestamp
    const timestamp = new Date();

    // Record each product as separate row
    let recordedCount = 0;
    products.forEach(product => {
      // Validate product data
      if (!product.name || product.name.trim() === '') {
        return; // Skip invalid products
      }

      const quantity = (product.quantity && product.quantity > 0) ? product.quantity : 1;

      // Append row
      sheet.appendRow([timestamp, product.name, quantity]);
      recordedCount++;
    });

    return {
      success: true,
      recordedCount: recordedCount,
      timestamp: timestamp.toLocaleString('ja-JP')
    };

  } catch (error) {
    console.error('取引記録エラー:', error);
    return {success: false, error: error.message};
  }
}
```

#### 3. Function: getOrCreateTransactionSheet() - NEW
**Purpose:** Get transaction sheet, create if doesn't exist

```javascript
function getOrCreateTransactionSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('取引履歴シート');

  if (!sheet) {
    // Create new sheet
    sheet = ss.insertSheet('取引履歴シート');

    // Add header row
    sheet.appendRow(['タイムスタンプ', '商品名', '個数']);

    // Format header
    const headerRange = sheet.getRange(1, 1, 1, 3);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#f3f3f3');
  }

  return sheet;
}
```

#### 4. Function: getSystemPrompt() - MINOR UPDATE
**Update default prompt** to guide function calling behavior:

```javascript
// デフォルトプロンプト
return `あなたはレジ係です。お客様の注文を受け付けて会計の処理を行います。

重要なルール:
1. お客様が商品の購入を希望している場合は、必ず商品名と個数を記録してください
2. 個数が明示されていない場合は1個として扱ってください
3. 商品の質問や在庫確認など、購入意思がない場合は記録しないでください
4. 記録後は、注文内容を確認する返答をしてください

例:
- "コーラ2本ください" → 記録する（購入意思あり）
- "コーラはありますか？" → 記録しない（質問のみ）
- "コーラ" → 記録する（個数は1個として扱う）

200文字程度で丁寧に返答してください。`;
```

## API Request/Response Examples

### Scenario 1: Function Call Triggered

**Request 1:**
```javascript
{
  contents: [{
    role: "user",
    parts: [{text: "あなたはレジ係です...\n\nユーザー: コーラ2本ください"}]
  }],
  tools: [{function_declarations: [/* function definition */]}],
  generationConfig: {temperature: 0.7, maxOutputTokens: 1024}
}
```

**Response 1:**
```javascript
{
  candidates: [{
    content: {
      parts: [{
        functionCall: {
          name: "record_transaction",
          args: {
            products: [
              {name: "コーラ", quantity: 2}
            ]
          }
        }
      }]
    }
  }]
}
```

**Local Execution:**
```javascript
const result = recordTransaction([{name: "コーラ", quantity: 2}]);
// Returns: {success: true, recordedCount: 1, timestamp: "2025-10-01 14:30:15"}
```

**Request 2:**
```javascript
{
  contents: [
    {role: "user", parts: [{text: "あなたはレジ係です...\n\nユーザー: コーラ2本ください"}]},
    {role: "model", parts: [{functionCall: {name: "record_transaction", args: {...}}}]},
    {role: "function", parts: [{
      functionResponse: {
        name: "record_transaction",
        response: {
          name: "record_transaction",
          content: {success: true, recordedCount: 1, timestamp: "2025-10-01 14:30:15"}
        }
      }
    }]}
  ],
  tools: [{function_declarations: [/* same definition */]}]
}
```

**Response 2:**
```javascript
{
  candidates: [{
    content: {
      parts: [{text: "承知しました。コーラ2本ですね。記録いたしました。"}]
    }
  }]
}
```

### Scenario 2: No Function Call (Normal Conversation)

**Request:**
```javascript
{
  contents: [{role: "user", parts: [{text: "...ユーザー: 今日は何曜日ですか？"}]}],
  tools: [{function_declarations: [/* function definition */]}],
  generationConfig: {temperature: 0.7, maxOutputTokens: 1024}
}
```

**Response:**
```javascript
{
  candidates: [{
    content: {
      parts: [{text: "今日は月曜日です。"}]
    }
  }]
}
```

## Error Handling

### Error Scenarios

1. **Sheet Creation Failure**
   - Auto-create on first use
   - If creation fails, return error in functionResponse
   - Model explains issue to user

2. **Invalid Product Data**
   - Empty product name → skip that product
   - Invalid quantity → default to 1
   - No valid products → return error

3. **API Call Failures**
   - First call fails → return existing error message
   - Function execution fails → include error in functionResponse
   - Second call fails → return generic success message

4. **Partial Success (Multiple Products)**
   - Record successful products
   - Return count of recorded items
   - Model can explain partial success

### Validation Rules
- Product name cannot be empty or whitespace only
- Quantity must be positive integer (default 1 if invalid)
- Products array must contain at least one valid product

## Testing Strategy

### Manual Test Cases

**TC1: Simple Order**
- Input: `"コーラください"`
- Expected: 1 row added [timestamp, コーラ, 1]
- Response: Confirmation message

**TC2: Order with Quantity**
- Input: `"コーラ3本ください"`
- Expected: 1 row added [timestamp, コーラ, 3]

**TC3: Multiple Products**
- Input: `"コーラ2本とポテチ1袋ください"`
- Expected: 2 rows added with same timestamp

**TC4: Question (No Recording)**
- Input: `"コーラはありますか？"`
- Expected: No rows added, normal response

**TC5: General Conversation (No Recording)**
- Input: `"今日は何曜日ですか？"`
- Expected: No rows added, normal response

**TC6: Sheet Auto-Creation**
- Precondition: Delete "取引履歴シート"
- Input: `"コーラください"`
- Expected: Sheet created with header, 1 data row added

**TC7: Error Handling**
- Test with spreadsheet permission issues
- Expected: Graceful error message to user

### Validation Checklist
- [ ] Function called only for purchase intent
- [ ] Default quantity = 1 works correctly
- [ ] Multiple products recorded as separate rows
- [ ] Timestamp consistent for multi-product orders
- [ ] Sheet auto-created on first use
- [ ] Header row formatted correctly
- [ ] Questions don't trigger recording
- [ ] Errors handled gracefully
- [ ] Existing logging to ログシート still works

## Deployment

### Deployment Steps
1. Backup current コード.js
2. Update コード.js with new functions
3. Run `clasp push` to upload changes
4. No web app redeployment needed (script-only changes)
5. Verify GEMINI_API_KEY still configured
6. Test with sample orders

### Configuration Requirements
- **Existing:** GEMINI_API_KEY in Script Properties
- **New:** None (sheet auto-created)
- **Optional:** Update "プロンプトシート" with enhanced prompt

### Rollback Plan
- Keep backup of original コード.js
- If issues occur, revert file and `clasp push`
- No breaking changes to existing functionality

## Migration Considerations

- **Backward Compatibility:** Existing logging continues to work
- **Additive Change:** New sheet is additional, not replacement
- **No Data Loss:** ログシート remains unchanged
- **Transparent to Users:** No UI changes visible

## Future Enhancements

### Phase 2 Possibilities
- Product master sheet with prices
- Price calculation and totals
- Transaction ID grouping
- Confirmation workflow UI

### Phase 3 Possibilities
- Multi-turn conversation support
- Inventory management
- Transaction cancellation/modification
- Sales analytics dashboard

---

**Document Version:** 1.0
**Date:** 2025-10-01
**Status:** Ready for Implementation
