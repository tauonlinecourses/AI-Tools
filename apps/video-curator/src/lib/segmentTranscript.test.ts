import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SrtItem } from './parseSrt'

const aiChat = vi.hoisted(() => vi.fn<(options: unknown) => Promise<string>>())
vi.mock('@workspace/ai-client/client', () => ({ aiChat }))

const { segmentTranscript } = await import('./segmentTranscript')

const items: SrtItem[] = [
  { index: 1, startTime: 0, endTime: 1, text: 'Welcome to the course' },
  { index: 2, startTime: 1, endTime: 2, text: 'Today we cover setup' },
  { index: 3, startTime: 2, endTime: 3, text: 'Now the first exercise' },
  { index: 4, startTime: 3, endTime: 4, text: 'And that is the end' },
]

const validResponse = JSON.stringify({
  sections: [
    { id: 1, title: 'Intro', description: 'Course intro', startIndex: 0, endIndex: 1 },
    { id: 2, title: 'Exercise', description: 'First exercise', startIndex: 2, endIndex: 3 },
  ],
})

beforeEach(() => {
  aiChat.mockReset()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('segmentTranscript', () => {
  it('asks the segment-transcript task and never picks model settings', async () => {
    aiChat.mockResolvedValue(validResponse)
    await segmentTranscript(items)

    const options = aiChat.mock.calls[0]![0] as Record<string, unknown>
    expect(options.task).toBe('video-curator.segment-transcript')
    expect(options).not.toHaveProperty('model')
    expect(options).not.toHaveProperty('temperature')
    expect(options).not.toHaveProperty('responseFormat')
    expect(String((options.messages as { content: string }[])[0]!.content)).toContain(
      '[1] Welcome to the course'
    )
  })

  it('turns a valid model response into sections covering every line', async () => {
    aiChat.mockResolvedValue(validResponse)
    const result = await segmentTranscript(items)

    expect(result.usedFallback).toBe(false)
    expect(result.errorMessage).toBeNull()
    expect(result.sections.map((s) => s.title)).toEqual(['Intro', 'Exercise'])
    expect(result.sections.map((s) => s.items.length)).toEqual([2, 2])
  })

  it('retries once, then falls back to equal parts when output stays invalid', async () => {
    aiChat.mockResolvedValue(
      JSON.stringify({
        sections: [{ id: 1, title: '', description: 'No title', startIndex: 0, endIndex: 3 }],
      })
    )
    const result = await segmentTranscript(items)

    expect(aiChat).toHaveBeenCalledTimes(2)
    expect(result.usedFallback).toBe(true)
    expect(result.sections.length).toBeGreaterThan(0)
    expect(result.errorMessage).toMatch(/could not be validated/)
  })

  it('shows the setup hint when the server has no OpenAI key', async () => {
    aiChat.mockRejectedValue(
      new Error('AI request failed (500): {"error":"Missing OPENAI_API_KEY on server."}')
    )
    const result = await segmentTranscript(items)

    expect(result.usedFallback).toBe(true)
    expect(result.errorMessage).toMatch(/not configured/)
  })
})
