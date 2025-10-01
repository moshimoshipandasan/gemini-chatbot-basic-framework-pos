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

    // Function calling定義
    const tools = [{
        functionDeclarations: [{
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
    }];

    // 初回API呼び出し
    const initialPayload = {
        contents: [{
            role: "user",
            parts: [{
                text: `${systemPrompt}\n\nユーザー: ${userMessage}`
            }]
        }],
        tools: tools,
        generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1024,
        }
    };

    // デバッグ: リクエストペイロード
    console.log('=== 初回API呼び出し ===');
    console.log('URL:', url);
    console.log('Payload:', JSON.stringify(initialPayload, null, 2));

    const initialResponse = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify(initialPayload),
        muteHttpExceptions: true
    });

    // デバッグ: レスポンスステータス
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

    const firstPart = initialResult.candidates[0].content.parts[0];

    // Function callが含まれているかチェック
    if (firstPart.functionCall) {
        console.log('=== Function Call検出 ===');
        console.log('Function Call:', JSON.stringify(firstPart.functionCall, null, 2));

        // Function実行
        const functionCall = firstPart.functionCall;
        const functionResult = recordTransaction(functionCall.args.products);
        console.log('Function Result:', JSON.stringify(functionResult, null, 2));

        // Function結果を含めて再度API呼び出し
        const secondPayload = {
            contents: [
                {
                    role: "user",
                    parts: [{
                        text: `${systemPrompt}\n\nユーザー: ${userMessage}`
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
                            name: "record_transaction",
                            response: {
                                name: "record_transaction",
                                content: functionResult
                            }
                        }
                    }]
                }
            ],
            tools: tools,
            generationConfig: {
                temperature: 0.7,
                maxOutputTokens: 1024,
            }
        };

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
            // 2回目のAPI呼び出しが失敗した場合は、汎用的な成功メッセージを返す
            if (functionResult.success) {
                return `承知しました。${functionResult.recordedCount}件の商品を記録しました。`;
            } else {
                return `申し訳ございません。記録中にエラーが発生しました: ${functionResult.error}`;
            }
        }

        const finalText = secondResult.candidates[0].content.parts[0].text;
        console.log('Final Response Text:', finalText);
        return finalText;
    } else {
        // Function callがない場合は通常のテキストレスポンス
        console.log('=== 通常のテキストレスポンス ===');
        console.log('Text Response:', firstPart.text);
        return firstPart.text;
    }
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
