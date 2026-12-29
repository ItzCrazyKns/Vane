import { Semaphore } from 'async-mutex';
import { Ollama } from 'ollama';
import BaseEmbedding from '../../base/embedding';
import { Chunk } from '@/lib/types';

type OllamaConfig = {
  model: string;
  baseURL?: string;
};

// Searches load separate model instances, but share the same Ollama server.
const maxConcurrentEmbeds = 4;
const embedLimits = new Map<string, Semaphore>();

class OllamaEmbedding extends BaseEmbedding<OllamaConfig> {
  ollamaClient: Ollama;
  private readonly endpoint: string;

  constructor(protected config: OllamaConfig) {
    super(config);

    const host = config.baseURL || 'http://localhost:11434';
    this.endpoint = host.replace(/\/$/, '');
    this.ollamaClient = new Ollama({ host });
  }

  async embedText(texts: string[]): Promise<number[][]> {
    let limit = embedLimits.get(this.endpoint);
    if (!limit) {
      limit = new Semaphore(maxConcurrentEmbeds);
      embedLimits.set(this.endpoint, limit);
    }

    const [, release] = await limit.acquire();
    try {
      const response = await this.ollamaClient.embed({
        input: texts,
        model: this.config.model,
      });
      return response.embeddings;
    } finally {
      release();
      if (limit.getValue() === maxConcurrentEmbeds) {
        embedLimits.delete(this.endpoint);
      }
    }
  }

  async embedChunks(chunks: Chunk[]): Promise<number[][]> {
    return this.embedText(chunks.map((c) => c.content));
  }
}

export default OllamaEmbedding;
