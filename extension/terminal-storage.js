// Keep growing local receipts and previews in the existing private database.
export function createTerminalStorage(browserStore, database) {
  const previewKey = 'mcpPreviews';
  const journal = {
    async get(key) {
      const stored = await database.get(key);
      return stored ?? (await browserStore.get(key))[key];
    },
    set: (key, value) => database.set(key, value)
  };

  const bridge = {
    async get(key) {
      if (key === previewKey) return { [previewKey]: await journal.get(previewKey) };
      return browserStore.get(key);
    },
    async set(values) {
      const { mcpPreviews, ...settings } = values;
      if (mcpPreviews !== undefined) await journal.set(previewKey, mcpPreviews);
      if (Object.keys(settings).length > 0) await browserStore.set(settings);
    },
    remove: key => key === previewKey ? journal.set(previewKey, {}) : browserStore.remove(key)
  };

  return { journal, bridge };
}