// Gemini ToC Extension - Content Script

console.log("Gemini ToC: Content script loaded.");

// --- HELPER: Gemini API Service ---
class AIService {
    constructor() {
        this.apiKey = localStorage.getItem('gemini_toc_api_key') || null;
    }

    setApiKey(key) {
        this.apiKey = key;
        localStorage.setItem('gemini_toc_api_key', key);
    }

    getApiKey() {
        return this.apiKey;
    }

    async analyzeChat(chatItems) {
        if (!this.apiKey) throw new Error("No API Key");

        const prompt = `
        You are a smart assistant organizing a chat log.
        Group the following chat items into distinct semantic TOPICS.
        Return ONLY a JSON array of objects with format: 
        [{"topic": "Short Topic Title", "ids": ["id1", "id2"]}]
        
        Rules:
        1. "ids" must match exactly.
        2. Combine small related queries into one topic.
        3. Topic title should be concise (2-4 words).
        
        Chat Log:
        ${JSON.stringify(chatItems)}
        `;

        try {
            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${this.apiKey}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }]
                })
            });

            const data = await response.json();
            if (data.error) throw new Error(data.error.message);

            const text = data.candidates[0].content.parts[0].text;
            // Clean markdown json blocks if present
            const jsonStr = text.replace(/```json/g, '').replace(/```/g, '').trim();
            return JSON.parse(jsonStr);
        } catch (e) {
            console.error("Gemini API Error:", e);
            throw e;
        }
    }
}

// --- HELPER: Text Analysis (Fallback) ---
class TextAnalyzer {
    // ... (Keep existing logic as fallback or auxiliary) ...
    // Simplified for brevity in this full file overwrite, actually strict AI is requested so local is less imp.
    // But keeping it for non-API users is good practice? User said "Local logic is bad", implies they wont use it.
    // I will include it lightly but UI will push for AI.
    constructor() {
        this.stopWords = new Set(['a', 'an', 'the', 'is', 'are']); // Minimal
    }
    tokenize(text) { return text ? text.toLowerCase().split(/\s+/) : []; }
}

class GeminiToC {
    constructor() {
        this.sidebar = null;
        this.contentList = null;
        this.isCollapsed = false;
        this.observer = null;
        this.typingTimer = null;
        this.subjectMarkers = {}; // Stores { nodeID: "Subject Name" }
        this.aiService = new AIService();
        this.aiGroups = null; // Stores AI-generated grouping { id: "Topic" }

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

        // Title + AI Button Area
        const titleArea = document.createElement('div');
        titleArea.style.display = 'flex';
        titleArea.style.alignItems = 'center';

        const title = document.createElement('span');
        title.className = 'toc-title-text';
        title.innerText = 'ToC';

        const aiButton = document.createElement('button');
        aiButton.innerText = '✨ Smart Group';
        aiButton.className = 'toc-ai-button';
        aiButton.onclick = () => this.triggerAIAnalysis();

        titleArea.appendChild(title);
        titleArea.appendChild(aiButton);

        const toggle = document.createElement('button');
        toggle.id = 'gemini-toc-toggle';
        toggle.innerHTML = '&#9776;';
        toggle.onclick = () => this.toggleSidebar();

        header.appendChild(titleArea);
        header.appendChild(toggle);

        const content = document.createElement('div');
        content.id = 'gemini-toc-content';

        sidebar.appendChild(header);
        sidebar.appendChild(content);
        document.body.appendChild(sidebar);

        this.sidebar = sidebar;
        this.contentList = content;
    }

    toggleSidebar() {
        this.isCollapsed = !this.isCollapsed;
        this.sidebar.classList.toggle('collapsed', this.isCollapsed);
    }

    async triggerAIAnalysis() {
        // 1. Check Key
        let key = this.aiService.getApiKey();
        if (!key) {
            key = prompt("Please enter your Gemini API Key (stored locally):");
            if (!key) return;
            this.aiService.setApiKey(key);
        }

        // 2. Scrape Chat
        const interestingNodes = document.querySelectorAll('.user-query, .query-text');
        const chatItems = [];
        interestingNodes.forEach(node => {
            // Ensure ID exists
            if (!node.id) node.id = 'toc-item-' + Math.random().toString(36).substr(2, 9);
            chatItems.push({ id: node.id, text: node.innerText.substring(0, 200) });
        });

        if (chatItems.length === 0) {
            alert("No chat content found to analyze.");
            return;
        }

        // 3. Call API
        const btn = document.querySelector('.toc-ai-button');
        const originalText = btn.innerText;
        btn.innerText = "Thinking...";
        btn.disabled = true;

        try {
            const groups = await this.aiService.analyzeChat(chatItems);
            // Process groups: Map ID -> Topic
            this.aiGroups = {};
            groups.forEach(g => {
                g.ids.forEach(id => {
                    this.aiGroups[id] = g.topic;
                });
            });
            alert(`AI Analysis Complete! Grouped into ${groups.length} topics.`);
            this.scanChat(); // Re-render with new AI groups
        } catch (e) {
            alert("AI Failed: " + e.message);
            // If auth error, maybe clear key?
            if (e.message.includes('400') || e.message.includes('Key')) {
                localStorage.removeItem('gemini_toc_api_key');
            }
        } finally {
            btn.innerText = originalText;
            btn.disabled = false;
        }
    }

    scanChat() {
        if (!this.contentList) return;
        const scrollTop = this.contentList.scrollTop;
        this.contentList.innerHTML = '';

        const interestingNodes = document.querySelectorAll('.user-query, .query-text, h2, h3, strong');
        if (interestingNodes.length === 0) return;

        let currentSubjectContainer = null;
        let currentQueryContainer = null;
        let lastTopicName = null;

        const createSubject = (name) => {
            const subjectDiv = document.createElement('div');
            subjectDiv.className = 'toc-subject-group';

            const subjectTitle = document.createElement('div');
            subjectTitle.className = 'toc-item level-0-subject';
            subjectTitle.innerText = name;
            subjectTitle.onclick = () => subjectDiv.classList.toggle('collapsed');

            const queryContainer = document.createElement('div');
            queryContainer.className = 'toc-subject-content';

            subjectDiv.appendChild(subjectTitle);
            subjectDiv.appendChild(queryContainer);
            this.contentList.appendChild(subjectDiv);

            return queryContainer;
        };

        // Initial "General"
        if (!this.aiGroups && Object.keys(this.subjectMarkers).length === 0) {
            currentSubjectContainer = createSubject("General");
        }

        interestingNodes.forEach(node => {
            let isUser = false;
            // Broad check
            if (node.classList.contains('user-query') || node.classList.contains('query-text') || node.getAttribute('data-test-id') === 'user-query') {
                isUser = true;
            }
            if (!node.id) node.id = 'toc-item-' + Math.random().toString(36).substr(2, 9);
            const text = node.innerText.trim();
            if (!text) return;
            const shortText = text.substring(0, 50) + (text.length > 50 ? '...' : '');

            // Determing Topic Name (Priority: Manual > AI > Default)
            let topicName = null;
            if (this.subjectMarkers[node.id]) {
                topicName = this.subjectMarkers[node.id];
            } else if (this.aiGroups && this.aiGroups[node.id]) {
                topicName = this.aiGroups[node.id];
            }

            // Create Group if Topic Changed
            if (isUser && topicName && topicName !== lastTopicName) {
                currentSubjectContainer = createSubject(topicName);
                lastTopicName = topicName;
            } else if (isUser && !currentSubjectContainer) {
                // Fallback if AI missed this item or invalid state
                currentSubjectContainer = createSubject("Uncategorized");
            }

            if (isUser) {
                const groupDiv = document.createElement('div');
                groupDiv.className = 'toc-query-group';

                const titleWrapper = document.createElement('div');
                titleWrapper.className = 'toc-item-wrapper level-1';

                const titleLink = document.createElement('span');
                titleLink.className = 'toc-link-text';
                titleLink.innerText = shortText;
                titleLink.onclick = (e) => { e.preventDefault(); node.scrollIntoView({ behavior: 'smooth', block: 'center' }); };

                const addSubjectBtn = document.createElement('span');
                addSubjectBtn.className = 'toc-add-subject-btn';
                addSubjectBtn.innerHTML = '+';
                addSubjectBtn.onclick = (e) => {
                    e.stopPropagation();
                    const name = prompt("Manual Group Name:");
                    if (name) {
                        this.subjectMarkers[node.id] = name;
                        this.scanChat();
                    }
                };

                titleWrapper.appendChild(titleLink);
                titleWrapper.appendChild(addSubjectBtn);
                const subContainer = document.createElement('div');
                subContainer.className = 'toc-subgroups';
                groupDiv.appendChild(titleWrapper);
                groupDiv.appendChild(subContainer);

                if (currentSubjectContainer) currentSubjectContainer.appendChild(groupDiv);
                currentQueryContainer = subContainer;
            } else {
                if (!currentQueryContainer) return;
                if (this.sidebar.contains(node)) return;
                const subLink = document.createElement('div');
                subLink.className = 'toc-item level-2';
                subLink.innerText = shortText;
                subLink.onclick = (e) => { e.preventDefault(); node.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
                currentQueryContainer.appendChild(subLink);
            }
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
        this.observer.observe(document.body, { childList: true, subtree: true });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new GeminiToC());
} else {
    new GeminiToC();
}
