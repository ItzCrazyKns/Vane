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

// Use the SDK's resolved host, including its port rules for scheme-less URLs.
class EmbeddingClient extends Ollama {
  get endpoint() {
    return this.config.host;
  }
}

class OllamaEmbedding extends BaseEmbedding<OllamaConfig> {
  ollamaClient: EmbeddingClient;

  constructor(protected config: OllamaConfig) {
    super(config);

    this.ollamaClient = new EmbeddingClient({
      host: config.baseURL || 'http://localhost:11434',
    });
  }

  async embedText(texts: string[]): Promise<number[][]> {
    const { endpoint } = this.ollamaClient;
    let limit = embedLimits.get(endpoint);
    if (!limit) {
      limit = new Semaphore(maxConcurrentEmbeds);
      embedLimits.set(endpoint, limit);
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
        embedLimits.delete(endpoint);
      }
    }
  }

  async embedChunks(chunks: Chunk[]): Promise<number[][]> {
    return this.embedText(chunks.map((c) => c.content));
  }
}

export default OllamaEmbedding;
