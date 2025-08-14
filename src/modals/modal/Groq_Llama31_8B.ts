import {
  GenerateResponseParamsType,
  GenerateResponseReturnType,
  ModalInterface,
} from '../../interface/ModalInterface'
import { createOpenAI } from '@ai-sdk/openai'
import { VALID_MODELS } from '@/constants/valid_modals'
import { generateText } from 'ai'
import { outputSchema } from '@/schema/modeOutput'

/**
 * Groq provider using OpenAI-compatible API
 * Base URL: https://api.groq.com/openai/v1
 */
export class Groq_Llama31_8B implements ModalInterface {
  name = 'groq_llama_3_1_8b_instant'
  private apiKey: string = ''

  init(apiKey: string) {
    this.apiKey = apiKey
  }

  async generateResponse(
    props: GenerateResponseParamsType
  ): GenerateResponseReturnType {
    try {
      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

      const groq = createOpenAI({
        apiKey: this.apiKey,
        baseURL: 'https://api.groq.com/openai/v1',
      })

      const modelId = VALID_MODELS.find((m) => m.name === this.name)?.model!
      // Instruct the model to emit strict JSON only
      const jsonInstruction = `You must output a single JSON object only, with keys: feedback (string), hints (array of up to 2 strings, optional), snippet (string, optional), programmingLanguage (one of: c, cpp, csharp, cs, dart, elixir, erlang, go, java, javascript, jsonp, jsx, php, python, racket, rkt, ruby, rb, rust, scala, sql, swift, typescript, tsx). No extra text. If you include snippet, it must be properly formatted with newlines and indentation (not minified or on a single line).`

      // Trim long extracted code to reduce TPM usage
      const extracted = (props.extractedCode || '').slice(0, 8000)
      // Keep only last few user/assistant messages to keep context lean
      const tailMessages = props.messages.slice(-6)

      const messages = [
        { role: 'system' as const, content: props.systemPrompt },
        {
          role: 'system' as const,
          content: `extractedCode (this code is written by user, truncated): ${extracted}`,
        },
        { role: 'system' as const, content: jsonInstruction },
        ...tailMessages,
        { role: 'user' as const, content: props.prompt },
      ]

      // Helper to run generateText with rate-limit handling
      const runWithRetry = async (msgs: typeof messages) => {
        const maxAttempts = 3
        let attempt = 0
        let lastErr: any
        while (attempt < maxAttempts) {
          try {
            return await generateText({ model: groq(modelId), messages: msgs })
          } catch (e: any) {
            lastErr = e
            const msg = String(e?.message || '')
            const waitMatch = msg.match(/try again in ([0-9.]+)s/i)
            const waitSec = waitMatch ? parseFloat(waitMatch[1]) : 10.5
            // Only backoff on rate-limit like errors
            if (/rate limit/i.test(msg)) {
              await sleep(Math.min(15000, (waitSec || 10.5) * 1000))
              attempt++
              continue
            }
            throw e
          }
        }
        throw lastErr
      }

      const resp = await runWithRetry(messages)
      const text = resp.text.trim()

      const tryParse = (raw: string): unknown | null => {
        // Strip code fences if present
        const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
        const content = fenceMatch ? fenceMatch[1] : raw
        let candidate = content.trim()
        // If contains any object-looking braces, try to isolate largest outer object heuristically
        const braceMatch = candidate.match(/\{[\s\S]*\}/)
        if (braceMatch) candidate = braceMatch[0]
        // Basic sanitization: remove trailing commas
        candidate = candidate.replace(/,(\s*[}\]])/g, '$1')
        try {
          return JSON.parse(candidate)
        } catch {
          return null
        }
      }

      let parsed: any | null = tryParse(text)

      // Early non-JSON fallback: if model returned plain code or a fenced block,
      // construct a minimal object to avoid a second API call (faster UX).
      if (!parsed) {
        const raw = text
        const fenceRe = /```\s*([a-zA-Z0-9+#.\-]*)?\s*\n?([\s\S]*?)```/m
        const m = raw.match(fenceRe)
        if (m) {
          const fenceLang = (m[1] || '').toLowerCase()
          let body = (m[2] || '').trim()
          // Remove any nested fences
          body = body.replace(/```[\s\S]*?```/g, '').trim() || (m[2] || '').trim()
          const map: Record<string, string> = { 'c++': 'cpp', 'c#': 'csharp', js: 'javascript' }
          const normalized = map[fenceLang] || fenceLang || undefined
          parsed = {
            feedback: raw.replace(fenceRe, '').trim(),
            hints: [],
            snippet: body,
            programmingLanguage: normalized,
          }
        } else {
          // Heuristic: looks like code -> treat whole text as snippet
          const codey = /[;{}()]{6,}/.test(raw) || /\bclass\b|\bpublic\b|\bdef\b|#include\b/.test(raw)
          if (codey) {
            parsed = {
              feedback: '',
              hints: [],
              snippet: raw.trim(),
              programmingLanguage: undefined,
            }
          }
        }
      }

      // Retry once with stricter instruction only if no parsed fallback was built
      if (!parsed) {
        const stricterMsgs = [
          { role: 'system' as const, content: `${props.systemPrompt}` },
          {
            role: 'system' as const,
            content:
              'Return ONLY a single JSON object with keys: feedback, hints (array up to 2 strings), snippet, programmingLanguage. No markdown, no comments, no backticks, no prose.',
          },
          { role: 'user' as const, content: props.prompt },
        ]
        const stricter = await runWithRetry(stricterMsgs as any)
        parsed = tryParse(stricter.text.trim())
      }

      if (!parsed) {
        // Final fallback: return minimal valid payload using raw text
        return {
          error: null,
          success: {
            feedback: text,
            hints: [],
            snippet: '',
            programmingLanguage: undefined as any,
          },
        }
      }

      // Coerce fields before validation
      if (Array.isArray(parsed.hints)) parsed.hints = parsed.hints.slice(0, 2)
      if (typeof parsed.programmingLanguage === 'string') {
        const lang = parsed.programmingLanguage.toLowerCase()
        const allowed = [
          'c','cpp','csharp','cs','dart','elixir','erlang','go','java','javascript','jsonp','jsx','php','python','racket','rkt','ruby','rb','rust','scala','sql','swift','typescript','tsx'
        ]
        parsed.programmingLanguage = allowed.includes(lang) ? lang : undefined
      }

      // If feedback includes a fenced code block, move it into snippet
      if (typeof parsed.feedback === 'string') {
        const fenceRe = /```\s*([a-zA-Z0-9+#.\-]*)\s*\n?([\s\S]*?)```/m
        let m = parsed.feedback.match(fenceRe)
        if (!m) {
          // Handle missing closing fence: starts with ```lang then rest is code
          const startOnly = parsed.feedback.match(/^```\s*([a-zA-Z0-9+#.\-]*)\s*([\s\S]*)$/m)
          if (startOnly) {
            m = ['', startOnly[1] || '', startOnly[2] || ''] as any
          }
        }
        if (m) {
          const fenceLang = (m[1] || '').toLowerCase()
          const codeBody = (m[2] || '').trim()
          if (!parsed.snippet || String(parsed.snippet).trim().length === 0) {
            parsed.snippet = codeBody
          }
          if (!parsed.programmingLanguage && fenceLang) {
            const map: Record<string, string> = { 'c++': 'cpp', 'c#': 'csharp', 'js': 'javascript' }
            const normalized = map[fenceLang] || fenceLang
            parsed.programmingLanguage = normalized
          }
          parsed.feedback = parsed.feedback.replace(fenceRe, '').replace(/^```[\s\S]*$/m, '').trim()
        } else {
          // Heuristic: if feedback starts with language token and looks like code, treat as snippet
          const langToken = /^(java|cpp|c\+\+|c|csharp|cs|python|typescript|tsx|javascript|js|go|rust|swift|kotlin)\b[\s:,-]*/i
          if (langToken.test(parsed.feedback)) {
            const token = (parsed.feedback.match(langToken)?.[1] || '').toLowerCase()
            const body = parsed.feedback.replace(langToken, '').trim()
            if (!parsed.snippet || String(parsed.snippet).trim().length === 0) parsed.snippet = body
            if (!parsed.programmingLanguage && token) {
              const map: Record<string, string> = { 'c++': 'cpp', 'c#': 'csharp', 'js': 'javascript' }
              const normalized = map[token] || token
              parsed.programmingLanguage = normalized
            }
            parsed.feedback = ''
          } else {
            // Heuristic: many semicolons/braces indicates code; move it
            const codey = /[;{}()]{6,}/.test(parsed.feedback)
            if (codey && (!parsed.snippet || String(parsed.snippet).trim().length === 0)) {
              parsed.snippet = parsed.feedback
              parsed.feedback = ''
            }
          }
        }
      }

      // Pretty-print compact single-line snippets for C/Java-like languages
      const coercePretty = (code: string, lang?: string) => {
        if (!code) return code
        // If already multiline with reasonable average line length, keep as-is
        if (code.includes('\n') && code.split('\n').length > 3) return code

        let s = code.trim()
        // Normalize code fences if accidentally included (with or without newline after language)
        // Examples handled: ```java<space>code```, ```java\ncode```, ```\ncode```
        s = s.replace(/^```[a-zA-Z0-9+#.\-]*\s*/m, '')
        s = s.replace(/\s*```$/m, '')
        s = s.trim()

        // If the snippet starts with a language token like "java ", "cpp ", strip it
        if (/^(java|cpp|c\+\+|c|csharp|cs|python|typescript|tsx|javascript|js|go|rust|swift|kotlin)\b/i.test(s)) {
          s = s.replace(/^\s*[a-zA-Z0-9+#.]+\s+/, '')
        }

        // Insert newlines after semicolons, braces; before else/catch/finally
        s = s
          .replace(/;\s*/g, ';\n')
          .replace(/\{\s*/g, '{\n')
          .replace(/\}\s*/g, '\n}\n')
          .replace(/\}\s*else/g, '}\nelse')
          .replace(/\)\s*\{/g, ') {\n')
          .replace(/\)\s*;/g, ');\n')
          .replace(/\)\s*\{/g, ') {\n')
          .replace(/\bcatch\s*\(/g, '\ncatch(')
          .replace(/\bfinally\b/g, '\nfinally')

        // Collapse spaces
        s = s.replace(/\s{2,}/g, ' ')

        // Split into lines and indent according to braces
        const lines = s
          .split(/\n+/)
          .map((l) => l.trim())
          .filter((l) => l.length > 0)

        let indent = 0
        const indented: string[] = []
        const indentUnit = '  '
        for (let raw of lines) {
          const line = raw
          // Decrease indent if line starts with a closing brace
          const shouldDedent = /^\}/.test(line) || /^(case |default:)/.test(line)
          if (shouldDedent) indent = Math.max(0, indent - 1)

          indented.push(indentUnit.repeat(indent) + line)

          // Increase indent if line ends with an opening brace
          if (/\{\s*$/.test(line)) indent += 1
        }

        let out = indented.join('\n')
        // Collapse multiple blank lines to max 1
        out = out.replace(/\n{3,}/g, '\n\n').trim()
        return out
      }

      if (typeof parsed?.snippet === 'string') {
        parsed.snippet = coercePretty(parsed.snippet, parsed?.programmingLanguage)
      }

      const validated = outputSchema.safeParse(parsed)
      if (!validated.success) {
        // Fallback to a safe, minimal response preserving model intent where possible
        const safeFeedback = typeof parsed?.feedback === 'string' && parsed.feedback.trim().length > 0 ? parsed.feedback : text
        const safeHints = Array.isArray(parsed?.hints)
          ? parsed.hints.filter((h: any) => typeof h === 'string').slice(0, 2)
          : []
        const safeSnippet = typeof parsed?.snippet === 'string' ? coercePretty(parsed.snippet, parsed?.programmingLanguage) : ''
        const safeLang = typeof parsed?.programmingLanguage === 'string' ? parsed.programmingLanguage.toLowerCase() : undefined
        return {
          error: null,
          success: {
            feedback: safeFeedback,
            hints: safeHints,
            snippet: safeSnippet,
            programmingLanguage: safeLang as any,
          },
        }
      }

      return { error: null, success: validated.data }
    } catch (error: any) {
      // Surface friendly message on rate limit
      const msg = String(error?.message || '')
      if (/rate limit/i.test(msg)) {
        return {
          error: null,
          success: {
            feedback:
              'We are hitting the provider rate limit right now. Please wait a few seconds and try again, or switch model/provider in settings.',
            hints: [
              'Reduce message length or code context to use fewer tokens',
              'Try again after ~15 seconds',
            ],
            snippet: '',
            programmingLanguage: undefined as any,
          },
        }
      }
      return { error, success: null }
    }
  }
}
