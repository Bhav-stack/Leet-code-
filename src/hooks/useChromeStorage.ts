import { ValidModel } from '@/constants/valid_modals'
import { env } from '@/config/env'

export const useChromeStorage = () => {
  return {
    setKeyModel: async (apiKey: string, model: ValidModel) => {
      chrome.storage.local.set({ [model]: apiKey })
    },

    getKeyModel: async (model: ValidModel) => {
      const result = await chrome.storage.local.get(model)
      const stored = result[model] as string | undefined
      // Fallback to env key if nothing in storage
      const fallback = env.getApiKeyForModel(model)
      return { model: model, apiKey: stored ?? fallback }
    },

    setSelectModel: async (model: ValidModel) => {
      await chrome.storage.local.set({ ['selectedModel']: model })
    },

    selectModel: async () => {
      const result = await chrome.storage.local.get('selectedModel')
      const selected = (result['selectedModel'] as ValidModel) || (env.DEFAULT_MODEL as ValidModel)
      // Ensure a default is persisted for future reads
      if (!result['selectedModel'] && selected) {
        await chrome.storage.local.set({ ['selectedModel']: selected })
      }
      return selected
    },
  }
}
