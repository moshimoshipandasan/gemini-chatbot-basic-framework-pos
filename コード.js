// Web App エントリーポイント
function doGet() {
    return HtmlService.createTemplateFromFile('index')
        .evaluate()
        .setTitle('チャットボット')
        .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// HTMLインクルード用
function include(filename) {
    return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// メッセージ処理
function processMessage(userMessage) {
    try {
        // APIキー取得
        const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
        if (!apiKey) throw new Error('APIキーが未設定です');

        // プロンプト取得（エラー時はデフォルト使用）
        let systemPrompt = getSystemPrompt();

        // Gemini API呼び出し
        const response = callGeminiAPI(apiKey, systemPrompt, userMessage);

        // ログ記録（エラーが出ても続行）
        try {
            logToSheet(userMessage, response);
        } catch (logError) {
            console.error('ログ記録エラー:', logError);
        }

        return response;
    } catch (error) {
        console.error('処理エラー:', error);
        return 'すみません、一時的な問題が発生しています。しばらくしてからもう一度お試しください。';
    }
}

// Gemini API呼び出し
function callGeminiAPI(apiKey, systemPrompt, userMessage) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp:generateContent?key=${apiKey}`;

    function toPlainValue(value) {
        if (value === null || value === undefined) {
            return value;
        }
        if (Array.isArray(value)) {
            return value.map(toPlainValue);
        }
        if (typeof value === 'object') {
            if (Object.prototype.hasOwnProperty.call(value, 'structValue')) {
                const fields = value.structValue.fields || {};
                const result = {};
                Object.keys(fields).forEach((key) => {
                    result[key] = toPlainValue(fields[key]);
                });
                return result;
            }
            if (Object.prototype.hasOwnProperty.call(value, 'listValue')) {
                const list = value.listValue.values || [];
                return list.map(toPlainValue);
            }
            if (Object.prototype.hasOwnProperty.call(value, 'stringValue')) {
                return value.stringValue;
            }
            if (Object.prototype.hasOwnProperty.call(value, 'numberValue')) {
                return value.numberValue;
            }
            if (Object.prototype.hasOwnProperty.call(value, 'boolValue')) {
                return value.boolValue;
            }
            if (Object.prototype.hasOwnProperty.call(value, 'nullValue')) {
                return null;
            }
            const plain = {};
            Object.keys(value).forEach((key) => {
                plain[key] = toPlainValue(value[key]);
            });
            return plain;
        }
        if (typeof value === 'string') {
            const trimmed = value.trim();
            if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
                try {
                    return toPlainValue(JSON.parse(trimmed));
                } catch (error) {
                    console.warn('Function args JSON parse failed:', error);
                }
            }
        }
        return value;
    }

    function sanitizeProducts(rawProducts) {
        const products = Array.isArray(rawProducts) ? rawProducts : [];
        return products.map((product) => {
            const name = product && product.name ? String(product.name).trim() : '';
            const quantityValue = product && product.quantity !== undefined ? Number(product.quantity) : 1;
            const quantity = (Number.isFinite(quantityValue) && quantityValue > 0) ? Math.floor(quantityValue) : 1;
            return { name, quantity };
        }).filter((product) => product.name);
    }

    function resolveRawProducts(normalizedArgs) {
        if (!normalizedArgs) {
            return [];
        }

        if (Array.isArray(normalizedArgs)) {
            return normalizedArgs;
        }

        if (Array.isArray(normalizedArgs.products)) {
            return normalizedArgs.products;
        }

        if (normalizedArgs.products && typeof normalizedArgs.products === 'object') {
            const productValues = Object.values(normalizedArgs.products).filter((value) => value && typeof value === 'object');
            if (productValues.length) {
                return productValues;
            }
        }

        if (Array.isArray(normalizedArgs.items)) {
            return normalizedArgs.items;
        }

        if (normalizedArgs.items && typeof normalizedArgs.items === 'object') {
            const itemValues = Object.values(normalizedArgs.items).filter((value) => value && typeof value === 'object');
            if (itemValues.length) {
                return itemValues;
            }
        }

        if (normalizedArgs.product) {
            return [normalizedArgs.product];
        }

        if (typeof normalizedArgs === 'object') {
            const objectValues = Object.values(normalizedArgs).filter((value) => value && typeof value === 'object');
            const looksLikeProductList = objectValues.length > 0 && objectValues.every((value) => value && typeof value === 'object' && (value.name || value.quantity));
            if (looksLikeProductList) {
                return objectValues;
            }
        }

        return [];
    }

    function extractProductsFromText(text) {
        if (!text) {
            return [];
        }

        const normalized = text
            .replace(/[０-９]/g, (digit) => String.fromCharCode(digit.charCodeAt(0) - 0xFF10 + 0x30))
            .replace(/\s+/g, ' ')
            .trim();
        if (!normalized) {
            return [];
        }

        const segments = normalized
            .split(/(?:[,\u3001\uFF0C\u3002]|と|そして|及び)/)
            .map((segment) => segment.trim())
            .filter(Boolean);
        const products = [];

        const cleanup = (value) => value
            .replace(/(\u3092\u304f\u3060\u3055\u3044|\u3092\u304a\u9858\u3044\u3057\u307e\u3059|\u304a\u9858\u3044\u3057\u307e\u3059|\u304f\u3060\u3055\u3044|\u6b32\u3057\u3044|\u8cb7\u3044\u305f\u3044|\u8cfc\u5165\u3057\u305f\u3044|\u304f\u3060\u3055\u3044\u306d|\u3067\u3059|\u307e\u3059)$/g, '')
            .replace(/(\u3092|\u306f|\u304c|\u3063\u3066|\u3067|\u306e)$/g, '')
            .trim();

        segments.forEach((segment) => {
            if (!segment) {
                return;
            }

            const quantityMatch = segment.match(/(\d+)(?:\s*(?:\u672c|\u500b|\u70b9|\u3064|\u679a|\u53f0|kg|g|\u888b|\u7bb1|\u676f|\u76bf|\u30bb\u30c3\u30c8|\u672c\u5206)?)/);
            if (quantityMatch) {
                const quantity = parseInt(quantityMatch[1], 10) || 1;
                const nameCandidate = cleanup(segment.replace(quantityMatch[0], ''));
                if (nameCandidate) {
                    products.push({
                        name: nameCandidate,
                        quantity: quantity > 0 ? quantity : 1,
                    });
                    return;
                }
            }

            const nameCandidate = cleanup(segment);
            if (nameCandidate) {
                products.push({ name: nameCandidate, quantity: 1 });
            }
        });

        if (products.length === 0) {
            const fallbackName = cleanup(normalized);
            if (fallbackName) {
                products.push({ name: fallbackName, quantity: 1 });
            }
        }

        return products;
    }

    const toolDefinitions = [{
        functionDeclarations: [{
            name: "record_transaction",
            description: "ユーザーが商品の購入を希望している場合、会話から商品名と個数を抽出して取引履歴に記録します。商品名と個数が明確に含まれている場合のみ呼び出してください。",
            parameters: {
                type: "OBJECT",
                properties: {
                    products: {
                        type: "ARRAY",
                        description: "購入希望の商品一覧",
                        items: {
                            type: "OBJECT",
                            properties: {
                                name: {
                                    type: "STRING",
                                    description: "商品名"
                                },
                                quantity: {
                                    type: "INTEGER",
                                    description: "数量（省略時は1）"
                                }
                            },
                            required: ["name", "quantity"]
                        }
                    }
                },
                required: ["products"]
            }
        }]
    }];

    const initialContents = [{
        role: "user",
        parts: [{
            text: systemPrompt
                ? `${systemPrompt}\n\nユーザー: ${userMessage}`
                : userMessage
        }]
    }];

    const initialPayload = {
        contents: initialContents,
        tools: toolDefinitions,
        generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1024,
        }
    };

    if (systemPrompt) {
        initialPayload.systemInstruction = {
            role: "system",
            parts: [{
                text: systemPrompt
            }]
        };
    }

    console.log('=== 初回API呼び出し ===');
    console.log('URL:', url);
    console.log('Payload:', JSON.stringify(initialPayload, null, 2));

    const initialResponse = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(initialPayload),
        muteHttpExceptions: true
    });

    console.log('Response Code:', initialResponse.getResponseCode());
    console.log('Response Headers:', JSON.stringify(initialResponse.getHeaders(), null, 2));

    const responseText = initialResponse.getContentText();
    console.log('Response Body:', responseText);

    const initialResult = JSON.parse(responseText);
    console.log('Parsed Result:', JSON.stringify(initialResult, null, 2));

    if (initialResult.error) {
        console.error('API Error:', initialResult.error);
        throw new Error(initialResult.error.message);
    }

    const candidate = initialResult.candidates && initialResult.candidates[0];
    const parts = candidate && candidate.content && candidate.content.parts ? candidate.content.parts : [];
    const functionCallPart = parts.find((part) => part.functionCall);
    const textResponse = parts
        .map((part) => part.text)
        .filter(Boolean)
        .join('\n');

    if (!functionCallPart) {
        console.log('=== 通常テキストレスポンス ===');
        console.log('Text Response:', textResponse);

        const fallbackProducts = extractProductsFromText(userMessage);
        console.log('Fallback Products (no function call):', JSON.stringify(fallbackProducts, null, 2));

        if (fallbackProducts.length > 0) {
            const fallbackResult = recordTransaction(fallbackProducts);
            console.log('Fallback Function Result:', JSON.stringify(fallbackResult, null, 2));

            if (fallbackResult.success) {
                return textResponse || `記録しました。${fallbackResult.recordedCount}件の取引を登録しました。`;
            }

            return `記録処理中にエラーが発生しました: ${fallbackResult.error}`;
        }

        return textResponse || '回答を生成できませんでした。';
    }

    console.log('=== Function Call検出 ===');
    console.log('Function Call:', JSON.stringify(functionCallPart.functionCall, null, 2));

    const functionCall = functionCallPart.functionCall;
    const normalizedArgs = toPlainValue(functionCall.args);
    const rawProducts = resolveRawProducts(normalizedArgs);
    let sanitizedProducts = sanitizeProducts(rawProducts);
    console.log('Normalized Args:', JSON.stringify(normalizedArgs, null, 2));
    console.log('Raw Products:', JSON.stringify(rawProducts, null, 2));
    console.log('Sanitized Products:', JSON.stringify(sanitizedProducts, null, 2));

    if (sanitizedProducts.length === 0) {
        console.warn('Function call args did not contain valid products. Falling back to text parsing.');
        sanitizedProducts = extractProductsFromText(userMessage);
        console.log('Fallback Products:', JSON.stringify(sanitizedProducts, null, 2));
    }

    if (!sanitizedProducts || sanitizedProducts.length === 0) {
        return '商品情報を読み取れませんでした。商品名と数量を教えてください。';
    }

    const functionResult = recordTransaction(sanitizedProducts);
    console.log('Function Result:', JSON.stringify(functionResult, null, 2));

    const followUpContents = [
        {
            role: "user",
            parts: [{
                text: userMessage
            }]
        },
        {
            role: "model",
            parts: [{
                functionCall: functionCall
            }]
        },
        {
            role: "function",
            parts: [{
                functionResponse: {
                    name: functionCall.name,
                    response: {
                        name: functionCall.name,
                        content: [{
                            json: functionResult
                        }]
                    }
                }
            }]
        }
    ];

    const secondPayload = {
        contents: followUpContents,
        tools: toolDefinitions,
        generationConfig: initialPayload.generationConfig
    };

    if (systemPrompt) {
        secondPayload.systemInstruction = initialPayload.systemInstruction;
    }

    console.log('=== 2回目API呼び出し ===');
    console.log('Second Payload:', JSON.stringify(secondPayload, null, 2));

    const secondResponse = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(secondPayload),
        muteHttpExceptions: true
    });

    console.log('Second Response Code:', secondResponse.getResponseCode());
    console.log('Second Response Headers:', JSON.stringify(secondResponse.getHeaders(), null, 2));

    const secondResponseText = secondResponse.getContentText();
    console.log('Second Response Body:', secondResponseText);

    const secondResult = JSON.parse(secondResponseText);
    console.log('Second Parsed Result:', JSON.stringify(secondResult, null, 2));

    if (secondResult.error) {
        console.error('Second API Error:', secondResult.error);
        if (functionResult.success) {
            return `記録しました。${functionResult.recordedCount}件の取引を登録しました。`;
        }
        return `取引は記録されませんでした: ${functionResult.error}`;
    }

    const finalCandidate = secondResult.candidates && secondResult.candidates[0];
    const finalText = finalCandidate && finalCandidate.content && finalCandidate.content.parts
        ? finalCandidate.content.parts.map((part) => part.text).filter(Boolean).join('\n')
        : '';

    console.log('Final Response Text:', finalText);

    if (finalText) {
        return finalText;
    }

    if (functionResult.success) {
        return `記録しました。${functionResult.recordedCount}件の取引を登録しました。`;
    }

    return '処理は完了しましたが応答を生成できませんでした。ログをご確認ください。';
}
// システムプロンプト取得
function getSystemPrompt() {
    try {
        const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('プロンプトシート');
        if (sheet) {
            const prompt = sheet.getRange('A1').getValue();
            if (prompt) return prompt;
        }
    } catch (error) {
        console.error('プロンプト取得エラー:', error);
    }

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
}

// ログ記録
function logToSheet(userMessage, botResponse) {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('ログシート');
    if (!sheet) return;

    sheet.appendRow([
        new Date(),
        userMessage,
        botResponse
    ]);
}

// 取引履歴シート取得または作成
function getOrCreateTransactionSheet() {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName('取引履歴シート');

    if (!sheet) {
        // 新規シート作成
        sheet = ss.insertSheet('取引履歴シート');

        // ヘッダー行追加
        sheet.appendRow(['タイムスタンプ', '商品名', '個数']);

        // ヘッダー書式設定
        const headerRange = sheet.getRange(1, 1, 1, 3);
        headerRange.setFontWeight('bold');
        headerRange.setBackground('#f3f3f3');
    }

    return sheet;
}

// 取引記録
function recordTransaction(products) {
    try {
        console.log('recordTransaction input:', JSON.stringify(products, null, 2));
        // 商品データ検証
        if (!products || !Array.isArray(products) || products.length === 0) {
            return { success: false, error: '商品データが不正です' };
        }

        // 取引履歴シート取得
        const sheet = getOrCreateTransactionSheet();

        // タイムスタンプ
        const timestamp = new Date();

        // 各商品を別行に記録
        let recordedCount = 0;
        products.forEach(product => {
            // 商品データ検証
            if (!product.name || product.name.trim() === '') {
                return; // 無効な商品はスキップ
            }

            const quantity = (product.quantity && product.quantity > 0) ? product.quantity : 1;

            // 行追加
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
        return { success: false, error: error.message };
    }
}


