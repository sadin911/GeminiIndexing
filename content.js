// Gemini ToC Extension - Content Script (V20: Robust Bracket Balancing, URLs Safe, Last-One Wins)

console.log("Gemini ToC: Content script loaded.");

class ChatAutomator {
    async ask(chatItems) {
        // JSON Prompt - Explicitly request Code Block
        const prompt = `
        [SYSTEM COMMAND]
        Analyze the conversation. Group user questions into topics.
        Return a JSON ARRAY wrapped in a markdown code block.
        Format:
        \`\`\`json
        [
          { "topic": "Section Name", "items": ["User Question 1", "User Question 2"] }
        ]
        \`\`\`
        Quote questions EXACTLY as they appear in the chat. Do not summarize.
        Escape any double quotes in the content.
        `;

        try {
            const inputArea = document.querySelector('div[contenteditable="true"], textarea');
            if (!inputArea) throw new Error("Could not find input box.");

            inputArea.focus();
            document.execCommand('insertText', false, prompt);

            await new Promise(r => setTimeout(r, 500));

            const sendBtn = document.querySelector('button[aria-label="Send message"], button[class*="send"]');
            if (sendBtn) {
                sendBtn.click();
            } else {
                const enterEvent = new KeyboardEvent('keydown', {
                    bubbles: true, cancelable: true, keyCode: 13
                });
                inputArea.dispatchEvent(enterEvent);
            }
            return true;
        } catch (e) {
            console.error("Automation Error:", e);
            throw e;
        }
    }
}

class GeminiToC {
    constructor() {
        this.sidebar = null;
        this.contentList = null;
        this.isCollapsed = false;
        this.observer = null;
        this.typingTimer = null;
        this.subjectMarkers = {};
        this.aiGroups = {};
        this.automator = new ChatAutomator();

        this.init();
    }

    init() {
        this.createSidebar();
        this.scanChat();
        this.observeChat();
        setInterval(() => this.scanChat(), 5000);
    }

    createSidebar() {
        if (document.getElementById('gemini-toc-sidebar')) return;

        const sidebar = document.createElement('div');
        sidebar.id = 'gemini-toc-sidebar';

        const header = document.createElement('div');
        header.id = 'gemini-toc-header';

        const titleArea = document.createElement('div');
        titleArea.style.display = 'flex';
        titleArea.style.alignItems = 'center';

        const title = document.createElement('span');
        title.className = 'toc-title-text';
        title.innerText = 'ToC';

        // --- SPLIT BUTTONS ---

        const btnRow = document.createElement('div');
        btnRow.className = 'toc-btn-row';

        // 1. Ask Button (Secondary)
        const askBtn = document.createElement('button');
        askBtn.innerText = '✨ Ask';
        askBtn.className = 'toc-btn toc-btn-secondary';
        askBtn.title = 'Ask Gemini (JSON Block Mode)';
        askBtn.onclick = () => this.handleAsk();

        // 2. Scan Button (Primary)
        const scanBtn = document.createElement('button');
        scanBtn.innerText = '📥 Scan JSON';
        scanBtn.className = 'toc-btn toc-btn-primary';
        scanBtn.title = 'Scan the JSON code block';
        scanBtn.onclick = () => this.scanLastResponse();

        btnRow.appendChild(askBtn);
        btnRow.appendChild(scanBtn);

        header.innerHTML = '';

        const leftGroup = document.createElement('div');
        leftGroup.style.display = 'flex';
        leftGroup.style.alignItems = 'center';

        leftGroup.appendChild(title);
        leftGroup.appendChild(btnRow);

        const toggle = document.createElement('button');
        toggle.id = 'gemini-toc-toggle';
        toggle.innerHTML = '&#9776;';
        toggle.onclick = () => this.toggleSidebar();

        header.appendChild(leftGroup);
        header.appendChild(toggle);

        const content = document.createElement('div');
        content.id = 'gemini-toc-content';

        sidebar.appendChild(header);
        sidebar.appendChild(content);
        document.body.appendChild(sidebar);

        this.sidebar = sidebar;
        this.contentList = content;
    }

    async handleAsk() {
        if (!confirm("Start JSON Auto-Ask?")) return;
        try {
            await this.automator.ask();
        } catch (e) {
            alert("Failed to ask: " + e.message);
        }
    }

    toggleSidebar() {
        this.isCollapsed = !this.isCollapsed;
        this.sidebar.classList.toggle('collapsed', this.isCollapsed);
    }

    scanLastResponse() {
        // Strict Selectors for MODEL ONLY
        const selectors = [
            '.model-response-text',
            '[data-test-id="model-response-content"]',
            '[data-test-id="model-response"]',
            'model-response'
        ];

        let targetNode = null;

        // Try strict selectors first
        for (let sel of selectors) {
            const nodes = document.querySelectorAll(sel);
            if (nodes.length > 0) {
                targetNode = nodes[nodes.length - 1];
                break;
            }
        }

        // Fallback: search all textual containers but exclude user-query
        if (!targetNode) {
            const allNodes = document.body.querySelectorAll('*');
            // Traverse backwards
            for (let i = allNodes.length - 1; i >= 0; i--) {
                const node = allNodes[i];
                // Skip if obviously a button, script, or user input
                if (node.tagName === 'BUTTON' || node.tagName === 'SCRIPT' || node.tagName === 'STYLE') continue;

                // Exclude User Query
                if (node.classList.contains('user-query') || node.classList.contains('query-text') || node.getAttribute('data-test-id') === 'user-query') continue;

                // Heuristic: Model response usually has the markdown block
                // Check if it's large enough and contains JSON signature
                // V16: Explicitly ignore the "Template JSON" from the prompt
                if (node.innerText &&
                    node.innerText.length > 50 &&
                    node.innerText.includes('```json') &&
                    !node.innerText.includes('[SYSTEM COMMAND]') &&
                    !node.innerText.includes('"topic": "Section Name"') // Ignore Template
                ) {
                    targetNode = node;
                    break;
                }
            }
        }

        let text = targetNode ? targetNode.innerText : document.body.innerText;

        if (!text || text.length < 10) {
            alert("No chat response found! \n\nPlease ask Gemini first.");
            return;
        }

        const groups = this.parseJSON(text);
        if (!groups) return;

        this.applyGroups(groups);
    }

    parseJSON(text) {
        try {
            let candidates = [];

            // 1. Extract all ```json ... ``` blocks
            // V18 Fix: Previous regex stopped at the first ']', breaking nested arrays.
            // Now we capture the FULL content between backticks and trim manually.
            const codeBlockRegex = /```(?:json)?\s*([\s\S]*?)\s*```/g;
            let match;
            while ((match = codeBlockRegex.exec(text)) !== null) {
                let blockContent = match[1];
                const start = blockContent.indexOf('[');
                if (start !== -1) {
                    // V20: Use Bracket Balancing to find the TRUE end of the JSON array.
                    // This prevents capturing garbage text after the array (e.g. "Note: ... [link]")
                    let depth = 0;
                    let inString = false;
                    let escape = false;
                    let end = -1;

                    for (let i = start; i < blockContent.length; i++) {
                        const char = blockContent[i];
                        if (escape) { escape = false; continue; }
                        if (char === '\\') { escape = true; continue; }
                        if (char === '"') { inString = !inString; continue; }
                        if (inString) continue;

                        if (char === '[') depth++;
                        else if (char === ']') {
                            depth--;
                            if (depth === 0) {
                                end = i;
                                break;
                            }
                        }
                    }

                    if (end !== -1) {
                        candidates.push(blockContent.substring(start, end + 1));
                    } else {
                        // Fallback if unbalanced
                        candidates.push(blockContent);
                    }
                }
            }

            // 2. Fallback: Try to capture raw JSON array if code blocks missing (or backticks stripped)
            if (candidates.length === 0) {
                const possibleStarts = [];
                let idx = text.indexOf('[');
                while (idx !== -1) {
                    possibleStarts.push(idx);
                    idx = text.indexOf('[', idx + 1);
                }

                // Check up to last 20 starts (sufficient for deep nesting)
                // We iterate backwards to prioritize recent content, but we must reach the root [
                const searchLimit = Math.max(0, possibleStarts.length - 20);

                for (let i = possibleStarts.length - 1; i >= searchLimit; i--) {
                    const start = possibleStarts[i];

                    // Use Bracket Balancing to find matching ']'
                    let depth = 0;
                    let inString = false;
                    let escape = false;
                    let end = -1;

                    for (let j = start; j < text.length; j++) {
                        const char = text[j];
                        if (escape) { escape = false; continue; }
                        if (char === '\\') { escape = true; continue; }
                        if (char === '"') { inString = !inString; continue; }
                        if (inString) continue;

                        if (char === '[') depth++;
                        else if (char === ']') {
                            depth--;
                            if (depth === 0) {
                                end = j;
                                break;
                            }
                        }
                    }

                    if (end !== -1) {
                        candidates.push(text.substring(start, end + 1));
                    }
                }
            }

            let bestData = null;

            // V17: User requested "Read only the last one" to avoid confusion.
            // So we reverse the candidates (Last found block first) and pick the first valid one.
            candidates.reverse();

            candidates.reverse();

            // Helper to clean and parse
            const attemptParse = (str, label) => {
                try {
                    if (str.includes("User Question 1") || str.includes("Section Name")) {
                        console.warn(`${label}: Template detected.`);
                        return null;
                    }
                    // Cleanup
                    let clean = str.replace(/&nbsp;/g, ' ');
                    clean = clean.replace(/\n/g, ' ');

                    const d = JSON.parse(clean);
                    if (Array.isArray(d)) {
                        let c = 0;
                        d.forEach(g => { if (g.items) c += g.items.length; });
                        if (c > 0) return d;
                    }
                } catch (e) {
                    console.warn(`${label}: Parsing failed - ${e.message}`);
                    console.log("Failed JSON Content:", str); // V21: Visible Logging
                }
                return null;
            };

            candidates.forEach((jsonStr, index) => {
                if (bestData) return;

                // Strategy A: Trusted Bracket Balancer (from V20)
                // (Already applied in extraction phase if confident)
                // But since 'jsonStr' comes from candidates, it was extracted via Balancer or Full content.
                // If it fails, we try to re-trim it.

                // 1. Try As-Is (Balancer result)
                const resA = attemptParse(jsonStr, `Candidate ${index} (Original)`);
                if (resA) { bestData = resA; return; }

                // 2. Try "Last Bracket" Fallback
                // (Fixes "Unexpected non-whitespace" if Balancer included trailing text)
                const start = jsonStr.indexOf('[');
                const end = jsonStr.lastIndexOf(']');
                if (start !== -1 && end !== -1 && end > start) {
                    const trimmed = jsonStr.substring(start, end + 1);
                    if (trimmed.length < jsonStr.length) { // Only if different
                        const resB = attemptParse(trimmed, `Candidate ${index} (Trimmed)`);
                        if (resB) { bestData = resB; return; }
                    }
                }
            });

            if (!bestData) {
                if (candidates.length > 0) {
                    throw new Error("Found blocks but they were all invalid or templates. Check Console (F12) for details.");
                } else {
                    throw new Error("No JSON code blocks found.");
                }
            }
            return bestData;
        } catch (e) {
            console.error("JSON Parse Error:", e);
            alert("Failed to parse JSON!\n\nReason: " + e.message + "\n\nTip: Press F12 to see specific parsing errors in Console.");
            return null;
        }
    }

    // --- Helpers ---
    normalize(str) {
        return str.toLowerCase().replace(/\s/g, '');
    }

    getBigrams(str) {
        const clean = this.normalize(str);
        const bigrams = new Set();
        for (let i = 0; i < clean.length - 1; i++) bigrams.add(clean.substring(i, i + 2));
        return bigrams;
    }

    getSimilarity(g1, g2) {
        if (g1.size === 0 || g2.size === 0) return 0;
        let intersection = 0;
        g1.forEach(bg => { if (g2.has(bg)) intersection++; });
        return (2 * intersection) / (g1.size + g2.size);
    }

    applyGroups(jsonGroups) {
        // V15: Categorical Grouping Support
        this.topicMap = {};
        this.orderedTopics = []; // Keep track of JSON order

        // Populate orderedTopics and topicMap
        jsonGroups.forEach(group => {
            if (!this.orderedTopics.includes(group.topic)) {
                this.orderedTopics.push(group.topic);
            }
            if (!group.items) return;
            group.items.forEach(itemText => {
                const key = this.normalize(itemText);
                if (key.length > 0) {
                    this.topicMap[key] = group.topic;
                }
            });
        });

        const mappedCount = Object.keys(this.topicMap).length;
        console.log(`GeminiToC: Mapped ${mappedCount} items. Topics: ${this.orderedTopics.join(', ')}`);

        if (mappedCount > 0) {
            alert(`Success! Organized into ${this.orderedTopics.length} Topics.`);
            this.contentList.innerHTML = '';
            this.scanChat();
        } else {
            alert(`Parsed correctly but found no valid items.`);
        }
    }

    findTopic(text) {
        // Helper to find topic using Map or Fuzzy
        const cleanText = this.normalize(text);

        // 1. Exact Match
        for (let [key, topic] of Object.entries(this.topicMap || {})) {
            if (cleanText.includes(key) || key.includes(cleanText)) return topic;
        }

        // 2. Fuzzy Match
        const textBigrams = this.getBigrams(text);
        let bestScore = 0;
        let bestTopic = null;
        for (let [key, topic] of Object.entries(this.topicMap || {})) {
            // Optimization: Cache bigrams if needed, but for <100 items it's fine
            const keyBigrams = this.getBigrams(key);
            const score = this.getSimilarity(textBigrams, keyBigrams);
            if (score > 0.6 && score > bestScore) {
                bestScore = score;
                bestTopic = topic;
            }
        }
        return bestTopic;
    }

    scanChat() {
        if (!this.contentList) return;
        const scrollTop = this.contentList.scrollTop;
        this.contentList.innerHTML = '';

        // 1. Capture All Nodes
        const interestingNodes = document.querySelectorAll('.user-query, .query-text, h2, h3, strong, [data-test-id="user-query"]');
        if (interestingNodes.length === 0) return;

        // 2. Build Logical Units (Question + Responses)
        const units = [];
        let currentUnit = null;

        interestingNodes.forEach(node => {
            let isUser = false;
            if (node.classList.contains('user-query') || node.classList.contains('query-text') || node.getAttribute('data-test-id') === 'user-query') {
                isUser = true;
            }

            if (!node.id) node.id = 'toc-item-' + Math.random().toString(36).substr(2, 9);
            const text = node.innerText.trim();
            if (!text) return;
            if (text.includes('[SYSTEM COMMAND]')) return;

            if (isUser) {
                // Determine Topic
                let topic = "Uncategorized";
                if (this.subjectMarkers[node.id]) {
                    topic = this.subjectMarkers[node.id];
                } else if (this.topicMap) {
                    const found = this.findTopic(text);
                    if (found) topic = found;
                }

                currentUnit = {
                    id: node.id,
                    node: node,
                    text: text,
                    shortText: text.substring(0, 50) + (text.length > 50 ? '...' : ''),
                    topic: topic,
                    responses: []
                };
                units.push(currentUnit);
            } else {
                // Append header/sub-item to current user unit
                if (currentUnit) {
                    currentUnit.responses.push({
                        text: text.substring(0, 50) + (text.length > 50 ? '...' : ''),
                        node: node
                    });
                }
            }
        });

        // 3. Bucket by Topic
        const buckets = {};
        // Init buckets from JSON order
        (this.orderedTopics || []).forEach(t => buckets[t] = []);
        buckets["Uncategorized"] = [];

        // Sort units into buckets
        units.forEach(u => {
            if (!buckets[u.topic]) buckets[u.topic] = [];
            buckets[u.topic].push(u);
        });

        // 4. Render Sorted
        // Merge ordered topics with any keys found dynamically
        const allKeys = [...(this.orderedTopics || [])];
        Object.keys(buckets).forEach(k => {
            if (!allKeys.includes(k) && k !== "Uncategorized") allKeys.push(k);
        });
        if (buckets["Uncategorized"].length > 0) allKeys.push("Uncategorized");

        allKeys.forEach(topic => {
            const groupUnits = buckets[topic] || [];
            if (groupUnits.length === 0) return;

            // Create Topic Header
            const subjectDiv = document.createElement('div');
            subjectDiv.className = 'toc-subject-group';
            const subjectTitle = document.createElement('div');
            subjectTitle.className = 'toc-item level-0-subject';
            subjectTitle.innerText = topic;
            subjectTitle.onclick = () => subjectDiv.classList.toggle('collapsed');

            const queryContainer = document.createElement('div');
            queryContainer.className = 'toc-subject-content';

            subjectDiv.appendChild(subjectTitle);
            subjectDiv.appendChild(queryContainer);
            this.contentList.appendChild(subjectDiv);

            // Render Units
            groupUnits.forEach(u => {
                const groupDiv = document.createElement('div');
                groupDiv.className = 'toc-query-group';

                const titleWrapper = document.createElement('div');
                titleWrapper.className = 'toc-item-wrapper level-1';
                const titleLink = document.createElement('span');
                titleLink.className = 'toc-link-text';
                titleLink.innerText = u.shortText;
                titleLink.onclick = (e) => { e.preventDefault(); u.node.scrollIntoView({ behavior: 'smooth', block: 'center' }); };

                // Add Button
                const addSubjectBtn = document.createElement('span');
                addSubjectBtn.className = 'toc-add-subject-btn';
                addSubjectBtn.innerHTML = '+';
                addSubjectBtn.title = 'Rename / Regroup';
                addSubjectBtn.onclick = (e) => {
                    e.stopPropagation();
                    const name = prompt("Manual Group Name:", u.topic);
                    if (name) { this.subjectMarkers[u.id] = name; this.scanChat(); }
                };

                titleWrapper.appendChild(titleLink);
                titleWrapper.appendChild(addSubjectBtn);

                const subContainer = document.createElement('div');
                subContainer.className = 'toc-subgroups';

                // Render Responses
                u.responses.forEach(r => {
                    const subLink = document.createElement('div');
                    subLink.className = 'toc-item level-2';
                    subLink.innerText = r.text;
                    subLink.onclick = (e) => { e.preventDefault(); r.node.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
                    subContainer.appendChild(subLink);
                });

                groupDiv.appendChild(titleWrapper);
                groupDiv.appendChild(subContainer);
                queryContainer.appendChild(groupDiv);
            });
        });

        this.contentList.scrollTop = scrollTop;
    }

    observeChat() {
        if (!document.body) return;
        if (this.observer) this.observer.disconnect();
        this.observer = new MutationObserver((mutations) => {
            if (this.typingTimer) clearTimeout(this.typingTimer);
            this.typingTimer = setTimeout(() => this.scanChat(), 500);
        });
        // Observer config: watch for childList changes (new messages)
        this.observer.observe(document.body, { childList: true, subtree: true });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new GeminiToC());
} else {
    new GeminiToC();
}
