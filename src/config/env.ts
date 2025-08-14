/**
 * Environment configuration for the Chrome Extension
 * Access environment variables with proper fallbacks
 */

export const env = {
  // OpenAI API Key
  OPENAI_API_KEY: import.meta.env.VITE_OPENAI_API_KEY || '',
  
  // Gemini API Key
  GEMINI_API_KEY: import.meta.env.VITE_GEMINI_API_KEY || '',

  // Groq API Key
  GROQ_API_KEY: import.meta.env.VITE_GROQ_API_KEY || '',
  
  // Default model
  DEFAULT_MODEL: import.meta.env.VITE_DEFAULT_MODEL || 'openai_3.5_turbo',
  
  // Helper function to check if API keys are available
  hasOpenAIKey: () => !!import.meta.env.VITE_OPENAI_API_KEY,
  hasGeminiKey: () => !!import.meta.env.VITE_GEMINI_API_KEY,
  hasGroqKey: () => !!import.meta.env.VITE_GROQ_API_KEY,
  
  // Get API key for a specific model
  getApiKeyForModel: (model: string) => {
    if (model.includes('openai')) {
      return import.meta.env.VITE_OPENAI_API_KEY || ''
    }
    if (model.includes('gemini')) {
      return import.meta.env.VITE_GEMINI_API_KEY || ''
    }
    if (model.includes('groq')) {
      return import.meta.env.VITE_GROQ_API_KEY || ''
    }
    return ''
  }
} as const

export type EnvConfig = typeof env
