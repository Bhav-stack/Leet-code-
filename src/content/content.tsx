import React, { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Bot,
  Copy,
  EllipsisVertical,
  Eraser,
  Send,
  Settings,
  Smile,
} from 'lucide-react'
import { Highlight, themes } from 'prism-react-renderer'
import { Input } from '@/components/ui/input'
import { SYSTEM_PROMPT } from '@/constants/prompt'
import { extractCode } from './util'

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'

import { cn } from '@/lib/utils'
import { Card, CardContent, CardFooter } from '@/components/ui/card'

import { ModalService } from '@/services/ModalService'
import { useChromeStorage } from '@/hooks/useChromeStorage'
import { ChatHistory, parseChatHistory } from '@/interface/chatHistory'
import { VALID_MODELS, ValidModel } from '@/constants/valid_modals'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { LIMIT_VALUE } from '@/lib/indexedDB'
import { useIndexDB } from '@/hooks/useIndexDB'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

interface ChatBoxProps {
  visible: boolean
  context: {
    problemStatement: string
  }
  model: ValidModel
  apikey: string
  heandelModel: (v: ValidModel) => void
  selectedModel: ValidModel | undefined
}

const ChatBox: React.FC<ChatBoxProps> = ({
  context,
  visible,
  model,
  apikey,
  heandelModel,
  selectedModel,
}) => {
  const [value, setValue] = React.useState('')
  const [chatHistory, setChatHistory] = React.useState<ChatHistory[]>([])
  const [priviousChatHistory, setPreviousChatHistory] = React.useState<
    ChatHistory[]
  >([])
  const [isResponseLoading, setIsResponseLoading] =
    React.useState<boolean>(false)
  const [username, setUsername] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState<boolean>(false)
  // const chatBoxRef = useRef<HTMLDivElement>(null)

  const scrollAreaRef = useRef<HTMLDivElement>(null)
  const lastMessageRef = useRef<HTMLDivElement>(null)

  const [offset, setOffset] = React.useState<number>(0)
  const [totalMessages, setTotalMessages] = React.useState<number>(0)
  const [isPriviousMsgLoading, setIsPriviousMsgLoading] =
    React.useState<boolean>(false)
  const { fetchChatHistory, saveChatHistory } = useIndexDB()

  const getProblemName = () => {
    const url = window.location.href
    const match = /\/problems\/([^/]+)/.exec(url)
    return match ? match[1] : 'Unknown Problem'
  }

  const problemName = getProblemName()
  const inputFieldRef = useRef<HTMLInputElement>(null)

  // Fetch username once navbar/next-data is available
  useEffect(() => {
    // Try to extract LeetCode username from DOM / __NEXT_DATA__
    const findUsernameFromDOM = (): string | null => {
      try {
        const link = document.querySelector('a[href^="/u/"]') as HTMLAnchorElement | null
        const href = link?.getAttribute('href') || ''
        if (href.startsWith('/u/')) {
          const m = href.match(/^\/u\/([^\/]+)\/?/)
          if (m && m[1]) return decodeURIComponent(m[1])
        }
      } catch {}

      try {
        const nextDataEl = document.querySelector('script#__NEXT_DATA__')
        const raw = nextDataEl?.textContent
        if (raw) {
          const data = JSON.parse(raw)
          const paths = [
            'props.pageProps.session.user.username',
            'props.pageProps.profile.username',
            'props.pageProps.userProfilePublicProfile.username',
          ]
          for (const p of paths) {
            const parts = p.split('.')
            let cur: any = data
            for (const part of parts) {
              cur = cur?.[part]
            }
            if (typeof cur === 'string' && cur.length > 0) return cur
          }
          // Regex fallback
          const m = raw.match(/"username"\s*:\s*"([^"]+)"/)
          if (m && m[1]) return m[1]
        }
      } catch {}

      return null
    }

    // Poll a few times in case navbar loads late
    let tries = 0
    const iv = setInterval(() => {
      if (username) {
        clearInterval(iv)
        return
      }
      const u = findUsernameFromDOM()
      if (u) {
        setUsername(u)
        clearInterval(iv)
      }
      if (++tries > 10) clearInterval(iv)
    }, 500)

    return () => clearInterval(iv)
  }, [username])

  // Keep view scrolled to latest and focus input
  useEffect(() => {
    if (lastMessageRef.current && !isPriviousMsgLoading) {
      lastMessageRef.current.scrollIntoView({ behavior: 'smooth' })
    }
    setTimeout(() => {
      inputFieldRef.current?.focus()
    }, 0)
  }, [chatHistory, isResponseLoading, visible])

  const heandelClearChat = async () => {
    const { clearChatHistory } = useIndexDB()
    await clearChatHistory(problemName)
    setChatHistory([])
    setPreviousChatHistory([])
  }

  /**
   * Handles the generation of an AI response.
   *
   * This function performs the following steps:
   * 1. Initializes a new instance of `ModalService`.
   * 2. Selects a modal using the provided model and API key.
   * 3. Determines the programming language from the UI.
   * 4. Extracts the user's current code from the document.
   * 5. Modifies the system prompt with the problem statement, programming language, and extracted code.
   * 6. Generates a response using the modified system prompt.
   * 7. Updates the chat history with the generated response or error message.
   * 8. Scrolls the chat box into view.
   *
   * @async
   * @function handleGenerateAIResponse
   * @returns {Promise<void>} A promise that resolves when the AI response generation is complete.
   */
  const handleGenerateAIResponse = async (
    overridePrompt?: string
  ): Promise<void> => {
    const modalService = new ModalService()

    modalService.selectModal(model, apikey)

    let programmingLanguage = 'UNKNOWN'

    const changeLanguageButton = document.querySelector(
      'button.rounded.items-center.whitespace-nowrap.inline-flex.bg-transparent.dark\\:bg-dark-transparent.text-text-secondary.group'
    )
    if (changeLanguageButton) {
      if (changeLanguageButton.textContent)
        programmingLanguage = changeLanguageButton.textContent
    }
    const userCurrentCodeContainer = document.querySelectorAll('.view-line')

    const extractedCode = extractCode(userCurrentCodeContainer)

    const systemPromptModified = SYSTEM_PROMPT.replace(
      /{{problem_statement}}/gi,
      context.problemStatement
    )
      .replace(/{{programming_language}}/g, programmingLanguage)
      .replace(/{{user_code}}/g, extractedCode)

    const PCH = parseChatHistory(chatHistory)

    const { error, success } = await modalService.generate({
      prompt: `${overridePrompt ?? value}`,
      systemPrompt: systemPromptModified,
      messages: PCH,
      extractedCode: extractedCode,
    })

    if (error) {
      const errorMessage: ChatHistory = {
        role: 'assistant',
        content: error.message,
      }
      await saveChatHistory(problemName, [
        ...priviousChatHistory,
        { role: 'user', content: value },
        errorMessage,
      ])
      setPreviousChatHistory((prev) => [...prev, errorMessage])
      setChatHistory((prev) => {
        const updatedChatHistory: ChatHistory[] = [...prev, errorMessage]
        return updatedChatHistory
      })
      lastMessageRef.current?.scrollIntoView({ behavior: 'smooth' })
    }

    if (success) {
      // Parse JSON-string responses into objects so UI can render snippet/language
      let parsed: any = success
      if (typeof success === 'string') {
        try {
          const maybe = JSON.parse(success)
          parsed = maybe
        } catch {
          parsed = success
        }
      }

      const res: ChatHistory = {
        role: 'assistant',
        content: parsed,
      }
      await saveChatHistory(problemName, [
        ...priviousChatHistory,
        { role: 'user', content: value },
        res,
      ])
      setPreviousChatHistory((prev) => [...prev, res])
      setChatHistory((prev) => [...prev, res])
      setValue('')
      lastMessageRef.current?.scrollIntoView({ behavior: 'smooth' })
    }

    setIsResponseLoading(false)
    setTimeout(() => {
      inputFieldRef.current?.focus()
    }, 0)
  }

  const loadInitialChatHistory = async () => {
    const { totalMessageCount, chatHistory, allChatHistory } =
      await fetchChatHistory(problemName, LIMIT_VALUE, 0)
    setPreviousChatHistory(allChatHistory || [])

    setTotalMessages(totalMessageCount)
    setChatHistory(chatHistory)
    setOffset(LIMIT_VALUE)
  }

  useEffect(() => {
    loadInitialChatHistory()
  }, [problemName])

  const loadMoreMessages = async () => {
    if (totalMessages < offset) {
      return
    }
    setIsPriviousMsgLoading(true)
    const { chatHistory: moreMessages } = await fetchChatHistory(
      problemName,
      LIMIT_VALUE,
      offset
    )

    if (moreMessages.length > 0) {
      setChatHistory((prev) => [...moreMessages, ...prev]) // Correctly merge the new messages with the previous ones
      setOffset((prevOffset) => prevOffset + LIMIT_VALUE)
    }

    setTimeout(() => {
      setIsPriviousMsgLoading(false)
    }, 500)
  }

  // Clipboard utility with fallback for content-script context
  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      ta.style.top = '0'
      document.body.appendChild(ta)
      ta.focus()
      ta.select()
      try {
        document.execCommand('copy')
      } finally {
        document.body.removeChild(ta)
      }
    }
  }

  // Extract ```lang ... ``` fenced code blocks from raw strings
  const extractFencedSnippet = (
    raw: string
  ): { snippet: string; lang?: string } | null => {
    if (!raw) return null
    // Match standard triple-fence with optional language and optional newline
    const fence = /```\s*([a-zA-Z0-9+#.\-]*)?\s*\n?([\s\S]*?)```/m
    const m = raw.match(fence)
    if (m) {
      const lang = (m[1] || '').trim().toLowerCase() || undefined
      const body = (m[2] || '').trim()
      return { snippet: body, lang }
    }
    // Handle missing closing fence: starts with ```lang then rest is code
    const startOnly = raw.match(/^```\s*([a-zA-Z0-9+#.\-]*)\s*([\s\S]*)$/m)
    if (startOnly) {
      const lang = (startOnly[1] || '').trim().toLowerCase() || undefined
      const body = (startOnly[2] || '').trim()
      return { snippet: body, lang }
    }
    return null
  }

  // Lightweight pretty-printer for compact single-line Java/C-like snippets
  const prettyPrintCompact = (code: string): string => {
    if (!code) return code
    const looksCompact = !/\n/.test(code) || code.split('\n').length <= 3
    if (!looksCompact) return code
    let s = code.trim()
    // Strip leading language token if present (e.g., "java ")
    s = s.replace(
      /^\s*(java|cpp|c\+\+|c|csharp|cs|python|typescript|tsx|javascript|js|go|rust|swift|kotlin)\b[\s:,-]*/i,
      ''
    )
    // Insert newlines around common delimiters
    s = s
      .replace(/;\s*/g, ';\n')
      .replace(/\)\s*\{/g, ') {\n')
      .replace(/\{\s*/g, '{\n')
      .replace(/\}\s*/g, '\n}\n')
      .replace(/\}\s*else/g, '}\nelse')
      .replace(/\)\s*;/g, ');\n')
    // Normalize multiple spaces
    s = s.replace(/\s{2,}/g, ' ')
    // Simple indentation based on braces
    const lines = s.split(/\n/)
    let depth = 0
    const out: string[] = []
    for (let line of lines) {
      const trimmed = line.trim()
      if (!trimmed) {
        out.push('')
        continue
      }
      if (/^\}/.test(trimmed)) depth = Math.max(0, depth - 1)
      out.push('  '.repeat(depth) + trimmed)
      if (/[{]$/.test(trimmed)) depth++
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  }

  // Remove ``` fences and try to infer language from them
  const sanitizeSnippet = (
    raw: string
  ): { code: string; lang?: string } => {
    if (!raw) return { code: '' }
    let code = String(raw)
    let lang: string | undefined
    // Match standard multi-line fence: ```lang\n...```
    const fence = /```\s*([a-zA-Z0-9+#.\-]*)?\s*\n?([\s\S]*?)```/m
    const m = code.match(fence)
    if (m) {
      lang = (m[1] || '').trim().toLowerCase() || undefined
      code = (m[2] || '').trim()
    } else {
      // Clean single-line or misformatted fences, allowing leading/trailing whitespace
      code = code
        .replace(/^\s*```+\s*[a-zA-Z0-9+#.\-]*\s*/m, '')
        .replace(/\s*```+\s*$/m, '')
        .trim()
    }
    // Strip any leading language token like "java "
    code = code.replace(
      /^\s*(java|cpp|c\+\+|c|csharp|cs|python|typescript|tsx|javascript|js|go|rust|swift|kotlin)\b[\s:,-]*/i,
      ''
    )
    // Final fallback: remove any remaining triple backticks anywhere
    code = code.replace(/```+/g, '').trim()
    return { code, lang }
  }

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget
    if (target.scrollTop === 0) {
      console.log('Reached the top, loading more messages...')
      loadMoreMessages()
    }
  }

  const onSendMessage = async (value: string) => {
    setIsResponseLoading(true)
    const newMessage: ChatHistory = { role: 'user', content: value }

    setPreviousChatHistory((prev) => {
      return [...prev, newMessage]
    })
    setChatHistory([...chatHistory, newMessage])

    lastMessageRef.current?.scrollIntoView({ behavior: 'smooth' })
    handleGenerateAIResponse(value)
  }

  // Quick action handlers
  const quickHint = () => {
    const promptText = 'Give me only 2 concise hints for the current problem. No code.'
    setIsResponseLoading(true)
    setPreviousChatHistory((prev) => [...prev, { role: 'user', content: promptText }])
    setChatHistory((prev) => [...prev, { role: 'user', content: promptText }])
    handleGenerateAIResponse(promptText)
  }

  const quickCode = () => {
    const promptText = 'Provide a minimal code snippet only (no prose) that solves this problem in the currently selected language.'
    setIsResponseLoading(true)
    setPreviousChatHistory((prev) => [...prev, { role: 'user', content: promptText }])
    setChatHistory((prev) => [...prev, { role: 'user', content: promptText }])
    handleGenerateAIResponse(promptText)
  }

  const quickInspect = () => {
    const promptText = 'Inspect my current editor code. List errors, edge cases I am missing, and suggest improvements. If small fixes suffice, include a short corrected snippet.'
    setIsResponseLoading(true)
    setPreviousChatHistory((prev) => [...prev, { role: 'user', content: promptText }])
    setChatHistory((prev) => [...prev, { role: 'user', content: promptText }])
    handleGenerateAIResponse(promptText)
  }

  const quickComplexity = () => {
    const promptText =
      'You must return the complexity summary in the FEEDBACK field, not in hints. Format EXACTLY as:\nTime: O(...)\nSpace: O(...)\n- key reason 1\n- key reason 2\n(Optionally add best/average/worst if applicable). Do NOT include code unless strictly necessary. Analyze the current editor code only.'
    setIsResponseLoading(true)
    setPreviousChatHistory((prev) => [
      ...prev,
      { role: 'user', content: promptText },
    ])
    setChatHistory((prev) => [
      ...prev,
      { role: 'user', content: promptText },
    ])
    handleGenerateAIResponse(promptText)
  }

  if (!visible) return <></>

  return (
    <Card className="mb-2">
      <div className="flex gap-2 items-center justify-between h-20 rounded-t-lg p-4">
        <div className="flex gap-2 items-center justify-start">
          <div className="rounded-full p-2 bg-yellow-400 border border-black shadow-sm">
            <Smile className="h-6 w-6 text-black" />
          </div>
          <div>
            <h3 className="text-xl font-semibold tracking-tight">
              {username ? (
                <>
                  <span className="text-sky-400">Hi</span>{' '}
                  <span className="text-orange-400 font-bold">{username}</span>
                </>
              ) : (
                <span className="text-sky-400">Need Help?</span>
              )}
            </h3>
            <h6 className="font-normal text-[11px] text-slate-400">Always online</h6>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="tertiary" size={'icon'}>
              <EllipsisVertical size={18} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-56">
            <DropdownMenuLabel className="flex items-center">
              <Settings size={16} strokeWidth={1.5} className="mr-2" />{' '}
              {
                VALID_MODELS.find((model) => model.name === selectedModel)
                  ?.display
              }
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Bot size={16} strokeWidth={1.5} /> Change Model
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={selectedModel}
                      onValueChange={(v) => heandelModel(v as ValidModel)}
                    >
                      {VALID_MODELS.map((modelOption) => (
                        <DropdownMenuRadioItem
                          key={modelOption.name}
                          value={modelOption.name}
                        >
                          {modelOption.display}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={heandelClearChat}
              onMouseEnter={(e) =>
                (e.currentTarget.style.backgroundColor =
                  'rgb(185 28 28 / 0.35)')
              }
              onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = '')}
            >
              <Eraser size={14} strokeWidth={1.5} /> Clear Chat
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CardContent className="p-2">
        <div className="flex gap-2 mb-2">
          <Button
            variant="secondary"
            size="small"
            onClick={quickHint}
            disabled={isResponseLoading}
            className="rounded-full px-3 py-1.5 bg-amber-500/20 text-amber-300 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:bg-amber-500/30 border-0 outline-none ring-0 ring-offset-0 hover:ring-2 hover:ring-amber-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 focus-visible:ring-offset-0"
          >
            Hint
          </Button>
          <Button
            variant="secondary"
            size="small"
            onClick={quickCode}
            disabled={isResponseLoading}
            className="rounded-full px-3 py-1.5 bg-sky-500/20 text-sky-300 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:bg-sky-500/30 border-0 outline-none ring-0 ring-offset-0 hover:ring-2 hover:ring-sky-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 focus-visible:ring-offset-0"
          >
            Code
          </Button>
          <Button
            variant="secondary"
            size="small"
            onClick={quickInspect}
            disabled={isResponseLoading}
            className="rounded-full px-3 py-1.5 bg-emerald-500/20 text-emerald-300 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:bg-emerald-500/30 border-0 outline-none ring-0 ring-offset-0 hover:ring-2 hover:ring-emerald-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 focus-visible:ring-offset-0"
          >
            Inspect Code
          </Button>
          <Button
            variant="secondary"
            size="small"
            onClick={quickComplexity}
            disabled={isResponseLoading}
            className="rounded-full px-3 py-1.5 bg-fuchsia-500/20 text-fuchsia-300 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:bg-fuchsia-500/30 border-0 outline-none ring-0 ring-offset-0 hover:ring-2 hover:ring-fuchsia-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fuchsia-400/50 focus-visible:ring-offset-0"
          >
            Complexity
          </Button>
        </div>
        {chatHistory.length > 0 ? (
          <ScrollArea
            className="space-y-4 h-[500px] w-[400px] p-2"
            ref={scrollAreaRef}
            onScroll={handleScroll}
          >
            {totalMessages > offset && (
              <div className="flex w-full items-center justify-center">
                <Button
                  className="text-sm p-1 m-x-auto bg-transpernent text-white hover:bg-transpernent"
                  onClick={loadMoreMessages}
                >
                  Load Previous Messages
                </Button>
              </div>
            )}
            {chatHistory.map((message, index) => (
              <div
                key={index}
                className={cn(
                  'flex w-max max-w-[75%] flex-col gap-2 px-3 py-2 text-sm my-4',
                  message.role === 'user'
                    ? 'ml-auto bg-primary text-primary-foreground rounded-bl-lg rounded-tl-lg rounded-tr-lg '
                    : 'bg-muted rounded-br-lg rounded-tl-lg rounded-tr-lg'
                )}
              >
                <>
                  {(() => {
                    const tryParse = (s: string) => {
                      try {
                        return JSON.parse(s)
                      } catch {
                        return null
                      }
                    }
                    const original: any =
                      typeof message.content === 'string'
                        ? tryParse(message.content) || message.content
                        : message.content
                    // Show only feedback text. If string contains fenced code, strip it from this bubble.
                    if (typeof original === 'string') {
                      const feedbackOnly = original.replace(/```[\s\S]*?```/m, '').trim()
                      // Suppress instruction-like prompts (from default code button)
                      if (/^\s*provide a minimal code snippet only/i.test(feedbackOnly)) return null
                      // Also suppress if this is the user prompt containing only that instruction
                      if (message.role === 'user' && /\bminimal code snippet only\b/i.test(feedbackOnly)) return null
                      if (!feedbackOnly) return null
                      return <p className="max-w-80">{feedbackOnly}</p>
                    }
                    if (original?.feedback && String(original.feedback).trim().length > 0) {
                      const fb = String(original.feedback).replace(/```[\s\S]*?```/m, '').trim()
                      if (!fb) return null
                      if (/^\s*provide a minimal code snippet only/i.test(fb)) return null
                      return <p className="max-w-80">{fb}</p>
                    }
                    return null
                  })()}

                  {(() => {
                    const tryParse = (s: string) => {
                      try {
                        return JSON.parse(s)
                      } catch {
                        return null
                      }
                    }
                    // Normalize content: if string, try to extract fenced snippet
                    let contentObj: any =
                      typeof message.content === 'string'
                        ? tryParse(message.content) || message.content
                        : message.content

                    // If it's still a string, detect inline fenced code and build an object
                    if (typeof contentObj === 'string') {
                      const fenced = extractFencedSnippet(contentObj)
                      if (fenced && fenced.snippet) {
                        contentObj = {
                          feedback: contentObj.replace(/```[\s\S]*?```/m, '').trim(),
                          hints: [],
                          snippet: prettyPrintCompact(fenced.snippet),
                          programmingLanguage: fenced.lang,
                        }
                      } else {
                        // No code found; nothing to render in accordion
                        return null
                      }
                    }

                    // Finalize snippet cleanup and language
                    const { code: cleanedSnippet, lang: fenceLang } = sanitizeSnippet(
                      contentObj?.snippet || ''
                    )
                    if (!contentObj.programmingLanguage && fenceLang) {
                      contentObj.programmingLanguage = fenceLang
                    }
                    // Tiny heuristic for Java if still missing
                    if (!contentObj.programmingLanguage) {
                      const j = cleanedSnippet
                      if (/\bpublic\b/.test(j) && /\b(class|static|ListNode)\b/.test(j)) {
                        contentObj.programmingLanguage = 'java'
                      }
                    }

                    return (
                      <Accordion type="multiple">
                        {contentObj?.hints && contentObj.hints.length > 0 && (
                          <AccordionItem value="item-1" className="max-w-80">
                            <AccordionTrigger>Hints 👀</AccordionTrigger>
                            <AccordionContent>
                              <ul className="space-y-4">
                                {contentObj?.hints?.map((e: string) => (
                                  <li key={e}>{e}</li>
                                ))}
                              </ul>
                            </AccordionContent>
                          </AccordionItem>
                        )}
                        {contentObj?.snippet && (
                          <AccordionItem value="item-2" className="max-w-80">
                            <AccordionTrigger>Code 🧑🏻‍💻</AccordionTrigger>
                            <AccordionContent>
                              <div className="mt-4 rounded-md">
                                <div className="relative">
                                  {(contentObj?.programmingLanguage || contentObj?.snippet) && (
                                    <div className="mb-2 flex items-center justify-between">
                                      <span className="inline-flex items-center rounded-full bg-slate-700/70 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-200">
                                        {contentObj?.programmingLanguage || 'code'}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          copyToClipboard(`${cleanedSnippet || ''}`)
                                        }}
                                        className="rounded-full px-2 py-0.5 text-[10px] bg-slate-700/70 text-slate-200 hover:bg-slate-600/70 transition-colors"
                                      >
                                        Copy code
                                      </button>
                                    </div>
                                  )}
                                  <Copy
                                    onClick={() => {
                                      copyToClipboard(`${cleanedSnippet || ''}`)
                                    }}
                                    className="absolute right-2 top-2 h-4 w-4 cursor-pointer hover:opacity-80"
                                  />
                                  <Highlight
                                    theme={themes.dracula}
                                    code={prettyPrintCompact(cleanedSnippet || '')}
                                    language={
                                      contentObj?.programmingLanguage?.toLowerCase() || 'javascript'
                                    }
                                  >
                                    {({ className, style, tokens, getLineProps, getTokenProps }) => (
                                      <pre style={style} className={cn(className, 'p-3 rounded-md')}>
                                        {tokens.map((line, i) => (
                                          <div key={i} {...getLineProps({ line })}>
                                            {line.map((token, key) => (
                                              <span key={key} {...getTokenProps({ token })} />
                                            ))}
                                          </div>
                                        ))}
                                      </pre>
                                    )}
                                  </Highlight>
                                </div>
                              </div>
                            </AccordionContent>
                          </AccordionItem>
                        )}
                      </Accordion>
                    )
                  })()}
                </>
              </div>
            ))}
            {isResponseLoading && (
              <div className={'flex w-max max-w-[75%] flex-col my-2'}>
                <div className="w-5 h-5 rounded-full animate-pulse bg-primary"></div>
              </div>
            )}
            <div ref={lastMessageRef} />
          </ScrollArea>
        ) : (
          <div>
            <p className="flex items-center justify-center h-[510px] w-[400px] text-center space-y-4">
              No messages yet.
            </p>
          </div>
        )}
      </CardContent>
      <CardFooter>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            if (value.trim().length === 0) return
            onSendMessage(value)
            setValue('')
          }}
          className="flex w-full items-center space-x-2"
        >
          <Input
            id="message"
            placeholder="Type your message..."
            className="flex-1"
            autoComplete="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            disabled={isResponseLoading}
            required
            ref={inputFieldRef}
          />
          <Button
            type="submit"
            className="bg-[#fafafa] rounded-lg text-black"
            size="icon"
            disabled={value.length === 0}
          >
            <Send className="h-4 w-4" />
            <span className="sr-only">Send</span>
          </Button>
        </form>
      </CardFooter>
    </Card>
  )
}

const ContentPage: React.FC = () => {
  const [chatboxExpanded, setChatboxExpanded] = React.useState<boolean>(false)

  const metaDescriptionEl = document.querySelector('meta[name=description]')
  const problemStatement = metaDescriptionEl?.getAttribute('content') as string

  const [modal, setModal] = React.useState<ValidModel | null | undefined>(null)
  const [apiKey, setApiKey] = React.useState<string | null | undefined>(null)
  const [selectedModel, setSelectedModel] = React.useState<ValidModel>()

  const ref = useRef<HTMLDivElement>(null)

  const handleDocumentClick = (e: MouseEvent) => {
    if (
      ref.current &&
      e.target instanceof Node &&
      !ref.current.contains(e.target)
    ) {
      // if (chatboxExpanded) setChatboxExpanded(false)
    }
  }

  React.useEffect(() => {
    document.addEventListener('click', handleDocumentClick)
    return () => {
      document.removeEventListener('click', handleDocumentClick)
    }
  }, [])
  // Initial load for selected model and its API key
  React.useEffect(() => {
    const loadInitial = async () => {
      const { getKeyModel, selectModel } = useChromeStorage()
      const selected = await selectModel()
      const { model, apiKey } = await getKeyModel(selected)
      setModal(model)
      setApiKey(apiKey)
    }
    loadInitial()
  }, [])

  // Listen to chrome.storage changes to update model/apiKey live
  React.useEffect(() => {
    if (!chrome?.storage?.onChanged) return

    const handleStorageChange: Parameters<
      typeof chrome.storage.onChanged.addListener
    >[0] = (changes, area) => {
      if (area !== 'local') return

      // If selectedModel changed, update selection and fetch its key
      if (changes['selectedModel']) {
        const newModel = changes['selectedModel'].newValue as ValidModel
        setSelectedModel(newModel)
        setModal(newModel)
        const { getKeyModel } = useChromeStorage()
        getKeyModel(newModel).then(({ apiKey }) => setApiKey(apiKey))
      }

      // If the saved key for the current selected model changed, update apiKey
      if (selectedModel && changes[selectedModel]) {
        const newKey = changes[selectedModel].newValue as string
        setApiKey(newKey)
      }
    }

    chrome.storage.onChanged.addListener(handleStorageChange)
    return () => chrome.storage.onChanged.removeListener(handleStorageChange)
  }, [selectedModel])

  const heandelModel = (v: ValidModel) => {
    if (v) {
      const { setSelectModel } = useChromeStorage()
      setSelectModel(v)
      setSelectedModel(v)
    }
  }

  React.useEffect(() => {
    const loadChromeStorage = async () => {
      if (!chrome) return

      const { selectModel } = useChromeStorage()

      setSelectedModel(await selectModel())
    }

    loadChromeStorage()
  }, [])

  return (
    <div
      ref={ref}
      className="dark z-50"
      style={{
        position: 'fixed',
        bottom: '30px',
        right: '30px',
      }}
    >
      {!modal || !apiKey ? (
        !chatboxExpanded ? null : (
          <>
            <Card className="mb-5">
              <CardContent className="h-[500px] grid place-items-center">
                <div className="grid place-items-center gap-4">
                  {!selectedModel && (
                    <>
                      <p className="text-center">
                        Please configure the extension before using this
                        feature.
                      </p>
                      <Button
                        onClick={() => {
                          chrome.runtime.sendMessage({ action: 'openPopup' })
                        }}
                      >
                        configure
                      </Button>
                    </>
                  )}
                  {selectedModel && (
                    <>
                      <p>
                        We couldn't find any API key for selected model{' '}
                        <b>
                          <u>{selectedModel}</u>
                        </b>
                      </p>
                      <p>you can select another models</p>
                      <Select
                        onValueChange={(v: ValidModel) => heandelModel(v)}
                        value={selectedModel}
                      >
                        <SelectTrigger className="w-56">
                          <SelectValue placeholder="Select a model" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectLabel>Model</SelectLabel>
                            <SelectSeparator />
                            {VALID_MODELS.map((modelOption) => (
                              <SelectItem
                                key={modelOption.name}
                                value={modelOption.name}
                              >
                                {modelOption.display}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </>
                  )}
                </div>
              </CardContent>
            </Card>
          </>
        )
      ) : (
        <ChatBox
          visible={chatboxExpanded}
          context={{ problemStatement }}
          model={modal}
          apikey={apiKey}
          heandelModel={heandelModel}
          selectedModel={selectedModel}
        />
      )}
      <div className="flex justify-end">
        <Button
          size={'icon'}
          onClick={() => setChatboxExpanded(!chatboxExpanded)}
          className="rounded-full bg-yellow-400 text-black hover:bg-yellow-500 border border-black"
          aria-label={chatboxExpanded ? 'Close assistant' : 'Open assistant'}
        >
          <Smile className="h-5 w-5" />
        </Button>
      </div>
    </div>
  )
}

export default ContentPage
