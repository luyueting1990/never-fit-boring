// Clicking the toolbar icon opens the side panel and grants access to the current tab only
// (activeTab). The panel reads the page as soon as it opens.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
