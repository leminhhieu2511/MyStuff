// Opens the side panel from the toolbar icon and adds right-click menu items for selected text.

const MENU = [
  { id: "grammar", title: "✔ Kiểm tra ngữ pháp" },
  { id: "tr-vi", title: "🌐 Dịch sang Tiếng Việt", target: "vi" },
  { id: "tr-en", title: "🌐 Dịch sang English", target: "en" },
  { id: "tr-da", title: "🌐 Dịch sang Dansk", target: "da" },
];

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "root", title: "Lang Helper", contexts: ["selection"] });
    for (const m of MENU) {
      chrome.contextMenus.create({ id: m.id, parentId: "root", title: m.title, contexts: ["selection"] });
    }
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const item = MENU.find((m) => m.id === info.menuItemId);
  if (!item || !info.selectionText) return;

  // sidePanel.open() must run synchronously inside the user gesture, before any await.
  chrome.sidePanel.open({ windowId: tab.windowId });

  chrome.storage.session.set({
    pending: {
      action: item.id === "grammar" ? "grammar" : "translate",
      target: item.target,
      text: info.selectionText,
      at: Date.now(), // makes every click a change, even for the same text
    },
  });
});
