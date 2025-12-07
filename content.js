// Gemini ToC Extension - Content Script

console.log("Gemini ToC: Content script loaded.");

class GeminiToC {
    constructor() {
        this.sidebar = null;
        this.contentList = null;
        this.isCollapsed = false;
        this.observer = null;
        this.typingTimer = null;

        this.init();
    }

    init() {
        this.createSidebar();
        this.scanChat();
        this.observeChat();

        // Fallback: Re-scan periodically in case observer misses (e.g. navigation)
        setInterval(() => this.scanChat(), 5000);
    }

    createSidebar() {
        // Prevent duplicates
        if (document.getElementById('gemini-toc-sidebar')) return;

        const sidebar = document.createElement('div');
        sidebar.id = 'gemini-toc-sidebar';

        const header = document.createElement('div');
        header.id = 'gemini-toc-header';

        const title = document.createElement('span');
        title.className = 'toc-title-text';
        title.innerText = 'Table of Contents';

        const toggle = document.createElement('button');
        toggle.id = 'gemini-toc-toggle';
        toggle.innerHTML = '&#9776;'; // Hamburger icon
        toggle.title = "Toggle Sidebar";
        toggle.onclick = () => this.toggleSidebar();

        header.appendChild(title);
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

    // CORE LOGIC: Scanning the DOM
    scanChat() {
        if (!this.contentList) return;

        // Save scroll position to prevent jumping
        const scrollTop = this.contentList.scrollTop;

        // Clear current list to rebuild
        this.contentList.innerHTML = '';

        // Strategy Update: Nested Grouping
        // We walk the DOM linearly. 
        // - Found User Query -> Start new "Topic Group"
        // - Found Header -> Add to *current* Topic Group

        const interestingNodes = document.querySelectorAll('.user-query, .query-text, h2, h3, strong');

        if (interestingNodes.length === 0) return;

        let currentGroupContainer = null;

        interestingNodes.forEach(node => {
            // Determine type
            let isUser = false;
            // Robust check for user query class or attribute
            if (node.classList.contains('user-query') ||
                node.classList.contains('query-text') ||
                node.getAttribute('data-test-id') === 'user-query') {
                isUser = true;
            }

            // Ensure ID
            if (!node.id) {
                node.id = 'toc-item-' + Math.random().toString(36).substr(2, 9);
            }

            const text = node.innerText.trim();
            if (!text) return;
            const shortText = text.substring(0, 50) + (text.length > 50 ? '...' : '');

            if (isUser) {
                // --- LEVEL 1: NEW MAIN TOPIC ---

                // 1. Container for the whole block (Title + Children)
                const groupDiv = document.createElement('div');
                groupDiv.className = 'toc-group';

                // 2. The Title (Level 1 Link)
                const titleLink = document.createElement('div');
                titleLink.className = 'toc-item level-1';
                titleLink.innerText = shortText;
                titleLink.title = text;
                titleLink.onclick = (e) => {
                    e.preventDefault();
                    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
                };

                // 3. The Container for Sub-items
                const subContainer = document.createElement('div');
                subContainer.className = 'toc-subgroups';
                // Optional: indentation handled by CSS or padding here

                groupDiv.appendChild(titleLink);
                groupDiv.appendChild(subContainer);
                this.contentList.appendChild(groupDiv);

                // Set as current target for subsequent headers
                currentGroupContainer = subContainer;

            } else {
                // --- LEVEL 2: SUB-TOPIC ---
                // Must be H2/H3/Strong

                // If we have no user query yet, we can either ignore or put in a "Intro" group.
                // Let's decide to ignore "orphan" headers to keep list clean, 
                // OR create a "General" group if it occurs at start.

                if (!currentGroupContainer) {
                    // Create a phantom group for pre-chat headers (like "Welcome")
                    const groupDiv = document.createElement('div');
                    groupDiv.className = 'toc-group';
                    const subContainer = document.createElement('div');
                    subContainer.className = 'toc-subgroups';
                    groupDiv.appendChild(subContainer);
                    this.contentList.appendChild(groupDiv);
                    currentGroupContainer = subContainer;
                }

                // Filter: Ignore if inside sidebar itself
                if (this.sidebar.contains(node)) return;

                const subLink = document.createElement('div');
                subLink.className = 'toc-item level-2';
                subLink.innerText = shortText;
                subLink.title = text;
                subLink.onclick = (e) => {
                    e.preventDefault();
                    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
                };

                currentGroupContainer.appendChild(subLink);
            }
        });

        // Restore scroll position
        this.contentList.scrollTop = scrollTop;
    }
    observeChat() {
        this.observer = new MutationObserver((mutations) => {
            // Debounce
            if (this.typingTimer) clearTimeout(this.typingTimer);
            this.typingTimer = setTimeout(() => {
                this.scanChat();
            }, 500);
        });

        this.observer.observe(document.body, { childList: true, subtree: true });
    }
}

// Start
// Wait for load?
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => new GeminiToC());
} else {
    new GeminiToC();
}
