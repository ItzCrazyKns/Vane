import OpenAILLM from '../openai/openaiLLM';
import type {
  GenerateTextInput,
  GenerateTextOutput,
  StreamTextOutput,
  ToolCall,
} from '../../types';
import type { Message } from '@/lib/types';
import ToolCallHistory from './toolCallHistory';

class MiniMaxLLM extends OpenAILLM {
  private history = new ToolCallHistory<{
    content: string;
    reasoning: string;
  }>();

  protected responseInfo(finishReason: string | null, part: object) {
    const info = super.responseInfo(finishReason, part);
    return 'reasoning_content' in part &&
      typeof part.reasoning_content === 'string'
      ? { ...info, reasoningContent: part.reasoning_content }
      : info;
  }

  convertToOpenAIMessages(messages: Message[]) {
    return super.convertToOpenAIMessages(messages).map((wire, index) => {
      const message = messages[index];
      if (
        wire.role !== 'assistant' ||
        message.role !== 'assistant' ||
        !message.tool_calls?.length
      )
        return wire;
      const previous = this.history.get(message.tool_calls);
      if (!previous) return wire;
      return {
        ...wire,
        content: wire.content || previous.content,
        ...(previous.reasoning && { reasoning_content: previous.reasoning }),
      };
    });
  }

  async generateText(input: GenerateTextInput): Promise<GenerateTextOutput> {
    const result = await super.generateText(input);
    const { reasoningContent = '', ...additionalInfo } =
      result.additionalInfo ?? {};
    this.history.remember(result.toolCalls, {
      content: result.content ?? '',
      reasoning: reasoningContent,
    });
    return { ...result, additionalInfo };
  }

  async *streamText(
    input: GenerateTextInput,
  ): AsyncGenerator<StreamTextOutput> {
    let content = '';
    let reasoning = '';
    const calls = new Set<ToolCall>();
    let saved = false;
    for await (const chunk of super.streamText(input)) {
      content += chunk.contentChunk;
      const { reasoningContent = '', ...additionalInfo } =
        chunk.additionalInfo ?? {};
      reasoning += reasoningContent;
      chunk.toolCallChunk.forEach((call) => calls.add(call));
      if (chunk.done) {
        this.history.remember(calls, { content, reasoning });
        saved = true;
      }
      yield { ...chunk, additionalInfo };
    }
    if (!saved) this.history.remember(calls, { content, reasoning });
  }
}

export default MiniMaxLLM;
