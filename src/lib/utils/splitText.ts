import { getEncoding } from 'js-tiktoken';

const splitRegex = /(?<=\. |\n|! |\? |; |:\s|\d+\.\s|- |\* )/g;

const enc = getEncoding('cl100k_base');

export const getTokenCount = (text: string): number => {
  try {
    return enc.encode(text).length;
  } catch {
    return Math.ceil(text.length / 4);
  }
};

export const splitText = (
  text: string,
  maxTokens = 512,
  overlapTokens = 64,
): string[] => {
  const segments = text.split(splitRegex).filter(Boolean);

  if (segments.length === 0) {
    return [];
  }

  const segmentTokenCounts = segments.map(getTokenCount);

  const result: string[] = [];

  let chunkStart = 0;

  while (chunkStart < segments.length) {
    let chunkEnd = chunkStart;
    let currentTokenCount = 0;

    while (chunkEnd < segments.length && currentTokenCount < maxTokens) {
      if (currentTokenCount + segmentTokenCounts[chunkEnd] > maxTokens) {
        break;
      }

      currentTokenCount += segmentTokenCounts[chunkEnd];
      chunkEnd++;
    }
    if (chunkEnd === chunkStart) {
      const limit = Math.max(1, maxTokens);
      const oversized = segments[chunkStart];

      try {
        const tokens = enc.encode(oversized);
        const leadingBom = oversized.charCodeAt(0) === 0xfeff ? '\uFEFF' : '';
        const whole = leadingBom + enc.decode(tokens);
        let start = 0;
        let at = 0; 
        const decodePiece = (from: number, to: number): string => {
          const piece = enc.decode(tokens.slice(from, to));
          let boms = 0;
          while (piece.charCodeAt(boms) === 0xfeff) boms++;
          return whole.charCodeAt(at + boms) === 0xfeff
            ? '\uFEFF' + piece
            : piece;
        };

        while (start < tokens.length) {
          let end = Math.min(start + limit, tokens.length);
          let piece = decodePiece(start, end);
          while (end > start + 1 && !whole.startsWith(piece, at)) {
            end--;
            piece = decodePiece(start, end);
          }
          while (end < tokens.length && !whole.startsWith(piece, at)) {
            end++;
            piece = decodePiece(start, end);
          }

          result.push(piece);
          at += piece.length;
          start = end;
        }
      } catch {
        const chars = Array.from(oversized);
        const charLimit = limit * 4;

        for (let i = 0; i < chars.length; i += charLimit) {
          result.push(chars.slice(i, i + charLimit).join(''));
        }
      }

      chunkStart++;
      continue;
        }
    let overlapBeforeStart = Math.max(0, chunkStart - 1);
    let overlapBeforeTokenCount = 0;

    while (overlapBeforeStart >= 0 && overlapBeforeTokenCount < overlapTokens) {
      if (
        overlapBeforeTokenCount + segmentTokenCounts[overlapBeforeStart] >
        overlapTokens
      ) {
        break;
      }

      overlapBeforeTokenCount += segmentTokenCounts[overlapBeforeStart];
      overlapBeforeStart--;
    }

    const overlapStartIndex = Math.max(0, overlapBeforeStart + 1);

    const overlapBeforeContent = segments
      .slice(overlapStartIndex, chunkStart)
      .join('');

    const chunkContent = segments.slice(chunkStart, chunkEnd).join('');

    result.push(overlapBeforeContent + chunkContent);

    chunkStart = chunkEnd;
  }

  return result;
};
